import type {XY} from './types.js';
import {isPreparedPointSymbol} from './symbol-resource.js';
import type {PreparedPointSymbol} from './symbol-resource.js';
import {isPreparedPointImage} from './image-symbol.js';
import type {PreparedPointImage} from './image-symbol.js';
export type BuiltinPointSymbol='circle'|'square'|'diamond'|'triangle'|'triangle-down'|'cross'|'star';
export type PointSymbol=BuiltinPointSymbol|PreparedPointSymbol|PreparedPointImage;
export const pointSymbols:readonly BuiltinPointSymbol[]=Object.freeze(['circle','square','diamond','triangle','triangle-down','cross','star']);
const root=Math.SQRT1_2,a=3/Math.sqrt(10),b=1/Math.sqrt(10);
const vertices:Readonly<Record<Exclude<BuiltinPointSymbol,'circle'>,readonly XY[]>>=Object.freeze({
  square:[{x:-root,y:-root},{x:root,y:-root},{x:root,y:root},{x:-root,y:root}],
  diamond:[{x:0,y:-1},{x:1,y:0},{x:0,y:1},{x:-1,y:0}],
  triangle:[{x:0,y:-1},{x:Math.sqrt(3)/2,y:.5},{x:-Math.sqrt(3)/2,y:.5}],
  'triangle-down':[{x:0,y:1},{x:-Math.sqrt(3)/2,y:-.5},{x:Math.sqrt(3)/2,y:-.5}],
  cross:[{x:-b,y:-a},{x:b,y:-a},{x:b,y:-b},{x:a,y:-b},{x:a,y:b},{x:b,y:b},{x:b,y:a},{x:-b,y:a},{x:-b,y:b},{x:-a,y:b},{x:-a,y:-b},{x:-b,y:-b}],
  star:Array.from({length:10},(_,i)=>({x:Math.cos(-Math.PI/2+i*Math.PI/5)*(i%2?.4:1),y:Math.sin(-Math.PI/2+i*Math.PI/5)*(i%2?.4:1)}))
});
const empty:readonly XY[]=Object.freeze([]),cache=new Map<string,readonly XY[]>();
/** Unit polygons are inscribed in radius one and shared by SVG, Canvas and picking. */
export function pointSymbolVertices(symbol:BuiltinPointSymbol,rotation=0):readonly XY[]{
  if(!pointSymbols.includes(symbol)||!Number.isFinite(rotation))throw Error('Invalid point symbol or rotation.');if(symbol==='circle')return empty;
  const angle=((rotation%360)+360)%360,key=symbol+':'+angle,prior=cache.get(key);if(prior)return prior;const theta=angle*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta),points=Object.freeze(vertices[symbol].map(p=>Object.freeze({x:p.x*c-p.y*s,y:p.x*s+p.y*c})));cache.set(key,points);if(cache.size>256)cache.delete(cache.keys().next().value!);return points;
}
const customRotations=new WeakMap<PreparedPointSymbol|PreparedPointImage,Map<number,readonly (readonly XY[])[]>>(),builtinContours=new WeakMap<readonly XY[],readonly (readonly XY[])[]>();
/** All closed contours; identity keys distinguish custom resources even when their names match. */
export function pointSymbolContours(symbol:PointSymbol,rotation=0):readonly (readonly XY[])[]{
  if(!Number.isFinite(rotation))throw Error('Invalid symbol rotation.');
  if(typeof symbol==='string'){const vertices=pointSymbolVertices(symbol,rotation);let contours=builtinContours.get(vertices);if(!contours){contours=vertices.length?Object.freeze([vertices]):Object.freeze([]);builtinContours.set(vertices,contours);}return contours;}
  if(!isPreparedPointSymbol(symbol)&&!isPreparedPointImage(symbol))throw Error('Expected an owned prepared symbol.');const angle=((rotation%360)+360)%360;if(angle===0)return symbol.contours;const cache=customRotations.get(symbol)??new Map<number,readonly (readonly XY[])[]>(),prior=cache.get(angle);if(prior)return prior;const theta=angle*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta),contours=Object.freeze(symbol.contours.map(contour=>Object.freeze(contour.map(p=>Object.freeze({x:p.x*c-p.y*s,y:p.x*s+p.y*c})))));cache.set(angle,contours);if(cache.size>8)cache.delete(cache.keys().next().value!);customRotations.set(symbol,cache);return contours;
}
/** Origin-relative footprint path. Image resources require host pixels; their rectangle is not image content. */
export function pointSymbolPath(symbol:PointSymbol,radius:number,rotation=0):string {
  if(!Number.isFinite(radius)||radius<0||radius>10000)throw Error('Invalid symbol radius.');if(symbol==='circle'){pointSymbolVertices(symbol,rotation);return `M${-radius},0A${radius},${radius},0,1,0,${radius},0A${radius},${radius},0,1,0,${-radius},0Z`;}
  return pointSymbolContours(symbol,rotation).map(contour=>contour.map((p,i)=>(i?'L':'M')+p.x*radius+','+p.y*radius).join('')+'Z').join('');
}
export function pointSymbolContains(symbol:PointSymbol,radius:number,rotation:number,dx:number,dy:number,tolerance=0):boolean {
  if(!(typeof symbol==='string'?pointSymbols.includes(symbol):isPreparedPointSymbol(symbol)||isPreparedPointImage(symbol))||!Number.isFinite(rotation)||!Number.isFinite(radius)||radius<=0||!Number.isFinite(dx)||!Number.isFinite(dy)||!Number.isFinite(tolerance)||tolerance<0)return false;if(Math.hypot(dx,dy)>radius+tolerance+1e-10)return false;if(symbol==='circle')return true;
  const builtin=typeof symbol==='string',theta=builtin?0:-((rotation%360+360)%360)*Math.PI/180,c=builtin?1:Math.cos(theta),s=builtin?0:Math.sin(theta),x=(dx*c-dy*s)/radius,y=(dx*s+dy*c)/radius,margin=tolerance/radius,contours=pointSymbolContours(symbol,builtin?rotation:0);let inside=false;
  if(isPreparedPointImage(symbol)){const bounds=symbol.bounds;return Math.hypot(Math.max(bounds.left-x,0,x-bounds.right),Math.max(bounds.top-y,0,y-bounds.bottom))<=margin+1e-12;}
  for(const points of contours)for(let i=0,j=points.length-1;i<points.length;j=i++){
    const a=points[i]!,b=points[j]!;if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside;
    const vx=b.x-a.x,vy=b.y-a.y,t=Math.max(0,Math.min(1,((x-a.x)*vx+(y-a.y)*vy)/(vx*vx+vy*vy||1)));if(Math.hypot(x-a.x-t*vx,y-a.y-t*vy)<=margin+1e-12)return true;
  }return inside;
}
