import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareMap,planMap,parseCsv,readMapTable,transformMapTable} from '../dist/index.js';
const ok=result=>{assert.equal(result.status,'ok',result.diagnostic?.message);return result.value;};
const input={columns:['note','id','value','flag'],rows:[['excluded','a',8,true],['zero','b',0,false],['null','c',null,true],['absent','d',undefined,false],['unmatched','unknown',19,true]]};
const map=ok(prepareMap({type:'FeatureCollection',features:['a','b','c','d'].map((id,i)=>({type:'Feature',id,properties:{name:id},geometry:{type:'Point',coordinates:[i,0]}}))},{source:{title:'Authored test map',url:'local:',license:'Fixture',version:'1',attribution:'No administrative geography'}}));

test('inclusive source selection retains complete original scalar data and provenance without altering the map',()=>{
 const before=JSON.stringify(map),result=ok(transformMapTable(input,{startRow:1,startColumn:1,endColumn:2}));
 assert.deepEqual(result.original,input);assert.deepEqual(result.table,{columns:['id','value'],rows:[['b',0],['c',null],['d',undefined],['unknown',19]]});assert.deepEqual(result.sourceRows,[1,2,3,4]);assert.deepEqual(result.sourceColumns,[1,2]);assert.equal(result.transposed,false);
 const joined=ok(readMapTable(map,result.table));assert.deepEqual(joined.data,[{featureId:'b',value:0},{featureId:'c',value:null}]);assert.deepEqual(joined.unmatchedKeys,['unknown']);assert.deepEqual(joined.table.rows.map(row=>row.availability),['value','null','absent','value']);
 const frame=ok(planMap(map,{width:500,height:300,data:joined.data}));assert.deepEqual(frame.baseFeatures.map(feature=>feature.availability),['absent','value','null','absent']);assert.equal(frame.baseFeatures.length,4);assert.equal(JSON.stringify(map),before);
});

test('transposition promotes actual source labels and preserves zero, null, absence and metadata',()=>{
 const source={columns:['metric','b','c','d','unknown'],rows:[['value',0,null,undefined,21],['name','Beta','Gamma','Delta','Unmatched'],['flag',false,true,false,true]]},result=ok(transformMapTable(source,{transpose:true}));
 assert.deepEqual(result.table,{columns:['metric','value','name','flag'],rows:[['b',0,'Beta',false],['c',null,'Gamma',true],['d',undefined,'Delta',false],['unknown',21,'Unmatched',true]]});assert.deepEqual(result.sourceRows,[0,1,2]);assert.deepEqual(result.sourceColumns,[0,1,2,3,4]);assert.equal(result.transposed,true);
 const joined=ok(readMapTable(map,result.table,{idKey:'metric'}));assert.deepEqual(joined.data,[{featureId:'b',value:0},{featureId:'c',value:null}]);assert.deepEqual(joined.unmatchedKeys,['unknown']);assert.deepEqual(joined.table.rows.map(row=>row.availability),['value','null','absent','value']);assert.deepEqual(result.original,source);
 // Every output scalar maps back using two compact vectors, never a per-cell provenance matrix.
 for(let r=0;r<result.table.rows.length;r++)for(let c=0;c<result.table.columns.length;c++)assert.equal(result.table.rows[r][c],c===0?result.original.columns[result.sourceColumns[r+1]]:result.original.rows[result.sourceRows[c-1]][result.sourceColumns[r+1]]);
});

test('ranges apply before transposition and header cells keep their original coordinate',()=>{
 const source={columns:['skip','metric','a','b','unused'],rows:[['skip','ignored',8,9,10],['row','value',0,null,7],['row','name','Alpha','Beta','Other']]},result=ok(transformMapTable(source,{startRow:1,endRow:2,startColumn:1,endColumn:3,transpose:true}));
 assert.deepEqual(result.table,{columns:['metric','value','name'],rows:[['a',0,'Alpha'],['b',null,'Beta']]});assert.deepEqual(result.sourceRows,[1,2]);assert.deepEqual(result.sourceColumns,[1,2,3]);assert.equal(result.table.columns[0],result.original.columns[result.sourceColumns[0]]);assert.equal(result.table.columns[1],result.original.rows[result.sourceRows[0]][result.sourceColumns[0]]);
});

test('default copies and empty or clipped ranges have explicit schemas without invented names',()=>{
 assert.deepEqual(ok(transformMapTable(input)).table,input);const clipped=ok(transformMapTable(input,{endRow:999,endColumn:999}));assert.deepEqual(clipped.table,input);
 const noRows=ok(transformMapTable(input,{startRow:20}));assert.deepEqual(noRows.table,{columns:input.columns,rows:[]});assert.deepEqual(noRows.sourceRows,[]);
 const noColumns=ok(transformMapTable(input,{startColumn:20}));assert.deepEqual(noColumns.table,{columns:[],rows:input.rows.map(()=>[])});assert.deepEqual(noColumns.sourceColumns,[]);
 assert.deepEqual(ok(transformMapTable({columns:[],rows:[]},{transpose:true})).table,{columns:[],rows:[]});assert.deepEqual(ok(transformMapTable({columns:['metric','a'],rows:[]},{transpose:true})).table,{columns:['metric'],rows:[['a']]});
 assert.equal(transformMapTable(input,{startColumn:20,transpose:true}).diagnostic.code,'EMPTY_TABLE_TRANSPOSE');
});

