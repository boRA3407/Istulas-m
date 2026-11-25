import { loadDataset, timeAt, type Dataset, type Occurrence, type Route, type Stop } from "./dataset";
import { foldTr, haversineMeters, normalizeLineCode } from "./text";
import { addDays, dowOf, formatHm, formatIso, midnightMs, partsAt, isValidDate } from "./time";

export type DayType = "weekday" | "saturday" | "sunday";

const naturalSort = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function dayTypeOfDow(dow: number): DayType {
  if (dow === 0) return "sunday";
  if (dow === 6) return "saturday";
  return "weekday";
}

/** Verilen takvim gününde geçerli servis kimlikleri (haftanın günü + tarih aralığı). */
export function servicesForDate(ds: Dataset, date: string): string[] {
  const dayIndex = (dowOf(date) + 6) % 7;
  const compact = date.replaceAll("-", "");
  return ds.services
    .filter((s) => s.days[dayIndex] === 1 && s.start <= compact && compact <= s.end)
    .map((s) => s.id);
}

function servicesForDayType(ds: Dataset, day: DayType): string[] {
  const dow = day === "sunday" ? 0 : day === "saturday" ? 6 : 3;
  const dayIndex = (dow + 6) % 7;
  return ds.services.filter((s) => s.days[dayIndex] === 1).map((s) => s.id);
}

const formatCompact = (d: string) => `${d.slice(6, 8)}.${d.slice(4, 6)}.${d.slice(0, 4)}`;

export function coverageNotice(ds: Dataset): string {
  return `Çizelge verisi ${formatCompact(ds.validFrom)} – ${formatCompact(ds.validTo)} tarihlerini kapsıyor.`;
}

// ------------------------------------------------------------------ gün seçimi

export interface DaySelection {
  dayType: DayType | null;
  serviceDate: string | null;
  serviceIds: string[];
  notice: string | null;
}

export function resolveDay(
  query: { day?: DayType | undefined; date?: string | undefined },
  nowMs: number,
): { ok: true; selection: DaySelection } | { ok: false; error: string } {
  const ds = loadDataset();
  if (query.day && query.date) {
    return { ok: false, error: "`day` ve `date` birlikte verilemez; birini seçin." };
  }
  if (query.day) {
    const serviceIds = servicesForDayType(ds, query.day);
    return {
      ok: true,
      selection: {
        dayType: query.day,
        serviceDate: null,
        serviceIds,
        notice: serviceIds.length ? null : "Bu gün tipi için çizelge bulunamadı.",
      },
    };
  }
  const date = query.date ?? partsAt(nowMs).date;
  if (!isValidDate(date)) {
    return { ok: false, error: "`date` geçerli bir tarih olmalı (YYYY-MM-DD)." };
  }
  const serviceIds = servicesForDate(ds, date);
  return {
    ok: true,
    selection: {
      dayType: dayTypeOfDow(dowOf(date)),
      serviceDate: date,
      serviceIds,
      notice: serviceIds.length ? null : `Bu tarih için çizelge yok. ${coverageNotice(ds)}`,
    },
  };
}

// ----------------------------------------------------------------- dönüştürücüler

export function toStop(stop: Stop, distanceMeters: number | null = null) {
  return {
    code: stop.code!,
    name: stop.name,
    direction: stop.direction,
    latitude: stop.latitude,
    longitude: stop.longitude,
    mode: stop.mode,
    distanceMeters,
  };
}

// ----------------------------------------------------------------------- duraklar

