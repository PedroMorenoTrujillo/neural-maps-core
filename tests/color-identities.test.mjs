import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap} from '../dist/index.js';
const source={title:'Fixture',url:'local:',version:'1',license:'MIT',attribution:'Fixture'};
const input={type:'FeatureCollection',features:['constructor','toString','__proto__'].map((id,i)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Point',coordinates:[i,0]}}))};
test('color dictionaries treat original source identities as data, including prototype names',()=>{
 const prepared=prepareMap(input,{source}).value,plain=planMap(prepared,{width:400,height:300,colors:{}});assert.equal(plain.status,'ok');assert.deepEqual(plain.value.baseFeatures.map(feature=>feature.id),['constructor','toString','__proto__']);
 const overrides=JSON.parse('{"constructor":"#112233","toString":"#334455","__proto__":"#556677"}'),styled=planMap(prepared,{width:400,height:300,colors:overrides});assert.equal(styled.status,'ok');assert.deepEqual(styled.value.baseFeatures.map(feature=>feature.color),['#112233','#334455','#556677']);assert.equal(Object.getPrototypeOf(overrides),Object.prototype);assert.equal(Object.getPrototypeOf(input.features[0].properties),Object.prototype);
});
test('invalid or executable color configuration is rejected before drawing',()=>{
 const prepared=prepareMap(input,{source}).value,colors={};Object.defineProperty(colors,'constructor',{enumerable:true,get(){throw Error('The accessor must not run.');}});
 const result=planMap(prepared,{width:400,height:300,colors});assert.equal(result.status,'invalid');assert.equal(result.diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(planMap(prepared,{width:400,height:300,colors:{unknown:'not-a-color'}}).status,'invalid');assert.equal(planMap(prepared,{width:400,height:300,colors:'invalid'}).status,'invalid');assert.deepEqual(prepared.features.map(feature=>feature.id),['constructor','toString','__proto__']);
});
