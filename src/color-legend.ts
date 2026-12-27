import type {ColorScale,ColorStop,MapResult} from './types.js';
import {compileColorScale} from './color.js';
import {array,attempt,fail,finite,freeze,record} from './validation.js';

export interface ColorScaleDescriptionOptions {
  readonly tickCount?:number;
  /** Explicit values are sorted by value; duplicates and out-of-domain values are invalid. */
  readonly tickValues?:readonly number[];
}
export interface ColorScaleTick {readonly value:number;readonly offset:number;readonly color:string;}
export interface ColorScaleClass {readonly index:number;readonly from:number|undefined;readonly to:number|undefined;readonly name:string|undefined;readonly color:string;}
export interface ColorScaleDescription {
  readonly kind:'gradient'|'classes';readonly type:'linear'|'logarithmic';
  readonly domain:readonly [number,number]|undefined;readonly reversed:boolean;
  /** Visible palette in increasing-value order. Constant domains have a uniform palette. */
  readonly stops:readonly ColorStop[];readonly ticks:readonly ColorScaleTick[];
  /** Class order is first-match order, including shared inclusive boundaries. */
  readonly classes:readonly ColorScaleClass[];readonly missingColor:string;
}

/** Renderer-neutral legend information from the same compiler that colors map geometry. */
export function describeColorScale(options:ColorScale={},values:readonly number[]=[],settings:ColorScaleDescriptionOptions={}):MapResult<ColorScaleDescription>{return attempt(()=>{
  const compiled=compileColorScale(options,values),o=record(settings,'colorLegend'),count=o.tickCount===undefined?5:finite(o.tickCount,'colorLegend.tickCount');
  if(!Number.isInteger(count)||count<2||count>20)fail('INVALID_TICK_COUNT','tickCount must be an integer from 2 through 20.','colorLegend.tickCount');
  const domain=compiled.domain,tickValues:number[]=[];
  if(o.tickValues!==undefined){
    const seen=new Set<number>();for(const [i,raw] of array(o.tickValues,'colorLegend.tickValues',100).entries()){const value=finite(raw,'colorLegend.tickValues['+i+']');if(!domain||value<domain[0]||value>domain[1]||seen.has(value))fail('INVALID_TICK_VALUE','Explicit ticks must be distinct values inside the color domain.','colorLegend.tickValues['+i+']');seen.add(value);tickValues.push(value);}tickValues.sort((a,b)=>a<b?-1:a>b?1:0);
  }else if(domain){
    if(domain[0]===domain[1])tickValues.push(domain[0]);else for(let i=0;i<count;i++){const t=i/(count-1),value=i===0?domain[0]:i===count-1?domain[1]:compiled.type==='logarithmic'?Math.exp(Math.log(domain[0])*(1-t)+Math.log(domain[1])*t):domain[0]*(1-t)+domain[1]*t;if(tickValues.at(-1)!==value)tickValues.push(value);}
  }
  const classes=compiled.classes?.map((c,index)=>({index,from:Number.isFinite(c.from)?c.from:undefined,to:Number.isFinite(c.to)?c.to:undefined,name:c.name,color:c.color}))??[];
  let stops:readonly ColorStop[]=compiled.classes?[]:compiled.stops;
  if(!compiled.classes&&domain&&domain[0]===domain[1]){const color=compiled.at(domain[0]);stops=[{offset:0,color},{offset:1,color}];}
  return freeze({kind:compiled.classes?'classes' as const:'gradient' as const,type:compiled.type,domain,reversed:compiled.reversed,stops,ticks:tickValues.map(value=>({value,offset:compiled.offsetAt(value),color:compiled.at(value)})),classes,missingColor:compiled.missing});
});}
