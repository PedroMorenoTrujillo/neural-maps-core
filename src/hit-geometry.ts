import type {MapRegion,XY} from './types.js';
import {insidePolygon} from './geometry.js';
/** Filled polygons stay exact (including holes); tolerance only expands actual linear/punctual geometry. */
export function containsRegionGeometry(feature:MapRegion,point:XY,tolerance=0):boolean{
  if(!feature.bounds)return false;
  if(feature.polygons.some(polygon=>insidePolygon(polygon,point)))return true;
  return containsLinearRegionGeometry(feature,point,tolerance);
}
export function containsLinearRegionGeometry(feature:MapRegion,point:XY,tolerance=0):boolean{
  if(!feature.bounds)return false;
  if(feature.points.some(value=>Math.hypot(point.x-value.x,point.y-value.y)<=tolerance))return true;
  for(const line of feature.lines)for(let i=1;i<line.length;i++){const start=line[i-1]!,end=line[i]!,dx=end.x-start.x,dy=end.y-start.y,ratio=Math.max(0,Math.min(1,((point.x-start.x)*dx+(point.y-start.y)*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(point.x-start.x-ratio*dx,point.y-start.y-ratio*dy)<=tolerance)return true;}
  return false;
}
