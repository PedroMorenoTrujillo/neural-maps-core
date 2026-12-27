import {geographicRingView} from './geo-rings.js';
import type {Bounds,Position,XY,ProjectedPolygon,ProjectedArc} from './types.js';
export function boundsOf(points:readonly XY[]):Bounds|undefined{if(!points.length)return;let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;for(const p of points){left=Math.min(left,p.x);top=Math.min(top,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y);}return {left,top,right,bottom};}
export function mergeBounds(boxes:readonly Bounds[]):Bounds|undefined{
  if(!boxes.length)return;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const box of boxes){
    left=Math.min(left,box.left,box.right);right=Math.max(right,box.left,box.right);
    top=Math.min(top,box.top,box.bottom);bottom=Math.max(bottom,box.top,box.bottom);
  }
  return {left,top,right,bottom};
}
export function inBounds(b:Bounds,p:XY):boolean{return p.x>=b.left&&p.x<=b.right&&p.y>=b.top&&p.y<=b.bottom;}
export function insideRing(ring:readonly XY[],point:XY):boolean{let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!;const cross=(point.x-a.x)*(b.y-a.y)-(point.y-a.y)*(b.x-a.x);if(Math.abs(cross)<1e-8&&point.x>=Math.min(a.x,b.x)-1e-8&&point.x<=Math.max(a.x,b.x)+1e-8&&point.y>=Math.min(a.y,b.y)-1e-8&&point.y<=Math.max(a.y,b.y)+1e-8)return true;if((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x)inside=!inside;}return inside;}
export function insidePolygon(p:ProjectedPolygon,point:XY):boolean{return inBounds(p.bounds,point)&&insideCurvedRing(p.outer,point,p.arcs,0)&&!p.holes.some((h,i)=>insideCurvedRing(h,point,p.arcs,i+1));}
export function ringArea(ring:readonly XY[]):number{let area=0;for(let i=0,j=ring.length-1;i<ring.length;j=i++)area+=ring[j]!.x*ring[i]!.y-ring[i]!.x*ring[j]!.y;return Math.abs(area/2);}
/** Use the shared vertex Y at either end. Recomputing it with sin can move an
 * endpoint to opposite sides of a ray in consecutive arcs after layout. */
