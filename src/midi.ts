import type {MapResult} from './types.js';
import {readSonificationInstrument} from './sonification.js';
import {sonificationScoreTracks} from './sonification-composition.js';
import type {SonificationScore,SonificationTrack} from './sonification-composition.js';
import {array,attempt,fail,finite,record,text} from './validation.js';

export interface SonificationMidiOptions {readonly tempo?:number;readonly velocity?:number;readonly program?:number;readonly channel?:number;}
interface MidiEvent {readonly tick:number;readonly priority:number;readonly sequence:number;readonly bytes:readonly number[];}
const PPQ=480,MAX_DELTA=0x0fffffff;
function option(value:unknown,fallback:number,min:number,max:number,path:string,integer=false):number{
  const result=value===undefined?fallback:finite(value,path);if(result<min||result>max||integer&&!Number.isInteger(result))fail('INVALID_MIDI_OPTION','MIDI option is outside its supported range.',path);return result;
}
function variableLength(value:number):number[]{
  if(!Number.isSafeInteger(value)||value<0||value>MAX_DELTA)fail('MIDI_DELTA_RANGE','MIDI delta time must fit a four-byte variable-length quantity.','timeline');
  const result=[value&127];while(value>=128){value=Math.floor(value/128);result.unshift((value&127)|128);}return result;
}
const uint32=(value:number):number[]=>[(value>>>24)&255,(value>>>16)&255,(value>>>8)&255,value&255];
function utf8(text:string):number[]{
  const bytes:number[]=[];
  for(const character of text){
    const code=character.codePointAt(0)!;
    if(code<128)bytes.push(code);
    else if(code<2048)bytes.push(0xc0|(code>>6),0x80|(code&63));
    else if(code>=0xd800&&code<=0xdfff)bytes.push(0xef,0xbf,0xbd);
    else if(code<0x10000)bytes.push(0xe0|(code>>12),0x80|((code>>6)&63),0x80|(code&63));
    else bytes.push(0xf0|(code>>18),0x80|((code>>12)&63),0x80|((code>>6)&63),0x80|(code&63));
  }
  return bytes;
}
const trackName=(name:string)=>{const encoded=utf8(name);return [0xff,0x03,...variableLength(encoded.length),...encoded];};
const tempoEvent=(microseconds:number)=>[0xff,0x51,0x03,(microseconds>>>16)&255,(microseconds>>>8)&255,microseconds&255];
function encodeTrack(events:MidiEvent[],finalTick:number):number[]{
  events.push({tick:finalTick,priority:6,sequence:events.length,bytes:[0xff,0x2f,0]});
  events.sort((a,b)=>a.tick-b.tick||a.priority-b.priority||a.sequence-b.sequence);
  const track:number[]=[];let at=0;
  for(const event of events){
    if(event.tick>finalTick)fail('INVALID_MIDI_TIMING','Quantized events exceed the score duration.','timeline');
    for(const byte of variableLength(event.tick-at))track.push(byte);
    for(const byte of event.bytes)track.push(byte);
    at=event.tick;
  }
  return track;
}
function encodeMidiVoice(track:SonificationTrack,settings:Readonly<{channel:number;program:number;velocity:number;microseconds:number;finalTick:number;single:boolean}>):number[]{
  const {channel,program,velocity,microseconds,finalTick,single}=settings;
  const score=record(track.timeline,'timeline'),events=array(score.events,'timeline.events',10000),duration=finite(score.durationMs,'timeline.durationMs'),sourceCount=finite(score.sourceCount,'timeline.sourceCount'),omittedCount=finite(score.omittedCount,'timeline.omittedCount');
  if(duration<0||duration>600000||!Number.isSafeInteger(sourceCount)||sourceCount<0||sourceCount>2_000_000||!Number.isSafeInteger(omittedCount)||omittedCount<0||omittedCount!==sourceCount-events.length||typeof score.sampled!=='boolean')fail('INVALID_MIDI_TIMELINE','Invalid score duration or source metadata.','timeline');
  if(score.domain!==undefined){const domain=array(score.domain,'timeline.domain',2);if(domain.length!==2||finite(domain[0],'timeline.domain[0]')>finite(domain[1],'timeline.domain[1]'))fail('INVALID_MIDI_TIMELINE','Expected a finite increasing or constant score domain.','timeline.domain');}
  const ids=new Set<string>(),indices=new Set<number>(),midi:MidiEvent[]=[];let sequence=0,previousEnd=0,previousEncodedEnd=0,lastProgram=program,lastPan:number|undefined;
  const add=(tick:number,priority:number,bytes:readonly number[])=>midi.push({tick,priority,sequence:sequence++,bytes});
  const tick=(ms:number)=>Math.round(ms*PPQ*1000/microseconds),epsilon=Math.max(1e-9,duration*Number.EPSILON*8);
  add(0,0,trackName(track.id));
  if(single)add(0,1,tempoEvent(microseconds));
  if(!track.tone)return encodeTrack(midi,finalTick);
  add(0,2,[0xc0|channel,program]);
  for(let index=0;index<events.length;index++){
    const path=`timeline.events[${index}]`,event=record(events[index],path),id=text(event.id,path+'.id'),sourceIndex=finite(event.sourceIndex,path+'.sourceIndex'),start=finite(event.startMs,path+'.startMs'),length=finite(event.durationMs,path+'.durationMs'),pan=finite(event.pan,path+'.pan');text(event.name,path+'.name');
    if(ids.has(id)||!Number.isSafeInteger(sourceIndex)||sourceIndex<0||sourceIndex>=sourceCount||indices.has(sourceIndex))fail('INVALID_MIDI_IDENTITY','Score identities/source indices must remain unique and valid.',path);
    ids.add(id);indices.add(sourceIndex);
    if(start<0||length<=0||!Number.isFinite(start+length)||start+length>duration+epsilon)fail('INVALID_MIDI_TIMING','Score event exceeds its duration or has invalid timing.',path);
    if(start<previousEnd-epsilon)fail('MIDI_OVERLAPPING_EVENTS','MIDI score must remain ordered and monophonic, including rests.',path);
    previousEnd=start+length;if(pan<-1||pan>1)fail('INVALID_MIDI_PAN','Score pan must be between minus one and one.',path+'.pan');
    const startTick=tick(track.offsetMs+start),endTick=tick(track.offsetMs+(start+length)),midiPan=Math.round((pan+1)*63.5);
    if(startTick<previousEncodedEnd)fail('MIDI_TIMING_RESOLUTION','Quantized events would overlap at the chosen tempo/PPQ resolution.',path+'.startMs');previousEncodedEnd=endTick;
    // Rest controller cues preserve timing/pan without introducing a note.
    if(midiPan!==lastPan){add(startTick,4,[0xb0|channel,10,midiPan]);lastPan=midiPan;}
    if(event.value!==null)finite(event.value,path+'.value');
    const pitchInput=event.pitchValue===undefined?event.value:event.pitchValue;
    const noteVolume=option(event.volume,1,0,1,path+'.volume')*track.gain;
    const noteProgram=readSonificationInstrument(event.instrument,path+'.instrument')?.midiProgram??program;
    if(pitchInput===null){if(event.frequency!==undefined)fail('INVALID_MIDI_REST','A missing pitch input must remain a rest.',path+'.frequency');continue;}
    finite(pitchInput,path+'.pitchValue');const frequency=finite(event.frequency,path+'.frequency');if(frequency<=0)fail('INVALID_MIDI_FREQUENCY','Frequency must be positive.',path+'.frequency');
    const pitch=69+12*Math.log2(frequency/440);if(pitch<-1e-10||pitch>127+1e-10)fail('MIDI_FREQUENCY_RANGE','Frequency is outside the MIDI note 0–127 range; no pitch clamp was applied.',path+'.frequency');
    const note=Math.round(pitch);if(note<0||note>127)fail('MIDI_FREQUENCY_RANGE','Frequency cannot be represented as a MIDI note.',path+'.frequency');
    if(endTick<=startTick)fail('MIDI_TIMING_RESOLUTION','A note is shorter than the chosen tempo/PPQ timing resolution.',path+'.durationMs');
    if(noteVolume===0)continue;
    if(lastProgram!==noteProgram){add(startTick,4,[0xc0|channel,noteProgram]);lastProgram=noteProgram;}
    add(endTick,3,[0x80|channel,note,0]);add(startTick,5,[0x90|channel,note,Math.max(1,Math.round(velocity*noteVolume))]);
  }
  return encodeTrack(midi,finalTick);
}

