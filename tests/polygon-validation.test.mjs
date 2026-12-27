import {collapsedRings} from './atlas.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';
import {prepareMap,planMap,lonLatToPixel,hitTestMap}from'../dist/index.js';
import {createPolygonValidator}from'../dist/polygon-validation.js';import {getMapTopologyReport,deriveMap}from'../dist/prepare.js';
import {geographicRingView}from'../dist/geo-rings.js';
const source={title:'Original topology fixture',url:'local:',version:'1',license:'Fixture',attribution:'Fixture'},rect=(x,y,w=10,h=10)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],feature=(id,rings)=>({type:'Feature',id,properties:{name:String(id)},geometry:{type:'Polygon',coordinates:rings}}),ok=result=>{assert.equal(result.status,'ok',JSON.stringify(result.diagnostic));return result.value;};
const prepare=(rings,options={})=>prepareMap(feature('region',rings),{source,...options});
function invalid(rings,codes){const input=feature('region',rings),before=JSON.stringify(input),result=prepareMap(input,{source});assert.equal(result.status,'invalid');assert(codes.includes(result.diagnostic.code),JSON.stringify(result.diagnostic));assert.equal(JSON.stringify(input),before);assert(!Object.isFrozen(input));return result;}
const circle=(x,y,r,n=64)=>{const ring=Array.from({length:n},(_,i)=>[x+Math.cos(i/n*Math.PI*2)*r,y+Math.sin(i/n*Math.PI*2)*r]);ring.push([...ring[0]]);return ring;};
function topology(rings,scale=[.01,.01]){return {type:'Topology',transform:{scale,translate:[0,0]},arcs:rings.map(ring=>ring.map((p,i)=>i?[p[0]-ring[i-1][0],p[1]-ring[i-1][1]]:p)),objects:{regions:{type:'GeometryCollection',geometries:[{type:'Polygon',id:0,properties:{name:'Original'},arcs:rings.map((_,i)=>[i])}]}}};}

