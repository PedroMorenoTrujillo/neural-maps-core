import type {MapResult,PreparedPointLayer,BubbleRadius} from './types.js';
import type {PointSymbol} from './symbols.js';
import {pointSymbols} from './symbols.js';
import {isPreparedPointSymbol} from './symbol-resource.js';
import {isPreparedPointImage} from './image-symbol.js';
import {color} from './color.js';
import {array,attempt,fail,finite,freeze,record} from './validation.js';
import {bubbleMagnitude,bubbleRadiusOption,resolveBubbleRadiusInputs} from './bubble-sizing.js';
import type {BubbleViewport} from './bubble-sizing.js';

export interface BubbleScaleDescriptionOptions {
  /** Owning view dimensions, required only when a radius is a percentage. */
  readonly width?:number;readonly height?:number;
  /** One through ten evenly spaced magnitude values, before duplicate removal. */
  readonly tickCount?:number;
  /** Original signed values. Values must be distinct and represented by the size domain. */
  readonly tickValues?:readonly number[];
}
export interface BubbleScaleTick {readonly value:number;readonly magnitude:number;readonly radius:number;readonly color:string;readonly negative:boolean;}
export interface BubbleScaleDescription {
  readonly layerId:string;readonly name:string;readonly domain:readonly [number,number]|undefined;
  readonly sizeBy:'area'|'radius';readonly minRadius:number;readonly maxRadius:number;
  readonly sizeThreshold:number;readonly sizeByAbsoluteValue:boolean;readonly valueDomain:readonly [number,number]|undefined;
  readonly negativePolicy:'reject'|'absolute'|'hide';readonly symbol:PointSymbol;readonly rotation:number;
  readonly color:string;readonly negativeColor:string;readonly opacity:number;readonly stroke:string;readonly strokeWidth:number;
  readonly ticks:readonly BubbleScaleTick[];
  readonly sourceCount:number;readonly representedCount:number;readonly missingCount:number;
  readonly zeroCount:number;readonly negativeCount:number;readonly hiddenNegativeCount:number;readonly styledPointCount:number;
}
export type BubbleRadiusScale=Pick<PreparedPointLayer,'minRadius'|'maxRadius'|'sizeDomain'|'sizeBy'|'negativePolicy'>&Partial<Pick<PreparedPointLayer,'sizeThreshold'|'sizeByAbsoluteValue'>>;