function arcRayCrossings(a:XY,b:XY,arc:ProjectedArc,y:number,visit:(x:number)=>void):void{
  const {center,radius,start,end}=arc,ratio=(y-center.y)/radius;
  const dx=radius*Math.sqrt(Math.max(0,1-ratio*ratio)),quarter=Math.PI/2,forward=end>=start;
  let angle=start,previous=a.y;
  const cut=(next:number,nextY:number)=>{
    if((previous>y)!==(nextY>y))visit(center.x+(Math.cos((angle+next)/2)>=0?dx:-dx));
    angle=next;previous=nextY;
  };
  for(let i=forward?Math.floor(start/quarter)+1:Math.ceil(start/quarter)-1;forward?i*quarter<end:i*quarter>end;i+=forward?1:-1){
    const cardinal=(i%4+4)%4;
    cut(i*quarter,center.y+(cardinal===1?radius:cardinal===3?-radius:0));
  }
  cut(end,b.y);
}
function anchorSpans(polygon:ProjectedPolygon,y:number):number[]{
  const intersections:number[]=[];
  const rings=[polygon.outer,...polygon.holes];
  for(const [ringIndex,ring] of rings.entries()){
    const arcs=new Map(polygon.arcs?.filter(arc=>arc.ring===ringIndex).map(arc=>[arc.index,arc]));
    for(let i=0;i<ring.length;i++){
      const a=ring[i]!,b=ring[(i+1)%ring.length]!,arc=arcs.get(i);
      if(!arc){
        if((a.y>y)!==(b.y>y))intersections.push(a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y));
        continue;
      }
      arcRayCrossings(a,b,arc,y,x=>intersections.push(x));
    }
  }
  return intersections.sort((a,b)=>a-b);
}
export function interiorAnchor(polygons:readonly ProjectedPolygon[]):XY|undefined{
  const ranked=polygons.map(polygon=>({polygon,area:curvedRingArea(polygon.outer,polygon.arcs,0)})).sort((a,b)=>b.area-a.area);
  for(const {polygon:p} of ranked){
    const bounds=p.bounds,midY=bounds.top+(bounds.bottom-bounds.top)/2;
    if(bounds.bottom<=bounds.top)continue;
    let sum=0,x=0,y=0;
    // Keep moments local to the component for maps with large planar coordinates.
    for(let i=0,j=p.outer.length-1;i<p.outer.length;j=i++){
      const a=p.outer[j]!,b=p.outer[i]!,ax=a.x-bounds.left,ay=a.y-bounds.top,bx=b.x-bounds.left,by=b.y-bounds.top,cross=ax*by-bx*ay;
      sum+=cross;x+=(ax+bx)*cross;y+=(ay+by)*cross;
    }
    const candidates=[
      {x:bounds.left+x/(3*sum),y:bounds.top+y/(3*sum)},
      {x:bounds.left+(bounds.right-bounds.left)/2,y:midY},
    ];
    // Y lying on any horizontal edge can be ambiguous at that edge. Choose a nearby cross-section.
    const ends=[p.outer,...p.holes];
    const find=(section:number,preferred?:number):XY|undefined=>{
      if(!Number.isFinite(section)||section<=bounds.top||section>=bounds.bottom)return;
      if(ends.some(ring=>ring.some((point,index)=>point.y===section&&ring[(index+1)%ring.length]?.y===section)))return;
      const spans=anchorSpans(p,section);
      let best:XY|undefined,bestWidth=0;
      for(let i=0;i+1<spans.length;i+=2){
        const left=spans[i]!,right=spans[i+1]!;
        const point=preferred??left+(right-left)/2;
        if(point<=left||point>=right||!Number.isFinite(point)||right-left<=bestWidth)continue;
        best={x:point,y:section};bestWidth=right-left;
      }
      return best;
    };
    for(const candidate of candidates){if(Number.isFinite(candidate.x)){const anchor=find(candidate.y,candidate.x);if(anchor)return anchor;}}
    // Sampling y only still finds intervals much thinner than a fixed grid in x.
    for(let resolution=1;resolution<=32;resolution*=2)for(let i=0;i<resolution;i++){
      const anchor=find(bounds.top+(i+.5)*(bounds.bottom-bounds.top)/resolution);
      if(anchor)return anchor;
    }
  }
}
function clip(ring:readonly Position[],edge:number,keepRight:boolean):Position[]{
  if(!ring.length)return [];const out:Position[]=[];let a=ring.at(-1)!;let ai=keepRight?a[0]>=edge:a[0]<=edge;
  for(const b of ring){const bi=keepRight?b[0]>=edge:b[0]<=edge;if(ai!==bi){const t=(edge-a[0])/(b[0]-a[0]);out.push([edge,a[1]+t*(b[1]-a[1])]);}if(bi)out.push(b);a=b;ai=bi;}return out;
}
function unwrap(ring:readonly Position[],align?:number):readonly Position[]{return geographicRingView(ring,align).points;}

export function splitPolygon(rings:readonly (readonly Position[])[]):readonly (readonly (readonly Position[])[])[]{
  const exterior=unwrap(rings[0]??[]);if(!exterior.length)return [];
  let min=Infinity,max=-Infinity;for(const p of exterior){min=Math.min(min,p[0]);max=Math.max(max,p[0]);}
  const first=Math.floor((min+180)/360),last=Math.floor((max+180-1e-10)/360);
  if(first===0&&last===0&&min>=-180&&max<=180&&rings.length===1&&exterior.length>=3)return [[exterior]];
  const center=(min+max)/2,holes=rings.slice(1).map(r=>unwrap(r,center)),parts:Position[][][]=[];
  for(let band=first;band<=last;band++){const left=-180+360*band,right=180+360*band;
    const cut=(r:readonly Position[])=>clip(clip(r,left,true),right,false).map(p=>[p[0]-360*band,p[1]] as Position);
    const outer=cut(exterior);if(outer.length<3)continue;parts.push([outer,...holes.map(cut).filter(r=>r.length>=3)]);
  }return parts;
}

