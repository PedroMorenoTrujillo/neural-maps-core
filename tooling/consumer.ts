import { hitTestMap, lonLatToPixel, planMap, prepareMap, type PreparedMap } from '@neural-maps/core';

const result = prepareMap({
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    id: 'district',
    properties: { name: 'District' },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] }
  }]
}, { source: { title: 'District', version: '1', url: 'local:', license: 'MIT', attribution: 'Synthetic' } });

if (result.status !== 'ok') throw new Error(result.diagnostic.message);
const data: PreparedMap = result.value;

const plan = planMap(data, { width: 640, height: 320, projection: 'equalEarth' });
if (plan.status !== 'ok') throw new Error(plan.diagnostic.message);
const center = lonLatToPixel(plan.value, [0.5, 0.5]);
if (!center || hitTestMap(plan.value, center.x, center.y)?.id !== 'district') {
  throw new Error('Expected the center to select the district');
}
