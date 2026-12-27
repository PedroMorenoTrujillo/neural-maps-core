import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap} from '../dist/index.js';
import {normalizeMapRows,readMapTable} from '../dist/tabular.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;};
const source={title:'Original map fixture',url:'local:',license:'Test',version:'1',attribution:'Test'};
const map=unwrap(prepareMap({type:'FeatureCollection',features:['a','b','c'].map((id,i)=>({type:'Feature',id,properties:{code:100+i,name:id},geometry:{type:'Point',coordinates:[i*10,i]}}))},{source}));

test('scalar shorthand keeps zero, null and absent values in exact source positions',()=>{
  const input=[0,null,undefined],before=JSON.stringify(map),result=unwrap(readMapTable(map,input));
  assert.deepEqual(result.data,[{featureId:'a',value:0},{featureId:'b',value:null}]);
  assert.deepEqual(result.table.columns,['value']);assert.equal(result.table.format,'values');
  assert.deepEqual(result.table.rows.map(r=>[r.sourceIndex,r.value,r.availability]),[[0,0,'value'],[1,null,'null'],[2,undefined,'absent']]);
  assert.deepEqual(result.matches,[{sourceIndex:0,featureId:'a'},{sourceIndex:1,featureId:'b'},{sourceIndex:2,featureId:'c'}]);
  const frame=unwrap(planMap(map,{width:800,height:480,data:result.data}));assert.deepEqual(frame.baseFeatures.map(f=>f.availability),['value','null','absent']);assert.equal(frame.baseFeatures.length,3);assert.equal(JSON.stringify(map),before);assert(!Object.isFrozen(input));input[0]=99;assert.equal(result.table.cells[0][0],0);
  assert.equal(readMapTable(map,[1,2]).diagnostic.code,'POSITIONAL_JOIN_LENGTH');
});

test('key tuples retain original rows and unmatched keys without adding regions',()=>{
  const input=[['b',0],['missing',12],['a',null],['c',undefined]],result=unwrap(readMapTable(map,input));
  assert.equal(result.table.format,'tuples');assert.deepEqual(result.data,[{featureId:'b',value:0},{featureId:'a',value:null}]);assert.deepEqual(result.unmatchedKeys,['missing']);assert.equal(result.table.rows.length,4);
  assert.deepEqual(result.matches,[{sourceIndex:0,featureId:'b'},{sourceIndex:1,featureId:undefined},{sourceIndex:2,featureId:'a'},{sourceIndex:3,featureId:'c'}]);
  input[0][0]='changed';assert.equal(result.table.rows[0].key,'b');assert(!Object.isFrozen(input[0]));assert(Object.isFrozen(result.table.cells[0]));assert(Object.isFrozen(result.matches[0]));assert.equal(unwrap(planMap(map,{width:800,height:480,data:result.data})).baseFeatures.length,3);
});

test('explicit tuple keys remap numeric external IDs and keep scalar metadata and names',()=>{
  const result=unwrap(readMapTable(map,[[102,'Third',false,9],[100,'First',true,-2],[999,'Unmatched',null,null]],{keys:['code','title','flag','reading'],idKey:'code',valueKey:'reading',nameKey:'title',mapKey:'code'}));
  assert.deepEqual(result.data,[{featureId:'c',value:9},{featureId:'a',value:-2}]);assert.deepEqual(result.unmatchedKeys,['999']);assert.deepEqual(result.table.columns,['code','title','flag','reading']);assert.deepEqual(result.table.cells[0],[102,'Third',false,9]);assert.deepEqual(result.table.rows[0],{sourceIndex:0,key:'102',name:'Third',value:9,availability:'value'});
});

