import type {Bounds,Geometry,JsonValue,MapResult,Position,PrepareMapOptions,PreparedMap} from './types.js';
import {prepareMap} from './prepare.js';
import {array,attempt,fail,finite,freeze,record,text} from './validation.js';
import {insideRing,ringArea} from './geometry.js';
import {spatialIndex} from './spatial.js';

export interface PreparedPlanarMap extends PreparedMap {readonly coordinateSpace:'planar';readonly format:'planar';}
export interface PreparePlanarMapOptions extends Omit<PrepareMapOptions,'coordinateSpace'> {}
export interface SvgPathOptions {
  /** Maximum flattening deviation in source units, not degrees or screen pixels. */
  readonly tolerance?:number;readonly maxVertices?:number;readonly maxCommands?:number;readonly maxCharacters?:number;readonly maxDepth?:number;
}
export interface PlanarSubpath {readonly points:readonly Position[];readonly closed:boolean;}
export interface FlattenedSvgPath {readonly subpaths:readonly PlanarSubpath[];readonly vertexCount:number;readonly bounds:Bounds|undefined;readonly tolerance:number;}
export interface PlanarPathFeature {readonly id:string|number;readonly name?:string;readonly path:string;readonly fillRule?:'evenodd'|'nonzero';readonly fill?:boolean;readonly properties?:Readonly<Record<string,JsonValue>>;}
export interface PreparePlanarPathsOptions extends PreparePlanarMapOptions,SvgPathOptions {}
const maximumCoordinate=1e12;
const bounded=(v:unknown,fallback:number,min:number,max:number,path:string,integer=false):number=>{const n=v===undefined?fallback:finite(v,path);if(n<min||n>max||integer&&!Number.isInteger(n))fail('INVALID_PATH_OPTION','Path options must be within their supported budgets.',path);return n;};
const point=(x:number,y:number,path='path'):Position=>{if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>maximumCoordinate||Math.abs(y)>maximumCoordinate)fail('PLANAR_COORDINATE_RANGE','Planar coordinates must be finite and within ±1e12 source units.',path);return [x,y];};
const same=(a:Position,b:Position)=>a[0]===b[0]&&a[1]===b[1];
const midpoint=(a:Position,b:Position):Position=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
const lineDistance=(p:Position,a:Position,b:Position):number=>{const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);};
/** Explicit planar source preparation; coordinates are never interpreted as WGS84. */
export function preparePlanarMap(input:unknown,options:PreparePlanarMapOptions):MapResult<PreparedPlanarMap>{return attempt(()=>{const config=record(options,'options'),result=prepareMap(input,{...config,source:config.source as PreparePlanarMapOptions['source'],coordinateSpace:'planar'});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);return result.value as PreparedPlanarMap;});}

