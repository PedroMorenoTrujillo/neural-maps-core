import type {MapResult,QuadraticCurve,XY} from './types.js';
import {attempt,record,finite,fail,freeze} from './validation.js';

/** Internal numerical experiment; not exported by the package root or used by routes yet. */
export interface FlowRibbonMeshOptions {
  readonly curve:QuadraticCurve;
  /** Full widths at this visible part's source parameter interval endpoints. */
  readonly startWidth:number;
  readonly endWidth:number;
  readonly tolerance?:number;
  readonly maxVertices?:number;
  readonly maxDepth?:number;
  readonly maxWork?:number;
}
export interface FlowRibbonMesh {
  /** Left side in increasing parameter order, then right side in reverse order. */
  readonly polygon:readonly XY[];
  /** One parameter per station; polygon has twice this many vertices. */
  readonly parameters:readonly number[];
  /** Analytic chord error bound plus the numerical precision reservation. */
  readonly maxErrorBound:number;
  readonly numericReservation:number;
  readonly work:number;
  readonly vertexCount:number;
}
interface Coefficients {readonly origin:XY;readonly vx:number;readonly vy:number;readonly ax:number;readonly ay:number;readonly acceleration:number;readonly w0:number;readonly dw:number;readonly numericReservation:number;}
const bounded=(value:unknown,fallback:number,min:number,max:number,path:string,integer=false)=>{const result=value===undefined?fallback:finite(value,path);if(result<min||result>max||integer&&!Number.isInteger(result))fail('INVALID_FLOW_RIBBON_OPTION','Ribbon option exceeds its supported budget.',path);return result;};
function position(input:unknown,path:string):XY{const point=record(input,path),x=finite(point.x,path+'.x'),y=finite(point.y,path+'.y');if(Math.max(Math.abs(x),Math.abs(y))>1e12)fail('FLOW_RIBBON_NUMERIC_RANGE','Ribbon coordinates exceed their supported numerical range.',path);return {x,y};}
function coefficients(curve:QuadraticCurve,startWidth:number,endWidth:number):Coefficients{
  const {start,control,end}=curve,vx=2*(control.x-start.x),vy=2*(control.y-start.y),ax=2*((end.x-control.x)-(control.x-start.x)),ay=2*((end.y-control.y)-(control.y-start.y));
  const magnitude=Math.max(Math.abs(start.x),Math.abs(start.y),Math.abs(control.x),Math.abs(control.y),Math.abs(end.x),Math.abs(end.y),startWidth,endWidth,1);
  const base:Coefficients={origin:start,vx,vy,ax,ay,acceleration:Math.hypot(ax,ay),w0:startWidth/2,dw:(endWidth-startWidth)/2,numericReservation:0},speed=minimumSpeed(base,0,1);
  // Reserve for coordinate arithmetic and normal conditioning. A near-cusp
  // derivative must not acquire a falsely tiny precision reservation merely
  // because its world coordinates are small or its offset width is large.
  return {...base,numericReservation:128*Number.EPSILON*magnitude*(1+(speed?Math.max(startWidth,endWidth)/2/speed:0))};
}
function minimumSpeed(c:Coefficients,from:number,to:number):number{
  const squared=c.ax*c.ax+c.ay*c.ay,parameter=squared?Math.max(from,Math.min(to,-(c.vx*c.ax+c.vy*c.ay)/squared)):from;
  return Math.hypot(c.vx+c.ax*parameter,c.vy+c.ay*parameter);
}
function errorBound(c:Coefficients,from:number,to:number):number{
  const minimum=minimumSpeed(c,from,to);if(!minimum)return Infinity;
  const ratio=c.acceleration/minimum,wmax=Math.max(c.w0+c.dw*from,c.w0+c.dw*to),second=c.acceleration+2*Math.abs(c.dw)*ratio+3*wmax*ratio*ratio;
  return second*(to-from)*(to-from)/8+c.numericReservation;
}
/** Mathematical bound for either normal offset's chord on [from,to]. */
export function flowRibbonOffsetErrorBound(curve:QuadraticCurve,startWidth:number,endWidth:number,from:number,to:number):number{return errorBound(coefficients(curve,startWidth,endWidth),from,to);}
function sample(c:Coefficients,parameter:number):Readonly<{left:XY;right:XY}>{
  const dx=c.vx+c.ax*parameter,dy=c.vy+c.ay*parameter,length=Math.hypot(dx,dy),width=c.w0+c.dw*parameter,x=c.origin.x+(c.vx+c.ax*parameter/2)*parameter,y=c.origin.y+(c.vy+c.ay*parameter/2)*parameter;
  if(!length)fail('FLOW_RIBBON_CUSP','A zero derivative has no unique ribbon normal.','curve');
  const nx=-dy/length*width,ny=dx/length*width;return {left:{x:x+nx,y:y+ny},right:{x:x-nx,y:y-ny}};
}
/**
 * Offset quadratic with a linear half-width profile. Accepted segments use the
 * analytic second-derivative bound, never midpoint-only flatness heuristics.
 * Geometry is bounded by maxVertices, DFS stack by maxDepth, evaluations by
 * maxWork. Both side arrays only own their final polygon's point objects.
 */
