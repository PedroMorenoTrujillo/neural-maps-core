import type {FlowBodyStyle,PreparedFlowBodyStyle} from './types.js';
import {record,finite,fail,freeze} from './validation.js';
import {color} from './color.js';
const range=(value:unknown,min:number,max:number,path:string,integer=false)=>{const result=finite(value,path);if(result<min||result>max||integer&&!Number.isInteger(result))fail('INVALID_FLOW_BODY_STYLE','Flow body style exceeds its supported range.',path);return result;};
export function copyFlowBodyStyle(value:unknown,path:string,type:'line'|'flow'):FlowBodyStyle{
  if(type!=='flow')fail('FLOW_BODY_REQUIRES_FLOW','Ribbon body settings are only supported by flows.','body');
  const input=record(value,path),result:{-readonly [K in keyof FlowBodyStyle]?:FlowBodyStyle[K]}={};
  if(input.shape!==undefined){if(input.shape!=='stroke'&&input.shape!=='ribbon')fail('INVALID_FLOW_BODY_STYLE','Expected stroke or ribbon body.','body.shape');result.shape=input.shape;}
  if(input.growTowards!==undefined){if(typeof input.growTowards!=='boolean')fail('INVALID_FLOW_BODY_STYLE','growTowards must be boolean.','body.growTowards');result.growTowards=input.growTowards;}
  for(const key of ['fill','stroke']as const)if(input[key]!==undefined)result[key]=input[key]==='none'?'none':color(input[key],path+'.'+key);
  if(input.fillOpacity!==undefined)result.fillOpacity=range(input.fillOpacity,0,1,path+'.fillOpacity');
  if(input.strokeWidth!==undefined)result.strokeWidth=range(input.strokeWidth,0,128,path+'.strokeWidth');
  if(input.tolerance!==undefined)result.tolerance=range(input.tolerance,.05,4,path+'.tolerance');
  if(input.maxVertices!==undefined)result.maxVertices=range(input.maxVertices,4,16384,path+'.maxVertices',true);
  if(input.maxWork!==undefined)result.maxWork=range(input.maxWork,1,1000000,path+'.maxWork',true);
  return freeze(result);
}
export function defaultFlowBody(style:FlowBodyStyle={}):PreparedFlowBodyStyle{return freeze({shape:'stroke',growTowards:false,fillOpacity:1,stroke:'none',strokeWidth:0,tolerance:.25,maxVertices:4096,maxWork:100000,...style});}
