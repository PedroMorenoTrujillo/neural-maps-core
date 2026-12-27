import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap} from '../dist/index.js';
import {prepareMapData,isPreparedMapData,bindMapData} from '../dist/map-data.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Original measurement binding fixture',url:'local:',version:'1',license:'Test',attribution:'Authored geometry'};
const polygon=(x=0,y=0)=>({type:'Polygon',coordinates:[[[x,y],[x+4,y],[x+4,y+4],[x,y+4],[x,y]]]});
const geo=(ids=['a','b','c'],coordinateSpace='geographic')=>ok(prepareMap({type:'FeatureCollection',features:ids.map((id,i)=>({type:'Feature',id,properties:{name:'Original '+id},geometry:polygon((coordinateSpace==='planar'?1000:0)+i*20,coordinateSpace==='planar'?2000:0)}))},{source,coordinateSpace}));
const map=geo();
const comparable=frame=>({coordinateSpace:frame.coordinateSpace,projection:frame.projection,camera:frame.camera,unmatched:frame.unmatchedDataIds,domain:frame.colorDomain,missing:frame.missingValueCount,regions:frame.baseFeatures.map(f=>({id:f.id,name:f.name,value:f.value,availability:f.availability,color:f.color,path:f.path,linePath:f.linePath,anchor:f.anchor,bounds:f.bounds,polygons:f.polygons})),insets:frame.insets.map(inset=>({id:inset.id,frame:comparable(inset.frame)}))});

test('prepared measurements own original ID/value rows while caller objects remain mutable',()=>{
 const rows=[{featureId:'a',value:0,extra:{mutable:true}},{featureId:'b',value:null},{featureId:'missing',value:10}],prepared=ok(prepareMapData(rows));assert.equal(prepared.schema,'neural-map-measurements/1');assert(isPreparedMapData(prepared));assert(Object.isFrozen(prepared));assert(Object.isFrozen(prepared.rows));assert(Object.isFrozen(prepared.rows[0]));assert.deepEqual(prepared.rows,[{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'missing',value:10}]);assert(!Object.isFrozen(rows));assert(!Object.isFrozen(rows[0]));assert(!Object.isFrozen(rows[0].extra));rows[0].value=9;rows.push({featureId:'c',value:20});assert.equal(prepared.rows[0].value,0);assert.equal(prepared.rows.length,3);assert.strictEqual(ok(prepareMapData(prepared)),prepared);assert.equal(prepareMapData(prepared,{maxRows:1}).status,'invalid');assert(!isPreparedMapData({...prepared}));assert(!isPreparedMapData(JSON.parse(JSON.stringify(prepared))));
});

test('legacy raw and prepared plans agree for zero, null, absent and unmatched values in each source space',()=>{
 for(const coordinateSpace of ['geographic','planar']){const geometry=geo(['a','b','c'],coordinateSpace),rows=[{featureId:'b',value:null},{featureId:'unknown',value:1e200},{featureId:'a',value:0}],prepared=ok(prepareMapData(rows)),options={width:800,height:480,projection:coordinateSpace==='planar'?'planar':'equirectangular'};assert.deepEqual(comparable(ok(planMap(geometry,{...options,data:prepared}))),comparable(ok(planMap(geometry,{...options,data:rows}))));assert.deepEqual(ok(planMap(geometry,{...options,data:prepared})).baseFeatures.map(f=>f.availability),['value','null','absent']);assert.equal(geometry.features.length,3);}
});

test('domain, logarithmic, reversed stops and class semantics exclude unknown source measurements identically',()=>{
 const cases=[{rows:[{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'c',value:5},{featureId:'missing',value:1e200}],scales:[{}, {domain:[-10,10],colors:['#112233','#ddeeff']},{reversed:true,stops:[{offset:0,color:'#111111'},{offset:.5,color:'#ff0000'},{offset:1,color:'#eeeeee'}]},{classes:[{from:0,to:2,color:'#aa0000'},{from:2,to:5,color:'#00aa00'}],missingColor:'#333333'}]},{rows:[{featureId:'a',value:1},{featureId:'b',value:null},{featureId:'c',value:100},{featureId:'unknown',value:-999}],scales:[{type:'logarithmic'},{type:'logarithmic',domain:[1,1000],reversed:true}]}];
 for(const {rows,scales} of cases){const prepared=ok(prepareMapData(rows));for(const colorScale of scales){const options={width:800,height:480,colorScale};assert.deepEqual(comparable(ok(planMap(map,{...options,data:prepared}))),comparable(ok(planMap(map,{...options,data:rows}))));}}
});

test('compiled bindings cache by prepared data and exact source rather than mutating or dropping unknown IDs',()=>{
 const prepared=ok(prepareMapData([{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'unknown',value:10}])),first=bindMapData(map,prepared),again=bindMapData(map,prepared),otherMap=geo(['unknown','other']),other=bindMapData(otherMap,prepared);assert.strictEqual(first,again);assert.notStrictEqual(other,first);assert.deepEqual(first.unmatchedDataIds,['unknown']);assert.deepEqual(first.knownValues,[0]);assert.deepEqual(other.unmatchedDataIds,['a','b']);assert.deepEqual(other.knownValues,[10]);assert.strictEqual(first.matchingRows[0],prepared.rows[0]);assert.strictEqual(bindMapData(otherMap,prepared),other);assert.strictEqual(bindMapData(map,ok(prepareMapData([]))).sourceIds,first.sourceIds);
 const frame=ok(planMap(map,{width:800,height:480,data:prepared})),styled=ok(planMap(map,{width:800,height:480,data:prepared,colorScale:{colors:['#000000','#ffffff']}}));assert.strictEqual(frame.unmatchedDataIds,styled.unmatchedDataIds);assert.deepEqual(prepared.rows.map(row=>row.featureId),['a','b','unknown']);
});

