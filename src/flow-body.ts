import type {Bounds,FlowBodyClip,PlannedFlowBody,PlannedFlowBodyPart,PreparedFlowBodyStyle,QuadraticCurve,XY,PlannedRoute} from './types.js';
import type {TrackedLinePart} from './flow-lineage.js';
import {planFlowRibbonMesh,flowRibbonOffsetErrorBound} from './flow-ribbon-mesh.js';
import {boundsOf,mergeBounds,pathOf,insideRing} from './geometry.js';
import {fail} from './validation.js';
import {inflateRouteBounds,segmentDistance} from './route-marker.js';
import {hitRouteLines} from './route-stroke-hit.js';
export interface FlowBodyBudget {vertices:number;work:number;}
/** Conservative aggregate limits apply independently to each planned view. */
export const FLOW_BODY_PLAN_VERTICES=1000000,FLOW_BODY_PLAN_WORK=1000000;
const clippedBounds=(bounds:Bounds|undefined,clip:FlowBodyClip|undefined):Bounds|undefined=>{if(!bounds||!clip)return bounds;const left=Math.max(bounds.left,clip.center.x-clip.radius),right=Math.min(bounds.right,clip.center.x+clip.radius),top=Math.max(bounds.top,clip.center.y-clip.radius),bottom=Math.min(bounds.bottom,clip.center.y+clip.radius);return left<=right&&top<=bottom?{left,right,top,bottom}:undefined;};
function capPoints(curve:QuadraticCurve,start:boolean,width:number,kind:PlannedRoute['lineCap'],tolerance:number,numeric:number,limit:number,workLimit:number):XY[]{
  if(kind==='butt'||!width)return [];const center=start?curve.start:curve.end,dx=start?curve.control.x-curve.start.x:curve.end.x-curve.control.x,dy=start?curve.control.y-curve.start.y:curve.end.y-curve.control.y,length=Math.hypot(dx,dy);if(!length)return [];
  const tx=dx/length,ty=dy/length,nx=-ty,ny=tx,r=width/2,sign=start?-1:1;
  if(kind==='square'){if(limit<2)fail('FLOW_RIBBON_VERTEX_LIMIT','Square cap exceeds its vertex budget.','body.maxVertices');if(workLimit<2)fail('FLOW_RIBBON_WORK_LIMIT','Square cap exceeds its work budget.','body.maxWork');return [{x:center.x+sign*tx*r+sign*nx*r,y:center.y+sign*ty*r+sign*ny*r},{x:center.x+sign*tx*r-sign*nx*r,y:center.y+sign*ty*r-sign*ny*r}];}
  const remaining=tolerance-numeric;if(remaining<=0)fail('FLOW_RIBBON_PRECISION','Round cap cannot meet its declared tolerance at these coordinates.','body.tolerance');
  const steps=Math.max(2,Math.ceil(Math.PI/(2*Math.acos(Math.max(-1,Math.min(1,1-remaining/r))))));if(!Number.isFinite(steps)||steps-1>limit)fail('FLOW_RIBBON_VERTEX_LIMIT','Round cap exceeds its vertex budget.','body.maxVertices');
  if(steps-1>workLimit)fail('FLOW_RIBBON_WORK_LIMIT','Round cap exceeds its work budget.','body.maxWork');
  const result:XY[]=[];for(let index=1;index<steps;index++){const angle=Math.PI*index/steps;result.push({x:center.x+sign*nx*r*Math.cos(angle)+sign*tx*r*Math.sin(angle),y:center.y+sign*ny*r*Math.cos(angle)+sign*ty*r*Math.sin(angle)});}return result;
}
export function planFlowBody(curves:readonly QuadraticCurve[],lineage:readonly TrackedLinePart<XY>[],style:PreparedFlowBodyStyle,width:number,routeColor:string,lineCap:PlannedRoute['lineCap'],clip:FlowBodyClip|undefined,budget:FlowBodyBudget):PlannedFlowBody|undefined{
  if(style.shape!=='ribbon'||width<=0)return;
  const fill=style.fill??routeColor,visibleFill=fill!=='none'&&style.fillOpacity>0,visibleStroke=style.stroke!=='none'&&style.strokeWidth>0,parts:PlannedFlowBodyPart[]=[];let vertexCount=0,routeWork=0;
  for(let index=0;index<curves.length;index++){
    const curve=curves[index]!,source=lineage[index];if(!source)fail('FLOW_LINEAGE_MISSING','Flow body requires original source progress for every visible curve part.','routeLayers');if(Math.hypot(curve.end.x-curve.start.x,curve.end.y-curve.start.y)<=1e-10)continue;
    const startWidth=style.growTowards?width*source.sourceRange[0]:width,endWidth=style.growTowards?width*source.sourceRange[1]:width,numeric=flowRibbonOffsetErrorBound(curve,startWidth,endWidth,0,0),availableVertices=Math.min(style.maxVertices-vertexCount,FLOW_BODY_PLAN_VERTICES-budget.vertices),availableWork=Math.min(style.maxWork-routeWork,FLOW_BODY_PLAN_WORK-budget.work);
    if(availableVertices<4)fail('FLOW_RIBBON_VERTEX_LIMIT','Flow bodies exceed their route or aggregate vertex budget.','body.maxVertices');if(availableWork<1)fail('FLOW_RIBBON_WORK_LIMIT','Flow bodies exceed their route or aggregate work budget.','body.maxWork');
    const startCap=source.startCut==='none'?capPoints(curve,true,startWidth,lineCap,style.tolerance,numeric,availableVertices-4,availableWork-1):[],endCap=source.endCut==='none'?capPoints(curve,false,endWidth,lineCap,style.tolerance,numeric,availableVertices-4-startCap.length,availableWork-1-startCap.length):[],capCount=startCap.length+endCap.length,remainingVertices=availableVertices-capCount,remainingWork=availableWork-capCount;
    if(remainingVertices<4)fail('FLOW_RIBBON_VERTEX_LIMIT','Flow bodies exceed their route or aggregate vertex budget.','body.maxVertices');if(remainingWork<1)fail('FLOW_RIBBON_WORK_LIMIT','Flow bodies exceed their route or aggregate work budget.','body.maxWork');
    const result=planFlowRibbonMesh({curve,startWidth,endWidth,tolerance:style.tolerance,maxVertices:remainingVertices,maxWork:remainingWork});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
    const mesh=result.value,count=mesh.parameters.length,left=mesh.polygon.slice(0,count),right=mesh.polygon.slice(count),polygon=[...left,...endCap,...right,...startCap],physicalStart=source.startCut==='none',physicalEnd=source.endCut==='none';let strokeLines:readonly (readonly XY[])[];
    if(physicalStart&&physicalEnd)strokeLines=[[...polygon,polygon[0]!,polygon[1]!]];
    else if(physicalEnd)strokeLines=[[...left,...endCap,...right]];
    else if(physicalStart)strokeLines=[[...right,...startCap,...left]];
    else strokeLines=[left,right];
    const bounds=visibleFill||visibleStroke?clippedBounds(inflateRouteBounds(boundsOf(polygon),visibleStroke?style.strokeWidth/2:0),clip):undefined;
    parts.push({polygon,fillPath:pathOf([polygon],true,9),strokeLines,strokePath:physicalStart&&physicalEnd?pathOf([polygon],true,9):pathOf(strokeLines,false,9),sourceRange:[...source.sourceRange] as [number,number],startCut:source.startCut,endCut:source.endCut,bounds});
    const vertices=polygon.length,work=mesh.work+capCount;vertexCount+=vertices;routeWork+=work;budget.vertices+=vertices;budget.work+=work;
  }
  return {shape:'ribbon',fillRule:'evenodd',growTowards:style.growTowards,fill,fillOpacity:style.fillOpacity,stroke:style.stroke,strokeWidth:style.strokeWidth,inheritFill:style.fill===undefined,parts,clip,bounds:mergeBounds(parts.map(part=>part.bounds).filter((bounds):bounds is Bounds=>!!bounds)),tolerance:style.tolerance,vertexCount};
}
/** Strict clip: tracker tolerance never selects ink outside the visible disk. */
export function hitFlowBody(body:PlannedFlowBody,point:XY,tolerance:number):boolean{
  const clip=body.clip;if(clip&&Math.hypot(point.x-clip.center.x,point.y-clip.center.y)>clip.radius)return false;
  const filled=body.fill!=='none'&&body.fillOpacity>0,stroked=body.stroke!=='none'&&body.strokeWidth>0;
  for(const part of body.parts){
    if(!part.bounds)continue;
    if(filled){if(insideRing(part.polygon,point))return true;for(let index=0;index<part.polygon.length;index++)if(segmentDistance(point,part.polygon[index]!,part.polygon[(index+1)%part.polygon.length]!)<=tolerance)return true;}
    if(stroked&&hitRouteLines({lines:part.strokeLines,width:body.strokeWidth,lineCap:'butt',lineJoin:'round',miterLimit:4},point,tolerance))return true;
  }return false;
}
export function placeFlowBody(body:PlannedFlowBody|undefined,transform:Readonly<{scale:number;offsetX:number;offsetY:number}>):PlannedFlowBody|undefined{
  if(!body)return;const {scale,offsetX,offsetY}=transform,p=(point:XY):XY=>({x:point.x*scale+offsetX,y:point.y*scale+offsetY}),b=(bounds:Bounds|undefined):Bounds|undefined=>bounds?{left:bounds.left*scale+offsetX,right:bounds.right*scale+offsetX,top:bounds.top*scale+offsetY,bottom:bounds.bottom*scale+offsetY}:undefined,parts=body.parts.map(part=>{const polygon=part.polygon.map(p),strokeLines=part.strokeLines.map(line=>line.map(p));return {...part,polygon,fillPath:pathOf([polygon],true,9),strokeLines,strokePath:part.startCut==='none'&&part.endCut==='none'?pathOf([polygon],true,9):pathOf(strokeLines,false,9),bounds:b(part.bounds)};});
  return {...body,parts,strokeWidth:body.strokeWidth*scale,tolerance:body.tolerance*scale,bounds:b(body.bounds),clip:body.clip?{kind:'circle',center:p(body.clip.center),radius:body.clip.radius*scale}:undefined};
}
