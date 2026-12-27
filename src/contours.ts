import {prepareAreaLayer} from './areas.js';
import {prepareMap} from './prepare.js';
import {prepareRouteLayer} from './routes.js';
import {triangulateContourPoints} from './contour-triangulation.js';
import type {ContourTriangle} from './contour-triangulation.js';
import {ownContourField} from './contour-field.js';
import type {ContourFieldLayout,PreparedContourField} from './contour-field.js';
import type {AreaStyle,ColorScale,CoordinateSpace,Geometry,MapDatum,MapResult,Position,PreparedAreaLayer,PreparedRouteLayer,RouteAppearance,RouteDatum,SourceMetadata} from './types.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';

/** Samples are row-major, with rows ordered by increasing y. Null and undefined leave holes. */
export interface ContourGrid {
  readonly x:readonly number[];
  readonly y:readonly number[];
  readonly values:readonly (number|null|undefined)[];
}

/** Unstructured samples in the same coordinate space, with one sample per position. */
export interface ContourSamples {
  readonly points:readonly Readonly<{x:number;y:number;value?:number|null}>[];
}

export interface ContourLayerOptions {
  readonly id:string;
  readonly name?:string;
  readonly source:SourceMetadata;
  readonly coordinateSpace?:CoordinateSpace;
  /** Strictly increasing breakpoints. The first and last bands extend beyond them. */
  readonly levels?:readonly number[];
  /** Fixed spacing between automatically generated levels. */
  readonly interval?:number;
  /** Shift automatically spaced levels by this value. */
  readonly offset?:number;
  readonly colorScale?:ColorScale;
  readonly areaStyle?:AreaStyle;
  readonly lineStyle?:Omit<RouteAppearance,'body'|'startMarker'|'endMarker'> & {readonly color?:string};
  readonly affectsMapView?:boolean;
  /** Retain a compact, immutable scalar field for smooth presentation or value inspection. */
  readonly prepareField?:boolean;
}

export interface PreparedContourLayers {
  readonly bands:PreparedAreaLayer;
  readonly lines:PreparedRouteLayer;
  readonly levels:readonly number[];
  readonly field?:PreparedContourField;
}

interface Sample {readonly point:Position;readonly value:number;readonly a:number;readonly b:number;readonly key:string;}
type Edge=readonly [Sample,Sample];
type Polygon=Position[][];

function coordinates(input:unknown,path:string,min:number,max:number):number[]{
  const values=array(input,path,2048).map((value,index)=>finite(value,path+'['+index+']'));
  if(values.length<2||values.some((value,index)=>value<min||value>max||index>0&&value<=values[index-1]!))
    fail('INVALID_CONTOUR_AXIS','Provide at least two strictly increasing axis coordinates in range.',path);
  return values;
}

function intersection(start:Sample,end:Sample,level:number,nodes:readonly (Sample|undefined)[]):Sample {
  if(start.value===level)return start;
  if(end.value===level)return end;
  const a=Math.min(start.a,end.a),b=Math.max(start.b,end.b);
  const low=nodes[a]!,high=nodes[b]!;
  const difference=high.value-low.value;
  const scale=Math.max(Math.abs(low.value),Math.abs(high.value),Math.abs(level));
  const ratio=Number.isFinite(difference)?(level-low.value)/difference:
    (level/scale-low.value/scale)/(high.value/scale-low.value/scale);
  const t=Math.max(0,Math.min(1,ratio));
  const point:Position=[low.point[0]+(high.point[0]-low.point[0])*t,low.point[1]+(high.point[1]-low.point[1])*t];
  return {point,value:level,a,b,key:a+'-'+b+'@'+level};
}

function clip(polygon:readonly Sample[],level:number,above:boolean,nodes:readonly (Sample|undefined)[]):Sample[]{
  const clipped:Sample[]=[];
  const inside=(sample:Sample)=>above?sample.value>=level:sample.value<level;
  for(let index=0;index<polygon.length;index++){
    const start=polygon[index]!,end=polygon[(index+1)%polygon.length]!;
    if(inside(start))clipped.push(start);
    if(inside(start)!==inside(end))clipped.push(intersection(start,end,level,nodes));
  }
  return clipped.filter((sample,index)=>sample.key!==clipped[(index+1)%clipped.length]!.key);
}

function addBoundary(edges:Map<string,Edge>,polygon:readonly Sample[]){
  if(polygon.length<3)return;
  for(let index=0;index<polygon.length;index++){
    const start=polygon[index]!,end=polygon[(index+1)%polygon.length]!;
    if(!edges.delete(end.key+'>'+start.key))edges.set(start.key+'>'+end.key,[start,end]);
  }
}