/** Flatten the complete SVG path command grammar without DOM, scripts or dependencies. */
export function flattenSvgPath(input:string,options:SvgPathOptions={}):MapResult<FlattenedSvgPath>{return attempt(()=>{
  const o=record(options,'options'),allowed=new Set(['tolerance','maxVertices','maxCommands','maxCharacters','maxDepth']);for(const name of Object.keys(o))if(!allowed.has(name))fail('UNKNOWN_PATH_OPTION','Unknown path option.','options.'+name);
  const tolerance=bounded(o.tolerance,.25,1e-9,1e9,'options.tolerance'),maxVertices=bounded(o.maxVertices,2_000_000,1,5_000_000,'options.maxVertices',true),maxCommands=bounded(o.maxCommands,1_000_000,1,2_000_000,'options.maxCommands',true),maxCharacters=bounded(o.maxCharacters,16_000_000,1,64_000_000,'options.maxCharacters',true),maxDepth=bounded(o.maxDepth,20,1,24,'options.maxDepth',true);
  if(typeof input!=='string'||input.length>maxCharacters)fail('PATH_CHARACTER_LIMIT','Path text exceeds its character budget.','path');
  const numberPattern=/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  let i=0,vertices=0,commands=0,current:Position=[0,0],start:Position=[0,0],active:{points:Position[];closed:boolean}|undefined,command='',previous='',cubicControl:Position|undefined,quadraticControl:Position|undefined;
  const subpaths:Array<{points:Position[];closed:boolean}>=[];
  const ws=()=>{while(i<input.length&&/[\x20\t\r\n]/.test(input[i]!))i++;};
  const numeric=(first=false,flag=false):number=>{ws();if(input[i]===','){if(first)fail('INVALID_PATH_SEPARATOR','A comma cannot follow a command.','path['+i+']');i++;ws();if(input[i]===',')fail('INVALID_PATH_SEPARATOR','Only one comma may separate arguments.','path['+i+']');}if(flag){const value=input[i];if(value!=='0'&&value!=='1')fail('INVALID_ARC_FLAG','Arc flags must be 0 or 1.','path['+i+']');i++;return Number(value);}numberPattern.lastIndex=i;const match=numberPattern.exec(input);if(!match)fail('INVALID_PATH_NUMBER','Expected an SVG path number.','path['+i+']');i+=match[0].length;const n=Number(match[0]);if(!Number.isFinite(n)||Math.abs(n)>maximumCoordinate)fail('PLANAR_COORDINATE_RANGE','Path numbers must be finite and within ±1e12.','path['+i+']');return n;};
  const add=(p:Position)=>{if(++vertices>maxVertices)fail('PATH_VERTEX_LIMIT','Flattened path exceeds its vertex budget.','path');active!.points.push(point(p[0],p[1]));};
  const begin=(p:Position)=>{active={points:[],closed:false};subpaths.push(active);add(p);start=p;};
  const ensure=()=>{if(!active)fail('PATH_MOVETO_REQUIRED','A path must begin with moveto.','path');if(active.closed)begin(current);};
  const cubic=(a:Position,b:Position,c:Position,d:Position,depth=0)=>{if(Math.max(lineDistance(b,a,d),lineDistance(c,a,d))<=tolerance){add(d);return;}if(depth>=maxDepth)fail('PATH_FLATTENING_LIMIT','Cubic flattening cannot meet the requested tolerance within its depth budget.','path');const ab=midpoint(a,b),bc=midpoint(b,c),cd=midpoint(c,d),abc=midpoint(ab,bc),bcd=midpoint(bc,cd),middle=midpoint(abc,bcd);cubic(a,ab,abc,middle,depth+1);cubic(middle,bcd,cd,d,depth+1);};
  const quadratic=(a:Position,b:Position,c:Position,depth=0)=>{if(lineDistance(b,a,c)<=tolerance){add(c);return;}if(depth>=maxDepth)fail('PATH_FLATTENING_LIMIT','Quadratic flattening cannot meet the requested tolerance within its depth budget.','path');const ab=midpoint(a,b),bc=midpoint(b,c),middle=midpoint(ab,bc);quadratic(a,ab,middle,depth+1);quadratic(middle,bc,c,depth+1);};
  const arc=(from:Position,to:Position,rawRx:number,rawRy:number,rotation:number,large:number,sweep:number)=>{
    let rx=Math.abs(rawRx),ry=Math.abs(rawRy);if(same(from,to))return;if(!rx||!ry){add(to);return;}
    const angle=(rotation%360)*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle),dx=(from[0]-to[0])/2,dy=(from[1]-to[1])/2,x=cos*dx+sin*dy,y=-sin*dx+cos*dy,ratio=x*x/(rx*rx)+y*y/(ry*ry);
    if(ratio>1){const k=Math.sqrt(ratio);rx*=k;ry*=k;}
    const numerator=Math.max(0,rx*rx*ry*ry-rx*rx*y*y-ry*ry*x*x),denominator=rx*rx*y*y+ry*ry*x*x,factor=(large===sweep?-1:1)*Math.sqrt(denominator?numerator/denominator:0),cxp=factor*rx*y/ry,cyp=-factor*ry*x/rx,cx=cos*cxp-sin*cyp+(from[0]+to[0])/2,cy=sin*cxp+cos*cyp+(from[1]+to[1])/2;
    const ux=(x-cxp)/rx,uy=(y-cyp)/ry,vx=(-x-cxp)/rx,vy=(-y-cyp)/ry,first=Math.atan2(uy,ux);let delta=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy);if(!sweep&&delta>0)delta-=Math.PI*2;if(sweep&&delta<0)delta+=Math.PI*2;
    const radius=Math.max(rx,ry),step=tolerance>=radius?Math.PI:2*Math.acos(Math.max(-1,Math.min(1,1-tolerance/radius))),count=Math.max(1,Math.ceil(Math.abs(delta)/(step||Math.sqrt(8*tolerance/radius))));if(!Number.isFinite(count)||count>maxVertices-vertices)fail('PATH_VERTEX_LIMIT','Arc flattening exceeds its vertex budget.','path');
    for(let k=1;k<count;k++){const a=first+delta*k/count;add(point(cx+cos*rx*Math.cos(a)-sin*ry*Math.sin(a),cy+sin*rx*Math.cos(a)+cos*ry*Math.sin(a)));}add(to);
  };
  while(true){ws();if(i===input.length)break;let first=false;
    if(/[A-Za-z]/.test(input[i]!)){command=input[i++]!;first=true;if(!/[MmLlHhVvCcSsQqTtAaZz]/.test(command))fail('UNSUPPORTED_PATH_COMMAND','Unsupported SVG path command.','path['+(i-1)+']');}
    else if(!command||command.toUpperCase()==='Z')fail('INVALID_PATH_COMMAND','Expected an SVG path command.','path['+i+']');
    if(++commands>maxCommands)fail('PATH_COMMAND_LIMIT','Path exceeds its command budget.','path');
    const upper=command.toUpperCase(),relative=command!==upper,base=current,pair=(initial=false):Position=>{const x=numeric(initial),y=numeric();return point(x+(relative?base[0]:0),y+(relative?base[1]:0));};
    if(upper==='M'){const p=pair(first);begin(p);current=p;command=relative?'l':'L';}
    else if(upper==='Z'){if(!active)fail('INVALID_PATH_CLOSE','Closepath requires a subpath.','path');if(!same(active.points.at(-1)!,start))add(start);active.closed=true;current=start;}
    else{
      ensure();
      if(upper==='L'){current=pair(first);add(current);}
      else if(upper==='H'){current=point(numeric(first)+(relative?base[0]:0),base[1]);add(current);}
      else if(upper==='V'){current=point(base[0],numeric(first)+(relative?base[1]:0));add(current);}
      else if(upper==='C'){const a=pair(first),b=pair(),p=pair();cubic(base,a,b,p);current=p;cubicControl=b;}
      else if(upper==='S'){const a=previous==='C'||previous==='S'?point(2*base[0]-cubicControl![0],2*base[1]-cubicControl![1]):base,b=pair(first),p=pair();cubic(base,a,b,p);current=p;cubicControl=b;}
      else if(upper==='Q'){const a=pair(first),p=pair();quadratic(base,a,p);current=p;quadraticControl=a;}
      else if(upper==='T'){const a=previous==='Q'||previous==='T'?point(2*base[0]-quadraticControl![0],2*base[1]-quadraticControl![1]):base,p=pair(first);quadratic(base,a,p);current=p;quadraticControl=a;}
      else if(upper==='A'){const rx=numeric(first),ry=numeric(),rotation=numeric(),large=numeric(false,true),sweep=numeric(false,true),p=pair();arc(base,p,rx,ry,rotation,large,sweep);current=p;}
    }
    if(upper!=='C'&&upper!=='S')cubicControl=undefined;if(upper!=='Q'&&upper!=='T')quadraticControl=undefined;previous=upper;
  }
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;for(const subpath of subpaths)for(const [x,y] of subpath.points){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  return freeze({subpaths,vertexCount:vertices,bounds:vertices?{left,top,right,bottom}:undefined,tolerance});
});}

