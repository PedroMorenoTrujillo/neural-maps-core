import {polarComponent} from './atlas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareMap,planMap,lonLatToPixel,hitTestMap,createProjection} from '../dist/index.js';
import {polarPolygonView} from '../dist/polar-polygon.js';
import {getMapTopologyReport} from '../dist/prepare.js';

const fixture=polarComponent();
const source={title:fixture.provenance.title,url:fixture.provenance.url,license:fixture.provenance.license,version:fixture.provenance.sourceSha256,attribution:'Natural Earth / World Atlas; original arcs 1851 and 1852'};
function decode(topology){return topology.arcs.map(arc=>{let x=0,y=0;return arc.map(([dx,dy])=>{x+=dx;y+=dy;return[x*topology.transform.scale[0]+topology.transform.translate[0],y*topology.transform.scale[1]+topology.transform.translate[1]];});});}
const raw=decode(fixture),cap=[[-180,-89],[90,-89],[0,-89],[-90,-89],[-180,-89]],coast=[[-180,-80],[-90,-80],[0,-70],[90,-80],[-180,-80]],synthetic=()=>structuredClone([cap,coast]);
const unwrap=result=>{assert.equal(result.status,'ok',JSON.stringify(result.diagnostic));return result.value;};
const samples=[[[0,-80],true],[[90,-80],true],[[-90,-80],true],[[0,-89.9],true],[[0,-55],false],[[-65,-66],true],[[-60,-66],false],[[-70,-66],false],[[-65,-60],false],[[0,-89.9999],false]];
const projections=['equirectangular','equalEarth','orthographic',{name:'orthographic',rotation:[0,-90,0]},{name:'orthographic',rotation:[90,-45,30]}];

test('real World Atlas polar rings retain raw source vertices and derive only two virtual antimeridian closures',()=>{
 const original=JSON.stringify(raw),view=polarPolygonView(raw);assert.notEqual(view,raw);assert.equal(view.length,1);assert.equal(view[0].length,2797);assert.equal(raw[0].length,257);assert.equal(raw[1].length,2539);assert.equal(JSON.stringify(raw),original);assert(!Object.isFrozen(raw));assert(!Object.isFrozen(raw[0][0]));assert(Object.isFrozen(view));assert(Object.isFrozen(view[0]));assert(view[0].every(Object.isFrozen));
 assert.deepEqual(view[0][0],raw[1][0]);assert.deepEqual(view[0][2538],[180,raw[1][0][1]]);assert.deepEqual(view[0][2539],[180,-89.999]);assert.deepEqual(view[0][2795],[-180,-89.999]);assert.deepEqual(view[0][2796],view[0][0]);
 const wrap=x=>((x+180)%360+360)%360-180;for(let i=0;i<raw[1].length;i++){assert.equal(wrap(view[0][i][0]),wrap(raw[1][i][0]));assert.equal(view[0][i][1],raw[1][i][1]);}for(let i=0;i<raw[0].length;i++){assert(Math.abs(wrap(view[0][raw[1].length+i][0])-wrap(raw[0][i][0]))<1e-10);assert.equal(view[0][raw[1].length+i][1],raw[0][i][1]);}
 raw[0][0][1]=-88;assert.equal(view[0][2539][1],-89.999);raw[0][0][1]=-89.999;
});

test('source ID, component, vertex count, input ownership and polar ambiguity survive rendering',()=>{
 const before=JSON.stringify(fixture),data=unwrap(prepareMap(fixture,{source,objectName:'countries'})),report=getMapTopologyReport(data);assert.equal(data.features[0].id,'010');assert.equal(data.vertexCount,2796);assert.equal(data.features[0].geometry.coordinates.length,2);assert.equal(JSON.stringify(fixture),before);assert.equal(report.ambiguous,true);assert.equal(report.sphericalPolygons,1);
 for(const projection of projections){const frame=unwrap(planMap(data,{width:960,height:640,projection}));assert.equal(data.vertexCount,2796);assert.equal(data.features[0].geometry.coordinates.length,2);assert.equal(frame.features[0].id,'010');assert(frame.features[0].polygons.length>0);assert(!/NaN|Infinity/.test(frame.features[0].path));assert.equal(getMapTopologyReport(data),report);}
});

