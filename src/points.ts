import {layerCoordinateSpace,layerCoordinate,assertLayerCoordinateSpace} from './layer-coordinate.js';
import type {MapResult,PointDatum,PointPatch,PointLayerOptions,PreparedPointDatum,PositionedPointDatum,PreparedPointLayer,ProjectionInput,PointLayerFrame,PlannedPoint,Position,Bounds,PointPainter,ClusterAlgorithm,CustomClusterAlgorithm,PreparedMap,RegionBubbleDatum,RegionBubbleResult,ColorScale} from './types.js';
import {attempt,array,record,finite,text,fail,freeze} from './validation.js';
import {color,compileColorScale} from './color.js';
import {pointSymbolContains} from './symbols.js';
import {pointSymbolOption as symbolOption,pointRotationOption as rotationOption,pointAppearance as presentation,pointPresentation} from './point-appearance.js';
import type {PointSymbol} from './symbols.js';
import {isPreparedPointSymbol} from './symbol-resource.js';
import type {PreparedPointSymbol} from './symbol-resource.js';
import {isPreparedPointImage} from './image-symbol.js';
import type {PreparedPointImage} from './image-symbol.js';
type PreparedSymbolResource=PreparedPointSymbol|PreparedPointImage;
import {createProjection} from './projection.js';
import {pointPositionResolver} from './point-placement.js';
import {gridGroups,kmeansGroups,customGroups} from './clustering.js';
import {normalizeClusterOverlap,resolveClusterOverlap} from './cluster-overlap.js';
import {clusterMarkerStyle,clusterLabelOptions,prepareClusterLabels,getClusterLabels} from './cluster-style.js';
import {isPreparedMap} from './prepare.js';
import {projectMapGeometry} from './projected.js';
import {interiorAnchor} from './geometry.js';
import {pointIndex} from './point-index.js';
import {bubbleRadius} from './bubble-legend.js';
import type {BubbleRadiusScale} from './bubble-legend.js';
import {bubbleRadiusOption,bubbleDomains,resolveBubbleRadiusInputs} from './bubble-sizing.js';
import type {ResolvedBubbleRadii} from './bubble-sizing.js';
type ResolvedSize=Omit<BubbleRadiusScale,'minRadius'|'maxRadius'>&ResolvedBubbleRadii;
const owned=new WeakSet<object>();
export const isPreparedPointLayer=(value:unknown):value is PreparedPointLayer=>!!value&&typeof value==='object'&&owned.has(value);
const sourceIds=new WeakMap<PreparedPointLayer,ReadonlyMap<string,number>>();
// Preserve original availability without changing the legacy canonical point.value:null shape.
const availabilityFlags=new WeakMap<PreparedPointLayer,Uint8Array>();
const unplacedAvailability=new WeakMap<PreparedPointLayer,ReadonlyMap<string,number>>();
const flagOf=(value:unknown)=>value===undefined?0:value===null?1:2;
export function getPreparedPointAvailability(layer:PreparedPointLayer,id:string):'absent'|'null'|'value'|undefined{const index=sourceIds.get(layer)?.get(id),flag=index===undefined?unplacedAvailability.get(layer)?.get(id):availabilityFlags.get(layer)?.[index];return flag===undefined?undefined:flag===0?'absent':flag===1?'null':'value';}
const cache=new WeakMap<PreparedPointLayer,Map<string,ReturnType<typeof projected>>>();
const explicitSizeDomains=new WeakSet<PreparedPointLayer>();
interface ColorState {readonly scale:ColorScale;readonly compiled:ReturnType<typeof compileColorScale>;readonly colors:readonly string[];}
const colorStates=new WeakMap<PreparedPointLayer,ColorState>();
/** Exact CSS interning reduces duplicate RGB strings; this bounded temporary map is never retained by a layer. */
function resolvedColors(points:readonly PointDatum[],key:'value'|'colorValue',compiled:ReturnType<typeof compileColorScale>):readonly string[]{
  const pool=new Map<string,string>();return Object.freeze(points.map(point=>{const shade=compiled.at(point[key]??null),known=pool.get(shade);if(known!==undefined)return known;if(pool.size<16384)pool.set(shade,shade);return shade;}));
}
/** Compile source extrema once; the public scale is an owned snapshot, never caller-owned configuration. */
function colorState(scale:ColorScale|undefined,key:'value'|'colorValue',source:readonly {readonly value?:number|null;readonly colorValue?:number|null}[],points:readonly PointDatum[]):ColorState|undefined{
  if(scale===undefined)return;
  let min=Infinity,max=-Infinity;for(const point of source){const value=point[key];if(value!==null&&value!==undefined){min=Math.min(min,value);max=Math.max(max,value);}}
  const compiled=compileColorScale(scale,min===Infinity?[]:[min,max]),o=record(scale,'colorScale');
  const snapshot:ColorScale=freeze({type:compiled.type,reversed:compiled.reversed,missingColor:compiled.missing,
    ...(o.domain===undefined?{}:{domain:[...(o.domain as readonly [number,number])] as [number,number]}),
    ...(o.colors===undefined?{}:{colors:[...(o.colors as readonly [string,string])] as [string,string]}),
    ...(o.stops===undefined?{}:{stops:(o.stops as NonNullable<ColorScale['stops']>).map(stop=>({offset:stop.offset,color:stop.color}))}),
    ...(o.classes===undefined?{}:{classes:(o.classes as NonNullable<ColorScale['classes']>).map(entry=>({... (entry.from===undefined?{}:{from:entry.from}),...(entry.to===undefined?{}:{to:entry.to}),color:entry.color,...(entry.name===undefined?{}:{name:entry.name})}))})});
  return {scale:snapshot,compiled,colors:resolvedColors(points,key,compiled)};
}
function pointColor(layer:PreparedPointLayer,index:number,resolved?:readonly string[]):string{const p=layer.points[index]!;return p.color??(layer.type==='bubble'&&(p.value??layer.sizeThreshold)<layer.sizeThreshold?layer.negativeColor:undefined)??(layer.colorScale===undefined?layer.color:(resolved??colorStates.get(layer)!.colors)[index]!);}

