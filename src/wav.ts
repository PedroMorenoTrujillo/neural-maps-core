import type {MapResult} from './types.js';
import {readSonificationInstrument} from './sonification.js';
import type {SonificationWaveform} from './sonification.js';
import {sonificationScoreTracks} from './sonification-composition.js';
import type {SonificationScore} from './sonification-composition.js';
import {array,attempt,fail,finite,record,text} from './validation.js';

export type SonificationWavWaveform=SonificationWaveform;
export interface SonificationWavOptions {
  readonly sampleRate?:number;readonly volume?:number;readonly waveform?:SonificationWavWaveform;
  readonly channels?:1|2;readonly maxBytes?:number;readonly fadeMs?:number;
}
interface RenderEvent {
  readonly first:number;readonly end:number;readonly frequency:number;readonly left:number;readonly right:number;
  readonly volume:number;readonly waveform:SonificationWaveform;readonly harmonics:readonly Readonly<{number:number;amplitude:number}>[]|undefined;readonly attackMs:number;readonly releaseMs:number;
}
const maxFileBytes=64*1024*1024;
const maxHarmonicSamples=32_000_000,maxMixedSamples=64_000_000,blockFrames=4096;
function option(raw:unknown,fallback:number,min:number,max:number,path:string,integer=false):number{
  const n=raw===undefined?fallback:finite(raw,path);if(n<min||n>max||integer&&!Number.isInteger(n))fail('INVALID_WAV_OPTION','WAV option is outside its supported range.',path);return n;
}
/**
 * Render a validated single or composed score into a portable RIFF/WAVE PCM16LE file.
 *
 * Defaults: 44,100 Hz, stereo, sine, volume 0.2, 5 ms attack/release fades and
 * a 64 MiB file budget. Starts/ends independently round to the nearest sample;
 * unresolved notes or quantized overlaps return diagnostics. Rest/gap/final-silence
 * samples stay zero. Stereo uses equal-power pan; mono has no spatial pan.
 *
 * Each note starts at phase zero. Waveforms are direct analytic oscillators, not
 * a promise of band-limited Web Audio synthesis. In particular, discontinuous
 * waveforms may have aliased harmonics even below the fundamental Nyquist limit.
 * Fades shrink symmetrically for short notes. No score or caller option is mutated.
 */
