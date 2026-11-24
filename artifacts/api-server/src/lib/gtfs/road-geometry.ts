import type { GeometryStatus, JourneyCoordinate, JourneyLeg, JourneyResult } from "./journey";

type RouterProfile = "routed-car" | "routed-foot";
type RoutedGeometry = { coordinates: JourneyCoordinate[]; distanceMeters: number };
type GeometryCacheEntry = { expiresAt: number; geometry: RoutedGeometry | null };

const CACHE_MAX = 500;
const CACHE_TTL_MS = 30 * 24 * 60 * 60_000;
const FAILURE_TTL_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 7_000;
const MIN_REQUEST_INTERVAL_MS = 1_000;
const MAX_WAYPOINTS_PER_REQUEST = 25;

const geometryCache = new Map<string, GeometryCacheEntry>();
const inflight = new Map<string, Promise<RoutedGeometry | null>>();
let routerQueue: Promise<unknown> = Promise.resolve();
let lastRouterRequestAt = 0;

function profileForMode(mode: JourneyLeg["mode"]): RouterProfile | null {
  if (mode === "bus") return "routed-car";
  return null;
}

function coordinateKey(points: JourneyCoordinate[]) {
  return points.map((point) => `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`).join(";");
}

function remember(key: string, geometry: RoutedGeometry | null) {
  while (geometryCache.size >= CACHE_MAX) {
    const oldest = geometryCache.keys().next().value;
    if (oldest === undefined) break;
    geometryCache.delete(oldest);
  }
  geometryCache.set(key, {
    expiresAt: Date.now() + (geometry ? CACHE_TTL_MS : FAILURE_TTL_MS),
    geometry,
  });
}

function queueRouterRequest<T>(request: () => Promise<T>): Promise<T> {
  const run = routerQueue.then(async () => {
    const waitMs = lastRouterRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now();
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    lastRouterRequestAt = Date.now();
    return request();
  });
  routerQueue = run.catch(() => undefined);
  return run;
}

async function routeChunk(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry> {
  const coordinates = points.map((point) => `${point.longitude},${point.latitude}`).join(";");
  const url = `https://routing.openstreetmap.de/${profile}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false&alternatives=true`;
  return queueRouterRequest(async () => {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "IETT-Rota/1.0" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`OSM routing returned ${response.status}`);
    const data = await response.json() as {
      code?: string;
      routes?: Array<{ distance?: number; geometry?: { coordinates?: unknown[] } }>;
    };
    const shortestRoute = data.routes?.filter((route) =>
      Number.isFinite(route.distance) && Array.isArray(route.geometry?.coordinates))
      .sort((left, right) => left.distance! - right.distance!)[0];
    const rawCoordinates = shortestRoute?.geometry?.coordinates;
    const distanceMeters = shortestRoute?.distance;
    if (data.code !== "Ok" || !Array.isArray(rawCoordinates)) {
      throw new Error(`OSM routing returned ${data.code ?? "no geometry"}`);
    }
    const result = rawCoordinates.flatMap((value) => {
      if (!Array.isArray(value) || value.length < 2) return [];
      const longitude = Number(value[0]);
      const latitude = Number(value[1]);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
      if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return [];
      return [{ latitude, longitude }];
    });
    if (result.length < 2 || typeof distanceMeters !== "number" || !Number.isFinite(distanceMeters)) {
      throw new Error("OSM routing returned incomplete geometry");
    }
    return { coordinates: result, distanceMeters };
  });
}

