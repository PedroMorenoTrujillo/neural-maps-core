import type {AreaLayerOptions,CoordinateSpace,Geometry,JsonValue,MapDatum,MapFeature,MapResult,PreparedAreaLayer,PreparedMap,SourceMetadata} from './types.js';
import {deriveMap,isPreparedMap,prepareMap} from './prepare.js';
import {prepareAreaLayer} from './areas.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export interface MapSeriesRecord {
  readonly id:string|number;readonly name?:string;readonly geometry?:Geometry|null;
  readonly properties?:Readonly<Record<string,JsonValue>>;readonly value?:number|null;
}
export interface MapSeriesOptions extends Omit<AreaLayerOptions,'data'> {
  /** Required for a fully inline source; otherwise defaults to the shared map metadata. */
  readonly source?:SourceMetadata;readonly map?:PreparedMap;readonly coordinateSpace?:CoordinateSpace;
  readonly maxRows?:number;readonly maxVertices?:number;readonly maxFeatures?:number;
}
export interface PreparedMapSeriesRecord {
  readonly sourceIndex:number;readonly id:string;readonly name:string|undefined;
  readonly geometry:Geometry|null|undefined;readonly properties:Readonly<Record<string,JsonValue>>;
  readonly value:number|null|undefined;readonly availability:'value'|'null'|'absent';readonly kind:'inline'|'reference';
}
export interface PreparedMapSeries {
  readonly schema:'neural-map-series/1';readonly layer:PreparedAreaLayer;readonly map:PreparedMap;
  readonly sharedMap:PreparedMap|undefined;readonly records:readonly PreparedMapSeriesRecord[];
  readonly inlineIds:readonly string[];readonly unmatchedIds:readonly string[];
}
const bounded=(raw:unknown,fallback:number,max:number,path:string):number=>{const n=raw===undefined?fallback:finite(raw,path);if(!Number.isInteger(n)||n<1||n>max)fail('INVALID_SERIES_BUDGET','Series budgets must be bounded positive integers.',path);return n;};
/**
 * Prepare area measurements with explicit inline geometries or one shared source.
 *
 * const initial = prepareMapSeries([
 *   {id:'district-a',geometry:authoredPolygon,value:0},
 *   {id:'district-b',geometry:anotherPolygon,value:null}
 * ], {id:'measurements',source});
 * // Reuse prepared source geometry without preparing or copying it again:
 * const next = prepareMapSeries([{id:'district-a',value:12}], {
 *   id:'measurements',map:initial.value.map
 * });
 * // Render with areaLayers:[next.value.layer]. Original row metadata is retained
 * // in next.value.records; shared source names/properties remain authoritative.
 *
 * A geometry supplied for an existing shared ID is rejected, including null or
 * identical coordinates. An unknown ID without geometry is retained and reported;
 * it never generates a feature. Source coordinate space is always explicit.
 */
