import test from 'node:test';
import assert from 'node:assert/strict';
import {planFlowRibbonMesh,flowRibbonOffsetErrorBound} from '../dist/flow-ribbon-mesh.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},curve={start:{x:0,y:0},control:{x:100,y:400},end:{x:200,y:0}},offset=(curve,startWidth,endWidth,t,side)=>{const u=1-t,x=u*u*curve.start.x+2*u*t*curve.control.x+t*t*curve.end.x,y=u*u*curve.start.y+2*u*t*curve.control.y+t*t*curve.end.y,dx=2*(u*(curve.control.x-curve.start.x)+t*(curve.end.x-curve.control.x)),dy=2*(u*(curve.control.y-curve.start.y)+t*(curve.end.y-curve.control.y)),length=Math.hypot(dx,dy),w=(startWidth+(endWidth-startWidth)*t)/2;return {x:x-side*dy/length*w,y:y+side*dx/length*w};};
function verify(mesh,curve,startWidth,endWidth,tolerance){
  assert.equal(mesh.vertexCount,mesh.polygon.length);assert.equal(mesh.vertexCount,mesh.parameters.length*2);assert(mesh.maxErrorBound<=tolerance);assert(Object.isFrozen(mesh));assert(Object.isFrozen(mesh.polygon));assert(mesh.polygon.every(Object.isFrozen));
  const count=mesh.parameters.length;let maxObserved=0;
  for(let index=1;index<count;index++){
    const a=mesh.parameters[index-1],b=mesh.parameters[index],bound=flowRibbonOffsetErrorBound(curve,startWidth,endWidth,a,b);assert(bound<=tolerance);
    for(const side of [1,-1]){const p=side===1?mesh.polygon[index-1]:mesh.polygon[count*2-index],q=side===1?mesh.polygon[index]:mesh.polygon[count*2-1-index];
      // Sample the entire interval, including asymmetric points; certification
      // comes from the analytic bound, this independently checks the result.
      for(let sample=0;sample<=30;sample++){const fraction=sample/30,t=a+(b-a)*fraction,actual=offset(curve,startWidth,endWidth,t,side),linear={x:p.x+(q.x-p.x)*fraction,y:p.y+(q.y-p.y)*fraction},error=Math.hypot(actual.x-linear.x,actual.y-linear.y);maxObserved=Math.max(maxObserved,error);assert(error<=bound+1e-7,`error ${error}, bound ${bound}`);}
    }
  }return maxObserved;
}
test('adaptive offset mesh certifies both sides with the analytic interval bound',()=>{
  for(const [startWidth,endWidth]of [[0,40],[40,40],[40,0],[3,128]]){const mesh=ok(planFlowRibbonMesh({curve,startWidth,endWidth})),observed=verify(mesh,curve,startWidth,endWidth,.25);assert(observed>0);assert.equal(mesh.parameters[0],0);assert.equal(mesh.parameters.at(-1),1);assert(mesh.vertexCount<=8192);assert(mesh.work<=100000);}
  assert(!Object.isFrozen(curve));assert(!Object.isFrozen(curve.start));
});
test('straight profiles are exact and a clipped part retains its nonzero global starting width',()=>{
  const straight={start:{x:10,y:20},control:{x:60,y:20},end:{x:110,y:20}},full=ok(planFlowRibbonMesh({curve:straight,startWidth:0,endWidth:40})),part=ok(planFlowRibbonMesh({curve:straight,startWidth:16,endWidth:32}));assert.equal(full.vertexCount,4);assert.equal(part.vertexCount,4);assert.equal(full.polygon[0].y,20);assert.equal(part.polygon[0].y,28);assert.equal(part.polygon[1].y,36);verify(part,straight,16,32,.25);
  const empty=ok(planFlowRibbonMesh({curve:straight,startWidth:0,endWidth:0}));assert.equal(empty.vertexCount,0);assert.deepEqual(empty.polygon,[]);assert.deepEqual(empty.parameters,[]);
});
test('extreme curvatures, asymmetric widths and camera-scale coordinates retain their declared error',()=>{
  let state=127831;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  for(let index=0;index<24;index++){const x=index%2?1e8:0,y=index%2?-1e8:0,dx=10+random()*500,dy=random()*400-200,k=random()*4-2,c={start:{x,y},control:{x:x+dx/2+dy*k,y:y+dy/2-dx*k},end:{x:x+dx,y:y+dy}},startWidth=random()*128,endWidth=random()*128,tolerance=index%2?.1:.25,mesh=ok(planFlowRibbonMesh({curve:c,startWidth,endWidth,tolerance}));verify(mesh,c,startWidth,endWidth,tolerance);}
});
test('budget and numerical failures are explicit without returning an uncertified partial mesh',()=>{
  for(const [options,code]of [[{maxVertices:4},'FLOW_RIBBON_VERTEX_LIMIT'],[{maxDepth:0},'FLOW_RIBBON_DEPTH_LIMIT'],[{maxWork:1},'FLOW_RIBBON_WORK_LIMIT'],[{curve:{start:{x:0,y:0},control:{x:1,y:0},end:{x:0,y:0}}},'FLOW_RIBBON_CUSP'],[{curve:{start:{x:0,y:0},control:{x:0,y:0},end:{x:0,y:0}}},'FLOW_RIBBON_CUSP'],[{curve:{start:{x:1e12,y:0},control:{x:1e12-100,y:100},end:{x:1e12-200,y:0}},tolerance:1e-6},'FLOW_RIBBON_PRECISION'],[{curve:{start:{x:1e8,y:1e8},control:{x:1e8+1,y:1e8+1e-5},end:{x:1e8,y:1e8+2e-5}}},'FLOW_RIBBON_PRECISION'],[{maxVertices:16385},'INVALID_FLOW_RIBBON_OPTION'],[{maxDepth:25},'INVALID_FLOW_RIBBON_OPTION'],[{maxWork:1000001},'INVALID_FLOW_RIBBON_OPTION']]){const result=planFlowRibbonMesh({curve,startWidth:0,endWidth:40,...options});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,code);assert.equal(Object.hasOwn(result,'value'),false);}
  let calls=0;const input={};Object.defineProperty(input,'x',{enumerable:true,get(){calls++;return 0;}});assert.equal(planFlowRibbonMesh({curve:{...curve,start:input},startWidth:0,endWidth:40}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(calls,0);
});
