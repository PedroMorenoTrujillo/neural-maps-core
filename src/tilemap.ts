import type {ColorClassFilter} from './color-class-visibility.js';
import type {TileCornerRadius,TileDatum,TileLayerOptions,PreparedTileLayer,TileLayerFrame,TilePoint,MapResult,XY,Bounds} from './types.js';
import {attempt,record,array,text,finite,freeze,fail} from './validation.js';
import {prepareMap} from './prepare.js';
import {prepareAreaLayer} from './areas.js';
import {color,compileColorScale} from './color.js';
import {boundsOf,insideRing,pathOf} from './geometry.js';
import {spatialIndex} from './spatial.js';
const owned=new WeakSet<object>();
export const isPreparedTileLayer=(value:unknown):value is PreparedTileLayer=>!!value&&typeof value==='object'&&owned.has(value);
const colorCache=new WeakMap<PreparedTileLayer,ReturnType<typeof compileColorScale>>();
const layouts=new WeakMap<PreparedTileLayer,Map<string,TileLayerFrame>>();
const indexes=new WeakMap<TileLayerFrame,ReturnType<typeof spatialIndex>>();
type RoundedCorner=Readonly<{from:XY;to:XY;center:XY}>;
const roundedCorners=new WeakMap<TilePoint,readonly RoundedCorner[]>();

function borderRadiusOption(value:unknown,path:string):TileCornerRadius{
  if(typeof value==='string'&&value.length<=32&&/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(value)&&Number(value.slice(0,-1))<=100)return value as TileCornerRadius;
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=3000)return value;
  return fail('INVALID_TILE_BORDER_RADIUS','Use 0–3000 logical pixels or a percentage from 0% to 100%.',path);
}

export function bindTileColorScale(layer:PreparedTileLayer,scale:PreparedTileLayer['colorScale'],compiled:ReturnType<typeof compileColorScale>):PreparedTileLayer{
  const result=Object.freeze({...layer,colorScale:scale});
  colorCache.set(result,compiled);
  owned.add(result);
  return result;
}

export function prepareTileLayer(input:readonly TileDatum[],options:TileLayerOptions):MapResult<PreparedTileLayer>{return attempt(()=>{
  const o=record(options,'options'),id=text(o.id,'options.id'),shape=o.shape??'hexagon',orientation=o.orientation??'flat';
  if(!['hexagon','circle','diamond','square'].includes(String(shape)))fail('INVALID_TILE_SHAPE','Unsupported tile shape.','shape');if(orientation!=='flat'&&orientation!=='pointy')fail('INVALID_ORIENTATION','Expected flat or pointy.','orientation');
  const gap=o.gap===undefined?2:finite(o.gap,'gap'),padding=o.padding===undefined?18:finite(o.padding,'padding');if(gap<0||gap>128||padding<0||padding>3000)fail('INVALID_TILE_OPTION','Gap or padding is outside its supported range.','options');
  const borderRadius=o.borderRadius===undefined?0:borderRadiusOption(o.borderRadius,'options.borderRadius');
  const nullInteraction=o.nullInteraction===undefined?true:o.nullInteraction;
  if(typeof nullInteraction!=='boolean')fail('INVALID_TILE_NULL_INTERACTION','Expected a boolean.','options.nullInteraction');
  const ids=new Set<string>(),positions=new Set<string>(),data:TileDatum[]=array(input,'tiles',100000).map((raw,i)=>{
    const path='tiles['+i+']',row=record(raw,path),id=text(row.id,path+'.id'),x=finite(row.x,path+'.x'),y=finite(row.y,path+'.y');if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||Math.abs(x)>1_000_000||Math.abs(y)>1_000_000)fail('INVALID_TILE_POSITION','Tile positions must be bounded grid integers.',path);
    if(ids.has(id))fail('DUPLICATE_TILE_ID','Tile IDs must be unique.',path+'.id');ids.add(id);const key=x+','+y;if(positions.has(key))fail('DUPLICATE_TILE_POSITION','Two tiles cannot own the same grid position.',path);positions.add(key);
    return {id,name:row.name===undefined?id:text(row.name,path+'.name'),x,y,...(row.value===undefined?{}:{value:row.value===null?null:finite(row.value,path+'.value')}),...(row.color===undefined?{}:{color:color(row.color,path+'.color')}),...(row.borderRadius===undefined?{}:{borderRadius:borderRadiusOption(row.borderRadius,path+'.borderRadius')})};
  });
  const sourceResult=prepareMap({type:'FeatureCollection',features:[]},{source:options.source});if(sourceResult.status==='invalid')fail(sourceResult.diagnostic.code,sourceResult.diagnostic.message,sourceResult.diagnostic.path);
  const appearance=prepareAreaLayer(sourceResult.value,{id,...(options.style?{style:options.style}:{}),...(options.colorScale?{colorScale:options.colorScale}:{})});if(appearance.status==='invalid')fail(appearance.diagnostic.code,appearance.diagnostic.message,appearance.diagnostic.path);
  const result:PreparedTileLayer=freeze({name:o.name===undefined?id:text(o.name,'options.name'),schema:'neural-map-tiles/1',id,shape:shape as PreparedTileLayer['shape'],orientation,gap,padding,data,colorScale:appearance.value.colorScale,style:appearance.value.style,source:sourceResult.value.source,borderRadius,nullInteraction});
  const values:number[]=[];for(const datum of data)if(typeof datum.value==='number')values.push(datum.value);
  colorCache.set(result,compileColorScale(result.colorScale,values));owned.add(result);return result;
});}

