import test from 'node:test';import assert from 'node:assert/strict';
import {prepareMap,preparePlanarMap,planMap,prepareAreaLayer,withMapCamera,withInsetCamera,getMapFeature,getBaseMapFeature,hitTestMap,getAreaFeature,sourceCoordinateToPixel,queryMapItems,prepareMapData} from '../dist/index.js';
import {getPreparedMapFeature,preparedMapFeatureIndex} from '../dist/source-feature.js';
import {readSourceForTransform,deriveMap} from '../dist/prepare.js';
import {bindMapData} from '../dist/map-data.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;},source={title:'Original fixture',url:'local:',license:'Test',version:'1',attribution:'Authored source'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],raw=()=>({type:'FeatureCollection',features:[{type:'Feature',id:0,properties:{name:'Zero',value:999,population:0,nested:{code:'original',values:[null,false,0]}},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'__proto__',properties:{name:'Prototype ID',value:null},geometry:{type:'Polygon',coordinates:[ring(40)]}},{type:'Feature',id:'constructor',properties:{name:'Constructor ID',value:3},geometry:null}]}),prepare=input=>ok(prepareMap(input,{source}));

test('source getter returns the owned original feature by canonical ID including zero and prototype-like strings',()=>{
  const data=prepare(raw()),zero=getPreparedMapFeature(data,0);assert.strictEqual(zero,data.features[0]);assert.strictEqual(getPreparedMapFeature(data,'0'),zero);assert.strictEqual(getPreparedMapFeature(data,-0),zero);assert.strictEqual(getPreparedMapFeature(data,'__proto__'),data.features[1]);assert.strictEqual(getPreparedMapFeature(data,'constructor'),data.features[2]);assert.equal(getPreparedMapFeature(data,'unknown'),undefined);assert.equal(getPreparedMapFeature(data,'toString'),undefined);assert.equal(getPreparedMapFeature(data,'00'),undefined);assert.equal(getPreparedMapFeature(data,'constructor').geometry,null);
});

test('foreign and unbranded staging objects never expose metadata or execute ID coercion',()=>{
  const input=raw(),data=prepare(input),staged=ok(readSourceForTransform(input,{source}));let calls=0;const id={toString(){calls++;return '0';}},foreign={...data};Object.defineProperty(foreign,'features',{get(){calls++;throw Error('Do not inspect');}});
  for(const model of [input,staged,foreign,{schema:'neural-map-data/1',features:data.features},null,undefined])assert.equal(getPreparedMapFeature(model,'0'),undefined);
  for(const invalid of [NaN,Infinity,-Infinity,id,Symbol('0'),'', 'x'.repeat(2049)])assert.equal(getPreparedMapFeature(data,invalid),undefined);assert.equal(calls,0);
});

test('source metadata and coordinates are immutable snapshots and caller mutation cannot affect lookup',()=>{
  const input=raw(),data=prepare(input),feature=getPreparedMapFeature(data,0);assert.strictEqual(feature.properties,data.features[0].properties);assert(Object.isFrozen(feature));assert(Object.isFrozen(feature.properties));assert(Object.isFrozen(feature.properties.nested));assert(Object.isFrozen(feature.properties.nested.values));assert(Object.isFrozen(feature.geometry.coordinates[0][0]));assert(!Object.isFrozen(input.features[0].properties));
  input.features[0].properties.value=17;input.features[0].properties.nested.code='mutated';input.features[0].geometry.coordinates[0][0][0]=-100;assert.equal(feature.properties.value,999);assert.equal(feature.properties.nested.code,'original');assert.deepEqual(feature.geometry.coordinates[0][0],[-5,-5]);assert.throws(()=>{feature.properties.value=0;},TypeError);
});

test('idProperty retains canonical chosen IDs instead of falling back to raw GeoJSON IDs',()=>{
  const input=raw();input.features[0].id='raw-id';input.features.forEach((feature,index)=>{feature.properties.code=index===0?0:'selected-'+index;});const data=ok(prepareMap(input,{source,idProperty:'code'}));assert.equal(getPreparedMapFeature(data,'raw-id'),undefined);assert.strictEqual(getPreparedMapFeature(data,0),data.features[0]);assert.equal(getPreparedMapFeature(data,0).properties.code,0);assert.equal(getPreparedMapFeature(data,'selected-1').properties.name,'Prototype ID');
});