test('P0: an external hole fails before a renderer can fill a phantom island or disagree with picking',()=>{
 const input={type:'FeatureCollection',features:[feature('r',[rect(0,0,5,5),rect(10,0,5,5)]),feature('other',[rect(25,0,5,5)])]},before=JSON.stringify(input),result=prepareMap(input,{source});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'POLYGON_HOLE_OUTSIDE');assert.equal(result.diagnostic.path,'input.features[0].geometry.coordinates[1]');assert.equal(JSON.stringify(input),before);
});
test('a hole in the notch of a concave exterior is rejected even when its bounds fit the exterior bounds',()=>{
 const u=[[0,0],[10,0],[10,10],[7,10],[7,3],[3,3],[3,10],[0,10],[0,0]];invalid([u,rect(4,5,1,1)],['POLYGON_HOLE_OUTSIDE']);invalid([u,rect(2,7,6,1)],['POLYGON_RING_INTERSECTION']);
});
test('hole edges leaving an exterior through exact source vertices are rejected instead of accepting ambiguous endpoint touches',()=>{
 const notched=[[0,0],[10,0],[10,10],[8,10],[7,5],[5,3],[3,5],[2,10],[0,10],[0,0]],hole=[[1,5],[9,5],[5,1],[1,5]];invalid([notched,hole],['POLYGON_HOLE_OUTSIDE']);
});
test('nested, overlapping lens-shaped and duplicate holes cannot toggle filled area back on',()=>{
 invalid([rect(-10,-10,20,20),rect(0,0,4,4),[[-2,2],[2,6],[6,2],[2,-2],[-2,2]]],['POLYGON_HOLES_OVERLAP']);
 invalid([rect(-10,-10,20,20),rect(-5,-5,10,10),rect(-2,-2,4,4)],['POLYGON_HOLES_OVERLAP']);invalid([rect(-10,-10,20,20),circle(-2,0,3),circle(2,0,3)],['POLYGON_RING_INTERSECTION']);invalid([rect(-10,-10,20,20),rect(-2,-2,4,4),rect(-2,-2,4,4)],['POLYGON_HOLES_OVERLAP']);
});
test('proper self-intersections are rejected for ordinary GeoJSON exteriors and holes, including tiny coordinates',()=>{
 const bow=[[0,0],[4,4],[0,4],[4,0],[0,0]];invalid([bow],['POLYGON_SELF_INTERSECTION']);invalid([rect(-10,-10,20,20),bow],['POLYGON_SELF_INTERSECTION']);invalid([bow.map(([x,y])=>[x*1e-9,y*1e-9])],['POLYGON_SELF_INTERSECTION']);
});
test('valid holes, reversed winding, repeated zero-length vertices, null geometry and original IDs remain owned and unchanged',()=>{
 const outer=rect(-10,-10,20,20),hole=rect(-2,-2,4,4),input={type:'FeatureCollection',features:[feature(0,[outer,hole]),{type:'Feature',id:'null',properties:{},geometry:null}]},before=JSON.stringify(input),map=ok(prepareMap(input,{source}));assert.equal(JSON.stringify(input),before);assert.equal(map.features[0].id,'0');assert.equal(map.features[1].geometry,null);assert.deepEqual(map.features[0].geometry.coordinates,[outer,hole]);assert(Object.isFrozen(map.features[0].geometry.coordinates));const reversed=ok(prepare([outer.toReversed(),hole.toReversed()]));assert.equal(reversed.features.length,1);const repeated=[...outer.slice(0,2),outer[1],...outer.slice(2)];ok(prepare([repeated,hole]));const frame=ok(planMap(map,{width:800,height:460,projection:'equirectangular'})),land=lonLatToPixel(frame,[5,0]),empty=lonLatToPixel(frame,[0,0]);assert.equal(hitTestMap(frame,land.x,land.y).id,'0');assert.equal(hitTestMap(frame,empty.x,empty.y),undefined);
});
test('planar source guards use original source units and enforce the same hole/crossing contract',()=>{
 const input=feature('floor',[rect(1e9,1e9,100,100),rect(1e9+20,1e9+20,10,10)]);ok(prepareMap(input,{source,coordinateSpace:'planar'}));const invalidFloor=feature('floor',[rect(1e9,1e9,100,100),rect(1e9+200,1e9+20,10,10)]);assert.equal(prepareMap(invalidFloor,{source,coordinateSpace:'planar'}).diagnostic.code,'POLYGON_HOLE_OUTSIDE');
});
test('antimeridian holes are aligned to their source exterior without changing any source position',()=>{
 const outer=[[170,-10],[-170,-10],[-170,10],[170,10],[170,-10]],hole=[[175,-3],[-175,-3],[-175,3],[175,3],[175,-3]],raw=feature('seam',[outer,hole]),before=JSON.stringify(raw),map=ok(prepareMap(raw,{source}));assert.equal(JSON.stringify(raw),before);assert.deepEqual(map.features[0].geometry.coordinates,[outer,hole]);const frame=ok(planMap(map,{width:800,height:460,projection:'equirectangular'})),sea=lonLatToPixel(frame,[178,0]),land=lonLatToPixel(frame,[172,0]);assert.equal(hitTestMap(frame,sea.x,sea.y),undefined);assert.equal(hitTestMap(frame,land.x,land.y).id,'seam');invalid([outer,rect(-2,-2,4,4)],['POLYGON_HOLE_OUTSIDE']);
});
test('Fiji seam closures unwrap as a small region while authored world rectangles and polar winding are retained',()=>{
 const fiji=[[-180,-16],[-179,-16],[-179,-17],[-180,-17],[179,-17],[179,-16],[180,-16],[-180,-16]],work=geographicRingView(fiji),xs=work.points.map(p=>p[0]);assert(Math.max(...xs)-Math.min(...xs)<=2);assert.equal(work.winding,0);assert.equal(work.seamClosures,1);assert.deepEqual(fiji[0],[-180,-16]);const full=[[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]];assert.equal(geographicRingView(full).points,full);ok(prepare([full]));const polar=[[-180,-89],[-90,-89],[0,-89],[90,-89],[180,-89],[-180,-89]],map=ok(prepare([polar])),report=getMapTopologyReport(map);assert.equal(report.sphericalPolygons,1);assert(report.samples.some(sample=>sample.reason==='spherical-ring-winding'));
});
test('real world110m keeps every source vertex/component and Fiji no longer fills a Greenwich strip',()=>{
 const raw=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url))),before=JSON.stringify(raw),map=ok(prepareMap(raw,{source,objectName:'countries',idProperty:'name'}));assert.equal(map.features.length,177);assert.equal(map.vertexCount,10587);assert.equal(JSON.stringify(raw),before);for(const projection of ['equirectangular','equalEarth','mercator']){const frame=ok(planMap(map,{width:800,height:460,projection}));for(const longitude of [0,90]){const p=lonLatToPixel(frame,[longitude,-16.6]);assert.notEqual(hitTestMap(frame,p.x,p.y)?.id,'Fiji');}}
});
test('explicit TopoJSON quantization retains sub-cell self-crossings with a bounded transparent source report',()=>{
 const ring=[[0,0],[-4,-4],[-11,-19],[-8,-19],[-5,-15],[-4,-10],[-4,-3],[0,-7],[10,-7],[10,10],[0,10],[0,0]],raw=topology([ring]),before=JSON.stringify(raw),map=ok(prepareMap(raw,{source})),report=getMapTopologyReport(map);assert.equal(JSON.stringify(raw),before);assert(report.quantizedSelfIntersections>=1);assert.equal(report.ambiguous,true);assert.deepEqual(report.quantization,[.01,.01]);assert.equal(report.scope,'source');assert.equal(report.polygons,1);assert(report.samples.some(sample=>sample.featureId==='0'&&sample.reason==='quantized-self-intersection'));assert(Object.isFrozen(report));assert(Object.isFrozen(report.samples));assert(Object.isFrozen(report.work));assert(report.work.visits<=report.work.maxVisits);const unquantized={...raw,arcs:[ring.map(([x,y])=>[x*.01,y*.01])]};delete unquantized.transform;assert.equal(prepareMap(unquantized,{source}).diagnostic.code,'POLYGON_SELF_INTERSECTION');assert.equal(prepareMap(feature(0,[ring.map(([x,y])=>[x*.01,y*.01])]),{source}).diagnostic.code,'POLYGON_SELF_INTERSECTION');
});
test('quantization never excuses robust crossings, external holes or nested/overlapping hole fill disagreements',()=>{
 const cases=[[[[0,0],[20,20],[0,20],[20,0],[0,0]]],[rect(0,0,10,10),rect(20,0,4,4)],[rect(0,0,20,20),rect(2,2,10,10),rect(4,4,2,2)],[rect(0,0,20,20),rect(2,2,8,8),rect(6,6,8,8)]];for(const rings of cases)assert.equal(prepareMap(topology(rings),{source}).status,'invalid');
});
test('all nine original quantized collapsed rings survive with no new distinct point or filled area',()=>{
 const fixture=collapsedRings(),arcs=fixture.arcs.map(a=>a.deltaPositions),indices=new Map(fixture.arcs.map((a,i)=>[a.index,i]));let repeated=0;for(const row of fixture.cases){const raw={type:'Topology',transform:fixture.transform,arcs,objects:{fragments:{type:'GeometryCollection',geometries:[{type:'Polygon',id:row.sourceFeatureId,properties:{name:row.sourceName},arcs:[row.arcReferences.map(ref=>indices.get(ref))]}]}}},before=JSON.stringify(raw),map=ok(prepareMap(raw,{source}));assert.equal(JSON.stringify(raw),before);assert.equal(map.features[0].id,row.sourceFeatureId);assert.equal(map.features[0].geometry.coordinates[0].length,4);assert.equal(getMapTopologyReport(map).zeroAreaRings,1);repeated+=4-fixture.arcs.find(a=>a.index===row.arcReferences[0]).deltaPositions.length;}assert.equal(repeated,10);
});
test('the source report caps samples, retains source scope for derived views and never holds source objects',()=>{
 const contact=[[0,0],[5,0],[2,0],[4,0],[1,0],[5,1],[0,1],[0,0]],input={type:'FeatureCollection',features:Array.from({length:40},(_,i)=>feature('contact-'+i,[contact]))},map=ok(prepareMap(input,{source})),report=getMapTopologyReport(map),subset=deriveMap(map,[map.features[0]]);assert(report.nonProperContacts>=40);assert.equal(report.samples.length,32);assert.equal(report.samplesTruncated,true);assert.equal(getMapTopologyReport(subset),report);assert.equal(getMapTopologyReport(subset).scope,'source');assert.equal(getMapTopologyReport({}),undefined);assert(!Object.values(report).includes(map));assert(!Object.values(report).includes(input));
});
test('index/edge and intersection circuit breakers fail with diagnostics before unbounded geometry work',()=>{
 const validate=createPolygonValidator('planar',{maxVisits:30});assert.throws(()=>validate([circle(0,0,10,256)],'fixture'),error=>error.code==='POLYGON_VALIDATION_BUDGET'&&error.path==='fixture');const comparisons=createPolygonValidator('planar',{maxComparisons:1});assert.throws(()=>comparisons([[[0,0],[100,0],[1,0],[99,0],[2,0],[98,0],[0,1],[0,0]]],'comparisons'),error=>error.code==='POLYGON_VALIDATION_BUDGET');
});
test('validation work budgets apply to the whole source and ordinary large coastlines use an indexed candidate set',()=>{
 const ring=circle(0,0,10,8192),probe=createPolygonValidator('geographic');probe([ring],'first');const report=probe.getReport();assert(report.work.visits<ring.length*256);assert(report.work.comparisons<ring.length*16);const bounded=createPolygonValidator('geographic',{maxVisits:report.work.visits+5});bounded([ring],'first');assert.throws(()=>bounded([ring],'second'),error=>error.code==='POLYGON_VALIDATION_BUDGET'&&error.path==='second');
});
test('dense exterior sweeps hand the remaining intersections to the spatial index',()=>{
 const ring=Array.from({length:256},(_,i)=>[i%2?10:1,i]);
 ring.push([0,256],[0,0],[...ring[0]]);
 const validate=createPolygonValidator('planar');
 assert.equal(validate([ring],'dense'),true);
 assert.equal(validate.getReport().work.comparisons,0);
 [ring[250],ring[252]]=[ring[252],ring[250]];
 assert.throws(()=>createPolygonValidator('planar')([ring],'dense'),error=>error.code==='POLYGON_SELF_INTERSECTION');
});

test('the unshifted longitude view retains total winding across adjacent half-turns', () => {
 const ring=[[-180,10],[0,20],[180,10]];
 const view=geographicRingView(ring);
 assert.equal(view.points,ring);
 assert.equal(view.winding,1);
 assert.equal(view.authoredWidth,false);
 assert.equal(view.seamClosures,0);
});
