import test from 'node:test';
import assert from 'node:assert/strict';
import {getAreaLayerCategories,getAreaLayerCategoryIndex,hitTestArea,planMap,prepareCategoricalAreaLayer,prepareMap,preparePlanarHeatmapLayer,preparePlanarMap,sourceCoordinateToPixel} from '../dist/index.js';

const source={title:'Authored measurement fixture',url:'local:',version:'1',license:'MIT',attribution:'Synthetic'};
function unwrap(result){
  assert.equal(result.status,'ok',result.diagnostic?.message);
  return result.value;
}
function feature(id,x,properties){
  return {type:'Feature',id,properties,geometry:{type:'Polygon',coordinates:[[[x,0],[x+6,0],[x+6,5],[x,5],[x,0]]]}};
}

test('source category colors, hidden classes and insets preserve the actual measurement channel',()=>{
  const categories=[{value:'0',label:'Code zero',color:'#227744'},{value:'high',label:'High',color:'#223355'}];
  const raw={type:'FeatureCollection',features:[
    feature('code',0,{group:'0'}),feature('number',8,{group:0}),
    feature('null',16,{group:null}),feature('island',42,{group:'high'}),
  ]};
  const base=unwrap(prepareMap(raw,{source}));
  const observations=[{featureId:'code',value:null},{featureId:'number',value:0},{featureId:'island',value:80}];
  const layer=unwrap(prepareCategoricalAreaLayer(base,{id:'categories',colorKey:'group',categories,data:observations,missingColor:'#ccbbaa'}));
  assert.equal(layer.map,base);
  assert.equal(getAreaLayerCategories(layer).colorKey,'group');
  assert.deepEqual(getAreaLayerCategories(layer).categories,categories);
  assert.notEqual(getAreaLayerCategories(layer).categories,categories);
  assert.equal(getAreaLayerCategoryIndex(layer,'code'),0);
  assert.equal(getAreaLayerCategoryIndex(layer,'number'),undefined);
  assert.equal(getAreaLayerCategoryIndex(layer,'island'),1);
  const settings={width:600,height:350,areaLayers:[layer],insets:[{id:'east',featureIds:['island'],viewport:{x:68,y:50,width:28,height:45}}]};
  const frame=unwrap(planMap(base,settings));
  const byId=id=>frame.areaLayers[0].features.find(item=>item.id===id);
  assert.deepEqual(['code','number','null'].map(id=>[byId(id).color,byId(id).value,byId(id).availability]),[
    ['#227744',null,'null'],['#ccbbaa',0,'value'],['#ccbbaa',null,'absent'],
  ]);
  const inset=frame.insets[0].frame.areaLayers[0].features.find(item=>item.id==='island');
  assert.equal(inset.color,'#223355');
  assert.equal(inset.value,80);
  assert.equal(inset.properties.group,'high');
  const hidden=unwrap(planMap(base,{...settings,hiddenColorClasses:{layers:{categories:[0,1]}}}));
  assert.equal(hidden.areaLayers[0].features.find(item=>item.id==='code').bounds,undefined);
  assert.equal(hidden.insets[0].frame.areaLayers[0].features.find(item=>item.id==='island').bounds,undefined);
  assert(hidden.areaLayers[0].features.find(item=>item.id==='number').bounds);
  assert.equal(base.features[0].properties.group,'0');
  assert(!Object.isFrozen(categories));
  assert(!Object.isFrozen(observations));
  const duplicate=prepareCategoricalAreaLayer(base,{id:'categories',colorKey:'group',categories:[...categories,categories[0]]});
  assert.equal(duplicate.diagnostic.code,'DUPLICATE_COLOR_CATEGORY');
});

test('fractional planar cells retain declared dimensions and distinguish zero, null and absence',()=>{
  const cells=[{id:'zero',x:0.25,y:0.75,value:0},{id:'null',x:2.5,y:0.75,value:null},{id:'absent',x:5,y:0.75}];
  const base=unwrap(preparePlanarMap({type:'FeatureCollection',features:[]},{source}));
  const layer=unwrap(preparePlanarHeatmapLayer(cells,{id:'field',source,colSize:1.5,rowSize:0.5,colorScale:{missingColor:'#112233'}}));
  assert.equal(layer.map.coordinateSpace,'planar');
  assert.deepEqual(layer.map.features[0].geometry.coordinates[0],[[-0.5,0.5],[1,0.5],[1,1],[-0.5,1],[-0.5,0.5]]);
  assert.deepEqual(layer.values,[{featureId:'zero',value:0},{featureId:'null',value:null}]);
  assert(!Object.hasOwn(layer.map.features[2].properties,'value'));
  const frame=unwrap(planMap(base,{width:600,height:260,areaLayers:[layer]}));
  for(const cell of cells){
    const point=sourceCoordinateToPixel(frame,[cell.x,cell.y]);
    const hit=hitTestArea(frame,point.x,point.y,'field');
    assert.equal(hit?.feature.id,cell.id);
    assert.equal(hit?.feature.value,cell.value??null);
    assert.equal(hit?.feature.availability,cell.id==='zero'?'value':cell.id);
  }
  const gap=sourceCoordinateToPixel(frame,[1.5,0.75]);
  assert.equal(hitTestArea(frame,gap.x,gap.y,'field'),undefined);
  assert.equal(preparePlanarHeatmapLayer(cells,{id:'field',source,colSize:0}).diagnostic.code,'INVALID_CELL_DIMENSION');
  assert.equal(preparePlanarHeatmapLayer([...cells,cells[0]],{id:'field',source}).diagnostic.code,'DUPLICATE_CELL_ID');
});
