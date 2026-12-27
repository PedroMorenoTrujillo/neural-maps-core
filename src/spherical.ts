import type {Position,Vector3,XY,ProjectedArc,ProjectedPolygon} from './types.js';
import {fail} from './validation.js';
import {boundsOfCurvedRing,insideCurvedRing,interiorAnchor,angleOnArc} from './geometry.js';
import {worldBandParallel} from './world-band.js';
const tau=Math.PI*2,epsilon=1e-13;
const dot=(a:Vector3,b:Vector3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a:Vector3,b:Vector3):Vector3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const minus=(a:Vector3,b:Vector3):Vector3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const norm=(v:Vector3)=>Math.hypot(...v);
const unit=(v:Vector3):Vector3=>{const n=norm(v);if(!n)fail('SPHERICAL_DEGENERACY','Cannot normalize a zero spherical vector.','geometry');return [v[0]/n,v[1]/n,v[2]/n];};
const equal=(a:Vector3,b:Vector3)=>norm(minus(a,b))<1e-14;
const shortAngle=(a:number)=>((a+Math.PI)%tau+tau)%tau-Math.PI;
export interface CurvedRing {readonly points:readonly XY[];readonly arcs:readonly ProjectedArc[];}
interface Node {readonly key:string;readonly point:XY;readonly angle:number;readonly edges:number[];}
interface Edge {readonly a:Node;readonly b:Node;readonly points:readonly XY[];readonly arcs:readonly ProjectedArc[];}

/** Source segments are sampled in geographic degrees; source arrays are untouched. */
export function sampleGeographicLine(line:readonly Position[],closed:boolean,view:(point:Position)=>Vector3):Vector3[]{
  const out:Vector3[]=[];const push=(v:Vector3)=>{if(!out.length||!equal(out.at(-1)!,v))out.push(v);};
  for(let i=0;i<line.length;i++){const p=line[i]!;if(i){const a=line[i-1]!,raw=p[0]-a[0],dx=Math.abs(raw)>=359.999999?0:raw>180?raw-360:raw< -180?raw+360:raw,steps=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(p[1]-a[1]))/2));for(let k=1;k<steps;k++)push(view([a[0]+dx*k/steps,a[1]+(p[1]-a[1])*k/steps]));}push(view(p));}
  if(closed&&out.length>1&&equal(out[0]!,out.at(-1)!))out.pop();return out;
}
function signedArea(ring:readonly Vector3[]):number{
  let sum:Vector3=[0,0,0];for(const p of ring)sum=[sum[0]+p[0],sum[1]+p[1],sum[2]+p[2]];
  const reference=norm(sum)>1e-10?unit(sum):unit([1,Math.SQRT2,Math.PI]);let area=0;
  for(let i=0;i<ring.length;i++){const a=ring[i]!,b=ring[(i+1)%ring.length]!,det=dot(reference,cross(minus(a,reference),minus(b,reference))),denominator=1+dot(reference,a)+dot(a,b)+dot(b,reference);area+=2*Math.atan2(det,denominator);}
  while(area>tau)area-=2*tau;while(area< -tau)area+=2*tau;return area;
}
/** Signed solid-angle winding chooses the source's smaller spherical interior. */
function classify(ring:readonly Vector3[],point:Vector3,area:number):'inside'|'outside'|'boundary'{
  let angle=0;
  for(let i=0;i<ring.length;i++){const a=ring[i]!,b=ring[(i+1)%ring.length]!,qa=dot(point,a),qb=dot(point,b),u:Vector3=[a[0]-point[0]*qa,a[1]-point[1]*qa,a[2]-point[2]*qa],v:Vector3=[b[0]-point[0]*qb,b[1]-point[1]*qb,b[2]-point[2]*qb];
    if(norm(minus(a,point))<1e-13||norm(minus(b,point))<1e-13)return 'boundary';
    if(norm(u)<1e-14&&qa<0||norm(v)<1e-14&&qb<0){const q=unit([point[0]+1.1e-10,point[1]+2.3e-10,point[2]+3.7e-10]);return classify(ring,q,area);}
    const edge=cross(a,b),length=norm(edge),det=dot(point,cross(minus(a,point),minus(b,point)));
    if(length>0&&Math.abs(det)/length<1e-13&&dot(minus(a,point),minus(b,point))<=0)return 'boundary';
    angle+=Math.atan2(dot(point,cross(u,v)),dot(u,v));
  }
  return Math.abs(angle)>Math.PI&&angle*area>0?'inside':'outside';
}
function horizon(a:Vector3,b:Vector3):XY{const t=a[2]/(a[2]-b[2]),x=a[0]+(b[0]-a[0])*t,y=a[1]+(b[1]-a[1])*t,r=Math.hypot(x,y);if(r<1e-15)fail('ANTIPODAL_EDGE','A spherical edge is ambiguous at the horizon.','geometry');return {x:x/r,y:y/r};}
function circle():CurvedRing{return {points:[{x:1,y:0},{x:-1,y:0}],arcs:[{ring:0,index:0,center:{x:0,y:0},radius:1,start:0,end:Math.PI},{ring:0,index:1,center:{x:0,y:0},radius:1,start:Math.PI,end:tau}]};}
function curvedEdge(a:Vector3,b:Vector3,index:number):ProjectedArc|undefined{if(Math.abs(a[2])>epsilon||Math.abs(b[2])>epsilon)return;const start=Math.atan2(a[1],a[0]),end=start+shortAngle(Math.atan2(b[1],b[0])-start);if(Math.abs(end-start)<1e-14)return;return {ring:0,index,center:{x:0,y:0},radius:1,start,end};}

