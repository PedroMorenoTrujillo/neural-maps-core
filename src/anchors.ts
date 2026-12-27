import {layerCoordinateSpace,layerCoordinate,assertLayerCoordinateSpace} from './layer-coordinate.js';
import type {MapFrame,MapResult,Position,XY,PlannedRoute} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';
import {getMapFeature,getMapPoint,getMapView,getTilePoint,insetForCoordinate,isPlannedMapFrame,lonLatToPixel,mapInsetAt,mapViewPixel,pixelToLonLat} from './plan.js';
import {quadraticPoint} from './curves.js';

export type MapAnchor=Readonly<{/** Logical root-view pixels applied after any inset scaling. */offset?:XY}>&(
  |Readonly<{type:'coordinate';coordinate:Position;viewId?:string}>
  |Readonly<{/** Native source units of the explicit coordinate space. */type:'source-coordinate';coordinate:Position;coordinateSpace:import('./types.js').CoordinateSpace;viewId?:string}>
  |Readonly<{/** Units of the chosen projection model; the default view is main. */type:'projected';coordinate:Position;viewId?:string}>
  |Readonly<{type:'region';id:string;viewId?:string}>
  |Readonly<{type:'point'|'area';layerId:string;id:string;viewId?:string}>
  |Readonly<{type:'tile';layerId:string;id:string}>
  |Readonly<{type:'route';layerId:string;id:string;ratio?:number;viewId?:string}>
  |Readonly<{type:'pixel';x:number;y:number;viewId?:string}>);
export interface ResolvedMapAnchor extends XY {/** Exact base source coordinate for source-coordinate anchors, before pixel offsets. */readonly sourceCoordinate?:Position;readonly sourceCoordinateSpace?:import('./types.js').CoordinateSpace;readonly viewId:string;/** Base WGS84 coordinate before the root-pixel offset; undefined for nongeographic views/grids. */readonly coordinate:Position|undefined;}
const ownedAnchors=new WeakSet<object>();
const coordinate=(raw:unknown,path:string):Position=>{const input=array(raw,path,2);if(input.length!==2)fail('INVALID_ANCHOR_COORDINATE','Expected two WGS84 coordinates.',path);const lon=finite(input[0],path+'[0]'),lat=finite(input[1],path+'[1]');if(lon< -180||lon>180||lat< -90||lat>90)fail('COORDINATE_RANGE','Expected WGS84 degrees.',path);return Object.freeze([lon,lat]);};
const projectedCoordinate=(raw:unknown,path:string):Position=>{const input=array(raw,path,2);if(input.length!==2)fail('INVALID_ANCHOR_COORDINATE','Expected two projected coordinates.',path);return Object.freeze([finite(input[0],path+'[0]'),finite(input[1],path+'[1]')]);};
const geographic=(value:Position|undefined):Position|undefined=>value&&Number.isFinite(value[0])&&Number.isFinite(value[1])&&Math.abs(value[0])<=180&&Math.abs(value[1])<=90?Object.freeze([value[0],value[1]]):undefined;
function checkedAnchor(anchor:MapAnchor):MapAnchor{
  if(anchor&&typeof anchor==='object'&&ownedAnchors.has(anchor))return anchor;
  const o=record(anchor,'anchor'),type=text(o.type,'anchor.type'),viewId=o.viewId===undefined?undefined:text(o.viewId,'anchor.viewId'),view=viewId===undefined?{}:{viewId};let parsed:MapAnchor;
  let offset:XY|undefined;if(o.offset!==undefined){const value=record(o.offset,'anchor.offset'),x=finite(value.x,'anchor.offset.x'),y=finite(value.y,'anchor.offset.y');if(Math.abs(x)>1000000||Math.abs(y)>1000000)fail('INVALID_ANCHOR_OFFSET','Anchor offsets must lie within ±1,000,000 logical root pixels.','anchor.offset');offset={x,y};}
  if(type==='coordinate')parsed={type,coordinate:coordinate(o.coordinate,'anchor.coordinate'),...view};
  else if(type==='source-coordinate'){if(o.coordinateSpace===undefined)fail('INVALID_COORDINATE_SPACE','Source-coordinate anchors require an explicit coordinateSpace.','anchor.coordinateSpace');const coordinateSpace=layerCoordinateSpace(o.coordinateSpace,'anchor.coordinateSpace');parsed={type,coordinate:layerCoordinate(o.coordinate,coordinateSpace,'anchor.coordinate'),coordinateSpace,...view};}
  else if(type==='projected')parsed={type,coordinate:projectedCoordinate(o.coordinate,'anchor.coordinate'),...view};
  else if(type==='pixel')parsed={type,x:finite(o.x,'anchor.x'),y:finite(o.y,'anchor.y'),...view};
  else if(type==='region')parsed={type,id:text(o.id,'anchor.id'),...view};
  else if(type==='point'||type==='area')parsed={type,layerId:text(o.layerId,'anchor.layerId'),id:text(o.id,'anchor.id'),...view};
  else if(type==='route'){const ratio=o.ratio===undefined?.5:finite(o.ratio,'anchor.ratio');if(ratio<0||ratio>1)fail('INVALID_ANCHOR_RATIO','Route ratio must be in [0, 1].','anchor.ratio');parsed={type,layerId:text(o.layerId,'anchor.layerId'),id:text(o.id,'anchor.id'),ratio,...view};}
  else if(type==='tile'){if(viewId!==undefined)fail('INVALID_MAP_ANCHOR','Tile anchors address the main cartogram grid.','anchor.viewId');parsed={type,layerId:text(o.layerId,'anchor.layerId'),id:text(o.id,'anchor.id')};}
  else fail('INVALID_MAP_ANCHOR','Unsupported map anchor type.','anchor.type');
  const result=freeze(offset===undefined?parsed:{...parsed,offset});ownedAnchors.add(result);return result;
}
/** Copy only anchor fields into an immutable portable model; source objects remain untouched. */
export function prepareMapAnchor(anchor:MapAnchor):MapResult<MapAnchor>{return attempt(()=>checkedAnchor(anchor));}
function routePoint(route:PlannedRoute,ratio:number):XY|undefined{
  if(route.curves.length){const scaled=ratio*route.curves.length,index=Math.min(route.curves.length-1,Math.floor(scaled));return quadraticPoint(route.curves[index]!,scaled-index);}
  let length=0;for(const line of route.lines)for(let i=1;i<line.length;i++)length+=Math.hypot(line[i]!.x-line[i-1]!.x,line[i]!.y-line[i-1]!.y);
  let remaining=length*ratio;for(const line of route.lines)for(let i=1;i<line.length;i++){const a=line[i-1]!,b=line[i]!,segment=Math.hypot(b.x-a.x,b.y-a.y);if(segment>0&&remaining<=segment)return {x:a.x+(b.x-a.x)*remaining/segment,y:a.y+(b.y-a.y)*remaining/segment};remaining-=segment;}return route.lines[0]?.[0];
}

