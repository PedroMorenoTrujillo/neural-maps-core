import type {MapResult,Position} from './types.js';

const earthRadiusKm=6371.0088;
const radians=Math.PI/180;

export interface DistanceBand{
  readonly id:string;
  readonly maxKm:number;
  readonly name?:string;
}

export interface DistanceBandGeometry{
  readonly type:'FeatureCollection';
  readonly features:readonly {
    readonly type:'Feature';
    readonly id:string;
    readonly properties:{readonly name:string;readonly minKm:number;readonly maxKm:number};
    readonly geometry:{readonly type:'Polygon';readonly coordinates:readonly (readonly Position[])[]};
  }[];
}

function isPosition(value:Position):boolean{
  return Array.isArray(value)&&value.length===2&&Number.isFinite(value[0])&&Number.isFinite(value[1])&&
    Math.abs(value[0])<=180&&Math.abs(value[1])<=90;
}

/** Great-circle distance in kilometres on a sphere with Earth's mean radius. */
export function geographicDistanceKm(from:Position,to:Position):number{
  if(!isPosition(from)||!isPosition(to))return NaN;
  const lat1=from[1]*radians,lat2=to[1]*radians;
  const halfLon=(to[0]-from[0])*radians/2;
  const haversine=Math.sin((lat2-lat1)/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(halfLon)**2;
  return 2*earthRadiusKm*Math.asin(Math.sqrt(Math.max(0,Math.min(1,haversine))));
}

function circle(center:Position,radiusKm:number):Position[]{
  const [lon,lat]=center.map(value=>value*radians) as [number,number];
  const arc=radiusKm/earthRadiusKm;
  const sinLat=Math.sin(lat),cosLat=Math.cos(lat),sinArc=Math.sin(arc),cosArc=Math.cos(arc);
  const ring:Position[]=Array.from({length:96},(_,index)=>{
    const bearing=-2*Math.PI*index/96;
    const y=Math.asin(sinLat*cosArc+cosLat*sinArc*Math.cos(bearing));
    const x=lon+Math.atan2(Math.sin(bearing)*sinArc*cosLat,cosArc-sinLat*Math.sin(y));
    return [((x/radians+540)%360)-180,y/radians];
  });
  return [...ring,ring[0]!];
}

/** GeoJSON disc and annuli with non-overlapping interiors. Radii are upper bounds in kilometres. */
export function createDistanceBands(center:Position,bands:readonly DistanceBand[]):MapResult<DistanceBandGeometry>{
  const invalid=(message:string,path:string)=>({
    status:'invalid' as const,diagnostic:{code:'INVALID_DISTANCE_BANDS',message,path}
  });
  if(!isPosition(center))return invalid('Use longitude and latitude in degrees.','center');
  if(!Array.isArray(bands)||bands.length===0||bands.length>32)return invalid('Choose between 1 and 32 distance bands.','bands');
  const limit=(90-Math.abs(center[1]))*radians*earthRadiusKm;
  const ids=new Set<string>();
  const features:DistanceBandGeometry['features'][number][]=[];
  let previous:Position[]|undefined;
  let minKm=0;
  for(const [index,band] of bands.entries()){
    if(!band||typeof band.id!=='string'||!band.id.trim()||ids.has(band.id)){
      return invalid('Distance bands need distinct non-empty identifiers.',`bands[${index}].id`);
    }
    if(!Number.isFinite(band.maxKm)||band.maxKm<=minKm||band.maxKm>=limit){
      return invalid('Use increasing positive radii that stay short of the nearest pole.',`bands[${index}].maxKm`);
    }
    const outer=circle(center,band.maxKm);
    features.push({
      type:'Feature',id:band.id,properties:{name:band.name??band.id,minKm,maxKm:band.maxKm},
      geometry:{type:'Polygon',coordinates:previous?[outer,[...previous].reverse()]:[outer]}
    });
    ids.add(band.id);
    minKm=band.maxKm;
    previous=outer;
  }
  return {status:'ok',value:{type:'FeatureCollection',features}};
}
