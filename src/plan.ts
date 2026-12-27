import type {AreaLayerFrame} from './types.js';
import {colorClassFilters,colorVisiblePointLayer} from './color-class-visibility.js';
import type {ColorClassFilters} from './color-class-visibility.js';
import {layerCoordinateSpace,layerCoordinate,assertLayerCoordinateSpace} from './layer-coordinate.js';
import {copySourceBoundary,mergeSourceBoundaries} from './source-boundaries.js';
import type {Bounds,Geometry,MapCamera,MapFrame,MapPlanOptions,MapRegion,MapResult,Position,PreparedMap,ProjectedPolygon,ProjectionName,Projection,ProjectionInput,XY,MapLayout,PlannedMarker,PreparedPointLayer,PlannedPoint,PreparedRouteLayer,PlannedRoute,PreparedAreaLayer,AreaHit,PreparedTileLayer,TilePoint,FitBoundsOptions,MapLayerInfo,PreparedRasterLayer,MapInsetFrame,MapMarker,MapStackEntry,RouteLayerFrame} from './types.js';
import {attempt,fail,finite,freeze,record,text,array} from './validation.js';
import {isPreparedMap} from './prepare.js';
import {bindMapData} from './map-data.js';
import {createProjection} from './projection.js';
import {resolveMapProjection} from './plan-projection.js';
import {boundsOf,insidePolygon,inBounds,interiorAnchor,mergeBounds,pathOf,splitLine,splitPolygon,insideRing,pathOfPolygons,transformArcs} from './geometry.js';
import {compileColorScale,color} from './color.js';
import {bindMapColorAxes} from './color-axes.js';
import {spatialIndex} from './spatial.js';
import {planRouteLayers,isPreparedRouteLayer,routeLayerBounds} from './routes.js';
import {planPointLayers,derivePointLayer,pickPointLayer,isPreparedPointLayer,pointGroupBounds,findVisiblePoint,pointLayerBounds} from './points.js';
import {planTileLayers,pickTileLayers,transformTile,isPreparedTileLayer} from './tilemap.js';
import {planAreaLayers,nameAreaFrame,areaLayerBounds,pickAreaLayers,transformAreaFeature,isPreparedAreaLayer} from './areas.js';
import {planRasterLayers,isPreparedRasterLayer} from './raster.js';
import {hitPlannedRoute} from './route-hit.js';
import {placeRouteMarker} from './route-marker.js';
import {placeFlowBody} from './flow-body.js';
import {containsRegionGeometry,containsLinearRegionGeometry} from './hit-geometry.js';
import {insetDefinitions,partitionSource,partitionPoints,partitionAreas,insetContains,insetTransform,placeRegion,insetGeographicBounds} from './insets.js';
import type {SourcePartition} from './insets.js';
import {projectMapGeometry,layoutGeometry,assertRenderableSphericalSource,rotatedSeamSource,sourcePolygonAt} from './projected.js';
import {mapCachePolicy,touchMapCache,trimMapCache} from './cache-policy.js';
import {planLayerStack,inheritLayerOrder} from './layer-stack.js';
const defaults=Object.freeze({zoom:1,panX:0,panY:0});
const layoutCache=new WeakMap<PreparedMap,Map<string,MapLayout>>();
const knownLayouts=new WeakSet<MapLayout>();
const noLayers:readonly never[]=Object.freeze([]);
const layoutIndexes=new WeakMap<MapLayout,ReturnType<typeof spatialIndex>>();
/** Internal cache hooks retain indexes associated with still-live immutable layouts/frames. */
export const inspectLayoutCache=(data:PreparedMap)=>layoutCache.get(data)?.size??0;
export const trimLayoutCache=(data:PreparedMap):void=>trimMapCache(layoutCache.get(data),mapCachePolicy(data).maxLayouts);
export const releaseLayoutCache=(data:PreparedMap):void=>{layoutCache.delete(data);};
interface FrameState {
  readonly namedAreas?:WeakMap<AreaLayerFrame,AreaLayerFrame>;
  readonly regionNames?:Readonly<Record<string,string>>;
  readonly colorAxes:NonNullable<MapFrame['colorAxes']>;readonly colorClasses:ColorClassFilters;readonly stack:readonly MapStackEntry[];readonly insets:readonly MapInsetFrame[];readonly partition?:SourcePartition;readonly displayPointLayers?:readonly PreparedPointLayer[];readonly displayAreaLayers?:readonly PreparedAreaLayer[];readonly rasterLayers:readonly PreparedRasterLayer[];readonly hiddenLayers:ReadonlySet<string>;readonly cameraLimits:readonly [number,number];readonly layout:MapLayout;readonly baseFeatures:readonly MapRegion[];readonly markers:readonly PlannedMarker[];readonly tileLayers:readonly PreparedTileLayer[];readonly areaLayers:readonly PreparedAreaLayer[];readonly pointLayers:readonly PreparedPointLayer[];readonly routeLayers:readonly PreparedRouteLayer[];readonly baseTransform:MapFrame['transform'];readonly unmatchedDataIds:readonly string[];readonly colorDomain:MapFrame['colorDomain'];readonly width:number;readonly height:number;readonly projection:Projection;readonly data:PreparedMap;readonly byId:ReadonlyMap<string,number>;}
