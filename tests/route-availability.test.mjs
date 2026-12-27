import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePointLayer,prepareFlowLayer,prepareRouteLayer,rebindFlowLayer} from '../dist/index.js';
import {getPreparedRouteAvailability,planRouteLayers} from '../dist/routes.js';

const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const coordinates=()=>[[0,0],[20,10]];
const source=()=>unwrap(preparePointLayer([{id:'a',coordinate:[0,0]},{id:'b',coordinate:[20,10]}],{id:'cities'}));
const states=(layer,ids)=>ids.map(id=>getPreparedRouteAvailability(layer,id));

test('route availability preserves zero, null and absent measurements without changing canonical legacy values',()=>{
  const rows=[{id:'absent',coordinates:coordinates()},{id:'null',coordinates:coordinates(),value:null},{id:'zero',coordinates:coordinates(),value:0},{id:'negative',coordinates:coordinates(),value:-2},{id:'number',coordinates:coordinates(),value:12}];
  const original=JSON.stringify(rows),layer=unwrap(prepareRouteLayer(rows,{id:'lines'}));
  assert.deepEqual(states(layer,rows.map(row=>row.id)),['absent','null','value','value','value']);
  assert.deepEqual(layer.routes.map(route=>route.value),[null,null,0,-2,12]);
  assert.equal(JSON.stringify(rows),original);
  assert.equal(Object.hasOwn(rows[0],'value'),false);
  assert.equal(getPreparedRouteAvailability(layer,'unknown'),undefined);
  rows[0].value=9;rows[1].value=10;rows[2].value=null;
  assert.deepEqual(states(layer,['absent','null','zero']),['absent','null','value']);
  assert.deepEqual(layer.routes.slice(0,3).map(route=>route.value),[null,null,0]);
  assert(Object.isFrozen(layer));assert(Object.isFrozen(layer.routes[0]));
});

test('flow availability reports source omission while preserving default weight and all render widths',()=>{
  const rows=[{id:'absent',from:'a',to:'b'},{id:'null',from:'a',to:'b',weight:null},{id:'zero',from:'a',to:'b',weight:0},{id:'one',from:'a',to:'b',weight:1}];
  const original=JSON.stringify(rows),layer=unwrap(prepareFlowLayer(rows,{id:'flows',pointLayers:[source()]}));
  assert.deepEqual(states(layer,rows.map(row=>row.id)),['absent','null','value','value']);
  assert.deepEqual(layer.routes.map(route=>route.value),[1,null,0,1]);
  assert.deepEqual(layer.flowData.map(row=>row.weight),[1,null,0,1]);
  const frame=planRouteLayers([layer],'equirectangular',{scale:100,offsetX:0,offsetY:0})[0];
  assert(frame.routes[0].width>0);assert.equal(frame.routes[1].width,0);assert(frame.routes[2].width>0);
  assert.equal(JSON.stringify(rows),original);assert.equal(Object.hasOwn(rows[0],'weight'),false);
});

test('flow endpoint rebinding and repeated cache hits preserve original availability independently of normalized flowData',()=>{
  const originalPoints=source(),rows=[{id:'absent',from:'a',to:'b'},{id:'null',from:'a',to:'b',weight:null},{id:'zero',from:'a',to:'b',weight:0}];
  const layer=unwrap(prepareFlowLayer(rows,{id:'flows',pointLayers:[originalPoints]}));
  const replacements=unwrap(preparePointLayer([{id:'a',coordinate:[2,3]},{id:'b',coordinate:[15,5]}],{id:'cities'}));
  const next=unwrap(rebindFlowLayer(layer,[replacements]));
  assert.notEqual(next,layer);assert.equal(next.flowData,layer.flowData);
  assert.deepEqual(next.routes[0].coordinates,[[2,3],[15,5]]);
  assert.deepEqual(states(next,rows.map(row=>row.id)),['absent','null','value']);
  assert.equal(unwrap(rebindFlowLayer(layer,[replacements])),next);
  assert.equal(unwrap(rebindFlowLayer(next,[replacements])),next);
  const thirdPoints=unwrap(preparePointLayer([{id:'a',coordinate:[4,6]},{id:'b',coordinate:[10,8]}],{id:'cities'}));
  const third=unwrap(rebindFlowLayer(next,[thirdPoints]));
  assert.deepEqual(states(third,rows.map(row=>row.id)),['absent','null','value']);
  assert.deepEqual(states(layer,rows.map(row=>row.id)),['absent','null','value']);
  assert.deepEqual(layer.routes[0].coordinates,[[0,0],[20,10]]);
});

test('measurement-only endpoint replacements retain model identity and source state',()=>{
  const original=source(),layer=unwrap(prepareFlowLayer([{id:'default',from:'a',to:'b'}],{id:'flows',pointLayers:[original]}));
  const changed=unwrap(preparePointLayer([{id:'a',coordinate:[0,0],value:0},{id:'b',coordinate:[20,10],value:null}],{id:'cities'}));
  assert.equal(unwrap(rebindFlowLayer(layer,[changed])),layer);
  assert.equal(getPreparedRouteAvailability(layer,'default'),'absent');
  assert.equal(getPreparedRouteAvailability({...layer},'default'),undefined);
});

test('route source IDs retain prototype-like names and multiple independent layers',()=>{
  const ids=['__proto__','constructor','toString'],first=unwrap(prepareRouteLayer(ids.map((id,i)=>({id,coordinates:coordinates(),...(i===0?{}:i===1?{value:null}:{value:0})})),{id:'first'}));
  const second=unwrap(prepareRouteLayer([{id:'__proto__',coordinates:coordinates(),value:0}],{id:'second'}));
  assert.deepEqual(states(first,ids),['absent','null','value']);
  assert.equal(getPreparedRouteAvailability(second,'__proto__'),'value');
  assert.equal(getPreparedRouteAvailability(second,'constructor'),undefined);
  assert.equal(getPreparedRouteAvailability(first,'missing'),undefined);
});