function shapeOf(layer:PreparedTileLayer,point:TileDatum):{center:XY;ring:readonly XY[];extent:XY;apothem:number}{
  const {x,y}=point;
  if(layer.shape==='circle')return {center:{x:2*x,y:2*y},ring:[],extent:{x:1,y:1},apothem:1};
  if(layer.shape==='square')return {center:{x:2*x,y:2*y},ring:[{x:-1,y:-1},{x:1,y:-1},{x:1,y:1},{x:-1,y:1}],extent:{x:1,y:1},apothem:1};
  if(layer.shape==='diamond')return {center:{x:x-y,y:(x+y)/2},ring:[{x:0,y:-.5},{x:1,y:0},{x:0,y:.5},{x:-1,y:0}],extent:{x:1,y:.5},apothem:1/Math.sqrt(5)};
  const flat=layer.orientation==='flat',center=flat?{x:1.5*x,y:Math.sqrt(3)*(y+Math.abs(x%2)/2)}:{x:Math.sqrt(3)*(x+Math.abs(y%2)/2),y:1.5*y},ring=Array.from({length:6},(_,i)=>({x:Math.cos((i+(flat?0:.5))*Math.PI/3),y:Math.sin((i+(flat?0:.5))*Math.PI/3)}));
  return {center,ring,extent:flat?{x:1,y:Math.sqrt(3)/2}:{x:Math.sqrt(3)/2,y:1},apothem:Math.sqrt(3)/2};
}

