# Neural Maps Core

Prepare geographic data once, then reuse it to project features, calculate a camera layout or find the region under a pixel. Core runs in Node.js and the browser without a DOM or runtime dependencies.

[Showcase](https://maps.neuralui.org) · [English guide](https://maps.neuralui.org/docs/proyecciones?lang=en&integration=javascript) · [Guía en español](https://maps.neuralui.org/docs/proyecciones?lang=es&integration=javascript) · [API reference](https://maps.neuralui.org/docs/api?lang=en&integration=javascript)

## Installation

```sh
npm install @neural-maps/core
```

## Find the district at a coordinate

Save this as `districts.mjs` and run `node districts.mjs`. The two fictional districts share a border at longitude 1°. The lookup should print `West`.

```js
import { prepareMap, planMap, lonLatToPixel, hitTestMap } from '@neural-maps/core';

const regions = {
  type: 'FeatureCollection',
  features: ['West', 'East'].map((name, i) => ({
    type: 'Feature',
    id: name,
    properties: { name },
    geometry: {
      type: 'Polygon',
      coordinates: [[[i, 0], [i + 1, 0], [i + 1, 1], [i, 1], [i, 0]]]
    }
  }))
};

const prepared = prepareMap(regions, {
  source: {
    title: 'Two districts', version: '1', url: 'local:',
    license: 'MIT', attribution: 'Neural Maps example'
  }
});
if (prepared.status !== 'ok') throw new Error(prepared.diagnostic.message);

const plan = planMap(prepared.value, {
  width: 640, height: 360, projection: 'equalEarth'
});
if (plan.status !== 'ok') throw new Error(plan.diagnostic.message);

const point = lonLatToPixel(plan.value, [0.5, 0.5]);
if (point) console.log(hitTestMap(plan.value, point.x, point.y)?.id);
```

## Working with real data

- Use GeoJSON or TopoJSON with stable feature IDs. For TopoJSON, specify the object to read with `objectName`. Set `idProperty` when IDs live in feature properties.
- Supply coordinates as **[longitude, latitude]** in degrees for geographic projections. Use planar coordinates for floor plans and seating charts.
- Keep the prepared geometry when the viewport changes. Call `planMap` again with the new dimensions and use the new frame for picking.

Core can prepare and project geometry during server rendering. For SVG output and browser events, use a rendering package.

## Source and license

[GitHub repository](https://github.com/PedroMorenoTrujillo/neural-maps-core) · [Issue tracker](https://github.com/PedroMorenoTrujillo/neural-maps-core/issues).

MIT © Pedro Moreno Trujillo. See the included `LICENSE` file. Third-party maps and datasets retain their own licenses and attribution requirements.
