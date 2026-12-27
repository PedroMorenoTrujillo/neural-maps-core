import type {Position} from './types.js';
import {fail} from './validation.js';

type Rings=readonly (readonly Position[])[];
interface PolarPolygonLimits {readonly maxVertices?:number;}
const same=(a:Position,b:Position)=>a[0]===b[0]&&a[1]===b[1];
const seam=(longitude:number)=>Math.abs(longitude)===180;

/**
 * An internal drawing view for one specifically recognizable spherical complement.
 *
 * Some clockwise-exterior world sources encode a polar land band as a full-turn
 * constant-latitude exterior, whose right-hand interior is almost the whole sphere,
 * and an oppositely wound coastal hole, whose left-hand interior is its complement.
 * The planar exterior alone has zero area. In a longitude chart the actual filled
 * band is the coast followed by the cap, joined ONLY at the antimeridian cut.
 * Those two virtual cut edges are not new geographic coasts.
 *
 * Recognition requires exactly two closed rings, one complete monotone cap turn,
 * opposite coastal winding, a shared antimeridian start, and a coast wholly in
 * the same open hemisphere between the equator and cap. Other spherical polygons,
 * reversed conventions, extra holes, multiple turns and ambiguous seam traversals
 * retain their original representation. Source topology validation still applies;
 * this helper is not a spherical validity certificate and does not clear reports.
 *
 * Work and allocations are linear and bounded. Raw rings/vertices remain untouched.
 * The literal cap is retained: this never extends a -89.999 degree source to -90.
 */
function derivePolarBand(input:Rings,limits:PolarPolygonLimits={}):Rings{
 if(input.length!==2)return input;const cap=input[0]!,coast=input[1]!;
 const max=limits.maxVertices??8_000_000;
 if(!Number.isInteger(max)||max<0||max>8_000_000||cap.length+coast.length+1>max)fail('POLAR_POLYGON_BUDGET','Polar drawing view exceeds its vertex budget.','geometry');
 if(cap.length<4||coast.length<4||!same(cap[0]!,cap.at(-1)!)||!same(coast[0]!,coast.at(-1)!))return input;
 const latitude=cap[0]![1],pole=Math.sign(latitude);
 if(!Number.isFinite(latitude)||!pole||Math.abs(latitude)>=90||!seam(cap[0]![0])||!seam(coast[0]![0]))return input;
 const lift=(ring:readonly Position[],isCap:boolean):Position[]|undefined=>{
  let previous=ring[0]![0],minimum=previous,maximum=previous;const out:Position[]=[];
  for(let i=0;i<ring.length;i++){
   const p=ring[i]!,x=p[0],y=p[1];if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>90)return;
   if(isCap?y!==latitude:y*pole<=0||y*pole>=latitude*pole)return;
   let longitude=x,delta=x-previous;if(delta>180)longitude-=360;else if(delta< -180)longitude+=360;
   // previous may have moved to an adjacent longitude chart after the seam.
   longitude+=360*Math.round((previous-longitude)/360);delta=longitude-previous;
   if(Math.abs(delta)>=180||isCap&&i&&delta*pole<0)return;
   previous=longitude;minimum=Math.min(minimum,longitude);maximum=Math.max(maximum,longitude);out.push([longitude,y]);
  }
  const winding=(out.at(-1)![0]-out[0]![0])/360;
  if(Math.abs(winding-(isCap?pole:-pole))>1e-10||maximum-minimum>360+1e-8)return;
  // The chart must end at its opposite cut, without going beyond either cut.
  if(Math.abs(out[0]![0])!==180||Math.abs(out.at(-1)![0]-out[0]![0])<359.999999)return;
  return out;
 };
 const capView=lift(cap,true),coastView=lift(coast,false);if(!capView||!coastView)return input;
 const shift=coastView.at(-1)![0]-capView[0]![0];
 if(Math.abs(shift/360-Math.round(shift/360))>1e-10||Math.abs(capView.at(-1)![0]+shift-coastView[0]![0])>1e-8)return input;
 const ring:Position[]=[];
 for(const point of coastView)ring.push(Object.freeze(point));
 for(const [x,y]of capView)ring.push(Object.freeze([x+shift,y]) as Position);
 ring.push(ring[0]!);return Object.freeze([Object.freeze(ring)]);
}


