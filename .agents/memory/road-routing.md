---
name: Stop-ordered route geometry
description: Limits and profile choices when drawing IETT bus paths on a road map
---

Use ordered GTFS stop coordinates as mandatory waypoints when reconstructing bus route lines; the IETT GTFS snapshot does not include official line shapes, so the result is an approximation, not an official route trace. Do not change the existing road-line rendering for Metrobus when adding stop markers or updating other routes.

**Why:** The public car-routing profile produced large detours for Metrobus stops on its dedicated corridor; the foot-network profile followed the same stop sequence with a much shorter path. The user also explicitly asked to keep Metrobus road-line rendering unchanged.

**How to apply:** Cache route geometry by the ordered stop sequence, use car routing for regular buses and foot routing for Metrobus, preserve the Metrobus line while adding separate stop markers, and explicitly label the approximation and any stop-to-stop fallback.
