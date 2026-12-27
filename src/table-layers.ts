import {preparePointLayer} from './points.js';
import {prepareRouteLayer,prepareFlowLayer} from './routes.js';
import {normalizeMapRows} from './tabular.js';
import type {MapTableCell,MapTableInput} from './tabular.js';
import type {FlowDatum,FlowLayerOptions,MapResult,PointLayerOptions,PreparedPointLayer,PreparedRouteLayer,RouteLayerOptions} from './types.js';
import {array,attempt,fail,finite,record,text} from './validation.js';

export interface MapMeasurementColumns {
  readonly id:string;
  readonly name?:string;
  readonly value?:string;
  readonly colorValue?:string;
}
export interface MapPointColumns extends MapMeasurementColumns {readonly x:string;readonly y:string;}
export interface MapLineColumns extends MapMeasurementColumns {readonly startX:string;readonly startY:string;readonly endX:string;readonly endY:string;}
export interface MapFlowColumns extends MapMeasurementColumns {
  readonly from:string;
  readonly to:string;
  readonly fromLayer?:string;
  readonly toLayer?:string;
}

type Cell=(name:string)=>MapTableCell;
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function number(value:MapTableCell,path:string):number {
  return finite(typeof value==='string'&&decimal.test(value.trim())?Number(value):value,path);
}
function label(value:MapTableCell,path:string):string {
  return text(typeof value==='number'?String(value):value,path);
}
function observation(cell:Cell,field:string,path:string){
  const value=cell(field);
  return value===undefined||value===null?value:number(value,path+'.'+field);
}

function tableRows<T>(input:MapTableInput,columns:MapMeasurementColumns,required:readonly string[],allowed:readonly string[],
  map:(cell:Cell,path:string,common:Readonly<{id:string;name?:string;value?:number|null;colorValue?:number|null}>)=>T):T[]{
  const table=record(input,'table');
  const names=array(table.columns,'table.columns',4096).map((name,index)=>text(name,'table.columns['+index+']'));
  if(new Set(names).size!==names.length)fail('DUPLICATE_TABLE_COLUMN','Use unique source column names.','table.columns');
  const fields=record(columns,'columns'),indices=new Map<string,number>();
  for(const key of Object.keys(fields))if(!allowed.includes(key))
    fail('INVALID_LAYER_TABLE_COLUMN','Unsupported output field.','columns.'+key);
  for(const key of [...required,...allowed.filter(key=>!required.includes(key)&&fields[key]!==undefined)]){
    const index=names.indexOf(text(fields[key],'columns.'+key));
    if(index<0)fail('UNKNOWN_TABLE_COLUMN','The selected source column does not exist.','columns.'+key);
    indices.set(key,index);
  }
  // Validate every scalar and the source budgets once. Neutral column names leave interpretation to each layer.
  const normalized=unwrap(normalizeMapRows({columns:names.map((_,index)=>'column-'+index),rows:table.rows as MapTableInput['rows']}));
  return normalized.cells.map((row,index)=>{
    const path='table.rows['+index+']';
    const cell=(name:string)=>{const column=indices.get(name);return column===undefined?undefined:row[column];};
    const name=cell('name'),value=observation(cell,'value',path),colorValue=observation(cell,'colorValue',path);
    return map(cell,path,{
      id:label(cell('id'),path+'.id'),...(name===undefined||name===null?{}:{name:label(name,path+'.name')}),
      ...(value===undefined?{}:{value}),...(colorValue===undefined?{}:{colorValue}),
    });
  });
}
function unwrap<T>(result:MapResult<T>):T {
  if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
  return result.value;
}
const commonFields=['id','name','value','colorValue'] as const;

/** Map named columns to point or bubble records with the existing coordinate and value validation. */
export function preparePointLayerFromTable(table:MapTableInput,columns:MapPointColumns,options:PointLayerOptions):MapResult<PreparedPointLayer>{
  return attempt(()=>unwrap(preparePointLayer(tableRows(table,columns,['id','x','y'],[...commonFields,'x','y'],
    (cell,path,common)=>({...common,coordinate:[number(cell('x'),path+'.x'),number(cell('y'),path+'.y')]})),options)));
}

/** Map the two source vertices of each line. Supply prepared routes directly for arbitrary polylines. */
export function prepareLineLayerFromTable(table:MapTableInput,columns:MapLineColumns,options:Omit<RouteLayerOptions,'type'>):MapResult<PreparedRouteLayer>{
  const axes=['startX','startY','endX','endY'] as const;
  return attempt(()=>unwrap(prepareRouteLayer(tableRows(table,columns,['id',...axes],[...commonFields,...axes],
    (cell,path,common)=>({...common,coordinates:[
      [number(cell('startX'),path+'.startX'),number(cell('startY'),path+'.startY')],
      [number(cell('endX'),path+'.endX'),number(cell('endY'),path+'.endY')],
    ]})),{...options,type:'line'})));
}

/** Map connections to point IDs, optionally qualified by their original layer IDs. */
export function prepareFlowLayerFromTable(table:MapTableInput,columns:MapFlowColumns,options:FlowLayerOptions):MapResult<PreparedRouteLayer>{
  const endpoints=['from','to','fromLayer','toLayer'] as const;
  return attempt(()=>unwrap(prepareFlowLayer(tableRows<FlowDatum>(table,columns,['id','from','to'],[...commonFields,...endpoints],
    (cell,path,{value,...common})=>{
      const endpoint=(side:'from'|'to')=>{
        const id=label(cell(side),path+'.'+side),layer=cell(side+'Layer');
        return layer===undefined||layer===null?id:{id,layerId:label(layer,path+'.'+side+'Layer')};
      };
      return {...common,from:endpoint('from'),to:endpoint('to'),...(value===undefined?{}:{weight:value})};
    }),options)));
}