test('each source and derived subset has its own index while sharing only immutable feature references',()=>{
  const first=prepare(raw()),nextRaw=raw();nextRaw.features[0].properties.name='Replacement zero';const replacement=prepare(nextRaw),subset=deriveMap(first,[first.features[1],first.features[0]]);
  assert.equal(getPreparedMapFeature(first,0).name,'Zero');assert.equal(getPreparedMapFeature(replacement,0).name,'Replacement zero');assert.strictEqual(getPreparedMapFeature(subset,0),first.features[0]);assert.equal(preparedMapFeatureIndex(subset).get('0'),1);assert.equal(preparedMapFeatureIndex(first).get('0'),0);assert.equal(getPreparedMapFeature(subset,'constructor'),undefined);assert.notStrictEqual(preparedMapFeatureIndex(first),preparedMapFeatureIndex(replacement));assert.strictEqual(preparedMapFeatureIndex(first),preparedMapFeatureIndex(first));
});

test('source lookup and measurement bindings share the exact same source ID index',()=>{
  const data=prepare(raw()),index=preparedMapFeatureIndex(data),empty=bindMapData(data,undefined),measurements=ok(prepareMapData([{featureId:'0',value:0},{featureId:'unknown',value:null}])),binding=bindMapData(data,measurements);
  assert.strictEqual(empty.sourceIds,index);assert.strictEqual(binding.sourceIds,index);assert.strictEqual(bindMapData(data,measurements),binding);assert.deepEqual(binding.unmatchedDataIds,['unknown']);assert.equal(binding.values.get('0'),0);assert.equal(getPreparedMapFeature(data,0).properties.value,999);
});

test('layout, camera and measurement replacements preserve O(1) immutable source metadata references',()=>{
  const data=prepare(raw()),feature=getPreparedMapFeature(data,0),scene=ok(planMap(data,{width:800,height:500,projection:'equirectangular',data:[{featureId:'0',value:0}]})),moved=ok(withMapCamera(scene,{zoom:2,panX:20,panY:10}));
  for(const frame of [scene,moved]){const rendered=getMapFeature(frame,'0','main'),base=getBaseMapFeature(frame,'0');assert.strictEqual(rendered.properties,feature.properties);assert.strictEqual(base.properties,feature.properties);assert.equal(rendered.value,0);assert.equal(rendered.properties.value,999);assert.equal(rendered.properties.population,0);assert(Object.isFrozen(rendered.properties.nested));}
  const changed=ok(planMap(data,{width:800,height:500,projection:'equirectangular',data:[{featureId:'0',value:17}],regionVisibility:{hiddenIds:['constructor']}}));assert.equal(getMapFeature(changed,'0').value,17);assert.strictEqual(getMapFeature(changed,'0').properties,feature.properties);assert.strictEqual(getBaseMapFeature(changed,'constructor').properties,getPreparedMapFeature(data,'constructor').properties);assert.strictEqual(getPreparedMapFeature(data,0),feature);assert.deepEqual(feature.geometry.coordinates[0][0],[-5,-5]);
});

test('replacement sources with matching IDs expose candidate-frame metadata rather than old source metadata',()=>{
  const first=prepare(raw()),nextRaw=raw();nextRaw.features[0].properties.name='Replacement';nextRaw.features[0].properties.value=2000;const next=prepare(nextRaw),before=ok(planMap(first,{width:800,height:500,data:[{featureId:'0',value:0}]})),candidate=ok(planMap(next,{width:800,height:500,data:[{featureId:'0',value:0}]}));
  assert.equal(getMapFeature(before,'0').properties.value,999);assert.equal(getMapFeature(candidate,'0').properties.value,2000);assert.equal(getMapFeature(candidate,'0').value,0);assert.strictEqual(getMapFeature(candidate,'0').properties,getPreparedMapFeature(next,0).properties);assert.notStrictEqual(getMapFeature(candidate,'0').properties,getPreparedMapFeature(first,0).properties);
});

