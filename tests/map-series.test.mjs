import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap} from '../dist/index.js';
import {preparePlanarMap} from '../dist/planar.js';
import {prepareMapSeries} from '../dist/map-series.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Original geometry fixture',url:'local:',license:'Test',version:'1',attribution:'Original authored polygons'};
const polygon=(x=0,y=0)=>({type:'Polygon',coordinates:[[[x,y],[x+2,y],[x+2,y+2],[x,y+2],[x,y]]]});
const shared=unwrap(prepareMap({type:'FeatureCollection',features:['a','b','c'].map((id,i)=>({type:'Feature',id,properties:{name:'Original '+id,code:100+i},geometry:polygon(i*5)}))},{source}));

test('inline series prepares only supplied geometry with zero, null and absent values',()=>{
  const rows=[{id:'a',name:'Original A',geometry:polygon(),value:0,properties:{code:'A',nested:{tags:['retained']}}},{id:'b',geometry:polygon(5),value:null},{id:'c',geometry:polygon(10)}],result=unwrap(prepareMapSeries(rows,{id:'inline',source}));
  assert.equal(result.schema,'neural-map-series/1');assert.equal(result.map.coordinateSpace,'geographic');assert.equal(result.map.features.length,3);assert.deepEqual(result.map.features.map(f=>f.id),['a','b','c']);assert.equal(result.map.features[0].name,'Original A');assert.deepEqual(result.inlineIds,['a','b','c']);assert.deepEqual(result.unmatchedIds,[]);assert.deepEqual(result.records.map(r=>[r.sourceIndex,r.id,r.kind,r.availability]),[[0,'a','inline','value'],[1,'b','inline','null'],[2,'c','inline','absent']]);assert.deepEqual(result.layer.values,[{featureId:'a',value:0},{featureId:'b',value:null}]);assert.strictEqual(result.layer.map,result.map);assert.strictEqual(result.records[0].geometry,result.map.features[0].geometry);
  const frame=unwrap(planMap(result.map,{width:800,height:480,areaLayers:[result.layer]}));assert.deepEqual(frame.areaLayers[0].features.map(f=>f.availability),['value','null','absent']);assert.equal(frame.areaLayers[0].features.length,3);
  rows[0].geometry.coordinates[0][0][0]=50;rows[0].properties.nested.tags.push('changed');rows[0].value=99;assert.equal(result.records[0].geometry.coordinates[0][0][0],0);assert.deepEqual(result.records[0].properties.nested.tags,['retained']);assert.equal(result.records[0].value,0);assert(!Object.isFrozen(rows[0]));assert(Object.isFrozen(result.records[0].properties.nested.tags));
});

test('measurements on a shared source reuse the exact prepared map and immutable geometry',()=>{
  const first=unwrap(prepareMapSeries([{id:'b',name:'Presentation metadata only',value:0,properties:{note:'retained'}},{id:'unknown',value:2},{id:'another-unknown'}],{id:'series-one',map:shared})),second=unwrap(prepareMapSeries([{id:'a',value:14},{id:'b',value:null}],{id:'series-two',map:shared,source:{...source}}));
  assert.strictEqual(first.map,shared);assert.strictEqual(second.map,shared);assert.strictEqual(first.sharedMap,shared);assert.strictEqual(first.map.features[0].geometry,shared.features[0].geometry);assert.deepEqual(first.inlineIds,[]);assert.deepEqual(first.unmatchedIds,['unknown','another-unknown']);assert.equal(first.map.features[1].name,'Original b');assert.equal(first.records[0].name,'Presentation metadata only');assert.equal(first.records[0].properties.note,'retained');assert.deepEqual(first.layer.values,[{featureId:'b',value:0},{featureId:'unknown',value:2}]);
  const frame=unwrap(planMap(shared,{width:800,height:480,areaLayers:[first.layer,second.layer]}));assert.deepEqual(frame.areaLayers[0].unmatchedDataIds,['unknown']);assert.equal(frame.areaLayers[0].features.length,3);assert.deepEqual(frame.areaLayers[0].features.map(f=>f.availability),['absent','value','absent']);assert.deepEqual(frame.areaLayers[1].features.map(f=>f.availability),['value','null','absent']);assert.equal(shared.features[1].name,'Original b');
});

