import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap,createProjection,withMapCamera,hitTestMap,fitFeatureCamera,cameraForView,prepareAreaLayer,preparePointLayer,prepareRouteLayer,prepareTileLayer} from '../dist/index.js';
import {sourceCoordinateToPixel,pixelToSourceCoordinate,pixelToLonLat,lonLatToPixel} from '../dist/plan.js';
import {preparePlanarMap,preparePlanarPaths,flattenSvgPath,planarSubpathsGeometry} from '../dist/planar.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const source={title:'Authored floor plan',url:'local:',license:'Test',version:'1',attribution:'Original authored geometry'};
const feature={type:'Feature',id:'room-a',properties:{name:'Room A',kind:'authored-planar-region'},geometry:{type:'Polygon',coordinates:[[[1000,2000],[1500,2000],[1500,2400],[1000,2400],[1000,2000]],[[1100,2100],[1200,2100],[1200,2200],[1100,2200],[1100,2100]]]}};
const map=unwrap(preparePlanarMap(feature,{source}));
const near=(a,b,e=1e-7)=>assert(Math.abs(a-b)<=e,`${a} differs from ${b}`);

test('explicit planar sources preserve coordinates and identity without claiming geography',()=>{
  assert.equal(map.coordinateSpace,'planar');assert.equal(map.format,'planar');assert.deepEqual(map.features[0].geometry,feature.geometry);assert.equal(map.features[0].id,'room-a');assert.equal(prepareMap(feature,{source}).diagnostic.code,'COORDINATE_RANGE');assert(!Object.isFrozen(feature.geometry.coordinates[0]));
  const frame=unwrap(planMap(map,{width:800,height:480,data:[{featureId:'room-a',value:0}]}));assert.equal(frame.coordinateSpace,'planar');assert.equal(frame.projection,'planar');assert.equal(frame.baseFeatures[0].availability,'value');assert.equal(frame.baseFeatures[0].polygons[0].outer.length,5,'Planar edges are not densified or wrapped as degrees.');
  const inside=sourceCoordinateToPixel(frame,[1300,2300]),hole=sourceCoordinateToPixel(frame,[1150,2150]);assert.equal(hitTestMap(frame,inside.x,inside.y).id,'room-a');assert.equal(hitTestMap(frame,hole.x,hole.y),undefined);const inverse=pixelToSourceCoordinate(frame,inside.x,inside.y);near(inverse[0],1300);near(inverse[1],2300);assert.equal(pixelToLonLat(frame,inside.x,inside.y),undefined);assert.throws(()=>lonLatToPixel(frame,[1300,2300]),/sourceCoordinateToPixel/);
});

