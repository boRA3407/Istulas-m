---
name: Stop-ordered route geometry
description: Limits and profile choices when drawing IETT bus paths on a road map
---

The IETT GTFS snapshot does not include official line shapes. For regular buses, use ordered GTFS stop coordinates as mandatory waypoints when reconstructing approximate road lines. Draw Metrobus as straight segments through its ordered GTFS stops; do not road-route it.

**Why:** Road routing made Metrobus paths look broken, and the user chose stop-to-stop lines because Metrobus does not need to align with the road. Straight-line distances can cross barriers such as water and make nearby stops appear walkable when the actual pedestrian path is much longer. The user also wants up to three available itinerary suggestions, not an empty result caused only by precise walking-time adjustments.

**How to apply:** Cache OSM geometry by ordered stop sequence for regular buses only. For Metrobus, render `path` stop coordinates directly, keep stop markers at those same coordinates, and label the straight-line representation. Route each walking leg independently with OSM's pedestrian profile and use its returned distance and geometry. Keep up to three route candidates, sort by total journey duration, and mark walking timing estimated rather than removing every candidate when road-distance correction conflicts with a scheduled transfer. If no route or timetable exists, show “Üzgünüz size uygun rota bulunamadı.” If pedestrian routing fails, mark the walk as estimated and do not draw a straight-line walking path.
