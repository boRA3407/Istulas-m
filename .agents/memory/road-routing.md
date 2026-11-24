---
name: Stop-ordered route geometry
description: Limits and profile choices when drawing IETT bus paths on a road map
---

The IETT GTFS snapshot does not include official line shapes. For regular buses, use ordered GTFS stop coordinates as mandatory waypoints when reconstructing approximate road lines. Draw Metrobus as straight segments through its ordered GTFS stops; do not road-route it.

**Why:** Road routing made Metrobus paths look broken, and the user chose stop-to-stop lines because Metrobus does not need to align with the road. Straight-line distances can cross barriers such as water and make nearby stops appear walkable when the actual pedestrian path is much longer.

**How to apply:** Cache OSM geometry by ordered stop sequence for regular buses only. For Metrobus, render `path` stop coordinates directly, keep stop markers at those same coordinates, and label the straight-line representation. Route each walking leg independently with OSM's pedestrian profile, use its returned distance and geometry, and exclude an itinerary if the actual walk makes its scheduled transfer impossible. If pedestrian routing fails, mark the walk as estimated and do not draw a straight-line walking path.
