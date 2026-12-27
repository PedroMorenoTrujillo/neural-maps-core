import test from 'node:test';import assert from 'node:assert/strict';
import {preparePointImage,isPreparedPointImage} from '../dist/index.js';
import {preparePointSymbol} from '../dist/symbol-resource.js';
import {pointSymbolContours,pointSymbolPath,pointSymbolContains} from '../dist/symbols.js';
import {prepareMap,preparePointLayer,prepareRegionBubbleLayer,patchPointLayer,planMap,getMapPoint,hitTestPoint,withMapCamera,visitPointLayer,describeBubbleScale} from '../dist/index.js';
import {derivePointLayer} from '../dist/points.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;},near=(a,b)=>assert(Math.abs(a-b)<1e-10,`${a} != ${b}`),source={title:'Source',url:'local:',license:'Test',version:'1',attribution:'Authored fixture'},ring=x=>[[x,-5],[x+10,-5],[x+10,5],[x,5],[x,-5]],data=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[ring(-5)]}},{type:'Feature',id:'island',properties:{},geometry:{type:'Polygon',coordinates:[ring(40)]}}]},{source})),image=options=>ok(preparePointImage({width:20,height:40,...options})),plan=(layer,options={})=>ok(planMap(data,{width:800,height:500,projection:'equirectangular',pointLayers:[layer],...options}));

test('image descriptors are pure immutable branded footprints with explicit reference dimensions and normalized anchors',()=>{
  const anchor=[.5,1],resource=image({name:'Pin',anchor});assert(isPreparedPointImage(resource));assert(!isPreparedPointImage({...resource}));assert(!isPreparedPointImage(JSON.parse(JSON.stringify(resource))));assert.equal(resource.schema,'neural-map-image-symbol/1');assert.equal(resource.referenceWidth,20);assert.equal(resource.referenceHeight,40);near(resource.referenceRadius,Math.hypot(10,40));near(resource.width*resource.referenceRadius,20);near(resource.height*resource.referenceRadius,40);near(resource.bounds.bottom,0);assert.equal(resource.vertexCount,4);assert.equal(resource.fillRule,'evenodd');assert.equal(resource.contours.length,1);assert.equal(resource.contours[0].length,4);assert.equal(pointSymbolContours(resource),resource.contours);assert.equal(pointSymbolPath(resource,1),resource.path);assert(Object.isFrozen(resource));assert(Object.isFrozen(resource.anchor));assert(Object.isFrozen(resource.contours[0][0]));assert(!Object.isFrozen(anchor));anchor[1]=0;assert.equal(resource.anchor[1],1);assert.equal(Object.hasOwn(resource,'url'),false);assert.equal(Object.hasOwn(resource,'bytes'),false);for(const p of resource.contours[0])assert(Math.hypot(p.x,p.y)<=1+1e-12);
});

test('center, corner and bottom anchors have exact footprint geometry independent of decoded image pixels',()=>{
  for(const anchor of [[.5,.5],[0,0],[1,1],[.5,1]]){const resource=image({anchor}),radius=resource.referenceRadius;near(resource.bounds.left*radius,-anchor[0]*20);near(resource.bounds.right*radius,(1-anchor[0])*20);near(resource.bounds.top*radius,-anchor[1]*40);near(resource.bounds.bottom*radius,(1-anchor[1])*40);const farthest=Math.max(...resource.contours[0].map(p=>Math.hypot(p.x,p.y)));near(farthest,1);assert(pointSymbolContains(resource,radius,0,(.5-anchor[0])*20,(.5-anchor[1])*40));}
});

test('picking uses the exact rotated rectangle instead of a substitute circle and tolerance has rounded corner distance',()=>{
  const resource=image({anchor:[.5,1]}),radius=resource.referenceRadius;assert(pointSymbolContains(resource,radius,0,0,-20));assert(!pointSymbolContains(resource,radius,0,0,1));assert(!pointSymbolContains(resource,radius,0,15,-5));assert(pointSymbolContains(resource,radius,90,20,0));assert(!pointSymbolContains(resource,radius,90,-1,0));assert(!pointSymbolContains(resource,radius,90,5,15));assert(pointSymbolContains(resource,radius,0,10.5,-40.5,.71));assert(!pointSymbolContains(resource,radius,0,10.5,-40.5,.6));assert.equal(pointSymbolContains(resource,0,0,0,0),false);assert.equal(pointSymbolContains({...resource},radius,0,0,-20),false);assert.throws(()=>pointSymbolContours({...resource}));assert.throws(()=>pointSymbolPath(resource,1,NaN));assert.equal(pointSymbolContours(resource,90),pointSymbolContours(resource,90));
});