function direction(a:Position,b:Position):number{return Math.atan2(b[1]-a[1],b[0]-a[0]);}

function turn(previous:Sample,current:Sample,next:Sample):number{
  const delta=direction(current.point,next.point)-direction(previous.point,current.point);
  return Math.atan2(Math.sin(delta),Math.cos(delta));
}

function boundaryRings(edges:ReadonlyMap<string,Edge>):Position[][] {
  const outgoing=new Map<string,Edge[]>();
  for(const edge of edges.values()){
    const list=outgoing.get(edge[0].key);
    if(list)list.push(edge);else outgoing.set(edge[0].key,[edge]);
  }
  const visited=new Set<Edge>(),rings:Position[][]=[];
  for(const edge of edges.values()){
    if(visited.has(edge))continue;
    let previous=edge[0],current=edge[1];
    const ring:Position[]=[previous.point,current.point];
    visited.add(edge);
    while(current.key!==edge[0].key){
      let selected:Edge|undefined,best=-Infinity;
      for(const candidate of outgoing.get(current.key)??[]){
        if(visited.has(candidate))continue;
        const angle=turn(previous,current,candidate[1]);
        if(angle>best){selected=candidate;best=angle;}
      }
      if(!selected)fail('INVALID_CONTOUR_BOUNDARY','Unable to join a complete contour boundary.','grid');
      visited.add(selected);
      previous=current;current=selected[1];ring.push(current.point);
    }
    if(ring.length>=4)rings.push(ring);
  }
  return rings;
}

function signedArea(ring:readonly Position[]):number{
  const [ox,oy]=ring[0]!;
  let area=0;
  for(let index=1;index<ring.length-1;index++){
    const [ax,ay]=ring[index]!,[bx,by]=ring[index+1]!;
    area+=(ax-ox)*(by-oy)-(ay-oy)*(bx-ox);
  }
  return area/2;
}

function contains(ring:readonly Position[],[x,y]:Position):boolean{
  let inside=false;
  for(let index=1;index<ring.length;index++){
    const [ax,ay]=ring[index-1]!,[bx,by]=ring[index]!;
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}

function polygons(edges:ReadonlyMap<string,Edge>):Polygon[]{
  const shells:{area:number;rings:Polygon}[]=[],holes:Position[][]=[];
  for(const ring of boundaryRings(edges)){
    const area=signedArea(ring);
    if(area>0)shells.push({area,rings:[ring]});
    if(area<0)holes.push(ring);
  }
  for(const hole of holes){
    let parent:typeof shells[number]|undefined;
    for(const shell of shells)if((!parent||shell.area<parent.area)&&contains(shell.rings[0]!,hole[0]!))parent=shell;
    if(!parent)fail('INVALID_CONTOUR_BOUNDARY','Unable to associate a contour hole with its exterior.','grid');
    parent.rings.push(hole);
  }
  return shells.map(shell=>shell.rings);
}

function linePaths(segments:ReadonlyMap<string,Edge>):Position[][] {
  const adjacency=new Map<string,Edge[]>();
  for(const edge of segments.values())for(const node of edge){
    const list=adjacency.get(node.key);
    if(list)list.push(edge);else adjacency.set(node.key,[edge]);
  }
  const visited=new Set<Edge>(),paths:Position[][]=[];
  function walk(start:Sample,first:Edge){
    if(visited.has(first))return;
    const path:Position[]=[start.point];
    let current=start,edge:Edge|undefined=first;
    while(edge){
      visited.add(edge);
      current=edge[0].key===current.key?edge[1]:edge[0];
      path.push(current.point);
      const next=adjacency.get(current.key)!;
      edge=next.length===2?next.find(candidate=>!visited.has(candidate)):undefined;
    }
    paths.push(path);
  }
  for(const edges of adjacency.values())if(edges.length!==2){
    const edge=edges[0]!;
    const node=edge.find(point=>adjacency.get(point.key)===edges)!;
    for(const incident of edges)walk(node,incident);
  }
  for(const edge of segments.values())walk(edge[0],edge);
  return paths;
}

function addLine(segments:Map<string,Edge>,triangle:readonly Sample[],level:number,nodes:readonly (Sample|undefined)[]){
  const cuts:Sample[]=[];
  for(let i=0;i<3;i++){
    const a=triangle[i]!,b=triangle[(i+1)%3]!;
    if((a.value<level)!==(b.value<level))cuts.push(intersection(a,b,level,nodes));
  }
  if(cuts.length!==2||cuts[0]!.key===cuts[1]!.key)return;
  const [a,b]=cuts as [Sample,Sample];
  segments.set(a.key<b.key?a.key+'>'+b.key:b.key+'>'+a.key,[a,b]);
}

function unwrap<T>(result:MapResult<T>):T{
  if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);
  return result.value;
}

