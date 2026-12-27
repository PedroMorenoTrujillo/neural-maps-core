import type {PreparedMap,JoinedMapData,JoinMapDataOptions,MapResult} from './types.js';
import {isPreparedMap} from './prepare.js';
import {attempt,array,record,text,finite,fail,freeze} from './validation.js';
const key=(value:unknown,path:string):string=>{if(typeof value==='number'){finite(value,path);return String(value);}return text(value,path);};
/** Resolve external tabular keys to source identities without changing geography. */
export function joinMapData(map:PreparedMap,input:readonly unknown[],options:JoinMapDataOptions={}):MapResult<JoinedMapData>{return attempt(()=>{
  if(!isPreparedMap(map))fail('UNPREPARED_MAP','Call prepareMap first.','map');
  const rows=array(input,'rows',1_000_000),config=record(options,'options'),join=config.joinBy===undefined?'id':config.joinBy,valueKey=config.valueKey===undefined?'value':text(config.valueKey,'options.valueKey');
  if(join===null){
    if(rows.length!==map.features.length)fail('POSITIONAL_JOIN_LENGTH','Positional joins require one row for every source feature.','rows');
    return freeze({data:rows.map((row,i)=>{const value=typeof row==='number'||row===null?row:record(row,'rows['+i+']')[valueKey];return {featureId:map.features[i]!.id,value:value===null?null:finite(value,'rows['+i+'].value')};}),unmatchedKeys:[]});
  }
  const keys=typeof join==='string'?[text(join,'options.joinBy'),join]:array(join,'options.joinBy',2);if(keys.length!==2)fail('INVALID_JOIN','Expected one key or a pair of map/data keys.','options.joinBy');
  const mapKey=text(keys[0],'options.joinBy[0]'),dataKey=text(keys[1],'options.joinBy[1]'),lookup=new Map<string,string>();
  for(const f of map.features){const raw=mapKey==='id'?f.id:f.properties[mapKey];if(raw===undefined||raw===null)continue;const identity=key(raw,'map.properties.'+mapKey);if(lookup.has(identity))fail('AMBIGUOUS_JOIN','Source join keys must be unique: '+identity,'map.properties.'+mapKey);lookup.set(identity,f.id);}
  const seen=new Set<string>(),data:Array<{featureId:string;value:number|null}>=[],unmatchedKeys:string[]=[];
  for(const [i,raw] of rows.entries()){const row=record(raw,'rows['+i+']'),identity=key(row[dataKey],'rows['+i+'].'+dataKey);if(seen.has(identity))fail('DUPLICATE_DATA_ID','Tabular keys must be unique.','rows['+i+']');seen.add(identity);const value=row[valueKey]===null?null:finite(row[valueKey],'rows['+i+'].'+valueKey),featureId=lookup.get(identity);if(featureId===undefined)unmatchedKeys.push(identity);else data.push({featureId,value});}
  return freeze({data,unmatchedKeys});
});}
