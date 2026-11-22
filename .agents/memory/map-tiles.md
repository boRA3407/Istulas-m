---
name: Map tile provider for iett-rota
description: Which free raster tile URLs work without an API key for the Leaflet map
---
- CARTO `basemaps.cartocdn.com/rastertiles/voyager` returns HTTP 200 but draws an "API KEY REQUIRED" watermark over every tile, so it looks broken in screenshots.
- `https://tile.openstreetmap.org/{z}/{x}/{y}.png` works without a key; keep the OpenStreetMap attribution.

**Why:** the design subagent picked CARTO by default and the broken tiles were only noticed in a screenshot.
**How to apply:** when a map artifact is built here, check the tile URL in a screenshot before presenting.
