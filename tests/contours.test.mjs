import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareContourLayers} from '../dist/index.js';

const source={title:'Synthetic grid',url:'local:',license:'Demo fixture',version:'1',attribution:'Synthetic test field'};
const options={id:'elevation',levels:[1],source};
const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};

test('joins levels across cells and dissolves triangle boundaries inside each band',()=>{
  const grid={x:[0,1,2],y:[0,1,2],values:[0,1,2,0,1,2,0,1,2]};
  const result=ok(prepareContourLayers(grid,options));
  assert.equal(result.lines.routes.length,1);
  assert.deepEqual(result.lines.routes[0].coordinates,[[1,0],[1,1],[1,2]]);
  assert.deepEqual(result.bands.values.map(row=>row.value),[.5,1.5]);
  assert.equal(result.bands.map.features.length,2);
  for(const feature of result.bands.map.features){
    assert.equal(feature.geometry.type,'MultiPolygon');
    assert.equal(feature.geometry.coordinates.length,1);
    assert.equal(feature.geometry.coordinates[0].length,1);
  }
  assert.deepEqual(grid.values,[0,1,2,0,1,2,0,1,2]);
});

test('closed bands preserve holes and never interpolate across unmeasured cells',()=>{
  const axis=[0,1,2,3,4];
  const values=axis.flatMap(y=>axis.map(x=>x===2&&y===2?null:0));
  const {bands,lines}=ok(prepareContourLayers({x:axis,y:axis,values},options));
  assert.equal(lines.routes.length,0);
  assert.equal(bands.map.features.length,1);
  assert.equal(bands.map.features[0].geometry.coordinates[0].length,2);
});

test('uses the caller’s geographic coordinates and rejects invalid grids and levels',()=>{
  const grid={x:[-4,-3,-2],y:[40,41],values:[0,1,2,0,1,2]};
  const result=ok(prepareContourLayers(grid,{...options,coordinateSpace:'geographic',levels:[.5,1.5]}));
  assert.equal(result.bands.map.coordinateSpace,'geographic');
  assert.equal(result.lines.routes.length,2);
  assert.ok(result.lines.routes[0].coordinates.every(([x,y])=>x===-3.5&&y>=40&&y<=41));
  assert.equal(prepareContourLayers({...grid,x:[0,0,1]},options).diagnostic.code,'INVALID_CONTOUR_AXIS');
  assert.equal(prepareContourLayers(grid,{...options,levels:[1,1]}).diagnostic.code,'INVALID_CONTOUR_LEVELS');
  assert.equal(prepareContourLayers({...grid,values:[1,2]},options).diagnostic.code,'INVALID_CONTOUR_GRID');
});

test('triangulates scattered samples and contours across the shared triangle edges',()=>{
  const points=[{x:0,y:0,value:0},{x:3,y:0,value:3},{x:3,y:2,value:3},
    {x:0,y:2,value:0},{x:1.7,y:.6,value:1.7}];
  const result=ok(prepareContourLayers({points},options));
  assert.equal(result.lines.routes.length,1);
  const route=result.lines.routes[0];
  assert.ok(route.coordinates.every(([x])=>Math.abs(x-1)<1e-12));
  assert.equal(Math.min(...route.coordinates.map(([,y])=>y)),0);
  assert.equal(Math.max(...route.coordinates.map(([,y])=>y)),2);
  assert.equal(result.bands.map.features.length,2);
  assert.equal(prepareContourLayers({points:[...points,points[0]]},options).diagnostic.code,'DUPLICATE_CONTOUR_POINT');
});

test('generates levels from an interval and offset and renders a constant field',()=>{
  const grid={x:[0,1],y:[0,1],values:[0,10,0,10]};
  assert.deepEqual(ok(prepareContourLayers(grid,{id:'elevation',source,interval:3,offset:1})).levels,[1,4,7,10]);
  const constant=ok(prepareContourLayers({...grid,values:[0,0,0,0]},{id:'elevation',source}));
  assert.equal(constant.lines.routes.length,0);
  assert.equal(constant.bands.map.features.length,1);
  assert.equal(constant.bands.values[0].value,0);
});
