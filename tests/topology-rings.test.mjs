import {collapsedRings} from './atlas.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planMap,prepareMap,registerProjection} from '../dist/index.js';import {decodeTopology} from '../dist/topology.js';
const source={title:'Quantized source',url:'https://example.org',license:'Test',version:'1',attribution:'Test'};
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const topology=arc=>({type:'Topology',transform:{scale:[.1,.1],translate:[10,20]},objects:{regions:{type:'GeometryCollection',geometries:[{type:'Polygon',id:'a',properties:{name:'A'},arcs:[[0]]}]}},arcs:[arc]});
test('only already closed short TopoJSON rings gain repeated positions, with no distinct coordinate or area added',()=>{
 for(const [arc,expected] of [[[[0,0]],[[10,20],[10,20],[10,20],[10,20]]],[[[0,0],[0,0]],[[10,20],[10,20],[10,20],[10,20]]],[[[0,0],[1,0],[-1,0]],[[10,20],[10.1,20],[10,20],[10,20]]]]){const input=topology(arc),before=JSON.stringify(input),map=ok(prepareMap(input,{source,objectName:'regions'}));assert.equal(map.vertexCount,4);assert.deepEqual(map.features[0].geometry.coordinates[0],expected);assert.equal(map.features[0].id,'a');assert.equal(JSON.stringify(input),before);assert(!Object.isFrozen(input));assert(!Object.isFrozen(input.arcs[0]));const ring=map.features[0].geometry.coordinates[0];assert.equal(ring.reduce((sum,p,i)=>sum+p[0]*ring[(i+1)%ring.length][1]-ring[(i+1)%ring.length][0]*p[1],0),0);}
});
test('shared/reversed collapsed rings retain every feature, component, hole and source sequence',()=>{
 const input=topology([[0,0],[1,0],[-1,0]]);input.objects.regions.geometries.push({type:'MultiPolygon',id:'b',properties:{name:'B'},arcs:[[[~0]],[[0],[~0]]]});const m=ok(prepareMap(input,{source,objectName:'regions'}));assert.deepEqual(m.features.map(f=>f.id),['a','b']);assert.equal(m.features[1].geometry.coordinates.length,2);assert.equal(m.features[1].geometry.coordinates[1].length,2);assert.equal(m.vertexCount,16);const direct=m.features[0].geometry.coordinates[0],reverse=m.features[1].geometry.coordinates[0][0];assert.deepEqual(reverse.slice(0,3),direct.slice(0,3).reverse());assert.deepEqual(reverse[3],reverse[0]);
});
test('padding is charged to decoder and prepared-map vertex budgets',()=>{
 const input=topology([[0,0],[0,0]]);assert.throws(()=>decodeTopology(input,'regions',5),e=>e.code==='VERTEX_LIMIT');assert.equal(decodeTopology(input,'regions',6)[0].geometry.coordinates[0].length,4);assert.equal(prepareMap(input,{source,objectName:'regions',maxVertices:3}).diagnostic.code,'VERTEX_LIMIT');assert.equal(ok(prepareMap(input,{source,objectName:'regions',maxVertices:4})).vertexCount,4);
});
test('open or empty rings, disconnected arcs and absent references remain invalid',()=>{
 for(const arc of [[],[[0,0],[1,0]],[[0,0],[1,0],[0,1]],[[0,0],[1,0],[0,1],[-1,0]]])assert.equal(prepareMap(topology(arc),{source,objectName:'regions'}).status,'invalid');
 const absent=topology([[0,0],[0,0]]);absent.objects.regions.geometries[0].arcs=[[2]];assert.equal(prepareMap(absent,{source,objectName:'regions'}).diagnostic.code,'INVALID_ARC');const disconnected=topology([[0,0],[0,0]]);disconnected.arcs.push([[9,9],[0,0]]);disconnected.objects.regions.geometries[0].arcs=[[0,1]];assert.equal(prepareMap(disconnected,{source,objectName:'regions'}).diagnostic.code,'DISCONNECTED_ARCS');
});
test('arc preparation rejects accessors and non-finite coordinates after dequantization',()=>{
 let reads=0;
 const pair=[0,0];
 Object.defineProperty(pair,2,{get(){reads++;return 0;}});
 const options={source,objectName:'regions'};
 assert.equal(prepareMap(topology([pair]),options).diagnostic.code,'INVALID_ARRAY');

 const arc=[[0,0]];
 Object.defineProperty(arc,1,{get(){reads++;return [0,0];}});
 assert.equal(prepareMap(topology(arc),options).diagnostic.code,'INVALID_ARRAY');
 assert.equal(prepareMap(topology(new Array(2)),options).diagnostic.code,'INVALID_ARRAY');
 assert.equal(reads,0);

 const overflowing=topology([[2,0],[0,0],[0,0],[0,0]]);
 overflowing.transform.scale[0]=Number.MAX_VALUE;
 assert.equal(prepareMap(overflowing,options).diagnostic.code,'INVALID_NUMBER');
});
test('LineString and MultiLineString positions are never padded, and malformed GeoJSON is not relaxed',()=>{
 for(const type of ['LineString','MultiLineString']){const input=topology([[0,0],[0,0]]);input.objects.regions.geometries[0]={type,id:'line',arcs:type==='LineString'?[0]:[[0]]};const map=ok(prepareMap(input,{source,objectName:'regions'}));assert.equal(map.vertexCount,2);const line=type==='LineString'?map.features[0].geometry.coordinates:map.features[0].geometry.coordinates[0];assert.equal(line.length,2);}
 const badLine=topology([[0,0]]);badLine.objects.regions.geometries[0]={type:'LineString',id:'line',arcs:[0]};assert.equal(prepareMap(badLine,{source,objectName:'regions'}).status,'invalid');for(const coordinates of [[[[0,0]]],[[[0,0],[0,0]]],[[[0,0],[1,0],[0,0]]]])assert.equal(prepareMap({type:'Feature',id:'x',properties:{},geometry:{type:'Polygon',coordinates}},{source}).diagnostic.code,'INVALID_LINE');
});
test('all nine real world-atlas10m collapsed rings retain their exact source sequence and identity metadata',()=>{
 const fixture=collapsedRings(),arcs=fixture.arcs.map(a=>a.deltaPositions),index=new Map(fixture.arcs.map((a,i)=>[a.index,i]));let repeated=0;
 assert.equal(fixture.provenance.sha256,'3bc6f1d367a9bcec479841bae0e76092f512838411d0cef124e92eec4db45f79');assert.equal(fixture.cases.length,9);assert.equal(fixture.arcs.length,8);
 for(const [i,fragment] of fixture.cases.entries()){
  const original=fixture.arcs.find(a=>a.index===fragment.arcReferences[0]);let x=0,y=0;const expanded=original.deltaPositions.map(p=>{x+=p[0];y+=p[1];return [x*fixture.transform.scale[0]+fixture.transform.translate[0],y*fixture.transform.scale[1]+fixture.transform.translate[1]];});
  const input={type:'Topology',transform:fixture.transform,arcs,objects:{fragments:{type:'GeometryCollection',geometries:[{type:'Polygon',id:fragment.sourceFeatureId,properties:{name:fragment.sourceName},arcs:[fragment.arcReferences.map(ref=>index.get(ref))]}]}}},map=ok(prepareMap(input,{source,objectName:'fragments'})),ring=map.features[0].geometry.coordinates[0];assert.equal(map.features[0].id,fragment.sourceFeatureId);assert.equal(map.features[0].name,fragment.sourceName);assert.deepEqual(ring.slice(0,expanded.length),expanded);assert(ring.slice(expanded.length).every(p=>p[0]===expanded[0][0]&&p[1]===expanded[0][1]));assert.deepEqual([...new Set(ring.map(p=>JSON.stringify(p)))],[...new Set(expanded.map(p=>JSON.stringify(p)))]);assert.equal(ring.length,4);repeated+=ring.length-expanded.length;
 }
 assert.equal(repeated,10);assert.equal(fixture.cases[1].arcReferences[0],fixture.cases[3].arcReferences[0]);
});


