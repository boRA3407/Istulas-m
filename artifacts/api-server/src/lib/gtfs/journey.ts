import { loadDataset, secondsAt, timeAt, type Mode, type Route, type Stop, type Trip } from "./dataset";
import { servicesForDate } from "./queries";
import { haversineMeters } from "./text";
import { addDays, formatHm, formatIso, midnightMs, partsAt } from "./time";

/**
 * Aktarmalı en erken varış hesabı (RAPTOR): tur sayısı kadar tur yapılır, her turda bir araç daha binilir.
 * Duraklar arası aktarma yürüyüşü ve başlangıç/varış noktasından duraklara yürüyüş hesaba katılır.
 */

/** İlk aramada gerçek yaya mesafesi henüz yoksa kullanılan geçici oran. */
const WALK_DETOUR = 1.25;
/** Ortalama yaya hızı (m/sn); süreler gerçekçi ETA için dakika yukarı yuvarlanır. */
const WALK_SPEED = 1.2;
/** Başlangıç/varıştan duraklara yürünebilecek mesafe; durak çıkmazsa ikincisine genişler. */
const ACCESS_RADIUS = 600;
const ACCESS_RADIUS_FAR = 1200;
/** Aktarma yürüyüşü adayları için kuş uçuşu sınır; gerçek yaya mesafesi ayrıca denetlenir. */
const TRANSFER_RADIUS = 650;
/** Araçtan inip başka araca binmek için en az süre. */
const MIN_TRANSFER_MS = 120_000;
/** Bu süreden sonra varışlar yok sayılır. */
const HORIZON_MS = 8 * 3600_000;
/** Her bir yürüyüş adımı için izin verilen üst sınır (çıktıda yuvarlanmış metre). */
export const MAX_WALK_LEG_METERS = 2000;
const INF = Number.POSITIVE_INFINITY;

export const MAX_TRANSFERS_LIMIT = 4;
const stateIndex = (stopIndex: number, hasRail: boolean) => stopIndex * 2 + Number(hasRail);
const stateStopIndex = (state: number) => Math.floor(state / 2);
const stateHasRail = (state: number) => state % 2 === 1;
const roundedWalkMeters = (meters: number) => Math.round(meters / 10) * 10;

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
    const neighbors = new Map(
      stopsNear(stop.latitude, stop.longitude, TRANSFER_RADIUS)
      .filter((n) => n.stop.index !== stop.index)
      .map((n) => [n.stop.index, { to: n.stop, meters: n.meters }] as const),
    );
    list = [...neighbors.values()];
    footpathCache.set(stop.index, list);
  }
  return list;
}

/** Yaya yolu mesafesi (metre) → yürüyüş süresi, en az 1 dakika. */
export const walkingMinutes = (streetMeters: number) =>
  Math.max(1, Math.ceil(streetMeters / WALK_SPEED / 60));
const walkMinutes = walkingMinutes;
const walkMs = (streetMeters: number) => walkMinutes(streetMeters) * 60_000;

function walkingDistanceForPair(
  from: Pick<JourneyCoordinate, "latitude" | "longitude">,
  to: Pick<JourneyCoordinate, "latitude" | "longitude">,
  straightMeters: number,
  overrides?: ReadonlyMap<string, number>,
): number {
  const routedMeters = overrides?.get(walkDistanceKey(from, to));
  return routedMeters !== undefined && Number.isFinite(routedMeters) && routedMeters > 0
    ? routedMeters
    : straightMeters * WALK_DETOUR;
}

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
  | {
      kind: "transit";
      route: Route;
      trip: Trip;
      base: number;
      boardPos: number;
      alightPos: number;
      previousHasRail: boolean;
    }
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
  walkDistanceOverrides?: ReadonlyMap<string, number>;
}

export interface JourneyResult {
  journeys: Journey[];
  notice: string | null;
  hasMore?: boolean;
  /** Internal response shaping metadata; omitted from the public API response. */
  outputLimit?: number;
  requiresRailJourney?: boolean;
}

