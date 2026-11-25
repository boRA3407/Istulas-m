import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { foldTr, haversineMeters, normalizeLineCode } from "./text";

/** Ulaşım türü. */
export type Mode = "bus" | "metrobus" | "metro" | "tram" | "funicular" | "cablecar" | "ferry" | "marmaray";

export interface Stop {
  index: number;
  id: string;
  /** Durak kodu (İETT durak kodu, `MET-…` metro istasyonu, `VAP-…` vapur iskelesi); garaj/park gibi yolcu almayan duraklarda boş. */
  code: string | null;
  name: string;
  direction: string | null;
  latitude: number;
  longitude: number;
  folded: string;
  /** Durağa uğrayan hatların ulaşım türü (karışıksa otobüs). */
  mode: Mode;
}

export interface Trip {
  id: string;
  service: string;
  /** [durak sırası, saniye, durak sırası, saniye, …] — yalnızca çizelgede saati olan duraklar. */
  tp: Int32Array;
  /** Kaynakta aynı saat verilen ardışık duraklara yapılan çalışma zamanı tahmini. */
  estimatedPositions?: Set<number>;
}

export interface Route {
  id: string;
  line: string;
  name: string;
  headsign: string | null;
  direction: number | null;
  mode: Mode;
  stops: Stop[];
  /** Seferlerdeki saati yayımlanmamış, hesaplanmış durak sıraları (tüm seferler için). */
  estimatedPositions: Set<number> | null;
  /** İstasyon bazında ilk/son saat; tam sefer çizelgesi olmayan kaynaklar için. */
  stationTimes: Array<{
    firstTrain: string;
    lastTrain: string;
    lastTrainAfterMidnight: boolean;
  }> | null;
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

/** Veri kaynağı: tek bir dosyadan yüklenen çizelge. */
export interface Source {
  name: string;
  url: string;
  snapshotDate: string;
  validFrom: string;
  validTo: string;
  modes: Mode[];
  /** Kaynağın kendi yayımladığı sınırlama notları. */
  notes: string[];
  stopCount: number;
  lineCount: number;
  tripCount: number;
}

export interface Dataset {
  sources: Source[];
  /** Tüm kaynakların kapsadığı en erken ve en geç tarih (YYYYMMDD). */
  validFrom: string;
  validTo: string;
  services: Service[];
  /** Kodu olsun olmasın tüm duraklar; `Stop.index` bu dizideki sıradır. */
  allStops: Stop[];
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
    notes?: string[];
  };
  services: Record<string, { name: string; days: number[]; start: string; end: string }>;
  /** [id, kod, ad, yön/hat, enlem, boylam, ulaşım türü]; eski dosyalarda ulaşım türü yok. */
  stops: Array<[string, string, string, string | null, number, number, Mode?]>;
  routes: Array<{
    id: string;
    line: string;
    name: string;
    headsign: string | null;
    dir: number | null;
    mode?: Mode;
    stops: number[];
    estimatedPos?: number[];
    stationTimes?: Array<{
      firstTrain: string;
      lastTrain: string;
      lastTrainAfterMidnight: boolean;
    }>;
    trips: { id: string[]; svc: string[]; tp: number[][] };
  }>;
}

interface SourceFile {
  file: string;
  /** Dosyada ulaşım türü yoksa, hat koduna göre belirlenir (İETT dosyası). */
  modeOfLine?: (line: string) => Mode;
  /** Başka bir kaynaktaki hat koduyla çakışan kodlar için yeni kod. */
  lineRenames?: Record<string, string>;
  buildCommand: string;
}

/** İETT'nin metrobüs hatları (D-100 / E-5 üzerindeki ayrı yollu hat); dosyada ayrı işaretlenmemiştir. */
const METROBUS_LINES = new Set(["34", "34A", "34AS", "34B", "34BZ", "34C", "34G", "34Z"]);

const SOURCE_FILES: SourceFile[] = [
  {
    file: "iett-gtfs.json.gz",
    // T2: Taksim–Tünel nostaljik tramvayı İETT işletir.
    modeOfLine: (line) => (METROBUS_LINES.has(line) ? "metrobus" : line === "T2" ? "tram" : "bus"),
    // İETT'nin Samandıra–Üsküdar besleme otobüsü "M5" kodunu taşır; Metro İstanbul M5 hattıyla çakışır.
    lineRenames: { M5: "M5-OTOBUS" },
    buildCommand: "pnpm --filter @workspace/scripts run build-gtfs",
  },
  { file: "metro.json.gz", buildCommand: "pnpm --filter @workspace/scripts run build-metro" },
  { file: "m11-first-last.json.gz", buildCommand: "pnpm --filter @workspace/scripts run build-m11" },
  { file: "marmaray.json.gz", buildCommand: "pnpm --filter @workspace/scripts run build-marmaray" },
  { file: "ferry.json.gz", buildCommand: "pnpm --filter @workspace/scripts run build-ferry" },
];

