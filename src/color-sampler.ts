import type {ColorScale,MapResult} from './types.js';
import {compileColorScale} from './color.js';
import {attempt,fail,finite} from './validation.js';
export interface ColorScaleSample {
 readonly value:number|null|undefined;readonly availability:'value'|'null'|'absent';
 readonly kind:'gradient'|'classes';readonly color:string;readonly offset:number|undefined;readonly classIndex:number|undefined;
}
export interface ColorScaleSampler {
 readonly classCount:number;
 /** Allocation-free membership only; null, absent and nonfinite inputs have no class. */
 readonly classIndexAt:(value:number|null|undefined)=>number|undefined;
 readonly sample:(value:number|null|undefined)=>MapResult<ColorScaleSample>;
}
/** Compile a private scalar snapshot once. Samples share the exact renderer color/class compiler. */
export function createColorScaleSampler(options:ColorScale={},values:readonly number[]=[]):MapResult<ColorScaleSampler>{return attempt(()=>{
 const compiled=compileColorScale(options,values),kind=compiled.classes?'classes' as const:'gradient' as const;
 return Object.freeze({classCount:compiled.classes?.length??0,classIndexAt:(value:number|null|undefined):number|undefined=>typeof value==='number'&&Number.isFinite(value)?compiled.classIndexAt(value):undefined,sample:(input:number|null|undefined):MapResult<ColorScaleSample>=>attempt(()=>{
  const availability=input===undefined?'absent' as const:input===null?'null' as const:'value' as const;
  if(input===null||input===undefined)return Object.freeze({value:input,availability,kind,color:compiled.missing,offset:undefined,classIndex:undefined});
  const value=finite(input,'colorSample.value');if(compiled.type==='logarithmic'&&value<=0)fail('INVALID_LOG_VALUE','Logarithmic colors require a positive sample.','colorSample.value');
  return Object.freeze({value,availability,kind,color:compiled.at(value),offset:kind==='gradient'&&compiled.domain?compiled.offsetAt(value):undefined,classIndex:compiled.classIndexAt(value)});
 })});
});}
