import type {ColorScale,HiddenColorClasses,PreparedPointLayer} from './types.js';
import {array,record,fail,attempt,text} from './validation.js';
import {compileColorScale} from './color.js';
import {derivePointLayer} from './points.js';
export interface ColorClassFilter {readonly key:string;readonly isVisible:(value:number|null|undefined)=>boolean;}
export interface ColorClassFilters {readonly regions:ColorClassFilter|undefined;readonly layers:ReadonlyMap<string,ColorClassFilter>;readonly options:HiddenColorClasses;}
const invalid=(message:string,path:string):never=>fail('INVALID_COLOR_CLASS_VISIBILITY',message,path);
/** Structural normalization can run before host option snapshotting, without invoking getters. */
export function prepareHiddenColorClasses(input:unknown):import('./types.js').MapResult<HiddenColorClasses>{return attempt(()=>normalize(input));}
function normalize(input:unknown):HiddenColorClasses {
 const raw=input===undefined?{}:record(input,'hiddenColorClasses');for(const key of Object.keys(raw))if(key!=='regions'&&key!=='layers')invalid('Unsupported color-class visibility option.','hiddenColorClasses.'+key);
 let budget=0;const checked=(value:unknown,path:string):readonly number[]=>{const list=array(value,path,10000);budget+=list.length;if(budget>100000)invalid('Too many hidden color classes.','hiddenColorClasses');const seen=new Set<number>();for(const raw of list){if(typeof raw!=='number'||!Number.isInteger(raw)||raw<0||raw>=10000||seen.has(raw))invalid('Expected distinct bounded color-class indices.',path);seen.add(raw as number);}return Object.freeze([...seen].sort((a,b)=>a-b));};
 const regions=raw.regions===undefined?undefined:checked(raw.regions,'hiddenColorClasses.regions'),layers:Record<string,readonly number[]>=Object.create(null),rules=raw.layers===undefined?{}:record(raw.layers,'hiddenColorClasses.layers');
 if(Object.keys(rules).length>4096)invalid('Too many layer color visibility rules.','hiddenColorClasses.layers');for(const [id,rule]of Object.entries(rules)){text(id,'hiddenColorClasses.layers.id');layers[id]=checked(rule,'hiddenColorClasses.layers.'+id);}
 return Object.freeze({...(regions===undefined?{}:{regions}),...(raw.layers===undefined?{}:{layers:Object.freeze(layers)})});
}
/** Membership is based on the first matching original class, never on a rendered color string. */
export function colorClassFilters(input:unknown,regions:ColorScale|undefined,scales:ReadonlyMap<string,ColorScale|undefined>):ColorClassFilters {
 const options=normalize(input),checked=(indices:readonly number[]|undefined,scale:ColorScale|undefined,path:string):ColorClassFilter|undefined=>{
  if(!indices?.length)return;const compiled=compileColorScale(scale),count=compiled.classes?.length??0,seen=new Set(indices);for(const index of indices)if(index>=count)invalid('Expected indices of existing color classes.',path);
  return Object.freeze({key:indices.join(','),isVisible(value:number|null|undefined){if(value===null||value===undefined)return true;const index=compiled.classIndexAt(value);return index===undefined||!seen.has(index);}});
 };
 const base=checked(options.regions,regions,'hiddenColorClasses.regions'),layers=new Map<string,ColorClassFilter>();
 for(const [id,rule]of Object.entries(options.layers??{})){if(!scales.has(id))invalid('Color-class visibility references an unknown layer.','hiddenColorClasses.layers.'+id);const filter=checked(rule,scales.get(id),'hiddenColorClasses.layers.'+id);if(filter)layers.set(id,filter);}
 return Object.freeze({regions:base,layers,options});
}
const filteredPoints=new WeakMap<PreparedPointLayer,Map<string,PreparedPointLayer>>();
/** A bounded display subset shares every original row; clustering sees only eligible members. */
export function colorVisiblePointLayer(source:PreparedPointLayer,filter:ColorClassFilter|undefined):PreparedPointLayer {
 if(!filter)return source;let entries=filteredPoints.get(source);const previous=entries?.get(filter.key);if(previous)return previous;
 const indices:number[]=[];for(let i=0;i<source.points.length;i++)if(filter.isVisible(source.points[i]![source.colorKey]))indices.push(i);
 const result=derivePointLayer(source,indices,false);if(!entries){entries=new Map();filteredPoints.set(source,entries);}entries.set(filter.key,result);if(entries.size>2)entries.delete(entries.keys().next().value!);return result;
}
