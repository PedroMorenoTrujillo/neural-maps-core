import type {BubbleRadius,MapResult,PointDatum,PreparedPointLayer} from './types.js';
import {array,attempt,fail,finite,freeze,record} from './validation.js';

export interface BubbleViewport {readonly width:number;readonly height:number;}
export interface ResolvedBubbleRadii {readonly minRadius:number;readonly maxRadius:number;}
export interface BubbleSizeSettings {readonly sizeThreshold:number;readonly sizeByAbsoluteValue:boolean;readonly negativePolicy:'reject'|'absolute'|'hide';}
/** Values are source measurements; the magnitude is presentation, never a replacement datum. */
export function bubbleMagnitude(value:number,settings:Pick<BubbleSizeSettings,'sizeThreshold'|'sizeByAbsoluteValue'>):number{
 const delta=value-settings.sizeThreshold,magnitude=settings.sizeByAbsoluteValue?Math.abs(delta):delta;
 if(!Number.isFinite(magnitude))fail('BUBBLE_SIZE_OVERFLOW','A bubble value is too far from its sizing threshold.','points.value');return magnitude;
}
export function bubbleRadiusOption(value:unknown,fallback:number,path:string):BubbleRadius{
 if(value===undefined)return fallback;
 if(typeof value==='string'){
  if(value.length>32||!/^\d+(?:\.\d+)?%$/.test(value)||Number(value.slice(0,-1))>100)fail('INVALID_RADIUS','A relative radius must be a percentage from 0% through 100%.',path);
  return value as `${number}%`;
 }
 const number=finite(value,path);if(number<0||number>256)fail('INVALID_RADIUS','A pixel radius must be from 0 through 256.',path);return number;
}
export function resolveBubbleRadiusInputs(minRadius:BubbleRadius,maxRadius:BubbleRadius,viewport?:BubbleViewport):ResolvedBubbleRadii{
 let base=0;if(typeof minRadius==='string'||typeof maxRadius==='string'){
  if(!viewport)fail('BUBBLE_VIEWPORT_REQUIRED','Relative bubble radii require the owning viewport width and height.','bubbleScale.viewport');
  const view=record(viewport,'bubbleScale.viewport'),width=finite(view.width,'bubbleScale.width'),height=finite(view.height,'bubbleScale.height');if(width<=0||height<=0||width>10000||height>10000)fail('INVALID_BUBBLE_VIEWPORT','Bubble viewport dimensions must be greater than zero and at most 10000.','bubbleScale.viewport');base=Math.min(width,height);
 }
 const min=typeof minRadius==='number'?minRadius:base*Number(minRadius.slice(0,-1))/100,max=typeof maxRadius==='number'?maxRadius:base*Number(maxRadius.slice(0,-1))/100;
 if(max<min)fail('INVALID_RADIUS','Maximum bubble radius is smaller than the minimum in this viewport.','bubbleScale.maxRadius');return Object.freeze({minRadius:min,maxRadius:max});
}
/** Resolve percentages against this view, independently from camera zoom and other insets. */
export function resolveBubbleRadii(layer:Pick<PreparedPointLayer,'minRadius'|'maxRadius'>,viewport?:BubbleViewport):MapResult<ResolvedBubbleRadii>{return attempt(()=>{
 const input=record(layer,'bubbleScale'),min=bubbleRadiusOption(input.minRadius,3,'bubbleScale.minRadius'),max=bubbleRadiusOption(input.maxRadius,24,'bubbleScale.maxRadius');return resolveBubbleRadiusInputs(min,max,viewport);
});}
export function bubbleDomains(points:readonly Pick<PointDatum,'value'>[],settings:BubbleSizeSettings,explicit?:unknown):Readonly<{sizeDomain:readonly [number,number]|undefined;sizeValueDomain:readonly [number,number]|undefined}>{
 let valueLo=Infinity,valueHi=-Infinity,lo=Infinity,hi=-Infinity;
 for(const point of points){
  const value=point.value;if(value===null||value===undefined)continue;valueLo=Math.min(valueLo,value);valueHi=Math.max(valueHi,value);
  if(value<settings.sizeThreshold){if(settings.negativePolicy==='reject')fail('NEGATIVE_BUBBLE','Bubble values below the size threshold are rejected.','points.value');if(settings.negativePolicy==='hide')continue;}
  const magnitude=bubbleMagnitude(value,settings);lo=Math.min(lo,magnitude);hi=Math.max(hi,magnitude);
 }
 if(explicit!==undefined){
  const input=array(explicit,'options.sizeDomain',2);if(input.length!==2)fail('INVALID_SIZE_DOMAIN','Size domain needs exactly two sizing-coordinate bounds.','options.sizeDomain');
  const first=finite(input[0],'sizeDomain[0]'),last=finite(input[1],'sizeDomain[1]');if(last<=first||(settings.sizeByAbsoluteValue||settings.negativePolicy!=='absolute')&&first<0)fail('INVALID_SIZE_DOMAIN','Size domain must increase and respect the signed/absolute sizing policy.','options.sizeDomain');
  lo=first;hi=last;
 }
 return freeze({sizeDomain:lo===Infinity?undefined:[lo,hi] as const,sizeValueDomain:valueLo===Infinity?undefined:[valueLo,valueHi] as const});
}
