import type {MapRegion,Position,PreparedMap,XY} from './types.js';
import {freeze} from './validation.js';import {pathOf} from './geometry.js';
type Lines=readonly (readonly XY[])[];
const sources=new WeakMap<PreparedMap,ReadonlySet<string>>();
/** Drawing intent follows source identity through views without keeping the root map alive. */
export function markSourceBoundaries(map:PreparedMap,ids:ReadonlySet<string>):void{if(ids.size)sources.set(map,ids);}
export function inheritSourceBoundaries(source:PreparedMap,target:PreparedMap):void{const ids=sources.get(source);if(ids)sources.set(target,ids);}
export const requiresSourceBoundary=(map:PreparedMap,id:string):boolean=>sources.get(map)?.has(id)??false;
// Geometry producers own these arrays. Public consumers receive a frozen view;
// path serialization can use the same coordinates without sealing each vertex first.
const boundaries=new WeakMap<object,{lines:()=>Lines;precision:number}>();
export function sourceBoundaryLines(source:{readonly boundaryLines?:Lines}):Lines {
  return boundaries.get(source)?.lines()??source.boundaryLines??[];
}
export function defineSourceBoundary<T extends object>(target:T,read:()=>Lines,precision=3,readPath?:()=>string):T{
  let coordinates:Lines|undefined, path:string|undefined, immutable:Lines|undefined;
  const lines=()=>coordinates??=read();
  boundaries.set(target,{lines,precision});
  Object.defineProperties(target,{
    boundaryLines:{get:()=>immutable??=freeze(lines())},
    boundaryPath:{get:()=>path??=readPath?readPath():pathOf(lines(),false,precision)}
  });
  return target;
}
export function copySourceBoundary<T extends object>(target:T,source:MapRegion,transform?:Readonly<{scale:number;offsetX:number;offsetY:number}>):T{
  if(!('boundaryLines' in source))return target;
  const owned=boundaries.get(source);
  const read=owned?.lines??(()=>source.boundaryLines??[]);
  if(!transform)return defineSourceBoundary(target,read,3,owned?.precision===3?()=>source.boundaryPath!:undefined);
  return defineSourceBoundary(target,()=>read().map(line=>line.map(point=>({x:point.x*transform.scale+transform.offsetX,y:point.y*transform.scale+transform.offsetY}))));
}
export function mergeSourceBoundaries<T extends object>(target:T,parts:readonly MapRegion[]):T{
 if(!parts.some(part=>'boundaryLines'in part))return target;return defineSourceBoundary(target,()=>parts.flatMap(part=>part.boundaryLines??part.polygons.flatMap(polygon=>[polygon.outer,...polygon.holes])));
}
