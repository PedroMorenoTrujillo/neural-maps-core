import test from 'node:test';import assert from 'node:assert/strict';
import {preparePointLayer,prepareFlowLayer,rebindFlowLayer,getPreparedRouteAvailability} from '../dist/index.js';
import {planRouteLayers} from '../dist/routes.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const points=(count,shift)=>ok(preparePointLayer(Array.from({length:count},(_,i)=>({id:i===0?'a':i===1?'b':'unused-'+i,coordinate:[(i===0?-2:i===1?2:0)+shift,0]})),{id:'points'}));
function fixture(){
  const first=points(100000,0),root=ok(prepareFlowLayer([{id:'link',from:'a',to:'b',colorValue:0}],{id:'flows',pointLayers:[first],colorKey:'colorValue',colorScale:{colors:['#000000','#ffffff']}}));
  const second=points(1000,1),middle=ok(rebindFlowLayer(root,[second])),third=points(1000,2),latest=ok(rebindFlowLayer(middle,[third]));
  assert.strictEqual(ok(rebindFlowLayer(root,[second])),middle);assert.strictEqual(ok(rebindFlowLayer(middle,[third])),latest);
  return {root,latest,references:[new WeakRef(first),new WeakRef(second),new WeakRef(third),new WeakRef(middle)]};
}
// Explicit Node heap acceptance probe; ordinary tests do not require a GC-capable runtime.
// Run: node --expose-gc --test --test-isolation=none tests/flow-source-retention.test.mjs
test('live flow snapshots do not retain unused point datasets or a chain of intermediate rebound flows',{skip:typeof globalThis.gc!=='function'},async()=>{
  const {root,latest,references}=fixture();let collected=false;
  for(let attempt=0;attempt<16;attempt++){
    await new Promise(resolve=>setImmediate(resolve));globalThis.gc();await new Promise(resolve=>setImmediate(resolve));
    if(references.every(reference=>reference.deref()===undefined)){collected=true;break;}
  }
  assert(collected,'Unreferenced endpoint datasets and intermediate flow should be collectible with controlled Node GC.');
  assert.deepEqual(root.routes[0].coordinates,[[-2,0],[2,0]]);assert.deepEqual(latest.routes[0].coordinates,[[0,0],[4,0]]);assert.strictEqual(latest.colorScale,root.colorScale);assert.strictEqual(latest.colorDomain,root.colorDomain);assert.equal(getPreparedRouteAvailability(latest,'link'),'absent');
  assert.equal(planRouteLayers([root],'equirectangular',{scale:100,offsetX:0,offsetY:0})[0].routes[0].color,'#808080');
  const replacement=points(2,3),next=ok(rebindFlowLayer(root,[replacement]));assert.deepEqual(next.routes[0].coordinates,[[1,0],[5,0]]);assert.strictEqual(next.colorScale,root.colorScale);
});
