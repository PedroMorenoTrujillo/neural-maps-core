import type {ColorScale,MapResult,Position,PreparedAreaLayer} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';
import {createScalarColorSampler} from './scalar-colors.js';
import {isPreparedAreaLayer} from './areas.js';

export interface HeatmapGridCellInput {readonly id:string;readonly name?:string;readonly coordinate:Position;readonly value?:number|null;}
export interface HeatmapGridCell extends HeatmapGridCellInput {readonly name:string;readonly availability:'value'|'null'|'absent';}

export interface HeatmapGridOptions {
  readonly colSize:number;readonly rowSize:number;
  readonly missing?:'transparent'|'nearest';readonly irregular?:'reject'|'nearest';readonly wrapLongitude?:boolean;
  /** With transparent missing data, interpolate valid cells using only measured neighbours. */
  readonly interpolateAroundMissing?:boolean;
  /** Alignment tolerance in fractions of a grid step; no original coordinate is rewritten. */
  readonly tolerance?:number;readonly maxSourceCells?:number;readonly maxGridCells?:number;readonly maxBufferBytes?:number;
}
export interface HeatmapLayerGridOptions extends Omit<HeatmapGridOptions,'colSize'|'rowSize'> {readonly colSize?:number;readonly rowSize?:number;}
export interface PreparedHeatmapGrid {
  readonly schema:'neural-map-heatmap-grid/1';readonly layout:'regular'|'irregular';readonly cells:readonly HeatmapGridCell[];
  readonly columns:number;readonly rows:number;readonly colSize:number;readonly rowSize:number;readonly origin:Position|undefined;
  readonly unwrappedExtent:readonly [number,number,number,number]|undefined;
  readonly missing:'transparent'|'nearest';readonly wrapLongitude:boolean;readonly periodic:boolean;readonly tolerance:number;
  readonly interpolateAroundMissing?:boolean;
  readonly maxAlignmentError:number;readonly missingNodeCount:number;readonly nullCount:number;readonly absentCount:number;readonly measuredCount:number;
  /** Maximum reserved typed-array storage including both nearest indices; excludes JS object overhead. */
  readonly bufferBytes:number;
}
export interface HeatmapGridBuffers {
  readonly columns:number;readonly rows:number;readonly values:Float64Array;readonly valid:Uint8Array;readonly sourceIndices:Int32Array;
  readonly sourceCoordinates:Float64Array;readonly sourceValues:Float64Array;readonly sourceValid:Uint8Array;/** 0 absent, 1 explicit null, 2 measured. */readonly sourceAvailability:Uint8Array;
}
export interface HeatmapSample {
  readonly value:number;readonly kind:'original'|'bilinear'|'nearest';readonly derived:boolean;
  readonly contributors:readonly Readonly<{id:string;index:number;weight:number}>[];
}
export interface HeatmapSampler {readonly method:'bilinear'|'nearest';readonly maskBytes:number;sample(coordinate:Position):HeatmapSample|undefined;valueAt(coordinate:Position):number|undefined;sourceIndexAt(coordinate:Position):number|undefined;}
export interface HeatmapSamplerOptions {readonly method?:'bilinear'|'nearest';/** Restrict visual ownership to these existing original cell footprints. */readonly sourceIds?:readonly string[];}
export type HeatmapRgba=readonly [number,number,number,number];
export interface HeatmapColorSampler {readonly domain:readonly[number,number]|undefined;readonly quantization:0;at(value:number|null|undefined):HeatmapRgba;/** Writes into caller-owned RGBA storage without allocating a pixel array. */write(value:number|null|undefined,target:Uint8ClampedArray,offset:number):boolean;}
interface Tree {indices:Uint32Array;axes:Uint8Array;}
interface Internal {indices:Int32Array;coordinates:Float64Array;values:Float64Array;valid:Uint8Array;west:number;south:number;east:number;north:number;all?:Tree;measured?:Tree;idIndex?:Map<string,number>;}
const owned=new WeakMap<PreparedHeatmapGrid,Internal>();
const bounded=(value:unknown,fallback:number,min:number,max:number,path:string)=>{const n=value===undefined?fallback:finite(value,path);if(n<min||n>max)fail('HEATMAP_OPTION_RANGE','Heatmap option is outside its supported range.',path);return n;};
const checked=(grid:PreparedHeatmapGrid)=>{const internal=owned.get(grid);if(!internal)fail('UNPREPARED_HEATMAP_GRID','Call prepareHeatmapGrid first.','grid');return internal;};
function unwrapLongitude(longitude:number,center:number):number{return longitude+360*Math.round((center-longitude)/360);}

