import {hasGeographicTilt,rotateGeographicPath} from './geographic-rotation.js';
import type {ColorClassFilter} from './color-class-visibility.js';
import {layerCoordinateSpace,layerCoordinate,assertLayerCoordinateSpace} from './layer-coordinate.js';
import type {RouteDatum,RouteLayerOptions,PreparedRouteLayer,MapResult,Position,ProjectionInput,RouteLayerFrame,XY,PlannedRoute,QuadraticCurve,FlowDatum,FlowEndpoint,FlowLayerOptions,PreparedPointLayer,Projection,Bounds,ColorScale} from './types.js';
import {attempt,record,array,text,finite,fail,freeze} from './validation.js';
import {findPreparedPoint,isPreparedPointLayer} from './points.js';
import {color,compileColorScale} from './color.js';
import {clipSphericalLine,clipSphericalLineTracked} from './spherical.js';
import {createProjection,projectionOperations} from './projection.js';
import {quadraticBounds,quadraticPoint} from './curves.js';
import {boundsOf,mergeBounds,pathOf,splitLine,splitLineTracked} from './geometry.js';
import {copyRouteAppearance,layerRouteAppearance,resolvedRouteAppearance} from './route-style.js';
import {planRouteMarker,inflateRouteBounds} from './route-marker.js';
import {planFlowBody} from './flow-body.js';
import type {TrackedLinePart} from './flow-lineage.js';
import {resolveRouteCurvatures} from './route-curvature.js';
const owned=new WeakSet<object>();
// Original source availability is separate from legacy rendering defaults (null/weight 1).
const sourceIds=new WeakMap<PreparedRouteLayer,ReadonlyMap<string,number>>();
const availabilityFlags=new WeakMap<PreparedRouteLayer,Uint8Array>();
const flagOf=(value:unknown)=>value===undefined?0:value===null?1:2;
/** Original measurement state; omitted flow weights still render with their legacy default of 1. */
export function getPreparedRouteAvailability(layer:PreparedRouteLayer,id:string):'absent'|'null'|'value'|undefined{const index=sourceIds.get(layer)?.get(id),flag=index===undefined?undefined:availabilityFlags.get(layer)?.[index];return flag===undefined?undefined:flag===0?'absent':flag===1?'null':'value';}
function shareSourceMetadata(source:PreparedRouteLayer,target:PreparedRouteLayer):void{sourceIds.set(target,sourceIds.get(source)!);availabilityFlags.set(target,availabilityFlags.get(source)!);const palette=colorStates.get(source);if(palette)colorStates.set(target,palette);}
interface ColorState {readonly scale:ColorScale;readonly compiled:ReturnType<typeof compileColorScale>;readonly colors:readonly string[];}
const colorStates=new WeakMap<PreparedRouteLayer,ColorState>();
/** Only two streamed extrema enter the compiler; source defaults never become measurements. */
function routeColors(scale:ColorScale|undefined,key:'value'|'colorValue',routes:readonly RouteDatum[],availability:Uint8Array):ColorState|undefined{
  if(scale===undefined)return;
  let min=Infinity,max=-Infinity;for(let i=0;i<routes.length;i++){const value=key==='value'&&availability[i]===0?undefined:routes[i]![key];if(value!==null&&value!==undefined){min=Math.min(min,value);max=Math.max(max,value);}}
  const compiled=compileColorScale(scale,min===Infinity?[]:[min,max]),o=record(scale,'colorScale');
  const snapshot:ColorScale=freeze({type:compiled.type,reversed:compiled.reversed,missingColor:compiled.missing,
    ...(o.domain===undefined?{}:{domain:[...(o.domain as readonly [number,number])] as [number,number]}),
    ...(o.colors===undefined?{}:{colors:[...(o.colors as readonly [string,string])] as [string,string]}),
    ...(o.stops===undefined?{}:{stops:(o.stops as NonNullable<ColorScale['stops']>).map(stop=>({offset:stop.offset,color:stop.color}))}),
    ...(o.classes===undefined?{}:{classes:(o.classes as NonNullable<ColorScale['classes']>).map(entry=>({...(entry.from===undefined?{}:{from:entry.from}),...(entry.to===undefined?{}:{to:entry.to}),color:entry.color,...(entry.name===undefined?{}:{name:entry.name})}))})});
  // The route budget bounds this array to 100,000 entries. Camera plans reuse color strings.
  const colors=Object.freeze(routes.map((route,index)=>route.color??compiled.at(key==='value'&&availability[index]===0?null:route[key]??null)));
  return {scale:snapshot,compiled,colors};
}
type SourceReferences=readonly WeakRef<PreparedPointLayer>[];
const sourceReferences=(sources:readonly PreparedPointLayer[]):SourceReferences=>Object.freeze(sources.map(source=>new WeakRef(source)));
// Resolved route coordinates are owned; endpoint identity caches must not retain entire point datasets.
const flowSources=new WeakMap<PreparedRouteLayer,SourceReferences>();
const reboundCache=new WeakMap<PreparedRouteLayer,{sources:SourceReferences;layer:WeakRef<PreparedRouteLayer>}[]>();
export const isPreparedRouteLayer=(value:unknown):value is PreparedRouteLayer=>!!value&&typeof value==='object'&&owned.has(value);
interface ProjectedRoutes {readonly curvatures:readonly number[]|undefined;readonly hasRibbon:boolean;readonly shapes:readonly (readonly (readonly XY[])[])[];readonly lineage:readonly (readonly TrackedLinePart<XY>[])[];readonly endpoints:readonly Readonly<{start:boolean;end:boolean}>[];bounds:Bounds|undefined;boundsReady:boolean;}
const caches=new WeakMap<PreparedRouteLayer,Map<string,ProjectedRoutes>>();
const option=(value:unknown,fallback:number,min:number,max:number,path:string)=>{const n=value===undefined?fallback:finite(value,path);if(n<min||n>max)fail('INVALID_ROUTE_OPTION','Route option exceeds its supported range.',path);return n;};
export function prepareRouteLayer(input:readonly RouteDatum[],options:RouteLayerOptions):MapResult<PreparedRouteLayer>{return attempt(()=>prepareRouteSource(input,options));}

