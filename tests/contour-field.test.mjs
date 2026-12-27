import assert from 'node:assert/strict';
import test from 'node:test';
import {createContourFieldColorSampler,createContourFieldSampler,prepareContourLayers} from '../dist/index.js';

const source={title:'Scalar fixture',url:'local:',license:'Test',version:'1',attribution:'Test'};
const options={id:'terrain',source,levels:[4,12],prepareField:true};
function ok(result){
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
}
const close=(actual,expected)=>assert(Math.abs(actual-expected)<1e-9,actual+' was not '+expected);

test('regular sampling matches the vector diagonal and does not interpolate through a missing cell',()=>{
  const grid={x:[0,1,2],y:[0,1],values:[0,0,null,0,8,24]};
  const scene=ok(prepareContourLayers(grid,options)),field=scene.field,sampler=ok(createContourFieldSampler(field));
  assert.equal(field.coordinateSpace,'planar');assert.equal(field.sampleCount,5);
  assert.deepEqual(field.domain,[0,24]);assert(Object.isFrozen(field));
  close(sampler.valueAt([.75,.25]),2);
  close(sampler.valueAt([.25,.75]),2);
  close(sampler.valueAt([1,.5]),4);
  assert.equal(sampler.valueAt([1.2,.5]),undefined);
  assert.equal(sampler.valueAt([-1,0]),undefined);
  grid.values[4]=80;grid.x[1]=1.5;
  close(sampler.valueAt([.75,.25]),2);
  assert.equal(ok(prepareContourLayers(grid,{...options,prepareField:false})).field,undefined);
});

test('scattered sampling uses the prepared triangles and skips triangles touching absent observations',()=>{
  const points=[{x:0,y:0,value:0},{x:8,y:0,value:8},{x:0,y:8,value:16},{x:20,y:20,value:null}];
  const scene=ok(prepareContourLayers({points},options)),sampler=ok(createContourFieldSampler(scene.field));
  close(sampler.valueAt([2,2]),6);
  assert.equal(sampler.valueAt([8,8]),undefined);assert.equal(sampler.valueAt([20,20]),undefined);
  assert.equal(sampler.valueAt([8,0]),8);assert.equal(sampler.valueAt([0,0]),0);
  assert.equal(createContourFieldSampler({...scene.field}).diagnostic.code,'INVALID_CONTOUR_FIELD');
});

test('the scalar palette uses original observations, including the first positive logarithmic value',()=>{
  const grid={x:[0,1],y:[0,1],values:[0,2,16,8]};
  const field=ok(prepareContourLayers(grid,{...options,colorScale:{type:'logarithmic',colors:['#000000','#ffffff']}})).field;
  const color=ok(createContourFieldColorSampler(field));
  assert.deepEqual(color.domain,[2,16]);
  assert.deepEqual(color.at(0),[0,0,0,0]);
  assert.deepEqual(color.at(2),[0,0,0,255]);
  assert.deepEqual(color.at(16),[255,255,255,255]);
});