test('inset placement, composite regions, picking and independent inset cameras retain original metadata',()=>{
  const data=prepare(raw()),original=getPreparedMapFeature(data,'__proto__'),scene=ok(planMap(data,{width:800,height:500,projection:'equirectangular',data:[{featureId:'__proto__',value:5}],insets:[{id:'islands',featureIds:['__proto__'],viewport:{x:60,y:50,width:35,height:40}}]})),moved=ok(withInsetCamera(scene,'islands',{zoom:2,panX:10,panY:-5}));
  for(const frame of [scene,moved]){const composite=getMapFeature(frame,'__proto__'),placed=getMapFeature(frame,'__proto__','islands'),base=getBaseMapFeature(frame,'__proto__','islands'),p=sourceCoordinateToPixel(frame,[45,0],'islands'),hit=hitTestMap(frame,p.x,p.y),queried=ok(queryMapItems(frame,p.x,p.y,{kinds:['region']})).items[0];for(const feature of [composite,placed,base,hit,queried.feature]){assert.strictEqual(feature.properties,original.properties);assert.equal(feature.properties.value,null);assert.equal(feature.value,5);}assert.equal(queried.viewId,'islands');assert.strictEqual(frame.baseFeatures.find(f=>f.id==='__proto__').properties,original.properties);}
  assert.deepEqual(original.geometry.coordinates[0][0],[40,-5]);
});

test('independent area sources with identical IDs expose their own metadata and applied measurements',()=>{
  const root=prepare(raw()),areaRaw=raw();areaRaw.features[0].properties.name='Area source';areaRaw.features[0].properties.value=111;const areaData=prepare(areaRaw),layer=ok(prepareAreaLayer(areaData,{id:'independent',data:[{featureId:'0',value:7}]})),scene=ok(planMap(root,{width:800,height:500,projection:'equirectangular',data:[{featureId:'0',value:0}],areaLayers:[layer]})),moved=ok(withMapCamera(scene,{zoom:2,panX:10,panY:5}));
  for(const frame of [scene,moved]){const rootFeature=getMapFeature(frame,'0'),hit=getAreaFeature(frame,'independent','0');assert.equal(rootFeature.properties.value,999);assert.equal(rootFeature.value,0);assert.strictEqual(hit.feature.properties,getPreparedMapFeature(areaData,0).properties);assert.equal(hit.feature.properties.value,111);assert.equal(hit.feature.properties.name,'Area source');assert.equal(hit.feature.value,7);}
});

test('planar source lookup returns source units and frame properties never become transformed XY metadata',()=>{
  const input={type:'FeatureCollection',features:[{type:'Feature',id:0,properties:{name:'Floor',localCode:0,value:8},geometry:{type:'Polygon',coordinates:[[[1000,2000],[1020,2000],[1020,2020],[1000,2020],[1000,2000]]]}}]},data=ok(preparePlanarMap(input,{source})),feature=getPreparedMapFeature(data,0),scene=ok(planMap(data,{width:800,height:500,data:[{featureId:'0',value:0}],camera:{zoom:2,panX:30,panY:-10}})),rendered=getMapFeature(scene,'0');assert.strictEqual(rendered.properties,feature.properties);assert.equal(rendered.properties.localCode,0);assert.equal(rendered.properties.value,8);assert.equal(rendered.value,0);assert.deepEqual(feature.geometry.coordinates[0][0],[1000,2000]);assert.notEqual(rendered.polygons[0].outer[0].x,1000);assert.strictEqual(getPreparedMapFeature(data,0).geometry,feature.geometry);
});

test('prototype-like property keys remain ordinary immutable source metadata in lookup and rendered regions',()=>{
  const input=raw();input.features[0].properties=JSON.parse('{"name":"Keys","__proto__":{"code":0},"constructor":false,"value":0}');const data=prepare(input),feature=getPreparedMapFeature(data,0),scene=ok(planMap(data,{width:800,height:500})),properties=getMapFeature(scene,'0').properties;assert.strictEqual(properties,feature.properties);assert.equal(properties.__proto__.code,0);assert.equal(properties.constructor,false);assert.equal(properties.value,0);assert.equal(Object.getPrototypeOf(properties),null);assert(Object.isFrozen(properties.__proto__));assert.equal({}.code,undefined);
});
