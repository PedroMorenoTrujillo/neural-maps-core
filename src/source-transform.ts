import type {Geometry,MapResult,Position,PreparedMap,PrepareMapOptions} from './types.js';
import {prepareMap,prepareWgs84Source,readSourceForTransform,isWgs84SourceCrs} from './prepare.js';
import {array,attempt,fail,finite,record,text} from './validation.js';
import {inverseUtmSource,readUtmSource} from './utm-source.js';

export interface SourceTransformContext {readonly featureId:string;readonly geometryType:Geometry['type'];readonly path:string;}
export interface InjectedSourceTransform {readonly crs:string;readonly toWgs84:(coordinate:Position,context:SourceTransformContext)=>Position|undefined;}
export type ProjectedMapSource='EPSG:3857'|'EPSG:4326'|`EPSG:326${number}`|`EPSG:327${number}`|InjectedSourceTransform|'hc-transform';
export interface PrepareProjectedMapOptions extends Omit<PrepareMapOptions,'coordinateSpace'> {
  readonly from:ProjectedMapSource;
  /** Required for legacy metadata. GeoJSON is north-up; chart coordinates reverse its Y axis. */
  readonly legacyCoordinates?:'geojson'|'chart';
  /** Explicitly apply one legacy transform to the whole source instead of choosing zones. */
  readonly transformId?:string;
  /** A verified converter for CRS identifiers outside the built-in WGS84, Web Mercator and WGS84 UTM definitions. */
  readonly convertCrs?:(coordinate:Position,crs:string,context:SourceTransformContext)=>Position|undefined;
  readonly maxTransformChecks?:number;
}
interface HitZone {readonly rings:readonly (readonly Position[])[];readonly bounds:readonly [number,number,number,number];}
interface LegacyTransform {readonly id:string;readonly crs:string;readonly rotation:number;readonly scale:number;readonly resolution:number;readonly marginX:number;readonly marginY:number;readonly offsetX:number;readonly offsetY:number;readonly panX:number;readonly panY:number;readonly zone:HitZone|undefined;}
type CoordinateConverter=(point:Position,context:SourceTransformContext)=>Position;
const radius=6378137,degrees=180/Math.PI,earthEdge=radius*Math.PI;
const knownLegacyKeys=new Set(['crs','rotation','scale','jsonres','jsonmarginX','jsonmarginY','xoffset','yoffset','xpan','ypan','hitZone','cosAngle','sinAngle']);
const number=(value:unknown,fallback:number,path:string)=>value===undefined?fallback:finite(value,path);
function position(value:unknown,path:string):Position{const pair=array(value,path,2);if(pair.length!==2)fail('INVALID_SOURCE_POSITION','Expected a coordinate pair.',path);return [finite(pair[0],path+'[0]'),finite(pair[1],path+'[1]')];}
function geographic(value:unknown,path:string):Position{const pair=position(value,path);if(pair[0]<-180||pair[0]>180||pair[1]<-90||pair[1]>90)fail('SOURCE_TRANSFORM_RANGE','Source transformation must return WGS84 longitude/latitude in degrees.',path);return pair;}
function webMercator(point:Position,path:string):Position{
  const lon=point[0]/earthEdge*180,lat=Math.atan(Math.sinh(point[1]/radius))*degrees;
  if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>=90)fail('PROJECTED_COORDINATE_RANGE','EPSG:3857 coordinates exceed the finite inverse projection domain.',path);
  return [lon,lat];
}
function mercatorCrs(crs:string):boolean{const value=crs.trim().toLowerCase();return value==='epsg:3857'||/^urn:(?:x-)?ogc:def:crs:epsg:[0-9.]*:3857$/.test(value)||/^https?:\/\/www\.opengis\.net\/def\/crs\/epsg\/0\/3857\/?$/.test(value);}
function converter(crs:string,custom:PrepareProjectedMapOptions['convertCrs']):CoordinateConverter{
  if(isWgs84SourceCrs(crs))return (point,context)=>geographic(point,context.path);
  if(mercatorCrs(crs))return (point,context)=>webMercator(point,context.path);
  const utm=readUtmSource(crs);
  if(utm)return (point,context)=>inverseUtmSource(point,utm,context.path);
  if(typeof custom!=='function')return fail('SOURCE_CRS_CONVERTER_REQUIRED','This CRS needs an explicitly injected, verified converter.','options.convertCrs');
  return (point,context)=>{let converted:Position|undefined;try{converted=custom(Object.freeze([...point]) as Position,crs,context);}catch{return fail('SOURCE_TRANSFORM_FAILED','The injected source converter failed.',context.path);}if(converted===undefined)return fail('SOURCE_TRANSFORM_UNRESOLVED','The source converter did not resolve a coordinate.',context.path);return geographic(converted,context.path);};
}
function inverseLegacy(point:Position,transform:LegacyTransform,axes:'geojson'|'chart',path:string):Position{
  const northY=axes==='chart'?-point[1]:point[1],u=((point[0]-transform.marginX)/transform.resolution-transform.panX)/transform.scale+transform.offsetX,v=((northY-transform.marginY)/transform.resolution+transform.panY)/transform.scale+transform.offsetY,c=Math.cos(transform.rotation),s=Math.sin(transform.rotation),x=c*u-s*v,y=s*u+c*v;
  if(!Number.isFinite(x)||!Number.isFinite(y))fail('LEGACY_TRANSFORM_OVERFLOW','The inverse legacy affine transform is not finite.',path);return [x,y];
}
function hitZone(value:unknown,path:string,charge:()=>void):HitZone{
  const geometry=record(value,path);if(geometry.type!=='Polygon')fail('UNSUPPORTED_LEGACY_HITZONE','Legacy hit zones must be explicitly closed Polygon geometry.',path+'.type');const rings:Position[][]=[];let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const [index,raw] of array(geometry.coordinates,path+'.coordinates',64).entries()){
    const ring=array(raw,path+'.coordinates['+index+']',4096).map((point,i)=>{charge();const p=position(point,path+'.coordinates['+index+']['+i+']');if(Math.abs(p[0])>1e12||Math.abs(p[1])>1e12)fail('LEGACY_HITZONE_RANGE','Hit zones exceed supported source units.',path);if(!index){minX=Math.min(minX,p[0]);minY=Math.min(minY,p[1]);maxX=Math.max(maxX,p[0]);maxY=Math.max(maxY,p[1]);}return p;});
    if(ring.length<4||ring[0]![0]!==ring.at(-1)![0]||ring[0]![1]!==ring.at(-1)![1])fail('INVALID_LEGACY_HITZONE','Hit zones require closed rings with at least four positions.',path);rings.push(ring);
  }
  if(!rings.length||minX===maxX||minY===maxY)fail('INVALID_LEGACY_HITZONE','Hit zones require a nondegenerate exterior.',path);
  for(const ring of rings){const origin=ring[0]!,span=Math.max(Number.MIN_VALUE,...ring.map(point=>Math.max(Math.abs(point[0]-origin[0]),Math.abs(point[1]-origin[1]))));let area=0;for(let i=1;i<ring.length;i++)area+=((ring[i-1]![0]-origin[0])/span)*((ring[i]![1]-origin[1])/span)-((ring[i]![0]-origin[0])/span)*((ring[i-1]![1]-origin[1])/span);if(Math.abs(area)<=1e-14)fail('INVALID_LEGACY_HITZONE','Hit-zone rings must have a nonzero area.',path);for(let i=1;i<ring.length;i++)for(let j=i+1;j<ring.length;j++){if(j===i+1||i===1&&j===ring.length-1)continue;charge();if(segmentsTouch(ring[i-1]!,ring[i]!,ring[j-1]!,ring[j]!))fail('INVALID_LEGACY_HITZONE','Self-intersecting hit-zone rings are ambiguous.',path);}}
  for(let i=1;i<rings.length;i++){const hole=rings[i]!;for(const point of hole)if(ringContains(rings[0]!,point,charge)!==1)fail('INVALID_LEGACY_HITZONE','Hit-zone holes must lie strictly inside their exterior.',path);for(let j=0;j<i;j++){const previous=rings[j]!;if(j&&ringContains(previous,hole[0]!,charge)!==-1||j&&ringContains(hole,previous[0]!,charge)!==-1)fail('INVALID_LEGACY_HITZONE','Hit-zone holes cannot overlap or contain each other.',path);for(let a=1;a<hole.length;a++)for(let b=1;b<previous.length;b++){charge();if(segmentsTouch(hole[a-1]!,hole[a]!,previous[b-1]!,previous[b]!))fail('INVALID_LEGACY_HITZONE','Hit-zone rings cannot touch or cross.',path);}}}
  return {rings,bounds:[minX,minY,maxX,maxY]};
}
/** -1 outside, 0 boundary, 1 inside. Normalize scales to avoid treating metres as degrees. */
function ringContains(ring:readonly Position[],point:Position,charge:()=>void):-1|0|1{
  let inside=false;for(let i=1;i<ring.length;i++){charge();const a=ring[i-1]!,b=ring[i]!,scale=Math.max(Number.MIN_VALUE,Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]),Math.abs(point[0]-a[0]),Math.abs(point[1]-a[1])),ax=(a[0]-point[0])/scale,ay=(a[1]-point[1])/scale,bx=(b[0]-point[0])/scale,by=(b[1]-point[1])/scale,cross=ax*by-ay*bx;
    if(Math.abs(cross)<=1e-12&&Math.min(ax,bx)<=1e-12&&Math.max(ax,bx)>=-1e-12&&Math.min(ay,by)<=1e-12&&Math.max(ay,by)>=-1e-12)return 0;
    if((ay>0)!==(by>0)&&ax+(bx-ax)*(-ay)/(by-ay)>0)inside=!inside;
  }return inside?1:-1;
}
function zoneContains(zone:HitZone,point:Position,charge:()=>void):-1|0|1{
  const [left,top,right,bottom]=zone.bounds;if(point[0]<left||point[0]>right||point[1]<top||point[1]>bottom)return -1;const outer=ringContains(zone.rings[0]!,point,charge);if(outer!==1)return outer;for(const hole of zone.rings.slice(1)){const inside=ringContains(hole,point,charge);if(inside===0)return 0;if(inside===1)return -1;}return 1;
}
function segmentsTouch(a:Position,b:Position,c:Position,d:Position):boolean{
  if(Math.max(a[0],b[0])<Math.min(c[0],d[0])||Math.max(c[0],d[0])<Math.min(a[0],b[0])||Math.max(a[1],b[1])<Math.min(c[1],d[1])||Math.max(c[1],d[1])<Math.min(a[1],b[1]))return false;
  const scale=Math.max(Number.MIN_VALUE,Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]),Math.abs(c[0]-a[0]),Math.abs(c[1]-a[1]),Math.abs(d[0]-a[0]),Math.abs(d[1]-a[1])),bx=(b[0]-a[0])/scale,by=(b[1]-a[1])/scale,cx=(c[0]-a[0])/scale,cy=(c[1]-a[1])/scale,dx=(d[0]-a[0])/scale,dy=(d[1]-a[1])/scale,first=bx*cy-by*cx,second=bx*dy-by*dx,third=(dx-cx)*(-cy)-(dy-cy)*(-cx),fourth=(dx-cx)*(by-cy)-(dy-cy)*(bx-cx);
  return (first>=-1e-12&&second<=1e-12||first<=1e-12&&second>=-1e-12)&&(third>=-1e-12&&fourth<=1e-12||third<=1e-12&&fourth>=-1e-12);
}
function visitGeometry(geometry:Geometry,visit:(point:Position)=>void,segment?:(a:Position,b:Position)=>void):void{
  const line=(points:readonly Position[])=>{for(let i=0;i<points.length;i++){visit(points[i]!);if(i&&segment)segment(points[i-1]!,points[i]!);}};
  switch(geometry.type){case 'Point':visit(geometry.coordinates);break;case 'MultiPoint':for(const point of geometry.coordinates)visit(point);break;case 'LineString':line(geometry.coordinates);break;case 'MultiLineString':case 'Polygon':for(const points of geometry.coordinates)line(points);break;case 'MultiPolygon':for(const polygon of geometry.coordinates)for(const points of polygon)line(points);break;case 'GeometryCollection':for(const child of geometry.geometries)visitGeometry(child,visit,segment);}
}
function mapGeometry(geometry:Geometry,convert:CoordinateConverter,featureId:string,path:string):Geometry{
  const at=(point:Position,suffix:string)=>convert(point,Object.freeze({featureId,geometryType:geometry.type,path:path+suffix}));
  switch(geometry.type){
    case 'Point':return {type:geometry.type,coordinates:at(geometry.coordinates,'.coordinates')};
    case 'MultiPoint':case 'LineString':return {type:geometry.type,coordinates:geometry.coordinates.map((point,i)=>at(point,'.coordinates['+i+']'))};
    case 'MultiLineString':case 'Polygon':return {type:geometry.type,coordinates:geometry.coordinates.map((line,i)=>line.map((point,j)=>at(point,'.coordinates['+i+']['+j+']')))};
    case 'MultiPolygon':return {type:geometry.type,coordinates:geometry.coordinates.map((polygon,i)=>polygon.map((line,j)=>line.map((point,k)=>at(point,'.coordinates['+i+']['+j+']['+k+']'))))};
    case 'GeometryCollection':return {type:geometry.type,geometries:geometry.geometries.map((child,i)=>mapGeometry(child,convert,featureId,path+'.geometries['+i+']'))};
  }
}
/** Normalize explicitly identified source coordinates into an owned WGS84 map.
 * Math/contracts: https://proj.org/en/stable/operations/projections/webmerc.html
 * Accepts legacy map-transform metadata when its source projection is explicit.
 * No remote CRS definitions or arbitrary projection programs are loaded/executed. */
