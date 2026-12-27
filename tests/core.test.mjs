import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {prepareMap,planMap,createProjection,hitTestMap,pixelToLonLat,lonLatToPixel,zoomCamera,fitFeatureCamera} from '../dist/index.js';
const source={title:'Test fixture',url:'https://example.org',license:'Test',version:'1',attribution:'Test fixture'};
const feature=(id,coordinates)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:structuredClone(coordinates)}});
const collection=features=>({type:'FeatureCollection',features});
const outer=[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]];
const hole=[[-3,-3],[-3,3],[3,3],[3,-3],[-3,-3]];
function prepared(input,options={}){const result=prepareMap(input,{source,...options});assert.equal(result.status,'ok',JSON.stringify(result));return result.value;}
function planned(data,options={}){const result=planMap(data,{width:800,height:480,...options});assert.equal(result.status,'ok',JSON.stringify(result));return result.value;}

test('preparation owns source geometry without changing it or losing null features',()=>{
 const input=collection([feature('real',[outer,hole]),{type:'Feature',id:'null',properties:{name:'No geometry'},geometry:null}]);
 const before=JSON.stringify(input),map=prepared(input);assert.equal(JSON.stringify(input),before);input.features[0].geometry.coordinates[0][0][0]=99;
 assert.equal(map.features[0].geometry.coordinates[0][0][0],-10);assert(Object.isFrozen(map.features[0].geometry.coordinates[0][0]));assert.equal(map.features.length,2);
 assert.equal(planned(map).features.find(f=>f.id==='null').path,'');
});
test('a measurement cannot invent or remove geographic features; zero, null and absence stay distinct',()=>{
 const map=prepared(collection([feature('zero',[outer]),feature('null',[outer]),feature('absent',[outer])]));
 const frame=planned(map,{data:[{featureId:'zero',value:0},{featureId:'null',value:null},{featureId:'invented',value:100}]});
 assert.deepEqual(frame.features.map(f=>f.id),['zero','null','absent']);assert.deepEqual(frame.features.map(f=>f.availability),['value','null','absent']);assert.equal(frame.features[0].value,0);assert.equal(frame.features[1].value,null);assert.deepEqual(frame.unmatchedDataIds,['invented']);
});
test('selection respects holes and empty space, with an interior anchor',()=>{
 const frame=planned(prepared(collection([feature('real',[outer,hole])])),{projection:'equirectangular'});
 const center=lonLatToPixel(frame,[0,0]),land=lonLatToPixel(frame,[7,0]);
 assert.equal(hitTestMap(frame,center.x,center.y),undefined);assert.equal(hitTestMap(frame,land.x,land.y).id,'real');assert.equal(hitTestMap(frame,-100,-100),undefined);
 const anchor=frame.features[0].anchor;assert.equal(hitTestMap(frame,anchor.x,anchor.y).id,'real');
});
test('dateline crossing is split into edge pieces; it does not fill the center of the world',()=>{
 const ring=[[170,-10],[-170,-10],[-170,10],[170,10],[170,-10]];
 const frame=planned(prepared(collection([feature('seam',[ring]),feature('center',[[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]]])])),{projection:'equirectangular'});
 assert.equal(frame.features[0].polygons.length,2);const greenwich=lonLatToPixel(frame,[0,5]);assert.equal(hitTestMap(frame,greenwich.x,greenwich.y),undefined);
 for(const lon of [-175,175]){const p=lonLatToPixel(frame,[lon,0]);assert.equal(hitTestMap(frame,p.x,p.y).id,'seam');}
});
test('all three native projections roundtrip geographic coordinates',()=>{
 for(const name of ['equirectangular','mercator','equalEarth'])for(const lon of [-179,-80,0,115,179])for(const lat of [-80,-20,0,45,80]){const p=createProjection(name),result=p.inverse(p.forward([lon,lat]));assert(result);assert(Math.hypot(lon-result[0],lat-result[1])<1e-7,name+' '+lon+','+lat);}
});
test('camera zoom preserves the geographic point under its anchor',()=>{
 const map=prepared(collection([feature('real',[outer])])),frame=planned(map),point=lonLatToPixel(frame,[4,2]),next=planned(map,{camera:zoomCamera(frame,3,point)}),after=lonLatToPixel(next,[4,2]);
 assert(Math.hypot(after.x-point.x,after.y-point.y)<1e-7);const original=pixelToLonLat(next,after.x,after.y);assert(Math.hypot(original[0]-4,original[1]-2)<1e-7);
 assert(fitFeatureCamera(frame,'real'));assert.equal(fitFeatureCamera(frame,'invented'),undefined);
});
test('TopoJSON decoder handles quantized shared and reversed arcs',()=>{
 const topology={type:'Topology',transform:{scale:[1,1],translate:[0,0]},arcs:[[[0,0],[5,0]],[[5,0],[0,5]],[[5,5],[-5,0]],[[0,5],[0,-5]]],objects:{regions:{type:'GeometryCollection',geometries:[{type:'Polygon',id:'a',arcs:[[0,1,2,3]]},{type:'Polygon',id:'b',arcs:[[-4,-3,-2,-1]]}]}}};
 const map=prepared(topology);assert.equal(map.features.length,2);assert.deepEqual(map.features[0].geometry.coordinates[0],[[0,0],[5,0],[5,5],[0,5],[0,0]]);assert.deepEqual(map.features[1].geometry.coordinates[0],[...map.features[0].geometry.coordinates[0]].reverse());
});
test('ambiguous topology object, invalid IDs, coordinates, rings and budgets produce diagnostics',()=>{
 const cases=[
  [collection([feature('dup',[outer]),feature('dup',[outer])]),{},'DUPLICATE_FEATURE_ID'],
  [collection([{...feature('a',[outer]),id:undefined}]),{},'FEATURE_ID_REQUIRED'],
  [collection([feature('a',[[[190,0],[1,0],[1,1],[190,0]]])]),{},'COORDINATE_RANGE'],
  [collection([feature('a',[[[0,0],[1,0],[1,1],[0,1]]])]),{},'UNCLOSED_RING'],
  [collection([feature('a',[outer])]),{maxVertices:3},'VERTEX_LIMIT'],
  [{type:'Topology',arcs:[],objects:{a:{type:'GeometryCollection',geometries:[]},b:{type:'GeometryCollection',geometries:[]}}},{},'TOPOLOGY_OBJECT_REQUIRED'],
 ];for(const [input,options,code] of cases){const result=prepareMap(input,{source,...options});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,code);}
 let called=false;const input={type:'FeatureCollection',get features(){called=true;return [];}};assert.equal(prepareMap(input,{source}).status,'invalid');assert.equal(called,false);
});
test('real world topology retains all 177 identities, 285 components and source polar closure',()=>{
 const bytes=readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),'2516c915867c7baf18ddec727aec46c315541a07cfb3d79a6559b05d5e94eee8');
 const map=prepared(JSON.parse(bytes),{objectName:'countries',idProperty:'name',nameProperty:'name'});assert.equal(map.features.length,177);assert.equal(map.vertexCount,10587);
 const components=map.features.reduce((n,f)=>n+(f.geometry.type==='Polygon'?1:f.geometry.coordinates.length),0);assert.equal(components,285);
 for(const projection of ['equirectangular','mercator','equalEarth']){const frame=planned(map,{projection});assert.equal(frame.features.length,177);assert(frame.features.every(f=>f.path&&!/NaN|Infinity/.test(f.path)));const antarctica=frame.features.find(f=>f.id==='Antarctica');assert.equal(antarctica.polygons.length,8);assert(antarctica.bounds.right-antarctica.bounds.left>frame.width*.4);}
 const antarctica=map.features.find(f=>f.id==='Antarctica');const positions=antarctica.geometry.coordinates.flat(2);assert(positions.every(p=>p[1]>-90));
});