test('invalid ranges and non-string or duplicate promoted headers return diagnostics',()=>{
 for(const option of ['startRow','endRow','startColumn','endColumn'])for(const value of [-1,1.1,Infinity,NaN,'1',null,Number.MAX_SAFE_INTEGER+1])assert.equal(transformMapTable(input,{[option]:value}).diagnostic.code,'INVALID_TABLE_RANGE');
 for(const options of [{startRow:2,endRow:1},{startColumn:2,endColumn:1}])assert.equal(transformMapTable(input,options).diagnostic.code,'INVALID_TABLE_RANGE');
 for(const rows of [[[0,1]],[[null,1]],[[undefined,1]],[[true,1]],[['',1]],[['metric',1]],[['value',0],['value',1]]])assert.equal(transformMapTable({columns:['metric','a'],rows},{transpose:true}).status,'invalid');
 assert.equal(transformMapTable(input,{transpose:'true'}).diagnostic.code,'INVALID_TABLE_TRANSPOSE');assert.equal(transformMapTable(input,{unknown:1}).diagnostic.code,'UNKNOWN_TABLE_OPTION');
});

test('complete source validation and budgets include excluded cells and transformed dimensions',()=>{
 const bad={columns:['id','value'],rows:[['a',0],['excluded',Infinity]]};assert.equal(transformMapTable(bad,{endRow:0}).diagnostic.code,'INVALID_NUMBER');
 assert.equal(transformMapTable({columns:['id','id'],rows:[['a',0]]}).diagnostic.code,'DUPLICATE_TABLE_COLUMN');assert.equal(transformMapTable({columns:['id','value'],rows:[['a']]}).diagnostic.code,'TABLE_ROW_WIDTH');
 assert.equal(transformMapTable({columns:['id'],rows:[['a'],['excluded long original text']]},{endRow:0,maxCharacters:5}).diagnostic.code,'TABLE_CHARACTER_LIMIT');
 assert.equal(transformMapTable({columns:['id','value'],rows:[['a',0]]},{maxCells:3}).diagnostic.code,'TABLE_CELL_LIMIT');assert.equal(ok(transformMapTable({columns:['id','value'],rows:[['a',0]]},{maxCells:4})).table.rows.length,1);
 assert.equal(transformMapTable({columns:['metric','a'],rows:[['value',0],['name','A']]},{transpose:true,maxColumns:2}).diagnostic.code,'TABLE_COLUMN_LIMIT');
 assert.equal(transformMapTable({columns:['metric','a','b'],rows:[['value',0,1]]},{transpose:true,maxRows:1}).diagnostic.code,'TABLE_ROW_LIMIT');
 for(const option of ['maxRows','maxColumns','maxCells','maxCharacters'])for(const value of [0,-1,1.5,Infinity])assert.equal(transformMapTable({columns:[],rows:[]},{[option]:value}).diagnostic.code,'INVALID_TABLE_BUDGET');
});

test('accessors, sparse inputs and unsupported scalar objects are rejected without evaluating or freezing caller data',()=>{
 let reads=0;const options={};Object.defineProperty(options,'transpose',{enumerable:true,get(){reads++;return true;}});assert.equal(transformMapTable(input,options).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');
 const row=['a',0];Object.defineProperty(row,'1',{get(){reads++;return 1;}});assert.equal(transformMapTable({columns:['id','value'],rows:[row]}).diagnostic.code,'INVALID_ARRAY');
 const table={rows:[]};Object.defineProperty(table,'columns',{enumerable:true,get(){reads++;return ['id'];}});assert.equal(transformMapTable(table).diagnostic.code,'ACCESSOR_NOT_SUPPORTED');assert.equal(reads,0);
 const sparse=[];sparse.length=1;assert.equal(transformMapTable({columns:['id'],rows:[sparse]}).diagnostic.code,'INVALID_ARRAY');assert.equal(transformMapTable({columns:['id'],rows:[[{id:'a'}]]}).diagnostic.code,'INVALID_TABLE_CELL');
 const mutable={columns:['id','value'],rows:[['a',0],['b',undefined]]},result=ok(transformMapTable(mutable));assert(!Object.isFrozen(mutable));assert(!Object.isFrozen(mutable.rows[0]));mutable.rows[0][1]=99;mutable.columns[0]='changed';assert.equal(result.original.rows[0][1],0);assert.equal(result.original.columns[0],'id');assert(Object.isFrozen(result.original.rows[0]));assert(Object.isFrozen(result.table.rows[0]));assert(Object.isFrozen(result.sourceRows));
});

test('CSV string cells transform literally; measurement conversion stays explicit and preserves original source',()=>{
 const parsed=ok(parseCsv('metric,a,b,c\nvalue,0,,12\nname,Alpha,Beta,Gamma'));const transformed=ok(transformMapTable(parsed,{transpose:true}));assert.deepEqual(transformed.table,{columns:['metric','value','name'],rows:[['a','0','Alpha'],['b','','Beta'],['c','12','Gamma']]});
 const converted={columns:transformed.table.columns,rows:transformed.table.rows.map(([id,value,name])=>[id,value===''?null:Number(value),name])},joined=ok(readMapTable(map,converted,{idKey:'metric'}));assert.deepEqual(joined.data,[{featureId:'a',value:0},{featureId:'b',value:null},{featureId:'c',value:12}]);assert.equal(transformed.original.rows[0][1],'0');assert.equal(transformed.original.rows[0][2],'');assert(Object.isFrozen(parsed));assert.equal(transformed.original.rows.length,2);
});
