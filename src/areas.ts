import type {ColorClassFilter} from './color-class-visibility.js';
import {copySourceBoundary} from './source-boundaries.js';
import type {PreparedMap,AreaLayerOptions,PreparedAreaLayer,AreaLayerFrame,MapResult,MapRegion,ProjectionInput,AreaHit,GeoCellDatum,GeoHeatmapOptions,Position,Bounds} from './types.js';
import {attempt,fail,record,array,text,finite,freeze} from './validation.js';
import {isPreparedMap,prepareMap} from './prepare.js';
import {compileColorScale,color} from './color.js';
import {createProjection} from './projection.js';
import {layoutGeometry,projectMapGeometry,sourcePolygonAt} from './projected.js';
import {spatialIndex} from './spatial.js';
import {containsRegionGeometry,containsLinearRegionGeometry} from './hit-geometry.js';
import {insidePolygon,boundsOf,mergeBounds,pathOf,pathOfPolygons,transformArcs} from './geometry.js';

const owned=new WeakSet<object>();
export const isPreparedAreaLayer=(value:unknown):value is PreparedAreaLayer=>!!value&&typeof value==='object'&&owned.has(value);
const colorsCache=new WeakMap<PreparedAreaLayer,ReturnType<typeof compileColorScale>>();
export interface AreaColorCategory {
  readonly value:string;
  readonly label?:string;
  readonly color:string;
}
export interface CategoricalAreaLayerOptions extends Omit<AreaLayerOptions,'colorScale'> {
  /** Exact source property name. Category values are matched as strings without coercion. */
  readonly colorKey:string;
  readonly categories:readonly AreaColorCategory[];
  readonly missingColor?:string;
}
export interface AreaLayerCategories {
  readonly colorKey:string;
  readonly categories:readonly AreaColorCategory[];
}
interface CategoryBinding {
  readonly description:AreaLayerCategories;
  readonly byFeature:ReadonlyMap<string,number>;
}
const categoricalLayers=new WeakMap<PreparedAreaLayer,CategoryBinding>();
export function getAreaLayerCategories(layer:PreparedAreaLayer):AreaLayerCategories|undefined {
  return categoricalLayers.get(layer)?.description;
}
/** Class index for color-legend feedback. This is not an observation value. */
export function getAreaLayerCategoryIndex(layer:PreparedAreaLayer,id:string):number|undefined {
  return categoricalLayers.get(layer)?.byFeature.get(id);
}
const frameCache=new WeakMap<PreparedAreaLayer,Map<string,AreaLayerFrame>>();
const indexes=new WeakMap<AreaLayerFrame,ReturnType<typeof spatialIndex>>();
const bounded=(v:unknown,fallback:number,min:number,max:number,path:string)=>{const n=v===undefined?fallback:finite(v,path);if(n<min||n>max)fail('INVALID_AREA_OPTION','Area option is outside its supported range.',path);return n;};

function prepare(data:PreparedMap,options:AreaLayerOptions,kind:'area'|'geoheatmap',cellData:readonly GeoCellDatum[]|undefined,cellSize?:readonly [number,number],categories?:CategoryBinding):PreparedAreaLayer{
  if(!isPreparedMap(data))fail('UNPREPARED_MAP','Call prepareMap first.','data');
  const o=record(options,'options'),id=text(o.id,'options.id'),values=(options.data??[]).map((raw,i)=>{const v=record(raw,'data['+i+']');return {featureId:text(v.featureId,'data.featureId'),value:v.value===null?null:finite(v.value,'data.value')};});
  const ids=new Set<string>();for(const v of values){if(ids.has(v.featureId))fail('DUPLICATE_DATA_ID','Values must have unique source IDs.','options.data');ids.add(v.featureId);}
  const sourceIds=new Set(data.features.map(f=>f.id)),scale=options.colorScale??{},known=values.filter(v=>sourceIds.has(v.featureId)&&v.value!==null).map(v=>v.value!);
  const style=o.style===undefined?{}:record(o.style,'options.style'),dash=style.dash===undefined?[]:array(style.dash,'style.dash',16).map(v=>bounded(v,0,0,512,'style.dash'));
  if(dash.length&&!dash.some(v=>v>0))fail('INVALID_DASH','Dash pattern must contain a positive length.','style.dash');
  if(o.affectsMapView!==undefined&&typeof o.affectsMapView!=='boolean')fail('INVALID_AREA_OPTION','affectsMapView must be boolean.','affectsMapView');
  const colors:Record<string,string>=Object.create(null);for(const [id,value] of Object.entries(options.colors??{}))colors[id]=color(value,'options.colors');
  // Snapshot scale options rather than freezing caller-owned arrays/objects.
  const colorScale={...(scale.domain?{domain:[...scale.domain] as [number,number]}:{}),...(scale.colors?{colors:[...scale.colors] as [string,string]}:{}),...(scale.stops?{stops:scale.stops.map(s=>({...s}))}:{}),...(scale.classes?{classes:scale.classes.map(c=>({...c}))}:{}),...(scale.type?{type:scale.type}:{}),...(scale.reversed!==undefined?{reversed:scale.reversed}:{}),...(scale.missingColor?{missingColor:scale.missingColor}:{})};
  const result:PreparedAreaLayer=freeze({name:o.name===undefined?id:text(o.name,'options.name'),schema:'neural-map-areas/1',id,kind,map:data,values,colors,colorScale,style:{stroke:color(style.stroke??'#ffffff','style.stroke'),strokeWidth:bounded(style.strokeWidth,.65,0,64,'style.strokeWidth'),opacity:bounded(style.opacity,1,0,1,'style.opacity'),dash},affectsMapView:o.affectsMapView===true,cellData,...(cellSize?{cellSize}:{} )});
  colorsCache.set(result,compileColorScale(result.colorScale,categories?[]:known));
  if(categories)categoricalLayers.set(result,categories);
  owned.add(result);
  return result;
}

