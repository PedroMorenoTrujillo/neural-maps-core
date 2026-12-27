import type {Position,NormalizedClusterOptions,PointDatum} from './types.js';
import {array,text,freeze,fail} from './validation.js';
export interface ClusterGroup {readonly key:string;readonly members:readonly number[];}

export function gridGroups(positions:readonly Position[],scale:number,size:number,active?:readonly number[]):ClusterGroup[]{
  const columns=new Map<number,Map<number,number[]>>(),groups:ClusterGroup[]=[];
  for(let i=0,length=active?.length??positions.length;i<length;i++){
    const index=active?.[i]??i,[x,y]=positions[index]!,xCell=Math.floor(x*scale/size),yCell=Math.floor(y*scale/size);
    let column=columns.get(xCell);
    if(!column){column=new Map();columns.set(xCell,column);}
    let members=column.get(yCell);
    if(!members){
      members=[];
      column.set(yCell,members);
      groups.push({key:xCell+','+yCell,members});
    }
    members.push(index);
  }
  return groups;
}

/** Deterministic Lloyd iterations. A distance-sized hash avoids N×K scans. */
export function kmeansGroups(positions:readonly Position[],scale:number,options:NormalizedClusterOptions,seeds?:readonly Position[]):ClusterGroup[]{
  if(!positions.length)return [];
  let centers:{x:number;y:number}[]=seeds?.map(p=>({x:p[0]*scale,y:p[1]*scale}))??gridGroups(positions,scale,options.cellSize).map(group=>{let x=0,y=0;for(const i of group.members){x+=positions[i]![0];y+=positions[i]![1];}return {x:x/group.members.length*scale,y:y/group.members.length*scale};});
  let groups:number[][]=[];const distance=options.distance,limit=distance*distance;
  for(let iteration=0;iteration<options.iterations;iteration++){
    const buckets=new Map<string,number[]>(),put=(index:number)=>{const c=centers[index]!,key=Math.floor(c.x/distance)+','+Math.floor(c.y/distance);let bucket=buckets.get(key);if(!bucket){bucket=[];buckets.set(key,bucket);}bucket.push(index);};
    for(let i=0;i<centers.length;i++)put(i);groups=centers.map(()=>[]);
    for(let i=0;i<positions.length;i++){const p=positions[i]!,x=p[0]*scale,y=p[1]*scale,cx=Math.floor(x/distance),cy=Math.floor(y/distance);let nearest=-1,best=limit;
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const candidate of buckets.get((cx+dx)+','+(cy+dy))??[]){const c=centers[candidate]!,d=(c.x-x)**2+(c.y-y)**2;if(d<best||d===best&&(nearest<0||candidate<nearest)){best=d;nearest=candidate;}}
      if(nearest<0){nearest=centers.length;centers.push({x,y});groups.push([]);put(nearest);}groups[nearest]!.push(i);
    }
    let movement=0,empties=0;const next:{x:number;y:number}[]=[],nonempty:number[][]=[];
    for(let i=0;i<groups.length;i++){const members=groups[i]!;if(!members.length){empties++;continue;}let x=0,y=0;for(const index of members){x+=positions[index]![0];y+=positions[index]![1];}const c={x:x/members.length*scale,y:y/members.length*scale},old=centers[i]!;movement=Math.max(movement,Math.hypot(c.x-old.x,c.y-old.y));next.push(c);nonempty.push(members);}
    centers=next;groups=nonempty;if(!empties&&movement<.01)break;
  }
  return groups.map((members,i)=>({key:'kmeans:'+i,members}));
}

/** Custom membership is total and disjoint; omitted or invented IDs are errors. */
export function customGroups(points:readonly PointDatum[],positions:readonly Position[],scale:number,options:NormalizedClusterOptions):ClusterGroup[]{
  const rows=freeze(points.map((p,i)=>({id:p.id,coordinate:p.coordinate,x:positions[i]![0]*scale,y:positions[i]![1]*scale}))),lookup=new Map(points.map((p,i)=>[p.id,i]));
  const groups=array(options.customAlgorithm!(rows,Object.freeze({scale,distance:options.distance,iterations:options.iterations})),'customClusterResult',points.length),seen=new Set<string>();
  const result=groups.map((raw,i)=>{const members=array(raw,'customClusterResult['+i+']',points.length).map(value=>{const id=text(value,'cluster.memberId'),index=lookup.get(id);if(index===undefined)fail('UNKNOWN_CLUSTER_MEMBER','Custom cluster references an unknown source point.','cluster.memberId');if(seen.has(id))fail('DUPLICATE_CLUSTER_MEMBER','A point can belong to exactly one group.','cluster.memberId');seen.add(id);return index;});if(!members.length)fail('EMPTY_CLUSTER','Empty custom groups are not supported.','customClusterResult');return {key:'custom:'+i,members};});
  if(seen.size!==points.length)fail('MISSING_CLUSTER_MEMBER','Custom clustering must retain every original point.','customClusterResult');return result;
}
