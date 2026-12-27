import test from 'node:test';import assert from 'node:assert/strict';import {parseCsv,readMapCsv,readMapTextTable,prepareMap,planMap} from '../dist/index.js';
const unwrap=r=>{assert.equal(r.status,'ok',r.diagnostic?.message);return r.value;},source={title:'Test',url:'local:',license:'Test',version:'1',attribution:'Test'},map=unwrap(prepareMap({type:'FeatureCollection',features:['01','02','03'].map((id,i)=>({type:'Feature',id,properties:{code:'code-'+i},geometry:null}))},{source}));
test('CSV preserves embedded delimiters, quote escapes, line endings and literal source keys',()=>{
 const table=unwrap(parseCsv('\ufeffid,value,note\r\n01,0,"a,b"\r\n02,,"line 1\r\nline ""2"""\r\n'));assert.deepEqual(table.columns,['id','value','note']);assert.deepEqual(table.rows,[['01','0','a,b'],['02','','line 1\r\nline "2"']]);assert(Object.isFrozen(table.rows[1]));
 assert.deepEqual(unwrap(parseCsv('a;b\n" x "; y ',{delimiter:';'})).rows,[[' x ',' y ']]);assert.deepEqual(unwrap(parseCsv('a\tb\n1\t2',{delimiter:'\t'})).rows,[['1','2']]);assert.deepEqual(unwrap(parseCsv('a,b\n1,2',{header:false})),{columns:['0','1'],rows:[['a','b'],['1','2']]});
});
test('CSV diagnostics reject malformed quoting, row shapes, duplicate columns and budgets',()=>{
 for(const [csv,options,code] of [['id,value\n"open,2',{},'CSV_UNCLOSED_QUOTE'],['id,value\na"b,2',{},'CSV_UNEXPECTED_QUOTE'],['id,value\n"a"x,2',{},'CSV_AFTER_QUOTE'],['id,id\na,b',{},'CSV_COLUMN_NAMES'],['id,value\na',{},'CSV_ROW_WIDTH'],['id,value\na,1\nb,2',{maxRows:1},'CSV_ROW_LIMIT'],['id,value\na,1',{maxColumns:1},'CSV_COLUMN_LIMIT'],['id,value\na,1',{maxChars:4},'CSV_SIZE_LIMIT']])assert.equal(parseCsv(csv,options).diagnostic.code,code);
 assert.deepEqual(unwrap(parseCsv('')),{columns:[],rows:[]});assert.deepEqual(unwrap(parseCsv('id,value\n')),{columns:['id','value'],rows:[]});assert.deepEqual(unwrap(parseCsv('\nid,value\n\n01,2\n\n')).rows,[['01','2']]);assert.equal(parseCsv('id,value\n01,2\n\n',{skipEmptyLines:false}).diagnostic.code,'CSV_ROW_WIDTH');
});
test('CSV measurements preserve zero/null/absence and never create or delete source regions',()=>{
 const result=unwrap(readMapCsv(map,'id,value\n01,0\n02,\nunknown,42'));assert.deepEqual(result.data,[{featureId:'01',value:0},{featureId:'02',value:null}]);assert.deepEqual(result.unmatchedKeys,['unknown']);assert.equal(result.table.rows.length,3);const frame=unwrap(planMap(map,{width:800,height:480,data:result.data}));assert.deepEqual(frame.baseFeatures.map(f=>f.availability),['value','null','absent']);assert.equal(frame.baseFeatures.length,3);
});
test('explicit mapping, decimal comma and numeric overflow/formulas are validated without evaluating text',()=>{
 const result=unwrap(readMapCsv(map,'key;magnitude\ncode-0;"12,5"\ncode-1;0',{delimiter:';',idColumn:'key',valueColumn:'magnitude',mapKey:'code',decimalPoint:','}));assert.deepEqual(result.data,[{featureId:'01',value:12.5},{featureId:'02',value:0}]);
 for(const value of ['=2+2','0x10','Infinity','NaN','1e999','1.2.3'])assert.equal(readMapCsv(map,'id,value\n01,'+value).status,'invalid');assert.equal(readMapCsv(map,'id,value\n01,2\n01,3').diagnostic.code,'DUPLICATE_DATA_ID');assert.equal(readMapCsv(map,'id,value\n01,2',{idColumn:5}).diagnostic.code,'UNKNOWN_CSV_COLUMN');
});

test('rectangular text adapters use CSV joins and preserve their original snapshot',()=>{
  const input={columns:['key','reading','note'],rows:[['code-0','0','<literal>'],['code-1','','empty'],['foreign','5,5','unmatched']]};
  const options={idColumn:'key',valueColumn:1,mapKey:'code',decimalPoint:','};
  const result=unwrap(readMapTextTable(map,input,options));
  assert.deepEqual(result,unwrap(readMapCsv(map,'key;reading;note\ncode-0;0;<literal>\ncode-1;;empty\nforeign;5,5;unmatched',{...options,delimiter:';'})));
  assert.notEqual(result.table,input);
  assert(Object.isFrozen(result.table.rows[0]));
  assert(!Object.isFrozen(input.rows[0]));
  input.rows[0][1]='7';
  assert.equal(result.table.rows[0][1],'0');
  let reads=0;
  Object.defineProperty(input.rows[0],1,{get(){reads++;return '2';}});
  assert.equal(readMapTextTable(map,input,options).status,'invalid');
  assert.equal(reads,0);
});
