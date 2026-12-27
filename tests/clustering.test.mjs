import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,preparePointLayer,planMap,withMapCamera,hitTestPoint} from '../dist/index.js';
const source={title:'Fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Synthetic data'};
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const map=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'extent',properties:{},geometry:{type:'MultiPoint',coordinates:[[-180,-80],[180,80]]}}]},{source}));
const rows=Array.from({length:80},(_,i)=>({id:String(i),coordinate:[-130+(i%4)*70+(i%5)/50,-45+Math.floor(i/4)%3*40+(i%7)/50],value:i}));
const planned=(layer,options={})=>unwrap(planMap(map,{width:800,height:460,projection:'equirectangular',pointLayers:[layer],...options}));
const members=frame=>frame.pointLayers[0].points.flatMap(p=>p.memberIds);
test('grid, kmeans, optimized and automatic clustering each partition all original points',()=>{
 for(const algorithm of ['grid','kmeans','optimizedKmeans','auto']){const layer=unwrap(preparePointLayer(rows,{id:'data',cluster:{enabled:true,algorithm,distance:40,iterations:10,minPoints:3,threshold:50}})),first=planned(layer),ids=members(first);assert.equal(ids.length,rows.length);assert.deepEqual(new Set(ids),new Set(rows.map(r=>r.id)));assert(first.pointLayers[0].drawCount<rows.length);
   const pan=unwrap(withMapCamera(first,{zoom:1,panX:8,panY:3}));assert.deepEqual(pan.pointLayers[0].points.map(p=>p.memberIds),first.pointLayers[0].points.map(p=>p.memberIds));
   for(const zoom of [1.25,2,.9]){const moved=unwrap(withMapCamera(first,{zoom,panX:0,panY:0})),visible=members(moved);assert.equal(visible.length,new Set(visible).size);assert(visible.every(id=>rows.some(r=>r.id===id)));}
   if(algorithm==='auto')assert.equal(first.pointLayers[0].clusterAlgorithm,'grid');
 }
});
test('automatic strategy honors threshold and style zones without replacing membership IDs',()=>{
 const nearby=Array.from({length:10},(_,i)=>({id:'city-'+i,coordinate:[10+i/10000,20+i/10000],value:i})),layer=unwrap(preparePointLayer(nearby,{id:'data',cluster:{enabled:true,algorithm:'auto',threshold:20,zones:[{from:2,to:20,color:'#112233',radius:42}]}})),frame=planned(layer),point=frame.pointLayers[0].points[0];assert.equal(frame.pointLayers[0].clusterAlgorithm,'kmeans');assert.equal(point.radius,42);assert.equal(point.color,'#112233');assert.equal(point.value,45);assert.equal(hitTestPoint(frame,point.x+40,point.y)?.count,10);
});
test('custom algorithms get immutable projected coordinates and must retain every source point once',()=>{
 let called=0;const callback=(points,context)=>{called++;assert(Object.isFrozen(points));assert(Object.isFrozen(points[0]));assert(context.scale>0);return [points.map(p=>p.id)];};
 const layer=unwrap(preparePointLayer(rows,{id:'data',cluster:{enabled:true,algorithm:'custom',customAlgorithm:callback}})),frame=planned(layer);assert.equal(frame.pointLayers[0].drawCount,1);assert.equal(frame.pointLayers[0].points[0].count,80);assert.deepEqual(members(frame),rows.map(r=>r.id));unwrap(withMapCamera(frame,{zoom:1,panX:1,panY:1}));assert.equal(called,1,'Panning must reuse the custom cluster result.');
 for(const bad of [()=>[['unknown']],()=>[[rows[0].id],[rows[0].id]],()=>[[rows[0].id]],()=>[[]]]){const broken=unwrap(preparePointLayer(rows,{id:'bad',cluster:{enabled:true,algorithm:'custom',customAlgorithm:bad}}));assert.equal(planMap(map,{width:800,height:460,pointLayers:[broken]}).status,'invalid');}
});
test('cluster settings reject fractional iterations, unsupported algorithms and callbacks',()=>{
 for(const cluster of [{enabled:true,algorithm:'unknown'},{enabled:true,iterations:1.5},{enabled:true,algorithm:'custom'},{enabled:true,customAlgorithm:'invalid'},{enabled:true,zones:[{from:10,to:2}]}])assert.equal(preparePointLayer(rows,{id:'bad',cluster}).status,'invalid');
});
