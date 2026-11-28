import { loadDataset, secondsAt, timeAt, type Mode, type Route, type Stop, type Trip } from "./dataset";
import { servicesForDate } from "./queries";
import { haversineMeters } from "./text";
import { addDays, formatHm, formatIso, midnightMs, partsAt } from "./time";

/**
 * Aktarmalı en erken varış hesabı (RAPTOR): tur sayısı kadar tur yapılır, her turda bir araç daha binilir.
 * Duraklar arası aktarma yürüyüşü ve başlangıç/varış noktasından duraklara yürüyüş hesaba katılır.
 */

/** Kuş uçuşu mesafenin sokak yürüyüşüne oranı. */
const WALK_DETOUR = 1.25;
/** Ortalama yaya hızı (m/sn); süreler gerçekçi ETA için dakika yukarı yuvarlanır. */
const WALK_SPEED = 1.2;
/** Başlangıç/varıştan duraklara yürünebilecek mesafe; durak çıkmazsa ikincisine genişler. */
const ACCESS_RADIUS = 600;
const ACCESS_RADIUS_FAR = 1200;
/** Aktarmada araçtan inip yürünebilecek mesafe. */
const TRANSFER_RADIUS = 250;
/** Bilinen istasyon bağlantıları, genel 250 m sınırının dışındaysa da kullanılır. */
const EXPLICIT_INTERCHANGE_LINKS = [
  // M2 ile M6, Levent istasyonunda yaya bağlantısıyla aktarma yapar.
  ["MET-28", "MET-138"],
  // M4 ÜNALAN ile Metrobüsün iki yönündeki UZUNÇAYIR peronları.
  ["MET-4", "900031"],
  ["MET-4", "900032"],
  // M8 BOSTANCI ile Marmaray BOSTANCI; istasyon girişleri 250 m genel sınırının dışında.
  ["MET-161", "MRM-22"],
] as const;
/** Araçtan inip başka araca binmek için en az süre. */
const MIN_TRANSFER_MS = 120_000;
/** Bu süreden sonra varışlar yok sayılır. */
const HORIZON_MS = 8 * 3600_000;
/** Başlangıçla varış bu mesafeden yakınsa yürüyerek gitme seçeneği de verilir (kuş uçuşu, metre). */
const WALK_ONLY_MAX_METERS = 2000;
const INF = Number.POSITIVE_INFINITY;

export const MAX_TRANSFERS_LIMIT = 4;

// ------------------------------------------------------------------ mekânsal dizin

const CELL_DEG = 0.003;
const cellKey = (iy: number, ix: number) => iy * 65536 + ix;

interface SpatialIndex {
  cells: Map<number, Stop[]>;
}

let spatial: SpatialIndex | null = null;
const footpathCache = new Map<number, Array<{ to: Stop; meters: number }>>();

function spatialIndex(): SpatialIndex {
  if (spatial) return spatial;
  const ds = loadDataset();
  const cells = new Map<number, Stop[]>();
  for (const stop of ds.allStops) {
    if (!ds.occurrences.has(stop.index)) continue;
    const key = cellKey(Math.floor(stop.latitude / CELL_DEG), Math.floor(stop.longitude / CELL_DEG));
    const list = cells.get(key);
    if (list) list.push(stop);
    else cells.set(key, [stop]);
  }
  spatial = { cells };
  return spatial;
}

/** Noktanın `radius` metre çevresindeki duraklar (kuş uçuşu mesafe ile). */
function stopsNear(latitude: number, longitude: number, radius: number): Array<{ stop: Stop; meters: number }> {
  const { cells } = spatialIndex();
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.cos((latitude * Math.PI) / 180));
  const out: Array<{ stop: Stop; meters: number }> = [];
  for (let iy = Math.floor((latitude - dLat) / CELL_DEG); iy <= Math.floor((latitude + dLat) / CELL_DEG); iy++) {
    for (let ix = Math.floor((longitude - dLon) / CELL_DEG); ix <= Math.floor((longitude + dLon) / CELL_DEG); ix++) {
      for (const stop of cells.get(cellKey(iy, ix)) ?? []) {
        const meters = haversineMeters(latitude, longitude, stop.latitude, stop.longitude);
        if (meters <= radius) out.push({ stop, meters });
      }
    }
  }
  return out;
}

