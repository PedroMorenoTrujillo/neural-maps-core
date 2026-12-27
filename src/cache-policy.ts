import type {PreparedMap} from './types.js';

/** Internal policy metadata only. This module deliberately imports no planner/projector. */
export interface MapCachePolicy {readonly maxProjections:number;readonly maxLayouts:number;readonly geographic:boolean;}
const defaults:MapCachePolicy=Object.freeze({maxProjections:4,maxLayouts:4,geographic:true});
const policies=new WeakMap<PreparedMap,MapCachePolicy>();
const derived=new WeakMap<PreparedMap,Set<WeakRef<PreparedMap>>>();
export const mapCachePolicy=(data:PreparedMap):MapCachePolicy=>policies.get(data)??defaults;
export function setMapCachePolicy(data:PreparedMap,policy:MapCachePolicy):void{policies.set(data,policy);}
/** Inset views copy policy but never gain a strong reference back to their parent source. */
export function registerMapCacheViews(parent:PreparedMap,views:readonly PreparedMap[]):void{
 let references=derived.get(parent);if(!references){references=new Set();derived.set(parent,references);}
 const live=new Set<PreparedMap>();for(const ref of references){const value=ref.deref();if(value)live.add(value);else references.delete(ref);}
 for(const view of views)if(view!==parent&&!live.has(view)){policies.set(view,mapCachePolicy(parent));references.add(new WeakRef(view));live.add(view);}
}
/** Temporary strong traversal for one operation; expired weak view registrations are pruned. */
export function mapCacheSources(root:PreparedMap):readonly PreparedMap[]{
 const out:PreparedMap[]=[],seen=new Set<PreparedMap>(),stack=[root];while(stack.length){const source=stack.pop()!;if(seen.has(source))continue;seen.add(source);out.push(source);const refs=derived.get(source);for(const ref of refs??[]){const view=ref.deref();if(view)stack.push(view);else refs!.delete(ref);}}return out;
}
export function trimMapCache<T>(cache:Map<string,T>|undefined,limit:number):void{if(cache)while(cache.size>limit)cache.delete(cache.keys().next().value!);}
export function touchMapCache<T>(cache:Map<string,T>|undefined,key:string):T|undefined{const value=cache?.get(key);if(value!==undefined){cache!.delete(key);cache!.set(key,value);}return value;}
