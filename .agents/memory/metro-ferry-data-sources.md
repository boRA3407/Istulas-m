---
name: Metro and ferry data sources
description: Where metro, Marmaray, and ferry timetables come from and what can be treated as exact
---
- Metro İstanbul mobile API `https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile` is reachable from the sandbox (unlike the İBB open-data portal). The V3 GetTimeTable call takes `{boardingStationId, directionId, dateTime}`; an "Index was out of range" error means the station/direction is not served, not a failure. `V2/GetDirections` returns 500. Some adjacent metro stations, notably on short funicular routes, can have identical published times; journey calculations must mark any repaired non-increasing ride time as estimated.
- The public İBB metro GTFS is stale and geo-blocked; do not present it as current.
- Şehir Hatları timetables are only readable through webFetch (curl gets Cloudflare 403). Parsed markdown lives in `scripts/data/sehir-hatlari-2026-kis/`; `build-ferry` needs no network.
- Overpass works only on overpass-api.de (other mirrors fail); Nominatim works with a User-Agent. Used for pier/station coordinates. Public Nominatim must not power keystroke autocomplete; only query it after an explicit user action, throttle to at most 1 request/second, and cache results.
- Marmaray station/first-second-last timetable data is transcribed from https://marmaray.istanbul/marmaray-saatleri/ at the user's direction. The page is not a TCDD site; it says it derives intermediate service times from TCDD first/last times and 8/15-minute intervals, with four 30-minute Friday/Saturday night extras. Keep inferred stop times and segment travel durations labeled as estimates, not live or official data. It also states that Pendik departures toward Halkalı after 20:50 terminate at Zeytinburnu.
- İDO, Turyol, and Dentur remain out of scope because no usable schedule source was provided.
- Published ferry lists for Kadıköy/Üsküdar–Karaköy–Eminönü (lines 163/164) give only the Anatolian→Eminönü direction; the return direction is absent from the source and disclosed in the API notes.
- M11 first/last station times came from the user's tariff images; the user confirmed a 15-minute headway. The images omit day type and effective date, so generated departures and travel times must remain marked as estimates.

**Why:** these sources have different trust levels: the Marmaray page is a user-selected third-party summary, while M11 has user-supplied tariff images and a confirmed headway; neither establishes live arrivals or an independently verified complete official timetable.
**How to apply:** when refreshing metro/ferry data, start from these endpoints/files and check `GET /api/meta`. Keep Marmaray/M11 estimates labeled, verify date and service-day assumptions before claiming official accuracy, and preserve the Pendik evening short-turn. Keep Nominatim lookup explicit, throttled, cached, and identified by a User-Agent.
