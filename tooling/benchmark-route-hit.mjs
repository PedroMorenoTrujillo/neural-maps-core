// Run after npm run build: node tooling/benchmark-route-hit.mjs
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {mkdirSync,writeFileSync} from 'node:fs';
import {prepareRouteLayer} from '../dist/index.js';
import {planRouteLayers} from '../dist/routes.js';
import {hitPlannedRoute} from '../dist/route-hit.js';
const ok=result=>{if(result.status!=='ok')throw Error(result.diagnostic.message);return result.value;};
// Normalized segment rectangles plus vertex circles: independent continuous
// round tracker reference; includes its ordinary tangent object allocations.
function normalizedRoundTracker(route,point,tolerance){const radius=route.width/2+tolerance;for(const line of route.lines){for(let index=1;index<line.length;index++){const a=line[index-1],b=line[index],length=Math.hypot(b.x-a.x,b.y-a.y);if(!length){if(Math.hypot(point.x-a.x,point.y-a.y)<=radius)return true;continue;}const direction={x:(b.x-a.x)/length,y:(b.y-a.y)/length},along=(point.x-a.x)*direction.x+(point.y-a.y)*direction.y,across=Math.abs((point.x-a.x)*-direction.y+(point.y-a.y)*direction.x);if(along>=0&&along<=length&&across<=radius)return true;if(Math.hypot(point.x-a.x,point.y-a.y)<=radius)return true;}const last=line.at(-1);if(last&&Math.hypot(point.x-last.x,point.y-last.y)<=radius)return true;}return false;}
let seed=7413,checksum=0;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296),coordinates=Array.from({length:240},(_,index)=>[-60+index*.5,15*Math.sin(index*.12)]),layer=ok(prepareRouteLayer([{id:'original-route',coordinates}],{id:'routes',width:3,dash:[0,6]})),route=planRouteLayers([layer],'equirectangular',{scale:100,offsetX:400,offsetY:240})[0].routes[0],queries=Array.from({length:10000},()=>({x:250+random()*320,y:200+random()*90}));
for(const point of queries)assert.equal(hitPlannedRoute(route,point,2),normalizedRoundTracker(route,point,2));
const measure=tracker=>{const run=()=>{const start=performance.now();for(const point of queries)checksum+=Number(tracker(route,point,2));return performance.now()-start;};for(let index=0;index<3;index++)run();const samples=Array.from({length:7},run),sorted=[...samples].sort((a,b)=>a-b);return {medianMs:+sorted[3].toFixed(3),p90Ms:+sorted[6].toFixed(3),samplesMs:samples.map(value=>+value.toFixed(3))};};
const report={schema:'neural-maps-route-hit-benchmark/1',runtime:process.version,scope:'Node CPU continuous round-route geometry tracking. No DOM, drawing, GPU, FPS or physical device measurement.',routeCount:1,sourceVertices:coordinates.length,projectedVertices:route.lines.reduce((sum,line)=>sum+line.length,0),queries:queries.length,warmups:3,samples:7,reference:measure(normalizedRoundTracker),fastpath:measure(hitPlannedRoute),checksum};mkdirSync(new URL('../artifacts/',import.meta.url),{recursive:true});writeFileSync(new URL('../artifacts/route-hit-benchmark.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
