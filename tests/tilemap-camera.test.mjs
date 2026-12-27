import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,prepareTileLayer,planMap,withMapCamera,getTilePoint,hitTestTile,queryMapItems,fitMapBounds,cameraForView,lonLatToPixel,zoomCamera} from '../dist/index.js';
const source={title:'Synthetic grid',url:'https://example.org',license:'Test',version:'1',attribution:'Fixture; not administrative geography'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const map=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'world',properties:{},geometry:{type:'Polygon',coordinates:[[[-180,-80],[-90,-80],[0,-80],[90,-80],[180,-80],[180,80],[90,80],[0,80],[-90,80],[-180,80],[-180,-80]]]}}]},{source}));
const rows=[{id:'zero',x:0,y:0,value:0},{id:'null',x:1,y:0,value:null},{id:'high',x:0,y:1,value:100}],plan=(options={})=>unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',...options}));
test('all four tile shapes preserve identity, grid values, gaps and exact center picking',()=>{
 for(const shape of ['hexagon','circle','diamond','square'])for(const orientation of ['flat','pointy']){const layer=unwrap(prepareTileLayer(rows,{id:'grid',shape,orientation,source})),frame=plan({tileLayers:[layer]});assert.equal(frame.tileLayers[0].points.length,3);assert.equal(frame.tileLayers[0].points[0].value,0);assert.equal(frame.tileLayers[0].points[1].value,null);assert.equal(frame.baseFeatures.length,1);
   for(const point of frame.tileLayers[0].points){assert(point.path&&!/NaN|Infinity/.test(point.path));assert(point.bounds.left>=0&&point.bounds.right<=frame.width);assert(point.bounds.top>=0&&point.bounds.bottom<=frame.height);assert.equal(hitTestTile(frame,point.x,point.y)?.id,point.id);}
   const moved=unwrap(withMapCamera(frame,{zoom:2,panX:20,panY:-10}));assert.equal(moved.tileLayers[0],frame.tileLayers[0]);const p=getTilePoint(moved,'grid','zero');assert.equal(hitTestTile(moved,p.x,p.y)?.id,'zero');assert.equal(p.radius,frame.tileLayers[0].points[0].radius*2);
 }
});
test('circle picking excludes bounding corners and invalid tile positions are diagnosed',()=>{
 const layer=unwrap(prepareTileLayer([{id:'circle',x:-1,y:-2,value:1}],{id:'grid',shape:'circle',source})),frame=plan({tileLayers:[layer]}),point=frame.tileLayers[0].points[0];assert.equal(hitTestTile(frame,point.bounds.left,point.bounds.top),undefined);
 assert.equal(prepareTileLayer([{id:'a',x:0,y:0,value:1},{id:'b',x:0,y:0,value:2}],{id:'grid',source}).status,'invalid');assert.equal(prepareTileLayer([{id:'a',x:.5,y:0,value:1}],{id:'grid',source}).status,'invalid');assert.equal(prepareTileLayer(rows,{id:'grid',shape:'triangle',source}).status,'invalid');
});
test('tile preparation snapshots caller colors and validates unusable viewport gaps',()=>{
 const options={id:'grid',source,colorScale:{domain:[0,100],colors:['#000000','#ffffff']},gap:128},layer=unwrap(prepareTileLayer(rows,options));options.colorScale.colors[0]='#ff0000';const frame=plan({tileLayers:[layer]});assert.equal(frame.tileLayers[0].points[0].color,'#000000');assert.equal(planMap(map,{width:64,height:64,tileLayers:[layer]}).status,'invalid');
});
test('rounded square corners exclude clipped pixels and preserve per-tile overrides on zoom',()=>{
 const layer=unwrap(prepareTileLayer([{...rows[0],borderRadius:'100%'},{...rows[1],borderRadius:0},{...rows[2]}],{
  id:'grid',shape:'square',source,borderRadius:18,
 }));
 const frame=plan({tileLayers:[layer]});
 const [rounded,unrounded,defaulted]=frame.tileLayers[0].points;
 assert.equal(rounded.borderRadius,rounded.radius);
 assert.match(rounded.path,/A/);
 assert.equal(unrounded.borderRadius,undefined);
 assert.doesNotMatch(unrounded.path,/A/);
 assert.equal(defaulted.borderRadius,18);
 const nearCorner=point=>({x:point.bounds.left+1,y:point.bounds.top+1});
 const clipped=nearCorner(rounded),squareCorner=nearCorner(unrounded);
 assert.equal(hitTestTile(frame,clipped.x,clipped.y),undefined);
 assert.equal(hitTestTile(frame,squareCorner.x,squareCorner.y)?.id,'null');
 assert.equal(hitTestTile(frame,rounded.x,rounded.y)?.id,'zero');
 const moved=unwrap(withMapCamera(frame,{zoom:2,panX:20,panY:-10}));
 const active=getTilePoint(moved,'grid','zero');
 const t=moved.viewTransform;
 assert.equal(active.borderRadius,rounded.borderRadius*2);
 assert.match(active.path,/A/);
 assert.equal(hitTestTile(moved,clipped.x*t.scale+t.offsetX,clipped.y*t.scale+t.offsetY),undefined);
});