function footpaths(stop: Stop): Array<{ to: Stop; meters: number }> {
  let list = footpathCache.get(stop.index);
  if (!list) {
    const ds = loadDataset();
    const neighbors = new Map(
      stopsNear(stop.latitude, stop.longitude, TRANSFER_RADIUS)
      .filter((n) => n.stop.index !== stop.index)
      .map((n) => [n.stop.index, { to: n.stop, meters: n.meters }] as const),
    );
    for (const [fromCode, toCode] of EXPLICIT_INTERCHANGE_LINKS) {
      const neighborCode = stop.code === fromCode ? toCode : stop.code === toCode ? fromCode : null;
      if (!neighborCode) continue;
      const neighbor = ds.stopsByCode.get(neighborCode);
      if (!neighbor || neighbor.index === stop.index || !ds.occurrences.has(neighbor.index)) continue;
      const meters = haversineMeters(stop.latitude, stop.longitude, neighbor.latitude, neighbor.longitude);
      const current = neighbors.get(neighbor.index);
      if (!current || meters < current.meters) neighbors.set(neighbor.index, { to: neighbor, meters });
    }
    list = [...neighbors.values()];
    footpathCache.set(stop.index, list);
  }
  return list;
}

/** Yaya yolu mesafesi (metre) → yürüyüş süresi, en az 1 dakika. */
export const walkingMinutes = (streetMeters: number) =>
  Math.max(1, Math.ceil(streetMeters / WALK_SPEED / 60));
const walkMinutes = walkingMinutes;
const walkMs = (straightMeters: number) => walkMinutes(straightMeters * WALK_DETOUR) * 60_000;

// ----------------------------------------------------------------- sefer arama

interface Group {
  trips: Trip[];
  /** Hizmet gününün gece yarısı (ms). */
  base: number;
}

interface FoundTrip {
  trip: Trip;
  base: number;
  depMs: number;
}

const sortedRoutes = new WeakSet<Route>();

/** Seferler ilk duraktaki saate göre sıralı olmalı (ikili arama için); bir kez yapılır. */
function ensureSorted(route: Route): void {
  if (sortedRoutes.has(route)) return;
  sortedRoutes.add(route);
  for (const trips of route.byService.values()) {
    trips.sort((a, b) => secondsAt(route, a, 0) - secondsAt(route, b, 0));
  }
}

/** `pos` durağında `readyMs` anında ya da sonra kalkan en erken sefer. */
function findTrip(route: Route, groups: Group[], pos: number, readyMs: number): FoundTrip | null {
  let best: FoundTrip | null = null;
  for (const group of groups) {
    const target = (readyMs - group.base) / 1000;
    let lo = 0;
    let hi = group.trips.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (secondsAt(route, group.trips[mid]!, pos) < target) lo = mid + 1;
      else hi = mid;
    }
    if (lo < group.trips.length) {
      const trip = group.trips[lo]!;
      const depMs = group.base + secondsAt(route, trip, pos) * 1000;
      if (!best || depMs < best.depMs) best = { trip, base: group.base, depMs };
    }
  }
  return best;
}

// ------------------------------------------------------------------- etiketler

type Pred =
  | { kind: "access"; meters: number }
  | { kind: "transit"; route: Route; trip: Trip; base: number; boardPos: number; alightPos: number }
  | { kind: "walk"; from: number; meters: number };

/** `round` ve öncesindeki en yeni etiket: [etiketin oluştuğu tur, etiket]. */
function labelOf(preds: Array<Map<number, Pred>>, round: number, stop: number): [number, Pred] {
  for (let r = round; r >= 0; r--) {
    const pred = preds[r]!.get(stop);
    if (pred) return [r, pred];
  }
  throw new Error(`Durak ${stop} için etiket bulunamadı`);
}