test('invalid image footprint options and all content/URL fields are rejected before creating a brand',()=>{
  for(const options of [{width:0,height:1},{width:4097,height:1},{width:1e-7,height:1},{width:1,height:Infinity},{width:1,height:1,anchor:[-.1,0]},{width:1,height:1,anchor:[0,1.1]},{width:1,height:1,anchor:[0]},{width:1,height:1,anchor:[NaN,0]},{width:1,height:1,url:'https://example.test/pin.png'},{width:1,height:1,bytes:new Uint8Array(2)},{width:1,height:1,source:'asset'},{width:1,height:1,paint:'mask'}])assert.equal(preparePointImage(options).status,'invalid');
  let invoked=false;const hostile={width:1,height:1};Object.defineProperty(hostile,'anchor',{enumerable:true,get(){invoked=true;return [0,0];}});assert.equal(preparePointImage(hostile).status,'invalid');assert(!invoked);
});

test('per-point image identity and styles survive source planning, streaming, camera changes and symbol patches',()=>{
  const pin=image({anchor:[.5,1]}),rows=[{id:'pin',coordinate:[0,0],value:0,colorValue:0,symbol:pin,radius:pin.referenceRadius,stroke:'#123456',strokeWidth:4,opacity:.4}],layer=ok(preparePointLayer(rows,{id:'points'})),scene=plan(layer),point=getMapPoint(scene,'points','pin'),calls=[];assert.strictEqual(point.symbol,pin);assert.equal(point.value,0);assert.equal(point.colorValue,0);assert.equal(point.stroke,'#123456');assert.equal(point.opacity,.4);visitPointLayer(scene.pointLayers[0],(...args)=>calls.push(args));assert.strictEqual(calls[0][8],pin);assert.equal(calls[0][2],pin.referenceRadius);assert.equal(hitTestPoint(scene,point.x,point.y-20,0).id,'pin');assert.equal(hitTestPoint(scene,point.x+15,point.y-5,0),undefined);
  const moved=ok(withMapCamera(scene,{zoom:1,panX:20,panY:5}));assert.strictEqual(getMapPoint(moved,'points','pin').symbol,pin);assert.equal(getMapPoint(moved,'points','pin').radius,pin.referenceRadius);
  const changed=ok(patchPointLayer(layer,[{id:'pin',rotation:90,opacity:0,strokeWidth:0}])),next=getMapPoint(plan(changed),'points','pin');assert.strictEqual(next.symbol,pin);assert.equal(next.opacity,0);assert.equal(next.rotation,90);assert.equal(rows[0].opacity,.4);assert.strictEqual(derivePointLayer(changed,[]).symbol,changed.symbol);assert.equal(patchPointLayer(changed,[{id:'pin',symbol:{...pin}}]).status,'invalid');
});

test('image border width contributes to exact rectangular picking and image radius zero stays unpainted',()=>{
  const resource=image({width:20,height:10}),layer=ok(preparePointLayer([{id:'border',coordinate:[0,0],symbol:resource,radius:resource.referenceRadius,strokeWidth:2}],{id:'points'})),scene=plan(layer),point=getMapPoint(scene,'points','border');assert.equal(hitTestPoint(scene,point.x+10.9,point.y,0).id,'border');assert.equal(hitTestPoint(scene,point.x+11.1,point.y,0),undefined);const hidden=ok(patchPointLayer(layer,[{id:'border',radius:0}]));assert.equal(hitTestPoint(plan(hidden),point.x,point.y,0),undefined);
});

