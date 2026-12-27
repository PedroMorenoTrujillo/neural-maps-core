import type {CsvOptions,DataTable,MapResult,MapCsvOptions,PreparedMap,CsvMapData} from './types.js';
import {array,attempt,record,finite,fail,freeze} from './validation.js';
import {joinMapData} from './join.js';
const budget=(value:unknown,fallback:number,max:number,path:string)=>{const n=value===undefined?fallback:finite(value,path);if(!Number.isInteger(n)||n<1||n>max)fail('INVALID_CSV_BUDGET','CSV budgets must be bounded positive integers.',path);return n;};
/** Strict RFC-style quoted fields, including embedded delimiters and CR/LF. */
export function parseCsv(input:string,options:CsvOptions={}):MapResult<DataTable>{return attempt(()=>{
  const o=record(options,'options'),maxChars=budget(o.maxChars,16_000_000,64_000_000,'maxChars'),maxRows=budget(o.maxRows,1_000_000,2_000_000,'maxRows'),maxColumns=budget(o.maxColumns,256,4096,'maxColumns');
  if(typeof input!=='string'||input.length>maxChars)fail('CSV_SIZE_LIMIT','CSV must be a string within the configured character budget.','csv');
  const delimiter=o.delimiter===undefined?',':o.delimiter;if(typeof delimiter!=='string'||delimiter.length!==1||/[\r\n"\u0000]/.test(delimiter))fail('INVALID_CSV_DELIMITER','CSV delimiter must be one character other than a quote, newline or NUL.','delimiter');if(o.header!==undefined&&typeof o.header!=='boolean')fail('INVALID_CSV_HEADER','header must be boolean.','header');
  if(o.skipEmptyLines!==undefined&&typeof o.skipEmptyLines!=='boolean')fail('INVALID_CSV_OPTION','skipEmptyLines must be boolean.','skipEmptyLines');
  const header=o.header!==false,rows:string[][]=[];let row:string[]=[],field='',quoted=false,closed=false,hasField=false;
  const fieldEnd=()=>{if(row.length>=maxColumns)fail('CSV_COLUMN_LIMIT','CSV column budget exceeded.','csv');row.push(field);field='';closed=false;hasField=false;};
  const rowEnd=()=>{if(o.skipEmptyLines!==false&&!row.length&&!hasField&&!closed&&!field.length)return;fieldEnd();if(rows.length>=maxRows+(header?1:0))fail('CSV_ROW_LIMIT','CSV row budget exceeded.','csv');rows.push(row);row=[];};
  const start=input.charCodeAt(0)===0xfeff?1:0;
  for(let i=start;i<input.length;i++){const char=input[i]!;
    if(char==='\u0000')fail('INVALID_CSV_CHARACTER','NUL is not supported in CSV.','csv['+i+']');
    if(quoted){if(char==='"'){if(input[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=char;continue;}
    if(closed){if(char===delimiter){fieldEnd();continue;}if(char==='\r'||char==='\n'){rowEnd();if(char==='\r'&&input[i+1]==='\n')i++;continue;}if(char===' '||char==='\t')continue;fail('CSV_AFTER_QUOTE','Only delimiter, newline or whitespace may follow a closing quote.','csv['+i+']');}
    if(char==='"'){if(hasField||field.length)fail('CSV_UNEXPECTED_QUOTE','Quotes must start a field.','csv['+i+']');quoted=true;hasField=true;continue;}
    if(char===delimiter){fieldEnd();continue;}if(char==='\r'||char==='\n'){rowEnd();if(char==='\r'&&input[i+1]==='\n')i++;continue;}field+=char;hasField=true;
  }
  if(quoted)fail('CSV_UNCLOSED_QUOTE','CSV ends inside a quoted field.','csv');if(hasField||closed||field.length||row.length)rowEnd();
  if(!rows.length)return freeze({columns:[],rows:[]});const columns=header?rows.shift()!:rows[0]!.map((_,i)=>String(i));if(header){const names=new Set<string>();for(const name of columns){if(!name.length||names.has(name))fail('CSV_COLUMN_NAMES','Header names must be nonempty and unique.','csv.header');names.add(name);}}
  for(const [i,row] of rows.entries())if(row.length!==columns.length)fail('CSV_ROW_WIDTH','Every CSV row must match the number of columns.','csv.rows['+i+']');return freeze({columns,rows});
});}
/** Column mapping used by CSV and adapters that already have a rectangular text table. */
export type MapTextTableOptions=Pick<MapCsvOptions,'idColumn'|'valueColumn'|'mapKey'|'decimalPoint'>;

function joinTextTable(map:PreparedMap,table:DataTable,options:MapTextTableOptions,path:string):CsvMapData {
  const input=record(options,'options');
  const column=(value:unknown,fallback:string):number=>{
    const key=value===undefined?fallback:value;
    const index=typeof key==='number'?key:typeof key==='string'?table.columns.indexOf(key):-1;
    if(!Number.isInteger(index)||index<0||index>=table.columns.length){
      fail('UNKNOWN_CSV_COLUMN','Table column is missing or out of range.','columns.'+fallback);
    }
    return index;
  };
  const idColumn=column(input.idColumn,'id'),valueColumn=column(input.valueColumn,'value');
  const decimal=input.decimalPoint??'.';
  if(decimal!=='.'&&decimal!==',')fail('INVALID_DECIMAL_POINT','decimalPoint must be a dot or comma.','decimalPoint');
  const rows=table.rows.map((row,i)=>{
    const raw=row[valueColumn]!.trim(),normalized=decimal===','?raw.replace(',','.'):raw;
    const pathValue=path+'.rows['+i+'].value';
    if(normalized&&!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)){
      fail('INVALID_CSV_NUMBER','Expected a finite decimal measurement or an empty field.',pathValue);
    }
    const value=normalized?finite(Number(normalized),pathValue):null;
    return {id:row[idColumn]!,value};
  });
  const joined=joinMapData(map,rows,{joinBy:[(input.mapKey??'id') as string,'id']});
  if(joined.status==='invalid')fail(joined.diagnostic.code,joined.diagnostic.message,joined.diagnostic.path);
  return freeze({...joined.value,table});
}

/** Resolve CSV measurements to existing source IDs. Unmatched rows remain in the table. */
export function readMapCsv(map:PreparedMap,input:string,options:MapCsvOptions={}):MapResult<CsvMapData>{return attempt(()=>{
  const result=parseCsv(input,options);
  if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
  return joinTextTable(map,result.value,options,'csv');
});}

/** Join an owned snapshot of a rectangular text table using the CSV measurement rules. */
export function readMapTextTable(map:PreparedMap,input:DataTable,options:MapTextTableOptions={}):MapResult<CsvMapData>{return attempt(()=>{
  const table=record(input,'table');
  let characters=0;
  const text=(cell:unknown,path:string):string=>{
    if(typeof cell!=='string')fail('INVALID_TABLE_CELL','Expected a table text cell.',path);
    characters+=cell.length;
    if(characters>64_000_000)fail('TABLE_CHARACTER_LIMIT','Table character budget exceeded.',path);
    return cell;
  };
  const columns=array(table.columns,'table.columns',4096).map((value,index)=>text(value,'table.columns['+index+']'));
  if(columns.some(name=>!name.length)||new Set(columns).size!==columns.length){
    fail('TABLE_COLUMN_NAMES','Column names must be nonempty and unique.','table.columns');
  }
  const rawRows=array(table.rows,'table.rows');
  if(rawRows.length*columns.length>16_000_000)fail('TABLE_CELL_LIMIT','Table cell budget exceeded.','table.rows');
  const rows=rawRows.map((value,index)=>{
    const path='table.rows['+index+']',row=array(value,path,columns.length);
    if(row.length!==columns.length)fail('TABLE_ROW_WIDTH','Every row must match the width of the table.',path);
    return row.map((cell,offset)=>text(cell,path+'['+offset+']'));
  });
  return joinTextTable(map,{columns,rows},options,'table');
});}
