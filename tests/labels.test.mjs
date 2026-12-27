import test from 'node:test';import assert from 'node:assert/strict';
import {layoutLabels,estimateLabelWidth} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
test('priority, deterministic alternatives, crop and multiline bounds share one collision index',()=>{
 const input=[{id:'low',text:'Low',anchor:{x:100,y:80},priority:0,distance:20,positions:['center','below']},{id:'high',text:'High\nSecond',anchor:{x:100,y:80},priority:2},{id:'outside',text:'Outside',anchor:{x:0,y:0}}],snapshot=JSON.stringify(input);
 const result=unwrap(layoutLabels(input,{width:200,height:160,measureText:(text,size)=>text.length*size,padding:2}));assert.deepEqual(result.labels.map(l=>l.id),['high','low']);assert.equal(result.labels[1].position,'below');assert.equal(result.labels[0].lines.length,2);assert(result.labels[1].bounds.top>=result.labels[0].bounds.bottom+2);assert.equal(result.rejectedCount,1);assert.equal(JSON.stringify(input),snapshot);assert.deepEqual(result,unwrap(layoutLabels(input,{width:200,height:160,measureText:(text,size)=>text.length*size,padding:2})));assert(Object.isFrozen(result.labels[0].bounds));
});
test('budget, explicit overlap/outside and Unicode measurements are independent of host globals',()=>{
 const input=Array.from({length:1000},(_,i)=>({id:String(i),text:'同',anchor:{x:50,y:50}}));const result=unwrap(layoutLabels(input,{width:100,height:100,maxLabels:12,allowOverlap:true}));assert.equal(result.labels.length,12);assert(result.limitReached);assert.equal(estimateLabelWidth('e\u0301',10),estimateLabelWidth('e',10));assert(estimateLabelWidth('地',10)>estimateLabelWidth('i',10));assert.equal(unwrap(layoutLabels([{id:'off',text:'Visible?',anchor:{x:0,y:0}}],{width:100,height:100,allowOutside:true})).labels.length,1);assert.equal(unwrap(layoutLabels(input,{width:100,height:100,maxLabels:0})).labels.length,0);
});
test('sparse and dense candidates never produce overlapping accepted boxes',()=>{
 const input=Array.from({length:5000},(_,i)=>({id:String(i),text:'Label '+i,anchor:{x:(i*73)%1000,y:(i*47)%600},priority:i%7,positions:['center','above','below']}));const result=unwrap(layoutLabels(input,{width:1000,height:600,maxLabels:500,padding:0}));assert(result.labels.length>100);for(let i=0;i<result.labels.length;i++)for(let j=0;j<i;j++){const a=result.labels[i].bounds,b=result.labels[j].bounds;assert(!(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top));}
});
test('invalid geometry, duplicate identities, budgets and failed host metrics produce diagnostics',()=>{
 const c={id:'one',text:'Text',anchor:{x:10,y:10}};for(const [candidates,options] of [[[c,c],{}],[[{...c,anchor:{x:Infinity,y:0}}],{}],[[{...c,offset:{x:1e300,y:0}}],{}],[[{...c,positions:['fake']}],{}],[[c],{maxLabels:-1}],[[c],{measureText:()=>NaN}],[[c],{measureText:()=>{throw Error('Host error');}}]])assert.equal(layoutLabels(candidates,{width:100,height:100,...options}).status,'invalid');
});