export function bindRouteColorScale(layer:PreparedRouteLayer,scale:ColorScale,compiled:ReturnType<typeof compileColorScale>):PreparedRouteLayer{
  const result=Object.freeze({...layer,colorScale:scale,colorDomain:compiled.domain});
  owned.add(result);
  shareSourceMetadata(layer,result);
  const source=flowSources.get(layer);
  if(source)flowSources.set(result,source);
  let projections=caches.get(layer);
  if(!projections){projections=new Map();caches.set(layer,projections);}
  caches.set(result,projections);
  colorStates.set(result,{scale,compiled,colors:Object.freeze(layer.routes.map(route=>compiled.at(route[layer.colorKey]??null)))});
  return result;
}
function prepareRouteSource(input:readonly RouteDatum[],options:RouteLayerOptions,sourceAvailability?:Uint8Array,reusedPalette?:ColorState):PreparedRouteLayer{
  const o=record(options,'options'),id=text(o.id,'options.id'),type=o.type??'line';if(o.affectsMapView!==undefined&&typeof o.affectsMapView!=='boolean')fail('INVALID_ROUTE_OPTION','affectsMapView must be boolean.','affectsMapView');if(type!=='line'&&type!=='flow')fail('INVALID_LAYER_TYPE','Expected line or flow.','options.type');
  const coordinateSpace=layerCoordinateSpace(o.coordinateSpace);const colorKey=o.colorKey??'value';if(colorKey!=='value'&&colorKey!=='colorValue')fail('INVALID_COLOR_KEY','Expected value or colorValue.','colorKey');
  const ids=new Map<string,number>(),rows=array(input,'routes',100000),flags=sourceAvailability??new Uint8Array(rows.length);let vertices=0;
  const routes:RouteDatum[]=rows.map((raw,i)=>{const path='routes['+i+']',r=record(raw,path),id=text(r.id,path+'.id');if(ids.has(id))fail('DUPLICATE_ROUTE_ID','Route IDs must be unique.','routes');ids.set(id,i);if(sourceAvailability===undefined)flags[i]=flagOf(r.value);
    const coordinates=array(r.coordinates,path+'.coordinates',1_000_000).map((raw,j):Position=>{if(++vertices>2_000_000)fail('VERTEX_LIMIT','Route vertex budget exceeded.','routes');return layerCoordinate(raw,coordinateSpace,path+'.coordinates['+j+']');});
    if(coordinates.length<2||type==='flow'&&coordinates.length!==2)fail('INVALID_ROUTE','Lines require at least two coordinates; flows require exactly two endpoints.',path+'.coordinates');
    const value=r.value===undefined||r.value===null?null:finite(r.value,path+'.value');if(type==='flow'&&value!==null&&value<0)fail('NEGATIVE_FLOW','Flow weights must be nonnegative.',path+'.value');
    return {...copyRouteAppearance(r,path,type),...(r.colorValue===undefined?{}:{colorValue:r.colorValue===null?null:finite(r.colorValue,path+'.colorValue')}),...(r.curvature===undefined?{}:{curvature:option(r.curvature,0,-2,2,path+'.curvature')}),id,name:r.name===undefined?id:text(r.name,path+'.name'),coordinates,value,...(r.color===undefined?{}:{color:color(r.color,path+'.color')})};
  });
  const palette=reusedPalette??routeColors(o.colorScale as ColorScale|undefined,colorKey,routes,flags);
  let domain:readonly [number,number]|undefined;
  if(o.valueDomain!==undefined){const d=array(o.valueDomain,'valueDomain',2),min=finite(d[0],'valueDomain[0]'),max=finite(d[1],'valueDomain[1]');if(min<0||min>=max)fail('INVALID_DOMAIN','Flow domain must increase from a nonnegative value.','valueDomain');domain=[min,max];}
  else {let min=Infinity,max=-Infinity;for(const r of routes)if(r.value!==null&&r.value!==undefined){min=Math.min(min,r.value);max=Math.max(max,r.value);}if(min!==Infinity)domain=[min,max];}
  const minWidth=option(o.minWidth,1,0,128,'minWidth'),maxWidth=option(o.maxWidth,12,0,128,'maxWidth');if(maxWidth<minWidth)fail('INVALID_WIDTH','Maximum width must be at least minimum width.','maxWidth');
  if(o.arrow!==undefined&&typeof o.arrow!=='boolean')fail('INVALID_ARROW','Arrow must be boolean.','arrow');
  const markerEnd=o.markerEnd??((o.arrow===undefined?type==='flow':o.arrow)?'arrow':'none');if(!['none','arrow','mushroom'].includes(String(markerEnd)))fail('INVALID_END_MARKER','Expected none, arrow or mushroom.','markerEnd');
  const appearance=layerRouteAppearance(o,'options',type,markerEnd as PreparedRouteLayer['markerEnd']);
  const result:PreparedRouteLayer=freeze({...appearance,coordinateSpace,colorKey,colorScale:palette?.scale,colorDomain:palette?.compiled.domain,colorSourceCount:routes.length,affectsMapView:o.affectsMapView===true,name:o.name===undefined?id:text(o.name,'options.name'),schema:'neural-map-routes/1',id,type,routes,flowData:undefined,markerEnd:appearance.endMarker.type,color:color(o.color??'#0d74d6','color'),width:option(o.width,1.5,0,128,'width'),minWidth,maxWidth,valueDomain:domain,curvature:o.curvature==='auto'?'auto':option(o.curvature,.2,-2,2,'curvature'),arrow:appearance.endMarker.type!=='none',opacity:option(o.opacity,.7,0,1,'opacity')});owned.add(result);sourceIds.set(result,ids);availabilityFlags.set(result,flags);if(palette)colorStates.set(result,palette);return result;
}
/** One projection cache feeds both source fitting and camera-specific route scenes. */
function projectedRoutes(layer:PreparedRouteLayer,projection:Projection):ProjectedRoutes{
  assertLayerCoordinateSpace(layer.coordinateSpace,projection,'routeLayers');let cache=caches.get(layer);if(!cache){cache=new Map();caches.set(layer,cache);}const prior=cache.get(projection.key);if(prior)return prior;
  let vertices=0;const ops=projectionOperations(projection),budget=()=>{if(++vertices>8_000_000)fail('PROJECTED_VERTEX_LIMIT','Projected routes exceed their vertex budget.','routeLayers');},project=(p:Position):XY=>{budget();const [x,y]=ops.raw.forward(p);if(!Number.isFinite(x)||!Number.isFinite(y))fail('PROJECTION_NONFINITE','Projection returned a non-finite route vertex.','routeLayers');return {x,y};};
  const longitude=projection.options.rotation?.[0]??0,shift=(p:Position):Position=>{let x=p[0]-longitude;if(projection.clip!=='none'){while(x>180)x-=360;while(x< -180)x+=360;}return [x,p[1]];};
  const hasRibbon=layer.type==='flow'&&(layer.body.shape==='ribbon'||layer.routes.some(route=>route.body?.shape==='ribbon')),lineage:Array<readonly TrackedLinePart<XY>[]>=[];
  const shapes:ProjectedRoutes['shapes']=layer.routes.map(route=>{
    const ribbon=hasRibbon&&(route.body?.shape??layer.body.shape)==='ribbon';
    if(projection.coordinateSpace==='planar'){const points=route.coordinates.map(project);if(hasRibbon)lineage.push(ribbon?[{points,sourceRange:[0,1],startCut:'none',endCut:'none'}]:[]);return [points];}
    if(projection.clip==='hemisphere'){
      if(ribbon){const parts=clipSphericalLineTracked(route.coordinates,p=>{budget();return ops.view3D(p);},projection.name==='orthographic'?undefined:p=>{budget();return projection.forward(p);});lineage.push(parts);return parts.map(part=>part.points);}
      const lines=clipSphericalLine(route.coordinates,p=>{budget();return ops.view3D(p);});if(hasRibbon)lineage.push([]);return lines;
    }
    const tilted=hasGeographicTilt(projection),parameters=tilted&&ribbon?[] as number[]:undefined;
    const shifted=tilted?rotateGeographicPath(route.coordinates,projection,budget,'routeLayers',parameters):route.coordinates.map(shift),tracked=ribbon&&projection.clip!=='none'?splitLineTracked(shifted,parameters):undefined,parts=tracked?.map(part=>part.points)??(projection.clip==='none'?[shifted]:splitLine(shifted)),lines=parts.map(line=>{const out:XY[]=[];for(let index=0;index<line.length;index++){const point=line[index]!;if(index&&layer.type==='line'&&projection.coordinateSpace==='geographic'){const a=line[index-1]!,steps=Math.min(90,Math.max(1,Math.ceil(Math.max(Math.abs(point[0]-a[0]),Math.abs(point[1]-a[1]))/2)));for(let step=1;step<steps;step++)out.push(project([a[0]+(point[0]-a[0])*step/steps,a[1]+(point[1]-a[1])*step/steps]));}out.push(project(point));}return out;});
    if(ribbon)lineage.push(lines.map((points,index)=>({points,sourceRange:tracked?.[index]?.sourceRange??[0,1],startCut:tracked?.[index]?.startCut??'none',endCut:tracked?.[index]?.endCut??'none'})));else if(hasRibbon)lineage.push([]);return lines;
  });
  const endpoints=layer.routes.map((route,index)=>{const parts=shapes[index]!,matches=(start:boolean)=>{const source=route.coordinates[start?0:route.coordinates.length-1]!,point=start?parts[0]?.[0]:parts.at(-1)?.at(-1);if(!point||!projection.visible(source))return false;budget();const expected=projection.forward(source),epsilon=1e-8*Math.max(1,Math.abs(expected[0]),Math.abs(expected[1]));return Math.hypot(expected[0]-point.x,expected[1]-point.y)<=epsilon;};return Object.freeze({start:matches(true),end:matches(false)});});
  const curvatures=resolveRouteCurvatures(layer,shapes,endpoints),result:ProjectedRoutes={curvatures,hasRibbon,shapes,lineage,endpoints,bounds:undefined,boundsReady:false};cache.set(projection.key,result);if(cache.size>4)cache.delete(cache.keys().next().value!);return result;
}
/** Geometric projected extents, independent of camera, widths and arrowheads; cached even for empty/clipped sources. */
export function routeLayerBounds(layers:readonly PreparedRouteLayer[],input:ProjectionInput):readonly Bounds[]{
  const result:Bounds[]=[],projection=createProjection(input);for(const layer of layers){if(!owned.has(layer))fail('UNPREPARED_ROUTE_LAYER','Call prepareRouteLayer first.','routeLayers');assertLayerCoordinateSpace(layer.coordinateSpace,projection,'routeLayers');if(!layer.affectsMapView)continue;const entry=projectedRoutes(layer,projection);
    if(!entry.boundsReady){let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;const include=(x:number,y:number)=>{left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);};
      for(let i=0;i<entry.shapes.length;i++)for(const line of entry.shapes[i]!){if(layer.type==='line'){for(const point of line)include(point.x,point.y);}else if(line.length){const start=line[0]!,end=line[line.length-1]!,curvature=entry.curvatures?.[i]??layer.routes[i]!.curvature??(layer.curvature==='auto'?.2:layer.curvature),control={x:(start.x+end.x)/2+(end.y-start.y)*curvature,y:(start.y+end.y)/2-(end.x-start.x)*curvature},bounds=quadraticBounds({start,control,end});include(bounds.left,bounds.top);include(bounds.right,bounds.bottom);}}
      entry.bounds=Number.isFinite(left)&&Number.isFinite(top)&&Number.isFinite(right)&&Number.isFinite(bottom)?Object.freeze({left,top,right,bottom}):undefined;entry.boundsReady=true;
    }if(entry.bounds)result.push(entry.bounds);
  }return Object.freeze(result);
}
export function planRouteLayers(layers:readonly PreparedRouteLayer[],projectionName:ProjectionInput,transform:Readonly<{scale:number;offsetX:number;offsetY:number}>,filters?:ReadonlyMap<string,ColorClassFilter>):readonly RouteLayerFrame[]{
  const ids=new Set<string>(),projection=createProjection(projectionName);let markerVertices=0;const bodyBudget={vertices:0,work:0};
  return freeze(layers.map(layer=>{
    if(!owned.has(layer))fail('UNPREPARED_ROUTE_LAYER','Call prepareRouteLayer first.','routeLayers');if(ids.has(layer.id))fail('DUPLICATE_LAYER_ID','Route layer IDs must be unique.','routeLayers');ids.add(layer.id);
    const projected=projectedRoutes(layer,projection),shapes=projected.shapes,colors=colorStates.get(layer)?.colors,bodyClip=projected.hasRibbon&&projection.clip==='hemisphere'?{kind:'circle' as const,center:{x:transform.offsetX,y:transform.offsetY},radius:transform.scale}:undefined;
    const routes:PlannedRoute[]=[],filter=filters?.get(layer.id);
    for(let i=0;i<layer.routes.length;i++){const r=layer.routes[i]!;
      if(filter){const measured=layer.colorKey!=='value'||getPreparedRouteAvailability(layer,r.id)==='value';if(!filter.isVisible(measured?r[layer.colorKey]:undefined))continue;}
      const parts=shapes![i]!.map(line=>line.map(p=>({x:p.x*transform.scale+transform.offsetX,y:p.y*transform.scale+transform.offsetY}))),lines:XY[][]=[],curves:QuadraticCurve[]=[],paths:string[]=[];
      for(const line of parts){if(layer.type==='line'){lines.push(line);paths.push(pathOf([line],false));continue;}
        const a=line[0]!,b=line.at(-1)!,curvature=projected.curvatures?.[i]??r.curvature??(layer.curvature==='auto'?.2:layer.curvature),control={x:(a.x+b.x)/2+(b.y-a.y)*curvature,y:(a.y+b.y)/2-(b.x-a.x)*curvature};
        // These are explicitly schematic quadratic flow links, not claimed road geometry.
        paths.push(`M${a.x},${a.y}Q${control.x},${control.y},${b.x},${b.y}`);
        const curve={start:a,control,end:b};curves.push(curve);lines.push(Array.from({length:33},(_,i)=>quadraticPoint(curve,i/32)));
      }
      const value=r.value??null,d=layer.valueDomain,t=value===null||value===0?0:d&&d[0]!==d[1]?Math.max(0,Math.min(1,(value-d[0])/(d[1]-d[0]))):.5,width=layer.type==='line'?(r.width??layer.width):value===null?0:layer.minWidth+t*(layer.maxWidth-layer.minWidth);
      const appearance=resolvedRouteAppearance(layer,r),routeColor=colors?.[i]??r.color??layer.color,opacity=r.opacity??layer.opacity;
      const endpoint=(start:boolean)=>{
        const style=start?appearance.startMarker:appearance.endMarker;if(style.type==='none'||width<=0||!(start?projected.endpoints[i]!.start:projected.endpoints[i]!.end))return;
        const line=start?lines[0]:lines.at(-1),point=start?line?.[0]:line?.at(-1);if(!point)return;
        // Matching the original endpoint prevents an antimeridian/horizon cut
        // from acquiring a marker belonging to a clipped source endpoint.
        const curve=start?curves[0]:curves.at(-1);let direction:XY|undefined;
        if(curve){direction=start?{x:curve.start.x-curve.control.x,y:curve.start.y-curve.control.y}:{x:curve.end.x-curve.control.x,y:curve.end.y-curve.control.y};if(Math.hypot(direction.x,direction.y)<=1e-10)direction=start?{x:curve.start.x-curve.end.x,y:curve.start.y-curve.end.y}:{x:curve.end.x-curve.start.x,y:curve.end.y-curve.start.y};}
        else if(line){for(let index=start?1:line.length-2;start?index<line.length:index>=0;index+=start?1:-1){const other=line[index]!;if(Math.hypot(point.x-other.x,point.y-other.y)>1e-10){direction={x:point.x-other.x,y:point.y-other.y};break;}}}
        const marker=direction?planRouteMarker(style,point,direction,width,routeColor):undefined;if(marker&&(markerVertices+=marker.polygon.length)>8_000_000)fail('ROUTE_MARKER_LIMIT','Route endpoints exceed their vertex budget.','routeLayers');return marker;
      };
      const startMarker=endpoint(true),endMarker=endpoint(false),bodyStyle=(r.body?.shape??layer.body.shape)==='ribbon'?(r.body?{...layer.body,...r.body}:layer.body):undefined,body=bodyStyle?planFlowBody(curves,projected.lineage[i]!,bodyStyle,width,routeColor,appearance.lineCap,bodyClip,bodyBudget):undefined,padding=width/2*(appearance.lineJoin==='miter'?appearance.miterLimit:appearance.lineCap==='square'?Math.SQRT2:1),geometry=mergeBounds((curves.length?curves.map(quadraticBounds):lines.map(boundsOf)).filter((b):b is Bounds=>!!b)),bounds=width>0&&opacity>0?mergeBounds([body?body.bounds:inflateRouteBounds(geometry,padding),startMarker?.bounds,endMarker?.bounds].filter((b):b is Bounds=>!!b)):undefined;
      routes.push({body,dash:appearance.dash,dashOffset:appearance.dashOffset,lineCap:appearance.lineCap,lineJoin:appearance.lineJoin,miterLimit:appearance.miterLimit,startMarker,endMarker,colorValue:r.colorValue,curves,id:r.id,layerId:layer.id,name:r.name??r.id,path:paths.join(''),arrowPath:endMarker?.path??'',markerPolygon:endMarker?.polygon??[],color:routeColor,width,opacity,value,lines,bounds});
    }return {coordinateSpace:layer.coordinateSpace,colorKey:layer.colorKey,colorScale:layer.colorScale,colorDomain:layer.colorDomain,colorSourceCount:layer.colorSourceCount,name:layer.name,id:layer.id,type:layer.type,routes,totalCount:layer.routes.length};
  }));
}