/** Visible resolution into root pixels. Projected units are view-specific, never auto-assigned to an inset.
 * Explicit positions can offset into the view; entity IDs still require an available, visible base anchor.
 * Offsets retain base geographic metadata and cannot switch the chosen view. Planar metadata is never WGS84. */
export function resolveMapAnchor(frame:MapFrame,anchor:MapAnchor):MapResult<ResolvedMapAnchor|undefined>{return attempt(()=>{
  if(!isPlannedMapFrame(frame))fail('UNOWNED_FRAME','Expected an owned planned map frame.','frame');const prepared=checkedAnchor(anchor),type=prepared.type,viewId='viewId' in prepared?prepared.viewId:undefined;
  if(viewId!==undefined&&!getMapView(frame,viewId))fail('UNKNOWN_INSET','Anchor view does not exist.','anchor.viewId');
  const visible=(p:XY,id:string)=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.x<=frame.width&&p.y>=0&&p.y<=frame.height&&(mapInsetAt(frame,p.x,p.y)?.id??'main')===id;
  const result=(p:XY|undefined,id:string,sourceCoordinate?:Position,cartogram=false,baseVisible=false):ResolvedMapAnchor|undefined=>{if(!p)return;const shifted=prepared.offset&&(prepared.offset.x!==0||prepared.offset.y!==0)?{x:p.x+prepared.offset.x,y:p.y+prepared.offset.y}:p;if((shifted!==p||!baseVisible)&&!visible(shifted,id))return;const view=getMapView(frame,id)!;return freeze({x:shifted.x,y:shifted.y,viewId:id,...(prepared.type==='source-coordinate'?{sourceCoordinate:prepared.coordinate,sourceCoordinateSpace:prepared.coordinateSpace}:{}),coordinate:cartogram||view.coordinateSpace!=='geographic'?undefined:sourceCoordinate?geographic(sourceCoordinate):geographic(pixelToLonLat(frame,p.x,p.y,id))});};
  if(prepared.type==='source-coordinate'){const point=prepared.coordinate,id=viewId??(prepared.coordinateSpace==='geographic'?insetForCoordinate(frame,point):undefined)??'main',view=getMapView(frame,id)!;assertLayerCoordinateSpace(prepared.coordinateSpace,view.projectionModel,'anchor.coordinateSpace');if(!view.projectionModel.visible(point))return;const projected=view.projectionModel.forward(point),t=view.transform;return result(mapViewPixel(frame,id,{x:projected[0]*t.scale+t.offsetX,y:projected[1]*t.scale+t.offsetY}),id,point);}
  if(prepared.type==='coordinate'){const point=prepared.coordinate,id=viewId??insetForCoordinate(frame,point)??'main',view=getMapView(frame,id)!;assertLayerCoordinateSpace('geographic',view.projectionModel,'anchor.coordinate');if(!view.projectionModel.visible(point))return;return result(lonLatToPixel(frame,point,id),id,point);}
  if(prepared.type==='projected'){
    const id=viewId??'main',view=getMapView(frame,id)!,projected=prepared.coordinate;let coordinate:Position|undefined;
    if(view.coordinateSpace==='geographic'){coordinate=geographic(view.projectionModel.inverse(projected));if(!coordinate||!view.projectionModel.visible(coordinate))return;if(view.projectionModel.clip==='hemisphere'){const check=view.projectionModel.forward(coordinate),tolerance=64*Number.EPSILON*Math.max(1,Math.abs(projected[0]),Math.abs(projected[1]));if(Math.hypot(check[0]-projected[0],check[1]-projected[1])>tolerance)return;}}
    const transform=view.transform,p={x:projected[0]*transform.scale+transform.offsetX,y:projected[1]*transform.scale+transform.offsetY};return result(mapViewPixel(frame,id,p),id,coordinate);
  }
  if(prepared.type==='pixel'){const id=viewId??'main';return result(mapViewPixel(frame,id,prepared),id);}
  const id=prepared.id,layerId='layerId' in prepared?prepared.layerId:undefined,ratio=prepared.type==='route'?prepared.ratio??.5:.5;
  if(type==='tile'){const layer=frame.tileLayers.find(layer=>layer.id===layerId);if(!layer||layer.style.opacity===0)return;const tile=getTilePoint(frame,layerId!,id);return tile&&visible(tile,'main')?result(tile,'main',undefined,true,true):undefined;}
  const views=viewId===undefined?['main',...frame.insets.map(inset=>inset.id)]:[viewId];
  for(const name of views){const view=getMapView(frame,name)!;
    if(type==='region'){const feature=getMapFeature(frame,id,name);if(feature?.anchor&&visible(feature.anchor,name))return result(feature.anchor,name,undefined,false,true);}
    else if(type==='point'){const point=getMapPoint(frame,layerId!,id,name);if(!point||point.radius<=0||point.opacity===0&&point.strokeWidth===0)continue;if(visible(point,name))return result(point,name,point.coordinate,false,true);}
    else if(type==='area'){const layer=view.areaLayers.find(layer=>layer.id===layerId),feature=layer?.features.find(feature=>feature.id===id);if(!feature?.anchor||!layer||layer.style.opacity===0)continue;const t=view.viewTransform,p={x:feature.anchor.x*t.scale+t.offsetX,y:feature.anchor.y*t.scale+t.offsetY},root=mapViewPixel(frame,name,p);if(visible(root,name))return result(root,name,undefined,false,true);}
    else if(type==='route'){const route=view.routeLayers.find(layer=>layer.id===layerId)?.routes.find(route=>route.id===id);if(!route||route.width<=0||route.opacity===0)continue;const point=routePoint(route,ratio),root=point?mapViewPixel(frame,name,point):undefined;if(root&&visible(root,name))return result(root,name,undefined,false,true);}
  }return;
});}
