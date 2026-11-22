/**
 * İETT GTFS zip'ini API'nin okuduğu küçük (gzip'li JSON) dosyaya çevirir.
 *
 * Kullanım:
 *   pnpm --filter @workspace/scripts run build-gtfs                 # varsayılan kaynaktan indirir
 *   pnpm --filter @workspace/scripts run build-gtfs -- ./gtfs.zip   # yerel zip'ten
 *
 * Girdi zip'inde agency/calendar/routes/stops/trips/stop_times dosyaları (.txt) bulunmalıdır.
 * Resmi İBB portalı (data.ibb.gov.tr) Türkiye dışından açılmadığı için varsayılan kaynak,
 * aynı dosyaların GitHub'daki bir kopyasıdır.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const DEFAULT_ZIP_URL =
  "https://raw.githubusercontent.com/luna-cant-code/istanbul-gtfs/main/istanbul-gtfs.zip";
const SNAPSHOT_DATE = process.env["GTFS_SNAPSHOT_DATE"] ?? "2026-08-22";
const OFFICIAL_URL = "https://data.ibb.gov.tr/dataset/iett-gtfs-verisi";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(here, "../../artifacts/api-server/data/iett-gtfs.json.gz");

// ---------------------------------------------------------------- yardımcılar

const cp1252ToByte = new Map<string, number>();
{
  const decoder = new TextDecoder("windows-1252");
  for (let b = 0; b < 256; b++) {
    cp1252ToByte.set(decoder.decode(new Uint8Array([b])), b);
  }
}
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** "KADIKÃ–Y" gibi çift kodlanmış metni ("KADIKÖY") onarır; onarılamazsa aynen bırakır. */
function repairText(value: string): string {
  if (!/[\u0080-\uffff]/.test(value)) return value;
  const bytes: number[] = [];
  for (const ch of value) {
    let b = cp1252ToByte.get(ch);
    // Kaynakta bazı baytlar (ör. 0x9E) cp1252 karşılığı yerine C1 kontrol karakteri olarak kalmış.
    if (b === undefined) {
      const code = ch.codePointAt(0)!;
      if (code >= 0x80 && code <= 0x9f) b = code;
    }
    if (b === undefined) return value;
    bytes.push(b);
  }
  try {
    return strictUtf8.decode(new Uint8Array(bytes));
  } catch {
    return value;
  }
}

function clean(value: string | undefined): string {
  return repairText((value ?? "").trim()).replace(/\s+/g, " ");
}