export function prepareFlowLayer(input:readonly FlowDatum[],options:FlowLayerOptions):MapResult<PreparedRouteLayer>{return attempt(()=>prepareFlowSource(input,options));}
function prepareFlowSource(input:readonly FlowDatum[],options:FlowLayerOptions,sourceAvailability?:Uint8Array,reusedPalette?:ColorState):PreparedRouteLayer{
  const optionSnapshot=record(options,'options'),coordinateSpace=layerCoordinateSpace(optionSnapshot.coordinateSpace),sources=array(optionSnapshot.pointLayers??[],'pointLayers',10000) as readonly PreparedPointLayer[],ids=new Set<string>();for(const layer of sources){if(!isPreparedPointLayer(layer))fail('UNPREPARED_POINT_LAYER','Flow sources must be prepared point layers.','pointLayers');assertLayerCoordinateSpace(layer.coordinateSpace,{coordinateSpace},'pointLayers');if(ids.has(layer.id))fail('DUPLICATE_LAYER_ID','Flow source layer IDs must be unique.','pointLayers');ids.add(layer.id);}
  const endpoint=(raw:unknown):FlowEndpoint=>{if(typeof raw==='string')return text(raw,'flow.endpoint');if(Array.isArray(raw)){return layerCoordinate(raw,coordinateSpace,'flow.endpoint');}const ref=record(raw,'flow.endpoint');return {layerId:text(ref.layerId,'flow.layerId'),id:text(ref.id,'flow.pointId')};};
  const resolve=(endpoint:FlowEndpoint):Position=>{if(Array.isArray(endpoint))return endpoint as unknown as Position;if(typeof endpoint==='string'){const matches=sources.flatMap(layer=>{const point=findPreparedPoint(layer,endpoint);return point?[point]:[];});if(matches.length!==1)fail(matches.length?'AMBIGUOUS_FLOW_ENDPOINT':'UNKNOWN_FLOW_ENDPOINT','String endpoints must identify exactly one source point.','flow.endpoint');return matches[0]!.coordinate;}const ref=endpoint as Readonly<{layerId:string;id:string}>,layer=sources.find(l=>l.id===ref.layerId),point=layer?findPreparedPoint(layer,ref.id):undefined;if(!point)fail('UNKNOWN_FLOW_ENDPOINT','Referenced point does not exist.','flow.endpoint');return point.coordinate;};
  const rows=array(input,'flows',100000),flags=sourceAvailability??new Uint8Array(rows.length);
  const flowData:FlowDatum[]=rows.map((raw,i)=>{const row=record(raw,'flows['+i+']');if(sourceAvailability===undefined)flags[i]=flagOf(row.weight);return {...copyRouteAppearance(row,'flows['+i+']','flow'),...(row.colorValue===undefined?{}:{colorValue:row.colorValue===null?null:finite(row.colorValue,'flows['+i+'].colorValue')}),id:text(row.id,'flows.id'),name:row.name===undefined?text(row.id,'flows.id'):text(row.name,'flows.name'),from:endpoint(row.from),to:endpoint(row.to),weight:row.weight===undefined?1:row.weight===null?null:finite(row.weight,'flows.weight'),...(row.color===undefined?{}:{color:color(row.color,'flows.color')}),...(row.curvature===undefined?{}:{curvature:option(row.curvature,0,-2,2,'flows.curvature')})};});
  const routes=flowData.map(row=>({...copyRouteAppearance(record(row,'flow'),'flow','flow'),id:row.id,name:row.name,coordinates:[resolve(row.from),resolve(row.to)],value:row.weight,...(row.colorValue===undefined?{}:{colorValue:row.colorValue}),...(row.color?{color:row.color}:{}),...(row.curvature===undefined?{}:{curvature:row.curvature})})),result=prepareRouteSource(routes,{...optionSnapshot,type:'flow'} as unknown as RouteLayerOptions,flags,reusedPalette);
  const layer=freeze({...result,flowData});owned.add(layer);shareSourceMetadata(result,layer);flowSources.set(layer,sourceReferences(sources));return layer;
}