export function walkDistanceKey(
  from: Pick<JourneyCoordinate, "latitude" | "longitude">,
  to: Pick<JourneyCoordinate, "latitude" | "longitude">,
): string {
  const pointKey = (point: Pick<JourneyCoordinate, "latitude" | "longitude">) =>
    `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
  return `${pointKey(from)}>${pointKey(to)}`;
}

export function collectRoutedWalkDistanceOverrides(journeys: Journey[]): Map<string, number> {
  const overrides = new Map<string, number>();
  for (const journey of journeys) {
    for (const leg of journey.legs) {
      if (leg.type !== "walk" || leg.geometryStatus !== "routed" || leg.meters === null) continue;
      overrides.set(walkDistanceKey(leg.from, leg.to), leg.meters);
    }
  }
  return overrides;
}

const RAIL_MODES = new Set<Mode>(["metro", "marmaray", "tram"]);
const RAIL_ROUTE_NOTICE =
  "İlk üçte metro, Marmaray veya tramvay içeren uygun bir rota bulunamadı; mevcut uygun rotalar gösteriliyor.";

function journeyUsesRail(journey: Journey): boolean {
  return journey.legs.some((leg) => leg.type === "transit" && leg.mode !== null && RAIL_MODES.has(leg.mode));
}

function railJourneyRequired(params: JourneyParams): boolean {
  return params.includeMetro !== false || params.includeMarmaray !== false;
}

const PREFERRED_RAIL_SLACK_MS = 10 * 60_000;

function isPreferredRailJourney(journey: Journey): boolean {
  return journey.legs.some(
    (leg) => leg.type === "transit" && (leg.mode === "metro" || leg.mode === "marmaray"),
  );
}

function isM11ThenBusJourney(journey: Journey): boolean {
  const transitLegs = journey.legs.filter((leg) => leg.type === "transit");
  const m11Index = transitLegs.findIndex((leg) => leg.lineCode?.toLocaleUpperCase("tr-TR") === "M11");
  return m11Index >= 0 && transitLegs.slice(m11Index + 1).some((leg) => leg.mode === "bus");
}

function hasAllowedWalkingLegs(journey: Journey): boolean {
  return journey.legs.every(
    (leg) => leg.type !== "walk" || (leg.meters !== null && roundedWalkMeters(leg.meters) < MAX_WALK_LEG_METERS),
  );
}

function prioritizeRailJourney(
  journeys: Journey[],
  outputLimit: number,
  requiresRail: boolean,
): { journeys: Journey[]; hasRailJourney: boolean } {
  const ordered = [...journeys];
  if (!requiresRail) return { journeys: ordered, hasRailJourney: false };

  const railJourneys = ordered.filter(journeyUsesRail);
  const fastestRail = railJourneys[0];
  if (!fastestRail) return { journeys: ordered, hasRailJourney: false };

  const visibleCount = Math.min(3, outputLimit, ordered.length);
  const preferredRail = railJourneys.find(isM11ThenBusJourney)
    ?? railJourneys.find(isPreferredRailJourney);
  const selectedRail = preferredRail
    && preferredRail.transfers <= fastestRail.transfers
    && durationAfterFirstBoarding(preferredRail) - durationAfterFirstBoarding(fastestRail) <= PREFERRED_RAIL_SLACK_MS
    ? preferredRail
    : fastestRail;

  // Keep one useful rail option in the first three without crowding out all-bus alternatives.
  const selectedNonRail = ordered
    .filter((journey) => !journeyUsesRail(journey))
    .slice(0, Math.max(0, visibleCount - 1));
  const selected = new Set([...selectedNonRail, selectedRail]);
  return {
    journeys: [...selectedNonRail, selectedRail, ...ordered.filter((journey) => !selected.has(journey))],
    hasRailJourney: true,
  };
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
  // Search the full candidate pool so a useful major-rail alternative is not
  // missed before ranking the smaller number of routes shown to the rider.
  const candidateLimit = MAX_JOURNEY_ALTERNATIVES;
  const requireRail = railJourneyRequired(params);
  const first = planJourneyCore(from, to, atMs, params, new Set());
  if (first.journeys.length === 0) return { journeys: [], notice: NO_JOURNEY_NOTICE, hasMore: false };
  const searchCandidateLimit = requireRail && first.journeys.some(journeyUsesRail)
    ? candidateLimit + MAX_JOURNEY_ALTERNATIVES
    : candidateLimit;

  const journeys: Journey[] = [];
  const signatures = new Set<string>();
  for (const journey of first.journeys) {
    if (!hasAllowedWalkingLegs(journey)) continue;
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
  while (queue.length > 0 && journeys.length < searchCandidateLimit && attempts < MAX_ALTERNATIVE_SEARCHES) {
    const excluded = queue.shift()!;
    const key = [...excluded].sort().join("|");
    if (triedKeys.has(key)) continue;
    triedKeys.add(key);
    attempts++;

    const alternative = planJourneyCore(from, to, atMs, params, excluded);
    for (const journey of alternative.journeys) {
      if (!hasAllowedWalkingLegs(journey)) continue;
      const signature = journeySignature(journey);
      if (!signatures.has(signature)) {
        signatures.add(signature);
        journeys.push(journey);
      }
    }
    enqueueRouteExclusions(alternative.journeys, excluded, queue, queuedKeys);
  }

  if (journeys.length === 0) return { journeys: [], notice: NO_JOURNEY_NOTICE, hasMore: false };

  journeys.sort((a, b) => compareJourneys(a, b, params.preferFewTransfers));
  const prioritized = prioritizeRailJourney(journeys, journeyLimit, requireRail);
  return {
    journeys: prioritized.journeys.slice(0, candidateLimit),
    notice: requireRail && !prioritized.hasRailJourney ? RAIL_ROUTE_NOTICE : null,
    hasMore: journeys.length > journeyLimit,
    outputLimit: journeyLimit,
    requiresRailJourney: requireRail,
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
  access = access.map(({ stop, meters }) => ({
    stop,
    meters: walkingDistanceForPair(from, stop, meters, params.walkDistanceOverrides),
  }));
  egress = egress.map(({ stop, meters }) => ({
    stop,
    meters: walkingDistanceForPair(stop, to, meters, params.walkDistanceOverrides),
  }));

  const journeys: Journey[] = [];

  // Tahmini ve ekranda yuvarlanmış yürüyüş adımı 2 km'nin altında kalıyorsa yürüyüş seçeneği eklenir.
  const straight = haversineMeters(from.latitude, from.longitude, to.latitude, to.longitude);
  let walkOnly: Journey | null = null;
  const directWalkMeters = walkingDistanceForPair(from, to, straight, params.walkDistanceOverrides);
  if (roundedWalkMeters(directWalkMeters) < MAX_WALK_LEG_METERS) {
    const meters = directWalkMeters;
    const displayedMeters = roundedWalkMeters(meters);
    const endMs = startMs + walkMinutes(meters) * 60_000;
    walkOnly = {
      departureMs: startMs,
      arrivalMs: endMs,
      transfers: 0,
      walkMeters: displayedMeters,
      legs: [
        {
          type: "walk",
          routeId: null,
          from: placePoint(from),
          to: placePoint(to),
          startMs,
          endMs,
          meters: displayedMeters,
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
  const stateCount = stopCount * 2;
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
  const best = new Float64Array(stateCount).fill(INF);

  const round0 = new Float64Array(stateCount).fill(INF);
  const predsRound0 = new Map<number, Pred>();
  let marked = new Set<number>();
  for (const a of access) {
    const arrival = startMs + walkMs(a.meters);
    const state = stateIndex(a.stop.index, false);
    if (arrival < round0[state]!) {
      round0[state] = arrival;
      best[state] = arrival;
      predsRound0.set(state, { kind: "access", meters: a.meters });
      marked.add(state);
    }
  }
  arr.push(round0);
  via.push(new Uint8Array(stateCount));
  preds.push(predsRound0);

  const destArrival: Array<[number, number]> = [[INF, INF]];
  const destStop: Array<[number, number]> = [[-1, -1]];
  const bestDest = new Float64Array([INF, INF]);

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
    const queue = new Map<Route, Map<number, number>>();
    for (const sourceState of marked) {
      const stopIndex = stateStopIndex(sourceState);
      const hasRail = stateHasRail(sourceState);
      const railState = Number(hasRail);
      for (const { route, pos } of ds.occurrences.get(stopIndex) ?? []) {
        if (!modeIsEnabled(route.mode, params)) continue;
        let startsByRailState = queue.get(route);
        if (!startsByRailState) {
          startsByRailState = new Map();
          queue.set(route, startsByRailState);
        }
        const known = startsByRailState.get(railState);
        if (known === undefined || pos < known) startsByRailState.set(railState, pos);
      }
    }

    const byVehicle = new Set<number>();
    for (const [route, startsByRailState] of queue) {
      if (excludedRouteIds.has(route.id)) continue;
      const groups = groupsOf(route);
      if (groups.length === 0) continue;
      for (const [railState, startPos] of startsByRailState) {
        let onboard: FoundTrip | null = null;
        let boardPos = -1;
        const hasRailAfterRide = railState === 1 || RAIL_MODES.has(route.mode);
        const destinationRailState = Number(hasRailAfterRide);
        for (let pos = startPos; pos < route.stops.length; pos++) {
          const stop = route.stops[pos]!;
          const si = stop.index;
          const targetState = stateIndex(si, hasRailAfterRide);
          let depHere = INF;
          if (onboard) {
            const secs = secondsAt(route, onboard.trip, pos);
            const arrival = onboard.base + secs * 1000;
            if (arrival < best[targetState]! && arrival < bestDest[destinationRailState]! && arrival <= horizon) {
              cur[targetState] = arrival;
              best[targetState] = arrival;
              curVia[targetState] = 1;
              curPreds.set(targetState, {
                kind: "transit",
                route,
                trip: onboard.trip,
                base: onboard.base,
                boardPos,
                alightPos: pos,
                previousHasRail: railState === 1,
              });
              byVehicle.add(targetState);
            }
            depHere = arrival;
          }
          const previousState = stateIndex(si, railState === 1);
          const prevArrival = prev[previousState]!;
          if (prevArrival < INF) {
            const ready = prevArrival + (prevVia[previousState] ? MIN_TRANSFER_MS : 0);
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
    }

    // Araçla ulaşılan duraklardan yakındaki duraklara aktarma yürüyüşü (zincirleme yürüme yok).
    const next = new Set<number>(byVehicle);
    for (const sourceState of byVehicle) {
      const si = stateStopIndex(sourceState);
      const hasRail = stateHasRail(sourceState);
      const origin = ds.allStops[si]!;
      const baseArrival = cur[sourceState]!;
      for (const { to: neighbor, meters: straightMeters } of footpaths(origin)) {
        const meters = walkingDistanceForPair(
          origin,
          neighbor,
          straightMeters,
          params.walkDistanceOverrides,
        );
        const neighborState = stateIndex(neighbor.index, hasRail);
        if (byVehicle.has(neighborState)) continue;
        const arrival = baseArrival + walkMs(meters);
        const railState = Number(hasRail);
        if (arrival < best[neighborState]! && arrival < bestDest[railState]! && arrival <= horizon) {
          cur[neighborState] = arrival;
          best[neighborState] = arrival;
          curVia[neighborState] = 1;
          curPreds.set(neighborState, { kind: "walk", from: sourceState, meters });
          next.add(neighborState);
        }
      }
    }
    marked = next;

    // Bu turdaki en iyi varış.
    const roundBest: [number, number] = [INF, INF];
    const roundStop: [number, number] = [-1, -1];
    for (const [si, walk] of egressWalk) {
      for (let railState = 0; railState <= 1; railState++) {
        const destinationState = stateIndex(si, railState === 1);
        if (!curVia[destinationState]) continue; // yalnızca araçla (ya da araçtan sonra yürüyerek) varılan duraklar sayılır
        const total = cur[destinationState]! + walk;
        if (total < roundBest[railState]!) {
          roundBest[railState] = total;
          roundStop[railState] = si;
        }
      }
    }
    destArrival.push(roundBest);
    destStop.push(roundStop);
    for (let railState = 0; railState <= 1; railState++) {
      if (roundBest[railState]! < bestDest[railState]!) bestDest[railState] = roundBest[railState]!;
    }
  }

  // Her araç sayısı için raylı sistem kullanmayan ve kullanan en iyi sonuçları
  // ayrı tut; böylece daha hızlı otobüs yolu raylı alternatifi ezemez.
  for (let k = 1; k < destArrival.length; k++) {
    for (let railState = 0; railState <= 1; railState++) {
      const finalStop = destStop[k]![railState]!;
      if (destArrival[k]![railState] === INF || finalStop < 0) continue;
      const journey = buildJourney(
        k,
        stateIndex(finalStop, railState === 1),
        preds,
        egress,
        from,
        to,
        startMs,
        ds.allStops,
      );
      if (hasAllowedWalkingLegs(journey)) journeys.push(journey);
    }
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
  finalState: number,
  preds: Array<Map<number, Pred>>,
  egress: Array<{ stop: Stop; meters: number }>,
  from: JourneyPlace,
  to: JourneyPlace,
  requestedMs: number,
  allStops: Stop[],
): Journey {
  const reversed: RawLeg[] = [];
  const finalStop = stateStopIndex(finalState);

  const egressEntry = egress.find((e) => e.stop.index === finalStop)!;
  reversed.push({
    kind: "walk",
    from: stopPoint(allStops[finalStop]!),
    to: placePoint(to),
    meters: egressEntry.meters,
  });

  let r = round;
  let state = finalState;
  for (;;) {
    const [labelRound, pred] = labelOf(preds, r, state);
    if (pred.kind === "access") {
      reversed.push({
        kind: "walk",
        from: placePoint(from),
        to: stopPoint(allStops[stateStopIndex(state)]!),
        meters: pred.meters,
      });
      break;
    }
    if (pred.kind === "walk") {
      reversed.push({
        kind: "walk",
        from: stopPoint(allStops[stateStopIndex(pred.from)]!),
        to: stopPoint(allStops[stateStopIndex(state)]!),
        meters: pred.meters,
      });
      state = pred.from;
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
    state = stateIndex(pred.route.stops[pred.boardPos]!.index, pred.previousHasRail);
    r = labelRound - 1;
  }
  const raw = reversed.reverse().filter((leg) => leg.kind !== "walk" || leg.meters > 1);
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
  const outputLimit = result.outputLimit ?? result.journeys.length;
  const validJourneys = result.journeys.filter(hasAllowedWalkingLegs);
  const prioritized = prioritizeRailJourney(validJourneys, outputLimit, result.requiresRailJourney === true);
  const visibleJourneys = prioritized.journeys.slice(0, outputLimit);
  const notice = visibleJourneys.length === 0
    ? result.notice ?? NO_JOURNEY_NOTICE
    : result.requiresRailJourney && !prioritized.hasRailJourney
      ? RAIL_ROUTE_NOTICE
      : result.notice;
  return {
    from,
    to,
    requestedAt: formatIso(atMs),
    notice,
    hasMore: outputLimit < MAX_JOURNEY_ALTERNATIVES && (result.hasMore ?? validJourneys.length > outputLimit),
    journeys: visibleJourneys.map((j) => ({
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
