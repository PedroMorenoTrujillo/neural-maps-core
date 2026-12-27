import test from 'node:test';import assert from 'node:assert/strict';
import {prepareSonificationComposition,prepareSonificationTimeline} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},score=(data,options)=>unwrap(prepareSonificationTimeline(data,options)),near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-8);

test('source identity, zero, null omission and semitone pitch spacing retain the original measurement sequence',()=>{
 const data=[{id:'zero',name:'Zero',value:0,pan:-1},{id:'mid',value:50},{id:'high',name:'High',value:100,pan:1},{id:'missing',name:'Missing',value:null}],timeline=score(data);
 assert.deepEqual(timeline.domain,[0,100]);assert.equal(timeline.sourceCount,4);assert.equal(timeline.omittedCount,1);assert.equal(timeline.sampled,false);assert.equal(timeline.durationMs,420);assert.deepEqual(timeline.events.map(e=>[e.id,e.name,e.value,e.sourceIndex,e.startMs,e.durationMs,e.pan]),[['zero','Zero',0,0,0,120,-1],['mid','mid',50,1,150,120,0],['high','High',100,2,300,120,1]]);assert.deepEqual(timeline.events.map(e=>e.frequency),[220,440,880]);assert(Object.isFrozen(timeline));assert(Object.isFrozen(timeline.events));assert(Object.isFrozen(timeline.events[0]));assert(Object.isFrozen(timeline.domain));
});
test('rest events keep null identities without invented tones; empty and omitted-only scores have zero duration',()=>{
 const data=[{id:'rest',value:null},{id:'note',value:5},{id:'last-rest',value:null}],timeline=score(data,{missing:'rest',noteDurationMs:100,gapMs:20});assert.equal(timeline.events.length,3);assert.equal(timeline.omittedCount,0);assert.equal(timeline.durationMs,340);assert.equal(timeline.events[0].frequency,undefined);assert.equal(timeline.events[2].frequency,undefined);assert.deepEqual(timeline.events.map(e=>e.startMs),[0,120,240]);assert.deepEqual(timeline.domain,[5,5]);assert.equal(timeline.events[1].frequency,440);assert.deepEqual(JSON.parse(JSON.stringify(timeline)).events[0],{id:'rest',name:'rest',value:null,sourceIndex:0,startMs:0,durationMs:100,pan:0});
 assert.deepEqual(score([]),{events:[],sourceCount:0,omittedCount:0,sampled:false,domain:undefined,durationMs:0});const omitted=score([{id:'a',value:null},{id:'b',value:null}]);assert.equal(omitted.durationMs,0);assert.equal(omitted.omittedCount,2);assert.equal(omitted.domain,undefined);const rests=score([{id:'a',value:null},{id:'b',value:null}],{missing:'rest'});assert.equal(rests.domain,undefined);assert(rests.events.every(e=>e.frequency===undefined));assert.equal(score([],{domain:[0,1],maxDurationMs:0}).durationMs,0);
});
test('ascending and descending ordering are stable, retain source indices and place rests last',()=>{
 const data=[{id:'a',value:3},{id:'b',value:null},{id:'c',value:1},{id:'d',value:3},{id:'e',value:null},{id:'f',value:2}],ascending=score(data,{order:'ascending',missing:'rest'}),descending=score(data,{order:'descending',missing:'rest'});assert.deepEqual(ascending.events.map(e=>e.id),['c','f','a','d','b','e']);assert.deepEqual(descending.events.map(e=>e.id),['a','d','f','c','b','e']);assert.deepEqual(ascending.events.map(e=>e.sourceIndex),[2,5,0,3,1,4]);assert.deepEqual(data.map(e=>e.id),['a','b','c','d','e','f']);
});
test('explicit uniform sampling preserves sequence endpoints and source identities without silent truncation',()=>{
 const data=Array.from({length:11},(_,i)=>({id:'id-'+i,name:'Original '+i,value:i,pan:i/10*2-1}));assert.equal(prepareSonificationTimeline(data,{maxNotes:4}).diagnostic.code,'SONIFICATION_NOTE_BUDGET');const uniform=score(data,{maxNotes:4,sampling:'uniform'});assert.deepEqual(uniform.events.map(e=>e.sourceIndex),[0,3,7,10]);assert.deepEqual(uniform.events.map(e=>e.id),['id-0','id-3','id-7','id-10']);assert.deepEqual(uniform.events.map(e=>e.value),[0,3,7,10]);assert.equal(uniform.sampled,true);assert.equal(uniform.omittedCount,7);assert.deepEqual(uniform.domain,[0,10]);assert.deepEqual(score(data,{maxNotes:1,sampling:'uniform'}).events.map(e=>e.id),['id-0']);const descending=score(data,{order:'descending',maxNotes:4,sampling:'uniform'});assert.deepEqual(descending.events.map(e=>e.sourceIndex),[10,7,3,0]);assert.equal(score(data,{maxNotes:11,sampling:'uniform'}).sampled,false);
 const skipped=score([{id:'null',value:null},...data],{maxNotes:2,sampling:'uniform'});assert.deepEqual(skipped.events.map(e=>e.sourceIndex),[1,11]);assert.equal(skipped.omittedCount,10);
});
test('automatic constant domains, logarithmic values and explicit domain clamps map to bounded log-frequency pitches',()=>{
 assert.equal(score([{id:'zero',value:0}]).events[0].frequency,440);assert.deepEqual(score([{id:'zero',value:0}]).domain,[0,0]);const logarithmic=score([{id:'low',value:1},{id:'mid',value:100},{id:'high',value:10000}],{scale:'logarithmic'});assert.deepEqual(logarithmic.events.map(e=>e.frequency),[220,440,880]);const custom=score([{id:'lo',value:-20},{id:'hi',value:20}],{domain:[-1,1],minFrequency:20,maxFrequency:20000});assert.deepEqual(custom.events.map(e=>e.value),[-20,20]);assert.deepEqual(custom.events.map(e=>e.frequency),[20,20000]);
 const extremes=score([{id:'lo',value:-Number.MAX_VALUE},{id:'mid',value:0},{id:'hi',value:Number.MAX_VALUE}]);assert.deepEqual(extremes.events.map(e=>e.frequency),[220,440,880]);const logExtremes=score([{id:'lo',value:1e-300},{id:'mid',value:1},{id:'hi',value:1e300}],{scale:'logarithmic'});near(logExtremes.events[1].frequency,440);assert(logExtremes.events.every(e=>Number.isFinite(e.frequency)));assert.equal(score([{id:'subnormal',value:Number.MIN_VALUE}],{scale:'logarithmic'}).events[0].frequency,440);
});
test('duration budgets do not silently truncate notes, and no final gap is added',()=>{
 const data=[{id:'a',value:0},{id:'b',value:1}];assert.equal(score(data,{noteDurationMs:10,gapMs:0,maxDurationMs:20}).durationMs,20);assert.equal(score([data[0]],{noteDurationMs:10,gapMs:10000,maxDurationMs:10}).durationMs,10);assert.equal(prepareSonificationTimeline(data,{noteDurationMs:10,gapMs:1,maxDurationMs:20}).diagnostic.code,'SONIFICATION_DURATION_BUDGET');assert.equal(prepareSonificationTimeline(data,{sampling:'uniform',maxNotes:1,noteDurationMs:100,maxDurationMs:99}).diagnostic.code,'SONIFICATION_DURATION_BUDGET');assert.equal(prepareSonificationTimeline(data,{maxDurationMs:0}).status,'invalid');const fractional=score(data,{noteDurationMs:10.1,gapMs:.2});assert.equal(fractional.durationMs,fractional.events.at(-1).startMs+fractional.events.at(-1).durationMs);
});
test('preparation never freezes caller objects or retains extra metadata by reference',()=>{
 const data=[{id:'original',name:'Original name',value:5,pan:.5,extra:{mutable:true}}],options={domain:[0,10]},timeline=score(data,options);assert(!Object.isFrozen(data));assert(!Object.isFrozen(data[0]));assert(!Object.isFrozen(data[0].extra));assert(!Object.isFrozen(options));assert(!Object.isFrozen(options.domain));data[0].value=9;data[0].name='Changed';options.domain[0]=-10;assert.equal(timeline.events[0].name,'Original name');assert.equal(timeline.events[0].value,5);assert.equal('extra' in timeline.events[0],false);assert.deepEqual(timeline.domain,[0,10]);
});
test('invalid identities, values, logarithms, options and accessor inputs produce diagnostics',()=>{
 const data=[{id:'a',value:1}],badOptions=[{scale:'other'},{order:'other'},{missing:'other'},{sampling:'other'},{domain:[1,1]},{domain:[1,Infinity]},{domain:[1]},{scale:'logarithmic',domain:[0,10]},{minFrequency:19},{maxFrequency:20001},{minFrequency:880,maxFrequency:220},{noteDurationMs:9},{gapMs:-1},{maxNotes:0},{maxNotes:1.5},{maxNotes:10001},{maxDurationMs:-1},{maxDurationMs:600001}];for(const options of badOptions)assert.equal(prepareSonificationTimeline(data,options).status,'invalid');
 for(const rows of [[{id:'a',value:1},{id:'a',value:2}],[{id:'',value:1}],[{id:'a',value:NaN}],[{id:'a'}],[{id:'a',value:1,pan:2}],[{id:'a',name:'',value:1}]])assert.equal(prepareSonificationTimeline(rows).status,'invalid');assert.equal(prepareSonificationTimeline([{id:'zero',value:0}],{scale:'logarithmic'}).status,'invalid');assert.equal(prepareSonificationTimeline([{id:'negative',value:-1}],{scale:'logarithmic'}).status,'invalid');
 let invoked=false;const accessor={id:'a'};Object.defineProperty(accessor,'value',{enumerable:true,get(){invoked=true;return 1;}});assert.equal(prepareSonificationTimeline([accessor]).status,'invalid');assert(!invoked);
});
test('failed note budgets validate counts before copying or sorting every source record',()=>{
 const data=Array.from({length:20000},(_,i)=>({id:'id-'+i,value:i})),map=Array.prototype.map,sort=Array.prototype.sort;let result;
 try{Array.prototype.map=function(fn,thisArg){if(this===data)throw Error('Copied all source records before rejecting budget.');return map.call(this,fn,thisArg);};Array.prototype.sort=function(fn){if(this.length>2)throw Error('Sorted source indices before rejecting budget.');return sort.call(this,fn);};result=prepareSonificationTimeline(data,{order:'descending',maxNotes:2});}finally{Array.prototype.map=map;Array.prototype.sort=sort;}
 assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'SONIFICATION_NOTE_BUDGET');
});

