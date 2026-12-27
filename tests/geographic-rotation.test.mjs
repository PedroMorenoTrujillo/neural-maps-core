import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {projectionOperations} from '../dist/projection.js';
import {prepareMap,planMap,createProjection,registerProjection,lonLatToPixel,pixelToLonLat,hitTestMap,preparePointLayer,prepareRouteLayer,prepareRasterLayer,hitTestPoint,prepareFlowLayer,prepareAreaLayer,hitTestArea} from '../dist/index.js';
const source={title:'Tilt fixtures',url:'https://example.org',license:'Test',version:'1',attribution:'Synthetic geometry'};
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const rectangle=(left,bottom,right,top)=>[[left,bottom],[right,bottom],[right,top],[left,top],[left,bottom]];
const feature=(id,geometry)=>({type:'Feature',id,properties:{name:id},geometry});
const polygon=(id,...rings)=>feature(id,{type:'Polygon',coordinates:rings});
const prepare=features=>ok(prepareMap({type:'FeatureCollection',features},{source}));
const plan=(data,projection,options={})=>ok(planMap(data,{width:800,height:480,projection,...options}));
const at=(frame,coordinate)=>{const p=lonLatToPixel(frame,coordinate);return p&&hitTestMap(frame,p.x,p.y)?.id;};
const names=['equirectangular','miller','mercator','equalEarth','lambertConformalConic'];
test('latitude and roll transform all built-in geographic chart projections, preserving holes, point and route coordinates',()=>{
 const rings=[rectangle(-30,-25,40,40),rectangle(-5,-5,10,10)];const data=prepare([polygon('region',...rings)]),before=JSON.stringify(data.features);
 const points=ok(preparePointLayer([{id:'city',coordinate:[25,12]}],{id:'cities'}));
 const routes=ok(prepareRouteLayer([{id:'route',coordinates:[[-25,12],[30,12]]}],{id:'routes',type:'line'}));
 for(const name of names){const projection={name,rotation:[12,15,20]},frame=plan(data,projection,{pointLayers:[points],routeLayers:[routes]});
  const model=frame.projectionModel;for(const coordinate of [[25,12],[-20,20],[0,0],[50,15]]){const pixel=lonLatToPixel(frame,coordinate);const round=pixelToLonLat(frame,pixel.x,pixel.y);assert(Math.hypot(round[0]-coordinate[0],round[1]-coordinate[1])<1e-7,name);}
  assert.equal(at(frame,[25,12]),'region',name);assert.equal(at(frame,[0,0]),undefined,name);assert.equal(at(frame,[50,15]),undefined,name);
  assert(frame.baseFeatures[0].anchor,name);assert.equal(hitTestMap(frame,frame.baseFeatures[0].anchor.x,frame.baseFeatures[0].anchor.y)?.id,'region',name);
  const city=lonLatToPixel(frame,[25,12]);assert.equal(hitTestPoint(frame,city.x,city.y)?.id,'city',name);
  const route=frame.routeLayers[0].routes[0],start=lonLatToPixel(frame,[-25,12]),end=lonLatToPixel(frame,[30,12]);assert(Math.hypot(route.lines[0][0].x-start.x,route.lines[0][0].y-start.y)<1e-6,name);assert(Math.hypot(route.lines.at(-1).at(-1).x-end.x,route.lines.at(-1).at(-1).y-end.y)<1e-6,name);assert(Number.isFinite(model.forward([0,0])[0]));
 }
 assert.equal(JSON.stringify(data.features),before);
});
test('rotated chart seam splits fill and stroke consistently without joining across the map',()=>{
 const data=prepare([polygon('seam',rectangle(-178,-10,-150,10))]);const projection={name:'equirectangular',rotation:[20,10,10]},frame=plan(data,projection);
 assert.equal(frame.baseFeatures[0].polygons.length,2);assert.equal(at(frame,[-177,0]),'seam');assert.equal(at(frame,[-152,0]),'seam');assert.equal(at(frame,[20,0]),undefined);
 for(const line of frame.baseFeatures[0].boundaryLines??[])for(let i=1;i<line.length;i++)assert(Math.abs(line[i].x-line[i-1].x)<frame.width/2);
});
test('explicit diagnostics protect unsupported complements, pole-crossing, raster and custom/planar model contracts',()=>{
 const projection={name:'mercator',rotation:[0,20,0]};const band=prepare([polygon('band',rectangle(-180,-20,180,20))]);
 assert.equal(planMap(band,{width:800,height:480,projection}).diagnostic.code,'UNSUPPORTED_ROTATED_GEOMETRY');
 // With latitude tilt +20, source [0,-70] is the rotated south pole.
 const actualPole=prepare([feature('pole',{type:'LineString',coordinates:[[0,-80],[0,-60]]})]);
 assert.equal(planMap(actualPole,{width:800,height:480,projection}).diagnostic.code,'UNSUPPORTED_ROTATED_GEOMETRY');
 const raster=ok(prepareRasterLayer({id:'base',urlTemplate:'/tiles/{z}/{x}/{y}.png',source}));assert.equal(planMap(prepare([]),{width:800,height:480,projection,rasterLayers:[raster]}).diagnostic.code,'INCOMPATIBLE_RASTER_PROJECTION');
 assert.throws(()=>createProjection({name:'planar',rotation:[0,1,0]}),error=>error.code==='UNSUPPORTED_PLANAR_ROTATION');
 const remove=registerProjection('test-tilt',()=>({forward:p=>p,inverse:p=>p}));try{assert.throws(()=>createProjection({name:'test-tilt',rotation:[0,1,0]}),error=>error.code==='UNSUPPORTED_PLANAR_ROTATION');}finally{remove();}
});
test('independent spherical controls: 30° latitude and 90° roll map a meridian to the equator',()=>{
 const projection={name:'equirectangular',rotation:[0,30,90]},model=createProjection(projection),toDegrees=p=>p.map((v,i)=>v*180/Math.PI*(i===0?1:-1));
 // The view center is [0,30]. Moving 20° north around the Y basis and
 // rolling +90° converts that angular displacement to 20° east.
 for(const [source,expected] of [[[0,30],[0,0]],[[0,50],[20,0]],[[0,10],[-20,0]]]){const rotated=toDegrees(model.forward(source));assert(Math.hypot(rotated[0]-expected[0],rotated[1]-expected[1])<1e-9);}
 const data=prepare([polygon('north',rectangle(-4,46,4,54))]),frame=plan(data,projection);assert.equal(at(frame,[0,50]),'north');assert.equal(at(frame,[0,10]),undefined);
});
test('tilted ribbon retains original segment progress rather than adaptive-sample array progress',()=>{
 const projection={name:'equirectangular',rotation:[20,10,10]},data=prepare([]),from=[-178,0],to=[-150,0];
 const flow=ok(prepareFlowLayer([{id:'cross',from,to,weight:1}],{id:'flow',curvature:0,minWidth:20,maxWidth:20,markerEnd:'none',body:{shape:'ribbon',growTowards:true}}));
 const frame=plan(data,projection,{routeLayers:[flow]}),parts=frame.routeLayers[0].routes[0].body.parts;
 assert.equal(parts.length,2);assert.equal(parts[0].startCut,'none');assert.equal(parts[0].endCut,'antimeridian');assert.equal(parts[1].startCut,'antimeridian');assert.equal(parts[1].endCut,'none');
 assert.equal(parts[0].sourceRange[0],0);assert.equal(parts[1].sourceRange[1],1);assert.equal(parts[0].sourceRange[1],parts[1].sourceRange[0]);
 const model=frame.projectionModel;let lo=0,hi=1;const first=Math.sign(model.forward(from)[0]);for(let i=0;i<60;i++){const m=(lo+hi)/2;if(Math.sign(model.forward([from[0]+(to[0]-from[0])*m,0])[0])===first)lo=m;else hi=m;}
 assert(Math.abs(parts[0].sourceRange[1]-(lo+hi)/2)<1e-5);
});
test('area overlays and hidden regions use original source membership at the exact tilted seam',()=>{
 const data=prepare([polygon('seam',rectangle(-178,-10,-150,10),rectangle(-170,-2,-165,2))]),projection={name:'equalEarth',rotation:[20,10,10]};
 const area=ok(prepareAreaLayer(data,{id:'area'})),frame=plan(data,projection,{areaLayers:[area]});
 const {unrotate}=projectionOperations(frame.projectionModel),flat=plan(data,'equirectangular');
 for(let y=-15;y<=15;y+=.5){const coord=unrotate([180,y]),expected=at(flat,coord),p=lonLatToPixel(frame,coord);assert.equal(at(frame,coord),expected);assert.equal(hitTestArea(frame,p.x,p.y)?.feature.id,expected);}
 const hidden=plan(data,projection,{regionVisibility:{hiddenIds:['seam']}});for(let y=-15;y<=15;y+=1)assert.equal(at(hidden,unrotate([180,y])),undefined);
});
test('actual 177-country world: 25 rotations/projections, seam interior, hole and ordinary sampled picks',()=>{
 const data=ok(prepareMap(JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url))),{source,objectName:'countries',idProperty:'name',nameProperty:'name'}));
 const flat=plan(data,'equirectangular'),rotations=[[10,10,10],[0,30,0],[0,0,20],[0,-90,0],[-100,30,0]];
 for(const name of names)for(const rotation of rotations){const projection={name,rotation,...(name==='lambertConformalConic'?{latitudeLimit:80}:{})},frame=plan(data,projection);assert.equal(frame.baseFeatures.length,177);
  for(let y=-84.7;y<=84;y+=5)for(let x=-174.7;x<=175;x+=5){const coordinate=[x,y];if(!frame.projectionModel.visible(coordinate))continue;assert.equal(at(frame,coordinate),at(flat,coordinate),JSON.stringify({name,rotation,coordinate}));}
  const {unrotate}=projectionOperations(frame.projectionModel);for(const l of [-180,-179.9999,179.9999,180])for(let y=-77.5;y<=77.5;y+=5){const coordinate=unrotate([l,y]);assert.equal(at(frame,coordinate),at(flat,coordinate),JSON.stringify({name,rotation,l,y}));}
 }
 for(const rotation of [[-135,-60,20],[0,60,20]]){const frame=plan(data,{name:'equalEarth',rotation});for(const coordinate of [[28,29].map((n,i)=>i===1?-n:n),[27,-30],[23,-28]])assert.equal(at(frame,coordinate),at(flat,coordinate));}
 // The opposite pole of a Lambert chart can be arbitrarily singular. Do not
 // silently return unacceptably coarse geometry when the default limit is used.
 const singular=planMap(data,{width:800,height:480,projection:{name:'lambertConformalConic',rotation:[10,10,10]}});assert.equal(singular.status,'invalid');assert.equal(singular.diagnostic.code,'UNSUPPORTED_ROTATED_GEOMETRY');
});