const DATA_DIR = path.resolve(__dirname, "../data");

let cached: Dataset | null = null;

function readRaw(source: SourceFile): RawDataset {
  const file = path.join(DATA_DIR, source.file);
  try {
    return JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as RawDataset;
  } catch (err) {
    throw new Error(`Çizelge veri dosyası okunamadı (${file}). Oluşturmak için: ${source.buildCommand}`, { cause: err });
  }
}

export function loadDataset(): Dataset {
  if (cached) return cached;

  const allStops: Stop[] = [];
  const stopModes: Array<Set<Mode>> = [];
  const routes: Route[] = [];
  const services: Service[] = [];
  const sources: Source[] = [];
  const occurrences = new Map<number, Occurrence[]>();
  const linesByCode = new Map<string, Route[]>();
  const lineSource = new Map<string, string>();
  const seenStopIds = new Set<string>();
  const seenRouteIds = new Set<string>();
  const seenServiceIds = new Set<string>();
  const seenCodes = new Set<string>();
  let tripCount = 0;

  for (const source of SOURCE_FILES) {
    const raw = readRaw(source);
    const stopOffset = allStops.length;
    const sourceModes = new Set<Mode>();
    const sourceLines = new Set<string>();
    let sourceTrips = 0;

    for (const [index, [id, code, name, direction, latitude, longitude, mode]] of raw.stops.entries()) {
      if (seenStopIds.has(id)) throw new Error(`${source.file}: durak kimliği başka bir kaynakta da var: ${id}`);
      seenStopIds.add(id);
      if (code) {
        if (seenCodes.has(code)) throw new Error(`${source.file}: durak kodu başka bir kaynakta da var: ${code}`);
        seenCodes.add(code);
      }
      allStops.push({
        index: stopOffset + index,
        id,
        code: code || null,
        name,
        direction,
        latitude,
        longitude,
        folded: foldTr(name),
        mode: mode ?? "bus",
      });
      stopModes.push(new Set());
    }

    for (const [id, service] of Object.entries(raw.services)) {
      if (seenServiceIds.has(id)) throw new Error(`${source.file}: servis kimliği başka bir kaynakta da var: ${id}`);
      seenServiceIds.add(id);
      services.push({ id, ...service });
    }

    for (const r of raw.routes) {
      if (seenRouteIds.has(r.id)) throw new Error(`${source.file}: güzergâh kimliği başka bir kaynakta da var: ${r.id}`);
      seenRouteIds.add(r.id);

      const rawLine = normalizeLineCode(r.line);
      const line = source.lineRenames?.[rawLine] ?? rawLine;
      const mode = r.mode ?? source.modeOfLine?.(rawLine);
      if (!mode) throw new Error(`${source.file}: ${r.id} güzergâhının ulaşım türü belirlenemedi`);
      const owner = lineSource.get(line);
      if (owner !== undefined && owner !== source.file) {
        throw new Error(`Hat kodu ${line} hem ${owner} hem ${source.file} içinde var; yeniden adlandırma ekleyin.`);
      }
      lineSource.set(line, source.file);
      sourceLines.add(line);
      sourceModes.add(mode);

      const stops = r.stops.map((i) => allStops[stopOffset + i]!);
      const cumulative = new Float64Array(stops.length);
      for (let i = 1; i < stops.length; i++) {
        const a = stops[i - 1]!;
        const b = stops[i]!;
        cumulative[i] = cumulative[i - 1]! + haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude);
      }

      const trips: Trip[] = r.trips.id.map((id, i) => {
        const tp = Int32Array.from(r.trips.tp[i]!);
        const estimatedPositions = new Set<number>();
        // Metro İstanbul'un bazı kısa hatlarında (özellikle füniküler) her iki
        // istasyon için aynı saat yayımlanıyor. Bu saati aynen kullanmak, araç
        // yolculuğunu sıfır dakika gösterir ve sonraki aktarmaları yanlış seçer.
        for (let p = 2; p < tp.length; p += 2) {
          const previousPosition = tp[p - 2]!;
          const position = tp[p]!;
          if (tp[p + 1]! > tp[p - 1]!) continue;
          const previousStop = stops[previousPosition]!;
          const stop = stops[position]!;
          const distance = haversineMeters(
            previousStop.latitude,
            previousStop.longitude,
            stop.latitude,
            stop.longitude,
          );
          const minimumRunSeconds = Math.max(mode === "funicular" ? 120 : 60, Math.ceil(distance / 8));
          tp[p + 1] = tp[p - 1]! + minimumRunSeconds;
          estimatedPositions.add(position);
        }
        return {
          id,
          service: r.trips.svc[i]!,
          tp,
          ...(estimatedPositions.size ? { estimatedPositions } : {}),
        };
      });
      sourceTrips += trips.length;

      const byService = new Map<string, Trip[]>();
      for (const trip of trips) {
        const list = byService.get(trip.service);
        if (list) list.push(trip);
        else byService.set(trip.service, [trip]);
      }

      const route: Route = {
        id: r.id,
        line,
        name: r.name,
        headsign: r.headsign,
        direction: r.dir,
        mode,
        stops,
        estimatedPositions: r.estimatedPos?.length ? new Set(r.estimatedPos) : null,
        stationTimes: r.stationTimes ?? null,
        cumulative,
        trips,
        byService,
      };

      stops.forEach((stop, pos) => {
        stopModes[stop.index]!.add(mode);
        const list = occurrences.get(stop.index);
        if (list) list.push({ route, pos });
        else occurrences.set(stop.index, [{ route, pos }]);
      });

      const lineRoutes = linesByCode.get(route.line);
      if (lineRoutes) lineRoutes.push(route);
      else linesByCode.set(route.line, [route]);

      routes.push(route);
    }

    tripCount += sourceTrips;
    sources.push({
      name: raw.meta.sourceName,
      url: raw.meta.sourceUrl,
      snapshotDate: raw.meta.snapshotDate,
      validFrom: raw.meta.validFrom,
      validTo: raw.meta.validTo,
      modes: [...sourceModes],
      notes: raw.meta.notes ?? [],
      stopCount: raw.stops.filter(([, code]) => code).length,
      lineCount: sourceLines.size,
      tripCount: sourceTrips,
    });
  }

  // Durağın türü: uğrayan hatların hepsi aynı türdeyse o tür, karışıksa otobüs; hiç hat uğramıyorsa kaynağın verdiği.
  for (const stop of allStops) {
    const modes = stopModes[stop.index]!;
    if (modes.size === 1) stop.mode = [...modes][0]!;
    else if (modes.size > 1) stop.mode = "bus";
  }

  const collator = new Intl.Collator("tr");
  const coded = allStops
    .filter((s) => s.code !== null)
    .sort((a, b) => collator.compare(a.name, b.name) || a.code!.localeCompare(b.code!, "en", { numeric: true }));
  const stopsByCode = new Map(coded.map((s) => [s.code!, s]));

  const lineCodes = [...linesByCode.keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  cached = {
    sources,
    validFrom: sources.map((s) => s.validFrom).reduce((a, b) => (a < b ? a : b)),
    validTo: sources.map((s) => s.validTo).reduce((a, b) => (a > b ? a : b)),
    services,
    allStops,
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
export function secondsAt(route: Route, trip: Trip, pos: number): number {
  const tp = trip.tp;
  const n = tp.length / 2;
  for (let i = 0; i < n; i++) {
    const p = tp[2 * i]!;
    const s = tp[2 * i + 1]!;
    if (p === pos) return s;
    if (p > pos) {
      if (i === 0) return s;
      const p0 = tp[2 * (i - 1)]!;
      const s0 = tp[2 * (i - 1) + 1]!;
      const span = route.cumulative[p]! - route.cumulative[p0]!;
      const ratio = span > 0 ? (route.cumulative[pos]! - route.cumulative[p0]!) / span : (pos - p0) / (p - p0);
      return s0 + (s - s0) * ratio;
    }
  }
  return tp[2 * (n - 1) + 1]!;
}

/**
 * `secondsAt` ile aynı saati verir ve değerin çizelgeden birebir mi geldiğini söyler:
 * çizelgede saati olmayan duraklar ya da güzergâhın `estimatedPositions` ile işaretlediği duraklar tahmini sayılır.
 */
export function timeAt(route: Route, trip: Trip, pos: number): { seconds: number; estimated: boolean } {
  const tp = trip.tp;
  let published = false;
  for (let i = 0; i < tp.length; i += 2) {
    if (tp[i] === pos) {
      published = true;
      break;
    }
  }
  return {
    seconds: secondsAt(route, trip, pos),
    estimated:
      !published ||
      (route.estimatedPositions?.has(pos) ?? false) ||
      (trip.estimatedPositions?.has(pos) ?? false),
  };
}
