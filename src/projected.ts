import type {Bounds,Geometry,Position,PreparedMap,ProjectedPolygon,ProjectionInput,Projection,XY,MapRegion} from './types.js';
import {fail,freeze} from './validation.js';
import {createProjection,projectionOperations} from './projection.js';
import {boundsOf,insideRing,interiorAnchor,mergeBounds,pathOf,pathOfPolygons,splitLine,splitPolygon,splitWorldBand,transformArcs} from './geometry.js';
import {clipLatitudeLine,clipLatitudePolygon} from './latitude-clip.js';
import {clipSphericalPolygon,clipSphericalLine,clipSphericalWorldBand} from './spherical.js';
import {polarPolygonView,classifySphericalPolygon} from './polar-polygon.js';
import {defineSourceBoundary,requiresSourceBoundary,sourceBoundaryLines} from './source-boundaries.js';
import {geographicRingView} from './geo-rings.js';
import {authoredWorldBand,worldBandParallel} from './world-band.js';
import {mapCachePolicy,touchMapCache,trimMapCache} from './cache-policy.js';
import {getMapTopologyReport,isOrdinarySourcePolygon,readOwnedSourceGeometry} from './prepare.js';
import {isUnclippedSourceRing} from './polygon-validation.js';
import {hasGeographicTilt,rotateGeographicPath,rotateGeographicPolygon} from './geographic-rotation.js';
type SourceRings=readonly (readonly Position[])[];
interface BaseGeometry {polygons:SourceRings[];lines:Position[][];points:Position[];}
export interface ProjectedGeometry {readonly items:readonly {readonly polygons:readonly ProjectedPolygon[];readonly lines:readonly (readonly XY[])[];readonly points:readonly XY[];readonly boundaryLines?:readonly (readonly XY[])[]}[];readonly bounds:Bounds|undefined;}
const geographicCache=new WeakMap<PreparedMap,readonly BaseGeometry[]>();
const projectionCache=new WeakMap<PreparedMap,Map<string,ProjectedGeometry>>();
/** Internal hooks: cache metadata only; existing projected/layout objects are never mutated. */
export const inspectProjectionCaches=(data:PreparedMap)=>({projections:projectionCache.get(data)?.size??0,geographic:geographicCache.has(data)});
export function trimProjectionCaches(data:PreparedMap):void{const policy=mapCachePolicy(data);trimMapCache(projectionCache.get(data),policy.maxProjections);if(!policy.geographic)geographicCache.delete(data);}
export function releaseProjectionCaches(data:PreparedMap):void{projectionCache.delete(data);geographicCache.delete(data);}
const supportedSphericalSources=new WeakSet<PreparedMap>(),supportedHemisphereSources=new WeakSet<PreparedMap>(),supportedOrthographicSources=new WeakSet<PreparedMap>();
const sphericalClassifications=new WeakMap<SourceRings,ReturnType<typeof classifySphericalPolygon>>();
const ordinaryClassification=Object.freeze({kind:'ordinary',reason:undefined} as const);
function sourcePolygonClassification(rings:SourceRings){
  if(isOrdinarySourcePolygon(rings))return ordinaryClassification;
  let classification=sphericalClassifications.get(rings);
  if(!classification){classification=classifySphericalPolygon(rings);sphericalClassifications.set(rings,classification);}
  return classification;
}
function projectedPolygonRings(rings:SourceRings):SourceRings {
  return sourcePolygonClassification(rings).kind==='ordinary'?rings:polarPolygonView(rings);
}
/** Preparation retains unsupported spherical input; planning must never guess its opposite land. */
export function assertRenderableSphericalSource(data:PreparedMap,projection?:Projection):void{
 const hemisphere=projection?.clip==='hemisphere',orthographic=hemisphere&&projection.name==='orthographic';
 const supported=orthographic?supportedOrthographicSources:hemisphere?supportedHemisphereSources:supportedSphericalSources;
 if(data.coordinateSpace!=='geographic'||supported.has(data))return;
 // A successful source validation already classified ordinary and winding polygons.
 if(!hemisphere&&getMapTopologyReport(data)?.unsupportedSphericalPolygons===0)return;
 const check=(rings:readonly (readonly Position[])[],path:string)=>{
  const band=hemisphere?authoredWorldBand(rings[0]):undefined;
  if(band){
   if(!orthographic)fail('UNSUPPORTED_SPHERICAL_POLYGON','A literal full-longitude latitude band requires the Orthographic globe model.',path);
   if(rings.slice(1).some(ring=>ring.some(point=>point[1]<=band.south||point[1]>=band.north)))fail('UNSUPPORTED_SPHERICAL_POLYGON','A hole touching a full-longitude latitude boundary requires an explicit source polygon split.',path);
  }
  const classification=sourcePolygonClassification(rings);
  if(classification.kind==='unsupported')fail('UNSUPPORTED_SPHERICAL_POLYGON',classification.reason??'Unsupported winding source polygon.',path);
 };
 const walk=(geometry:Geometry|null,path:string):void=>{if(!geometry)return;switch(geometry.type){case'Polygon':check(geometry.coordinates,path+'.coordinates');break;case'MultiPolygon':geometry.coordinates.forEach((rings,index)=>check(rings,path+'.coordinates['+index+']'));break;case'GeometryCollection':geometry.geometries.forEach((child,index)=>walk(child,path+'.geometries['+index+']'));break;}};
 data.features.forEach((feature,index)=>walk(readOwnedSourceGeometry(feature),'input.features['+index+'].geometry'));
 // Generic preflight runs before user projection factories. Publish source-support
 // metadata only after the actual clipping model has also passed its checks.
 if(projection){supportedSphericalSources.add(data);supported.add(data);}
}
function collect(g:Geometry|null,out:BaseGeometry,longitude=0,split=true,geographic=true){
  if(!g)return;const shift=(p:Position):Position=>[p[0]-longitude,p[1]],point=(p:Position):Position=>{let x=p[0]-longitude;if(!split)return [x,p[1]];while(x>180)x-=360;while(x< -180)x+=360;return [x,p[1]];};
  const polygon=(input:readonly (readonly Position[])[])=>{
    if(split&&!longitude&&isUnclippedSourceRing(input)){out.polygons.push(input);return;}
    const band=geographic&&split?authoredWorldBand(input[0]):undefined;
    if(band){out.polygons.push(splitWorldBand(band.south,band.north,input.slice(1),longitude));return;}
    const rings=geographic?projectedPolygonRings(input):input;
    out.polygons.push(...(split?splitPolygon(longitude?rings.map(r=>r.map(shift)):rings):[rings.map(r=>r.map(shift))]));
  },line=(l:readonly Position[])=>out.lines.push(...(split?splitLine(longitude?l.map(point):l):[l.map(shift)]));
  switch(g.type){case 'Polygon':polygon(g.coordinates);break;case 'MultiPolygon':for(const p of g.coordinates)polygon(p);break;case 'LineString':line(g.coordinates);break;case 'MultiLineString':for(const l of g.coordinates)line(l);break;case 'Point':out.points.push(point(g.coordinates));break;case 'MultiPoint':for(const coordinate of g.coordinates)out.points.push(point(coordinate));break;case 'GeometryCollection':for(const c of g.geometries)collect(c,out,longitude,split,geographic);}
}
export function projectMapGeometry(data:PreparedMap,input:ProjectionInput):ProjectedGeometry{
  assertRenderableSphericalSource(data);const projection=createProjection(input),ops=projectionOperations(projection);if(projection.coordinateSpace!==data.coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','Source and projection coordinate spaces must match.','projection');assertRenderableSphericalSource(data,projection);const policy=mapCachePolicy(data);let cache=projectionCache.get(data);const old=touchMapCache(cache,projection.key);if(old)return old;
  const sourceGeometry=ops.builtin?readOwnedSourceGeometry:(feature:PreparedMap['features'][number])=>feature.geometry;
  let vertices=0;const budget=()=>{if(++vertices>8_000_000)fail('PROJECTED_VERTEX_LIMIT','Projection exceeds its vertex budget.','geometry');};
  const project=(p:Position):XY=>{budget();const point=ops.raw.forward(p),x=point[0],y=point[1];if(!Number.isFinite(x)||!Number.isFinite(y))fail('PROJECTION_NONFINITE','Projection returned a non-finite vertex.','geometry');return {x,y};};
  // Symmetric parallels fall back to bounded cylindrical Mercator.
  const lambertLimit=projection.name==='lambertConformalConic'&&!projection.bounds
    ?projection.options.latitudeLimit??89.999999:undefined;
  function projectPath(path:readonly Position[],closed:boolean):XY[] {
    const out:XY[]=[],first=path[0],last=path.at(-1);
    if(!first||!last)return out;
    const length=path.length+(closed&&(first[0]!==last[0]||first[1]!==last[1])?1:0);
    const densify=projection.coordinateSpace!=='planar',tilted=hasGeographicTilt(projection);
    // Refine chart-space chords under nonlinear raw projection, including the
    // virtual meridian closure. Compare local segment curvature, not full-map
    // scale (Lambert can become arbitrarily large towards its opposite pole).
    const append=(a:Position,b:Position,start:XY,end:XY,depth=0):void=>{
      const middle:Position=[(a[0]+b[0])/2,(a[1]+b[1])/2],sample=project(middle),chord=Math.hypot(end.x-start.x,end.y-start.y),error=Math.hypot(sample.x-(start.x+end.x)/2,sample.y-(start.y+end.y)/2);
      if(error<=Math.max(1e-9,chord*.0005)){out.push(end);return;}
      if(depth>=22)fail('UNSUPPORTED_ROTATED_GEOMETRY','This tilted projection exceeds the bounded projected tessellation precision.','geometry');
      append(a,middle,start,sample,depth+1);append(middle,b,sample,end,depth+1);
    };
    let previous:Position|undefined;
    const limit=projection.name==='mercator'?projection.options.latitudeLimit??85.0511287798066:lambertLimit;
    const emit=(p:Position)=>{const end=project(p);if(tilted&&previous){let a=previous,start=out.at(-1)!;
      if(limit!==undefined){const crossings=[-limit,limit].filter(lat=>lat>Math.min(a[1],p[1])&&lat<Math.max(a[1],p[1])).sort((x,y)=>p[1]>=a[1]?x-y:y-x);for(const lat of crossings){const mid:Position=[previous[0]+(p[0]-previous[0])*(lat-previous[1])/(p[1]-previous[1]),lat],point=project(mid);append(a,mid,start,point);a=mid;start=point;}}
      append(a,p,start,end);
    }else out.push(end);previous=p;};
    for(let i=0;i<length;i++){
      const end=i<path.length?path[i]!:first;
      if(i&&densify){
        const start=path[i-1]!;
        const distance=Math.max(Math.abs(end[0]-start[0]),Math.abs(end[1]-start[1]));
        if(distance>2){
          const steps=Math.min(90,Math.ceil(distance/2));
          // Reverse only the visit order. Adjacent rings sharing a source edge
          // evaluate each interpolated coordinate from the same endpoint.
          const reversed=start[0]>end[0]||(start[0]===end[0]&&start[1]>end[1]);
          const origin=reversed?end:start,target=reversed?start:end;
          const dx=target[0]-origin[0],dy=target[1]-origin[1];
          for(let step=1;step<steps;step++){
            const k=reversed?steps-step:step;
            emit([origin[0]+dx*k/steps,origin[1]+dy*k/steps]);
          }
        }
      }
      emit(end);
    }
    return out;
  }
  const clipped=lambertLimit===undefined?undefined:new Set<number>();
  const projectLines=(lines:readonly (readonly Position[])[])=>{
    const visible=lambertLimit===undefined?lines:lines.flatMap(line=>clipLatitudeLine(line,lambertLimit));
    return visible.map(line=>projectPath(line,false));
  };
  let items:ProjectedGeometry['items'];
  if(projection.clip==='hemisphere'){
    // A single polar coast already closes on the sphere. Its chart-only pole cuts
    // retrace virtual meridians there and can create false horizon junctions.
    const hemisphereRings=(rings:SourceRings)=>data.coordinateSpace==='geographic'&&rings.length!==1?projectedPolygonRings(rings):rings;
    const view=(p:Position)=>{budget();const v=ops.view3D(p);if(!v||v.length!==3||v.some(n=>!Number.isFinite(n))||Math.abs(Math.hypot(...v)-1)>1e-6)fail('INVALID_SPHERICAL_PROJECTION','Hemisphere clipping requires unit view vectors.','projection');return v;};
    items=data.features.map(f=>{const out:{polygons:ProjectedPolygon[];lines:(readonly XY[])[];points:XY[]}={polygons:[],lines:[],points:[]};
      function polygon(rings:readonly (readonly Position[])[]){
        const band=projection.name==='orthographic'?authoredWorldBand(rings[0]):undefined;
        if(band)out.polygons.push(...clipSphericalWorldBand(band,rings.slice(1),view));
        else out.polygons.push(...clipSphericalPolygon(hemisphereRings(rings),view));
      }
      function walk(g:Geometry|null){if(!g)return;switch(g.type){case 'Polygon':polygon(g.coordinates);break;case 'MultiPolygon':for(const p of g.coordinates)polygon(p);break;case 'LineString':out.lines.push(...clipSphericalLine(g.coordinates,view));break;case 'MultiLineString':for(const l of g.coordinates)out.lines.push(...clipSphericalLine(l,view));break;case 'Point':{const p=view(g.coordinates);if(p[2]>=-1e-13)out.points.push({x:p[0],y:p[1]});break;}case 'MultiPoint':for(const coordinate of g.coordinates){const p=view(coordinate);if(p[2]>=-1e-13)out.points.push({x:p[0],y:p[1]});}break;case 'GeometryCollection':for(const child of g.geometries)walk(child);}}
      walk(sourceGeometry(f));return out;
    });
  }else{
    const tilted=hasGeographicTilt(projection);
    const longitude=projection.options.rotation?.[0]??0;let geographic=tilted||longitude||projection.clip==='none'||!ops.builtin?undefined:geographicCache.get(data);
    if(!geographic){geographic=data.features.map(f=>{const out:BaseGeometry={polygons:[],lines:[],points:[]};if(!tilted)collect(sourceGeometry(f),out,longitude,projection.clip!=='none',data.coordinateSpace==='geographic');else{
      const polygon=(rings:SourceRings)=>{const rotated=rotateGeographicPolygon(rings,projection,budget),band=authoredWorldBand(rotated[0]);out.polygons.push(...(band?[splitWorldBand(band.south,band.north,rotated.slice(1),0)]:splitPolygon(rotated)));};
      const line=(coordinates:readonly Position[])=>out.lines.push(...splitLine(rotateGeographicPath(coordinates,projection,budget,'geometry')));
      const point=(coordinate:Position)=>out.points.push(ops.rotate(coordinate));
      const walk=(g:Geometry|null):void=>{if(!g)return;switch(g.type){case 'Polygon':polygon(g.coordinates);break;case 'MultiPolygon':g.coordinates.forEach(polygon);break;case 'LineString':line(g.coordinates);break;case 'MultiLineString':g.coordinates.forEach(line);break;case 'Point':point(g.coordinates);break;case 'MultiPoint':g.coordinates.forEach(point);break;case 'GeometryCollection':g.geometries.forEach(walk);break;}};walk(sourceGeometry(f));
    }return out;});if(ops.builtin&&policy.geographic&&!tilted&&!longitude&&projection.clip!=='none')geographicCache.set(data,geographic);}
    items=geographic.map((g,index)=>{
      const polygons=lambertLimit===undefined?g.polygons:g.polygons.flatMap(p=>{
        const parts=clipLatitudePolygon(p,lambertLimit);
        if(parts[0]!==p)clipped?.add(index);
        return parts;
      });
      return {polygons:polygons.map(p=>{
        const outer=projectPath(p[0]!,true),holes=p.slice(1).map(h=>projectPath(h,true));
        return {outer,holes,bounds:boundsOf(outer)!};
      }),lines:projectLines(g.lines),points:g.points.filter(p=>ops.raw.visible?.(p)??true).map(project)};
    });
  }
  for(let i=0;i<data.features.length;i++){const feature=data.features[i]!;if(!clipped?.has(i)&&!hasGeographicTilt(projection)&&!requiresSourceBoundary(data,feature.id))continue;defineSourceBoundary(items[i]!,()=>{
   const result:(readonly XY[])[]=[],longitude=projection.options.rotation?.[0]??0;
   const ring=(source:readonly Position[])=>{
    if(hasGeographicTilt(projection)){
      const parts=splitLine(rotateGeographicPath(source,projection,budget,'geometry'));
      for(const line of projectLines(parts))result.push(line);
    }else if(projection.clip==='hemisphere')result.push(...clipSphericalLine(source,p=>{budget();return ops.view3D(p);}));
    else{
     const shifted=(projection.clip==='none'?geographicRingView(source).points:source).map(p=>{let x=p[0]-longitude;if(projection.clip!=='none'){while(x>180)x-=360;while(x< -180)x+=360;}return [x,p[1]] as Position;}),parts=projection.clip==='none'?[shifted]:splitLine(shifted);
     for(const line of projectLines(parts))result.push(line);
    }};
   const polygon=(rings:readonly (readonly Position[])[])=>{
    const band=data.coordinateSpace==='geographic'?authoredWorldBand(rings[0]):undefined;
    if(!band){rings.forEach(ring);return;}
    for(const latitude of [band.south,band.north])if(Math.abs(latitude)<90)ring(worldBandParallel(latitude));
    rings.slice(1).forEach(ring);
   };
   const walk=(geometry:Geometry|null):void=>{if(!geometry)return;switch(geometry.type){case'Polygon':polygon(geometry.coordinates);break;case'MultiPolygon':for(const component of geometry.coordinates)polygon(component);break;case'GeometryCollection':for(const child of geometry.geometries)walk(child);break;}};walk(sourceGeometry(feature));return result;
  });}
  const extents:Bounds[]=[];
  for(const geometry of items){
    for(const polygon of geometry.polygons)extents.push(polygon.bounds);
    for(const line of geometry.lines){const bounds=boundsOf(line);if(bounds)extents.push(bounds);}
    const points=boundsOf(geometry.points);if(points)extents.push(points);
  }
  const bounds=mergeBounds(extents),result={items,bounds};if(policy.maxProjections){if(!cache){cache=new Map();projectionCache.set(data,cache);}cache.set(projection.key,result);trimMapCache(cache,policy.maxProjections);}return result;
}
/** Fit-space geometry shared by the base map and independent area layers. */
export function layoutGeometry(data:PreparedMap,input:ProjectionInput,t:Readonly<{scale:number;offsetX:number;offsetY:number}>,precision=3,base=projectMapGeometry(data,input)):readonly MapRegion[]{
  const {scale,offsetX,offsetY}=t,layoutTransform={scale,offsetX,offsetY};
  const transform=(p:XY):XY=>Object.freeze({x:p.x*scale+offsetX,y:p.y*scale+offsetY}),bounds=(b:Bounds):Bounds=>({left:b.left*scale+offsetX,right:b.right*scale+offsetX,top:b.top*scale+offsetY,bottom:b.bottom*scale+offsetY});
  // The transformed positions are already owned and frozen. Freeze each
  // sequence here so the final frame freeze does not walk those vertices twice.
  const transformSequence=(sequence:readonly XY[])=>Object.freeze(sequence.map(transform));
  return freeze(data.features.map((f,i)=>{
    const g=base.items[i]!,lines=freeze(g.lines.map(transformSequence)),points=transformSequence(g.points);
    const polygonBounds=g.polygons.map(p=>bounds(p.bounds));
    const pointBounds=boundsOf(points);
    const b=freeze(mergeBounds([...polygonBounds,...lines.map(boundsOf).filter((x):x is Bounds=>!!x),...(pointBounds?[pointBounds]:[])]));
    let polygons:readonly ProjectedPolygon[]|undefined;
    const layoutPolygons=()=>polygons??=freeze(g.polygons.map((p,index)=>({
      outer:transformSequence(p.outer),holes:p.holes.map(transformSequence),bounds:polygonBounds[index]!,
      ...(p.arcs?{arcs:transformArcs(p.arcs,layoutTransform)}:{})
    })));
    const path=g.polygons.some(p=>p.arcs?.length)
      ? pathOfPolygons(layoutPolygons(),precision)
      : pathOf(g.polygons.flatMap(p=>[p.outer,...p.holes]),true,precision,layoutTransform);
    let anchor:XY|undefined,anchorComputed=false;
    const region:MapRegion={
      id:f.id,name:f.name,properties:f.properties,
      get polygons(){return layoutPolygons();},lines,points,
      path,linePath:pathOf(lines,false,precision),
      value:null,availability:'absent',color:'#dce4ee',
      get anchor(){
        if(!anchorComputed){anchor=freeze(interiorAnchor(layoutPolygons())??points[0]);anchorComputed=true;}
        return anchor;
      },
      bounds:b
    };
    if('boundaryLines'in g)defineSourceBoundary(region,()=>sourceBoundaryLines(g).map(line=>line.map(transform)),precision,()=>pathOf(sourceBoundaryLines(g),false,precision,layoutTransform));
    return Object.freeze(region);
  }));
}

/** At or immediately beside the rotated seam, the nonlinear projected chart boundary may be
 * curved between tessellation vertices. Determine fill membership in the
 * original, linear source chart instead of nudging the pointer across a coast. */
export function rotatedSeamSource(projection:Projection,p:Position):Position|undefined{
 if(!hasGeographicTilt(projection))return;const source=projection.inverse(p);if(!source)return;const rotated=projectionOperations(projection).rotate(source);if(Math.abs(Math.abs(rotated[0])-180)<=.001)return source;
}
export function sourcePolygonAt(data:PreparedMap,source:Position,visible:(id:string,index:number)=>boolean):string|undefined{
 const geometry=projectMapGeometry(data,'equirectangular'),projection=createProjection('equirectangular'),p=projection.forward(source),points=[{x:p[0],y:p[1]}];
 if(Math.abs(Math.abs(p[0])-Math.PI)<1e-8)points.push({x:-p[0],y:p[1]});
 for(let i=geometry.items.length-1;i>=0;i--){const feature=data.features[i]!;if(visible(feature.id,i)&&geometry.items[i]!.polygons.some(polygon=>points.some(point=>{const b=polygon.bounds,epsilon=1e-10;return point.x>=b.left-epsilon&&point.x<=b.right+epsilon&&point.y>=b.top-epsilon&&point.y<=b.bottom+epsilon&&insideRing(polygon.outer,point)&&!polygon.holes.some(hole=>insideRing(hole,point));})))return feature.id;}
}
