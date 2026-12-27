import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createDistanceBands,geographicDistanceKm,prepareMap} from '../dist/index.js';

const source={title:'Distance fixtures',url:'local:distance-test',version:'1',license:'MIT',attribution:'Synthetic'};
const bands=[{id:'inner',maxKm:25},{id:'outer',maxKm:75}];

test('distance bands preserve their boundaries and prepare across the antimeridian',()=>{
  const center=[179.8,20];
  const result=createDistanceBands(center,bands);
  assert.equal(result.status,'ok');
  const [inner,outer]=result.value.features;
  assert.equal(inner.geometry.coordinates.length,1);
  assert.deepEqual(outer.geometry.coordinates[1],[...inner.geometry.coordinates[0]].reverse());
  assert.deepEqual([outer.properties.minKm,outer.properties.maxKm],[25,75]);
  for(const [band,radius] of [[inner,25],[outer,75]]){
    for(const vertex of band.geometry.coordinates[0]){
      assert.ok(Math.abs(geographicDistanceKm(center,vertex)-radius)<1e-8);
    }
  }
  const prepared=prepareMap(result.value,{source});
  assert.equal(prepared.status,'ok');
  assert.deepEqual(prepared.value.features.map(feature=>feature.id),['inner','outer']);
});

test('invalid band ranges are rejected and distance uses the shortest geodesic',()=>{
  assert.equal(createDistanceBands([181,0],bands).status,'invalid');
  assert.equal(createDistanceBands([0,89],bands.concat({id:'polar',maxKm:150})).status,'invalid');
  assert.equal(createDistanceBands([0,0],[...bands,{id:'outer',maxKm:100}]).status,'invalid');
  assert.equal(createDistanceBands([0,0],[...bands,{id:'overlap',maxKm:74}]).status,'invalid');
  assert.ok(Math.abs(geographicDistanceKm([-179,0],[179,0])-222.39)<.02);
});
