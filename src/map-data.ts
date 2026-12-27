import type {MapDatum,MapResult,PreparedMap,PreparedMapData} from './types.js';
import {preparedMapFeatureIndex} from './source-feature.js';
import {array,attempt,fail,finite,record,text} from './validation.js';

export interface PrepareMapDataOptions {readonly maxRows?:number;}
interface DataState {
  readonly values:ReadonlyMap<string,number|null>;
  readonly rows:readonly MapDatum[]|undefined;
  readonly bindings:WeakMap<PreparedMap,BoundMapData>;
  readonly subsets:WeakMap<PreparedMap,PreparedMapData>;
}
/** Private compiled data; mutable lookup tables never leave the planning module boundary. */
export interface BoundMapData {
  readonly values:ReadonlyMap<string,number|null>;
  readonly sourceIds:ReadonlyMap<string,number>;
  readonly unmatchedDataIds:readonly string[];
  readonly knownValues:readonly number[];
  /** Original-order values matching this source, with no fabricated identities. */
  readonly matchingRows:readonly MapDatum[];
  /** A prepared source subset reused by independent inset plans. */
  forSource(source:PreparedMap):PreparedMapData;
}
const states=new WeakMap<PreparedMapData,DataState>();
const maxRowBudget=2_000_000;
export const isPreparedMapData=(value:unknown):value is PreparedMapData=>!!value&&typeof value==='object'&&states.has(value as PreparedMapData);
function sourceIndex(source:PreparedMap):ReadonlyMap<string,number>{
  const ids=preparedMapFeatureIndex(source);if(!ids)fail('UNPREPARED_MAP','Call prepareMap before binding measurements.','map');return ids;
}
function validated(input:unknown,maxRows:number,copy:boolean):{values:Map<string,number|null>;rows:readonly MapDatum[]|undefined}{
  const inputRows=array(input,'data',maxRows),values=new Map<string,number|null>(),rows:MapDatum[]|undefined=copy?[]:undefined;
  for(let i=0;i<inputRows.length;i++){
    const path='data['+i+']',row=record(inputRows[i],path),featureId=text(row.featureId,path+'.featureId');if(values.has(featureId))fail('DUPLICATE_DATA_ID','Duplicate values for feature '+featureId,path);const value=row.value===null?null:finite(row.value,path+'.value');values.set(featureId,value);rows?.push(Object.freeze({featureId,value}));
  }
  return {values,rows:rows?Object.freeze(rows):undefined};
}
function prepared(rows:readonly MapDatum[],values:ReadonlyMap<string,number|null>):PreparedMapData{
  const model:PreparedMapData=Object.freeze({schema:'neural-map-measurements/1',rows});states.set(model,{values,rows,bindings:new WeakMap(),subsets:new WeakMap()});return model;
}
/**
 * Own a validated immutable measurement source once. Existing source IDs are not
 * inferred here: binding to each PreparedMap reports unknown IDs independently.
 * Raw arrays passed directly to planMap continue to be validated on every call.
 */
export function prepareMapData(input:readonly MapDatum[]|PreparedMapData,options:PrepareMapDataOptions={}):MapResult<PreparedMapData>{return attempt(()=>{
  const o=record(options,'options');for(const key of Object.keys(o))if(key!=='maxRows')fail('UNKNOWN_MAP_DATA_OPTION','Unknown measurement preparation option.','options.'+key);const maxRows=o.maxRows===undefined?maxRowBudget:finite(o.maxRows,'options.maxRows');if(!Number.isInteger(maxRows)||maxRows<1||maxRows>maxRowBudget)fail('INVALID_MAP_DATA_BUDGET','maxRows must be an integer from 1 to 2,000,000.','options.maxRows');
  if(isPreparedMapData(input)){if(input.rows.length>maxRows)fail('MAP_DATA_ROW_LIMIT','Prepared measurements exceed maxRows.','data');return input;}
  const result=validated(input,maxRows,true);return prepared(result.rows!,result.values);
});}
const empty=prepared(Object.freeze([]),new Map());
function bind(state:DataState,source:PreparedMap):BoundMapData{
  const cached=state.bindings.get(source);if(cached)return cached;
  const ids=sourceIndex(source),unmatchedDataIds:string[]=[],knownValues:number[]=[],matchingRows:MapDatum[]=[];
  const accept=(id:string,value:number|null,ownedRow?:MapDatum)=>{if(!ids.has(id)){unmatchedDataIds.push(id);return;}if(value!==null)knownValues.push(value);matchingRows.push(ownedRow??Object.freeze({featureId:id,value}));};
  if(state.rows)for(const row of state.rows)accept(row.featureId,row.value,row);else for(const [id,value] of state.values)accept(id,value);
  const matching=Object.freeze(matchingRows),binding:BoundMapData=Object.freeze({values:state.values,sourceIds:ids,unmatchedDataIds:Object.freeze(unmatchedDataIds),knownValues:Object.freeze(knownValues),matchingRows:matching,forSource(map:PreparedMap){
    const previous=state.subsets.get(map);if(previous)return previous;const selected=bind(state,map),model=prepared(selected.matchingRows,new Map(selected.matchingRows.map(row=>[row.featureId,row.value])));state.subsets.set(map,model);return model;
  }});
  state.bindings.set(source,binding);return binding;
}
/** Internal planning adapter. Only branded prepared inputs reuse compiled state. */
export function bindMapData(source:PreparedMap,input:readonly MapDatum[]|PreparedMapData|undefined):BoundMapData{
  if(input===undefined)return bind(states.get(empty)!,source);
  if(isPreparedMapData(input))return bind(states.get(input)!,source);
  if(!Array.isArray(input))fail('UNPREPARED_MAP_DATA','Use prepareMapData for immutable measurement models.','data');
  const raw=validated(input,maxRowBudget,false);return bind({values:raw.values,rows:undefined,bindings:new WeakMap(),subsets:new WeakMap()},source);
}
