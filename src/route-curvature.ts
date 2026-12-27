import type {PreparedRouteLayer,XY} from './types.js';
import {fail} from './validation.js';

// Per projection, never per camera. Limits fail explicitly rather than dropping links.
const MAX_GROUP=4096,MAX_WORK=2_000_000,FAN=.35,TAU=2*Math.PI;
interface Link {readonly index:number;readonly id:string;readonly start:string;readonly end:string;}
interface Incident {readonly link:Link;readonly start:boolean;readonly angle:number;}
interface Hub {readonly key:string;readonly incidents:Incident[];}
const compareText=(a:string,b:string)=>a<b?-1:a>b?1:0;
const key=(position:readonly number[])=>position[0]+','+position[1];

/**
 * Presentation of complete, non-degenerate flow links only. Source endpoint
 * coordinates identify hubs exactly; projected bearings choose a stable fan.
 * A quadratic has one curvature, so the larger incident hub wins; equal-size
 * hubs use their source-coordinate key. This is not an obstacle-avoiding router.
 */
export function resolveRouteCurvatures(layer:PreparedRouteLayer,shapes:readonly (readonly (readonly XY[])[])[],endpoints:readonly Readonly<{start:boolean;end:boolean}>[]):readonly number[]|undefined{
  if(layer.type!=='flow'||layer.curvature!=='auto'||!layer.routes.some(route=>route.curvature===undefined))return;
  let work=0;const spend=()=>{if(++work>MAX_WORK)fail('AUTO_CURVATURE_WORK_LIMIT','Automatic flow curvature exceeds its projection work budget.','routeLayers.curvature');};
  const values=layer.routes.map(route=>route.curvature??.2),hubs=new Map<string,Hub>();
  const add=(hubKey:string,incident:Incident)=>{spend();let hub=hubs.get(hubKey);if(!hub){hub={key:hubKey,incidents:[]};hubs.set(hubKey,hub);}if(hub.incidents.length>=MAX_GROUP)fail('AUTO_CURVATURE_GROUP_LIMIT','Automatic flow curvature supports at most 4096 incident links per exact source endpoint.','routeLayers.curvature');hub.incidents.push(incident);};
  for(let index=0;index<layer.routes.length;index++){
    spend();const route=layer.routes[index]!,parts=shapes[index]!,physical=endpoints[index]!;
    // Do not reinterpret seam/horizon cuts or invent a loop at coincident endpoints.
    if(parts.length!==1||!physical.start||!physical.end)continue;
    const line=parts[0]!,a=line[0],b=line[line.length-1];if(!a||!b)continue;
    const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);if(!Number.isFinite(length)||length===0)continue;
    const start=key(route.coordinates[0]!),end=key(route.coordinates[route.coordinates.length-1]!);if(start===end)continue;
    const link:Link={index,id:route.id,start,end},angle=Math.atan2(dy,dx),normalized=angle<0?angle+TAU:angle;
    add(start,{link,start:true,angle:normalized});add(end,{link,start:false,angle:normalized<Math.PI?normalized+Math.PI:normalized-Math.PI});
  }
  for(const hub of hubs.values()){
    spend();const incidents=hub.incidents,count=incidents.length;if(count<2)continue;
    incidents.sort((a,b)=>{spend();return a.angle-b.angle||compareText(a.link.id,b.link.id);});
    // Open the circular order at its largest empty angular gap. Ties use IDs,
    // independent of source row order and the sort implementation's stability.
    let first=0,largest=-1;
    for(let index=0;index<count;index++){
      spend();const next=(index+1)%count,gap=incidents[next]!.angle-incidents[index]!.angle+(next===0?TAU:0);
      if(gap>largest||gap===largest&&compareText(incidents[next]!.link.id,incidents[first]!.link.id)<0){largest=gap;first=next;}
    }
    for(let rank=0;rank<count;rank++){
      spend();const incident=incidents[(first+rank)%count]!,link=incident.link,other=hubs.get(incident.start?link.end:link.start)!;
      if(count<other.incidents.length||count===other.incidents.length&&compareText(hub.key,other.key)>0||layer.routes[link.index]!.curvature!==undefined)continue;
      const local=FAN*(1-2*rank/(count-1));
      // Reversing a link reverses its perpendicular. This sign conversion keeps
      // reciprocal source links in distinct spatial lanes at their chosen hub.
      values[link.index]=incident.start?local:-local;
    }
  }
  return Object.freeze(values);
}