/** A complete longitude interval is invariant under central-meridian rotation.
 * Keep the literal latitude edges and clip all wrapped copies of any seam hole. */
export function splitWorldBand(south:number,north:number,holes:readonly (readonly Position[])[],longitude:number):Position[][]{
  const rings:Position[][]=[],westernCut=new Set<number>(),easternCut=new Set<number>();
  for(const source of holes){
    const hole=unwrap(longitude?source.map(([x,y]):Position=>[x-longitude,y]):source,0);
    let west=Infinity,east=-Infinity;
    for(const [x] of hole){west=Math.min(west,x);east=Math.max(east,x);}
    for(let turn=Math.floor((west+180)/360);turn<=Math.floor((east+180-1e-10)/360);turn++){
      const offset=turn*360,part=clip(clip(hole,-180+offset,true),180+offset,false);
      if(part.length>=3)rings.push(part.map(([x,y])=>{
        const longitude=x-offset;
        if(y>south&&y<north){
          if(longitude===-180)westernCut.add(y);
          if(longitude===180)easternCut.add(y);
        }
        return [longitude,y];
      }));
    }
  }
  // Share exact seam subdivision with holes. A nonlinear projection otherwise
  // approximates the same virtual meridian with different sequences of chords.
  const exterior:Position[]=[[-180,south],[180,south],...[...easternCut].sort((a,b)=>a-b).map(y=>[180,y] as Position),[180,north],[-180,north],...[...westernCut].sort((a,b)=>b-a).map(y=>[-180,y] as Position),[-180,south]];
  return [exterior,...rings];
}
export function splitLine(line:readonly Position[]):Position[][]{
  if(!line.length)return [];const parts:Position[][]=[],push=(part:Position[])=>{if(part.length>1)parts.push(part);};let current:Position[]=[line[0]!],longitude=line[0]![0],latitude=line[0]![1],band=0;
  for(let i=1;i<line.length;i++){const b=line[i]!;let next=b[0];while(next-longitude>180)next-=360;while(next-longitude< -180)next+=360;const left=-180+360*band,right=180+360*band;
    if(next>right+1e-10){const t=(right-longitude)/(next-longitude),lat=latitude+(b[1]-latitude)*t;current.push([180,lat]);push(current);band++;current=[[-180,lat],[next-360*band,b[1]]];}
    else if(next<left-1e-10){const t=(left-longitude)/(next-longitude),lat=latitude+(b[1]-latitude)*t;current.push([-180,lat]);push(current);band--;current=[[180,lat],[next-360*band,b[1]]];}
    else current.push([next-360*band,b[1]]);longitude=next;latitude=b[1];
  }push(current);return parts;
}
/** Same seam coordinates as splitLine, retaining source interpolation progress. */
export function splitLineTracked(line:readonly Position[],sourceParameters?:readonly number[]):readonly import('./flow-lineage.js').TrackedLinePart<Position>[] {
  if(!line.length)return [];const parts:import('./flow-lineage.js').TrackedLinePart<Position>[]=[],denominator=Math.max(1,line.length-1),parameter=(i:number)=>sourceParameters?.[i]??i/denominator;let current:Position[]=[[line[0]![0],line[0]![1]]],longitude=line[0]![0],latitude=line[0]![1],band=0,start=0,end=0,startCut:'none'|'antimeridian'='none';
  const push=(endCut:'none'|'antimeridian')=>{if(current.length>1)parts.push({points:current,sourceRange:[start,end],startCut,endCut});};
  for(let i=1;i<line.length;i++){
    const b=line[i]!;let next=b[0];while(next-longitude>180)next-=360;while(next-longitude< -180)next+=360;const left=-180+360*band,right=180+360*band;
    if(next>right+1e-10){const t=(right-longitude)/(next-longitude),lat=latitude+(b[1]-latitude)*t;end=sourceParameters?parameter(i-1)+(parameter(i)-parameter(i-1))*t:(i-1+t)/denominator;current.push([180,lat]);push('antimeridian');band++;current=[[-180,lat],[next-360*band,b[1]]];start=end;startCut='antimeridian';}
    else if(next<left-1e-10){const t=(left-longitude)/(next-longitude),lat=latitude+(b[1]-latitude)*t;end=sourceParameters?parameter(i-1)+(parameter(i)-parameter(i-1))*t:(i-1+t)/denominator;current.push([-180,lat]);push('antimeridian');band--;current=[[180,lat],[next-360*band,b[1]]];start=end;startCut='antimeridian';}
    else current.push([next-360*band,b[1]]);end=parameter(i);longitude=next;latitude=b[1];
  }push('none');return parts;
}
// Coordinates at typical drawing precision reuse a small, fixed table of
// fractional suffixes. The integer part retains normal decimal notation.
const coordinateSuffixes=[1,10,100,1000].map((factor,precision)=>
  Array.from({length:factor},(_,remainder)=>remainder===0?'':'.'+String(remainder).padStart(precision,'0').replace(/0+$/,''))
);