/** Shared bubble sizing, in display pixels. Null and explicitly hidden negatives have no glyph. */
export function bubbleRadius(scale:BubbleRadiusScale,value:number|null|undefined,viewport?:BubbleViewport):number {
  const threshold=scale.sizeThreshold??0,absolute=scale.sizeByAbsoluteValue??scale.negativePolicy==='absolute';
  if(value===undefined||value===null||value<threshold&&scale.negativePolicy!=='absolute')return 0;
  const delta=value-threshold,magnitude=absolute?Math.abs(delta):delta,domain=scale.sizeDomain;if(!Number.isFinite(magnitude))fail('BUBBLE_SIZE_OVERFLOW','A bubble value is too far from its sizing threshold.','points.value');
  let min:number,max:number;if(typeof scale.minRadius==='number'&&typeof scale.maxRadius==='number'){min=scale.minRadius;max=scale.maxRadius;}else{const radii=resolveBubbleRadiusInputs(scale.minRadius,scale.maxRadius,viewport);min=radii.minRadius;max=radii.maxRadius;}
  const span=domain?domain[1]-domain[0]:0,ratio=domain?(Number.isFinite(span)?(magnitude-domain[0])/span:(magnitude/2-domain[0]/2)/(domain[1]/2-domain[0]/2)):.5;
  const t=magnitude===0&&(absolute||scale.negativePolicy!=='absolute')?0:domain&&domain[0]!==domain[1]?Math.max(0,Math.min(1,ratio)):.5;
  return scale.sizeBy==='radius'?min+t*(max-min):Math.sqrt(min**2+t*(max**2-min**2));
}
interface Source extends Omit<BubbleScaleDescription,'ticks'> {}
interface SourceMetadata extends Omit<Source,'minRadius'|'maxRadius'> {readonly minRadius:BubbleRadius;readonly maxRadius:BubbleRadius;}
// Source counts/domains are viewport-independent. Resize resolves only two radii.
const sourceCache=new WeakMap<PreparedPointLayer,SourceMetadata>();
function resolveSource(source:SourceMetadata,viewport?:BubbleViewport):Source{return Object.freeze({...source,...resolveBubbleRadiusInputs(source.minRadius,source.maxRadius,viewport)});}
const bounded=(value:unknown,path:string,min:number,max:number)=>{const n=finite(value,path);if(n<min||n>max)fail('INVALID_BUBBLE_LEGEND','Bubble scale option outside its range.',path);return n;};
function sourceOf(layer:PreparedPointLayer,viewport?:BubbleViewport):Source {
  const cached=sourceCache.get(layer);if(cached)return resolveSource(cached,viewport);
  const p=record(layer,'bubbleScale');if(p.schema!=='neural-map-points/1'||p.type!=='bubble')fail('INVALID_BUBBLE_LAYER','Expected a prepared bubble layer.','bubbleScale');
  for(const key of ['id','name'] as const)if(typeof p[key]!=='string'||!p[key])fail('INVALID_BUBBLE_LEGEND','Expected layer identity and name.','bubbleScale.'+key);
  const minRadius=bubbleRadiusOption(p.minRadius,3,'bubbleScale.minRadius'),maxRadius=bubbleRadiusOption(p.maxRadius,24,'bubbleScale.maxRadius'),sizeThreshold=p.sizeThreshold===undefined?0:finite(p.sizeThreshold,'bubbleScale.sizeThreshold');
  if(p.sizeByAbsoluteValue!==undefined&&typeof p.sizeByAbsoluteValue!=='boolean')fail('INVALID_BUBBLE_LEGEND','sizeByAbsoluteValue must be boolean.','bubbleScale.sizeByAbsoluteValue');const sizeByAbsoluteValue=p.sizeByAbsoluteValue??p.negativePolicy==='absolute';resolveBubbleRadiusInputs(minRadius,maxRadius,viewport);
  if(p.sizeBy!=='area'&&p.sizeBy!=='radius'||!['reject','absolute','hide'].includes(String(p.negativePolicy)))fail('INVALID_BUBBLE_LEGEND','Invalid bubble size or negative policy.','bubbleScale');
  let domain:readonly [number,number]|undefined;
  if(p.sizeDomain!==undefined){const d=array(p.sizeDomain,'bubbleScale.sizeDomain',2);if(d.length!==2)fail('INVALID_BUBBLE_LEGEND','Expected two domain bounds.','bubbleScale.sizeDomain');const lo=finite(d[0],'bubbleScale.sizeDomain[0]'),hi=finite(d[1],'bubbleScale.sizeDomain[1]');if(hi<lo||(sizeByAbsoluteValue||p.negativePolicy!=='absolute')&&lo<0)fail('INVALID_BUBBLE_LEGEND','Invalid derived size domain.','bubbleScale.sizeDomain');domain=[lo,hi];}
  if(!(typeof p.symbol==='string'?pointSymbols.includes(p.symbol as typeof pointSymbols[number]):isPreparedPointSymbol(p.symbol)||isPreparedPointImage(p.symbol)))fail('INVALID_BUBBLE_LEGEND','Invalid bubble symbol.','bubbleScale.symbol');
  const rotation=finite(p.rotation,'bubbleScale.rotation'),opacity=bounded(p.opacity,'bubbleScale.opacity',0,1),strokeWidth=bounded(p.strokeWidth,'bubbleScale.strokeWidth',0,32),baseColor=color(p.color,'bubbleScale.color'),negativeColor=p.negativeColor===undefined?baseColor:color(p.negativeColor,'bubbleScale.negativeColor'),stroke=color(p.stroke,'bubbleScale.stroke');
  let valueDomain:readonly [number,number]|undefined;if(p.sizeValueDomain!==undefined){const d=array(p.sizeValueDomain,'bubbleScale.sizeValueDomain',2);if(d.length!==2)fail('INVALID_BUBBLE_LEGEND','Expected two original value bounds.','bubbleScale.sizeValueDomain');const lo=finite(d[0],'bubbleScale.sizeValueDomain[0]'),hi=finite(d[1],'bubbleScale.sizeValueDomain[1]');if(hi<lo)fail('INVALID_BUBBLE_LEGEND','Original value bounds must increase.','bubbleScale.sizeValueDomain');valueDomain=[lo,hi];}
  const points=array(p.points,'bubbleScale.points'),negativePolicy=p.negativePolicy as Source['negativePolicy'];let missingCount=0,zeroCount=0,negativeCount=0,hiddenNegativeCount=0,styledPointCount=0,lo=Infinity,hi=-Infinity,valueLo=Infinity,valueHi=-Infinity,immutable=Object.isFrozen(layer)&&Object.isFrozen(points)&&(p.sizeDomain===undefined||Object.isFrozen(p.sizeDomain))&&(p.sizeValueDomain===undefined||Object.isFrozen(p.sizeValueDomain));
  for(let index=0;index<points.length;index++){
    const point=record(points[index],'bubbleScale.points['+index+']');immutable=immutable&&Object.isFrozen(points[index]);
    if(point.color!==undefined||point.symbol!==undefined||point.rotation!==undefined||point.stroke!==undefined||point.strokeWidth!==undefined||point.opacity!==undefined)styledPointCount++;
    if(point.value===null||point.value===undefined){missingCount++;continue;}const value=finite(point.value,'bubbleScale.points['+index+'].value');
    valueLo=Math.min(valueLo,value);valueHi=Math.max(valueHi,value);if(value===0)zeroCount++;if(value<sizeThreshold){negativeCount++;if(negativePolicy==='reject')fail('NEGATIVE_BUBBLE','Bubble values below the size threshold are rejected.','bubbleScale.points['+index+'].value');if(negativePolicy==='hide'){hiddenNegativeCount++;continue;}}
    const magnitude=bubbleMagnitude(value,{sizeThreshold,sizeByAbsoluteValue});lo=Math.min(lo,magnitude);hi=Math.max(hi,magnitude);
  }
  if(domain===undefined&&lo!==Infinity)domain=[lo,hi];if(valueDomain===undefined&&valueLo!==Infinity)valueDomain=[valueLo,valueHi];
  const source:SourceMetadata=freeze({layerId:p.id as string,name:p.name as string,domain,valueDomain,sizeThreshold,sizeByAbsoluteValue,sizeBy:p.sizeBy as Source['sizeBy'],minRadius,maxRadius,negativePolicy,symbol:p.symbol as PointSymbol,rotation,color:baseColor,negativeColor,opacity,stroke,strokeWidth,sourceCount:points.length,representedCount:points.length-missingCount-hiddenNegativeCount,missingCount,zeroCount,negativeCount,hiddenNegativeCount,styledPointCount});
  if(immutable)sourceCache.set(layer,source);return resolveSource(source,viewport);
}
/** Immutable, renderer-neutral reference sizes. Original point identities and values remain unchanged. */
export function describeBubbleScale(layer:PreparedPointLayer,options:BubbleScaleDescriptionOptions={}):MapResult<BubbleScaleDescription>{return attempt(()=>{
  const settings=record(options,'bubbleLegend'),viewport=settings.width===undefined&&settings.height===undefined?undefined:{width:finite(settings.width,'bubbleLegend.width'),height:finite(settings.height,'bubbleLegend.height')},source=sourceOf(layer,viewport),count=settings.tickCount===undefined?3:finite(settings.tickCount,'bubbleLegend.tickCount');
  if(!Number.isInteger(count)||count<1||count>10)fail('INVALID_BUBBLE_TICK_COUNT','tickCount must be an integer from one through ten.','bubbleLegend.tickCount');
  const domain=source.domain,values:number[]=[];
  if(settings.tickValues!==undefined){const seen=new Set<number>();for(const [index,raw] of array(settings.tickValues,'bubbleLegend.tickValues',20).entries()){
    const value=finite(raw,'bubbleLegend.tickValues['+index+']'),magnitude=bubbleMagnitude(value,source);
    if(seen.has(value)||!domain||magnitude<domain[0]||magnitude>domain[1]||value<source.sizeThreshold&&source.negativePolicy!=='absolute')fail('INVALID_BUBBLE_TICK_VALUE','Explicit values must be distinct, visible and inside the sizing domain.','bubbleLegend.tickValues['+index+']');
    seen.add(value);values.push(value);
  }values.sort((a,b)=>a<b?-1:a>b?1:0);}
  else if(domain){
    // Automatic references use one real side of the threshold; signed caller ticks can show both.
    const upper=source.valueDomain?.[1]??source.sizeThreshold,sign=source.sizeByAbsoluteValue&&source.sizeThreshold!==0&&upper<source.sizeThreshold?-1:1;
    const original=(magnitude:number)=>{const value=source.sizeThreshold+sign*magnitude;if(!Number.isFinite(value))fail('BUBBLE_SIZE_OVERFLOW','A reference value exceeds the finite source value range.','bubbleLegend');return value;};
    const magnitudeAt=(t:number)=>t===0?domain[0]:t===1?domain[1]:domain[0]*(1-t)+domain[1]*t;
    if(domain[0]===domain[1])values.push(original(domain[0]));else if(count===1)values.push(original(magnitudeAt(.5)));else for(let i=0;i<count;i++){const value=original(magnitudeAt(i/(count-1)));if(values.at(-1)!==value)values.push(value);}
    values.sort((a,b)=>a<b?-1:a>b?1:0);
  }
  return freeze({...source,ticks:values.map(value=>({value,magnitude:bubbleMagnitude(value,source),radius:bubbleRadius({...source,sizeDomain:domain},value),color:value<source.sizeThreshold?source.negativeColor:source.color,negative:value<source.sizeThreshold}))});
});}
