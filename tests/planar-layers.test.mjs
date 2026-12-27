import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePlanarMap,prepareMap,preparePointLayer,prepareRouteLayer,prepareFlowLayer,rebindFlowLayer,patchPointLayer,prepareRegionBubbleLayer,planMap,withMapCamera,sourceCoordinateToPixel,pixelToSourceCoordinate,pixelToLonLat,getMapPoint,getMapRoute,hitTestPoint,hitTestRoute,queryMapItems,prepareMapAnchor,resolveMapAnchor,getPreparedPointAvailability,getPreparedRouteAvailability,registerProjection,createProjection,prepareTileLayer} from '../dist/index.js';
import {pointLayerBounds,planPointLayers} from '../dist/points.js';
import {routeLayerBounds,planRouteLayers} from '../dist/routes.js';
const ok=r=>{assert.equal(r.status,'ok',r.diagnostic?.code+': '+r.diagnostic?.message);return r.value;};
const code=(r,c)=>{assert.equal(r.status,'invalid');assert.equal(r.diagnostic.code,c);};
const source={title:'Authored source',url:'local:',license:'Test',version:'1',attribution:'Original'};
const empty={type:'FeatureCollection',features:[]};
const map=ok(preparePlanarMap(empty,{source})),geo=ok(prepareMap(empty,{source}));
const points=(rows,options={})=>ok(preparePointLayer(rows,{id:'p',coordinateSpace:'planar',affectsMapView:true,...options}));
const route=(rows,options={})=>ok(prepareRouteLayer(rows,{id:'r',coordinateSpace:'planar',affectsMapView:true,...options}));
const plan=options=>ok(planMap(map,{width:800,height:480,...options}));
const near=(a,b,t=1e-7)=>assert(Math.abs(a-b)<=t,`${a} != ${b}`);

test('explicit source-space tags preserve exact planar coordinates and geographic defaults',()=>{
 const rows=[{id:'a',coordinate:[190,95],value:0},{id:'b',coordinate:[200,-120],value:null},{id:'c',coordinate:[210,0]}],p=points(rows),r=route([{id:'r',coordinates:[[190,95],[210,-120]]}]);
 assert.equal(p.coordinateSpace,'planar');assert.equal(r.coordinateSpace,'planar');assert.deepEqual(p.points.map(p=>p.coordinate),rows.map(p=>p.coordinate));
 assert.deepEqual(p.points.map(row=>getPreparedPointAvailability(p,row.id)),['value','null','absent']);assert.equal(ok(preparePointLayer([],{id:'geo'})).coordinateSpace,'geographic');code(preparePointLayer(rows,{id:'geo'}),'COORDINATE_RANGE');code(prepareRouteLayer([{id:'r',coordinates:[[190,95],[210,-120]]}],{id:'geo'}),'COORDINATE_RANGE');assert.equal(Object.isFrozen(rows),false);
});

test('point-only planar source fits, queries and round-trips without WGS metadata',()=>{
 const p=points([{id:'a',coordinate:[2000,-3000],value:0},{id:'b',coordinate:[4000,2000],value:null}]),frame=plan({pointLayers:[p]});
 assert.equal(frame.pointLayers[0].coordinateSpace,'planar');const original=sourceCoordinateToPixel(frame,[2000,-3000]),item=getMapPoint(frame,'p','a');near(item.x,original.x);near(item.y,original.y);assert.equal(hitTestPoint(frame,item.x,item.y,0).id,'a');
 const result=ok(queryMapItems(frame,item.x,item.y,{kinds:['point'],tolerance:0}));assert.equal(result.coordinateSpace,'planar');assert.deepEqual(result.items[0].sourceCoordinate,[2000,-3000]);assert.equal(result.items[0].availability,'value');assert.equal(result.items[0].sourceValue,0);
 const inverse=pixelToSourceCoordinate(frame,item.x,item.y);near(inverse[0],2000);near(inverse[1],-3000);assert.equal(pixelToLonLat(frame,item.x,item.y),undefined);
 const next=ok(withMapCamera(frame,{zoom:.75,panX:12,panY:-20})),np=getMapPoint(next,'p','a');assert.deepEqual(np.coordinate,[2000,-3000]);assert.strictEqual(next.layout,frame.layout);
 assert.equal(Object.isFrozen(p),true);assert.equal(Object.isFrozen(p.points[0].coordinate),true);
});