const isoDate = (compact: string) => `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;

export function datasetInfo(nowMs: number) {
  const ds = loadDataset();
  const iett = ds.sources.find((s) => s.modes.includes("bus"));
  return {
    sources: ds.sources.map((s) => ({
      name: s.name,
      url: s.url,
      snapshotDate: s.snapshotDate,
      validFrom: isoDate(s.validFrom),
      validTo: isoDate(s.validTo),
      modes: s.modes,
      stopCount: s.stopCount,
      lineCount: s.lineCount,
      tripCount: s.tripCount,
    })),
    validFrom: isoDate(ds.validFrom),
    validTo: isoDate(ds.validTo),
    timezone: "Europe/Istanbul",
    serverTime: formatIso(nowMs),
    stopCount: ds.stops.length,
    lineCount: ds.lineCodes.length,
    tripCount: ds.tripCount,
    notes: [
      "Saatler planlanan çizelge saatleridir; canlı araç konumu veya gecikme bilgisi içermez.",
      "Kapsam: İETT otobüs ve metrobüs, Metro İstanbul (metro, tramvay, füniküler, teleferik), Marmaray ve Şehir Hatları vapurları. İDO, Turyol ve Dentur yoktur.",
      "İETT verisinde her seferin yalnızca ilk ve son durağı için saat vardır. Aradaki duraklarda saat, duraklar arası mesafeye göre hesaplanır ve estimated: true ile işaretlenir.",
      "Resmi tatil günleri için ayrı çizelge yoktur; bayram ve tatillerde gerçek sefer saatleri farklı olabilir.",
      ...(iett ? [`İETT verisi, resmi İBB Açık Veri Portalı dosyalarının ${iett.snapshotDate} tarihli kopyasıdır.`] : []),
      ...ds.sources.flatMap((s) => s.notes),
    ],
  };
}

export interface StopSearch {
  q?: string | undefined;
  lat?: number | undefined;
  lon?: number | undefined;
  radius?: number | undefined;
  limit: number;
  offset: number;
}

export function searchStops(params: StopSearch) {
  const ds = loadDataset();
  const query = params.q?.trim() ?? "";
  const folded = foldTr(query);
  const hasPoint = params.lat !== undefined && params.lon !== undefined;

  interface Hit {
    stop: Stop;
    rank: number;
    distance: number | null;
  }
  const hits: Hit[] = [];

  for (const stop of ds.stops) {
    let rank = 0;
    if (folded) {
      if (stop.code === query) rank = 0;
      else if (stop.code!.startsWith(query)) rank = 1;
      else if (stop.folded.startsWith(folded)) rank = 2;
      else if (stop.folded.includes(` ${folded}`)) rank = 3;
      else if (stop.folded.includes(folded)) rank = 4;
      else continue;
    }
    let distance: number | null = null;
    if (hasPoint) {
      distance = haversineMeters(params.lat!, params.lon!, stop.latitude, stop.longitude);
      if (params.radius !== undefined && distance > params.radius) continue;
    }
    hits.push({ stop, rank, distance });
  }

  if (hasPoint) hits.sort((a, b) => a.distance! - b.distance! || a.rank - b.rank);
  else if (folded) {
    // Array.sort kararlı: aynı derecede ve türde ada göre sıralı kalır. Aynı adı taşıyan çok sayıda otobüs durağı
    // metro istasyonlarını ve iskeleleri sonuçların dışına itmesin diye raylı/deniz duraklar önce gelir.
    const weight = (stop: Stop) => (stop.mode === "bus" ? 1 : 0);
    hits.sort((a, b) => a.rank - b.rank || weight(a.stop) - weight(b.stop));
  }

  return {
    total: hits.length,
    limit: params.limit,
    offset: params.offset,
    items: hits
      .slice(params.offset, params.offset + params.limit)
      .map((h) => toStop(h.stop, h.distance === null ? null : Math.round(h.distance))),
  };
}

export function findStop(code: string): Stop | undefined {
  return loadDataset().stopsByCode.get(code.trim());
}

function routeLabel(route: Route) {
  return {
    lineCode: route.line,
    mode: route.mode,
    routeName: route.name,
    headsign: route.headsign,
    direction: route.direction,
  };
}

export function stopDetail(stop: Stop) {
  const ds = loadDataset();
  const seen = new Set<string>();
  const lines: ReturnType<typeof routeLabel>[] = [];
  for (const { route, pos } of ds.occurrences.get(stop.index) ?? []) {
    if (pos === route.stops.length - 1) continue; // son durak: bu hat için yolcu almaz
    const label = routeLabel(route);
    const key = `${label.lineCode}|${label.routeName}|${label.headsign}|${label.direction}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(label);
  }
  lines.sort((a, b) => naturalSort(a.lineCode, b.lineCode) || naturalSort(a.routeName, b.routeName));
  const { distanceMeters: _distance, ...rest } = toStop(stop);
  return { ...rest, lines };
}

interface Entry {
  route: Route;
  tripId: string;
  seconds: number;
  estimated: boolean;
}