const frameStates=new WeakMap<MapFrame,FrameState>();
export const isPlannedMapFrame=(value:unknown):value is MapFrame=>!!value&&typeof value==='object'&&frameStates.has(value as MapFrame);
const compositeCache=new WeakMap<MapFrame,Map<number,MapRegion>>();
const regionCache=new WeakMap<MapFrame,Map<number,MapRegion>>();
const emptyRegionGeometry=Object.freeze({polygons:Object.freeze([]),lines:Object.freeze([]),points:Object.freeze([]),path:'',linePath:'',anchor:undefined,bounds:undefined});
function checkedRegionVisibility(input:unknown,ids:ReadonlyMap<string,unknown>){
  const o=input===undefined?{}:record(input,'regionVisibility');
  for(const field of Object.keys(o))if(!['mode','hiddenIds','visibleIds'].includes(field))fail('INVALID_REGION_VISIBILITY','Unsupported region visibility option.','regionVisibility');
  const mode=o.mode===undefined?'all':o.mode;if(mode!=='all'&&mode!=='matched')fail('INVALID_REGION_VISIBILITY','Region visibility mode must be all or matched.','regionVisibility.mode');
  function list(value:unknown,path:string){const result=new Set<string>();for(const raw of array(value,path,100000)){const id=text(raw,path);if(result.has(id))fail('DUPLICATE_VISIBILITY_ID','Region visibility IDs must be unique within each list.',path);if(!ids.has(id))fail('UNKNOWN_VISIBILITY_ID','Region visibility references an ID outside the original source.',path);result.add(id);}return result;}
  const hidden=list(o.hiddenIds===undefined?[]:o.hiddenIds,'regionVisibility.hiddenIds'),visible=o.visibleIds===undefined?undefined:list(o.visibleIds,'regionVisibility.visibleIds');
  if(visible)for(const id of hidden)if(visible.has(id))fail('CONFLICTING_VISIBILITY_ID','A source ID cannot be both explicitly visible and hidden.','regionVisibility');
  return {mode:mode as 'all'|'matched',hidden,visible};
}
function layoutOf(data:PreparedMap,name:Projection,width:number,height:number,padding:number,fitBounds?:Bounds,precision=3){
  const policy=mapCachePolicy(data);let layouts=layoutCache.get(data);
  const base=projectMapGeometry(data,name),b=fitBounds??(name.clip==='hemisphere'?name.bounds:undefined)??base.bounds,key=[name.key,width,height,padding,precision,b?1:0,b?.left,b?.top,b?.right,b?.bottom].join(':');let layout=touchMapCache(layouts,key);
  const scale=b?Math.min((width-2*padding)/Math.max(1e-9,b.right-b.left),(height-2*padding)/Math.max(1e-9,b.bottom-b.top)):1;
  const offsetX=width/2-(b?(b.left+b.right)/2:0)*scale,offsetY=height/2-(b?(b.top+b.bottom)/2:0)*scale;
  if(!layout){
    const features=layoutGeometry(data,name,{scale,offsetX,offsetY},precision,base);
    layout=freeze({key,features});knownLayouts.add(layout);if(policy.maxLayouts){if(!layouts){layouts=new Map();layoutCache.set(data,layouts);}layouts.set(key,layout);trimMapCache(layouts,policy.maxLayouts);}
  }
  return {layout,transform:freeze({scale,offsetX,offsetY})};
}
function checkedCamera(input:unknown,limits:readonly [number,number]=[.5,64]):MapCamera {
  const c=input===undefined?{...defaults,zoom:Math.max(limits[0],Math.min(limits[1],1))}:record(input,'camera'),camera={zoom:finite(c.zoom,'camera.zoom'),panX:finite(c.panX,'camera.panX'),panY:finite(c.panY,'camera.panY')};
  if(camera.zoom<limits[0]||camera.zoom>limits[1])fail('INVALID_ZOOM','Zoom exceeds the configured limits.','camera.zoom');return Object.freeze(camera);
}
function transformedRegion(frame:MapFrame,index:number):MapRegion {
  const f=frame.baseFeatures[index]!;if(frame.camera.zoom===1&&frame.camera.panX===0&&frame.camera.panY===0)return f;
  let cache=regionCache.get(frame);if(!cache){cache=new Map();regionCache.set(frame,cache);}const old=cache.get(index);if(old)return old;
  const t=frame.viewTransform,point=(p:XY):XY=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY}),bounds=(b:Bounds):Bounds=>({left:b.left*t.scale+t.offsetX,right:b.right*t.scale+t.offsetX,top:b.top*t.scale+t.offsetY,bottom:b.bottom*t.scale+t.offsetY});
  let polygons:MapRegion['polygons']|undefined,lines:MapRegion['lines']|undefined,points:MapRegion['points']|undefined,path:string|undefined,linePath:string|undefined;
  // Pointer/keyboard metadata and fitting must not copy a region's full coastline.
  const result:MapRegion=Object.freeze(copySourceBoundary({...f,
    get polygons(){return polygons??=freeze(f.polygons.map(p=>({outer:p.outer.map(point),holes:p.holes.map(h=>h.map(point)),bounds:bounds(p.bounds),...(p.arcs?{arcs:transformArcs(p.arcs,t)}:{})})));},
    get lines(){return lines??=freeze(f.lines.map(l=>l.map(point)));},get points(){return points??=freeze(f.points.map(point));},
    get path(){return path??=pathOfPolygons(result.polygons);},get linePath(){return linePath??=pathOf(result.lines,false);},
    anchor:f.anchor?Object.freeze(point(f.anchor)):undefined,bounds:f.bounds?Object.freeze(bounds(f.bounds)):undefined},f,t));cache.set(index,result);return result;
}
function frameOf(state:FrameState,camera:MapCamera):MapFrame {
  const layers:MapLayerInfo[]=[];
  for(const layer of state.rasterLayers)layers.push({id:layer.id,name:layer.name,type:'raster',visible:!state.hiddenLayers.has(layer.id),color:'#708ba3',totalCount:0});
  for(const layer of state.areaLayers)layers.push({id:layer.id,name:layer.name,type:layer.kind,visible:!state.hiddenLayers.has(layer.id),color:layer.colorScale.stops?.at(-1)?.color??layer.colorScale.colors?.[1]??'#1559cf',totalCount:layer.map.features.length});
  for(const layer of state.tileLayers)layers.push({id:layer.id,name:layer.name,type:'tilemap',visible:!state.hiddenLayers.has(layer.id),color:layer.colorScale.stops?.at(-1)?.color??layer.colorScale.colors?.[1]??'#1559cf',totalCount:layer.data.length});
  for(const layer of state.routeLayers)layers.push({id:layer.id,name:layer.name,type:layer.type,visible:!state.hiddenLayers.has(layer.id),color:layer.color,totalCount:layer.routes.length});
  for(const layer of state.pointLayers)layers.push({id:layer.id,name:layer.name,type:layer.type,visible:!state.hiddenLayers.has(layer.id),color:layer.color,totalCount:layer.points.length});
  const visible=<T extends {id:string}>(items:readonly T[])=>items.filter(layer=>!state.hiddenLayers.has(layer.id));
  const {width,height,baseTransform:b}=state,scale=camera.zoom,viewTransform=Object.freeze({scale,offsetX:width/2*(1-scale)+camera.panX,offsetY:height/2*(1-scale)+camera.panY});
  const transform=Object.freeze({scale:b.scale*scale,offsetX:b.offsetX*scale+viewTransform.offsetX,offsetY:b.offsetY*scale+viewTransform.offsetY});
  const markers=freeze(state.markers.map(m=>({...m,x:m.x*scale+viewTransform.offsetX,y:m.y*scale+viewTransform.offsetY})));
  let features:readonly MapRegion[]|undefined;
  const areas=state.areaLayers.length?planAreaLayers(visible(state.displayAreaLayers??state.areaLayers),state.projection,b,Math.max(3,Math.ceil(Math.log10(state.cameraLimits[1]))+1),state.colorClasses.layers):noLayers;
  const namedAreas=state.namedAreas,regionNames=state.regionNames;
  const areaLayers=namedAreas&&regionNames?Object.freeze(areas.map(area=>{
    if(!state.areaLayers.some(layer=>layer.id===area.id&&layer.map===state.data))return area;
    const cached=namedAreas.get(area);
    if(cached)return cached;
    const result=nameAreaFrame(area,regionNames);
    namedAreas.set(area,result);
    return result;
  })):areas;
  const frame:MapFrame=Object.freeze({stack:state.stack,...(state.colorAxes.length?{colorAxes:state.colorAxes}:{}),insets:state.insets,rasterLayers:state.rasterLayers.length?planRasterLayers(visible(state.rasterLayers),state.projection,transform,width,height) : noLayers,layers:freeze(layers),schema:'neural-map-scene/1' as const,coordinateSpace:state.data.coordinateSpace,width,height,projection:state.projection.name,projectionModel:state.projection,cameraLimits:state.cameraLimits,camera,baseFeatures:state.baseFeatures,layout:state.layout,viewTransform,
    get features(){return features??=Object.freeze(state.baseFeatures.map((_,i)=>displayedRegion(frame,i)));},
    markers,tileLayers:state.tileLayers.length?planTileLayers(visible(state.tileLayers),width,height,state.colorClasses.layers) : noLayers,areaLayers,routeLayers:state.routeLayers.length?planRouteLayers(visible(state.routeLayers),state.projection,transform,state.colorClasses.layers) : noLayers,pointLayers:state.pointLayers.length?planPointLayers(visible(state.displayPointLayers??state.pointLayers),state.projection,transform,width,height) : noLayers,unmatchedDataIds:state.unmatchedDataIds,missingValueCount:state.baseFeatures.filter(f=>f.value===null).length,vertexCount:state.data.vertexCount,source:state.data.source,colorDomain:state.colorDomain,transform});
  frameStates.set(frame,state);return frame;
}
function checkedMarkers(input:unknown,space:import('./types.js').CoordinateSpace):readonly (MapMarker&{readonly coordinateSpace:import('./types.js').CoordinateSpace})[]{const ids=new Set<string>();return Object.freeze(array(input??[],'markers',100000).map((raw,i)=>{const path='markers['+i+']',m=record(raw,path),id=text(m.id,path+'.id');if(ids.has(id))fail('DUPLICATE_MARKER_ID','Marker IDs must be unique.','markers');ids.add(id);const coordinateSpace=layerCoordinateSpace(m.coordinateSpace,path+'.coordinateSpace');assertLayerCoordinateSpace(coordinateSpace,{coordinateSpace:space},path);return Object.freeze({id,coordinateSpace,name:text(m.name,path+'.name'),coordinate:Object.freeze(layerCoordinate(m.coordinate,coordinateSpace,path+'.coordinate')),...(m.value===undefined?{}:{value:finite(m.value,path+'.value')})});}));}
export function planMap(data:PreparedMap,options:MapPlanOptions):MapResult<MapFrame>{return attempt(()=>{
  if(!isPreparedMap(data))fail('UNPREPARED_MAP','Call prepareMap before planning.','data');assertRenderableSphericalSource(data);
  const o=record(options,'options'),width=finite(o.width,'options.width'),height=finite(o.height,'options.height');if(width<64||height<64||width>10000||height>10000)fail('INVALID_SIZE','Map dimensions must be between 64 and 10000.','options');
  const checkedLayers=<T>(value:unknown,path:string,check:(value:unknown)=>value is T):readonly T[]=>Object.freeze(array(value??[],path,4096).map(layer=>{if(!check(layer))fail('UNPREPARED_LAYER','Prepare each layer before using it.',path);return layer;}));
  const rasterLayers=checkedLayers(o.rasterLayers,'rasterLayers',isPreparedRasterLayer),checkedTiles=checkedLayers(o.tileLayers,'tileLayers',isPreparedTileLayer),checkedAreas=checkedLayers(o.areaLayers,'areaLayers',isPreparedAreaLayer),checkedPoints=checkedLayers(o.pointLayers,'pointLayers',isPreparedPointLayer),checkedRoutes=checkedLayers(o.routeLayers,'routeLayers',isPreparedRouteLayer),hiddenLayers=new Set(o.hiddenLayers===undefined?[]:array(o.hiddenLayers,'hiddenLayers',10000).map(id=>text(id,'hiddenLayers.id')));
  // Validate every user target against root layers before partitioning child views or projecting.
  const stackPlan=planLayerStack({raster:rasterLayers,area:checkedAreas,tile:checkedTiles,route:checkedRoutes,point:checkedPoints},hiddenLayers,o.layerOrder);
  for(const layer of [...checkedPoints,...checkedRoutes])assertLayerCoordinateSpace(layer.coordinateSpace,data,'layers');
  const allMarkers=checkedMarkers(o.markers,data.coordinateSpace);
  const name=resolveMapProjection(data,options.projection);assertRenderableSphericalSource(data,name);
  if(name.coordinateSpace!==data.coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','Source and projection coordinate spaces must match.','projection');
  if(data.coordinateSpace==='planar'&&[options.insets,options.rasterLayers,options.tileLayers].some(items=>items?.length))fail('PLANAR_LAYER_UNSUPPORTED','Planar maps do not support geographic insets, rasters or tiles.','layers');
  for(const layer of options.areaLayers??[])if(isPreparedAreaLayer(layer)&&layer.map.coordinateSpace!==data.coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','Area source and map coordinate spaces must match.','areaLayers');
  const rawLimits=array(o.zoomLimits??[.5,64],'zoomLimits',2);
  const [minimum,maximum]=rawLimits;
  if(rawLimits.length!==2||typeof minimum!=='number'||typeof maximum!=='number'||!Number.isFinite(minimum)||!Number.isFinite(maximum)||minimum<1e-6||maximum<minimum||maximum>1_000_000)fail('INVALID_ZOOM_LIMITS','Zoom limits must be ordered between 0.000001 and 1,000,000.','zoomLimits');
  const cameraLimits=Object.freeze([minimum,maximum] as const);
  const camera=checkedCamera(o.camera,cameraLimits),padding=o.padding===undefined?18:finite(o.padding,'options.padding');if(padding<0||padding>Math.min(width,height)/3)fail('INVALID_PADDING','Padding exceeds the available viewport.','options.padding');
  const measurements=bindMapData(data,options.data),ids=measurements.sourceIds,regionVisibility=checkedRegionVisibility(o.regionVisibility,ids);
  const names=o.regionNames===undefined?undefined:record(o.regionNames,'options.regionNames');
  if(names)for(const id of Object.keys(names))text(names[id],'options.regionNames.'+id);
  const regionNames=names as Readonly<Record<string,string>>|undefined;
  const {axes,regions,areaLayers,pointLayers:boundPoints,routeLayers,tileLayers}=bindMapColorAxes(o.colorAxes,measurements.knownValues,{areaLayers:checkedAreas,pointLayers:checkedPoints,routeLayers:checkedRoutes,tileLayers:checkedTiles});
  const pointLayers=regionNames&&boundPoints.some(layer=>layer.regionData)?boundPoints.map(layer=>{
    if(!layer.regionData)return layer;
    const labels=new Map(layer.regionData.map(row=>[row.id??row.featureId,regionNames[row.featureId]]));
    return derivePointLayer(layer,layer.points.map((_,i)=>i),false,labels);
  }):boundPoints;
  const regionScale=regions?.axis.scale??options.colorScale;
  const colorClasses=colorClassFilters(o.hiddenColorClasses,regionScale,new Map([...rasterLayers.map(layer=>[layer.id,undefined] as const),...tileLayers.map(layer=>[layer.id,layer.colorScale] as const),...areaLayers.map(layer=>[layer.id,layer.colorScale] as const),...pointLayers.map(layer=>[layer.id,layer.colorScale] as const),...routeLayers.map(layer=>[layer.id,layer.colorScale] as const)]));
  const definitions=insetDefinitions(options.insets,width,height),partition=definitions.length?partitionSource(data,definitions):undefined,renderData=partition?.main??data;
  const values=measurements.values,unmatchedDataIds=measurements.unmatchedDataIds,known=measurements.knownValues;
  const areaViews=partition?areaLayers.map(layer=>partitionAreas(layer,partition)):undefined,pointViews=partition?pointLayers.map(layer=>partitionPoints(layer,partition)):undefined,displayAreaLayers=areaViews?.map(views=>views[0]!),unfilteredDisplayPoints=pointViews?.map(views=>views[0]!)??pointLayers,displayPointLayers=colorClasses.layers.size?unfilteredDisplayPoints.map(layer=>colorVisiblePointLayer(layer,colorClasses.layers.get(layer.id))):pointViews?unfilteredDisplayPoints:undefined;
  const viewBounds=options.viewBounds===undefined?undefined:(()=>{const b=record(options.viewBounds,'viewBounds'),value={left:finite(b.left,'viewBounds.left'),right:finite(b.right,'viewBounds.right'),top:finite(b.top,'viewBounds.top'),bottom:finite(b.bottom,'viewBounds.bottom')};if(value.left>=value.right||value.top>=value.bottom)fail('INVALID_BOUNDS','Projected view bounds must be finite and increasing.','viewBounds');return Object.freeze(value);})();
  let geometryBounds:Bounds|undefined;
  if(!viewBounds&&options.viewGeometry!==undefined){
    const geometry=options.viewGeometry;
    if(!isPreparedMap(geometry))fail('UNPREPARED_MAP','Call prepareMap before fitting to geometry.','viewGeometry');
    if(geometry.coordinateSpace!==data.coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','View geometry and map coordinate spaces must match.','viewGeometry');
    assertRenderableSphericalSource(geometry,name);
    geometryBounds=projectMapGeometry(geometry,name).bounds;
    if(!geometryBounds||(geometryBounds.left===geometryBounds.right&&geometryBounds.top===geometryBounds.bottom))
      fail('INVALID_BOUNDS','View geometry needs a visible extent in the selected projection.','viewGeometry');
  }
  // Source geometry contributes only by explicit opt-in. Hidden layers do not affect fitting, matching area-layer policy.
  // Pixel radii/strokes/arrowheads and current camera never enter these projected bounds.
  let fitBounds=viewBounds??geometryBounds;if(!fitBounds){const visible=<T extends {id:string}>(layers:readonly T[])=>layers.filter(layer=>!hiddenLayers.has(layer.id)),auxiliary=[...areaLayerBounds(visible(displayAreaLayers??areaLayers),name),...pointLayerBounds(visible(unfilteredDisplayPoints),name),...routeLayerBounds(visible(routeLayers),name)],raster=options.rasterLayers?.some(layer=>!hiddenLayers.has(layer.id));if(auxiliary.length){const mainBounds=name.clip==='hemisphere'||raster?name.bounds:projectMapGeometry(renderData,name).bounds;fitBounds=mergeBounds([...(mainBounds?[mainBounds]:[]),...auxiliary]);}else if(raster)fitBounds=name.bounds;}
  const colors=regions?.palette??compileColorScale(regionScale,known),base=layoutOf(renderData,name,width,height,padding,fitBounds,Math.max(3,Math.ceil(Math.log10(cameraLimits[1]))+1));
  const overrides=record(o.colors??{},'options.colors');for(const [id,value] of Object.entries(overrides))overrides[id]=color(value,'options.colors.'+id);
  const baseFeatures=Object.freeze(base.layout.features.map(f=>{const value=values.get(f.id)??null,custom=overrides[f.id],shown=(regionVisibility.mode==='all'||values.has(f.id))&&(!regionVisibility.visible||regionVisibility.visible.has(f.id))&&!regionVisibility.hidden.has(f.id);const fields={id:f.id,name:regionNames?.[f.id]??f.name,properties:f.properties,value,availability:!values.has(f.id)?'absent' as const:value===null?'null' as const:'value' as const,color:custom===undefined?colors.at(value):color(custom,'options.colors')};
    if(!shown)return Object.freeze({...fields,...emptyRegionGeometry});
    if(colorClasses.regions&&!colorClasses.regions.isVisible(value)){
      return Object.freeze({...fields,...emptyRegionGeometry,classHidden:true as const});
    }
    return Object.freeze(copySourceBoundary({
      ...fields,get polygons(){return f.polygons;},lines:f.lines,points:f.points,path:f.path,linePath:f.linePath,
      get anchor(){return f.anchor;},bounds:f.bounds
    },f));}));
  const markerGroups:Array<Array<MapMarker&{coordinateSpace:import('./types.js').CoordinateSpace}>>=Array.from({length:definitions.length+1},()=>[]);for(const marker of allMarkers)markerGroups[partition?.owner(marker.coordinate)??0]!.push(marker);
  const markers=freeze(markerGroups[0]!.filter(m=>name.visible(m.coordinate)).map(m=>{const [x,y]=name.forward(m.coordinate);return {...m,x:x*base.transform.scale+base.transform.offsetX,y:y*base.transform.scale+base.transform.offsetY};}));
  const childLayerIds=new Set([...pointLayers,...areaLayers,...routeLayers].map(layer=>layer.id));
  const childColorClasses={...(colorClasses.options.regions===undefined?{}:{regions:colorClasses.options.regions}),...(colorClasses.options.layers===undefined?{}:{layers:Object.fromEntries(Object.entries(colorClasses.options.layers).filter(([id])=>childLayerIds.has(id)))})};
  const insets=Object.freeze(definitions.map((definition,i):MapInsetFrame=>{const source=partition!.views[i]!,ids=new Set(source.features.map(f=>f.id)),result=planMap(source,{hiddenColorClasses:childColorClasses,layerOrder:inheritLayerOrder(stackPlan.order,childLayerIds),width:definition.width,height:definition.height,projection:definition.options.projection??name,viewBounds:definition.options.viewBounds??(!projectMapGeometry(source,definition.options.projection??name).bounds&&definition.geoBounds?insetGeographicBounds(definition.geoBounds,definition.options.projection??name):undefined),camera:definition.options.camera,zoomLimits:definition.options.zoomLimits??cameraLimits,padding:definition.options.padding??Math.min(12,definition.width/3,definition.height/3),data:measurements.forSource(source),regionNames:options.regionNames,colors:options.colors,colorScale:colors.domain&&colors.domain[0]<colors.domain[1]?{...regionScale,domain:colors.domain}:regionScale,markers:markerGroups[i+1],pointLayers:pointViews?.map(views=>views[i+1]!),areaLayers:areaViews?.map(views=>views[i+1]!),routeLayers,regionVisibility:{mode:regionVisibility.mode,hiddenIds:[...regionVisibility.hidden].filter(id=>ids.has(id)),...(regionVisibility.visible===undefined?{}:{visibleIds:[...regionVisibility.visible].filter(id=>ids.has(id))})},hiddenLayers:[...hiddenLayers].filter(id=>childLayerIds.has(id))});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,'insets['+i+'].'+result.diagnostic.path);return Object.freeze({id:definition.id,name:definition.name,bounds:definition.bounds,shape:definition.shape,field:definition.field,background:definition.background,borderColor:definition.borderColor,borderWidth:definition.borderWidth,frame:result.value});}));
  return frameOf({regionNames,namedAreas:regionNames&&areaLayers.length?new WeakMap():undefined,colorAxes:axes,colorClasses,stack:stackPlan.stack,insets,partition,displayPointLayers,displayAreaLayers,rasterLayers,hiddenLayers,cameraLimits,tileLayers,areaLayers,layout:base.layout,baseFeatures,markers,pointLayers,routeLayers,baseTransform:base.transform,unmatchedDataIds,colorDomain:colors.domain,width,height,projection:name,data,byId:ids},camera);
});}
/** Camera-only invalidation: keeps projected rings and path strings by identity. */
export function withMapCamera(frame:MapFrame,camera:MapCamera):MapResult<MapFrame>{return attempt(()=>{const state=frameStates.get(frame);if(!state)fail('UNOWNED_FRAME','Expected a planned frame.','frame');return frameOf(state,checkedCamera(camera,state.cameraLimits));});}
export function getMapView(frame:MapFrame,viewId='main'):MapFrame|undefined{return viewId==='main'?frame:frame.insets.find(inset=>inset.id===viewId)?.frame;}
/** O(1) metadata/geometry in the selected view's local base-layout pixels, before its camera transform. */
export function getBaseMapFeature(frame:MapFrame,id:string,viewId='main'):MapRegion|undefined{
  if(!frameStates.has(frame))return;const view=getMapView(frame,viewId),index=view?frameStates.get(view)?.byId.get(id):undefined;return index===undefined?undefined:view!.baseFeatures[index];
}
export function mapInsetAt(frame:MapFrame,x:number,y:number):MapInsetFrame|undefined{if(!Number.isFinite(x)||!Number.isFinite(y))return;for(let i=frame.insets.length-1;i>=0;i--)if(insetContains(frame.insets[i]!,{x,y}))return frame.insets[i];return;}
export function insetForCoordinate(frame:MapFrame,coordinate:Position):string|undefined{const owner=frameStates.get(frame)?.partition?.owner(coordinate)??0;return owner?frame.insets[owner-1]?.id:undefined;}
export function mapViewPixel(frame:MapFrame,viewId:string|undefined,point:XY):XY{const inset=viewId&&viewId!=='main'?frame.insets.find(view=>view.id===viewId):undefined;if(!inset)return point;const t=insetTransform(inset);return Object.freeze({x:point.x*t.scale+t.offsetX,y:point.y*t.scale+t.offsetY});}
export function getMapFeature(frame:MapFrame,id:string,viewId?:string):MapRegion|undefined {
  if(viewId&&viewId!=='main'){const inset=frame.insets.find(view=>view.id===viewId),feature=inset?getMapFeature(inset.frame,id):undefined;return feature&&inset?placeRegion(feature,insetTransform(inset),viewId):undefined;}
  const index=frameStates.get(frame)?.byId.get(id);return index===undefined?undefined:viewId==='main'?transformedRegion(frame,index):displayedRegion(frame,index);
}
function displayedRegion(frame:MapFrame,index:number):MapRegion{
  const main=transformedRegion(frame,index);if(!frame.insets.length)return main;let cache=compositeCache.get(frame);if(!cache){cache=new Map();compositeCache.set(frame,cache);}const old=cache.get(index);if(old)return old;
  const parts=[main,...frame.insets.flatMap(inset=>{const feature=getMapFeature(inset.frame,main.id);return feature?.bounds?[placeRegion(feature,insetTransform(inset),inset.id)]:[];})];if(parts.length===1)return main;
  let polygons:MapRegion['polygons']|undefined,lines:MapRegion['lines']|undefined,points:MapRegion['points']|undefined,path:string|undefined,linePath:string|undefined;
  const result:MapRegion=Object.freeze(mergeSourceBoundaries({id:main.id,name:main.name,properties:main.properties,value:main.value,availability:main.availability,color:main.color,bounds:mergeBounds(parts.flatMap(p=>p.bounds?[p.bounds]:[])),anchor:parts.find(p=>p.anchor)?.anchor,
    get polygons(){return polygons??=Object.freeze(parts.flatMap(p=>p.polygons));},get lines(){return lines??=Object.freeze(parts.flatMap(p=>p.lines));},get points(){return points??=Object.freeze(parts.flatMap(p=>p.points));},get path(){return path??=parts.map(p=>p.path).join('');},get linePath(){return linePath??=parts.map(p=>p.linePath).join('');}},parts));cache.set(index,result);return result;
}
/** Independent inset camera update; all main-view frames, indexes and lazy geometry are retained. */
export function withInsetCamera(frame:MapFrame,id:string,camera:MapCamera):MapResult<MapFrame>{return attempt(()=>{const state=frameStates.get(frame);if(!state)fail('UNOWNED_FRAME','Expected a planned map.','frame');const index=frame.insets.findIndex(view=>view.id===id);if(index<0)fail('UNKNOWN_INSET','Inset does not exist.','inset.id');const inset=frame.insets[index]!,result=withMapCamera(inset.frame,camera);if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);const insets=Object.freeze(frame.insets.map((view,i)=>i===index?Object.freeze({...view,frame:result.value}):view)),descriptors:PropertyDescriptorMap=Object.getOwnPropertyDescriptors(frame);descriptors.insets={value:insets,enumerable:true,writable:false,configurable:false};let features:readonly MapRegion[]|undefined;descriptors.features={get(){return features??=Object.freeze(state.baseFeatures.map((_,i)=>displayedRegion(next,i)));},enumerable:true,configurable:false};const next=Object.freeze(Object.defineProperties({},descriptors)) as MapFrame;frameStates.set(next,{...state,insets});return next;});}

function indexForLayout(frame:MapFrame){
  let index=layoutIndexes.get(frame.layout);
  if(!index&&knownLayouts.has(frame.layout)){
    index=spatialIndex(frame.layout.features.map(feature=>feature.bounds));
    layoutIndexes.set(frame.layout,index);
  }
  return index;
}
export function visibleMapFeatures(frame:MapFrame):readonly MapRegion[]{const t=frame.viewTransform,index=indexForLayout(frame);if(!index)return frame.baseFeatures.filter(f=>f.bounds!==undefined);return index.query({left:-t.offsetX/t.scale,top:-t.offsetY/t.scale,right:(frame.width-t.offsetX)/t.scale,bottom:(frame.height-t.offsetY)/t.scale}).sort((a,b)=>a-b).map(i=>frame.baseFeatures[i]!).filter(f=>f.bounds!==undefined);}
export function hitTestMap(frame:MapFrame,x:number,y:number,tolerance=0):MapRegion|undefined {
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(tolerance)||tolerance<0)return;const inset=mapInsetAt(frame,x,y);if(inset){const t=insetTransform(inset),hit=hitTestMap(inset.frame,(x-t.offsetX)/t.scale,(y-t.offsetY)/t.scale,tolerance/t.scale);return hit?placeRegion(hit,t,inset.id):undefined;}const t=frame.viewTransform,point={x:(x-t.offsetX)/t.scale,y:(y-t.offsetY)/t.scale},radius=tolerance/t.scale;
  const state=frameStates.get(frame),seam=state&&rotatedSeamSource(frame.projectionModel,[(x-frame.transform.offsetX)/frame.transform.scale,(y-frame.transform.offsetY)/frame.transform.scale]);
  let selected=indexForLayout(frame)?.findTop({left:point.x-radius,right:point.x+radius,top:point.y-radius,bottom:point.y+radius},index=>(seam?containsLinearRegionGeometry:containsRegionGeometry)(frame.baseFeatures[index]!,point,radius));
  if(state&&seam){const id=sourcePolygonAt(state.partition?.views[0]??state.data,seam,id=>{const index=state.byId.get(id);return index!==undefined&&!!frame.baseFeatures[index]?.bounds;});const index=id===undefined?undefined:state.byId.get(id);if(index!==undefined&&(selected===undefined||index>selected))selected=index;}
  return selected===undefined?undefined:transformedRegion(frame,selected);
}
function placePoint(point:PlannedPoint,inset:MapInsetFrame):PlannedPoint{const t=insetTransform(inset);return Object.freeze({...point,viewId:inset.id,x:point.x*t.scale+t.offsetX,y:point.y*t.scale+t.offsetY,radius:point.radius*t.scale,strokeWidth:point.strokeWidth*t.scale,...(point.clusterAnchor?{clusterAnchor:Object.freeze({x:point.clusterAnchor.x*t.scale+t.offsetX,y:point.clusterAnchor.y*t.scale+t.offsetY}),clusterOffset:Object.freeze({x:point.clusterOffset!.x*t.scale,y:point.clusterOffset!.y*t.scale})}:{}),...(point.clusterLabel&&t.scale!==1?{clusterLabel:Object.freeze({...point.clusterLabel,...(point.clusterLabel.fontSize===undefined?{}:{fontSize:point.clusterLabel.fontSize*t.scale}),...(point.clusterLabel.offset?{offset:Object.freeze([point.clusterLabel.offset[0]*t.scale,point.clusterLabel.offset[1]*t.scale]) as Position}:{})})}:{})});}
export function getMapPoint(frame:MapFrame,layerId:string,id:string,viewId?:string):PlannedPoint|undefined{const inset=viewId&&viewId!=='main'?frame.insets.find(view=>view.id===viewId):undefined;if(viewId&&viewId!=='main'&&!inset)return;const view=inset?.frame??frame,layer=view.pointLayers.find(layer=>layer.id===layerId),point=layer?findVisiblePoint(layer,id):undefined;return point&&inset?placePoint(point,inset):point;}
export function hitTestPoint(frame:MapFrame,x:number,y:number,tolerance=3,layerId?:string):PlannedPoint|undefined {
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(tolerance)||tolerance<0)return;const inset=mapInsetAt(frame,x,y);if(inset){const t=insetTransform(inset),hit=hitTestPoint(inset.frame,(x-t.offsetX)/t.scale,(y-t.offsetY)/t.scale,tolerance/t.scale,layerId);return hit?placePoint(hit,inset):undefined;}
  for(let i=frame.stack.length-1;i>=0;i--){const entry=frame.stack[i]!;if(entry.target.kind!=='point'||layerId!==undefined&&entry.target.layerId!==layerId)continue;const point=pickPointLayer(frame.pointLayers[entry.index]!,x,y,tolerance);if(point)return point;}return;
}

