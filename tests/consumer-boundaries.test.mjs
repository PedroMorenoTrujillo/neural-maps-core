import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bubbleRadius, describeBubbleScale, getMapSourceView, layoutLabels, parseCsv,
  prepareAreaLayer, prepareGeoHeatmapLayer, prepareHeatmapGrid, prepareMap,
  preparePointLayer, readMapCsv, readMapTextTable,
} from '../dist/index.js';

const source = { title: 'Source', version: '1', url: 'local:', attribution: 'Fixture', license: 'Test' };
const rect = (left, top, width, height) => [
  [left, top], [left + width, top], [left + width, top + height],
  [left, top + height], [left, top],
];
const polygon = (...rings) => ({ type: 'Polygon', coordinates: rings });
const feature = (id, geometry, properties = {}) => ({ type: 'Feature', id, geometry, properties });
const collection = features => ({ type: 'FeatureCollection', features });
const basic = collection([feature('01', polygon(rect(1, 1, 2, 2)))]);
function unwrap(result) {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
}
function rejects(result, code, path) {
  assert.equal(result.status, 'invalid', code);
  assert.equal(result.diagnostic.code, code, JSON.stringify(result.diagnostic));
  if (path !== undefined) assert.equal(result.diagnostic.path, path);
}

test('GeoJSON preparation bounds feature cardinality, polygon shape, tuple length and nesting', () => {
  for (const [input, options, code] of [
    [basic, { coordinateSpace: 'tiles' }, 'INVALID_COORDINATE_SPACE'],
    [basic, { maxFeatures: 0 }, 'INVALID_BUDGET'],
    [basic, { maxVertices: 0 }, 'INVALID_BUDGET'],
    [collection([...basic.features, feature('02', null)]), { maxFeatures: 1 }, 'INVALID_ARRAY'],
    [basic, { maxVertices: 4 }, 'VERTEX_LIMIT'],
    [feature('01', { type: 'Point', coordinates: [1] }), {}, 'INVALID_POSITION'],
    [feature('01', { type: 'Point', coordinates: [1, NaN] }), {}, 'INVALID_NUMBER'],
    [feature('01', polygon()), {}, 'EMPTY_POLYGON'],
    [feature('01', { type: 'GeometryCollection', geometries: [null] }), {}, 'NULL_COLLECTION_MEMBER'],
    [feature('01', { type: 'Unsupported' }), {}, 'UNSUPPORTED_GEOMETRY'],
    [{ type: 'Polygon', coordinates: [] }, {}, 'UNSUPPORTED_FORMAT'],
    [collection([{ type: 'Point', coordinates: [0, 0] }]), {}, 'INVALID_FEATURE'],
    [{ ...basic, crs: { type: 'EPSG', properties: { code: 'invalid' } } }, {}, 'INVALID_SOURCE_CRS'],
  ]) rejects(prepareMap(input, { source, ...options }), code);
  let nestedGeometry = { type: 'Point', coordinates: [0, 0] };
  let nestedProperty = 'leaf';
  for (let i = 0; i < 70; i++) {
    nestedGeometry = { type: 'GeometryCollection', geometries: [nestedGeometry] };
    nestedProperty = { group: nestedProperty };
  }
  rejects(prepareMap(feature('depth', nestedGeometry), { source }), 'GEOMETRY_DEPTH');
  rejects(prepareMap(feature('property', null, { payload: nestedProperty }), { source }), 'PROPERTY_BUDGET');
});

