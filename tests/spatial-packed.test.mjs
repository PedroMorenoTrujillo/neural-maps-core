import test from 'node:test';import assert from 'node:assert/strict';
import {spatialIndex} from '../dist/spatial.js';
const touches=(a,b)=>a.left<=b.right&&a.right>=b.left&&a.top<=b.bottom&&a.bottom>=b.top;

test('static STR queries preserve sparse original indices across leaf and branch boundaries',()=>{
 for(const length of [0,1,16,17,255,256,257,4097,100000]){const boxes=Array.from({length},(_,i)=>i%13===0?undefined:{left:(i*71)%1009,top:(i*37)%503,right:(i*71)%1009+i%7,bottom:(i*37)%503+i%5}),index=spatialIndex(boxes);for(let sample=0;sample<12;sample++){const q={left:sample*83,top:sample*39,right:sample*83+91,bottom:sample*39+57},expected=boxes.flatMap((box,id)=>box&&touches(box,q)?[id]:[]);assert.deepEqual(index.query(q).sort((a,b)=>a-b),expected);assert.equal(index.findTop(q,id=>id%3===0),expected.filter(id=>id%3===0).at(-1));}}
 assert.deepEqual(spatialIndex(new Array(100)).query({left:-1,top:-1,right:1,bottom:1}),[]);
});

test('numeric index storage retains double precision, inclusive boundaries and source snapshots',()=>{
 const x=2**30,step=2**-20,boxes=Array.from({length:4097},(_,i)=>({left:x+i*step,top:-x-i*step,right:x+i*step,bottom:-x-i*step})),index=spatialIndex(boxes),position=boxes[2048],query={...position};assert.deepEqual(index.query(query),[2048]);assert.equal(index.findTop(query,()=>true),2048);position.left=position.right=0;position.top=position.bottom=0;boxes[2048]=undefined;assert.deepEqual(index.query(query),[2048]);const found=index.query(query);found[0]=-1;assert.deepEqual(index.query(query),[2048]);assert.equal(index.findTop({left:x,top:-x-4096*step,right:x+4096*step,bottom:-x},()=>true),4096);
});

test('dense coincident points retain topmost pruning and callback cancellation without corrupting the index',()=>{
 const count=100000,box={left:0,top:0,right:0,bottom:0},index=spatialIndex(Array.from({length:count},()=>box));let visits=0,predicates=0;assert.equal(index.findTop(box,()=>{predicates++;return true;},()=>visits++),count-1);assert(visits<1000);assert(predicates<100);assert.equal(index.findTop(box,id=>id===123),123);assert.equal(index.findTop(box,()=>false),undefined);assert.throws(()=>index.query(box,()=>{throw Error('stop-query');}),/stop-query/);assert.throws(()=>index.findTop(box,()=>true,()=>{throw Error('stop-pick');}),/stop-pick/);assert.equal(index.findTop(box,()=>true),count-1);assert.equal(index.query(box).length,count);
});
