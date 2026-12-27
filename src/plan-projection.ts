import {recommendMapView} from './catalog.js';
import {createProjection} from './projection.js';
import type {Geometry,Position,PreparedMap,Projection,ProjectionInput} from './types.js';

const recommendations=new WeakMap<PreparedMap,Projection>();

/** Use the source extent when auto is selected. Preserve the standard world projection otherwise. */
export function resolveMapProjection(map:PreparedMap,input?:ProjectionInput):Projection {
  const fallback=map.coordinateSpace==='planar'?'planar':'equalEarth';
  if(input!=='auto'||map.coordinateSpace==='planar')return createProjection(input==='auto'?fallback:input??fallback);
  const cached=recommendations.get(map);
  if(cached)return cached;
  let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity,wrappedMin=Infinity,wrappedMax=-Infinity;
  const visit=([longitude,latitude]:Position)=>{
    west=Math.min(west,longitude);east=Math.max(east,longitude);
    south=Math.min(south,latitude);north=Math.max(north,latitude);
    const wrapped=longitude<0?longitude+360:longitude;
    wrappedMin=Math.min(wrappedMin,wrapped);wrappedMax=Math.max(wrappedMax,wrapped);
  };
  function visitGeometry(geometry:Geometry){
    switch(geometry.type){
      case 'Point':visit(geometry.coordinates);break;
      case 'MultiPoint':
      case 'LineString':geometry.coordinates.forEach(visit);break;
      case 'Polygon':
      case 'MultiLineString':geometry.coordinates.forEach(ring=>ring.forEach(visit));break;
      case 'MultiPolygon':geometry.coordinates.forEach(polygon=>polygon.forEach(ring=>ring.forEach(visit)));break;
      case 'GeometryCollection':geometry.geometries.forEach(visitGeometry);break;
    }
  }
  for(const feature of map.features)if(feature.geometry)visitGeometry(feature.geometry);
  // Densification near Greenwich must not flip an almost complete world
  // by 180 degrees. A narrow wrapped extent still denotes a dateline region.
  if(Math.min(east-west,wrappedMax-wrappedMin)>=350){
    west=-180;east=180;
  }else if(wrappedMax-wrappedMin<east-west){
    west=wrappedMin>180?wrappedMin-360:wrappedMin;
    east=wrappedMax>180?wrappedMax-360:wrappedMax;
  }
  const result=recommendMapView([west,south,east,north]);
  const model=createProjection(result.status==='ok'?result.value.projection:fallback);
  recommendations.set(map,model);
  return model;
}
