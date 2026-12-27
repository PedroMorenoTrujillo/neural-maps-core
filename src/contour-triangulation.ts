import type {Position} from './types.js';

export type ContourTriangle=readonly [number,number,number];
interface Circle {readonly triangle:ContourTriangle;readonly x:number;readonly y:number;readonly radiusSquared:number;}

function circle([a,b,c]:ContourTriangle,points:readonly Position[]):Circle|undefined{
  const [ax,ay]=points[a]!,[bx,by]=points[b]!,[cx,cy]=points[c]!;
  const dx=bx-ax,dy=by-ay,ex=cx-ax,ey=cy-ay,cross=dx*ey-dy*ex;
  if(!cross)return;
  const squareD=dx*dx+dy*dy,squareE=ex*ex+ey*ey,denominator=2*cross;
  const u=(ey*squareD-dy*squareE)/denominator,v=(dx*squareE-ex*squareD)/denominator;
  return {triangle:cross>0?[a,b,c]:[b,a,c],x:ax+u,y:ay+v,radiusSquared:u*u+v*v};
}

/** Incremental triangulation. Sorted insertion retires circles to the left of the sweep. */
export function triangulateContourPoints(positions:readonly Position[]):ContourTriangle[]{
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(const [x,y] of positions){left=Math.min(left,x);right=Math.max(right,x);bottom=Math.min(bottom,y);top=Math.max(top,y);}
  const scale=Math.max(right-left,top-bottom),count=positions.length;
  if(!(scale>0))return [];
  const points:Position[]=positions.map(([x,y])=>[(x-left)/scale,(y-bottom)/scale]);
  points.push([-16,-16],[17,-16],[.5,17]);
  const order=positions.map((_,index)=>index).sort((a,b)=>points[a]![0]-points[b]![0]||points[a]![1]-points[b]![1]);
  const root=circle([count,count+1,count+2],points)!;
  let active:Circle[]=[root];
  const completed:Circle[]=[];
  for(const index of order){
    const [x,y]=points[index]!,edges=new Map<string,readonly [number,number]>(),retained:Circle[]=[];
    for(const entry of active){
      const dx=x-entry.x,dy=y-entry.y;
      const tolerance=8*Number.EPSILON*Math.max(1,entry.radiusSquared);
      if(dx>0&&dx*dx>entry.radiusSquared+tolerance){completed.push(entry);continue;}
      if(dx*dx+dy*dy>entry.radiusSquared+tolerance){retained.push(entry);continue;}
      for(let side=0;side<3;side++){
        const a=entry.triangle[side]!,b=entry.triangle[(side+1)%3]!,key=Math.min(a,b)+':'+Math.max(a,b);
        if(!edges.delete(key))edges.set(key,[a,b]);
      }
    }
    for(const [a,b] of edges.values()){
      const next=circle([a,b,index],points);
      if(next&&Number.isFinite(next.radiusSquared))retained.push(next);
    }
    active=retained;
  }
  return completed.concat(active).map(entry=>entry.triangle).filter(triangle=>triangle.every(index=>index<count));
}
