import {performance} from 'node:perf_hooks';
import {readFileSync,writeFileSync} from 'node:fs';
import {prepareMap,preparePointLayer,planMap,withMapCamera,hitTestPoint} from '../dist/index.js';
const unwrap=r=>{if(r.status!=='ok')throw Error(r.diagnostic.message);return r.value;};
const map=unwrap(prepareMap(JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url))),{idProperty:'name',objectName:'countries',source:{title:'Natural Earth',url:'https://www.naturalearthdata.com/',license:'Public domain',version:'4.1.0',attribution:'Natural Earth'}}));
const percentile=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.floor((xs.length-1)*p)];
const measure=work=>{for(let i=0;i<3;i++)work();const xs=[];for(let i=0;i<15;i++){const a=performance.now();work();xs.push(performance.now()-a);}return {medianMs:+percentile(xs,.5).toFixed(3),p95Ms:+percentile(xs,.95).toFixed(3)};};
const results=[];
for(const count of [1000,10000,100000]){
 const rows=Array.from({length:count},(_,i)=>({id:String(i),coordinate:[-175+i*137.507764%350,-70+i*79.234%145],value:i%101}));
 for(const clustered of [false,true]){
  const start=performance.now(),layer=unwrap(preparePointLayer(rows,{id:'load',radius:3,cluster:{enabled:clustered,minPoints:3}})),prepareMs=performance.now()-start;
  const cold=performance.now(),frame=unwrap(planMap(map,{width:800,height:460,pointLayers:[layer]})),firstPlanMs=performance.now()-cold;
  const zoomed=unwrap(withMapCamera(frame,{zoom:8,panX:0,panY:0}));
  results.push({count,clustered,prepareMs:+prepareMs.toFixed(2),firstPlanMs:+firstPlanMs.toFixed(2),worldDrawPoints:frame.pointLayers[0].drawCount,zoomedDrawPoints:zoomed.pointLayers[0].drawCount,zoomedOriginalPoints:zoomed.pointLayers[0].visibleCount,cameraWorld:measure(()=>unwrap(withMapCamera(frame,{zoom:1,panX:20,panY:10}))),cameraZoomed:measure(()=>unwrap(withMapCamera(frame,{zoom:8,panX:20,panY:10}))),pickWarm:measure(()=>hitTestPoint(zoomed,400,230))});
 }
}
const report={runtime:process.version,scope:'Node CPU only, including validation, static index build, visible-point planning and warm hit testing. Excludes browser DOM, Canvas drawing, GPU, phone FPS and memory acceptance.',warmupIterations:3,measuredIterations:15,results};
writeFileSync(new URL('../artifacts/layer-benchmark.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
