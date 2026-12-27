import type {MapResult} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export type SonificationWaveform='sine'|'square'|'sawtooth'|'triangle';
export interface SonificationInstrument {
  readonly waveform?:SonificationWaveform;
  /** One sine amplitude per harmonic, starting with the fundamental. */
  readonly harmonics?:readonly number[];
  readonly attackMs?:number;
  readonly releaseMs?:number;
  /** General MIDI program for MIDI export. */
  readonly midiProgram?:number;
}
export interface SonificationMapping {
  /** Pitch input. An explicit null produces a rest or omission under the missing policy. */
  readonly pitchValue?:number|null;
  /** Sort key for ascending/descending timelines. Null keys sort last. */
  readonly orderValue?:number|null;
  readonly durationMs?:number;
  readonly volume?:number;
  readonly pan?:number;
  readonly instrument?:SonificationInstrument;
  readonly speech?:string;
}
export interface SonificationDatum extends SonificationMapping {readonly id:string;readonly name?:string;readonly value:number|null;}
const sonificationFields=new Set<string>(['id','name','value','pitchValue','orderValue','durationMs','volume','pan','instrument','speech'] satisfies (keyof SonificationDatum)[]);
export interface SonificationOptions {
  readonly domain?:readonly [number,number];readonly scale?:'linear'|'logarithmic';
  readonly minFrequency?:number;readonly maxFrequency?:number;
  readonly noteDurationMs?:number;readonly gapMs?:number;
  readonly order?:'source'|'ascending'|'descending';readonly missing?:'skip'|'rest';
  readonly maxNotes?:number;readonly sampling?:'none'|'uniform';readonly maxDurationMs?:number;
  readonly instrument?:SonificationInstrument;
}
export interface SonificationEvent {
  readonly id:string;readonly name:string;readonly value:number|null;readonly sourceIndex:number;
  readonly startMs:number;readonly durationMs:number;readonly frequency:number|undefined;readonly pan:number;
  readonly pitchValue?:number|null;readonly volume?:number;readonly instrument?:SonificationInstrument;readonly speech?:string;
}
export interface SonificationTimeline {
  readonly events:readonly SonificationEvent[];readonly sourceCount:number;readonly omittedCount:number;
  readonly sampled:boolean;readonly domain:readonly [number,number]|undefined;readonly durationMs:number;
}
const option=(value:unknown,fallback:number,min:number,max:number,path:string):number=>{const result=value===undefined?fallback:finite(value,path);if(result<min||result>max)fail('INVALID_SONIFICATION_OPTION','Sonification option is outside its supported range.',path);return result;};

export function readSonificationInstrument(raw:unknown,path:string):SonificationInstrument|undefined{
  if(raw===undefined)return undefined;
  const instrument=record(raw,path),{waveform,harmonics,attackMs,releaseMs,midiProgram}=instrument;
  for(const key of Object.keys(instrument))if(key!=='waveform'&&key!=='harmonics'&&key!=='attackMs'&&key!=='releaseMs'&&key!=='midiProgram')fail('INVALID_SONIFICATION_INSTRUMENT','Unknown instrument parameter.',path+'.'+key);
  if(waveform!==undefined&&waveform!=='sine'&&waveform!=='square'&&waveform!=='sawtooth'&&waveform!=='triangle')fail('INVALID_SONIFICATION_INSTRUMENT','Expected a supported oscillator waveform.',path+'.waveform');
  const result:{
    waveform?:SonificationWaveform;harmonics?:readonly number[];attackMs?:number;releaseMs?:number;midiProgram?:number;
  }={};
  if(waveform!==undefined)result.waveform=waveform;
  if(harmonics!==undefined){
    if(waveform!==undefined)fail('INVALID_SONIFICATION_INSTRUMENT','Choose a waveform or harmonic synthesis.',path);
    const amplitudes=array(harmonics,path+'.harmonics',32).map((amplitude,index)=>finite(amplitude,path+'.harmonics['+index+']'));
    const total=amplitudes.reduce((sum,amplitude)=>sum+Math.abs(amplitude),0);
    if(total<=0||total>1)fail('INVALID_SONIFICATION_INSTRUMENT','The sum of absolute harmonic amplitudes must be greater than zero and at most one.',path+'.harmonics');
    result.harmonics=amplitudes;
  }
  if(attackMs!==undefined)result.attackMs=option(attackMs,5,0,10000,path+'.attackMs');
  if(releaseMs!==undefined)result.releaseMs=option(releaseMs,5,0,10000,path+'.releaseMs');
  if(midiProgram!==undefined){
    const program=option(midiProgram,0,0,127,path+'.midiProgram');
    if(!Number.isInteger(program))fail('INVALID_SONIFICATION_INSTRUMENT','MIDI program must be an integer.',path+'.midiProgram');
    result.midiProgram=program;
  }
  return result;
}
function combineInstrument(base:SonificationInstrument|undefined,override:SonificationInstrument|undefined):SonificationInstrument|undefined{
  if(!base||!override)return override??base;
  const merged={...base,...override};
  if(override.harmonics!==undefined)delete merged.waveform;
  if(override.waveform!==undefined)delete merged.harmonics;
  return merged;
}

