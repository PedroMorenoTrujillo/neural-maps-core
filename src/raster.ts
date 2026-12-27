import type {RasterLayerOptions,PreparedRasterLayer,RasterLayerFrame,MapResult,Projection,MapFrame} from './types.js';
import {attempt,record,array,text,finite,freeze,fail} from './validation.js';
const owned=new WeakSet<object>();
export const isPreparedRasterLayer=(v:unknown):v is PreparedRasterLayer=>!!v&&typeof v==='object'&&owned.has(v);
const integer=(v:unknown,fallback:number,min:number,max:number,path:string)=>{const n=v===undefined?fallback:finite(v,path);if(!Number.isInteger(n)||n<min||n>max)fail('INVALID_RASTER_OPTION','Raster option is outside its supported integer range.',path);return n;};
export function prepareRasterLayer(options:RasterLayerOptions):MapResult<PreparedRasterLayer>{return attempt(()=>{
  const o=record(options,'options'),id=text(o.id,'id'),template=text(o.urlTemplate,'urlTemplate'),s=record(o.source,'source'),source={title:text(s.title,'source.title'),url:text(s.url,'source.url'),license:text(s.license,'source.license'),version:text(s.version,'source.version'),attribution:text(s.attribution,'source.attribution')};
  if(!template.includes('{z}')||!template.includes('{x}')||!template.includes('{y}')||/\{[^}]*\}/g.test(template.replace(/\{[zxys]\}/g,'')))fail('INVALID_TILE_TEMPLATE','XYZ templates require {z}, {x}, {y} and optionally {s}.','urlTemplate');
  const probe=template.replace(/\{[zxys]\}/g,'0'),scheme=/^[a-z][a-z0-9+.-]*:/i.test(probe),http=/^https?:\/\/[^/?#@\s]+(?:[/?#]|$)/i.test(probe);if(/[\u0000-\u0020\\]/.test(probe)||scheme&&!http||probe.startsWith('//')||/^https?:\/\/[^/?#]*@/i.test(probe))fail('INVALID_TILE_URL','Tiles require HTTP(S) or a relative asset path without credentials, whitespace or backslashes.','urlTemplate');
  const subdomains=o.subdomains===undefined?[]:array(o.subdomains,'subdomains',32).map((s,i)=>{const value=text(s,'subdomains['+i+']');if(!/^[a-zA-Z0-9-]+$/.test(value))fail('INVALID_SUBDOMAIN','Subdomains must be host-label values.','subdomains');return value;});if(template.includes('{s}')&&!subdomains.length)fail('MISSING_SUBDOMAINS','The {s} token requires explicit subdomains.','subdomains');
  const minZoom=integer(o.minZoom,0,0,24,'minZoom'),maxZoom=integer(o.maxZoom,19,0,24,'maxZoom');if(minZoom>maxZoom)fail('INVALID_RASTER_ZOOM','Minimum tile zoom must not exceed maximum.','minZoom');
  const opacity=o.opacity===undefined?1:finite(o.opacity,'opacity');if(opacity<0||opacity>1)fail('INVALID_OPACITY','Opacity must be in [0,1].','opacity');if(o.wrapX!==undefined&&typeof o.wrapX!=='boolean')fail('INVALID_WRAP','wrapX must be boolean.','wrapX');
  const layer=freeze({schema:'neural-map-raster/1' as const,id,name:o.name===undefined?id:text(o.name,'name'),urlTemplate:template,source,subdomains,minZoom,maxZoom,tileSize:integer(o.tileSize,256,64,2048,'tileSize'),opacity,maxTiles:integer(o.maxTiles,256,1,4096,'maxTiles'),wrapX:o.wrapX===true});owned.add(layer);return layer;
});}
export function planRasterLayers(layers:readonly PreparedRasterLayer[],projection:Projection,transform:MapFrame['transform'],width:number,height:number):readonly RasterLayerFrame[]{
  if(layers.length&&(projection.name!=='mercator'||projection.options.rotation?.some(v=>v!==0)||Math.abs((projection.options.latitudeLimit??85.0511287798066)-85.0511287798066)>1e-9))fail('INCOMPATIBLE_RASTER_PROJECTION','XYZ tiles require unrotated Web Mercator with its standard latitude limit.','rasterLayers');
  const world=2*Math.PI*transform.scale,originX=transform.offsetX-world/2,originY=transform.offsetY-world/2;
  return freeze(layers.map(layer=>{
    if(!owned.has(layer))fail('UNPREPARED_RASTER_LAYER','Call prepareRasterLayer first.','rasterLayers');
    const zoom=Math.max(layer.minZoom,Math.min(layer.maxZoom,Math.ceil(Math.log2(world/layer.tileSize)))),count=2**zoom,size=world/count;
    const left=layer.wrapX?Math.floor(-originX/size):Math.max(0,Math.floor(-originX/size)),right=layer.wrapX?Math.ceil((width-originX)/size)-1:Math.min(count-1,Math.ceil((width-originX)/size)-1),top=Math.max(0,Math.floor(-originY/size)),bottom=Math.min(count-1,Math.ceil((height-originY)/size)-1),total=Math.max(0,right-left+1)*Math.max(0,bottom-top+1);
    if(!Number.isSafeInteger(left)||!Number.isSafeInteger(right)||!Number.isFinite(size)||size<=0||total>layer.maxTiles)fail('RASTER_TILE_BUDGET','Visible raster tiles exceed the configured tile budget or safe coordinate range.','rasterLayers');
    const tiles=[];for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){const column=((x%count)+count)%count,url=layer.urlTemplate.replaceAll('{z}',String(zoom)).replaceAll('{x}',String(column)).replaceAll('{y}',String(y)).replaceAll('{s}',layer.subdomains[(column+y)%layer.subdomains.length]??'');tiles.push({key:zoom+'/'+x+'/'+y,url,z:zoom,column,row:y,worldColumn:x,x:originX+x*size,y:originY+y*size,size});}
    return {id:layer.id,name:layer.name,tiles,zoom,opacity:layer.opacity,source:layer.source};
  }));
}
