import type {CoordinateSpace,PreparedMap,PreparedPointDatum,Projection,ProjectionInput,Position,XY} from './types.js';
import {layerCoordinate,assertLayerCoordinateSpace} from './layer-coordinate.js';
import {preparedMapFeatureIndex} from './source-feature.js';
import {createProjection} from './projection.js';
import {projectMapGeometry} from './projected.js';
import {interiorAnchor} from './geometry.js';
import {array,fail,finite,record,text} from './validation.js';

type ResolvedPointPosition=Pick<PreparedPointDatum,'coordinate'|'placement'>;

export function pointPositionResolver(space:CoordinateSpace,map:PreparedMap|undefined) {
  if(map)assertLayerCoordinateSpace(space,map,'map.coordinateSpace');
  const sourceProjections=new Map<ProjectionInput,Projection>();
  const regionPositions=new Map<string,Position>();
  let regions:ReturnType<typeof projectMapGeometry>|undefined;
  const regionProjection=map?createProjection(space==='geographic'?'equirectangular':'planar'):undefined;
  const sourceIndex=map?preparedMapFeatureIndex(map):undefined;
  if(map&&!sourceIndex)fail('UNPREPARED_MAP','Call prepareMap first.','map');
  return (row:Readonly<Record<string,unknown>>,path:string):ResolvedPointPosition=>{
    if(row.placement===undefined)return {coordinate:layerCoordinate(row.coordinate,space,path+'.coordinate')};
    const placementPath=path+'.placement';
    if(row.coordinate!==undefined)fail('AMBIGUOUS_POINT_POSITION','Give the point a source coordinate or a placement.',placementPath);
    const placement=record(row.placement,placementPath);
    let offset:XY|undefined;
    if(placement.offset!==undefined){
      const value=record(placement.offset,placementPath+'.offset');
      const x=finite(value.x,placementPath+'.offset.x'),y=finite(value.y,placementPath+'.offset.y');
      if(Math.abs(x)>1000000||Math.abs(y)>1000000)fail('INVALID_POINT_OFFSET','Point offsets must lie within ±1,000,000 logical view pixels.',placementPath+'.offset');
      offset={x,y};
    }
    const presentation=offset===undefined?{}:{offset};
    if(placement.type==='projected'){
      const coordinatePath=placementPath+'.coordinate';
      const pair=array(placement.coordinate,coordinatePath,2);
      if(pair.length!==2)fail('INVALID_POSITION','Expected two projected coordinates.',coordinatePath);
      const projected:Position=[finite(pair[0],coordinatePath+'[0]'),finite(pair[1],coordinatePath+'[1]')];
      if(placement.projection===undefined)fail('POINT_PROJECTION_REQUIRED','Projected positions require an explicit source projection.',placementPath+'.projection');
      const input=placement.projection as ProjectionInput;
      let projection=sourceProjections.get(input);
      if(!projection){
        projection=createProjection(input);
        assertLayerCoordinateSpace(space,projection,placementPath+'.projection');
        if(sourceProjections.size<64)sourceProjections.set(input,projection);
      }
      const inverse=projection.inverse(projected);
      if(!inverse)fail('UNRESOLVABLE_PROJECTED_POINT','The source projection cannot invert these coordinates.',coordinatePath);
      let position=inverse;
      if(space==='geographic'){
        const [longitude,latitude]=inverse,epsilon=64*Number.EPSILON*180;
        if(Math.abs(longitude)>180+epsilon||Math.abs(latitude)>90+epsilon)fail('UNRESOLVABLE_PROJECTED_POINT','The source projection does not resolve these coordinates within WGS84.',coordinatePath);
        position=[Math.max(-180,Math.min(180,longitude)),Math.max(-90,Math.min(90,latitude))];
      }
      const coordinate=layerCoordinate(position,space,coordinatePath),roundtrip=projection.forward(coordinate);
      const tolerance=1e-9*Math.max(1,Math.abs(projected[0]),Math.abs(projected[1]));
      if(!projection.visible(coordinate)||Math.hypot(roundtrip[0]-projected[0],roundtrip[1]-projected[1])>tolerance)fail('UNRESOLVABLE_PROJECTED_POINT','The source projection cannot round-trip these coordinates within its visible domain.',coordinatePath);
      return {coordinate,placement:{type:'projected',coordinate:projected,projection,...presentation}};
    }
    if(placement.type==='region'){
      if(!map||!regionProjection)fail('POINT_REGION_SOURCE_REQUIRED','Region positions require a prepared geometry source.',placementPath);
      const id=text(placement.id,placementPath+'.id'),index=sourceIndex!.get(id);
      if(index===undefined)fail('UNKNOWN_POINT_REGION','Point placement references a region outside the source.',placementPath+'.id');
      let coordinate=regionPositions.get(id);
      if(!coordinate){
        regions??=projectMapGeometry(map,regionProjection);
        const geometry=regions.items[index]!;
        const line=geometry.lines[0],anchor=interiorAnchor(geometry.polygons)??geometry.points[0]??line?.[Math.floor(line.length/2)];
        const inverse=anchor?regionProjection.inverse([anchor.x,anchor.y]):undefined;
        if(!inverse)fail('UNRESOLVABLE_POINT_REGION','The source region has no placeable geometry.',placementPath+'.id');
        coordinate=layerCoordinate(inverse,space,placementPath+'.id');
        regionPositions.set(id,coordinate);
      }
      return {coordinate,placement:{type:'region',id,...presentation}};
    }
    fail('INVALID_POINT_PLACEMENT','Expected a projected or region point placement.',placementPath+'.type');
  };
}
