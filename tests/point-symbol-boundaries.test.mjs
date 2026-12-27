import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preparePointSymbol } from '../dist/index.js';

const triangle = [[0, 0], [4, 0], [0, 3]];
const doublePath = 'M 0 0 L 4 0 L 0 3 Z M 8 8 L 12 8 L 8 11 Z';

const invalidSymbols = [
  [{ svg: doublePath }, {}, 'INVALID_SYMBOL_SOURCE', 'symbol.svg'],
  [{ path: 2 }, {}, 'INVALID_SYMBOL_SOURCE', 'symbol.path'],
  [{ path: doublePath }, { maxContours: 1 }, 'SYMBOL_BUDGET', 'symbol.path'],
  [{ contours: [triangle] }, { unit: 'px' }, 'INVALID_SYMBOL_OPTION', 'options.unit'],
  [{ contours: [triangle] }, { tolerance: 1e-10 }, 'INVALID_SYMBOL_OPTION', 'options.tolerance'],
  [{ contours: [triangle] }, { tolerance: 2e9 }, 'INVALID_SYMBOL_OPTION', 'options.tolerance'],
  [{ contours: [triangle, triangle] }, { maxVertices: 4 }, 'SYMBOL_BUDGET', 'symbol.contours'],
  [{ contours: [[[0], [2, 0], [0, 2]]] }, {}, 'INVALID_SYMBOL_POSITION', 'symbol.contours'],
  [{ contours: [[[0, 0], [2, 0], [0, 1e13]]] }, {}, 'INVALID_SYMBOL_POSITION', 'symbol'],
  [{ contours: [] }, {}, 'DEGENERATE_SYMBOL', 'symbol'],
  [{ contours: [triangle] }, { anchor: [2] }, 'INVALID_SYMBOL_POSITION', 'options.anchor'],
  [{ contours: [triangle] }, { anchor: [0, 1e13] }, 'INVALID_SYMBOL_POSITION', 'options.anchor'],
];

for (const [input, options, code, path] of invalidSymbols) {
  test(`point symbol rejects ${JSON.stringify(options)} with ${code} at ${path}`, () => {
    const result = preparePointSymbol(input, options);
    assert.equal(result.status, 'invalid');
    assert.equal(result.diagnostic.code, code);
    assert.equal(result.diagnostic.path, path);
  });
}

test('point symbols with distinct rings normalize around a caller-supplied anchor', () => {
  const result = preparePointSymbol({
    contours: [[[0, 0], [0, 0], ...triangle.slice(1), [0, 0]], [[1, 1], [2, 1], [1, 2]]],
  }, { anchor: [1, 1], name: 'custom' });
  assert.equal(result.status, 'ok');
  const { value } = result;
  assert.equal(value.name, 'custom');
  assert.equal(value.fillRule, 'evenodd');
  assert.equal(value.vertexCount, 6);
  assert.deepEqual(value.contours[1][0], { x: 0, y: 0 });
  const maxRadius = Math.max(...value.contours.flat().map(point => Math.hypot(point.x, point.y)));
  assert.ok(Math.abs(maxRadius - 1) < 1e-12);
  assert.equal(value.path.split('Z').length, 3);
  assert.ok(Object.isFrozen(value.contours[0]));
});
