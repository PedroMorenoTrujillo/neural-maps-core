import type {Position} from './types.js';

type Path=readonly Position[];
type Polygon=readonly Path[];

// Operate on the unrolled chart after the antimeridian split. Clamping vertices
// instead would turn invisible coastline into a stroke along a circular parallel.
function intersection(a:Position,b:Position,edge:number):Position {
  if(a[1]>b[1])return intersection(b,a,edge);
  const t=(edge-a[1])/(b[1]-a[1]);
  return [a[0]+t*(b[0]-a[0]),edge];
}

function runs(path:Path,edge:number,closed:boolean):Path[]{
  const outside=(p:Position)=>edge<0?p[1]<edge:p[1]>edge;
  const first=path.findIndex(outside);
  if(first<0)return [path];
  const start=closed?first:0;
  let a=path[start]!,part:Position[]=outside(a)?[]:[a];
  const result:Position[][]=[];
  for(let i=1;i<path.length+(closed?1:0);i++){
    const b=path[(start+i)%path.length]!;
    if(outside(a)!==outside(b)){
      part.push(intersection(a,b,edge));
      if(outside(b)){
        if(part.length>1)result.push(part);
        part=[];
      }
    }
    if(!outside(b))part.push(b);
    a=b;
  }
  if(part.length>1)result.push(part);
  return result;
}

export function clipLatitudeLine(path:Path,limit:number):Path[]{
  return runs(path,-limit,false).flatMap(part=>runs(part,limit,false));
}

function contains(ring:Path,[x,y]:Position):boolean{
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j]!,b=ring[i]!;
    if((a[1]>y)!==(b[1]>y)&&x<a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]))inside=!inside;
  }
  return inside;
}

function cut(polygon:Polygon,edge:number):Polygon[]{
  const outer=polygon[0]!,parts=runs(outer,edge,true);
  if(parts[0]===outer)return [polygon];
  if(!parts.length)return [];
  const holes:Path[]=[];
  for(const hole of polygon.slice(1)){
    const fragments=runs(hole,edge,true);
    if(fragments[0]===hole)holes.push(hole);
    else for(const fragment of fragments)parts.push(fragment);
  }
  // Alternate land and water along the cut. Pair adjacent endpoints across
  // all rings so a cut hole becomes a notch and disconnected caps stay apart.
  const ends=parts.flatMap((_,i)=>[2*i,2*i+1]);
  const longitude=(end:number)=>parts[end>>1]!.at(end%2?-1:0)![0];
  ends.sort((a,b)=>longitude(a)-longitude(b));
  const next:number[]=[];
  ends.forEach((end,i)=>next[end]=ends[i^1]!);
  const polygons:Path[][]=[],used=new Set<number>();
  for(let i=0;i<parts.length;i++){
    if(used.has(i))continue;
    const ring:Position[]=[];
    let end=2*i;
    while(!used.has(end>>1)){
      const part=parts[end>>1]!;
      used.add(end>>1);
      for(let j=0;j<part.length;j++)ring.push(part[end%2?part.length-1-j:j]!);
      end=next[end^1]!;
    }
    if(ring.length>=3&&ring.some(p=>p[1]!==edge)){
      ring.push(ring[0]!);
      polygons.push([ring]);
    }
  }
  for(const hole of holes)polygons.find(p=>contains(p[0]!,hole[0]!))?.push(hole);
  return polygons;
}

export function clipLatitudePolygon(polygon:Polygon,limit:number):Polygon[]{
  return cut(polygon,-limit).flatMap(part=>cut(part,limit));
}
