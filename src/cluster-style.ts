import type {ClusterMarkerStyle,ClusterLabelOptions,ClusterLabelStyle,ClusterZone,NormalizedClusterOptions,Position} from './types.js';
import {pointAppearance} from './point-appearance.js';
import {record,array,finite,fail,freeze} from './validation.js';
import {color} from './color.js';
export function clusterMarkerStyle(input:unknown,path:string,type:'point'|'bubble'):ClusterMarkerStyle{const value=record(input,path);return freeze({...pointAppearance(value,path,type),...(value.color===undefined?{}:{color:color(value.color,path+'.color')})});}
export function clusterLabelOptions(input:unknown,path:string):false|ClusterLabelOptions{
  if(input===false)return false;const value=record(input,path),result:{enabled?:boolean;color?:string;fontSize?:number;offset?:Position}={};
  if(value.enabled!==undefined){if(typeof value.enabled!=='boolean')fail('INVALID_CLUSTER_LABEL','enabled must be boolean.',path+'.enabled');result.enabled=value.enabled;}
  if(value.color!==undefined)result.color=color(value.color,path+'.color');
  if(value.fontSize!==undefined){const size=finite(value.fontSize,path+'.fontSize');if(size<6||size>64)fail('INVALID_CLUSTER_LABEL','Count label font size must be between 6 and 64.',path+'.fontSize');result.fontSize=size;}
  if(value.offset!==undefined){const pair=array(value.offset,path+'.offset',2);if(pair.length!==2)fail('INVALID_CLUSTER_LABEL','Count label offset requires two pixel values.',path+'.offset');const x=finite(pair[0],path+'.offset[0]'),y=finite(pair[1],path+'.offset[1]');if(Math.max(Math.abs(x),Math.abs(y))>512)fail('INVALID_CLUSTER_LABEL','Count label offsets must remain within 512 pixels.',path+'.offset');result.offset=[x,y];}
  return freeze(result);
}
function resolveLabel(base:false|ClusterLabelOptions|undefined,zone:false|ClusterLabelOptions|undefined):false|ClusterLabelStyle|undefined{
  if(base===undefined&&zone===undefined)return;if(zone===false)return false;const enabled=zone?.enabled??(base===false?false:base?.enabled??true);if(!enabled)return false;
  const merged={...(base===false?{}:base),...zone};return freeze({...(merged.color===undefined?{}:{color:merged.color}),...(merged.fontSize===undefined?{}:{fontSize:merged.fontSize}),...(merged.offset===undefined?{}:{offset:merged.offset})});
}
interface CompiledClusterLabels {readonly base:false|ClusterLabelStyle|undefined;readonly zones:ReadonlyMap<ClusterZone,false|ClusterLabelStyle|undefined>;}
const labels=new WeakMap<NormalizedClusterOptions,CompiledClusterLabels>();
/** Allocate count-label metadata once, and only for configurations using it. */
export function prepareClusterLabels(cluster:NormalizedClusterOptions):void{
  if(cluster.label===undefined&&!cluster.zones.some(zone=>zone.label!==undefined))return;
  labels.set(cluster,{base:resolveLabel(cluster.label,undefined),zones:new Map(cluster.zones.map(zone=>[zone,resolveLabel(cluster.label,zone.label)]))});
}
export const getClusterLabels=(cluster:NormalizedClusterOptions)=>labels.get(cluster);