/** A portable SMF type-0 single score or type-1 composition with discrete melodic channels. */
export function exportSonificationMidi(timeline:SonificationScore,options:SonificationMidiOptions={}):MapResult<Uint8Array>{return attempt(()=>{
  const config=record(options,'midi'),tempo=option(config.tempo,120,20,300,'midi.tempo'),velocity=option(config.velocity,96,1,127,'midi.velocity',true),program=option(config.program,0,0,127,'midi.program',true),channel=option(config.channel,0,0,15,'midi.channel',true),microseconds=Math.round(60_000_000/tempo);
  const tracks=sonificationScoreTracks(timeline),duration=finite(record(timeline,'timeline').durationMs,'timeline.durationMs');
  if(duration<0||duration>600000)fail('INVALID_MIDI_TIMELINE','Invalid score duration or source metadata.','timeline');
  const single=tracks.length===1,finalTick=Math.round(duration*PPQ*1000/microseconds);
  const channels=Array.from({length:16},(_,index)=>(channel+index)%16).filter(candidate=>candidate!==9);
  const chunks=tracks.map((track,index)=>encodeMidiVoice(track,{channel:single?channel:channels[index]!,program,velocity,microseconds,finalTick,single}));
  if(!single)chunks.unshift(encodeTrack([
    {tick:0,priority:0,sequence:0,bytes:trackName('Neural Maps')},
    {tick:0,priority:1,sequence:1,bytes:tempoEvent(microseconds)}
  ],finalTick));
  const header=[0x4d,0x54,0x68,0x64,0,0,0,6,0,single?0:1,0,chunks.length,1,0xe0];
  const output=new Uint8Array(header.length+chunks.reduce((sum,chunk)=>sum+8+chunk.length,0));output.set(header);
  let offset=header.length;
  for(const chunk of chunks){
    output.set([0x4d,0x54,0x72,0x6b,...uint32(chunk.length)],offset);
    output.set(chunk,offset+8);offset+=8+chunk.length;
  }
  return output;
});}
