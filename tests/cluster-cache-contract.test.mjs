import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createProjection, getMapPoint, getPreparedPointAvailability, getVisiblePointAt, getVisiblePointIndex,
  patchPointLayer, planMap, prepareMap, preparePointLayer, prepareRegionBubbleLayer,
  registerProjection, visitPointLayer,
} from '../dist/index.js';
import { planPointLayers, pointGroupBounds, pointLayerBounds } from '../dist/points.js';

const source = { title: 'Regions', version: '1', url: 'local:', attribution: 'Synthetic', license: 'Test' };
const collection = features => ({ type: 'FeatureCollection', features });
function accept(result) {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
}

test('grid aggregate offsets retain valid geometry through successive display and data patches', () => {
  let projections = 0;
  const remove = registerProjection('unit-cluster-retention', () => ({
    bounds: { left: -5, right: 5, top: -5, bottom: 5 }, clip: 'none',
    forward(position) { projections++; return position; },
    inverse: () => undefined,
  }));
  try {
    const projection = createProjection('unit-cluster-retention');
    const records = [
      { id: 'a', coordinate: [0.1, 0.5], value: null },
      { id: 'b', coordinate: [0.2, 0.5], value: null },
      { id: 'far', coordinate: [-0.1, 0.5], name: 'Source item', value: 5, radius: 3 },
    ];
    const original = accept(preparePointLayer(records, {
      id: 'readings', cluster: { enabled: true, algorithm: 'grid', minPoints: 2, cellSize: 20, allowOverlap: false,
        label: { enabled: true, fontSize: 18 } },
    }));
    const render = (layer, scale) => planPointLayers([layer], projection, {
      scale, offsetX: 100, offsetY: 100,
    }, 240, 220)[0];
    const physical = (layer, scale) => {
      const view = render(layer, scale);
      const cluster = view.points.find(point => point.count > 1);
      assert.deepEqual(cluster.memberIds, ['a', 'b']);
      assert.deepEqual(cluster.coordinate, records[0].coordinate);
      return [view, cluster];
    };
    const [initial, before] = physical(original, 8);
    physical(original, 10);
    assert.equal(before.value, null);
    assert.equal(before.clusterLabel.fontSize, 18);
    const measured = accept(patchPointLayer(original, [{ id: 'a', value: 0 }]));
    const styled = accept(patchPointLayer(measured, [{ id: 'far', radius: 40 }]));
    const [updated, after] = physical(styled, 8);
    assert.equal(after.value, 0);
    assert.equal(before.value, null);
    assert.deepEqual(after.clusterAnchor, before.clusterAnchor);
    assert.ok(Math.hypot(after.clusterOffset.x, after.clusterOffset.y) >= Math.hypot(before.clusterOffset.x, before.clusterOffset.y));
    assert.equal(updated.points.find(point => point.id === 'far').radius, 40);
    const seen = [];
    visitPointLayer(updated, (x, y, radius, _color, _opacity, _stroke, _strokeWidth, count) => seen.push({ x, y, radius, count }));
    assert.ok(seen.some(item => item.count === 2 && item.x === after.x && item.y === after.y));
    const memberBounds = pointGroupBounds(updated, after.id);
    assert.ok(memberBounds.left < 101 && memberBounds.right > 101);
    const calls = projections;

    // Zoom through more than two layouts, then revisit after style and value updates.
    for (const scale of [9, 12, 8, 11]) physical(styled, scale);
    const patchedAgain = accept(patchPointLayer(styled, [{ id: 'a', value: null }, { id: 'far', colorValue: null }]));
    const [again, restored] = physical(patchedAgain, 8);
    assert.equal(restored.value, null);
    assert.equal(projections, calls);
    assert.equal(getVisiblePointAt(again, getVisiblePointIndex(again, restored.id)).id, restored.id);
    assert.equal(getVisiblePointAt(again, 3), undefined);
    assert.equal(getVisiblePointAt(again, -1), undefined);
    assert.equal(getVisiblePointAt(initial, 0.5), undefined);
    assert.equal(getVisiblePointIndex({ ...again }, restored.id), undefined);
    assert.equal(pointGroupBounds({ ...again }, restored.id), undefined);
    assert.throws(() => visitPointLayer({ ...again }, () => {}), /planned point layer/);
    assert.throws(() => planPointLayers([original, original], projection, { scale: 8, offsetX: 0, offsetY: 0 }, 240, 220),
      /Layer IDs must be unique/);
    assert.throws(() => pointLayerBounds([{ ...original }], projection), /Call preparePointLayer/);
  } finally {
    remove();
  }
});

test('explicit bubble scale binding keeps source counts and unplaced availability private', () => {
  const map = accept(prepareMap(collection([
    { type: 'Feature', id: 'anchored', properties: {}, geometry: { type: 'Point', coordinates: [4, 5] } },
    { type: 'Feature', id: 'no-geometry', properties: {}, geometry: null },
  ]), { source }));
  const { layer, unanchoredFeatureIds } = accept(prepareRegionBubbleLayer(map, [
    { featureId: 'anchored', value: 7, colorValue: 4 },
    { featureId: 'no-geometry', value: null },
  ], { id: 'bubbles', sizeDomain: [0, 20], colorKey: 'colorValue' }));
  assert.deepEqual(unanchoredFeatureIds, ['no-geometry']);
  assert.equal(getPreparedPointAvailability(layer, 'no-geometry'), 'null');
  const frame = accept(planMap(map, {
    width: 400, height: 260, projection: 'equirectangular',
    colorAxes: [{
      id: 'ramp', scale: { domain: [0, 8], colors: ['#000000', '#ffffff'] },
      layers: ['bubbles'],
    }],
    pointLayers: [layer],
  }));
  assert.equal(getMapPoint(frame, 'bubbles', 'anchored').value, 7);
  assert.equal(getMapPoint(frame, 'bubbles', 'no-geometry'), undefined);
  assert.deepEqual(layer.sizeDomain, [0, 20]);
});
