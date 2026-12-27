import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveClusterOverlap} from '../dist/cluster-overlap.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
function verify(input,layout,gap,maximum){for(let index=0;index<input.length;index++){const circle=input[index],offset=layout.offsets[index];if(circle.count===1)assert.equal(offset,undefined);if(offset)assert(Math.hypot(offset.x,offset.y)<=maximum);if(circle.count===1||circle.radius<=0)continue;const x=circle.x+(offset?.x??0),y=circle.y+(offset?.y??0);for(let other=0;other<input.length;other++){if(other===index||input[other].radius<=0)continue;const point=input[other],move=layout.offsets[other];assert(Math.hypot(x-point.x-(move?.x??0),y-point.y-(move?.y??0))>=circle.radius+point.radius+gap-1e-9);}}}
test('only derived clusters move; original obstacles and caller inputs remain unchanged',()=>{
  const input=[{x:0,y:0,radius:8,count:1},{x:0,y:0,radius:8,count:1},{x:0,y:0,radius:14,count:3},{x:2,y:0,radius:14,count:4},{x:10,y:0,radius:0,count:8}],snapshot=JSON.stringify(input),layout=ok(resolveClusterOverlap(input));verify(input,layout,2,128);assert.equal(JSON.stringify(input),snapshot);assert(!Object.isFrozen(input));assert(!Object.isFrozen(input[0]));assert(Object.isFrozen(layout.offsets));assert(layout.offsets.filter(Boolean).every(Object.isFrozen));assert.equal(layout.offsets[4],undefined);assert(layout.moved>=2);assert.deepEqual(ok(resolveClusterOverlap(input)),layout);
});
test('sparse 100k originals use bounded local hashing with no quadratic candidate scan',()=>{
  const input=Array.from({length:100000},(_,index)=>({x:index%1000*100,y:Math.floor(index/1000)*100,radius:4,count:index%2?2:1})),layout=ok(resolveClusterOverlap(input));assert.equal(layout.moved,0);assert(layout.work<1000000);assert(layout.comparisons<1000000);verify(input.slice(0,50),{offsets:layout.offsets.slice(0,50)},2,128);
});
test('fixed/fixed overlap is retained, while unsolved or exhausted layout returns no partial offsets',()=>{
  const fixed=[{x:0,y:0,radius:20,count:1},{x:0,y:0,radius:20,count:1}];assert.equal(ok(resolveClusterOverlap(fixed)).moved,0);const blocked=[...fixed,{x:0,y:0,radius:20,count:2}],result=resolveClusterOverlap(blocked,{maxDisplacement:0});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'CLUSTER_OVERLAP_UNRESOLVED');assert(!Object.hasOwn(result,'value'));const limited=resolveClusterOverlap(blocked,{maxWork:3});assert.equal(limited.diagnostic.code,'CLUSTER_OVERLAP_WORK_LIMIT');
});
test('kernel budgets and descriptor guards reject invalid inputs without invoking getters',()=>{
  for(const options of [{gap:-1},{maxDisplacement:2049},{iterations:1.5},{iterations:65},{maxWork:64000001}])assert.equal(resolveClusterOverlap([] ,options).status,'invalid');let reads=0;const circle={y:0,radius:4,count:2};Object.defineProperty(circle,'x',{enumerable:true,get(){reads++;return 0;}});assert.equal(resolveClusterOverlap([circle]).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(reads,0);
});
