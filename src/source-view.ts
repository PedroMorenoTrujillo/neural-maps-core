import {getSourceViewMetadata,isPreparedMap} from './prepare.js';
import {readInsetGeoPolygon} from './insets.js';
import {createProjection} from './projection.js';
import {color} from './color.js';
import {createPolygonValidator} from './polygon-validation.js';
import type {JsonValue,MapDiagnostic,MapInsetOptions,MapResult,Position,PreparedMap,ProjectionOptions,XY} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export interface MapSourceView {
  readonly projection?:ProjectionOptions;
  readonly insets:readonly MapInsetOptions[];
  readonly center?:Position;
  /** Legacy zoom metadata in the source provider's scale. */
  readonly sourceZoom?:number;
  /** Own immutable source metadata, including settings that require application mapping. */
  readonly original:JsonValue;
  readonly warnings:readonly MapDiagnostic[];
}
const projectionNames=new Map([
  ['EqualEarth','equalEarth'],
  ['LambertConformalConic','lambertConformalConic'],
  ['Miller','miller'],
  ['Orthographic','orthographic'],
  ['WebMercator','mercator'],
]);
const viewPath='source.hc-recommended-mapview';
function projection(value:unknown,inheritedName:string|undefined,path:string):ProjectionOptions|undefined {
  if(value===undefined)return;
  const input=record(value,path);
  const name=input.name===undefined?inheritedName:projectionNames.get(text(input.name,path+'.name'));
  if(!name)fail('UNSUPPORTED_SOURCE_VIEW_PROJECTION','Supply a supported named projection for this source recommendation.',path+'.name');
  const rotation=input.rotation===undefined?undefined:array(input.rotation,path+'.rotation',3);
  if(rotation&&!rotation.length)fail('INVALID_ROTATION','Expected one to three rotation angles.',path+'.rotation');
  const parallels=input.parallels===undefined?undefined:array(input.parallels,path+'.parallels',2);
  if(parallels&&!parallels.length)fail('INVALID_PARALLELS','Expected one or two standard parallels.',path+'.parallels');
  return createProjection({
    name,
    // The source rotation moves coordinates. Neural defines the center of the view.
    ...(rotation?{rotation:[-finite(rotation[0],path+'.rotation[0]'),-finite(rotation[1]??0,path+'.rotation[1]'),-finite(rotation[2]??0,path+'.rotation[2]')]}:{}),
    ...(parallels?{parallels:[finite(parallels[0],path+'.parallels[0]'),finite(parallels[1]??parallels[0],path+'.parallels[1]')]}:{}),
  }).options;
}
function pair(value:unknown,path:string):Position {
  const result=array(value,path,2);
  if(result.length!==2)fail('INVALID_SOURCE_VIEW_POSITION','Expected a coordinate pair.',path);
  return [finite(result[0],path),finite(result[1],path)];
}
function sourcePolygon(value:unknown,path:string):{type:'Polygon';coordinates:Position[][]} {
  const input=record(value,path);
  if(input.type!=='Polygon')fail('INVALID_SOURCE_INSET_FIELD','Expected a Polygon in the source recommendation.',path);
  const coordinates=array(input.coordinates,path+'.coordinates',64).map((raw,index)=>{
    const ringPath=path+'.coordinates['+index+']';
    const ring=array(raw,ringPath,4096).map((point,i)=>pair(point,ringPath+'['+i+']'));
    if(ring.length<3)fail('INVALID_SOURCE_INSET_FIELD','A source selector or field needs at least three points.',ringPath);
    const first=ring[0]!,last=ring.at(-1)!;
    // Collection recommendations often omit the closing vertex. This encloses only a view area.
    if(first[0]!==last[0]||first[1]!==last[1])ring.push(first);
    return ring;
  });
  return {type:'Polygon',coordinates};
}
function field(value:unknown,units:'percent'|'pixels',path:string):Pick<MapInsetOptions,'field'|'viewport'|'fieldUnits'> {
  const rings=sourcePolygon(value,path).coordinates;
  if(rings.length!==1)fail('INVALID_SOURCE_INSET_FIELD','Expected one closed field ring.',path);
  const points=rings[0]!;
  if(points.length>257)fail('INVALID_SOURCE_INSET_FIELD','Source fields support at most 256 corners.',path);
  const check=createPolygonValidator('planar',{maxVisits:100_000,maxComparisons:100_000});
  check([points],path);
  if(check.getReport().zeroAreaRings)fail('INVALID_SOURCE_INSET_FIELD','The field must have area.',path);
  const left=Math.min(...points.map(point=>point[0])),right=Math.max(...points.map(point=>point[0]));
  const top=Math.min(...points.map(point=>point[1])),bottom=Math.max(...points.map(point=>point[1]));
  if(left<0||top<0||left===right||top===bottom||(units==='percent'&&(right>100||bottom>100)))fail('INVALID_SOURCE_INSET_FIELD','Inset field exceeds the plot area or has zero extent.',path);
  const width=right-left,height=bottom-top;
  const scaleX=units==='percent'?100/width:1,scaleY=units==='percent'?100/height:1;
  const local:XY[]=points.slice(0,-1).map(([x,y])=>({x:(x-left)*scaleX,y:(y-top)*scaleY}));
  return {viewport:{x:left,y:top,width,height,units},field:local,fieldUnits:units};
}

