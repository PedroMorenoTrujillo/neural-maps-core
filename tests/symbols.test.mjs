import test from 'node:test';import assert from 'node:assert/strict';
import {prepareMap,preparePointLayer,planMap,pointSymbols,pointSymbolVertices,pointSymbolPath,pointSymbolContains,hitTestPoint,withMapCamera,visitPointLayer} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Test',url:'local:',license:'Test',version:'1',attribution:'Test'},map=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{},geometry:{type:'Polygon',coordinates:[[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]]}}]},{source}));
test('all symbol polygons share immutable bounded unit geometry, rotations and precise containment',()=>{
 for(const symbol of pointSymbols){for(const rotation of [0,27,90,359]){const vertices=pointSymbolVertices(symbol,rotation);assert(Object.isFrozen(vertices));for(const p of vertices)assert(Math.hypot(p.x,p.y)<=1+1e-12);assert(pointSymbolContains(symbol,20,rotation,0,0));assert(!pointSymbolContains(symbol,20,rotation,22,0));assert(pointSymbolPath(symbol,20,rotation).endsWith('Z'));assert.equal(pointSymbolVertices(symbol,rotation),vertices);}}
 assert(!pointSymbolContains('triangle',20,0,15,-10));assert(pointSymbolContains('triangle',20,0,0,-19));assert(!pointSymbolContains('cross',20,0,12,12));assert(pointSymbolContains('square',20,45,19,0));assert(!pointSymbolContains('square',20,0,19,0));assert(pointSymbolContains('square',20,0,15,0,1));assert.throws(()=>pointSymbolVertices('invented'));assert.throws(()=>pointSymbolPath('circle',-1));
});
test('point overrides, clusters and camera changes preserve source IDs and stream the same symbol styles',()=>{
 const layer=unwrap(preparePointLayer([{id:'triangle',coordinate:[0,0],symbol:'triangle',rotation:-30},{id:'square',coordinate:[5,0]}],{id:'points',symbol:'square',rotation:45,radius:20})),frame=unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',pointLayers:[layer]})),points=frame.pointLayers[0].points,calls=[];visitPointLayer(frame.pointLayers[0],(...args)=>calls.push(args));assert.equal(points[0].symbol,'triangle');assert.equal(points[0].rotation,330);assert.equal(points[1].rotation,45);assert.equal(calls[0][8],points[0].symbol);assert.equal(calls[0][9],points[0].rotation);
 const square=points[1];assert.equal(hitTestPoint(frame,square.x+19,square.y,0)?.id,'square');assert.equal(hitTestPoint(frame,square.x+14,square.y+14,0),undefined);const moved=unwrap(withMapCamera(frame,{zoom:2,panX:0,panY:0}));assert.equal(moved.pointLayers[0].points[0].symbol,'triangle');assert.deepEqual(layer.points.map(p=>p.id),['triangle','square']);
 const cluster=unwrap(preparePointLayer([{id:'a',coordinate:[0,0]},{id:'b',coordinate:[0,0]}],{id:'cluster',symbol:'star',cluster:{enabled:true}})),clusterFrame=unwrap(planMap(map,{width:800,height:460,pointLayers:[cluster]})).pointLayers[0].points[0];assert.equal(clusterFrame.symbol,'circle');assert.deepEqual(clusterFrame.memberIds,['a','b']);
});
test('invalid symbols and rotations are diagnosed before creating a point model',()=>{
 for(const [rows,options] of [[[{id:'a',coordinate:[0,0],symbol:'unknown'}],{}],[[{id:'a',coordinate:[0,0],rotation:Infinity}],{}],[[{id:'a',coordinate:[0,0]}],{rotation:361}],[[{id:'a',coordinate:[0,0]}],{symbol:'url(unsafe)'}]])assert.equal(preparePointLayer(rows,{id:'points',...options}).status,'invalid');
});

test('round symbol stroke contours participate in indexed picking outside the fill radius',()=>{
 const layer=unwrap(preparePointLayer([{id:'outlined',coordinate:[0,0]}],{id:'points',symbol:'triangle',radius:20,strokeWidth:20})),frame=unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',pointLayers:[layer]})),point=frame.pointLayers[0].points[0];assert.equal(hitTestPoint(frame,point.x,point.y-29,0)?.id,'outlined');assert.equal(hitTestPoint(frame,point.x,point.y-31,0),undefined);
});

test('asymmetric symbol picking follows the visible orientation rather than its reflection',()=>{
 const layer=unwrap(preparePointLayer([{id:'up',coordinate:[0,0]}],{id:'points',symbol:'triangle',radius:20,strokeWidth:0})),frame=unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',pointLayers:[layer]})),point=frame.pointLayers[0].points[0];assert.equal(hitTestPoint(frame,point.x,point.y-19,0)?.id,'up');assert.equal(hitTestPoint(frame,point.x,point.y+19,0),undefined);
});