// ------------------------------------------------------------------- sonuç tipleri

export interface JourneyPlace {
  name: string;
  latitude: number;
  longitude: number;
}

export interface JourneyPoint {
  name: string;
  code: string | null;
  direction: string | null;
  mode: Mode | null;
  latitude: number;
  longitude: number;
}

export interface JourneyCoordinate {
  latitude: number;
  longitude: number;
}

export type GeometryStatus = "routed" | "stops" | "not_applicable";

export interface JourneyLeg {
  type: "walk" | "transit";
  /** İç kullanım: aynı route için farklı seferleri yinelenen alternatif saymamak ve kaçınmak için. */
  routeId: string | null;
  from: JourneyPoint;
  to: JourneyPoint;
  startMs: number;
  endMs: number;
  meters: number | null;
  waitMinutes: number;
  estimated: boolean;
  mode: Mode | null;
  lineCode: string | null;
  headsign: string | null;
  routeName: string | null;
  stopCount: number | null;
  path: JourneyPoint[];
  roadGeometry: JourneyCoordinate[] | null;
  roadGeometryPaths: JourneyCoordinate[][] | null;
  geometryStatus: GeometryStatus;
}

export interface Journey {
  departureMs: number;
  arrivalMs: number;
  transfers: number;
  walkMeters: number;
  legs: JourneyLeg[];
}

function durationAfterFirstBoarding(journey: Journey): number {
  const firstBoardingMs = journey.legs.find((leg) => leg.type === "transit")?.startMs
    ?? journey.departureMs;
  return journey.arrivalMs - firstBoardingMs;
}

export function compareJourneys(a: Journey, b: Journey, preferFewTransfers = false): number {
  const aDuration = durationAfterFirstBoarding(a);
  const bDuration = durationAfterFirstBoarding(b);
  if (preferFewTransfers && a.transfers !== b.transfers) return a.transfers - b.transfers;
  return aDuration - bDuration || a.transfers - b.transfers || a.arrivalMs - b.arrivalMs;
}

const roundMinute = (ms: number) => Math.round(ms / 60_000) * 60_000;

const stopPoint = (stop: Stop): JourneyPoint => ({
  name: stop.name,
  code: stop.code,
  direction: stop.direction,
  mode: stop.mode,
  latitude: stop.latitude,
  longitude: stop.longitude,
});

const placePoint = (place: JourneyPlace): JourneyPoint => ({
  name: place.name,
  code: null,
  direction: null,
  mode: null,
  latitude: place.latitude,
  longitude: place.longitude,
});

// ---------------------------------------------------------------------- arama

export interface JourneyParams {
  maxTransfers: number;
  journeyLimit?: number;
  preferFewTransfers?: boolean;
  includeMetrobus?: boolean;
  includeMetro?: boolean;
  includeBus?: boolean;
  includeMarmaray?: boolean;
}

export interface JourneyResult {
  journeys: Journey[];
  notice: string | null;
  hasMore?: boolean;
}

const MAX_JOURNEY_ALTERNATIVES = 9;
const MAX_ALTERNATIVE_SEARCHES = 36;
const NO_JOURNEY_NOTICE = "Üzgünüz size uygun rota bulunamadı.";

function modeIsEnabled(mode: Mode, params: JourneyParams): boolean {
  if (mode === "bus") return params.includeBus !== false;
  if (mode === "metrobus") return params.includeMetrobus !== false;
  if (mode === "marmaray") return params.includeMarmaray !== false;
  if (mode === "metro" || mode === "tram" || mode === "funicular" || mode === "cablecar") {
    return params.includeMetro !== false;
  }
  return true;
}

