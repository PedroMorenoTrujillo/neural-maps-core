import type {Position} from './types.js';
interface GeographicRingView {readonly points:readonly Position[];readonly winding:number;readonly authoredWidth:boolean;readonly seamClosures:number;}
/** Source-only longitude view shared by validation and drawing. Never changes the source sequence. */
export function geographicRingView(input:readonly Position[],align?:number):GeographicRingView{
 if(!input.length)return {points:input,winding:0,authoredWidth:false,seamClosures:0};
 if(align===undefined){
   let i=1;
   while(i<input.length&&Math.abs(input[i]![0]-input[i-1]![0])<=180)i++;
   if(i===input.length){
     const delta=input[i-1]![0]-input[0]![0];
     const winding=Math.abs(delta)>=359.999999?Math.round(delta/360):0;
     return {points:input,winding,authoredWidth:false,seamClosures:0};
   }
 }
 let previous=input[0]![0],minimum=Infinity,maximum=-Infinity,sum=0,authoredWidth=false,seamClosures=0,allSeam=true;
 let shiftedLongitudes:number[]|undefined;
 for(let i=0;i<input.length;i++){
   const p=input[i]!;
   if(i&&Math.abs(p[0]-input[i-1]![0])>=359.999999&&Math.abs(p[1]-input[i-1]![1])<1e-9){authoredWidth=true;seamClosures++;}
   allSeam&&=Math.abs(Math.abs(p[0])-180)<1e-9;
   let x=p[0];
   while(x-previous>180)x-=360;
   while(x-previous< -180)x+=360;
   if(x!==p[0]&&!shiftedLongitudes)shiftedLongitudes=input.slice(0,i).map(point=>point[0]);
   shiftedLongitudes?.push(x);
   minimum=Math.min(minimum,x);maximum=Math.max(maximum,x);sum+=x;previous=x;
 }
 const delta=previous-input[0]![0],winding=Math.abs(delta)>=359.999999?Math.round(delta/360):0,preserveWidth=authoredWidth&&(maximum-minimum>=359.999999||allSeam),shift=align===undefined||preserveWidth?0:Math.round((align-sum/input.length)/360)*360;
 // Fiji's seam closure is not a world-width coast. A polar winding or an explicit
 // all-seam world rectangle still retains its authored full-width representation.
 const points=!preserveWidth&&(shiftedLongitudes||shift)?input.map((p,i)=>[(shiftedLongitudes?.[i]??p[0])+shift,p[1]] as Position):input;
 return {points,winding,authoredWidth,seamClosures};
}