function pixelView(frame:MapFrame,x:number,y:number,viewId:string|undefined):MapInsetFrame|undefined {
  if(viewId==='main')return;
  return viewId?frame.insets.find(view=>view.id===viewId):mapInsetAt(frame,x,y);
}
function removePixelTransform(frame:MapFrame,x:number,y:number,inset:MapInsetFrame|undefined):Position|undefined {
  if(!Number.isFinite(x)||!Number.isFinite(y))return;
  if(inset){
    const placement=insetTransform(inset);
    x=(x-placement.offsetX)/placement.scale;
    y=(y-placement.offsetY)/placement.scale;
  }
  const t=(inset?.frame??frame).transform;
  const px=(x-t.offsetX)/t.scale,py=(y-t.offsetY)/t.scale;
  if(Number.isFinite(px)&&Number.isFinite(py))return [px,py];
}
/** Returns the owning projection's units before camera/viewport placement. */
export function pixelToProjected(frame:MapFrame,x:number,y:number,viewId?:string):Position|undefined {
  const inset=pixelView(frame,x,y,viewId);
  if(viewId&&viewId!=='main'&&!inset)return;
  return removePixelTransform(frame,x,y,inset);
}
/** Place coordinates already expressed in the explicitly selected projection (main by default). */
export function projectedToPixel(frame:MapFrame,point:Position,viewId='main'):XY|undefined {
  if(!point||!Number.isFinite(point[0])||!Number.isFinite(point[1]))return;
  const view=getMapView(frame,viewId);
  if(!view)return;
  const t=view.transform;
  const pixel=mapViewPixel(frame,viewId,{x:point[0]*t.scale+t.offsetX,y:point[1]*t.scale+t.offsetY});
  if(Number.isFinite(pixel.x)&&Number.isFinite(pixel.y))return pixel;
}
export function pixelToSourceCoordinate(frame:MapFrame,x:number,y:number,viewId?:string):Position|undefined {
  const inset=pixelView(frame,x,y,viewId);
  if(viewId&&viewId!=='main'&&!inset)return;
  const projected=removePixelTransform(frame,x,y,inset);
  if(projected)return (inset?.frame??frame).projectionModel.inverse(projected);
}
export function sourceCoordinateToPixel(frame:MapFrame,point:Position,viewId?:string):XY{const id=viewId??insetForCoordinate(frame,point),inset=id&&id!=='main'?frame.insets.find(view=>view.id===id):undefined;if(id&&id!=='main'&&!inset)fail('UNKNOWN_INSET','Inset does not exist.','viewId');if(inset)return mapViewPixel(frame,inset.id,sourceCoordinateToPixel(inset.frame,point,'main'));const [x,y]=frame.projectionModel.forward(point);return {x:x*frame.transform.scale+frame.transform.offsetX,y:y*frame.transform.scale+frame.transform.offsetY};}

