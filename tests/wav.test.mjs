import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSonificationComposition,prepareSonificationTimeline} from '../dist/index.js';
import {exportSonificationWav} from '../dist/wav.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const score=(rows=[{id:'zero',value:0}],options={})=>unwrap(prepareSonificationTimeline(rows,{domain:[0,1],minFrequency:1000,maxFrequency:2000,noteDurationMs:10,gapMs:0,...options}));
function parse(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),string=(offset,n)=>String.fromCharCode(...bytes.subarray(offset,offset+n));
  assert.equal(string(0,4),'RIFF');assert.equal(view.getUint32(4,true),bytes.length-8);assert.equal(string(8,4),'WAVE');assert.equal(string(12,4),'fmt ');assert.equal(view.getUint32(16,true),16);assert.equal(view.getUint16(20,true),1);assert.equal(string(36,4),'data');const channels=view.getUint16(22,true),sampleRate=view.getUint32(24,true),block=view.getUint16(32,true),dataBytes=view.getUint32(40,true);assert.equal(view.getUint16(34,true),16);assert.equal(block,channels*2);assert.equal(view.getUint32(28,true),sampleRate*block);assert.equal(dataBytes,bytes.length-44);assert.equal(dataBytes%block,0);
  return {channels,sampleRate,frames:dataBytes/block,at(frame,channel=0){assert(frame>=0&&frame<dataBytes/block);assert(channel>=0&&channel<channels);return view.getInt16(44+frame*block+channel*2,true);},all(channel=0){return Array.from({length:dataBytes/block},(_,frame)=>view.getInt16(44+frame*block+channel*2,true));}};
}

test('RIFF PCM16LE headers, byte sizes and default score duration are portable and exact',()=>{
  const timeline=score(),bytes=unwrap(exportSonificationWav(timeline)),wave=parse(bytes);assert(bytes instanceof Uint8Array);assert.equal(wave.channels,2);assert.equal(wave.sampleRate,44100);assert.equal(wave.frames,441);assert.equal(bytes.length,44+441*4);assert(wave.all().some(value=>value!==0));assert.equal(wave.at(0),0);assert.equal(wave.at(440),0);
  const empty=parse(unwrap(exportSonificationWav(score([]))));assert.equal(empty.frames,0);assert.equal(unwrap(exportSonificationWav(score([]),{maxBytes:44})).length,44);
  const mono=parse(unwrap(exportSonificationWav(timeline,{sampleRate:96000,channels:1})));assert.equal(mono.channels,1);assert.equal(mono.sampleRate,96000);assert.equal(mono.frames,960);
});

test('analytic sine, square, sawtooth and triangle waveforms have deterministic signed sample phases',()=>{
  const timeline=score(),expected={sine:[0,23170,32767,23170,0,-23170,-32768,-23170],square:[32767,32767,32767,32767,-32768,-32768,-32768,-32768],sawtooth:[-32768,-24576,-16384,-8192,0,8192,16384,24575],triangle:[0,16384,32767,16384,0,-16384,-32768,-16384]};
  for(const [waveform,values] of Object.entries(expected)){const wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,volume:1,fadeMs:0,waveform})));assert.deepEqual(wave.all().slice(0,8),values,waveform);assert.deepEqual(wave.all().slice(8,16),values,waveform+' repeats without phase drift');}
});

test('equal-power stereo panning sends endpoint notes exclusively to their original side',()=>{
  const timeline=score([{id:'left',value:0,pan:-1},{id:'right',value:0,pan:1},{id:'center',value:0,pan:0}]),wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,volume:1,waveform:'square',fadeMs:0})));assert.equal(wave.frames,240);
  assert.equal(wave.at(0,0),32767);assert.equal(wave.at(0,1),0);assert(wave.all(1).slice(0,80).every(value=>value===0));assert(wave.all(0).slice(80,160).every(value=>value===0));assert.equal(wave.at(80,1),32767);assert.equal(wave.at(160,0),23170);assert.equal(wave.at(160,1),23170);
  const angled=score([{id:'panned',value:0,pan:.5}]),panned=parse(unwrap(exportSonificationWav(angled,{sampleRate:8000,volume:1,waveform:'square',fadeMs:0}))),left=panned.at(0,0)/32767,right=panned.at(0,1)/32767;assert(Math.abs(left*left+right*right-1)<.0001);assert(right>left);
});

