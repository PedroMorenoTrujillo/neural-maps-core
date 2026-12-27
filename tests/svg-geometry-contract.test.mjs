import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flattenSvgPath, importSvgMap, planMap, preparePlanarPaths } from '../dist/index.js';
import { pathOf } from '../dist/geometry.js';

const source = { title: 'Planos', version: '1', license: 'Test', url: 'local:', attribution: 'Planos sintéticos' };
const unwrap = result => {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
};
function diagnostic(result, code, path) {
  assert.equal(result.status, 'invalid', code);
  assert.equal(result.diagnostic.code, code, JSON.stringify(result.diagnostic));
  if (path !== undefined) assert.equal(result.diagnostic.path, path);
}

test('SVG coordinate suffixes preserve decimal ties, negative zero and large coordinates', () => {
  const coordinates = [0, -0, -0.00049, -0.0005, 0.0005, -0.9997, 1.005, -1.005, 123.0002, -123.00998, 1e12, -1e12];
  const points = coordinates.map((x, index) => ({x, y: coordinates[coordinates.length - index - 1]}));
  for (const precision of [0, 1, 2, 3, 4, 6, 8]) {
    const expected = points.map(({x, y}, index) =>
      (index === 0 ? 'M' : 'L') + Number(x.toFixed(precision)) + ',' + Number(y.toFixed(precision))).join('');
    assert.equal(pathOf([points], false, precision), expected, 'precision ' + precision);
  }
});

test('smooth curves reflect the previous control and honor closepath as a new origin', () => {
  const cubic = unwrap(flattenSvgPath('M0 0 S10 10 20 0 S30 -10 40 0', { tolerance: 0.1 })).subpaths[0];
  assert.deepEqual(cubic.points[0], [0, 0]);
  assert.deepEqual(cubic.points.at(-1), [40, 0]);
  assert.ok(cubic.points.some(([x, y]) => x > 0 && x < 20 && y > 0));
  assert.ok(cubic.points.some(([x, y]) => x > 20 && x < 40 && y < 0));
  const quadratic = unwrap(flattenSvgPath('M0 0 T10 0 Q20 10 30 0 T50 0 T60 0', { tolerance: 0.1 })).subpaths[0];
  assert.deepEqual(quadratic.points.at(-1), [60, 0]);
  assert.ok(quadratic.points.some(([x, y]) => x > 30 && x < 50 && y < 0));
  assert.ok(quadratic.points.some(([x, y]) => x > 50 && x < 60 && y > 0));
  const closedThenOpen = unwrap(flattenSvgPath('M0 0 L3 0 L3 2 Z L0 5')).subpaths;
  assert.deepEqual(closedThenOpen.map(path => [path.closed, path.points[0], path.points.at(-1)]), [
    [true, [0, 0], [0, 0]], [false, [0, 0], [0, 5]],
  ]);
});

test('elliptical arcs rescale radii, retain their endpoint and obey a finite flattening budget', () => {
  const arc = flags => unwrap(flattenSvgPath('M0 0 A2 3 0 ' + flags + ' 10 0', { tolerance: 0.1 })).subpaths[0].points;
  const forward = arc('0 1');
  const reverse = arc('0 0');
  assert.deepEqual(forward.at(-1), [10, 0]);
  assert.deepEqual(reverse.at(-1), [10, 0]);
  assert.ok(forward.some(([, y]) => y < -1));
  assert.ok(reverse.some(([, y]) => y > 1));
  const coarse = unwrap(flattenSvgPath('M0 0 A8 4 30 1 1 10 0', { tolerance: 30 })).subpaths[0].points;
  assert.deepEqual(coarse.at(-1), [10, 0]);
  assert.ok(coarse.length <= 4);
  diagnostic(flattenSvgPath('M0 0 A100 100 0 1 1 100 50', { tolerance: 0.001, maxVertices: 3 }), 'PATH_VERTEX_LIMIT');
  diagnostic(flattenSvgPath('M0 0 Q100 100 200 0', { tolerance: 0.0001, maxDepth: 1 }), 'PATH_FLATTENING_LIMIT');
  diagnostic(flattenSvgPath('M1e13 0 L1 1'), 'PLANAR_COORDINATE_RANGE');
  diagnostic(flattenSvgPath('Z'), 'INVALID_PATH_CLOSE');
  diagnostic(flattenSvgPath('M0 0', { fillRule: 'evenodd' }), 'UNKNOWN_PATH_OPTION', 'options.fillRule');
  diagnostic(flattenSvgPath('M0 0', { maxDepth: 1.5 }), 'INVALID_PATH_OPTION', 'options.maxDepth');
});

