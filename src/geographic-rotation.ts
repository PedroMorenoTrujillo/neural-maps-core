import type {Position,Projection} from './types.js';
import {projectionOperations} from './projection.js';
import {fail} from './validation.js';
import {classifySphericalPolygon,polarPolygonView} from './polar-polygon.js';
import {authoredWorldBand} from './world-band.js';
import {geographicRingView} from './geo-rings.js';

/** A tilted longitude chart is distinct from a genuinely planar projection. */
export const hasGeographicTilt=(projection:Projection):boolean=>projection.clip==='antimeridian'&&!!(projection.options.rotation?.[1]||projection.options.rotation?.[2]);
const unwrap=(longitude:number,reference:number)=>longitude+360*Math.round((reference-longitude)/360);
const unsupported=(path:string):never=>fail('UNSUPPORTED_ROTATED_GEOMETRY','This tilted projection requires an unambiguous longitude chart; use Orthographic or an untilted projection for this pole-crossing or complement geometry.',path);

/** Interpolate authored geographic segments before rotating their samples. A
 * straight segment in the source chart is not straight in the rotated chart.
 * Canonical endpoint order preserves the same samples on shared source edges.
 * Subdivide further near the rotated poles and fail rather than guess a cut. */
export function rotateGeographicPath(path:readonly Position[],projection:Projection,budget:()=>void,diagnosticPath:string,sourceParameters?:number[]):Position[]{
 const rotate=projectionOperations(projection).rotate,out:Position[]=[];
 const sample=(point:Position):Position=>{budget();const result=rotate(point);if(Math.abs(result[1])>=89.999999)unsupported(diagnosticPath);return result;};
 if(!path.length)return out;
 out.push(sample(path[0]!));sourceParameters?.push(0);const denominator=Math.max(1,path.length-1);
 for(let i=1;i<path.length;i++){
  const a=path[i-1]!,b=path[i]!,reverse=a[0]>b[0]||a[0]===b[0]&&a[1]>b[1],origin=reverse?b:a,target=reverse?a:b;
  const dx=unwrap(target[0],origin[0])-origin[0],dy=target[1]-origin[1];
  const at=(t:number):Position=>[origin[0]+dx*t,origin[1]+dy*t];
  const endpoints:Position[]=[sample(origin)],parameters:number[]=[0];
  function visit(t0:number,p0:Position,t1:number,p1:Position,depth:number):void{
   const middle=(t0+t1)/2,pm=sample(at(middle)),end=unwrap(p1[0],p0[0]),center=(p0[0]+end)/2;
   const error=Math.max(Math.abs(unwrap(pm[0],center)-center),Math.abs(pm[1]-(p0[1]+p1[1])/2));
   if(Math.max(Math.abs(dx),Math.abs(dy))*(t1-t0)<=1&&Math.abs(end-p0[0])<30&&error<=.0001){endpoints.push(p1);parameters.push(t1);return;}
   if(depth>=22)unsupported(diagnosticPath);
   visit(t0,p0,middle,pm,depth+1);visit(middle,pm,t1,p1,depth+1);
  }
  visit(0,endpoints[0]!,1,sample(target),0);
  if(reverse){endpoints.reverse();parameters.reverse();}
  // Use exact original endpoints, avoiding different wrapped evaluation of a shared vertex.
  endpoints[endpoints.length-1]=sample(b);
  for(let j=1;j<endpoints.length;j++){out.push(endpoints[j]!);sourceParameters?.push((i-1+(reverse?1-parameters[j]!:parameters[j]!))/denominator);}
 }
 return out;
}

/** Recut an already sampled single-pole coast at a meridian that intersects
 * the closed boundary exactly once. Choosing that meridian eliminates the
 * arbitrary-source-start span >360° rejection without guessing a complement.
 * The directed source ring and pole membership have already been checked.
 * A fixed-grid difference count keeps the candidate search linear in vertices. */