interface DerivedProjectionEntry {readonly key:string;readonly indices:readonly number[];readonly ids:ReadonlyMap<string,number>;readonly projections:Map<string,ProjectedData>;}
// Entries hold geometry/IDs, not old point-layer models; repeated patches do not retain an ancestry chain.
const derivedProjectionCaches=new WeakMap<PreparedPointLayer,DerivedProjectionEntry[]>();
const number=(v:unknown,fallback:number,path:string,min:number,max:number)=>{const n=v===undefined?fallback:finite(v,path);if(n<min||n>max)fail('INVALID_POINT_OPTION','Point option outside its supported range.',path);return n;};
interface PointExtents {readonly radius:number;readonly strokeWidth:number;readonly offset:number;}
const pointExtents=new WeakMap<PreparedPointLayer,PointExtents>(),symbolResources=new WeakMap<PreparedPointLayer,ReadonlyMap<PreparedSymbolResource,number>>();
function resourceUse(resources:Map<PreparedSymbolResource,number>,symbol:PointSymbol|undefined,delta:number){if(!isPreparedPointSymbol(symbol)&&!isPreparedPointImage(symbol))return false;const prior=resources.get(symbol)??0,next=prior+delta;if(next>0)resources.set(symbol,next);else resources.delete(symbol);return prior===0&&next>0;}
function resourceBudget(resources:ReadonlyMap<PreparedSymbolResource,number>,temporary=false){let vertices=0;for(const symbol of resources.keys())vertices+=symbol.vertexCount;if(resources.size>(temporary?128:64)||vertices>(temporary?65536:32768))fail('POINT_SYMBOL_BUDGET','A point layer supports at most 64 distinct custom resources and 32768 total distinct vertices.','points.symbol');}
function extentsOf(layer:PreparedPointLayer):PointExtents{let radius=Math.max(layer.radius,typeof layer.maxRadius==='number'?layer.maxRadius:0),strokeWidth=layer.strokeWidth,offset=0;for(const p of layer.points){radius=Math.max(radius,p.radius??0);strokeWidth=Math.max(strokeWidth,p.strokeWidth??0);if(p.placement?.offset)offset=Math.max(offset,Math.abs(p.placement.offset.x),Math.abs(p.placement.offset.y));}if(layer.cluster.enabled){radius=Math.max(radius,layer.cluster.marker?.radius??0,layer.cluster.noiseStyle?.radius??0);strokeWidth=Math.max(strokeWidth,layer.cluster.marker?.strokeWidth??0,layer.cluster.noiseStyle?.strokeWidth??0);for(const zone of layer.cluster.zones){radius=Math.max(radius,zone.radius??0,zone.marker?.radius??0);strokeWidth=Math.max(strokeWidth,zone.marker?.strokeWidth??0);}}return Object.freeze({radius,strokeWidth,offset});}
export function preparePointLayer(input:readonly PointDatum[],options:PointLayerOptions):MapResult<PreparedPointLayer>{return preparePointLayerFromSource(input,options);}