test('source subset models preserve original measurement order and are reused rather than refiltered',()=>{
 const prepared=ok(prepareMapData([{featureId:'c',value:5},{featureId:'missing',value:9},{featureId:'b',value:null},{featureId:'a',value:0}])),binding=bindMapData(map,prepared),subsetSource=geo(['b','c']),subset=binding.forSource(subsetSource);assert(isPreparedMapData(subset));assert.strictEqual(binding.forSource(subsetSource),subset);assert.deepEqual(subset.rows,[{featureId:'c',value:5},{featureId:'b',value:null}]);assert.strictEqual(subset.rows[0],prepared.rows[0]);assert.deepEqual(bindMapData(subsetSource,subset).unmatchedDataIds,[]);assert.deepEqual(bindMapData(subsetSource,subset).knownValues,[5]);assert.strictEqual(bindMapData(subsetSource,subset),bindMapData(subsetSource,subset));assert.equal(prepared.rows.length,4);
});

test('geographic inset plans and matched-only visibility retain legacy original-ID/null semantics',()=>{
 const rows=[{featureId:'c',value:9},{featureId:'b',value:null},{featureId:'unknown',value:10},{featureId:'a',value:0}],prepared=ok(prepareMapData(rows)),options={width:800,height:480,projection:'equirectangular',insets:[{id:'source-b',featureIds:['b'],viewport:{x:65,y:60,width:30,height:30}}],regionVisibility:{mode:'matched'}};
 const first=ok(planMap(map,{...options,data:prepared})),legacy=ok(planMap(map,{...options,data:rows}));assert.deepEqual(comparable(first),comparable(legacy));assert.equal(first.insets[0].frame.baseFeatures[0].id,'b');assert.equal(first.insets[0].frame.baseFeatures[0].availability,'null');assert.deepEqual(first.insets[0].frame.unmatchedDataIds,[]);assert.deepEqual(first.unmatchedDataIds,['unknown']);assert.deepEqual(first.features.map(f=>f.id),['a','b','c']);
 const next=ok(planMap(map,{...options,data:prepared,colorScale:{colors:['#112233','#ddeeff']}}));assert.strictEqual(next.unmatchedDataIds,first.unmatchedDataIds);assert.strictEqual(next.insets[0].frame.unmatchedDataIds,first.insets[0].frame.unmatchedDataIds);
 const partial=ok(prepareMapData([{featureId:'b',value:null}]));assert.deepEqual(comparable(ok(planMap(map,{...options,data:partial}))),comparable(ok(planMap(map,{...options,data:partial.rows}))));
});

test('raw arrays are validated afresh even when their identity or shallow frozen wrapper is unchanged',()=>{
 const row={featureId:'a',value:0},raw=Object.freeze([row]),options={width:800,height:480},first=ok(planMap(map,{...options,data:raw}));row.value=7;const second=ok(planMap(map,{...options,data:raw}));assert.equal(first.baseFeatures[0].value,0);assert.equal(second.baseFeatures[0].value,7);assert.notStrictEqual(second.unmatchedDataIds,first.unmatchedDataIds);row.value=NaN;assert.equal(planMap(map,{...options,data:raw}).status,'invalid');
 const owned=ok(prepareMapData([{featureId:'a',value:0}]));assert.equal(planMap(map,{...options,data:{...owned}}).diagnostic.code,'UNPREPARED_MAP_DATA');assert.equal(planMap(map,{...options,data:JSON.parse(JSON.stringify(owned))}).diagnostic.code,'UNPREPARED_MAP_DATA');
});

test('duplicates, malformed rows, sparse/accessor inputs and budgets fail transactionally',()=>{
 for(const [rows,code] of [[[{featureId:'a',value:1},{featureId:'a',value:2}],'DUPLICATE_DATA_ID'],[[{featureId:'a',value:undefined}],'INVALID_NUMBER'],[[{featureId:'a',value:'1'}],'INVALID_NUMBER'],[[{featureId:'',value:0}],'INVALID_TEXT'],[[{featureId:'a',value:Infinity}],'INVALID_NUMBER']]){assert.equal(prepareMapData(rows).diagnostic.code,code);assert.equal(planMap(map,{width:800,height:480,data:rows}).diagnostic.code,code);}
 for(const maxRows of [0,-1,1.2,2000001,Infinity])assert.equal(prepareMapData([],{maxRows}).status,'invalid');assert.equal(prepareMapData([],{extra:1}).diagnostic.code,'UNKNOWN_MAP_DATA_OPTION');assert.equal(prepareMapData([{featureId:'a',value:0},{featureId:'b',value:null}],{maxRows:1}).status,'invalid');
 let calls=0;const row={featureId:'a'};Object.defineProperty(row,'value',{enumerable:true,get(){calls++;return 1;}});assert.equal(prepareMapData([row]).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(planMap(map,{width:800,height:480,data:[row]}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(calls,0);assert.equal(prepareMapData(new Array(1)).status,'invalid');assert.deepEqual(ok(prepareMapData([])).rows,[]);assert.equal(map.features.length,3);
});
