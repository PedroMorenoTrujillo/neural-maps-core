import test from 'node:test';import assert from 'node:assert/strict';
import {prepareSonificationComposition,prepareSonificationTimeline} from '../dist/index.js';import {exportSonificationMidi} from '../dist/midi.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;},score=(rows,options)=>unwrap(prepareSonificationTimeline(rows,options));
function parse(bytes){
 const uint32=offset=>new DataView(bytes.buffer,bytes.byteOffset+offset,4).getUint32(0),string=(offset,count)=>Array.from(bytes.subarray(offset,offset+count),b=>String.fromCharCode(b)).join('');assert.equal(string(0,4),'MThd');assert.equal(uint32(4),6);assert.deepEqual([...bytes.subarray(8,14)],[0,0,0,1,1,224]);assert.equal(string(14,4),'MTrk');const size=uint32(18);assert.equal(size,bytes.length-22);
 let offset=22,tick=0;const events=[];
 function variable(){let value=0;for(let i=0;i<4;i++){const byte=bytes[offset++];assert.notEqual(byte,undefined);value=value*128+(byte&127);if(!(byte&128))return value;}throw Error('Invalid MIDI VLQ');}
 while(offset<bytes.length){const delta=variable();tick+=delta;const status=bytes[offset++];if(status===255){const type=bytes[offset++],length=variable(),data=[...bytes.subarray(offset,offset+length)];offset+=length;events.push({tick,delta,status,type,data});}else{const command=status&240,length=command===192||command===208?1:2,data=[...bytes.subarray(offset,offset+length)];offset+=length;events.push({tick,delta,status,data});}}
 assert.equal(offset,bytes.length);assert.equal(events.at(-1).type,47);return {events,tick};
}
test('SMF type0 header, PPQ480, tempo, program and default MIDI tones are byte-correct',()=>{
 const timeline=score([{id:'low',value:0},{id:'mid',value:50},{id:'high',value:100}],{noteDurationMs:500,gapMs:0}),result=unwrap(exportSonificationMidi(timeline)),parsed=parse(result),tempo=parsed.events.find(event=>event.type===81);assert.deepEqual(tempo.data,[7,161,32]);assert.deepEqual(parsed.events.find(event=>(event.status&240)===192).data,[0]);const notes=parsed.events.filter(event=>(event.status&240)===144);assert.deepEqual(notes.map(event=>[event.tick,...event.data]),[[0,57,96],[480,69,96],[960,81,96]]);assert.equal(parsed.tick,1440);assert.deepEqual(parsed.events.at(-1).data,[]);
});
test('note-off precedes note-on at a shared tick and controller changes precede the new note',()=>{
 const timeline=score([{id:'a',value:5,pan:-1},{id:'b',value:5,pan:1}],{noteDurationMs:500,gapMs:0}),parsed=parse(unwrap(exportSonificationMidi(timeline))),atTransition=parsed.events.filter(event=>event.tick===480);assert.deepEqual(atTransition.map(event=>event.status&240),[128,176,144]);assert.deepEqual(atTransition[1].data,[10,127]);assert.deepEqual(parsed.events.find(event=>(event.status&240)===176).data,[10,0]);
});
test('rest events stay silent and trailing rests/gaps preserve the complete score duration',()=>{
 const timeline=score([{id:'rest',value:null},{id:'zero',value:0},{id:'last-rest',value:null}],{missing:'rest',noteDurationMs:100,gapMs:20}),parsed=parse(unwrap(exportSonificationMidi(timeline)));assert.equal(parsed.events.filter(event=>(event.status&240)===144).length,1);assert.equal(parsed.events.find(event=>(event.status&240)===144).tick,115);assert.equal(parsed.events.find(event=>(event.status&240)===128).tick,211);assert.equal(parsed.tick,326);assert.equal(timeline.durationMs,340);
 const rests=score([{id:'a',value:null},{id:'b',value:null}],{missing:'rest'}),silent=parse(unwrap(exportSonificationMidi(rests)));assert(!silent.events.some(event=>(event.status&240)===144));assert.equal(silent.tick,Math.round(rests.durationMs*.96));const empty=parse(unwrap(exportSonificationMidi(score([]))));assert.equal(empty.tick,0);assert.equal(empty.events.at(-1).type,47);
});
test('custom tempo, channel, program, velocity and nearest-semitone quantization are deterministic',()=>{
 const timeline=score([{id:'a',value:0}],{noteDurationMs:1000}),changed={...timeline,events:[{...timeline.events[0],frequency:445}]},bytes=unwrap(exportSonificationMidi(changed,{tempo:60,channel:15,program:127,velocity:127})),parsed=parse(bytes);assert.deepEqual(parsed.events.find(event=>event.type===81).data,[15,66,64]);assert.equal(parsed.events.find(event=>(event.status&240)===192).status,207);const note=parsed.events.find(event=>(event.status&240)===144);assert.equal(note.status,159);assert.deepEqual(note.data,[69,127]);assert.equal(parsed.tick,480);
 const fractional=123.456,microseconds=Math.round(60000000/fractional),other=parse(unwrap(exportSonificationMidi(timeline,{tempo:fractional})));assert.deepEqual(other.events.find(event=>event.type===81).data,[(microseconds>>>16)&255,(microseconds>>>8)&255,microseconds&255]);assert.equal(other.tick,Math.round(1000*480000/microseconds));
});
test('fresh buffers and output generation never freeze/mutate source metadata or values',()=>{
 const original=score([{id:'original-zero',name:'Original name',value:0}]),timeline={...original,events:original.events.map(event=>({...event,extra:{mutable:true}})),extra:{mutable:true}},options={tempo:120},before=JSON.stringify(timeline),first=unwrap(exportSonificationMidi(timeline,options)),second=unwrap(exportSonificationMidi(timeline,options));assert.equal(JSON.stringify(timeline),before);assert(!Object.isFrozen(timeline));assert(!Object.isFrozen(timeline.events[0].extra));assert(!Object.isFrozen(options));assert.notEqual(first.buffer,second.buffer);first[0]=0;assert.equal(second[0],77);assert.equal(timeline.events[0].id,'original-zero');assert.equal(timeline.events[0].value,0);
});
test('frequencies outside MIDI 0..127 return diagnostics instead of clamping',()=>{
 const original=score([{id:'a',value:0}]),withPitch=frequency=>({...original,events:[{...original.events[0],frequency}]});for(const frequency of [1,8,20000,Infinity,NaN,0,-1])assert.equal(exportSonificationMidi(withPitch(frequency)).status,'invalid');
 const low=8.175798915643707,high=440*2**((127-69)/12);for(const [frequency,note] of [[low,0],[high,127]])assert.equal(parse(unwrap(exportSonificationMidi(withPitch(frequency)))).events.find(event=>(event.status&240)===144).data[0],note);assert.equal(exportSonificationMidi(withPitch(high*1.00001)).diagnostic.code,'MIDI_FREQUENCY_RANGE');
});
test('invalid options, unordered/overlapping notes and structural timeline corruption are diagnosed',()=>{
 const original=score([{id:'a',value:0},{id:'b',value:1}],{noteDurationMs:100,gapMs:0});for(const options of [{tempo:19},{tempo:301},{tempo:Infinity},{velocity:0},{velocity:128},{velocity:1.5},{program:-1},{program:128},{program:.5},{channel:16},{channel:-1},{channel:.5},null])assert.equal(exportSonificationMidi(original,options).status,'invalid');
 const bad=[{...original,durationMs:99},{...original,durationMs:Infinity},{...original,sourceCount:1},{...original,omittedCount:99},{...original,sampled:'yes'},{...original,domain:[10,0]},{...original,events:[{...original.events[0],durationMs:0},original.events[1]]},{...original,events:[original.events[1],original.events[0]]},{...original,events:[original.events[0],{...original.events[1],startMs:50}]},{...original,events:[original.events[0],{...original.events[1],id:'a'}]},{...original,events:[original.events[0],{...original.events[1],sourceIndex:0}]},{...original,events:[{...original.events[0],value:null},original.events[1]]},{...original,events:[{...original.events[0],frequency:undefined},original.events[1]]},{...original,events:[{...original.events[0],pan:2},original.events[1]]},{...original,events:[{...original.events[0],durationMs:.001},original.events[1]]}];for(const timeline of bad)assert.equal(exportSonificationMidi(timeline).status,'invalid');
});
test('long delta VLQs, dense score budgets and accessor inputs remain bounded and portable',()=>{
 const original=score([{id:'note',value:0}],{noteDurationMs:10000}),timeline={...original,durationMs:600000,events:[{...original.events[0],startMs:590000}]},parsed=parse(unwrap(exportSonificationMidi(timeline,{tempo:300})));assert.equal(parsed.events.find(event=>(event.status&240)===144).tick,1416000);assert.equal(parsed.tick,1440000);
 let called=false;const getter={...original};Object.defineProperty(getter,'durationMs',{enumerable:true,get(){called=true;return 100;}});assert.equal(exportSonificationMidi(getter).status,'invalid');assert(!called);const tooMany={...original,events:Array.from({length:10001},()=>original.events[0])};assert.equal(exportSonificationMidi(tooMany).status,'invalid');const sparse={...original,events:new Array(1)};assert.equal(exportSonificationMidi(sparse).status,'invalid');
});