/** Geographic-only compatibility APIs never label planar units as longitude/latitude. */
export function pixelToLonLat(frame:MapFrame,x:number,y:number,viewId?:string):Position|undefined{return frame.coordinateSpace==='planar'?undefined:pixelToSourceCoordinate(frame,x,y,viewId);}
export function lonLatToPixel(frame:MapFrame,point:Position,viewId?:string):XY{if(frame.coordinateSpace==='planar')fail('GEOGRAPHIC_COORDINATES_REQUIRED','Use sourceCoordinateToPixel for a planar map.','frame');return sourceCoordinateToPixel(frame,point,viewId);}

export function zoomCamera(frame:Pick<MapFrame,'camera'|'width'|'height'>&Readonly<{cameraLimits?:readonly [number,number]}>,factor:number,anchor:XY={x:frame.width/2,y:frame.height/2}):MapCamera {
  if(!Number.isFinite(factor)||factor<=0||!Number.isFinite(anchor.x)||!Number.isFinite(anchor.y))throw Error('Invalid zoom intent.');
  const old=frame.camera,zoom=Math.max(frame.cameraLimits?.[0]??.5,Math.min(frame.cameraLimits?.[1]??64,old.zoom*factor)),ratio=zoom/old.zoom;
  if(ratio===1)return {...old};
  const dx=anchor.x-frame.width/2,dy=anchor.y-frame.height/2;
  const panX=dx-(dx-old.panX)*ratio,panY=dy-(dy-old.panY)*ratio;
  if(!Number.isFinite(panX)||!Number.isFinite(panY))throw Error('Zoom anchor exceeds representable pan coordinates.');
  return {zoom,panX,panY};
}
export function fitFeatureCamera(frame:MapFrame,id:string):MapCamera|undefined{const b=getMapFeature(frame,id,'main')?.bounds;if(!b)return;const factor=Math.min(frame.width*.75/Math.max(1,b.right-b.left),frame.height*.75/Math.max(1,b.bottom-b.top)),zoom=Math.max(frame.cameraLimits[0],Math.min(frame.cameraLimits[1],frame.camera.zoom*factor)),ratio=zoom/frame.camera.zoom;return {zoom,panX:-((b.left+b.right)/2-frame.width/2-frame.camera.panX)*ratio,panY:-((b.top+b.bottom)/2-frame.height/2-frame.camera.panY)*ratio};}

