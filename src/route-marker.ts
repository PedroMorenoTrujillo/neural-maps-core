import type {Bounds,PlannedRouteEndpoint,PreparedRouteEndpointStyle,XY} from './types.js';
import {boundsOf,pathOf,insideRing} from './geometry.js';
/** Endpoint polygon and stroke use round joins. At most 128 vertices per end. */
export function planRouteMarker(style:PreparedRouteEndpointStyle,point:XY,direction:XY,lineWidth:number,routeColor:string):PlannedRouteEndpoint|undefined{
  const length=Math.hypot(direction.x,direction.y);if(style.type==='none'||lineWidth<=0||length<=1e-10)return;
  const ux=direction.x/length,uy=direction.y/length,offset=style.offset??0,tip={x:point.x-ux*offset,y:point.y-uy*offset},size=style.type==='arrow'?Math.max(6,lineWidth*2):2*Math.max(4,lineWidth*1.5),width=style.width??size,height=style.height??size;
  if(!width||!height)return;
  const coordinate=(along:number,across:number):XY=>({x:tip.x+ux*along-uy*across,y:tip.y+uy*along+ux*across});let polygon:XY[];
  if(style.type==='arrow')polygon=[tip,coordinate(-height,width/2),coordinate(-height,-width/2)];
  else {const radius=Math.max(width,height)/2,steps=Math.min(124,Math.max(12,Math.ceil(Math.PI/Math.acos(Math.max(-1,1-.2/radius))))),neck=Math.min(lineWidth,width)/2;polygon=[coordinate(-height,neck)];for(let index=0;index<=steps;index++){const angle=Math.PI/2-Math.PI*index/steps;polygon.push(coordinate(-height/2+height/2*Math.cos(angle),width/2*Math.sin(angle)));}polygon.push(coordinate(-height,-neck));}
  const fill=style.fill??routeColor,stroke=style.stroke??'none',strokeWidth=style.strokeWidth??0,opacity=style.opacity??1,b=opacity>0&&(fill!=='none'||stroke!=='none'&&strokeWidth>0)?boundsOf(polygon):undefined,padding=stroke!=='none'?strokeWidth/2:0;
  return {type:style.type,width,height,offset,fill,stroke,strokeWidth,opacity,inheritFill:style.fill===undefined,polygon,path:pathOf([polygon],true,9),bounds:b?{left:b.left-padding,right:b.right+padding,top:b.top-padding,bottom:b.bottom+padding}:undefined};
}
export function placeRouteMarker(marker:PlannedRouteEndpoint|undefined,transform:Readonly<{scale:number;offsetX:number;offsetY:number}>):PlannedRouteEndpoint|undefined{
  if(!marker)return;const {scale,offsetX,offsetY}=transform,polygon=marker.polygon.map(point=>({x:point.x*scale+offsetX,y:point.y*scale+offsetY})),b=marker.bounds;
  return {...marker,width:marker.width*scale,height:marker.height*scale,offset:marker.offset*scale,strokeWidth:marker.strokeWidth*scale,polygon,path:pathOf([polygon],true,9),bounds:b?{left:b.left*scale+offsetX,right:b.right*scale+offsetX,top:b.top*scale+offsetY,bottom:b.bottom*scale+offsetY}:undefined};
}
export function segmentDistance(point:XY,a:XY,b:XY):number{const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy);}
export function hitRouteMarker(marker:PlannedRouteEndpoint|undefined,point:XY,tolerance:number):boolean{
  if(!marker?.bounds)return false;
  if(marker.fill!=='none'&&insideRing(marker.polygon,point))return true;
  // Only visible stroke participates for a hollow marker. Filled edges retain
  // the same geometric tracker tolerance as the route, never a pixel-alpha test.
  const radius=tolerance+(marker.stroke!=='none'?marker.strokeWidth/2:0);if(marker.fill==='none'&&!(marker.stroke!=='none'&&marker.strokeWidth>0))return false;
  for(let index=0;index<marker.polygon.length;index++)if(segmentDistance(point,marker.polygon[index]!,marker.polygon[(index+1)%marker.polygon.length]!)<=radius)return true;return false;
}
export function inflateRouteBounds(bounds:Bounds|undefined,padding:number):Bounds|undefined{return bounds?{left:bounds.left-padding,right:bounds.right+padding,top:bounds.top-padding,bottom:bounds.bottom+padding}:undefined;}