export function exportSonificationWav(timeline:SonificationScore,options:SonificationWavOptions={}):MapResult<Uint8Array>{return attempt(()=>{
  const config=record(options,'wav'),allowed=new Set(['sampleRate','volume','waveform','channels','maxBytes','fadeMs']);for(const name of Object.keys(config))if(!allowed.has(name))fail('UNKNOWN_WAV_OPTION','Unknown WAV option.','wav.'+name);
  const sampleRate=option(config.sampleRate,44100,8000,96000,'wav.sampleRate',true),volume=option(config.volume,.2,0,1,'wav.volume'),channels=option(config.channels,2,1,2,'wav.channels',true),maxBytes=option(config.maxBytes,maxFileBytes,44,maxFileBytes,'wav.maxBytes',true),fadeMs=option(config.fadeMs,5,0,10000,'wav.fadeMs'),waveform=config.waveform??'sine';
  if(waveform!=='sine'&&waveform!=='square'&&waveform!=='sawtooth'&&waveform!=='triangle')fail('INVALID_WAV_WAVEFORM','Expected sine, square, sawtooth or triangle.','wav.waveform');
  const tracks=sonificationScoreTracks(timeline),duration=finite(record(timeline,'timeline').durationMs,'timeline.durationMs');
  if(duration<0||duration>600000)fail('INVALID_WAV_TIMELINE','Invalid score duration or source metadata.','timeline');
  const samples=Math.round(duration*sampleRate/1000),blockAlign=channels*2,dataBytes=samples*blockAlign,totalBytes=44+dataBytes;
  // Validate sizes and plan rendering work before allocating PCM.
  if(!Number.isSafeInteger(samples)||!Number.isSafeInteger(totalBytes)||totalBytes>maxBytes)fail('WAV_BYTE_BUDGET','WAV exceeds maxBytes. Reduce duration, channels or sample rate explicitly.','wav.maxBytes');
  const render:RenderEvent[]=[];let harmonicSamples=0,mixedSamples=0;
  for(const track of tracks){
    const score=record(track.timeline,'timeline'),events=array(score.events,'timeline.events',10000),trackDuration=finite(score.durationMs,'timeline.durationMs'),sourceCount=finite(score.sourceCount,'timeline.sourceCount'),omittedCount=finite(score.omittedCount,'timeline.omittedCount');
    if(trackDuration<0||trackDuration>600000||!Number.isSafeInteger(sourceCount)||sourceCount<0||sourceCount>2_000_000||!Number.isSafeInteger(omittedCount)||omittedCount<0||omittedCount!==sourceCount-events.length||typeof score.sampled!=='boolean')fail('INVALID_WAV_TIMELINE','Invalid score duration or source metadata.','timeline');
    if(score.domain!==undefined){const domain=array(score.domain,'timeline.domain',2);if(domain.length!==2||finite(domain[0],'timeline.domain[0]')>finite(domain[1],'timeline.domain[1]'))fail('INVALID_WAV_TIMELINE','Expected a finite increasing or constant score domain.','timeline.domain');}
    if(!track.tone)continue;
    const ids=new Set<string>(),indices=new Set<number>(),epsilon=Math.max(1e-9,trackDuration*Number.EPSILON*8);let previousEnd=0,previousEncodedEnd=0;
    for(let i=0;i<events.length;i++){
      const path='timeline.events['+i+']',event=record(events[i],path),id=text(event.id,path+'.id'),sourceIndex=finite(event.sourceIndex,path+'.sourceIndex'),start=finite(event.startMs,path+'.startMs'),length=finite(event.durationMs,path+'.durationMs'),pan=finite(event.pan,path+'.pan');text(event.name,path+'.name');
      if(ids.has(id)||!Number.isSafeInteger(sourceIndex)||sourceIndex<0||sourceIndex>=sourceCount||indices.has(sourceIndex))fail('INVALID_WAV_IDENTITY','Score identities/source indices must remain unique and valid.',path);ids.add(id);indices.add(sourceIndex);
      if(start<0||length<=0||!Number.isFinite(start+length)||start+length>trackDuration+epsilon)fail('INVALID_WAV_TIMING','Score event exceeds its duration or has invalid timing.',path);
      if(start<previousEnd-epsilon)fail('WAV_OVERLAPPING_EVENTS','WAV tracks must remain ordered and monophonic, including rests.',path);previousEnd=start+length;
      if(pan<-1||pan>1)fail('INVALID_WAV_PAN','Score pan must be between minus one and one.',path+'.pan');
      const first=Math.round((track.offsetMs+start)*sampleRate/1000),end=Math.round((track.offsetMs+(start+length))*sampleRate/1000);
      if(first<previousEncodedEnd||end>samples)fail('WAV_TIMING_RESOLUTION','Sample-quantized events overlap within a track or exceed the score duration.',path);previousEncodedEnd=end;
      if(event.value!==null)finite(event.value,path+'.value');
      const pitch=event.pitchValue===undefined?event.value:event.pitchValue;
      const noteVolume=option(event.volume,1,0,1,path+'.volume');
      const instrument=readSonificationInstrument(event.instrument,path+'.instrument');
      if(pitch===null){if(event.frequency!==undefined)fail('INVALID_WAV_REST','A missing pitch input must remain a rest.',path+'.frequency');continue;}
      finite(pitch,path+'.pitchValue');const frequency=finite(event.frequency,path+'.frequency');if(frequency<=0)fail('INVALID_WAV_FREQUENCY','Frequency must be positive.',path+'.frequency');
      if(frequency>=sampleRate/2)fail('WAV_NYQUIST_LIMIT','Frequency reaches or exceeds the selected sample rate Nyquist limit.',path+'.frequency');
      if(end<=first)fail('WAV_TIMING_RESOLUTION','A note is shorter than the selected sample resolution.',path+'.durationMs');
      const angle=(pan+1)*Math.PI/4,left=pan===1?0:pan===-1?1:Math.cos(angle),right=pan===-1?0:pan===1?1:Math.sin(angle);
      const harmonics=instrument?.harmonics?.flatMap((amplitude,index)=>amplitude?[{number:index+1,amplitude}]:[]);
      if(harmonics&&frequency*harmonics[harmonics.length-1]!.number>=sampleRate/2)fail('WAV_NYQUIST_LIMIT','An instrument harmonic reaches or exceeds the selected sample rate Nyquist limit.',path+'.instrument.harmonics');
      const gain=volume*track.gain*noteVolume;
      if(!gain)continue;
      mixedSamples+=end-first;
      if(mixedSamples>maxMixedSamples)fail('WAV_MIX_BUDGET','Mixing exceeds the sample work budget. Shorten the score or reduce the sample rate.',path);
      if(harmonics)harmonicSamples+=(end-first)*harmonics.length;
      if(harmonicSamples>maxHarmonicSamples)fail('WAV_HARMONIC_BUDGET','Harmonic synthesis exceeds the sample work budget. Shorten the score or reduce harmonics/sample rate.',path+'.instrument.harmonics');
      render.push({first,end,frequency,left,right,volume:gain,waveform:instrument?.waveform??track.waveform??waveform,harmonics,attackMs:instrument?.attackMs??fadeMs,releaseMs:instrument?.releaseMs??fadeMs});
    }
  }
  const output=new Uint8Array(totalBytes),view=new DataView(output.buffer,output.byteOffset,output.byteLength),ascii=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)output[offset+i]=value.charCodeAt(i);};
  ascii(0,'RIFF');view.setUint32(4,totalBytes-8,true);ascii(8,'WAVE');ascii(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*blockAlign,true);view.setUint16(32,blockAlign,true);view.setUint16(34,16,true);ascii(36,'data');view.setUint32(40,dataBytes,true);
  if(!render.length)return output;
  const pcm=(value:number):number=>{const clipped=Math.max(-1,Math.min(1,value));return Math.round(clipped*(clipped<0?32768:32767));};
  const oscillate=(phase:number,shape:SonificationWaveform):number=>shape==='sine'?Math.sin(2*Math.PI*phase):shape==='square'?(phase<.5?1:-1):shape==='sawtooth'?2*phase-1:phase<.25?4*phase:phase<.75?2-4*phase:4*phase-4;
  if(tracks.length>1)render.sort((a,b)=>a.first-b.first);
  const mix=new Float64Array(blockFrames*channels);
  let active:RenderEvent[]=[],next=0;
  for(let blockStart=0;blockStart<samples&&(next<render.length||active.length);blockStart+=blockFrames){
    const blockEnd=Math.min(samples,blockStart+blockFrames);
    active=active.filter(event=>event.end>blockStart);
    while(next<render.length&&render[next]!.first<blockEnd)active.push(render[next++]!);
    if(!active.length)continue;
    mix.fill(0);
    for(const event of active){
      const count=event.end-event.first,attack=event.attackMs*sampleRate/1000,release=event.releaseMs*sampleRate/1000,scale=attack+release>count-1?(count-1)/(attack+release):1;
      const attackSamples=attack*scale,releaseSamples=release*scale,increment=event.frequency/sampleRate;
      const first=Math.max(blockStart,event.first),end=Math.min(blockEnd,event.end);
      for(let absolute=first;absolute<end;absolute++){
        const index=absolute-event.first,rawPhase=index*increment,phase=rawPhase-Math.floor(rawPhase);
        const envelope=Math.min(1,attackSamples?index/attackSamples:1,releaseSamples?(count-1-index)/releaseSamples:1);
        const offset=(absolute-blockStart)*channels;
        let sample=0;
        if(event.harmonics){
          for(const harmonic of event.harmonics)sample+=harmonic.amplitude*Math.sin(2*Math.PI*phase*harmonic.number);
        }else sample=oscillate(phase,event.waveform);
        const value=sample*event.volume*envelope;
        mix[offset]=mix[offset]!+(channels===1?value:value*event.left);
        if(channels===2)mix[offset+1]=mix[offset+1]!+value*event.right;
      }
    }
    for(let offset=0;offset<(blockEnd-blockStart)*channels;offset++)
      view.setInt16(44+blockStart*blockAlign+offset*2,pcm(mix[offset]!),true);
  }
  return output;
});}