test('plain objects infer an ordered union of own columns and retain missing measurements',()=>{
  const input=[{code:101,reading:0,label:'Second',note:'literal =1+1'},{code:100,reading:null,label:'First',flag:true},{code:102,label:'Third'}];
  const result=unwrap(readMapTable(map,input,{idKey:'code',valueKey:'reading',nameKey:'label',mapKey:'code'}));
  assert.equal(result.table.format,'objects');assert.deepEqual(result.table.columns,['code','reading','label','note','flag']);assert.deepEqual(result.table.cells[2],[102,undefined,'Third',undefined,undefined]);assert.deepEqual(result.table.rows.map(r=>r.availability),['value','null','absent']);assert.deepEqual(result.data,[{featureId:'b',value:0},{featureId:'a',value:null}]);assert.equal(result.table.cells[0][3],'literal =1+1');
  input[0].reading=500;input[0].note='changed';assert.equal(result.table.rows[0].value,0);assert.equal(result.table.cells[0][3],'literal =1+1');assert(!Object.isFrozen(input[0]));
});

test('column-table input supports explicit names, absence, null and positional opt-in',()=>{
  const table={columns:['reading','code','name'],rows:[[0,100,'First'],[null,101,'Second'],[undefined,102,'Third']]};
  const result=unwrap(readMapTable(map,table,{idKey:'code',valueKey:'reading',mapKey:'code'}));assert.equal(result.table.format,'table');assert.deepEqual(result.data,[{featureId:'a',value:0},{featureId:'b',value:null}]);
  const positional=unwrap(readMapTable(map,{columns:['reading'],rows:[[0],[null],[undefined]]},{valueKey:'reading',joinBy:'position'}));assert.deepEqual(positional.data,result.data);
  const normalized=unwrap(normalizeMapRows({columns:['id','value'],rows:[['a',1]]}));assert.equal(normalized.rows[0].key,'a');
  assert.equal(readMapTable(map,table,{idKey:'code',valueKey:'reading',joinBy:'position',mapKey:'code'}).diagnostic.code,'CONFLICTING_TABLE_JOIN');assert.equal(normalizeMapRows(table,{keys:['x']}).diagnostic.code,'CONFLICTING_TABLE_COLUMNS');
});

test('empty input and rows without measurements remain explicit and deterministic',()=>{
  assert.deepEqual(unwrap(normalizeMapRows([])).rows,[]);assert.deepEqual(unwrap(normalizeMapRows([],{keys:['id','value']})).columns,['id','value']);
  assert.equal(readMapTable(map,[]).diagnostic.code,'POSITIONAL_JOIN_LENGTH');const keyed=unwrap(readMapTable(map,[],{keys:['id','value']}));assert.deepEqual(keyed.data,[]);assert.deepEqual(keyed.matches,[]);
  const missing=unwrap(readMapTable(map,[{id:'a'},{id:'unknown'}]));assert.deepEqual(missing.data,[]);assert.deepEqual(missing.unmatchedKeys,['unknown']);assert.deepEqual(missing.table.rows.map(r=>r.availability),['absent','absent']);
  const emptyMap=unwrap(prepareMap({type:'FeatureCollection',features:[]},{source}));assert.deepEqual(unwrap(readMapTable(emptyMap,[])).data,[]);
});

test('duplicate keys, invalid mappings, malformed tuples and nonnumeric values return diagnostics',()=>{
  const cases=[
    [[['a',1],['a',2]],{},'DUPLICATE_DATA_ID'],
    [[{id:1,value:1},{id:'1',value:2}],{},'DUPLICATE_DATA_ID'],
    [[['a',1]],{keys:['id','id']},'DUPLICATE_TABLE_COLUMN'],
    [[['a',1]],{keys:['id','value'],valueKey:'missing'},'UNKNOWN_TABLE_COLUMN'],
    [[['a',1,2]],{},'TABLE_ROW_WIDTH'],
    [[['a','1']],{},'INVALID_NUMBER'],
    [[{id:null,value:1}],{},'INVALID_TEXT'],
    [[{id:'a',value:NaN}],{},'INVALID_NUMBER'],
    [[{id:'a',value:Infinity}],{},'INVALID_NUMBER'],
    [[{id:'a',value:1,nested:{value:2}}],{},'INVALID_TABLE_CELL'],
    [[1,{id:'a',value:2}],{},'INVALID_TABLE_CELL'],
    [[['a',1]],{unknown:1},'UNKNOWN_TABLE_OPTION'],
    [{columns:['id','value'],rows:[['a',1]],extra:true},{},'UNKNOWN_TABLE_FIELD']
  ];
  for(const [input,options,code] of cases){const r=normalizeMapRows(input,options);assert.equal(r.status,'invalid');assert.equal(r.diagnostic.code,code);assert(r.diagnostic.path);}
  assert.equal(readMapTable(map,[{value:1}]).diagnostic.code,'MISSING_TABLE_KEY');assert.equal(readMapTable(map,[['a',1]],{joinBy:'auto'}).diagnostic.code,'INVALID_TABLE_JOIN');assert.equal(readMapTable({schema:'neural-map-data/1'},[]).diagnostic.code,'UNPREPARED_MAP');
});