test('compound paths retain disconnected areas, open contours and the declared fill contract', () => {
  const paths = [
    { id: 7, name: 'Cuencas', properties: { originalName: 'Fuente', code: 5 },
      path: 'M0 0H10V10H0Z M20 0H30V10H20Z', fillRule: 'evenodd' },
    { id: 'lines', path: 'M1 1L5 6 M3 2L9 7', fill: false },
    { id: 'mixed', path: 'M40 0H50V10H40Z M42 2L49 8' },
    { id: 'nested', path: 'M60 0H90V30H60Z M65 5H85V25H65Z M70 10H80V20H70Z', fillRule: 'evenodd' },
    { id: 'empty', path: 'M100 0' },
  ];
  const map = unwrap(preparePlanarPaths(paths, { source, maxFeatures: 5, maxVertices: 64 }));
  assert.deepEqual(map.features.map(item => [item.id, item.geometry?.type ?? null]), [
    ['7', 'MultiPolygon'], ['lines', 'MultiLineString'], ['mixed', 'GeometryCollection'],
    ['nested', 'MultiPolygon'], ['empty', null],
  ]);
  assert.equal(map.features[0].name, 'Cuencas');
  assert.equal(map.features[0].properties.code, 5);
  assert.equal(map.features[3].geometry.coordinates[0].length, 2);
  const layout = unwrap(planMap(map, { width: 520, height: 360 }));
  assert.deepEqual(layout.baseFeatures.map(item => item.id), ['7', 'lines', 'mixed', 'nested', 'empty']);
  assert.ok(layout.baseFeatures.every(item => !/NaN|Infinity/.test(item.path)));
});

test('path parser reports authored feature IDs and budget failures at their owning boundary', () => {
  const row = { id: 'valid', path: 'M0 0L3 3' };
  for (const [rows, options, code, path] of [
    [[{ ...row, path: 3 }], {}, 'INVALID_PATH', 'paths[0].path'],
    [[{ ...row, fill: 'none' }], {}, 'INVALID_FILL_OPTION', 'paths[0].fill'],
    [[{ ...row, fillRule: 'inherit' }], {}, 'INVALID_FILL_RULE', 'paths[0].fillRule'],
    [[{ ...row, path: 'M0 0Q1' }], {}, 'INVALID_PATH_NUMBER', 'paths[0].path[6]'],
    [[row, { ...row, id: 'next' }], { maxCharacters: row.path.length + 1 }, 'PATH_CHARACTER_LIMIT', 'paths'],
    [[row, { ...row, id: 'next', path: 'M0 0' }], { maxVertices: 2 }, 'PATH_VERTEX_LIMIT', 'paths'],
    [[row, row], {}, 'DUPLICATE_FEATURE_ID', undefined],
  ]) diagnostic(preparePlanarPaths(rows, { source, ...options }), code, path);
});

test('SVG dimensions, optional names and empty primitive geometry retain their meaning', () => {
  const input = " <svg width = '12px' height = '10'><g>" +
    " <rect id='round' x='1' y='1' width='6' height='4' ry='1'/> " +
    " <ellipse id='flat' cx='4' cy='2' rx='0' ry='1'/> " +
    " <path id='fallback' d='M0 0L2 2' fill='none'><title> </title></path> " +
    ' </g > </svg> \n';
  const imported = unwrap(importSvgMap(input, { source }));
  assert.deepEqual(imported.viewport, { width: 12, height: 10 });
  assert.deepEqual(imported.map.features.map(f => [f.id, f.name, f.geometry?.type ?? null]), [
    ['round', 'round', 'Polygon'], ['flat', 'flat', null], ['fallback', 'fallback', 'LineString'],
  ]);
  assert.equal(imported.sourceText, input);
});

test('SVG requires well-formed markup and clearly distinguishes malformed geometry', () => {
  for (const [input, code, path] of [
    ['<!-- unfinished <svg/>', 'INVALID_SVG_XML', undefined],
    ['<svg><?xml version="1.0"?></svg>', 'SVG_PROCESSING_INSTRUCTION', undefined],
    ['<svg></ >', 'INVALID_SVG_XML', undefined],
    ['<svg></svg extra>', 'INVALID_SVG_XML', 'svg'],
    ['<svg><1/></svg>', 'INVALID_SVG_XML', undefined],
    ['<svg $/>', 'INVALID_SVG_XML', undefined],
    ['<svg width "1"/>', 'INVALID_SVG_XML', 'svg'],
    ['<svg width=1/>', 'INVALID_SVG_XML', 'svg'],
    ['<svg width="1/>', 'INVALID_SVG_XML', 'svg'],
    ['<svg><desc>Unclosed story', 'INVALID_SVG_ROOT', 'svg'],
    ['<g/>', 'INVALID_SVG_ROOT', 'svg'],
    ['<svg><path id="alone"/></svg>', 'SVG_ATTRIBUTE_REQUIRED', 'svg.d'],
    ['<svg><polygon id="alone"/></svg>', 'SVG_ATTRIBUTE_REQUIRED', 'svg.points'],
    ['<svg><polygon id="single" points="1 1 2 2"/></svg>', 'INVALID_SVG_POINTS', 'svg.points'],
    ['<svg><ellipse id="invalid" cx="1" cy="1" rx="2" ry="-1"/></svg>', 'INVALID_SVG_DIMENSION', 'svg.ellipse'],
    ['<svg><rect id="invalid" width="5" height="5" rx="-1"/></svg>', 'INVALID_SVG_DIMENSION', 'svg.rect'],
    ['<svg><rect id="invalid" width="" height="4"/></svg>', 'INVALID_SVG_NUMBER', 'svg.width'],
    ['<svg><g transform="scale()"/></svg>', 'INVALID_SVG_TRANSFORM', 'transform'],
  ]) diagnostic(importSvgMap(input, { source }), code, path);
  diagnostic(importSvgMap('<svg/>', { source, maxElements: 0 }), 'INVALID_SVG_BUDGET', 'options.maxElements');
  diagnostic(importSvgMap('<svg/>', { source, tolerance: -1 }), 'INVALID_PATH_OPTION', 'options.tolerance');
});