/** Re-resolve original ID endpoints against replacement source layers. No source model is mutated. */
export function rebindFlowLayer(layer:PreparedRouteLayer,pointLayers:readonly PreparedPointLayer[]):MapResult<PreparedRouteLayer>{return attempt(()=>{
  if(!owned.has(layer)||!layer.flowData)fail('INVALID_FLOW_BINDING','Expected an owned flow layer created with prepareFlowLayer.','layer');
  const sources=array(pointLayers,'pointLayers',10000) as readonly PreparedPointLayer[],ids=new Set<string>();for(const source of sources){if(!isPreparedPointLayer(source))fail('UNPREPARED_POINT_LAYER','Flow sources must be owned prepared point layers.','pointLayers');assertLayerCoordinateSpace(source.coordinateSpace,layer,'pointLayers');if(ids.has(source.id))fail('DUPLICATE_LAYER_ID','Flow source layer IDs must be unique.','pointLayers');ids.add(source.id);}
  const same=(other:SourceReferences|undefined)=>!!other&&other.length===sources.length&&other.every((source,i)=>source.deref()===sources[i]);if(same(flowSources.get(layer)))return layer;
  const cached=reboundCache.get(layer)??[];for(const entry of cached)if(same(entry.sources)){const prior=entry.layer.deref();if(prior)return prior;}
  const next=prepareFlowSource(layer.flowData,{...layer,valueDomain:layer.valueDomain&&layer.valueDomain[0]<layer.valueDomain[1]?layer.valueDomain:undefined,pointLayers:sources},availabilityFlags.get(layer),colorStates.get(layer));
  const changed=layer.routes.some((route,i)=>route.coordinates.some((coordinate,j)=>coordinate[0]!==next.routes[i]!.coordinates[j]![0]||coordinate[1]!==next.routes[i]!.coordinates[j]![1]));
  let result=layer;if(changed){result=freeze({...next,flowData:layer.flowData});owned.add(result);shareSourceMetadata(layer,result);flowSources.set(result,sourceReferences(sources));}
  cached.push({sources:sourceReferences(sources),layer:new WeakRef(result)});if(cached.length>4)cached.shift();reboundCache.set(layer,cached);return result;
});}
