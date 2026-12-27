import {prepareAreaLayer} from './areas.js';
import {preparePlanarMap} from './planar.js';
import type {AreaLayerOptions,MapDatum,MapResult,PreparedAreaLayer,SourceMetadata} from './types.js';
import {array,attempt,fail,finite,record,text} from './validation.js';

export interface PlanarHeatmapCell {
  readonly id:string;
  readonly x:number;
  readonly y:number;
  readonly name?:string;
  /** Undefined is absent. Null is a recorded missing measurement. */
  readonly value?:number|null;
}

export interface PlanarHeatmapOptions extends AreaLayerOptions {
  readonly source:SourceMetadata;
  /** Cell dimensions in the same units as x and y. */
  readonly colSize?:number;
  readonly rowSize?:number;
}

/**
 * Prepare a rectangular XY heatmap from explicitly sized cells.
 * The resulting area layer belongs to a planar map, not a geographic projection.
 */
export function preparePlanarHeatmapLayer(cells:readonly PlanarHeatmapCell[],options:PlanarHeatmapOptions):MapResult<PreparedAreaLayer>{
  return attempt(()=>{
    const config=record(options,'options');
    const width=dimension(config.colSize,'options.colSize');
    const height=dimension(config.rowSize,'options.rowSize');
    const rows:MapDatum[]=[];
    const ids=new Set<string>();
    const features=array(cells,'cells',100000).map((raw,index)=>{
      const path='cells['+index+']';
      const cell=record(raw,path);
      const id=text(cell.id,path+'.id');
      if(ids.has(id))fail('DUPLICATE_CELL_ID','Cell IDs must be unique.',path+'.id');
      ids.add(id);
      const x=finite(cell.x,path+'.x');
      const y=finite(cell.y,path+'.y');
      const left=x-width/2,right=x+width/2,bottom=y-height/2,top=y+height/2;
      if(left>=right||bottom>=top)fail('INVALID_CELL_DIMENSION','Cell dimensions must remain positive at their XY position.',path);
      const value=cell.value===undefined||cell.value===null?cell.value:finite(cell.value,path+'.value');
      if(value!==undefined)rows.push({featureId:id,value});
      return {
        type:'Feature',id,
        properties:{name:cell.name===undefined?id:text(cell.name,path+'.name'),kind:'derived-planar-measurement-cell',x,y,...(value===undefined?{}:{value})},
        geometry:{type:'Polygon',coordinates:[[[left,bottom],[right,bottom],[right,top],[left,top],[left,bottom]]]},
      };
    });
    const map=preparePlanarMap({type:'FeatureCollection',features},{source:config.source as SourceMetadata,maxFeatures:100000,maxVertices:500000});
    if(map.status==='invalid')fail(map.diagnostic.code,map.diagnostic.message,map.diagnostic.path);
    const layer=prepareAreaLayer(map.value,{...options,data:options.data??rows,affectsMapView:options.affectsMapView??true});
    if(layer.status==='invalid')fail(layer.diagnostic.code,layer.diagnostic.message,layer.diagnostic.path);
    return layer.value;
  });
}

function dimension(value:unknown,path:string):number {
  if(value===undefined)return 1;
  const size=finite(value,path);
  if(size<=0||size>2e12)fail('INVALID_CELL_DIMENSION','Cell size must be positive and within planar source limits.',path);
  return size;
}
