import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap,withMapCamera,preparePointLayer,hitTestPoint,hitTestMap,lonLatToPixel,getMapFeature,createProjection} from '../dist/index.js';
const source={title:'Fixture',url:'https://example.org',version:'1',license:'Test',attribution:'Fixture'};
const input={type:'FeatureCollection',features:[{type:'Feature',id:'land',properties:{name:'Land'},geometry:{type:'Polygon',coordinates:[[[-180,-80],[180,-80],[180,80],[-180,80],[-180,-80]],[[-3,-3],[-3,3],[3,3],[3,-3],[-3,-3]]]}}]};
const data=prepareMap(input,{source}).value;
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const plan=options=>unwrap(planMap(data,{width:800,height:460,projection:'equirectangular',...options}));
const points=(points,options={})=>unwrap(preparePointLayer(points,{id:'cities',...options}));

test('camera updates retain projected geometry and invert correctly without eager vertex materialization',()=>{
 const frame=plan(),next=unwrap(withMapCamera(frame,{zoom:4,panX:-25,panY:12}));
 assert.equal(next.layout,frame.layout);assert.equal(next.baseFeatures,frame.baseFeatures);assert.equal(next.baseFeatures[0].polygons,frame.baseFeatures[0].polygons);assert.notEqual(next.features,frame.features);
 const p=lonLatToPixel(next,[175,30]);assert.equal(hitTestMap(next,p.x,p.y)?.id,'land');assert.equal(getMapFeature(next,'missing'),undefined);
 assert.equal(withMapCamera(frame,{zoom:NaN,panX:0,panY:0}).status,'invalid');assert.equal(frame.camera.zoom,1);
});
test('value changes share immutable layout and preserve hole selection under zoom',()=>{
 const first=plan(),next=plan({data:[{featureId:'land',value:0}]});assert.equal(first.layout,next.layout);assert.equal(first.baseFeatures[0].polygons,next.baseFeatures[0].polygons);assert.equal(first.baseFeatures[0].value,null);assert.equal(next.baseFeatures[0].value,0);
 const moved=unwrap(withMapCamera(next,{zoom:2,panX:14,panY:3})),p=lonLatToPixel(moved,[0,0]);assert.equal(hitTestMap(moved,p.x,p.y),undefined);
});
test('prepared point ownership rejects duplicates, invalid coordinates and negative bubble magnitudes',()=>{
 for(const [rows,options] of [[[{id:'a',coordinate:[0,91]}],{}],[[{id:'a',coordinate:[0,0]},{id:'a',coordinate:[1,1]}],{}],[[{id:'a',coordinate:[0,0],value:-1}],{type:'bubble'}]])assert.equal(preparePointLayer(rows,{id:'bad',...options}).status,'invalid');
 const row={id:'a',coordinate:[10,20]},layer=points([row]);row.coordinate[0]=99;assert.equal(layer.points[0].coordinate[0],10);assert(Object.isFrozen(layer.points[0].coordinate));assert.equal(planMap(data,{width:800,height:460,pointLayers:[{...layer}]}).status,'invalid');
});
test('spatial culling retains originals and point selection follows camera',()=>{
 const layer=points([{id:'visible',coordinate:[0,0]},{id:'other-side',coordinate:[150,50]}]),first=plan({pointLayers:[layer]}),next=unwrap(withMapCamera(first,{zoom:16,panX:0,panY:0}));
 assert.equal(layer.points.length,2);assert.equal(next.pointLayers[0].totalCount,2);assert.equal(next.pointLayers[0].visibleCount,1);const p=lonLatToPixel(next,[0,0]);assert.equal(hitTestPoint(next,p.x,p.y)?.id,'visible');assert.equal(hitTestPoint(next,p.x+100,p.y),undefined);
});
test('bubbles scale by area, preserve zero and suppress absent magnitudes',()=>{
 const layer=points([{id:'zero',coordinate:[0,0],value:0},{id:'half',coordinate:[10,10],value:50},{id:'max',coordinate:[20,20],value:100},{id:'null',coordinate:[30,30],value:null}],{type:'bubble',minRadius:2,maxRadius:10,sizeDomain:[0,100]});
 const frame=plan({pointLayers:[layer]}),byId=new Map(frame.pointLayers[0].points.map(p=>[p.id,p]));assert.equal(byId.get('zero').radius,2);assert.equal(byId.get('max').radius,10);assert(Math.abs(byId.get('half').radius**2-52)<1e-10);assert.equal(byId.get('null').radius,0);assert.equal(hitTestPoint(frame,byId.get('null').x,byId.get('null').y),undefined);
});
test('grid clusters retain exact original memberships including overlapping source IDs across layers',()=>{
 const rows=Array.from({length:100},(_,i)=>({id:String(i),coordinate:[10+i/10000,20+i/10000],value:i})),a=points(rows,{cluster:{enabled:true}}),b=points([{id:'0',coordinate:[0,0]}],{id:'other'});
 const frame=plan({pointLayers:[a,b]}),cluster=frame.pointLayers[0].points[0];assert.equal(frame.pointLayers[0].points.length,1);assert.equal(cluster.count,100);assert.deepEqual(new Set(cluster.memberIds),new Set(rows.map(p=>p.id)));assert.equal(cluster.value,4950);assert.equal(frame.pointLayers[1].points[0].id,'0');
 const moved=unwrap(withMapCamera(frame,{zoom:1,panX:10,panY:10}));assert.deepEqual(moved.pointLayers[0].points[0].memberIds,cluster.memberIds);
});
test('colors support multipoint gradients, logarithmic domains, reversal and inclusive classes',()=>{
 const base={data:[{featureId:'land',value:10}],colorScale:{domain:[1,100],type:'logarithmic',stops:[{offset:0,color:'#000000'},{offset:.5,color:'#ff0000'},{offset:1,color:'#ffffff'}]}};
 assert.equal(plan(base).baseFeatures[0].color,'#ff0000');
 assert.equal(plan({...base,data:[{featureId:'land',value:1}],colorScale:{...base.colorScale,reversed:true}}).baseFeatures[0].color,'#ffffff');
 assert.equal(plan({data:[{featureId:'land',value:0}],colorScale:{classes:[{to:0,color:'#112233'},{from:0,color:'#ffffff'}]}}).baseFeatures[0].color,'#112233');
 assert.equal(planMap(data,{width:800,height:460,data:[{featureId:'land',value:0}],colorScale:{type:'logarithmic'}}).status,'invalid');
});
test('Miller projection roundtrips both poles and bounds inverse coordinates',()=>{
 const projection=createProjection('miller');for(const coordinate of [[-180,-90],[0,0],[180,90],[80,70]]){const inverse=projection.inverse(projection.forward(coordinate));assert(inverse);assert(Math.hypot(inverse[0]-coordinate[0],inverse[1]-coordinate[1])<1e-8);}assert.equal(projection.inverse([4,0]),undefined);
});

test('visible point random access matches culling and cluster order while preserving source ownership',async()=>{
 const {getVisiblePointAt}=await import('../dist/index.js'),layer=points([{id:'a',coordinate:[0,0]},{id:'b',coordinate:[.01,.01]},{id:'far',coordinate:[175,70]}]);
 for(const current of [plan({pointLayers:[layer]}),unwrap(withMapCamera(plan({pointLayers:[layer]}),{zoom:16,panX:0,panY:0})),plan({pointLayers:[points(layer.points,{cluster:{enabled:true}})]})]){const frame=current.pointLayers[0];for(let i=0;i<frame.drawCount;i++)assert.deepEqual(getVisiblePointAt(frame,i),frame.points[i]);for(const index of [-1,.5,NaN,frame.drawCount])assert.equal(getVisiblePointAt(frame,index),undefined);}
 assert.equal(layer.points.length,3);assert.equal(layer.points[2].id,'far');
});
