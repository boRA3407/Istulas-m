---
name: İETT GTFS data source quirks
description: Why the API uses an offline GTFS snapshot, and data-format pitfalls found while building it
---
- data.ibb.gov.tr / api.ibb.gov.tr are geo-blocked outside Türkiye; the API reads a prebuilt gzip JSON built by the `build-gtfs` script from a GitHub mirror zip (luna-cant-code/istanbul-gtfs). Do not use the jbb.ghsq.de mirror: its stop_times is truncated.
- Only the first and last stop of each trip have times; intermediate times are interpolated and flagged `estimated`.
- `route_long_name` is double-encoded; some bytes appear as C1 control chars (e.g. U+009E) instead of the cp1252 glyph, so repair must map U+0080–U+009F to their own byte.
- stop_times references 2 stop_ids missing from stops.txt (about 480 trips lose a timed stop and are skipped).
- Orval emits colliding `<Op>Params` names (zod path params vs TS query types) for operations with both; resolved by explicit re-export in lib/api-zod/src/index.ts.

**Why:** the sandbox cannot reach İBB, and these quirks cost several debugging rounds.
**How to apply:** when refreshing the dataset, re-run `build-gtfs` with a new zip and check that no names contain Ã/Ä/Å.