function recutPolarCoast(ring:readonly Position[],pole:number,budget:()=>void,acceptCut:(cut:number,winding:number)=>boolean=()=>true,requiredCut?:number):Position[]{
 const lifted:Position[]=[ring[0]!];
 for(let i=1;i<ring.length;i++){const p=ring[i]!;lifted.push([unwrap(p[0],lifted.at(-1)![0]),p[1]]);}
 const winding=Math.round((lifted.at(-1)![0]-lifted[0]![0])/360);
 if(Math.abs(winding)!==1||Math.abs(lifted.at(-1)![0]-lifted[0]![0]-winding*360)>1e-8||ring.some(p=>p[1]*pole<=0||Math.abs(p[1])>=90))unsupported('geometry');
 const crossing=(cut:number)=>{let selected:{index:number;position:Position}|undefined;
  for(let i=1;i<lifted.length;i++){budget();const a=lifted[i-1]!,b=lifted[i]!,x=unwrap(cut,(a[0]+b[0])/2);if(Math.abs(x-a[0])<1e-9||Math.abs(x-b[0])<1e-9)return;
   if(x>Math.min(a[0],b[0])&&x<Math.max(a[0],b[0])){if(selected)return;selected={index:i,position:[x,a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0])]};}
  }return selected;
 };
 // Prefer the actual map seam, avoiding internal virtual cuts whenever possible.
 let chosen=requiredCut===undefined?(acceptCut(-180,winding)?crossing(-180):undefined):crossing(requiredCut);
 if(requiredCut!==undefined&&!chosen)return unsupported('geometry');
 if(!chosen){const counts=new Int32Array(361),forbidden=new Uint8Array(360),mod=(i:number)=>((i%360)+360)%360;
  for(let i=1;i<lifted.length;i++){budget();const a=lifted[i-1]![0]+179.5,b=lifted[i]![0]+179.5;for(const x of [a,b])if(Math.abs(x-Math.round(x))<1e-9)forbidden[mod(Math.round(x))]=1;
   const first=Math.floor(Math.min(a,b))+1,last=Math.ceil(Math.max(a,b))-1;if(first>last)continue;
   const start=mod(first),end=mod(last);counts[start]=counts[start]!+1;counts[end+1]=counts[end+1]!-1;if(start>end){counts[0]=counts[0]!+1;counts[360]=counts[360]!-1;}
  }
  let count=0;for(let i=0;i<360;i++){count+=counts[i]!;if(count===1&&!forbidden[i]&&acceptCut(i-179.5,winding)){chosen=crossing(i-179.5);if(chosen)break;}}
 }
 if(!chosen)return unsupported('geometry');
 const first=chosen.position,last:Position=[first[0]+360*winding,first[1]],result:Position[]=[first];
 for(let i=chosen.index;i<lifted.length;i++)result.push(lifted[i]!);
 for(let i=1;i<chosen.index;i++){const p=lifted[i]!;result.push([p[0]+360*winding,p[1]]);}
 result.push(last);
 if(result.some(p=>p[0]<Math.min(first[0],last[0])-1e-8||p[0]>Math.max(first[0],last[0])+1e-8))unsupported('geometry');
 result.push([last[0],pole*90],[first[0],pole*90],first);
 return result;
}

/** Only classify rotated representations supported by the existing polygon
 * model: ordinary charts, single polar caps and the literal entire sphere.
 * Full-width partial bands, winding holes and ambiguous complements must not
 * be silently converted into their opposite land. */