export function prepareAreaLayer(data:PreparedMap,options:AreaLayerOptions):MapResult<PreparedAreaLayer>{return attempt(()=>prepare(data,options,'area',undefined));}

export function bindAreaColorScale(layer:PreparedAreaLayer,scale:PreparedAreaLayer['colorScale'],compiled:ReturnType<typeof compileColorScale>):PreparedAreaLayer{
  if(categoricalLayers.has(layer))fail('CATEGORICAL_COLOR_AXIS','Categorical areas use their own palette.','colorAxes');
  const result=Object.freeze({...layer,colorScale:scale});
  colorsCache.set(result,compiled);
  owned.add(result);
  return result;
}

/** A separate category channel preserves the source properties and numeric observations. */
export function prepareCategoricalAreaLayer(data:PreparedMap,options:CategoricalAreaLayerOptions):MapResult<PreparedAreaLayer>{
  return attempt(()=>{
    if(!isPreparedMap(data))fail('UNPREPARED_MAP','Call prepareMap first.','data');
    const input=record(options,'options'),colorKey=text(input.colorKey,'options.colorKey');
    const indexes=new Map<string,number>();
    const categories=array(input.categories,'options.categories',10000).map((raw,index)=>{
      const path='options.categories['+index+']',item=record(raw,path);
      const value=text(item.value,path+'.value');
      if(indexes.has(value))fail('DUPLICATE_COLOR_CATEGORY','Category strings must be unique.',path+'.value');
      indexes.set(value,index);
      return {value,label:item.label===undefined?value:text(item.label,path+'.label'),color:color(item.color,path+'.color')};
    });
    const byFeature=new Map<string,number>();
    for(const feature of data.features){
      const properties=feature.properties;
      const value=properties&&Object.hasOwn(properties,colorKey)?properties[colorKey]:undefined;
      const index=typeof value==='string'?indexes.get(value):undefined;
      if(index!==undefined)byFeature.set(feature.id,index);
    }
    const scale={
      classes:categories.map((item,index)=>({from:index,to:index,name:item.label,color:item.color})),
      missingColor:input.missingColor===undefined?undefined:color(input.missingColor,'options.missingColor'),
    };
    return prepare(data,{...options,colorScale:scale},'area',undefined,undefined,{description:freeze({colorKey,categories}),byFeature});
  });
}