/**
 * Read the map collection's optional embedded view from an accepted geographic source.
 * Applications opt in by applying the returned projection and insets when they plan a view.
 */
export function getMapSourceView(map:PreparedMap):MapResult<MapSourceView|undefined>{
  return attempt(()=>{
    if(!isPreparedMap(map))fail('UNPREPARED_MAP','Call prepareMap before reading its recommendation.','map');
    const original=getSourceViewMetadata(map);
    if(original===undefined)return;
    if(map.coordinateSpace!=='geographic')fail('SOURCE_VIEW_REQUIRES_GEOGRAPHIC_MAP','Map collection recommendations require geographic coordinates.',viewPath);
    const input=record(original,viewPath);
    const mainProjection=projection(input.projection,undefined,viewPath+'.projection');
    const warnings:MapDiagnostic[]=[];
    const warn=(message:string,path:string)=>warnings.push({code:'SOURCE_VIEW_SETTING_REQUIRES_MAPPING',message,path});
    for(const key of ['fitToGeometry','padding','maxZoom'] as const)if(input[key]!==undefined)warn('Apply this source setting using explicit Neural fitting or zoom options.',viewPath+'.'+key);
    if(input.zoom!==undefined)warn('Source zoom uses the Map Collection scale. Choose a Neural camera zoom explicitly.',viewPath+'.zoom');
    const center=input.center===undefined?undefined:pair(input.center,viewPath+'.center');
    if(center&&(Math.abs(center[0])>180||Math.abs(center[1])>90))fail('COORDINATE_RANGE','Expected a WGS84 center.',viewPath+'.center');
    const generic=input.insetOptions===undefined?{}:record(input.insetOptions,viewPath+'.insetOptions');
    const ids=new Set<string>();
    const insets=input.insets===undefined?[]:array(input.insets,viewPath+'.insets',32).map((raw,index):MapInsetOptions=>{
      const path=viewPath+'.insets['+index+']',own=record(raw,path),option={...generic,...own};
      const id=text(own.id,path+'.id');
      if(id==='main'||ids.has(id))fail('DUPLICATE_INSET_ID','Source inset IDs must be unique.',path+'.id');
      ids.add(id);
      if(option.relativeTo!==undefined&&option.relativeTo!=='plotBox')fail('UNSUPPORTED_SOURCE_INSET_REFERENCE','Map-bounds-relative inset fields require application mapping.',path+'.relativeTo');
      const units=option.units??'percent';
      if(units!=='percent'&&units!=='pixels')fail('INVALID_INSET_UNITS','Expected percent or pixels.',path+'.units');
      const geoPolygon=readInsetGeoPolygon(sourcePolygon(option.geoBounds,path+'.geoBounds'),path+'.geoBounds');
      const placement=field(option.field,units,path+'.field');
      const insetProjection=projection(option.projection,mainProjection?.name,path+'.projection');
      for(const key of ['padding','borderPath'] as const)if(option[key]!==undefined)warn('Apply this source styling setting using Neural inset options.',path+'.'+key);
      const borderWidth=option.borderWidth===undefined?undefined:finite(option.borderWidth,path+'.borderWidth');
      if(borderWidth!==undefined&&(borderWidth<0||borderWidth>16))fail('INVALID_INSET_OPTION','Expected a border width between 0 and 16.',path+'.borderWidth');
      return {
        id,
        ...placement,
        geoPolygon,
        ...(insetProjection?{projection:insetProjection}:{}),
        ...(option.borderColor===undefined?{}:{borderColor:color(option.borderColor,path+'.borderColor')}),
        ...(borderWidth===undefined?{}:{borderWidth}),
      };
    });
    const sourceZoom=input.zoom===undefined?undefined:finite(input.zoom,viewPath+'.zoom');
    return freeze({
      ...(mainProjection?{projection:mainProjection}:{}),
      ...(center?{center}:{}),
      ...(sourceZoom===undefined?{}:{sourceZoom}),
      insets,original,warnings,
    });
  });
}
