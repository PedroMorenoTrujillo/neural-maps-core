import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareRouteLayer,prepareFlowLayer,prepareMap,planMap,hitTestRoute,withMapCamera} from '../dist/index.js';
import {planRouteLayers} from '../dist/routes.js';
import {hitPlannedRoute} from '../dist/route-hit.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
// Independent normalized-coordinate reference: rectangles plus circular ends
// form the round stroke's Minkowski sum. It does not call production kernels.
function minkowski(route,point,tolerance){
  if(route.width<=0||route.opacity<=0)return false;const radius=route.width/2+tolerance;
  for(const line of route.lines){
    for(const vertex of line)if(Math.hypot(point.x-vertex.x,point.y-vertex.y)<=radius)return true;
    for(let index=1;index<line.length;index++){const a=line[index-1],b=line[index],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);if(!length)continue;const along=((point.x-a.x)*dx+(point.y-a.y)*dy)/length,across=Math.abs((point.x-a.x)*dy-(point.y-a.y)*dx)/length;if(along>=0&&along<=length&&across<=radius)return true;}
  }return false;
}
test('round stroke fastpath agrees with independent Minkowski tracking across seeded source paths and tolerances',()=>{
  let state=731723,comparisons=0;const random=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const paths=[[[0,0],[0,0]],[[-10,0],[0,0],[0,0],[10,0]],[[-10,-10],[10,10],[-10,10],[10,-10]],[[-10,-10],[10,-10],[10,10],[-10,-10]],...Array.from({length:20},()=>Array.from({length:10},()=>[random()*120-60,random()*100-50]))];
  for(let index=0;index<paths.length;index++){
    const width=index%7===0?0:random()*30+.1,opacity=index%11===0?0:.8,layer=ok(prepareRouteLayer([{id:'original-'+index,coordinates:paths[index]}],{id:'routes',width,opacity,dash:index%2?[0,3,1,5]:[],lineCap:'round',lineJoin:'round'})),route=planRouteLayers([layer],'equirectangular',{scale:100,offsetX:1000000,offsetY:-1000000})[0].routes[0];
    for(let query=0;query<1000;query++){const tolerance=query%3,point={x:1000000+(random()-.5)*300,y:-1000000+(random()-.5)*220};assert.equal(hitPlannedRoute(route,point,tolerance),minkowski(route,point,tolerance),`source ${index}, query ${query}`);comparisons++;}
    for(const line of route.lines)for(const vertex of line)for(const offset of [-1,0,1]){const point={x:vertex.x+offset*width/4,y:vertex.y};assert.equal(hitPlannedRoute(route,point,0),minkowski(route,point,0));comparisons++;}
  }
  assert(comparisons>=24000);
});
test('fastpath retains sourced end-marker hits, hollow/hidden heads, opacity and continuous dash gaps',()=>{
  const planned=options=>planRouteLayers([ok(prepareRouteLayer([{id:'source',coordinates:[[-10,0],[10,0]]}],{id:'routes',width:1,dash:[0,10000],endMarker:{type:'arrow',width:40,height:40,fill:'#112233'},...options}))],'equirectangular',{scale:100,offsetX:200,offsetY:200})[0].routes[0],route=planned({}),tip=route.endMarker.polygon[0],p={x:tip.x-20,y:tip.y+3};assert.equal(hitPlannedRoute(route,p,0),true);assert.equal(minkowski(route,p,0),false);
  assert.equal(hitPlannedRoute(planned({endMarker:{type:'arrow',width:40,height:40,fill:'none',stroke:'none'}}),p,0),false);assert.equal(hitPlannedRoute(planned({opacity:0}),p,0),false);const midpoint={x:(route.lines[0][0].x+route.lines[0].at(-1).x)/2,y:200};assert.equal(hitPlannedRoute(route,midpoint,0),true);
});
test('quadratic flows still use exact distance before the polyline fastpath at extreme zoom',()=>{
  const data=ok(prepareMap({type:'FeatureCollection',features:[]},{source:{title:'Original',url:'local:',license:'Test',version:'0',attribution:'Own numerical source'}})),layer=ok(prepareFlowLayer([{id:'flow',from:[-60,-20],to:[60,30],weight:1}],{id:'flows',curvature:1.7,minWidth:2,maxWidth:2,markerEnd:'none'})),initial=ok(planMap(data,{width:800,height:480,projection:'equirectangular',zoomLimits:[.5,1000000],routeLayers:[layer]})),frame=ok(withMapCamera(initial,{zoom:1000000,panX:10,panY:-20})),route=frame.routeLayers[0].routes[0],curve=route.curves[0];
  for(const t of [.000123,.123456,.498765,.912345,1]){const u=1-t,p={x:u*u*curve.start.x+2*u*t*curve.control.x+t*t*curve.end.x,y:u*u*curve.start.y+2*u*t*curve.control.y+t*t*curve.end.y};assert.equal(hitTestRoute(frame,p.x,p.y,0)?.id,'flow');}
  const a=route.lines[0][3],b=route.lines[0][4];assert.equal(hitTestRoute(frame,(a.x+b.x)/2,(a.y+b.y)/2,0),undefined);
});