test('planar projection round trips unrestricted finite source units and rejects geographic options',()=>{
  const projection=createProjection('planar');assert.equal(projection.coordinateSpace,'planar');assert.equal(projection.clip,'none');assert.deepEqual(projection.forward([50000,-30000]),[50000,-30000]);assert.deepEqual(projection.inverse([50000,-30000]),[50000,-30000]);assert.equal(projection.inverse([Infinity,0]),undefined);
  assert.throws(()=>createProjection({name:'planar',rotation:[1,0,0]}),/Planar projections/);assert.throws(()=>createProjection({name:'planar',latitudeLimit:80}),/Planar projections/);assert.equal(planMap(map,{width:800,height:480,projection:'mercator'}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');
  const geographic=unwrap(prepareMap({type:'Feature',id:'geo',properties:{},geometry:{type:'Point',coordinates:[0,0]}},{source}));assert.equal(planMap(geographic,{width:800,height:480,projection:'planar'}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');assert.equal(createProjection('mercator').coordinateSpace,'geographic');
});

test('planar cameras reuse geometry, fit source regions and center source coordinates',()=>{
  const frame=unwrap(planMap(map,{width:800,height:480})),next=unwrap(withMapCamera(frame,{zoom:2,panX:30,panY:-10}));assert.strictEqual(next.layout,frame.layout);assert.strictEqual(next.baseFeatures,frame.baseFeatures);const p=sourceCoordinateToPixel(next,[1300,2300]);assert.equal(hitTestMap(next,p.x,p.y).id,'room-a');const inverse=pixelToSourceCoordinate(next,p.x,p.y);near(inverse[0],1300);near(inverse[1],2300);assert(fitFeatureCamera(next,'room-a'));
  const camera=unwrap(cameraForView(next,[1300,2300],3)),centered=unwrap(withMapCamera(next,camera)),center=sourceCoordinateToPixel(centered,[1300,2300]);near(center.x,400);near(center.y,240);assert.equal(frame.camera.zoom,1);
});

test('planar area layers share their explicit source space and reject geographic overlays',()=>{
  const area=unwrap(prepareAreaLayer(map,{id:'room-values',data:[{featureId:'room-a',value:2}]}));assert.equal(unwrap(planMap(map,{width:800,height:480,areaLayers:[area]})).areaLayers[0].features[0].value,2);
  const geographic=unwrap(prepareMap({type:'Feature',id:'geo',properties:{},geometry:{type:'Point',coordinates:[0,0]}},{source})),wrongArea=unwrap(prepareAreaLayer(geographic,{id:'geographic'})),points=unwrap(preparePointLayer([{id:'p',coordinate:[0,0]}],{id:'cities'})),routes=unwrap(prepareRouteLayer([{id:'r',coordinates:[[0,0],[1,1]]}],{id:'routes'})),tiles=unwrap(prepareTileLayer([{id:'t',x:0,y:0,value:1}],{id:'tiles',source}));
  assert.equal(planMap(map,{width:800,height:480,areaLayers:[wrongArea]}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');assert.equal(planMap(geographic,{width:800,height:480,areaLayers:[area]}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');for(const options of [{pointLayers:[points]},{routeLayers:[routes]},{markers:[{id:'m',name:'Marker',coordinate:[0,0]}]}])assert.equal(planMap(map,{width:800,height:480,...options}).diagnostic.code,'COORDINATE_SPACE_MISMATCH');for(const options of [{tileLayers:[tiles]},{insets:[{id:'i',featureIds:['room-a'],viewport:{x:0,y:0,width:20,height:20}}]}])assert.equal(planMap(map,{width:800,height:480,...options}).diagnostic.code,'PLANAR_LAYER_UNSUPPORTED');
});

test('SVG path straight, relative, implicit and close commands retain source endpoints',()=>{
  const flat=unwrap(flattenSvgPath('M1000 2000h100v50H1000z m200 0 l20 0 0 20 -20 0Z'));assert.equal(flat.subpaths.length,2);assert.deepEqual(flat.subpaths[0].points,[[1000,2000],[1100,2000],[1100,2050],[1000,2050],[1000,2000]]);assert.equal(flat.subpaths[0].closed,true);assert.deepEqual(flat.subpaths[1].points,[[1200,2000],[1220,2000],[1220,2020],[1200,2020],[1200,2000]]);assert.deepEqual(flat.bounds,{left:1000,top:2000,right:1220,bottom:2050});
  assert.deepEqual(unwrap(flattenSvgPath('M.5.5L1e2-2e1')).subpaths[0].points,[[.5,.5],[100,-20]]);assert.equal(unwrap(flattenSvgPath('')).vertexCount,0);assert.equal(unwrap(flattenSvgPath('M0 0ZZ')).subpaths[0].closed,true);
});

test('cubic/quadratic smooth commands use reflected controls and bound approximation error',()=>{
  const cubic=unwrap(flattenSvgPath('M0 0C0 100 100 100 100 0S200 -100 200 0',{tolerance:.05})).subpaths[0].points;near(cubic.at(-1)[0],200);near(cubic.at(-1)[1],0);assert(cubic.some(p=>p[1]>70));assert(cubic.some(p=>p[1]<-70));
  const quadratic=unwrap(flattenSvgPath('M0 0Q50 100 100 0T200 0',{tolerance:.05})).subpaths[0].points;assert(quadratic.some(p=>p[1]>49));assert(quadratic.some(p=>p[1]<-49));
  const distance=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);};
  for(let i=0;i<=100;i++){const t=i/100,p=[3*(1-t)*t*t*100+t*t*t*100,3*(1-t)*(1-t)*t*100+3*(1-t)*t*t*100];assert(Math.min(...cubic.slice(1).map((b,j)=>distance(p,cubic[j],b)))<=.05+1e-8);}
  const backtrack=unwrap(flattenSvgPath('M0 0C100 0 -100 0 1 0',{tolerance:.01}));assert(backtrack.bounds.left< -20);assert(backtrack.bounds.right>20,'Collinear overshooting controls cannot be collapsed to an endpoint chord.');
});

test('elliptical arcs support flags, rotation, relative endpoints and a bounded sagitta',()=>{
  const flat=unwrap(flattenSvgPath('M10 0A10 10 0 1 0 -10 0a10 10 0 1 0 20 0Z',{tolerance:.02})),points=flat.subpaths[0].points;near(points.at(-1)[0],10);near(points.at(-1)[1],0);for(let i=1;i<points.length;i++){const mid=[(points[i-1][0]+points[i][0])/2,(points[i-1][1]+points[i][1])/2];assert(10-Math.hypot(...mid)<=.02+1e-8);}
  assert.deepEqual(unwrap(flattenSvgPath('M0 0A0 5 0 0 1 10 10')).subpaths[0].points,[[0,0],[10,10]]);assert.equal(unwrap(flattenSvgPath('M0 0A5 5 0 0 1 0 0')).vertexCount,1);assert.deepEqual(unwrap(flattenSvgPath('M0 0A10 20 30 0110 20')).subpaths[0].points.at(-1),[10,20]);
});

test('path preparation respects evenodd/nonzero holes and explicit source identities',()=>{
  const path='M1000 2000H1500V2500H1000ZM1100 2100H1200V2200H1100Z',evenodd=unwrap(preparePlanarPaths([{id:'original-region',name:'Original',path,fillRule:'evenodd'}],{source})),nonzero=unwrap(preparePlanarPaths([{id:'original-region',path,fillRule:'nonzero'}],{source}));
  assert.equal(evenodd.features[0].geometry.coordinates.length,2);assert.equal(nonzero.features[0].geometry.coordinates.length,1);assert.equal(evenodd.features[0].name,'Original');assert.equal(evenodd.features[0].id,'original-region');
  const frame=unwrap(planMap(evenodd,{width:800,height:480})),hole=sourceCoordinateToPixel(frame,[1150,2150]);assert.equal(hitTestMap(frame,hole.x,hole.y),undefined);
  const open=unwrap(preparePlanarPaths([{id:'line',path:'M0 0L100 50L200 0',fill:false}],{source}));assert.equal(open.features[0].geometry.type,'LineString');assert.equal(preparePlanarPaths([{path:'M0 0L1 1'}],{source}).diagnostic.code,'FEATURE_ID_REQUIRED');
  assert.equal(preparePlanarPaths([{id:'a',path:'M0 0L10 10L0 10L10 0Z'}],{source}).status,'invalid');
});

test('curve/input budgets and malformed syntax return diagnostics rather than approximate silently',()=>{
  for(const input of ['L0 0','M0','M,0 0','M0 0L1,','M0 0R2 2','M0 0A5 5 0 2 0 10 10','M0 0L1e999 0','M0 0Z1 2','M0 0L1,,2'])assert.equal(flattenSvgPath(input).status,'invalid',input);
  assert.equal(flattenSvgPath('M0 0C0 100 100 100 100 0',{tolerance:1e-9,maxDepth:1}).diagnostic.code,'PATH_FLATTENING_LIMIT');assert.equal(flattenSvgPath('M0 0L1 1',{maxVertices:1}).diagnostic.code,'PATH_VERTEX_LIMIT');assert.equal(flattenSvgPath('M0 0L1 1',{maxCommands:1}).diagnostic.code,'PATH_COMMAND_LIMIT');assert.equal(flattenSvgPath('M0 0',{maxCharacters:2}).diagnostic.code,'PATH_CHARACTER_LIMIT');assert.equal(preparePlanarMap({...feature,geometry:{type:'Point',coordinates:[1e13,0]}},{source}).diagnostic.code,'PLANAR_COORDINATE_RANGE');
  let touched=0;const options={source};Object.defineProperty(options,'maxVertices',{enumerable:true,get(){touched++;return 1;}});assert.equal(preparePlanarMap(feature,options).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(touched,0);
});


test('ring budgets precede intersection work and STR queries can stop during traversal',async()=>{
  const {spatialIndex}=await import('../dist/spatial.js');const boxes=Array.from({length:1000},()=>({left:0,top:0,right:100,bottom:100})),index=spatialIndex(boxes);let visited=0;assert.throws(()=>index.query(boxes[0],()=>{if(++visited===5)throw Error('budget exhausted');}),/budget exhausted/);assert.equal(visited,5);assert.equal(index.query(boxes[0]).length,1000);
  const triangle={closed:true,points:[[0,0],[2,0],[0,2],[0,0]]};assert.throws(()=>planarSubpathsGeometry(Array.from({length:4097},()=>triangle)),error=>error.code==='SVG_GEOMETRY_BUDGET','The ring cap must reject before duplicate triangles reach pairwise intersection validation.');
});
