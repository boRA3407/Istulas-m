---
name: İETT GTFS data source quirks
description: Why the API uses an offline GTFS snapshot, and data-format pitfalls found while building it
---
- The schedule portal/source is geo-blocked in this environment, so the API reads prebuilt gzip JSON from a GitHub mirror zip (luna-cant-code/istanbul-gtfs). Do not use the jbb.ghsq.de mirror: its stop_times is truncated.
- The IETT live-position SOAP endpoint `api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx` is reachable here. `GetHatOtoKonum_json` returns line-specific vehicle coordinates; its WSDL declares an auth header, but the tested operation succeeded without credentials. Check endpoint-specific availability rather than assuming all İBB APIs are blocked.
- Live map markers must match IETT's `yon` destination to the selected journey leg's GTFS `headsign`; matching only the line and road section also admits buses traveling the opposite way.
- Only the first and last stop of each trip have times; intermediate times are interpolated and flagged `estimated`.
- `route_long_name` is double-encoded; some bytes appear as C1 control chars (e.g. U+009E) instead of the cp1252 glyph, so repair must map U+0080–U+009F to their own byte.
- stop_times references 2 stop_ids missing from stops.txt (about 480 trips lose a timed stop and are skipped).
- Orval emits colliding `<Op>Params` names (zod path params vs TS query types) for operations with both; resolved by explicit re-export in lib/api-zod/src/index.ts.

**Why:** the schedule source and live vehicle service have different availability and authentication behavior; the user also requires direction-correct markers.
**How to apply:** use a mirror for schedule refreshes, test the line-specific SOAP operation directly for live positions, compare `yon` with `headsign`, check for stale timestamps, and verify names contain no Ã/Ä/Å.
