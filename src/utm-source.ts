import type {Position} from './types.js';
import {fail} from './validation.js';

interface UtmDefinition { readonly zone:number; readonly southern:boolean; }
/** WGS84 UTM only. The legacy string is recognized as data, never evaluated as a projection program. */
export function readUtmSource(crs:string):UtmDefinition|undefined {
  const canonical=crs.trim();
  const epsg=/^(?:EPSG:|urn:(?:x-)?ogc:def:crs:epsg:[0-9.]*:|https?:\/\/www\.opengis\.net\/def\/crs\/epsg\/0\/)(32[67])(0[1-9]|[1-5][0-9]|60)\/?$/i.exec(canonical);
  if(epsg)return {zone:Number(epsg[2]),southern:epsg[1]==='327'};

  const words=canonical.split(/\s+/);
  const fields=new Map<string,string|undefined>();
  for(const word of words){
    const match=/^\+([a-zA-Z_]+)(?:=(\w+))?$/.exec(word);
    if(!match||fields.has(match[1]!))return;
    fields.set(match[1]!,match[2]);
  }
  const zone=fields.get('zone');
  if(fields.get('proj')!=='utm'||fields.get('datum')!=='WGS84'||fields.get('units')!=='m'||zone===undefined||!/^([1-9]|[1-5][0-9]|60)$/.test(zone))return;
  for(const [name,value] of fields){
    if(['proj','zone','datum','units'].includes(name))continue;
    if((name==='no_defs'||name==='south')&&value===undefined)continue;
    return;
  }
  return {zone:Number(zone),southern:fields.has('south')};
}

// Krueger inverse series through n^4, EPSG Guidance Note 7-2, Transverse Mercator.
const a=6378137;
const f=1/298.257223563;
const n=f/(2-f),n2=n*n,n3=n2*n,n4=n3*n;
const eccentricity=Math.sqrt(f*(2-f));
const scale=.9996*a/(1+n)*(1+n2/4+n4/64);
const corrections=[
  n/2-2*n2/3+37*n3/96-n4/360,
  n2/48+n3/15-437*n4/1440,
  17*n3/480-37*n4/840,
  4397*n4/161280,
];
const degrees=180/Math.PI;
export function inverseUtmSource([easting,northing]:Position,definition:UtmDefinition,path:string):Position {
  if(easting<100000||easting>900000||northing<0||northing>10000000)fail('PROJECTED_COORDINATE_RANGE','Expected metres in the supported WGS84 UTM grid.',path);
  const east=(easting-500000)/scale,north=(northing-(definition.southern?10000000:0))/scale;
  let x=east,y=north;
  for(const [index,coefficient] of corrections.entries()){
    const frequency=2*(index+1);
    x-=coefficient*Math.cos(frequency*north)*Math.sinh(frequency*east);
    y-=coefficient*Math.sin(frequency*north)*Math.cosh(frequency*east);
  }
  const sineX=Math.sinh(x),cosineY=Math.cos(y);
  const conformal=Math.asinh(Math.sin(y)/Math.hypot(sineX,cosineY));
  let latitude=Math.atan(Math.sinh(conformal));
  for(let i=0;i<8;i++)latitude=Math.atan(Math.sinh(conformal+eccentricity*Math.atanh(eccentricity*Math.sin(latitude))));
  const lat=latitude*degrees;
  if(definition.southern?(lat< -80-1e-8||lat>1e-8):(lat< -1e-8||lat>84+1e-8))fail('PROJECTED_COORDINATE_RANGE','UTM latitude is outside its declared hemisphere.',path);
  let lon=definition.zone*6-183+Math.atan2(sineX,cosineY)*degrees;
  if(lon>180)lon-=360;
  else if(lon< -180)lon+=360;
  return [lon,lat];
}
