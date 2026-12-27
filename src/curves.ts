import type {Bounds,QuadraticCurve,XY} from './types.js';
export function quadraticPoint(curve:QuadraticCurve,t:number):XY{const u=1-t,{start:a,control:c,end:b}=curve;return {x:u*u*a.x+2*u*t*c.x+t*t*b.x,y:u*u*a.y+2*u*t*c.y+t*t*b.y};}
export function quadraticBounds(curve:QuadraticCurve):Bounds{
  const {start:a,control:c,end:b}=curve;let left=Math.min(a.x,b.x),right=Math.max(a.x,b.x),top=Math.min(a.y,b.y),bottom=Math.max(a.y,b.y);
  const tx=(a.x-c.x)/(a.x-2*c.x+b.x),ty=(a.y-c.y)/(a.y-2*c.y+b.y);
  if(tx>0&&tx<1){const x=quadraticPoint(curve,tx).x;left=Math.min(left,x);right=Math.max(right,x);}if(ty>0&&ty<1){const y=quadraticPoint(curve,ty).y;top=Math.min(top,y);bottom=Math.max(bottom,y);}return {left,right,top,bottom};
}
/** All roots in [0,1], isolated on monotonic cubic intervals. No sampling budget. */
function cubicRoots(a:number,b:number,c:number,d:number):number[]{
  const magnitude=Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d));if(!magnitude)return [];a/=magnitude;b/=magnitude;c/=magnitude;d/=magnitude;
  const critical:number[]=[],A=3*a,B=2*b,C=c;
  if(Math.abs(A)<1e-15){if(Math.abs(B)>1e-15)critical.push(-C/B);}else {const discriminant=B*B-4*A*C;if(discriminant>=0){const root=Math.sqrt(discriminant),q=-.5*(B+Math.sign(B||1)*root);if(q){critical.push(q/A,C/q);}else critical.push(-B/(2*A));}}
  const breaks=[0,...critical.filter(t=>t>0&&t<1),1].sort((a,b)=>a-b),value=(t:number)=>((a*t+b)*t+c)*t+d,roots:number[]=[];
  for(let i=1;i<breaks.length;i++){let left=breaks[i-1]!,right=breaks[i]!,lo=value(left),hi=value(right);if(Math.abs(lo)<1e-14)roots.push(left);if(Math.abs(hi)<1e-14)roots.push(right);if(lo*hi>=0)continue;
    for(let step=0;step<55;step++){const mid=(left+right)/2,v=value(mid);if(v===0){left=right=mid;break;}if((v>0)===(lo>0)){left=mid;lo=v;}else right=mid;}roots.push((left+right)/2);
  }return roots;
}
/** Exact closest candidates from the derivative of squared quadratic distance. */
export function distanceToQuadratic(curve:QuadraticCurve,p:XY):number{
  const {start:a,control:c,end:b}=curve,ax=a.x-2*c.x+b.x,ay=a.y-2*c.y+b.y,bx=2*(c.x-a.x),by=2*(c.y-a.y),dx=a.x-p.x,dy=a.y-p.y,scale=Math.max(Math.abs(ax),Math.abs(ay),Math.abs(bx),Math.abs(by),Math.abs(dx),Math.abs(dy));if(!scale)return 0;
  const A={x:ax/scale,y:ay/scale},B={x:bx/scale,y:by/scale},D={x:dx/scale,y:dy/scale},dot=(u:XY,v:XY)=>u.x*v.x+u.y*v.y,roots=cubicRoots(2*dot(A,A),3*dot(A,B),dot(B,B)+2*dot(A,D),dot(B,D));
  let distance=Infinity;for(const t of [0,1,...roots]){const q=quadraticPoint(curve,t);distance=Math.min(distance,Math.hypot(q.x-p.x,q.y-p.y));}return distance;
}