test('mapped pitch, ordering, duration, gain and instruments preserve separate original values',()=>{
 const harmonics=[.6,0,.3],instrument={harmonics,releaseMs:20,midiProgram:11};
 const data=[
  {id:'recorded',value:9,pitchValue:null,orderValue:3,durationMs:40},
  {id:'secondary',value:null,pitchValue:80,orderValue:-2,pan:-1,durationMs:120,volume:.4,instrument,speech:'Original secondary measurement'},
  {id:'direct',value:0,orderValue:1,durationMs:60,instrument:{waveform:'triangle'}}
 ];
 const options={instrument:{waveform:'sawtooth',attackMs:8},order:'ascending',missing:'rest',gapMs:10};
 const timeline=score(data,options);
 assert.deepEqual(timeline.domain,[0,80]);assert.equal(timeline.durationMs,240);
 assert.deepEqual(timeline.events.map(e=>[e.id,e.sourceIndex,e.value,e.pitchValue,e.startMs,e.durationMs,e.frequency]),
  [['secondary',1,null,80,0,120,880],['direct',2,0,undefined,130,60,220],['recorded',0,9,null,200,40,undefined]]);
 assert.equal(timeline.events[0].volume,.4);assert.equal(timeline.events[0].pan,-1);assert.equal(timeline.events[0].speech,data[1].speech);
 assert.deepEqual(timeline.events.map(e=>e.instrument),[{harmonics:[.6,0,.3],attackMs:8,releaseMs:20,midiProgram:11},{attackMs:8,waveform:'triangle'},{attackMs:8,waveform:'sawtooth'}]);
 harmonics[0]=1;instrument.releaseMs=0;
 assert(Object.isFrozen(timeline.events[0].instrument.harmonics));assert.equal(timeline.events[0].instrument.harmonics[0],.6);assert.equal(timeline.events[0].instrument.releaseMs,20);
 assert.equal(prepareSonificationTimeline(data,options).diagnostic.code,'INVALID_SONIFICATION_INSTRUMENT');
});