export function rotateGeographicPolygon(rings:readonly (readonly Position[])[],projection:Projection,budget:()=>void):readonly (readonly Position[])[]{
 const band=authoredWorldBand(rings[0]);
 if(band){if(band.south===-90&&band.north===90&&rings.length===1)return rings;unsupported('geometry');}
 const source=classifySphericalPolygon(rings);
 if(source.kind==='unsupported')unsupported('geometry');
 // This recognized two-ring representation authors the narrow excluded cap
 // first, then the coast of the same pole in the opposite direction. Its
 // actual land is the smaller coastal cap minus the tiny excluded cap. Both
 // original boundaries remain unchanged; only fill roles are normalized.
 const boundaries=source.kind==='polar-band'?[rings[1]!,rings[0]!]:rings;
 const sourceRings=source.kind==='polar-band'?boundaries.map(ring=>polarPolygonView([ring])[0]!):source.kind==='polar-cap'?polarPolygonView(rings):rings;
 // Check both rotated poles in the authored chart, not merely the latitude
 // of transformed vertices. A ring enclosing both poles can have zero
 // winding and would otherwise be rendered as its complementary land.
 const insideRing=(ring:readonly Position[],point:Position):boolean=>{
  const chart=geographicRingView(ring).points;let min=Infinity,max=-Infinity;for(const p of chart){min=Math.min(min,p[0]);max=Math.max(max,p[0]);}
  const x=unwrap(point[0],(min+max)/2),y=point[1];let inside=false;
  for(let i=0,j=chart.length-1;i<chart.length;j=i++){const a=chart[j]!,b=chart[i]!;const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));if(Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy)<1e-7)unsupported('geometry');if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}
  return inside;
 };
 const {unrotate}=projectionOperations(projection),poleInside=(latitude:number)=>{const point=unrotate([0,latitude]);return sourceRings.map(ring=>insideRing(ring,point));};
 const northRings=poleInside(90),southRings=poleInside(-90),north=northRings[0]&&!northRings.slice(1).some(Boolean),south=southRings[0]&&!southRings.slice(1).some(Boolean);
 const rotated=boundaries.map(ring=>rotateGeographicPath(ring,projection,budget,'geometry'));
 const result=classifySphericalPolygon(rotated);
 if(result.kind==='polar-band'||north&&south)unsupported('geometry');
 if(result.kind==='unsupported'){
  const outerNorth=!!northRings[0],outerSouth=!!southRings[0];if(outerNorth===outerSouth)return unsupported('geometry');
  const holeKinds=rotated.slice(1).map(ring=>classifySphericalPolygon([ring]).kind),pole=outerNorth?1:-1;
  if(holeKinds.some((kind,i)=>kind!=='ordinary'&&!(kind==='polar-cap'&&(pole===1?northRings:southRings)[i+1])))return unsupported('geometry');
  const holeFits=(ring:readonly Position[],cut:number,winding:number)=>{const west=Math.min(cut,cut+360*winding),east=Math.max(cut,cut+360*winding),view=geographicRingView(ring,(west+east)/2).points;return view.every(p=>{budget();return p[0]>=west-1e-8&&p[0]<=east+1e-8;});};
  const exterior=recutPolarCoast(rotated[0]!,pole,budget,(cut,winding)=>rotated.slice(1).every((ring,i)=>holeKinds[i]!=='ordinary'||holeFits(ring,cut,winding))),cut=exterior[0]![0],winding=Math.round((exterior.at(-3)![0]-cut)/360),west=Math.min(cut,cut+360*winding),east=Math.max(cut,cut+360*winding);
  const holes=rotated.slice(1).map((ring,i)=>{if(holeKinds[i]==='ordinary')return geographicRingView(ring,(west+east)/2).points;
   const cap=recutPolarCoast(ring,pole,budget,undefined,cut),minimum=Math.min(cap[0]![0],cap.at(-3)![0]),shift=west-minimum;return cap.map(([x,y]):Position=>[x+shift,y]);});
  if(holes.some(ring=>ring.some(p=>p[0]<west-1e-8||p[0]>east+1e-8)))return unsupported('geometry');
  return [exterior,...holes];
 }
 if(result.kind==='ordinary'&&(north||south)||result.kind==='polar-cap'&&!(north!==south&&Math.sign(rotated[0]![0]![1])===(north?1:-1)))unsupported('geometry');
 return result.kind==='polar-cap'?polarPolygonView(rotated):rotated;
}