type SphericalMembership=(point:Vector3)=>'inside'|'outside'|'boundary';
export function clipSphericalRing(ring:readonly Vector3[],membership?:SphericalMembership):readonly CurvedRing[]{
  if(ring.length<3)return [];
  const area=membership?0:signedArea(ring);
  if(!membership&&(!Number.isFinite(area)||area===0))return [];
  const contains=membership??((point:Vector3)=>classify(ring,point,area));
  if(membership&&ring.every(point=>Math.abs(point[2])<=epsilon))return contains([0,0,1])==='inside'?[circle()]:[];
  const inside=(v:Vector3)=>v[2]>=-epsilon,firstOutside=ring.findIndex(v=>!inside(v));
  if(firstOutside<0){const points=ring.map(v=>({x:v[0],y:v[1]})),arcs:ProjectedArc[]=[];for(let i=0;i<ring.length;i++){const arc=curvedEdge(ring[i]!,ring[(i+1)%ring.length]!,i);if(arc)arcs.push(arc);}return [{points,arcs}];}
  if(ring.every(v=>!inside(v)))return contains([0,0,1])==='inside'?[circle()]:[];
  const nodes=new Map<string,Node>(),edges:Edge[]=[];
  function node(p:XY):Node{const angle=((Math.atan2(p.y,p.x)%tau)+tau)%tau,key=String(Math.round(angle*1e12));let n=nodes.get(key);if(!n){n={key,point:{x:Math.cos(angle),y:Math.sin(angle)},angle,edges:[]};nodes.set(key,n);}return n;}
  function edge(a:Node,b:Node,points:readonly XY[],arcs:readonly ProjectedArc[]=[]){const index=edges.length;edges.push({a,b,points,arcs});a.edges.push(index);b.edges.push(index);}
  let start:Node|undefined,chain:XY[]=[],chainArcs:ProjectedArc[]=[];
  for(let step=0;step<ring.length;step++){
    const a=ring[(firstOutside+step)%ring.length]!,b=ring[(firstOutside+step+1)%ring.length]!,ai=inside(a),bi=inside(b);
    if(!ai&&bi){start=node(horizon(a,b));chain=[start.point,{x:b[0],y:b[1]}];chainArcs=[];}
    else if(ai&&bi){const arc=curvedEdge(a,b,chain.length-1);if(arc)chainArcs.push(arc);chain.push({x:b[0],y:b[1]});}
    else if(ai&&!bi&&start){const end=node(horizon(a,b));chain.push(end.point);const origin=start.point;
      // A single tangent sample between two hidden segments has no visible edge.
      if(chain.some(p=>Math.hypot(p.x-origin.x,p.y-origin.y)>epsilon))edge(start,end,chain,chainArcs);
      start=undefined;chain=[];chainArcs=[];}
  }
  for(const [key,n] of nodes)if(!n.edges.length)nodes.delete(key);
  if(!nodes.size)return contains([0,0,1])==='inside'?[circle()]:[];
  const ordered=[...nodes.values()].sort((a,b)=>a.angle-b.angle),degree=new Map(ordered.map(n=>[n,n.edges.length])),gaps=ordered.map((a,i)=>{const b=ordered[(i+1)%ordered.length]!,end=b.angle+(i===ordered.length-1?tau:0);return {index:i,length:end-a.angle,mid:(a.angle+end)/2};}).sort((a,b)=>b.length-a.length);
  // Classify one well-separated interval, then sweep source crossings by parity.
  // Independently classifying a tiny coastal wedge loses it to winding precision.
  const seed=gaps.find(g=>contains([Math.cos(g.mid),Math.sin(g.mid),0])!=='boundary');
  if(!seed)fail('AMBIGUOUS_HORIZON_CLIP','The source boundary coincides ambiguously with the horizon.','geometry');
  let fill=contains([Math.cos(seed.mid),Math.sin(seed.mid),0])==='inside';
  const coastArcs=edges.flatMap(e=>e.arcs);
  for(let step=0;step<ordered.length;step++){const i=(seed.index+step)%ordered.length,a=ordered[i]!,b=ordered[(i+1)%ordered.length]!,end=b.angle+(i===ordered.length-1?tau:0),mid=(a.angle+end)/2;
    if(fill&&!coastArcs.some(arc=>angleOnArc(mid,arc.start,arc.end)))edge(a,b,[a.point,b.point],[{ring:0,index:0,center:{x:0,y:0},radius:1,start:a.angle,end}]);
    if(degree.get(b)!%2)fill=!fill;
  }
  for(const n of nodes.values())if(n.edges.length!==2)fail('AMBIGUOUS_HORIZON_CLIP','Source boundaries touch the horizon ambiguously. Change the view slightly or inspect the source ring.','geometry');
  const visited=new Set<number>(),result:CurvedRing[]=[];
  for(let i=0;i<edges.length;i++){
    if(visited.has(i))continue;const first=edges[i]!,origin=first.a;let current=origin,next=i;const points:XY[]=[],arcs:ProjectedArc[]=[];
    for(let guard=0;guard<=edges.length;guard++){
      const e=edges[next]!,forward=e.a===current,part=forward?e.points:[...e.points].reverse(),partArcs=forward?e.arcs:e.arcs.map(a=>({...a,index:e.points.length-2-a.index,start:a.end,end:a.start}));
      const offset=points.length?points.length-1:0;if(!points.length)points.push(...part);else points.push(...part.slice(1));for(const a of partArcs)arcs.push({...a,index:a.index+offset});visited.add(next);current=forward?e.b:e.a;if(current===origin)break;const following=current.edges.find(index=>!visited.has(index));if(following===undefined)fail('OPEN_HORIZON_CLIP','Unable to close a clipped source boundary.','geometry');next=following;
    }
    if(points.length>1&&Math.hypot(points[0]!.x-points.at(-1)!.x,points[0]!.y-points.at(-1)!.y)<1e-12)points.pop();
    if(points.length>=2)result.push({points,arcs});
  }
  return result;
}
function polygonFromCurvedRings(outer:CurvedRing,holes:readonly CurvedRing[]):ProjectedPolygon{
  return {outer:outer.points,holes:holes.map(hole=>hole.points),bounds:boundsOfCurvedRing(outer.points,outer.arcs)!,arcs:[...outer.arcs,...holes.flatMap((hole,index)=>hole.arcs.map(arc=>({...arc,ring:index+1})))]};
}
export function clipSphericalPolygon(rings:readonly (readonly Position[])[],view:(p:Position)=>Vector3):readonly ProjectedPolygon[]{
  if(!rings.length)return [];const outers=clipSphericalRing(sampleGeographicLine(rings[0]!,true,view)),holes=rings.slice(1).flatMap(r=>clipSphericalRing(sampleGeographicLine(r,true,view)));
  return outers.map(outer=>polygonFromCurvedRings(outer,holes.filter(hole=>{
    const point=interiorAnchor([polygonFromCurvedRings(hole,[])]);
    return point&&insideCurvedRing(outer.points,point,outer.arcs,0);
  })));
}

