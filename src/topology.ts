import {array,record,finite,fail} from './validation.js';
// Native TopoJSON decoder: shared arcs, quantization, delta encoding and
// reversed arc references. No dependency on an external geographic engine.
export function decodeTopology(input:Record<string,unknown>,objectName?:string,maxVertices=2_000_000):unknown[]{
  const objects=record(input.objects,'input.objects'),names=Object.keys(objects);
  const selected=objectName??(names.length===1?names[0]:undefined);
  if(!selected||!Object.hasOwn(objects,selected))fail('TOPOLOGY_OBJECT_REQUIRED','Choose an existing named topology object.','options.objectName');
  const transform=input.transform===undefined?undefined:record(input.transform,'input.transform');
  const scale=transform?mapOwned(array(transform.scale,'input.transform.scale',2),(x,i)=>finite(x,'input.transform.scale['+i+']')):undefined;
  const translate=transform?mapOwned(array(transform.translate,'input.transform.translate',2),(x,i)=>finite(x,'input.transform.translate['+i+']')):undefined;
  if(transform&&(scale!.length!==2||translate!.length!==2||scale!.some(x=>x===0)))fail('INVALID_TRANSFORM','A topology transform requires two nonzero scale values and two translations.','input.transform');
  let budget=0;
  const charge=()=>{if(++budget>maxVertices)fail('VERTEX_LIMIT','Topology exceeds the configured vertex budget.','input.arcs');};
  const [scaleX,scaleY]=scale??[1,1],[translateX,translateY]=translate??[0,0];
  const arcs=mapOwned(array(input.arcs,'input.arcs',maxVertices),(arc,i)=>{
    const path='input.arcs['+i+']';
    if(!Array.isArray(arc)||arc.length>maxVertices)fail('INVALID_ARRAY','Expected a bounded array.',path);
    const decoded:number[][]=new Array(arc.length);
    let x=0,y=0;
    for(let j=0;j<decoded.length;j++){
      const entry=Object.getOwnPropertyDescriptor(arc,j);
      if(!entry||!('value'in entry))fail('INVALID_ARRAY','Sparse arrays and accessors are not supported.',path);
      charge();
      const p:unknown=entry.value;
      if(!Array.isArray(p)||p.length<2||p.length>3){
        array(p,path+'['+j+']',3);
        fail('INVALID_POSITION','Expected a coordinate pair.','input.arcs');
      }
      const first=Object.getOwnPropertyDescriptor(p,'0'),second=Object.getOwnPropertyDescriptor(p,'1');
      const third=p.length===3?Object.getOwnPropertyDescriptor(p,'2'):undefined;
      if(!first||!('value'in first)||!second||!('value'in second)||p.length===3&&(!third||!('value'in third)))fail('INVALID_ARRAY','Sparse arrays and accessors are not supported.',path+'['+j+']');
      const a=finite(first.value,'input.arcs'),b=finite(second.value,'input.arcs');
      if(transform){x+=a;y+=b;decoded[j]=[x*scaleX!+translateX!,y*scaleY!+translateY!];}
      else decoded[j]=[a,b];
    }
    return decoded;
  });
  function line(value:unknown,path:string){
    const points:number[][]=[];
    for(const ref of array(value,path,maxVertices)){
      const n=finite(ref,path);
      if(!Number.isSafeInteger(n))fail('INVALID_ARC','Arc references must be integers.',path);
      const reversed=n<0,arc=arcs[reversed?-n-1:n];
      if(!arc)fail('INVALID_ARC','Arc reference does not exist.',path);
      let offset=0;
      if(points.length&&arc.length){
        const prev=points[points.length-1]!,next=arc[reversed?arc.length-1:0]!;
        if(prev[0]!==next[0]||prev[1]!==next[1])fail('DISCONNECTED_ARCS','Adjacent topology arcs do not share an endpoint.',path);
        offset=1;
      }
      budget+=arc.length-offset;
      if(budget>maxVertices)fail('VERTEX_LIMIT','Topology exceeds the configured vertex budget.','input.arcs');
      if(reversed){
        for(let i=arc.length-1-offset;i>=0;i--)points.push(arc[i]!);
      }else{
        for(let i=offset;i<arc.length;i++)points.push(arc[i]!);
      }
    }
    return points;
  }
  function ring(value:unknown,path:string){
    const points=line(value,path),first=points[0],last=points.at(-1);
    // Quantization can collapse a closed ring to one or two distinct positions.
    // Retain that zero-area ring, padding only its existing closed position sequence
    // for the GeoJSON representation. Open/empty rings still fail prepareMap validation.
    if(first&&last&&first[0]===last[0]&&first[1]===last[1])while(points.length<4){charge();points.push([...first]);}
    return points;
  }
  function point(value:unknown,path:string){charge();const p=array(value,path,3);if(p.length<2)fail('INVALID_POSITION','Expected a coordinate pair.',path);const x=finite(p[0],path),y=finite(p[1],path);return transform?[x*scale![0]!+translate![0]!,y*scale![1]!+translate![1]!]:[x,y];}
  function geometry(value:unknown,path:string,depth=0):unknown{
    if(value===null)return null;if(depth>16)fail('GEOMETRY_DEPTH','Geometry collections are nested too deeply.',path);
    const g=record(value,path);
    switch(g.type){
      case null:return null;
      case 'Point':return {type:g.type,coordinates:point(g.coordinates,path+'.coordinates')};
      case 'MultiPoint':return {type:g.type,coordinates:mapOwned(array(g.coordinates,path+'.coordinates',maxVertices),x=>point(x,path))};
      case 'LineString':return {type:g.type,coordinates:line(g.arcs,path+'.arcs')};
      case 'MultiLineString':return {type:g.type,coordinates:mapOwned(array(g.arcs,path+'.arcs'),x=>line(x,path+'.arcs'))};
      case 'Polygon':return {type:g.type,coordinates:mapOwned(array(g.arcs,path+'.arcs'),x=>ring(x,path+'.arcs'))};
      case 'MultiPolygon':return {type:g.type,coordinates:mapOwned(array(g.arcs,path+'.arcs'),p=>mapOwned(array(p,path),r=>ring(r,path)))};
      case 'GeometryCollection':return {type:g.type,geometries:mapOwned(array(g.geometries,path+'.geometries',100_000),(x,i)=>geometry(x,path+'.geometries['+i+']',depth+1))};
      default:return fail('UNSUPPORTED_GEOMETRY','Unsupported TopoJSON geometry.',path+'.type');
    }
  }
  const object=record(objects[selected],'input.objects.'+selected);
  const originals=object.type==='GeometryCollection'?array(object.geometries,'input.objects.'+selected+'.geometries',100_000):[object];
  return mapOwned(originals,(value,i)=>{const item=record(value,'input.objects.'+selected+'['+i+']');return {type:'Feature',id:item.id,properties:item.properties??{},geometry:geometry(item,'input.objects.'+selected+'['+i+']')};});
}

// Decoded geometry must only reference arrays allocated by this decoder.
function mapOwned<T,U>(input:readonly T[],convert:(item:T,index:number)=>U):U[]{
  const output:U[]=new Array(input.length);
  for(let index=0;index<output.length;index++)output[index]=convert(input[index]!,index);
  return output;
}
