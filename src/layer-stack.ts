import type {MapDrawTarget,MapLayerOrderEntry,MapStackEntry} from './types.js';
import {array,fail,finite,record,text} from './validation.js';

type LayerKind=Extract<MapDrawTarget,{layerId:string}>['kind'];
export interface StackSources {readonly raster:readonly {readonly id:string}[];readonly area:readonly {readonly id:string}[];readonly tile:readonly {readonly id:string}[];readonly route:readonly {readonly id:string}[];readonly point:readonly {readonly id:string}[];}
const layerKinds:readonly LayerKind[]=['raster','area','tile','route','point'];
const key=(target:MapDrawTarget)=>'layerId'in target?target.kind+':'+target.layerId:target.kind;
/** Metadata only. No feature, coastline, point-array or projected-geometry access. */
export function planLayerStack(sources:StackSources,hidden:ReadonlySet<string>,input:unknown):Readonly<{stack:readonly MapStackEntry[];order:readonly MapLayerOrderEntry[]}>{
 const available=new Map<string,MapDrawTarget>(),ids=new Set<string>();let count=3;
 for(const kind of layerKinds)for(const layer of sources[kind]){if(++count>4096)fail('MAP_STACK_BUDGET','Map stack exceeds its 4096-entry budget.','layers');if(ids.has(layer.id))fail('DUPLICATE_LAYER_ID','Layer IDs must be globally unique.','layers');ids.add(layer.id);const target=Object.freeze({kind,layerId:layer.id});available.set(key(target),target);}
 for(const kind of ['source','labels','markers'] as const)available.set(kind,Object.freeze({kind}));
 for(const id of hidden)if(!ids.has(id))fail('UNKNOWN_LAYER','Cannot hide an unknown layer.','hiddenLayers');
 const overrides=new Map<string,number>(),order:MapLayerOrderEntry[]=[];
 for(const [index,raw]of array(input===undefined?[]:input,'layerOrder',4096).entries()){
  const path='layerOrder['+index+']',entry=record(raw,path);for(const field of Object.keys(entry))if(field!=='target'&&field!=='zIndex')fail('INVALID_LAYER_ORDER','Unknown layer-order property.',path+'.'+field);
  const selector=record(entry.target,path+'.target'),kind=selector.kind;if(typeof kind!=='string'||!['source','labels','markers',...layerKinds].includes(kind))fail('INVALID_LAYER_ORDER_KIND','Expected a known discriminated drawing target.',path+'.target.kind');
  const layered=layerKinds.includes(kind as LayerKind);for(const field of Object.keys(selector))if(field!=='kind'&&!(layered&&field==='layerId'))fail('INVALID_LAYER_ORDER_TARGET','Unexpected drawing-target property.',path+'.target.'+field);
  const target=layered?{kind:kind as LayerKind,layerId:text(selector.layerId,path+'.target.layerId')}:{kind:kind as 'source'|'labels'|'markers'},identity=key(target),known=available.get(identity);if(!known)fail('UNKNOWN_LAYER_ORDER_TARGET','Drawing target is not part of the original source layers.',path+'.target');
  const zIndex=finite(entry.zIndex,path+'.zIndex');if(Math.abs(zIndex)>1_000_000)fail('INVALID_LAYER_Z_INDEX','zIndex must be finite and between -1000000 and 1000000.',path+'.zIndex');if(overrides.has(identity))fail('DUPLICATE_LAYER_ORDER_TARGET','Each drawing target may have only one order override.',path+'.target');overrides.set(identity,zIndex);order.push(Object.freeze({target:known,zIndex}));
 }
 const stack:MapStackEntry[]=[];let ordinal=0;
 const add=(target:MapDrawTarget,index:number)=>{const identity=key(target),originalOrder=ordinal++;if('layerId'in target&&hidden.has(target.layerId))return;stack.push(Object.freeze({target:available.get(identity)!,index,zIndex:overrides.get(identity)??0,order:originalOrder}));};
 const layers=(kind:LayerKind)=>{let index=0;for(const layer of sources[kind]){const visible=!hidden.has(layer.id);add({kind,layerId:layer.id},index);if(visible)index++;}};
 layers('raster');add({kind:'source'},0);layers('area');layers('tile');layers('route');add({kind:'labels'},0);add({kind:'markers'},0);layers('point');
 // The default path is already in paint order and performs no sort.
 if(order.some(entry=>entry.zIndex!==0))stack.sort((a,b)=>a.zIndex-b.zIndex||a.order-b.order);
 return Object.freeze({stack:Object.freeze(stack),order:Object.freeze(order)});
}
/** Root order has already been validated: absent child-only families are filtered deliberately. */
export function inheritLayerOrder(order:readonly MapLayerOrderEntry[],layerIds:ReadonlySet<string>):readonly MapLayerOrderEntry[]{return Object.freeze(order.filter(entry=>!('layerId'in entry.target)||layerIds.has(entry.target.layerId)));}
