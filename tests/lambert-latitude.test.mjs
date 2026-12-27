import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareMap,planMap,getMapFeature,lonLatToPixel,hitTestMap} from '../dist/index.js';

const source={title:'Latitude clipping',url:'local:',license:'Test',version:'1',attribution:'Test'};
const projection={name:'lambertConformalConic',parallels:[30,60],latitudeLimit:85};
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const plan=data=>ok(planMap(data,{width:856,height:505,padding:18,projection}));
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

test('Lambert 30/60 keeps the two polar cuts separate and clips the Antarctic coast at 85° S',()=>{
  const topology=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url)));
  const map=ok(prepareMap(topology,{source,objectName:'countries',idProperty:'name',nameProperty:'name'}));
  const frame=plan(map),region=getMapFeature(frame,'Antarctica');
  // d3-geo 3.1.1: geoClipAntimeridian, then geoClipRectangle at ±85°, then
  // geoConicConformal, fitted to the same viewport with 18px padding.
  const vertices=region.polygons.flatMap(p=>p.outer);
  for(const [x,y] of [[203.303,18],[652.697,18],[212.092,25.067],[643.908,25.067]]){
    assert.ok(vertices.some(p=>distance(p,{x,y})<0.1),'missing seam endpoint '+x+','+y);
  }
  assert.equal(hitTestMap(frame,428,40)?.id,undefined);
  assert.equal(region.polygons.length,9,'the latitude cut separates the two visible pieces of the polar mainland');
  for(const p of region.polygons)assert.ok(distance(p.outer[0],p.outer.at(-1))<1e-6);
  for(const lon of [-162.9266907,-143.0883135]){
    const edge=lonLatToPixel(frame,[lon,-85]);
    assert.ok(region.boundaryLines.flat().some(p=>distance(p,edge)<1e-4));
  }
  const sea=lonLatToPixel(frame,[-153,-85]);
  assert.ok(region.boundaryLines.flat().every(p=>distance(p,sea)>20),'no false coast along the cutoff');
  assert.equal(hitTestMap(frame,sea.x,sea.y)?.id,undefined);
});

test('Lambert discards out-of-domain geometry and keeps crossing lines and holes faithful',()=>{
  const rectangle=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d],[a,b]];
  const feature=(id,type,coordinates)=>({type:'Feature',id,properties:{name:id},geometry:{type,coordinates}});
  const map=ok(prepareMap({type:'FeatureCollection',features:[
    feature('hidden','Polygon',[rectangle(5,-89,20,-86)]),
    feature('coast','Polygon',[rectangle(-30,-88,30,-60),rectangle(-15,-87,-5,-79),rectangle(5,-78,15,-69)]),
    feature('route','LineString',[[0,86],[2,87],[2,-87],[8,-87],[8,-70]])
  ]},{source}));
  const frame=plan(map);
  const hidden=getMapFeature(frame,'hidden');
  assert.equal(hidden.path,'');
  const route=getMapFeature(frame,'route');
  assert.equal(route.lines.length,2);
  assert.ok(distance(route.lines[0][0],lonLatToPixel(frame,[2,85]))<1e-6);
  assert.ok(distance(route.lines[0].at(-1),lonLatToPixel(frame,[2,-85]))<1e-6);
  const coast=getMapFeature(frame,'coast');
  assert.equal(coast.polygons[0].holes.length,1);
  for(const [lon,lat,expected] of [[-10,-82,undefined],[10,-72,undefined],[-21,-82,'coast'],[21,-82,'coast']]){
    const p=lonLatToPixel(frame,[lon,lat]);
    assert.equal(hitTestMap(frame,p.x,p.y)?.id,expected);
  }
  assert.ok(coast.boundaryLines.length>1);
});