function journeySignature(journey: Journey): string {
  const transitLegs = journey.legs.filter((leg) => leg.type === "transit");
  if (transitLegs.length === 0) return "walk-only";
  const stopKey = (point: JourneyPoint) =>
    (point.code ?? point.name).trim().replace(/\s+/g, " ").toLocaleUpperCase("tr-TR");
  const segments: Array<{ mode: string; line: string; from: string; to: string }> = [];

  for (const leg of transitLegs) {
    const mode = leg.mode ?? "";
    const previous = segments[segments.length - 1];
    if (mode === "metrobus" && previous?.mode === "metrobus") {
      // Metrobus route variants share one corridor; don't present a line-code change
      // or a split into two Metrobus legs as a separate itinerary.
      previous.to = stopKey(leg.to);
      continue;
    }
    segments.push({
      mode,
      // GTFS has several public Metrobus service patterns on the same corridor.
      line: mode === "metrobus"
        ? ""
        : leg.lineCode?.trim().toLocaleUpperCase("tr-TR") ?? leg.routeName?.trim().toLocaleUpperCase("tr-TR") ?? "",
      from: stopKey(leg.from),
      to: stopKey(leg.to),
    });
  }

  return segments.map((segment) =>
    [segment.mode, segment.line, segment.from, segment.to].join(":"),
  ).join(">");
}

function enqueueRouteExclusions(
  journeys: Journey[],
  current: Set<string>,
  queue: Set<string>[],
  queuedKeys: Set<string>,
): void {
  for (const journey of journeys) {
    for (const leg of journey.legs) {
      if (leg.type !== "transit" || !leg.routeId || current.has(leg.routeId)) continue;
      const excluded = new Set(current);
      excluded.add(leg.routeId);
      const key = [...excluded].sort().join("|");
      if (queuedKeys.has(key)) continue;
      queuedKeys.add(key);
      queue.push(excluded);
    }
  }
}

/**
 * En fazla dokuz farklı güzergâh sunar. İlk aramada aktarma sayısına göre en iyi planları bulur;
 * gerekiyorsa önceki sonuçlardaki tek bir hat yönünü sırayla dışarıda bırakıp alternatif arar.
 */
export function planJourney(from: JourneyPlace, to: JourneyPlace, atMs: number, params: JourneyParams): JourneyResult {
  const journeyLimit = Math.min(
    MAX_JOURNEY_ALTERNATIVES,
    Math.max(3, Math.floor(params.journeyLimit ?? 3)),
  );
  const searchTarget = Math.min(MAX_JOURNEY_ALTERNATIVES, journeyLimit + 1);
  const first = planJourneyCore(from, to, atMs, params, new Set());
  if (first.journeys.length === 0) return { journeys: [], notice: NO_JOURNEY_NOTICE, hasMore: false };

  const journeys: Journey[] = [];
  const signatures = new Set<string>();
  for (const journey of first.journeys) {
    const signature = journeySignature(journey);
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    journeys.push(journey);
  }
  const queue: Set<string>[] = [];
  const queuedKeys = new Set<string>();
  const triedKeys = new Set<string>();
  enqueueRouteExclusions(first.journeys, new Set(), queue, queuedKeys);

  let attempts = 0;
  while (queue.length > 0 && journeys.length < searchTarget && attempts < MAX_ALTERNATIVE_SEARCHES) {
    const excluded = queue.shift()!;
    const key = [...excluded].sort().join("|");
    if (triedKeys.has(key)) continue;
    triedKeys.add(key);
    attempts++;

    const alternative = planJourneyCore(from, to, atMs, params, excluded);
    for (const journey of alternative.journeys) {
      const signature = journeySignature(journey);
      if (!signatures.has(signature)) {
        signatures.add(signature);
        journeys.push(journey);
      }
    }
    enqueueRouteExclusions(alternative.journeys, excluded, queue, queuedKeys);
  }

  journeys.sort((a, b) => compareJourneys(a, b, params.preferFewTransfers));
  return {
    journeys: journeys.slice(0, journeyLimit),
    notice: null,
    hasMore: journeys.length > journeyLimit,
  };
}