test('sub-tick floating timing ambiguities never export a polyphonic track',()=>{
 const original=score([{id:'a',value:0},{id:'b',value:1}],{noteDurationMs:10,gapMs:0}),timeline={...original,durationMs:30,events:[{...original.events[0],durationMs:10.9375000001},{...original.events[1],startMs:10.9374999999,durationMs:10}]};assert.equal(exportSonificationMidi(timeline).diagnostic.code,'MIDI_TIMING_RESOLUTION');
});

test('mapped notes retain original rests, musical duration, program changes and bounded velocity',()=>{
 const timeline=score([
  {id:'from-property',value:null,pitchValue:0,durationMs:100,volume:.5,pan:-1,instrument:{harmonics:[.7,.3],midiProgram:11}},
  {id:'rest-with-value',value:3,pitchValue:null,durationMs:60},
  {id:'muted',value:4,durationMs:50,volume:0},
  {id:'normal',value:5,durationMs:80}
 ],{domain:[0,5],gapMs:0,missing:'rest'});
 const parsed=parse(unwrap(exportSonificationMidi(timeline,{program:7,velocity:80})));
 const programs=parsed.events.filter(event=>(event.status&240)===192),notes=parsed.events.filter(event=>(event.status&240)===144);
 assert.deepEqual(programs.map(event=>[event.tick,...event.data]),[[0,7],[0,11],[202,7]]);
 assert.deepEqual(notes.map(event=>[event.tick,...event.data]),[[0,57,40],[202,81,80]]);
 assert.equal(parsed.tick,278);assert.equal(timeline.events[0].value,null);
});

