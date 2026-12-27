import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,preparePlanarMap,prepareFlowLayer,prepareRouteLayer,preparePointLayer,patchPointLayer,rebindFlowLayer,planMap,withMapCamera,withInsetCamera,getMapRoute,hitTestRoute,createProjection,registerProjection,getPreparedRouteAvailability,queryMapItems} from '../dist/index.js';
import {planRouteLayers,routeLayerBounds} from '../dist/routes.js';
import {quadraticBounds,quadraticPoint,distanceToQuadratic} from '../dist/curves.js';

const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.code+': '+result.diagnostic?.message);return result.value;};
const source={title:'Authored route geometry tests',url:'local:',license:'Test',version:'1',attribution:'Synthetic viewport; approximate UK city centres are presentation fixtures, not administrative geometry.'};
const empty=ok(prepareMap({type:'FeatureCollection',features:[]},{source}));
const planar=ok(preparePlanarMap({type:'FeatureCollection',features:[]},{source}));
const london=[-.12,51.5],manchester=[-2.24,53.48],edinburgh=[-3.188,55.953],belfast=[-5.93,54.59];
const uk=()=>[{id:'manchester',from:london,to:manchester,weight:20},{id:'edinburgh',from:london,to:edinburgh,weight:40},{id:'belfast',from:london,to:belfast,weight:60}];
const flow=(rows=uk(),options={})=>ok(prepareFlowLayer(rows,{id:'links',curvature:'auto',minWidth:1,maxWidth:9,...options}));
const plan=(layer,options={})=>ok(planMap(layer.coordinateSpace==='planar'?planar:empty,{width:846,height:460,projection:layer.coordinateSpace==='planar'?'planar':'equalEarth',routeLayers:[layer],...options}));
const near=(a,b,tolerance=1e-9)=>assert(Math.abs(a-b)<=tolerance,`${a} != ${b}`);
const coefficient=curve=>{const dx=curve.end.x-curve.start.x,dy=curve.end.y-curve.start.y;return ((curve.control.x-(curve.start.x+curve.end.x)/2)*dy-(curve.control.y-(curve.start.y+curve.end.y)/2)*dx)/(dx*dx+dy*dy);};
const coefficients=frame=>Object.fromEntries(frame.routeLayers[0].routes.map(route=>[route.id,coefficient(route.curves[0])]));
const identity={scale:1,offsetX:0,offsetY:0};

test('automatic curvature is explicit opt-in, owned and serializable; numeric defaults and rows remain compatible',()=>{
 const input=uk(),before=JSON.stringify(input),automatic=flow(input),defaultLayer=flow(input,{curvature:undefined});assert.equal(automatic.curvature,'auto');assert.equal(defaultLayer.curvature,.2);assert.equal(JSON.stringify(input),before);assert.equal(Object.isFrozen(input),false);assert.equal(Object.isFrozen(automatic),true);
 const numeric=flow(input,{curvature:.2});assert.deepEqual(plan(defaultLayer).routeLayers[0].routes,plan(numeric).routeLayers[0].routes);
 const copied=flow(JSON.parse(JSON.stringify(automatic.flowData)),JSON.parse(JSON.stringify({...automatic,flowData:undefined,routes:undefined,valueDomain:undefined})));assert.equal(copied.curvature,'auto');assert.deepEqual(coefficients(plan(copied)),coefficients(plan(automatic)));
 for(const curvature of ['automatic',null,true,NaN,Infinity,2.01,-2.01])assert.equal(prepareFlowLayer(input,{id:'bad',curvature}).status,'invalid');
 assert.equal(prepareFlowLayer([{id:'bad',from:[0,0],to:[1,1],curvature:'auto'}],{id:'bad'}).status,'invalid');
 const line=ok(prepareRouteLayer([{id:'line',coordinates:[[0,0],[1,1]]}],{id:'line',curvature:'auto'}));assert.equal(plan(line).routeLayers[0].routes[0].curves.length,0);
});