export function pathOf(rings:readonly (readonly XY[])[],closed=true,precision=3,transform?:Readonly<{scale:number;offsetX:number;offsetY:number}>):string {
  const factor=10**precision,fast=Number.isInteger(precision)&&precision>=0&&precision<=6;
  const suffixes=Number.isInteger(precision)?coordinateSuffixes[precision]:undefined;
  function coordinate(value:number):number|string {
    if(fast){
      const scaled=value*factor,rounded=Math.round(scaled),magnitude=Math.abs(scaled);
      // Keep toFixed's exact behavior where binary rounding can change a decimal tie.
      if(magnitude<1e12&&.5-Math.abs(scaled-rounded)>magnitude*Number.EPSILON){
        if(!suffixes)return rounded/factor;
        const absolute=Math.abs(rounded),whole=Math.trunc(absolute/factor);
        const fraction=suffixes[absolute-whole*factor]!;
        return rounded<0?'-'+whole+fraction:whole+fraction;
      }
    }
    return Number(value.toFixed(precision));
  }
  let path='';
  for(const ring of rings){
    if(!ring.length)continue;
    if(transform){
      const {scale,offsetX,offsetY}=transform;
      const first=ring[0]!;
      path+='M'+coordinate(first.x*scale+offsetX)+','+coordinate(first.y*scale+offsetY);
      for(let i=1;i<ring.length;i++){
        const point=ring[i]!;
        path+='L'+coordinate(point.x*scale+offsetX)+','+coordinate(point.y*scale+offsetY);
      }
    }else{
      path+='M'+coordinate(ring[0]!.x)+','+coordinate(ring[0]!.y);
      for(let i=1;i<ring.length;i++){
        const point=ring[i]!;
        path+='L'+coordinate(point.x)+','+coordinate(point.y);
      }
    }
    if(closed)path+='Z';
  }
  return path;
}

