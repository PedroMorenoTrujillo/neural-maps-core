import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,prepareGeoHeatmapLayer,planMap} from '../dist/index.js';
const source={title:'Source cells',url:'local:',version:'1',license:'MIT',attribution:'Fixture'},base=prepareMap({type:'FeatureCollection',features:[]},{source}).value;
const cells=[{id:'a',coordinate:[0,0],value:10},{id:'b',coordinate:[2,0],value:20},{id:'c',coordinate:[4,0],value:30}];
test('explicit geoheatmap measurements override values without changing source cells or geometry',()=>{
 const result=prepareGeoHeatmapLayer(cells,{id:'grid',source,data:[{featureId:'a',value:50},{featureId:'b',value:0},{featureId:'c',value:null},{featureId:'unmatched',value:99}]});assert.equal(result.status,'ok');const layer=result.value;
 assert.deepEqual(layer.cellData.map(cell=>cell.value),[10,20,30]);assert.deepEqual(cells.map(cell=>cell.value),[10,20,30]);assert.equal(layer.map.features[0].properties.value,10);
 const frame=planMap(base,{width:800,height:460,areaLayers:[layer]});assert.equal(frame.status,'ok');assert.deepEqual(frame.value.areaLayers[0].features.map(feature=>[feature.value,feature.availability]),[[50,'value'],[0,'value'],[null,'null']]);assert.deepEqual(frame.value.areaLayers[0].unmatchedDataIds,['unmatched']);assert.deepEqual(layer.map.features.map(feature=>feature.id),['a','b','c']);
});
test('explicit empty measurements retain source cells as absent while omitted data uses source measurements',()=>{
 const empty=prepareGeoHeatmapLayer(cells,{id:'grid',source,data:[]}),defaults=prepareGeoHeatmapLayer(cells,{id:'grid',source});assert.equal(empty.status,'ok');assert.equal(defaults.status,'ok');assert.deepEqual(empty.value.cellData,defaults.value.cellData);assert.deepEqual(empty.value.map.features.map(feature=>feature.geometry),defaults.value.map.features.map(feature=>feature.geometry));
 const missing=planMap(base,{width:800,height:460,areaLayers:[empty.value]}).value.areaLayers[0];assert(missing.features.every(feature=>feature.value===null&&feature.availability==='absent'));assert.deepEqual(defaults.value.values.map(row=>row.value),[10,20,30]);
});
test('cell dimensions remain explicit when geographic clipping changes the apparent polygon height',()=>{
 const result=prepareGeoHeatmapLayer([{id:'polar',coordinate:[179,89],value:10}],{id:'grid',source,colSize:5,rowSize:4});assert.equal(result.status,'ok');assert.deepEqual(result.value.cellSize,[5,4]);assert(Object.isFrozen(result.value.cellSize));assert.equal(result.value.cellData[0].coordinate[1],89);
 const coordinates=result.value.map.features[0].geometry.coordinates[0];assert.equal(Math.max(...coordinates.map(point=>point[1])),90);assert.equal(Math.min(...coordinates.map(point=>point[1])),87);assert.deepEqual(result.value.cellSize,[5,4]);
});
