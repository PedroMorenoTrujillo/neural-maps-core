import test from 'node:test';
import assert from 'node:assert/strict';
import {compileColorScale} from '../dist/color.js';
const hex=i=>'#'+(i*7919%0xffffff).toString(16).padStart(6,'0');
const expected=(classes,value,missing)=>value===null?missing:classes.find(item=>value>=(item.from??-Infinity)&&value<=(item.to??Infinity))?.color??missing;
test('indexed classes match an independent first-match oracle at overlaps, points, gaps and extreme endpoints',()=>{
 let seed=314159;const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/2**32;};
 for(let round=0;round<20;round++){
  const classes=Array.from({length:100},(_,i)=>{const from=Math.round(random()*200-100),to=i%11===0?from:from+Math.round(random()*80);return {...(i%23===0?{}:{from}),...(i%17===0?{}:{to}),color:hex(i+1)};});
  classes.push({from:-Number.MAX_VALUE,to:-Number.MAX_VALUE,color:'#abcdef'},{from:Number.MAX_VALUE,to:Number.MAX_VALUE,color:'#123456'});
  const missing='#fedcba',palette=compileColorScale({classes,missingColor:missing,reversed:round%2===0});
  const values=[null,NaN,Infinity,-Infinity,-Number.MAX_VALUE,Number.MAX_VALUE,-Number.MIN_VALUE,Number.MIN_VALUE,-0,0,...classes.flatMap(item=>[item.from,item.to]).filter(value=>value!==undefined),...Array.from({length:500},()=>random()*600-300)];
  for(const value of values)assert.equal(palette.at(value),expected(classes,value,missing));
 }
});
test('ten thousand adjacent classes retain inclusive original-order precedence without changing inputs',()=>{
 const classes=Array.from({length:10000},(_,i)=>({from:i,to:i+1,color:hex(i+1)})),palette=compileColorScale({classes});
 for(let i=0;i<classes.length;i++){assert.equal(palette.at(i+.5),classes[i].color);assert.equal(palette.at(i),classes[Math.max(0,i-1)].color);}
 classes[9999].color='#ffffff';classes.push({color:'#000000'});assert.equal(palette.at(9999.5),hex(10000));assert.equal(palette.at(10001),'#dce4ee');assert.equal(Object.isFrozen(classes),false);
});
test('binary gradient lookup agrees with independent linear interpolation across many irregular stops',()=>{
 const stops=Array.from({length:1000},(_,i)=>({offset:(i/999)**3,color:hex(i+1)}));
 const mix=(a,b,t)=>'#'+[1,3,5].map(index=>Math.round(parseInt(a.slice(index,index+2),16)*(1-t)+parseInt(b.slice(index,index+2),16)*t).toString(16).padStart(2,'0')).join('');
 for(const reversed of [false,true]){const palette=compileColorScale({domain:[-100,100],stops,reversed}),visible=palette.stops;for(let i=0;i<=2000;i++){const value=-100+i/10,t=i/2000;let index=1;while(index<visible.length-1&&visible[index].offset<t)index++;const a=visible[index-1],b=visible[index];assert.equal(palette.at(value),mix(a.color,b.color,(palette.offsetAt(value)-a.offset)/(b.offset-a.offset)));}}
});
test('reversing subnormal stop offsets keeps exact endpoint colors instead of a collapsed neighbor',()=>{
 const palette=compileColorScale({domain:[0,1],reversed:true,stops:[{offset:0,color:'#000000'},{offset:Number.MIN_VALUE,color:'#FF0000'},{offset:1,color:'#FFFFFF'}]});assert.equal(palette.at(0),'#ffffff');assert.equal(palette.at(1),'#000000');assert(/^#[0-9a-f]{6}$/.test(palette.at(1-Number.EPSILON)));
});