function getLevels(config:Record<string,unknown>,minimum:number,maximum:number):number[]{
  if(config.levels!==undefined){
    if(config.interval!==undefined||config.offset!==undefined)
      fail('INVALID_CONTOUR_LEVELS','Use explicit levels or interval and offset.','options');
    const levels=array(config.levels,'options.levels',64).map((value,index)=>finite(value,'options.levels['+index+']'));
    if(!levels.length||levels.some((value,index)=>index>0&&value<=levels[index-1]!))
      fail('INVALID_CONTOUR_LEVELS','Provide strictly increasing contour levels.','options.levels');
    return levels;
  }
  const interval=config.interval===undefined?undefined:finite(config.interval,'options.interval');
  const offset=config.offset===undefined?0:finite(config.offset,'options.offset');
  if(interval!==undefined&&interval<=0)fail('INVALID_CONTOUR_INTERVAL','Interval must be positive.','options.interval');
  if(!(maximum>minimum))return [];
  const rough=maximum/6-minimum/6,power=Math.pow(10,Math.floor(Math.log10(rough)));
  const distance=interval??(power>0?[1,2,5,10].find(step=>power*step>=rough)!*power:rough);
  const shift=offset%distance;
  const first=Math.ceil(minimum/distance-shift/distance),last=Math.floor(maximum/distance-shift/distance);
  if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||last-first>=64)
    fail('CONTOUR_LEVEL_LIMIT','Choose a wider interval or supply up to 64 explicit levels.','options.interval');
  return Array.from({length:Math.max(0,last-first+1)},(_,index)=>(first+index)*distance+shift)
    .filter(level=>Number.isFinite(level)&&level>=minimum&&level<=maximum);
}

function* gridTriangles(width:number,height:number,nodes:readonly (Sample|undefined)[]):Generator<ContourTriangle>{
  for(let row=0;row<height-1;row++)for(let col=0;col<width-1;col++){
    const a=row*width+col,b=a+1,c=b+width,d=a+width;
    if(!nodes[a]||!nodes[b]||!nodes[c]||!nodes[d])continue;
    yield [a,b,c];
    yield [a,c,d];
  }
}