test('mono has no stereo pan and volume zero still preserves complete timing and validation',()=>{
  const left=score([{id:'same',value:0,pan:-1}]),right=score([{id:'same',value:0,pan:1}]),options={sampleRate:8000,channels:1,fadeMs:0};assert.deepEqual(unwrap(exportSonificationWav(left,options)),unwrap(exportSonificationWav(right,options)));
  const silence=parse(unwrap(exportSonificationWav(left,{volume:0})));assert.equal(silence.frames,441);assert(silence.all(0).every(value=>value===0));assert(silence.all(1).every(value=>value===0));assert.equal(exportSonificationWav({...left,events:[{...left.events[0],frequency:8000}]},{volume:0,sampleRate:8000}).diagnostic.code,'WAV_NYQUIST_LIMIT');
});

test('rests, gaps, delayed starts and trailing silence retain their exact quantized positions',()=>{
  const timeline=score([{id:'rest',value:null},{id:'zero',value:0},{id:'final-rest',value:null}],{missing:'rest',gapMs:10}),wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,waveform:'square',fadeMs:0,volume:1})));assert.equal(timeline.durationMs,50);assert.equal(wave.frames,400);assert(wave.all().slice(0,160).every(value=>value===0));assert.equal(wave.at(160),32767);assert(wave.all().slice(160,240).some(value=>value!==0));assert(wave.all().slice(240).every(value=>value===0));
  const delayed={...score(),durationMs:30,events:score().events.map(event=>({...event,startMs:10}))},delayedWave=parse(unwrap(exportSonificationWav(delayed,{sampleRate:8000,channels:1,waveform:'square',fadeMs:0})));assert.equal(delayedWave.frames,240);assert(delayedWave.all().slice(0,80).every(value=>value===0));assert(delayedWave.all().slice(160).every(value=>value===0));
  const onlyRests=parse(unwrap(exportSonificationWav(score([{id:'a',value:null},{id:'b',value:null}],{missing:'rest',gapMs:10}),{sampleRate:8000})));assert.equal(onlyRests.frames,240);assert(onlyRests.all(0).every(value=>value===0));assert(onlyRests.all(1).every(value=>value===0));
});

test('fades are symmetric, reach zero endpoints and shrink explicitly for short notes',()=>{
  const timeline=score(),wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,volume:1,waveform:'square',fadeMs:2})));assert.equal(wave.at(0),0);assert.equal(wave.at(79),0);assert.equal(wave.at(8),16384);assert.equal(wave.at(16),32767);assert(Math.abs(wave.at(78))<3000);
  const short=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,volume:1,waveform:'square',fadeMs:1000})));assert.equal(short.at(0),0);assert.equal(short.at(79),0);assert(Math.max(...short.all().map(Math.abs))>30000);assert(short.all().every(value=>value>=-32768&&value<=32767));
});

test('all amplitudes remain in PCM16 range with deterministic positive and negative saturation endpoints',()=>{
  const timeline=score();for(const waveform of ['sine','square','sawtooth','triangle']){const wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,volume:1,waveform,fadeMs:0}))),samples=wave.all();assert(samples.every(value=>value>=-32768&&value<=32767));if(waveform==='sine'||waveform==='square'||waveform==='triangle'){assert(samples.includes(-32768));assert(samples.includes(32767));}}
  const quieter=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,channels:1,fadeMs:0,volume:.5,waveform:'square'})));assert.equal(quieter.at(0),16384);assert.equal(quieter.at(4),-16384);
});

test('fundamental Nyquist violations return diagnostics without changing pitch or allocating PCM',()=>{
  const original=score(),withFrequency=frequency=>({...original,events:[{...original.events[0],frequency}]});for(const frequency of [4000,4000.01,8000,20000])assert.equal(exportSonificationWav(withFrequency(frequency),{sampleRate:8000}).diagnostic.code,'WAV_NYQUIST_LIMIT');assert.equal(exportSonificationWav(withFrequency(3999.9),{sampleRate:8000}).status,'ok');
  for(const frequency of [0,-1,NaN,Infinity,undefined])assert.equal(exportSonificationWav(withFrequency(frequency)).status,'invalid');assert.equal(original.events[0].frequency,1000);
});

test('output and source metadata remain independent across repeated export calls',()=>{
  const prepared=score(),timeline={...prepared,events:prepared.events.map(event=>({...event,extra:{editable:true}})),extra:{editable:true}},options={sampleRate:8000,channels:1},before=JSON.stringify(timeline),first=unwrap(exportSonificationWav(timeline,options)),second=unwrap(exportSonificationWav(timeline,options));assert.equal(JSON.stringify(timeline),before);assert(!Object.isFrozen(timeline));assert(!Object.isFrozen(timeline.events[0].extra));assert(!Object.isFrozen(options));assert.notStrictEqual(first.buffer,second.buffer);assert.deepEqual(first,second);first[0]=0;assert.equal(second[0],82);assert.equal(timeline.events[0].value,0);
});

