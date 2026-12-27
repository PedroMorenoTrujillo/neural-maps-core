import type {JoinedMapData,MapDatum,MapResult,PreparedMap} from './types.js';
import {isPreparedMap} from './prepare.js';
import {joinMapData} from './join.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

/** Scalar cells keep missing (undefined) distinct from explicit null. No coercion occurs. */
export type MapTableCell=string|number|boolean|null|undefined;
export interface MapRowsOptions {
  /** Tuple field names, e.g. ['code', 'reading', 'name']. Default tuples use ['id','value']. */
  readonly keys?:readonly string[];
  readonly idKey?:string;readonly valueKey?:string;readonly nameKey?:string;
  readonly maxRows?:number;readonly maxColumns?:number;readonly maxCells?:number;readonly maxCharacters?:number;
}
export interface MapTableInput {readonly columns:readonly string[];readonly rows:readonly (readonly MapTableCell[])[];}
export interface NormalizedMapRow {
  readonly sourceIndex:number;readonly key:string|undefined;readonly name:string|undefined;
  readonly value:number|null|undefined;readonly availability:'value'|'null'|'absent';
}
export interface NormalizedMapRows {
  readonly schema:'neural-map-table/1';readonly format:'values'|'tuples'|'objects'|'table';
  readonly columns:readonly string[];readonly cells:readonly (readonly MapTableCell[])[];
  readonly rows:readonly NormalizedMapRow[];
}
export interface MapTableOptions extends MapRowsOptions {
  /** Values default to positional joining; other row formats default to keys. */
  readonly joinBy?:'key'|'position';
  /** Source feature property used for a key join; default is the original feature ID. */
  readonly mapKey?:string;
}
export interface MapTableMatch {readonly sourceIndex:number;readonly featureId:string|undefined;}
export interface MapTableData extends JoinedMapData {
  /** Every original row, including missing measurements and unmatched keys. */
  readonly table:NormalizedMapRows;readonly matches:readonly MapTableMatch[];
}
const optionNames=new Set(['keys','idKey','valueKey','nameKey','maxRows','maxColumns','maxCells','maxCharacters']);
const checkedOptions=(input:unknown,extra:readonly string[]=[]):Record<string,unknown>=>{
  const o=record(input,'options');for(const name of Object.keys(o))if(!optionNames.has(name)&&!extra.includes(name))fail('UNKNOWN_TABLE_OPTION','Unknown table option.','options.'+name);return o;
};
const budget=(value:unknown,fallback:number,maximum:number,path:string):number=>{
  const n=value===undefined?fallback:value;if(typeof n!=='number'||!Number.isFinite(n)||!Number.isInteger(n)||n<1||n>maximum)fail('INVALID_TABLE_BUDGET','Table budgets must be bounded positive integers.',path);return n;
};
/**
 * Normalize numerical values, keyed tuples, plain row objects or a scalar column table.
 *
 * normalizeMapRows([['ES', 0], ['PT', null], ['FR', undefined]])
 * normalizeMapRows([[101, 3, 'Madrid']], {keys:['code','reading','name'],idKey:'code',valueKey:'reading'})
 *
 * Metadata columns are retained as scalar cells. Nested objects/functions/accessors are
 * rejected instead of evaluated or retained by reference. Inputs are never frozen.
 */
