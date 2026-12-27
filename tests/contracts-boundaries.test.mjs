import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createProjection,
  describeBubbleScale,
  fitMapBounds,
  getAreaFeature,
  getBaseMapFeature,
  getClusterBounds,
  getMapFeature,
  getMapPoint,
  getMapRoute,
  hitTestArea,
  hitTestMap,
  hitTestPoint,
  hitTestRoute,
  hitTestTile,
  mapInsetAt,
  pixelToSourceCoordinate,
  planMap,
  prepareAreaLayer,
  prepareContourLayers,
  prepareMap,
  preparePointLayer,
  prepareRouteLayer,
  prepareSonificationComposition,
  prepareSonificationTimeline,
  prepareTileLayer,
  registerProjection,
  sourceCoordinateToPixel,
  withInsetCamera,
  withMapCamera,
  zoomCamera,
} from '../dist/index.js';

const source = {
  title: 'Fixture de límites', version: '1', url: 'local:',
  attribution: 'Geometría de prueba', license: 'Test',
};
const ring = [[0, 0], [6, 0], [6, 4], [0, 4], [0, 0]];
const typed = result => {
  assert.equal(result.status, 'ok', JSON.stringify(result.diagnostic));
  return result.value;
};
const map = typed(prepareMap({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', id: 'local', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }],
}, { source }));
const size = { width: 480, height: 320 };
const plan = options => planMap(map, { ...size, ...options });
const point = { id: 'a', coordinate: [0, 0], value: 2 };
const line = { id: 'route', coordinates: [[0, 0], [6, 4]], value: 5 };
const tile = { id: 'tile', x: 0, y: 0, value: 1 };
const viewport = { x: 0, y: 0, width: 25, height: 25 };
const inset = { id: 'side', featureIds: ['local'], viewport };
const gBounds = { west: 0, east: 8, south: -1, north: 5 };
const polygon = { type: 'Polygon', coordinates: [ring] };
const grid = { x: [0, 1], y: [0, 1], values: [0, 1, 0, 1] };

function expectInvalid(invoke, code, path) {
  const result = invoke();
  assert.equal(result.status, 'invalid', JSON.stringify(result));
  assert.equal(result.diagnostic.code, code);
  if (path) assert.equal(result.diagnostic.path, path);
}

function rejectedCases(group, cases, invoke) {
  for (const [label, detail, code, path] of cases) {
    test(group + ' · ' + label, () => expectInvalid(() => invoke(detail), code, path));
  }
}