export function planFlowRibbonMesh(options:FlowRibbonMeshOptions):MapResult<FlowRibbonMesh>{return attempt(()=>{
  const input=record(options,'options'),rawCurve=record(input.curve,'curve'),curve:QuadraticCurve={start:position(rawCurve.start,'curve.start'),control:position(rawCurve.control,'curve.control'),end:position(rawCurve.end,'curve.end')},startWidth=bounded(input.startWidth,0,0,1024,'startWidth'),endWidth=bounded(input.endWidth,0,0,1024,'endWidth'),tolerance=bounded(input.tolerance,.25,1e-6,4,'tolerance'),maxVertices=bounded(input.maxVertices,8192,4,16384,'maxVertices',true),maxDepth=bounded(input.maxDepth,20,0,24,'maxDepth',true),maxWork=bounded(input.maxWork,100000,1,1000000,'maxWork',true),c=coefficients(curve,startWidth,endWidth);
  if(startWidth===0&&endWidth===0)return freeze({polygon:[],parameters:[],maxErrorBound:0,numericReservation:c.numericReservation,work:0,vertexCount:0});
  if(c.numericReservation>=tolerance)fail('FLOW_RIBBON_PRECISION','Requested tolerance is below the reserved floating point precision at these coordinates.','tolerance');
  const speed=minimumSpeed(c,0,1),derivativeScale=Math.max(Math.hypot(c.vx,c.vy),Math.hypot(c.vx+c.ax,c.vy+c.ay),1);
  if(speed<=128*Number.EPSILON*derivativeScale)fail('FLOW_RIBBON_CUSP','Coincident endpoints or an unresolved zero derivative cannot form a bounded offset ribbon.','curve');
  const initial=sample(c,0),left:XY[]=[initial.left],right:XY[]=[initial.right],parameters:number[]=[0],stack:Array<Readonly<{from:number;to:number;depth:number}>>=[{from:0,to:1,depth:0}];let work=0,maxErrorBound=0;
  while(stack.length){
    if(++work>maxWork)fail('FLOW_RIBBON_WORK_LIMIT','Ribbon subdivision exceeds its work budget.','maxWork');
    const interval=stack.pop()!,bound=errorBound(c,interval.from,interval.to);
    if(bound<=tolerance){
      if((left.length+1)*2>maxVertices)fail('FLOW_RIBBON_VERTEX_LIMIT','Ribbon exceeds its vertex budget before reaching its declared tolerance.','maxVertices');
      const next=sample(c,interval.to);left.push(next.left);right.push(next.right);parameters.push(interval.to);maxErrorBound=Math.max(maxErrorBound,bound);continue;
    }
    if(interval.depth>=maxDepth)fail('FLOW_RIBBON_DEPTH_LIMIT','Ribbon cannot reach its declared tolerance within the subdivision depth budget.','maxDepth');
    const midpoint=(interval.from+interval.to)/2;stack.push({from:midpoint,to:interval.to,depth:interval.depth+1},{from:interval.from,to:midpoint,depth:interval.depth+1});
  }
  // Reverse reuses point objects; no duplicated coordinate objects or path text.
  return freeze({polygon:left.concat(right.reverse()),parameters,maxErrorBound,numericReservation:c.numericReservation,work,vertexCount:left.length+right.length});
});}
