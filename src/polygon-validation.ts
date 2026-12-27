import type {Bounds,CoordinateSpace,Position} from './types.js';
import {spatialIndex} from './spatial.js';
import {fail} from './validation.js';
import {geographicRingView} from './geo-rings.js';
import {classifySphericalPolygon} from './polar-polygon.js';
import {authoredWorldBand} from './world-band.js';


export type MapTopologyAmbiguityReason='quantized-self-intersection'|'spherical-ring-winding'|'nonproper-boundary-contact';
export interface MapTopologySample {readonly featureId:string;readonly path:string;readonly reason:MapTopologyAmbiguityReason;}
export interface MapTopologyReport {
 readonly schema:'neural-map-topology-report/1';readonly scope:'source';readonly coordinateSpace:CoordinateSpace;
 readonly quantization:Position|undefined;readonly polygons:number;readonly rings:number;readonly zeroAreaRings:number;
 readonly seamClosures:number;readonly sphericalPolygons:number;readonly recognizedSphericalPolygons:number;readonly unsupportedSphericalPolygons:number;readonly quantizedSelfIntersections:number;readonly nonProperContacts:number;
 readonly ambiguous:boolean;readonly samples:readonly MapTopologySample[];readonly samplesTruncated:boolean;
 readonly work:Readonly<{visits:number;comparisons:number;maxVisits:number;maxComparisons:number}>;
}

// The same immutable single-ring polygons are read during projection.
const unclippedRings=new WeakSet<readonly (readonly Position[])[]>();
export const isUnclippedSourceRing=(rings:readonly (readonly Position[])[])=>unclippedRings.has(rings);

interface RingInfo {readonly points:readonly Position[];readonly bounds:Bounds;readonly areaPossible:boolean;readonly winding:number;readonly seamClosures:number;}
interface Segment extends Bounds {readonly index:number;readonly a:Position;readonly b:Position;readonly ring:number;readonly edge:number;}
/** Internal testable work limits. The preparation API uses the fixed defaults. */
interface PolygonValidationLimits {readonly maxVisits?:number;readonly maxComparisons?:number;readonly quantization?:Position;}
const same=(a:Position,b:Position)=>a[0]===b[0]&&a[1]===b[1];
/** Roundoff-sized determinants remain ambiguous; no fixed degree epsilon erases small source islands. */
function orientation(a:Position,b:Position,c:Position):-1|0|1{
 const abx=b[0]-a[0],aby=b[1]-a[1],acx=c[0]-a[0],acy=c[1]-a[1],left=abx*acy,right=aby*acx,det=left-right,error=(Math.abs(left)+Math.abs(right))*Number.EPSILON*8;
 return Math.abs(det)<=error?0:det<0?-1:1;
}
function workingRing(input:readonly Position[],space:CoordinateSpace,align?:number):RingInfo{
 const geographic=space==='geographic'?geographicRingView(input,align):undefined,points=geographic?.points??input;
 let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
 for(let i=0;i<points.length;i++){const point=points[i]!,x=point[0],y=point[1];left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
 const a=points[0]!,b=points.find(p=>!same(p,a));let areaPossible=false;if(b)for(const c of points)if(orientation(a,b,c)!==0){areaPossible=true;break;}
 return {points,bounds:{left,top,right,bottom},areaPossible,winding:geographic?.winding??0,seamClosures:geographic?.seamClosures??0};
}
const includes=(outer:Bounds,inner:Bounds)=>inner.left>=outer.left&&inner.right<=outer.right&&inner.top>=outer.top&&inner.bottom<=outer.bottom;
const on=(a:Position,b:Position,p:Position)=>p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);

