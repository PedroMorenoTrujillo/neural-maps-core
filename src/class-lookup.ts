interface Range {readonly from:number;readonly to:number;}
interface Event {starts:number[];ends:number[];}
export interface ClassLookup {readonly thresholds:readonly number[];readonly exact:Int32Array;readonly after:Int32Array;readonly before:number;}
/** Inclusive intervals with original-order precedence. Build O(n log n), query O(log n). */
export function compileClassLookup(classes:readonly Range[]):ClassLookup{
  const events=new Map<number,Event>(),active=new Uint8Array(classes.length),heap:number[]=[];
  const event=(value:number)=>{let entry=events.get(value);if(!entry){entry={starts:[],ends:[]};events.set(value,entry);}return entry;};
  function push(index:number){let i=heap.length;heap.push(index);while(i){const parent=(i-1)>>1;if(heap[parent]!<=index)break;heap[i]=heap[parent]!;i=parent;}heap[i]=index;}
  function head():number{
    while(heap.length&&!active[heap[0]!]){const last=heap.pop()!;if(!heap.length)break;let i=0;while(i*2+1<heap.length){let child=i*2+1;if(child+1<heap.length&&heap[child+1]!<heap[child]!)child++;if(heap[child]!>=last)break;heap[i]=heap[child]!;i=child;}heap[i]=last;}
    return heap[0]??-1;
  }
  for(let i=0;i<classes.length;i++){const entry=classes[i]!;if(entry.from===-Infinity){active[i]=1;push(i);}else event(entry.from).starts.push(i);if(entry.to!==Infinity)event(entry.to).ends.push(i);}
  const before=head(),thresholds=[...events.keys()].sort((a,b)=>a-b),exact=new Int32Array(thresholds.length),after=new Int32Array(thresholds.length);
  for(let i=0;i<thresholds.length;i++){const entry=events.get(thresholds[i]!)!;for(const index of entry.starts){active[index]=1;push(index);}exact[i]=head();for(const index of entry.ends)active[index]=0;after[i]=head();}
  return {thresholds,exact,after,before};
}
export function lookupClass(table:ClassLookup,value:number):number{
  if(Number.isNaN(value))return -1;
  let left=0,right=table.thresholds.length;while(left<right){const mid=(left+right)>>>1;if(table.thresholds[mid]!<=value)left=mid+1;else right=mid;}
  const i=left-1;return i<0?table.before:table.thresholds[i]===value?table.exact[i]!:table.after[i]!;
}