test('UK city fan separates exact quadratic geometry in wide and narrow source-fitted panels',()=>{
 const automatic=flow(uk(),{affectsMapView:true}),legacy=flow(uk(),{curvature:.2,affectsMapView:true});
 for(const width of [846,320]){
   const frame=plan(automatic,{width}),routes=Object.fromEntries(frame.routeLayers[0].routes.map(route=>[route.id,route])),values=coefficients(frame);
   near(values.belfast,.35);near(values.manchester,0);near(values.edinburgh,-.35);
   const old=plan(legacy,{width}).routeLayers[0].routes,oldManchester=old.find(route=>route.id==='manchester'),oldEdinburgh=old.find(route=>route.id==='edinburgh');
   const oldDistance=distanceToQuadratic(oldEdinburgh.curves[0],quadraticPoint(oldManchester.curves[0],.5));
   for(const t of [.25,.5,.75]){
     const point=quadraticPoint(routes.manchester.curves[0],t);
     for(const other of [routes.edinburgh,routes.belfast]){
       const distance=distanceToQuadratic(other.curves[0],point);assert(distance>(routes.manchester.width+other.width)/2+2,`panel ${width}, t ${t}, ${other.id}, distance ${distance}`);
     }
     assert.equal(hitTestRoute(frame,point.x,point.y,0)?.id,'manchester');
   }
   assert(distanceToQuadratic(routes.edinburgh.curves[0],quadraticPoint(routes.manchester.curves[0],.5))>oldDistance*3);
   assert.deepEqual(automatic.routes.map(route=>route.coordinates),uk().map(row=>[row.from,row.to]));
 }
});

test('UK browser capture camera reproduces three separated Core curves without changing original city positions',()=>{
 // Captured 2026-11-17 from public projection + mounted SVG point transforms,
 // residual 5.68e-14. These camera values do not reconstruct administrative data.
 const transform={scale:2652.957545962598,offsetX:527.4146128887122,offsetY:2935.0392515397575},origin=[-.13,51.51],rows=[{id:'flow-0',from:origin,to:[-2.24,53.48],weight:20},{id:'flow-1',from:origin,to:[-3.19,55.95],weight:40},{id:'flow-2',from:origin,to:[-5.93,54.60],weight:60}],layer=flow(rows,{minWidth:2,maxWidth:6}),routes=planRouteLayers([layer],'equalEarth',transform)[0].routes;
 const captured=[{control:[489.5175194632999,334.6536001323004],end:[455.8450723819088,294.75901720058846]},{control:[537.2669448021416,252.85223027839882],end:[427.7400488366655,197.97121988840308]},{control:[388.0597402895785,376.65545626057997],end:[339.8271242725973,250.40873986668203]}];
 for(let index=0;index<routes.length;index++){
   const curve=routes[index].curves[0],expected=captured[index];near(curve.start.x,523.189966544691);near(curve.start.y,374.5481830640124);near(curve.control.x,expected.control[0]);near(curve.control.y,expected.control[1]);near(curve.end.x,expected.end[0]);near(curve.end.y,expected.end[1]);assert.equal(routes[index].width,[2,4,6][index]);
   const sourcePixel=createProjection('equalEarth').forward(rows[index].to);near(curve.end.x,sourcePixel[0]*transform.scale+transform.offsetX);near(curve.end.y,sourcePixel[1]*transform.scale+transform.offsetY);
 }
 for(const t of [.25,.5,.75])for(const other of routes.slice(1)){const distance=distanceToQuadratic(other.curves[0],quadraticPoint(routes[0].curves[0],t));assert(distance>17);assert(distance>(routes[0].width+other.width)/2+2);}
 const old=planRouteLayers([flow(rows,{curvature:.2,minWidth:2,maxWidth:6})],'equalEarth',transform)[0].routes;assert(distanceToQuadratic(old[0].curves[0],quadraticPoint(old[1].curves[0],.5))<2);
 assert.deepEqual(layer.routes.map(route=>route.coordinates),rows.map(row=>[row.from,row.to]));assert.equal(rows[0].curvature,undefined);
});

test('source order, values, missing weights and appearance do not choose the automatic lanes',()=>{
 const original=flow(),expected=coefficients(plan(original)),changed=flow(uk().reverse().map((row,index)=>{const copy={...row,color:['#123456','#654321','#abcdef'][index],opacity:.3,weight:[undefined,null,0][index],startMarker:{type:'arrow',width:30}};if(copy.weight===undefined)delete copy.weight;return copy;}));
 const actual=coefficients(plan(changed));for(const id of Object.keys(expected))near(actual[id],expected[id]);
 assert.deepEqual(changed.flowData.map(row=>getPreparedRouteAvailability(changed,row.id)),['absent','null','value']);assert.equal(changed.flowData[0].weight,1);assert.equal(original.flowData[0].weight,20);
});

test('explicit zero and signed row curvatures keep their exact geometry ahead of auto',()=>{
 const rows=uk().map((row,index)=>({...row,curvature:[0,-.7,.7][index]})),automatic=flow(rows),numeric=flow(rows,{curvature:.99});
 assert.deepEqual(plan(automatic).routeLayers[0].routes,plan(numeric).routeLayers[0].routes);
 const mixed=flow(uk().map((row,index)=>index===0?{...row,curvature:0}:row));near(coefficients(plan(mixed)).manchester,0);
 assert.deepEqual(automatic.flowData.map(row=>row.curvature),[0,-.7,.7]);
});

