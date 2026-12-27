import type {PlannedRoute,XY} from './types.js';
import {insideRing} from './geometry.js';
import {segmentDistance} from './route-marker.js';
function polygonHit(polygon:readonly XY[],point:XY,tolerance:number):boolean{if(insideRing(polygon,point))return true;for(let index=0;index<polygon.length;index++)if(segmentDistance(point,polygon[index]!,polygon[(index+1)%polygon.length]!)<=tolerance)return true;return false;}
function cap(point:XY,end:XY,outward:XY,half:number,tolerance:number,kind:PlannedRoute['lineCap']):boolean{
  const along=(point.x-end.x)*outward.x+(point.y-end.y)*outward.y,across=Math.abs((point.x-end.x)*-outward.y+(point.y-end.y)*outward.x);
  if(kind==='round')return Math.hypot(point.x-end.x,point.y-end.y)<=half+tolerance;
  return along>=-tolerance&&along<=(kind==='square'?half:0)+tolerance&&across<=half+tolerance;
}
export function hitRouteLines(route:Pick<PlannedRoute,'lines'|'width'|'lineCap'|'lineJoin'|'miterLimit'>,point:XY,tolerance:number):boolean{
  const half=route.width/2,radius=half+tolerance;
  // A round-capped, round-joined polyline is the Minkowski sum of its segments
  // and a disk. Reuse the scalar distance kernel; no tangent/polygon objects are
  // needed per segment. Endpoints and exact quadratics were handled above.
  if(route.lineCap==='round'&&route.lineJoin==='round'){
    for(const line of route.lines){
      if(line.length===1&&Math.hypot(point.x-line[0]!.x,point.y-line[0]!.y)<=radius)return true;
      for(let index=1;index<line.length;index++)if(segmentDistance(point,line[index-1]!,line[index]!)<=radius)return true;
    }return false;
  }
  for(const line of route.lines){
    let previous:XY|undefined,first:XY|undefined,last:XY|undefined,firstPoint:XY|undefined,lastPoint:XY|undefined;
    for(let index=1;index<line.length;index++){
      const a=line[index-1]!,b=line[index]!,dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);if(length<=1e-12)continue;
      const direction={x:dx/length,y:dy/length};first??=direction;firstPoint??=a;last=direction;lastPoint=b;
      const along=(point.x-a.x)*direction.x+(point.y-a.y)*direction.y,across=Math.abs((point.x-a.x)*-direction.y+(point.y-a.y)*direction.x);
      if(along>=0&&along<=length&&across<=radius)return true;
      if(previous){
        const cross=previous.x*direction.y-previous.y*direction.x,dot=previous.x*direction.x+previous.y*direction.y;
        if(route.lineJoin==='round'){
          const px=point.x-a.x,py=point.y-a.y;
          if(Math.hypot(px,py)<=radius){
            if(Math.abs(cross)<=1e-12){if(dot<0)return true;}
            else {const side=cross>0?-1:1,n1={x:-previous.y*side,y:previous.x*side},n2={x:-direction.y*side,y:direction.x*side},sign=Math.sign(cross);if((n1.x*py-n1.y*px)*sign>=-tolerance&&(px*n2.y-py*n2.x)*sign>=-tolerance)return true;}
          }
        }
        else {
          if(Math.abs(cross)>1e-12){const side=cross>0?-1:1,n1={x:-previous.y*side,y:previous.x*side},n2={x:-direction.y*side,y:direction.x*side},p1={x:a.x+n1.x*half,y:a.y+n1.y*half},p2={x:a.x+n2.x*half,y:a.y+n2.y*half};
            if(polygonHit([a,p1,p2],point,tolerance))return true;
            if(route.lineJoin==='miter'&&1+dot>1e-12){const m={x:a.x+(n1.x+n2.x)*half/(1+dot),y:a.y+(n1.y+n2.y)*half/(1+dot)};if(Math.hypot(m.x-a.x,m.y-a.y)<=half*route.miterLimit+1e-10&&polygonHit([p1,m,p2],point,tolerance))return true;}
          }
        }
      }previous=direction;
    }
    if(first&&last&&firstPoint&&lastPoint){if(cap(point,firstPoint,{x:-first.x,y:-first.y},half,tolerance,route.lineCap)||cap(point,lastPoint,last,half,tolerance,route.lineCap))return true;}
    else if(route.lineCap==='round'&&line[0]&&Math.hypot(point.x-line[0].x,point.y-line[0].y)<=radius)return true;
  }return false;
}
