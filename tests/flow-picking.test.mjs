import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,prepareRouteLayer,planMap,hitTestRoute,withMapCamera} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const data=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source:{title:'Test',url:'local:',license:'Test',version:'1',attribution:'Synthetic flow fixture'}}));
const point=(curve,t)=>{const {start:a,control:c,end:b}=curve,u=1-t;return {x:u*u*a.x+2*u*t*c.x+t*t*b.x,y:u*u*a.y+2*u*t*c.y+t*t*b.y};};
const frame=(curvature=1.7)=>unwrap(planMap(data,{width:800,height:480,projection:'equirectangular',zoomLimits:[.5,1_000_000],routeLayers:[unwrap(prepareRouteLayer([{id:'flow',coordinates:[[-60,-20],[60,30]],value:1}],{id:'links',type:'flow',curvature,minWidth:2,maxWidth:2,markerEnd:'none'}))]}));
test('flow picking follows the actual quadratic at extreme zoom, not chords between 32 samples',()=>{
 const initial=frame(),zoomed=unwrap(withMapCamera(initial,{zoom:1_000_000,panX:10,panY:-20})),route=zoomed.routeLayers[0].routes[0],curve=route.curves[0];
 for(const t of [.000123,.123456,.498765,.912345,1]){const p=point(curve,t);assert.equal(hitTestRoute(zoomed,p.x,p.y,0)?.id,'flow','t='+t);assert(p.x>=route.bounds.left-1e-6&&p.x<=route.bounds.right+1e-6);assert(p.y>=route.bounds.top-1e-6&&p.y<=route.bounds.bottom+1e-6);}
 const a=route.lines[0][3],b=route.lines[0][4],chord={x:(a.x+b.x)/2,y:(a.y+b.y)/2};assert.equal(hitTestRoute(zoomed,chord.x,chord.y,0),undefined);
});
test('linear, reversed and coincident quadratic flows retain endpoint picking',()=>{
 for(const curvature of [0,-2,2]){const initial=frame(curvature),route=initial.routeLayers[0].routes[0];for(const t of [0,.2,.5,.9,1]){const p=point(route.curves[0],t);assert.equal(hitTestRoute(initial,p.x,p.y,0)?.id,'flow');}}
 const zero=unwrap(prepareRouteLayer([{id:'absent',coordinates:[[0,0],[20,20]],value:null}],{id:'null',type:'flow'})),f=unwrap(planMap(data,{width:800,height:480,routeLayers:[zero]})),p=f.routeLayers[0].routes[0].lines[0][0];assert.equal(hitTestRoute(f,p.x,p.y),undefined);
});