test('exact duplicate pairs and reciprocal directions get distinct lanes without merging identities',()=>{
 for(const rows of [[{id:'a',from:[0,0],to:[30,20]},{id:'b',from:[0,0],to:[30,20]}],[{id:'a',from:[0,0],to:[30,20]},{id:'b',from:[30,20],to:[0,0]}]]){
   const layer=flow(rows,{affectsMapView:true,minWidth:2,maxWidth:2}),frame=plan(layer,{projection:'equirectangular'}),[a,b]=frame.routeLayers[0].routes,pa=quadraticPoint(a.curves[0],.5),pb=quadraticPoint(b.curves[0],.5);
   assert(Math.hypot(pa.x-pb.x,pa.y-pb.y)>10);assert.equal(hitTestRoute(frame,pa.x,pa.y,0)?.id,'a');assert.equal(hitTestRoute(frame,pb.x,pb.y,0)?.id,'b');assert.equal(layer.routes.length,2);
   const reversed=plan(flow([...rows].reverse(),{affectsMapView:true,minWidth:2,maxWidth:2}),{projection:'equirectangular'});for(const route of frame.routeLayers[0].routes)assert.deepEqual(reversed.routeLayers[0].routes.find(row=>row.id===route.id).curves,route.curves);
 }
});

test('incoming hubs fan deterministically and coincident source endpoints do not invent loops',()=>{
 const incoming=flow(uk().map(row=>({...row,from:row.to,to:row.from}))),values=Object.values(coefficients(plan(incoming)));assert(values.some(value=>value>.3));assert(values.some(value=>value<-.3));
 const self={id:'same',from:[12,34],to:[12,34],weight:1},automatic=plan(flow([self])),numeric=plan(flow([self],{curvature:.2}));assert.deepEqual(automatic.routeLayers[0].routes,numeric.routeLayers[0].routes);const curve=automatic.routeLayers[0].routes[0].curves[0];assert.deepEqual(curve.start,curve.control);assert.deepEqual(curve.end,curve.control);
 const nearSource=flow([{id:'a',from:[0,0],to:[30,20]},{id:'b',from:[1e-12,0],to:[40,30]}]);for(const value of Object.values(coefficients(plan(nearSource))))near(value,.2);
});

test('seam-split and horizon-cut flows conservatively retain numeric default curves and physical endpoint markers',()=>{
 for(const [rows,projection]of [[[{id:'cut',from:[170,20],to:[-170,40]}],'equirectangular'],[[{id:'cut',from:[-110,20],to:[20,30]}],'orthographic']]){
   const automatic=plan(flow(rows),{projection}),numeric=plan(flow(rows,{curvature:.2}),{projection});assert.deepEqual(automatic.routeLayers[0].routes,numeric.routeLayers[0].routes);
   const route=automatic.routeLayers[0].routes[0];if(projection==='equirectangular')assert.equal(route.curves.length,2);else assert.equal(route.startMarker,undefined);
 }
});

test('source fitting and frame planning share actual automatic extrema, independent of stroke and weights',()=>{
 const layer=flow(uk().map((row,index)=>({...row,weight:[0,null,1][index]})),{affectsMapView:true}),projection='mercator',bounds=routeLayerBounds([layer],projection)[0],routes=planRouteLayers([layer],projection,identity)[0].routes,curves=routes.flatMap(route=>route.curves),extrema=curves.map(quadraticBounds);
 for(const [edge,operation]of [['left',Math.min],['right',Math.max],['top',Math.min],['bottom',Math.max]])near(bounds[edge],operation(...extrema.map(value=>value[edge])));
 const wide=flow(layer.flowData,{affectsMapView:true,minWidth:100,maxWidth:120,startMarker:{type:'arrow',width:300,height:200},endMarker:{type:'mushroom',width:400,height:300}});assert.deepEqual(routeLayerBounds([wide],projection),routeLayerBounds([layer],projection));
 const frame=plan(layer,{projection});for(const curve of frame.routeLayers[0].routes.flatMap(route=>route.curves))for(const t of [0,.25,.5,.75,1]){const p=quadraticPoint(curve,t);assert(p.x>=18-1e-7&&p.x<=frame.width-18+1e-7);assert(p.y>=18-1e-7&&p.y<=frame.height-18+1e-7);}
});