rejectedCases('Map planner limits', [
  ['undersized width', { width: 63 }, 'INVALID_SIZE', 'options'],
  ['oversized width', { width: 10_001 }, 'INVALID_SIZE', 'options'],
  ['undersized height', { height: 63 }, 'INVALID_SIZE', 'options'],
  ['oversized height', { height: 10_001 }, 'INVALID_SIZE', 'options'],
  ['negative padding', { padding: -1 }, 'INVALID_PADDING', 'options.padding'],
  ['padding outside the available plot', { padding: 107 }, 'INVALID_PADDING', 'options.padding'],
  ['missing zoom maximum', { zoomLimits: [0.5] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['nonnumeric zoom minimum', { zoomLimits: ['0.5', 2] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['nonnumeric zoom maximum', { zoomLimits: [0.5, '2'] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['nonfinite zoom minimum', { zoomLimits: [NaN, 2] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['nonfinite zoom maximum', { zoomLimits: [0.5, Infinity] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['zoom below numerical limit', { zoomLimits: [1e-7, 2] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['reversed zoom limits', { zoomLimits: [2, 1] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['zoom above numerical limit', { zoomLimits: [1, 1_000_001] }, 'INVALID_ZOOM_LIMITS', 'zoomLimits'],
  ['no width in view bounds', { viewBounds: { left: 1, right: 1, top: 0, bottom: 3 } }, 'INVALID_BOUNDS', 'viewBounds'],
  ['no height in view bounds', { viewBounds: { left: 0, right: 3, top: 1, bottom: 1 } }, 'INVALID_BOUNDS', 'viewBounds'],
], plan);

rejectedCases('Inset specification', [
  ['reserved ID', [{ ...inset, id: 'main' }], 'DUPLICATE_INSET_ID', 'inset.id'],
  ['duplicate ID', [inset, inset], 'DUPLICATE_INSET_ID', 'inset.id'],
  ['empty feature selector', [{ ...inset, featureIds: [] }], 'INVALID_INSET_IDS', 'inset.featureIds'],
  ['duplicate feature selection', [{ ...inset, featureIds: ['local', 'local'] }], 'INVALID_INSET_IDS', 'inset.featureIds'],
  ['missing selector', [{ ...inset, featureIds: undefined }], 'INSET_SELECTOR_REQUIRED', 'inset'],
  ...[
    ['west below WGS84', { west: -181 }], ['west above WGS84', { west: 181 }],
    ['east below WGS84', { east: -181 }], ['east above WGS84', { east: 181 }],
    ['no geographic width', { east: 0 }], ['south below WGS84', { south: -91 }],
    ['north above WGS84', { north: 91 }], ['reversed latitudes', { south: 6 }],
  ].map(([label, patch]) => [
    label, [{ ...inset, geoBounds: { ...gBounds, ...patch } }], 'INVALID_GEOGRAPHIC_BOUNDS', 'inset.geoBounds',
  ]),
  ...[
    ['negative X', { x: -1 }], ['negative Y', { y: -1 }], ['zero width', { width: 0 }],
    ['zero height', { height: 0 }], ['right overflow', { x: 85 }], ['bottom overflow', { y: 85 }],
    ['excessive aspect ratio', { x: 0, y: 0, width: 480, height: 1, units: 'pixels' }],
  ].map(([label, patch]) => [
    label, [{ ...inset, viewport: { ...viewport, ...patch } }], 'INVALID_INSET_VIEWPORT', 'inset.viewport',
  ]),
  ['unknown viewport units', [{ ...inset, viewport: { ...viewport, units: 'em' } }], 'INVALID_INSET_UNITS', 'inset.viewport.units'],
  ['unknown field units', [{ ...inset, fieldUnits: 'rem' }], 'INVALID_INSET_UNITS', 'inset.fieldUnits'],
  ['unknown shape', [{ ...inset, shape: 'triangle' }], 'INVALID_INSET_SHAPE', 'inset.shape'],
  ['two field corners', [{ ...inset, field: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }], 'INVALID_INSET_FIELD', 'inset.field'],
  ['collinear field', [{ ...inset, field: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }] }], 'INVALID_INSET_FIELD', 'inset.field'],
  ...[{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: 101, y: 0 }, { x: 0, y: 101 }].map(p => [
    'field coordinate outside its viewport at ' + p.x + ',' + p.y,
    [{ ...inset, field: [{ x: 10, y: 10 }, { x: 20, y: 10 }, p] }], 'INVALID_INSET_FIELD', 'inset.field',
  ]),
  ['selector of another geometry type', [{ ...inset, geoPolygon: { ...polygon, type: 'LineString' } }], 'INVALID_INSET_GEO_POLYGON', 'inset.geoPolygon'],
  ['selector without exterior', [{ ...inset, geoPolygon: { type: 'Polygon', coordinates: [] } }], 'INVALID_INSET_GEO_POLYGON', 'inset.geoPolygon'],
  ['selector with open exterior', [{ ...inset, geoPolygon: { ...polygon, coordinates: [ring.slice(0, 4)] } }], 'INVALID_INSET_GEO_POLYGON', 'inset.geoPolygon.coordinates[0]'],
], insets => plan({ insets }));

test('an inset combines three selectors with exact pixel field bounds', () => {
  const prepared = typed(plan({ insets: [{
    ...inset, name: 'Ampliación', geoBounds: gBounds, geoPolygon: polygon,
    viewport: { x: 220, y: 110, width: 110, height: 80, units: 'pixels' },
    fieldUnits: 'pixels', field: [{ x: 0, y: 0 }, { x: 110, y: 0 }, { x: 110, y: 80 }, { x: 0, y: 80 }],
    projection: 'equirectangular', viewBounds: { left: 0, right: 0.5, top: -0.5, bottom: 0 },
  }] }));
  assert.equal(prepared.insets[0].id, 'side');
  assert.equal(prepared.insets[0].name, 'Ampliación');
  assert.equal(prepared.insets[0].shape, 'polygon');
  assert.deepEqual(prepared.insets[0].bounds, { left: 220, top: 110, right: 330, bottom: 190 });
  assert.equal(prepared.insets[0].frame.baseFeatures[0].id, 'local');
  assert.equal(typed(withMapCamera(prepared, { zoom: 2, panX: 0, panY: 0 })).insets[0], prepared.insets[0]);
});

test('spatial queries separate invalid coordinates, empty bounds and unknown view identity', () => {
  const pointLayer = typed(preparePointLayer([point], { id: 'points' }));
  const areaLayer = typed(prepareAreaLayer(map, { id: 'areas', data: [{ featureId: 'local', value: 5 }] }));
  const routeLayer = typed(prepareRouteLayer([line], { id: 'paths' }));
  const tileLayer = typed(prepareTileLayer([tile], { id: 'tiles', source }));
  const prepared = typed(plan({ pointLayers: [pointLayer], areaLayers: [areaLayer], routeLayers: [routeLayer], tileLayers: [tileLayer], insets: [inset] }));
  const unchanged = getMapFeature(prepared, 'local');
  assert.equal(getMapFeature(prepared, 'local'), unchanged);
  assert.ok(unchanged.bounds);
  assert.equal(getBaseMapFeature(prepared, 'local', 'side').id, 'local');

  const side = sourceCoordinateToPixel(prepared, [3, 2], 'side');
  assert.equal(mapInsetAt(prepared, side.x, side.y).id, 'side');
  assert.equal(hitTestMap(prepared, side.x, side.y).viewId, 'side');
  assert.equal(hitTestArea(prepared, side.x, side.y, 'areas').viewId, 'side');
  assert.equal(hitTestArea(prepared, side.x, side.y, 'not-a-layer'), undefined);
  assert.equal(hitTestPoint(prepared, side.x, side.y, 0, 'not-a-layer'), undefined);
  assert.equal(hitTestRoute(prepared, side.x, side.y, 0, 'not-a-layer'), undefined);
  assert.equal(hitTestTile(prepared, side.x, side.y), undefined);
  assert.equal(getAreaFeature(prepared, 'areas', 'local', 'side').viewId, 'side');
  assert.equal(getAreaFeature(prepared, 'areas', 'missing', 'side'), undefined);
  assert.equal(getAreaFeature(prepared, 'areas', 'missing', 'main'), undefined);
  assert.equal(getAreaFeature(prepared, 'areas', 'missing'), undefined);
  assert.equal(getMapPoint(prepared, 'points', 'a', 'unknown'), undefined);
  assert.equal(getMapRoute(prepared, 'paths', 'route', 'unknown'), undefined);
  assert.equal(getMapFeature(prepared, 'local', 'unknown'), undefined);
  assert.equal(getClusterBounds(prepared, 'points', 'missing', 'side'), undefined);
  assert.equal(pixelToSourceCoordinate(prepared, side.x, side.y, 'unknown'), undefined);
  assert.throws(() => sourceCoordinateToPixel(prepared, [3, 2], 'unknown'), /Inset does not exist/);

  const hits = [
    (x, y, t) => hitTestMap(prepared, x, y, t),
    (x, y, t) => hitTestPoint(prepared, x, y, t),
    (x, y, t) => hitTestRoute(prepared, x, y, t),
    (x, y, t) => hitTestArea(prepared, x, y, 'areas', t),
  ];
  for (const hit of hits) {
    for (const args of [[NaN, 1, 2], [1, Infinity, 2], [1, 1, Infinity], [1, 1, -1]]) {
      assert.equal(hit(...args), undefined);
    }
  }
  for (const [x, y] of [[NaN, 0], [0, Infinity]]) {
    assert.equal(mapInsetAt(prepared, x, y), undefined);
    assert.equal(pixelToSourceCoordinate(prepared, x, y), undefined);
  }
  assert.equal(getMapFeature(prepared, 'local'), unchanged);
});

test('camera limits keep prior layout and reject unowned frames, invalid fits and impossible zoom anchors', () => {
  const prepared = typed(plan({ insets: [{ ...inset, padding: 4, zoomLimits: [0.75, 8] }] }));
  const bounds = { left: 40, top: 55, right: 70, bottom: 85 };
  assert.equal(typed(fitMapBounds(prepared, bounds, { maxZoom: 2 })).zoom, 2);
  expectInvalid(() => fitMapBounds(prepared, bounds, { space: 'percentage' }), 'INVALID_BOUNDS_SPACE', 'options.space');
  for (const padding of [-1, 160]) {
    expectInvalid(() => fitMapBounds(prepared, bounds, { padding }), 'INVALID_PADDING', 'options.padding');
  }
  for (const maxZoom of [0.1, 65]) {
    expectInvalid(() => fitMapBounds(prepared, bounds, { maxZoom }), 'INVALID_ZOOM', 'options.maxZoom');
  }
  expectInvalid(() => withMapCamera({ ...prepared }, prepared.camera), 'UNOWNED_FRAME', 'frame');
  expectInvalid(() => withInsetCamera({ ...prepared }, 'side', prepared.camera), 'UNOWNED_FRAME', 'frame');
  assert.equal(getBaseMapFeature({ ...prepared }, 'local', 'side'), undefined);
  expectInvalid(() => withInsetCamera(prepared, 'side', { zoom: 10, panX: 0, panY: 0 }), 'INVALID_ZOOM', 'camera.zoom');
  for (const [factor, anchor] of [[NaN, { x: 0, y: 0 }], [0, { x: 0, y: 0 }], [2, { x: Infinity, y: 0 }], [2, { x: 0, y: Infinity }]]) {
    assert.throws(() => zoomCamera(prepared, factor, anchor), /Invalid zoom intent/);
  }
  assert.throws(() => zoomCamera(prepared, 10, { x: Number.MAX_VALUE, y: 0 }), /representable pan/);
  assert.equal(prepared.insets[0].frame.camera.zoom, 1);
});

rejectedCases('Point and bubble layer options', [
  ['nonboolean fitting participation', { affectsMapView: 'true' }, 'INVALID_POINT_OPTION', 'affectsMapView'],
  ['wrong layer kind', { type: 'tile' }, 'INVALID_LAYER_TYPE', 'options.type'],
  ['unknown color projection', { colorKey: 'height' }, 'INVALID_COLOR_KEY', 'colorKey'],
  ['unknown negative policy', { negativePolicy: 'clip' }, 'INVALID_NEGATIVE_POLICY', 'negativePolicy'],
  ['nonboolean sizing policy', { sizeByAbsoluteValue: 'true' }, 'INVALID_POINT_OPTION', 'sizeByAbsoluteValue'],
  ['negative size domain', { type: 'bubble', sizeDomain: [-1, 2] }, 'INVALID_SIZE_DOMAIN', 'options.sizeDomain'],
  ['reversed size domain', { type: 'bubble', sizeDomain: [2, 1] }, 'INVALID_SIZE_DOMAIN', 'options.sizeDomain'],
  ['percent radius for a point', { maxRadius: '5%' }, 'INVALID_RADIUS', 'minRadius'],
  ['reversed percent radii', { type: 'bubble', minRadius: '20%', maxRadius: '10%' }, 'INVALID_RADIUS', 'maxRadius'],
  ['nonboolean clustering', { cluster: { enabled: 'yes' } }, 'INVALID_CLUSTER', 'cluster.enabled'],
  ['nonboolean overlap', { cluster: { allowOverlap: 'no' } }, 'INVALID_CLUSTER_OVERLAP', 'cluster.allowOverlap'],
  ['unknown spatial aggregation', { cluster: { algorithm: 'radius' } }, 'INVALID_CLUSTER_ALGORITHM', 'cluster.algorithm'],
  ['missing custom handler', { cluster: { algorithm: 'custom' } }, 'INVALID_CLUSTER_ALGORITHM', 'cluster.customAlgorithm'],
  ['unused custom handler', { cluster: { algorithm: 'grid', customAlgorithm: () => [] } }, 'INVALID_CLUSTER_ALGORITHM', 'cluster.customAlgorithm'],
  ['reversed cluster zone', { cluster: { zones: [{ from: 3, to: 1 }] } }, 'INVALID_CLUSTER_ZONE', 'cluster.zone'],
  ['unknown size mode', { type: 'bubble', sizeBy: 'diameter' }, 'INVALID_SIZE_BY', 'sizeBy'],
], options => preparePointLayer([point], { id: 'points', ...options }));

rejectedCases('Route layer options', [
  ['nonboolean fitting participation', { affectsMapView: 'true' }, 'INVALID_ROUTE_OPTION', 'affectsMapView'],
  ['wrong kind', { type: 'scatter' }, 'INVALID_LAYER_TYPE', 'options.type'],
  ['unknown color measure', { colorKey: 'wind' }, 'INVALID_COLOR_KEY', 'colorKey'],
  ['negative start of flow value domain', { type: 'flow', valueDomain: [-1, 1] }, 'INVALID_DOMAIN', 'valueDomain'],
  ['reversed flow value domain', { type: 'flow', valueDomain: [2, 1] }, 'INVALID_DOMAIN', 'valueDomain'],
  ['reversed flow widths', { type: 'flow', minWidth: 10, maxWidth: 2 }, 'INVALID_WIDTH', 'maxWidth'],
  ['nonboolean arrow', { type: 'flow', arrow: 'yes' }, 'INVALID_ARROW', 'arrow'],
  ['unknown marker end', { type: 'flow', markerEnd: 'diamond' }, 'INVALID_END_MARKER', 'markerEnd'],
], options => prepareRouteLayer([line], { id: 'routes', ...options }));

test('route IDs are unique and invalid routes cannot replace a valid prepared layer', () => {
  const accepted = typed(prepareRouteLayer([line], { id: 'route' }));
  expectInvalid(() => prepareRouteLayer([line, line], { id: 'route' }), 'DUPLICATE_ROUTE_ID', 'routes');
  expectInvalid(() => prepareRouteLayer([line], { id: 'route', type: 'flow', minWidth: 4, maxWidth: 3 }), 'INVALID_WIDTH', 'maxWidth');
  assert.deepEqual(typed(plan({ routeLayers: [accepted] })).routeLayers[0].routes.map(r => r.id), ['route']);
});

rejectedCases('Tile layer constraints', [
  ['unknown orientation', { orientation: 'vertical' }, 'INVALID_ORIENTATION', 'orientation'],
  ['gap below minimum', { gap: -1 }, 'INVALID_TILE_OPTION', 'options'],
  ['padding below minimum', { padding: -1 }, 'INVALID_TILE_OPTION', 'options'],
  ['nonboolean interaction with missing values', { nullInteraction: 'yes' }, 'INVALID_TILE_NULL_INTERACTION', 'options.nullInteraction'],
], options => prepareTileLayer([tile], { id: 'tiles', source, ...options }));

test('tile IDs and positions each have a separate uniqueness check', () => {
  expectInvalid(() => prepareTileLayer([tile, { ...tile, x: 1 }], { id: 'tiles', source }), 'DUPLICATE_TILE_ID', 'tiles[1].id');
  expectInvalid(() => prepareTileLayer([tile, { ...tile, id: 'other' }], { id: 'tiles', source }), 'DUPLICATE_TILE_POSITION', 'tiles[1]');
});

rejectedCases('Contour interval and level choices', [
  ['no explicit levels', { levels: [] }, 'INVALID_CONTOUR_LEVELS', 'options.levels'],
  ['reversed explicit levels', { levels: [1, 0] }, 'INVALID_CONTOUR_LEVELS', 'options.levels'],
  ['interval plus explicit levels', { levels: [0.5], interval: 1 }, 'INVALID_CONTOUR_LEVELS', 'options'],
  ['offset plus explicit levels', { levels: [0.5], offset: 1 }, 'INVALID_CONTOUR_LEVELS', 'options'],
  ['zero interval', { interval: 0 }, 'INVALID_CONTOUR_INTERVAL', 'options.interval'],
  ['negative interval', { interval: -0.5 }, 'INVALID_CONTOUR_INTERVAL', 'options.interval'],
  ['interval would create too many levels', { interval: 0.005 }, 'CONTOUR_LEVEL_LIMIT', 'options.interval'],
  ['invalid grid space', { coordinateSpace: 'mercator' }, 'INVALID_CONTOUR_SPACE', 'options.coordinateSpace'],
  ['explicit field creation is boolean', { prepareField: 1 }, 'INVALID_CONTOUR_FIELD_OPTIONS', 'options.prepareField'],
], options => prepareContourLayers(grid, { id: 'altitude', source, ...options }));

test('contour offsets preserve the exact requested interval and do not round source values', () => {
  const contour = typed(prepareContourLayers(grid, { id: 'altitude', source, interval: 0.5, offset: 0.25 }));
  assert.deepEqual(contour.lines.routes.map(route => route.value), [0.25, 0.75]);
  assert.deepEqual(grid.values, [0, 1, 0, 1]);
});

test('user projection overloads validate dimension, scheme and implementation metadata', () => {
  const invalid = [
    [{ name: 'mercator', rotation: [0, 1] }, /requires longitude, latitude and roll/],
    [{ name: 'mercator', rotation: [0, 91, 0] }, /latitude must be in/],
    [{ name: 'lambertConformalConic', parallels: [40] }, /Two standard parallels/],
    [{ name: 'lambertConformalConic', parallels: [10, 90] }, /parallel.*inside|inside the poles/i],
    [{ name: 'mercator', latitudeLimit: 0 }, /between 1 and 90/],
    [{ name: 'mercator', latitudeLimit: 91 }, /between 1 and 90/],
    [{ name: 'planar', rotation: [0, 0, 1] }, /Latitude and roll rotation/],
    [{ name: 'not-installed' }, /not registered/],
  ];
  for (const [options, message] of invalid) assert.throws(() => createProjection(options), message);
  for (const [name, definition, message] of [
    ['missing-definition', null, /must return a definition/],
    ['unsupported-space', { clip: 'none', coordinateSpace: 'world' }, /coordinate space/],
    ['wrong-bounds', { clip: 'none', bounds: { left: 0, top: 0, right: -1, bottom: 1 } }, /finite and ordered/],
    ['missing-globe-vector', { clip: 'hemisphere' }, /clipping metadata/],
    ['invalid-planar-clip', { clip: 'antimeridian', coordinateSpace: 'planar' }, /geographic clipping/],
  ]) {
    const unregister = registerProjection(name, () => definition && ({
      forward: coord => coord, inverse: point => point, ...definition,
    }));
    try {
      assert.throws(() => createProjection(name), message);
    } finally {
      unregister();
    }
  }
  const model = createProjection({ name: 'mercator', latitudeLimit: 80, rotation: [15, 0, 0] });
  assert.equal(model.visible([0, 81]), false);
  assert.equal(model.visible([0, 79]), true);
  assert.equal(model.inverse([Infinity, 0]), undefined);
  assert.throws(() => model.forward([0, NaN]), /finite geographic degrees/);
});

test('headline bubble reference rejects invalid ticks without changing its source scale', () => {
  const layer = typed(preparePointLayer([point, { ...point, id: 'b', value: 6 }], {
    id: 'bubbles', type: 'bubble', minRadius: 2, maxRadius: 8,
  }));
  const ticks = typed(describeBubbleScale(layer, { tickValues: [2, 6] })).ticks;
  assert.deepEqual(ticks.map(t => [t.value, t.radius]), [[2, 2], [6, 8]]);
  for (const count of [0, 11, 1.5]) {
    expectInvalid(() => describeBubbleScale(layer, { tickCount: count }), 'INVALID_BUBBLE_TICK_COUNT', 'bubbleLegend.tickCount');
  }
  for (const [values, index] of [[[2, 2], 1], [[1], 0], [[7], 0]]) {
    expectInvalid(() => describeBubbleScale(layer, { tickValues: values }), 'INVALID_BUBBLE_TICK_VALUE', 'bubbleLegend.tickValues[' + index + ']');
  }
  assert.deepEqual(typed(describeBubbleScale(layer, { tickValues: [2, 6] })).ticks, ticks);
});

test('sonification composition validates actual timeline domains and source identities', () => {
  const timeline = typed(prepareSonificationTimeline([{ id: 'a', value: 5 }, { id: 'rest', value: null }], { missing: 'rest' }));
  const tracks = [{ id: 'a', timeline, waveform: 'triangle' }, { id: 'b', timeline, tone: false }];
  const composition = typed(prepareSonificationComposition(tracks, { order: 'simultaneous' }));
  assert.deepEqual(composition.tracks.map(track => [track.id, track.offsetMs, track.gain]), [['a', 0, 1], ['b', 0, 0]]);
  const bad = [
    [{ domain: [1] }, 'INVALID_SONIFICATION_TRACK', 'timeline.domain'],
    [{ domain: [2, 1] }, 'INVALID_SONIFICATION_TRACK', 'timeline.domain'],
    [{ sourceCount: -1 }, 'INVALID_SONIFICATION_COMPOSITION_OPTION', 'timeline.sourceCount'],
    [{ omittedCount: -1 }, 'INVALID_SONIFICATION_TRACK', 'timeline'],
    [{ sampled: 'no' }, 'INVALID_SONIFICATION_TRACK', 'timeline'],
    [{ events: [timeline.events[0], { ...timeline.events[1], id: 'a' }] }, 'INVALID_SONIFICATION_TRACK', 'timeline.events[1]'],
    [{ events: [timeline.events[0], { ...timeline.events[1], sourceIndex: 0 }] }, 'INVALID_SONIFICATION_TRACK', 'timeline.events[1]'],
    [{ events: [timeline.events[0], { ...timeline.events[1], frequency: 440 }] }, 'INVALID_SONIFICATION_TRACK', 'timeline.events[1].frequency'],
  ];
  for (const [patch, code, path] of bad) {
    expectInvalid(() => prepareSonificationComposition([
      { ...tracks[0], timeline: { ...timeline, ...patch } }, tracks[1],
    ]), code, 'sonification.tracks[0].' + path);
  }
});