function planJourneyCore(
  from: JourneyPlace,
  to: JourneyPlace,
  atMs: number,
  params: JourneyParams,
  excludedRouteIds: Set<string>,
): JourneyResult {
  const ds = loadDataset();
  const startMs = Math.floor(atMs / 60_000) * 60_000;
  const horizon = startMs + HORIZON_MS;
  const today = partsAt(atMs).date;
  const days = [-1, 0, 1].map((offset) => {
    const date = addDays(today, offset);
    return { base: midnightMs(date), serviceIds: servicesForDate(ds, date) };
  });
  if (days.every((d) => d.serviceIds.length === 0)) {
    return {
      journeys: [],
      notice: "Bu tarih için çizelge yok.",
    };
  }

  // Başlangıç ve varış noktasının yürüme mesafesindeki duraklar.
  let access = stopsNear(from.latitude, from.longitude, ACCESS_RADIUS);
  if (access.length === 0) access = stopsNear(from.latitude, from.longitude, ACCESS_RADIUS_FAR);
  let egress = stopsNear(to.latitude, to.longitude, ACCESS_RADIUS);
  if (egress.length === 0) egress = stopsNear(to.latitude, to.longitude, ACCESS_RADIUS_FAR);

  const journeys: Journey[] = [];

  // Yürüyerek gitmek makul mesafedeyse seçenek olarak eklenir.
  const straight = haversineMeters(from.latitude, from.longitude, to.latitude, to.longitude);
  let walkOnly: Journey | null = null;
  if (straight <= WALK_ONLY_MAX_METERS) {
    const meters = straight * WALK_DETOUR;
    const endMs = startMs + walkMinutes(meters) * 60_000;
    walkOnly = {
      departureMs: startMs,
      arrivalMs: endMs,
      transfers: 0,
      walkMeters: Math.round(meters / 10) * 10,
      legs: [
        {
          type: "walk",
          routeId: null,
          from: placePoint(from),
          to: placePoint(to),
          startMs,
          endMs,
          meters: Math.round(meters / 10) * 10,
          waitMinutes: 0,
          estimated: true,
          mode: null,
          lineCode: null,
          headsign: null,
          routeName: null,
          stopCount: null,
          path: [placePoint(from), placePoint(to)],
          roadGeometry: null,
          roadGeometryPaths: null,
          geometryStatus: "not_applicable",
        },
      ],
    };
  }

  if (access.length === 0 || egress.length === 0) {
    const side = access.length === 0 ? "başlangıç" : "varış";
    if (walkOnly) return { journeys: [walkOnly], notice: null };
    return {
      journeys: [],
      notice: `${side[0]!.toLocaleUpperCase("tr")}${side.slice(1)} noktasının ${ACCESS_RADIUS_FAR / 1000} km çevresinde durak yok.`,
    };
  }

  const stopCount = ds.allStops.length;
  const egressWalk = new Map<number, number>();
  for (const e of egress) egressWalk.set(e.stop.index, walkMs(e.meters));

  const groupsCache = new Map<Route, Group[]>();
  const groupsOf = (route: Route): Group[] => {
    let groups = groupsCache.get(route);
    if (!groups) {
      ensureSorted(route);
      groups = [];
      for (const day of days) {
        for (const serviceId of day.serviceIds) {
          const trips = route.byService.get(serviceId);
          if (trips && trips.length > 0) groups.push({ trips, base: day.base });
        }
      }
      groupsCache.set(route, groups);
    }
    return groups;
  };

  // arr[k]: en çok k araç kullanarak durağa en erken varış; via[k]: etiket bir araçtan mı geliyor (aktarma payı gerekir).
  const arr: Float64Array[] = [];
  const via: Uint8Array[] = [];
  const preds: Array<Map<number, Pred>> = [];
  const best = new Float64Array(stopCount).fill(INF);

  const round0 = new Float64Array(stopCount).fill(INF);
  const predsRound0 = new Map<number, Pred>();
  let marked = new Set<number>();
  for (const a of access) {
    const arrival = startMs + walkMs(a.meters);
    if (arrival < round0[a.stop.index]!) {
      round0[a.stop.index] = arrival;
      best[a.stop.index] = arrival;
      predsRound0.set(a.stop.index, { kind: "access", meters: a.meters * WALK_DETOUR });
      marked.add(a.stop.index);
    }
  }
  arr.push(round0);
  via.push(new Uint8Array(stopCount));
  preds.push(predsRound0);

  const destArrival: number[] = [INF];
  const destStop: number[] = [-1];
  let bestDest = INF;

  const maxRounds = Math.min(params.maxTransfers, MAX_TRANSFERS_LIMIT) + 1;
  for (let k = 1; k <= maxRounds && marked.size > 0; k++) {
    const prev = arr[k - 1]!;
    const prevVia = via[k - 1]!;
    const cur = Float64Array.from(prev);
    const curVia = Uint8Array.from(prevVia);
    const curPreds = new Map<number, Pred>();
    arr.push(cur);
    via.push(curVia);
    preds.push(curPreds);

    // Önceki turda iyileşen duraklardan geçen güzergâhlar ve her birinde en erken işaretli sıra.
    const queue = new Map<Route, number>();
    for (const stopIndex of marked) {
      for (const { route, pos } of ds.occurrences.get(stopIndex) ?? []) {
        if (!modeIsEnabled(route.mode, params)) continue;
        const known = queue.get(route);
        if (known === undefined || pos < known) queue.set(route, pos);
      }
    }

    const byVehicle = new Set<number>();
    for (const [route, startPos] of queue) {
      if (excludedRouteIds.has(route.id)) continue;
      const groups = groupsOf(route);
      if (groups.length === 0) continue;
      let onboard: FoundTrip | null = null;
      let boardPos = -1;
      for (let pos = startPos; pos < route.stops.length; pos++) {
        const stop = route.stops[pos]!;
        const si = stop.index;
        let depHere = INF;
        if (onboard) {
          const secs = secondsAt(route, onboard.trip, pos);
          const arrival = onboard.base + secs * 1000;
          if (arrival < best[si]! && arrival < bestDest && arrival <= horizon) {
            cur[si] = arrival;
            best[si] = arrival;
            curVia[si] = 1;
            curPreds.set(si, { kind: "transit", route, trip: onboard.trip, base: onboard.base, boardPos, alightPos: pos });
            byVehicle.add(si);
          }
          depHere = arrival;
        }
        const prevArrival = prev[si]!;
        if (prevArrival < INF) {
          const ready = prevArrival + (prevVia[si] ? MIN_TRANSFER_MS : 0);
          if (ready < depHere) {
            const found = findTrip(route, groups, pos, ready);
            if (found && (!onboard || found.depMs < depHere)) {
              onboard = found;
              boardPos = pos;
            }
          }
        }
      }
    }

    // Araçla ulaşılan duraklardan yakındaki duraklara aktarma yürüyüşü (zincirleme yürüme yok).
    const next = new Set<number>(byVehicle);
    for (const si of byVehicle) {
      const origin = ds.allStops[si]!;
      const baseArrival = cur[si]!;
      for (const { to: neighbor, meters } of footpaths(origin)) {
        const ni = neighbor.index;
        if (byVehicle.has(ni)) continue;
        const arrival = baseArrival + walkMs(meters);
        if (arrival < best[ni]! && arrival < bestDest && arrival <= horizon) {
          cur[ni] = arrival;
          best[ni] = arrival;
          curVia[ni] = 1;
          curPreds.set(ni, { kind: "walk", from: si, meters: meters * WALK_DETOUR });
          next.add(ni);
        }
      }
    }
    marked = next;

    // Bu turdaki en iyi varış.
    let roundBest = INF;
    let roundStop = -1;
    for (const [si, walk] of egressWalk) {
      if (!curVia[si]) continue; // yalnızca araçla (ya da araçtan sonra yürüyerek) varılan duraklar sayılır
      const total = cur[si]! + walk;
      if (total < roundBest) {
        roundBest = total;
        roundStop = si;
      }
    }
    destArrival.push(roundBest);
    destStop.push(roundStop);
    if (roundBest < bestDest) bestDest = roundBest;
  }

  // Her araç sayısı için en iyi sonucu alternatif havuzuna ekle; yinelenen güzergâhları
  // dıştaki planJourney katmanı birleştirir.
  for (let k = 1; k < destArrival.length; k++) {
    if (destArrival[k] === INF) continue;
    journeys.push(buildJourney(k, destStop[k]!, preds, egress, from, to, startMs, ds.allStops));
  }
  if (walkOnly && (journeys.length === 0 || walkOnly.arrivalMs <= Math.min(...journeys.map((j) => j.arrivalMs)))) {
    journeys.push(walkOnly);
  }
  journeys.sort((a, b) => compareJourneys(a, b, params.preferFewTransfers));

  if (journeys.length === 0) {
    return {
      journeys,
      notice: NO_JOURNEY_NOTICE,
    };
  }
  return { journeys, notice: null };
}

