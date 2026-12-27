import type {MapResult} from './types.js';
import {readSonificationInstrument} from './sonification.js';
import type {SonificationEvent,SonificationTimeline,SonificationWaveform} from './sonification.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export interface SonificationTrackInput {
  readonly id:string;
  readonly timeline:SonificationTimeline;
  readonly volume?:number;
  readonly waveform?:SonificationWaveform;
  /** Context-only tracks continue to report events without sounding notes. */
  readonly tone?:boolean;
}
export interface SonificationCompositionOptions {
  readonly order?:'sequential'|'simultaneous';
  readonly gapMs?:number;
  readonly maxNotes?:number;
  readonly maxDurationMs?:number;
}
export interface SonificationTrack extends SonificationTrackInput {
  readonly volume:number;
  readonly gain:number;
  readonly offsetMs:number;
  readonly tone:boolean;
}
export interface SonificationTrackEvent extends SonificationEvent {readonly trackId:string;}
export interface SonificationComposition {
  readonly schema:'neural-sonification-composition/1';
  readonly order:'sequential'|'simultaneous';
  readonly gapMs:number;
  readonly tracks:readonly SonificationTrack[];
  readonly events:readonly SonificationTrackEvent[];
  readonly durationMs:number;
  readonly sourceCount:number;
  readonly omittedCount:number;
  readonly sampled:boolean;
}
export type SonificationScore=SonificationTimeline|SonificationComposition;

const prepared=new WeakSet<SonificationComposition>();
export const isPreparedSonificationComposition=(value:unknown):value is SonificationComposition=>
  typeof value==='object'&&value!==null&&prepared.has(value as SonificationComposition);

function bounded(raw:unknown,fallback:number,min:number,max:number,path:string,integer=false):number{
  const value=raw===undefined?fallback:finite(raw,path);
  if(value<min||value>max||integer&&!Number.isSafeInteger(value))fail('INVALID_SONIFICATION_COMPOSITION_OPTION','The value is outside its supported range.',path);
  return value;
}
function snapshotTimeline(raw:unknown,path:string):SonificationTimeline{
  const score=record(raw,path),events=array(score.events,path+'.events',10000);
  const durationMs=bounded(finite(score.durationMs,path+'.durationMs'),0,0,600000,path+'.durationMs');
  const sourceCount=bounded(finite(score.sourceCount,path+'.sourceCount'),0,events.length,2_000_000,path+'.sourceCount',true);
  if(score.omittedCount!==sourceCount-events.length||typeof score.sampled!=='boolean')fail('INVALID_SONIFICATION_TRACK','Invalid score source metadata.',path);
  let domain:readonly [number,number]|undefined;
  if(score.domain!==undefined){
    const rawDomain=array(score.domain,path+'.domain',2);
    if(rawDomain.length!==2)fail('INVALID_SONIFICATION_TRACK','Expected two score domain bounds.',path+'.domain');
    const minimum=finite(rawDomain[0],path+'.domain[0]'),maximum=finite(rawDomain[1],path+'.domain[1]');
    if(minimum>maximum)fail('INVALID_SONIFICATION_TRACK','Expected an increasing or constant score domain.',path+'.domain');
    domain=[minimum,maximum];
  }
  const ids=new Set<string>(),indices=new Set<number>(),epsilon=Math.max(1e-9,durationMs*Number.EPSILON*8);
  let previousEnd=0;
  const notes=events.map((rawEvent,index):SonificationEvent=>{
    const eventPath=path+'.events['+index+']',event=record(rawEvent,eventPath);
    const id=text(event.id,eventPath+'.id'),name=text(event.name,eventPath+'.name');
    const sourceIndex=bounded(finite(event.sourceIndex,eventPath+'.sourceIndex'),0,0,sourceCount-1,eventPath+'.sourceIndex',true);
    if(ids.has(id)||indices.has(sourceIndex))fail('INVALID_SONIFICATION_TRACK','Source IDs and indices must be unique within a track.',eventPath);
    ids.add(id);indices.add(sourceIndex);
    const startMs=finite(event.startMs,eventPath+'.startMs'),length=finite(event.durationMs,eventPath+'.durationMs'),end=startMs+length;
    if(startMs<0||length<=0||startMs<previousEnd-epsilon||end>durationMs+epsilon)fail('INVALID_SONIFICATION_TRACK_TIMING','Track events must be ordered, monophonic and within the track duration.',eventPath);
    previousEnd=end;
    const value=event.value===null?null:finite(event.value,eventPath+'.value');
    const pitchValue=event.pitchValue===undefined||event.pitchValue===null?event.pitchValue:finite(event.pitchValue,eventPath+'.pitchValue');
    const frequency=(pitchValue===undefined?value:pitchValue)===null?undefined:bounded(finite(event.frequency,eventPath+'.frequency'),0,20,20000,eventPath+'.frequency');
    if(frequency===undefined&&event.frequency!==undefined)fail('INVALID_SONIFICATION_TRACK','A rest cannot specify a sounding frequency.',eventPath+'.frequency');
    const pan=bounded(finite(event.pan,eventPath+'.pan'),0,-1,1,eventPath+'.pan');
    const volume=event.volume===undefined?undefined:bounded(event.volume,1,0,1,eventPath+'.volume');
    const instrument=readSonificationInstrument(event.instrument,eventPath+'.instrument');
    const speech=event.speech;
    if(speech!==undefined&&(typeof speech!=='string'||!speech.trim()||speech.length>4096))fail('INVALID_SONIFICATION_TRACK','Speech text must contain between 1 and 4096 characters.',eventPath+'.speech');
    return {id,name,value,sourceIndex,startMs,durationMs:length,frequency,pan,
      ...(pitchValue!==undefined?{pitchValue}:{}),...(volume!==undefined?{volume}:{}),
      ...(instrument?{instrument}:{}),...(speech!==undefined?{speech}:{})};
  });
  return {events:notes,durationMs,sourceCount,omittedCount:sourceCount-events.length,sampled:score.sampled,domain};
}