/** Internal conversion preserves subpaths and SVG winding semantics, including holes. */
export function planarSubpathsGeometry(subpaths:readonly PlanarSubpath[],fillRule:'evenodd'|'nonzero'='nonzero',fill=true):Geometry|null{
  if(fillRule!=='evenodd'&&fillRule!=='nonzero')fail('INVALID_FILL_RULE','Expected evenodd or nonzero.','fillRule');
  const lines:Position[][]=[],rings:Position[][]=[];
  for(const path of subpaths){if(path.points.length<2)continue;const points=path.points.filter((p,i)=>!i||!same(p,path.points[i-1]!)).map(p=>[p[0],p[1]] as Position);if(points.length<2)continue;if(fill&&points.length>=3){if(!same(points[0]!,points.at(-1)!))points.push(points[0]!);if(points.length<4||ringArea(points.map(p=>({x:p[0],y:p[1]})))===0)fail('SVG_DEGENERATE_RING','Filled subpaths must enclose nonzero area.','path');rings.push(points);}else lines.push(points);}
  if(rings.length>4096)fail('SVG_GEOMETRY_BUDGET','Path has too many filled subpaths.','path');
  let work=0;const charge=(count=1)=>{if(work+count>16_000_000)fail('SVG_GEOMETRY_BUDGET','Path geometry validation exceeds its operation budget.','path');work+=count;};
  const segments=rings.flatMap((ring,ringIndex)=>ring.slice(1).map((b,index)=>{const a=ring[index]!;return {a,b,ringIndex,index,box:{left:Math.min(a[0],b[0]),right:Math.max(a[0],b[0]),top:Math.min(a[1],b[1]),bottom:Math.max(a[1],b[1])}};})),index=spatialIndex(segments.map(s=>s.box));let comparisons=0;
  const cross=(a:Position,b:Position,c:Position)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const on=(a:Position,b:Position,p:Position)=>p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);
  for(let i=0;i<segments.length;i++){const a=segments[i]!;for(const j of index.query(a.box,()=>charge())){charge();if(j<=i)continue;const b=segments[j]!;if(a.ringIndex===b.ringIndex&&(Math.abs(a.index-b.index)===1||Math.abs(a.index-b.index)===rings[a.ringIndex]!.length-2))continue;if(++comparisons>2_000_000)fail('SVG_GEOMETRY_BUDGET','Path intersection validation exceeds its budget.','path');const c1=cross(a.a,a.b,b.a),c2=cross(a.a,a.b,b.b),c3=cross(b.a,b.b,a.a),c4=cross(b.a,b.b,a.b);if((Math.sign(c1)!==Math.sign(c2)&&Math.sign(c3)!==Math.sign(c4))||c1===0&&on(a.a,a.b,b.a)||c2===0&&on(a.a,a.b,b.b)||c3===0&&on(b.a,b.b,a.a)||c4===0&&on(b.a,b.b,a.b))fail('SVG_INTERSECTING_RINGS','Intersecting or touching filled subpaths require an explicit geometry conversion.','path');}}
  const signed=(r:readonly Position[])=>{let s=0;for(let i=1;i<r.length;i++)s+=r[i-1]![0]*r[i]![1]-r[i]![0]*r[i-1]![1];return s;};
  const nodes=rings.map((ring,index)=>({ring,xy:ring.map(p=>({x:p[0],y:p[1]})),index,area:Math.abs(signed(ring)),direction:Math.sign(signed(ring)),parent:-1,depth:0,winding:0,polygon:-1}));
  const order=[...nodes].sort((a,b)=>b.area-a.area||a.index-b.index),polygons:Position[][][]=[];
  for(const node of order){let parent:typeof node|undefined;const p=node.ring[0]!;for(const candidate of order){charge();if(candidate===node||candidate.area<=node.area)continue;charge(candidate.ring.length);if(insideRing(candidate.xy,{x:p[0],y:p[1]})&&(!parent||candidate.area<parent.area))parent=candidate;}
    node.parent=parent?.index??-1;node.depth=parent?parent.depth+1:0;const before=parent?.winding??0;node.winding=before+node.direction;const outer=fillRule==='evenodd'?node.depth%2===0:before===0&&node.winding!==0,hole=fillRule==='evenodd'?node.depth%2===1:before!==0&&node.winding===0;
    if(outer){node.polygon=polygons.length;polygons.push([node.ring]);}else if(hole){let ancestor=parent;while(ancestor&&ancestor.polygon<0){charge();ancestor=ancestor.parent<0?undefined:nodes[ancestor.parent];}if(!ancestor)fail('SVG_RING_HIERARCHY','Unable to assign a source hole to its enclosing path.','path');polygons[ancestor.polygon]!.push(node.ring);}
  }
  const geometry:Geometry[]=[];if(polygons.length)geometry.push(polygons.length===1?{type:'Polygon',coordinates:polygons[0]!}:{type:'MultiPolygon',coordinates:polygons});if(lines.length)geometry.push(lines.length===1?{type:'LineString',coordinates:lines[0]!}:{type:'MultiLineString',coordinates:lines});return geometry.length===0?null:geometry.length===1?geometry[0]!:{type:'GeometryCollection',geometries:geometry};
}
/** Import explicit path identities as a planar map; no automatic region IDs are created. */
export function preparePlanarPaths(input:readonly PlanarPathFeature[],options:PreparePlanarPathsOptions):MapResult<PreparedPlanarMap>{return attempt(()=>{
  const o=record(options,'options'),rows=array(input,'paths',o.maxFeatures===undefined?100_000:bounded(o.maxFeatures,100_000,1,100_000,'options.maxFeatures',true)),maxVertices=bounded(o.maxVertices,2_000_000,1,5_000_000,'options.maxVertices',true);let vertices=0,characters=0;
  const maxCharacters=bounded(o.maxCharacters,16_000_000,1,64_000_000,'options.maxCharacters',true);
  const features=rows.map((raw,i)=>{const row=record(raw,'paths['+i+']');if(typeof row.id!=='string'&&typeof row.id!=='number')fail('FEATURE_ID_REQUIRED','Every planar path needs its original source ID.','paths['+i+'].id');if(typeof row.path!=='string')fail('INVALID_PATH','Expected SVG path text.','paths['+i+'].path');characters+=row.path.length;if(characters>maxCharacters)fail('PATH_CHARACTER_LIMIT','Combined paths exceed their character budget.','paths');
    if(row.fill!==undefined&&typeof row.fill!=='boolean')fail('INVALID_FILL_OPTION','fill must be boolean.','paths['+i+'].fill');const fillRule=row.fillRule??'nonzero';if(fillRule!=='nonzero'&&fillRule!=='evenodd')fail('INVALID_FILL_RULE','Expected evenodd or nonzero.','paths['+i+'].fillRule');
    const result=flattenSvgPath(row.path,{tolerance:options.tolerance,maxVertices:Math.max(1,maxVertices-vertices),maxCommands:options.maxCommands,maxCharacters,maxDepth:options.maxDepth});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,'paths['+i+'].'+result.diagnostic.path);vertices+=result.value.vertexCount;if(vertices>maxVertices)fail('PATH_VERTEX_LIMIT','Combined paths exceed their vertex budget.','paths');
    const properties=row.properties===undefined?{}:record(row.properties,'paths['+i+'].properties');if(row.name!==undefined)properties.name=text(row.name,'paths['+i+'].name');return {type:'Feature',id:row.id,properties,geometry:planarSubpathsGeometry(result.value.subpaths,fillRule,row.fill!==false)};
  });
  const result=preparePlanarMap({type:'FeatureCollection',features},{source:options.source,idProperty:options.idProperty,nameProperty:options.nameProperty,maxVertices:options.maxVertices,maxFeatures:options.maxFeatures});if(result.status==='invalid')fail(result.diagnostic.code,result.diagnostic.message,result.diagnostic.path);return result.value;
});}
