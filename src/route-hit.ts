import type {PlannedRoute,XY} from './types.js';
import {distanceToQuadratic} from './curves.js';
import {hitRouteMarker} from './route-marker.js';
import {hitRouteLines} from './route-stroke-hit.js';
import {hitFlowBody} from './flow-body.js';
function cap(point:XY,end:XY,outward:XY,half:number,tolerance:number,kind:PlannedRoute['lineCap']):boolean{
  const along=(point.x-end.x)*outward.x+(point.y-end.y)*outward.y,across=Math.abs((point.x-end.x)*-outward.y+(point.y-end.y)*outward.x);
  if(kind==='round')return Math.hypot(point.x-end.x,point.y-end.y)<=half+tolerance;
  return along>=-tolerance&&along<=(kind==='square'?half:0)+tolerance&&across<=half+tolerance;
}
/** Shared geometric tracker: dash gaps remain selectable as a continuous stroke. */
export function hitPlannedRoute(route:PlannedRoute,point:XY,tolerance:number):boolean{
  if(route.width<=0||route.opacity<=0)return false;
  if(hitRouteMarker(route.startMarker,point,tolerance)||hitRouteMarker(route.endMarker,point,tolerance))return true;
  if(route.body)return hitFlowBody(route.body,point,tolerance);
  const half=route.width/2,radius=half+tolerance;
  if(route.curves.length){
    for(const curve of route.curves){
      let sx=curve.start.x-curve.control.x,sy=curve.start.y-curve.control.y,ex=curve.end.x-curve.control.x,ey=curve.end.y-curve.control.y,sl=Math.hypot(sx,sy),el=Math.hypot(ex,ey);
      if(!sl){sx=curve.start.x-curve.end.x;sy=curve.start.y-curve.end.y;sl=Math.hypot(sx,sy);}if(!el){ex=curve.end.x-curve.start.x;ey=curve.end.y-curve.start.y;el=Math.hypot(ex,ey);}
      if(!sl||!el){if(route.lineCap==='round'&&Math.hypot(point.x-curve.start.x,point.y-curve.start.y)<=radius)return true;continue;}
      const startOut={x:sx/sl,y:sy/sl},endOut={x:ex/el,y:ey/el};
      if(route.lineCap==='square'&&(cap(point,curve.start,startOut,half,tolerance,'square')||cap(point,curve.end,endOut,half,tolerance,'square')))return true;
      if(route.lineCap!=='round'&&((point.x-curve.start.x)*startOut.x+(point.y-curve.start.y)*startOut.y>tolerance||(point.x-curve.end.x)*endOut.x+(point.y-curve.end.y)*endOut.y>tolerance))continue;
      if(distanceToQuadratic(curve,point)<=radius)return true;
    }return false;
  }
  return hitRouteLines(route,point,tolerance);
}
