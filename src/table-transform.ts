import type {MapResult} from './types.js';
import type {MapTableCell,MapTableInput} from './tabular.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export interface MapTableTransformOptions {
  /** Zero-based inclusive data-row range; the separate columns header is not a data row. */
  readonly startRow?:number;readonly endRow?:number;
  /** Zero-based inclusive source-column range. Selection occurs before transposition. */
  readonly startColumn?:number;readonly endColumn?:number;
  /** Promote the first selected column to headers; source headers become first-column cells. */
  readonly transpose?:boolean;
  readonly maxRows?:number;readonly maxColumns?:number;
  /** Combined original and transformed data-cell slots, checked before allocating owned copies. */
  readonly maxCells?:number;readonly maxCharacters?:number;
}
export interface MapTableTransform {
  readonly schema:'neural-map-table-transform/1';
  /** Owned complete source table, including excluded rows/columns and absent scalar cells. */
  readonly original:MapTableInput;
  readonly table:MapTableInput;
  /** Selected original data-row/column indices, before transposition. Headers have no row index. */
  readonly sourceRows:readonly number[];readonly sourceColumns:readonly number[];
  readonly transposed:boolean;
}
const optionNames=new Set(['startRow','endRow','startColumn','endColumn','transpose','maxRows','maxColumns','maxCells','maxCharacters']);
function budget(value:unknown,fallback:number,maximum:number,path:string):number {
  const n=value===undefined?fallback:value;
  if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>maximum)fail('INVALID_TABLE_BUDGET','Table budgets must be bounded positive integers.',path);
  return n;
}
function range(length:number,start:unknown,end:unknown,path:string):Readonly<{first:number;count:number}> {
  const valid=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
  if(start!==undefined&&!valid(start)||end!==undefined&&!valid(end))fail('INVALID_TABLE_RANGE','Range indices must be nonnegative safe integers.',path);
  const first=start as number|undefined??0,last=end as number|undefined;
  if(last!==undefined&&last<first)fail('INVALID_TABLE_RANGE','Range end must not precede its start.',path);
  return {first,count:Math.max(0,Math.min(length-1,last??length-1)-first+1)};
}
/**
 * Select source data rows/columns, then optionally transpose a scalar table.
 * No cell is coerced. In particular zero, explicit null and undefined remain distinct.
 * Header promotion requires actual unique nonempty strings; no IDs/names are fabricated.
 */
