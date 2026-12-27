import {spatialIndex} from './spatial.js';
import {createScalarColorSampler} from './scalar-colors.js';
import type {ContourTriangle} from './contour-triangulation.js';
import type {ColorScale,CoordinateSpace,MapResult,Position} from './types.js';
import type {HeatmapColorSampler} from './heatmap-interpolation.js';
import {attempt,fail} from './validation.js';

export interface PreparedContourField {
  readonly schema:'neural-map-contour-field/1';
  readonly coordinateSpace:CoordinateSpace;
  readonly domain:readonly [number,number]|undefined;
  readonly sampleCount:number;
}

export interface ContourFieldSampler {
  valueAt(coordinate:Position):number|undefined;
}

type Node=Readonly<{point:Position;value:number}>;
type Grid=Readonly<{kind:'grid';x:readonly number[];y:readonly number[]}>;
type Scatter=Readonly<{kind:'scattered';triangles:readonly ContourTriangle[]}>;
export type ContourFieldLayout=Grid|Scatter;
interface FieldData {
  readonly valueAt:(x:number,y:number)=>number|undefined;
  readonly paletteValues:readonly number[];
  readonly scale:ColorScale;
}

const fields=new WeakMap<PreparedContourField,FieldData>();

function interpolate(a:number,b:number,c:number,u:number,v:number,w:number):number{
  const magnitude=Math.max(Math.abs(a),Math.abs(b),Math.abs(c));
  if(!magnitude)return 0;
  return Math.max(-1,Math.min(1,a/magnitude*u+b/magnitude*v+c/magnitude*w))*magnitude;
}

function axisCell(axis:readonly number[],value:number):number{
  if(value<axis[0]!||value>axis[axis.length-1]!)return -1;
  let lower=0,upper=axis.length-1;
  while(upper-lower>1){
    const middle=(lower+upper)>>>1;
    if(axis[middle]!<=value)lower=middle;
    else upper=middle;
  }
  return lower;
}

function gridSampler(grid:Grid,values:Float64Array):FieldData['valueAt']{
  const {x,y}=grid,width=x.length;
  function sample(col:number,row:number,longitude:number,latitude:number){
    const left=row*width+col,a=values[left]!,b=values[left+1]!,c=values[left+width+1]!,d=values[left+width]!;
    if(Number.isNaN(a)||Number.isNaN(b)||Number.isNaN(c)||Number.isNaN(d))return;
    const u=(longitude-x[col]!)/(x[col+1]!-x[col]!),v=(latitude-y[row]!)/(y[row+1]!-y[row]!);
    return v<=u?interpolate(a,b,c,1-u,u-v,v):interpolate(a,c,d,1-v,u,v-u);
  }
  return (longitude,latitude)=>{
    const col=axisCell(x,longitude),row=axisCell(y,latitude);
    if(col<0||row<0)return;
    // On exact grid edges an adjacent complete cell can own the sample.
    const left=col>0&&longitude===x[col],below=row>0&&latitude===y[row];
    return sample(col,row,longitude,latitude)
      ??(left?sample(col-1,row,longitude,latitude):undefined)
      ??(below?sample(col,row-1,longitude,latitude):undefined)
      ??(left&&below?sample(col-1,row-1,longitude,latitude):undefined);
  };
}

function scatteredSampler(positions:Float64Array,mesh:readonly ContourTriangle[],values:Float64Array):FieldData['valueAt']{
  const triangles=mesh.filter(triangle=>triangle.every(id=>!Number.isNaN(values[id]!)));
  const index=spatialIndex(triangles.map(([a,b,c])=>{
    const x=positions[a*2]!,y=positions[a*2+1]!,u=positions[b*2]!,v=positions[b*2+1]!,s=positions[c*2]!,t=positions[c*2+1]!;
    return {left:Math.min(x,u,s),top:Math.min(y,v,t),right:Math.max(x,u,s),bottom:Math.max(y,v,t)};
  }));
  function value(triangle:ContourTriangle,x:number,y:number){
    const [a,b,c]=triangle,ax=positions[a*2]!,ay=positions[a*2+1]!,bx=positions[b*2]!,by=positions[b*2+1]!,cx=positions[c*2]!,cy=positions[c*2+1]!;
    const denominator=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
    if(!denominator)return;
    const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/denominator;
    const v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/denominator;
    const w=1-u-v;
    if(Math.min(u,v,w)<-1e-12)return;
    const au=Math.max(0,u),av=Math.max(0,v),aw=Math.max(0,w),sum=au+av+aw;
    return interpolate(values[a]!,values[b]!,values[c]!,au/sum,av/sum,aw/sum);
  }
  const bounds={left:0,right:0,top:0,bottom:0};
  let previous:number|undefined;
  return (x,y)=>{
    if(previous!==undefined){
      const local=value(triangles[previous]!,x,y);
      if(local!==undefined)return local;
    }
    bounds.left=bounds.right=x;bounds.top=bounds.bottom=y;
    let found:number|undefined;
    previous=index.findTop(bounds,id=>{
      const sample=value(triangles[id]!,x,y);
      if(sample===undefined)return false;
      found=sample;
      return true;
    });
    return found;
  };
}

/** Use the same owned samples and triangulation accepted by the vector contours. */
export function ownContourField(coordinateSpace:CoordinateSpace,nodes:readonly (Node|undefined)[],layout:ContourFieldLayout,scale:ColorScale):PreparedContourField{
  const measurements=new Float64Array(nodes.length);
  const positions=layout.kind==='scattered'?new Float64Array(nodes.length*2):undefined;
  let minimum=Infinity,maximum=-Infinity,positive=Infinity,sampleCount=0;
  for(let index=0;index<nodes.length;index++){
    const node=nodes[index];
    measurements[index]=node?.value??NaN;
    if(!node)continue;
    sampleCount++;minimum=Math.min(minimum,node.value);maximum=Math.max(maximum,node.value);
    if(node.value>0)positive=Math.min(positive,node.value);
    if(positions){positions[index*2]=node.point[0];positions[index*2+1]=node.point[1];}
  }
  const domain=sampleCount?Object.freeze([minimum,maximum] as const):undefined;
  const field:PreparedContourField=Object.freeze({schema:'neural-map-contour-field/1',coordinateSpace,domain,sampleCount});
  fields.set(field,{
    paletteValues:domain?(Number.isFinite(positive)?[minimum,maximum,positive]:[minimum,maximum]):[],
    valueAt:layout.kind==='grid'?gridSampler(layout,measurements):scatteredSampler(positions!,layout.triangles,measurements),
    scale,
  });
  return field;
}

function owned(field:PreparedContourField):FieldData{
  const data=fields.get(field);
  if(!data)fail('INVALID_CONTOUR_FIELD','Use an owned contour field from prepareContourLayers.','field');
  return data;
}

export function createContourFieldColorSampler(field:PreparedContourField,scale?:ColorScale):MapResult<HeatmapColorSampler>{
  return attempt(()=>{
    const data=owned(field);
    const selected=scale??data.scale;
    return createScalarColorSampler(selected,selected.type==='logarithmic'?data.paletteValues.filter(value=>value>0):data.paletteValues);
  });
}

export function createContourFieldSampler(field:PreparedContourField):MapResult<ContourFieldSampler>{
  return attempt(()=>{
    const data=owned(field);
    return Object.freeze({valueAt(coordinate:Position){
      const x=coordinate?.[0],y=coordinate?.[1];
      return typeof x==='number'&&typeof y==='number'&&Number.isFinite(x)&&Number.isFinite(y)?data.valueAt(x,y):undefined;
    }});
  });
}