// ------------------------------------------------------------ güzergâh çıkarımı

type RawLeg =
  | { kind: "walk"; from: JourneyPoint; to: JourneyPoint; meters: number }
  | { kind: "transit"; route: Route; trip: Trip; base: number; boardPos: number; alightPos: number };

function buildJourney(
  round: number,
  finalStop: number,
  preds: Array<Map<number, Pred>>,
  egress: Array<{ stop: Stop; meters: number }>,
  from: JourneyPlace,
  to: JourneyPlace,
  requestedMs: number,
  allStops: Stop[],
): Journey {
  const reversed: RawLeg[] = [];

  const egressEntry = egress.find((e) => e.stop.index === finalStop)!;
  reversed.push({
    kind: "walk",
    from: stopPoint(allStops[finalStop]!),
    to: placePoint(to),
    meters: egressEntry.meters * WALK_DETOUR,
  });

  let r = round;
  let stop = finalStop;
  for (;;) {
    const [labelRound, pred] = labelOf(preds, r, stop);
    if (pred.kind === "access") {
      reversed.push({
        kind: "walk",
        from: placePoint(from),
        to: stopPoint(allStops[stop]!),
        meters: pred.meters,
      });
      break;
    }
    if (pred.kind === "walk") {
      reversed.push({
        kind: "walk",
        from: stopPoint(allStops[pred.from]!),
        to: stopPoint(allStops[stop]!),
        meters: pred.meters,
      });
      stop = pred.from;
      r = labelRound;
      continue;
    }
    reversed.push({
      kind: "transit",
      route: pred.route,
      trip: pred.trip,
      base: pred.base,
      boardPos: pred.boardPos,
      alightPos: pred.alightPos,
    });
    stop = pred.route.stops[pred.boardPos]!.index;
    r = labelRound - 1;
  }
  const raw = reversed.reverse();
  let walkMeters = 0;

  // Araç adımlarının saatleri çizelgeden gelir; yürüyüşler bunlara göre yerleştirilir.
  const transitTimes = new Map<RawLeg, { startMs: number; endMs: number; estimated: boolean }>();
  for (const leg of raw) {
    if (leg.kind !== "transit") continue;
    const board = timeAt(leg.route, leg.trip, leg.boardPos);
    const alight = timeAt(leg.route, leg.trip, leg.alightPos);
    transitTimes.set(leg, {
      startMs: roundMinute(leg.base + board.seconds * 1000),
      endMs: roundMinute(leg.base + alight.seconds * 1000),
      estimated: board.estimated || alight.estimated,
    });
  }

  const requestedMinute = Math.floor(requestedMs / 60_000) * 60_000;
  const legs: JourneyLeg[] = [];
  let prevEnd: number | null = null;
  for (let i = 0; i < raw.length; i++) {
    const leg = raw[i]!;
    if (leg.kind === "walk") {
      const duration = walkMinutes(leg.meters) * 60_000;
      const meters = Math.round(leg.meters / 10) * 10;
      walkMeters += meters;
      let startMs: number;
      if (prevEnd === null) {
        // Yola çıkış: ilk araca biniş anında durakta olacak şekilde, ama istenen andan önce olmaz.
        const next = raw[i + 1]!;
        startMs = Math.max(requestedMinute, transitTimes.get(next)!.startMs - duration);
      } else {
        startMs = prevEnd;
      }
      const endMs = startMs + duration;
      legs.push({
        type: "walk",
        routeId: null,
        from: leg.from,
        to: leg.to,
        startMs,
        endMs,
        meters,
        waitMinutes: 0,
        estimated: true,
        mode: null,
        lineCode: null,
        headsign: null,
        routeName: null,
        stopCount: null,
        path: [leg.from, leg.to],
        roadGeometry: null,
        roadGeometryPaths: null,
        geometryStatus: "not_applicable",
      });
      prevEnd = endMs;
      continue;
    }
    const times = transitTimes.get(leg)!;
    const { route, boardPos, alightPos } = leg;
    legs.push({
      type: "transit",
      routeId: route.id,
      from: stopPoint(route.stops[boardPos]!),
      to: stopPoint(route.stops[alightPos]!),
      startMs: times.startMs,
      endMs: times.endMs,
      meters: null,
      waitMinutes: prevEnd === null ? 0 : Math.max(0, Math.round((times.startMs - prevEnd) / 60_000)),
      estimated: times.estimated,
      mode: route.mode,
      lineCode: route.line,
      headsign: route.headsign,
      routeName: route.name,
      stopCount: alightPos - boardPos,
      path: route.stops.slice(boardPos, alightPos + 1).map(stopPoint),
      roadGeometry: null,
      roadGeometryPaths: null,
      geometryStatus: route.mode === "bus" ? "stops" : "not_applicable",
    });
    prevEnd = times.endMs;
  }

  return {
    departureMs: legs[0]!.startMs,
    arrivalMs: legs[legs.length - 1]!.endMs,
    transfers: legs.filter((l) => l.type === "transit").length - 1,
    walkMeters,
    legs,
  };
}

