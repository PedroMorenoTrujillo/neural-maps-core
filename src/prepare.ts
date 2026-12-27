import type {Geometry,Position,PreparedMap,PrepareMapOptions,MapFeature,MapResult,JsonValue} from './types.js';
import {array,record,finite,text,fail,attempt,freeze} from './validation.js';
import {decodeTopology} from './topology.js';
import {createPolygonValidator} from './polygon-validation.js';
import type {MapTopologyReport} from './polygon-validation.js';
import {markSourceBoundaries,inheritSourceBoundaries} from './source-boundaries.js';
const topologyReports=new WeakMap<PreparedMap,MapTopologyReport>();
const sourceViews=new WeakMap<PreparedMap,JsonValue>();
const ownedGeometry=new WeakMap<MapFeature,Geometry>();
/** Internal read-only view for geometry algorithms that do not call user code. */
export function readOwnedSourceGeometry(feature:MapFeature):Geometry|null{
  return ownedGeometry.get(feature)??feature.geometry;
}
const ordinaryPolygons=new WeakSet<readonly (readonly Position[])[]>();
// Validate polygons against owned dense arrays before publishing the frozen snapshot.
function sealSequence(sequence:readonly unknown[],depth:number):void{
  if(Object.isFrozen(sequence))return;
  if(depth>0)for(let i=0;i<sequence.length;i++)sealSequence(sequence[i] as readonly unknown[],depth-1);
  Object.freeze(sequence);
}
function sealGeometry(geometry:Geometry|null):void{
  if(!geometry||Object.isFrozen(geometry))return;
  switch(geometry.type){
    case 'Point':sealSequence(geometry.coordinates,0);break;
    case 'MultiPoint':
    case 'LineString':sealSequence(geometry.coordinates,1);break;
    case 'MultiLineString':
    case 'Polygon':sealSequence(geometry.coordinates,2);break;
    case 'MultiPolygon':sealSequence(geometry.coordinates,3);break;
    case 'GeometryCollection':
      for(const child of geometry.geometries)sealGeometry(child);
      Object.freeze(geometry.geometries);
      break;
  }
  Object.freeze(geometry);
}
function ownTopologyFeature(id:string,name:string,properties:MapFeature['properties'],shape:Geometry):MapFeature{
  // Seal the validated snapshot before exposing its shared coordinates.
  const feature:MapFeature=Object.freeze({
    id,name,properties:freeze(properties),
    get geometry(){sealGeometry(shape);return shape;}
  });
  ownedGeometry.set(feature,shape);
  return feature;
}
/** Owned geographic polygons whose source validation found no winding rings. */
export const isOrdinarySourcePolygon=(rings:readonly (readonly Position[])[]):boolean=>ordinaryPolygons.has(rings);
/** Report of bounded checks on the original source; derived subsets retain source scope. */
export const getMapTopologyReport=(map:PreparedMap):MapTopologyReport|undefined=>topologyReports.get(map);
/** Internal immutable snapshot of an explicit source view recommendation. */
export const getSourceViewMetadata=(map:PreparedMap):JsonValue|undefined=>sourceViews.get(map);
/** Internal CRS reader. These are identifiers, never URLs to fetch or projection programs to execute. */
export function sourceCrsName(value:unknown,path='input.crs'):string|undefined{
  if(value===undefined||value===null)return undefined;if(typeof value==='string')return text(value,path);const crs=record(value,path),properties=record(crs.properties,path+'.properties');
  if(crs.type==='name')return text(properties.name,path+'.properties.name');
  if(crs.type==='EPSG'){const code=properties.code;if((typeof code!=='string'&&typeof code!=='number')||!/^\d+$/.test(String(code)))fail('INVALID_SOURCE_CRS','Expected an EPSG code.',path+'.properties.code');return 'EPSG:'+String(code);}
  return fail('UNSUPPORTED_SOURCE_CRS','Linked or unknown source CRS definitions require an explicit source transform.',path);
}
export function isWgs84SourceCrs(name:string):boolean{
  const value=name.trim().toLowerCase();return ['epsg:4326','crs84','ogc:crs84','wgs84','urn:ogc:def:crs:ogc:1.3:crs84','urn:ogc:def:crs:ogc::crs84'].includes(value)||/^urn:(?:x-)?ogc:def:crs:epsg:[0-9.]*:4326$/.test(value)||/^https?:\/\/www\.opengis\.net\/def\/crs\/(?:epsg\/0\/4326|ogc\/1\.3\/crs84)\/?$/.test(value)||/^https?:\/\/www\.opengis\.net\/gml\/srs\/epsg\.xml#4326$/.test(value);
}
function assertGeographicSourceMetadata(value:Record<string,unknown>,path:string):void{
  const declared=sourceCrsName(value.crs,path+'.crs');if(declared!==undefined&&!isWgs84SourceCrs(declared))fail('SOURCE_CRS_REQUIRES_TRANSFORM','Geographic maps require WGS84 longitude/latitude. Normalize other declared CRS values explicitly before preparing the map.',path+'.crs');
  if(value['hc-transform']!==undefined&&value['hc-transform']!==null&&Object.keys(record(value['hc-transform'],path+'.hc-transform')).length)fail('LEGACY_TRANSFORM_REQUIRES_ADAPTER','Legacy projected coordinates require an explicit source transform; they are not interpreted as degrees.',path+'.hc-transform');
}
const ownedMaps=new WeakSet<object>();
export const isPreparedMap=(value:unknown):value is PreparedMap=>!!value&&typeof value==='object'&&ownedMaps.has(value);
/** Private normalization snapshots intentionally have no map schema, coordinate space or ownership brand. */
export type TransformSourceSnapshot=Readonly<Omit<PreparedMap,'schema'|'coordinateSpace'>>;
function readMapSource(input:unknown,options:PrepareMapOptions,mode:'prepared'|'wgs84',coordinateBudget?:number):MapResult<PreparedMap>;
function readMapSource(input:unknown,options:PrepareMapOptions,mode:'transform'):MapResult<TransformSourceSnapshot>;
function readMapSource(input:unknown,options:PrepareMapOptions,mode:'prepared'|'wgs84'|'transform',coordinateBudget?:number):MapResult<PreparedMap|TransformSourceSnapshot>{return attempt(()=>{
  const root=record(input,'input'),config=record(options,'options'),source=record(config.source,'options.source');
  const metadata={title:text(source.title,'source.title'),url:text(source.url,'source.url'),license:text(source.license,'source.license'),version:text(source.version,'source.version'),attribution:text(source.attribution,'source.attribution')};
  const coordinateSpace=mode==='transform'?'planar':mode==='wgs84'?'geographic':config.coordinateSpace??'geographic';if(coordinateSpace!=='geographic'&&coordinateSpace!=='planar')fail('INVALID_COORDINATE_SPACE','coordinateSpace must be geographic or planar.','options.coordinateSpace');
  if(coordinateSpace==='geographic'&&mode==='prepared')assertGeographicSourceMetadata(root,'input');
  const maxVertices=config.maxVertices===undefined?2_000_000:finite(config.maxVertices,'options.maxVertices');
  const maxFeatures=config.maxFeatures===undefined?100_000:finite(config.maxFeatures,'options.maxFeatures');
  if(!Number.isInteger(maxVertices)||maxVertices<1||maxVertices>5_000_000||!Number.isInteger(maxFeatures)||maxFeatures<1||maxFeatures>100_000)fail('INVALID_BUDGET','Configured budgets must be positive bounded integers.','options');
  const idProperty=config.idProperty===undefined?undefined:text(config.idProperty,'options.idProperty');
  const nameProperty=config.nameProperty===undefined?'name':text(config.nameProperty,'options.nameProperty');
  const format:'topojson'|'geojson'=root.type==='Topology'?'topojson':'geojson';
  const topologyScale=format==='topojson'&&root.transform!==undefined?array(record(root.transform,'input.transform').scale,'input.transform.scale',2).map((value,i)=>Math.abs(finite(value,'input.transform.scale['+i+']'))):undefined;
  const validatePolygon=mode==='transform'?undefined:createPolygonValidator(coordinateSpace,topologyScale?.length===2&&topologyScale.every(value=>value>0)?{quantization:topologyScale as unknown as Position}:{});
  let vertices=0,propertyCount=0;
  function property(value:unknown,path:string,depth=0):JsonValue {
    if(++propertyCount>2_000_000||depth>16)fail('PROPERTY_BUDGET','Feature properties exceed their nesting or size budget.',path);
    if(value===null||typeof value==='boolean'||typeof value==='string')return value;
    if(typeof value==='number')return finite(value,path);
    if(Array.isArray(value))return array(value,path).map((v,i)=>property(v,path+'['+i+']',depth+1));
    const values=record(value,path),out:Record<string,JsonValue>=Object.create(null);for(const [key,v] of Object.entries(values))out[key]=property(v,path+'.'+key,depth+1);return out;
  }
  function positionPath(path:string,index:number|undefined):string{return index===undefined?path:path+'['+index+']';}
  function position(v:unknown,path:string,index?:number):Position{
    // The topology decoder owns these dense pairs. Transforms can still overflow.
    const p=format==='topojson'?v as Position:array(v,positionPath(path,index),3);
    if(p.length<2)fail('INVALID_POSITION','A position requires longitude and latitude.',positionPath(path,index));
    const x=p[0],y=p[1];
    if(typeof x!=='number'||!Number.isFinite(x))fail('INVALID_NUMBER','Expected a finite number.',positionPath(path,index)+'[0]');
    if(typeof y!=='number'||!Number.isFinite(y))fail('INVALID_NUMBER','Expected a finite number.',positionPath(path,index)+'[1]');
    if(coordinateSpace==='geographic'&&(x< -180||x>180||y< -90||y>90))fail('COORDINATE_RANGE','Expected geographic coordinates in degrees (WGS84).',positionPath(path,index));
    if(coordinateSpace==='planar'&&(Math.abs(x)>1e12||Math.abs(y)>1e12))fail('PLANAR_COORDINATE_RANGE','Planar coordinates must be within ±1e12 source units.',positionPath(path,index));
    if(++vertices>maxVertices)fail('VERTEX_LIMIT','Map exceeds its vertex budget.',positionPath(path,index));
    if(coordinateBudget!==undefined&&vertices>coordinateBudget)fail('SOURCE_TRANSFORM_BUDGET','Source identity normalization exceeded its coordinate budget.',positionPath(path,index));
    return format==='topojson'?p as Position:[x,y] as const;
  }
  // The decoder creates dense numeric pairs. Keep exact per-position errors on
  // the slow path, while checking ordinary lines with one counter update.
  function countDecodedLine(points:Position[],path:string):void{
    if(points.length<=maxVertices-vertices && (coordinateBudget===undefined||points.length<=coordinateBudget-vertices)){
      const limitX=coordinateSpace==='geographic'?180:1e12,limitY=coordinateSpace==='geographic'?90:1e12;
      for(let index=0;index<points.length;index++){
        const point=points[index]!;
        if(!(Math.abs(point[0])<=limitX && Math.abs(point[1])<=limitY)){
          position(point,path,index);
        }
      }
      vertices+=points.length;
    }else{
      for(let index=0;index<points.length;index++)position(points[index],path,index);
    }
  }
  function line(v:unknown,path:string,ring=false):readonly Position[]{
    if(Array.isArray(v)&&v.length>maxVertices)fail('VERTEX_LIMIT','Map exceeds its vertex budget.',path);
    const a=format==='topojson'?v as Position[]:array(v,path,maxVertices);
    if(a.length<(ring?4:2))fail('INVALID_LINE','Insufficient coordinates for this geometry.',path);
    let out:Position[];
    if(format==='topojson'){
      // The decoder owns the stitched array, so validate its members in place.
      out=a as Position[];
      countDecodedLine(out,path);
    }else{
      out=a.map((point,index)=>position(point,path,index));
    }
    if(ring){const a=out[0]!,b=out.at(-1)!;if(a[0]!==b[0]||a[1]!==b[1])fail('UNCLOSED_RING','Polygon rings must be explicitly closed in source data.',path);}
    return out;
  }
  function polygon(v:unknown,path:string,featureId:string){
    const rings=array(v,path,maxVertices);
    if(!rings.length)fail('EMPTY_POLYGON','A polygon requires an exterior ring.',path);
    const output=rings.map((r,i)=>line(r,path+'['+i+']',true));
    if(validatePolygon?.(output,path,featureId)&&coordinateSpace==='geographic')ordinaryPolygons.add(output);
    return output;
  }
  function geometry(v:unknown,path:string,depth=0,featureId=''):Geometry|null{if(v===null)return null;if(depth>16)fail('GEOMETRY_DEPTH','Geometry collection exceeds its nesting budget.',path);const g=record(v,path);if(coordinateSpace==='geographic'&&mode==='prepared')assertGeographicSourceMetadata(g,path);switch(g.type){
    case 'Point':return {type:g.type,coordinates:position(g.coordinates,path+'.coordinates')};
    case 'MultiPoint':return {type:g.type,coordinates:array(g.coordinates,path+'.coordinates').map((p,i)=>position(p,path+'.coordinates',i))};
    case 'LineString':return {type:g.type,coordinates:line(g.coordinates,path+'.coordinates')};
    case 'MultiLineString':return {type:g.type,coordinates:array(g.coordinates,path+'.coordinates').map((p,i)=>line(p,path+'.coordinates['+i+']'))};
    case 'Polygon':return {type:g.type,coordinates:polygon(g.coordinates,path+'.coordinates',featureId)};
    case 'MultiPolygon':return {type:g.type,coordinates:array(g.coordinates,path+'.coordinates').map((p,i)=>polygon(p,path+'.coordinates['+i+']',featureId))};
    case 'GeometryCollection':return {type:g.type,geometries:array(g.geometries,path+'.geometries',maxFeatures).map((x,i)=>{const out=geometry(x,path+'.geometries['+i+']',depth+1,featureId);if(out===null)fail('NULL_COLLECTION_MEMBER','Null collection members are not supported.',path);return out;})};
    default:return fail('UNSUPPORTED_GEOMETRY','Unsupported GeoJSON geometry type.',path+'.type');
  }}
  const rows=format==='topojson'?decodeTopology(root,config.objectName===undefined?undefined:text(config.objectName,'options.objectName'),maxVertices*3):root.type==='FeatureCollection'?array(root.features,'input.features',maxFeatures):root.type==='Feature'?[root]:fail('UNSUPPORTED_FORMAT','Expected GeoJSON Feature/FeatureCollection or a TopoJSON Topology.','input.type');
  if(rows.length>maxFeatures)fail('FEATURE_LIMIT','Map exceeds its feature budget.','input');
  const ids=new Set<string>();
  const features:MapFeature[]=rows.map((item,i)=>{const path='input.features['+i+']',f=record(item,path);if(f.type!=='Feature')fail('INVALID_FEATURE','Expected a GeoJSON feature.',path);if(coordinateSpace==='geographic'&&mode==='prepared')assertGeographicSourceMetadata(f,path);const props=f.properties===null||f.properties===undefined?{}:record(f.properties,path+'.properties');const rawId=idProperty?props[idProperty]:f.id;
    if((typeof rawId!=='string'&&typeof rawId!=='number')||String(rawId).length===0||String(rawId).length>2048||typeof rawId==='number'&&!Number.isFinite(rawId))fail('FEATURE_ID_REQUIRED','Every feature requires a source ID. Configure idProperty when necessary.',path+'.id');
    const id=String(rawId);if(ids.has(id))fail('DUPLICATE_FEATURE_ID','Feature IDs must be unique: '+id,path+'.id');ids.add(id);
    const name=typeof props[nameProperty]==='string'&&props[nameProperty]?String(props[nameProperty]):id;
    const properties=property(props,path+'.properties') as Readonly<Record<string,JsonValue>>;
    const shape=geometry(f.geometry,path+'.geometry',0,id);
    if(shape&&format==='topojson'&&mode==='prepared')return ownTopologyFeature(id,name,properties,shape);
    sealGeometry(shape);
    return {id,name,properties,geometry:shape};
  });
  if(mode==='transform')return freeze({features,source:metadata,vertexCount:vertices,format});
  const result:PreparedMap=freeze({schema:'neural-map-data/1' as const,coordinateSpace,features,source:metadata,vertexCount:vertices,format:coordinateSpace==='planar'?'planar' as const:format});
  const viewKey='hc-recommended-mapview';
  const objects=format==='topojson'?record(root.objects,'input.objects'):undefined;
  const selected=objects?String(config.objectName??Object.keys(objects)[0]):undefined;
  const object=selected===undefined?undefined:record(objects![selected],'input.objects.'+selected);
  const objectView=object?.[viewKey];
  const sourceView=objectView??root[viewKey];
  if(sourceView!==undefined&&sourceView!==null){
    const path=objectView==null?'input.'+viewKey:'input.objects.'+selected+'.'+viewKey;
    sourceViews.set(result,freeze(property(sourceView,path)));
  }
  ownedMaps.add(result);topologyReports.set(result,validatePolygon!.getReport());markSourceBoundaries(result,validatePolygon!.getBoundaryFeatureIds());return result;
});}
export function prepareMap(input:unknown,options:PrepareMapOptions):MapResult<PreparedMap>{return readMapSource(input,options,'prepared');}
/** @internal Explicit identity adapter: CRS metadata is overridden, geographic bounds/topology are not. */
export function prepareWgs84Source(input:unknown,options:PrepareMapOptions,coordinateBudget?:number):MapResult<PreparedMap>{return readMapSource(input,options,'wgs84',coordinateBudget);}
/** @internal Structural-only conversion input. It cannot be planned, branded or returned as a prepared map. */
export function readSourceForTransform(input:unknown,options:Omit<PrepareMapOptions,'coordinateSpace'>):MapResult<TransformSourceSnapshot>{return readMapSource(input,options,'transform');}

/** Internal source view: share immutable coordinates/properties, retain original identities. */
export function deriveMap(source:PreparedMap,features:readonly MapFeature[]):PreparedMap{
  if(!isPreparedMap(source))fail('UNPREPARED_MAP','Expected an owned source.','source');
  let vertexCount=0;function count(g:Geometry|null){if(!g)return;if(g.type==='GeometryCollection'){for(const child of g.geometries)count(child);return;}if(g.type==='Point'){vertexCount++;return;}const coordinates=g.coordinates;function visit(value:unknown){if(Array.isArray(value)&&typeof value[0]==='number'){vertexCount++;return;}for(const child of value as readonly unknown[])visit(child);}visit(coordinates);}
  for(const feature of features)count(feature.geometry);
  const result=freeze({schema:'neural-map-data/1' as const,coordinateSpace:source.coordinateSpace,features,source:source.source,vertexCount,format:source.format});ownedMaps.add(result);const report=topologyReports.get(source);if(report)topologyReports.set(result,report);inheritSourceBoundaries(source,result);return result;
}