/** A visual measurement grid, independent of all administrative/geographic boundary geometry. */
export function prepareHeatmapGrid(input:readonly HeatmapGridCellInput[],options:HeatmapGridOptions):MapResult<PreparedHeatmapGrid>{return attempt(()=>{
  const o=record(options,'heatmapGrid'),colSize=bounded(o.colSize,NaN,1e-9,360,'colSize'),rowSize=bounded(o.rowSize,NaN,1e-9,180,'rowSize');if(!Number.isFinite(colSize)||!Number.isFinite(rowSize))fail('HEATMAP_STEP_REQUIRED','Explicit colSize and rowSize are required.','heatmapGrid');
  const missing=o.missing??'transparent',irregular=o.irregular??'reject',wrap=o.wrapLongitude??false,tolerance=bounded(o.tolerance,1e-7,0,.01,'tolerance');
  if(!['transparent','nearest'].includes(missing as string)||!['reject','nearest'].includes(irregular as string)||typeof wrap!=='boolean')fail('INVALID_HEATMAP_POLICY','Expected explicit missing, irregular and longitude-wrap policies.','heatmapGrid');
  if(o.interpolateAroundMissing!==undefined&&typeof o.interpolateAroundMissing!=='boolean')fail('INVALID_HEATMAP_POLICY','Expected a boolean for interpolation around missing cells.','heatmapGrid.interpolateAroundMissing');
  const maxSource=bounded(o.maxSourceCells,100000,1,1000000,'maxSourceCells'),maxGrid=bounded(o.maxGridCells,1000000,1,4194304,'maxGridCells'),maxBytes=bounded(o.maxBufferBytes,64*1024*1024,1024,512*1024*1024,'maxBufferBytes');if(!Number.isInteger(maxSource)||!Number.isInteger(maxGrid)||!Number.isInteger(maxBytes))fail('INVALID_HEATMAP_BUDGET','Heatmap budgets must be integers.','heatmapGrid');
  const ids=new Set<string>(),positions=new Set<string>();let nullCount=0,absentCount=0;
  const cells:HeatmapGridCell[]=array(input,'cells',maxSource).map((raw,i)=>{
    const cell=record(raw,'cells['+i+']'),id=text(cell.id,'cells.id');if(ids.has(id))fail('DUPLICATE_CELL_ID','Heatmap cell IDs must be unique.','cells.id');ids.add(id);
    const coordinate=array(cell.coordinate,'cells.coordinate',2);if(coordinate.length!==2)fail('INVALID_HEATMAP_COORDINATE','Expected longitude and latitude.','cells.coordinate');const lon=finite(coordinate[0],'cells.longitude'),lat=finite(coordinate[1],'cells.latitude');if(Math.abs(lon)>180||Math.abs(lat)>90)fail('COORDINATE_RANGE','Expected WGS84 degrees.','cells.coordinate');
    const key=JSON.stringify([wrap&&lon===180?-180:lon,lat]);if(positions.has(key))fail('DUPLICATE_HEATMAP_COORDINATE','Coordinates must identify one source cell; aggregate repeated observations explicitly.','cells.coordinate');positions.add(key);
    const value=cell.value===undefined?undefined:cell.value===null?null:finite(cell.value,'cells.value');if(value===null)nullCount++;else if(value===undefined)absentCount++;
    return {id,name:cell.name===undefined?id:text(cell.name,'cells.name'),coordinate:[lon,lat],...(value===undefined?{}:{value}),availability:value===undefined?'absent':value===null?'null':'value'};
  });
  let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity,pivot=0;
  if(wrap&&cells.length){const longitudes=cells.map(cell=>cell.coordinate[0]===180?-180:cell.coordinate[0]).sort((a,b)=>a-b);pivot=longitudes[0]!;let largest=longitudes[0]!+360-longitudes.at(-1)!;for(let i=0;i<longitudes.length-1;i++){const gap=longitudes[i+1]!-longitudes[i]!;if(gap>largest){largest=gap;pivot=longitudes[i+1]!;}}}
  if(cells.length*30+(cells.length-nullCount-absentCount)*5>maxBytes)fail('HEATMAP_BUFFER_BUDGET','Source and nearest-index buffers exceed the configured byte budget.','heatmapGrid');
  const coordinates=new Float64Array(cells.length*2),values=new Float64Array(cells.length),valid=new Uint8Array(cells.length);
  for(let i=0;i<cells.length;i++){const cell=cells[i]!,lon=wrap?((cell.coordinate[0]-pivot)%360+360)%360+pivot:cell.coordinate[0],lat=cell.coordinate[1];coordinates[i*2]=lon;coordinates[i*2+1]=lat;west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);if(cell.value!==null&&cell.value!==undefined){values[i]=cell.value;valid[i]=1;}}
  let columns=cells.length?Math.round((east-west)/colSize)+1:0,rows=cells.length?Math.round((north-south)/rowSize)+1:0,maxError=0;
  for(let i=0;i<cells.length;i++){const x=(coordinates[i*2]!-west)/colSize,y=(coordinates[i*2+1]!-south)/rowSize;maxError=Math.max(maxError,Math.abs(x-Math.round(x)),Math.abs(y-Math.round(y)));}
  const layout=maxError<=tolerance?'regular':'irregular';if(layout==='irregular'&&irregular==='reject')fail('IRREGULAR_HEATMAP_GRID','Source centers are not aligned to the declared grid steps. Choose explicit nearest irregular sampling or supply a regular grid.','cells');
  if(layout==='irregular'){columns=0;rows=0;}
  const count=columns*rows;if(!Number.isSafeInteger(count)||count>maxGrid)fail('HEATMAP_GRID_BUDGET','Regular grid dimensions exceed the configured node budget.','heatmapGrid');
  const bufferBytes=count*4+cells.length*25+cells.length*5+(cells.length-nullCount-absentCount)*5;if(bufferBytes>maxBytes)fail('HEATMAP_BUFFER_BUDGET','Heatmap buffers exceed the configured byte budget.','heatmapGrid');
  const indices=new Int32Array(count);indices.fill(-1);if(layout==='regular')for(let i=0;i<cells.length;i++){const column=Math.round((coordinates[i*2]!-west)/colSize),row=Math.round((coordinates[i*2+1]!-south)/rowSize),index=row*columns+column;if(indices[index]!==-1)fail('HEATMAP_GRID_COLLISION','Multiple source centers resolve to one declared grid node.','cells');indices[index]=i;}
  const periodic=wrap&&layout==='regular'&&columns>0&&Math.abs(columns*colSize-360)<=colSize*Math.max(tolerance,1e-12),extent=cells.length?[west-colSize/2,Math.max(-90,south-rowSize/2),east+colSize/2,Math.min(90,north+rowSize/2)] as const:undefined;
  const result:PreparedHeatmapGrid=freeze({schema:'neural-map-heatmap-grid/1',layout,cells,columns,rows,colSize,rowSize,origin:cells.length?[west,south] as const:undefined,unwrappedExtent:extent,missing:missing as PreparedHeatmapGrid['missing'],...(o.interpolateAroundMissing===true?{interpolateAroundMissing:true}:{}),wrapLongitude:wrap,periodic,tolerance,maxAlignmentError:maxError,missingNodeCount:layout==='regular'?count-cells.length:0,nullCount,absentCount,measuredCount:cells.length-nullCount-absentCount,bufferBytes});
  owned.set(result,{indices,coordinates,values,valid,west,south,east,north});return result;
});}