function roundPolygon(polygon:readonly XY[],requested:TileCornerRadius):{radius:number;corners:readonly RoundedCorner[]}|undefined{
  if(!requested||polygon.length===0)return;
  let maximum=Infinity;
  const vertices=polygon.map((point,index)=>{
    const before=polygon[(index+polygon.length-1)%polygon.length]!,after=polygon[(index+1)%polygon.length]!;
    const incomingLength=Math.hypot(before.x-point.x,before.y-point.y),outgoingLength=Math.hypot(after.x-point.x,after.y-point.y);
    const incoming={x:(before.x-point.x)/incomingLength,y:(before.y-point.y)/incomingLength};
    const outgoing={x:(after.x-point.x)/outgoingLength,y:(after.y-point.y)/outgoingLength};
    const cosine=incoming.x*outgoing.x+incoming.y*outgoing.y;
    const tangentPerRadius=Math.sqrt((1+cosine)/(1-cosine));
    maximum=Math.min(maximum,Math.min(incomingLength,outgoingLength)/(2*tangentPerRadius));
    return {point,incoming,outgoing,tangentPerRadius};
  });
  const radius=typeof requested==='string'?maximum*(Number(requested.slice(0,-1))/100):Math.min(requested,maximum);
  if(!(radius>0)||!Number.isFinite(radius))return;
  const corners=vertices.map(({point,incoming,outgoing,tangentPerRadius})=>{
    const distance=radius*tangentPerRadius;
    const from={x:point.x+incoming.x*distance,y:point.y+incoming.y*distance};
    const to={x:point.x+outgoing.x*distance,y:point.y+outgoing.y*distance};
    return {from,to,center:{x:from.x+incoming.y*radius,y:from.y-incoming.x*radius}};
  });
  return {radius,corners};
}

function tilePath(center:XY,radius:number,polygon:readonly XY[],rounded?:ReturnType<typeof roundPolygon>):string{
  const {x,y}=center;
  if(!polygon.length)return `M${x+radius},${y}A${radius},${radius} 0 1 0 ${x-radius},${y}A${radius},${radius} 0 1 0 ${x+radius},${y}Z`;
  if(!rounded)return pathOf([polygon]);
  const r=rounded.radius;
  return rounded.corners.map(({from,to},index)=>`${index===0?'M':'L'}${from.x},${from.y}A${r},${r} 0 0 1 ${to.x},${to.y}`).join('')+'Z';
}

function insideTile(tile:TilePoint,point:XY):boolean{
  if(!tile.interactive)return false;
  if(tile.shape==='circle')return Math.hypot(point.x-tile.x,point.y-tile.y)<=tile.radius;
  if(!insideRing(tile.polygon,point))return false;
  if(!tile.borderRadius)return true;
  const corners=roundedCorners.get(tile);
  if(corners)for(const {from,to,center} of corners){
    const side=(to.x-from.x)*(point.y-from.y)-(to.y-from.y)*(point.x-from.x);
    if(side<0&&Math.hypot(point.x-center.x,point.y-center.y)>tile.borderRadius)return false;
  }
  return true;
}

