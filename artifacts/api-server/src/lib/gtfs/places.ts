import { logger } from "../logger";
import { loadDataset, type Mode, type Stop } from "./dataset";
import { foldTr, haversineMeters } from "./text";

export interface PlaceItem {
  id: string;
  name: string;
  subtitle: string | null;
  kind: "place" | "stop";
  mode: Mode | null;
  lineCodes?: string[];
  latitude: number;
  longitude: number;
}

export interface PlaceSearchResult {
  items: PlaceItem[];
  /** Harita (OpenStreetMap) araması yapılamadıysa nedeni; durak sonuçları yine de döner. */
  warning: string | null;
}

// ------------------------------------------------------------------ durak araması

/** Aynı ada sahip ve birbirine bu kadar yakın duraklar tek sonuç sayılır (iki yöndeki duraklar). */
const SAME_PLACE_METERS = 400;

function rankOf(folded: string, query: string): number | null {
  if (folded === query) return 0;
  if (folded.startsWith(query)) return 1;
  if (folded.includes(` ${query}`)) return 2;
  if (folded.includes(query)) return 3;
  return null;
}

function boundedEditDistance(left: string, right: string, maxDistance: number): number | null {
  if (Math.abs(left.length - right.length) > maxDistance) return null;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = new Array<number>(right.length + 1);
    current[0] = leftIndex;
    let rowMinimum = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1]! + 1,
        previous[rightIndex]! + 1,
        previous[rightIndex - 1]! + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
      rowMinimum = Math.min(rowMinimum, current[rightIndex]!);
    }
    if (rowMinimum > maxDistance) return null;
    previous = current;
  }

  return previous[right.length]! <= maxDistance ? previous[right.length]! : null;
}

const FUZZY_IGNORED_TERMS = new Set(["metro", "metrobus", "tramvay", "durak", "istasyonu", "iskele", "otogar"]);

function fuzzyStopDistance(foldedName: string, query: string): number | null {
  const queryTerms = query.split(" ").filter((term) => term.length >= 4 && !FUZZY_IGNORED_TERMS.has(term));
  if (!queryTerms.length) return null;
  const nameTerms = foldedName.split(" ");
  const maxDistance = (term: string) => term.length <= 8 ? 1 : term.length <= 14 ? 2 : 3;
  let totalDistance = 0;

  for (const term of queryTerms) {
    if (nameTerms.some((nameTerm) => nameTerm.includes(term))) continue;
    const max = maxDistance(term);
    let best: number | null = null;
    for (const nameTerm of nameTerms) {
      const distance = boundedEditDistance(term, nameTerm, max);
      if (distance !== null && (best === null || distance < best)) best = distance;
    }
    if (best === null) return null;
    totalDistance += best;
  }

  return totalDistance;
}

const STATION_MODES: ReadonlySet<Mode> = new Set(["metro", "tram", "funicular", "cablecar", "ferry", "metrobus", "marmaray"]);

const MODE_SEARCH_TERMS: Readonly<Record<string, Mode>> = {
  metro: "metro",
  metrobus: "metrobus",
  tramvay: "tram",
  marmaray: "marmaray",
};

function searchStops(query: string, limit: number, modeFilter?: Mode): PlaceItem[] {
  const ds = loadDataset();
  const hits: Array<{ stop: Stop; rank: number }> = [];
  for (const stop of ds.stops) {
    const rank = modeFilter
      ? stop.mode === modeFilter ? 0 : null
      : rankOf(stop.folded, query);
    if (rank !== null) hits.push({ stop, rank });
  }
  if (!modeFilter && hits.length === 0 && query.length >= 4) {
    for (const stop of ds.stops) {
      const distance = fuzzyStopDistance(stop.folded, query);
      if (distance !== null) hits.push({ stop, rank: 4 + distance });
    }
  }
  // Aynı derecede metro/vapur/metrobüs durakları otobüs duraklarından önce gelir (ds.stops ada göre sıralı, sıralama kararlı).
  const weight = (stop: Stop) => (STATION_MODES.has(stop.mode) ? 0 : 1);
  hits.sort((a, b) => a.rank - b.rank || weight(a.stop) - weight(b.stop));

  const items: PlaceItem[] = [];
  for (const { stop } of hits) {
    const duplicate = items.some(
      (it) =>
        it.name === stop.name &&
        it.mode === stop.mode &&
        haversineMeters(it.latitude, it.longitude, stop.latitude, stop.longitude) < SAME_PLACE_METERS,
    );
    if (duplicate) continue;
    items.push({
      id: `stop:${stop.code}`,
      name: stop.name,
      subtitle: null,
      kind: "stop",
      mode: stop.mode,
      ...(stop.mode === "tram"
        ? {
            lineCodes: [
              ...new Set(
                (ds.occurrences.get(stop.index) ?? [])
                  .filter(({ route }) => route.mode === "tram")
                  .map(({ route }) => route.line),
              ),
            ],
          }
        : {}),
      latitude: stop.latitude,
      longitude: stop.longitude,
    });
    if (items.length >= limit) break;
  }
  return items;
}

