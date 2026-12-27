import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareProviderRasterLayer,getRasterProviderInfo,rasterProviderNames,prepareMap,planMap,withMapCamera} from '../dist/index.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const invalid=(options,code)=>{const r=prepareProviderRasterLayer(options);assert.equal(r.status,'invalid');if(code)assert.equal(r.diagnostic.code,code);return r;};
const source={title:'Empty geometry',url:'https://example.org',license:'Test',version:'1',attribution:'Test'};
const data=ok(prepareMap({type:'FeatureCollection',features:[]},{source}));
const frame=layer=>ok(planMap(data,{width:800,height:480,projection:'mercator',rasterLayers:[layer]}));
const credentials=provider=>provider==='stamen'||provider==='thunderforest'||provider==='esri'?{apiKey:'unit-test-only'}:{};

test('catalogue is immutable, serializable metadata with real policy and attribution links',()=>{
 assert.deepEqual(rasterProviderNames,['osm','thunderforest','esri','stamen','usgs','limaLabs']);
 for(const provider of rasterProviderNames){const p=ok(getRasterProviderInfo(provider));assert.equal(p.id,provider);assert.match(p.documentationURL,/^https:\/\//);assert.match(p.policyURL,/^https:\/\//);assert(p.notes.length);assert(Object.isFrozen(p));assert(Object.isFrozen(p.themes));assert.deepEqual(JSON.parse(JSON.stringify(p)),Object.fromEntries(Object.entries(p).filter(([,v])=>v!==undefined)));
  for(const t of p.themes){assert(Object.isFrozen(t));assert(Object.isFrozen(t.credits[0]));assert(t.credits.length);assert(t.minZoom<=t.defaultMaxZoom&&t.defaultMaxZoom<=t.maxZoom);for(const c of t.credits)assert.match(c.url,/^https:\/\//);}
 }
 assert.equal(getRasterProviderInfo('__proto__').diagnostic.code,'UNKNOWN_RASTER_PROVIDER');assert.equal(getRasterProviderInfo(null).status,'invalid');assert.throws(()=>rasterProviderNames.push('fake'));
});
test('every documented theme produces a branded plan with its exact attribution and native tile size',()=>{
 let count=0;
 for(const provider of rasterProviderNames){const p=ok(getRasterProviderInfo(provider));for(const t of p.themes){const layer=ok(prepareProviderRasterLayer({id:'base',provider,theme:t.id,...(t.authentication==='none'?{}:credentials(provider))}));assert.equal(layer.tileSize,t.tileSize);assert.equal(layer.minZoom,t.minZoom);assert.equal(layer.maxZoom,t.defaultMaxZoom);assert.equal(layer.subdomains.length,0);assert(!layer.urlTemplate.includes('{s}'));assert(Object.isFrozen(layer.source));assert.match(layer.source.version,/Live service/);for(const c of t.credits){assert(layer.source.attribution.includes(c.text));assert(layer.source.attribution.includes(c.url));}assert.equal(frame(layer).rasterLayers[0].source,layer.source);count++;}}
 assert.equal(count,52);
});
test('OSM canonical HTTPS host uses no legacy subdomains and captures only provider-owned metadata',()=>{
 const input={id:'osm',provider:'osm',name:'Base',opacity:.6,maxTiles:32,wrapX:true},l=ok(prepareProviderRasterLayer(input));assert.equal(l.urlTemplate,'https://tile.openstreetmap.org/{z}/{x}/{y}.png');assert.equal(l.maxZoom,19);assert.equal(l.name,'Base');assert.equal(l.opacity,.6);assert.equal(l.maxTiles,32);assert.equal(l.wrapX,true);assert(!Object.isFrozen(input));input.name='Changed';assert.equal(l.name,'Base');assert.match(l.source.license,/ODbL/);
 for(const opts of [{subdomains:['a']},{urlTemplate:'https://example.org/{z}/{x}/{y}'},{source},{tileSize:512}])invalid({id:'a',provider:'osm',...opts},'UNKNOWN_PROVIDER_OPTION');
});
test('authenticated provider keys are encoded once, have no invented defaults, and never leak through diagnostics',()=>{
 const key='test-secret/+?&=#{}';
 for(const [provider,param] of [['thunderforest','apikey'],['esri','token'],['stamen','api_key']]){
  const l=ok(prepareProviderRasterLayer({id:'a',provider,apiKey:key}));assert(l.urlTemplate.endsWith(param+'='+encodeURIComponent(key)));assert(!l.source.attribution.includes(key));
  for(const value of [undefined,'','line\nbreak','space key','秘密',5,'x'.repeat(2049)])invalid({id:'a',provider,apiKey:value},'INVALID_PROVIDER_KEY');
  for(const patch of [{theme:key},{auth:key},{minZoom:100},{retina:'yes'},{id:''},{opacity:2},{secret:key}]){const r=invalid({id:'a',provider,apiKey:key,...patch});assert(!JSON.stringify(r).includes(key));assert(!JSON.stringify(r).includes(encodeURIComponent(key)));}
 }
 for(const provider of ['osm','usgs'])invalid({id:'a',provider,apiKey:key},'UNSUPPORTED_PROVIDER_AUTH');
});
test('Stamen uses Stadia auth/modern styles, watercolor credits and explicit unsupported variants',()=>{
 const l=ok(prepareProviderRasterLayer({id:'s',provider:'stamen',theme:'terrain-labels',auth:'domain',retina:true}));assert.equal(l.urlTemplate,'https://tiles.stadiamaps.com/tiles/stamen_terrain_labels/{z}/{x}/{y}@2x.png');assert.equal(l.tileSize,256);assert.equal(l.maxZoom,20);
 const w=ok(prepareProviderRasterLayer({id:'w',provider:'stamen',theme:'watercolor',auth:'domain'}));assert.equal(w.urlTemplate,'https://tiles.stadiamaps.com/tiles/stamen_watercolor/{z}/{x}/{y}.jpg');assert.equal(w.maxZoom,16);assert(!w.source.attribution.includes('OpenMapTiles'));assert(w.source.attribution.includes('Stamen Design'));
 invalid({id:'a',provider:'stamen',theme:'toner-hybrid',apiKey:'test'},'UNKNOWN_RASTER_THEME');invalid({id:'a',provider:'stamen',theme:'watercolor',auth:'domain',retina:true},'UNSUPPORTED_PROVIDER_RETINA');invalid({id:'a',provider:'stamen',auth:'domain',apiKey:'test'},'INVALID_PROVIDER_AUTH');invalid({id:'a',provider:'esri',auth:'domain'},'INVALID_PROVIDER_AUTH');
});
test('Thunderforest retina preserves logical XYZ grid; Esri512/USGS256 retain row-column URL order',()=>{
 const tf=ok(prepareProviderRasterLayer({id:'tf',provider:'thunderforest',theme:'atlas-canvas',apiKey:'test',retina:true,minZoom:1,maxZoom:1}));assert.equal(tf.tileSize,256);assert.match(tf.urlTemplate,/api\.thunderforest\.com\/atlas-canvas\//);assert.match(tf.urlTemplate,/@2x\.png\?apikey=test$/);
 for(const provider of ['esri','usgs']){const layer=ok(prepareProviderRasterLayer({id:provider,provider,...credentials(provider),minZoom:1,maxZoom:1}));const f=frame(layer),tile=f.rasterLayers[0].tiles.find(t=>t.column!==t.row);assert(tile);assert(tile.url.includes('/tile/1/'+tile.row+'/'+tile.column));assert.equal(layer.tileSize,provider==='esri'?512:256);assert(!tile.url.includes('{'));const moved=ok(withMapCamera(f,{zoom:2,panX:0,panY:0}));assert(moved.rasterLayers[0].tiles.every(t=>t.z===1));assert.equal(f.camera.zoom,1);}
 for(const provider of ['osm','esri','usgs'])invalid({id:'a',provider,...credentials(provider),retina:true},'UNSUPPORTED_PROVIDER_RETINA');
});
test('zoom ranges distinguish declared native levels from conservative USGS defaults without silent clamping',()=>{
 for(const provider of ['osm','thunderforest','esri','stamen','usgs']){const p=ok(getRasterProviderInfo(provider)),theme=p.themes[0];for(const maxZoom of [-1,theme.maxZoom+1,2.5,Infinity,NaN,'2'])invalid({id:'a',provider,...credentials(provider),maxZoom},'INVALID_PROVIDER_ZOOM');invalid({id:'a',provider,...credentials(provider),minZoom:2,maxZoom:1},'INVALID_RASTER_ZOOM');}
 const l=ok(prepareProviderRasterLayer({id:'a',provider:'usgs',theme:'imagery',maxZoom:23}));assert.equal(l.maxZoom,23);assert.match(l.urlTemplate,/USGSImageryOnly\/MapServer\/tile/);assert.equal(ok(prepareProviderRasterLayer({id:'b',provider:'usgs'})).maxZoom,16);assert.match(l.source.license,/third-party/);
});
test('LimaLabs unavailable endpoint and malformed configurations produce clear transactional diagnostics',()=>{
 invalid({id:'lima',provider:'limaLabs'},'RASTER_PROVIDER_UNAVAILABLE');assert.equal(ok(getRasterProviderInfo('limaLabs')).status,'unavailable');
 for(const provider of ['missing','__proto__',null])invalid({id:'a',provider},'UNKNOWN_RASTER_PROVIDER');
 for(const options of [null,[],42,new Date()])invalid(options);
 let read=false;const options={id:'a',provider:'osm'};Object.defineProperty(options,'apiKey',{enumerable:true,get(){read=true;throw Error('secret');}});invalid(options,'ACCESSOR_NOT_SUPPORTED');assert.equal(read,false);assert(!Object.isFrozen(options));
 const inherited=Object.create({provider:'osm'});inherited.id='a';invalid(inherited,'INVALID_OBJECT');
 invalid({id:'a',provider:'osm',wrapX:'yes'},'INVALID_WRAP');invalid({id:'a',provider:'osm',maxTiles:0},'INVALID_RASTER_OPTION');
});

test('OSM-derived themes keep their own operator, licensing, endpoint and zoom',()=>{
 const hot=ok(prepareProviderRasterLayer({id:'hot',provider:'osm',theme:'hot'}));
 assert.equal(hot.urlTemplate,'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png');
 assert.equal(hot.source.url,'https://www.openstreetmap.fr/usage/');
 assert.match(hot.source.attribution,/Humanitarian OpenStreetMap Team/);
 const topo=ok(prepareProviderRasterLayer({id:'topo',provider:'osm',theme:'opentopomap'}));
 assert.equal(topo.urlTemplate,'https://a.tile.opentopomap.org/{z}/{x}/{y}.png');
 assert.equal(topo.maxZoom,17);assert.match(topo.source.license,/CC BY-SA 3.0/);
});

test('public ArcGIS legacy themes preserve native size and data credits separately from current styles',()=>{
 const world=ok(prepareProviderRasterLayer({id:'world',provider:'esri',theme:'world-imagery'}));
 assert.equal(world.urlTemplate,'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}');
 assert.equal(world.maxZoom,20);assert.equal(world.tileSize,256);assert.match(world.source.attribution,/Esri, Vantor/);
 const labels=ok(prepareProviderRasterLayer({id:'labels',provider:'esri',theme:'imagery-labels',apiKey:'test'}));
 assert.match(labels.urlTemplate,/arcgis\/imagery\/labels\/static\/tile\/\{z\}\/\{y\}\/\{x\}\?token=test$/);assert.equal(labels.tileSize,512);
 invalid({id:'world',provider:'esri',theme:'world-imagery',apiKey:'test'},'UNSUPPORTED_PROVIDER_AUTH');
 invalid({id:'legacy',provider:'esri',theme:'delorme'},'RASTER_THEME_UNAVAILABLE');
});
