import {
  collectRoutedWalkDistanceOverrides,
  compareJourneys,
  MAX_WALK_LEG_METERS,
  walkingMinutes,
  type GeometryStatus,
  type JourneyCoordinate,
  type JourneyLeg,
  type JourneyResult,
} from "./journey";
import { logger } from "../logger";

type RouterProfile = "routed-car" | "routed-foot";
type RoutedGeometry = {
  coordinates: JourneyCoordinate[];
  paths: JourneyCoordinate[][];
  distanceMeters: number;
  complete?: boolean;
  includesFerry?: boolean;
};
type GeometryCacheEntry = { expiresAt: number; geometry: RoutedGeometry | null };

const CACHE_MAX = 500;
const CACHE_TTL_MS = 30 * 24 * 60 * 60_000;
const FAILURE_TTL_MS = 2 * 60_000;
const REQUEST_TIMEOUT_MS = 7_000;
const MIN_REQUEST_INTERVAL_MS = 1_000;
const MAX_OSRM_WAYPOINTS_PER_REQUEST = 25;
const MAX_VALHALLA_WAYPOINTS_PER_REQUEST = 10;
const VALHALLA_ENDPOINT = "https://valhalla1.openstreetmap.de/route";
const ROUTING_VERSION = "distance-major-roads-walk-ferry-v4";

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
    expiresAt: Date.now() + (
      geometry && geometry.complete !== false && !geometry.includesFerry
        ? CACHE_TTL_MS
        : FAILURE_TTL_MS
    ),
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

function decodePolyline6(encoded: string): JourneyCoordinate[] {
  const coordinates: JourneyCoordinate[] = [];
  const factor = 1_000_000;
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  const readDelta = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length || shift > 30) throw new Error("Valhalla returned an invalid encoded shape.");
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) throw new Error("Valhalla returned an invalid encoded shape.");
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return (result & 1) ? ~(result >> 1) : result >> 1;
  };

  while (index < encoded.length) {
    latitude += readDelta();
    longitude += readDelta();
    const point = { latitude: latitude / factor, longitude: longitude / factor };
    if (
      Number.isFinite(point.latitude)
      && Number.isFinite(point.longitude)
      && point.latitude >= -90
      && point.latitude <= 90
      && point.longitude >= -180
      && point.longitude <= 180
    ) {
      coordinates.push(point);
    }
  }

  return coordinates;
}