/** Cells are explicitly derived measurements, never administrative boundaries. */
export function prepareGeoHeatmapLayer(input:readonly GeoCellDatum[],options:GeoHeatmapOptions):MapResult<PreparedAreaLayer>{return attempt(()=>{
  const o=record(options,'options'),colSize=bounded(o.colSize,2,1e-9,360,'colSize'),rowSize=bounded(o.rowSize,2,1e-9,180,'rowSize'),ids=new Set<string>();
  const rows:GeoCellDatum[]=array(input,'cells',100000).map((raw,i)=>{const p=record(raw,'cells['+i+']'),id=text(p.id,'cells.id');if(ids.has(id))fail('DUPLICATE_CELL_ID','Cell IDs must be unique.','cells.id');ids.add(id);const position=array(p.coordinate,'cells.coordinate',3),lon=finite(position[0],'cells.longitude'),lat=finite(position[1],'cells.latitude');if(lon< -180||lon>180||lat< -90||lat>90)fail('COORDINATE_RANGE','Expected WGS84 degrees.','cells.coordinate');return {id,name:p.name===undefined?id:text(p.name,'cells.name'),coordinate:[lon,lat],value:p.value===null?null:finite(p.value,'cells.value')};});
  const wrap=(lon:number)=>lon>180?lon-360:lon< -180?lon+360:lon;
  const features=rows.map(row=>{const [lon,lat]=row.coordinate,south=Math.max(-90,lat-rowSize/2),north=Math.min(90,lat+rowSize/2),left=colSize===360?-180:lon-colSize/2,steps=Math.ceil(colSize/90),ring:Position[]=[];
    for(let i=0;i<=steps;i++)ring.push([wrap(left+colSize*i/steps),south]);
    for(let i=steps;i>=0;i--)ring.push([wrap(left+colSize*i/steps),north]);ring.push(ring[0]!);
    return {type:'Feature',id:row.id,properties:{name:row.name,kind:'derived-measurement-cell',longitude:lon,latitude:lat,value:row.value},geometry:{type:'Polygon',coordinates:[ring]}};
  });
  const result=prepareMap({type:'FeatureCollection',features},{source:options.source,maxFeatures:100000,maxVertices:2_000_000});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
  return prepare(result.value,{...options,data:options.data===undefined?rows.map(row=>({featureId:row.id,value:row.value})):options.data},'geoheatmap',freeze(rows),Object.freeze([colSize,rowSize] as const));
});}

export function areaLayerBounds(layers:readonly PreparedAreaLayer[],projection:ProjectionInput):readonly Bounds[]{return layers.flatMap(layer=>{if(!owned.has(layer))fail('UNPREPARED_AREA_LAYER','Call prepareAreaLayer or prepareGeoHeatmapLayer first.','areaLayers');const b=layer.affectsMapView?projectMapGeometry(layer.map,projection).bounds:undefined;return b?[b]:[];});}

const classFrames=new WeakMap<AreaLayerFrame,Map<string,AreaLayerFrame>>();
const areaSources=new WeakMap<AreaLayerFrame,PreparedMap>();
const invisibleGeometry=Object.freeze({polygons:Object.freeze([]),lines:Object.freeze([]),points:Object.freeze([]),path:'',linePath:'',boundaryLines:undefined,boundaryPath:undefined,anchor:undefined,bounds:undefined});
function classFrame(frame:AreaLayerFrame,filter:ColorClassFilter|undefined,categories:CategoryBinding|undefined):AreaLayerFrame {
  if(!filter)return frame;let entries=classFrames.get(frame);const previous=entries?.get(filter.key);if(previous)return previous;
  const features=Object.freeze(frame.features.map(feature=>{
    const value=categories?categories.byFeature.get(feature.id)??null:feature.value;
    return filter.isVisible(value)?feature:Object.freeze({...feature,...invisibleGeometry});
  }));
  const result=Object.freeze({...frame,features});const source=areaSources.get(frame);if(source)areaSources.set(result,source);indexes.set(result,spatialIndex(features.map(f=>f.bounds)));if(!entries){entries=new Map();classFrames.set(frame,entries);}entries.set(filter.key,result);if(entries.size>4)entries.delete(entries.keys().next().value!);return result;
}
// Names are view state. Preserve the cached, language-neutral paths and hit index.
export function nameAreaFrame(frame:AreaLayerFrame,names:Readonly<Record<string,string>>):AreaLayerFrame {
  const features=Object.freeze(frame.features.map(feature=>{
    const name=names[feature.id];
    return name&&name!==feature.name?Object.freeze(copySourceBoundary({...feature,name},feature)):feature;
  }));
  const result=Object.freeze({...frame,features});
  areaSources.set(result,areaSources.get(frame)!);
  indexes.set(result,indexes.get(frame)!);
  return result;
}

