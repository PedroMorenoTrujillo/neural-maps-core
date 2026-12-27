import {performance} from 'node:perf_hooks';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {cpus,totalmem} from 'node:os';
import {getHeapStatistics} from 'node:v8';
import {prepareMap,planMap,withMapCamera,getMapFeature,hitTestMap,prepareMapAnchor,resolveMapAnchor,createMapCatalog} from '../dist/index.js';
// Private tooling fixture; no dataset catalogue is shipped or initialized by the SDK.
const catalog=createMapCatalog(JSON.parse(readFileSync(new URL('../tests/fixtures/verified-map-catalog.json',import.meta.url),'utf8')));
if(catalog.status!=='ok')throw Error(catalog.diagnostic.message);
const verifiedMapCatalog=catalog.value;

const unwrap=result=>{if(result.status!=='ok')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;};
const check=(condition,message)=>{if(!condition)throw Error(message);};
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const script=fileURLToPath(import.meta.url),defaultOutput=new URL('../artifacts/geography-benchmark.json',import.meta.url);
const args=process.argv.slice(2);

if(args[0]==='--worker'){
 const task=JSON.parse(args[1]);
 function sample(){
 const entry=verifiedMapCatalog.entries.find(e=>e.id===task.id);check(entry,'Unknown pinned catalog ID.');
 const phases={},checkpoints=[];let initialHeap;
 function memory(name){global.gc?.();const m=process.memoryUsage();initialHeap??=m.heapUsed;checkpoints.push({name,heapUsedBytes:m.heapUsed,heapTotalBytes:m.heapTotal,rssBytes:m.rss,externalBytes:m.external,arrayBufferBytes:m.arrayBuffers,heapDeltaBytes:m.heapUsed-initialHeap});}
 function timed(name,work){const cpu=process.cpuUsage(),start=performance.now(),value=work(),wallMs=performance.now()-start,used=process.cpuUsage(cpu);phases[name]={wallMs,cpuMs:(used.user+used.system)/1000};return value;}
 memory('baseline');
 let bytes=timed('readAndVerifySource',()=>{const b=readFileSync(task.path);check(b.length===entry.bytes&&sha256(b)===entry.sha256,'Source bytes or SHA-256 disagree with pinned metadata.');return b;});memory('afterSourceRead');
 let input=timed('parseJson',()=>JSON.parse(bytes)),parsedHash=sha256(JSON.stringify(input));memory('afterJsonParse');
 let data=timed('prepareMap',()=>unwrap(prepareMap(input,{source:entry.source,objectName:entry.objectName,idProperty:entry.idProperty,nameProperty:entry.nameProperty,coordinateSpace:entry.coordinateSpace,maxVertices:2_000_000,maxFeatures:100_000})));memory('afterPreparation');
 check(data.features.length===entry.count.features&&data.vertexCount===entry.count.positions,'Prepared source counts disagree with pinned metadata.');
 let ids=data.features.map(f=>f.id),idSet=new Set(ids);const view={width:800,height:460,projection:task.projection};
 let frame=timed('coldProjectionLayoutAndIndex',()=>unwrap(planMap(data,view)));memory('afterColdPlan');
 check(frame.baseFeatures.length===ids.length&&frame.baseFeatures.every((f,i)=>f.id===ids[i]),'Projection lost or changed source identities.');check(frame.vertexCount===data.vertexCount,'Projection changed source position metadata.');
 let cached=timed('cachedPlan',()=>unwrap(planMap(data,view)));memory('afterCachedPlan');check(cached.layout===frame.layout,'Repeated planning did not reuse its projected layout.');
 let coastlineIndices=['Canada','Norway','Indonesia','Russia'].map(id=>ids.indexOf(id)).filter(i=>i>=0),coastlineRefs=coastlineIndices.map(i=>frame.baseFeatures[i].polygons);
 let moved=timed('cameraUpdate',()=>unwrap(withMapCamera(frame,{zoom:1.4,panX:12,panY:-6})));memory('afterCameraUpdate');
 check(moved.layout===frame.layout&&moved.baseFeatures===frame.baseFeatures,'Camera update replaced cached coastlines/layout.');check(coastlineIndices.every((i,j)=>moved.baseFeatures[i].polygons===coastlineRefs[j]&&cached.baseFeatures[i].polygons===coastlineRefs[j]),'A revisited plan or camera rebuilt coastline arrays.');
 let candidates=frame.baseFeatures.filter(f=>f.anchor&&f.polygons.length),queries=[];
 check(candidates.length>0,'The projection has no visible region anchor for queries.');
 function buildQueries(target,camera){const eligible=candidates.flatMap(f=>{const shown=camera?getMapFeature(target,f.id,'main'):f,p=shown.anchor;if(!p||p.x<0||p.y<0||p.x>target.width||p.y>target.height)return [];const anchor=unwrap(prepareMapAnchor({type:'region',id:f.id,viewId:'main'})),resolved=unwrap(resolveMapAnchor(target,anchor));if(!resolved)return [];const hit=hitTestMap(target,p.x,p.y);check(!hit||idSet.has(hit.id),'Picking returned an ID absent from the source.');return [{id:f.id,x:p.x,y:p.y,anchor,hitId:hit?.id}];});check(eligible.length>0,'No in-viewport region query anchors remain.');return Array.from({length:task.queries},(_,i)=>eligible[Math.floor(i*eligible.length/task.queries)]);}
 queries=buildQueries(frame,false);let cameraQueries=buildQueries(moved,true);memory('afterQueryPreparation');
 const hits=timed('hitQueries',()=>{let count=0;for(const q of queries){const hit=hitTestMap(frame,q.x,q.y);check(hit?.id===q.hitId,'Repeated picking changed the expected source ID.');if(hit)count++;}return count;});
 const anchors=timed('preparedRegionAnchorQueries',()=>{let count=0;for(const q of queries){const a=unwrap(resolveMapAnchor(frame,q.anchor));check(a&&a.viewId==='main'&&Number.isFinite(a.x)&&Number.isFinite(a.y)&&Math.abs(a.x-q.x)<1e-8&&Math.abs(a.y-q.y)<1e-8,'Region anchor changed its visible pixels.');count++;}return count;});
 timed('cameraHitAndAnchorQueries',()=>{for(const q of cameraQueries){const hit=hitTestMap(moved,q.x,q.y),a=unwrap(resolveMapAnchor(moved,q.anchor));check(hit?.id===q.hitId&&a&&Math.abs(a.x-q.x)<1e-8&&Math.abs(a.y-q.y)<1e-8,'Camera queries lost their expected ID/anchor.');}});memory('afterQueries');
 check(sha256(JSON.stringify(input))===parsedHash,'Preparation/planning mutated parsed source geometry.');check(sha256(readFileSync(task.path))===entry.sha256,'The source file bytes changed.');
 const visibleCount=frame.baseFeatures.filter(f=>f.bounds).length,drawnPolygonCount=frame.baseFeatures.reduce((sum,f)=>sum+f.polygons.length,0),queryValidation={queries:task.queries,successfulHits:hits,successfulAnchors:anchors,cameraQueryPairs:cameraQueries.length};
 const verified={allOriginalIdsRetained:true,sourceCountsRetained:true,sourceBytesAndParsedGeometryUnchanged:true,revisitedLayoutRetained:true,cameraBaseFeaturesRetained:true,coastlinePolygonReferencesRetained:true};
 // Drop strong references before the final forced-GC checkpoint; weak cache reclamation is a V8 observation.
 bytes=input=data=frame=cached=moved=candidates=queries=cameraQueries=coastlineRefs=undefined;ids=idSet=coastlineIndices=undefined;memory('afterRelease');
 const report={id:entry.id,projection:task.projection,source:{bytes:entry.bytes,sha256:entry.sha256,features:entry.count.features,preparedPositions:entry.count.positions,resolution:entry.resolution,sourceVersion:entry.source.version},view,phases,checkpoints,projectionVisibleRegionCount:visibleCount,drawnPolygonCount,queryValidation,verified,heapLimitBytes:getHeapStatistics().heap_size_limit,processPeakRssBytes:process.resourceUsage().maxRSS*1024};
 return report;
 }
 for(let i=0;i<task.warmups;i++)sample();
 const samples=[];for(let i=0;i<task.rounds;i++)samples.push(sample());
 process.stdout.write(JSON.stringify(samples));
}else{
 const config={warmups:1,rounds:3,fullRounds:1,queries:1000,heapMb:3072,full:false,inputs:[],dataDir:undefined,manifest:undefined,output:fileURLToPath(defaultOutput)};
 const integer=(value,min,max,name)=>{const n=Number(value);check(Number.isInteger(n)&&n>=min&&n<=max,name+' must be an integer in ['+min+','+max+'].');return n;};
 for(let i=0;i<args.length;i++){
  const name=args[i];if(name==='--full'){config.full=true;continue;}if(name==='--help'){console.log('Usage: npm run benchmark:geography -- --manifest PATH [--data-dir PATH] [--full] [--warmups 0..3] [--rounds 1..7] [--full-rounds 1..3] [--queries 1..10000] [--heap-mb 512..8192] [--output PATH]\nAlternative input: --input world-110m=PATH --input world-50m=PATH [--input world-10m=PATH --full].\nDefault datasets110/50; full enables10m with zero warmups and one measured round by default. Each dataset/projection runs in a separate Node process with fresh sources per sample and forced-GC checkpoints.');process.exit(0);}
  const value=args[++i];check(value!==undefined,'Missing value for '+name);
  if(name==='--manifest')config.manifest=resolve(value);else if(name==='--data-dir')config.dataDir=resolve(value);else if(name==='--input')config.inputs.push(value);else if(name==='--output')config.output=resolve(value);else if(name==='--warmups')config.warmups=integer(value,0,3,name);else if(name==='--rounds')config.rounds=integer(value,1,7,name);else if(name==='--full-rounds')config.fullRounds=integer(value,1,3,name);else if(name==='--queries')config.queries=integer(value,1,10000,name);else if(name==='--heap-mb')config.heapMb=integer(value,512,8192,name);else throw Error('Unknown flag '+name);
 }
 let manifest;if(config.manifest){manifest=JSON.parse(readFileSync(config.manifest,'utf8'));config.dataDir??=dirname(config.manifest);}const paths=new Map();
 for(const text of config.inputs){const separator=text.indexOf('=');check(separator>0,'--input requires catalog-id=path.');const id=text.slice(0,separator);check(!paths.has(id),'Duplicate --input ID.');paths.set(id,resolve(text.slice(separator+1)));}
 const selected=['world-110m','world-50m',...(config.full?['world-10m']:[])];
 for(const id of selected)if(!paths.has(id)){const entry=verifiedMapCatalog.entries.find(e=>e.id===id),row=manifest?.datasets?.find(d=>d.id===id);check(config.dataDir,'Provide --manifest PATH, --data-dir PATH, or explicit --input ID=PATH for each selected source.');if(row)check(row.sha256===entry.sha256&&row.bytes===entry.bytes,'Manifest metadata differs from the pinned tooling fixture catalog.');paths.set(id,resolve(config.dataDir,row?.file??entry.urls[0]));}
 for(const id of paths.keys())check(selected.includes(id),'Input ID is not selected;10m requires --full.');
 const scenarios=[],projections=['equalEarth','mercator','orthographic'],startedAtUtc=new Date().toISOString(),overallStart=performance.now();
 const percentile=(a,p)=>a[Math.max(0,Math.ceil(a.length*p)-1)];
 for(const id of selected)for(const projection of projections){const warmups=id==='world-10m'?0:config.warmups,rounds=id==='world-10m'?config.fullRounds:config.rounds;
 const task={id,path:paths.get(id),projection,queries:config.queries,warmups,rounds},started=performance.now(),child=spawnSync(process.execPath,['--expose-gc','--max-old-space-size='+config.heapMb,script,'--worker',JSON.stringify(task)],{encoding:'utf8',maxBuffer:4*1024*1024,timeout:180000});
 check(!child.error&&child.status===0,'Worker '+id+'/'+projection+' failed ('+(child.signal??child.status)+'): '+(child.error?.message||child.stderr||'No worker error details.').slice(-3000));const samples=JSON.parse(child.stdout),workerWallMs=performance.now()-started;

 const phases={};for(const phase of Object.keys(samples[0].phases)){const wall=samples.map(s=>s.phases[phase].wallMs).sort((a,b)=>a-b),cpu=samples.map(s=>s.phases[phase].cpuMs).sort((a,b)=>a-b);phases[phase]={medianMs:percentile(wall,.5),p90Ms:percentile(wall,.9),medianCpuMs:percentile(cpu,.5)};}
 const peakRssBytes=Math.max(...samples.map(s=>s.processPeakRssBytes)),largestCheckpointHeapBytes=Math.max(...samples.flatMap(s=>s.checkpoints.map(c=>c.heapUsedBytes)));scenarios.push({id,projection,warmups,measuredRounds:rounds,source:samples[0].source,workerWallMs,phases,peakRssBytes,largestCheckpointHeapBytes,samples});
 console.log(`${id}/${projection}: prepare ${phases.prepareMap.medianMs.toFixed(1)}ms; cold plan ${phases.coldProjectionLayoutAndIndex.medianMs.toFixed(1)}ms; cached ${phases.cachedPlan.medianMs.toFixed(2)}ms; camera ${phases.cameraUpdate.medianMs.toFixed(2)}ms; peak RSS ${(peakRssBytes/1048576).toFixed(1)}MiB`);
 }
 const report={runtime:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch,cpuModel:cpus()[0]?.model,logicalCpuCount:cpus().length,hostTotalMemoryBytes:totalmem(),startedAtUtc,completedAtUtc:new Date().toISOString(),totalWallMs:performance.now()-overallStart,scope:'Node CPU/source validation, projection, clipping, layout/path construction, index, metadata lookup and picking only. No DOM, SVG DOM serialization, browser render, Canvas/GPU, mobile, FPS, or comparison with other engines.',method:'Sequential isolated child processes per dataset/projection, with --expose-gc and a declared V8 heap limit. Warmup and measured rounds share their process, but prepare fresh source models so cold plans cannot reuse prior geometry caches. Phase wall and process CPU times exclude forced checkpoint GC. Cached plan and camera run after the same sample cold plan. Checkpoint heap is post forced GC; peak RSS includes transients and is not JavaScript retained heap. This is an observation, not a memory/FPS acceptance threshold.',percentile:'Nearest rank; p90 of three is maximum, and one-sample median/p90 are that single observation.',defaultPolicy:'110m/50m: one warmup and three measured rounds. Explicit --full adds10m with zero warmups and one measured round unless --full-rounds overrides.',config,scenarios};mkdirSync(dirname(config.output),{recursive:true});writeFileSync(config.output,JSON.stringify(report,null,2)+'\n');console.log('Saved '+basename(config.output)+'; '+(report.totalWallMs/1000).toFixed(1)+'s total. Node CPU/heap observations only.');
}