test('inline extension retains every shared identity and original geometry reference',()=>{
  const input=[{id:'a',value:1},{id:'d',geometry:polygon(20),value:9},{id:'unknown',value:3}],result=unwrap(prepareMapSeries(input,{id:'extended',map:shared}));
  assert.notStrictEqual(result.map,shared);assert.deepEqual(result.map.features.map(f=>f.id),['a','b','c','d']);assert.strictEqual(result.map.features[0],shared.features[0]);assert.strictEqual(result.map.features[2].geometry,shared.features[2].geometry);assert.deepEqual(result.inlineIds,['d']);assert.deepEqual(result.unmatchedIds,['unknown']);assert.equal(result.map.vertexCount,shared.vertexCount+5);assert.equal(shared.features.length,3);
  const next=unwrap(prepareMapSeries([{id:'d',value:10}],{id:'extended',map:result.map}));assert.strictEqual(next.map,result.map);assert.equal(next.layer.values[0].value,10);assert.equal(result.layer.values[1].value,9);
});

test('inline geometry conflicts cannot overwrite or reinterpret a shared region',()=>{
  const before=JSON.stringify(shared);
  for(const geometry of [polygon(),shared.features[0].geometry,null]){const result=prepareMapSeries([{id:'a',geometry,value:3}],{id:'bad',map:shared});assert.equal(result.diagnostic.code,'INLINE_GEOMETRY_CONFLICT');}
  assert.equal(JSON.stringify(shared),before);assert.equal(shared.features.length,3);
});

test('missing geometry remains unmatched and explicitly null source geometry remains null',()=>{
  const missing=unwrap(prepareMapSeries([{id:'no-geometry',value:0}],{id:'measurements',source}));assert.equal(missing.map.features.length,0);assert.deepEqual(missing.unmatchedIds,['no-geometry']);assert.equal(missing.records[0].geometry,undefined);assert.deepEqual(missing.layer.values,[{featureId:'no-geometry',value:0}]);
  const nullGeometry=unwrap(prepareMapSeries([{id:'explicit-null',geometry:null,value:null}],{id:'null-source',source}));assert.equal(nullGeometry.map.features.length,1);assert.equal(nullGeometry.map.features[0].geometry,null);assert.deepEqual(nullGeometry.inlineIds,['explicit-null']);assert.equal(nullGeometry.records[0].geometry,null);assert.equal(nullGeometry.map.vertexCount,0);
});