test('mapped channels retain source and time budgets with sampling and reject invalid overrides',()=>{
 const input=[{id:'a',value:0,durationMs:10},{id:'b',value:1,durationMs:500},{id:'c',value:2,durationMs:10}];
 assert.equal(prepareSonificationTimeline(input,{maxDurationMs:50}).diagnostic.code,'SONIFICATION_DURATION_BUDGET');
 const sampled=score(input,{maxDurationMs:50,maxNotes:2,sampling:'uniform'});
 assert.deepEqual(sampled.events.map(e=>[e.id,e.startMs]),[['a',0],['c',40]]);assert.equal(sampled.durationMs,50);
 const rests=score([{id:'a',value:0,pitchValue:null},{id:'b',value:null,pitchValue:1}],{missing:'skip'});
 assert.deepEqual(rests.events.map(e=>[e.id,e.value,e.frequency]),[['b',null,440]]);
 const inherited=score([{id:'wave',value:0,instrument:{waveform:'square'}}],{instrument:{harmonics:[.5],attackMs:10}});
 assert.deepEqual(inherited.events[0].instrument,{waveform:'square',attackMs:10});
 for(const override of [{volume:-.1},{orderValue:Infinity},{pitchValue:NaN},{durationMs:10001},{speech:' '},{speech:'a'.repeat(4097)},{instrument:{attackMs:-1}},{instrument:{midiProgram:.5}},{instrument:{waveform:'sine',harmonics:[1]}},{instrument:{harmonics:[0]}},{instrument:{harmonics:[-.6,.5]}},{instrument:{harmonics:Array(33).fill(.01)}}]){
  assert.equal(prepareSonificationTimeline([{id:'bad',value:1,...override}]).status,'invalid');
 }
});