test('actual Antarctica land, peninsula, ocean and literal tiny cap agree across five projections',()=>{
 const data=unwrap(prepareMap(fixture,{source,objectName:'countries'}));
 for(const projection of projections){const model=createProjection(projection),frame=unwrap(planMap(data,{width:960,height:640,projection}));for(const[coordinate,expected]of samples){assert(model.visible(coordinate));const p=lonLatToPixel(frame,coordinate);assert(p);assert.equal(hitTestMap(frame,p.x,p.y)?.id,expected?'010':undefined,JSON.stringify({projection,coordinate}));}}
});

test('the same narrow complement is recognized in the northern hemisphere without a country-name special case',()=>{
 const north=decode(fixture).map(ring=>ring.map(([x,y])=>[-x,-y])),view=polarPolygonView(north);assert.notEqual(view,north);const data=unwrap(prepareMap({type:'Feature',id:0,properties:{name:'Source ID zero'},geometry:{type:'Polygon',coordinates:north}},{source}));
 for(const projection of ['equirectangular','equalEarth',{name:'orthographic',rotation:[0,90,0]}]){const frame=unwrap(planMap(data,{width:800,height:480,projection}));for(const[coordinate,expected]of samples){const p=lonLatToPixel(frame,[-coordinate[0],-coordinate[1]]);assert.equal(hitTestMap(frame,p.x,p.y)?.id,expected?'0':undefined);}}
});

test('unrecognized, ambiguous and reversed spherical conventions preserve the original representation',()=>{
 const cases=[];cases.push([...synthetic(),coast]);cases.push(synthetic().map(ring=>ring.toReversed()));let input=synthetic();input[0][1][1]+=.001;cases.push(input);input=synthetic();input[1][2][1]=0;cases.push(input);input=synthetic();input[1][2][1]=-89.5;cases.push(input);input=synthetic();input[1][0][0]=-179;input[1].at(-1)[0]=-179;cases.push(input);input=synthetic();input[1][2][0]=Infinity;cases.push(input);input=synthetic();input[0].pop();cases.push(input);input=synthetic();input[0][2][0]=100;cases.push(input);input=synthetic();input[1][1][0]=0;cases.push(input);
 for(const rings of cases)assert.equal(polarPolygonView(rings),rings);
});

test('ordinary holes, authored world rectangles and Fiji seam polygons retain their exact source views',()=>{
 const rectangle=[[[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]]],holes=[[[0,0],[10,0],[10,10],[0,10],[0,0]],[[2,2],[2,3],[3,3],[3,2],[2,2]]],fiji=[[[180,-16.067132663642447],[180,-16.555216566639196],[179.36414266196414,-16.801354076946883],[178.72505936299711,-17.01204167436804],[178.59683859511713,-16.639150000000004],[179.0966093629971,-16.433984277547403],[179.4135093629971,-16.379054277547404],[180,-16.067132663642447]]];
 for(const rings of[rectangle,holes,fiji])assert.equal(polarPolygonView(rings),rings);
 const before=JSON.stringify(fixture);assert.throws(()=>polarPolygonView(decode(fixture),{maxVertices:2796}),error=>error.code==='POLAR_POLYGON_BUDGET');assert.equal(JSON.stringify(fixture),before);for(const maxVertices of[-1,1.5,Infinity,8_000_001])assert.throws(()=>polarPolygonView(synthetic(),{maxVertices}),error=>error.code==='POLAR_POLYGON_BUDGET');const bounded=synthetic();assert.notEqual(polarPolygonView(bounded,{maxVertices:11}),bounded);
});
