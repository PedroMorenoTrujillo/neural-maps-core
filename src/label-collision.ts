import type {Bounds,XY} from './types.js';
import {spatialIndex} from './spatial.js';
export interface LabelBox {readonly bounds:Bounds;readonly corners?:readonly XY[];}
export type LabelClip=Readonly<{type:'ellipse';bounds:Bounds}>|Readonly<{type:'polygon';points:readonly XY[]}>;
const overlap=(a:Bounds,b:Bounds)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
const corners=(box:LabelBox):readonly XY[]=>box.corners??[{x:box.bounds.left,y:box.bounds.top},{x:box.bounds.right,y:box.bounds.top},{x:box.bounds.right,y:box.bounds.bottom},{x:box.bounds.left,y:box.bounds.bottom}];
/** Strict rectangle SAT; touching edges remain allowed, matching the AABB planner. */
export function labelBoxesOverlap(a:LabelBox,b:LabelBox):boolean{
 if(!overlap(a.bounds,b.bounds))return false;if(!a.corners&&!b.corners)return true;
 const left=corners(a),right=corners(b);
 for(const ring of[left,right])for(let i=0;i<2;i++){
  const p=ring[i]!,q=ring[i+1]!,x=-(q.y-p.y),y=q.x-p.x;if(x===0&&y===0)continue;
  let al=Infinity,ar=-Infinity,bl=Infinity,br=-Infinity;for(const p of left){const d=p.x*x+p.y*y;al=Math.min(al,d);ar=Math.max(ar,d);}for(const p of right){const d=p.x*x+p.y*y;bl=Math.min(bl,d);br=Math.max(br,d);}if(ar<=bl||br<=al)return false;
 }return true;
}
/** Accepted labels use immutable STR blocks merged like binary digits, plus <=63 pending boxes. */
export function createLabelCollisionIndex(visit:()=>void,compare:()=>void){
 type Block={items:readonly LabelBox[];tree:ReturnType<typeof spatialIndex>};const levels:(Block|undefined)[]=[];let buffer:LabelBox[]=[];
 return{
  overlaps(box:LabelBox):boolean{
   for(const item of buffer){visit();if(overlap(item.bounds,box.bounds)){compare();if(labelBoxesOverlap(item,box))return true;}}
   for(const block of levels)if(block&&block.tree.findTop(box.bounds,index=>{compare();return labelBoxesOverlap(block.items[index]!,box);},visit)!==undefined)return true;return false;
  },
  insert(box:LabelBox):void{buffer.push(box);if(buffer.length<64)return;let items:readonly LabelBox[]=buffer;buffer=[];let level=0;while(levels[level]){items=[...levels[level]!.items,...items];levels[level]=undefined;level++;}for(const _ of items)visit();levels[level]={items,tree:spatialIndex(items.map(item=>item.bounds))};},
 };
}
/** Containment of a convex label body in its owning field; source coordinates never change. */
export function labelInsideClip(points:readonly XY[],clip:LabelClip,visit:()=>void):boolean{
 if(clip.type==='ellipse'){const b=clip.bounds,cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2,rx=(b.right-b.left)/2,ry=(b.bottom-b.top)/2;return points.every(p=>{visit();return((p.x-cx)/rx)**2+((p.y-cy)/ry)**2<=1+1e-12;});}
 const ring=clip.points,cross=(a:XY,b:XY,p:XY)=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
 const inside=(point:XY)=>{let value=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){visit();const a=ring[i]!,b=ring[j]!,c=cross(a,b,point);if(c===0&&point.x>=Math.min(a.x,b.x)&&point.x<=Math.max(a.x,b.x)&&point.y>=Math.min(a.y,b.y)&&point.y<=Math.max(a.y,b.y))return true;if((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)value=!value;}return value;};
 if(!points.every(inside))return false;
 for(let i=0;i<4;i++){const a=points[i]!,b=points[(i+1)%4]!;if(!inside({x:(a.x+b.x)/2,y:(a.y+b.y)/2}))return false;for(let j=0;j<ring.length;j++){visit();const c=ring[j]!,d=ring[(j+1)%ring.length]!;if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)return false;}}
 // A concave notch can lie wholly inside the body while all four corners fit.
 for(const p of ring){visit();let positive=true,negative=true;for(let i=0;i<4;i++){const value=cross(points[i]!,points[(i+1)%4]!,p);positive&&=value>0;negative&&=value<0;}if(positive||negative)return false;}return true;
}