/** Durağın verilen servislerdeki tüm kalkışları (dakikaya yuvarlanmış saniye). */
function collectEntries(stop: Stop, serviceIds: string[], line: string | undefined): Entry[] {
  const ds = loadDataset();
  const wanted = line ? normalizeLineCode(line) : null;
  const out: Entry[] = [];
  const occurrences: Occurrence[] = ds.occurrences.get(stop.index) ?? [];
  for (const { route, pos } of occurrences) {
    if (pos === route.stops.length - 1) continue; // son durak: kalkış yok
    if (wanted && route.line !== wanted) continue;
    for (const serviceId of serviceIds) {
      for (const trip of route.byService.get(serviceId) ?? []) {
        const { seconds, estimated } = timeAt(route, trip, pos);
        out.push({ route, tripId: trip.id, seconds: Math.round(seconds / 60) * 60, estimated });
      }
    }
  }
  return out;
}

const compareEntries = (a: Entry, b: Entry) =>
  a.seconds - b.seconds || naturalSort(a.route.line, b.route.line) || naturalSort(a.tripId, b.tripId);

export function stopDepartures(stop: Stop, atMs: number, limit: number, line: string | undefined) {
  const ds = loadDataset();
  const atMinute = Math.floor(atMs / 60000) * 60000;
  const today = partsAt(atMs).date;

  interface Upcoming {
    entry: Entry;
    absMs: number;
  }
  const upcoming: Upcoming[] = [];
  let anyService = false;

  // Dün gecesinin gece yarısından sonraki seferleri ve yarının seferleri de dahil.
  for (const offset of [-1, 0, 1]) {
    const date = addDays(today, offset);
    const serviceIds = servicesForDate(ds, date);
    if (serviceIds.length === 0) continue;
    anyService = true;
    const base = midnightMs(date);
    for (const entry of collectEntries(stop, serviceIds, line)) {
      const absMs = base + entry.seconds * 1000;
      if (absMs >= atMinute) upcoming.push({ entry, absMs });
    }
  }

  upcoming.sort((a, b) => a.absMs - b.absMs || compareEntries(a.entry, b.entry));

  let notice: string | null = null;
  if (!anyService) notice = `Bu tarih için çizelge yok. ${coverageNotice(ds)}`;
  else if (upcoming.length === 0) {
    notice = line
      ? "Bu durakta belirtilen hat için yaklaşan planlanan kalkış bulunamadı."
      : "Bu duraktan yaklaşan planlanan kalkış bulunamadı.";
  }

  return {
    stop: toStop(stop),
    requestedAt: formatIso(atMs),
    notice,
    departures: upcoming.slice(0, limit).map(({ entry, absMs }) => ({
      ...routeLabel(entry.route),
      time: formatHm(entry.seconds),
      dateTime: formatIso(absMs),
      minutesUntil: Math.round((absMs - atMinute) / 60000),
      estimated: entry.estimated,
      tripId: entry.tripId,
    })),
  };
}

export function stopSchedule(stop: Stop, selection: DaySelection, line: string | undefined) {
  const entries = collectEntries(stop, selection.serviceIds, line).sort(compareEntries);
  return {
    stop: toStop(stop),
    dayType: selection.dayType,
    serviceDate: selection.serviceDate,
    notice:
      selection.notice ??
      (entries.length === 0 ? "Bu duraktan seçilen gün için planlanan kalkış bulunamadı." : null),
    total: entries.length,
    departures: entries.map((e) => ({
      ...routeLabel(e.route),
      time: formatHm(e.seconds),
      afterMidnight: e.seconds >= 86400,
      estimated: e.estimated,
      tripId: e.tripId,
    })),
  };
}

// ------------------------------------------------------------------------ hatlar