export function bindPointColorScale(layer:PreparedPointLayer,scale:ColorScale,compiled:ReturnType<typeof compileColorScale>):PreparedPointLayer{
  const result=Object.freeze({...layer,colorScale:scale,colorDomain:compiled.domain});
  owned.add(result);
  sourceIds.set(result,sourceIds.get(layer)!);
  availabilityFlags.set(result,availabilityFlags.get(layer)!);
  const unplaced=unplacedAvailability.get(layer);
  if(unplaced)unplacedAvailability.set(result,unplaced);
  symbolResources.set(result,symbolResources.get(layer)!);
  pointExtents.set(result,pointExtents.get(layer)!);
  if(explicitSizeDomains.has(layer))explicitSizeDomains.add(result);
  let projections=cache.get(layer);
  if(!projections){projections=new Map();cache.set(layer,projections);}
  cache.set(result,projections);
  colorStates.set(result,{scale,compiled,colors:resolvedColors(layer.points,layer.colorKey,compiled)});
  return result;
}
/** Point/bubble series with explicit projected input or an owned source geometry anchor. */
export function preparePositionedPointLayer(input:readonly PositionedPointDatum[],options:PointLayerOptions,map?:PreparedMap):MapResult<PreparedPointLayer>{return preparePointLayerFromSource(input,options,undefined,{map});}
function preparePointLayerFromSource(input:readonly PositionedPointDatum[],options:PointLayerOptions,colorSource?:readonly RegionBubbleDatum[],positioned?:Readonly<{map?:PreparedMap}>):MapResult<PreparedPointLayer>{return attempt(()=>{
  const o=record(options,'options'),id=text(o.id,'options.id'),type=o.type??'point';if(o.affectsMapView!==undefined&&typeof o.affectsMapView!=='boolean')fail('INVALID_POINT_OPTION','affectsMapView must be boolean.','affectsMapView');if(type!=='point'&&type!=='bubble')fail('INVALID_LAYER_TYPE','Expected point or bubble.','options.type');
  const coordinateSpace=layerCoordinateSpace(o.coordinateSpace);const colorKey=o.colorKey??'value';if(colorKey!=='value'&&colorKey!=='colorValue')fail('INVALID_COLOR_KEY','Expected value or colorValue.','colorKey');
  const negativePolicy=o.negativePolicy??'reject';if(!['reject','absolute','hide'].includes(String(negativePolicy)))fail('INVALID_NEGATIVE_POLICY','Expected reject, absolute or hide.','negativePolicy');
  const sizeThreshold=o.sizeThreshold===undefined?0:finite(o.sizeThreshold,'sizeThreshold');if(o.sizeByAbsoluteValue!==undefined&&typeof o.sizeByAbsoluteValue!=='boolean')fail('INVALID_POINT_OPTION','sizeByAbsoluteValue must be boolean.','sizeByAbsoluteValue');const sizeByAbsoluteValue=o.sizeByAbsoluteValue??negativePolicy==='absolute';
  const resources=new Map<PreparedSymbolResource,number>(),symbol=symbolOption(o.symbol??'circle','options.symbol');resourceUse(resources,symbol,1);
  const limit=number(o.maxPoints,1_000_000,'options.maxPoints',1,2_000_000),ids=new Map<string,number>(),rows=array(input,'points',limit),flags=new Uint8Array(rows.length);
  const resolvePosition=positioned?pointPositionResolver(coordinateSpace,positioned.map):undefined;
  const points:PreparedPointDatum[]=rows.map((raw,i)=>{const path='points['+i+']',p=record(raw,path),style=presentation(p,path,type),id=text(p.id,path+'.id');if(resourceUse(resources,style.symbol,1))resourceBudget(resources);if(ids.has(id))fail('DUPLICATE_POINT_ID','Point IDs must be unique within each layer.',path+'.id');ids.set(id,i);flags[i]=flagOf(p.value);
    if(!resolvePosition&&p.placement!==undefined)fail('POINT_PLACEMENT_UNSUPPORTED','Call preparePositionedPointLayer for positioned points.',path+'.placement');
    const position=resolvePosition?.(p,path)??{coordinate:layerCoordinate(p.coordinate,coordinateSpace,path+'.coordinate')};
    const value=p.value===undefined||p.value===null?null:finite(p.value,path+'.value');if(type==='bubble'&&negativePolicy==='reject'&&value!==null&&value<sizeThreshold)fail('NEGATIVE_BUBBLE','Bubble values below the size threshold are rejected.','points.value');
    return {id,...style,...(p.colorValue===undefined?{}:{colorValue:p.colorValue===null?null:finite(p.colorValue,path+'.colorValue')}),name:p.name===undefined?id:text(p.name,path+'.name'),...position,value,...(p.color===undefined?{}:{color:color(p.color,path+'.color')})};
  });
  const palette=colorState(o.colorScale as ColorScale|undefined,colorKey,colorSource??points,points);
  const settings={sizeThreshold,sizeByAbsoluteValue,negativePolicy:negativePolicy as PreparedPointLayer['negativePolicy']};
  let sizeDomain:readonly [number,number]|undefined,sizeValueDomain:readonly [number,number]|undefined;
  if(type==='bubble')({sizeDomain,sizeValueDomain}=bubbleDomains(points,settings,o.sizeDomain));
  else if(o.sizeDomain!==undefined){const d=array(o.sizeDomain,'options.sizeDomain',2);const min=finite(d[0],'sizeDomain[0]'),max=finite(d[1],'sizeDomain[1]');if(d.length!==2||min<0||max<=min)fail('INVALID_SIZE_DOMAIN','Size domain must be increasing and nonnegative.','options.sizeDomain');sizeDomain=[min,max];}
  else {let min=Infinity,max=-Infinity;for(const p of points)if(p.value!==null&&p.value!==undefined){min=Math.min(min,p.value);max=Math.max(max,p.value);}if(min!==Infinity)sizeDomain=[min,max];}
  const minRadius=bubbleRadiusOption(o.minRadius,3,'minRadius'),maxRadius=bubbleRadiusOption(o.maxRadius,24,'maxRadius');
  if(type!=='bubble'&&(typeof minRadius==='string'||typeof maxRadius==='string'))fail('INVALID_RADIUS','Relative radii are supported only for bubble layers.','minRadius');
  if(typeof minRadius===typeof maxRadius){const min=typeof minRadius==='number'?minRadius:Number(minRadius.slice(0,-1)),max=typeof maxRadius==='number'?maxRadius:Number(maxRadius.slice(0,-1));if(max<min)fail('INVALID_RADIUS','Maximum radius must be at least minimum radius.','maxRadius');}
  const cluster=o.cluster===undefined?{}:record(o.cluster,'options.cluster');if(cluster.enabled!==undefined&&typeof cluster.enabled!=='boolean')fail('INVALID_CLUSTER','enabled must be boolean.','cluster.enabled');
  if(cluster.allowOverlap!==undefined&&typeof cluster.allowOverlap!=='boolean')fail('INVALID_CLUSTER_OVERLAP','allowOverlap must be boolean.','cluster.allowOverlap');const overlap=cluster.overlap===undefined?undefined:normalizeClusterOverlap(cluster.overlap);
  const marker=cluster.marker===undefined?undefined:clusterMarkerStyle(cluster.marker,'cluster.marker','point'),noiseStyle=cluster.noiseStyle===undefined?undefined:clusterMarkerStyle(cluster.noiseStyle,'cluster.noiseStyle',type),label=cluster.label===undefined?undefined:clusterLabelOptions(cluster.label,'cluster.label');
  const algorithm=(cluster.algorithm??(cluster.customAlgorithm?'custom':'grid')) as ClusterAlgorithm;if(!['grid','kmeans','optimizedKmeans','auto','custom'].includes(algorithm))fail('INVALID_CLUSTER_ALGORITHM','Unsupported clustering algorithm.','cluster.algorithm');
  if(algorithm==='custom'&&typeof cluster.customAlgorithm!=='function'||algorithm!=='custom'&&cluster.customAlgorithm!==undefined)fail('INVALID_CLUSTER_ALGORITHM','Custom clustering requires a matching callback.','cluster.customAlgorithm');
  const zones=(cluster.zones===undefined?[]:array(cluster.zones,'cluster.zones',100)).map(raw=>{const z=record(raw,'cluster.zone'),from=number(z.from,0,'cluster.zone.from',0,2_000_000),to=z.to===undefined?undefined:number(z.to,0,'cluster.zone.to',0,2_000_000);if(to!==undefined&&to<from)fail('INVALID_CLUSTER_ZONE','Zone bounds must increase.','cluster.zone');return {from,...(to===undefined?{}:{to}),...(z.radius===undefined?{}:{radius:number(z.radius,10,'cluster.zone.radius',0,256)}),...(z.color===undefined?{}:{color:color(z.color,'cluster.zone.color')}),...(z.marker===undefined?{}:{marker:clusterMarkerStyle(z.marker,'cluster.zone.marker','point')}),...(z.label===undefined?{}:{label:clusterLabelOptions(z.label,'cluster.zone.label')})};});
  if(marker||noiseStyle||zones.some(zone=>zone.marker!==undefined)){resourceUse(resources,marker?.symbol,1);resourceUse(resources,noiseStyle?.symbol,1);for(const zone of zones)resourceUse(resources,zone.marker?.symbol,1);resourceBudget(resources);}
  const sizeBy=o.sizeBy??'area';if(sizeBy!=='area'&&sizeBy!=='radius')fail('INVALID_SIZE_BY','Expected area or radius.','sizeBy');
  const result:PreparedPointLayer=freeze({coordinateSpace,colorScale:palette?.scale,colorKey,colorDomain:palette?.compiled.domain,colorSourceCount:(colorSource??points).length,affectsMapView:o.affectsMapView===true,name:o.name===undefined?id:text(o.name,'options.name'),schema:'neural-map-points/1' as const,id,type,symbol,rotation:rotationOption(o.rotation,'options.rotation'),regionData:undefined,negativePolicy:negativePolicy as PreparedPointLayer['negativePolicy'],negativeColor:o.negativeColor===undefined?undefined:color(o.negativeColor,'negativeColor'),points,radius:number(o.radius,4,'radius',0,256),minRadius,maxRadius,sizeDomain,sizeValueDomain,sizeThreshold,sizeByAbsoluteValue,sizeBy,color:color(o.color??'#007aff','options.color'),opacity:number(o.opacity,.75,'opacity',0,1),stroke:color(o.stroke??'#ffffff','stroke'),strokeWidth:number(o.strokeWidth,1,'strokeWidth',0,32),cluster:{...(marker?{marker}:{}),...(noiseStyle?{noiseStyle}:{}),...(label===undefined?{}:{label}),allowOverlap:cluster.allowOverlap!==false,overlap:cluster.allowOverlap===false?(overlap??normalizeClusterOverlap({})):undefined,enabled:cluster.enabled===true,algorithm,zones,customAlgorithm:cluster.customAlgorithm as CustomClusterAlgorithm|undefined,distance:number(cluster.distance,40,'cluster.distance',8,512),iterations:number(cluster.iterations,8,'cluster.iterations',1,100),threshold:number(cluster.threshold,10000,'cluster.threshold',1,2_000_000),cellSize:number(cluster.cellSize,48,'cluster.cellSize',8,512),minPoints:number(cluster.minPoints,2,'cluster.minPoints',2,100000)}});
  if(!Number.isInteger(result.cluster.minPoints)||!Number.isInteger(result.cluster.iterations)||!Number.isInteger(result.cluster.threshold))fail('INVALID_CLUSTER','Minimum cluster size must be an integer.','cluster.minPoints');
  prepareClusterLabels(result.cluster);owned.add(result);symbolResources.set(result,resources);pointExtents.set(result,extentsOf(result));sourceIds.set(result,ids);availabilityFlags.set(result,flags);if(palette)colorStates.set(result,palette);if(o.sizeDomain!==undefined)explicitSizeDomains.add(result);return result;
});}
function geometryCaches(previous:ReadonlyMap<string,ProjectedData>,valuesChanged:boolean,preserveCustom:boolean,overlapChanged:boolean):Map<string,ProjectedData>{
  const result=new Map<string,ProjectedData>();for(const [key,source] of previous){
    let overlaps=source.overlapTemplates?new Map(source.overlapTemplates):undefined;for(const [key,entry]of source.clusterTemplates??[])if(entry.data.overlap){overlaps??=new Map<string,ClusterOverlapState>();overlaps.set(key,entry.data.overlap);}for(const [key,entry]of source.clusters)if(entry.overlap){overlaps??=new Map<string,ClusterOverlapState>();overlaps.set(key,entry.overlap);}while(overlaps&&overlaps.size>2)overlaps.delete(overlaps.keys().next().value!);
    const templates=new Map<string,ClusterTemplate>();for(const [key,entry] of source.clusterTemplates??[])if(preserveCustom||entry.data.algorithm!=='custom')templates.set(key,{data:entry.data,valuesDirty:entry.valuesDirty||valuesChanged,overlapDirty:entry.overlapDirty||overlapChanged});for(const [key,data] of source.clusters)if(preserveCustom||data.algorithm!=='custom')templates.set(key,{data,valuesDirty:valuesChanged,overlapDirty:overlapChanged});while(templates.size>2)templates.delete(templates.keys().next().value!);
    result.set(key,{positions:source.positions,index:source.index,bounds:source.bounds,all:source.all,clusters:new Map(),clusterTemplates:templates,...(overlaps?.size?{overlapTemplates:overlaps}:{}),...(source.optimizedSeeds?{optimizedSeeds:source.optimizedSeeds}:{})});
  }return result;
}
/** Transactional source edits. Geometry-only caches survive value/style changes; coordinate edits rebuild them. */
export function patchPointLayer(layer:PreparedPointLayer,changes:readonly PointPatch[]):MapResult<PreparedPointLayer>{return attempt(()=>{
  if(!owned.has(layer))fail('UNPREPARED_POINT_LAYER','Expected an owned prepared point layer.','layer');
  if(layer.regionData!==undefined)fail('REGION_POINT_PATCH_UNSUPPORTED','Rebuild region-derived bubbles with prepareRegionBubbleLayer to preserve interior anchors and unmatched source records.','layer.regionData');
  const input=array(changes,'changes'),seen=new Set<string>(),replacements:Array<Readonly<{index:number;point:PreparedPointDatum;flag:number}>>=[];let coordinatesChanged=false,valuesChanged=false,colorValuesChanged=false,flagsChanged=false,legacyMetadataChanged=false,extentsChanged=false;let resources:Map<PreparedSymbolResource,number>|undefined;
  for(let i=0;i<input.length;i++){
    const path='changes['+i+']',patch=record(input[i],path),id=text(patch.id,path+'.id'),index=sourceIds.get(layer)!.get(id);if(seen.has(id))fail('DUPLICATE_POINT_PATCH','Each source ID may be patched only once.','changes');seen.add(id);if(index===undefined)fail('UNKNOWN_POINT_PATCH_ID','Patches may only update existing source IDs.',path+'.id');
    for(const key of Object.keys(patch))if(!['id','name','coordinate','value','colorValue','color','symbol','rotation','radius','stroke','strokeWidth','opacity','className'].includes(key))fail('UNSUPPORTED_POINT_PATCH_FIELD','The patch contains an unsupported field.',path+'.'+key);
    const original=layer.points[index]!,updates:{className?:string;name?:string;coordinate?:Position;value?:number|null;colorValue?:number|null|undefined;color?:string;symbol?:PointSymbol;rotation?:number;radius?:number;stroke?:string;strokeWidth?:number;opacity?:number}={};
    if(patch.name!==undefined){const name=text(patch.name,path+'.name');if(name!==original.name)updates.name=name;}
    if(patch.coordinate!==undefined){const [lon,lat]=layerCoordinate(patch.coordinate,layer.coordinateSpace,path+'.coordinate');if(lon!==original.coordinate[0]||lat!==original.coordinate[1]){if(original.placement)fail('POINT_PLACEMENT_REBIND_REQUIRED','Rebuild the positioned point layer to change a source placement.',path+'.coordinate');updates.coordinate=[lon,lat];coordinatesChanged=true;}}
    let flag=availabilityFlags.get(layer)![index]!;if(patch.value!==undefined){const value=patch.value===null?null:finite(patch.value,path+'.value'),nextFlag=flagOf(value);if(layer.type==='bubble'&&layer.negativePolicy==='reject'&&value!==null&&value<layer.sizeThreshold)fail('NEGATIVE_BUBBLE','Bubble values below the size threshold are rejected.',path+'.value');if(value!==original.value||nextFlag!==flag){updates.value=value;if(value!==original.value)valuesChanged=true;if(nextFlag!==flag)flagsChanged=true;flag=nextFlag;}}
    if(Object.hasOwn(patch,'colorValue')){const value=patch.colorValue===undefined?undefined:patch.colorValue===null?null:finite(patch.colorValue,path+'.colorValue');if(value!==original.colorValue){updates.colorValue=value;colorValuesChanged=true;}}
    if(patch.color!==undefined){const shade=color(patch.color,path+'.color');if(shade!==original.color)updates.color=shade;}
    if(patch.symbol!==undefined){const symbol=symbolOption(patch.symbol,path+'.symbol');if(symbol!==original.symbol){updates.symbol=symbol;resources??=new Map(symbolResources.get(layer));resourceUse(resources,original.symbol,-1);resourceUse(resources,symbol,1);resourceBudget(resources,true);}}
    if(patch.rotation!==undefined){const rotation=rotationOption(patch.rotation,path+'.rotation');if(rotation!==original.rotation)updates.rotation=rotation;}
    const style=presentation({radius:patch.radius,stroke:patch.stroke,strokeWidth:patch.strokeWidth,opacity:patch.opacity,className:patch.className},path,layer.type);for(const key of ['radius','stroke','strokeWidth','opacity','className'] as const){const value=style[key];if(value!==undefined&&value!==original[key]){Object.assign(updates,{[key]:value});if(key==='radius'||key==='strokeWidth')extentsChanged=true;}}
    if(Object.keys(updates).some(key=>key!=='colorValue'))legacyMetadataChanged=true;
    if(Object.keys(updates).length){const point={...original,...updates};if(Object.hasOwn(updates,'colorValue')&&updates.colorValue===undefined)delete point.colorValue;replacements.push({index,point:freeze(point),flag});}
  }
  if(!replacements.length)return layer;if(resources)resourceBudget(resources);
  const points=layer.points.slice();for(const replacement of replacements)points[replacement.index]=replacement.point;
  let sizeDomain=layer.sizeDomain,sizeValueDomain=layer.sizeValueDomain;
  if(valuesChanged&&layer.type==='bubble')({sizeDomain,sizeValueDomain}=bubbleDomains(points,layer,explicitSizeDomains.has(layer)?layer.sizeDomain:undefined));
  else if(valuesChanged&&!explicitSizeDomains.has(layer)){let min=Infinity,max=-Infinity;for(const point of points){const value=point.value;if(value===null||value===undefined)continue;min=Math.min(min,value);max=Math.max(max,value);}if(min===Infinity)sizeDomain=undefined;else if(!sizeDomain||sizeDomain[0]!==min||sizeDomain[1]!==max)sizeDomain=[min,max];}
  if(sizeDomain&&layer.sizeDomain&&sizeDomain[0]===layer.sizeDomain[0]&&sizeDomain[1]===layer.sizeDomain[1])sizeDomain=layer.sizeDomain;if(sizeValueDomain&&layer.sizeValueDomain&&sizeValueDomain[0]===layer.sizeValueDomain[0]&&sizeValueDomain[1]===layer.sizeValueDomain[1])sizeValueDomain=layer.sizeValueDomain;
  let palette=colorStates.get(layer);
  if(palette&&(layer.colorKey==='value'?valuesChanged:colorValuesChanged)){
    let min=Infinity,max=-Infinity;for(const point of points){const value=point[layer.colorKey];if(value!==undefined&&value!==null){if(palette.compiled.type==='logarithmic'&&value<=0)fail('INVALID_LOG_VALUE','Logarithmic colors require positive values.','colorScale');min=Math.min(min,value);max=Math.max(max,value);}}
    const domain=palette.scale.domain??(min===Infinity?undefined:[min,max] as const),priorDomain=palette.compiled.domain;
    if(domain===priorDomain||domain&&priorDomain&&domain[0]===priorDomain[0]&&domain[1]===priorDomain[1]){
      const colors=palette.colors.slice();for(const replacement of replacements)if(layer.points[replacement.index]![layer.colorKey]!==replacement.point[layer.colorKey])colors[replacement.index]=palette.compiled.at(replacement.point[layer.colorKey]??null);palette={scale:palette.scale,compiled:palette.compiled,colors:Object.freeze(colors)};
    }else palette=colorState(layer.colorScale,layer.colorKey,points,points);
  }
  const result=Object.freeze({...layer,colorScale:palette?.scale,colorDomain:palette?.compiled.domain,points:Object.freeze(points),sizeDomain:sizeDomain===undefined?undefined:Object.freeze(sizeDomain),sizeValueDomain:sizeValueDomain===undefined?undefined:Object.freeze(sizeValueDomain)});owned.add(result);symbolResources.set(result,resources??symbolResources.get(layer)!);pointExtents.set(result,extentsChanged?extentsOf(result):pointExtents.get(layer)!);if(palette)colorStates.set(result,palette);sourceIds.set(result,sourceIds.get(layer)!);const flags=flagsChanged?availabilityFlags.get(layer)!.slice():availabilityFlags.get(layer)!;if(flagsChanged)for(const replacement of replacements)flags[replacement.index]=replacement.flag;availabilityFlags.set(result,flags);if(explicitSizeDomains.has(layer))explicitSizeDomains.add(result);
  if(!coordinatesChanged){const projections=cache.get(layer);if(projections)cache.set(result,geometryCaches(projections,valuesChanged,!legacyMetadataChanged,extentsChanged||layer.type==='bubble'&&valuesChanged));const derived=derivedProjectionCaches.get(layer);if(derived)derivedProjectionCaches.set(result,derived.map(entry=>({...entry,projections:geometryCaches(entry.projections,valuesChanged,!legacyMetadataChanged,extentsChanged||layer.type==='bubble'&&valuesChanged)})));}
  return result;
});}
interface Collection {readonly positions:readonly Position[];readonly index:ReturnType<typeof pointIndex>;readonly bounds:Bounds;readonly all:readonly number[];}
interface ClusterOverlapState {readonly metrics:Float64Array;readonly ids:readonly string[];readonly offsets:readonly (import('./types.js').XY|undefined)[];}
interface ClusterTemplate {readonly data:ClusterData;readonly valuesDirty:boolean;readonly overlapDirty:boolean;}
interface ProjectedData extends Collection {readonly overlapTemplates?:Map<string,ClusterOverlapState>;readonly clusterTemplates?:Map<string,ClusterTemplate>;readonly clusters:Map<string,ClusterData>;optimizedSeeds?:Readonly<{scale:number;positions:readonly Position[]}>;}
interface ClusterData extends Collection {readonly overlap?:ClusterOverlapState;readonly algorithm:ClusterAlgorithm;readonly points:readonly PlannedPoint[];readonly byId:ReadonlyMap<string,number>;}
type VisiblePointIndices=readonly number[]|Uint32Array;
interface PointState {readonly layer:PreparedPointLayer;readonly size:ResolvedSize;readonly source:ProjectedData;readonly cluster:ClusterData|undefined;readonly visible:VisiblePointIndices;readonly transform:Readonly<{scale:number;offsetX:number;offsetY:number}>;}
const states=new WeakMap<PointLayerFrame,PointState>();
function collection(positions:readonly Position[],active:readonly number[]=positions.map((_,i)=>i)):Collection {
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const i of active){const [x,y]=positions[i]!;left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}
  const bounds=Object.freeze({left,top,right,bottom});
  return {positions,index:pointIndex(positions,active,bounds),bounds,all:active};
}
function projected(layer:PreparedPointLayer,name:ProjectionInput):ProjectedData {
  const projection=createProjection(name);assertLayerCoordinateSpace(layer.coordinateSpace,projection,'pointLayers');
  const positions=layer.points.map(p=>p.placement?.type==='projected'&&p.placement.projection.key===projection.key?p.placement.coordinate:projection.forward(p.coordinate));
  const active:number[]=[];
  for(let i=0;i<layer.points.length;i++)if(projection.visible(layer.points[i]!.coordinate))active.push(i);
  return {...collection(positions,active),clusters:new Map()};
}
function cachedProjection(layer:PreparedPointLayer,input:ProjectionInput):ProjectedData{const projection=createProjection(input);assertLayerCoordinateSpace(layer.coordinateSpace,projection,'pointLayers');let projections=cache.get(layer);if(!projections){projections=new Map();cache.set(layer,projections);}let source=projections.get(projection.key);if(!source){source=projected(layer,projection);projections.set(projection.key,source);if(projections.size>4)projections.delete(projections.keys().next().value!);}return source;}
/** Source projected positions only: no cluster glyphs, per-point scenes or camera-dependent symbol padding. */
export function pointLayerBounds(layers:readonly PreparedPointLayer[],input:ProjectionInput):readonly Bounds[]{
  const result:Bounds[]=[],projection=createProjection(input);for(const layer of layers){if(!owned.has(layer))fail('UNPREPARED_POINT_LAYER','Call preparePointLayer first.','pointLayers');assertLayerCoordinateSpace(layer.coordinateSpace,projection,'pointLayers');if(!layer.affectsMapView)continue;const bounds=cachedProjection(layer,projection).bounds;if(Number.isFinite(bounds.left)&&Number.isFinite(bounds.top)&&Number.isFinite(bounds.right)&&Number.isFinite(bounds.bottom))result.push(bounds);}return Object.freeze(result);
}
function radiusOf(layer:PreparedPointLayer,index:number,size:ResolvedSize):number {
  return layer.type==='point'?layer.points[index]!.radius??layer.radius:bubbleRadius(size,layer.points[index]!.value);
}
function sourcePoint(layer:PreparedPointLayer,source:ProjectedData,index:number,size:ResolvedSize,noise=false):PlannedPoint {
  const p=layer.points[index]!,pos=source.positions[index]!,style=noise?layer.cluster.noiseStyle:undefined,className=p.className??style?.className;
  return {symbol:p.symbol??style?.symbol??layer.symbol,rotation:p.rotation??style?.rotation??layer.rotation,id:p.id,layerId:layer.id,name:p.name??p.id,coordinate:p.coordinate,value:p.value??null,colorValue:p.colorValue,x:pos[0],y:pos[1],radius:layer.type==='point'?(p.radius??style?.radius??layer.radius):radiusOf(layer,index,size),color:p.color??style?.color??pointColor(layer,index),opacity:p.opacity??style?.opacity??layer.opacity,stroke:p.stroke??style?.stroke??layer.stroke,strokeWidth:p.strokeWidth??style?.strokeWidth??layer.strokeWidth,...(className===undefined?{}:{className}),...(p.placement===undefined?{}:{placement:p.placement}),memberIds:[p.id],count:1};
}
function clusterPresentation(layer:PreparedPointLayer,points:readonly PlannedPoint[],scale:number,prior?:ClusterOverlapState):Readonly<{points:readonly PlannedPoint[];overlap:ClusterOverlapState}> {
  const metrics=new Float64Array(points.length*4),ids=points.map(point=>point.id);let same=!!prior&&prior.ids.length===points.length;
  for(let index=0;index<points.length;index++){
    const point=points[index]!,anchor=point.clusterAnchor??point,offset=index*4;metrics[offset]=anchor.x*scale+(point.placement?.offset?.x??0);metrics[offset+1]=anchor.y*scale+(point.placement?.offset?.y??0);metrics[offset+2]=point.radius+point.strokeWidth/2;metrics[offset+3]=point.count;
    if(same&&(prior!.ids[index]!==point.id||prior!.metrics[offset]!==metrics[offset]||prior!.metrics[offset+1]!==metrics[offset+1]||prior!.metrics[offset+2]!==metrics[offset+2]||prior!.metrics[offset+3]!==point.count))same=false;
  }
  let overlap=prior;if(!same){
    const circles=points.map((_point,index)=>({x:metrics[index*4]!,y:metrics[index*4+1]!,radius:metrics[index*4+2]!,count:metrics[index*4+3]!})),result=resolveClusterOverlap(circles,layer.cluster.overlap);if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
    overlap={metrics,ids:Object.freeze(ids),offsets:result.value.offsets};
  }
  const placed=points.map((point,index)=>{if(point.count===1)return point;const anchor=point.clusterAnchor??{x:point.x,y:point.y},offset=overlap!.offsets[index]??{x:0,y:0};return freeze({...point,x:anchor.x+offset.x/scale,y:anchor.y+offset.y/scale,clusterAnchor:anchor,clusterOffset:offset});});
  return {points:Object.freeze(placed),overlap:overlap!};
}
function clustersOf(layer:PreparedPointLayer,source:ProjectedData,name:ProjectionInput,scale:number,visibleCount:number,size:ResolvedSize):ClusterData {
  const algorithm=layer.cluster.algorithm==='auto'?(visibleCount>layer.cluster.threshold?'grid':'kmeans'):layer.cluster.algorithm,key=scale+':'+algorithm+(typeof layer.minRadius==='string'||typeof layer.maxRadius==='string'?':'+size.minRadius+':'+size.maxRadius:''),cached=source.clusters.get(key);if(cached)return cached;
  const template=source.clusterTemplates?.get(key);if(template){
    const points=template.data.points.map(point=>{if(point.count===1)return freeze(sourcePoint(layer,source,sourceIds.get(layer)!.get(point.memberIds[0]!)!,size,true));if(!template.valuesDirty)return point;let value=0,measured=0;for(const id of point.memberIds){const v=layer.points[sourceIds.get(layer)!.get(id)!]!.value;if(v!==null&&v!==undefined){value+=v;measured++;}}return freeze({...point,value:measured?value:null});});
    const presentation=!layer.cluster.allowOverlap&&template.overlapDirty&&template.data.overlap?clusterPresentation(layer,points,scale,template.data.overlap):undefined,placed=presentation?.points??Object.freeze(points),result={...template.data,...(presentation?{...collection(placed.map(point=>[point.x,point.y])),overlap:presentation.overlap}:{}),points:placed};source.clusterTemplates!.delete(key);source.clusters.set(key,result);while(source.clusters.size+(source.clusterTemplates?.size??0)>2){if(source.clusterTemplates?.size)source.clusterTemplates.delete(source.clusterTemplates.keys().next().value!);else source.clusters.delete(source.clusters.keys().next().value!);}return result;
  }
  const prior=source.optimizedSeeds,seeds=algorithm==='optimizedKmeans'&&prior&&scale>=prior.scale&&scale/prior.scale<=2?prior.positions:undefined,active=source.all;
  const groups=algorithm==='grid'?gridGroups(source.positions,scale,layer.cluster.cellSize,active):(()=>{
    const positions=active.map(i=>source.positions[i]!);
    const result=algorithm==='custom'?customGroups(active.map(i=>layer.points[i]!),positions,scale,layer.cluster):kmeansGroups(positions,scale,layer.cluster,seeds);
    return result.map(group=>({key:group.key,members:group.members.map(i=>active[i]!)}));
  })();
  const points:PlannedPoint[]=[],projection=createProjection(name),labels=getClusterLabels(layer.cluster),marker=layer.cluster.marker;
  for(const {key,members} of groups){
    if(members.length<layer.cluster.minPoints){for(const index of members)points.push(freeze(sourcePoint(layer,source,index,size,true)));continue;}
    let x=0,y=0,value=0,measured=0;for(const index of members){const p=source.positions[index]!;x+=p[0];y+=p[1];const v=layer.points[index]!.value;if(v!==null&&v!==undefined){value+=v;measured++;}}
    x/=members.length;y/=members.length;const zone=layer.cluster.zones.find(z=>members.length>=z.from&&(z.to===undefined||members.length<=z.to));let id='cluster:'+key;while(sourceIds.get(layer)!.has(id))id+='+';
    const zoneMarker=zone?.marker,className=zoneMarker?.className??marker?.className,clusterLabel=zone?labels?.zones.get(zone):labels?.base;
    points.push(freeze({symbol:zoneMarker?.symbol??marker?.symbol??'circle',rotation:zoneMarker?.rotation??marker?.rotation??0,id,layerId:layer.id,name:members.length+' puntos',coordinate:projection.inverse([x,y])??layer.points[members[0]!]!.coordinate,value:measured?value:null,colorValue:undefined,x,y,radius:zoneMarker?.radius??zone?.radius??marker?.radius??Math.min(30,10+Math.log2(members.length)*2),color:zoneMarker?.color??zone?.color??marker?.color??layer.color,opacity:zoneMarker?.opacity??marker?.opacity??layer.opacity,stroke:zoneMarker?.stroke??marker?.stroke??layer.stroke,strokeWidth:zoneMarker?.strokeWidth??marker?.strokeWidth??layer.strokeWidth,...(className===undefined?{}:{className}),...(clusterLabel===undefined?{}:{clusterLabel}),memberIds:Object.freeze(members.map(i=>layer.points[i]!.id)),count:members.length}));
  }
  const presentation=!layer.cluster.allowOverlap&&points.some(point=>point.count>1)?clusterPresentation(layer,points,scale,source.overlapTemplates?.get(key)):undefined,placed=presentation?.points??Object.freeze(points),result={algorithm,...collection(placed.map(p=>[p.x,p.y])),points:placed,byId:new Map(placed.map((p,i)=>[p.id,i])),...(presentation?{overlap:presentation.overlap}:{})};if(algorithm==='optimizedKmeans')source.optimizedSeeds={scale,positions:presentation?placed.map(point=>{const anchor=point.clusterAnchor??point;return [anchor.x,anchor.y] as Position;}):result.positions};source.clusters.set(key,result);while(source.clusters.size+(source.clusterTemplates?.size??0)>2){if(source.clusterTemplates?.size)source.clusterTemplates.delete(source.clusterTemplates.keys().next().value!);else source.clusters.delete(source.clusters.keys().next().value!);}return result;
}
function query(source:Collection,bounds:Bounds):VisiblePointIndices{
  const extent=source.bounds;
  if(bounds.left<=extent.left&&bounds.right>=extent.right&&bounds.top<=extent.top&&bounds.bottom>=extent.bottom)return source.all;
  return source.index.queryOrdered(bounds);
}
function queryWithOffsets(source:Collection,bounds:Bounds,scale:number,offset:number,points:readonly PreparedPointDatum[]|readonly PlannedPoint[]):VisiblePointIndices{
  if(!offset)return query(source,bounds);
  const margin=offset/scale;
  return query(source,{left:bounds.left-margin,right:bounds.right+margin,top:bounds.top-margin,bottom:bounds.bottom+margin}).filter(index=>{
    const [x,y]=source.positions[index]!,shift=points[index]!.placement?.offset;
    const px=x+(shift?.x??0)/scale,py=y+(shift?.y??0)/scale;
    return px>=bounds.left&&px<=bounds.right&&py>=bounds.top&&py<=bounds.bottom;
  });
}
function model(state:PointState,index:number):PlannedPoint {
  const {layer,source,cluster,transform:t}=state,p=cluster?cluster.points[index]!:sourcePoint(layer,source,index,state.size),offset=p.placement?.offset;
  return freeze({...p,x:p.x*t.scale+t.offsetX+(offset?.x??0),y:p.y*t.scale+t.offsetY+(offset?.y??0),...(p.clusterAnchor?{clusterAnchor:{x:p.clusterAnchor.x*t.scale+t.offsetX,y:p.clusterAnchor.y*t.scale+t.offsetY}}:{})});
}
export function planPointLayers(layers:readonly PreparedPointLayer[],name:ProjectionInput,transform:Readonly<{scale:number;offsetX:number;offsetY:number}>,width:number,height:number):readonly PointLayerFrame[]{
  const ids=new Set<string>();
  return Object.freeze(layers.map(layer=>{
    if(!owned.has(layer))fail('UNPREPARED_POINT_LAYER','Call preparePointLayer before planning.','pointLayers');if(ids.has(layer.id))fail('DUPLICATE_LAYER_ID','Layer IDs must be unique.','pointLayers');ids.add(layer.id);
    const source=cachedProjection(layer,name),radii=resolveBubbleRadiusInputs(layer.minRadius,layer.maxRadius,{width,height}),size:ResolvedSize={...radii,sizeDomain:layer.sizeDomain,sizeBy:layer.sizeBy,negativePolicy:layer.negativePolicy,sizeThreshold:layer.sizeThreshold,sizeByAbsoluteValue:layer.sizeByAbsoluteValue};
    const extent=pointExtents.get(layer)!,pad=Math.max(extent.radius,size.maxRadius,layer.cluster.enabled?Math.max(30,...layer.cluster.zones.map(z=>z.radius??0)):0)+extent.strokeWidth,{scale,offsetX,offsetY}=transform;
    const bounds:Bounds={left:(-pad-offsetX)/scale,top:(-pad-offsetY)/scale,right:(width+pad-offsetX)/scale,bottom:(height+pad-offsetY)/scale};
    const cluster=layer.cluster.enabled?clustersOf(layer,source,name,scale,layer.cluster.algorithm==='auto'?queryWithOffsets(source,bounds,scale,extent.offset,layer.points).length:source.positions.length,size):undefined;
    const visible=queryWithOffsets(cluster??source,bounds,scale,extent.offset,cluster?.points??layer.points),state={layer,size,source,cluster,visible,transform};let points:readonly PlannedPoint[]|undefined;
    let visibleCount=visible.length;
    if(cluster){visibleCount=0;for(const i of visible)visibleCount+=cluster.points[i]!.count;}
    const frame:PointLayerFrame=Object.freeze({coordinateSpace:layer.coordinateSpace,hasImageSymbols:[...symbolResources.get(layer)!.keys()].some(isPreparedPointImage),colorScale:layer.colorScale,colorKey:layer.colorKey,colorDomain:layer.colorDomain,colorSourceCount:layer.colorSourceCount,name:layer.name,id:layer.id,type:layer.type,get points(){return points??=Object.freeze(Array.from(visible,index=>model(state,index)));},totalCount:layer.points.length,visibleCount,drawCount:visible.length,clustered:layer.cluster.enabled,clusterAlgorithm:cluster?.algorithm});states.set(frame,state);return frame;
  }));
}
/** Random access to one visible original/cluster without materializing frame.points. */
export function getVisiblePointAt(frame:PointLayerFrame,index:number):PlannedPoint|undefined{const state=states.get(frame);if(!state||!Number.isInteger(index)||index<0||index>=state.visible.length)return;return model(state,state.visible[index]!);}
/** ID lookup creates only the requested visible point. Visible source indices are ordered. */
export function findVisiblePoint(frame:PointLayerFrame,id:string):PlannedPoint|undefined{
  const index=getVisiblePointIndex(frame,id);return index===undefined?undefined:getVisiblePointAt(frame,index);
}
/** Inverse visible-order lookup for virtual keyboard cursors, without materializing point models. */
export function getVisiblePointIndex(frame:PointLayerFrame,id:string):number|undefined{
  const state=states.get(frame);if(!state)return;const index=state.cluster?state.cluster.byId.get(id):sourceIds.get(state.layer)?.get(id);if(index===undefined)return;
  let left=0,right=state.visible.length-1;while(left<=right){const mid=Math.floor((left+right)/2),candidate=state.visible[mid]!;if(candidate===index)return mid;if(candidate<index)left=mid+1;else right=mid-1;}return;
}
/** Streaming drawing interface: no per-point scene objects or copied metadata. */
export function visitPointLayer(frame:PointLayerFrame,paint:PointPainter):void {
  const state=states.get(frame);if(!state)throw Error('Expected a planned point layer.');const {layer,source,cluster,transform:t}=state,colors=layer.colorScale===undefined?undefined:colorStates.get(layer)!.colors;
  for(const i of state.visible){if(cluster){const p=cluster.points[i]!,offset=p.placement?.offset;paint(p.x*t.scale+t.offsetX+(offset?.x??0),p.y*t.scale+t.offsetY+(offset?.y??0),p.radius,p.color,p.opacity,p.stroke,p.strokeWidth,p.count,p.symbol,p.rotation,p.id,p.name,p.value,p.colorValue,pointPresentation(p));}
    else {const p=layer.points[i]!,pos=source.positions[i]!,offset=p.placement?.offset;paint(pos[0]*t.scale+t.offsetX+(offset?.x??0),pos[1]*t.scale+t.offsetY+(offset?.y??0),radiusOf(layer,i,state.size),pointColor(layer,i,colors),p.opacity??layer.opacity,p.stroke??layer.stroke,p.strokeWidth??layer.strokeWidth,1,p.symbol??layer.symbol,p.rotation??layer.rotation,p.id,p.name??p.id,p.value??null,p.colorValue,pointPresentation(p));}
  }
}
/** Pick against the reusable projected tree, materializing only the selected item. */
export function pickPointLayer(frame:PointLayerFrame,x:number,y:number,tolerance:number,accept?:(count:number)=>boolean):PlannedPoint|undefined {
  const state=states.get(frame);if(!state)return;const {layer,source,cluster,transform:t}=state,extent=pointExtents.get(layer)!,maxRadius=Math.max(extent.radius,state.size.maxRadius,cluster?Math.max(30,...layer.cluster.zones.map(z=>z.radius??0)):0)+tolerance+extent.strokeWidth/2;
  const localX=(x-t.offsetX)/t.scale,localY=(y-t.offsetY)/t.scale,r=(maxRadius+extent.offset)/t.scale,collection=cluster??source;
  // A larger touch target can fill gaps, but must never mask another painted symbol.
  // Keep the highest index for both cases in the same spatial-tree traversal.
  let nearby:number|undefined;
  const picked=collection.index.findTop({left:localX-r,right:localX+r,top:localY-r,bottom:localY+r},index=>{
    const position=collection.positions[index]!,radius=cluster?cluster.points[index]!.radius:radiusOf(layer,index,state.size);
    if(radius<=0||(accept&&!accept(cluster?cluster.points[index]!.count:1)))return false;
    const point=cluster?cluster.points[index]!:layer.points[index]!,offset=point.placement?.offset;
    const dx=x-position[0]*t.scale-t.offsetX-(offset?.x??0),dy=y-position[1]*t.scale-t.offsetY-(offset?.y??0);
    const symbol=point.symbol??layer.symbol,rotation=point.rotation??layer.rotation,stroke=(point.strokeWidth??layer.strokeWidth)/2;
    if(pointSymbolContains(symbol,radius,rotation,dx,dy,stroke))return true;
    if(tolerance>0&&(nearby===undefined||index>nearby)&&pointSymbolContains(symbol,radius,rotation,dx,dy,stroke+tolerance))nearby=index;
    return false;
  })??nearby;
  return picked===undefined?undefined:model(state,picked);
}