function placeRoute(route:PlannedRoute,inset:MapInsetFrame):PlannedRoute{const t=insetTransform(inset),p=(p:XY)=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY}),curves=route.curves.map(curve=>({start:p(curve.start),control:p(curve.control),end:p(curve.end)})),lines=route.lines.map(line=>line.map(p)),startMarker=placeRouteMarker(route.startMarker,t),endMarker=placeRouteMarker(route.endMarker,t),b=route.bounds;return freeze({...route,viewId:inset.id,curves,lines,body:placeFlowBody(route.body,t),startMarker,endMarker,markerPolygon:endMarker?.polygon??[],width:route.width*t.scale,dash:route.dash.map(value=>value*t.scale),dashOffset:route.dashOffset*t.scale,path:curves.length?curves.map(c=>`M${c.start.x},${c.start.y}Q${c.control.x},${c.control.y},${c.end.x},${c.end.y}`).join(''):pathOf(lines,false),arrowPath:endMarker?.path??'',bounds:b?{left:b.left*t.scale+t.offsetX,right:b.right*t.scale+t.offsetX,top:b.top*t.scale+t.offsetY,bottom:b.bottom*t.scale+t.offsetY}:undefined});}
export function getMapRoute(frame:MapFrame,layerId:string,id:string,viewId?:string):PlannedRoute|undefined{const inset=viewId&&viewId!=='main'?frame.insets.find(view=>view.id===viewId):undefined;if(viewId&&viewId!=='main'&&!inset)return;const view=inset?.frame??frame,route=view.routeLayers.find(layer=>layer.id===layerId)?.routes.find(route=>route.id===id);return route&&inset?placeRoute(route,inset):route;}
const routeIndexes=new WeakMap<object,{routes:readonly PlannedRoute[];index:ReturnType<typeof spatialIndex>}>();
function indexedRouteHit(owner:object,routes:()=>readonly PlannedRoute[],x:number,y:number,tolerance:number):PlannedRoute|undefined{
 let cache=routeIndexes.get(owner);if(!cache){const items=routes();cache={routes:items,index:spatialIndex(items.map(route=>route.bounds))};routeIndexes.set(owner,cache);}
 const selected=cache.index.findTop({left:x-tolerance,right:x+tolerance,top:y-tolerance,bottom:y+tolerance},index=>hitPlannedRoute(cache!.routes[index]!,{x,y},tolerance));return selected===undefined?undefined:cache.routes[selected];
}
/** Internal single-layer query keeps a shared query from searching every other route layer per entry. */
export function pickFrameRouteLayer(layer:RouteLayerFrame,x:number,y:number,tolerance:number):PlannedRoute|undefined{return indexedRouteHit(layer,()=>layer.routes,x,y,tolerance);}
export function hitTestRoute(frame:MapFrame,x:number,y:number,tolerance=4,layerId?:string):PlannedRoute|undefined {
 if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(tolerance)||tolerance<0)return;
 const inset=mapInsetAt(frame,x,y);if(inset){const t=insetTransform(inset),hit=hitTestRoute(inset.frame,(x-t.offsetX)/t.scale,(y-t.offsetY)/t.scale,tolerance/t.scale,layerId);return hit?placeRoute(hit,inset):undefined;}
 if(layerId!==undefined){const layer=frame.routeLayers.find(layer=>layer.id===layerId);return layer?pickFrameRouteLayer(layer,x,y,tolerance):undefined;}
 return indexedRouteHit(frame,()=>frame.stack.flatMap(entry=>entry.target.kind==='route'?frame.routeLayers[entry.index]!.routes:[]),x,y,tolerance);
}