// --------------------------------------------------------------- Nominatim (OSM)

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
/** İstanbul ili sınırlarını kapsayan kutu: sol, üst, sağ, alt. */
const ISTANBUL_VIEWBOX = "27.9,41.6,29.95,40.75";
const USER_AGENT = "iett-rota/1.0 (Replit; Istanbul public transport planner)";
/** Nominatim kullanım politikası: saniyede en çok 1 istek. */
const MIN_INTERVAL_MS = 1100;
const CACHE_TTL_MS = 6 * 3600_000;
const CACHE_MAX = 500;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_QUEUE = 4;
const AREA_SEARCH_RADIUS_METERS = 5_000;

interface NominatimResult {
  place_id: number;
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
}

const cache = new Map<string, { at: number; items: PlaceItem[] }>();
const inflight = new Map<string, Promise<PlaceItem[]>>();
let queueLength = 0;
let chain: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

const SKIPPED_PARTS = new Set(["Marmara Bölgesi", "Türkiye"]);

function toPlace(r: NominatimResult): PlaceItem {
  const parts = r.display_name
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !SKIPPED_PARTS.has(p) && !/^\d{5}$/.test(p));
  const name = r.name?.trim() || parts[0] || r.display_name;
  const rest = parts[0] === name ? parts.slice(1) : parts;
  return {
    id: `osm:${r.osm_type ?? "x"}${r.osm_id ?? r.place_id}`,
    name,
    subtitle: rest.slice(0, 3).join(", ") || null,
    kind: "place",
    mode: null,
    latitude: Number(r.lat),
    longitude: Number(r.lon),
  };
}

