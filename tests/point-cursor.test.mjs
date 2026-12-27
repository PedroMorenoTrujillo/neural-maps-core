import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,preparePointLayer,planMap,withMapCamera,getVisiblePointAt,getVisiblePointIndex} from '../dist/index.js';
const source={title:'Fixture',url:'local:',version:'1',license:'MIT',attribution:'Fixture'};
const base=prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'world',properties:{},geometry:{type:'Polygon',coordinates:[[[-180,-85],[180,-85],[180,85],[-180,85],[-180,-85]]]}}]},{source}).value;
const planned=layer=>planMap(base,{width:800,height:460,projection:'equirectangular',pointLayers:[layer]}).value;
test('visible point cursor reverses original ID lookups across culling without building frame.points',()=>{
 const rows=Array.from({length:10000},(_,i)=>({id:'original-'+i,coordinate:[i%350-175,Math.floor(i/350)*5-70]}));
 const layer=preparePointLayer(rows,{id:'source'}).value,frame=planned(layer),points=frame.pointLayers[0];
 for(let i=0;i<points.drawCount;i+=137){const point=getVisiblePointAt(points,i);assert.equal(getVisiblePointIndex(points,point.id),i);}
 assert.equal(getVisiblePointIndex(points,'missing'),undefined);assert.equal(getVisiblePointIndex({},'original-0'),undefined);
 const zoomed=withMapCamera(frame,{zoom:8,panX:0,panY:0}).value.pointLayers[0];assert(zoomed.drawCount<points.drawCount);
 const originalIds=new Set(rows.map(row=>row.id));for(let i=0;i<zoomed.drawCount;i+=19){const point=getVisiblePointAt(zoomed,i);assert(originalIds.has(point.id));assert.equal(getVisiblePointIndex(zoomed,point.id),i);}
 assert.equal(getVisiblePointIndex(zoomed,'original-0'),undefined);assert.equal(getVisiblePointIndex(points,'original-0'),0);
});
test('cluster cursors address the displayed aggregate while originals remain in the prepared source',()=>{
 const rows=[{id:'a',coordinate:[.01,.01]},{id:'b',coordinate:[.011,.011]},{id:'c',coordinate:[.012,.012]}],layer=preparePointLayer(rows,{id:'source',cluster:{enabled:true,gridSize:80,minPoints:2}}).value,frame=planned(layer).pointLayers[0];
 const cluster=getVisiblePointAt(frame,0);assert.equal(cluster.count,3);assert.equal(getVisiblePointIndex(frame,cluster.id),0);assert.equal(getVisiblePointIndex(frame,'a'),undefined);assert.deepEqual(layer.points.map(row=>row.id),['a','b','c']);
});
