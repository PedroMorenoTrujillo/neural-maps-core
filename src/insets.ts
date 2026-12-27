import {copySourceBoundary} from './source-boundaries.js';
import type {PreparedMap,MapFeature,Geometry,Position,MapInsetOptions,Bounds,XY,MapRegion,PreparedPointLayer,PreparedAreaLayer,ProjectionInput,GeographicBounds,MapInsetFrame} from './types.js';
import {array,record,text,finite,fail,freeze} from './validation.js';
import {deriveMap,isPreparedMap} from './prepare.js';
import {derivePointLayer,isPreparedPointLayer} from './points.js';
import {deriveAreaLayer,isPreparedAreaLayer} from './areas.js';
import {createProjection} from './projection.js';
import {color} from './color.js';
import {boundsOf,mergeBounds,insidePolygon,insideRing,interiorAnchor,splitPolygon,pathOf,pathOfPolygons,transformArcs} from './geometry.js';
import {projectMapGeometry} from './projected.js';
import {spatialIndex} from './spatial.js';
import {registerMapCacheViews} from './cache-policy.js';
import {createPolygonValidator} from './polygon-validation.js';

export interface InsetDefinition {readonly id:string;readonly name:string;readonly featureIds:readonly string[]|undefined;readonly geoBounds:GeographicBounds|undefined;readonly geoPolygon?:MapInsetOptions['geoPolygon'];readonly selectsCoordinate:(point:Position)=>boolean;readonly bounds:Bounds;readonly width:number;readonly height:number;readonly field:readonly XY[];readonly shape:MapInsetFrame['shape'];readonly background:string;readonly borderColor:string;readonly borderWidth:number;readonly options:MapInsetOptions;}
export interface SourcePartition {readonly main:PreparedMap;readonly views:readonly PreparedMap[];readonly owner:(point:Position)=>number;}
const sourceCaches=new WeakMap<PreparedMap,Map<string,SourcePartition>>(),pointCaches=new WeakMap<PreparedPointLayer,WeakMap<SourcePartition,readonly PreparedPointLayer[]>>(),areaCaches=new WeakMap<PreparedAreaLayer,WeakMap<SourcePartition,readonly PreparedAreaLayer[]>>();
const ownershipCaches=new WeakMap<PreparedMap,(point:Position)=>boolean>(),ownershipBuilds=new WeakMap<PreparedMap,number>();
export const inspectInsetOwnershipCache=(data:PreparedMap)=>({entries:ownershipCaches.has(data)?1:0,builds:ownershipBuilds.get(data)??0});
export const releaseInsetOwnershipCache=(data:PreparedMap):void=>{ownershipCaches.delete(data);};
function containsSource(view:PreparedMap):(point:Position)=>boolean {
  return point=>{
    let contains=ownershipCaches.get(view);
    if(!contains){
      const projected=projectMapGeometry(view,'equirectangular'),polygons=projected.items.flatMap(item=>item.polygons),points=projected.items.flatMap(item=>item.points),index=spatialIndex(polygons.map(p=>p.bounds));
      contains=p=>{const q={x:p[0]*Math.PI/180,y:-p[1]*Math.PI/180};return index.query({left:q.x,right:q.x,top:q.y,bottom:q.y}).some(i=>insidePolygon(polygons[i]!,q))||points.some(v=>Math.hypot(v.x-q.x,v.y-q.y)<1e-10);};ownershipCaches.set(view,contains);ownershipBuilds.set(view,(ownershipBuilds.get(view)??0)+1);
    }
    return contains(point);
  };
}
const bounded=(value:unknown,fallback:number,min:number,max:number,path:string)=>{const n=value===undefined?fallback:finite(value,path);if(n<min||n>max)fail('INVALID_INSET_OPTION','Inset option is outside its supported range.',path);return n;};
/** Own the selector and reuse the same seam and hole semantics as projected source polygons. */
export function readInsetGeoPolygon(value:unknown,path:string):NonNullable<MapInsetOptions['geoPolygon']>{
  const geometry=record(value,path);
  if(geometry.type!=='Polygon')fail('INVALID_INSET_GEO_POLYGON','Expected a geographic Polygon selector.',path);
  let positions=0;
  const coordinates=array(geometry.coordinates,path+'.coordinates',64).map((raw,ringIndex)=>{
    const ringPath=path+'.coordinates['+ringIndex+']';
    const ring=array(raw,ringPath,4096).map((rawPoint,index):Position=>{
      const pointPath=ringPath+'['+index+']';
      const point=array(rawPoint,pointPath,2);
      if(++positions>4096||point.length!==2)fail('INVALID_INSET_GEO_POLYGON','Use a bounded polygon of WGS84 coordinate pairs.',pointPath);
      const lon=finite(point[0],pointPath),lat=finite(point[1],pointPath);
      if(Math.abs(lon)>180||Math.abs(lat)>90)fail('COORDINATE_RANGE','Expected WGS84 degrees.',pointPath);
      return [lon,lat];
    });
    if(ring.length<4||ring[0]![0]!==ring.at(-1)![0]||ring[0]![1]!==ring.at(-1)![1])fail('INVALID_INSET_GEO_POLYGON','Selector rings must be closed.',ringPath);
    return ring;
  });
  if(!coordinates.length)fail('INVALID_INSET_GEO_POLYGON','The selector requires an exterior ring.',path);
  const check=createPolygonValidator('geographic',{maxVisits:1_000_000,maxComparisons:100_000});
  check(coordinates,path);
  const report=check.getReport();
  if(report.sphericalPolygons||report.zeroAreaRings)fail('INVALID_INSET_GEO_POLYGON','Selector rings must have area and cannot wind around a pole.',path);
  return freeze({type:'Polygon',coordinates});
}
function geographicPolygonContains(coordinates:NonNullable<MapInsetOptions['geoPolygon']>['coordinates']){
  const parts=splitPolygon(coordinates).map(part=>{
    const outer=part[0]!.map(([x,y])=>({x,y}));
    return {outer,holes:part.slice(1).map(ring=>ring.map(([x,y])=>({x,y}))),bounds:boundsOf(outer)!};
  });
  return ([x,y]:Position):boolean=>{
    const point={x,y};
    return parts.some(part=>insidePolygon(part,point))||(Math.abs(x)===180&&parts.some(part=>insidePolygon(part,{x:-x,y})));
  };
}
export function insetDefinitions(input:readonly MapInsetOptions[]|undefined,width:number,height:number):readonly InsetDefinition[]{
  if(input===undefined)return [];const ids=new Set<string>();return Object.freeze(array(input,'insets',32).map((raw,i)=>{
    const o=record(raw,'insets['+i+']'),id=text(o.id,'inset.id');if(id==='main'||ids.has(id))fail('DUPLICATE_INSET_ID','Inset IDs must be unique and cannot be main.','inset.id');ids.add(id);
    const featureIds=o.featureIds===undefined?undefined:array(o.featureIds,'inset.featureIds',100000).map(id=>text(id,'inset.featureIds'));if(featureIds&&(!featureIds.length||new Set(featureIds).size!==featureIds.length))fail('INVALID_INSET_IDS','Source feature IDs must be a nonempty unique list.','inset.featureIds');
    let geoBounds:GeographicBounds|undefined;if(o.geoBounds!==undefined){const b=record(o.geoBounds,'inset.geoBounds'),west=finite(b.west,'west'),east=finite(b.east,'east'),south=finite(b.south,'south'),north=finite(b.north,'north');if(west< -180||west>180||east< -180||east>180||west===east||south< -90||north>90||south>=north)fail('INVALID_GEOGRAPHIC_BOUNDS','Inset bounds require WGS84 degrees; west > east represents the dateline.','inset.geoBounds');geoBounds=Object.freeze({west,east,south,north});}
    const geoPolygon=o.geoPolygon===undefined?undefined:readInsetGeoPolygon(o.geoPolygon,'inset.geoPolygon');
    const insideGeoPolygon=geoPolygon&&geographicPolygonContains(geoPolygon.coordinates);
    const selectsCoordinate=(point:Position)=>(!geoBounds||within(point,geoBounds))&&(!insideGeoPolygon||insideGeoPolygon(point));
    if(!featureIds&&!geoBounds&&!geoPolygon)fail('INSET_SELECTOR_REQUIRED','Select original IDs or a geographic area.','inset');
    const v=record(o.viewport,'inset.viewport'),units=v.units??'percent';if(units!=='percent'&&units!=='pixels')fail('INVALID_INSET_UNITS','Expected percent or pixels.','inset.viewport.units');const mx=units==='percent'?width/100:1,my=units==='percent'?height/100:1,x=finite(v.x,'viewport.x')*mx,y=finite(v.y,'viewport.y')*my,w=finite(v.width,'viewport.width')*mx,h=finite(v.height,'viewport.height')*my;
    if(x<0||y<0||w<1||h<1||x+w>width+1e-8||y+h>height+1e-8)fail('INVALID_INSET_VIEWPORT','Inset viewport must fit completely inside its parent.','inset.viewport');
    const virtualScale=Math.max(1,64/w,64/h),logicalWidth=w*virtualScale,logicalHeight=h*virtualScale;if(logicalWidth>10000||logicalHeight>10000)fail('INVALID_INSET_VIEWPORT','Inset aspect ratio exceeds its supported range.','inset.viewport');
    const fieldUnits=o.fieldUnits??'percent';if(fieldUnits!=='percent'&&fieldUnits!=='pixels')fail('INVALID_INSET_UNITS','Expected percent or pixels.','inset.fieldUnits');
    const field:XY[]=o.field===undefined?[]:array(o.field,'inset.field',256).map(raw=>{const p=record(raw,'inset.field.point'),px=finite(p.x,'field.x')*(fieldUnits==='percent'?logicalWidth/100:virtualScale),py=finite(p.y,'field.y')*(fieldUnits==='percent'?logicalHeight/100:virtualScale);if(px<0||py<0||px>logicalWidth+1e-8||py>logicalHeight+1e-8)fail('INVALID_INSET_FIELD','Inset field points must lie inside its viewport.','inset.field');return {x:Math.min(logicalWidth,px),y:Math.min(logicalHeight,py)};});
    if(o.field!==undefined&&field.length<3)fail('INVALID_INSET_FIELD','Inset fields require at least three points.','inset.field');
    if(field.length){let area=0;for(let j=0;j<field.length;j++){const a=field[j]!,b=field[(j+1)%field.length]!;area+=a.x*b.y-a.y*b.x;}if(Math.abs(area)<1e-8)fail('INVALID_INSET_FIELD','Inset field must have nonzero area.','inset.field');}
    const shape=o.shape??'rectangle';if(shape!=='rectangle'&&shape!=='ellipse')fail('INVALID_INSET_SHAPE','Expected rectangle or ellipse.','inset.shape');
    const options:MapInsetOptions={id,...(o.viewBounds===undefined?{}:{viewBounds:(()=>{const b=record(o.viewBounds,'inset.viewBounds');return {left:finite(b.left,'bounds.left'),right:finite(b.right,'bounds.right'),top:finite(b.top,'bounds.top'),bottom:finite(b.bottom,'bounds.bottom')};})()}),...(o.projection===undefined?{}:{projection:createProjection(o.projection as ProjectionInput)}),...(o.camera===undefined?{}:{camera:(()=>{const c=record(o.camera,'inset.camera');return {zoom:finite(c.zoom,'inset.camera.zoom'),panX:finite(c.panX,'inset.camera.panX'),panY:finite(c.panY,'inset.camera.panY')};})()}),...(o.zoomLimits===undefined?{}:{zoomLimits:array(o.zoomLimits,'inset.zoomLimits',2).map(n=>finite(n,'inset.zoomLimits')) as [number,number]}),...(o.padding===undefined?{}:{padding:bounded(o.padding,12,0,Math.min(logicalWidth,logicalHeight)/3,'inset.padding')}),viewport:{x,y,width:w,height:h,units:'pixels'}};
    return freeze({id,name:o.name===undefined?id:text(o.name,'inset.name'),featureIds,geoBounds,geoPolygon,selectsCoordinate,bounds:{left:x,top:y,right:x+w,bottom:y+h},width:logicalWidth,height:logicalHeight,field,shape:field.length?'polygon' as const:shape as 'rectangle'|'ellipse',background:color(o.background??'#ffffff','inset.background'),borderColor:color(o.borderColor??'#94a3b8','inset.borderColor'),borderWidth:bounded(o.borderWidth,1,0,16,'inset.borderWidth'),options});
  }));
}
function atoms(g:Geometry|null):Geometry[]{if(!g)return [];switch(g.type){case 'GeometryCollection':return g.geometries.flatMap(atoms);case 'MultiPolygon':return g.coordinates.map(coordinates=>({type:'Polygon' as const,coordinates}));case 'MultiLineString':return g.coordinates.map(coordinates=>({type:'LineString' as const,coordinates}));case 'MultiPoint':return g.coordinates.map(coordinates=>({type:'Point' as const,coordinates}));default:return [g];}}
function geometry(parts:readonly Geometry[],original:Geometry|null,total:number):Geometry|null{if(!parts.length)return null;if(parts.length===total)return original;if(parts.length===1)return parts[0]!;if(parts.every(p=>p.type==='Polygon'))return {type:'MultiPolygon',coordinates:parts.map(p=>(p as {readonly coordinates:readonly (readonly Position[])[]}).coordinates)};return {type:'GeometryCollection',geometries:parts};}
function anchor(g:Geometry):Position{
  if(g.type==='Point')return g.coordinates;if(g.type==='Polygon'){const polygons=splitPolygon(g.coordinates).map(r=>{const outer=r[0]!.map(([x,y])=>({x,y}));return {outer,holes:r.slice(1).map(h=>h.map(([x,y])=>({x,y}))),bounds:boundsOf(outer)!};}),p=interiorAnchor(polygons);if(p)return [p.x,p.y];return g.coordinates[0]![0]!;}
  if(g.type==='LineString')return g.coordinates[Math.floor(g.coordinates.length/2)]!;fail('INVALID_INSET_COMPONENT','Expected a source geometry component.','inset');
}
const within=(p:Position,b:GeographicBounds)=>p[1]>=b.south&&p[1]<=b.north&&(b.west<=b.east?p[0]>=b.west&&p[0]<=b.east:p[0]>=b.west||p[0]<=b.east);
/** Cache selection separately from viewport, camera, styles and projection. */
export function partitionSource(source:PreparedMap,definitions:readonly InsetDefinition[]):SourcePartition{
  if(!isPreparedMap(source))fail('UNPREPARED_MAP','Expected an owned map.','source');const key=JSON.stringify(definitions.map(d=>[d.id,d.featureIds?[...d.featureIds].sort():null,d.geoBounds,d.geoPolygon]));let cache=sourceCaches.get(source);if(!cache){cache=new Map();sourceCaches.set(source,cache);}const previous=cache.get(key);if(previous)return previous;
  const ids=new Set(source.features.map(f=>f.id));for(const d of definitions)for(const id of d.featureIds??[])if(!ids.has(id))fail('UNKNOWN_INSET_FEATURE','Inset references a feature outside its original source: '+id,'inset.featureIds');
  const eligible=definitions.map(d=>d.featureIds?new Set(d.featureIds):undefined),out:Array<MapFeature[]>=Array.from({length:definitions.length+1},()=>[]);
  for(const feature of source.features){const components=atoms(feature.geometry),placed:Geometry[][]=Array.from({length:definitions.length+1},()=>[]);
    for(const component of components){let target=0;const point=anchor(component);for(const [index,d] of definitions.entries())if((!eligible[index]||eligible[index]!.has(feature.id))&&d.selectsCoordinate(point)){if(target)fail('AMBIGUOUS_INSET','A source component matches multiple insets.','insets');target=index+1;}placed[target]!.push(component);}
    out[0]!.push({...feature,geometry:geometry(placed[0]!,feature.geometry,components.length)});for(let i=1;i<out.length;i++)if(placed[i]!.length)out[i]!.push({...feature,geometry:geometry(placed[i]!,feature.geometry,components.length)});
  }
  const main=deriveMap(source,out[0]!),views=out.slice(1).map(features=>deriveMap(source,features));registerMapCacheViews(source,[main,...views]);
  const geographic=views.map(containsSource),mainContains=containsSource(main);
  const owner=(point:Position)=>{let target=0;for(let i=0;i<geographic.length;i++)if(geographic[i]!(point)){if(target)fail('AMBIGUOUS_INSET','An overlay position lies in multiple inset source geometries.','insets');target=i+1;}if(target)return target;
    const candidates=definitions.flatMap((d,i)=>(d.geoBounds||d.geoPolygon)&&d.selectsCoordinate(point)?[i+1]:[]);if(!candidates.length||mainContains(point))return 0;if(candidates.length>1)fail('AMBIGUOUS_INSET','An offshore overlay matches multiple geographic inset selectors.','insets');return candidates[0]!;};
  const result={main,views:Object.freeze(views),owner};cache.set(key,result);if(cache.size>4)cache.delete(cache.keys().next().value!);return result;
}
export function partitionPoints(layer:PreparedPointLayer,partition:SourcePartition):readonly PreparedPointLayer[]{
  if(!isPreparedPointLayer(layer))fail('UNPREPARED_POINT_LAYER','Expected an owned layer.','pointLayers');let cache=pointCaches.get(layer);if(!cache){cache=new WeakMap();pointCaches.set(layer,cache);}const previous=cache.get(partition);if(previous)return previous;
  const indices:number[][]=Array.from({length:partition.views.length+1},()=>[]);for(let i=0;i<layer.points.length;i++)indices[partition.owner(layer.points[i]!.coordinate)]!.push(i);const result=Object.freeze(indices.map(rows=>derivePointLayer(layer,rows)));cache.set(partition,result);return result;
}
export function partitionAreas(layer:PreparedAreaLayer,partition:SourcePartition):readonly PreparedAreaLayer[]{
  if(!isPreparedAreaLayer(layer))fail('UNPREPARED_AREA_LAYER','Expected an owned layer.','areaLayers');let cache=areaCaches.get(layer);if(!cache){cache=new WeakMap();areaCaches.set(layer,cache);}const previous=cache.get(partition);if(previous)return previous;
  const placed:Array<MapFeature[]>=Array.from({length:partition.views.length+1},()=>[]);for(const feature of layer.map.features){const components=atoms(feature.geometry),parts:Geometry[][]=Array.from({length:placed.length},()=>[]);for(const component of components)parts[partition.owner(anchor(component))]!.push(component);placed[0]!.push({...feature,geometry:geometry(parts[0]!,feature.geometry,components.length)});for(let i=1;i<placed.length;i++)if(parts[i]!.length)placed[i]!.push({...feature,geometry:geometry(parts[i]!,feature.geometry,components.length)});}
  const result=Object.freeze(placed.map(features=>deriveAreaLayer(layer,deriveMap(layer.map,features))));cache.set(partition,result);return result;
}
export function insetContains(inset:MapInsetFrame,point:XY):boolean{
  const b=inset.bounds;if(point.x<b.left||point.x>b.right||point.y<b.top||point.y>b.bottom)return false;const x=(point.x-b.left)*inset.frame.width/(b.right-b.left),y=(point.y-b.top)*inset.frame.height/(b.bottom-b.top);
  if(inset.shape==='ellipse')return ((x-inset.frame.width/2)/(inset.frame.width/2))**2+((y-inset.frame.height/2)/(inset.frame.height/2))**2<=1+1e-12;return inset.shape!=='polygon'||insideRing(inset.field,{x,y});
}
export function insetTransform(inset:MapInsetFrame){return {scale:(inset.bounds.right-inset.bounds.left)/inset.frame.width,offsetX:inset.bounds.left,offsetY:inset.bounds.top};}
/** Lazy pixel geometry for one source entity in an inset. */
export function placeRegion(feature:MapRegion,t:Readonly<{scale:number;offsetX:number;offsetY:number}>,viewId?:string):MapRegion{
  const point=(p:XY)=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY}),bounds=(b:Bounds)=>({left:b.left*t.scale+t.offsetX,right:b.right*t.scale+t.offsetX,top:b.top*t.scale+t.offsetY,bottom:b.bottom*t.scale+t.offsetY});
  let polygons:MapRegion['polygons']|undefined,lines:MapRegion['lines']|undefined,points:MapRegion['points']|undefined,path:string|undefined,linePath:string|undefined;
  const result:MapRegion=Object.freeze(copySourceBoundary({id:feature.id,name:feature.name,properties:feature.properties,value:feature.value,availability:feature.availability,color:feature.color,viewId,anchor:feature.anchor?Object.freeze(point(feature.anchor)):undefined,bounds:feature.bounds?Object.freeze(bounds(feature.bounds)):undefined,
    get polygons(){return polygons??=freeze(feature.polygons.map(p=>({outer:p.outer.map(point),holes:p.holes.map(h=>h.map(point)),bounds:bounds(p.bounds),...(p.arcs?{arcs:transformArcs(p.arcs,t)}:{})})));},get lines(){return lines??=freeze(feature.lines.map(l=>l.map(point)));},get points(){return points??=freeze(feature.points.map(point));},get path(){return path??=pathOfPolygons(result.polygons);},get linePath(){return linePath??=pathOf(result.lines,false);}},feature,t));return result;
}

/** Geographic camera footprint only; creates no source feature or boundary. */
export function insetGeographicBounds(bounds:GeographicBounds,input:ProjectionInput):Bounds|undefined{const projection=createProjection(input);if(projection.clip==='hemisphere')return projection.bounds;const points:XY[]=[];let east=bounds.east;if(east<bounds.west)east+=360;for(let i=0;i<=128;i++){const k=i/128,lon=bounds.west+(east-bounds.west)*k,wrapped=lon>180?lon-360:lon,lat=bounds.south+(bounds.north-bounds.south)*k;for(const coordinate of [[wrapped,bounds.south],[wrapped,bounds.north],[bounds.west,lat],[bounds.east,lat]] as const){const p=projection.forward(coordinate);points.push({x:p[0],y:p[1]});}}return boundsOf(points);}
