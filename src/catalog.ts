import type {MapResult,SourceMetadata,CoordinateSpace,ProjectionOptions,GeographicBounds,InsetViewport,MapInsetOptions} from './types.js';
import {attempt,record,array,text,finite,freeze,fail} from './validation.js';
import {createProjection} from './projection.js';
import {readInsetGeoPolygon} from './insets.js';

/** [west,south,east,north] in degrees; planar sources use [minX,minY,maxX,maxY]. */
export type CatalogBounds=readonly [number,number,number,number];
export interface MapViewRecommendation {readonly projection:ProjectionOptions;readonly rule:string;readonly reason:string;}
export interface MapCatalogInset {
 readonly id:string;readonly name?:string;readonly featureIds?:readonly string[];
 readonly geoBounds?:GeographicBounds;readonly geoPolygon?:MapInsetOptions['geoPolygon'];
 readonly viewport:InsetViewport;readonly projection?:ProjectionOptions;
}
export interface MapCatalogEntry {
 readonly id:string;readonly title:string;readonly format:'geojson'|'topojson';readonly objectName?:string;readonly idProperty?:string;readonly nameProperty?:string;
 readonly source:SourceMetadata;readonly urls:readonly string[];readonly sha256:string;readonly bytes:number;
 readonly count:Readonly<{features:number;positions:number}>;readonly resolution:string;readonly coordinateSpace:CoordinateSpace;
 readonly bounds:CatalogBounds;readonly viewRecommendations:readonly MapViewRecommendation[];readonly insets:readonly MapCatalogInset[];readonly notes:readonly string[];
}
export type MapCatalogEntryInput=Omit<MapCatalogEntry,'viewRecommendations'|'insets'|'notes'>&Partial<Pick<MapCatalogEntry,'viewRecommendations'|'insets'|'notes'>>;
export interface MapCatalog {readonly schema:'neural-map-catalog/1';readonly entries:readonly MapCatalogEntry[];}
const entriesOwned=new WeakSet<object>(),catalogIndexes=new WeakMap<object,ReadonlyMap<string,MapCatalogEntry>>();
function integer(value:unknown,min:number,max:number,path:string):number {const n=finite(value,path);if(!Number.isInteger(n)||n<min||n>max)fail('INVALID_CATALOG_COUNT','Expected a bounded integer.',path);return n;}
function space(value:unknown):CoordinateSpace {if(value!=='geographic'&&value!=='planar')fail('INVALID_COORDINATE_SPACE','Coordinate space must be geographic or planar.','coordinateSpace');return value;}
function bounds(value:unknown,coordinateSpace:CoordinateSpace):CatalogBounds {
 const a=array(value,'bounds',4);if(a.length!==4)fail('INVALID_CATALOG_BOUNDS','Bounds require four coordinates.','bounds');const [w,s,e,n]=a.map((v,i)=>finite(v,'bounds['+i+']')) as [number,number,number,number];
 if(s>=n||coordinateSpace==='planar'&&(w>=e||Math.max(Math.abs(w),Math.abs(s),Math.abs(e),Math.abs(n))>1e12)||coordinateSpace==='geographic'&&(w< -180||w>180||e< -180||e>180||s< -90||n>90||w===e||w===180&&e===-180))fail('INVALID_CATALOG_BOUNDS','Bounds must describe a nonempty extent in their declared coordinate space.','bounds');return [w,s,e,n];
}
/** Transparent extent rules only; this does not infer administrative divisions or move source geometry. */
export function recommendMapView(extent:CatalogBounds,coordinateSpace:CoordinateSpace='geographic'):MapResult<MapViewRecommendation>{return attempt(()=>{
 const c=space(coordinateSpace),[w,s,e,n]=bounds(extent,c);
 if(c==='planar')return freeze({projection:{name:'planar'},rule:'planar-source',reason:'Preserve planar source units with the identity projection.'});
 const width=e>w?e-w:e+360-w,center=((w+width/2+180)%360)-180,mid=(s+n)/2;
 if(width>=160||n-s>=100||Math.abs(mid)>=75)return freeze({projection:{name:'equalEarth',centralMeridian:center},rule:'broad-or-polar',reason:'Extent spans at least 160° longitude or 100° latitude, or its midpoint is at least 75° from the equator; Equal Earth keeps the full extent with area-oriented world context.'});
 if(width<=90&&(s>=15||n<=-15))return freeze({projection:{name:'lambertConformalConic',centralMeridian:center,parallels:[s+(n-s)/6,n-(n-s)/6]},rule:'regional-midlatitude',reason:'Extent is at most 90° wide and lies entirely beyond 15° latitude in one hemisphere; Lambert conformal conic uses standard parallels at one-sixth and five-sixths of the latitude extent.'});
 return freeze({projection:{name:'mercator',centralMeridian:center},rule:'regional-equatorial',reason:'For other regional extents use Mercator with the longitude midpoint as central meridian. Mercator clips near the poles; choose another projection explicitly when that tradeoff is unsuitable.'});
});}
function url(value:unknown):string {const u=text(value,'urls');if(/[\u0000-\u0020\\]/.test(u)||u.startsWith('//')||/^[a-z][a-z0-9+.-]*:/i.test(u)&&!/^https:\/\/[^/?#@\s]+(?:[/?#]|$)/i.test(u)||/^https?:\/\/[^/?#]*@/i.test(u))fail('INVALID_CATALOG_URL','Catalog URLs require HTTPS or relative asset paths without credentials.','urls');return u;}
function inset(value:unknown,coordinateSpace:CoordinateSpace):MapCatalogInset {
 if(coordinateSpace==='planar')fail('INVALID_CATALOG_INSET','Planar inset views are not supported by the map engine.','insets');
 const o=record(value,'insets'),v=record(o.viewport,'insets.viewport'),viewport={x:finite(v.x,'viewport.x'),y:finite(v.y,'viewport.y'),width:finite(v.width,'viewport.width'),height:finite(v.height,'viewport.height'),units:v.units??'percent'};
 if(viewport.width<=0||viewport.height<=0||viewport.x<0||viewport.y<0||viewport.units!=='percent'&&viewport.units!=='pixels'||viewport.units==='percent'&&(viewport.x+viewport.width>100||viewport.y+viewport.height>100))fail('INVALID_CATALOG_INSET','Inset viewport must have positive dimensions within its declared space.','insets.viewport');
 const featureIds=o.featureIds===undefined?undefined:array(o.featureIds,'insets.featureIds',100000).map(v=>text(v,'insets.featureIds'));if(featureIds&&new Set(featureIds).size!==featureIds.length)fail('DUPLICATE_INSET_FEATURE','Inset source feature IDs must be unique.','insets.featureIds');
 let geoBounds:GeographicBounds|undefined;
 if(o.geoBounds!==undefined){if(coordinateSpace!=='geographic')fail('INVALID_CATALOG_INSET','Geographic inset bounds cannot select a planar source.','insets.geoBounds');const g=record(o.geoBounds,'insets.geoBounds'),b=bounds([g.west,g.south,g.east,g.north],'geographic');geoBounds={west:b[0],south:b[1],east:b[2],north:b[3]};}
 const geoPolygon=o.geoPolygon===undefined?undefined:readInsetGeoPolygon(o.geoPolygon,'insets.geoPolygon');
 const projection=o.projection===undefined?undefined:catalogProjection(o.projection,coordinateSpace);
 if(!featureIds?.length&&!geoBounds&&!geoPolygon)fail('INVALID_CATALOG_INSET','An inset must explicitly select original IDs or a geographic area.','insets');
 return {id:text(o.id,'insets.id'),...(o.name===undefined?{}:{name:text(o.name,'insets.name')}),...(featureIds===undefined?{}:{featureIds}),...(geoBounds===undefined?{}:{geoBounds}),...(geoPolygon===undefined?{}:{geoPolygon}),...(projection===undefined?{}:{projection}),viewport:viewport as InsetViewport};
}
function catalogProjection(value:unknown,coordinateSpace:CoordinateSpace):ProjectionOptions {
 const input=record(value,'projection');
 if(!['planar','equirectangular','mercator','equalEarth','miller','lambertConformalConic','orthographic'].includes(String(input.name)))fail('INVALID_CATALOG_PROJECTION','Use a built-in projection in portable catalog recommendations.','projection');
 const compiled=createProjection(input as unknown as ProjectionOptions);
 if(compiled.coordinateSpace!==coordinateSpace)fail('CATALOG_PROJECTION_SPACE','Recommendation and source coordinate spaces must agree.','projection');
 return compiled.options;
}
/** Normalize metadata without loading assets, verifying live availability or freezing caller objects. */
export function prepareMapCatalogEntry(input:MapCatalogEntryInput):MapResult<MapCatalogEntry>{return attempt(()=>{
 if(input&&typeof input==='object'&&entriesOwned.has(input))return input as MapCatalogEntry;
 const o=record(input,'entry'),c=space(o.coordinateSpace),s=record(o.source,'source'),source={title:text(s.title,'source.title'),url:url(s.url),license:text(s.license,'source.license'),version:text(s.version,'source.version'),attribution:text(s.attribution,'source.attribution')},extent=bounds(o.bounds,c);
 if(o.format!=='geojson'&&o.format!=='topojson')fail('INVALID_CATALOG_FORMAT','Catalog assets must be GeoJSON or TopoJSON.','format');
 if(o.format==='topojson'&&o.objectName===undefined)fail('CATALOG_OBJECT_REQUIRED','TopoJSON entries must pin their source object name.','objectName');if(o.format==='geojson'&&o.objectName!==undefined)fail('INVALID_CATALOG_OBJECT','GeoJSON entries do not select topology objects.','objectName');
 const urls=array(o.urls,'urls',8).map(url);if(!urls.length||new Set(urls).size!==urls.length)fail('INVALID_CATALOG_URLS','Supply one to eight distinct URLs for identical pinned bytes.','urls');
 const sha256=text(o.sha256,'sha256');if(!/^[a-fA-F0-9]{64}$/.test(sha256))fail('INVALID_CATALOG_HASH','sha256 must contain 64 hexadecimal characters.','sha256');const count=record(o.count,'count');
 const insets=o.insets===undefined?[]:array(o.insets,'insets',32).map(v=>inset(v,c));if(new Set(insets.map(i=>i.id)).size!==insets.length)fail('DUPLICATE_CATALOG_INSET','Inset IDs must be unique.','insets');
 let recommendations:MapViewRecommendation[];
 if(o.viewRecommendations===undefined){const r=recommendMapView(extent,c);if(r.status==='invalid')fail(r.diagnostic.code,r.diagnostic.message,r.diagnostic.path);recommendations=[r.value];}
 else recommendations=array(o.viewRecommendations,'viewRecommendations',16).map(value=>{const r=record(value,'viewRecommendations');return {projection:catalogProjection(r.projection,c),rule:text(r.rule,'rule'),reason:text(r.reason,'reason')};});
 const entry:MapCatalogEntry=freeze({id:text(o.id,'id'),title:text(o.title,'title'),format:o.format as 'geojson'|'topojson',...(o.objectName===undefined?{}:{objectName:text(o.objectName,'objectName')}),...(o.idProperty===undefined?{}:{idProperty:text(o.idProperty,'idProperty')}),...(o.nameProperty===undefined?{}:{nameProperty:text(o.nameProperty,'nameProperty')}),source,urls,sha256:sha256.toLowerCase(),bytes:integer(o.bytes,1,536870912,'bytes'),count:{features:integer(count.features,0,100000,'count.features'),positions:integer(count.positions,0,5000000,'count.positions')},resolution:text(o.resolution,'resolution'),coordinateSpace:c,bounds:extent,viewRecommendations:recommendations,insets,notes:o.notes===undefined?[]:array(o.notes,'notes',100).map(v=>text(v,'notes'))});entriesOwned.add(entry);return entry;
});}
export function createMapCatalog(entries:readonly MapCatalogEntryInput[]=[]):MapResult<MapCatalog>{return attempt(()=>{
 const normalized=array(entries,'entries',10000).map(e=>{const r=prepareMapCatalogEntry(e as MapCatalogEntryInput);if(r.status==='invalid')fail(r.diagnostic.code,r.diagnostic.message,r.diagnostic.path);return r.value;}),index=new Map<string,MapCatalogEntry>();for(const e of normalized){if(index.has(e.id))fail('DUPLICATE_CATALOG_ID','Catalog IDs must be unique; replace versions explicitly by creating a new catalog.','entries');index.set(e.id,e);}const catalog=freeze({schema:'neural-map-catalog/1' as const,entries:normalized});catalogIndexes.set(catalog,index);return catalog;
});}
export function registerCatalogMaps(catalog:MapCatalog,entries:readonly MapCatalogEntryInput[]):MapResult<MapCatalog>{return attempt(()=>{
 if(!catalogIndexes.has(catalog))fail('UNPREPARED_CATALOG','Call createMapCatalog first.','catalog');const input=array(entries,'entries',10000);if(!input.length)return catalog;const r=createMapCatalog([...catalog.entries,...input as MapCatalogEntryInput[]]);if(r.status==='invalid')fail(r.diagnostic.code,r.diagnostic.message,r.diagnostic.path);return r.value;
});}
export function resolveCatalogMap(catalog:MapCatalog,id:string):MapResult<MapCatalogEntry|undefined>{return attempt(()=>{const index=catalogIndexes.get(catalog);if(!index)fail('UNPREPARED_CATALOG','Call createMapCatalog first.','catalog');return index.get(text(id,'id'));});}