test('composed scores schedule isolated original tracks and normalize simultaneous gains',()=>{
 const west=score([{id:'shared',value:1,durationMs:40,speech:'Western source'}]);
 const east=score([{id:'shared',value:2,durationMs:80,speech:'Eastern source'}]);
 const tracks=[{id:'regions',timeline:west,volume:.8},{id:'cities',timeline:east,volume:.4},{id:'context',timeline:east,tone:false}];
 const sequential=unwrap(prepareSonificationComposition(tracks,{gapMs:20}));
 assert.deepEqual(sequential.tracks.map(t=>[t.id,t.offsetMs,t.gain]),[['regions',0,.8],['cities',60,.4],['context',160,0]]);
 assert.deepEqual(sequential.events.map(e=>[e.trackId,e.id,e.startMs,e.speech]),[['regions','shared',0,'Western source'],['cities','shared',60,'Eastern source'],['context','shared',160,'Eastern source']]);
 assert.equal(sequential.durationMs,240);assert.equal(sequential.sourceCount,3);
 const parallel=unwrap(prepareSonificationComposition(tracks,{order:'simultaneous'}));
 assert.equal(parallel.durationMs,80);assert.deepEqual(parallel.events.map(e=>e.startMs),[0,0,0]);
 near(parallel.tracks[0].gain,2/3);near(parallel.tracks[1].gain,1/3);assert.equal(parallel.tracks[2].gain,0);
 assert(Object.isFrozen(parallel.tracks));assert(Object.isFrozen(parallel.tracks[0].timeline.events[0]));
 assert.equal(prepareSonificationComposition(tracks,{maxNotes:2}).diagnostic.code,'SONIFICATION_NOTE_BUDGET');
 assert.equal(prepareSonificationComposition(tracks,{gapMs:20,maxDurationMs:239}).diagnostic.code,'SONIFICATION_DURATION_BUDGET');
 assert.equal(prepareSonificationComposition(tracks,{order:'simultaneous',gapMs:20}).status,'invalid');
 assert.equal(prepareSonificationComposition([tracks[0],tracks[0]]).diagnostic.code,'DUPLICATE_SONIFICATION_TRACK');
 assert.equal(prepareSonificationComposition([tracks[0]]).status,'invalid');
 assert.equal(prepareSonificationComposition(Array.from({length:9},(_,i)=>({...tracks[0],id:String(i)}))).status,'invalid');
 const mutable={...west,events:west.events.map(event=>({...event}))};
 const independent=unwrap(prepareSonificationComposition([{id:'a',timeline:mutable},tracks[1]]));
 mutable.events[0].name='Changed';assert.equal(independent.events[0].name,'shared');
 assert(!Object.isFrozen(mutable.events[0]));
 assert.equal(prepareSonificationComposition([{id:'a',timeline:{...west,events:[{...west.events[0],startMs:100}]}},tracks[1]]).diagnostic.code,'INVALID_SONIFICATION_TRACK_TIMING');
});

test('sonification accepts map rows with lazy geometry while validating every field it consumes', () => {
 let reads=0;
 const row={id:'region',value:1,get polygons(){reads++;throw Error('Geometry is lazy');}};
 assert.equal(score([row]).events[0].id,'region');
 const changed={id:'other',value:2,get pan(){reads++;return 0;}};
 assert.equal(prepareSonificationTimeline([changed]).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');
 assert.equal(reads,0);
});