export function hitTestArea(frame:MapFrame,x:number,y:number,layerId?:string,tolerance=0):AreaHit|undefined{if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(tolerance)||tolerance<0)return;const inset=mapInsetAt(frame,x,y);if(inset){const t=insetTransform(inset),hit=hitTestArea(inset.frame,(x-t.offsetX)/t.scale,(y-t.offsetY)/t.scale,layerId,tolerance/t.scale);return hit?{layerId:hit.layerId,viewId:inset.id,feature:placeRegion(hit.feature,t,inset.id)}:undefined;}for(let i=frame.stack.length-1;i>=0;i--){const entry=frame.stack[i]!;if(entry.target.kind!=='area'||layerId!==undefined&&entry.target.layerId!==layerId)continue;const hit=pickAreaLayers([frame.areaLayers[entry.index]!],frame.viewTransform,x,y,layerId,tolerance,false,rotatedSeamSource(frame.projectionModel,[(x-frame.transform.offsetX)/frame.transform.scale,(y-frame.transform.offsetY)/frame.transform.scale]));if(hit)return hit;}return;}
export function getAreaFeature(frame:MapFrame,layerId:string,id:string,viewId?:string):AreaHit|undefined{const inset=viewId&&viewId!=='main'?frame.insets.find(view=>view.id===viewId):undefined;if(viewId&&viewId!=='main'&&!inset)return;if(inset){const hit=getAreaFeature(inset.frame,layerId,id,'main');return hit?{...hit,viewId:inset.id,feature:placeRegion(hit.feature,insetTransform(inset),inset.id)}:undefined;}const feature=frame.areaLayers.find(l=>l.id===layerId)?.features.find(f=>f.id===id);if(feature?.bounds||viewId==='main')return feature?{layerId,feature:transformAreaFeature(feature,frame.viewTransform)}:undefined;for(const view of frame.insets){const hit=getAreaFeature(frame,layerId,id,view.id);if(hit)return hit;}return feature?{layerId,feature:transformAreaFeature(feature,frame.viewTransform)}:undefined;}
export function hitTestTile(frame:MapFrame,x:number,y:number,layerId?:string):TilePoint|undefined{const inset=mapInsetAt(frame,x,y);if(inset)return;for(let i=frame.stack.length-1;i>=0;i--){const entry=frame.stack[i]!;if(entry.target.kind!=='tile'||layerId!==undefined&&entry.target.layerId!==layerId)continue;const hit=pickTileLayers([frame.tileLayers[entry.index]!],frame.viewTransform,x,y,layerId);if(hit)return hit;}return;}
/** @internal Original immutable models for contextual queries; never cloned or materialized draw arrays. */
export function mapQuerySources(frame:MapFrame):Readonly<{pointLayers:readonly PreparedPointLayer[];routeLayers:readonly PreparedRouteLayer[];areaLayers:readonly PreparedAreaLayer[];tileLayers:readonly PreparedTileLayer[]}>|undefined{const state=frameStates.get(frame);return state?{pointLayers:state.pointLayers,routeLayers:state.routeLayers,areaLayers:state.areaLayers,tileLayers:state.tileLayers}:undefined;}
export function getTilePoint(frame:MapFrame,layerId:string,id:string):TilePoint|undefined{const point=frame.tileLayers.find(l=>l.id===layerId)?.points.find(p=>p.id===id);return point?transformTile(point,frame.viewTransform):undefined;}