test('planar lines do not wrap or add angular densification vertices',()=>{
 const rows=[{id:'crossing',coordinates:[[170,120],[200,130],[220,140]],value:0}],r=route(rows),frame=plan({routeLayers:[r]});
 assert.equal(frame.routeLayers[0].coordinateSpace,'planar');const rendered=getMapRoute(frame,'r','crossing');assert.equal(rendered.lines.length,1);assert.equal(rendered.lines[0].length,3);assert.deepEqual(r.routes[0].coordinates,rows[0].coordinates);
 const p=sourceCoordinateToPixel(frame,[200,130]);assert.equal(hitTestRoute(frame,p.x,p.y,0).id,'crossing');assert.equal(getPreparedRouteAvailability(r,'crossing'),'value');
});

test('mixed spaces reject even small numeric pairs and hidden/nonfitting layers',()=>{
 const p=points([{id:'a',coordinate:[0,0]}],{affectsMapView:false}),r=route([{id:'a',coordinates:[[0,0],[1,1]]}],{affectsMapView:false}),gp=ok(preparePointLayer([{id:'g',coordinate:[0,0]}],{id:'g'}));
 for(const options of [{pointLayers:[p]},{routeLayers:[r]}])code(planMap(geo,{width:800,height:480,...options,hiddenLayers:options.pointLayers?['p']:['r']}),'COORDINATE_SPACE_MISMATCH');
 code(planMap(map,{width:800,height:480,pointLayers:[gp]}),'COORDINATE_SPACE_MISMATCH');
 for(const fn of [()=>pointLayerBounds([p],'equirectangular'),()=>routeLayerBounds([r],'equirectangular'),()=>planPointLayers([p],'equirectangular',{scale:1,offsetX:0,offsetY:0},800,480),()=>planRouteLayers([r],'equirectangular',{scale:1,offsetX:0,offsetY:0})])assert.throws(fn,e=>e.code==='COORDINATE_SPACE_MISMATCH');
});

test('mismatch precedes custom forward callbacks',()=>{
 let calls=0;const remove=registerProjection('planar-spy',()=>({coordinateSpace:'planar',clip:'none',forward:p=>{calls++;return p;},inverse:p=>p}));
 try{const p=ok(preparePointLayer([{id:'a',coordinate:[0,0]}],{id:'geo'}));code(planMap(map,{width:800,height:480,projection:'planar-spy',pointLayers:[p]}),'COORDINATE_SPACE_MISMATCH');assert.equal(calls,0);}finally{remove();}
});

test('planar markers have an explicit immutable basis and source values',()=>{
 const input={id:'m',name:'Native XY',coordinateSpace:'planar',coordinate:[2000,-3000],value:0},frame=plan({viewBounds:{left:1000,top:-4000,right:3000,bottom:-2000},markers:[input]});
 assert.equal(frame.markers[0].coordinateSpace,'planar');assert.deepEqual(frame.markers[0].coordinate,input.coordinate);assert.equal(frame.markers[0].value,0);assert.equal(Object.isFrozen(input),false);input.coordinate[0]=5;assert.deepEqual(frame.markers[0].coordinate,[2000,-3000]);
 code(planMap(map,{width:800,height:480,markers:[{id:'m',name:'No implicit basis',coordinate:[0,0]}]}),'COORDINATE_SPACE_MISMATCH');
 const gf=ok(planMap(geo,{width:800,height:480,markers:[{id:'m',name:'Geo',coordinate:[0,0]}]}));assert.equal(gf.markers[0].coordinateSpace,'geographic');
});

test('planar coordinate patches preserve source basis and reject invalid units',()=>{
 const p=points([{id:'a',coordinate:[500,700],value:0}]),next=ok(patchPointLayer(p,[{id:'a',coordinate:[1500,-1700],value:null}]));assert.equal(next.coordinateSpace,'planar');assert.deepEqual(next.points[0].coordinate,[1500,-1700]);assert.deepEqual(p.points[0].coordinate,[500,700]);assert.equal(getPreparedPointAvailability(next,'a'),'null');
 code(patchPointLayer(p,[{id:'a',coordinate:[1e12+1,0]}]),'PLANAR_COORDINATE_RANGE');const g=ok(preparePointLayer([{id:'a',coordinate:[0,0]}],{id:'g'}));code(patchPointLayer(g,[{id:'a',coordinate:[200,0]}]),'COORDINATE_RANGE');
});

