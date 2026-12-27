import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,prepareAreaLayer,prepareRegionBubbleLayer,planMap,resolveMapProjection} from '../dist/index.js';

const source={title:'Synthetic bounds',url:'local:',version:'1',license:'CC0',attribution:'Fixture'};

function rectangle(west,south,east,north){
  const corners=[[west,south],[east,south],[east,north],[west,north],[west,south]];
  const prepared=prepareMap({type:'Feature',id:'extent',properties:{},geometry:{type:'Polygon',coordinates:[corners]}},{source});
  assert.equal(prepared.status,'ok');
  return prepared.value;
}

test('auto projection uses the source extent while implicit and explicit projections keep their defaults',()=>{
  const map=rectangle(-9,36,3,44);
  const automatic=planMap(map,{projection:'auto',width:390,height:240});
  assert.equal(automatic.status,'ok');
  assert.equal(automatic.value.projection,'lambertConformalConic');
  assert.equal(planMap(map,{width:390,height:240}).value.projection,'equalEarth');
  assert.equal(planMap(map,{projection:'miller',width:390,height:240}).value.projection,'miller');
  assert.equal(resolveMapProjection(rectangle(170,-8,-172,8),'auto').name,'mercator');
});

test('auto stabilizes the world meridian across levels of detail',()=>{
  const geometry={type:'MultiPoint',coordinates:[[-180,-85],[-1,0],[.5,35],[180,85]]};
  const data=prepareMap({type:'Feature',id:'world',properties:{},geometry},{source}).value;
  const projection=resolveMapProjection(data,'auto');
  assert.equal(projection.name,'equalEarth');
  assert.equal(projection.options.centralMeridian??0,0);
});

test('region display names leave source properties, IDs and layout cache intact',()=>{
  const data=rectangle(-9,36,3,44),options={width:500,height:300};
  const before=planMap(data,options).value;
  const after=planMap(data,{...options,regionNames:{extent:'España'},data:[{featureId:'extent',value:42}]}).value;
  const region=after.features[0];
  assert.equal(region.name,'España');
  assert.equal(region.id,'extent');
  assert.equal(region.value,42);
  assert.equal(region.properties,data.features[0].properties);
  assert.equal(before.layout,after.layout);
  assert.equal(planMap(data,options).value.features[0].name,before.features[0].name);
  assert.equal(planMap(data,{...options,regionNames:{extent:''}}).status,'invalid');
});

test('derived overlays and region bubbles display the same region name without leaking through caches',()=>{
  const data=rectangle(-9,36,3,44);
  const area=prepareAreaLayer(data,{id:'overlay'}).value;
  const bubbles=prepareRegionBubbleLayer(data,[{id:'ball',featureId:'extent',value:1}],{id:'dots'}).value.layer;
  const options={width:500,height:300,areaLayers:[area],pointLayers:[bubbles]};
  for(const name of ['España','Spain',undefined]){
    const frame=planMap(data,{...options,regionNames:name?{extent:name}:undefined}).value;
    const label=name??data.features[0].name;
    assert.equal(frame.areaLayers[0].features[0].name,label);
    assert.equal(frame.pointLayers[0].points[0].name,label);
    assert.equal(frame.pointLayers[0].points[0].id,'ball');
  }
  assert.equal(bubbles.points[0].name,data.features[0].name);
});