function parseCsvLine(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

async function readCsv(zipPath: string, entry: string) {
  const child = spawn("unzip", ["-p", zipPath, entry], { stdio: ["ignore", "pipe", "inherit"] });
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const iterator = rl[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) throw new Error(`${entry} boş veya zip içinde yok`);
  const header = parseCsvLine(first.value.replace(/^\uFEFF/, "")).map((h) => h.trim());
  async function* rows(): AsyncGenerator<string[]> {
    for (;;) {
      const next = await iterator.next();
      if (next.done) return;
      if (next.value === "") continue;
      yield parseCsvLine(next.value);
    }
  }
  const index = Object.fromEntries(header.map((h, i) => [h, i]));
  return { header, index, rows: rows() };
}

function colIndex(index: Record<string, number>, name: string, entry: string): number {
  const i = index[name];
  if (i === undefined) throw new Error(`${entry} içinde '${name}' sütunu yok`);
  return i;
}

function parseGtfsTime(value: string | undefined): number | null {
  if (!value) return null;
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function resolveZip(arg: string | undefined): Promise<string> {
  if (arg && existsSync(arg)) return path.resolve(arg);
  const url = arg ?? DEFAULT_ZIP_URL;
  const target = path.join(tmpdir(), "iett-gtfs-source.zip");
  console.log(`İndiriliyor: ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`İndirme başarısız: HTTP ${res.status}`);
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  return target;
}

// ------------------------------------------------------------------- ana akış

interface VariantAcc {
  id: string;
  routeId: string;
  stops: number[];
  tripIds: string[];
  tripSvc: string[];
  tripTp: number[][];
}

async function main() {
  const zipPath = await resolveZip(process.argv.slice(2).find((a) => a !== "--"));
  console.log(`Kaynak zip: ${zipPath}`);

  // ---- calendar
  const services: Record<string, { name: string; days: number[]; start: string; end: string }> = {};
  {
    const csv = await readCsv(zipPath, "calendar.txt");
    const c = (n: string) => colIndex(csv.index, n, "calendar.txt");
    const dayCols = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    for await (const r of csv.rows) {
      const id = r[c("service_id")]!;
      const nameCol = csv.index["service_name"];
      services[id] = {
        name: nameCol !== undefined ? r[nameCol]! : id,
        days: dayCols.map((d) => Number(r[c(d)])),
        start: r[c("start_date")]!,
        end: r[c("end_date")]!,
      };
    }
  }

  // ---- stops
  const stopRows: Array<[string, string, string, string | null, number, number]> = [];
  const stopIndexById = new Map<string, number>();
  {
    const csv = await readCsv(zipPath, "stops.txt");
    const c = (n: string) => colIndex(csv.index, n, "stops.txt");
    for await (const r of csv.rows) {
      const id = r[c("stop_id")]!;
      const desc = clean(r[c("stop_desc")]);
      const dirMatch = /^direction:\s*(.+)$/i.exec(desc);
      const lat = Number(r[c("stop_lat")]);
      const lon = Number(r[c("stop_lon")]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      stopIndexById.set(id, stopRows.length);
      stopRows.push([
        id,
        (r[c("stop_code")] ?? "").trim(),
        clean(r[c("stop_name")]),
        dirMatch ? dirMatch[1]!.trim() : null,
        Math.round(lat * 1e6) / 1e6,
        Math.round(lon * 1e6) / 1e6,
      ]);
    }
  }
  console.log(`Durak: ${stopRows.length}`);

  // ---- routes
  const routeMeta = new Map<string, { line: string; name: string }>();
  {
    const csv = await readCsv(zipPath, "routes.txt");
    const c = (n: string) => colIndex(csv.index, n, "routes.txt");
    for await (const r of csv.rows) {
      routeMeta.set(r[c("route_id")]!, {
        line: clean(r[c("route_short_name")]).toLocaleUpperCase("en-US"),
        name: clean(r[c("route_long_name")]),
      });
    }
  }

  // ---- trips
  const tripMeta = new Map<string, { routeId: string; service: string; headsign: string | null; dir: number | null }>();
  {
    const csv = await readCsv(zipPath, "trips.txt");
    const c = (n: string) => colIndex(csv.index, n, "trips.txt");
    const dirCol = csv.index["direction_id"];
    const headCol = csv.index["trip_headsign"];
    for await (const r of csv.rows) {
      const dirRaw = dirCol !== undefined ? r[dirCol] : "";
      const head = headCol !== undefined ? clean(r[headCol]) : "";
      tripMeta.set(r[c("trip_id")]!, {
        routeId: r[c("route_id")]!,
        service: r[c("service_id")]!,
        headsign: head || null,
        dir: dirRaw === "0" || dirRaw === "1" ? Number(dirRaw) : null,
      });
    }
  }
  console.log(`Sefer (trips.txt): ${tripMeta.size}`);

  // ---- stop_times (akış halinde; seferler ardışık satırlarda olmalı)
  const variants = new Map<string, VariantAcc>();
  const variantsByRoute = new Map<string, VariantAcc[]>();
  const seenTrips = new Set<string>();
  let tripCount = 0;
  let droppedTrips = 0;
  let rowCount = 0;
  {
    const csv = await readCsv(zipPath, "stop_times.txt");
    const c = (n: string) => colIndex(csv.index, n, "stop_times.txt");
    const iTrip = c("trip_id");
    const iStop = c("stop_id");
    const iSeq = c("stop_sequence");
    const iArr = c("arrival_time");
    const iDep = c("departure_time");

    let currentTrip: string | null = null;
    let acc: Array<{ seq: number; stop: number; sec: number | null }> = [];

    const flush = () => {
      if (currentTrip === null || acc.length === 0) return;
      const meta = tripMeta.get(currentTrip);
      if (!meta) return;
      acc.sort((a, b) => a.seq - b.seq);
      const tp: number[] = [];
      let prev = -1;
      acc.forEach((x, pos) => {
        if (x.sec === null) return;
        const sec = Math.max(x.sec, prev);
        prev = sec;
        tp.push(pos, sec);
      });
      // Ara durak saatlerini hesaplayabilmek için en az iki saatli durak gerekir.
      if (tp.length < 4) {
        droppedTrips++;
        return;
      }
      const stops = acc.map((x) => x.stop);
      const list = variantsByRoute.get(meta.routeId) ?? [];
      let variant = list.find(
        (v) => v.stops.length === stops.length && v.stops.every((s, i) => s === stops[i]),
      );
      if (!variant) {
        variant = {
          id: list.length === 0 ? meta.routeId : `${meta.routeId}#${list.length + 1}`,
          routeId: meta.routeId,
          stops,
          tripIds: [],
          tripSvc: [],
          tripTp: [],
        };
        list.push(variant);
        variantsByRoute.set(meta.routeId, list);
        variants.set(variant.id, variant);
      }
      variant.tripIds.push(currentTrip);
      variant.tripSvc.push(meta.service);
      variant.tripTp.push(tp);
      tripCount++;
    };

    for await (const r of csv.rows) {
      rowCount++;
      const tripId = r[iTrip]!;
      if (tripId !== currentTrip) {
        flush();
        if (seenTrips.has(tripId)) throw new Error(`stop_times.txt ardışık değil: ${tripId} tekrar açıldı`);
        seenTrips.add(tripId);
        currentTrip = tripId;
        acc = [];
      }
      const stop = stopIndexById.get(r[iStop]!);
      if (stop === undefined) continue;
      acc.push({
        seq: Number(r[iSeq]),
        stop,
        sec: parseGtfsTime(r[iDep]) ?? parseGtfsTime(r[iArr]),
      });
    }
    flush();
  }
  console.log(
    `stop_times satırı: ${rowCount} | alınan sefer: ${tripCount} | atlanan sefer (saatli durağı eksik): ${droppedTrips} | güzergâh varyantı: ${variants.size}`,
  );

  // ---- çıktı
  const routesOut = [...variants.values()]
    .map((v) => {
      const meta = routeMeta.get(v.routeId);
      const firstName = stopRows[v.stops[0]!]![2];
      const lastName = stopRows[v.stops[v.stops.length - 1]!]![2];
      const firstTrip = tripMeta.get(v.tripIds[0]!)!;
      const order = v.tripIds.map((_, i) => i).sort((a, b) => v.tripTp[a]![1]! - v.tripTp[b]![1]!);
      return {
        id: v.id,
        line: meta?.line ?? v.routeId,
        name: meta?.name || `${firstName} - ${lastName}`,
        headsign: firstTrip.headsign,
        dir: firstTrip.dir,
        stops: v.stops,
        trips: {
          id: order.map((i) => v.tripIds[i]!),
          svc: order.map((i) => v.tripSvc[i]!),
          tp: order.map((i) => v.tripTp[i]!),
        },
      };
    })
    .sort((a, b) => a.line.localeCompare(b.line, "en") || a.id.localeCompare(b.id, "en", { numeric: true }));

  const starts = Object.values(services).map((s) => s.start).sort();
  const ends = Object.values(services).map((s) => s.end).sort();

  const output = {
    meta: {
      sourceName: "İETT GTFS Verisi (İBB Açık Veri Portalı)",
      sourceUrl: OFFICIAL_URL,
      snapshotDate: SNAPSHOT_DATE,
      validFrom: starts[0],
      validTo: ends[ends.length - 1],
      generatedAt: new Date().toISOString(),
    },
    services,
    stops: stopRows,
    routes: routesOut,
  };

  mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(output);
  const gz = gzipSync(json, { level: 9 });
  writeFileSync(OUT_PATH, gz);
  console.log(
    `Yazıldı: ${OUT_PATH} | JSON ${(json.length / 1e6).toFixed(1)} MB → gzip ${(gz.length / 1e6).toFixed(1)} MB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