export function prepareMapSeries(input:readonly MapSeriesRecord[],options:MapSeriesOptions):MapResult<PreparedMapSeries>{return attempt(()=>{
  const o=record(options,'options'),allowed=new Set(['id','name','source','map','coordinateSpace','maxRows','maxVertices','maxFeatures','colorScale','colors','style','affectsMapView']);for(const name of Object.keys(o))if(!allowed.has(name))fail('UNKNOWN_SERIES_OPTION','Unknown map series option.','options.'+name);
  const layerId=text(o.id,'options.id'),layerName=o.name===undefined?undefined:text(o.name,'options.name');
  const maxRows=bounded(o.maxRows,1_000_000,2_000_000,'options.maxRows'),maxVertices=bounded(o.maxVertices,2_000_000,5_000_000,'options.maxVertices'),maxFeatures=bounded(o.maxFeatures,100_000,100_000,'options.maxFeatures');
  const shared=o.map===undefined?undefined:o.map;if(shared!==undefined&&!isPreparedMap(shared))fail('UNPREPARED_MAP','Use a prepared map as a shared source.','options.map');
  const coordinateSpace=o.coordinateSpace??shared?.coordinateSpace??'geographic';if(coordinateSpace!=='geographic'&&coordinateSpace!=='planar')fail('INVALID_COORDINATE_SPACE','coordinateSpace must be geographic or planar.','options.coordinateSpace');if(shared&&shared.coordinateSpace!==coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','Shared source and inline series coordinate spaces must match.','options.coordinateSpace');
  if(shared&&(shared.features.length>maxFeatures||shared.vertexCount>maxVertices))fail('SERIES_SOURCE_BUDGET','The shared source exceeds the configured series budget.','options.map');
  const source=o.source??shared?.source;if(source===undefined)fail('SOURCE_REQUIRED','Inline geometry requires explicit source metadata.','options.source');
  const sourceIds=new Set(shared?.features.map(feature=>feature.id)??[]),seen=new Set<string>(),inlineIds:string[]=[];let propertiesCount=0;
  function copy(value:unknown,path:string,depth=0,config=false):JsonValue|undefined {
    if(++propertiesCount>2_000_000||depth>16)fail('SERIES_PROPERTY_BUDGET','Series metadata exceeds its depth or item budget.',path);
    if(value===undefined&&config)return undefined;if(value===null||typeof value==='string'||typeof value==='boolean')return value;if(typeof value==='number')return finite(value,path);
    if(Array.isArray(value))return array(value,path,2_000_000).map((child,i)=>{const result=copy(child,path+'['+i+']',depth+1,config);if(result===undefined)fail('INVALID_SERIES_METADATA','Undefined array metadata is unsupported.',path);return result;});
    const values=record(value,path),out:Record<string,JsonValue>=Object.create(null);for(const [name,child] of Object.entries(values)){const result=copy(child,path+'.'+name,depth+1,config);if(result!==undefined)out[name]=result;}return out;
  }
  const inlineFeatures:Array<{type:'Feature';id:string;properties:Readonly<Record<string,JsonValue>>;geometry:unknown}>=[];
  const rawRows=array(input,'records',maxRows),records:PreparedMapSeriesRecord[]=rawRows.map((raw,i)=>{
    const row=record(raw,'records['+i+']');for(const name of Object.keys(row))if(!['id','name','geometry','properties','value'].includes(name))fail('UNKNOWN_SERIES_FIELD','Unknown inline series field.','records['+i+'].'+name);
    const id=typeof row.id==='number'?String(finite(row.id,'records['+i+'].id')):text(row.id,'records['+i+'].id');if(seen.has(id))fail('DUPLICATE_DATA_ID','Series record IDs must be unique.','records['+i+'].id');seen.add(id);
    const name=row.name===undefined?undefined:text(row.name,'records['+i+'].name'),value=row.value===undefined||row.value===null?row.value:finite(row.value,'records['+i+'].value'),properties=copy(row.properties===undefined?{}:record(row.properties,'records['+i+'].properties'),'records['+i+'].properties') as Readonly<Record<string,JsonValue>>,kind=row.geometry===undefined?'reference' as const:'inline' as const;
    if(kind==='inline'){
      if(sourceIds.has(id))fail('INLINE_GEOMETRY_CONFLICT','Inline geometry cannot replace an existing shared source ID.','records['+i+'].geometry');
      if((shared?.features.length??0)+inlineFeatures.length>=maxFeatures)fail('FEATURE_LIMIT','Combined source exceeds its feature budget.','records');inlineIds.push(id);inlineFeatures.push({type:'Feature',id,properties:{...properties,...(name===undefined?{}:{name})},geometry:row.geometry});
    }
    return {sourceIndex:i,id,name,geometry:undefined,properties,value,availability:value===undefined?'absent':value===null?'null':'value',kind};
  });
  const preparedInline=prepareMap({type:'FeatureCollection',features:inlineFeatures},{source:source as SourceMetadata,coordinateSpace,maxVertices:Math.max(1,maxVertices-(shared?.vertexCount??0)),maxFeatures});if(preparedInline.status==='invalid')fail(preparedInline.diagnostic.code,preparedInline.diagnostic.message,preparedInline.diagnostic.path);
  if(preparedInline.value.vertexCount+(shared?.vertexCount??0)>maxVertices)fail('VERTEX_LIMIT','Combined map exceeds its vertex budget.','records');
  const inlineById=new Map(preparedInline.value.features.map(feature=>[feature.id,feature]));for(const row of records)if(row.kind==='inline')(row as {geometry:Geometry|null|undefined}).geometry=inlineById.get(row.id)!.geometry;
  const sameSource=shared&&Object.keys(preparedInline.value.source).every(name=>preparedInline.value.source[name as keyof SourceMetadata]===shared.source[name as keyof SourceMetadata]);
  const map=shared&&inlineFeatures.length===0&&sameSource?shared:shared?deriveMap(preparedInline.value,Object.freeze([...shared.features,...preparedInline.value.features]) as readonly MapFeature[]):preparedInline.value;
  const known=new Set(map.features.map(feature=>feature.id)),unmatchedIds=records.filter(row=>!known.has(row.id)).map(row=>row.id),data:MapDatum[]=records.filter(row=>row.availability!=='absent').map(row=>({featureId:row.id,value:row.value!}));
  const layerOptions:AreaLayerOptions={id:layerId,name:layerName,data,...(o.colorScale===undefined?{}:{colorScale:copy(o.colorScale,'options.colorScale',0,true) as AreaLayerOptions['colorScale']}),...(o.colors===undefined?{}:{colors:copy(o.colors,'options.colors',0,true) as AreaLayerOptions['colors']}),...(o.style===undefined?{}:{style:copy(o.style,'options.style',0,true) as AreaLayerOptions['style']}),...(o.affectsMapView===undefined?{}:{affectsMapView:o.affectsMapView as boolean})};
  const preparedLayer=prepareAreaLayer(map,layerOptions);if(preparedLayer.status==='invalid')fail(preparedLayer.diagnostic.code,preparedLayer.diagnostic.message,preparedLayer.diagnostic.path);
  return freeze({schema:'neural-map-series/1' as const,layer:preparedLayer.value,map,sharedMap:shared,records,inlineIds,unmatchedIds});
});}