/** Every typed array is a fresh copy suitable for transfer; callers cannot mutate the owned model. */
export function exportHeatmapGridBuffers(grid:PreparedHeatmapGrid):MapResult<HeatmapGridBuffers>{return attempt(()=>{const data=checked(grid),values=new Float64Array(data.indices.length),valid=new Uint8Array(data.indices.length);for(let i=0;i<data.indices.length;i++){const source=data.indices[i]!;if(source>=0&&data.valid[source]){values[i]=data.values[source]!;valid[i]=1;}}return Object.freeze({columns:grid.columns,rows:grid.rows,values,valid,sourceIndices:data.indices.slice(),sourceCoordinates:data.coordinates.slice(),sourceValues:data.values.slice(),sourceValid:data.valid.slice(),sourceAvailability:Uint8Array.from(grid.cells,cell=>cell.availability==='value'?2:cell.availability==='null'?1:0)});});}

/** Coordinates/names are original; displayed layer values are authoritative, including null and absent rows. */
export function prepareHeatmapLayerGrid(layer:PreparedAreaLayer,options:HeatmapLayerGridOptions={}):MapResult<PreparedHeatmapGrid>{
  if(!isPreparedAreaLayer(layer)||layer.kind!=='geoheatmap'||!layer.cellData)return {status:'invalid',diagnostic:{code:'GEOHEATMAP_LAYER_REQUIRED',message:'Expected a prepared geographic measurement-cell layer.',path:'layer'}};
  const checkedOptions=attempt(()=>record(options,'heatmapGrid'));if(checkedOptions.status==='invalid')return checkedOptions;const o=checkedOptions.value,colSize=o.colSize??layer.cellSize?.[0],rowSize=o.rowSize??layer.cellSize?.[1];if(colSize===undefined||rowSize===undefined)return {status:'invalid',diagnostic:{code:'HEATMAP_STEP_REQUIRED',message:'Declare grid steps or use a source layer with original cell-size metadata.',path:'heatmapGrid'}};
  const values=new Map(layer.values.map(row=>[row.featureId,row.value]));return prepareHeatmapGrid(layer.cellData.map(cell=>({id:cell.id,name:cell.name,coordinate:cell.coordinate,...(values.has(cell.id)?{value:values.get(cell.id)}:{})})),{...o,colSize:colSize as number,rowSize:rowSize as number});
}