test('planar geometry uses its source space and cannot mix with geographic maps',()=>{
  const planar=unwrap(prepareMapSeries([{id:'room',geometry:polygon(1000,2000),value:0}],{id:'rooms',source,coordinateSpace:'planar'}));assert.equal(planar.map.coordinateSpace,'planar');assert.equal(unwrap(planMap(planar.map,{width:800,height:480,areaLayers:[planar.layer]})).projection,'planar');
  const next=unwrap(prepareMapSeries([{id:'room',value:3}],{id:'rooms',map:planar.map}));assert.strictEqual(next.map,planar.map);assert.equal(prepareMapSeries([{id:'room',value:3}],{id:'rooms',map:planar.map,coordinateSpace:'geographic'}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');assert.equal(prepareMapSeries([{id:'geo',geometry:polygon(1000,2000)}],{id:'geo',source}).diagnostic.code,'COORDINATE_RANGE');
  assert.equal(planMap(shared,{width:800,height:480,areaLayers:[planar.layer]}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');
});

test('explicit composite metadata updates keep old source objects and geometry intact',()=>{
  const updated={...source,title:'Composite fixture',version:'2',attribution:'Original fixture and explicit supplied extension'},result=unwrap(prepareMapSeries([{id:'a',value:1},{id:'d',geometry:polygon(20),value:2}],{id:'composite',map:shared,source:updated}));assert.equal(result.map.source.title,'Composite fixture');assert.equal(result.map.source.version,'2');assert.strictEqual(result.map.features[0].geometry,shared.features[0].geometry);assert.equal(shared.source.title,'Original geometry fixture');assert(!Object.isFrozen(updated));updated.title='changed';assert.equal(result.map.source.title,'Composite fixture');
  const metadataOnly=unwrap(prepareMapSeries([{id:'a',value:4}],{id:'metadata',map:shared,source:{...source,version:'3'}}));assert.notStrictEqual(metadataOnly.map,shared);assert.strictEqual(metadataOnly.map.features[0],shared.features[0]);assert.equal(metadataOnly.map.source.version,'3');
});

test('area styles, colors and ordering use the existing layer contract without freezing caller config',()=>{
  const colors={a:'#ff0000'},scale={domain:[0,10],colors:['#000000','#ffffff']},style={stroke:'#123456',dash:[3,2],opacity:.6},result=unwrap(prepareMapSeries([{id:'a',value:0}],{id:'styled',name:'Styled regions',map:shared,colors,colorScale:scale,style,affectsMapView:true}));assert.equal(result.layer.id,'styled');assert.equal(result.layer.name,'Styled regions');assert.equal(result.layer.affectsMapView,true);assert.equal(result.layer.colors.a,'#ff0000');assert.deepEqual(result.layer.style.dash,[3,2]);colors.a='#000000';scale.domain[1]=100;style.dash[0]=9;assert.equal(result.layer.colors.a,'#ff0000');assert.equal(result.layer.colorScale.domain[1],10);assert.deepEqual(result.layer.style.dash,[3,2]);assert(!Object.isFrozen(style.dash));
});

test('invalid identities, geometry, metadata and settings reject transactionally',()=>{
  const cases=[
    [[{id:'a',value:1},{id:'a',value:2}],{id:'s',map:shared},'DUPLICATE_DATA_ID'],
    [[{id:1,value:1},{id:'1',value:2}],{id:'s',map:shared},'DUPLICATE_DATA_ID'],
    [[{id:'a',value:Infinity}],{id:'s',map:shared},'INVALID_NUMBER'],
    [[{id:'a',value:'2'}],{id:'s',map:shared},'INVALID_NUMBER'],
    [[{id:'a',extra:true}],{id:'s',map:shared},'UNKNOWN_SERIES_FIELD'],
    [[{id:'a'}],{id:'s'},'SOURCE_REQUIRED'],
    [[{id:'a'}],{id:'s',map:{}},'UNPREPARED_MAP'],
    [[{id:'a'}],{id:'s',map:shared,extra:true},'UNKNOWN_SERIES_OPTION'],
    [[{id:'a'}],{id:'s',map:shared,affectsMapView:'yes'},'INVALID_AREA_OPTION'],
    [[{id:'inline',geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[0,1]]]} }],{id:'s',source},'INVALID_LINE']
  ];
  const before=JSON.stringify(shared);for(const [input,options,code] of cases){const result=prepareMapSeries(input,options);assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,code);assert(result.diagnostic.path);}assert.equal(JSON.stringify(shared),before);
  assert.equal(prepareMapSeries([],{id:'empty',source}).value.map.features.length,0);assert.strictEqual(unwrap(prepareMapSeries([],{id:'empty-shared',map:shared})).map,shared);
});

test('row/source budgets and accessors fail without reading executable properties',()=>{
  assert.equal(prepareMapSeries([{id:'a'},{id:'b'}],{id:'s',map:shared,maxRows:1}).status,'invalid');assert.equal(prepareMapSeries([{id:'d',geometry:polygon(20)}],{id:'s',map:shared,maxFeatures:3}).diagnostic.code,'FEATURE_LIMIT');assert.equal(prepareMapSeries([],{id:'s',map:shared,maxVertices:1}).diagnostic.code,'SERIES_SOURCE_BUDGET');assert.equal(prepareMapSeries([{id:'d',geometry:polygon(20)}],{id:'s',map:shared,maxVertices:17}).diagnostic.code,'VERTEX_LIMIT');
  let touched=0;const row={id:'a'};Object.defineProperty(row,'value',{enumerable:true,get(){touched++;return 1;}});assert.equal(prepareMapSeries([row],{id:'s',map:shared}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');const scale={};Object.defineProperty(scale,'domain',{enumerable:true,get(){touched++;return [0,1];}});assert.equal(prepareMapSeries([],{id:'s',map:shared,colorScale:scale}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(touched,0);
  const metadata={};metadata.self=metadata;assert.equal(prepareMapSeries([{id:'a',properties:metadata}],{id:'s',map:shared}).diagnostic.code,'SERIES_PROPERTY_BUDGET');assert(!Object.isFrozen(metadata));
});
