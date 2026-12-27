import test from 'node:test';
import assert from 'node:assert/strict';
import {describeColorScale,prepareMap,planMap} from '../dist/index.js';
import {compileColorScale} from '../dist/color.js';
const unwrap=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};

test('automatic linear domains, regular ticks and missing colors are renderer-neutral and immutable',()=>{
 const description=unwrap(describeColorScale({colors:['#000000','#ffffff'],missingColor:'#123456'},[-10,30,0]));
 assert.equal(description.kind,'gradient');assert.equal(description.type,'linear');assert.deepEqual(description.domain,[-10,30]);assert.deepEqual(description.ticks.map(t=>t.value),[-10,0,10,20,30]);assert.deepEqual(description.ticks.map(t=>t.offset),[0,.25,.5,.75,1]);assert.deepEqual(description.ticks.map(t=>t.color),['#000000','#404040','#808080','#bfbfbf','#ffffff']);assert.equal(description.missingColor,'#123456');assert(Object.isFrozen(description));assert(Object.isFrozen(description.domain));assert(Object.isFrozen(description.ticks[0]));assert(Object.isFrozen(description.stops[0]));
});
test('reversed multistop palettes describe the colors actually used to paint increasing values',()=>{
 const options={domain:[0,100],reversed:true,stops:[{offset:0,color:'#000000'},{offset:.2,color:'#ff0000'},{offset:1,color:'#ffffff'}]},description=unwrap(describeColorScale(options,[],{tickCount:3}));
 assert(description.reversed);assert.deepEqual(description.stops,[{offset:0,color:'#ffffff'},{offset:.8,color:'#ff0000'},{offset:1,color:'#000000'}]);assert.deepEqual(description.ticks.map(t=>t.value),[0,50,100]);assert.equal(description.ticks[0].color,'#ffffff');assert.equal(description.ticks[2].color,'#000000');
 const legendPalette=compileColorScale({domain:description.domain,stops:description.stops}),paintPalette=compileColorScale(options);for(let value=0;value<=100;value+=.25)assert.equal(legendPalette.at(value),paintPalette.at(value));
});
test('logarithmic tick positions use logarithmic distance with exact endpoints and configured values',()=>{
 const options={type:'logarithmic',domain:[1,10000],colors:['#000000','#ffffff']},description=unwrap(describeColorScale(options));
 assert.deepEqual(description.ticks.map(t=>Math.round(t.value)),[1,10,100,1000,10000]);for(let i=0;i<5;i++)assert(Math.abs(description.ticks[i].offset-i/4)<1e-14);assert.equal(description.ticks[0].value,1);assert.equal(description.ticks[4].value,10000);
 const requested=[10000,1,100],explicit=unwrap(describeColorScale(options,[],{tickValues:requested}));assert.deepEqual(explicit.ticks.map(t=>t.value),[1,100,10000]);assert.deepEqual(requested,[10000,1,100]);assert.deepEqual(explicit.ticks.map(t=>t.offset),[0,.5,1]);assert.equal(unwrap(describeColorScale(options,[],{tickValues:[]})).ticks.length,0);
});
test('open and overlapping classes retain first-match identity, zero boundaries and explicit labels',()=>{
 const options={reversed:true,classes:[{to:0,color:'#112233',name:'At most zero'},{from:0,to:10,color:'#445566'},{from:10,color:'#778899',name:'Ten or more'}]},description=unwrap(describeColorScale(options,[0,10],{tickValues:[0,10]}));
 assert.equal(description.kind,'classes');assert.deepEqual(description.stops,[]);assert.deepEqual(description.classes,[{index:0,from:undefined,to:0,color:'#112233',name:'At most zero'},{index:1,from:0,to:10,color:'#445566',name:undefined},{index:2,from:10,to:undefined,color:'#778899',name:'Ten or more'}]);assert.deepEqual(description.ticks.map(t=>t.color),['#112233','#445566']);assert.equal(unwrap(describeColorScale(options)).domain,undefined);assert.deepEqual(unwrap(describeColorScale(options)).ticks,[]);assert(!JSON.stringify(description).includes('Infinity'));
});
test('constant automatic domains show one midpoint tick and a uniform effective palette',()=>{
 for(const options of [{colors:['#000000','#ffffff']},{type:'logarithmic',reversed:true,stops:[{offset:0,color:'#000000'},{offset:.3,color:'#cc6600'},{offset:1,color:'#ffffff'}]}]){
  const description=unwrap(describeColorScale(options,[42,42])),applied=compileColorScale(options,[42,42]).at(42);assert.deepEqual(description.domain,[42,42]);assert.deepEqual(description.ticks,[{value:42,offset:.5,color:applied}]);assert.deepEqual(description.stops,[{offset:0,color:applied},{offset:1,color:applied}]);assert.deepEqual(unwrap(describeColorScale(options,[42],{tickValues:[]})).ticks,[]);
 }
 assert.equal(describeColorScale({domain:[42,42]}).status,'invalid');
});
test('empty scales have no invented domain or ticks; extreme finite domains retain meaningful colors',()=>{
 const empty=unwrap(describeColorScale());assert.equal(empty.domain,undefined);assert.deepEqual(empty.ticks,[]);assert.equal(empty.stops.length,2);
 const wide=unwrap(describeColorScale({domain:[-Number.MAX_VALUE,Number.MAX_VALUE],colors:['#000000','#ffffff']},[],{tickCount:3}));assert.deepEqual(wide.ticks.map(t=>t.offset),[0,.5,1]);assert.deepEqual(wide.ticks.map(t=>t.color),['#000000','#808080','#ffffff']);assert(wide.ticks.every(t=>Number.isFinite(t.value)));
 const tiny=unwrap(describeColorScale({},[Number.MIN_VALUE,Number.MIN_VALUE*2]));assert(tiny.ticks.every(t=>Number.isFinite(t.value)&&t.value>=Number.MIN_VALUE&&t.value<=Number.MIN_VALUE*2));
});
test('caller mutations cannot alter compiled palettes or descriptions and no caller object is frozen',()=>{
 const options={domain:[0,10],reversed:false,stops:[{offset:0,color:'#000000'},{offset:1,color:'#ffffff'}],extra:{retained:true}},values=[0,10],compiled=compileColorScale(options,values),description=unwrap(describeColorScale(options,values));
 assert(!Object.isFrozen(options));assert(!Object.isFrozen(options.domain));assert(!Object.isFrozen(options.stops));assert(!Object.isFrozen(options.stops[0]));assert(!Object.isFrozen(options.extra));assert(!Object.isFrozen(values));options.domain[0]=-10;options.stops[0].color='#ff0000';options.reversed=true;values[0]=-10;assert.equal(compiled.at(0),'#000000');assert.deepEqual(description.domain,[0,10]);assert.equal(description.stops[0].color,'#000000');assert.equal(description.reversed,false);
});
test('invalid domains, scale metadata and explicit ticks return diagnostics without executing getters',()=>{
 const cases=[()=>describeColorScale({domain:[0,0]}),()=>describeColorScale({domain:[0,Infinity]}),()=>describeColorScale({reversed:'yes'}),()=>describeColorScale({colors:['#000000']}),()=>describeColorScale({stops:[{offset:0,color:'#000000'},{offset:.5,color:'#ffffff'}]}),()=>describeColorScale({classes:[]}),()=>describeColorScale({classes:[{from:2,to:1,color:'#000000'}]}),()=>describeColorScale({type:'logarithmic'},[0]),()=>describeColorScale({},[NaN]),()=>describeColorScale({},[],{tickCount:1}),()=>describeColorScale({},[],{tickCount:2.5}),()=>describeColorScale({domain:[0,10]},[],{tickValues:[1,1]}),()=>describeColorScale({domain:[0,10]},[],{tickValues:[-1]}),()=>describeColorScale({domain:[0,10]},[],{tickValues:[NaN]}),()=>describeColorScale({},[],{tickValues:[0]}),()=>describeColorScale({domain:[0,10]},[],{tickValues:Array.from({length:101},(_,i)=>i/10)})];for(const run of cases)assert.equal(run().status,'invalid');
 let invoked=false;const options={};Object.defineProperty(options,'reversed',{enumerable:true,get(){invoked=true;return true;}});assert.equal(describeColorScale(options).status,'invalid');assert(!invoked);
});
test('scene fills and the public description expose the same colors including class boundary zero',()=>{
 const map=unwrap(prepareMap({type:'FeatureCollection',features:[{type:'Feature',id:'real',properties:{},geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}}]},{source:{title:'Test source',url:'local:',license:'Test',version:'1',attribution:'Original geometry'}}));
 for(const colorScale of [{domain:[-1,1],colors:['#000000','#ffffff'],reversed:true},{classes:[{to:0,color:'#123456'},{from:0,color:'#654321'}]}]){const frame=unwrap(planMap(map,{width:200,height:100,data:[{featureId:'real',value:0}],colorScale})),description=unwrap(describeColorScale(colorScale,[0],{tickValues:[0]}));assert.equal(frame.baseFeatures[0].color,description.ticks[0].color);assert.equal(frame.baseFeatures[0].id,'real');}
});
