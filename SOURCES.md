# Geographic data

Core uses consumer-provided geometry. Geographic boundaries, identity fields and attribution come from the chosen dataset. Core cannot determine whether a boundary is current or complete.

The test suite reads the unmodified Natural Earth country files from the world-atlas development dependency at 110m, 50m and 10m. The catalog regression also checks historical Spain ADM1 and ADM2 metadata. The Spanish data files are not bundled.

See [third-party notices](THIRD_PARTY_NOTICES.md) and the [catalog metadata](tests/fixtures/verified-map-catalog.json) for provenance, licenses and hashes.

Map providers may require attribution. For example, if using OpenStreetMap, credit [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and follow the applicable tile usage policy.