test('source recommendations validate optional projection, pixel field and geographic limits', () => {
  const main = { name: 'Miller' };
  const inset = { id: 'detail', geoBounds: polygon(rect(0, 0, 4, 4)), field: polygon(rect(2, 3, 68, 40)) };
  const metadata = { projection: main, center: [2, 2], insets: [inset] };
  const view = (override = {}, insetOverride = {}) => ({
    ...metadata, insets: [{ ...inset, ...insetOverride }], ...override,
  });
  const map = (recommendation, options = {}) => prepareMap({
    ...basic, 'hc-recommended-mapview': recommendation,
  }, { source, ...options });
  const read = (recommendation, options) => getMapSourceView(unwrap(map(recommendation, options)));
  for (const [data, code] of [
    [view({ projection: { ...main, rotation: [] } }), 'INVALID_ROTATION'],
    [view({ projection: { ...main, parallels: [] } }), 'INVALID_PARALLELS'],
    [view({ center: [1] }), 'INVALID_SOURCE_VIEW_POSITION'],
    [view({ center: [181, 0] }), 'COORDINATE_RANGE'],
    [view({ center: [0, -91] }), 'COORDINATE_RANGE'],
    [view({ insets: [inset, inset] }), 'DUPLICATE_INSET_ID'],
    [view({}, { id: 'main' }), 'DUPLICATE_INSET_ID'],
    [view({}, { relativeTo: 'mapBoundingBox' }), 'UNSUPPORTED_SOURCE_INSET_REFERENCE'],
    [view({}, { units: 'viewBox' }), 'INVALID_INSET_UNITS'],
    [view({}, { field: { type: 'LineString', coordinates: [] } }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { field: polygon([[1, 1], [2, 1]]) }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { field: polygon(rect(0, 0, 50, 50), rect(1, 1, 2, 2)) }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { field: polygon(rect(-1, 0, 100, 100)) }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { field: polygon(rect(0, 0, 101, 100)) }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { field: polygon([[0, 0], [1, 1], [2, 2], [0, 0]]) }), 'INVALID_SOURCE_INSET_FIELD'],
    [view({}, { borderWidth: 17 }), 'INVALID_INSET_OPTION'],
  ]) rejects(read(data), code);
  rejects(read(view(), { coordinateSpace: 'planar' }), 'SOURCE_VIEW_REQUIRES_GEOGRAPHIC_MAP');
  rejects(getMapSourceView({}), 'UNPREPARED_MAP', 'map');
  const pixelView = unwrap(read(view({ fitToGeometry: true, padding: 4, maxZoom: 2, zoom: 1 }, {
    units: 'pixels', projection: { rotation: [1] }, borderColor: '#112233', borderWidth: 2, borderPath: [], padding: 3,
  })));
  const [detail] = pixelView.insets;
  assert.equal(detail.projection.name, pixelView.projection.name);
  assert.deepEqual(detail.viewport, { units: 'pixels', x: 2, y: 3, width: 68, height: 40 });
  assert.equal(detail.borderColor, '#112233');
  assert.equal(detail.borderWidth, 2);
  assert.equal(pixelView.warnings.length, 6);
});

