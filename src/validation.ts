import type {MapResult} from './types.js';
export class GeoError extends Error {constructor(readonly code:string, message:string, readonly path:string){super(message);}}
export function fail(code:string,message:string,path:string):never{throw new GeoError(code,message,path);}
export function record(value:unknown,path:string,fields?:ReadonlySet<string>):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))fail('INVALID_OBJECT','Expected a plain object.',path);
  const out:Record<string,unknown>=Object.create(null);
  for(const key of Object.keys(value)){if(fields&&!fields.has(key))continue;const d=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in d))fail('ACCESSOR_NOT_SUPPORTED','Accessor properties are not supported.',path+'.'+key);out[key]=d.value;}
  return out;
}
export function array(value:unknown,path:string,max=2_000_000):unknown[]{if(!Array.isArray(value)||value.length>max)fail('INVALID_ARRAY','Expected a bounded array.',path);for(let i=0;i<value.length;i++){const d=Object.getOwnPropertyDescriptor(value,String(i));if(!d||!('value' in d))fail('INVALID_ARRAY','Sparse arrays and accessors are not supported.',path);}return value;}
export function finite(value:unknown,path:string):number{if(typeof value!=='number'||!Number.isFinite(value))fail('INVALID_NUMBER','Expected a finite number.',path);return value;}
export function text(value:unknown,path:string):string{if(typeof value!=='string'||!value.trim()||value.length>2048)fail('INVALID_TEXT','Expected nonempty text.',path);return value;}
export function attempt<T>(work:()=>T):MapResult<T>{try{return Object.freeze({status:'ok',value:work()});}catch(e){return Object.freeze({status:'invalid',diagnostic:Object.freeze(e instanceof GeoError?{code:e.code,message:e.message,path:e.path}:{code:'INVALID_INPUT',message:e instanceof Error?e.message:'Unable to read input.',path:'input'})});}}
export function freeze<T>(value:T):T{if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;}
