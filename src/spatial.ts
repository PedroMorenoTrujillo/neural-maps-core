import type {Bounds} from './types.js';

interface Entry extends Bounds {index:number;}
interface Node extends Bounds {maximumIndex:number;children?:readonly Node[];entries?:readonly Entry[];}
/** Static, bulk-loaded STR tree. Indexes identities; never rewrites source data. */
export function spatialIndex(bounds:readonly (Bounds|undefined)[]){
  const entries:Entry[]=[];
  for(let i=0;i<bounds.length;i++){const b=bounds[i];if(b)entries.push({left:b.left,top:b.top,right:b.right,bottom:b.bottom,index:i});}
  function pack<T extends Bounds>(items:T[],leaf:boolean):Node[]{
    const nodes:Node[]=[],slice=Math.max(16,Math.ceil(Math.sqrt(items.length/16))*16);
    items.sort((a,b)=>a.left+a.right-b.left-b.right);
    for(let i=0;i<items.length;i+=slice){const slab=items.slice(i,i+slice).sort((a,b)=>a.top+a.bottom-b.top-b.bottom);
      for(let j=0;j<slab.length;j+=16){
        const part=slab.slice(j,j+16);
        let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,maximumIndex=-1;
        for(const item of part){
          left=Math.min(left,item.left);top=Math.min(top,item.top);right=Math.max(right,item.right);bottom=Math.max(bottom,item.bottom);
          maximumIndex=Math.max(maximumIndex,leaf?(item as unknown as Entry).index:(item as unknown as Node).maximumIndex);
        }
        nodes.push(leaf?{left,top,right,bottom,maximumIndex,entries:part as unknown as Entry[]}:{left,top,right,bottom,maximumIndex,children:part as unknown as Node[]});
      }
    }
    return nodes;
  }
  let nodes=pack(entries,true);while(nodes.length>1)nodes=pack(nodes,false);
  const root=nodes[0];
  return packedIndex(root,entries.length);
}

interface PackedTree {
  readonly nodeBounds:Float64Array;readonly nodeMaximum:Uint32Array;
  readonly nodeFirst:Uint32Array;readonly nodeCount:Uint8Array;readonly nodeLeaf:Uint8Array;
  readonly children:Uint32Array;readonly entryBounds:Float64Array;readonly entryIds:Uint32Array;
}
/** Retain only numeric storage; the temporary STR sort tree and caller bounds are never captured. */
function packedIndex(root:Node|undefined,entryCount:number){
  let nodeCount=0;const count=(node:Node)=>{nodeCount++;if(node.children)for(const child of node.children)count(child);};if(root)count(root);
  const flat:PackedTree={nodeBounds:new Float64Array(nodeCount*4),nodeMaximum:new Uint32Array(nodeCount),nodeFirst:new Uint32Array(nodeCount),nodeCount:new Uint8Array(nodeCount),nodeLeaf:new Uint8Array(nodeCount),children:new Uint32Array(Math.max(0,nodeCount-1)),entryBounds:new Float64Array(entryCount*4),entryIds:new Uint32Array(entryCount)};
  let nextNode=0,nextEntry=0,nextChild=0;
  const store=(node:Node):number=>{
    const id=nextNode++,offset=id*4;flat.nodeBounds[offset]=node.left;flat.nodeBounds[offset+1]=node.top;flat.nodeBounds[offset+2]=node.right;flat.nodeBounds[offset+3]=node.bottom;flat.nodeMaximum[id]=node.maximumIndex;
    if(node.entries){flat.nodeLeaf[id]=1;flat.nodeFirst[id]=nextEntry;flat.nodeCount[id]=node.entries.length;for(const entry of node.entries){const index=nextEntry++,offset=index*4;flat.entryBounds[offset]=entry.left;flat.entryBounds[offset+1]=entry.top;flat.entryBounds[offset+2]=entry.right;flat.entryBounds[offset+3]=entry.bottom;flat.entryIds[index]=entry.index;}}
    else {const children=node.children!,first=nextChild;nextChild+=children.length;flat.nodeFirst[id]=first;flat.nodeCount[id]=children.length;for(let index=0;index<children.length;index++)flat.children[first+index]=store(children[index]!);}
    return id;
  };if(root)store(root);
  return queryPackedTree(flat);
}
/** A separate closure scope deliberately excludes the temporary tree and the input array. */
function queryPackedTree(flat:PackedTree){
  const intersectsAt=(storage:Float64Array,index:number,bounds:Bounds)=>{const offset=index*4;return storage[offset]!<=bounds.right&&storage[offset+2]!>=bounds.left&&storage[offset+1]!<=bounds.bottom&&storage[offset+3]!>=bounds.top;};
  function queryInto(bounds:Bounds,found:number[],stack:number[],onVisit?:()=>void):number[]{
    found.length=0;stack.length=0;
    if(!flat.nodeCount.length||!intersectsAt(flat.nodeBounds,0,bounds))return found;
    stack.push(0);
    while(stack.length){onVisit?.();const node=stack.pop()!,first=flat.nodeFirst[node]!,count=flat.nodeCount[node]!;
      if(flat.nodeLeaf[node]){for(let index=first;index<first+count;index++){onVisit?.();if(intersectsAt(flat.entryBounds,index,bounds))found.push(flat.entryIds[index]!);}}
      else for(let index=first;index<first+count;index++){onVisit?.();const child=flat.children[index]!;if(intersectsAt(flat.nodeBounds,child,bounds))stack.push(child);}
    }
    return found;
  }
  return Object.freeze({
    /** Highest matching source index without allocating/sorting the entire candidate set. */
    findTop(bounds:Bounds,accept:(index:number)=>boolean,onVisit?:()=>void):number|undefined{
      if(!flat.nodeCount.length||!intersectsAt(flat.nodeBounds,0,bounds))return;let best=-1;const stack=[0];
      while(stack.length){onVisit?.();const node=stack.pop()!;if(flat.nodeMaximum[node]!<=best||!intersectsAt(flat.nodeBounds,node,bounds))continue;const first=flat.nodeFirst[node]!,count=flat.nodeCount[node]!;
        if(flat.nodeLeaf[node]){for(let index=first+count-1;index>=first;index--){onVisit?.();const source=flat.entryIds[index]!;if(source>best&&intersectsAt(flat.entryBounds,index,bounds)&&accept(source))best=source;if(best===flat.nodeMaximum[node])break;}}
        else {const children:number[]=[];for(let index=first;index<first+count;index++){const child=flat.children[index]!;if(flat.nodeMaximum[child]!>best&&intersectsAt(flat.nodeBounds,child,bounds))children.push(child);}children.sort((a,b)=>flat.nodeMaximum[a]!-flat.nodeMaximum[b]!);stack.push(...children);}
      }
      return best<0?undefined:best;
    },
    query(bounds:Bounds,onVisit?:()=>void):number[]{return queryInto(bounds,[],[],onVisit);},
    queryInto,
  });
}
