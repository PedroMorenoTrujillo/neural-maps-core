import test from 'node:test';
import assert from 'node:assert/strict';
import {getVisiblePointAt,planMap,prepareMap,preparePointLayer,withMapCamera} from '../dist/index.js';

const source={title:'Fixture',url:'local:',license:'Test',version:'1',attribution:'Test fixture'};
const collection={type:'FeatureCollection',features:[{
  type:'Feature',id:'region',properties:{name:'Region'},
  geometry:{type:'Polygon',coordinates:[[[-4,40],[-2,40],[-2,42],[-4,42],[-4,40]]]},
}]};
const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};
const map=ok(prepareMap(collection,{source}));
const markers=ok(preparePointLayer([
  {id:'near',coordinate:[-3,41],value:20,colorValue:10},
  {id:'outlier',coordinate:[150,0],value:80,colorValue:90},
],{id:'observations',colorKey:'colorValue'}));
const dimensions={width:480,height:260};

test('a shared axis uses matched regions and complete measured layer values',()=>{
  const frame=ok(planMap(map,{...dimensions,projection:'equirectangular',
    data:[{featureId:'region',value:10},{featureId:'unmatched',value:999}],
    pointLayers:[markers],
    colorAxes:[{id:'index',regions:true,layers:['observations'],scale:{colors:['#123456','#abcdef']}}],
  }));
  assert.deepEqual(frame.colorAxes[0].domain,[10,90]);
  assert.deepEqual(frame.colorDomain,[10,90]);
  assert.deepEqual(frame.pointLayers[0].colorDomain,[10,90]);
  assert.equal(frame.baseFeatures[0].color,'#123456');
  assert.equal(getVisiblePointAt(frame.pointLayers[0],0).color,'#123456');
  assert.equal(markers.colorScale,undefined);
  const zoomed=ok(withMapCamera(frame,{zoom:3,panX:0,panY:0}));
  assert.equal(zoomed.colorAxes,frame.colorAxes);
  assert.deepEqual(zoomed.baseFeatures,frame.baseFeatures);
});

test('rejects invalid, conflicting and incompatible axis registrations',()=>{
  const data={...dimensions,pointLayers:[markers]};
  assert.equal(planMap(map,{...data,colorAxes:[{id:'bad',layers:['missing']}]}).diagnostic.code,'UNKNOWN_COLOR_AXIS_LAYER');
  assert.equal(planMap(map,{...data,colorAxes:[{id:'one',layers:['observations']},{id:'two',layers:['observations']}]}).diagnostic.code,'DUPLICATE_COLOR_AXIS_BINDING');
  assert.equal(planMap(map,{...data,data:[{featureId:'region',value:0}],colorAxes:[{id:'positive',regions:true,layers:['observations'],scale:{type:'logarithmic'}}]}).diagnostic.code,'INVALID_LOG_VALUE');
});
