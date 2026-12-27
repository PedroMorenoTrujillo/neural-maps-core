import test from 'node:test';import assert from 'node:assert/strict';
import {prepareMap,prepareRasterLayer,preparePointLayer,planMap,withMapCamera,lonLatToPixel} from '../dist/index.js';
const source={title:'Test tiles',url:'https://example.org',license:'Test only',version:'1',attribution:'Test tile attribution'},unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},data=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source}));
const layer=options=>unwrap(prepareRasterLayer({id:'base',urlTemplate:'/tiles/{z}/{x}/{y}.png',source,...options}));
const plan=(raster,options={})=>unwrap(planMap(data,{width:800,height:480,projection:'mercator',rasterLayers:[raster],...options}));
test('XYZ tiles align to geographic Web Mercator and cover only the visible single world',()=>{
 const f=plan(layer()),r=f.rasterLayers[0];assert.equal(r.zoom,1);assert.equal(r.tiles.length,4);const center=lonLatToPixel(f,[0,0]),nw=r.tiles.find(t=>t.column===0&&t.row===0);assert(Math.abs(nw.x+nw.size-center.x)<1e-8);assert(Math.abs(nw.y+nw.size-center.y)<1e-8);assert(nw.size>100);assert.equal(f.baseFeatures.length,0);assert.equal(f.layers[0].type,'raster');assert(Object.isFrozen(r.tiles[0]));assert.equal(r.source.attribution,source.attribution);
 const zoomed=unwrap(withMapCamera(f,{zoom:32,panX:20,panY:30}));assert(zoomed.rasterLayers[0].zoom>r.zoom);assert(zoomed.rasterLayers[0].tiles.length<16);const gone=unwrap(withMapCamera(f,{zoom:1,panX:2000,panY:0}));assert.equal(gone.rasterLayers[0].tiles.length,0);
});
test('zoom limits, subdomains and explicit horizontal wrapping preserve XYZ source coordinates',()=>{
 const raster=layer({urlTemplate:'https://{s}.example.org/{z}/{x}/{y}.png',subdomains:['a','b'],minZoom:0,maxZoom:0,wrapX:true}),f=plan(raster),r=f.rasterLayers[0];assert.equal(r.zoom,0);assert(r.tiles.length>=3);for(const t of r.tiles){assert.equal(t.column,0);assert.equal(t.row,0);assert.equal(t.url,'https://a.example.org/0/0/0.png');}assert.equal(new Set(r.tiles.map(t=>t.key)).size,r.tiles.length);
 const originalSource={...source},p=unwrap(prepareRasterLayer({id:'a',urlTemplate:'/tiles/{z}/{x}/{y}.png',source:originalSource}));originalSource.attribution='Changed';assert.equal(p.source.attribution,source.attribution);
});
test('incompatible projection, unowned/duplicate layers and oversized tile ranges are diagnosed',()=>{
 for(const projection of ['orthographic','equalEarth',{name:'mercator',centralMeridian:20},{name:'mercator',latitudeLimit:80}])assert.equal(planMap(data,{width:800,height:480,projection,rasterLayers:[layer()]}).diagnostic.code,'INCOMPATIBLE_RASTER_PROJECTION');
 assert.equal(planMap(data,{width:800,height:480,rasterLayers:[{...layer()}],hiddenLayers:['base']}).diagnostic.code,'UNPREPARED_LAYER');
 const p=unwrap(preparePointLayer([],{id:'base'}));assert.equal(planMap(data,{width:800,height:480,projection:'mercator',rasterLayers:[layer()],pointLayers:[p]}).diagnostic.code,'DUPLICATE_LAYER_ID');
 assert.equal(planMap(data,{width:800,height:480,projection:'mercator',rasterLayers:[layer({minZoom:24,maxZoom:24})]}).diagnostic.code,'RASTER_TILE_BUDGET');
 const hidden=plan(layer(),{projection:'orthographic',hiddenLayers:['base']});assert.equal(hidden.rasterLayers.length,0);assert.equal(hidden.layers[0].visible,false);
});
test('tile templates reject active protocols, credentials, unknown tokens and missing metadata',()=>{
 for(const urlTemplate of ['javascript:{z}/{x}/{y}','data:image/svg+xml,{z}/{x}/{y}','//example.org/{z}/{x}/{y}','https://user:pass@example.org/{z}/{x}/{y}','https://example.org/{z}/{x}/{y}/{unknown}','/tiles/{x}/{y}','/tiles/{z}/{x}/{y}\\evil','\nhttps://example.org/{z}/{x}/{y}'])assert.equal(prepareRasterLayer({id:'a',urlTemplate,source}).status,'invalid',urlTemplate);
 assert.equal(prepareRasterLayer({id:'a',urlTemplate:'https://{s}.example.org/{z}/{x}/{y}',source}).diagnostic.code,'MISSING_SUBDOMAINS');assert.equal(prepareRasterLayer({id:'a',urlTemplate:'/tiles/{z}/{x}/{y}',source:{...source,attribution:''}}).status,'invalid');
});