test('budgets and all invalid scores are rejected before allocating a PCM buffer',()=>{
  const original=score(),Native=globalThis.Uint8Array;let allocations=0,result;globalThis.Uint8Array=class extends Native{constructor(...args){allocations++;super(...args);}};try{result=exportSonificationWav({...original,durationMs:600000},{sampleRate:96000});}finally{globalThis.Uint8Array=Native;}assert.equal(result.diagnostic.code,'WAV_BYTE_BUDGET');assert.equal(allocations,0);
  const exact=44+80*2;assert.equal(unwrap(exportSonificationWav(original,{sampleRate:8000,channels:1,maxBytes:exact})).length,exact);assert.equal(exportSonificationWav(original,{sampleRate:8000,channels:1,maxBytes:exact-1}).diagnostic.code,'WAV_BYTE_BUDGET');assert.equal(exportSonificationWav(original,{maxBytes:64*1024*1024+1}).diagnostic.code,'INVALID_WAV_OPTION');
  const invalid={...original,events:[{...original.events[0],frequency:Infinity}]};allocations=0;globalThis.Uint8Array=class extends Native{constructor(...args){allocations++;super(...args);}};try{result=exportSonificationWav(invalid);}finally{globalThis.Uint8Array=Native;}assert.equal(result.status,'invalid');assert.equal(allocations,0);
});

test('invalid options and structural timeline corruption are diagnosed consistently',()=>{
  const original=score([{id:'a',value:0},{id:'b',value:1}]),badOptions=[{sampleRate:7999},{sampleRate:96001},{sampleRate:8000.5},{sampleRate:Infinity},{volume:-.1},{volume:1.1},{volume:NaN},{channels:0},{channels:3},{channels:1.5},{maxBytes:43},{maxBytes:44.5},{fadeMs:-1},{fadeMs:10001},{waveform:'noise'},{unknown:true},null];for(const options of badOptions)assert.equal(exportSonificationWav(original,options).status,'invalid');
  const bad=[{...original,durationMs:1},{...original,durationMs:Infinity},{...original,durationMs:-1},{...original,sourceCount:1},{...original,sourceCount:1.5},{...original,omittedCount:99},{...original,sampled:'yes'},{...original,domain:[1,0]},{...original,domain:[0,Infinity]},{...original,events:[original.events[1],original.events[0]]},{...original,events:[original.events[0],{...original.events[1],startMs:5}]},{...original,events:[original.events[0],{...original.events[1],id:'a'}]},{...original,events:[original.events[0],{...original.events[1],sourceIndex:0}]},{...original,events:[{...original.events[0],sourceIndex:-1},original.events[1]]},{...original,events:[{...original.events[0],durationMs:0},original.events[1]]},{...original,events:[{...original.events[0],value:null},original.events[1]]},{...original,events:[{...original.events[0],value:undefined},original.events[1]]},{...original,events:[{...original.events[0],pan:2},original.events[1]]},{...original,events:[{...original.events[0],name:''},original.events[1]]}];for(const timeline of bad)assert.equal(exportSonificationWav(timeline).status,'invalid');
});

test('sample quantization never turns a zero-length note or floating overlap into rendered audio',()=>{
  const original=score([{id:'a',value:0},{id:'b',value:1}]),tiny={...original,events:[{...original.events[0],durationMs:.001},original.events[1]]};assert.equal(exportSonificationWav(tiny,{sampleRate:8000}).diagnostic.code,'WAV_TIMING_RESOLUTION');
  const overlap={...original,durationMs:30,events:[{...original.events[0],durationMs:10.0625000001},{...original.events[1],startMs:10.0624999999,durationMs:10}]};assert.equal(exportSonificationWav(overlap,{sampleRate:8000}).diagnostic.code,'WAV_TIMING_RESOLUTION');
  const fractional={...score(),durationMs:10.1,events:[{...score().events[0],startMs:.0626,durationMs:10}]},wave=parse(unwrap(exportSonificationWav(fractional,{sampleRate:8000,channels:1,fadeMs:0,waveform:'square'})));assert.equal(wave.frames,81);assert.equal(wave.at(0),0);assert(wave.at(1)>0);
});