function buildTree(grid:PreparedHeatmapGrid,data:Internal,measured:boolean):Tree{
  const count=measured?grid.measuredCount:grid.cells.length,indices=new Uint32Array(count),axes=new Uint8Array(count);let cursor=0;for(let i=0;i<grid.cells.length;i++)if(!measured||data.valid[i])indices[cursor++]=i;
  const coordinate=(index:number,axis:number)=>data.coordinates[index*2+axis]!/(axis?grid.rowSize:grid.colSize),compare=(a:number,b:number,axis:number)=>coordinate(a,axis)-coordinate(b,axis)||a-b;
  const swap=(a:number,b:number)=>{const value=indices[a]!;indices[a]=indices[b]!;indices[b]=value;};
  const select=(left:number,right:number,k:number,axis:number)=>{while(left<right){const pivot=indices[(left+right)>>>1]!;let i=left,j=right;while(i<=j){while(compare(indices[i]!,pivot,axis)<0)i++;while(compare(indices[j]!,pivot,axis)>0)j--;if(i<=j){swap(i,j);i++;j--;}}if(k<=j)right=j;else if(k>=i)left=i;else return;}};
  const build=(lo:number,hi:number)=>{if(lo>=hi)return;let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;for(let i=lo;i<hi;i++){const index=indices[i]!,x=coordinate(index,0),y=coordinate(index,1);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}const axis=maxX-minX>=maxY-minY?0:1,mid=(lo+hi)>>>1;select(lo,hi-1,mid,axis);axes[mid]=axis;build(lo,mid);build(mid+1,hi);};build(0,count);return {indices,axes};
}