test('TopoJSON points and multipoints charge decoder budgets before copying coordinate collections',()=>{
 const make=geometries=>({type:'Topology',objects:{points:{type:'GeometryCollection',geometries}},arcs:[]});
 const points=make([{type:'Point',id:'a',coordinates:[0,0]},{type:'Point',id:'b',coordinates:[1,1]}]);assert.throws(()=>decodeTopology(points,'points',1),error=>error.code==='VERTEX_LIMIT');assert.equal(decodeTopology(points,'points',2).length,2);
 const multi=make([{type:'MultiPoint',id:'m',coordinates:[[0,0],[1,1],[2,2]]}]);assert.throws(()=>decodeTopology(multi,'points',1),error=>error.code==='INVALID_ARRAY');assert.equal(decodeTopology(multi,'points',3)[0].geometry.coordinates.length,3);
 const combined={...multi,arcs:[[[0,0]]],objects:{points:{type:'GeometryCollection',geometries:[{type:'MultiPoint',id:'m',coordinates:[[0,0],[1,1]]}]}}};assert.throws(()=>decodeTopology(combined,'points',2),error=>error.code==='VERTEX_LIMIT');
 const map=ok(prepareMap(multi,{source,objectName:'points',maxVertices:3}));assert.equal(map.vertexCount,3);assert.equal(map.features[0].id,'m');assert.deepEqual(map.features[0].geometry.coordinates,[[0,0],[1,1],[2,2]]);assert(!Object.isFrozen(multi.objects.points.geometries[0].coordinates));
});

test('projected TopoJSON keeps private coordinates isolated and exposes frozen shared positions',()=>{
  const arc=[[0,0],[1,0],[0,1],[-1,-1]],input=topology(arc);
  input.objects.regions.geometries.push({type:'Polygon',id:'reversed',arcs:[[~0]]});
  input.arcs.map=()=>{throw Error('The caller cannot supply the decoded arrays');};
  const map=ok(prepareMap(input,{source,objectName:'regions'}));
  arc[0][0]=42;
  const options={width:400,height:300};
  const reference=ok(planMap(map,{...options,projection:'equalEarth'}));
  const captured=[];
  const unregister=registerProjection('topology-owned-coordinates',()=>({
    forward:position=>{captured.push(position);return [position[0],-position[1]];},
    inverse:([x,y])=>[x,-y]
  }));
  try{
    ok(planMap(map,{...options,projection:'topology-owned-coordinates'}));
    const ring=map.features[0].geometry.coordinates[0];
    const reversed=map.features[1].geometry.coordinates[0];
    assert.deepEqual(ring,[[10,20],[10.1,20],[10.1,20.1],[10,20]]);
    assert.ok(Object.isFrozen(ring)&&Object.isFrozen(reversed));
    assert.strictEqual(ring[1],reversed[2]);
    assert.ok(captured.includes(ring[1]));
    assert.throws(()=>{ring[1][0]=42;},TypeError);
    assert.deepEqual(ok(planMap(map,{...options,projection:'equalEarth'})).baseFeatures,reference.baseFeatures);
  }finally{unregister();}
});
