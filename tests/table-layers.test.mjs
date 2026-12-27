import test from 'node:test';
import assert from 'node:assert/strict';
import {getPreparedPointAvailability,getPreparedRouteAvailability,prepareFlowLayerFromTable,prepareLineLayerFromTable,preparePointLayerFromTable} from '../dist/index.js';

const ok=result=>{
  assert.equal(result.status,'ok',JSON.stringify(result));
  return result.value;
};

test('maps named columns to point, line and linked flow layers with original availability',()=>{
  const table={columns:['code','longitude','latitude','reading','target','targetLon','targetLat','second'],rows:[
    ['a','-3.5','41',0,'b','-1.5',41,12],
    ['b',-1.5,41,null,'c','0',42,null],
    ['c',0,42,undefined,'a',-3.5,41,undefined],
  ]};
  const points=ok(preparePointLayerFromTable(table,{id:'code',x:'longitude',y:'latitude',value:'reading',colorValue:'second'},{id:'stations'}));
  assert.deepEqual(points.points.map(point=>point.coordinate),[[-3.5,41],[-1.5,41],[0,42]]);
  assert.deepEqual(points.points.map(point=>getPreparedPointAvailability(points,point.id)),['value','null','absent']);

  const routeColumns={id:'code',startX:'longitude',startY:'latitude',endX:'targetLon',endY:'targetLat',value:'reading'};
  const lines=ok(prepareLineLayerFromTable(table,routeColumns,{id:'paths'}));
  assert.deepEqual(lines.routes[0].coordinates,[[-3.5,41],[-1.5,41]]);
  assert.deepEqual(lines.routes.map(route=>getPreparedRouteAvailability(lines,route.id)),['value','null','absent']);
  const flows=ok(prepareFlowLayerFromTable(table,{id:'code',from:'code',to:'target',value:'reading'},{id:'links',pointLayers:[points]}));
  assert.deepEqual(flows.routes[0].coordinates,lines.routes[0].coordinates);
  assert.equal(flows.routes[0].value,0);
  assert.equal(preparePointLayerFromTable(table,{id:'code',x:'missing',y:'latitude'},{id:'error'}).diagnostic.code,'UNKNOWN_TABLE_COLUMN');
});