test('automatic ribbon bodies and endpoint tangents consume the same planned fan geometry',()=>{
 const layer=flow(uk(),{affectsMapView:true,minWidth:4,maxWidth:8,body:{shape:'ribbon',growTowards:true,tolerance:.25},startMarker:{type:'arrow',width:8,height:10},endMarker:{type:'mushroom',width:12,height:10}}),frame=plan(layer,{projection:'mercator'});
 for(const route of frame.routeLayers[0].routes){
   assert.equal(route.body.shape,'ribbon');assert.equal(route.body.parts.length,1);assert.deepEqual(route.body.parts[0].sourceRange,[0,1]);assert.equal(route.body.parts[0].startCut,'none');assert.equal(route.body.parts[0].endCut,'none');assert(route.startMarker);assert(route.endMarker);
   const point=quadraticPoint(route.curves[0],.6);assert.equal(hitTestRoute(frame,point.x,point.y,0)?.id,route.id);assert(point.x>=route.bounds.left&&point.x<=route.bounds.right&&point.y>=route.bounds.top&&point.y<=route.bounds.bottom);
   const reference=flow([{...layer.flowData.find(row=>row.id===route.id),curvature:coefficient(route.curves[0])}],{minWidth:route.width,maxWidth:route.width,body:{shape:'ribbon',growTowards:true,tolerance:.25},startMarker:{type:'arrow',width:8,height:10},endMarker:{type:'mushroom',width:12,height:10}}),single=planRouteLayers([reference],'mercator',frame.transform)[0].routes[0];
   for(const end of ['startMarker','endMarker']){assert.equal(single[end].type,route[end].type);assert.equal(single[end].polygon.length,route[end].polygon.length);for(let index=0;index<single[end].polygon.length;index++){near(single[end].polygon[index].x,route[end].polygon[index].x);near(single[end].polygon[index].y,route[end].polygon[index].y);}}
   assert.deepEqual(single.body.parts[0].sourceRange,route.body.parts[0].sourceRange);
 }
});

test('camera updates retain projected routing work and exact quadratic hit bounds',()=>{
 let forwards=0;const projection=registerProjection('auto-route-cache',()=>({coordinateSpace:'planar',clip:'none',forward:p=>{forwards++;return p;},inverse:p=>p}));
 try{
   const layer=flow([{id:'a',from:[190,95],to:[400,1000]},{id:'b',from:[190,95],to:[700,1300]},{id:'c',from:[190,95],to:[2500,1000]}],{coordinateSpace:'planar',affectsMapView:true}),frame=plan(layer,{projection:'auto-route-cache',zoomLimits:[.5,1_000_000]}),count=forwards,expected=coefficients(frame),moved=ok(withMapCamera(frame,{zoom:10000,panX:100,panY:-200}));assert.equal(forwards,count);
   for(const route of moved.routeLayers[0].routes){near(coefficient(route.curves[0]),expected[route.id],1e-8);for(const t of [.123,.543,.987]){const p=quadraticPoint(route.curves[0],t);assert.equal(hitTestRoute(moved,p.x,p.y,0)?.id,route.id);assert(p.x>=route.bounds.left-1e-6&&p.x<=route.bounds.right+1e-6&&p.y>=route.bounds.top-1e-6&&p.y<=route.bounds.bottom+1e-6);}}
   assert.deepEqual(layer.routes[0].coordinates,[[190,95],[400,1000]]);const p=quadraticPoint(frame.routeLayers[0].routes[0].curves[0],.5),query=ok(queryMapItems(frame,p.x,p.y,{kinds:['route'],tolerance:0}));assert.equal(query.coordinateSpace,'planar');assert.equal(query.items[0].id,'a');
 }finally{projection();}
});

test('different projected bearings have independent cached fan orders',()=>{
 const remove=registerProjection('auto-route-mirrored',()=>({coordinateSpace:'planar',clip:'none',forward:([x,y])=>[-x,y],inverse:([x,y])=>[-x,y]}));
 try{
   const layer=flow([{id:'a',from:[0,0],to:[10,1]},{id:'b',from:[0,0],to:[10,5]},{id:'c',from:[0,0],to:[10,10]}],{coordinateSpace:'planar'}),normal=planRouteLayers([layer],'planar',identity),mirrored=planRouteLayers([layer],'auto-route-mirrored',identity),again=planRouteLayers([layer],'planar',identity);
   near(coefficient(normal[0].routes[0].curves[0]),.35);near(coefficient(mirrored[0].routes[0].curves[0]),-.35);assert.deepEqual(again,normal);assert.notDeepEqual(mirrored[0].routes[0].curves,normal[0].routes[0].curves);
 }finally{remove();}
});

