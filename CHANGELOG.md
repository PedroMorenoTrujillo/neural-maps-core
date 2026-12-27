# Changelog

## 1.0.1

Coordinated Neural Maps Core/Web patch release. Core behavior, public API and runtime dependency contract are unchanged.

## 1.0.0

Prepare GeoJSON and TopoJSON, project features, plan map frames and pick regions without a DOM or runtime dependencies.

## 0.0.2 — local development checkpoint

Independent geographic engine with GeoJSON/TopoJSON preparation, immutable identities, six geographic projections, camera/insets, own clipping/picking, indexed points/bubbles/clusters, areas, cells, tiles, flows and XYZ planning. No D3 or third-party geographic runtime.

Added shared color/size descriptors, anchored overlays, immutable point patches, tabular input, bounded sonification scores/MIDI and documented raster-provider adapters. Explicit planar coordinate space keeps custom plans separate from terrestrial coordinates.

Added optional `transformMapTable` for bounded source ranges and transposition, with complete original-table retention and compact source-cell provenance. Header names come from actual source cells; numerical coercion, date parsing and multi-series mapping remain explicit separate concerns.

Tests and local package verification accompany these modules.
