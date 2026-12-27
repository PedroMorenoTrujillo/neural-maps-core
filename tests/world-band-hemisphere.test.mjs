import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjection, getMapCacheStats, getMapFeature, getMapTopologyReport,
  hitTestArea, hitTestMap, lonLatToPixel, planMap, prepareAreaLayer, prepareMap, registerProjection
} from '../dist/index.js';
import {projectMapGeometry,inspectProjectionCaches,assertRenderableSphericalSource} from '../dist/projected.js';
import {authoredWorldBand} from '../dist/world-band.js';
import {insideCurvedRing} from '../dist/geometry.js';

const ok=result=>{assert.equal(result.status,'ok',JSON.stringify(result.diagnostic));return result.value;};
const source={title:'Literal source band',url:'local:',license:'Test',version:'1',attribution:'Original authored rings'};
const rectangle=(west,south,east,north)=>[[west,south],[east,south],[east,north],[west,north],[west,south]];
const outer=rectangle(-180,-80,180,80),hole=rectangle(-5,-5,5,5).toReversed();
const feature=(id='world',rings=[outer,hole])=>({type:'Feature',id,properties:{name:'Original source',value:123},geometry:{type:'Polygon',coordinates:rings}});
const prepare=input=>ok(prepareMap(input,{source})),options=projection=>({width:800,height:460,projection});
const empty=data=>assert.deepEqual(ok(getMapCacheStats(data)).own,{projections:0,layouts:0,geographic:0,partitionIndexes:0});
const globe=(longitude,latitude,roll=0)=>({name:'orthographic',rotation:[longitude,latitude,roll]});
const picked=(frame,coordinate)=>{const p=lonLatToPixel(frame,coordinate);return hitTestMap(frame,p.x,p.y)?.id;};
const filled=(frame,id,coordinate)=>{
  const p=lonLatToPixel(frame,coordinate),region=getMapFeature(frame,id,'main');
  return region.polygons.some(polygon=>[polygon.outer,...polygon.holes].reduce((fill,ring,index)=>fill!==insideCurvedRing(ring,p,polygon.arcs,index),false));
};

test('the literal latitude band and original hole stay consistent in untouched source, Orthographic fill and picking',()=>{
  const raw=feature(),before=JSON.stringify(raw),data=prepare(raw),geometry=data.features[0].geometry,report=getMapTopologyReport(data);
  assert.equal(report.ambiguous,false);
  assert.equal(data.vertexCount,10);
  empty(data);
  for(const [projection,expected] of [
    ['orthographic',[[[0,0],false],[[20,20],true],[[0,-87],false],[[0,87],false]]],
    [globe(90,20,30),[[[70,10],true],[[90,82],false],[[100,0],true]]],
    [globe(0,90),[[[0,89],false],[[0,22],true],[[40,4],true],[[0,2],false]]],
    [globe(0,-90,39),[[[-129,-39],true],[[-129,-33],true],[[51,-33],true],[[0,-89],false]]]
  ]){
    const frame=ok(planMap(data,options(projection))),world=getMapFeature(frame,'world','main');
    assert.equal(world.properties.value,123);
    assert(world.path.includes('A'));
    for(const [point,visible] of expected){
      assert(frame.projectionModel.visible(point));
      assert.equal(picked(frame,point),visible?'world':undefined,JSON.stringify({projection,point}));
      assert.equal(filled(frame,'world',point),visible,JSON.stringify({projection,point}));
    }
    for(const pixel of world.boundaryLines.flat()){
      assert(Number.isFinite(pixel.x)&&Number.isFinite(pixel.y));
    }
  }
  assert.equal(JSON.stringify(raw),before);
  assert(!Object.isFrozen(raw));
  assert.equal(data.features[0].geometry,geometry);
  assert.deepEqual(geometry.coordinates,[outer,hole]);
  assert.equal(getMapTopologyReport(data),report);
});

test('band parallels remain source strokes and its dateline and synthetic horizon closures remain stroke-free',()=>{
  const frame=ok(planMap(prepare(feature('world',[outer])),options(globe(180,0)))),region=getMapFeature(frame,'world','main');
  const seam=lonLatToPixel(frame,[180,0]);
  const horizon=lonLatToPixel(frame,[90,0]);
  assert.equal(region.boundaryLines.length,4); // Visible parallels straddle the input cut.
  for(const p of region.boundaryLines.flat()){
    assert(Math.hypot(p.x-seam.x,p.y-seam.y)>30);
    assert(Math.hypot(p.x-horizon.x,p.y-horizon.y)>30);
  }
  assert.equal(picked(frame,[180,0]),'world');
});

test('flat central-meridian changes keep both pieces of a hole split across the rotated seam',()=>{
  const data=prepare(feature());
  for(const name of ['equirectangular','equalEarth','mercator'])for(const centralMeridian of [-35,0,20,178,180]){
    const projection={name,centralMeridian},frame=ok(planMap(data,options(projection))),region=getMapFeature(frame,'world','main');
    assert.equal(region.polygons.length,1);
    assert.equal(region.polygons[0].holes.length,centralMeridian>=178?2:1);
    for(const [point,expected] of [[[0,0],false],[[-4,1],false],[[4,1],false],[[20,15],true],[[-179,0],true],[[179,0],true],[[179,84],false]]){
      assert.equal(picked(frame,point),expected?'world':undefined,JSON.stringify({projection,point}));
      assert.equal(filled(frame,'world',point),expected,JSON.stringify({projection,point}));
    }
  }
});