test('budgets bound rows, columns, cells and text before returning owned output',()=>{
  for(const name of ['maxRows','maxColumns','maxCells','maxCharacters'])for(const bad of [0,-1,1.1,Infinity])assert.equal(normalizeMapRows([],{[name]:bad}).diagnostic.code,'INVALID_TABLE_BUDGET');
  assert.equal(normalizeMapRows([1,2],{maxRows:1}).status,'invalid');assert.equal(normalizeMapRows([{id:'a',value:1,extra:2}],{maxColumns:2}).diagnostic.code,'TABLE_COLUMN_LIMIT');
  assert.equal(normalizeMapRows([['a',1]],{maxCells:1}).diagnostic.code,'TABLE_CELL_LIMIT');assert.equal(normalizeMapRows([{id:'a',value:1}],{maxCells:1}).diagnostic.code,'TABLE_CELL_LIMIT');assert.equal(normalizeMapRows([{id:'long-key',value:1}],{maxCharacters:5}).diagnostic.code,'TABLE_CHARACTER_LIMIT');assert.equal(normalizeMapRows({columns:['id','value'],rows:[['a',1]]},{maxColumns:1}).status,'invalid');
  assert.deepEqual(unwrap(normalizeMapRows([1],{maxRows:1,maxColumns:1,maxCells:1})).cells,[[1]]);
});

test('accessors, sparse arrays and prototypes are never evaluated or mutated',()=>{
  let touched=0;const getter={id:'a'};Object.defineProperty(getter,'value',{enumerable:true,get(){touched++;return 1;}});assert.equal(normalizeMapRows([getter]).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(touched,0);
  const tuple=['a',1];Object.defineProperty(tuple,'1',{get(){touched++;return 1;}});assert.equal(normalizeMapRows([tuple]).diagnostic.code,'INVALID_ARRAY');assert.equal(touched,0);
  const sparse=[];sparse.length=1;assert.equal(normalizeMapRows(sparse).diagnostic.code,'INVALID_ARRAY');assert.equal(normalizeMapRows([Object.create({id:'a',value:1})]).diagnostic.code,'INVALID_OBJECT');
  const row=Object.create(null);row.id='a';row.value=0;row.__proto__='literal';const result=unwrap(normalizeMapRows([row]));assert.deepEqual(result.columns,['id','value','__proto__']);assert.equal(result.cells[0][2],'literal');assert(!Object.isFrozen(row));assert.equal({}.literal,undefined);
});

test('ambiguous source aliases reject the join transaction without changing prior scene',()=>{
  const ambiguous=unwrap(prepareMap({type:'FeatureCollection',features:['a','b'].map(id=>({type:'Feature',id,properties:{code:1},geometry:null}))},{source}));
  const before=unwrap(planMap(ambiguous,{width:800,height:480})),result=readMapTable(ambiguous,[[1,4]],{mapKey:'code'});assert.equal(result.diagnostic.code,'AMBIGUOUS_JOIN');assert.equal(before.baseFeatures.length,2);assert.deepEqual(before.baseFeatures.map(f=>f.availability),['absent','absent']);
});