const pitchInput=(row:SonificationDatum)=>row.pitchValue===undefined?row.value:row.pitchValue;
const sortInput=(row:SonificationDatum)=>row.orderValue===undefined?pitchInput(row):row.orderValue;

/** An immutable numerical score. Playback is owned by an optional platform adapter. */
export function prepareSonificationTimeline(data:readonly SonificationDatum[],options:SonificationOptions={}):MapResult<SonificationTimeline>{return attempt(()=>{
  const o=record(options,'sonification'),scale=o.scale??'linear',order=o.order??'source',missing=o.missing??'skip',sampling=o.sampling??'none';
  if(scale!=='linear'&&scale!=='logarithmic')fail('INVALID_SONIFICATION_SCALE','Expected linear or logarithmic.','sonification.scale');
  if(order!=='source'&&order!=='ascending'&&order!=='descending')fail('INVALID_SONIFICATION_ORDER','Expected source, ascending or descending.','sonification.order');
  if(missing!=='skip'&&missing!=='rest')fail('INVALID_SONIFICATION_MISSING','Expected skip or rest.','sonification.missing');
  if(sampling!=='none'&&sampling!=='uniform')fail('INVALID_SONIFICATION_SAMPLING','Expected none or uniform.','sonification.sampling');
  const minFrequency=option(o.minFrequency,220,20,20000,'sonification.minFrequency'),maxFrequency=option(o.maxFrequency,880,20,20000,'sonification.maxFrequency'),noteDurationMs=option(o.noteDurationMs,120,10,10000,'sonification.noteDurationMs'),gapMs=option(o.gapMs,30,0,10000,'sonification.gapMs'),maxNotes=option(o.maxNotes,256,1,10000,'sonification.maxNotes'),maxDurationMs=option(o.maxDurationMs,60000,0,600000,'sonification.maxDurationMs');
  if(maxFrequency<=minFrequency)fail('INVALID_SONIFICATION_FREQUENCY','Maximum frequency must exceed minimum frequency.','sonification.maxFrequency');
  if(!Number.isInteger(maxNotes))fail('INVALID_SONIFICATION_NOTE_BUDGET','maxNotes must be an integer.','sonification.maxNotes');
  let domain:readonly [number,number]|undefined;
  if(o.domain!==undefined){const input=array(o.domain,'sonification.domain',2);if(input.length!==2)fail('INVALID_SONIFICATION_DOMAIN','Expected two domain bounds.','sonification.domain');const lo=finite(input[0],'sonification.domain[0]'),hi=finite(input[1],'sonification.domain[1]');if(lo>=hi)fail('INVALID_SONIFICATION_DOMAIN','Explicit domain must be increasing.','sonification.domain');domain=[lo,hi];}
  const instrument=readSonificationInstrument(o.instrument,'sonification.instrument');
  const source=array(data,'sonification.data'),ids=new Set<string>();let min=Infinity,max=-Infinity,count=0,variableDuration=false;
  // Validate/count before allocating ordered records or event objects. A failed budget does not copy every row.
  for(let i=0;i<source.length;i++){
    const path='sonification.data['+i+']',row=record(source[i],path,sonificationFields),id=text(row.id,path+'.id');if(ids.has(id))fail('DUPLICATE_SONIFICATION_ID','Source IDs must be unique.','sonification.data');ids.add(id);
    if(row.name!==undefined)text(row.name,path+'.name');
    const value=row.value===null?null:finite(row.value,path+'.value');
    const pitch=row.pitchValue===undefined?value:row.pitchValue===null?null:finite(row.pitchValue,path+'.pitchValue');
    if(row.orderValue!==undefined&&row.orderValue!==null)finite(row.orderValue,path+'.orderValue');
    option(row.pan,0,-1,1,path+'.pan');option(row.volume,1,0,1,path+'.volume');
    variableDuration=option(row.durationMs,noteDurationMs,10,10000,path+'.durationMs')!==noteDurationMs||variableDuration;
    readSonificationInstrument(row.instrument,path+'.instrument');
    if(row.speech!==undefined&&(typeof row.speech!=='string'||!row.speech.trim()||row.speech.length>4096))fail('INVALID_SONIFICATION_SPEECH_TEXT','Speech text must contain between 1 and 4096 characters.',path+'.speech');
    if(pitch!==null){if(scale==='logarithmic'&&pitch<=0)fail('INVALID_LOG_VALUE','Logarithmic sonification requires positive pitch inputs.',path+(row.pitchValue===undefined?'.value':'.pitchValue'));min=Math.min(min,pitch);max=Math.max(max,pitch);count++;}else if(missing==='rest')count++;
  }
  if(!domain&&min!==Infinity)domain=[min,max];if(scale==='logarithmic'&&domain&&domain[0]<=0)fail('INVALID_LOG_VALUE','Logarithmic sonification requires a positive domain.','sonification.domain');
  const sampled=count>maxNotes;if(sampled&&sampling!=='uniform')fail('SONIFICATION_NOTE_BUDGET','The score exceeds maxNotes. Enable uniform sampling explicitly or increase the note budget.','sonification.maxNotes');
  const emitted=Math.min(count,maxNotes),periodMs=noteDurationMs+gapMs;
  const fixedDuration=emitted?(emitted-1)*periodMs+noteDurationMs:0;
  if(!variableDuration&&fixedDuration>maxDurationMs)fail('SONIFICATION_DURATION_BUDGET','The score exceeds maxDurationMs.','sonification.maxDurationMs');
  let indices:number[]=[];
  if(order==='source'){
    let ordinal=0,target=0;for(let i=0;i<source.length&&target<emitted;i++){
      const row=source[i] as SonificationDatum;if(pitchInput(row)===null&&missing==='skip')continue;
      const wanted=sampled&&emitted>1?Math.round(target*(count-1)/(emitted-1)):target;
      if(ordinal===wanted){indices.push(i);target++;}ordinal++;
    }
  }else{
    for(let i=0;i<source.length;i++)if(pitchInput(source[i] as SonificationDatum)!==null||missing==='rest')indices.push(i);
    indices.sort((a,b)=>{const av=sortInput(source[a] as SonificationDatum),bv=sortInput(source[b] as SonificationDatum);if(av===null)return bv===null?a-b:1;if(bv===null)return -1;if(av===bv)return a-b;return order==='ascending'?(av<bv?-1:1):(av>bv?-1:1);});
    if(sampled){const selected:number[]=[];for(let i=0;i<emitted;i++)selected.push(indices[emitted===1?0:Math.round(i*(count-1)/(emitted-1))]!);indices=selected;}
  }
  const lo=domain?(scale==='logarithmic'?Math.log(domain[0]):domain[0]):0,hi=domain?(scale==='logarithmic'?Math.log(domain[1]):domain[1]):1,pitchRatio=maxFrequency/minFrequency;
  let end=0;
  const events:SonificationEvent[]=indices.map((sourceIndex,eventIndex)=>{
    const row=source[sourceIndex] as SonificationDatum,pitch=pitchInput(row);let frequency:number|undefined;
    if(pitch!==null){const transformed=scale==='logarithmic'?Math.log(pitch):pitch,span=hi-lo,t=hi===lo?.5:Math.max(0,Math.min(1,Number.isFinite(span)?(transformed-lo)/span:(transformed/2-lo/2)/(hi/2-lo/2)));frequency=t===0?minFrequency:t===1?maxFrequency:minFrequency*Math.pow(pitchRatio,t);}
    const startMs=variableDuration?(eventIndex===0?0:end+gapMs):eventIndex*periodMs,durationMs=row.durationMs??noteDurationMs;
    end=startMs+durationMs;
    if(end>maxDurationMs)fail('SONIFICATION_DURATION_BUDGET','The score exceeds maxDurationMs.','sonification.maxDurationMs');
    const voice=combineInstrument(instrument,readSonificationInstrument(row.instrument,'sonification.data['+sourceIndex+'].instrument'));
    return {
      id:row.id,name:row.name??row.id,value:row.value,sourceIndex,startMs,durationMs,frequency,pan:row.pan??0,
      ...(row.pitchValue!==undefined?{pitchValue:row.pitchValue}:{}),
      ...(row.volume!==undefined?{volume:row.volume}:{}),
      ...(voice?{instrument:voice}:{}),
      ...(row.speech!==undefined?{speech:row.speech}:{})
    };
  });
  return freeze({events,sourceCount:source.length,omittedCount:source.length-emitted,sampled,domain,durationMs:end});
});}
