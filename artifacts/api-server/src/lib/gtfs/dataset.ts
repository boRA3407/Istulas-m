import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { foldTr, haversineMeters, normalizeLineCode } from "./text";

export interface Stop {
  index: number;
  id: string;
  /** İETT durak kodu; garaj/park gibi yolcu almayan duraklarda boş. */
  code: string | null;
  name: string;
  direction: string | null;
  latitude: number;
  longitude: number;
  folded: string;
}

export interface Trip {
  id: string;
  service: string;
  /** [durak sırası, saniye, durak sırası, saniye, …] — yalnızca çizelgede saati olan duraklar. */
  tp: Int32Array;
}

export interface Route {
  id: string;
  line: string;
  name: string;
  headsign: string | null;
  direction: number | null;
  stops: Stop[];
  /** Güzergâh boyunca birikimli mesafe (metre). */
  cumulative: Float64Array;
  trips: Trip[];
  byService: Map<string, Trip[]>;
}

export interface Occurrence {
  route: Route;
  pos: number;
}

export interface Service {
  id: string;
  name: string;
  /** Pazartesi…pazar için 0/1 */
  days: number[];
  start: string;
  end: string;
}

export interface Dataset {
  sourceName: string;
  sourceUrl: string;
  snapshotDate: string;
  validFrom: string;
  validTo: string;
  services: Service[];
  /** Kodu olan, adına göre sıralı duraklar. */
  stops: Stop[];
  stopsByCode: Map<string, Stop>;
  occurrences: Map<number, Occurrence[]>;
  routes: Route[];
  linesByCode: Map<string, Route[]>;
  lineCodes: string[];
  tripCount: number;
}

interface RawDataset {
  meta: {
    sourceName: string;
    sourceUrl: string;
    snapshotDate: string;
    validFrom: string;
    validTo: string;
  };
  services: Record<string, { name: string; days: number[]; start: string; end: string }>;
  stops: Array<[string, string, string, string | null, number, number]>;
  routes: Array<{
    id: string;
    line: string;
    name: string;
    headsign: string | null;
    dir: number | null;
    stops: number[];
    trips: { id: string[]; svc: string[]; tp: number[][] };
  }>;
}

const DATA_FILE = path.resolve(__dirname, "../data/iett-gtfs.json.gz");

let cached: Dataset | null = null;

export function loadDataset(): Dataset {
  if (cached) return cached;

  let raw: RawDataset;
  try {
    raw = JSON.parse(gunzipSync(readFileSync(DATA_FILE)).toString("utf8")) as RawDataset;
  } catch (err) {
    throw new Error(
      `GTFS veri dosyası okunamadı (${DATA_FILE}). Oluşturmak için: pnpm --filter @workspace/scripts run build-gtfs`,
      { cause: err },
    );
  }

  const allStops: Stop[] = raw.stops.map(([id, code, name, direction, latitude, longitude], index) => ({
    index,
    id,
    code: code || null,
    name,
    direction,
    latitude,
    longitude,
    folded: foldTr(name),
  }));

  const collator = new Intl.Collator("tr");
  const coded = allStops
    .filter((s) => s.code !== null)
    .sort((a, b) => collator.compare(a.name, b.name) || a.code!.localeCompare(b.code!, "en", { numeric: true }));
  const stopsByCode = new Map(coded.map((s) => [s.code!, s]));

  const occurrences = new Map<number, Occurrence[]>();
  const linesByCode = new Map<string, Route[]>();
  let tripCount = 0;

  const routes: Route[] = raw.routes.map((r) => {
    const stops = r.stops.map((i) => allStops[i]!);
    const cumulative = new Float64Array(stops.length);
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1]!;
      const b = stops[i]!;
      cumulative[i] = cumulative[i - 1]! + haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude);
    }

    const trips: Trip[] = r.trips.id.map((id, i) => ({
      id,
      service: r.trips.svc[i]!,
      tp: Int32Array.from(r.trips.tp[i]!),
    }));
    tripCount += trips.length;

    const byService = new Map<string, Trip[]>();
    for (const trip of trips) {
      const list = byService.get(trip.service);
      if (list) list.push(trip);
      else byService.set(trip.service, [trip]);
    }

    const route: Route = {
      id: r.id,
      line: normalizeLineCode(r.line),
      name: r.name,
      headsign: r.headsign,
      direction: r.dir,
      stops,
      cumulative,
      trips,
      byService,
    };

    stops.forEach((stop, pos) => {
      const list = occurrences.get(stop.index);
      if (list) list.push({ route, pos });
      else occurrences.set(stop.index, [{ route, pos }]);
    });

    const lineRoutes = linesByCode.get(route.line);
    if (lineRoutes) lineRoutes.push(route);
    else linesByCode.set(route.line, [route]);

    return route;
  });

  const lineCodes = [...linesByCode.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  const services: Service[] = Object.entries(raw.services).map(([id, s]) => ({ id, ...s }));

  cached = {
    sourceName: raw.meta.sourceName,
    sourceUrl: raw.meta.sourceUrl,
    snapshotDate: raw.meta.snapshotDate,
    validFrom: raw.meta.validFrom,
    validTo: raw.meta.validTo,
    services,
    stops: coded,
    stopsByCode,
    occurrences,
    routes,
    linesByCode,
    lineCodes,
    tripCount,
  };
  return cached;
}

/**
 * Bir seferin `pos`. durağındaki saati (gün başından saniye).
 * Çizelgede saati olan duraklar birebir döner; aradakiler duraklar arası mesafeye göre hesaplanır.
 */
export function timeAt(route: Route, trip: Trip, pos: number): { seconds: number; estimated: boolean } {
  const tp = trip.tp;
  const n = tp.length / 2;
  for (let i = 0; i < n; i++) {
    const p = tp[2 * i]!;
    const s = tp[2 * i + 1]!;
    if (p === pos) return { seconds: s, estimated: false };
    if (p > pos) {
      if (i === 0) return { seconds: s, estimated: true };
      const p0 = tp[2 * (i - 1)]!;
      const s0 = tp[2 * (i - 1) + 1]!;
      const span = route.cumulative[p]! - route.cumulative[p0]!;
      const ratio = span > 0 ? (route.cumulative[pos]! - route.cumulative[p0]!) / span : (pos - p0) / (p - p0);
      return { seconds: s0 + (s - s0) * ratio, estimated: true };
    }
  }
  return { seconds: tp[2 * (n - 1) + 1]!, estimated: true };
}
