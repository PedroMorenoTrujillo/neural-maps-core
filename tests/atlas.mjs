import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

function atlas(scale, sha256) {
  const bytes = readFileSync(new URL(import.meta.resolve('world-atlas/countries-' + scale + '.json')));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256);
  return JSON.parse(bytes);
}

// Resolve only the rings under test from the unmodified development dependency.
export function collapsedRings() {
  const sha256 = '3bc6f1d367a9bcec479841bae0e76092f512838411d0cef124e92eec4db45f79';
  const data = atlas('10m', sha256);
  const indices = [[67,20,0],[91,0,2],[155,36,0],[166,0,0],[183,29,0],
    [186,51,0],[186,78,0],[201,9,0],[235,37,0]];
  const cases = indices.map(([feature, polygon, ring]) => {
    const country = data.objects.countries.geometries[feature];
    const polygons = country.type === 'Polygon' ? [country.arcs] : country.arcs;
    return {sourceFeatureId: country.id, sourceName: country.properties.name, arcReferences: polygons[polygon][ring]};
  });
  const arcs = [...new Set(cases.flatMap(c => c.arcReferences))].map(index => ({index, deltaPositions: data.arcs[index]}));
  return {provenance: {sha256}, transform: data.transform, arcs, cases};
}

export function polarComponent() {
  const sourceSha256 = '04342cdc1e3016bcd7db1630de95684d67b79fe3c8c460321e87aef469502394';
  const data = atlas('50m', sourceSha256);
  const region = data.objects.countries.geometries[239];
  assert.equal(region.properties.name, 'Antarctica');
  assert.deepEqual(region.arcs[2], [[1851],[1852]]);
  const geometry = {type:'Polygon', id:region.id, properties:region.properties, arcs:[[0],[1]]};
  return {
    provenance: {title:'Antarctica', url:'https://github.com/topojson/world-atlas', license:'ISC', sourceSha256},
    type:'Topology', transform:data.transform, arcs:region.arcs[2].map(([i]) => data.arcs[i]),
    objects:{countries:{type:'GeometryCollection', geometries:[geometry]}}
  };
}