export function findPreparedPoint(layer:PreparedPointLayer,id:string):PreparedPointDatum|undefined{const index=sourceIds.get(layer)?.get(id);return index===undefined?undefined:layer.points[index];}
export function pointGroupBounds(frame:PointLayerFrame,id:string):Bounds|undefined{
  const state=states.get(frame);if(!state)return;const index=state.cluster?.byId.get(id),p=index===undefined?undefined:state.cluster?.points[index];if(!p)return;let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;for(const member of p.memberIds){const index=sourceIds.get(state.layer)!.get(member)!,position=state.source.positions[index]!,point=state.layer.points[index]!,offset=point.placement?.offset,x=position[0]*state.transform.scale+state.transform.offsetX+(offset?.x??0),y=position[1]*state.transform.scale+state.transform.offsetY+(offset?.y??0),r=radiusOf(state.layer,index,state.size)+(point.strokeWidth??state.layer.strokeWidth)/2;left=Math.min(left,x-r);right=Math.max(right,x+r);top=Math.min(top,y-r);bottom=Math.max(bottom,y+r);}return {left,top,right,bottom};
}
/** Geographic anchors are inside source polygons, including holes and islands. */
export function prepareRegionBubbleLayer(map:PreparedMap,input:readonly RegionBubbleDatum[],options:PointLayerOptions):MapResult<RegionBubbleResult>{return attempt(()=>{
  if(!isPreparedMap(map))fail('UNPREPARED_MAP','Call prepareMap first.','map');if(map.coordinateSpace==='planar')fail('PLANAR_LAYER_UNSUPPORTED','Region-anchored bubbles on planar maps are not implemented; use explicit planar point coordinates.','map');assertLayerCoordinateSpace(layerCoordinateSpace(record(options,'options').coordinateSpace),map,'options.coordinateSpace');const geometry=projectMapGeometry(map,'equirectangular'),lookup=new Map(map.features.map((f,i)=>[f.id,i])),points:PointDatum[]=[],unmatchedFeatureIds:string[]=[],unanchoredFeatureIds:string[]=[];
  const regionData:RegionBubbleDatum[]=[],seen=new Set<string>(),unplaced=new Map<string,number>(),resources=new Map<PreparedSymbolResource,number>();resourceUse(resources,symbolOption(record(options,'options').symbol??'circle','options.symbol'),1);
  for(const [i,raw] of array(input,'bubbles',100000).entries()){const row=record(raw,'bubbles['+i+']'),style=presentation(row,'bubbles['+i+']','bubble'),featureId=text(row.featureId,'bubbles.featureId'),id=row.id===undefined?featureId:text(row.id,'bubbles.id'),index=lookup.get(featureId),value=row.value===undefined?undefined:row.value===null?null:finite(row.value,'bubbles.value'),shade=row.color===undefined?undefined:color(row.color,'bubbles.color'),secondary=row.colorValue===undefined?{}:{colorValue:row.colorValue===null?null:finite(row.colorValue,'bubbles.colorValue')};if(seen.has(id))fail('DUPLICATE_POINT_ID','Bubble IDs must be unique.','bubbles.id');seen.add(id);if(resourceUse(resources,style.symbol,1))resourceBudget(resources);regionData.push({id,featureId,value:value??null,...style,...secondary,...(shade?{color:shade}:{})});
    if(index===undefined){unmatchedFeatureIds.push(featureId);unplaced.set(id,flagOf(value));continue;}const g=geometry.items[index]!,anchor=interiorAnchor(g.polygons)??g.points[0];if(!anchor){unanchoredFeatureIds.push(featureId);unplaced.set(id,flagOf(value));continue;}const coordinate=createProjection('equirectangular').inverse([anchor.x,anchor.y]);if(!coordinate){unanchoredFeatureIds.push(featureId);unplaced.set(id,flagOf(value));continue;}points.push({id,name:map.features[index]!.name,coordinate,value,...style,...secondary,...(shade?{color:shade}:{})});}
  const result=preparePointLayerFromSource(points,{...options,type:'bubble'},regionData);if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);const layer=freeze({...result.value,regionData});owned.add(layer);for(const [symbol,count]of symbolResources.get(result.value)!)if(!resources.has(symbol))resources.set(symbol,count);resourceBudget(resources);symbolResources.set(layer,resources);pointExtents.set(layer,pointExtents.get(result.value)!);const palette=colorStates.get(result.value);if(palette)colorStates.set(layer,palette);sourceIds.set(layer,sourceIds.get(result.value)!);availabilityFlags.set(layer,availabilityFlags.get(result.value)!);if(unplaced.size)unplacedAvailability.set(layer,unplaced);if(explicitSizeDomains.has(result.value))explicitSizeDomains.add(layer);return freeze({layer,unmatchedFeatureIds,unanchoredFeatureIds});
});}

