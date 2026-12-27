import {performance} from 'node:perf_hooks';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {prepareMap,preparePointLayer,patchPointLayer,planMap,getMapPoint,prepareMapAnchor,resolveMapAnchor,withMapCamera} from '../dist/index.js';

const warmupIterations=3,measuredIterations=7,queryCount=1000;
const unwrap=result=>{if(result.status!=='ok')throw Error(result.diagnostic.message);return result.value;};
const percentile=(sorted,p)=>sorted[Math.max(0,Math.ceil(p*sorted.length)-1)];
function measure(setup,work){
  let value;for(let i=0;i<warmupIterations;i++)value=work(setup());
  const times=[];for(let i=0;i<measuredIterations;i++){const input=setup(),start=performance.now();value=work(input);times.push(performance.now()-start);}
  times.sort((a,b)=>a-b);return {value,metrics:{medianMs:+percentile(times,.5).toFixed(3),p90Ms:+percentile(times,.9).toFixed(3)}};
}
const geometry=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url),'utf8'));
const mapPreparation=measure(()=>undefined,()=>unwrap(prepareMap(geometry,{idProperty:'name',nameProperty:'name',objectName:'countries',source:{title:'Natural Earth / world-atlas',url:'https://www.naturalearthdata.com/',license:'Public domain / ISC',version:'4.1.0 / 2.0.2',attribution:'Natural Earth'}})));
const map=mapPreparation.value,results=[],view={width:800,height:460,projection:'equirectangular'};
for(const count of [10000,100000]){
  const rows=Array.from({length:count},(_,i)=>({id:'anchor-'+i,name:'Synthetic anchor source '+i,coordinate:[-100+i*137.507764%200,-50+i*79.234%100],value:i%101}));
  const prepare=()=>unwrap(preparePointLayer(rows,{id:'anchors',radius:3}));
  const preparation=measure(()=>undefined,prepare);
  // Each first-plan sample uses a new owned source layer, so its projected spatial index is cold.
  // Creating that layer occurs outside the plan timer and is measured separately above.
  const firstPlanAndIndex=measure(prepare,layer=>({layer,frame:unwrap(planMap(map,{...view,pointLayers:[layer]}))}));
  const {layer,frame}=firstPlanAndIndex.value;
  const hotPlan=measure(()=>undefined,()=>unwrap(planMap(map,{...view,pointLayers:[layer]})));
  const queries=Array.from({length:queryCount},(_,i)=>{
    const sourceIndex=Math.floor(i*(count-1)/(queryCount-1)),row=rows[sourceIndex],point=getMapPoint(frame,'anchors',row.id);
    if(!point||point.id!==row.id||point.coordinate[0]!==row.coordinate[0]||point.coordinate[1]!==row.coordinate[1]||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error('Invalid ID or coordinates while preparing benchmark queries.');
    return {row,expected:{x:point.x,y:point.y},anchor:unwrap(prepareMapAnchor({type:'point',layerId:'anchors',id:row.id}))};
  });
  const lookup=measure(()=>undefined,()=>{
    let checksum=0;for(const {row} of queries){const point=getMapPoint(frame,'anchors',row.id);if(!point||point.id!==row.id||point.coordinate[0]!==row.coordinate[0]||point.coordinate[1]!==row.coordinate[1]||point.value!==row.value||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error('ID lookup lost an original measurement or finite coordinate.');checksum+=point.x+point.y;}return checksum;
  });
  const resolution=measure(()=>undefined,()=>{
    let checksum=0;for(const {row,expected,anchor} of queries){const resolved=unwrap(resolveMapAnchor(frame,anchor));if(!resolved||resolved.viewId!=='main'||!resolved.coordinate||resolved.coordinate[0]!==row.coordinate[0]||resolved.coordinate[1]!==row.coordinate[1]||!Number.isFinite(resolved.x)||!Number.isFinite(resolved.y)||resolved.x!==expected.x||resolved.y!==expected.y)throw Error('Anchor resolution lost its original source coordinates or planned pixels.');checksum+=resolved.x+resolved.y;}return checksum;
  });
  if(lookup.value!==resolution.value)throw Error('Point lookup and anchor resolution disagree.');
  const camera={zoom:4,panX:20,panY:10},cameraPlanning=measure(()=>undefined,()=>unwrap(withMapCamera(frame,camera))),zoomed=cameraPlanning.value;
  const editIndex=Math.floor(count/2),edit=rows[editIndex],before=getMapPoint(frame,'anchors',edit.id),previousSourceRecord=layer.points[editIndex],previousDomain=layer.sizeDomain,homeCamera=frame.camera,zoomCamera=zoomed.camera;
  const updatedValue=edit.value+1000,updatedCoordinate=[edit.coordinate[0]+(edit.coordinate[0]<99.5?.5:-.5),edit.coordinate[1]+(edit.coordinate[1]<49.5?.25:-.25)];
  const valuePatch=()=>unwrap(patchPointLayer(layer,[{id:edit.id,value:updatedValue}])),coordinatePatch=()=>unwrap(patchPointLayer(layer,[{id:edit.id,coordinate:updatedCoordinate}]));
  const patchValue=measure(()=>undefined,valuePatch),planAfterValuePatch=measure(valuePatch,patched=>unwrap(planMap(map,{...view,camera:homeCamera,pointLayers:[patched]})));
  const patchCoordinate=measure(()=>undefined,coordinatePatch),planAfterCoordinatePatch=measure(coordinatePatch,patched=>unwrap(planMap(map,{...view,camera:homeCamera,pointLayers:[patched]})));
  const valuePoint=getMapPoint(planAfterValuePatch.value,'anchors',edit.id),coordinatePoint=getMapPoint(planAfterCoordinatePatch.value,'anchors',edit.id),unchanged=getMapPoint(frame,'anchors',edit.id);
  if(!valuePoint||valuePoint.value!==updatedValue||valuePoint.coordinate[0]!==edit.coordinate[0]||valuePoint.coordinate[1]!==edit.coordinate[1]||patchValue.value.points[editIndex].coordinate!==previousSourceRecord.coordinate)throw Error('Value patch changed source geometry or lost its updated measurement.');
  if(!coordinatePoint||coordinatePoint.value!==edit.value||coordinatePoint.coordinate[0]!==updatedCoordinate[0]||coordinatePoint.coordinate[1]!==updatedCoordinate[1]||!Number.isFinite(coordinatePoint.x)||!Number.isFinite(coordinatePoint.y)||coordinatePoint.x===before.x&&coordinatePoint.y===before.y)throw Error('Coordinate patch did not rebuild the edited point position.');
  if(layer.points[editIndex]!==previousSourceRecord||layer.sizeDomain!==previousDomain||!unchanged||unchanged.value!==edit.value||unchanged.coordinate[0]!==edit.coordinate[0]||unchanged.coordinate[1]!==edit.coordinate[1]||unchanged.x!==before.x||unchanged.y!==before.y)throw Error('A patch mutated the previous source model or scene.');
  if(frame.camera!==homeCamera||zoomed.camera!==zoomCamera||homeCamera.zoom!==1||homeCamera.panX!==0||homeCamera.panY!==0||zoomCamera.zoom!==camera.zoom||zoomCamera.panX!==camera.panX||zoomCamera.panY!==camera.panY)throw Error('A patch mutated a previous camera.');
  for(const planned of [planAfterValuePatch.value,planAfterCoordinatePatch.value])if(planned.camera.zoom!==homeCamera.zoom||planned.camera.panX!==homeCamera.panX||planned.camera.panY!==homeCamera.panY||planned.pointLayers[0].totalCount!==count)throw Error('A patch plan changed the requested camera or source count.');
  results.push({points:count,queriesPerIteration:queryCount,pointPreparation:preparation.metrics,firstPlanAndIndex:firstPlanAndIndex.metrics,hotPlan:hotPlan.metrics,getMapPoint1000:lookup.metrics,resolvePreparedMapAnchor1000:resolution.metrics,panZoomPlanning:cameraPlanning.metrics,patchValue:patchValue.metrics,planAfterValuePatch:planAfterValuePatch.metrics,patchCoordinate:patchCoordinate.metrics,planAfterCoordinatePatch:planAfterCoordinatePatch.metrics,home:{drawCount:frame.pointLayers[0].drawCount,visibleOriginalCount:frame.pointLayers[0].visibleCount},panZoom:{camera,drawCount:zoomed.pointLayers[0].drawCount,visibleOriginalCount:zoomed.pointLayers[0].visibleCount},verified:{idsAndMeasurements:true,sourceCoordinates:true,finitePixels:true,matchingLookupAndAnchorPixels:true,valuePatchSharesOriginalCoordinate:true,coordinatePatchChangesPlannedPosition:true,previousSourcesAndCamerasUnchanged:true,patchPlansKeepRequestedCameraAndSourceCount:true},checksum:+lookup.value.toFixed(6)});
}
const report={runtime:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch,generatedAtUtc:new Date().toISOString(),scope:'Node CPU only: source validation/preparation, geographic planning/index construction, camera planning, immutable point patches and hot metadata lookups. No browser, DOM, Canvas drawing, GPU, mobile, FPS or memory acceptance measurement.',warmupIterations,measuredIterations,percentileMethod:'Nearest rank (the p90 of seven measurements is their maximum).',queryCount,queryPreparation:'Source IDs are spread evenly across the original records. Map anchors and expected pixels are prepared before the hot query timers. Timed query batches include semantic validation. No visible scene-point array is read.',patchPreparation:'One source value or coordinate is edited per sample. Patch-only timers exclude planning. Plan-after-patch timers prepare a fresh patch outside the timer; value patches inherit projected geometry/index caches, while coordinate patches require complete index rebuilding. Original source records, scenes and cameras are checked after the samples.',sourceBounds:{longitude:[-100,100],latitude:[-50,50]},view,geometry:{features:map.features.length,sourcePositions:map.vertexCount},mapPreparation:mapPreparation.metrics,results};
mkdirSync(new URL('../artifacts/',import.meta.url),{recursive:true});writeFileSync(new URL('../artifacts/anchor-benchmark.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
