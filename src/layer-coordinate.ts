import type {CoordinateSpace,Position,Projection} from './types.js';
import {array,fail,finite} from './validation.js';
/** Explicit source units; no CRS inference, axis flip or normalization. */
export function layerCoordinateSpace(value:unknown,path='options.coordinateSpace'):CoordinateSpace {
  if(value===undefined)return 'geographic';
  if(value!=='geographic'&&value!=='planar')fail('INVALID_COORDINATE_SPACE','coordinateSpace must be geographic or planar.',path);
  return value;
}
export function layerCoordinate(value:unknown,space:CoordinateSpace,path:string):Position {
  const pair=array(value,path,3);if(pair.length<2)fail('INVALID_POSITION','Expected a source coordinate pair.',path);
  const x=finite(pair[0],path+'[0]'),y=finite(pair[1],path+'[1]');
  if(space==='geographic'&&(x< -180||x>180||y< -90||y>90))fail('COORDINATE_RANGE','Expected WGS84 degrees.',path);
  if(space==='planar'&&(Math.abs(x)>1e12||Math.abs(y)>1e12))fail('PLANAR_COORDINATE_RANGE','Planar coordinates must be within ±1e12 source units.',path);
  return [x,y];
}
export function assertLayerCoordinateSpace(space:CoordinateSpace,projection:Pick<Projection,'coordinateSpace'>,path:string):void {
  if(space!==projection.coordinateSpace)fail('COORDINATE_SPACE_MISMATCH','Layer and projection coordinate spaces must match.',path);
}
