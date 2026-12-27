import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjection, getMapPoint, getPreparedPoint, getPreparedPointAvailability,
  hitTestMap, hitTestPoint, lonLatToPixel, mapViewPixel, patchPointLayer, planMap,
  prepareMap, preparePlanarMap, preparePointLayer, preparePositionedPointLayer,
  projectedToPixel, registerProjection, sourceCoordinateToPixel, visitPointLayer,
  withInsetCamera, withMapCamera
} from '../dist/index.js';

const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result.diagnostic));
  return result.value;
};
const source={title:'Original geometry',url:'local:',license:'Fixture',version:'1',attribution:'Original'};
const rectangle=(west,south,east,north)=>[[west,south],[east,south],[east,north],[west,north],[west,south]];
const polygon=(id,rings)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Polygon',coordinates:rings}});
const raw={type:'FeatureCollection',features:[
  polygon('main',[rectangle(-40,-40,40,40),rectangle(-5,-5,5,5).toReversed()]),
  polygon('island',[rectangle(80,0,100,20)])
]};
const map=ok(prepareMap(raw,{source}));
const options={width:800,height:460,projection:'equirectangular'};
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} and ${b}`);
const aligned=(point,pixel,offset={x:0,y:0})=>{
  near(point.x,pixel.x+offset.x);
  near(point.y,pixel.y+offset.y);
};
const get=(frame,id,viewId)=>getMapPoint(frame,'placed',id,viewId);

test('projected source positions use exact XY in their model and reproject from validated WGS84 in a new model',()=>{
  const projection={name:'mercator',centralMeridian:12},input=createProjection(projection).forward([-17,35]);
  const rows=[
    {id:'xy',name:'Original projected',placement:{type:'projected',coordinate:[...input],projection},value:0},
    {id:'wgs84',coordinate:[-5,25]}
  ];
  const layer=ok(preparePositionedPointLayer(rows,{id:'placed'})),row=getPreparedPoint(layer,'xy');
  assert.deepEqual(row.placement.coordinate,input);
  assert.equal(row.placement.projection,createProjection(projection));
  near(row.coordinate[0],-17);
  near(row.coordinate[1],35);
  assert.equal(getPreparedPointAvailability(layer,'xy'),'value');
  assert.equal(getPreparedPointAvailability(layer,'wgs84'),'absent');
  assert(!Object.isFrozen(rows[0].placement.coordinate));
  assert(!Object.isFrozen(projection));
  rows[0].placement.coordinate[0]=999;
  projection.centralMeridian=999;
  for(const target of [row.placement.projection,'equalEarth',{name:'orthographic',rotation:[-30,20,35]}]){
    const frame=ok(planMap(map,{...options,projection:target,pointLayers:[layer]})),point=get(frame,'xy');
    const pixel=target===row.placement.projection?projectedToPixel(frame,input):lonLatToPixel(frame,[-17,35]);
    aligned(point,pixel);
    assert.equal(point.placement,row.placement);
    assert.equal(hitTestPoint(frame,point.x,point.y,0)?.id,'xy');
  }
});

test('source region anchors respect holes, and per-glyph offsets agree in streamed geometry, picking and camera updates',()=>{
  const offset={x:32,y:-21};
  const layer=ok(preparePositionedPointLayer([
    {id:'region',placement:{type:'region',id:'main',offset},value:6},
    {id:'island',placement:{type:'region',id:'island',offset:{x:7,y:9}},value:3}
  ],{id:'placed',type:'bubble',minRadius:5,maxRadius:12},map));
  const bound=getPreparedPoint(layer,'region');
  const initial=ok(planMap(map,{...options,pointLayers:[layer],insets:[
    {id:'islands',featureIds:['island'],projection:'mercator',viewport:{x:550,y:20,width:220,height:220,units:'pixels'}}
  ]}));
  const unshifted=lonLatToPixel(initial,bound.coordinate);
  assert.equal(hitTestMap(initial,unshifted.x,unshifted.y)?.id,'main');
  for(const frame of [initial,ok(withMapCamera(initial,{zoom:1.3,panX:-17,panY:12}))]){
    const point=get(frame,'region'),pixel=lonLatToPixel(frame,bound.coordinate,'main');
    aligned(point,pixel,offset);
    assert.equal(hitTestPoint(frame,pixel.x,pixel.y,0),undefined);
    assert.equal(hitTestPoint(frame,point.x,point.y,0)?.id,'region');
    const visits=[];
    visitPointLayer(frame.pointLayers[0],(x,y,_radius,_color,_alpha,_stroke,_width,_count,_symbol,_rotation,id)=>visits.push({id,x,y}));
    aligned(visits.find(item=>item.id==='region'),point);
  }
  for(const frame of [initial,ok(withInsetCamera(initial,'islands',{zoom:1.8,panX:18,panY:-8}))]){
    const view=frame.insets[0],point=get(frame,'island','islands'),row=getPreparedPoint(layer,'island');
    assert.equal(get(frame,'island','main'),undefined);
    const childPosition=lonLatToPixel(view.frame,row.coordinate,'main');
    aligned(point,mapViewPixel(frame,'islands',{x:childPosition.x+7,y:childPosition.y+9}));
    assert.equal(hitTestPoint(frame,point.x,point.y,0)?.viewId,'islands');
  }
  const patched=ok(patchPointLayer(layer,[{id:'region',value:8,color:'#00aabb'}]));
  assert.equal(getPreparedPoint(patched,'region').placement,bound.placement);
  assert.equal(getPreparedPoint(patched,'region').value,8);
  assert.equal(patchPointLayer(layer,[{id:'region',coordinate:[13,25]}]).diagnostic.code,'POINT_PLACEMENT_REBIND_REQUIRED');
  assert.deepEqual(getPreparedPoint(layer,'region').value,6);
});

test('a positioned point can move into or out of the visible query without changing its source position',()=>{
  const projection=createProjection('equirectangular'),projected=projection.forward([-40,0]),baseFrame=ok(planMap(map,options));
  const base=projectedToPixel(baseFrame,projected);
  assert(base.x>0);
  const layer=ok(preparePositionedPointLayer([
    {id:'outside',placement:{type:'projected',coordinate:projected,projection,offset:{x:-base.x-48,y:0}}},
    {id:'inside',placement:{type:'projected',coordinate:projected,projection,offset:{x:250,y:0}}}
  ],{id:'placed',radius:6,maxRadius:6,cluster:{enabled:true,minPoints:3}}));
  const frame=ok(planMap(map,{...options,pointLayers:[layer]})),within=get(frame,'inside');
  assert.deepEqual(frame.pointLayers[0].points.map(point=>point.id),['inside']);
  aligned(within,base,{x:250,y:0});
  assert.equal(hitTestPoint(frame,within.x,within.y,0)?.id,'inside');
});

test('positioned inputs resolve exact native planar units and reject missing, inconsistent or ambiguous placements',()=>{
  const planar=ok(preparePlanarMap(polygon('building',[rectangle(10000,20000,10200,20200)]),{source}));
  const layer=ok(preparePositionedPointLayer([
    {id:'xy',placement:{type:'projected',coordinate:[10020,20040],projection:'planar'}},
    {id:'region',placement:{type:'region',id:'building',offset:{x:11,y:0}}}
  ],{id:'placed',coordinateSpace:'planar'},planar));
  const frame=ok(planMap(planar,{width:640,height:400,pointLayers:[layer]}));
  assert.deepEqual(getPreparedPoint(layer,'xy').coordinate,[10020,20040]);
  aligned(get(frame,'region'),sourceCoordinateToPixel(frame,[10100,20100]),{x:11,y:0});
  assert.equal(preparePointLayer([{id:'wrong',coordinate:[0,0],placement:{type:'region',id:'main'}}],{id:'p'}).diagnostic.code,'POINT_PLACEMENT_UNSUPPORTED');
  const invalid=(row,code,source)=>assert.equal(preparePositionedPointLayer([{id:'p',...row}],{id:'p'},source).diagnostic.code,code);
  invalid({placement:{type:'projected',coordinate:[4,4],projection:'orthographic'}},'UNRESOLVABLE_PROJECTED_POINT');
  invalid({placement:{type:'projected',coordinate:[0,0]}},'POINT_PROJECTION_REQUIRED');
  invalid({placement:{type:'projected',coordinate:[0,0],projection:'planar'}},'COORDINATE_SPACE_MISMATCH');
  invalid({placement:{type:'region',id:'main'}},'POINT_REGION_SOURCE_REQUIRED');
  invalid({placement:{type:'region',id:'unknown'}},'UNKNOWN_POINT_REGION',map);
  invalid({placement:{type:'region',id:'main',offset:{x:Infinity,y:0}}},'INVALID_NUMBER',map);
  invalid({coordinate:[20,20],placement:{type:'region',id:'main'}},'AMBIGUOUS_POINT_POSITION',map);
  const remove=registerProjection('incorrect-point-inverse',()=>({forward:([x,y])=>[x,y],inverse:()=>[0,0]}));
  try{invalid({placement:{type:'projected',coordinate:[7,7],projection:'incorrect-point-inverse'}},'UNRESOLVABLE_PROJECTED_POINT');}
  finally{remove();}
});