export function searchLines(params: { q?: string | undefined; limit: number; offset: number }) {
  const ds = loadDataset();
  const query = params.q?.trim() ?? "";
  const code = normalizeLineCode(query);
  const folded = foldTr(query);

  let codes = ds.lineCodes;
  if (query) {
    const ranked: Array<{ code: string; rank: number }> = [];
    for (const lineCode of ds.lineCodes) {
      let rank: number;
      if (lineCode === code) rank = 0;
      else if (lineCode.startsWith(code)) rank = 1;
      else if ((ds.linesByCode.get(lineCode) ?? []).some((r) => foldTr(r.name).includes(folded))) rank = 2;
      else continue;
      ranked.push({ code: lineCode, rank });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    codes = ranked.map((r) => r.code);
  }

  return {
    total: codes.length,
    limit: params.limit,
    offset: params.offset,
    items: codes.slice(params.offset, params.offset + params.limit).map((lineCode) => {
      const routes = ds.linesByCode.get(lineCode)!;
      const headsigns = [...new Set(routes.map((r) => r.headsign).filter((h): h is string => !!h))];
      return { code: lineCode, mode: routes[0]!.mode, variantCount: routes.length, headsigns };
    }),
  };
}

export function findLine(code: string): { code: string; routes: Route[] } | undefined {
  const normalized = normalizeLineCode(code);
  const routes = loadDataset().linesByCode.get(normalized);
  return routes ? { code: normalized, routes } : undefined;
}

export function lineDetail(line: { code: string; routes: Route[] }) {
  return {
    code: line.code,
    mode: line.routes[0]!.mode,
    variants: line.routes.map((route) => ({
      variantId: route.id,
      routeName: route.name,
      headsign: route.headsign,
      direction: route.direction,
      stops: route.stops.map((stop, i) => ({
        sequence: i + 1,
        code: stop.code,
        name: stop.name,
        direction: stop.direction,
        latitude: stop.latitude,
        longitude: stop.longitude,
        ...(route.stationTimes?.[i] ?? {}),
      })),
    })),
  };
}

export function lineTimetable(line: { code: string; routes: Route[] }, selection: DaySelection) {
  const variants = line.routes
    .map((route) => {
      const lastPos = route.stops.length - 1;
      const departures = selection.serviceIds
        .flatMap((serviceId) => route.byService.get(serviceId) ?? [])
        // A route can contain station-specific estimated departures for journey planning;
        // the line-wide timetable only lists trips that start at the variant's first stop.
        .filter((trip) => trip.tp[0] === 0)
        .map((trip) => {
          const startAt = timeAt(route, trip, 0);
          const endAt = timeAt(route, trip, lastPos);
          const start = Math.round(startAt.seconds / 60) * 60;
          const end = Math.round(endAt.seconds / 60) * 60;
          return {
            tripId: trip.id,
            start,
            durationMinutes: Math.max(0, Math.round((end - start) / 60)),
            estimated: startAt.estimated || endAt.estimated,
          };
        })
        .sort((a, b) => a.start - b.start || naturalSort(a.tripId, b.tripId))
        .map((t) => ({
          time: formatHm(t.start),
          afterMidnight: t.start >= 86400,
          durationMinutes: t.durationMinutes,
          tripId: t.tripId,
          estimated: t.estimated,
        }));
      const stationTimes = route.stationTimes?.map((times, index) => ({
        sequence: index + 1,
        stopName: route.stops[index]!.name,
        ...times,
      })) ?? [];
      return {
        variantId: route.id,
        routeName: route.name,
        headsign: route.headsign,
        direction: route.direction,
        originStop: route.stops[0]!.name,
        destinationStop: route.stops[lastPos]!.name,
        departures,
        timetableCoverage: route.stationTimes
          ? route.estimatedPositions
            ? "estimated_interval" as const
            : "first_last_only" as const
          : "full" as const,
        stationTimes,
      };
    })
    .filter((v) => v.departures.length > 0 || v.stationTimes.length > 0);

  return {
    code: line.code,
    dayType: selection.dayType,
    serviceDate: selection.serviceDate,
    notice: selection.notice ?? (
      variants.length === 0
        ? "Bu hat için seçilen günde sefer bulunamadı."
        : variants.some((variant) => variant.timetableCoverage === "estimated_interval")
          ? "M11 seferleri kullanıcı tarafından bildirilen 15 dakikalık aralık ve istasyon ilk/son saatlerinden; Marmaray ara seferleri ise marmaray.istanbul sayfasındaki 8/15 dakikalık aralıklardan türetilmiştir. Ara durak saatleri ve seyahat süreleri tahminidir."
        : variants.some((variant) => variant.timetableCoverage === "first_last_only")
          ? "Bu varyant için yalnızca istasyon bazında ilk ve son tren saatleri var; ara sefer sıklığı verilmediği için kalkış saatleri gösterilemiyor."
          : null
    ),
    variants,
  };
}
