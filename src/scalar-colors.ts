import {compileColorScale} from './color.js';
import type {HeatmapColorSampler,HeatmapRgba} from './heatmap-interpolation.js';
import type {ColorScale} from './types.js';

const transparent:HeatmapRgba=Object.freeze([0,0,0,0]);

export function createScalarColorSampler(scale:ColorScale,values:readonly number[]):HeatmapColorSampler{
  const compiled=compileColorScale(scale,values),parse=(color:string):HeatmapRgba=>Object.freeze([parseInt(color.slice(1,3),16),parseInt(color.slice(3,5),16),parseInt(color.slice(5,7),16),255]);
  const missing=parse(compiled.missing);
  if(compiled.classes){
    const classes=compiled.classes,palette=classes.map(entry=>parse(entry.color)),boundaries=[...new Set(classes.flatMap(entry=>[entry.from,entry.to]).filter(Number.isFinite))].sort((a,b)=>a-b),points:HeatmapRgba[]=[],intervals:HeatmapRgba[]=[],starts=classes.map((entry,index)=>({at:entry.from,index})).sort((a,b)=>a.at-b.at||a.index-b.index),ends=classes.map((entry,index)=>({at:entry.to,index})).sort((a,b)=>a.at-b.at||a.index-b.index),active=new Uint8Array(classes.length),heap:number[]=[];let s=0,e=0;
    const push=(index:number)=>{let i=heap.length;heap.push(index);while(i){const parent=(i-1)>>>1;if(heap[parent]!<=index)break;heap[i]=heap[parent]!;i=parent;}heap[i]=index;};
    const pop=()=>{const end=heap.pop();if(!heap.length||end===undefined)return;let i=0;while(i*2+1<heap.length){const left=i*2+1,right=left+1,child=right<heap.length&&heap[right]!<heap[left]!?right:left;if(heap[child]!>=end)break;heap[i]=heap[child]!;i=child;}heap[i]=end;};
    const top=()=>{while(heap.length&&!active[heap[0]!])pop();return heap.length?palette[heap[0]!]!:missing;};
    while(s<starts.length&&starts[s]!.at===-Infinity){active[starts[s]!.index]=1;push(starts[s++]!.index);}intervals.push(top());
    for(const boundary of boundaries){while(e<ends.length&&ends[e]!.at<boundary)active[ends[e++]!.index]=0;while(s<starts.length&&starts[s]!.at<=boundary){active[starts[s]!.index]=1;push(starts[s++]!.index);}points.push(top());while(e<ends.length&&ends[e]!.at<=boundary)active[ends[e++]!.index]=0;intervals.push(top());}
    const at=(value:number|null|undefined):HeatmapRgba=>{if(value===null||value===undefined||!Number.isFinite(value)||compiled.type==='logarithmic'&&value<=0)return transparent;let lo=0,hi=boundaries.length;while(lo<hi){const mid=(lo+hi)>>>1;if(boundaries[mid]!<value)lo=mid+1;else hi=mid;}return boundaries[lo]===value?points[lo]!:intervals[lo]!;};
    return Object.freeze({domain:compiled.domain,quantization:0 as const,at,write(value:number|null|undefined,target:Uint8ClampedArray,offset:number){const color=at(value);target[offset]=color[0];target[offset+1]=color[1];target[offset+2]=color[2];target[offset+3]=color[3];return !!color[3];}});
  }
  const stops=compiled.stops.map(stop=>({offset:stop.offset,color:parse(stop.color)}));
  const write=(value:number|null|undefined,target:Uint8ClampedArray,offset:number)=>{if(value===null||value===undefined||!Number.isFinite(value)||compiled.type==='logarithmic'&&value<=0){target[offset]=0;target[offset+1]=0;target[offset+2]=0;target[offset+3]=0;return false;}const t=compiled.offsetAt(value);let lo=1,hi=stops.length-1;while(lo<hi){const mid=(lo+hi)>>>1;if(stops[mid]!.offset<t)lo=mid+1;else hi=mid;}const a=stops[lo-1]!,b=stops[lo]!,ratio=(t-a.offset)/(b.offset-a.offset);for(let channel=0;channel<3;channel++)target[offset+channel]=Math.round(a.color[channel]!*(1-ratio)+b.color[channel]!*ratio);target[offset+3]=255;return true;};
  const scratch=new Uint8ClampedArray(4);return Object.freeze({domain:compiled.domain,quantization:0 as const,write,at(value:number|null|undefined):HeatmapRgba{write(value,scratch,0);return Object.freeze([scratch[0]!,scratch[1]!,scratch[2]!,scratch[3]!]);}});
}