test('flow rebinding retains auto provenance, original availability and independent style/color measurements',()=>{
 const input=[{id:'origin',coordinate:london},{id:'a',coordinate:manchester},{id:'b',coordinate:edinburgh}],points=ok(preparePointLayer(input,{id:'cities'})),rows=[{id:'a',from:'origin',to:'a',weight:0,colorValue:0},{id:'b',from:'origin',to:'b',colorValue:null}],layer=flow(rows,{pointLayers:[points],colorKey:'colorValue',colorScale:{domain:[0,10],colors:['#000000','#ffffff']}}),changed=ok(patchPointLayer(points,[{id:'b',coordinate:belfast}])),rebound=ok(rebindFlowLayer(layer,[changed]));
 assert.equal(rebound.curvature,'auto');assert.strictEqual(rebound.flowData,layer.flowData);assert.equal(getPreparedRouteAvailability(rebound,'a'),'value');assert.equal(getPreparedRouteAvailability(rebound,'b'),'absent');assert.deepEqual(rebound.routes[1].coordinates,[london,belfast]);assert.deepEqual(layer.routes[1].coordinates,[london,edinburgh]);assert.deepEqual(rebound.routes.map(row=>row.colorValue),[0,null]);assert.strictEqual(ok(rebindFlowLayer(rebound,[changed])),rebound);assert.equal(Object.isFrozen(input),false);assert.equal(rows[1].weight,undefined);
 const values=Object.values(coefficients(plan(rebound)));assert(values.some(value=>value>.3));assert(values.some(value=>value<-.3));
});

test('insets use their own projection fan and preserve local routing on independent camera updates',()=>{
 const map=ok(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'viewport',properties:{name:'Synthetic UK viewport'},geometry:{type:'Polygon',coordinates:[[[-8,50],[2,50],[2,61],[-8,61],[-8,50]]]}}]},{source})),layer=flow(),frame=ok(planMap(map,{width:846,height:460,projection:'equalEarth',routeLayers:[layer],insets:[{id:'detail',featureIds:['viewport'],projection:'mercator',viewport:{x:55,y:5,width:40,height:70}}]})),local=frame.insets[0].frame,expected=coefficients(local),moved=ok(withInsetCamera(frame,'detail',{zoom:2,panX:4,panY:-5}));assert.strictEqual(moved.routeLayers,frame.routeLayers);
 for(const route of local.routeLayers[0].routes){near(coefficient(route.curves[0]),expected[route.id]);near(coefficient(moved.insets[0].frame.routeLayers[0].routes.find(row=>row.id===route.id).curves[0]),expected[route.id]);const placed=getMapRoute(frame,'links',route.id,'detail');assert.equal(placed.viewId,'detail');near(coefficient(placed.curves[0]),expected[route.id]);}
 assert.deepEqual(layer.routes.map(row=>row.coordinates),uk().map(row=>[row.from,row.to]));
});

test('an oversized exact hub fails explicitly and cannot cache a partial route projection',()=>{
 const rows=Array.from({length:4097},(_,index)=>({id:'link-'+index,from:[0,0],to:[10,10]})),layer=flow(rows),before=JSON.stringify(layer);
 for(let attempt=0;attempt<2;attempt++){const result=planMap(empty,{width:320,height:460,routeLayers:[layer]});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'AUTO_CURVATURE_GROUP_LIMIT');assert.equal(result.diagnostic.path,'routeLayers.curvature');}
 assert.equal(JSON.stringify(layer),before);assert.equal(plan(flow(rows,{curvature:.2})).routeLayers[0].routes.length,4097);assert.equal(plan(flow(rows.map(row=>({...row,curvature:0})))).routeLayers[0].routes.length,4097);
});

test('large valid groups still have a total automatic work ceiling, with no silent route truncation',()=>{
 const rows=Array.from({length:20*4096},(_,index)=>{const group=Math.floor(index/4096),hash=Math.imul(index+1,2654435761)>>>0;return {id:hash.toString(16).padStart(8,'0')+'-'+index,from:[group*10,0],to:[group*10+1,1]};}),layer=flow(rows,{coordinateSpace:'planar'});
 const result=planMap(planar,{width:320,height:460,routeLayers:[layer]});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'AUTO_CURVATURE_WORK_LIMIT');assert.equal(result.diagnostic.path,'routeLayers.curvature');assert.equal(layer.routes.length,20*4096);assert.deepEqual(layer.routes[layer.routes.length-1].coordinates,[rows[rows.length-1].from,rows[rows.length-1].to]);assert.equal(Object.isFrozen(rows),false);
});
