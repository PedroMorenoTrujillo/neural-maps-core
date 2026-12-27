import type {RouteAppearance,RouteEndpointStyle,PreparedRouteEndpointStyle,PreparedRouteLayer,RouteMarkerType} from './types.js';
import {array,record,finite,fail,freeze} from './validation.js';
import {color} from './color.js';
import {copyFlowBodyStyle,defaultFlowBody} from './flow-body-style.js';
const range=(value:unknown,min:number,max:number,path:string)=>{const result=finite(value,path);if(result<min||result>max)fail('INVALID_ROUTE_STYLE','Route style exceeds its supported range.',path);return result;};
function enumeration<T extends string>(value:unknown,choices:readonly T[],path:string):T{if(typeof value!=='string'||!choices.includes(value as T))fail('INVALID_ROUTE_STYLE','Unsupported route style.',path);return value as T;}
const paint=(value:unknown,path:string)=>value==='none'?'none':color(value,path);
function endpoint(value:unknown,path:string):RouteEndpointStyle{
  const input=record(value,path),result:{-readonly [K in keyof RouteEndpointStyle]?:RouteEndpointStyle[K]}={};
  if(input.type!==undefined)result.type=enumeration(input.type,['none','arrow','mushroom'] as const,path+'.type');
  for(const key of ['width','height'] as const)if(input[key]!==undefined)result[key]=range(input[key],0,512,path+'.'+key);
  for(const key of ['fill','stroke'] as const)if(input[key]!==undefined)result[key]=paint(input[key],path+'.'+key);
  if(input.strokeWidth!==undefined)result.strokeWidth=range(input.strokeWidth,0,128,path+'.strokeWidth');
  if(input.opacity!==undefined)result.opacity=range(input.opacity,0,1,path+'.opacity');
  if(input.offset!==undefined)result.offset=range(input.offset,-512,512,path+'.offset');
  return freeze(result);
}
/** Input is already a descriptor-checked plain snapshot, never a caller-owned resource. */
export function copyRouteAppearance(input:Record<string,unknown>,path:string,type:'line'|'flow',isLayer=false):RouteAppearance{
  const result:{-readonly [K in keyof RouteAppearance]?:RouteAppearance[K]}={};
  if(input.body!==undefined)result.body=copyFlowBodyStyle(input.body,path+'.body',type);
  if(input.width!==undefined){if(type==='flow'&&!isLayer)fail('FLOW_WIDTH_OVERRIDE','Flow row width would replace its original weight encoding.',path+'.width');result.width=range(input.width,0,128,path+'.width');}
  if(input.opacity!==undefined)result.opacity=range(input.opacity,0,1,path+'.opacity');
  if(input.dash!==undefined){const entries=array(input.dash,path+'.dash',32),values=entries.map((entry,index)=>range(entry,0,1e6,path+'.dash['+index+']'));let sum=0;for(const entry of values)sum+=entry;if(values.length&&(sum<=0||sum>1e6))fail('INVALID_ROUTE_DASH','A dash pattern must have a positive total of at most 1000000.',path+'.dash');result.dash=Object.freeze(values);}
  if(input.dashOffset!==undefined)result.dashOffset=range(input.dashOffset,-1e6,1e6,path+'.dashOffset');
  if(input.lineCap!==undefined)result.lineCap=enumeration(input.lineCap,['round','butt','square'] as const,path+'.lineCap');
  if(input.lineJoin!==undefined)result.lineJoin=enumeration(input.lineJoin,['round','bevel','miter'] as const,path+'.lineJoin');
  if(input.miterLimit!==undefined)result.miterLimit=range(input.miterLimit,1,100,path+'.miterLimit');
  if(input.startMarker!==undefined)result.startMarker=endpoint(input.startMarker,path+'.startMarker');
  if(input.endMarker!==undefined)result.endMarker=endpoint(input.endMarker,path+'.endMarker');
  return freeze(result);
}
export function layerRouteAppearance(input:Record<string,unknown>,path:string,type:'line'|'flow',legacy:RouteMarkerType){
  const appearance=copyRouteAppearance(input,path,type,true);
  return {...appearance,body:defaultFlowBody(appearance.body),dash:appearance.dash??Object.freeze([]),dashOffset:appearance.dashOffset??0,lineCap:appearance.lineCap??'round',lineJoin:appearance.lineJoin??'round',miterLimit:appearance.miterLimit??4,startMarker:freeze({type:'none',...appearance.startMarker}) as PreparedRouteEndpointStyle,endMarker:freeze({type:legacy,...appearance.endMarker}) as PreparedRouteEndpointStyle};
}
export function resolvedRouteAppearance(layer:PreparedRouteLayer,row:RouteAppearance){return {dash:row.dash??layer.dash,dashOffset:row.dashOffset??layer.dashOffset,lineCap:row.lineCap??layer.lineCap,lineJoin:row.lineJoin??layer.lineJoin,miterLimit:row.miterLimit??layer.miterLimit,startMarker:{...layer.startMarker,...row.startMarker},endMarker:{...layer.endMarker,...row.endMarker}};}
