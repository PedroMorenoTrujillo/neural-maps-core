import type {MapResult,XY} from './types.js';
import {array,record,finite,attempt,fail,freeze} from './validation.js';
export interface ClusterOverlapCircle {readonly x:number;readonly y:number;/** Conservative glyph radius including half border width. */readonly radius:number;/** Only derived aggregates (count > 1) may move. */readonly count:number;}
export interface ClusterOverlapSettings {readonly gap?:number;readonly maxDisplacement?:number;readonly iterations?:number;readonly maxWork?:number;}
export interface ClusterOverlapLayout {/** Undefined means the original anchor is retained. */readonly offsets:readonly (XY|undefined)[];readonly moved:number;readonly work:number;readonly candidates:number;readonly comparisons:number;}
let directions:Float64Array|undefined;
function angles(){if(!directions){directions=new Float64Array(64);for(let index=0;index<32;index++){directions[index*2]=Math.cos(Math.PI*2*index/32);directions[index*2+1]=Math.sin(Math.PI*2*index/32);}}return directions;}
const setting=(value:unknown,fallback:number,min:number,max:number,path:string,integer=false)=>{const result=value===undefined?fallback:finite(value,path);if(result<min||result>max||integer&&!Number.isInteger(result))fail('INVALID_CLUSTER_OVERLAP','Cluster overlap option exceeds its supported range.',path);return result;};
export function normalizeClusterOverlap(input:unknown):Required<ClusterOverlapSettings>{const options=record(input===undefined?{}:input,'cluster.overlap');return freeze({gap:setting(options.gap,2,0,32,'cluster.overlap.gap'),maxDisplacement:setting(options.maxDisplacement,128,0,2048,'cluster.overlap.maxDisplacement'),iterations:setting(options.iterations,16,1,64,'cluster.overlap.iterations',true),maxWork:setting(options.maxWork,4000000,1,64000000,'cluster.overlap.maxWork',true)});}
/** Deterministic bounded presentation packing. Source singletons never move. */
export function resolveClusterOverlap(input:readonly ClusterOverlapCircle[],settings:ClusterOverlapSettings={}):MapResult<ClusterOverlapLayout>{return attempt(()=>{
  const options=normalizeClusterOverlap(settings),circles=array(input,'cluster.circles',2000000),positions=new Float64Array(circles.length*3),movable:number[]=[],fixed:number[]=[],offsets:Array<XY|undefined>=Array(circles.length).fill(undefined);let work=0,candidates=0,comparisons=0,moved=0,maximumRadius=0,magnitude=1;
  const spend=()=>{if(++work>options.maxWork)fail('CLUSTER_OVERLAP_WORK_LIMIT','Cluster layout exceeded its work budget; no partial layout was accepted.','cluster.overlap.maxWork');};
  for(let index=0;index<circles.length;index++){
    spend();const circle=record(circles[index],'cluster.circles['+index+']'),x=finite(circle.x,'cluster.x'),y=finite(circle.y,'cluster.y'),radius=setting(finite(circle.radius,'cluster.radius'),0,0,512,'cluster.radius'),count=setting(finite(circle.count,'cluster.count'),1,1,2000000,'cluster.count',true);
    if(Math.max(Math.abs(x),Math.abs(y))>1e12)fail('CLUSTER_OVERLAP_NUMERIC_RANGE','Cluster layout coordinates exceed their supported numerical range.','cluster.circles');
    positions[index*3]=x;positions[index*3+1]=y;positions[index*3+2]=radius;maximumRadius=Math.max(maximumRadius,radius);magnitude=Math.max(magnitude,Math.abs(x),Math.abs(y));if(radius>0)(count>1?movable:fixed).push(index);
  }
  if(!movable.length)return freeze({offsets,moved,work,candidates,comparisons});
  const cellSize=Math.max(1,maximumRadius*2+options.gap),buckets=new Map<string,number[]>(),key=(x:number,y:number)=>Math.floor(x/cellSize)+','+Math.floor(y/cellSize);
  const insert=(index:number)=>{spend();const name=key(positions[index*3]!,positions[index*3+1]!),bucket=buckets.get(name);if(bucket)bucket.push(index);else buckets.set(name,[index]);};
  for(const index of fixed)insert(index);
  movable.sort((a,b)=>positions[b*3+2]!-positions[a*3+2]!||a-b);
  const available=(x:number,y:number,radius:number)=>{
    spend();candidates++;const cx=Math.floor(x/cellSize),cy=Math.floor(y/cellSize);
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      spend();for(const other of buckets.get((cx+dx)+','+(cy+dy))??[]){spend();comparisons++;if(Math.hypot(x-positions[other*3]!,y-positions[other*3+1]!)<radius+positions[other*3+2]!+options.gap)return false;}
    }return true;
  };
  const direction=angles(),maximum=Math.max(0,options.maxDisplacement-64*Number.EPSILON*magnitude);
  for(const index of movable){
    const x=positions[index*3]!,y=positions[index*3+1]!,radius=positions[index*3+2]!;let found=available(x,y,radius),placedX=x,placedY=y;
    for(let ring=1;!found&&maximum>0&&ring<=options.iterations;ring++){
      const distance=maximum*ring/options.iterations;
      for(let angle=0;angle<32;angle++){const candidateX=x+direction[angle*2]!*distance,candidateY=y+direction[angle*2+1]!*distance;if(available(candidateX,candidateY,radius)){found=true;placedX=candidateX;placedY=candidateY;break;}}
    }
    if(!found)fail('CLUSTER_OVERLAP_UNRESOLVED','The deterministic bounded search could not separate derived cluster '+index+'. Increase its displacement/work budget or allow overlap; this is not a proof that no global packing exists.','cluster.overlap');
    if(placedX!==x||placedY!==y){positions[index*3]=placedX;positions[index*3+1]=placedY;offsets[index]={x:placedX-x,y:placedY-y};moved++;}insert(index);
  }
  return freeze({offsets,moved,work,candidates,comparisons});
});}
