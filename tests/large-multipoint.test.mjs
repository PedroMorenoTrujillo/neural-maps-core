import assert from 'node:assert/strict';
import test from 'node:test';
import {planMap,prepareMap} from '../dist/index.js';

test('large MultiPoint geometries avoid the JavaScript call-argument limit',()=>{
  const count=150000;
  const geometry={
    type:'MultiPoint',
    coordinates:Array.from({length:count},(_,i)=>[-170+(i%340),-70+(i%140)]),
  };
  const input={type:'Feature',id:'dense',geometry,properties:{}};
  const source={title:'Synthetic',url:'local:',version:'1',license:'CC0',attribution:'Test'};
  const prepared=prepareMap(input,{source});
  assert.equal(prepared.status,'ok',prepared.diagnostic?.message);
  const planned=planMap(prepared.value,{width:390,height:330,projection:'equalEarth'});
  assert.equal(planned.status,'ok',planned.diagnostic?.message);
  assert.equal(planned.value.vertexCount,count);
  assert.equal(planned.value.baseFeatures[0].id,'dense');
});