export function transformMapTable(input:MapTableInput,options:MapTableTransformOptions={}):MapResult<MapTableTransform>{return attempt(()=>{
  const o=record(options,'options');for(const key of Object.keys(o))if(!optionNames.has(key))fail('UNKNOWN_TABLE_OPTION','Unknown table transformation option.','options.'+key);
  if(o.transpose!==undefined&&typeof o.transpose!=='boolean')fail('INVALID_TABLE_TRANSPOSE','transpose must be boolean.','options.transpose');
  const maxRows=budget(o.maxRows,1_000_000,2_000_000,'options.maxRows'),maxColumns=budget(o.maxColumns,256,4096,'options.maxColumns'),maxCells=budget(o.maxCells,16_000_000,64_000_000,'options.maxCells'),maxCharacters=budget(o.maxCharacters,16_000_000,64_000_000,'options.maxCharacters');
  const table=record(input,'table');for(const key of Object.keys(table))if(key!=='columns'&&key!=='rows')fail('UNKNOWN_TABLE_FIELD','A table accepts only columns and rows.','table.'+key);
  const rawColumns=array(table.columns,'table.columns',maxColumns),rawRows=array(table.rows,'table.rows',maxRows),rows=range(rawRows.length,o.startRow,o.endRow,'options.rows'),columns=range(rawColumns.length,o.startColumn,o.endColumn,'options.columns'),transposed=o.transpose===true;
  if(transposed&&!columns.count&&(rows.count||rawColumns.length))fail('EMPTY_TABLE_TRANSPOSE','Transposition needs at least one selected source column.','options.columns');
  const outputRows=transposed?Math.max(0,columns.count-1):rows.count,outputColumns=transposed?(columns.count?rows.count+1:0):columns.count;
  if(outputRows>maxRows)fail('TABLE_ROW_LIMIT','Transformed table exceeds the row budget.','options.transpose');
  if(outputColumns>maxColumns)fail('TABLE_COLUMN_LIMIT','Transformed table exceeds the column budget.','options.transpose');
  if(rawRows.length*rawColumns.length+outputRows*outputColumns>maxCells)fail('TABLE_CELL_LIMIT','Original and transformed tables exceed the combined cell budget.','table.rows');
  let characters=0;const count=(value:string,path:string)=>{characters+=value.length;if(characters>maxCharacters)fail('TABLE_CHARACTER_LIMIT','Complete source table exceeds the character budget.',path);};
  const seen=new Set<string>();
  // Validate every source cell, including excluded ranges, before making owned copies.
  for(let c=0;c<rawColumns.length;c++){const value=text(rawColumns[c],'table.columns['+c+']');if(seen.has(value))fail('DUPLICATE_TABLE_COLUMN','Column names must be unique.','table.columns['+c+']');seen.add(value);count(value,'table.columns['+c+']');}
  for(let r=0;r<rawRows.length;r++){
    const row=array(rawRows[r],'table.rows['+r+']',maxColumns);if(row.length!==rawColumns.length)fail('TABLE_ROW_WIDTH','Every row must match the source column count.','table.rows['+r+']');
    for(let c=0;c<row.length;c++){const value=row[c],path='table.rows['+r+']['+c+']';if(typeof value==='number')finite(value,path);else if(typeof value==='string')count(value,path);else if(value!==undefined&&value!==null&&typeof value!=='boolean')fail('INVALID_TABLE_CELL','Table cells must be finite scalar values, null or undefined.',path);}
  }
  if(transposed){const headers=new Set<string>();for(let r=0;r<rows.count;r++){const value=text((rawRows[rows.first+r] as unknown[])[columns.first],'table.rows['+(rows.first+r)+']['+columns.first+']');if(headers.has(value)||value===rawColumns[columns.first])fail('DUPLICATE_TABLE_COLUMN','Promoted headers must be unique.','table.rows['+(rows.first+r)+']['+columns.first+']');headers.add(value);}}
  const originalColumns:string[]=[],originalRows:MapTableCell[][]=[];
  for(let c=0;c<rawColumns.length;c++)originalColumns.push(rawColumns[c] as string);
  for(let r=0;r<rawRows.length;r++){const row:MapTableCell[]=[];for(let c=0;c<rawColumns.length;c++)row.push((rawRows[r] as MapTableCell[])[c]);originalRows.push(row);}
  const sourceRows:number[]=[],sourceColumns:number[]=[];for(let r=0;r<rows.count;r++)sourceRows.push(rows.first+r);for(let c=0;c<columns.count;c++)sourceColumns.push(columns.first+c);
  const selectedColumns:string[]=[],selectedRows:MapTableCell[][]=[];
  if(transposed&&columns.count){
    selectedColumns.push(originalColumns[columns.first]!);for(const r of sourceRows)selectedColumns.push(originalRows[r]![columns.first] as string);
    for(let c=1;c<sourceColumns.length;c++){const column=sourceColumns[c]!,row:MapTableCell[]=[originalColumns[column]!];for(const r of sourceRows)row.push(originalRows[r]![column]);selectedRows.push(row);}
  }else if(!transposed){
    for(const c of sourceColumns)selectedColumns.push(originalColumns[c]!);for(const r of sourceRows){const row:MapTableCell[]=[];for(const c of sourceColumns)row.push(originalRows[r]![c]);selectedRows.push(row);}
  }
  return freeze({schema:'neural-map-table-transform/1' as const,original:{columns:originalColumns,rows:originalRows},table:{columns:selectedColumns,rows:selectedRows},sourceRows,sourceColumns,transposed});
});}