// --------------------------------------------------------------- yanıt biçimi

const hm = (ms: number) => formatHm((ms - midnightMs(partsAt(ms).date)) / 1000);
const minutesBetween = (a: number, b: number) => Math.max(0, Math.round((b - a) / 60_000));

export function toJourneyResponse(from: JourneyPlace, to: JourneyPlace, atMs: number, result: JourneyResult) {
  const startMs = Math.floor(atMs / 60_000) * 60_000;
  return {
    from,
    to,
    requestedAt: formatIso(atMs),
    notice: result.notice,
    hasMore: result.hasMore ?? false,
    journeys: result.journeys.map((j) => ({
      departureTime: hm(j.departureMs),
      arrivalTime: hm(j.arrivalMs),
      departureDateTime: formatIso(j.departureMs),
      arrivalDateTime: formatIso(j.arrivalMs),
      minutesUntilDeparture: minutesBetween(startMs, j.departureMs),
      durationMinutes: minutesBetween(j.departureMs, j.arrivalMs),
      transfers: j.transfers,
      walkMeters: j.walkMeters,
      legs: j.legs.map((l) => ({
        type: l.type,
        from: l.from,
        to: l.to,
        startTime: hm(l.startMs),
        endTime: hm(l.endMs),
        startDateTime: formatIso(l.startMs),
        endDateTime: formatIso(l.endMs),
        minutesUntilStart: minutesBetween(startMs, l.startMs),
        durationMinutes: minutesBetween(l.startMs, l.endMs),
        meters: l.meters,
        waitMinutes: l.waitMinutes,
        estimated: l.estimated,
        mode: l.mode,
        lineCode: l.lineCode,
        headsign: l.headsign,
        routeName: l.routeName,
        stopCount: l.stopCount,
        path: l.path,
        roadGeometry: l.roadGeometry,
        roadGeometryPaths: l.roadGeometryPaths,
        geometryStatus: l.geometryStatus,
      })),
    })),
  };
}
