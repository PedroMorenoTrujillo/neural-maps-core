import type {Bounds,MapResult,Position,XY} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

export interface PreparePointImageOptions {
  readonly name?:string;
  /** Reference footprint dimensions, independent of encoded/decoded image pixels. */
  readonly width:number;readonly height:number;
  /** Fraction of the reference rectangle placed at the source point; defaults to its center. */
  readonly anchor?:Position;
}
/** Image footprint only: no URL, bytes, decoder, DOM or mutable image state enters Core. */
export interface PreparedPointImage {
  readonly schema:'neural-map-image-symbol/1';readonly name:string|undefined;
  readonly referenceWidth:number;readonly referenceHeight:number;readonly referenceRadius:number;
  readonly anchor:Position;
  /** Width and height at radius one; point.radius is the circumscribed footprint radius. */
  readonly width:number;readonly height:number;readonly bounds:Bounds;
  /** Rectangular interaction/selection footprint; these contours are not image pixel content. */
  readonly contours:readonly (readonly XY[])[];readonly path:string;readonly vertexCount:4;readonly fillRule:'evenodd';
}
const owned=new WeakSet<object>();
export const isPreparedPointImage=(value:unknown):value is PreparedPointImage=>!!value&&typeof value==='object'&&owned.has(value);
/** Prepare deterministic geometry before any host image loading. Alpha-pixel picking is not implied. */
export function preparePointImage(options:PreparePointImageOptions):MapResult<PreparedPointImage>{return attempt(()=>{
  const o=record(options,'options');for(const key of Object.keys(o))if(!['name','width','height','anchor'].includes(key))fail('INVALID_IMAGE_SYMBOL_OPTION','Image symbols accept footprint dimensions, anchor and name only.','options.'+key);
  const referenceWidth=finite(o.width,'options.width'),referenceHeight=finite(o.height,'options.height');
  if(referenceWidth<1e-6||referenceHeight<1e-6||referenceWidth>4096||referenceHeight>4096)fail('INVALID_IMAGE_SYMBOL_SIZE','Image footprint dimensions must be between 0.000001 and 4096 reference units.','options');
  let anchor:Position=[.5,.5];if(o.anchor!==undefined){const p=array(o.anchor,'options.anchor',2);if(p.length!==2)fail('INVALID_IMAGE_SYMBOL_ANCHOR','Anchor requires two normalized fractions.','options.anchor');const x=finite(p[0],'options.anchor[0]'),y=finite(p[1],'options.anchor[1]');if(x<0||x>1||y<0||y>1)fail('INVALID_IMAGE_SYMBOL_ANCHOR','Anchor fractions must be between zero and one.','options.anchor');anchor=[x,y];}
  const referenceRadius=Math.hypot(referenceWidth*Math.max(anchor[0],1-anchor[0]),referenceHeight*Math.max(anchor[1],1-anchor[1])),width=referenceWidth/referenceRadius,height=referenceHeight/referenceRadius;
  const bounds={left:-anchor[0]*width,top:-anchor[1]*height,right:(1-anchor[0])*width,bottom:(1-anchor[1])*height},contour=[{x:bounds.left,y:bounds.top},{x:bounds.right,y:bounds.top},{x:bounds.right,y:bounds.bottom},{x:bounds.left,y:bounds.bottom}];
  const result:PreparedPointImage=freeze({schema:'neural-map-image-symbol/1',name:o.name===undefined?undefined:text(o.name,'options.name'),referenceWidth,referenceHeight,referenceRadius,anchor,width,height,bounds,contours:[contour],path:contour.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join('')+'Z',vertexCount:4,fillRule:'evenodd'});owned.add(result);return result;
});}