async function routeOrderedStops(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry | null> {
  const uniquePoints = points.filter((point, index) => {
    if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return false;
    if (index === 0) return true;
    const previous = points[index - 1]!;
    return Math.abs(previous.latitude - point.latitude) > 0.000001
      || Math.abs(previous.longitude - point.longitude) > 0.000001;
  });
  if (uniquePoints.length < 2) return null;

  const combined: JourneyCoordinate[] = [];
  let distanceMeters = 0;
  for (let start = 0; start < uniquePoints.length - 1; start += MAX_WAYPOINTS_PER_REQUEST - 1) {
    const chunk = uniquePoints.slice(start, start + MAX_WAYPOINTS_PER_REQUEST);
    const routed = await routeChunk(profile, chunk);
    combined.push(...(combined.length ? routed.coordinates.slice(1) : routed.coordinates));
    distanceMeters += routed.distanceMeters;
  }
  return combined.length >= 2 ? { coordinates: combined, distanceMeters } : null;
}

function getRoadGeometry(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry | null> {
  const key = `${profile}:${coordinateKey(points)}`;
  const cached = geometryCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.geometry);
  if (cached) geometryCache.delete(key);

  const pending = inflight.get(key);
  if (pending) return pending;

  const request = routeOrderedStops(profile, points)
    .then((geometry) => {
      remember(key, geometry);
      return geometry;
    })
    .catch(() => {
      // Briefly cache failures to avoid repeatedly hitting a public router that is unavailable.
      remember(key, null);
      return null;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

function nextTransitLeg(legs: JourneyLeg[], startIndex: number): JourneyLeg | undefined {
  return legs.slice(startIndex + 1).find((leg) => leg.type === "transit");
}

function refreshWalkTiming(result: JourneyResult["journeys"][number]): void {
  const originalDepartureMs = result.departureMs;
  let previousEndMs: number | null = null;
  let walkMeters = 0;
  let missedConnection = false;
  const timeline: Array<{
    leg: JourneyLeg;
    startMs?: number;
    endMs?: number;
    waitMinutes?: number;
  }> = [];

  for (let index = 0; index < result.legs.length; index++) {
    const leg = result.legs[index]!;
    if (leg.type === "walk") {
      const meters = leg.meters ?? 0;
      walkMeters += meters;
      if (leg.geometryStatus !== "routed") {
        previousEndMs = leg.endMs;
        continue;
      }

      const durationMs = Math.max(60_000, Math.round(meters / 1.3 / 60) * 60_000);
      const nextTransit = nextTransitLeg(result.legs, index);
      const startMs: number = previousEndMs === null
        ? Math.max(originalDepartureMs, (nextTransit?.startMs ?? originalDepartureMs) - durationMs)
        : previousEndMs;
      const endMs: number = startMs + durationMs;

      if (nextTransit && endMs > nextTransit.startMs) missedConnection = true;
      timeline.push({ leg, startMs, endMs });
      previousEndMs = endMs;
      continue;
    }

    if (previousEndMs !== null) {
      if (previousEndMs > leg.startMs) missedConnection = true;
      timeline.push({ leg, waitMinutes: Math.max(0, Math.round((leg.startMs - previousEndMs) / 60_000)) });
    }
    previousEndMs = leg.endMs;
  }

  result.walkMeters = Math.round(walkMeters);
  if (missedConnection) {
    for (const leg of result.legs) {
      if (leg.type === "walk") leg.estimated = true;
    }
    return;
  }

  for (const update of timeline) {
    if (update.startMs !== undefined) update.leg.startMs = update.startMs;
    if (update.endMs !== undefined) update.leg.endMs = update.endMs;
    if (update.waitMinutes !== undefined) update.leg.waitMinutes = update.waitMinutes;
    if (update.leg.type === "walk" && update.leg.geometryStatus === "routed") update.leg.estimated = false;
  }
  result.departureMs = result.legs[0]?.startMs ?? result.departureMs;
  result.arrivalMs = result.legs[result.legs.length - 1]?.endMs ?? result.arrivalMs;
}

export async function addRoadGeometry(result: JourneyResult): Promise<void> {
  const pending: Array<{ leg: JourneyLeg; geometry: Promise<RoutedGeometry | null> }> = [];

  for (const journey of result.journeys) {
    for (const leg of journey.legs) {
      const profile = leg.type === "walk"
        ? "routed-foot"
        : leg.type === "transit" ? profileForMode(leg.mode) : null;
      const points = leg.type === "walk"
        ? [leg.from, leg.to]
        : leg.path;
      if (!profile || points.length < 2) {
        leg.roadGeometry = null;
        if (leg.type === "transit") {
          leg.geometryStatus = "not_applicable" satisfies GeometryStatus;
        }
        continue;
      }

      leg.roadGeometry = null;
      if (leg.type === "transit") leg.geometryStatus = "stops";
      pending.push({
        leg,
        geometry: getRoadGeometry(profile, points.map(({ latitude, longitude }) => ({ latitude, longitude }))),
      });
    }
  }

  await Promise.all(pending.map(async ({ leg, geometry }) => {
    const routed = await geometry;
    if (routed && routed.coordinates.length >= 2) {
      leg.roadGeometry = routed.coordinates;
      leg.geometryStatus = "routed";
      if (leg.type === "walk") {
        leg.meters = Math.max(1, Math.round(routed.distanceMeters));
        leg.estimated = false;
      }
    }
  }));

  for (const journey of result.journeys) refreshWalkTiming(journey);
  result.journeys.sort((left, right) =>
    left.arrivalMs - left.departureMs - (right.arrivalMs - right.departureMs)
    || left.transfers - right.transfers
    || left.arrivalMs - right.arrivalMs,
  );
  result.notice = result.journeys.length === 0 ? "Üzgünüz size uygun rota bulunamadı." : null;
}
