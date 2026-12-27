import type {MapResult,PreparedMap} from './types.js';
import {isPreparedMap} from './prepare.js';
import {attempt,record,finite,fail,freeze} from './validation.js';
import {mapCachePolicy,setMapCachePolicy,mapCacheSources} from './cache-policy.js';
import type {MapCachePolicy} from './cache-policy.js';
import {inspectProjectionCaches,trimProjectionCaches,releaseProjectionCaches} from './projected.js';
import {inspectLayoutCache,trimLayoutCache,releaseLayoutCache} from './plan.js';
import {inspectInsetOwnershipCache,releaseInsetOwnershipCache} from './insets.js';

export type {MapCachePolicy} from './cache-policy.js';
export interface MapCacheOptions {
 /** Per-source LRU projection entries, default 4; integers 0–16. Zero disables storage. */
 readonly maxProjections?:number;
 /** Per-source LRU fitted-layout entries, default 4; integers 0–16. Live frames retain their layouts. */
 readonly maxLayouts?:number;
 /** Retain normalized antimeridian geometry, default true. Ownership indexes have a separate lifetime. */
 readonly geographic?:boolean;
}
/** geographic is 0/1 for one source; totals count sources with a retained normalized representation. */
export interface MapCacheCounts {readonly projections:number;readonly layouts:number;readonly geographic:number;readonly partitionIndexes:number;}
/** Limits apply per source. Inset descendants have copied policies; totals may exceed each own limit. */
export interface MapCacheStats {readonly own:MapCacheCounts;readonly totals:MapCacheCounts;readonly derivedSources:number;readonly policy:MapCachePolicy;}
function source(data:PreparedMap):void{if(!isPreparedMap(data))fail('UNPREPARED_MAP','Cache controls require a map returned by prepareMap.','data');}
function own(data:PreparedMap):MapCacheCounts {const p=inspectProjectionCaches(data);return Object.freeze({projections:p.projections,geographic:p.geographic?1:0,layouts:inspectLayoutCache(data),partitionIndexes:inspectInsetOwnershipCache(data).entries});}
function stats(data:PreparedMap):MapCacheStats {const sources=mapCacheSources(data),counts=own(data),totals={projections:0,layouts:0,geographic:0,partitionIndexes:0};for(const source of sources){const c=source===data?counts:own(source);totals.projections+=c.projections;totals.layouts+=c.layouts;totals.geographic+=c.geographic;totals.partitionIndexes+=c.partitionIndexes;}return freeze({own:counts,totals,derivedSources:sources.length-1,policy:mapCachePolicy(data)});}
/** Real cache-entry counts, not estimated heap bytes. Live frames can retain evicted geometry. */
export function getMapCacheStats(data:PreparedMap):MapResult<MapCacheStats>{return attempt(()=>{source(data);return stats(data);});}
/** Merge explicit limits transactionally, propagate into inset views, trim immediately, and use LRU on hits. */
export function configureMapCache(data:PreparedMap,options:MapCacheOptions={}):MapResult<MapCacheStats>{return attempt(()=>{
 source(data);const o=record(options,'cache'),previous=mapCachePolicy(data);
 for(const key of Object.keys(o))if(!['maxProjections','maxLayouts','geographic'].includes(key))fail('INVALID_MAP_CACHE_POLICY','Unsupported cache policy field.','cache');
 const limit=(field:'maxProjections'|'maxLayouts')=>{if(o[field]===undefined)return previous[field];const n=finite(o[field],'cache.'+field);if(!Number.isInteger(n)||n<0||n>16)fail('INVALID_MAP_CACHE_POLICY','Cache entry limits must be integers from0 to16.','cache.'+field);return n;};
 const geographic=o.geographic===undefined?previous.geographic:o.geographic;if(typeof geographic!=='boolean')fail('INVALID_MAP_CACHE_POLICY','geographic must be boolean.','cache.geographic');
 const policy=freeze({maxProjections:limit('maxProjections'),maxLayouts:limit('maxLayouts'),geographic});
 const invalidateOwnership=policy.maxProjections===0&&previous.maxProjections!==0||policy.maxLayouts===0&&previous.maxLayouts!==0||!policy.geographic&&previous.geographic;
 for(const source of mapCacheSources(data)){setMapCachePolicy(source,policy);trimProjectionCaches(source);trimLayoutCache(source);if(invalidateOwnership)releaseInsetOwnershipCache(source);}return stats(data);
});}
/** Drop root/inset reusable caches, preserving policy/source/live frames; owner queries rebuild one lazy index per view. */
export function releaseMapCaches(data:PreparedMap):MapResult<MapCacheStats>{return attempt(()=>{source(data);for(const source of mapCacheSources(data)){releaseProjectionCaches(source);releaseLayoutCache(source);releaseInsetOwnershipCache(source);}return stats(data);});}
