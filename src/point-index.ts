import {spatialIndex} from './spatial.js';
import type {Bounds,Position} from './types.js';

export type OrderedPointIndices=readonly number[]|Uint32Array;
type PointIndex=Pick<ReturnType<typeof spatialIndex>,'query'|'findTop'>&{
  queryOrdered(bounds:Bounds):OrderedPointIndices;
};

function sortIndices(ids:number[]):OrderedPointIndices{
  return ids.length>=2048?Uint32Array.from(ids).sort():ids.sort((a,b)=>a-b);
}

/** Bulk-load finite points without sorting or retaining a second copy of their coordinates. */
export function pointIndex(positions:readonly Position[],active:readonly number[],extent:Bounds):PointIndex{
  const fallback=():PointIndex=>{
    const boxes:Array<Bounds|undefined>=new Array(positions.length);
    for(const id of active){
      const [x,y]=positions[id]!;
      boxes[id]={left:x,right:x,top:y,bottom:y};
    }
    const tree=spatialIndex(boxes);
    return {...tree,queryOrdered:bounds=>sortIndices(tree.query(bounds))};
  };
  if(active.length<512)return fallback();
  const width=extent.right-extent.left,height=extent.bottom-extent.top;
  if(!Number.isFinite(width)||!Number.isFinite(height))return fallback();
  const size=Math.min(256,Math.ceil(Math.sqrt(active.length/16)));
  const columns=width>0?size:1,rows=height>0?size:1;
  const column=(x:number)=>width>0?Math.max(0,Math.min(columns-1,Math.floor((x-extent.left)/width*columns))):0;
  const row=(y:number)=>height>0?Math.max(0,Math.min(rows-1,Math.floor((y-extent.top)/height*rows))):0;
  const cell=([x,y]:Position)=>row(y)*columns+column(x);
  const offsets=new Uint32Array(columns*rows+1),cells=new Uint32Array(active.length);
  for(let i=0;i<active.length;i++){
    const index=cell(positions[active[i]!]!);
    cells[i]=index;
    offsets[index+1]=offsets[index+1]!+1;
  }
  // Keep the tree for highly concentrated inputs where a grid bucket would dominate picking.
  const largestBucket=Math.max(256,Math.ceil(active.length/8));
  for(let i=1;i<offsets.length;i++){
    if(offsets[i]!>largestBucket)return fallback();
    offsets[i]=offsets[i]!+offsets[i-1]!;
  }
  const ids=new Uint32Array(active.length),cursors=offsets.slice();
  for(let i=0;i<active.length;i++){
    const index=cells[i]!,cursor=cursors[index]!;
    ids[cursor]=active[i]!;
    cursors[index]=cursor+1;
  }
  return gridQueries(positions,extent,columns,offsets,ids,column,row);
}

function gridQueries(
  positions:readonly Position[],extent:Bounds,columns:number,offsets:Uint32Array,ids:Uint32Array,
  column:(x:number)=>number,row:(y:number)=>number,
):PointIndex{
  function visitCells(bounds:Bounds,visit:(first:number,end:number,interior:boolean)=>void){
    if(bounds.right<extent.left||bounds.left>extent.right||bounds.bottom<extent.top||bounds.top>extent.bottom)return;
    const left=column(bounds.left),right=column(bounds.right),top=row(bounds.top),bottom=row(bounds.bottom);
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const slot=y*columns+x;
      visit(offsets[slot]!,offsets[slot+1]!,x>left&&x<right&&y>top&&y<bottom);
    }
  }
  const intersects=(id:number,bounds:Bounds)=>{
    const [x,y]=positions[id]!;
    return x>=bounds.left&&x<=bounds.right&&y>=bounds.top&&y<=bounds.bottom;
  };
  function query(bounds:Bounds,onVisit?:()=>void){
    const found:number[]=[];
    visitCells(bounds,(first,end,interior)=>{
      for(let i=first;i<end;i++){
        onVisit?.();
        const id=ids[i]!;
        if(interior||intersects(id,bounds))found.push(id);
      }
    });
    return found;
  }
  return {
    query,
    queryOrdered(bounds){
      const wordCount=Math.ceil(positions.length/32);
      let candidates=0;
      visitCells(bounds,(first,end)=>{candidates+=end-first;});
      if(candidates<Math.max(2048,wordCount))return sortIndices(query(bounds));
      // Merge dense cells in source order without sorting or retaining a second list.
      const membership=new Uint32Array(wordCount);
      let count=0;
      visitCells(bounds,(first,end,interior)=>{
        for(let i=first;i<end;i++){
          const id=ids[i]!;
          if(!interior&&!intersects(id,bounds))continue;
          const word=id>>>5;
          membership[word]=membership[word]!|(1<<(id&31));
          count++;
        }
      });
      const ordered=new Uint32Array(count);
      let index=0;
      for(let word=0;word<wordCount;word++){
        let bits=membership[word]!;
        while(bits){
          ordered[index++]=word*32+31-Math.clz32(bits&-bits);
          bits&=bits-1;
        }
      }
      return ordered;
    },
    findTop(bounds,accept,onVisit){
      let best=-1;
      visitCells(bounds,(first,end)=>{
        // Active indices are supplied in source order, so each cell is ordered.
        for(let i=end-1;i>=first;i--){
          const id=ids[i]!;
          if(id<=best)break;
          onVisit?.();
          if(intersects(id,bounds)&&accept(id)){best=id;break;}
        }
      });
      return best<0?undefined:best;
    },
  };
}