test('rounding uses the actual polygon edges and clamps the radius in compact viewports',()=>{
 for(const shape of ['hexagon','diamond','square','circle']){
  const layer=unwrap(prepareTileLayer([rows[0]],{id:'grid',shape,source,borderRadius:3000,padding:2}));
  const frame=plan({tileLayers:[layer],width:120,height:160});
  const tile=frame.tileLayers[0].points[0];
  assert.equal(hitTestTile(frame,tile.x,tile.y)?.id,'zero');
  assert(tile.path&&!/NaN|Infinity/.test(tile.path));
  if(shape==='circle'){assert.equal(tile.borderRadius,undefined);continue;}
  assert(tile.borderRadius>0&&tile.borderRadius<100);
  for(const corner of tile.polygon){
   assert.equal(hitTestTile(frame,corner.x+(tile.x-corner.x)*.001,corner.y+(tile.y-corner.y)*.001),undefined);
  }
 }
 for(const value of [101,-1,'101%','30px',NaN]){
  const result=prepareTileLayer(rows,{id:'grid',source,borderRadius:value});
  if(value===101){assert.equal(result.status,'ok');continue;}
  assert.equal(result.diagnostic.code,'INVALID_TILE_BORDER_RADIUS');
 }
});

test('tile missing-value policy preserves the source rows and distinguishes absent, null and zero',()=>{
 const measurements=[{id:'absent',x:0,y:0},{id:'null',x:1,y:0,value:null},{id:'zero',x:2,y:0,value:0}];
 const options={id:'grid',shape:'square',source};
 const layer=unwrap(prepareTileLayer(measurements,options));
 assert.equal(Object.hasOwn(layer.data[0],'value'),false);
 assert.equal(layer.data[1].value,null);
 const frame=plan({tileLayers:[layer]});
 for(const [index,expected] of ['absent','null','value'].entries()){
  const point=frame.tileLayers[0].points[index];
  const hit=unwrap(queryMapItems(frame,point.x,point.y,{kinds:['tile']})).items[0];
  assert.equal(hit.availability,expected);
  assert.equal(hit.sourceValue,measurements[index].value);
  assert.equal(hit.tile.interactive,true);
 }
 const passive=unwrap(prepareTileLayer(measurements,{...options,nullInteraction:false}));
 const passiveFrame=plan({tileLayers:[passive]});
 const [absent,missing,zero]=passiveFrame.tileLayers[0].points;
 assert.equal(absent.interactive,false);
 assert.equal(missing.interactive,false);
 assert.equal(zero.interactive,true);
 assert.equal(getTilePoint(passiveFrame,'grid','null').value,null);
 assert.equal(hitTestTile(passiveFrame,absent.x,absent.y),undefined);
 assert.equal(hitTestTile(passiveFrame,missing.x,missing.y),undefined);
 assert.equal(hitTestTile(passiveFrame,zero.x,zero.y)?.id,'zero');
 assert.equal(prepareTileLayer(measurements,{...options,nullInteraction:'false'}).diagnostic.code,'INVALID_TILE_NULL_INTERACTION');
});

test('configured camera limits apply to anchored zoom and view changes',()=>{
 const frame=plan({zoomLimits:[.1,256]});assert.deepEqual(frame.cameraLimits,[.1,256]);assert.equal(zoomCamera(frame,1000).zoom,256);assert.equal(zoomCamera(frame,.0001).zoom,.1);const view=unwrap(cameraForView(frame,[70,30],200)),moved=unwrap(withMapCamera(frame,view)),center=lonLatToPixel(moved,[70,30]);assert(Math.hypot(center.x-400,center.y-230)<1e-7);assert.equal(cameraForView(frame,[0,91],1).status,'invalid');assert.equal(withMapCamera(frame,{zoom:300,panX:0,panY:0}).status,'invalid');
});
test('fit bounds honors pixel padding, projected units and maximum zoom',()=>{
 const frame=plan(),bounds={left:300,right:500,top:180,bottom:280},camera=unwrap(fitMapBounds(frame,bounds,{padding:40,maxZoom:8})),moved=unwrap(withMapCamera(frame,camera)),ratio=moved.camera.zoom/frame.camera.zoom,t=moved.viewTransform;assert(300*ratio+t.offsetX>=40-1e-7);assert(500*ratio+t.offsetX<=760+1e-7);assert.equal(unwrap(fitMapBounds(frame,{left:0,right:0,top:0,bottom:0},{maxZoom:3})).zoom,3);
 const t0=frame.transform,projected={left:(bounds.left-t0.offsetX)/t0.scale,right:(bounds.right-t0.offsetX)/t0.scale,top:(bounds.top-t0.offsetY)/t0.scale,bottom:(bounds.bottom-t0.offsetY)/t0.scale};const alternate=unwrap(fitMapBounds(frame,projected,{padding:40,maxZoom:8,space:'projected'}));assert(Math.abs(alternate.zoom-camera.zoom)<1e-8);assert.equal(fitMapBounds(frame,{left:1,right:0,top:0,bottom:1}).status,'invalid');
});