test('recognized 50m Antarctic polar band retains authored excluded cap through small and large rotations',()=>{
 const raw=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-50m.json',import.meta.url))),data=ok(prepareMap(raw,{source,objectName:'countries',idProperty:'name',nameProperty:'name'})),flat=plan(data,'equirectangular');assert.equal(data.features.length,241);
 for(const rotation of [[10,10,10],[0,30,0],[0,0,20],[0,-90,0],[-100,30,0],[0,.0001,0],[0,.01,0],[0,.1,0]]){const frame=plan(data,{name:'equalEarth',rotation});for(const coordinate of [[0,-80],[90,-80],[-90,-80],[0,-89.9],[0,-89.9999],[0,-89.998],[-65,-66],[0,-55],[-60,-66],[-70,-66],[-65,-60],[2,47],[-4,40],[134,-25],[-102,38],[90,60]])assert.equal(at(frame,coordinate),at(flat,coordinate),JSON.stringify({rotation,coordinate}));}
 const boundary=planMap(data,{width:800,height:480,projection:{name:'equalEarth',rotation:[0,.001,0]}});assert.equal(boundary.status,'invalid');assert.equal(boundary.diagnostic.code,'UNSUPPORTED_ROTATED_GEOMETRY');
});
test('10m detailed world islands retain representative interior identities under tilt',()=>{
 for(const [file,options,count] of [['countries-10m.json',{objectName:'countries',idProperty:'name',nameProperty:'name'},255]]){const data=ok(prepareMap(JSON.parse(readFileSync(new URL('../node_modules/world-atlas/'+file,import.meta.url))),{source,...options}));assert.equal(data.features.length,count);const flat=plan(data,'equirectangular'),frame=plan(data,{name:'equalEarth',rotation:[10,10,10]});for(const coordinate of [[-16,28],[-3,36],[-4,40],[0,-80],[90,-80],[-90,-80],[2,47],[134,-25],[-102,38]])assert.equal(at(frame,coordinate),at(flat,coordinate),JSON.stringify({file,coordinate}));}
});