test('SMF type 1 encodes simultaneous original tracks on independent channels including at the same pitch',()=>{
 const first=score([{id:'same',value:0,pan:-1,durationMs:100,instrument:{midiProgram:11}}]);
 const second=score([{id:'same',value:0,pan:1,durationMs:200,instrument:{midiProgram:24}}]);
 const tracks=[{id:'Régions',timeline:first},{id:'Ciudades',timeline:second},{id:'Contexto',timeline:second,tone:false}];
 const composition=unwrap(prepareSonificationComposition(tracks,{order:'simultaneous'}));
 const bytes=unwrap(exportSonificationMidi(composition,{channel:8,velocity:100}));
 assert.deepEqual([...bytes.subarray(8,14)],[0,1,0,4,1,224]);
 const readChunks=bytes=>{
  const chunks=[];let offset=14;
  while(offset<bytes.length){
   const end=offset+8+new DataView(bytes.buffer,bytes.byteOffset+offset+4,4).getUint32(0);
   const data=new Uint8Array(14+end-offset);
   data.set(bytes.subarray(0,14));data.set([0,0,0,1],8);data.set(bytes.subarray(offset,end),14);
   chunks.push(parse(data));offset=end;
  }
  return chunks;
 };
 const chunks=readChunks(bytes);
 assert(chunks[0].events.some(e=>e.type===81));
 assert.equal(Buffer.from(chunks[1].events.find(e=>e.type===3).data).toString('utf8'),'Régions');
 assert.deepEqual(chunks.slice(1).map(chunk=>chunk.events.filter(e=>(e.status&240)===144).map(e=>[e.tick,e.status&15,...e.data])),[[[0,8,69,50]],[[0,10,69,50]],[]]);
 assert.deepEqual(chunks.slice(1,3).map(chunk=>chunk.events.filter(e=>(e.status&240)===192).at(-1).data),[[11],[24]]);
 assert.deepEqual(chunks.slice(1,3).map(chunk=>chunk.events.find(e=>(e.status&240)===128).tick),[96,192]);
 const sequential=readChunks(unwrap(exportSonificationMidi(unwrap(prepareSonificationComposition(tracks,{gapMs:50})))));
 assert.equal(sequential[2].events.find(e=>(e.status&240)===144).tick,144);
 assert.equal(sequential[0].tick,576);
 assert.equal(exportSonificationMidi(JSON.parse(JSON.stringify(composition))).diagnostic.code,'UNPREPARED_SONIFICATION_COMPOSITION');
});