/** Schedules original, monophonic tracks on a single bounded time axis. */
export function prepareSonificationComposition(tracks:readonly SonificationTrackInput[],options:SonificationCompositionOptions={}):MapResult<SonificationComposition>{return attempt(()=>{
  const input=array(tracks,'sonification.tracks',8);
  if(input.length<2)fail('INVALID_SONIFICATION_TRACKS','A composition requires between two and eight tracks.','sonification.tracks');
  const settings=record(options,'sonification.composition'),order=settings.order??'sequential';
  if(order!=='sequential'&&order!=='simultaneous')fail('INVALID_SONIFICATION_COMPOSITION_ORDER','Expected sequential or simultaneous.','sonification.composition.order');
  const gapMs=bounded(settings.gapMs,0,0,10000,'sonification.composition.gapMs');
  const maxNotes=bounded(settings.maxNotes,10000,1,10000,'sonification.composition.maxNotes',true);
  const maxDuration=bounded(settings.maxDurationMs,600000,0,600000,'sonification.composition.maxDurationMs');
  if(order==='simultaneous'&&gapMs!==0)fail('INVALID_SONIFICATION_COMPOSITION_OPTION','Track gaps apply to sequential playback.','sonification.composition.gapMs');
  const ids=new Set<string>();
  let durationMs=0,noteCount=0,sourceCount=0,sampled=false;
  const scheduled=input.map((raw,index):Omit<SonificationTrack,'gain'>=>{
    const path='sonification.tracks['+index+']',track=record(raw,path),id=text(track.id,path+'.id');
    if(ids.has(id))fail('DUPLICATE_SONIFICATION_TRACK','Track IDs must be unique.',path+'.id');
    ids.add(id);
    const waveform=track.waveform;
    if(waveform!==undefined&&waveform!=='sine'&&waveform!=='square'&&waveform!=='sawtooth'&&waveform!=='triangle')fail('INVALID_SONIFICATION_TRACK','Invalid default waveform.',path+'.waveform');
    if(track.tone!==undefined&&typeof track.tone!=='boolean')fail('INVALID_SONIFICATION_TRACK','tone must be boolean.',path+'.tone');
    const tone=track.tone!==false,volume=bounded(track.volume,1,0,1,path+'.volume');
    const timeline=snapshotTimeline(track.timeline,path+'.timeline');
    noteCount+=timeline.events.length;sourceCount+=timeline.sourceCount;sampled=sampled||timeline.sampled;
    if(noteCount>maxNotes)fail('SONIFICATION_NOTE_BUDGET','The combined score exceeds maxNotes.','sonification.composition.maxNotes');
    const offsetMs=order==='sequential'&&durationMs>0?durationMs+(timeline.durationMs>0?gapMs:0):0;
    durationMs=Math.max(durationMs,offsetMs+timeline.durationMs);
    if(durationMs>maxDuration)fail('SONIFICATION_DURATION_BUDGET','The combined score exceeds maxDurationMs.','sonification.composition.maxDurationMs');
    return {id,timeline,offsetMs,volume,waveform,tone};
  });
  const mix=order==='simultaneous'?Math.max(1,scheduled.reduce((sum,track)=>sum+(track.tone?track.volume:0),0)):1;
  const ownedTracks=scheduled.map(track=>({...track,gain:track.tone?track.volume/mix:0}));
  const events=ownedTracks.flatMap(track=>track.timeline.events.map(event=>({...event,trackId:track.id,startMs:track.offsetMs+event.startMs})));
  if(order==='simultaneous')events.sort((a,b)=>a.startMs-b.startMs);
  const score:SonificationComposition=freeze({schema:'neural-sonification-composition/1',order,gapMs,tracks:ownedTracks,events,durationMs,sourceCount,omittedCount:sourceCount-noteCount,sampled});
  prepared.add(score);
  return score;
});}

/** Shared internal adapter for portable file writers. */
export function sonificationScoreTracks(score:SonificationScore):readonly SonificationTrack[]{
  if(isPreparedSonificationComposition(score))return score.tracks;
  if(record(score,'timeline').schema==='neural-sonification-composition/1')
    fail('UNPREPARED_SONIFICATION_COMPOSITION','Prepare the track inputs before exporting the composed score.','timeline');
  return [{id:'Neural Maps',timeline:score as SonificationTimeline,offsetMs:0,volume:1,gain:1,tone:true}];
}