async function fetchNominatim(query: string, viewbox = ISTANBUL_VIEWBOX): Promise<PlaceItem[]> {
  const url = new URL(NOMINATIM_URL);
  url.search = new URLSearchParams({
    q: query,
    format: "jsonv2",
    viewbox,
    bounded: "1",
    countrycodes: "tr",
    "accept-language": "tr",
    limit: "6",
  }).toString();
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Nominatim ${response.status}`);
  const data = (await response.json()) as NominatimResult[];
  const items = data.map(toPlace).filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  // Aynı ad ve alt başlıkla gelen tekrarları ele.
  const seen = new Set<string>();
  return items.filter((p) => {
    const key = `${p.name}|${p.subtitle}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Nominatim isteklerini sırayla ve en az 1,1 sn arayla gönderir. */
function throttled(query: string, viewbox: string): Promise<PlaceItem[]> {
  if (queueLength >= MAX_QUEUE) return Promise.reject(new Error("Yer araması şu an çok yoğun."));
  queueLength++;
  const run = chain.then(async () => {
    try {
      const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequestAt = Date.now();
      return await fetchNominatim(query, viewbox);
    } finally {
      queueLength--;
    }
  });
  chain = run.catch(() => undefined);
  return run;
}

async function searchPlacesOnline(query: string, viewbox = ISTANBUL_VIEWBOX): Promise<PlaceItem[]> {
  const key = `${foldTr(query)}|${viewbox}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items;
  const pending = inflight.get(key);
  if (pending) return pending;
  const promise = throttled(query, viewbox)
    .then((items) => {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(key, { at: Date.now(), items });
      return items;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

function exactStopAreaAnchor(query: string): { latitude: number; longitude: number } | null {
  const ds = loadDataset();
  const compactQuery = foldTr(query).replace(/\s+/g, "");
  if (compactQuery.length < 4) return null;
  const matchingStops = ds.stops.filter(
    (stop) => stop.folded.replace(/\s+/g, "") === compactQuery,
  );
  matchingStops.sort((a, b) => Number(STATION_MODES.has(b.mode)) - Number(STATION_MODES.has(a.mode)));
  const stop = matchingStops[0];
  return stop ? { latitude: stop.latitude, longitude: stop.longitude } : null;
}

function localViewbox(latitude: number, longitude: number, radiusMeters = 8_000): string {
  const latitudeDelta = radiusMeters / 111_320;
  const longitudeDelta = radiusMeters / (111_320 * Math.cos((latitude * Math.PI) / 180));
  return [
    longitude - longitudeDelta,
    latitude + latitudeDelta,
    longitude + longitudeDelta,
    latitude - latitudeDelta,
  ].join(",");
}

async function searchVenueNearStopArea(query: string): Promise<PlaceItem[]> {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [];

  const candidates: Array<{ area: string; venue: string }> = [];
  const maxAreaWords = Math.min(2, words.length - 1);
  for (let areaWords = maxAreaWords; areaWords >= 1; areaWords--) {
    candidates.push({
      area: words.slice(0, areaWords).join(" "),
      venue: words.slice(areaWords).join(" "),
    });
    candidates.push({
      area: words.slice(-areaWords).join(" "),
      venue: words.slice(0, -areaWords).join(" "),
    });
  }

  const seen = new Set<string>();
  for (const candidate of candidates) {
    const venue = candidate.venue.trim();
    const area = candidate.area.trim();
    const key = `${foldTr(area)}|${foldTr(venue)}`;
    if (!venue || seen.has(key)) continue;
    seen.add(key);
    const anchor = exactStopAreaAnchor(area);
    if (!anchor) continue;
    const matches = await searchPlacesOnline(
      venue,
      localViewbox(anchor.latitude, anchor.longitude, AREA_SEARCH_RADIUS_METERS),
    );
    const nearby = matches
      .map((place) => ({
        place,
        distance: haversineMeters(anchor.latitude, anchor.longitude, place.latitude, place.longitude),
      }))
      .filter(({ distance }) => distance <= AREA_SEARCH_RADIUS_METERS)
      .sort((a, b) => a.distance - b.distance)
      .map(({ place }) => place);
    if (nearby.length) return nearby;
  }
  return [];
}

// ------------------------------------------------------------------------ birleşik

const MIN_QUERY_LENGTH = 2;
const ONLINE_MIN_QUERY_LENGTH = 3;

export async function searchPlaces(rawQuery: string, limit: number, includePlaces = false): Promise<PlaceSearchResult> {
  const folded = foldTr(rawQuery);
  if (folded.length < MIN_QUERY_LENGTH) return { items: [], warning: null };

  const stops = searchStops(folded, limit, MODE_SEARCH_TERMS[folded]);
  let places: PlaceItem[] = [];
  let warning: string | null = null;
  if (includePlaces && folded.length >= ONLINE_MIN_QUERY_LENGTH) {
    try {
      places = await searchPlacesOnline(rawQuery.trim());
      if (places.length === 0) {
        places = await searchVenueNearStopArea(rawQuery.trim());
      }
    } catch (err) {
      logger.warn({ err }, "Yer araması (Nominatim) başarısız");
      warning = "Harita araması şu an çalışmıyor; yalnızca durak ve istasyon adları aranabiliyor.";
    }
  }

  // Normal durak aramasında eşleşen tüm hat türlerini döndür; harita yeri araması
  // ayrıca açıldıysa yer sonuçlarına en fazla beş sıra ayır.
  const placeItems = includePlaces ? places.slice(0, Math.min(5, limit)) : [];
  const stopLimit = Math.max(0, limit - placeItems.length);
  const items = [...placeItems, ...stops.slice(0, stopLimit)];
  return { items, warning };
}
