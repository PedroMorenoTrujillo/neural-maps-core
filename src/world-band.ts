import type {Position} from './types.js';
/** Recognize only a literal four-corner longitude-chart rectangle covering the full
 * -180..180 interval. Opposite seam corners coincide on the sphere: passing this
 * chart ring to the ordinary hemisphere clipper can erase its entire filled band.
 *
 * This is a projection capability check, not a topology/winding certificate or a
 * repair. It ignores names, IDs, hole orientation and ring start/direction. Polar
 * winding coasts and the two-ring World Atlas polar model are not this shape. */
export function authoredWorldBand(ring:readonly Position[]|undefined):Readonly<{south:number;north:number}>|undefined {
  if(!ring||ring.length!==5)return;const first=ring[0]!,last=ring[4]!;
  if(first[0]!==last[0]||first[1]!==last[1])return;
  let south=Infinity,north=-Infinity;
  for(let i=0;i<4;i++){const [longitude,latitude]=ring[i]!;if(longitude!==-180&&longitude!==180||!Number.isFinite(latitude)||Math.abs(latitude)>90)return;south=Math.min(south,latitude);north=Math.max(north,latitude);}
  if(south===north)return;let corners=0;
  for(let i=0;i<4;i++){
    const point=ring[i]!,next=ring[i+1]!;if(point[1]!==south&&point[1]!==north)return;
    const bit=1<<((point[0]===180?2:0)+(point[1]===north?1:0));if(corners&bit)return;corners|=bit;
    // Every authored edge must follow one rectangle side, never a diagonal.
    if((point[0]===next[0])===(point[1]===next[1]))return;
  }
  if(corners===15)return {south,north};
}

/** The literal chart edge spans 360° on its authored latitude. */
export function worldBandParallel(latitude:number):readonly Position[]{
  return Array.from({length:181},(_,index)=>[-180+2*index,latitude] as Position);
}
