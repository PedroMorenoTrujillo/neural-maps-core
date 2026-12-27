import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareMap,planMap,createProjection,registerProjection,lonLatToPixel,pixelToLonLat,hitTestMap,preparePointLayer,prepareRouteLayer,withMapCamera,hitTestPoint} from '../dist/index.js';
const source={title:'Projection fixtures',url:'https://example.org',license:'Test',version:'1',attribution:'Synthetic geometry for tests'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const feature=(id,rings)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:rings}});
const rectangle=(left,bottom,right,top)=>[[left,bottom],[right,bottom],[right,top],[left,top],[left,bottom]];
const prepare=features=>unwrap(prepareMap({type:'FeatureCollection',features},{source}));
const plan=(data,options={})=>unwrap(planMap(data,{width:800,height:480,...options}));
const at=(frame,position)=>{const p=lonLatToPixel(frame,position);return hitTestMap(frame,p.x,p.y)?.id;};

test('six built-in projections roundtrip, including southern Lambert parallels and an inclined globe',()=>{
 const configs=['equirectangular','mercator','equalEarth','miller',{name:'lambertConformalConic',parallels:[30,60],centralMeridian:20},{name:'lambertConformalConic',parallels:[-30,-60],centralMeridian:20},{name:'orthographic',rotation:[-20,35,23]}];
 for(const config of configs){const projection=createProjection(config);for(const coordinate of [[10,40],[-70,20],[0,-25],[75,65]]){if(!projection.visible(coordinate))continue;const back=projection.inverse(projection.forward(coordinate));assert(back,JSON.stringify(config));assert(Math.hypot(back[0]-coordinate[0],back[1]-coordinate[1])<1e-7,JSON.stringify({config,coordinate,back}));}}
 assert.equal(createProjection('orthographic').inverse([1.01,0]),undefined);
 assert.equal(createProjection('mercator').visible([0,89]),false);
});
test('projection options are copied, canonical and immutable; invalid definitions diagnose failures',()=>{
 const options={name:'lambertConformalConic',rotation:[30,0,0],parallels:[25,50]},p=createProjection(options);options.parallels[0]=80;options.rotation[0]=5;assert.deepEqual(p.options.parallels,[25,50]);assert(Object.isFrozen(p.options.rotation));assert.equal(p,createProjection({parallels:[25,50],name:'lambertConformalConic',centralMeridian:30}));
 const map=prepare([]);for(const projection of [{name:'orthographic',rotation:[0,91,0]},{name:'lambertConformalConic',parallels:[90,20]},'unregistered',{name:'planar',rotation:[0,1,0]}])assert.equal(planMap(map,{width:800,height:480,projection}).status,'invalid');
 const unregister=registerProjection('broken',()=>null);assert.equal(planMap(map,{width:800,height:480,projection:'broken'}).diagnostic.code,'INVALID_PROJECTION');unregister();
});
test('hemisphere clipping retains original feature identities, hides the far side and preserves holes',()=>{
 const input=[feature('crossing',[rectangle(70,-30,120,30),rectangle(80,-10,100,10)]),feature('hidden',[rectangle(130,20,140,30)])],before=JSON.stringify(input),map=prepare(input),frame=plan(map,{projection:'orthographic'});
 assert.equal(JSON.stringify(input),before);assert.deepEqual(frame.baseFeatures.map(f=>f.id),['crossing','hidden']);assert.equal(frame.baseFeatures[1].path,'');assert.equal(at(frame,[85,0]),undefined);assert.equal(at(frame,[85,20]),'crossing');assert.equal(at(frame,[75,0]),'crossing');
 assert.match(frame.baseFeatures[0].path,/A/);const radius=frame.transform.scale,cx=frame.transform.offsetX,cy=frame.transform.offsetY;
 for(const f of frame.baseFeatures)for(const p of f.polygons)for(const q of [p.outer,...p.holes].flat())assert(Math.hypot(q.x-cx,q.y-cy)<=radius+1e-7);
 const moved=unwrap(withMapCamera(frame,{zoom:60,panX:50,panY:-30}));assert.equal(at(moved,[85,20]),'crossing');assert.equal(at(moved,[85,0]),undefined);assert.match(moved.features[0].path,/A/);
});
test('a rotated globe clips point and line layers without reflecting back-side points',()=>{
 const points=unwrap(preparePointLayer([{id:'front',coordinate:[100,20]},{id:'back',coordinate:[-70,-20]}],{id:'cities'})),routes=unwrap(prepareRouteLayer([{id:'cross',coordinates:[[70,0],[-80,0]]}],{id:'routes',type:'line'})),frame=plan(prepare([]),{projection:{name:'orthographic',rotation:[90,20,25]},pointLayers:[points],routeLayers:[routes]});
 assert.equal(frame.pointLayers[0].totalCount,2);assert.deepEqual(frame.pointLayers[0].points.map(p=>p.id),['front']);const front=lonLatToPixel(frame,[100,20]);assert.equal(hitTestPoint(frame,front.x,front.y).id,'front');const back=pixelToLonLat(frame,front.x,front.y);assert(Math.hypot(back[0]-100,back[1]-20)<1e-7);
 for(const line of frame.routeLayers[0].routes[0].lines)for(const p of line)assert(Math.hypot(p.x-frame.transform.offsetX,p.y-frame.transform.offsetY)<=frame.transform.scale+1e-7);
});
test('moving the central meridian splits area and line geometry at the new seam consistently',()=>{
 const map=prepare([feature('across',[rectangle(-175,-15,-165,15)])]),route=unwrap(prepareRouteLayer([{id:'line',coordinates:[[-175,0],[-165,0]]}],{id:'line'})),frame=plan(map,{projection:{name:'equirectangular',centralMeridian:10},routeLayers:[route]});
 assert.equal(frame.baseFeatures[0].polygons.length,2);assert.equal(frame.routeLayers[0].routes[0].lines.length,2);assert.equal(at(frame,[10,0]),undefined);assert.equal(at(frame,[-174,0]),'across');assert.equal(at(frame,[-166,0]),'across');
 const lines=frame.routeLayers[0].routes[0].lines;for(const l of lines)assert(l.at(-1).x-l[0].x<frame.width/10);
});
test('exact opposite dateline endpoints never create non-finite line vertices',()=>{
 const layer=unwrap(prepareRouteLayer([{id:'seam',coordinates:[[-180,0],[180,0],[-170,10],[170,20],[-170,30]]}],{id:'seam'})),frame=plan(prepare([feature('world',[rectangle(-180,-80,180,80)])]),{projection:'equirectangular',routeLayers:[layer]});
 assert(!/NaN|Infinity/.test(frame.routeLayers[0].routes[0].path));for(const l of frame.routeLayers[0].routes[0].lines)for(let i=1;i<l.length;i++)assert(Math.abs(l[i].x-l[i-1].x)<frame.width/2);
});
test('registered projection instances preserve methods, no-clip semantics and frame ownership after unregister',()=>{
 class Custom {get clip(){return 'none';}get bounds(){return {left:-200,right:200,top:-90,bottom:90};}factor=2;forward([lon,lat]){return [lon*this.factor,-lat];}inverse([x,y]){return [x/this.factor,-y];}}
 const definition=new Custom(),remove=registerProjection('custom-degrees',()=>definition),model=createProjection('custom-degrees'),map=prepare([feature('wide',[rectangle(-170,-20,170,20)])]),route=unwrap(prepareRouteLayer([{id:'wide',coordinates:[[-170,0],[170,0]]}],{id:'wide'})),frame=plan(map,{projection:model,routeLayers:[route]});
 assert.equal(frame.baseFeatures[0].polygons.length,1);assert.equal(frame.routeLayers[0].routes[0].lines.length,1);assert.equal(at(frame,[0,0]),'wide');assert.deepEqual(model.bounds,{left:-200,right:200,top:-90,bottom:90});remove();assert.throws(()=>createProjection('custom-degrees'));assert.equal(planMap(map,{width:800,height:480,projection:model}).status,'ok');const p=lonLatToPixel(frame,[25,10]);const back=pixelToLonLat(frame,p.x,p.y);assert(Math.hypot(back[0]-25,back[1]-10)<1e-10);
});
test('real topology keeps all countries, islands and polar source data under globe rotation',()=>{
 const input=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url))),map=unwrap(prepareMap(input,{source,objectName:'countries',idProperty:'name',nameProperty:'name'})),sourceJSON=JSON.stringify(map.features),flat=plan(map,{projection:'equirectangular'});
 for(const rotation of [[0,0,0],[90,0,0],[-100,30,0],[0,-90,0],[0,90,30],[-50,-33,-98]]){const frame=plan(map,{projection:{name:'orthographic',rotation}});assert.equal(frame.baseFeatures.length,177);assert(frame.baseFeatures.every(f=>!/NaN|Infinity/.test(f.path)));for(const coordinate of [[2,47],[-4,40],[134,-25],[-102,38],[-53,-10],[90,60]]){if(!frame.projectionModel.visible(coordinate))continue;assert.equal(at(frame,coordinate),at(flat,coordinate),JSON.stringify({rotation,coordinate}));}}
 assert.equal(JSON.stringify(map.features),sourceJSON);const south=plan(map,{projection:{name:'orthographic',rotation:[0,-90,0]}});assert.equal(at(south,[0,-90]),'Antarctica');
});
