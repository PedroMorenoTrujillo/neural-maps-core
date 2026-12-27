import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,prepareAreaLayer,prepareGeoHeatmapLayer,planMap,withMapCamera,lonLatToPixel,hitTestArea,getAreaFeature} from '../dist/index.js';
const source={title:'Test source',url:'https://example.org',license:'Test',version:'1',attribution:'Test source'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const feature=(id,left=-10,right=10,hole=false)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:[[[left,-10],[right,-10],[right,10],[left,10],[left,-10]],...(hole?[[[-3,-3],[-3,3],[3,3],[3,-3],[-3,-3]]]:[])]}});
const map=unwrap(prepareMap({type:'FeatureCollection',features:[feature('base')]},{source}));
const empty=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source}));
const plan=(data=map,options={})=>unwrap(planMap(data,{width:800,height:460,projection:'equirectangular',...options}));
test('independent area layers retain source IDs, unmatched values, holes and immutable styles',()=>{
 const geographic=unwrap(prepareMap({type:'FeatureCollection',features:[feature('region',-10,10,true),{type:'Feature',id:'no-geometry',properties:{},geometry:null}]},{source}));
 const options={id:'areas',data:[{featureId:'region',value:0},{featureId:'unknown',value:5}],colorScale:{domain:[0,10],colors:['#112233','#ffffff']},style:{stroke:'#123456',dash:[2,3],opacity:.6}};
 const layer=unwrap(prepareAreaLayer(geographic,options));options.style.dash[0]=99;options.colorScale.reversed=true;
 const frame=plan(map,{areaLayers:[layer]});assert.equal(frame.areaLayers[0].features.length,2);assert.deepEqual(frame.areaLayers[0].unmatchedDataIds,['unknown']);assert.equal(frame.areaLayers[0].features[0].color,'#112233');assert.deepEqual(frame.areaLayers[0].style.dash,[2,3]);
 const hole=lonLatToPixel(frame,[0,0]),land=lonLatToPixel(frame,[7,0]);assert.equal(hitTestArea(frame,hole.x,hole.y),undefined);assert.equal(hitTestArea(frame,land.x,land.y)?.feature.id,'region');assert.equal(hitTestArea(frame,land.x,land.y)?.layerId,'areas');
 const moved=unwrap(withMapCamera(frame,{zoom:3,panX:25,panY:12}));assert.equal(moved.areaLayers[0],frame.areaLayers[0]);const after=lonLatToPixel(moved,[7,0]);assert.equal(hitTestArea(moved,after.x,after.y)?.feature.id,'region');assert(getAreaFeature(moved,'areas','region').feature.bounds.right>getAreaFeature(frame,'areas','region').feature.bounds.right);
});
test('affectsMapView is explicit and can fit a layer over an empty base',()=>{
 const geographic=unwrap(prepareMap({type:'FeatureCollection',features:[feature('remote',140,160)]},{source}));
 const off=unwrap(prepareAreaLayer(geographic,{id:'remote'})),on=unwrap(prepareAreaLayer(geographic,{id:'remote',affectsMapView:true}));
 const original=plan(),ignored=plan(map,{areaLayers:[off]}),combined=plan(map,{areaLayers:[on]}),only=plan(empty,{areaLayers:[on]});assert.equal(original.transform.scale,ignored.transform.scale);assert(combined.transform.scale<original.transform.scale);assert(only.areaLayers[0].features[0].bounds.right<=only.width);assert(only.areaLayers[0].features[0].bounds.left>=0);
});
test('geoheatmap cells split at the seam, clip poles and preserve original measurements',()=>{
 const rows=[{id:'seam',coordinate:[179,20],value:0},{id:'polar',coordinate:[0,90],value:null}],before=JSON.stringify(rows),layer=unwrap(prepareGeoHeatmapLayer(rows,{id:'heat',source,colSize:4,rowSize:6,affectsMapView:true}));
 assert.equal(JSON.stringify(rows),before);assert.deepEqual(layer.cellData,rows.map(r=>({...r,name:r.id})));assert.equal(layer.map.features[0].properties.kind,'derived-measurement-cell');const frame=plan(empty,{areaLayers:[layer]});assert.equal(frame.areaLayers[0].features[0].polygons.length,2);assert.equal(frame.areaLayers[0].features[0].value,0);assert.equal(frame.areaLayers[0].features[1].value,null);assert(layer.map.features[1].geometry.coordinates.flat().every(p=>p[1]<=90));assert.equal(frame.baseFeatures.length,0);
});
test('wide cells retain their configured width rather than reversing across the short seam',()=>{
 for(const width of [90,200,270,360]){const layer=unwrap(prepareGeoHeatmapLayer([{id:'cell',coordinate:[0,0],value:1}],{id:'heat',source,colSize:width,rowSize:10})),frame=plan(map,{areaLayers:[layer]}),a=lonLatToPixel(frame,[-width/2,0]),b=lonLatToPixel(frame,[width/2,0]),bounds=frame.areaLayers[0].features[0].bounds;assert(Math.abs((bounds.right-bounds.left)-(b.x-a.x))<1e-7,String(width));}
});
test('invalid or unowned area layers do not create geometry',()=>{
 assert.equal(prepareAreaLayer(map,{id:'bad',style:{dash:[0,0]}}).status,'invalid');assert.equal(prepareGeoHeatmapLayer([{id:'a',coordinate:[0,91],value:1}],{id:'bad',source}).status,'invalid');assert.equal(prepareGeoHeatmapLayer([{id:'a',coordinate:[0,0],value:1},{id:'a',coordinate:[1,1],value:2}],{id:'bad',source}).status,'invalid');
 const layer=unwrap(prepareAreaLayer(map,{id:'a'}));assert.equal(planMap(map,{width:800,height:460,areaLayers:[{...layer}]}).status,'invalid');assert.equal(planMap(map,{width:800,height:460,areaLayers:[layer,layer]}).status,'invalid');
});