export function normalizeMapRows(input:readonly unknown[]|MapTableInput,options:MapRowsOptions={}):MapResult<NormalizedMapRows>{return attempt(()=>{
  const o=checkedOptions(options),maxRows=budget(o.maxRows,1_000_000,2_000_000,'options.maxRows'),maxColumns=budget(o.maxColumns,256,4096,'options.maxColumns'),maxCells=budget(o.maxCells,16_000_000,64_000_000,'options.maxCells'),maxCharacters=budget(o.maxCharacters,16_000_000,64_000_000,'options.maxCharacters');
  let characters=0;
  const countText=(value:string,path:string)=>{characters+=value.length;if(characters>maxCharacters)fail('TABLE_CHARACTER_LIMIT','Table character budget exceeded.',path);};
  const columnNames=(value:unknown,path:string):string[]=>{
    const values=array(value,path,maxColumns),seen=new Set<string>();return values.map((v,i)=>{const name=text(v,path+'['+i+']');if(seen.has(name))fail('DUPLICATE_TABLE_COLUMN','Column names must be unique.',path+'['+i+']');seen.add(name);countText(name,path);return name;});
  };
  const cell=(value:unknown,path:string):MapTableCell=>{
    if(value===null||value===undefined||typeof value==='boolean')return value;
    if(typeof value==='number')return finite(value,path);
    if(typeof value==='string'){countText(value,path);return value;}
    return fail('INVALID_TABLE_CELL','Table cells must be finite scalar values, null or undefined.',path);
  };
  let format:NormalizedMapRows['format'],sourceRows:unknown[],columns:string[],cells:MapTableCell[][];
  const tupleCells=(rows:unknown[]):MapTableCell[][]=>{
    if(rows.length*columns.length>maxCells)fail('TABLE_CELL_LIMIT','Table cell budget exceeded.','rows');
    return rows.map((raw,i)=>{const row=array(raw,'rows['+i+']',maxColumns);if(row.length!==columns.length)fail('TABLE_ROW_WIDTH','Every tuple must match the configured column count.','rows['+i+']');return row.map((value,j)=>cell(value,'rows['+i+']['+j+']'));});
  };
  if(!Array.isArray(input)){
    const table=record(input,'table');for(const name of Object.keys(table))if(name!=='columns'&&name!=='rows')fail('UNKNOWN_TABLE_FIELD','A table accepts only columns and rows.','table.'+name);
    if(o.keys!==undefined)fail('CONFLICTING_TABLE_COLUMNS','A table already defines its columns; keys is only for tuples.','options.keys');
    format='table';columns=columnNames(table.columns,'table.columns');sourceRows=array(table.rows,'table.rows',maxRows);cells=tupleCells(sourceRows);
  }else{
    sourceRows=array(input,'rows',maxRows);
    const first=sourceRows[0];
    if(o.keys!==undefined||Array.isArray(first)){
      format='tuples';columns=columnNames(o.keys??['id','value'],'options.keys');cells=tupleCells(sourceRows);
    }else if(first!==null&&typeof first==='object'){
      format='objects';columns=[];const known=new Set<string>();
      const objects=sourceRows.map((raw,i)=>{const row=record(raw,'rows['+i+']');for(const name of Object.keys(row))if(!known.has(name)){if(columns.length>=maxColumns)fail('TABLE_COLUMN_LIMIT','Table column budget exceeded.','rows['+i+']');if(sourceRows.length*(columns.length+1)>maxCells)fail('TABLE_CELL_LIMIT','Table cell budget exceeded.','rows');text(name,'rows['+i+'].columns');countText(name,'rows['+i+'].columns');known.add(name);columns.push(name);}return row;});
      if(sourceRows.length*columns.length>maxCells)fail('TABLE_CELL_LIMIT','Table cell budget exceeded.','rows');
      cells=objects.map((row,i)=>columns.map(name=>cell(row[name],'rows['+i+'].'+name)));
    }else{
      format='values';columns=['value'];if(sourceRows.length>maxCells)fail('TABLE_CELL_LIMIT','Table cell budget exceeded.','rows');cells=sourceRows.map((value,i)=>[cell(value,'rows['+i+']')]);
    }
  }
  const selector=(name:'idKey'|'valueKey'|'nameKey',fallback:string):number=>{
    const key=o[name]===undefined?fallback:text(o[name],'options.'+name),index=columns.indexOf(key);
    if(o[name]!==undefined&&index<0)fail('UNKNOWN_TABLE_COLUMN','The selected column does not exist.','options.'+name);return index;
  };
  const idColumn=selector('idKey','id'),valueColumn=selector('valueKey','value'),nameColumn=selector('nameKey','name'),seenKeys=new Set<string>();
  const rows:NormalizedMapRow[]=cells.map((row,sourceIndex)=>{
    const rawKey=idColumn<0?undefined:row[idColumn];let key:string|undefined;
    if(rawKey!==undefined){key=typeof rawKey==='number'?String(finite(rawKey,'rows['+sourceIndex+'].id')):text(rawKey,'rows['+sourceIndex+'].id');if(seenKeys.has(key))fail('DUPLICATE_DATA_ID','Tabular keys must be unique.','rows['+sourceIndex+'].id');seenKeys.add(key);}
    const rawName=nameColumn<0?undefined:row[nameColumn],name=rawName===undefined?undefined:text(rawName,'rows['+sourceIndex+'].name'),rawValue=valueColumn<0?undefined:row[valueColumn],value=rawValue===undefined||rawValue===null?rawValue:finite(rawValue,'rows['+sourceIndex+'].value');
    return {sourceIndex,key,name,value,availability:value===undefined?'absent':value===null?'null':'value'};
  });
  return freeze({schema:'neural-map-table/1' as const,format,columns,cells,rows});
});}