/** Internal placement view; original records/coordinates remain owned by the source layer. */
export function derivePointLayer(source:PreparedPointLayer,indices:readonly number[],retainProjection=true,labels?:ReadonlyMap<string,string|undefined>):PreparedPointLayer{
  if(!owned.has(source))fail('UNPREPARED_POINT_LAYER','Expected an owned point layer.','pointLayers');
  if(!labels&&indices.length===source.points.length&&indices.every((v,i)=>v===i))return source;
  let hash=2166136261;if(retainProjection)for(const index of indices)hash=Math.imul(hash^index,16777619);const key=indices.length+':'+(hash>>>0),entries=retainProjection?(derivedProjectionCaches.get(source)??[]):[],prior=entries.find(entry=>entry.key===key&&entry.indices.length===indices.length&&entry.indices.every((value,i)=>value===indices[i]));
  const points=indices.map(index=>{
    const point=source.points[index]!,name=labels?.get(point.id);
    return name&&name!==point.name?Object.freeze({...point,name}):point;
  }),result=Object.freeze({...source,points:Object.freeze(points)}),ids=prior?.ids??new Map(points.map((p,i)=>[p.id,i])),projections=prior?.projections??new Map<string,ProjectedData>();owned.add(result);symbolResources.set(result,symbolResources.get(source)!);pointExtents.set(result,pointExtents.get(source)!);const palette=colorStates.get(source);if(palette)colorStates.set(result,{scale:palette.scale,compiled:palette.compiled,colors:Object.freeze(indices.map(index=>palette.colors[index]!))});sourceIds.set(result,ids);availabilityFlags.set(result,Uint8Array.from(indices,index=>availabilityFlags.get(source)![index]!));const unplaced=unplacedAvailability.get(source);if(unplaced)unplacedAvailability.set(result,unplaced);cache.set(result,projections);if(explicitSizeDomains.has(source))explicitSizeDomains.add(result);
  if(retainProjection&&!prior){entries.push({key,indices:Object.freeze([...indices]),ids,projections});if(entries.length>160)entries.shift();derivedProjectionCaches.set(source,entries);}return result;
}
