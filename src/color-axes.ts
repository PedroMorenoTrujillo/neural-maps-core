import {bindAreaColorScale} from './areas.js';
import {compileColorScale} from './color.js';
import {bindPointColorScale} from './points.js';
import {bindRouteColorScale} from './routes.js';
import {bindTileColorScale} from './tilemap.js';
import type {ColorScale,PreparedAreaLayer,PreparedPointLayer,PreparedRouteLayer,PreparedTileLayer} from './types.js';
import {array,fail,freeze,record,text} from './validation.js';

export interface MapColorAxis {
  readonly id:string;
  readonly title?:string;
  readonly regions?:boolean;
  readonly layers:readonly string[];
  readonly scale?:ColorScale;
}

export interface ResolvedMapColorAxis {
  readonly id:string;
  readonly title:string;
  readonly regions:boolean;
  readonly layers:readonly string[];
  readonly scale:ColorScale;
  readonly domain:readonly [number,number]|undefined;
}

interface Layers {
  readonly areaLayers:readonly PreparedAreaLayer[];
  readonly pointLayers:readonly PreparedPointLayer[];
  readonly routeLayers:readonly PreparedRouteLayer[];
  readonly tileLayers:readonly PreparedTileLayer[];
}

type PaletteLayer=Layers[keyof Layers][number];
type Palette=ReturnType<typeof compileColorScale>;
interface Binding {readonly key:string;readonly axis:ResolvedMapColorAxis;readonly palette:Palette;}

const extents=new WeakMap<PaletteLayer,readonly number[]>();
const derived=new WeakMap<PaletteLayer,{key:string;layer:PaletteLayer}>();
const empty:readonly ResolvedMapColorAxis[]=Object.freeze([]);

function extent(values:Iterable<number|null|undefined>):readonly number[]{
  let min=Infinity,max=-Infinity;
  for(const value of values)if(value!==null&&value!==undefined){min=Math.min(min,value);max=Math.max(max,value);}
  return min===Infinity?[]:min===max?[min]:[min,max];
}

function layerExtent(layer:PaletteLayer):readonly number[]{
  const cached=extents.get(layer);
  if(cached)return cached;
  function* values(){
    if(layer.schema==='neural-map-points/1'){
      for(const point of layer.regionData??layer.points)yield point[layer.colorKey];
    }else if(layer.schema==='neural-map-routes/1'){
      for(const point of layer.routes)yield point[layer.colorKey];
    }else if(layer.schema==='neural-map-tiles/1'){
      for(const tile of layer.data)yield tile.value;
    }else{
      const ids=new Set(layer.map.features.map(feature=>feature.id));
      for(const row of layer.values)if(ids.has(row.featureId))yield row.value;
    }
  }
  const value=extent(values());
  extents.set(layer,value);
  return value;
}

function apply<T extends PaletteLayer>(layer:T,binding:Binding|undefined,bind:(layer:T,scale:ColorScale,compiled:Palette)=>T):T{
  if(!binding)return layer;
  const cached=derived.get(layer);
  if(cached?.key===binding.key)return cached.layer as T;
  const next=bind(layer,binding.axis.scale,binding.palette);
  derived.set(layer,{key:binding.key,layer:next});
  return next;
}

function resolvedScale(options:ColorScale,palette:Palette):ColorScale{
  const {domain}=palette;
  return freeze({
    ...(domain&&domain[0]!==domain[1]?{domain:[...domain] as [number,number]}:{}),
    type:palette.type,reversed:palette.reversed,missingColor:palette.missing,
    ...(options.colors?{colors:[...options.colors] as [string,string]}:{}),
    ...(options.stops?{stops:options.stops.map(stop=>({offset:stop.offset,color:stop.color}))}:{}),
    ...(options.classes?{classes:options.classes.map(entry=>({from:entry.from,to:entry.to,color:entry.color,name:entry.name}))}:{}),
  });
}

export function bindMapColorAxes(input:unknown,known:readonly number[],layers:Layers):
  Layers & {axes:readonly ResolvedMapColorAxis[];regions:Binding|undefined}{
  if(input===undefined)return {...layers,axes:empty,regions:undefined};
  const members=new Map<string,PaletteLayer>();
  for(const layer of [...layers.areaLayers,...layers.pointLayers,...layers.routeLayers,...layers.tileLayers])
    members.set(layer.id,layer);
  const axisIds=new Set<string>(),bound=new Map<string,Binding>(),axes:ResolvedMapColorAxis[]=[];
  let regions:Binding|undefined;
  for(const [index,entry] of array(input,'colorAxes',32).entries()){
    const path='colorAxes['+index+']',options=record(entry,path),id=text(options.id,path+'.id');
    if(axisIds.has(id))fail('DUPLICATE_COLOR_AXIS','Color axis IDs must be unique.',path+'.id');
    axisIds.add(id);
    if(options.regions!==undefined&&typeof options.regions!=='boolean')
      fail('INVALID_COLOR_AXIS','regions must be boolean.',path+'.regions');
    const root=options.regions===true,seen=new Set<string>();
    if(root&&regions)fail('DUPLICATE_COLOR_AXIS_BINDING','Base regions can use only one axis.',path+'.regions');
    const ids=array(options.layers,path+'.layers',4096).map(value=>{
      const layerId=text(value,path+'.layers');
      if(!members.has(layerId))fail('UNKNOWN_COLOR_AXIS_LAYER','Select an existing scalar layer.',path+'.layers');
      if(seen.has(layerId)||bound.has(layerId))fail('DUPLICATE_COLOR_AXIS_BINDING','A layer can use only one axis.',path+'.layers');
      seen.add(layerId);
      return layerId;
    });
    if(!root&&!ids.length)fail('INVALID_COLOR_AXIS','Select regions or at least one scalar layer.',path);
    const values=root?[...extent(known)]:[];
    for(const layerId of ids)values.push(...layerExtent(members.get(layerId)!));
    const config=(options.scale??{}) as ColorScale,palette=compileColorScale(config,values),scale=resolvedScale(config,palette);
    const title=options.title===undefined?id:text(options.title,path+'.title');
    const axis=freeze({id,title,regions:root,layers:ids,scale,domain:palette.domain});
    const binding={key:JSON.stringify([scale,palette.domain]),axis,palette};
    axes.push(axis);
    if(root)regions=binding;
    for(const layerId of ids)bound.set(layerId,binding);
  }
  return {
    axes:Object.freeze(axes),regions,
    areaLayers:layers.areaLayers.map(layer=>apply(layer,bound.get(layer.id),bindAreaColorScale)),
    pointLayers:layers.pointLayers.map(layer=>apply(layer,bound.get(layer.id),bindPointColorScale)),
    routeLayers:layers.routeLayers.map(layer=>apply(layer,bound.get(layer.id),bindRouteColorScale)),
    tileLayers:layers.tileLayers.map(layer=>apply(layer,bound.get(layer.id),bindTileColorScale)),
  };
}
