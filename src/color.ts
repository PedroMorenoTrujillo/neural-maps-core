import type {ColorScale,ColorStop} from './types.js';
import {array,fail,finite,freeze,record,text} from './validation.js';
import {compileClassLookup,lookupClass} from './class-lookup.js';
export const isHex=(value:unknown):value is string=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export function color(value:unknown,path:string):string{if(!isHex(value))fail('INVALID_COLOR','Colors must use six-digit HEX notation.',path);return value;}
const mix=(a:string,b:string,t:number)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('');
/** Compile once per value/style update, rather than parsing colors per vertex. */
export function compileColorScale(options:ColorScale={},values:readonly number[]=[]){
  const o=record(options,'colorScale'),missing=color(o.missingColor??'#dce4ee','colorScale.missingColor');
  const type=o.type??'linear';if(type!=='linear'&&type!=='logarithmic')fail('INVALID_SCALE','Unsupported scale type.','colorScale.type');
  const reversed=o.reversed??false;if(typeof reversed!=='boolean')fail('INVALID_SCALE','reversed must be boolean.','colorScale.reversed');
  let domain:readonly [number,number]|undefined;
  if(o.domain!==undefined){const d=array(o.domain,'colorScale.domain',2);if(d.length!==2)fail('INVALID_DOMAIN','Color domain must contain two bounds.','colorScale.domain');const lo=finite(d[0],'colorScale.domain[0]'),hi=finite(d[1],'colorScale.domain[1]');if(lo>=hi)fail('INVALID_DOMAIN','Color domain must be increasing.','colorScale.domain');domain=[lo,hi];}
  let min=Infinity,max=-Infinity,nonpositive=false;const checkedValues=array(values,'colorScale.values');for(let i=0;i<checkedValues.length;i++){const value=finite(checkedValues[i],'colorScale.values['+i+']');min=Math.min(min,value);max=Math.max(max,value);if(value<=0)nonpositive=true;}
  if(!domain&&min!==Infinity)domain=[min,max];
  if(type==='logarithmic'&&((domain&&domain[0]<=0)||nonpositive))fail('INVALID_LOG_VALUE','Logarithmic colors require positive values.','colorScale');
  const colors=o.colors===undefined?undefined:array(o.colors,'colorScale.colors',2);if(colors&&colors.length!==2)fail('INVALID_COLORS','Expected exactly two gradient colors.','colorScale.colors');
  if(colors){color(colors[0],'colorScale.colors[0]');color(colors[1],'colorScale.colors[1]');}
  const stops:ColorStop[]=(o.stops===undefined?[{offset:0,color:colors?.[0]??'#e2edff'},{offset:1,color:colors?.[1]??'#1559cf'}]:array(o.stops,'colorScale.stops',10000)).map((raw,i)=>{const s=record(raw,'colorScale.stops['+i+']');return {offset:finite(s.offset,'colorScale.stops['+i+'].offset'),color:color(s.color,'colorScale.stops['+i+'].color')};});
  if(stops.length<2||stops[0]?.offset!==0||stops.at(-1)?.offset!==1||stops.some((s,i)=>s.offset<0||s.offset>1||i>0&&s.offset<=stops[i-1]!.offset))fail('INVALID_STOPS','Stops must increase strictly from zero to one.','colorScale.stops');
  const classes=o.classes===undefined?undefined:array(o.classes,'colorScale.classes',10000).map((raw,i)=>{const c=record(raw,'colorScale.classes['+i+']'),from=c.from===undefined?-Infinity:finite(c.from,'colorScale.classes.from'),to=c.to===undefined?Infinity:finite(c.to,'colorScale.classes.to');if(from>to)fail('INVALID_CLASS','Class bounds must be increasing.','colorScale.classes['+i+']');return {from,to,color:color(c.color,'colorScale.classes.color'),name:c.name===undefined?undefined:text(c.name,'colorScale.classes.name')};});
  if(classes&&!classes.length)fail('INVALID_CLASS','At least one class is required.','colorScale.classes');
  const classLookup=classes?compileClassLookup(classes):undefined;
  const classIndexAt=(value:number):number|undefined=>{const index=classLookup?lookupClass(classLookup,value):-1;return index<0?undefined:index;};
  const visibleStops=reversed?stops.slice().reverse().map(stop=>({offset:1-stop.offset,color:stop.color})):stops;
  const transform=type==='logarithmic'?Math.log:(v:number)=>v;
  const lo=domain?transform(domain[0]):0,hi=domain?transform(domain[1]):1;
  const offsetAt=(value:number):number=>{if(hi===lo)return .5;const v=transform(value),span=hi-lo;return Math.max(0,Math.min(1,Number.isFinite(span)?(v-lo)/span:(v/2-lo/2)/(hi/2-lo/2)));};
  return freeze({domain,type:type as 'linear'|'logarithmic',reversed,stops:visibleStops,classes,missing,offsetAt,classIndexAt,
    at(value:number|null):string{
      if(value===null)return missing;
      // Inclusive class boundaries use first-match precedence, including zero.
      if(classes)return classes[lookupClass(classLookup!,value)]?.color??missing;
      const t=offsetAt(value);
      // Keep end colors exact when reversing tiny offsets rounds adjacent stops together.
      if(t===0)return visibleStops[0]!.color.toLowerCase();if(t===1)return visibleStops.at(-1)!.color.toLowerCase();
      let left=1,right=visibleStops.length-1;while(left<right){const mid=(left+right)>>>1;if(visibleStops[mid]!.offset<t)left=mid+1;else right=mid;}const i=left;
      const a=visibleStops[i-1]!,b=visibleStops[i]!;return mix(a.color,b.color,(t-a.offset)/(b.offset-a.offset));
    },
  });
}
