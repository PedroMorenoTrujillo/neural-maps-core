import type {PointAppearance,PointPresentation} from './types.js';
import type {PointSymbol} from './symbols.js';
import {pointSymbols} from './symbols.js';
import {isPreparedPointSymbol} from './symbol-resource.js';
import {isPreparedPointImage} from './image-symbol.js';
import {finite,fail} from './validation.js';
import {color} from './color.js';
const number=(value:unknown,fallback:number,path:string,min:number,max:number)=>{const result=value===undefined?fallback:finite(value,path);if(result<min||result>max)fail('INVALID_POINT_OPTION','Point option outside its supported range.',path);return result;};
export const pointSymbolOption=(value:unknown,path:string):PointSymbol=>{if(!(typeof value==='string'?pointSymbols.includes(value as typeof pointSymbols[number]):isPreparedPointSymbol(value)||isPreparedPointImage(value)))fail('INVALID_POINT_SYMBOL','Unsupported point symbol.',path);return value as PointSymbol;};
export const pointRotationOption=(value:unknown,path:string)=>{const angle=number(value,0,path,-360,360);return (angle%360+360)%360;};
export function pointClassName(value:unknown,path:string):string{if(typeof value!=='string'||value.length>256)fail('INVALID_POINT_CLASS','Expected at most eight bounded CSS identifier tokens.',path);const tokens=value.trim().split(/\s+/);if(tokens.length>8||tokens.some(token=>!/^(?:[_A-Za-z]|-[_A-Za-z]|--)[-_A-Za-z0-9]*$/.test(token)))fail('INVALID_POINT_CLASS','Expected at most eight bounded CSS identifier tokens.',path);return tokens.join(' ');}
/** One source/cluster appearance validator; symbol ownership remains in its existing modules. */
export function pointAppearance(input:Record<string,unknown>,path:string,type:'point'|'bubble'):PointAppearance{
  if(type==='bubble'&&input.radius!==undefined)fail('BUBBLE_RADIUS_OVERRIDE','Bubble radius is derived from value; individual pixel radius is only supported for regular points.',path+'.radius');
  return {...(input.radius===undefined?{}:{radius:number(input.radius,0,path+'.radius',0,256)}),...(input.stroke===undefined?{}:{stroke:color(input.stroke,path+'.stroke')}),...(input.strokeWidth===undefined?{}:{strokeWidth:number(input.strokeWidth,0,path+'.strokeWidth',0,32)}),...(input.opacity===undefined?{}:{opacity:number(input.opacity,0,path+'.opacity',0,1)}),...(input.symbol===undefined?{}:{symbol:pointSymbolOption(input.symbol,path+'.symbol')}),...(input.rotation===undefined?{}:{rotation:pointRotationOption(input.rotation,path+'.rotation')}),...(input.className===undefined?{}:{className:pointClassName(input.className,path+'.className')})};
}
const renderHints=new WeakMap<object,PointPresentation>();
/** Stable minimal metadata; never retain source records in the returned hint. */
export function pointPresentation(point:PointPresentation):PointPresentation|undefined{
  if(point.className===undefined&&point.clusterLabel===undefined)return;let hint=renderHints.get(point);if(!hint){hint=Object.freeze({...(point.className===undefined?{}:{className:point.className}),...(point.clusterLabel===undefined?{}:{clusterLabel:point.clusterLabel})});renderHints.set(point,hint);}return hint;
}