/** Build stable, shared contour boundaries once. Prepared layers use the normal map scene and renderers. */
export function prepareContourLayers(input:ContourGrid|ContourSamples,options:ContourLayerOptions):MapResult<PreparedContourLayers>{
  return attempt(()=>{
    const geometry=record(input,'input'),config=record(options,'options');
    const id=text(config.id,'options.id'),name=config.name===undefined?id:text(config.name,'options.name');
    const space=config.coordinateSpace??'planar';
    if(space!=='geographic'&&space!=='planar')fail('INVALID_CONTOUR_SPACE','Use planar or geographic coordinates.','options.coordinateSpace');
    if(config.prepareField!==undefined&&typeof config.prepareField!=='boolean')fail('INVALID_CONTOUR_FIELD_OPTIONS','prepareField must be boolean.','options.prepareField');
    const geographic=space==='geographic';
    let minimum=Infinity,maximum=-Infinity;
    const sample=(point:Position,value:unknown,index:number,path:string):Sample|undefined=>{
      if(value===undefined||value===null)return undefined;
      const measurement=finite(value,path);
      minimum=Math.min(minimum,measurement);
      maximum=Math.max(maximum,measurement);
      return {point,value:measurement,a:index,b:index,key:String(index)};
    };
    let nodes:(Sample|undefined)[],triangles:Iterable<ContourTriangle>,cells=0,fieldLayout:ContourFieldLayout|undefined;
    if(geometry.points!==undefined){
      const positions:Position[]=[],used=new Set<string>();
      const points=array(geometry.points,'points',4000);
      nodes=points.map((value,index)=>{
        const path='points['+index+']',row=record(value,path);
        const x=finite(row.x,path+'.x'),y=finite(row.y,path+'.y'),key=x+':'+y;
        if(Math.abs(x)>(geographic?180:1e12)||Math.abs(y)>(geographic?90:1e12))
          fail('INVALID_CONTOUR_POINT','The sample is outside the supported coordinate range.',path);
        if(used.has(key))fail('DUPLICATE_CONTOUR_POINT','Each position can have only one sample.',path);
        used.add(key);
        const point:Position=[x,y];
        positions.push(point);
        return sample(point,row.value,index,path+'.value');
      });
      if(geographic&&positions.length&&Math.max(...positions.map(point=>point[0]))-Math.min(...positions.map(point=>point[0]))>=180)
        fail('INVALID_CONTOUR_POINT','Scattered geographic samples must cover less than 180 degrees of longitude.','points');
      const mesh=triangulateContourPoints(positions);
      if(!mesh.length)fail('INVALID_CONTOUR_POINTS','Provide at least three non-collinear samples.','points');
      triangles=mesh;
      cells=mesh.length;
      if(config.prepareField)fieldLayout={kind:'scattered',triangles:mesh};
    }else{
      const x=coordinates(geometry.x,'grid.x',geographic?-180:-1e12,geographic?180:1e12);
      const y=coordinates(geometry.y,'grid.y',geographic?-90:-1e12,geographic?90:1e12);
      if(geographic&&x.some((value,index)=>index>0&&value-x[index-1]!>=180))
        fail('INVALID_CONTOUR_AXIS','A geographic cell must span less than 180 degrees of longitude.','grid.x');
      cells=2*(x.length-1)*(y.length-1);
      if(cells>2_000_000)
        fail('CONTOUR_WORK_LIMIT','The grid and level count exceed the contour work budget.','grid');
      const raw=array(geometry.values,'grid.values',x.length*y.length);
      if(raw.length!==x.length*y.length)fail('INVALID_CONTOUR_GRID','Provide one value per grid node.','grid.values');
      nodes=raw.map((value,index)=>sample([x[index%x.length]!,y[Math.floor(index/x.length)]!],value,index,'grid.values['+index+']'));
      triangles=gridTriangles(x.length,y.length,nodes);
      if(config.prepareField)fieldLayout={kind:'grid',x,y};
    }
    const levels=getLevels(config,minimum,maximum);
    if(cells*(levels.length+1)>2_000_000)
      fail('CONTOUR_WORK_LIMIT','The grid and level count exceed the contour work budget.','grid');
    const bands=Array.from({length:levels.length+1},()=>new Map<string,Edge>());
    const lines=levels.map(()=>new Map<string,Edge>());
    for(const [first,second,third] of triangles){
      const a=nodes[first],b=nodes[second],c=nodes[third];
      if(!a||!b||!c)continue;
      const triangle=[a,b,c];
      const min=Math.min(a.value,b.value,c.value),max=Math.max(a.value,b.value,c.value);
      for(let band=0;band<bands.length;band++){
        const below=levels[band-1],above=levels[band];
        if(above!==undefined&&min<above&&max>=above)addLine(lines[band]!,triangle,above,nodes);
        if(below!==undefined&&max<below||above!==undefined&&min>=above)continue;
        const lower=below===undefined?triangle:clip(triangle,below,true,nodes);
        addBoundary(bands[band]!,above===undefined?lower:clip(lower,above,false,nodes));
      }
    }
    const features:{type:'Feature';id:string;properties:Record<string,string|number|null>;geometry:Geometry}[]=[];
    const values:MapDatum[]=[];
    for(const [index,boundaries] of bands.entries()){
      const parts=polygons(boundaries);
      if(!parts.length)continue;
      const lower=levels[index-1]??null,upper=levels[index]??null;
      const bandId='band:'+String(lower)+':'+String(upper);
      const title=lower===null&&upper===null?name:lower===null?'‹ '+upper:upper===null?'≥ '+lower:lower+' – '+upper;
      features.push({type:'Feature',id:bandId,properties:{name:title,lower,upper},geometry:{type:'MultiPolygon',coordinates:parts}});
      const start=lower??minimum,end=upper??maximum;
      values.push({featureId:bandId,value:start/2+end/2});
    }
    const routes:RouteDatum[]=lines.flatMap((segments,index)=>linePaths(segments).map((coordinates,pathIndex)=>({
      id:'level:'+levels[index]+':'+pathIndex,name:String(levels[index]),coordinates,value:levels[index]!,
    })));
    const map=unwrap(prepareMap({type:'FeatureCollection',features},{source:options.source,coordinateSpace:space}));
    const affectsMapView=options.affectsMapView??true;
    const area=unwrap(prepareAreaLayer(map,{id:id+':bands',name,data:values,style:{strokeWidth:0,...options.areaStyle},...(options.colorScale?{colorScale:options.colorScale}:{}),affectsMapView}));
    return freeze({
      bands:area,
      lines:unwrap(prepareRouteLayer(routes,{id:id+':lines',name,coordinateSpace:space,color:'#304155',opacity:.85,affectsMapView,...options.lineStyle})),
      levels,
      ...(fieldLayout?{field:ownContourField(space,nodes,fieldLayout,area.colorScale)}:{}),
    });
  });
}