test('accessors, sparse arrays and note counts beyond the score budget are never evaluated',()=>{
  const original=score();let called=0;const getter={...original};Object.defineProperty(getter,'durationMs',{enumerable:true,get(){called++;return 10;}});assert.equal(exportSonificationWav(getter).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');const event={...original.events[0]};Object.defineProperty(event,'frequency',{enumerable:true,get(){called++;return 1000;}});assert.equal(exportSonificationWav({...original,events:[event]}).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');const options={};Object.defineProperty(options,'sampleRate',{enumerable:true,get(){called++;return 8000;}});assert.equal(exportSonificationWav(original,options).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(called,0);
  assert.equal(exportSonificationWav({...original,events:new Array(1)}).status,'invalid');assert.equal(exportSonificationWav({...original,events:Array.from({length:10001},()=>original.events[0])}).status,'invalid');
});

test('PCM exports mapped durations and harmonic envelopes with original rests and zero gain',()=>{
 const timeline=score([
  {id:'harmonic',value:null,pitchValue:0,pan:-1,volume:.5,durationMs:20,instrument:{harmonics:[.5,0,.25],attackMs:0,releaseMs:2}},
  {id:'silence',value:0,pitchValue:null,durationMs:15},
  {id:'muted',value:1,volume:0,durationMs:11}
 ],{missing:'rest',gapMs:10});
 const wave=parse(unwrap(exportSonificationWav(timeline,{sampleRate:8000,volume:1})));
 assert.equal(timeline.durationMs,66);assert.equal(wave.frames,528);
 assert.equal(wave.at(2,0),4096);assert.equal(wave.at(2,1),0);
 assert.equal(wave.at(159,0),0);assert(wave.all(0).slice(160).every(value=>value===0));
 const aliased=score([{id:'harmonic',value:1,instrument:{harmonics:[.5,0,.25]}}]);
 assert.equal(exportSonificationWav(aliased,{sampleRate:8000}).diagnostic.code,'WAV_NYQUIST_LIMIT');
 const long=score(Array.from({length:16},(_,index)=>({id:String(index),value:0,durationMs:10000,instrument:{harmonics:Array(32).fill(.02)}})),{minFrequency:20,maxFrequency:30,maxDurationMs:160000});
 assert.equal(exportSonificationWav(long,{sampleRate:8000}).diagnostic.code,'WAV_HARMONIC_BUDGET');
});

test('mixed PCM retains independent tracks and original phase across rendering blocks',()=>{
 const west=score([{id:'same',value:0,pan:-1,durationMs:700}]);
 const east=score([{id:'same',value:0,pan:1,durationMs:800}]);
 const tracks=[{id:'west',timeline:west,waveform:'square'},{id:'east',timeline:east,waveform:'sawtooth'}];
 const mixed=unwrap(prepareSonificationComposition(tracks,{order:'simultaneous'}));
 const wave=parse(unwrap(exportSonificationWav(mixed,{sampleRate:8000,volume:1,fadeMs:0})));
 assert.equal(wave.frames,6400);
 assert.deepEqual([[wave.at(0,0),wave.at(0,1)],[wave.at(4096,0),wave.at(4096,1)]],[[16384,-16384],[16384,-16384]]);
 assert.equal(wave.at(6200,0),0);assert.equal(wave.at(6200,1),-16384);
 const mono=parse(unwrap(exportSonificationWav(mixed,{sampleRate:8000,channels:1,volume:1,fadeMs:0})));
 assert.equal(mono.at(0),0);assert.equal(mono.at(2),8192);
 const sequential=unwrap(prepareSonificationComposition([...tracks,{id:'context',timeline:east,tone:false}],{gapMs:10}));
 const protectedOutput=parse(unwrap(exportSonificationWav(sequential,{sampleRate:8000,volume:1,fadeMs:0})));
 assert.equal(protectedOutput.frames,18560);assert.equal(protectedOutput.at(0,0),32767);assert.equal(protectedOutput.at(5601,0),0);
 assert.equal(protectedOutput.at(5680,1),-32768);assert(protectedOutput.all(1).slice(12160).every(value=>value===0));
});

test('eight overlapping tracks respect the rendering budget before allocating an output file',()=>{
 const notes=score(Array.from({length:500},(_,index)=>({id:String(index),value:0})),{maxNotes:500,noteDurationMs:1100,maxDurationMs:550000});
 const tracks=Array.from({length:8},(_,index)=>({id:String(index),timeline:notes}));
 const mixed=unwrap(prepareSonificationComposition(tracks,{order:'simultaneous'}));
 const Native=globalThis.Uint8Array;let allocated=0,result;
 globalThis.Uint8Array=class extends Native{constructor(...args){allocated++;super(...args);}};
 try{result=exportSonificationWav(mixed,{sampleRate:16000,channels:1});}finally{globalThis.Uint8Array=Native;}
 assert.equal(result.diagnostic.code,'WAV_MIX_BUDGET');assert.equal(allocated,0);
});
