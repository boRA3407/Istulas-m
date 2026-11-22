---
name: Stop-ordered route geometry
description: Limits and profile choices when drawing IETT bus paths on a road map
---

The IETT GTFS snapshot does not include official line shapes. For regular buses, use ordered GTFS stop coordinates as mandatory waypoints when reconstructing approximate road lines. Draw Metrobus as straight segments through its ordered GTFS stops; do not road-route it.

**Why:** Road routing made Metrobus paths look broken, and the user chose stop-to-stop lines because Metrobus does not need to align with the road.

**How to apply:** Cache OSM geometry by ordered stop sequence for regular buses only. For Metrobus, render `path` stop coordinates directly, keep stop markers at those same coordinates, and label the straight-line representation.