async function routeWithValhalla(points: JourneyCoordinate[]): Promise<RoutedGeometry> {
  const response = await fetch(VALHALLA_ENDPOINT, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "IETT-Rota/1.0",
    },
    body: JSON.stringify({
      locations: points.map(({ latitude, longitude }) => ({
        lat: latitude,
        lon: longitude,
        type: "break",
      })),
      costing: "auto",
      costing_options: {
        auto: {
          // Favor distance while retaining a major-road preference; "shortest" would
          // disable use_highways. Ignore traffic closure data for these static route lines.
          use_distance: 1,
          use_highways: 0.85,
          use_tolls: 0.7,
          ignore_closures: true,
        },
      },
      units: "kilometers",
      shape_format: "polyline6",
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Valhalla routing returned ${response.status}`);

  const data = await response.json() as {
    trip?: {
      legs?: Array<{ shape?: string; summary?: { length?: number } }>;
      summary?: { length?: number };
    };
    error?: string;
  };
  const legs = data.trip?.legs;
  if (data.error || !Array.isArray(legs) || legs.length === 0) {
    throw new Error(data.error ?? "Valhalla returned no route geometry.");
  }

  const coordinates: JourneyCoordinate[] = [];
  let legDistanceMeters = 0;
  for (const leg of legs) {
    if (typeof leg.shape !== "string") throw new Error("Valhalla returned a leg without a road shape.");
    const decoded = decodePolyline6(leg.shape);
    if (decoded.length < 2) throw new Error("Valhalla returned incomplete road geometry.");
    coordinates.push(...(coordinates.length ? decoded.slice(1) : decoded));
    if (typeof leg.summary?.length === "number" && Number.isFinite(leg.summary.length)) {
      legDistanceMeters += leg.summary.length * 1_000;
    }
  }

  const tripDistanceMeters = typeof data.trip?.summary?.length === "number"
    ? data.trip.summary.length * 1_000
    : legDistanceMeters;
  if (coordinates.length < 2 || !Number.isFinite(tripDistanceMeters) || tripDistanceMeters <= 0) {
    throw new Error("Valhalla returned incomplete route geometry.");
  }
  return { coordinates, paths: [coordinates], distanceMeters: tripDistanceMeters };
}

async function routeWithOsrm(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry> {
  const coordinates = points.map((point) => `${point.longitude},${point.latitude}`).join(";");
  const includeSteps = profile === "routed-foot";
  const url = `https://routing.openstreetmap.de/${profile}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=${includeSteps}&alternatives=false&continue_straight=true`;
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "IETT-Rota/1.0" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`OSM routing returned ${response.status}`);
  const data = await response.json() as {
    code?: string;
    routes?: Array<{
      distance?: number;
      geometry?: { coordinates?: unknown[] };
      legs?: Array<{ steps?: Array<{ mode?: string }> }>;
    }>;
  };
  const route = data.routes?.find((candidate) =>
    Number.isFinite(candidate.distance) && Array.isArray(candidate.geometry?.coordinates));
  const includesFerry = profile === "routed-foot"
    && route?.legs?.some((leg) => leg.steps?.some((step) => step.mode === "ferry")) === true;
  const rawCoordinates = route?.geometry?.coordinates;
  const distanceMeters = route?.distance;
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
  return {
    coordinates: result,
    paths: [result],
    distanceMeters,
    ...(includesFerry ? { includesFerry: true } : {}),
  };
}

async function routeChunk(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry> {
  if (profile === "routed-car") {
    try {
      return await queueRouterRequest(() => routeWithValhalla(points));
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "Valhalla preferred-road route failed; falling back to OSRM",
      );
      // Keep the route drawable if the highway-preferring service is temporarily unavailable.
      return queueRouterRequest(() => routeWithOsrm(profile, points));
    }
  }
  return queueRouterRequest(() => routeWithOsrm(profile, points));
}

async function routeChunkWithRecovery(
  profile: RouterProfile,
  points: JourneyCoordinate[],
): Promise<{ geometries: RoutedGeometry[]; complete: boolean }> {
  try {
    return { geometries: [await routeChunk(profile, points)], complete: true };
  } catch (error) {
    if (points.length <= 2) {
      logger.warn(
        {
          profile,
          from: points[0],
          to: points[1],
          error: error instanceof Error ? error.message : String(error),
        },
        "Road routing failed between consecutive stops; leaving that segment undrawn",
      );
      return { geometries: [], complete: false };
    }

    // A single un-routable stop should not erase the rest of a long bus line.
    const splitAt = Math.ceil((points.length - 1) / 2);
    const first = await routeChunkWithRecovery(profile, points.slice(0, splitAt + 1));
    const second = await routeChunkWithRecovery(profile, points.slice(splitAt));
    return {
      geometries: [...first.geometries, ...second.geometries],
      complete: first.complete && second.complete,
    };
  }
}

function appendConnectedPath(paths: JourneyCoordinate[][], coordinates: JourneyCoordinate[]): void {
  if (coordinates.length < 2) return;
  const previous = paths[paths.length - 1];
  if (previous && geometryPointKey(previous[previous.length - 1]!) === geometryPointKey(coordinates[0]!)) {
    previous.push(...coordinates.slice(1));
    return;
  }
  paths.push([...coordinates]);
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

  const paths: JourneyCoordinate[][] = [];
  let distanceMeters = 0;
  let includesFerry = false;
  let complete = true;
  const maxWaypoints = profile === "routed-car"
    ? MAX_VALHALLA_WAYPOINTS_PER_REQUEST
    : MAX_OSRM_WAYPOINTS_PER_REQUEST;
  for (let start = 0; start < uniquePoints.length - 1; start += maxWaypoints - 1) {
    const chunk = uniquePoints.slice(start, start + maxWaypoints);
    const recovered = await routeChunkWithRecovery(profile, chunk);
    complete &&= recovered.complete;
    for (const routed of recovered.geometries) {
      includesFerry ||= routed.includesFerry === true;
      appendConnectedPath(paths, routed.coordinates);
      distanceMeters += routed.distanceMeters;
    }
  }
  if (paths.length === 0) return null;
  return {
    // Keep a connected representative geometry for consumers that only accept one path.
    coordinates: paths[0]!,
    paths,
    distanceMeters,
    complete,
    ...(includesFerry ? { includesFerry: true } : {}),
  };
}

function getRoadGeometry(profile: RouterProfile, points: JourneyCoordinate[]): Promise<RoutedGeometry | null> {
  const key = `${profile}:${ROUTING_VERSION}:${coordinateKey(points)}`;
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

function geometryPointKey(point: JourneyCoordinate): string {
  return `${Math.round(point.latitude * 1_000_000)},${Math.round(point.longitude * 1_000_000)}`;
}

function roadEdgeKey(from: JourneyCoordinate, to: JourneyCoordinate): string | null {
  const fromKey = geometryPointKey(from);
  const toKey = geometryPointKey(to);
  if (fromKey === toKey) return null;
  return fromKey < toKey ? `${fromKey}|${toKey}` : `${toKey}|${fromKey}`;
}

/**
 * Split a route into connected lines while emitting each undirected road segment only once.
 * A shared set lets a journey avoid drawing the same bus-road segment again after a transfer.
 */
export function uniqueRoadGeometryPaths(
  coordinates: JourneyCoordinate[] | null,
  seenEdges: Set<string>,
): JourneyCoordinate[][] {
  if (!coordinates || coordinates.length < 2) return [];
  const paths: JourneyCoordinate[][] = [];
  let current: JourneyCoordinate[] = [];
  const flush = () => {
    if (current.length > 1) paths.push(current);
    current = [];
  };

  for (let index = 1; index < coordinates.length; index++) {
    const from = coordinates[index - 1]!;
    const to = coordinates[index]!;
    const key = roadEdgeKey(from, to);
    if (!key || seenEdges.has(key)) {
      flush();
      continue;
    }
    seenEdges.add(key);

    const last = current[current.length - 1];
    if (!last) {
      current = [from, to];
    } else if (geometryPointKey(last) === geometryPointKey(from)) {
      current.push(to);
    } else {
      flush();
      current = [from, to];
    }
  }

  flush();
  return paths;
}

function nextTransitLeg(legs: JourneyLeg[], startIndex: number): JourneyLeg | undefined {
  return legs.slice(startIndex + 1).find((leg) => leg.type === "transit");
}

function refreshWalkTiming(
  result: JourneyResult["journeys"][number],
  requestedDepartureMs?: number,
): boolean {
  const originalDepartureMs = requestedDepartureMs === undefined
    ? result.departureMs
    : Math.floor(requestedDepartureMs / 60_000) * 60_000;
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
      const durationMs = walkingMinutes(meters) * 60_000;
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
  for (const update of timeline) {
    if (update.startMs !== undefined) update.leg.startMs = update.startMs;
    if (update.endMs !== undefined) update.leg.endMs = update.endMs;
    if (update.waitMinutes !== undefined) update.leg.waitMinutes = update.waitMinutes;
    if (update.leg.type === "walk") {
      update.leg.estimated = update.leg.geometryStatus !== "routed";
    }
  }
  result.departureMs = result.legs[0]?.startMs ?? result.departureMs;
  result.arrivalMs = result.legs[result.legs.length - 1]?.endMs ?? result.arrivalMs;
  return !missedConnection;
}

export async function addRoadGeometry(
  result: JourneyResult,
  preferFewTransfers = false,
  geometryJourneyIndex?: number,
  requestedDepartureMs?: number,
): Promise<Map<string, number>> {
  const pending: Array<{
    journey: JourneyResult["journeys"][number];
    leg: JourneyLeg;
    geometry: Promise<RoutedGeometry | null>;
  }> = [];
  const journeysWithFerryWalks = new Set<JourneyResult["journeys"][number]>();
  const busGeometryPaths = new Map<JourneyLeg, JourneyCoordinate[][]>();

  for (const [journeyIndex, journey] of result.journeys.entries()) {
    for (const leg of journey.legs) {
      if (leg.type === "transit" && geometryJourneyIndex !== undefined && journeyIndex !== geometryJourneyIndex) {
        leg.roadGeometry = null;
        leg.roadGeometryPaths = null;
        leg.geometryStatus = leg.mode === "bus" ? "stops" : "not_applicable";
        continue;
      }
      const profile = leg.type === "walk"
        ? "routed-foot"
        : leg.type === "transit" ? profileForMode(leg.mode) : null;
      const points = leg.type === "walk"
        ? [leg.from, leg.to]
        : leg.path;
      if (!profile || points.length < 2) {
        leg.roadGeometry = null;
        leg.roadGeometryPaths = null;
        if (leg.type === "transit") {
          leg.geometryStatus = "not_applicable" satisfies GeometryStatus;
        }
        continue;
      }

      leg.roadGeometry = null;
      leg.roadGeometryPaths = null;
      if (leg.type === "transit") leg.geometryStatus = "stops";
      if (leg.type === "transit" && leg.mode === "bus") leg.roadGeometryPaths = [];
      pending.push({
        journey,
        leg,
        geometry: getRoadGeometry(profile, points.map(({ latitude, longitude }) => ({ latitude, longitude }))),
      });
    }
  }

  await Promise.all(pending.map(async ({ journey, leg, geometry }) => {
    const routed = await geometry;
    if (leg.type === "walk" && routed?.includesFerry) {
      journeysWithFerryWalks.add(journey);
      logger.warn(
        { from: leg.from.name, to: leg.to.name },
        "Walking route requires a ferry; discarding the itinerary instead of drawing it as a walk",
      );
      return;
    }
    const paths = routed?.paths.filter((path) => path.length >= 2) ?? [];
    if (routed && paths.length > 0) {
      leg.roadGeometry = paths.length === 1 ? paths[0]! : null;
      leg.geometryStatus = "routed";
      if (leg.type === "transit" && leg.mode === "bus") busGeometryPaths.set(leg, paths);
      if (leg.type === "walk") {
        leg.meters = Math.max(1, Math.round(routed.distanceMeters));
        leg.estimated = false;
      }
    }
  }));

  const walkDistanceOverrides = collectRoutedWalkDistanceOverrides(result.journeys);

  if (journeysWithFerryWalks.size > 0) {
    result.journeys = result.journeys.filter((journey) => !journeysWithFerryWalks.has(journey));
  }
  result.journeys = result.journeys.filter((journey) =>
    journey.legs.every((leg) => leg.type !== "walk" || (leg.meters !== null && leg.meters < MAX_WALK_LEG_METERS)),
  );

  for (const journey of result.journeys) {
    const seenBusEdges = new Set<string>();
    for (const leg of journey.legs) {
      if (leg.type !== "transit" || leg.mode !== "bus") continue;
      if (leg.roadGeometryPaths === null) continue;
      leg.roadGeometryPaths = (busGeometryPaths.get(leg) ?? [])
        .flatMap((path) => uniqueRoadGeometryPaths(path, seenBusEdges));
    }
  }

  result.journeys = result.journeys.filter((journey) =>
    refreshWalkTiming(journey, requestedDepartureMs),
  );
  result.journeys.sort((left, right) => compareJourneys(left, right, preferFewTransfers));
  result.notice = result.journeys.length === 0 ? "Üzgünüz size uygun rota bulunamadı." : null;
  return walkDistanceOverrides;
}