/** Full-longitude chart bands are the intersection of two latitude conditions.
 * Their seam edges are identified on the sphere, so only their parallels and
 * strictly contained holes are boundaries of the derived visible fill. */
export function clipSphericalWorldBand(band:Readonly<{south:number;north:number}>,holes:readonly (readonly Position[])[],view:(p:Position)=>Vector3):readonly ProjectedPolygon[]{
  function cap(latitude:number,pole:1|-1):readonly CurvedRing[]{
    if(Math.abs(latitude)===90)return [];
    const ring=sampleGeographicLine(worldBandParallel(latitude),true,view);
    if(latitude!==0)return clipSphericalRing(ring);
    // The equator divides the sphere equally. The authored band tells us which
    // side is interior even when its boundary coincides with the view horizon.
    const axis=view([0,90*pole]);
    return clipSphericalRing(ring,point=>{
      const side=dot(axis,point);
      return side>epsilon?'inside':side< -epsilon?'outside':'boundary';
    });
  }
  const {south,north}=band;
  const outer=south>=0?cap(south,1)[0]:north<=0?cap(north,-1)[0]:circle();
  if(!outer)return [];
  return [polygonFromCurvedRings(outer,[
    ...(north>0?cap(north,1):[]),
    ...(south<0?cap(south,-1):[]),
    ...holes.flatMap(ring=>clipSphericalRing(sampleGeographicLine(ring,true,view)))
  ])];
}
export function clipSphericalLine(line:readonly Position[],view:(p:Position)=>Vector3):readonly (readonly XY[])[]{
  const sampled=sampleGeographicLine(line,false,view),parts:XY[][]=[];let current:XY[]=[];
  for(let i=0;i<sampled.length;i++){const b=sampled[i]!,bi=b[2]>=-epsilon;if(!i){if(bi)current.push({x:b[0],y:b[1]});continue;}const a=sampled[i-1]!,ai=a[2]>=-epsilon;if(ai!==bi){current.push(horizon(a,b));if(ai){if(current.length>1)parts.push(current);current=[];}}if(bi)current.push({x:b[0],y:b[1]});}
  if(current.length>1)parts.push(current);return parts;
}
/** Existing sampled horizon geometry with explicit source-parameter lineage. */
export function clipSphericalLineTracked(line:readonly Position[],view:(p:Position)=>Vector3,project?:(p:Position)=>Position):readonly import('./flow-lineage.js').TrackedLinePart<XY>[] {
  const sampled:Array<{vector:Vector3;parameter:number}>=[],denominator=Math.max(1,line.length-1);
  const push=(point:Position,parameter:number)=>{
    const vector=view(point);if(!vector||vector.length!==3||!vector.every(Number.isFinite)||Math.abs(Math.hypot(...vector)-1)>1e-8)fail('INVALID_HEMISPHERE_PROJECTION','Hemisphere view3D must return finite unit vectors.','projection.view3D');
    if(project){const projected=project(point);if(!projected||!projected.every(Number.isFinite)||Math.hypot(projected[0]-vector[0],projected[1]-vector[1])>1e-8)fail('INVALID_HEMISPHERE_PROJECTION','Hemisphere forward XY must match its unit view vector.','projection.forward');}
    if(!sampled.length||!equal(sampled.at(-1)!.vector,vector))sampled.push({vector,parameter});else sampled.at(-1)!.parameter=parameter;
  };
  for(let index=0;index<line.length;index++){
    const point=line[index]!;if(index){const a=line[index-1]!,raw=point[0]-a[0],dx=Math.abs(raw)>=359.999999?0:raw>180?raw-360:raw< -180?raw+360:raw,steps=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(point[1]-a[1]))/2));for(let step=1;step<steps;step++)push([a[0]+dx*step/steps,a[1]+(point[1]-a[1])*step/steps],(index-1+step/steps)/denominator);}push(point,index/denominator);
  }
  const parts:import('./flow-lineage.js').TrackedLinePart<XY>[]=[];let current:XY[]=[],start=0,end=0,startCut:'none'|'horizon'='none';
  const finish=(endCut:'none'|'horizon')=>{if(current.length>1)parts.push({points:current,sourceRange:[start,end],startCut,endCut});};
  for(let index=0;index<sampled.length;index++){
    const b=sampled[index]!,bi=b.vector[2]>=-epsilon;if(!index){if(bi){current.push({x:b.vector[0],y:b.vector[1]});start=end=b.parameter;}continue;}
    const a=sampled[index-1]!,ai=a.vector[2]>=-epsilon;
    if(ai!==bi){const s=Math.max(0,Math.min(1,a.vector[2]/(a.vector[2]-b.vector[2]))),parameter=a.parameter+s*(b.parameter-a.parameter);current.push(horizon(a.vector,b.vector));if(ai){end=parameter;finish('horizon');current=[];}else {start=parameter;startCut='horizon';}}
    if(bi){current.push({x:b.vector[0],y:b.vector[1]});end=b.parameter;}
  }finish('none');return parts;
}