/** Bounded source-topology guard, not geometry repair or a global spherical validity certificate. */
export function createPolygonValidator(space:CoordinateSpace,limits:PolygonValidationLimits={}){
 const quantization=limits.quantization;
 const uncertain=(a:Position,b:Position,p:Position):boolean=>{
  if(!quantization)return false;const ax=(a[0]-p[0])/quantization[0],ay=(a[1]-p[1])/quantization[1],dx=(b[0]-a[0])/quantization[0],dy=(b[1]-a[1])/quantization[1];let distance=Infinity;
  const sample=(t:number)=>{if(Number.isFinite(t)){t=Math.max(0,Math.min(1,t));distance=Math.min(distance,Math.max(Math.abs(ax+t*dx),Math.abs(ay+t*dy)));}};
  sample(0);sample(1);sample(-ax/dx);sample(-ay/dy);sample(-(ax-ay)/(dx-dy));sample(-(ax+ay)/(dx+dy));return distance<=.5+1e-10;
 };
 const maxVisits=limits.maxVisits??128_000_000,maxComparisons=limits.maxComparisons??8_000_000;let visits=0,comparisons=0,polygons=0,ringCount=0,zeroAreaRings=0,seamClosures=0,sphericalPolygons=0,recognizedSphericalPolygons=0,unsupportedSphericalPolygons=0,quantizedSelfIntersections=0,nonProperContacts=0,ambiguities=0;const samples:MapTopologySample[]=[];const boundaryIds=new Set<string>();
 const note=(featureId:string,path:string,reason:MapTopologyAmbiguityReason)=>{ambiguities++;if(samples.length<32)samples.push(Object.freeze({featureId,path,reason}));};
 let path='geometry';const charge=()=>{if(++visits>maxVisits)fail('POLYGON_VALIDATION_BUDGET','Polygon validation exceeded its source-wide index/edge work budget.',path);};
 const compare=()=>{if(++comparisons>maxComparisons)fail('POLYGON_VALIDATION_BUDGET','Polygon validation exceeded its source-wide intersection budget.',path);};
 const validate=(input:readonly (readonly Position[])[],at:string,featureId=''):boolean=>{
  path=at;const outer=workingRing(input[0]!,space),align=(outer.bounds.left+outer.bounds.right)/2,rings=[outer,...input.slice(1).map(ring=>workingRing(ring,space,align))],spherical=rings.some(ring=>ring.winding!==0);polygons++;ringCount+=rings.length;zeroAreaRings+=rings.filter(ring=>!ring.areaPossible).length;seamClosures+=rings.reduce((sum,ring)=>sum+ring.seamClosures,0);if(spherical){sphericalPolygons++;note(featureId,at,'spherical-ring-winding');const classification=classifySphericalPolygon(input);if(classification.kind==='polar-cap'||classification.kind==='polar-band'){recognizedSphericalPolygons++;boundaryIds.add(featureId);}else if(classification.kind==='unsupported')unsupportedSphericalPolygons++;}
  if(space==='geographic'){
   if(authoredWorldBand(input[0]))boundaryIds.add(featureId);
   else if(input.length===1&&!spherical&&outer.points===input[0]&&Math.floor((outer.bounds.left+180)/360)===0&&Math.floor((outer.bounds.right+180-1e-10)/360)===0)unclippedRings.add(input);
  }
  // Closed quantized zero-area rings remain in source data and do not fabricate filled area.
  for(let i=1;i<rings.length;i++){const hole=rings[i]!;if(!spherical&&hole.areaPossible&&(!outer.areaPossible||!includes(outer.bounds,hole.bounds)))fail('POLYGON_HOLE_OUTSIDE','A polygon hole lies outside its source exterior.',at+'['+i+']');}
  const segments:Segment[]=[];
  for(let ring=0;ring<rings.length;ring++){const info=rings[ring]!;if(!info.areaPossible)continue;const points=info.points;for(let i=1;i<=points.length;i++){const a=points[i-1]!,b=points[i%points.length]!;if(same(a,b)||space==='geographic'&&Math.abs(a[0]-b[0])>=359.999999&&Math.abs(a[1]-b[1])<1e-9)continue;segments.push({a,b,ring,edge:i-1,index:segments.length,left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),top:Math.min(a[1],b[1]),bottom:Math.max(a[1],b[1])});}}
  if(!segments.length)return !spherical;
  const boundaryEdges=new Map<number,Set<number>>();let boundaryChecks=0;const boundary=(edge:number,other:number)=>{let targets=boundaryEdges.get(edge);if(!targets){targets=new Set();boundaryEdges.set(edge,targets);}if(!targets.has(other)){if(++boundaryChecks>262144)fail('POLYGON_VALIDATION_BUDGET','Polygon contacts exceed the bounded boundary-check budget.',at);targets.add(other);}};
  function checkPair(i:number,j:number){
    const a=segments[i]!,b=segments[j]!;
    if(a.ring===b.ring&&(Math.abs(a.edge-b.edge)===1||a.edge===0&&b.edge===rings[a.ring]!.points.length-2))return;
    compare();
    const abC=orientation(a.a,a.b,b.a),abD=orientation(a.a,a.b,b.b),cdA=orientation(b.a,b.b,a.a),cdB=orientation(b.a,b.b,a.b);
    if(abC!==0&&abD!==0&&abC!==abD&&cdA!==0&&cdB!==0&&cdA!==cdB){
     if(a.ring===b.ring&&(uncertain(a.a,a.b,b.a)||uncertain(a.a,a.b,b.b)||uncertain(b.a,b.b,a.a)||uncertain(b.a,b.b,a.b))){quantizedSelfIntersections++;note(featureId,at+'['+a.ring+']','quantized-self-intersection');}
     else fail(a.ring===b.ring?'POLYGON_SELF_INTERSECTION':'POLYGON_RING_INTERSECTION',a.ring===b.ring?'A polygon ring has a proper self-intersection at source edges '+a.edge+' and '+b.edge+'.':'Polygon ring boundaries cross.',at+'['+a.ring+']');
    }
    if(a.ring!==b.ring&&a.ring>0&&b.ring>0&&abC===0&&abD===0&&cdA===0&&cdB===0){const axis=Math.abs(a.b[0]-a.a[0])>=Math.abs(a.b[1]-a.a[1])?0:1;if(Math.min(Math.max(a.a[axis],a.b[axis]),Math.max(b.a[axis],b.b[axis]))>Math.max(Math.min(a.a[axis],a.b[axis]),Math.min(b.a[axis],b.b[axis])))fail('POLYGON_HOLES_OVERLAP','Polygon holes share an overlapping boundary.',at+'['+a.ring+']');}
    if(abC===0&&on(a.a,a.b,b.a)||abD===0&&on(a.a,a.b,b.b)||cdA===0&&on(b.a,b.b,a.a)||cdB===0&&on(b.a,b.b,a.b)){nonProperContacts++;note(featureId,at+'['+a.ring+']','nonproper-boundary-contact');if(!spherical&&a.ring!==b.ring){if(a.ring>0)boundary(i,b.ring);if(b.ring>0)boundary(j,a.ring);}}
  }
  // Sweep simple exteriors while their edge boxes are sparse. Dense tails use
  // the same spatial index as polygons with holes.
  let swept:Uint8Array|undefined;
  if(rings.length===1&&segments.length<=65536){
   const ordered=segments.slice().sort((a,b)=>a.left-b.left);
   // Detailed coastlines can exhaust the short sweep before the narrow boxes separate again.
   const visitsPerEdge=segments.length>8192?48:16;
   let remaining=ordered.length*visitsPerEdge,offset=0;
   for(;offset<ordered.length&&remaining>0;offset++){
    charge();
    const a=ordered[offset]!,i=a.index;
    for(let next=offset+1;next<ordered.length;next++){
     charge();remaining--;
     const b=ordered[next]!,j=b.index;
     if(b.left>a.right)break;
     if(b.top<=a.bottom&&b.bottom>=a.top)checkPair(Math.min(i,j),Math.max(i,j));
    }
   }
   if(offset===ordered.length)return !spherical;
   swept=new Uint8Array(segments.length);
   for(let index=0;index<offset;index++)swept[ordered[index]!.index]=1;
  }
  const index=spatialIndex(segments),candidates:number[]=[],stack:number[]=[];
  for(let i=0;i<segments.length;i++){
   if(swept?.[i])continue;
   charge();
   for(const j of index.queryInto(segments[i]!,candidates,stack,charge))if(j>i&&!swept?.[j])checkPair(i,j);
  }
  function location(ring:number,p:Position):-1|0|1{
   const bounds=rings[ring]!.bounds;if(p[0]<bounds.left||p[0]>bounds.right||p[1]<bounds.top||p[1]>bounds.bottom)return -1;let inside=false,boundary=false;
   // Ray parity and boundary contact do not depend on candidate order.
   for(const j of index.queryInto({left:p[0],right:bounds.right,top:p[1],bottom:p[1]},candidates,stack,charge)){
    const segment=segments[j]!;
    if(segment.ring!==ring)continue;
    charge();
    const {a,b}=segment,turn=orientation(a,b,p);
    if(turn===0&&on(a,b,p)){boundary=true;continue;}
    if((a[1]>p[1])!==(b[1]>p[1])&&(b[1]>a[1]?turn>0:turn<0))inside=!inside;
   }
   return boundary?0:inside?1:-1;
  }
  if(!spherical)for(let i=1;i<rings.length;i++){const hole=rings[i]!;if(!hole.areaPossible)continue;for(const p of hole.points){charge();if(location(0,p)<0)fail('POLYGON_HOLE_OUTSIDE','A polygon hole lies outside its source exterior.',at+'['+i+']');}}
  // A hole edge can leave a concave exterior exactly through source vertices,
  // without a proper segment crossing or an exterior hole vertex. Check each
  // touched edge's open intervals, with a bounded local list of split points.
  for(const [edgeIndex,targets] of boundaryEdges)for(const target of targets){const edge=segments[edgeIndex]!,cuts=new Set<number>([0,1]),axis=Math.abs(edge.b[0]-edge.a[0])>=Math.abs(edge.b[1]-edge.a[1])?0:1,denominator=edge.b[axis]-edge.a[axis];
   for(const candidate of index.query(segments[edgeIndex]!,charge)){const exterior=segments[candidate]!;if(exterior.ring!==target)continue;compare();for(const p of [exterior.a,exterior.b])if(orientation(edge.a,edge.b,p)===0&&on(edge.a,edge.b,p)){cuts.add((p[axis]-edge.a[axis])/denominator);if(cuts.size>4096)fail('POLYGON_VALIDATION_BUDGET','A polygon edge exceeds its boundary split budget.',at+'['+edge.ring+']');}}
   const ordered=[...cuts].sort((a,b)=>a-b);for(let i=1;i<ordered.length;i++){charge();const t=(ordered[i-1]!+ordered[i]!)/2,p:Position=[edge.a[0]+(edge.b[0]-edge.a[0])*t,edge.a[1]+(edge.b[1]-edge.a[1])*t];const located=location(target,p);if(target===0&&located<0)fail('POLYGON_HOLE_OUTSIDE','A polygon hole edge leaves its source exterior.',at+'['+edge.ring+']');if(target>0&&located>0)fail('POLYGON_HOLES_OVERLAP','Polygon holes overlap between boundary contact points.',at+'['+edge.ring+']');}
  }
  if(!spherical&&rings.length>2){const ringIndex=spatialIndex(rings.map((ring,i)=>i&&ring.areaPossible?ring.bounds:undefined));
   function representative(subject:number,container:number):number{for(const p of rings[subject]!.points){charge();const result=location(container,p);if(result!==0)return result;}return 0;}
   for(let i=1;i<rings.length;i++){const a=rings[i]!;if(!a.areaPossible)continue;for(const j of ringIndex.query(a.bounds,charge)){if(j<=i)continue;compare();const b=rings[j]!;if(includes(a.bounds,b.bounds)&&representative(j,i)>0||includes(b.bounds,a.bounds)&&representative(i,j)>0)fail('POLYGON_HOLES_OVERLAP','Polygon holes cannot contain or overlap one another.',at+'['+i+']');}}
  }
  return !spherical;
 };
 return Object.assign(validate,{getBoundaryFeatureIds:():ReadonlySet<string>=>boundaryIds,getReport:():MapTopologyReport=>Object.freeze({schema:'neural-map-topology-report/1',scope:'source',coordinateSpace:space,quantization:quantization?Object.freeze([...quantization]) as Position:undefined,polygons,rings:ringCount,zeroAreaRings,seamClosures,sphericalPolygons,recognizedSphericalPolygons,unsupportedSphericalPolygons,quantizedSelfIntersections,nonProperContacts,ambiguous:ambiguities>0,samples:Object.freeze([...samples]),samplesTruncated:ambiguities>samples.length,work:Object.freeze({visits,comparisons,maxVisits,maxComparisons})})});
}