const turn=Math.PI*2,normalizedAngle=(a:number)=>((a%turn)+turn)%turn;
export function angleOnArc(angle:number,start:number,end:number):boolean{return end>=start?normalizedAngle(angle-start)<=end-start+1e-12:normalizedAngle(start-angle)<=start-end+1e-12;}
export function boundsOfCurvedRing(ring:readonly XY[],arcs:readonly ProjectedArc[]=[]):Bounds|undefined{
  const points=[...ring];for(const a of arcs)for(let i=0;i<4;i++){const angle=i*Math.PI/2;if(angleOnArc(angle,a.start,a.end))points.push({x:a.center.x+a.radius*Math.cos(angle),y:a.center.y+a.radius*Math.sin(angle)});}return boundsOf(points);
}
export function insideCurvedRing(ring:readonly XY[],p:XY,arcs:readonly ProjectedArc[]|undefined,ringIndex=0):boolean{
  const applicable=arcs?.filter(a=>a.ring===ringIndex);if(!applicable?.length)return insideRing(ring,p);const lookup=new Map(applicable.map(a=>[a.index,a]));let inside=false;
  for(let i=0;i<ring.length;i++){const a=ring[i]!,b=ring[(i+1)%ring.length]!,arc=lookup.get(i);
    if(!arc){const cross=(p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x);if(Math.abs(cross)<1e-8&&p.x>=Math.min(a.x,b.x)-1e-8&&p.x<=Math.max(a.x,b.x)+1e-8&&p.y>=Math.min(a.y,b.y)-1e-8&&p.y<=Math.max(a.y,b.y)+1e-8)return true;if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;continue;}
    const {center:c,radius:r,start,end}=arc,angle=Math.atan2(p.y-c.y,p.x-c.x);if(Math.abs(Math.hypot(p.x-c.x,p.y-c.y)-r)<=1e-8&&angleOnArc(angle,start,end))return true;
    arcRayCrossings(a,b,arc,p.y,x=>{if(x>p.x)inside=!inside;});
  }return inside;
}
export function curvedRingArea(ring:readonly XY[],arcs:readonly ProjectedArc[]|undefined,ringIndex=0):number{
  const relevant=arcs?.filter(a=>a.ring===ringIndex);if(!relevant?.length)return ringArea(ring);const lookup=new Map(relevant.map(a=>[a.index,a]));let area=0;
  for(let i=0;i<ring.length;i++){const a=ring[i]!,b=ring[(i+1)%ring.length]!,arc=lookup.get(i);area+=arc?arc.radius*arc.center.x*(Math.sin(arc.end)-Math.sin(arc.start))-arc.radius*arc.center.y*(Math.cos(arc.end)-Math.cos(arc.start))+arc.radius**2*(arc.end-arc.start):a.x*b.y-b.x*a.y;}return Math.abs(area/2);
}
export function pathOfPolygons(polygons:readonly ProjectedPolygon[],precision=3):string{
  if(polygons.every(polygon=>!polygon.arcs?.length))return pathOf(polygons.flatMap(polygon=>[polygon.outer,...polygon.holes]),true,precision);
  const number=(v:number)=>Number(v.toFixed(precision));return polygons.map(p=>[p.outer,...p.holes].map((ring,index)=>{if(!ring.length)return '';const arcs=p.arcs?.filter(a=>a.ring===index);if(!arcs?.length)return pathOf([ring],true,precision);const lookup=new Map(arcs.map(a=>[a.index,a]));let path='M'+number(ring[0]!.x)+','+number(ring[0]!.y);for(let i=0;i<ring.length;i++){const b=ring[(i+1)%ring.length]!,arc=lookup.get(i);path+=arc?'A'+number(arc.radius)+','+number(arc.radius)+' 0 '+(Math.abs(arc.end-arc.start)>Math.PI?1:0)+' '+(arc.end>=arc.start?1:0)+' '+number(b.x)+','+number(b.y):'L'+number(b.x)+','+number(b.y);}return path+'Z';}).join('')).join('');
}
export function transformArcs(arcs:readonly ProjectedArc[]|undefined,t:Readonly<{scale:number;offsetX:number;offsetY:number}>):readonly ProjectedArc[]|undefined{return arcs?.map(a=>({...a,center:{x:a.center.x*t.scale+t.offsetX,y:a.center.y*t.scale+t.offsetY},radius:a.radius*t.scale}));}
