---
name: Metro and ferry data sources
description: Where metro and ferry timetables come from, what is reachable from the sandbox, and what was deliberately left out
---
- Metro İstanbul mobile API `https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile` is reachable from the sandbox (unlike the İBB open-data portal). The V3 GetTimeTable call takes `{boardingStationId, directionId, dateTime}`; an "Index was out of range" error means the station/direction is not served, not a failure. `V2/GetDirections` returns 500. Some adjacent metro stations, notably on short funicular routes, can have identical published times; journey calculations must mark any repaired non-increasing ride time as estimated.
- The public İBB metro GTFS is stale and geo-blocked; do not present it as current.
- Şehir Hatları timetables are only readable through webFetch (curl gets Cloudflare 403). Parsed markdown lives in `scripts/data/sehir-hatlari-2026-kis/`; `build-ferry` needs no network.
- Overpass works only on overpass-api.de (other mirrors fail); Nominatim works with a User-Agent. Used for pier/station coordinates. Public Nominatim must not power keystroke autocomplete; only query it after an explicit user action, throttle to at most 1 request/second, and cache results.
- Out of scope because no current reachable data: Marmaray, İDO, Turyol, Dentur.
- Published ferry lists for Kadıköy/Üsküdar–Karaköy–Eminönü (lines 163/164) give only the Anatolian→Eminönü direction; the return direction is absent from the source and disclosed in the API notes.
- M11 first/last station times came from the user's tariff images; the user confirmed a 15-minute headway. The images omit day type and effective date, so generated departures and travel times must remain marked as estimates.

**Why:** these took many failed attempts to discover; the data cannot be regenerated without knowing them, provider policies constrain place search, and the M11 source does not establish a precise official timetable.
**How to apply:** when refreshing metro/ferry data (new season tariff), start from these endpoints/files instead of re-researching; re-run `build-metro` / `build-ferry`, check `GET /api/meta`, and verify short-route timing. For M11, derive departures from first/last hours and the user-confirmed 15-minute headway, keep estimates labeled, and verify day type/effective date before presenting them as official. Keep Nominatim lookup explicit, throttled, cached, and identified by a User-Agent.
