import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,preparePointLayer,patchPointLayer,planMap,describeBubbleScale,resolveBubbleRadii,bubbleRadius,getMapPoint,hitTestPoint,visitPointLayer,withMapCamera} from '../dist/index.js';
import {planPointLayers} from '../dist/points.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const close=(actual,expected)=>assert(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
const source={title:'Explicit synthetic sizing fixture',url:'local:',license:'Test',version:'1',attribution:'No administrative geometry'};
const empty=ok(prepareMap({type:'FeatureCollection',features:[]},{source}));
const rows=values=>values.map((value,index)=>({id:'p'+index,coordinate:[index*10,0],value}));
const layer=(values,options={})=>ok(preparePointLayer(rows(values),{id:'b',type:'bubble',...options}));
const plan=(points,options={})=>ok(planMap(empty,{width:600,height:400,pointLayers:[points],...options}));

test('legacy numeric absolute sizes and explicit magnitude domains keep their exact results',()=>{
 const values=[-100,-50,0,50,100],b=layer(values,{negativePolicy:'absolute',sizeDomain:[0,100],minRadius:2,maxRadius:10}),f=plan(b),d=ok(describeBubbleScale(b));
 assert.deepEqual(b.sizeDomain,[0,100]);assert.deepEqual(b.sizeValueDomain,[-100,100]);assert.equal(b.sizeThreshold,0);assert.equal(b.sizeByAbsoluteValue,true);
 assert.deepEqual(values.map(value=>bubbleRadius(b,value)),[10,Math.sqrt(52),2,Math.sqrt(52),10]);assert.deepEqual(d.ticks.map(t=>t.value),[0,50,100]);
 for(const [i,value]of values.entries()){assert.equal(getMapPoint(f,'b','p'+i).value,value);assert.equal(getMapPoint(f,'b','p'+i).radius,bubbleRadius(b,value));}
});
test('a nonzero threshold sizes equal distances equally and preserves signed source values and colors',()=>{
 const values=[-10,0,10,20,30,null],input=rows(values),before=JSON.stringify(input),b=ok(preparePointLayer(input,{id:'b',type:'bubble',negativePolicy:'absolute',sizeThreshold:10,minRadius:2,maxRadius:10,negativeColor:'#ff0000',color:'#0000ff'})),f=plan(b),d=ok(describeBubbleScale(b,{tickValues:[-10,0,10,20,30]}));
 assert.equal(JSON.stringify(input),before);assert(!Object.isFrozen(input[0]));assert.deepEqual(b.sizeDomain,[0,20]);assert.deepEqual(b.sizeValueDomain,[-10,30]);assert.deepEqual(d.valueDomain,[-10,30]);assert.equal(d.sizeThreshold,10);
 assert.deepEqual(d.ticks.map(t=>t.magnitude),[20,10,0,10,20]);assert.deepEqual(d.ticks.map(t=>t.negative),[true,true,false,false,false]);assert.equal(d.zeroCount,1);assert.equal(d.negativeCount,2);assert.equal(d.representedCount,5);
 for(const tick of d.ticks){const p=f.pointLayers[0].points.find(p=>p.value===tick.value);assert.equal(p.radius,tick.radius);assert.equal(p.color,tick.color);}assert.equal(getMapPoint(f,'b','p5').radius,0);
});
test('hide/reject operate relative to the threshold without deleting source values or inventing domains',()=>{
 const hidden=layer([0,5,10,15,null],{negativePolicy:'hide',sizeThreshold:10}),d=ok(describeBubbleScale(hidden));assert.deepEqual(hidden.sizeDomain,[0,5]);assert.deepEqual(hidden.sizeValueDomain,[0,15]);assert.equal(d.hiddenNegativeCount,2);assert.equal(d.zeroCount,1);assert.equal(d.representedCount,2);assert.equal(bubbleRadius(hidden,5),0);assert.equal(describeBubbleScale(hidden,{tickValues:[5]}).status,'invalid');
 const all=layer([0,5],{negativePolicy:'hide',sizeThreshold:10}),none=ok(describeBubbleScale(all));assert.equal(all.sizeDomain,undefined);assert.deepEqual(all.sizeValueDomain,[0,5]);assert.deepEqual(none.ticks,[]);assert.equal(none.representedCount,0);
 assert.equal(preparePointLayer(rows([5,10]),{id:'reject',type:'bubble',sizeThreshold:10}).diagnostic.code,'NEGATIVE_BUBBLE');
 const original=layer([-10,0],{sizeThreshold:-10}),invalid=patchPointLayer(original,[{id:'p0',value:-11}]);assert.equal(invalid.diagnostic.code,'NEGATIVE_BUBBLE');assert.equal(original.points[0].value,-10);assert.deepEqual(original.sizeDomain,[0,10]);assert.equal(bubbleRadius(original,-10),3);
});
test('explicit signed sizing is independent of below-threshold presentation',()=>{
 const b=layer([-10,0,10],{negativePolicy:'absolute',sizeByAbsoluteValue:false,sizeBy:'radius',minRadius:3,maxRadius:11}),d=ok(describeBubbleScale(b));assert.deepEqual(b.sizeDomain,[-10,10]);assert.deepEqual(d.ticks.map(t=>t.value),[-10,0,10]);assert.deepEqual(d.ticks.map(t=>t.radius),[3,7,11]);assert.equal(bubbleRadius(b,0),7);
 const explicit=layer([-10,10],{negativePolicy:'absolute',sizeByAbsoluteValue:false,sizeDomain:[-20,20]});assert.deepEqual(explicit.sizeDomain,[-20,20]);assert.equal(explicit.sizeByAbsoluteValue,false);
});
test('percentage radii require a viewport and resolve radius, not diameter, with bounded validation',()=>{
 const b=layer([0,100],{minRadius:'1%',maxRadius:'10%'});assert.equal(resolveBubbleRadii(b).diagnostic.code,'BUBBLE_VIEWPORT_REQUIRED');assert.equal(describeBubbleScale(b).diagnostic.code,'BUBBLE_VIEWPORT_REQUIRED');assert.deepEqual(ok(resolveBubbleRadii(b,{width:600,height:400})),{minRadius:4,maxRadius:40});assert.equal(bubbleRadius(b,100,{width:600,height:400}),40);
 assert.equal(describeBubbleScale(b,{width:600}).status,'invalid');assert.equal(resolveBubbleRadii(b,{width:0,height:400}).status,'invalid');assert.equal(resolveBubbleRadii(b,{width:10001,height:400}).status,'invalid');
 for(const bad of ['-1%','101%','1px','1e1%','10 %','.5%',NaN,257])assert.equal(preparePointLayer(rows([1]),{id:'b',type:'bubble',maxRadius:bad}).status,'invalid');assert.equal(preparePointLayer(rows([1]),{id:'p',maxRadius:'10%'}).status,'invalid');
});
test('main viewport resize changes relative radii while camera zoom preserves them and originals',()=>{
 const b=layer([0,100],{minRadius:'1%',maxRadius:'10%'}),large=plan(b),small=plan(b,{width:300,height:200}),zoomed=ok(withMapCamera(large,{zoom:2,panX:0,panY:0}));assert.equal(getMapPoint(large,'b','p1').radius,40);assert.equal(getMapPoint(small,'b','p1').radius,20);assert.equal(getMapPoint(zoomed,'b','p1').radius,40);
 for(const f of [large,small,zoomed]){const d=ok(describeBubbleScale(b,{width:f.width,height:f.height}));assert.equal(d.ticks.at(-1).radius,getMapPoint(f,'b','p1').radius);}assert.deepEqual(b.points.map(p=>p.value),[0,100]);assert.deepEqual(b.points.map(p=>p.coordinate),[[0,0],[10,0]]);
});
test('streaming, random access and hit testing share resolved radii, including large symbols',()=>{
 const b=layer([100],{minRadius:'20%',maxRadius:'20%',strokeWidth:0}),f=plan(b),point=getMapPoint(f,'b','p0'),seen=[];assert.equal(point.radius,80);visitPointLayer(f.pointLayers[0],(...args)=>seen.push(args));assert.equal(seen[0][2],80);assert.equal(hitTestPoint(f,point.x+79,point.y,0).id,'p0');assert.equal(hitTestPoint(f,point.x+81,point.y,0),undefined);
});
test('insets resolve their own viewport radii without changing shared domains or measurements',()=>{
 const b=ok(preparePointLayer([{id:'main',coordinate:[0,0],value:100},{id:'island',coordinate:[48,0],value:100}],{id:'b',type:'bubble',minRadius:'10%',maxRadius:'10%'})),f=plan(b,{insets:[{id:'island-view',geoBounds:{west:40,east:55,south:-10,north:10},viewport:{x:2,y:60,width:30,height:30}}]}),inset=f.insets[0].frame;
 assert.equal(getMapPoint(f,'b','main','main').radius,40);close(getMapPoint(f,'b','island','island-view').radius,Math.min(inset.width,inset.height)*.1);assert.equal(getMapPoint(f,'b','island','main'),undefined);assert.equal(getMapPoint(f,'b','island','island-view').value,100);assert.deepEqual(b.sizeValueDomain,[100,100]);
});
test('cluster noise cache includes resolved viewport sizes even at the same projection scale',()=>{
 const b=layer([0,100],{minRadius:'1%',maxRadius:'10%',cluster:{enabled:true,minPoints:3,cellSize:8}}),transform={scale:10,offsetX:100,offsetY:100},a=planPointLayers([b],'equirectangular',transform,400,200)[0],before=a.points.map(p=>p.radius),c=planPointLayers([b],'equirectangular',transform,800,400)[0];assert.deepEqual(before,[2,20]);assert.deepEqual(c.points.map(p=>p.radius),[4,40]);assert.deepEqual(a.points.map(p=>p.radius),before);
});
test('mixed radius units diagnose invalid responsive sizes and do not mutate an earlier frame',()=>{
 const b=layer([0,100],{minRadius:'10%',maxRadius:30}),accepted=plan(b,{width:300,height:200});assert.equal(getMapPoint(accepted,'b','p0').radius,20);const rejected=planMap(empty,{width:800,height:600,pointLayers:[b]});assert.equal(rejected.diagnostic.code,'INVALID_RADIUS');assert.equal(getMapPoint(accepted,'b','p0').radius,20);assert.deepEqual(b.sizeDomain,[0,100]);assert.equal(b.minRadius,'10%');
});
test('patches retain explicit magnitude domains and recompute original source ranges atomically',()=>{
 const b=layer([-10,0,10],{negativePolicy:'absolute',sizeThreshold:5,sizeDomain:[0,20],minRadius:'1%',maxRadius:'5%'}),next=ok(patchPointLayer(b,[{id:'p0',value:-20}]));assert.equal(next.sizeDomain,b.sizeDomain);assert.deepEqual(next.sizeValueDomain,[-20,10]);assert.deepEqual(b.sizeValueDomain,[-10,10]);assert.equal(next.minRadius,'1%');assert.equal(next.sizeThreshold,5);assert.equal(next.sizeByAbsoluteValue,true);assert.equal(bubbleRadius(next,-20,{width:400,height:200}),10);
 const auto=layer([10,20],{sizeThreshold:10}),changed=ok(patchPointLayer(auto,[{id:'p1',value:40}]));assert.deepEqual(changed.sizeDomain,[0,30]);assert.deepEqual(changed.sizeValueDomain,[10,40]);assert.deepEqual(auto.sizeDomain,[0,10]);
});
test('all-below and constant sources produce finite references and no fabricated zero distance',()=>{
 const b=layer([-10,0],{negativePolicy:'absolute',sizeThreshold:10}),d=ok(describeBubbleScale(b));assert.deepEqual(b.sizeDomain,[10,20]);assert.deepEqual(d.ticks.map(t=>t.value),[-10,-5,0]);assert(d.ticks.every(t=>t.negative));assert.equal(d.ticks[0].radius,bubbleRadius(b,-10));
 const constant=layer([5,15],{negativePolicy:'absolute',sizeThreshold:10});assert.deepEqual(constant.sizeDomain,[5,5]);assert.deepEqual(ok(describeBubbleScale(constant)).ticks.map(t=>t.value),[15]);assert.equal(bubbleRadius(constant,5),bubbleRadius(constant,15));
});
test('finite extreme values either size safely or return a clear overflow diagnostic',()=>{
 const b=layer([-Number.MAX_VALUE,Number.MAX_VALUE],{negativePolicy:'absolute',sizeByAbsoluteValue:false,sizeBy:'radius'}),d=ok(describeBubbleScale(b));assert(d.ticks.every(t=>Number.isFinite(t.value)&&Number.isFinite(t.radius)));assert.deepEqual(d.ticks.map(t=>t.radius),[3,13.5,24]);
 assert.equal(preparePointLayer(rows([-Number.MAX_VALUE]),{id:'overflow',type:'bubble',negativePolicy:'absolute',sizeThreshold:Number.MAX_VALUE}).diagnostic.code,'BUBBLE_SIZE_OVERFLOW');
 for(const settings of [{sizeThreshold:NaN},{sizeThreshold:Infinity},{sizeByAbsoluteValue:1},{sizeDomain:[0,1,2]},{sizeDomain:[0,0]}])assert.equal(preparePointLayer(rows([10]),{id:'bad',type:'bubble',...settings}).status,'invalid');
});
test('public description and radius resolution reject layer/options/viewport accessors without executing them',()=>{
 const b=layer([0,100],{minRadius:'1%',maxRadius:'10%'});let read=false;
 const hostile={...b};Object.defineProperty(hostile,'minRadius',{enumerable:true,get(){read=true;return '1%';}});
 assert.equal(describeBubbleScale(hostile,{width:600,height:400}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert(!read);assert.equal(resolveBubbleRadii(hostile,{width:600,height:400}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert(!read);
 const options={height:400};Object.defineProperty(options,'width',{enumerable:true,get(){read=true;return 600;}});assert.equal(describeBubbleScale(b,options).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert(!read);assert.equal(resolveBubbleRadii(b,options).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert(!read);
});
test('percentage legend resize reuses immutable metadata without reading source points again',()=>{
 const b=layer([0,25,50,75,100],{minRadius:'1%',maxRadius:'10%'});let reads=0;
 const points=new Proxy(b.points,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))reads++;return Reflect.get(target,key,receiver);}}),owned=Object.freeze({...b,points});
 const first=ok(describeBubbleScale(owned,{width:600,height:400})),before=reads;assert(before>0);const second=ok(describeBubbleScale(owned,{width:300,height:200}));assert.equal(reads,before);assert.equal(first.maxRadius,40);assert.equal(second.maxRadius,20);assert.equal(second.sourceCount,5);
});
test('mutable structural original-value domains are never cached or frozen by description',()=>{
 const b=layer([0,100]),originalDomain=[0,100],structural=Object.freeze({...b,sizeValueDomain:originalDomain});const first=ok(describeBubbleScale(structural));originalDomain[1]=200;const second=ok(describeBubbleScale(structural));assert.deepEqual(first.valueDomain,[0,100]);assert.deepEqual(second.valueDomain,[0,200]);assert(!Object.isFrozen(originalDomain));assert.deepEqual(b.sizeValueDomain,[0,100]);
});
test('relative bubbles larger than the old pixel cap remain in culling margins, streaming and picking',()=>{
 const b=layer([100],{minRadius:'10%',maxRadius:'10%',strokeWidth:0}),initial=plan(b,{width:4000,height:4000}),f=ok(withMapCamera(initial,{zoom:1,panX:-2300,panY:0})),point=getMapPoint(f,'b','p0'),stream=[];
 assert.equal(point.radius,400);assert.equal(point.x,-300);assert.equal(f.pointLayers[0].drawCount,1);visitPointLayer(f.pointLayers[0],(...args)=>stream.push(args));assert.equal(stream[0][2],400);assert.equal(hitTestPoint(f,1,point.y,0).id,'p0');assert.equal(hitTestPoint(f,101,point.y,0),undefined);assert.equal(ok(describeBubbleScale(b,{width:4000,height:4000})).maxRadius,400);
});