export type SphericalPolygonKind='ordinary'|'polar-cap'|'polar-band'|'unsupported';
export interface SphericalPolygonClassification {readonly kind:SphericalPolygonKind;readonly reason:string|undefined;}
interface RingScan {readonly winding:number;readonly span:number;readonly pole:number;readonly latitude:number;readonly constantLatitude:boolean;readonly monotone:boolean;readonly first:number;readonly last:number;readonly ambiguousStep:boolean;}
function scanRing(ring:readonly Position[]):RingScan|undefined{
 if(ring.length<4||!same(ring[0]!,ring.at(-1)!))return;let previous=ring[0]![0],minimum=previous,maximum=previous,pole=0,monotone=true,ambiguousStep=false;const latitude=ring[0]![1];let constantLatitude=true;
 for(let i=0;i<ring.length;i++){const [x,y]=ring[i]!;if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>90)return;const sign=Math.sign(y);if(!i)pole=sign;else if(sign!==pole)pole=0;constantLatitude&&=y===latitude;
  let longitude=x;while(longitude-previous>180)longitude-=360;while(longitude-previous< -180)longitude+=360;const delta=longitude-previous;if(Math.abs(delta)>=180)ambiguousStep=true;if(i&&delta*Math.sign(latitude)<0)monotone=false;previous=longitude;minimum=Math.min(minimum,longitude);maximum=Math.max(maximum,longitude);
 }
 return {winding:(previous-ring[0]![0])/360,span:maximum-minimum,pole:Math.abs(latitude)<90?pole:0,latitude,constantLatitude,monotone,first:ring[0]![0],last:previous,ambiguousStep};
}
/** Metadata-only recognition. It never treats every winding ring as a renderable complement. */
export function classifySphericalPolygon(input:Rings,limits:PolarPolygonLimits={}):SphericalPolygonClassification{
 const maximum=limits.maxVertices??8_000_000;let count=0;if(!Number.isInteger(maximum)||maximum<0||maximum>8_000_000)fail('POLAR_POLYGON_BUDGET','Expected a bounded polar source budget.','geometry');
 const scans:RingScan[]=[];for(const ring of input){count+=ring.length;if(count>maximum)fail('POLAR_POLYGON_BUDGET','Polar source inspection exceeds its vertex budget.','geometry');const scanned=scanRing(ring);if(!scanned)return {kind:'unsupported',reason:'The spherical source has an ambiguous or malformed ring.'};scans.push(scanned);}
 if(!scans.some(scan=>Math.abs(scan.winding)>.5))return {kind:'ordinary',reason:undefined};
 if(input.length===1){const scan=scans[0]!;if(!scan.ambiguousStep&&Math.abs(Math.abs(scan.winding)-1)<=1e-10&&scan.span<=360+1e-8&&scan.pole&&input[0]!.every(point=>point[1]*scan.pole>0&&Math.abs(point[1])<90))return {kind:'polar-cap',reason:undefined};}
 if(input.length===2){const cap=scans[0]!,coast=scans[1]!,pole=Math.sign(cap.latitude);if(!cap.ambiguousStep&&!coast.ambiguousStep&&cap.constantLatitude&&cap.monotone&&pole&&Math.abs(cap.latitude)<90&&Math.abs(cap.winding-pole)<=1e-10&&Math.abs(coast.winding+pole)<=1e-10&&cap.span<=360+1e-8&&coast.span<=360+1e-8&&seam(cap.first)&&seam(coast.first)&&input[1]!.every(point=>point[1]*pole>0&&point[1]*pole<cap.latitude*pole)&&Math.abs((coast.last-cap.first)/360-Math.round((coast.last-cap.first)/360))<=1e-10&&Math.abs(cap.last+coast.last-cap.first-coast.first)<=1e-8)return {kind:'polar-band',reason:undefined};}
 return {kind:'unsupported',reason:'This winding polygon has no supported unambiguous polar-cap or bounded-band representation.'};
}
function derivePolarCap(input:Rings,maximum:number):Rings{
 const coast=input[0]!;if(coast.length+3>maximum)fail('POLAR_POLYGON_BUDGET','Polar cap derivation exceeds its vertex budget.','geometry');let previous=coast[0]![0];const ring:Position[]=[];
 for(const [x,y]of coast){let longitude=x;while(longitude-previous>180)longitude-=360;while(longitude-previous< -180)longitude+=360;ring.push(Object.freeze([longitude,y]) as Position);previous=longitude;}
 const pole=Math.sign(coast[0]![1])*90;ring.push(Object.freeze([previous,pole]) as Position,Object.freeze([ring[0]![0],pole]) as Position,ring[0]!);return Object.freeze([Object.freeze(ring)]);
}
/** Derived fill only: original rings and source strokes retain their exact source coordinates. */
export function polarPolygonView(input:Rings,limits:PolarPolygonLimits={}):Rings{
 const classification=classifySphericalPolygon(input,limits);if(classification.kind==='polar-band')return derivePolarBand(input,limits);if(classification.kind==='polar-cap')return derivePolarCap(input,limits.maxVertices??8_000_000);return input;
}
