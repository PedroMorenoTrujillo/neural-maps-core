import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,joinMapData,prepareRouteLayer,preparePointLayer,planMap,withMapCamera,hitTestRoute,lonLatToPixel} from '../dist/index.js';
import {spatialIndex} from '../dist/spatial.js';
const source={title:'Fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Test'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const input={type:'FeatureCollection',features:['a','b'].map((id,i)=>({type:'Feature',id,properties:{name:id,code:100+i,nested:{tags:['original']}},geometry:{type:'Point',coordinates:[i*20,i*20]}}))};
const map=unwrap(prepareMap(input,{source}));
test('properties are owned and frozen; joins preserve geographic IDs and report unmatched tabular keys',()=>{
 const rows=[{externalCode:101,reading:0},{externalCode:100,reading:null},{externalCode:999,reading:2}],joined=unwrap(joinMapData(map,rows,{joinBy:['code','externalCode'],valueKey:'reading'}));
 assert.deepEqual(joined.data,[{featureId:'b',value:0},{featureId:'a',value:null}]);assert.deepEqual(joined.unmatchedKeys,['999']);assert(Object.isFrozen(map.features[0].properties.nested.tags));assert.deepEqual(map.features[0].properties.nested.tags,['original']);
 assert.equal(joinMapData(map,[{id:'a',value:1},{id:'a',value:2}]).status,'invalid');assert.equal(joinMapData(map,[{id:'a',value:Infinity}]).status,'invalid');
});
test('positional joins require exact source alignment and property keys must be unambiguous',()=>{
 assert.deepEqual(unwrap(joinMapData(map,[0,null],{joinBy:null})).data,[{featureId:'a',value:0},{featureId:'b',value:null}]);assert.equal(joinMapData(map,[1],{joinBy:null}).status,'invalid');
 const duplicate=unwrap(prepareMap({...input,features:input.features.map(f=>({...f,properties:{code:'same'}}))},{source}));assert.equal(joinMapData(duplicate,[{code:'same',value:10}],{joinBy:'code'}).status,'invalid');
});
test('STR range queries agree with brute force over multiple levels and empty inputs',()=>{
 const boxes=Array.from({length:1400},(_,i)=>({left:(i*17.13)%900,top:(i*37.41)%500,right:(i*17.13)%900+i%12,bottom:(i*37.41)%500+i%8})),index=spatialIndex(boxes);
 for(let i=0;i<80;i++){const b={left:i*11%900,top:i*23%500,right:i*11%900+70,bottom:i*23%500+50},expected=boxes.flatMap((a,j)=>a.left<=b.right&&a.right>=b.left&&a.top<=b.bottom&&a.bottom>=b.top?[j]:[]);assert.deepEqual(index.query(b).sort((a,b)=>a-b),expected);}
 assert.deepEqual(spatialIndex([]).query({left:0,right:1,top:0,bottom:1}),[]);
});
test('route and layer validation catches conflicting identities and incomplete geometry transactionally',()=>{
 assert.equal(prepareRouteLayer([{id:'a',coordinates:[[0,0],[1,1],[2,2]],value:1}],{id:'flows',type:'flow'}).status,'invalid');assert.equal(prepareRouteLayer([{id:'a',coordinates:[[0,0],[1,1]],value:-1}],{id:'flows',type:'flow'}).status,'invalid');
 const route=unwrap(prepareRouteLayer([{id:'a',coordinates:[[0,0],[1,1]]}],{id:'same'})),points=unwrap(preparePointLayer([{id:'a',coordinate:[0,0]}],{id:'same'}));assert.equal(planMap(map,{width:800,height:460,routeLayers:[route],pointLayers:[points]}).status,'invalid');
});
