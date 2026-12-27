import type {MapFeature,PreparedMap} from './types.js';
import {isPreparedMap} from './prepare.js';

const indexes=new WeakMap<PreparedMap,ReadonlyMap<string,number>>();
/** @internal Shared by measurement binding and source lookup; mutable maps never enter the public API. */
export function preparedMapFeatureIndex(data:PreparedMap):ReadonlyMap<string,number>|undefined{
  if(!isPreparedMap(data))return;let index=indexes.get(data);
  if(!index){const next=new Map<string,number>();for(let i=0;i<data.features.length;i++)next.set(data.features[i]!.id,i);index=next;indexes.set(data,index);}
  return index;
}
/**
 * Original prepared source geometry and metadata, independent of camera, visibility and measurements.
 * The first lookup builds an O(N) source-scoped index; subsequent lookups are O(1).
 * IDs use prepareMap's canonical string semantics, including finite numeric zero.
 * properties.value remains original source metadata; it is not an applied scene measurement.
 */
export function getPreparedMapFeature(data:PreparedMap,id:string|number):MapFeature|undefined{
  const key=typeof id==='string'?id:typeof id==='number'&&Number.isFinite(id)?String(id):undefined;
  if(key===undefined||!key.length||key.length>2048)return;
  const index=preparedMapFeatureIndex(data)?.get(key);return index===undefined?undefined:data.features[index];
}