test('northern/southern bands, half-spheres and hemisphere-coincident equators keep stable semantics under rotations',()=>{
  let checked=0;
  for(const [south,north] of [[-80,80],[-80,-15],[10,60],[0,90],[-90,0],[-10,90],[-90,-10],[-90,90],[-5,5],[89,89.5],[-20,0]]){
    const data=prepare(feature('band',[rectangle(-180,south,180,north)]));
    for(const longitude of [0,23,87,123,180])for(const latitude of [-90,-83,-70,-60,-20,0,20,40,60,70,83,90])for(const roll of [0,39]){
      const projection=globe(longitude,latitude,roll),frame=ok(planMap(data,options(projection)));
      for(let lon=-177;lon<180;lon+=24)for(let lat=-87;lat<90;lat+=6){
        if(Math.min(Math.abs(lat-south),Math.abs(lat-north))<=.1||!frame.projectionModel.visible([lon,lat]))continue;
        const expected=lat>south&&lat<north?'band':undefined;
        assert.equal(picked(frame,[lon,lat]),expected,JSON.stringify({south,north,projection,lon,lat}));
        checked++;
      }
    }
  }
  assert(checked>=280000);
});

test('rotated/reversed corner order is recognized while ordinary geometry and planar native XY keep working',()=>{
  for(const reversed of [false,true])for(let start=0;start<4;start++){
    const corners=reversed?outer.slice(0,4).toReversed():outer.slice(0,4),ring=[...corners.slice(start),...corners.slice(0,start)];
    ring.push(ring[0]);
    assert.deepEqual(authoredWorldBand(ring),{south:-80,north:80});
    const frame=ok(planMap(prepare(feature('source',[ring])),options('orthographic')));
    assert.equal(picked(frame,[0,10]),'source');
  }
  for(const ring of [rectangle(-179,-80,179,80),[[-180,-80],[-90,-80],[0,-70],[90,-80],[-180,-80]],rectangle(179,-17,180,-16),outer.slice(0,4)])assert.equal(authoredWorldBand(ring),undefined);
  const planar=ok(prepareMap(feature('floor'),{source,coordinateSpace:'planar'}));
  assert.equal(ok(planMap(planar,options('planar'))).features[0].polygons.length,1);
  const ordinary=prepare(feature('ordinary',[rectangle(-20,-20,20,20),hole]));
  assert.equal(picked(ok(planMap(ordinary,options('orthographic'))),[10,10]),'ordinary');
});

test('the same exact source works as a base map, area overlay and a nested source component',()=>{
  const base=prepare(feature('base',[rectangle(-10,-10,10,10)]));
  for(const geometry of [
    {type:'MultiPolygon',coordinates:[[outer,hole]]},
    {type:'GeometryCollection',geometries:[{type:'Point',coordinates:[10,10]},{type:'GeometryCollection',geometries:[{type:'Polygon',coordinates:[outer,hole]}]}]}
  ]){
    const data=prepare({...feature('nested'),geometry});
    for(const projection of ['equalEarth','orthographic']){
      const frame=ok(planMap(data,options(projection)));
      assert.equal(picked(frame,[30,20]),'nested');
      assert.equal(picked(frame,[0,0]),undefined);
      const layer=ok(prepareAreaLayer(data,{id:'overlay'})),overlay=ok(planMap(base,{...options(projection),areaLayers:[layer]}));
      const land=lonLatToPixel(overlay,[30,20]),sea=lonLatToPixel(overlay,[0,0]);
      assert.equal(hitTestArea(overlay,land.x,land.y)?.feature.id,'nested');
      assert.equal(hitTestArea(overlay,sea.x,sea.y),undefined);
    }
  }
});

test('unknown custom globe models reject the band before projection callbacks and can never reuse Orthographic support',()=>{
  let calls=0;
  const remove=registerProjection('world-band-test-hemisphere',()=>({
    clip:'hemisphere',bounds:{left:-1,top:-1,right:1,bottom:1},forward(point){calls++;return point;},
    inverse(point){calls++;return point;},view3D(){calls++;return [0,0,1];}
  }));
  try{
    const model=createProjection('world-band-test-hemisphere'),data=prepare(feature());
    assert.throws(()=>projectMapGeometry(data,model),error=>error.code==='UNSUPPORTED_SPHERICAL_POLYGON');
    assert.equal(calls,0);
    assert.deepEqual(inspectProjectionCaches(data),{projections:0,geographic:false});
    empty(data);
    ok(planMap(data,options('orthographic')));
    assert.equal(planMap(data,options(model)).diagnostic.code,'UNSUPPORTED_SPHERICAL_POLYGON');
    assert.equal(calls,0);
  }finally{remove();}
});

test('repeated source capability checks reuse owned support without touching the geometry',()=>{
  const data=prepare(feature()),flat=createProjection('equalEarth'),orthographic=createProjection('orthographic');
  assertRenderableSphericalSource(data,flat);
  assertRenderableSphericalSource(data,orthographic);
  const original=Array.prototype.forEach;
  let walks=0;
  Array.prototype.forEach=function(...args){if(this===data.features)walks++;return original.apply(this,args);};
  try{for(let i=0;i<500;i++){
    assertRenderableSphericalSource(data);
    assertRenderableSphericalSource(data,flat);
    assertRenderableSphericalSource(data,orthographic);
  }}finally{Array.prototype.forEach=original;}
  assert.equal(walks,0);
  empty(data);
});