/**
 * Resolve normalized rows to original map identities using joinMapData. Missing
 * measurements do not generate MapDatum records; explicit null records remain null.
 *
 * readMapTable(map,[0,null,undefined]) // exact positional alignment, no invented IDs
 * readMapTable(map,[[101,0],[999,2]],{keys:['code','value'],idKey:'code',mapKey:'code'})
 */
export function readMapTable(map:PreparedMap,input:readonly unknown[]|MapTableInput,options:MapTableOptions={}):MapResult<MapTableData>{return attempt(()=>{
  if(!isPreparedMap(map))fail('UNPREPARED_MAP','Call prepareMap first.','map');
  const o=checkedOptions(options,['joinBy','mapKey']),normalOptions:Record<string,unknown>={};for(const name of optionNames)if(o[name]!==undefined)normalOptions[name]=o[name];
  const normalized=normalizeMapRows(input,normalOptions);if(normalized.status==='invalid')fail(normalized.diagnostic.code,normalized.diagnostic.message,normalized.diagnostic.path);const table=normalized.value;
  const joinBy=o.joinBy??(table.format==='values'?'position':'key');if(joinBy!=='key'&&joinBy!=='position')fail('INVALID_TABLE_JOIN','joinBy must be key or position.','options.joinBy');
  const mapKey=o.mapKey===undefined?'id':text(o.mapKey,'options.mapKey');if(joinBy==='position'&&o.mapKey!==undefined)fail('CONFLICTING_TABLE_JOIN','mapKey only applies to key joins.','options.mapKey');
  const joinRows=table.rows.map(row=>{
    if(joinBy==='position')return row.value??null;
    if(row.key===undefined)fail('MISSING_TABLE_KEY','Every row in a key join needs its source key.','rows['+row.sourceIndex+'].id');return {id:row.key,value:row.value??null};
  });
  const joined=joinMapData(map,joinRows,{joinBy:joinBy==='position'?null:[mapKey,'id']});if(joined.status==='invalid')fail(joined.diagnostic.code,joined.diagnostic.message,joined.diagnostic.path);
  const unmatched=new Set(joined.value.unmatchedKeys),matches:MapTableMatch[]=[],data:MapDatum[]=[];let matchedIndex=0;
  for(const row of table.rows){
    const featureId=joinBy==='key'&&unmatched.has(row.key!)?undefined:joined.value.data[matchedIndex++]!.featureId;
    matches.push({sourceIndex:row.sourceIndex,featureId});if(featureId!==undefined&&row.availability!=='absent')data.push({featureId,value:row.value!});
  }
  return freeze({data,unmatchedKeys:joined.value.unmatchedKeys,table,matches});
});}