export function fitMapBounds(frame:MapFrame,bounds:Bounds,options:FitBoundsOptions={}):MapResult<MapCamera>{return attempt(()=>{
  const b=record(bounds,'bounds');let left=finite(b.left,'bounds.left'),right=finite(b.right,'bounds.right'),top=finite(b.top,'bounds.top'),bottom=finite(b.bottom,'bounds.bottom');
  if(left>right||top>bottom)fail('INVALID_BOUNDS','Bounds must be ordered.','bounds');
  if(options.space!==undefined&&options.space!=='pixels'&&options.space!=='projected')fail('INVALID_BOUNDS_SPACE','Expected pixels or projected.','options.space');
  if(options.space==='projected'){
    const a=projectedToPixel(frame,[left,top]),b=projectedToPixel(frame,[right,bottom]);
    if(!a||!b)fail('INVALID_BOUNDS','Projected bounds exceed representable pixels.','bounds');
    left=a.x;top=a.y;right=b.x;bottom=b.y;
  }
  const padding=options.padding===undefined?18:finite(options.padding,'options.padding');if(padding<0||padding>=Math.min(frame.width,frame.height)/2)fail('INVALID_PADDING','Padding leaves no viewport space.','options.padding');
  const maximum=options.maxZoom===undefined?frame.cameraLimits[1]:finite(options.maxZoom,'options.maxZoom');if(maximum<frame.cameraLimits[0]||maximum>frame.cameraLimits[1])fail('INVALID_ZOOM','Maximum zoom exceeds the configured limits.','options.maxZoom');
  const factor=Math.min((frame.width-padding*2)/Math.max(1e-9,right-left),(frame.height-padding*2)/Math.max(1e-9,bottom-top)),zoom=Math.max(frame.cameraLimits[0],Math.min(maximum,frame.camera.zoom*factor)),ratio=zoom/frame.camera.zoom;
  return checkedCamera({zoom,panX:-(left/2+right/2-frame.width/2-frame.camera.panX)*ratio,panY:-(top/2+bottom/2-frame.height/2-frame.camera.panY)*ratio},frame.cameraLimits);
});}
export function cameraForView(frame:MapFrame,center:Position,zoom:number=frame.camera.zoom):MapResult<MapCamera>{return attempt(()=>{
  const lon=finite(center[0],'center.longitude'),lat=finite(center[1],'center.latitude');if(frame.coordinateSpace==='geographic'&&(lon< -180||lon>180||lat< -90||lat>90))fail('COORDINATE_RANGE','Expected WGS84 degrees.','center');checkedCamera({zoom,panX:0,panY:0},frame.cameraLimits);
  const p=sourceCoordinateToPixel(frame,[lon,lat],'main'),ratio=zoom/frame.camera.zoom;return Object.freeze({zoom,panX:-(p.x-frame.width/2-frame.camera.panX)*ratio,panY:-(p.y-frame.height/2-frame.camera.panY)*ratio});
});}

export function getClusterBounds(frame:MapFrame,layerId:string,id:string,viewId?:string):Bounds|undefined{if(viewId&&viewId!=='main'){const inset=frame.insets.find(view=>view.id===viewId),b=inset?getClusterBounds(inset.frame,layerId,id):undefined;if(!inset||!b)return;const t=insetTransform(inset);return {left:b.left*t.scale+t.offsetX,right:b.right*t.scale+t.offsetX,top:b.top*t.scale+t.offsetY,bottom:b.bottom*t.scale+t.offsetY};}const layer=frame.pointLayers.find(l=>l.id===layerId);return layer?pointGroupBounds(layer,id):undefined;}