test('flow IDs resolve only within the declared space, with immutable original endpoints',()=>{
 const p=points([{id:'a',coordinate:[1000,-1000]},{id:'b',coordinate:[2000,2000]}]),rows=[{id:'f',from:{layerId:'p',id:'a'},to:'b',weight:0}],flow=ok(prepareFlowLayer(rows,{id:'flow',coordinateSpace:'planar',pointLayers:[p],affectsMapView:true}));
 assert.equal(flow.coordinateSpace,'planar');assert.deepEqual(flow.routes[0].coordinates,[[1000,-1000],[2000,2000]]);assert.equal(getPreparedRouteAvailability(flow,'f'),'value');const changed=ok(patchPointLayer(p,[{id:'b',coordinate:[3000,2000]}])),rebound=ok(rebindFlowLayer(flow,[changed]));assert.strictEqual(rebound.flowData,flow.flowData);assert.deepEqual(rebound.routes[0].coordinates[1],[3000,2000]);assert.deepEqual(flow.routes[0].coordinates[1],[2000,2000]);
 const g=ok(preparePointLayer([{id:'a',coordinate:[0,0]},{id:'b',coordinate:[1,1]}],{id:'p'}));code(prepareFlowLayer(rows,{id:'f',coordinateSpace:'planar',pointLayers:[g]}),'COORDINATE_SPACE_MISMATCH');code(rebindFlowLayer(flow,[g]),'COORDINATE_SPACE_MISMATCH');code(prepareFlowLayer(rows,{id:'f',pointLayers:[p]}),'COORDINATE_SPACE_MISMATCH');
});

test('direct planar flows and ribbons retain global source endpoints',()=>{
 const flow=ok(prepareFlowLayer([{id:'f',from:[2000,-1000],to:[5000,2000],weight:2}],{id:'flow',coordinateSpace:'planar',body:{shape:'ribbon',growTowards:true},affectsMapView:true})),frame=plan({routeLayers:[flow]}),f=getMapRoute(frame,'flow','f');assert.equal(f.body.parts.length,1);assert.deepEqual(f.body.parts[0].sourceRange,[0,1]);assert.equal(f.body.parts[0].startCut,'none');assert.equal(f.body.parts[0].endCut,'none');assert.equal(f.body.clip,undefined);assert.deepEqual(flow.flowData[0].from,[2000,-1000]);
 const omitted=ok(prepareFlowLayer([{id:'f',from:[1000,2000],to:[2000,3000]}],{id:'absent',coordinateSpace:'planar'}));assert.equal(getPreparedRouteAvailability(omitted,'f'),'absent');
});

test('planar bubble size is a measurement and never flips native negative Y',()=>{
 const p=points([{id:'a',coordinate:[1000,-2000],value:2},{id:'b',coordinate:[2000,3000],value:null},{id:'c',coordinate:[3000,5000]}],{type:'bubble'}),frame=plan({pointLayers:[p]});const a=getMapPoint(frame,'p','a');assert.deepEqual(a.coordinate,[1000,-2000]);near(a.y,sourceCoordinateToPixel(frame,[1000,-2000]).y);assert.deepEqual(p.points.map(row=>getPreparedPointAvailability(p,row.id)),['value','null','absent']);
});

test('cluster centroids are planar while original members and noise remain unchanged',()=>{
 const p=points([{id:'a',coordinate:[1000,1000]},{id:'b',coordinate:[1001,1001]},{id:'noise',coordinate:[2000,2000]}],{cluster:{enabled:true,algorithm:'grid',cellSize:50}}),before=p.points.map(p=>p.coordinate),frame=plan({pointLayers:[p]}),cluster=frame.pointLayers[0].points.find(p=>p.count===2);assert(cluster);assert.deepEqual(cluster.memberIds,['a','b']);near(cluster.coordinate[0],1000.5);near(cluster.coordinate[1],1000.5);assert.deepEqual(getMapPoint(frame,'p','noise').coordinate,[2000,2000]);assert.deepEqual(p.points.map(p=>p.coordinate),before);
});

