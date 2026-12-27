import test from 'node:test';import assert from 'node:assert/strict';
import {prepareMap,prepareAreaLayer,planMap,getMapFeature,lonLatToPixel,withMapCamera,withInsetCamera,registerProjection} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Source coast edges',url:'local:',license:'Test',version:'1',attribution:'Source rings'},cap=[[-180,-89],[90,-89],[0,-89],[-90,-89],[-180,-89]],coast=[[-180,-80],[-90,-80],[0,-70],[90,-80],[-180,-80]],island=[[20,-40],[25,-40],[25,-35],[20,-35],[20,-40]],ordinary=[[-10,2],[0,2],[0,12],[-10,12],[-10,2]],raw={type:'FeatureCollection',features:[{type:'Feature',id:'polar',properties:{name:'Polar source'},geometry:{type:'MultiPolygon',coordinates:[[cap,coast],[island]]}},{type:'Feature',id:'ordinary',properties:{name:'Ordinary source'},geometry:{type:'Polygon',coordinates:[ordinary]}}]},data=unwrap(prepareMap(raw,{source})),projections=['equirectangular','equalEarth',{name:'orthographic',rotation:[180,-40,0]},{name:'orthographic',rotation:[0,-90,0]}];
const distance=(point,lines)=>{let result=Infinity;for(const line of lines)for(let i=1;i<line.length;i++){const a=line[i-1],b=line[i],dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1)));result=Math.min(result,Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy));}return result;};
function verify(frame){const feature=getMapFeature(frame,'polar'),point=lonLatToPixel(frame,[180,-85],'main');assert(feature);assert.equal(typeof feature.boundaryPath,'string');assert(feature.boundaryPath.length>0);assert(!/[AZ]/.test(feature.boundaryPath));assert.notEqual(feature.boundaryPath,feature.path);assert(feature.boundaryLines.length>0);assert(point);assert(distance(point,feature.boundaryLines)>1,'No stroke may connect source coast to source cap across the virtual cut.');return feature;}

test('source polygon strokes omit virtual antimeridian/horizon closure edges across projections and cameras',()=>{
 const before=JSON.stringify(raw);for(const projection of projections){const frame=unwrap(planMap(data,{width:900,height:600,projection}));verify(frame);verify(unwrap(withMapCamera(frame,{zoom:1.5,panX:7,panY:-4})));assert.equal(data.vertexCount,20);assert.equal(JSON.stringify(raw),before);}
});

test('boundary fields are optional nonenumerable lazy cached resources and do not affect ordinary regions',()=>{
 const frame=unwrap(planMap(data,{width:900,height:600,projection:projections[2]})),feature=frame.baseFeatures.find(f=>f.id==='polar'),normal=frame.baseFeatures.find(f=>f.id==='ordinary');assert.equal(normal.boundaryPath,undefined);assert.equal(normal.boundaryLines,undefined);
 for(const name of['boundaryLines','boundaryPath']){const descriptor=Object.getOwnPropertyDescriptor(feature,name);assert.equal(typeof descriptor.get,'function');assert.equal(descriptor.enumerable,false);assert.equal(descriptor.set,undefined);assert(!Object.keys(feature).includes(name));}
 assert.equal(feature.boundaryLines,feature.boundaryLines);assert.equal(feature.boundaryPath,feature.boundaryPath);assert(Object.isFrozen(feature.boundaryLines));assert(feature.boundaryLines.every(Object.isFrozen));assert.equal(getMapFeature(frame,'polar').boundaryLines,getMapFeature(frame,'polar').boundaryLines);
});

test('source boundary projection stays deferred during planning, metadata reads and camera copies',()=>{
 let projected=0;const unregister=registerProjection('qa-polar-boundary-lazy',()=>({forward:([x,y])=>{projected++;return[x*Math.PI/180,-y*Math.PI/180];},inverse:([x,y])=>[x*180/Math.PI,-y*180/Math.PI]}));
 try{const frame=unwrap(planMap(data,{width:900,height:600,projection:'qa-polar-boundary-lazy'})),planned=projected,next=unwrap(withMapCamera(frame,{zoom:1.2,panX:3,panY:4})),feature=getMapFeature(next,'polar');assert.equal(feature.id,'polar');assert.equal(feature.value,null);assert.equal(projected,planned);assert(!Object.keys(feature).includes('boundaryPath'));assert.equal(projected,planned);const path=feature.boundaryPath;assert(path);assert(projected>planned);const after=projected;assert.equal(feature.boundaryPath,path);assert.equal(projected,after);}finally{unregister();}
});

test('source-only boundaries include ordinary island components of a polar feature and survive area layers',()=>{
 const area=unwrap(prepareAreaLayer(data,{id:'source-areas'})),frame=unwrap(planMap(data,{width:900,height:600,projection:'equirectangular',areaLayers:[area]})),feature=verify(frame),areaFeature=frame.areaLayers[0].features.find(f=>f.id==='polar'),point=lonLatToPixel(frame,[20,-40],'main');assert(distance(point,feature.boundaryLines)<1e-8);assert.equal(areaFeature.boundaryPath,feature.boundaryPath);assert.equal(data.features[0].geometry.coordinates.length,2);assert.equal(area.map.features[0].geometry.coordinates.length,2);
});

test('component-derived inset cameras retain polar stroke intent and physical source coast positions',()=>{
 const frame=unwrap(planMap(data,{width:900,height:600,projection:'equirectangular',insets:[{id:'south',featureIds:['polar'],projection:projections[2],viewport:{x:50,y:50,width:48,height:48},camera:{zoom:1.2,panX:3,panY:-2}}]})),child=frame.insets[0].frame;verify(child);const next=unwrap(withInsetCamera(frame,'south',{zoom:1.5,panX:-2,panY:1}));verify(next.insets[0].frame);const composite=getMapFeature(next,'polar');assert.equal(typeof composite.boundaryPath,'string');assert(composite.boundaryLines.length>0);assert.equal(data.vertexCount,20);
});