const classFrames=new WeakMap<TileLayerFrame,Map<string,TileLayerFrame>>();
function classFrame(frame:TileLayerFrame,filter:ColorClassFilter|undefined):TileLayerFrame {
  if(!filter)return frame;let entries=classFrames.get(frame);const previous=entries?.get(filter.key);if(previous)return previous;
  const points=Object.freeze(frame.points.filter(point=>filter.isVisible(point.value))),result=Object.freeze({...frame,points});indexes.set(result,spatialIndex(points.map(p=>p.bounds)));if(!entries){entries=new Map();classFrames.set(frame,entries);}entries.set(filter.key,result);if(entries.size>4)entries.delete(entries.keys().next().value!);return result;
}
export function planTileLayers(layers:readonly PreparedTileLayer[],width:number,height:number,filters?:ReadonlyMap<string,ColorClassFilter>):readonly TileLayerFrame[]{return Object.freeze(layers.map(layer=>{
  if(!owned.has(layer))fail('UNPREPARED_TILE_LAYER','Call prepareTileLayer first.','tileLayers');
  let cache=layouts.get(layer);if(!cache){cache=new Map();layouts.set(layer,cache);}const key=width+':'+height,previous=cache.get(key);if(previous)return classFrame(previous,filters?.get(layer.id));
  if(layer.padding>=Math.min(width,height)/2)fail('INVALID_TILE_PADDING','Padding leaves no room for tiles.','tileLayers.padding');
  const shapes=layer.data.map(p=>shapeOf(layer,p)),extent=boundsOf(shapes.flatMap(s=>[{x:s.center.x-s.extent.x,y:s.center.y-s.extent.y},{x:s.center.x+s.extent.x,y:s.center.y+s.extent.y}]))??{left:0,right:1,top:0,bottom:1};
  const scale=Math.min((width-2*layer.padding)/Math.max(1e-9,extent.right-extent.left),(height-2*layer.padding)/Math.max(1e-9,extent.bottom-extent.top)),offsetX=width/2-(extent.left+extent.right)/2*scale,offsetY=height/2-(extent.top+extent.bottom)/2*scale,colors=colorCache.get(layer)!;
  const points:TilePoint[]=layer.data.map((p,i)=>{const s=shapes[i]!,x=s.center.x*scale+offsetX,y=s.center.y*scale+offsetY,radius=scale-layer.gap/(2*s.apothem);if(radius<=0)fail('TILE_GAP_TOO_LARGE','Gap consumes the tile at this viewport size.','tileLayers.gap');
    const polygon=s.ring.map(v=>({x:x+v.x*radius,y:y+v.y*radius}));
    const rounded=roundPolygon(polygon,p.borderRadius??layer.borderRadius);
    const bounds=layer.shape==='circle'?{left:x-radius,right:x+radius,top:y-radius,bottom:y+radius}:boundsOf(polygon)!;
    const value=p.value??null,availability:TilePoint['availability']=p.value===undefined?'absent':p.value===null?'null':'value';
    const tile:TilePoint={id:p.id,layerId:layer.id,name:p.name??p.id,value,availability,interactive:layer.nullInteraction||availability==='value',color:p.color??colors.at(value),x,y,radius,shape:layer.shape,polygon,path:tilePath({x,y},radius,polygon,rounded),bounds,...(rounded?{borderRadius:rounded.radius}:{})};
    if(rounded)roundedCorners.set(tile,rounded.corners);
    return tile;
  });
  const frame=freeze({name:layer.name,id:layer.id,shape:layer.shape,points,style:layer.style,source:layer.source,colorDomain:colors.domain});indexes.set(frame,spatialIndex(points.map(p=>p.bounds)));cache.set(key,frame);if(cache.size>4)cache.delete(cache.keys().next().value!);return classFrame(frame,filters?.get(layer.id));
}));}

export function transformTile(point:TilePoint,t:Readonly<{scale:number;offsetX:number;offsetY:number}>):TilePoint{
  if(t.scale===1&&t.offsetX===0&&t.offsetY===0)return point;const xy=(p:XY)=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY}),center=xy(point),radius=point.radius*t.scale,polygon=point.polygon.map(xy),bounds:Bounds={left:point.bounds.left*t.scale+t.offsetX,right:point.bounds.right*t.scale+t.offsetX,top:point.bounds.top*t.scale+t.offsetY,bottom:point.bounds.bottom*t.scale+t.offsetY};
  const rounded=point.borderRadius?roundPolygon(polygon,point.borderRadius*t.scale):undefined;
  return freeze({...point,...center,radius,polygon,bounds,path:tilePath(center,radius,polygon,rounded),...(rounded?{borderRadius:rounded.radius}:{})});
}

export function pickTileLayers(layers:readonly TileLayerFrame[],t:Readonly<{scale:number;offsetX:number;offsetY:number}>,x:number,y:number,layerId?:string):TilePoint|undefined{
  if(!Number.isFinite(x)||!Number.isFinite(y))return;const p={x:(x-t.offsetX)/t.scale,y:(y-t.offsetY)/t.scale};
  for(let i=layers.length-1;i>=0;i--){const layer=layers[i]!;if(layerId!==undefined&&layer.id!==layerId)continue;const selected=indexes.get(layer)?.findTop({left:p.x,right:p.x,top:p.y,bottom:p.y},index=>insideTile(layer.points[index]!,p));if(selected!==undefined)return transformTile(layer.points[selected]!,t);}return;
}