test('source-coordinate anchors preserve native metadata before pixel offsets',()=>{
 const frame=plan({viewBounds:{left:1000,top:2000,right:2000,bottom:3000}}),input={type:'source-coordinate',coordinateSpace:'planar',coordinate:[1500,2500],offset:{x:4,y:8}},prepared=ok(prepareMapAnchor(input)),resolved=ok(resolveMapAnchor(frame,prepared)),base=sourceCoordinateToPixel(frame,[1500,2500]);near(resolved.x,base.x+4);near(resolved.y,base.y+8);assert.equal(resolved.coordinate,undefined);assert.deepEqual(resolved.sourceCoordinate,[1500,2500]);assert.equal(resolved.sourceCoordinateSpace,'planar');assert.equal(Object.isFrozen(input),false);
 code(resolveMapAnchor(frame,{type:'coordinate',coordinate:[0,0]}),'COORDINATE_SPACE_MISMATCH');code(resolveMapAnchor(frame,{type:'source-coordinate',coordinateSpace:'geographic',coordinate:[0,0]}),'COORDINATE_SPACE_MISMATCH');code(prepareMapAnchor({type:'source-coordinate',coordinate:[0,0]}),'INVALID_COORDINATE_SPACE');
 const gf=ok(planMap(geo,{width:800,height:480,projection:'equirectangular'})),ga=ok(resolveMapAnchor(gf,{type:'source-coordinate',coordinateSpace:'geographic',coordinate:[0,0]}));assert.deepEqual(ga.coordinate,[0,0]);assert.equal(ga.sourceCoordinateSpace,'geographic');
});

test('bounded immutable input validation aligns with planar source limits',()=>{
 assert.equal(points([{id:'edge',coordinate:[1e12,-1e12]}]).points[0].coordinate[0],1e12);
 for(const coordinate of [[1e12+1,0],[0,-1e12-1]]){code(preparePointLayer([{id:'x',coordinate}],{id:'p',coordinateSpace:'planar'}),'PLANAR_COORDINATE_RANGE');code(prepareRouteLayer([{id:'x',coordinates:[[0,0],coordinate]}],{id:'r',coordinateSpace:'planar'}),'PLANAR_COORDINATE_RANGE');}
 for(const coordinate of [[NaN,0],[Infinity,0],[0],[,1]])assert.equal(preparePointLayer([{id:'x',coordinate}],{id:'p',coordinateSpace:'planar'}).status,'invalid');
 let touched=0;const coordinate=[0,0];Object.defineProperty(coordinate,'0',{get(){touched++;return 0;}});assert.equal(preparePointLayer([{id:'x',coordinate}],{id:'p',coordinateSpace:'planar'}).status,'invalid');assert.equal(touched,0);
 const options={id:'x'};Object.defineProperty(options,'coordinateSpace',{enumerable:true,get(){touched++;return 'planar';}});assert.equal(preparePointLayer([] ,options).status,'invalid');assert.equal(touched,0);code(preparePointLayer([],{id:'p',coordinateSpace:'projected'}),'INVALID_COORDINATE_SPACE');
});

test('unsupported planar families remain explicit and no region anchor is fabricated',()=>{
 const tile=ok(prepareTileLayer([{id:'t',x:0,y:0,value:1}],{id:'t',source}));code(planMap(map,{width:800,height:480,tileLayers:[tile]}),'PLANAR_LAYER_UNSUPPORTED');code(planMap(map,{width:800,height:480,insets:[{id:'i',featureIds:[],viewport:{x:0,y:0,width:20,height:20}}]}),'PLANAR_LAYER_UNSUPPORTED');code(prepareRegionBubbleLayer(map,[],{id:'p',coordinateSpace:'planar'}),'PLANAR_LAYER_UNSUPPORTED');code(prepareRegionBubbleLayer(geo,[],{id:'p',coordinateSpace:'planar'}),'COORDINATE_SPACE_MISMATCH');
});

test('custom planar forward/inverse preserve their own units and nonfinite projection is diagnosed',()=>{
 const remove=registerProjection('planar-scaled',()=>({coordinateSpace:'planar',clip:'none',forward:([x,y])=>[x*2,y*3],inverse:([x,y])=>[x/2,y/3]}));try{const p=points([{id:'p',coordinate:[1000,-3000]}]),frame=plan({projection:'planar-scaled',pointLayers:[p]}),x=getMapPoint(frame,'p','p');near(pixelToSourceCoordinate(frame,x.x,x.y)[0],1000);near(pixelToSourceCoordinate(frame,x.x,x.y)[1],-3000);}finally{remove();}
 const bad=registerProjection('planar-nonfinite',()=>({coordinateSpace:'planar',clip:'none',forward:()=>[Infinity,0]}));try{const r=route([{id:'a',coordinates:[[1000,1000],[2000,2000]]}]);assert.equal(planMap(map,{width:800,height:480,projection:'planar-nonfinite',routeLayers:[r]}).status,'invalid');}finally{bad();}
});