export function prepareProjectedMap(input:unknown,options:PrepareProjectedMapOptions):MapResult<PreparedMap>{return attempt(()=>{
  const root=record(input,'input'),config=record(options,'options');if(config.coordinateSpace!==undefined)fail('PROJECTED_OUTPUT_SPACE','Projected-source normalization always produces geographic WGS84 output.','options.coordinateSpace');
  const limit=number(config.maxTransformChecks,10000000,'options.maxTransformChecks');if(!Number.isSafeInteger(limit)||limit<1||limit>100000000)fail('INVALID_TRANSFORM_BUDGET','Transform check budget must be an integer from one through 100,000,000.','options.maxTransformChecks');let checks=0;const charge=()=>{if(++checks>limit)fail('SOURCE_TRANSFORM_BUDGET','Source transformation exceeded its configured work budget.','options.maxTransformChecks');};
  const from=config.from;let ordinary:CoordinateConverter|undefined,legacy:Map<string,LegacyTransform>|undefined,explicit:LegacyTransform|undefined,legacyAxes:'geojson'|'chart'|undefined;const conversions=new Map<string,CoordinateConverter>();
  if(from==='hc-transform'){
    if(config.legacyCoordinates!=='geojson'&&config.legacyCoordinates!=='chart')fail('LEGACY_COORDINATES_REQUIRED','Choose explicitly between north-up GeoJSON and Y-reversed chart coordinates.','options.legacyCoordinates');legacyAxes=config.legacyCoordinates;
    if(config.convertCrs!==undefined&&typeof config.convertCrs!=='function')fail('INVALID_SOURCE_CONVERTER','Expected a CRS converter function.','options.convertCrs');const metadata=record(root['hc-transform'],'input.hc-transform'),entries=Object.entries(metadata);if(!entries.length||entries.length>32)fail('INVALID_LEGACY_TRANSFORMS','Expected one through 32 explicit legacy transforms.','input.hc-transform');legacy=new Map();
    for(const [id,raw] of entries){text(id,'input.hc-transform.id');const path='input.hc-transform['+id+']',value=record(raw,path);for(const key of Object.keys(value))if(!knownLegacyKeys.has(key))fail('UNSUPPORTED_LEGACY_OPTION','This legacy transform option is not implemented; do not ignore it silently.',path+'.'+key);
      const crs=text(value.crs,path+'.crs'),rotation=number(value.rotation,0,path+'.rotation'),scale=number(value.scale,1,path+'.scale'),resolution=number(value.jsonres,1,path+'.jsonres');if(Math.abs(rotation)>1000000||scale===0||resolution===0)fail('SINGULAR_LEGACY_TRANSFORM','Legacy scaling must be nonzero and rotation must be within the supported numeric range.',path);
      if(value.cosAngle!==undefined&&Math.abs(finite(value.cosAngle,path+'.cosAngle')-Math.cos(rotation))>1e-12||value.sinAngle!==undefined&&Math.abs(finite(value.sinAngle,path+'.sinAngle')-Math.sin(rotation))>1e-12)fail('INCONSISTENT_LEGACY_ROTATION','Cached legacy angles disagree with the declared rotation.',path);
      legacy.set(id,{id,crs,rotation,scale,resolution,marginX:number(value.jsonmarginX,0,path+'.jsonmarginX'),marginY:number(value.jsonmarginY,0,path+'.jsonmarginY'),offsetX:number(value.xoffset,0,path+'.xoffset'),offsetY:number(value.yoffset,0,path+'.yoffset'),panX:number(value.xpan,0,path+'.xpan'),panY:number(value.ypan,0,path+'.ypan'),zone:value.hitZone===undefined?undefined:hitZone(value.hitZone,path+'.hitZone',charge)});
    }
    if(config.transformId!==undefined){explicit=legacy.get(text(config.transformId,'options.transformId'));if(!explicit)fail('UNKNOWN_LEGACY_TRANSFORM','Choose an existing legacy transform ID.','options.transformId');conversions.set(explicit.id,converter(explicit.crs,config.convertCrs as PrepareProjectedMapOptions['convertCrs']));}
    else {if(!legacy.has('default'))fail('LEGACY_DEFAULT_REQUIRED','Automatic zone selection requires an explicit default transform.','input.hc-transform');for(const transform of legacy.values()){if(transform.id!=='default'&&!transform.zone)fail('LEGACY_HITZONE_REQUIRED','Nondefault automatic transforms require hit zones.','input.hc-transform');if(legacy.size>1&&transform.id==='default'&&transform.zone)fail('AMBIGUOUS_LEGACY_DEFAULT','An automatic default cannot also compete as a hit zone.','input.hc-transform');conversions.set(transform.id,converter(transform.crs,config.convertCrs as PrepareProjectedMapOptions['convertCrs']));}}
  }else{
    if(config.legacyCoordinates!==undefined||config.transformId!==undefined||config.convertCrs!==undefined)fail('UNUSED_LEGACY_OPTION','Legacy coordinate/transform/converter options require from hc-transform.','options');
    if(from==='EPSG:4326'||from==='EPSG:3857'||typeof from==='string'&&readUtmSource(from))ordinary=converter(from,undefined);
    else {if(typeof from==='string')fail('UNSUPPORTED_SOURCE_CRS','Choose a built-in source CRS or inject a verified converter.','options.from');const injected=record(from,'options.from');text(injected.crs,'options.from.crs');if(typeof injected.toWgs84!=='function')fail('INVALID_SOURCE_CONVERTER','An injected source transform requires toWgs84.','options.from.toWgs84');
      // An injected transform is authoritative even when its descriptive CRS names a built-in system.
      ordinary=(point,context)=>{let converted:Position|undefined;try{converted=(injected.toWgs84 as InjectedSourceTransform['toWgs84'])(Object.freeze([...point]) as Position,context);}catch{return fail('SOURCE_TRANSFORM_FAILED','The injected source transform failed.',context.path);}if(converted===undefined)return fail('SOURCE_TRANSFORM_UNRESOLVED','The source transform did not resolve a coordinate.',context.path);return geographic(converted,context.path);};
    }
  }
  const prepareOptions:PrepareMapOptions={source:options.source,...(config.idProperty===undefined?{}:{idProperty:text(config.idProperty,'options.idProperty')}),...(config.nameProperty===undefined?{}:{nameProperty:text(config.nameProperty,'options.nameProperty')}),...(config.objectName===undefined?{}:{objectName:text(config.objectName,'options.objectName')}),...(config.maxVertices===undefined?{}:{maxVertices:finite(config.maxVertices,'options.maxVertices')}),...(config.maxFeatures===undefined?{}:{maxFeatures:finite(config.maxFeatures,'options.maxFeatures')})};
  // Identity geographic input must retain periodic geometry and its declared TopoJSON
  // quantization/report. It never passes through an XY topology check or a lossy re-encoding.
  if(from==='EPSG:4326'){const direct=prepareWgs84Source(input,prepareOptions,limit);if(direct.status==='invalid')fail(direct.diagnostic.code,direct.diagnostic.message,direct.diagnostic.path);if(direct.value.vertexCount>limit)fail('SOURCE_TRANSFORM_BUDGET','Source identity normalization exceeded its coordinate budget.','options.maxTransformChecks');return direct.value;}
  // Projected units are not a topology chart. Stage structural data only; the final
  // geographic preparation below always validates topology before creating a map.
  const staged=readSourceForTransform(input,prepareOptions);if(staged.status==='invalid')fail(staged.diagnostic.code,staged.diagnostic.message,staged.diagnostic.path);
  function choose(geometry:Geometry,path:string):LegacyTransform{
    if(explicit)return explicit;const fallback=legacy!.get('default')!,zones=[...legacy!.values()].filter(value=>value.id!=='default'&&value.zone),north=(point:Position):Position=>legacyAxes==='chart'?[point[0],-point[1]]:point;let selected:LegacyTransform|undefined;
    visitGeometry(geometry,point=>{let chosen:LegacyTransform|undefined;for(const zone of zones){const found=zoneContains(zone.zone!,north(point),charge);if(found===0)fail('AMBIGUOUS_LEGACY_HITZONE','Coordinates on a hit-zone boundary require an explicit transform ID.',path);if(found===1){if(chosen)fail('AMBIGUOUS_LEGACY_HITZONE','Overlapping legacy zones require an explicit transform ID.',path);chosen=zone;}}chosen??=fallback;if(selected&&selected!==chosen)fail('LEGACY_GEOMETRY_CROSSES_ZONES','A source feature crosses transform zones; it is not split or partially transformed.',path);selected=chosen;},(a,b)=>{const first=north(a),second=north(b);for(const zone of zones)for(const ring of zone.zone!.rings)for(let i=1;i<ring.length;i++){charge();if(segmentsTouch(first,second,ring[i-1]!,ring[i]!))fail('LEGACY_GEOMETRY_CROSSES_ZONES','A source segment touches or crosses a transform-zone boundary.',path);}});
    const chosen=selected??fallback;
    function polygonContains(polygon:readonly (readonly Position[])[],point:Position):boolean{const raw:Position=legacyAxes==='chart'?[point[0],-point[1]]:point;if(ringContains(polygon[0]!,raw,charge)!==1)return false;return !polygon.slice(1).some(hole=>ringContains(hole,raw,charge)!==-1);}
    function checkPolygon(polygon:readonly (readonly Position[])[]){for(const zone of zones)if(zone!==chosen&&polygonContains(polygon,zone.zone!.rings[0]![0]!))fail('LEGACY_GEOMETRY_CROSSES_ZONES','A filled source polygon encloses another transform zone.',path);}
    function checkEnclosed(geometry:Geometry):void{if(geometry.type==='Polygon')checkPolygon(geometry.coordinates);else if(geometry.type==='MultiPolygon')for(const polygon of geometry.coordinates)checkPolygon(polygon);else if(geometry.type==='GeometryCollection')for(const child of geometry.geometries)checkEnclosed(child);}
    checkEnclosed(geometry);return chosen;
  }
  const converted=staged.value.features.map((feature,index)=>{if(feature.geometry===null)return {type:'Feature' as const,id:feature.id,properties:feature.properties,geometry:null};const path='input.features['+index+'].geometry',transform=legacy?choose(feature.geometry,path):undefined,convert:CoordinateConverter=transform?(point,context)=>{charge();return conversions.get(transform.id)!(inverseLegacy(point,transform,legacyAxes!,context.path),context);}:(point,context)=>{charge();return ordinary!(point,context);};return {type:'Feature' as const,id:feature.id,properties:feature.properties,geometry:mapGeometry(feature.geometry,convert,feature.id,path)};});
  const result=prepareMap({type:'FeatureCollection',features:converted},{...prepareOptions,source:staged.value.source});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);return result.value;
});}