export function createHeatmapSampler(grid:PreparedHeatmapGrid,options:HeatmapSamplerOptions={}):MapResult<HeatmapSampler>{return attempt(()=>{
  const data=checked(grid),o=record(options,'sampler'),requested=o.method??'bilinear';if(requested!=='bilinear'&&requested!=='nearest')fail('INVALID_HEATMAP_METHOD','Expected bilinear or nearest sampling.','sampler.method');const method=grid.layout==='irregular'?'nearest':requested;
  let sourceMask:Uint8Array|undefined;if(o.sourceIds!==undefined){const ids=array(o.sourceIds,'sampler.sourceIds',grid.cells.length),seen=new Set<string>();if(!data.idIndex)data.idIndex=new Map(grid.cells.map((cell,index)=>[cell.id,index]));if(ids.length<grid.cells.length)sourceMask=new Uint8Array(grid.cells.length);for(const raw of ids){const id=text(raw,'sampler.sourceIds'),index=data.idIndex.get(id);if(index===undefined||seen.has(id))fail('INVALID_HEATMAP_SOURCE_FILTER','Source filters must contain unique IDs from the original grid.','sampler.sourceIds');seen.add(id);if(sourceMask)sourceMask[index]=1;}}
  const loStack=new Int32Array(64),hiStack=new Int32Array(64),dxStack=new Float64Array(64),dyStack=new Float64Array(64);
  const nearest=(lon:number,lat:number,measured:boolean):number=>{
    let tree=measured?data.measured:data.all;if(!tree){tree=buildTree(grid,data,measured);if(measured)data.measured=tree;else data.all=tree;}if(!tree.indices.length)return -1;
    let best=-1,distance=Infinity;const queryY=lat/grid.rowSize,baseX=lon/grid.colSize,period=360/grid.colSize;
    for(let alias=grid.periodic?-1:0;alias<=(grid.periodic?1:0);alias++){
      const queryX=baseX+alias*period;let stack=1;loStack[0]=0;hiStack[0]=tree.indices.length;dxStack[0]=0;dyStack[0]=0;
      while(stack){stack--;const lo=loStack[stack]!,hi=hiStack[stack]!,boundX=dxStack[stack]!,boundY=dyStack[stack]!;if(lo>=hi||boundX+boundY>distance)continue;const mid=(lo+hi)>>>1,index=tree.indices[mid]!,dx=queryX-data.coordinates[index*2]!/grid.colSize,dy=queryY-data.coordinates[index*2+1]!/grid.rowSize,d=dx*dx+dy*dy;if(d<distance||d===distance&&(best<0||index<best)){distance=d;best=index;}const axis=tree.axes[mid]!,difference=axis?dy:dx,nearLo=difference<0?lo:mid+1,nearHi=difference<0?mid:hi,farLo=difference<0?mid+1:lo,farHi=difference<0?hi:mid,newX=axis?boundX:Math.max(boundX,difference*difference),newY=axis?Math.max(boundY,difference*difference):boundY;
        if(farLo<farHi&&newX+newY<=distance){loStack[stack]=farLo;hiStack[stack]=farHi;dxStack[stack]=newX;dyStack[stack]=newY;stack++;}if(nearLo<nearHi){loStack[stack]=nearLo;hiStack[stack]=nearHi;dxStack[stack]=boundX;dyStack[stack]=boundY;stack++;}
      }
    }return best;
  };
  const contributors=new Int32Array(4),weights=new Float64Array(4);let contributorCount=0,kind:HeatmapSample['kind']='bilinear',queryLon=0,queryLat=0,queryU=0,queryV=0;
  const exact=(index:number)=>{let delta=Math.abs(queryLon-data.coordinates[index*2]!);if(grid.periodic)delta=Math.min(delta,Math.abs(delta-360));return delta/grid.colSize<=1e-12&&Math.abs(queryLat-data.coordinates[index*2+1]!)/grid.rowSize<=1e-12;};
  const takeNearest=(index:number):number|undefined=>{if(index<0||!data.valid[index]){if(grid.missing==='transparent')return;index=nearest(queryLon,queryLat,true);if(index<0)return;}contributors[0]=index;weights[0]=1;contributorCount=1;kind=exact(index)?'original':'nearest';return data.values[index];};
  const locate=(coordinate:Position):boolean=>{
    if(!Array.isArray(coordinate)||coordinate.length!==2||!Number.isFinite(coordinate[0])||!Number.isFinite(coordinate[1])||Math.abs(coordinate[0])>180||Math.abs(coordinate[1])>90||!grid.cells.length)return false;
    const lon=grid.wrapLongitude?unwrapLongitude(coordinate[0],(data.west+data.east)/2):coordinate[0],lat=coordinate[1],extent=grid.unwrappedExtent!;
    if(!grid.periodic&&(lon<extent[0]||lon>extent[2])||lat<extent[1]||lat>extent[3])return false;
    queryLon=lon;queryLat=lat;
    if(grid.layout==='regular'){let u=(lon-data.west)/grid.colSize,v=(lat-data.south)/grid.rowSize;u=grid.periodic?((u%grid.columns)+grid.columns)%grid.columns:Math.max(0,Math.min(grid.columns-1,u));v=Math.max(0,Math.min(grid.rows-1,v));const epsilon=Math.max(grid.tolerance,1e-12);if(Math.abs(u-Math.round(u))<=epsilon)u=Math.round(u);if(Math.abs(v-Math.round(v))<=epsilon)v=Math.round(v);queryU=u;queryV=v;}return true;
  };
  const sourceIndex=()=>grid.layout==='irregular'?nearest(queryLon,queryLat,false):data.indices[Math.round(queryV)*grid.columns+Math.round(queryU)%grid.columns]??-1;
  const interpolateAroundMissing=grid.missing==='transparent'&&grid.interpolateAroundMissing===true;
  const evaluate=(coordinate:Position):number|undefined=>{
    contributorCount=0;if(!locate(coordinate))return;let native=-1;if(sourceMask||method==='nearest')native=sourceIndex();if(sourceMask){let owner=native;if(owner<0&&grid.missing==='nearest')owner=nearest(queryLon,queryLat,true);if(owner<0||!sourceMask[owner])return;}
    if(method==='nearest')return takeNearest(native);
    const u=queryU,v=queryV;
    const x0=Math.floor(u)%grid.columns,x1=grid.periodic?(x0+1)%grid.columns:Math.min(grid.columns-1,x0+1),y0=Math.floor(v),y1=Math.min(grid.rows-1,y0+1),tx=u-Math.floor(u),ty=v-y0;
    let absent=false,maxAbs=0;
    for(let corner=0;corner<4;corner++){
      const right=corner%2,upper=corner>>>1,weight=(right?tx:1-tx)*(upper?ty:1-ty);
      if(weight<=0)continue;
      const index=data.indices[(upper?y1:y0)*grid.columns+(right?x1:x0)]!;
      if(index<0||!data.valid[index]){
        absent=true;
        if(interpolateAroundMissing)continue;
        break;
      }
      let same=-1;
      for(let i=0;i<contributorCount;i++)if(contributors[i]===index)same=i;
      if(same>=0)weights[same]=weights[same]!+weight;
      else{contributors[contributorCount]=index;weights[contributorCount]=weight;contributorCount++;}
      maxAbs=Math.max(maxAbs,Math.abs(data.values[index]!));
    }
    if(absent){
      if(!interpolateAroundMissing){
        contributorCount=0;
        return grid.missing==='nearest'?takeNearest(nearest(queryLon,queryLat,true)):undefined;
      }
      const owner=sourceMask?native:sourceIndex();
      if(owner<0||!data.valid[owner]){contributorCount=0;return;}
      let total=0;
      for(let i=0;i<contributorCount;i++)total+=weights[i]!;
      for(let i=0;i<contributorCount;i++)weights[i]=weights[i]!/total;
    }
    if(contributorCount===1){const index=contributors[0]!;kind=exact(index)?'original':'nearest';return data.values[index];}
    kind='bilinear';if(maxAbs===0)return 0;let sum=0,correction=0;for(let i=0;i<contributorCount;i++){const term=data.values[contributors[i]!]!/maxAbs*weights[i]!,adjusted=term-correction,next=sum+adjusted;correction=(next-sum)-adjusted;sum=next;}return Math.max(-1,Math.min(1,sum))*maxAbs;
  };
  const result:HeatmapSampler=Object.freeze({method,maskBytes:sourceMask?.byteLength??0,valueAt:evaluate,sourceIndexAt(coordinate:Position){if(!locate(coordinate))return;const index=sourceIndex();return index>=0&&(!sourceMask||sourceMask[index])?index:undefined;},sample(coordinate:Position){const value=evaluate(coordinate);if(value===undefined)return;return freeze({value,kind,derived:kind!=='original',contributors:Array.from({length:contributorCount},(_,i)=>({id:grid.cells[contributors[i]!]!.id,index:contributors[i]!,weight:weights[i]!}))});}});return result;
});}

export function sampleHeatmapGrid(grid:PreparedHeatmapGrid,coordinate:Position,options:HeatmapSamplerOptions={}):MapResult<HeatmapSample|undefined>{const sampler=createHeatmapSampler(grid,options);return sampler.status==='invalid'?sampler:attempt(()=>sampler.value.sample(coordinate));}

/** Exact vector-cell colors. Stops are parsed once, classes use a sweep-line index and pixels can write without allocations. */
export function createHeatmapColorSampler(grid:PreparedHeatmapGrid,scale:ColorScale={}):MapResult<HeatmapColorSampler>{return attempt(()=>{
  const data=checked(grid),values:number[]=[];
  for(let i=0;i<data.values.length;i++)if(data.valid[i])values.push(data.values[i]!);
  return createScalarColorSampler(scale,values);
});}