export function planAreaLayers(layers:readonly PreparedAreaLayer[],projection:ProjectionInput,transform:Readonly<{scale:number;offsetX:number;offsetY:number}>,precision=3,filters?:ReadonlyMap<string,ColorClassFilter>):readonly AreaLayerFrame[]{
  return Object.freeze(layers.map(layer=>{
    if(!owned.has(layer))fail('UNPREPARED_AREA_LAYER','Call prepareAreaLayer or prepareGeoHeatmapLayer first.','areaLayers');
    const categories=categoricalLayers.get(layer);
    const key=[createProjection(projection).key,precision,transform.scale,transform.offsetX,transform.offsetY].join(':');let cache=frameCache.get(layer);if(!cache){cache=new Map();frameCache.set(layer,cache);}const previous=cache.get(key);if(previous)return classFrame(previous,filters?.get(layer.id),categories);
    const geometry=layoutGeometry(layer.map,projection,transform,precision),values=new Map(layer.values.map(v=>[v.featureId,v.value])),sourceIds=new Set(layer.map.features.map(f=>f.id)),colors=colorsCache.get(layer)!;
    const features=Object.freeze(geometry.map(f=>{
      const value=values.get(f.id)??null;
      const colorValue=categories?categories.byFeature.get(f.id)??null:value;
      return Object.freeze(copySourceBoundary({...f,value,availability:!values.has(f.id)?'absent' as const:value===null?'null' as const:'value' as const,color:layer.colors[f.id]??colors.at(colorValue)},f));
    }));
    const result=Object.freeze({name:layer.name,id:layer.id,kind:layer.kind,features,style:layer.style,colorDomain:colors.domain,unmatchedDataIds:Object.freeze(layer.values.filter(v=>!sourceIds.has(v.featureId)).map(v=>v.featureId)),source:layer.map.source});
    areaSources.set(result,layer.map);indexes.set(result,spatialIndex(features.map(f=>f.bounds)));cache.set(key,result);if(cache.size>4)cache.delete(cache.keys().next().value!);return classFrame(result,filters?.get(layer.id),categories);
  }));
}

export function pickAreaLayers(layers:readonly AreaLayerFrame[],view:Readonly<{scale:number;offsetX:number;offsetY:number}>,x:number,y:number,layerId?:string,tolerance=0,layoutOnly=false,seam?:Position):AreaHit|undefined{
  if(!Number.isFinite(x)||!Number.isFinite(y))return;const point={x:(x-view.offsetX)/view.scale,y:(y-view.offsetY)/view.scale};
  const radius=tolerance/view.scale;for(let i=layers.length-1;i>=0;i--){const layer=layers[i]!;if(layerId!==undefined&&layer.id!==layerId)continue;let selected=indexes.get(layer)?.findTop({left:point.x-radius,right:point.x+radius,top:point.y-radius,bottom:point.y+radius},index=>(seam?containsLinearRegionGeometry:containsRegionGeometry)(layer.features[index]!,point,radius));const source=areaSources.get(layer);if(seam&&source){const id=sourcePolygonAt(source,seam,(_id,index)=>!!layer.features[index]?.bounds),index=layer.features.findIndex(feature=>feature.id===id);if(index>=0&&(selected===undefined||index>selected))selected=index;}if(selected!==undefined)return {layerId:layer.id,feature:layoutOnly?layer.features[selected]!:transformAreaFeature(layer.features[selected]!,view)};}return;
}

export function transformAreaFeature(feature:MapRegion,t:Readonly<{scale:number;offsetX:number;offsetY:number}>):MapRegion{
  if(t.scale===1&&t.offsetX===0&&t.offsetY===0)return feature;
  const point=(p:{x:number;y:number})=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY}),polygons=feature.polygons.map(p=>{const outer=p.outer.map(point);return {outer,holes:p.holes.map(r=>r.map(point)),bounds:{left:p.bounds.left*t.scale+t.offsetX,right:p.bounds.right*t.scale+t.offsetX,top:p.bounds.top*t.scale+t.offsetY,bottom:p.bounds.bottom*t.scale+t.offsetY},...(p.arcs?{arcs:transformArcs(p.arcs,t)}:{})};}),lines=feature.lines.map(l=>l.map(point)),points=feature.points.map(point);
  const result=freeze({...feature,polygons,lines,points,path:pathOfPolygons(polygons),linePath:pathOf(lines,false),bounds:mergeBounds([...polygons.map(p=>p.bounds),...lines.map(boundsOf).filter((b):b is Bounds=>!!b),...(boundsOf(points)?[boundsOf(points)!]:[])]),anchor:feature.anchor?point(feature.anchor):undefined});return Object.freeze(copySourceBoundary({...result},feature,t));
}

/** Internal geographic placement, preserving the source's color domain. */
export function deriveAreaLayer(source:PreparedAreaLayer,map:PreparedMap):PreparedAreaLayer{
  if(!owned.has(source)||!isPreparedMap(map))fail('UNPREPARED_AREA_LAYER','Expected owned source models.','areaLayers');if(map===source.map)return source;
  const ids=new Set(map.features.map(f=>f.id)),domain=colorsCache.get(source)!.domain,result=freeze({...source,map,values:source.values.filter(row=>ids.has(row.featureId)),colorScale:domain&&domain[0]<domain[1]?{...source.colorScale,domain}:source.colorScale});owned.add(result);colorsCache.set(result,colorsCache.get(source)!);
  const categories=categoricalLayers.get(source);
  if(categories)categoricalLayers.set(result,categories);
  return result;
}
