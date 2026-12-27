import {performance} from 'node:perf_hooks';
import {writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {compileColorScale} from '../dist/color.js';
const classes=Array.from({length:10000},(_,i)=>({from:i,to:i+1,color:'#'+(i*7919%0xffffff).toString(16).padStart(6,'0')}));
const values=Float64Array.from({length:100000},(_,i)=>(i*7919%10000)+.25),original=JSON.stringify(classes);
const start=performance.now(),palette=compileColorScale({classes}),compileMs=performance.now()-start;
const baseline=value=>classes.find(item=>value>=item.from&&value<=item.to)?.color??'#dce4ee';
function evaluate(lookup){let checksum=0;const start=performance.now();for(const value of values)checksum=(checksum+lookup(value).charCodeAt(6))>>>0;return {ms:performance.now()-start,checksum};}
assert.equal(evaluate(palette.at).checksum,evaluate(baseline).checksum);
const samples={indexed:[],linearReference:[]};for(let round=0;round<3;round++){const indexed=evaluate(palette.at),reference=evaluate(baseline);assert.equal(indexed.checksum,reference.checksum);samples.indexed.push(indexed.ms);samples.linearReference.push(reference.ms);}
assert.equal(JSON.stringify(classes),original);
const stats=values=>{const sorted=[...values].sort((a,b)=>a-b);return {samplesMs:values,medianMs:sorted[1],p90Ms:sorted[2]};};
const result={environment:'Node CPU only; no rendering/FPS comparison',node:process.version,classes:classes.length,queriesPerRound:values.length,warmups:1,rounds:3,compileMs,indexed:stats(samples.indexed),linearReference:stats(samples.linearReference),sourceUnchanged:true};
mkdirSync(new URL('../artifacts/',import.meta.url),{recursive:true});writeFileSync(new URL('../artifacts/color-benchmark.json',import.meta.url),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