test('bubble image footprints preserve value-based radii and honest legend symbol metadata',()=>{
  const resource=image({anchor:[.5,1]}),layer=ok(preparePointLayer([{id:'zero',coordinate:[-1,0],value:0},{id:'high',coordinate:[1,0],value:10}],{id:'bubbles',type:'bubble',symbol:resource,minRadius:4,maxRadius:20})),scene=plan(layer),legend=ok(describeBubbleScale(layer,{tickValues:[0,10]}));assert.strictEqual(legend.symbol,resource);assert.equal(getMapPoint(scene,'bubbles','zero').radius,4);assert.equal(getMapPoint(scene,'bubbles','high').radius,20);assert.deepEqual(legend.ticks.map(t=>t.radius),[4,20]);assert.equal(patchPointLayer(layer,[{id:'zero',radius:10}]).diagnostic.code,'BUBBLE_RADIUS_OVERRIDE');
  const regions=ok(prepareRegionBubbleLayer(data,[{featureId:'land',value:0,symbol:resource},{featureId:'unknown',value:null,symbol:resource}],{id:'region-bubbles'})).layer;assert.strictEqual(regions.points[0].symbol,resource);assert.strictEqual(regions.regionData[1].symbol,resource);
});

test('cluster aggregates remain explicit circles instead of pretending to be source image symbols',()=>{
  const resource=image(),layer=ok(preparePointLayer([{id:'a',coordinate:[0,0],symbol:resource},{id:'b',coordinate:[0,0],symbol:resource}],{id:'points',symbol:resource,cluster:{enabled:true}})),scene=plan(layer),aggregate=scene.pointLayers[0].points[0];assert.equal(aggregate.count,2);assert.equal(aggregate.symbol,'circle');assert.deepEqual(aggregate.memberIds,['a','b']);assert.strictEqual(layer.points[0].symbol,resource);
});

test('a single image resource can be shared by one hundred thousand original point identities',()=>{
  const resource=image(),layer=ok(preparePointLayer(Array.from({length:100000},(_,i)=>({id:'original-'+i,coordinate:[0,0],symbol:resource})),{id:'points'}));assert.equal(layer.points.length,100000);assert.strictEqual(layer.points[0].symbol,resource);assert.strictEqual(layer.points.at(-1).symbol,resource);assert.equal(layer.points.at(-1).id,'original-99999');
});

test('vector and image resources share the same per-layer identity budget with transactional patch checks',()=>{
  const vectors=Array.from({length:32},()=>ok(preparePointSymbol({path:'M0 0L1 0L0 1Z'}))),images=Array.from({length:33},()=>image()),symbols=[...vectors,...images.slice(0,32)],rows=symbols.map((symbol,i)=>({id:'point-'+i,coordinate:[0,0],symbol})),layer=ok(preparePointLayer(rows,{id:'points'}));assert.equal(preparePointLayer([...rows,{id:'extra',coordinate:[0,0],symbol:images[32]}],{id:'points'}).diagnostic.code,'POINT_SYMBOL_BUDGET');const swapped=ok(patchPointLayer(layer,[{id:'point-0',symbol:images[32]}]));assert.strictEqual(swapped.points[0].symbol,images[32]);assert.strictEqual(layer.points[0].symbol,vectors[0]);assert.equal(preparePointLayer([{id:'forged',coordinate:[0,0],symbol:{...images[0]}}],{id:'points'}).status,'invalid');
});

test('image symbol picking in inset coordinates uses the same anchored rectangle and original source identity',()=>{
  const resource=image({anchor:[.5,1]}),layer=ok(preparePointLayer([{id:'island-pin',coordinate:[45,0],symbol:resource,radius:10,strokeWidth:0}],{id:'points'})),scene=plan(layer,{insets:[{id:'islands',featureIds:['island'],viewport:{x:55,y:45,width:40,height:40}}]}),point=getMapPoint(scene,'points','island-pin','islands');assert.strictEqual(point.symbol,resource);assert.equal(hitTestPoint(scene,point.x,point.y-point.radius*.5,0).id,'island-pin');assert.equal(hitTestPoint(scene,point.x+point.radius*.8,point.y,0),undefined);assert.equal(hitTestPoint(scene,point.x,point.y-point.radius*.5,0).viewId,'islands');
});
