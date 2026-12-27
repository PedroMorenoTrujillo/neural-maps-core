import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePointLayer,prepareMap,planMap,patchPointLayer,describeBubbleScale,bubbleRadius} from '../dist/index.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const points=values=>values.map((value,index)=>({id:'p'+index,coordinate:[index,0],value}));
const layer=(values,options={})=>unwrap(preparePointLayer(points(values),{id:'bubbles',type:'bubble',...options}));
const map=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source:{title:'No source boundaries',url:'local:',license:'Test',version:'1',attribution:'Synthetic points'}}));

test('automatic reference values and size-by-area radii match the actual original glyphs',()=>{
 const source=layer([0,50,100,null],{minRadius:2,maxRadius:10}),description=unwrap(describeBubbleScale(source)),frame=unwrap(planMap(map,{width:400,height:200,pointLayers:[source]}));
 assert.deepEqual(description.domain,[0,100]);assert.deepEqual(description.ticks.map(t=>t.value),[0,50,100]);assert.deepEqual(description.ticks.map(t=>t.radius),[2,Math.sqrt(52),10]);
 for(const tick of description.ticks){const point=frame.pointLayers[0].points.find(point=>point.value===tick.value);assert.equal(point.radius,tick.radius);}
 assert.equal(description.sourceCount,4);assert.equal(description.representedCount,3);assert.equal(description.missingCount,1);assert.equal(description.zeroCount,1);assert(Object.isFrozen(description));assert(Object.isFrozen(description.domain));assert(Object.isFrozen(description.ticks));assert(Object.isFrozen(description.ticks[0]));assert.equal(source.points.length,4);
});
test('explicit domains and radius sizing clamp consistently while zero keeps the configured minimum',()=>{
 const source=layer([0,5,15,30],{sizeBy:'radius',sizeDomain:[10,20],minRadius:3,maxRadius:11}),description=unwrap(describeBubbleScale(source));assert.deepEqual(description.ticks.map(t=>t.radius),[3,7,11]);assert.equal(bubbleRadius(source,0),3);assert.equal(bubbleRadius(source,5),3);assert.equal(bubbleRadius(source,30),11);
 const patched=unwrap(patchPointLayer(source,[{id:'p1',value:1000}]));assert.deepEqual(unwrap(describeBubbleScale(patched)).domain,[10,20]);assert.equal(unwrap(describeBubbleScale(patched)).ticks.at(-1).radius,11);assert.deepEqual(source.points.map(point=>point.value),[0,5,15,30]);
});
test('constant, zero-only and empty sources do not invent a measurement domain',()=>{
 const fixed=unwrap(describeBubbleScale(layer([42,42],{minRadius:2,maxRadius:10})));assert.deepEqual(fixed.domain,[42,42]);assert.deepEqual(fixed.ticks.map(t=>t.value),[42]);assert.equal(fixed.ticks[0].radius,Math.sqrt(52));
 const zero=unwrap(describeBubbleScale(layer([0])));assert.deepEqual(zero.domain,[0,0]);assert.equal(zero.ticks[0].radius,3);
 for(const values of [[],[null,null]]){const d=unwrap(describeBubbleScale(layer(values)));assert.equal(d.domain,undefined);assert.deepEqual(d.ticks,[]);assert.equal(d.representedCount,0);assert.equal(d.sourceCount,values.length);}
 const reference=unwrap(describeBubbleScale(layer([],{sizeDomain:[0,100]})));assert.deepEqual(reference.ticks.map(t=>t.value),[0,50,100]);assert.equal(reference.sourceCount,0);
});
test('signed absolute values retain their sign and negative color without changing magnitude sizes',()=>{
 const source=layer([-100,-50,0,50,100,null],{negativePolicy:'absolute',negativeColor:'#ff0000',color:'#0000ff'}),description=unwrap(describeBubbleScale(source,{tickValues:[100,-100,0,-50,50]}));
 assert.deepEqual(description.domain,[0,100]);assert.deepEqual(description.ticks.map(t=>t.value),[-100,-50,0,50,100]);assert.equal(description.ticks[0].color,'#ff0000');assert.equal(description.ticks.at(-1).color,'#0000ff');assert.equal(description.ticks[0].radius,description.ticks.at(-1).radius);assert.equal(description.ticks[1].radius,description.ticks[3].radius);assert.equal(description.negativeCount,2);assert.equal(description.hiddenNegativeCount,0);assert.equal(description.representedCount,5);assert.equal(description.missingCount,1);assert.deepEqual(source.points.map(point=>point.value),[-100,-50,0,50,100,null]);
 const hidden=layer([-100,0,100,null],{negativePolicy:'hide'}),d=unwrap(describeBubbleScale(hidden));assert.equal(d.negativeCount,1);assert.equal(d.hiddenNegativeCount,1);assert.equal(d.representedCount,2);assert.equal(bubbleRadius(hidden,-100),0);assert.equal(describeBubbleScale(hidden,{tickValues:[-100]}).status,'invalid');
});
test('finite extreme and subnormal domains have finite monotonic references and exact endpoints',()=>{
 for(const values of [[0,Number.MAX_VALUE],[Number.MAX_VALUE/2,Number.MAX_VALUE],[Number.MIN_VALUE,Number.MIN_VALUE*4]]){
  const d=unwrap(describeBubbleScale(layer(values),{tickCount:10}));assert.equal(d.ticks[0].value,values[0]);assert.equal(d.ticks.at(-1).value,values[1]);assert(d.ticks.every(t=>Number.isFinite(t.value)&&Number.isFinite(t.radius)&&t.radius>=3&&t.radius<=24));for(let i=1;i<d.ticks.length;i++)assert(d.ticks[i].radius>=d.ticks[i-1].radius);
 }
 const d=unwrap(describeBubbleScale(layer([-Number.MAX_VALUE,Number.MAX_VALUE],{negativePolicy:'absolute'}),{tickValues:[-Number.MAX_VALUE,Number.MAX_VALUE]}));assert.equal(d.ticks[0].radius,d.ticks[1].radius);
});
test('count and explicit reference settings are bounded, sorted, copied and validated',()=>{
 const source=layer([0,100]),options={tickValues:[100,25,0],extra:{mutable:true}},before=unwrap(describeBubbleScale(source,options));options.tickValues[0]=50;assert.deepEqual(before.ticks.map(t=>t.value),[0,25,100]);assert(!Object.isFrozen(options));assert(!Object.isFrozen(options.tickValues));assert(!Object.isFrozen(options.extra));assert.deepEqual(unwrap(describeBubbleScale(source,{tickValues:[]})).ticks,[]);assert.deepEqual(unwrap(describeBubbleScale(source,{tickCount:1})).ticks.map(t=>t.value),[50]);
 for(const settings of [{tickCount:0},{tickCount:11},{tickCount:2.5},{tickValues:[0,0]},{tickValues:[101]},{tickValues:[-1]},{tickValues:[NaN]},{tickValues:Array.from({length:21},(_,i)=>i)}])assert.equal(describeBubbleScale(source,settings).status,'invalid');
 assert.equal(describeBubbleScale(unwrap(preparePointLayer(points([1]),{id:'plain'}))).status,'invalid');assert.equal(describeBubbleScale(null).status,'invalid');
 let called=false;const settings={};Object.defineProperty(settings,'tickValues',{enumerable:true,get(){called=true;return [0];}});assert.equal(describeBubbleScale(source,settings).status,'invalid');assert(!called);
});
test('default glyph style describes the layer while reporting source point overrides',()=>{
 const source=unwrap(preparePointLayer([{id:'original',coordinate:[0,0],value:10,color:'#123456',symbol:'diamond',rotation:30}],{id:'bubble-style',name:'Measurements',type:'bubble',symbol:'triangle',rotation:90,color:'#654321',stroke:'#abcdef',strokeWidth:2,opacity:.4})),d=unwrap(describeBubbleScale(source));assert.equal(d.symbol,'triangle');assert.equal(d.rotation,90);assert.equal(d.color,'#654321');assert.equal(d.stroke,'#abcdef');assert.equal(d.strokeWidth,2);assert.equal(d.opacity,.4);assert.equal(d.styledPointCount,1);assert.equal(d.layerId,'bubble-style');assert.equal(d.name,'Measurements');assert.equal(source.points[0].symbol,'diamond');
});
test('cached immutable sources and mutable structural inputs produce fresh correct descriptions',()=>{
 const source=layer([0,10]),copy={...source,points:source.points.map(point=>({...point})),sizeDomain:[0,10]};const before=unwrap(describeBubbleScale(copy));copy.points[1].value=null;copy.sizeDomain[1]=20;const after=unwrap(describeBubbleScale(copy));assert.deepEqual(before.domain,[0,10]);assert.deepEqual(after.domain,[0,20]);assert.equal(before.missingCount,0);assert.equal(after.missingCount,1);assert(!Object.isFrozen(copy));assert(!Object.isFrozen(copy.sizeDomain));assert(!Object.isFrozen(copy.points[0]));assert.deepEqual(unwrap(describeBubbleScale(source)).domain,[0,10]);
});
