import assert from 'node:assert/strict';
import test from 'node:test';
import {pointIndex} from '../dist/point-index.js';
import {planMap,prepareMap,preparePointLayer,withMapCamera} from '../dist/index.js';

test('dense point queries preserve exact viewport membership and topmost source identity',()=>{
  const positions=Array.from({length:3200},(_,i)=>[(i*17)%103-51,(i*43)%109-54]);
  const active=positions.map((_,i)=>i).filter(i=>i%6!==0);
  const index=pointIndex(positions,active,{left:-51,right:51,top:-54,bottom:54});
  const bounds=[
    {left:-60,right:60,top:-60,bottom:60},
    {left:-51,right:-51,top:-54,bottom:54},
    {left:-4,right:12,top:-9,bottom:13},
    {left:52,right:100,top:-60,bottom:60},
    {left:0,right:0,top:0,bottom:0},
  ];
  for(const b of bounds){
    const expected=active.filter(i=>{const [x,y]=positions[i];return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;});
    assert.deepEqual(index.query(b).sort((a,b)=>a-b),expected);
    assert.deepEqual(Array.from(index.queryOrdered(b)),expected);
    assert.equal(index.findTop(b,i=>i%3!==0),expected.filter(i=>i%3!==0).at(-1));
  }
});

test('coincident points remain independently addressable in source order',()=>{
  const positions=Array.from({length:1024},()=>[7,9]);
  const active=positions.map((_,i)=>i);
  const bounds={left:7,right:7,top:9,bottom:9};
  const index=pointIndex(positions,active,bounds);
  assert.equal(index.query(bounds).length,1024);
  assert.equal(index.findTop(bounds,i=>i<1000),999);
});

test('dense clipped views materialize points in original source order',()=>{
  const source={title:'Synthetic',url:'local:',version:'1',license:'CC0',attribution:'Test'};
  const data=prepareMap({type:'FeatureCollection',features:[]},{source}).value;
  const rows=Array.from({length:12000},(_,i)=>({
    id:String(i),coordinate:[-170+i*137.507764%340,-65+i*79.2851%130],
  }));
  const layer=preparePointLayer(rows,{id:'dense',affectsMapView:true,radius:2}).value;
  const frame=planMap(data,{width:390,height:330,projection:'equalEarth',pointLayers:[layer]}).value;
  const moved=withMapCamera(frame,{zoom:1.7,panX:13,panY:-9}).value;
  const visible=moved.pointLayers[0];
  assert(visible.drawCount>=2048&&visible.drawCount<rows.length);
  const ids=visible.points.map(point=>Number(point.id));
  assert.deepEqual(ids,ids.toSorted((a,b)=>a-b));
  assert.equal(new Set(ids).size,visible.drawCount);
});
