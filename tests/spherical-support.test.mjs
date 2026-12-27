import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
import{prepareMap,prepareAreaLayer,planMap,getMapFeature,hitTestMap,lonLatToPixel,getMapTopologyReport,getMapCacheStats,releaseMapCaches,createMapCatalog,createProjection,registerProjection}from'../dist/index.js';
import{classifySphericalPolygon,polarPolygonView}from'../dist/polar-polygon.js';import{insideCurvedRing}from'../dist/geometry.js';
const ok=result=>{assert.equal(result.status,'ok',JSON.stringify(result.diagnostic));return result.value;},source={title:'Spherical source',url:'local:',version:'1',license:'Fixture',attribution:'Original geometry'},feature=(id,rings)=>({type:'Feature',id,properties:{name:String(id)},geometry:{type:'Polygon',coordinates:rings}}),rect=(x,y,w=10,h=10)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]],cap=(latitude=-89.999)=>[[-180,latitude],[-90,latitude],[0,latitude],[90,latitude],[180,latitude],[-180,latitude]],digest=value=>createHash('sha256').update(Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex'),projections=['equirectangular','equalEarth',{name:'orthographic',rotation:[0,-90,0]},{name:'orthographic',rotation:[180,-45,0]}];
const verifiedMapCatalog=ok(createMapCatalog(JSON.parse(readFileSync(new URL('./fixtures/verified-map-catalog.json',import.meta.url),'utf8'))));
function evenodd(region,pixel){return region.polygons.some(polygon=>[polygon.outer,...polygon.holes].reduce((painted,ring,index)=>painted!==insideCurvedRing(ring,pixel,polygon.arcs,index),false));}
const emptyCache=map=>assert.deepEqual(ok(getMapCacheStats(map)).own,{projections:0,layouts:0,geographic:0,partitionIndexes:0});

test('unrecognized spherical complements preserve preparation but fail every plan before a cache or projected drawing can be created',()=>{
 const raw={type:'FeatureCollection',features:[feature('unsupported',[cap(),rect(10,10)]),feature('extent',[rect(-20,60)])]},before=digest(raw),map=ok(prepareMap(raw,{source})),report=getMapTopologyReport(map);assert.equal(report.sphericalPolygons,1);assert.equal(report.recognizedSphericalPolygons,0);assert.equal(report.unsupportedSphericalPolygons,1);assert.equal(report.ambiguous,true);assert.equal(digest(raw),before);assert.deepEqual(map.features[0].geometry.coordinates,raw.features[0].geometry.coordinates);emptyCache(map);
 for(const projection of projections){const result=planMap(map,{width:800,height:460,projection});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'UNSUPPORTED_SPHERICAL_POLYGON');assert(result.diagnostic.path.includes('features[0].geometry.coordinates'));emptyCache(map);}let invoked=0;registerProjection('spherical-unsupported-preflight',()=>{invoked++;return{forward:point=>point,inverse:point=>point};});assert.equal(planMap(map,{width:800,height:460,projection:'spherical-unsupported-preflight'}).diagnostic.code,'UNSUPPORTED_SPHERICAL_POLYGON');assert.equal(invoked,0);assert.equal(getMapTopologyReport(map),report);
});
test('unsupported winding holes and bands with unknown orientation do not become guessed geographic land',()=>{
 const cases=[[cap(),rect(10,-80,5,5)], [cap(),cap(-80)], [cap(),cap(-80),rect(10,-85,1,1)]];
 for(const rings of cases){const input=feature('source',rings),map=ok(prepareMap(input,{source}));assert.equal(classifySphericalPolygon(rings).kind,'unsupported');assert.equal(polarPolygonView(rings),rings);assert.equal(planMap(map,{width:400,height:200}).diagnostic.code,'UNSUPPORTED_SPHERICAL_POLYGON');emptyCache(map);}
});
test('unknown spherical area overlays also fail without caching their opposite or inventing a replacement feature',()=>{
 const base=ok(prepareMap(feature('base',[rect(-10,-10,20,20)]),{source})),unknown=ok(prepareMap(feature('area',[cap(),rect(10,10)]),{source})),layer=ok(prepareAreaLayer(unknown,{id:'overlay'})),result=planMap(base,{width:800,height:460,areaLayers:[layer]});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'UNSUPPORTED_SPHERICAL_POLYGON');emptyCache(unknown);assert.equal(unknown.features[0].id,'area');
});
test('single-turn polar coasts derive only fill closures at the pole, in either hemisphere and at any source cut',()=>{
 for(const pole of[-1,1])for(const start of[-180,-90,0]){const latitude=pole*80,ring=Array.from({length:5},(_,i)=>{let longitude=start+i*90;while(longitude>180)longitude-=360;return[longitude,latitude];});ring[ring.length-1]=[...ring[0]];const raw=feature(0,[ring]),before=digest(raw),map=ok(prepareMap(raw,{source}));assert.equal(classifySphericalPolygon([ring]).kind,'polar-cap');assert.equal(getMapTopologyReport(map).recognizedSphericalPolygons,1);assert.equal(map.vertexCount,5);assert.equal(digest(raw),before);
  for(const projection of['equirectangular','equalEarth',{name:'orthographic',rotation:[0,pole*90,0]}]){const frame=ok(planMap(map,{width:600,height:400,projection})),region=getMapFeature(frame,'0','main');for(const[coordinate,expected]of[[[0,pole*89.9],true],[[0,pole*60],false]]){const p=lonLatToPixel(frame,coordinate);assert.equal(hitTestMap(frame,p.x,p.y)?.id,expected?'0':undefined);assert.equal(evenodd(region,p),expected);}assert.equal(typeof region.boundaryPath,'string');const polePixel=lonLatToPixel(frame,[0,pole*89.9]);assert(!region.boundaryLines.flat().some(point=>Math.hypot(point.x-polePixel.x,point.y-polePixel.y)<1));}ok(releaseMapCaches(map));
 }
});
test('authored world rectangles with ordinary Greenwich holes retain their explicit chart behavior',()=>{
 const rings=[[[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]],rect(-3,-3,6,6)],raw=feature('world',rings),map=ok(prepareMap(raw,{source}));assert.equal(classifySphericalPolygon(rings).kind,'ordinary');assert.equal(getMapTopologyReport(map).unsupportedSphericalPolygons,0);for(const projection of['equirectangular','equalEarth']){const frame=ok(planMap(map,{width:800,height:460,projection}));for(const[c,expected]of[[[0,0],false],[[90,30],true]]){const p=lonLatToPixel(frame,c);assert.equal(hitTestMap(frame,p.x,p.y)?.id,expected?'world':undefined);}}
});
for(const id of['world-110m','world-50m','world-10m'])test('original Antarctic land, peninsula, ocean and source-specific cap agree in four projections: '+id,()=>{
 const bytes=readFileSync(new URL('../node_modules/world-atlas/countries-'+id.slice(6)+'.json',import.meta.url)),entry=verifiedMapCatalog.entries.find(item=>item.id===id);assert.equal(digest(bytes),entry.sha256);const raw=JSON.parse(bytes),before=digest(raw),map=ok(prepareMap(raw,{source:entry.source,objectName:entry.objectName,idProperty:entry.idProperty,nameProperty:entry.nameProperty})),sourceGeometry=digest(map.features),report=getMapTopologyReport(map);assert.equal(map.features.length,entry.count.features);assert.equal(map.vertexCount,entry.count.positions);assert.equal(report.recognizedSphericalPolygons,1);assert.equal(report.unsupportedSphericalPolygons,0);const samples=[[[0,-80],true],[[90,-80],true],[[-90,-80],true],[[0,-89.9],true],[[-65,-66],true],[[0,-55],false],[[-60,-66],false],[[-70,-66],false],[[-65,-60],false],[[0,-89.9999],id!=='world-50m']];
 for(const projection of projections){const frame=ok(planMap(map,{width:960,height:640,projection})),region=getMapFeature(frame,'Antarctica','main'),model=createProjection(projection);assert.equal(typeof region.boundaryPath,'string');assert(region.boundaryLines.length>0);for(const[coordinate,expected]of samples){assert(model.visible(coordinate));const p=lonLatToPixel(frame,coordinate);assert.equal(hitTestMap(frame,p.x,p.y)?.id==='Antarctica',expected,JSON.stringify({id,projection,coordinate,phase:'picking'}));assert.equal(evenodd(region,p),expected,JSON.stringify({id,projection,coordinate,phase:'fill'}));}ok(releaseMapCaches(map));}
 assert.equal(digest(map.features),sourceGeometry);assert.equal(digest(raw),before);assert.equal(getMapTopologyReport(map),report);
});

test('a climate cell tangent to the horizon retains its visible area in either winding',()=>{
  const ring=rect(-30,-70);
  for(const roll of [0,-90]) for(const winding of [ring,[...ring].reverse()]){
    const map=ok(prepareMap(feature('cell',[winding]),{source}));
    const frame=ok(planMap(map,{width:640,height:480,projection:{name:'orthographic',rotation:[-24,20,roll]}}));
    const region=getMapFeature(frame,'cell','main');
    assert.equal(region.polygons.length,1);
    const center=lonLatToPixel(frame,[-25,-65]);
    assert.equal(hitTestMap(frame,center.x,center.y)?.id,'cell');
    const outside=lonLatToPixel(frame,[-36,-60]);
    assert.equal(hitTestMap(frame,outside.x,outside.y),undefined);
  }
});
