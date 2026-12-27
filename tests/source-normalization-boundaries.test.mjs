import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareProjectedMap } from '../dist/index.js';

const source = { title: 'Coordinate fixtures', version: '1', attribution: 'Test-data geometry', license: 'Test', url: 'local:' };
const feature = (id, coordinates = [4, 5]) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates } });
const collection = (features, transforms) => ({ type: 'FeatureCollection', features, 'hc-transform': transforms });
const legacy = { source, from: 'hc-transform', legacyCoordinates: 'geojson' };
const standard = { crs: 'EPSG:4326' };
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const zone = (...rings) => ({ type: 'Polygon', coordinates: rings });
const message = result => JSON.stringify(result.diagnostic);
function rejected(result, code, path) {
  assert.equal(result.status, 'invalid', message(result));
  assert.equal(result.diagnostic.code, code, message(result));
  if (path) assert.equal(result.diagnostic.path, path);
}

test('projected source requires explicit coordinate semantics and bounded conversion', () => {
  const input = feature('input');
  for (const [options, code, path] of [
    [{ from: 'EPSG:4326', coordinateSpace: 'planar' }, 'PROJECTED_OUTPUT_SPACE', 'options.coordinateSpace'],
    [{ from: 'EPSG:4326', maxTransformChecks: -1 }, 'INVALID_TRANSFORM_BUDGET', 'options.maxTransformChecks'],
    [{ from: 'EPSG:4326', maxTransformChecks: 1.5 }, 'INVALID_TRANSFORM_BUDGET', 'options.maxTransformChecks'],
    [{ from: { crs: 'test-grid' } }, 'INVALID_SOURCE_CONVERTER', 'options.from.toWgs84'],
    [{ from: 'EPSG:1234' }, 'UNSUPPORTED_SOURCE_CRS', 'options.from'],
    [{ from: 'EPSG:4326', convertCrs: () => [4, 5] }, 'UNUSED_LEGACY_OPTION', 'options'],
  ]) rejected(prepareProjectedMap(input, { source, ...options }), code, path);
  const identity = prepareProjectedMap({ type: 'FeatureCollection', features: [input, feature('other')] },
    { source, from: 'EPSG:4326', maxTransformChecks: 1, maxFeatures: 2 });
  rejected(identity, 'SOURCE_TRANSFORM_BUDGET', 'input.features[1].geometry.coordinates');
});

test('callback coordinate transforms distinguish failure, absence and an invalid pair', () => {
  const input = collection([feature('input')], { default: { crs: 'fixture-grid' } });
  for (const [convertCrs, code] of [
    [() => { throw new Error('Fixture converter failed'); }, 'SOURCE_TRANSFORM_FAILED'],
    [() => undefined, 'SOURCE_TRANSFORM_UNRESOLVED'],
    [() => [20], 'INVALID_SOURCE_POSITION'],
    [() => [-181, 0], 'SOURCE_TRANSFORM_RANGE'],
    [() => [181, 0], 'SOURCE_TRANSFORM_RANGE'],
    [() => [0, -91], 'SOURCE_TRANSFORM_RANGE'],
    [() => [0, 91], 'SOURCE_TRANSFORM_RANGE'],
  ]) rejected(prepareProjectedMap(input, { ...legacy, convertCrs }), code);
  rejected(prepareProjectedMap(input, { ...legacy, convertCrs: false }), 'INVALID_SOURCE_CONVERTER', 'options.convertCrs');
  const before = JSON.stringify(input);
  const accepted = prepareProjectedMap(input, {
    ...legacy,
    convertCrs: (coords, crs, context) => {
      assert.equal(crs, 'fixture-grid');
      assert.equal(context.featureId, 'input');
      assert.equal(Object.isFrozen(coords), true);
      return [coords[0] + 5, coords[1] - 3];
    },
  });
  assert.equal(accepted.status, 'ok', message(accepted));
  assert.deepEqual(accepted.value.features[0].geometry.coordinates, [9, 2]);
  assert.equal(JSON.stringify(input), before);
});

test('legacy transforms validate affine coefficients and reject duplicate ownership policies', () => {
  const validZone = zone(rect(0, 0, 6, 7));
  const cases = [
    [{}, 'INVALID_LEGACY_TRANSFORMS'],
    [{ default: { ...standard, scale: 0 } }, 'SINGULAR_LEGACY_TRANSFORM'],
    [{ default: { ...standard, jsonres: 0 } }, 'SINGULAR_LEGACY_TRANSFORM'],
    [{ default: { ...standard, rotation: 1_000_001 } }, 'SINGULAR_LEGACY_TRANSFORM'],
    [{ default: { ...standard, sinAngle: 0.25 } }, 'INCONSISTENT_LEGACY_ROTATION'],
    [{ default: { ...standard, scale: 1e-309 } }, 'LEGACY_TRANSFORM_OVERFLOW'],
    [{ default: standard, other: standard }, 'LEGACY_HITZONE_REQUIRED'],
    [{ default: { ...standard, hitZone: validZone }, other: { ...standard, hitZone: validZone } }, 'AMBIGUOUS_LEGACY_DEFAULT'],
    [Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), standard])), 'INVALID_LEGACY_TRANSFORMS'],
  ];
  for (const [definitions, code] of cases) {
    rejected(prepareProjectedMap(collection([feature('input')], definitions), legacy), code);
  }
});

test('legacy hit zones require disjoint, strictly nested geometry', () => {
  const outer = rect(0, 0, 10, 10);
  for (const [hitZone, code, reason] of [
    [zone(), 'INVALID_LEGACY_HITZONE', /nondegenerate exterior/],
    [zone([[0, 0], [5, 0], [7, 0], [0, 0]]), 'INVALID_LEGACY_HITZONE', /nondegenerate exterior/],
    [zone(rect(0, 0, 1e13, 10)), 'LEGACY_HITZONE_RANGE', /supported source units/],
    [zone([[0, 0], [6, 6], [0, 5], [7, 0], [0, 0]]), 'INVALID_LEGACY_HITZONE', /Self-intersecting/],
    [zone(outer, rect(11, 11, 1, 1)), 'INVALID_LEGACY_HITZONE', /strictly inside/],
    [zone(outer, rect(1, 1, 6, 6), rect(2, 2, 3, 3)), 'INVALID_LEGACY_HITZONE', /cannot overlap or contain/],
    [zone(outer, rect(2, 2, 3, 3), rect(1, 1, 6, 6)), 'INVALID_LEGACY_HITZONE', /cannot overlap or contain/],
    [zone(outer, rect(1, 1, 5, 5), rect(5, 5, 4, 4)), 'INVALID_LEGACY_HITZONE', /cannot overlap or contain|cannot touch/],
  ]) {
    const result = prepareProjectedMap(collection([feature('input')], { default: standard, region: { ...standard, hitZone } }), legacy);
    rejected(result, code, 'input.hc-transform[region].hitZone');
    assert.match(result.diagnostic.message, reason);
  }
});