test('a persisted bubble description checks actual sizing options and derives omitted domains', () => {
  const layer = unwrap(preparePointLayer([{
    id: 'zero', coordinate: [0, 0], value: 0,
  }, { id: 'live', coordinate: [2, 1], value: 5 }], { id: 'bubbles', type: 'bubble' }));
  for (const [patch, code, path] of [
    [{ id: '' }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.id'],
    [{ name: 5 }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.name'],
    [{ opacity: 4 }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.opacity'],
    [{ sizeByAbsoluteValue: 'false' }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeByAbsoluteValue'],
    [{ sizeBy: 'volume' }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale'],
    [{ negativePolicy: 'clip' }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale'],
    [{ sizeDomain: [0] }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeDomain'],
    [{ sizeDomain: [0, -1] }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeDomain'],
    [{ sizeDomain: [-1, 0] }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeDomain'],
    [{ sizeValueDomain: [0] }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeValueDomain'],
    [{ sizeValueDomain: [1, 0] }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.sizeValueDomain'],
    [{ symbol: 'map-pin' }, 'INVALID_BUBBLE_LEGEND', 'bubbleScale.symbol'],
    [{ points: [{ ...layer.points[0], value: -8 }] }, 'NEGATIVE_BUBBLE', 'bubbleScale.points[0].value'],
  ]) rejects(describeBubbleScale({ ...layer, ...patch }), code, path);
  const sizing = { ...layer, sizeDomain: undefined, sizeValueDomain: undefined, sizeThreshold: undefined, sizeByAbsoluteValue: undefined };
  assert.deepEqual(unwrap(describeBubbleScale(sizing)).domain, [0, 5]);
  assert.equal(bubbleRadius(sizing, null), 0);
  assert.throws(() => bubbleRadius({
    ...layer, negativePolicy: 'absolute', sizeByAbsoluteValue: true, sizeThreshold: -Number.MAX_VALUE,
  }, Number.MAX_VALUE), /too far from its sizing threshold/);
});

test('text layout rejects malformed geometry and applies rich text budgets without losing labels', () => {
  const candidate = { id: 'name', text: 'North', anchor: { x: 60, y: 60 } };
  const viewport = { width: 120, height: 120 };
  for (const [options, path] of [
    [{ width: 0 }, 'options'], [{ height: 0 }, 'options'], [{ width: 10_001 }, 'options'],
    [{ height: 10_001 }, 'options'], [{ measureText: 'pixels' }, 'options.measureText'],
    [{ allowOverlap: 'true' }, 'options.allowOverlap'], [{ allowOutside: 'true' }, 'options.allowOutside'],
    [{ clip: { type: 'ellipse', bounds: { left: 0, top: 0, right: 0, bottom: 20 } } }, 'options.clip'],
    [{ clip: { type: 'ellipse', bounds: { left: 0, top: 0, right: 20, bottom: -20 } } }, 'options.clip'],
    [{ clip: { type: 'polygon', points: [{ x: 0, y: 0 }] } }, 'options.clip'],
    [{ clip: { type: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: Infinity, y: 1 }] } }, 'options.clip'],
  ]) {
    const result = layoutLabels([candidate], { ...viewport, ...options });
    assert.equal(result.status, 'invalid');
    assert.equal(result.diagnostic.path, path);
  }
  for (const [value, path] of [
    [{ richText: { lines: [] } }, 'richText'],
    [{ richText: { lines: Array.from({ length: 33 }, () => ({ runs: [] })) } }, 'richText'],
    [{ richText: { lines: Array.from({ length: 2 }, () => ({ runs: Array.from({ length: 33 }, () => ({ text: 'x' })) })) } }, 'richText'],
    [{ richText: { lines: [{ runs: [{ text: 'x'.repeat(2049) }] }] } }, 'text'],
    [{ text: ('x\n').repeat(34) }, 'text'],
  ]) {
    const result = layoutLabels([{ ...candidate, ...value }], viewport);
    assert.equal(result.status, 'invalid');
    assert.equal(result.diagnostic.path, 'candidates[0].' + path);
  }
  const layout = unwrap(layoutLabels([{ ...candidate, text: '  ' }, { ...candidate, id: 'south', align: 'right' }], viewport));
  assert.deepEqual(layout.labels.map(label => label.id), ['south']);
  const overLimit = layoutLabels(Array.from({ length: 100_001 }, () => candidate), viewport);
  assert.equal(overLimit.diagnostic.path, 'candidates');
});

test('heatmaps and tables enforce workload boundaries before allocating their output', () => {
  const grid = [{ id: 'start', coordinate: [0, 0], value: 0 }, { id: 'end', coordinate: [30, 30], value: 8 }];
  for (const [rows, options, code] of [
    [grid, { maxSourceCells: 2.5 }, 'INVALID_HEATMAP_BUDGET'],
    [grid, { maxBufferBytes: 1024 }, 'HEATMAP_BUFFER_BUDGET'],
    [[{ ...grid[0], coordinate: [0] }], {}, 'INVALID_HEATMAP_COORDINATE'],
    [Array.from({ length: 256 }, (_, i) => ({ id: String(i), coordinate: [i / 1000, 0], value: 2 })),
      { maxBufferBytes: 1024, irregular: 'nearest' }, 'HEATMAP_BUFFER_BUDGET'],
  ]) rejects(prepareHeatmapGrid(rows, { colSize: 1, rowSize: 1, ...options }), code);
  rejects(parseCsv('id,value\n01,1', { skipEmptyLines: 'true' }), 'INVALID_CSV_OPTION', 'skipEmptyLines');
  rejects(parseCsv('id,value\n01,\u0000'), 'INVALID_CSV_CHARACTER');
  const map = unwrap(prepareMap(basic, { source }));
  rejects(readMapCsv(map, 'id,value\n01,1', { decimalPoint: ';' }), 'INVALID_DECIMAL_POINT', 'decimalPoint');
  rejects(readMapCsv(map, 'id,id\n01,1'), 'CSV_COLUMN_NAMES');
  rejects(readMapTextTable(map, { columns: ['id', 'value'], rows: [['01']] }), 'TABLE_ROW_WIDTH', 'table.rows[0]');
  rejects(readMapTextTable(map, { columns: ['id', 'value'], rows: [['01', 1]] }), 'INVALID_TABLE_CELL', 'table.rows[0][1]');
  rejects(readMapTextTable(map, { columns: ['id', 'value'], rows: [['01', '1']] }, { idColumn: false }), 'UNKNOWN_CSV_COLUMN', 'columns.id');
  rejects(readMapTextTable(map, {
    columns: Array.from({ length: 4000 }, (_, i) => String(i)), rows: Array.from({ length: 4001 }, () => []),
  }), 'TABLE_CELL_LIMIT', 'table.rows');
  rejects(readMapTextTable(map, { columns: ['id', 'value'], rows: [['01', 'a'.repeat(64_000_001)]] }),
    'TABLE_CHARACTER_LIMIT', 'table.rows[0][1]');
});

test('area layers preserve prepared map ownership and reject invalid color data', () => {
  const map = unwrap(prepareMap(basic, { source }));
  rejects(prepareAreaLayer({ ...map }, { id: 'area' }), 'UNPREPARED_MAP', 'data');
  rejects(prepareAreaLayer(map, { id: 'area', data: [{ featureId: '01', value: 4 }, { featureId: '01', value: 8 }] }),
    'DUPLICATE_DATA_ID', 'options.data');
  rejects(prepareAreaLayer(map, { id: 'area', style: { opacity: -0.1 } }), 'INVALID_AREA_OPTION', 'style.opacity');
  rejects(prepareGeoHeatmapLayer([{ id: 'cell', coordinate: [0, 0], value: 2 }], {
    id: 'grid', source, colSize: -1, rowSize: 2,
  }), 'INVALID_AREA_OPTION');
});
