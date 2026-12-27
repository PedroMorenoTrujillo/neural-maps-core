import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {prepareProjectedMap,planMap,hitTestMap} from '../dist/index.js';

const license='Natural Earth public domain';
const source={title:'UTM reference',version:'1',url:'local:',attribution:'PROJ control points',license};
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const near=(actual,expected)=>{
  assert(Math.abs(actual[0]-expected[0])<1e-8);
  assert(Math.abs(actual[1]-expected[1])<1e-8);
};
const reference=(coordinates,crs)=>({type:'Feature',id:'checkpoint',properties:{name:'Control point',value:0},geometry:{type:'Point',coordinates},...(crs?{'hc-transform':{default:{crs}}}:{})});

test('WGS84 UTM uses false northing for southern metrical coordinates, and rejects unsupported definitions',()=>{
  const north=ok(prepareProjectedMap(reference([457150.6590113119,3110960.1251503145]),{source,from:'EPSG:32628'}));
  near(north.features[0].geometry.coordinates,[-15.4363,28.1235]);
  const south=[334368.633648097,6250948.345385009];
  const explicit=ok(prepareProjectedMap(reference(south),{source,from:'EPSG:32756'}));
  const legacy=ok(prepareProjectedMap(reference(south,'+proj=utm +zone=56 +south +datum=WGS84 +units=m +no_defs'),{source,from:'hc-transform',legacyCoordinates:'geojson'}));
  near(explicit.features[0].geometry.coordinates,[151.2093,-33.8688]);
  near(legacy.features[0].geometry.coordinates,explicit.features[0].geometry.coordinates);
  assert.equal(prepareProjectedMap(reference(south),{source,from:'EPSG:32761'}).diagnostic.code,'UNSUPPORTED_SOURCE_CRS');
  assert.equal(prepareProjectedMap(reference([99999,6250948]),{source,from:'EPSG:32756'}).diagnostic.code,'PROJECTED_COORDINATE_RANGE');
  assert.equal(prepareProjectedMap(reference(south,'+proj=utm +zone=56 +south +datum=WGS84 +units=m +towgs84=2'),{source,from:'hc-transform',legacyCoordinates:'geojson'}).diagnostic.code,'SOURCE_CRS_CONVERTER_REQUIRED');
});
