import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getMapFeature, getMapPoint, planMap, prepareMap, preparePointLayer, registerProjection,
} from '../dist/index.js';

const source = { title: 'Coordinate views', version: '1', url: 'local:', attribution: 'Fixture', license: 'Test' };
const shape = (type, coordinates) => ({ type, coordinates });
const feature = (id, geometry) => ({ type: 'Feature', id, properties: {}, geometry });
const collection = features => ({ type: 'FeatureCollection', features });
const planOptions = { width: 540, height: 300 };
function accepted(result) {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
}
function reject(result, expected) {
  assert.equal(result.status, 'invalid', JSON.stringify(result));
  assert.equal(result.diagnostic.code, expected);
}

test('orthographic projection clips line ends and preserves only points on the visible hemisphere', () => {
  const original = collection([
    feature('line', shape('LineString', [[0, 0], [100, 0]])),
    feature('many-lines', shape('MultiLineString', [[[-20, -10], [-100, -10]], [[130, 20], [160, 18]]])),
    feature('points', shape('MultiPoint', [[0, 0], [172, 0]])),
    feature('hidden', shape('Point', [110, 0])),
  ]);
  const map = accepted(prepareMap(original, { source }));
  const globe = accepted(planMap(map, { ...planOptions, projection: 'orthographic' }));
  assert.equal(getMapFeature(globe, 'line').lines.length, 1);
  assert.equal(getMapFeature(globe, 'many-lines').lines.length, 1);
  assert.equal(getMapFeature(globe, 'points').points.length, 1);
  assert.equal(getMapFeature(globe, 'hidden').points.length, 0);
  assert.ok(globe.features.every(item => !/NaN|Infinity/.test(item.linePath)));
  assert.deepEqual(map.features[0].geometry.coordinates, [[0, 0], [100, 0]]);
});

test('rotated planar display wraps declared geographic positions in both directions and keeps source identity', () => {
  const original = collection([
    feature('seam', shape('MultiLineString', [[[175, -10], [-175, -10]], [[-178, 20], [172, 16]]])),
    feature('near-seam', shape('MultiPoint', [[175, 0], [-175, 2]])),
  ]);
  const map = accepted(prepareMap(original, { source }));
  for (const longitude of [-50, 50]) {
    const frame = accepted(planMap(map, { ...planOptions, projection: { name: 'equirectangular', rotation: [longitude, 0, 0] } }));
    const line = getMapFeature(frame, 'seam');
    assert.equal(line.lines.length, 2);
    assert.equal(getMapFeature(frame, 'near-seam').points.length, 2);
    assert.ok(line.lines.every(part => Math.abs(part[0].x - part.at(-1).x) < frame.width / 4));
  }
  assert.deepEqual(map.features[1].geometry.coordinates, [[175, 0], [-175, 2]]);
});

test('projection extensions must produce finite forward vertices and normalized sphere vectors', () => {
  const map = accepted(prepareMap(collection([
    feature('line', shape('LineString', [[2, 1], [3, 2]])),
  ]), { source }));
  for (const [name, definition, error] of [
    ['fixture-nonfinite-coordinate', { clip: 'none', forward: () => [NaN, 0] }, 'PROJECTION_NONFINITE'],
    ['fixture-invalid-vector', { clip: 'hemisphere', forward: position => position, view3D: () => [0, 0, 2] }, 'INVALID_SPHERICAL_PROJECTION'],
  ]) {
    const unregister = registerProjection(name, () => ({ inverse: point => point, ...definition }));
    try {
      reject(planMap(map, { ...planOptions, projection: name }), error);
    } finally {
      unregister();
    }
  }
  assert.equal(planMap(map, planOptions).status, 'ok');
});

test('web map insets partition collection members and reject ambiguous offshore observations', () => {
  const raw = collection([feature('group', {
    type: 'GeometryCollection', geometries: [
      shape('MultiPoint', [[0, 0], [170, 2]]),
      shape('MultiLineString', [[[0, 0], [2, 2]], [[169, 2], [174, 4]]]),
      shape('Polygon', [[[161, -1], [179, -1], [179, 8], [161, 8], [161, -1]]]),
    ],
  })]);
  const map = accepted(prepareMap(raw, { source }));
  const side = {
    id: 'side', geoBounds: { west: 160, east: -165, south: -10, north: 10 },
    viewport: { x: 0, y: 0, width: 30, height: 30 },
    projection: { name: 'equirectangular', rotation: [170, 0, 0] },
    viewBounds: { left: -0.5, top: -0.25, right: 0.5, bottom: 0.25 },
  };
  const points = accepted(preparePointLayer([{ id: 'seam', coordinate: [-174, 2], value: 3 }], { id: 'measured' }));
  const frame = accepted(planMap(map, { ...planOptions, insets: [side], pointLayers: [points] }));
  const focused = getMapFeature(frame, 'group', 'side');
  const main = getMapFeature(frame, 'group', 'main');
  assert.equal(focused.points.length, 1);
  assert.equal(focused.lines.length, 1);
  assert.equal(main.points.length, 1);
  assert.equal(main.lines.length, 1);
  assert.equal(getMapPoint(frame, 'measured', 'seam', 'side').value, 3);
  const another = { ...side, id: 'offshore', geoBounds: { west: -179, east: -170, south: 0, north: 5 } };
  reject(planMap(map, { ...planOptions, insets: [side, another], pointLayers: [points] }), 'AMBIGUOUS_INSET');
});
