/**
 * Metro İstanbul (metro, tramvay, füniküler, teleferik) çizelgesini API'nin okuduğu dosyaya çevirir.
 *
 * Kullanım:
 *   pnpm --filter @workspace/scripts run build-metro                 # bugünün tarihiyle
 *   METRO_SNAPSHOT_DATE=2026-11-22 pnpm --filter @workspace/scripts run build-metro
 *
 * Kaynak: Metro İstanbul mobil uygulamasının kullandığı resmi API
 *   https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile
 * Her istasyon, yön ve gün tipi (hafta içi / cumartesi / pazar) için o istasyondan tüm gün kalkış saatleri alınır;
 * aynı seferin ardışık istasyonlardaki saatleri eşleştirilerek GTFS benzeri seferler kurulur.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  addDaysIso,
  compactDate,
  fold,
  type Mode,
  type RawDataset,
  type RawRoute,
  type RawService,
  type RawStop,
} from "./lib/raw-dataset.js";

const BASE = "https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile";
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(here, "../../artifacts/api-server/data/metro.json.gz");

const SNAPSHOT_DATE = process.env["METRO_SNAPSHOT_DATE"] ?? new Date().toISOString().slice(0, 10);
const VALID_DAYS = 120;
const CONCURRENCY = 6;

// ---------------------------------------------------------------------- API

interface ApiResponse<T> {
  Success: boolean;
  Error: { Message?: string } | null;
  Data: T;
}

/** API, istasyonun o yönde hizmet almadığı durumlarda "Index was out of range" hatası döndürür. */
class NotServedError extends Error {}

async function call<T>(pathname: string, body?: unknown): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${BASE}/${pathname}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (iett-rota build script)" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ApiResponse<T>;
      if (!json.Success) {
        const message = json.Error?.Message ?? "Success=false";
        if (message.startsWith("Index was out of range")) throw new NotServedError(message);
        throw new Error(message);
      }
      return json.Data;
    } catch (err) {
      if (err instanceof NotServedError) throw err;
      lastError = err;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw new Error(`${pathname} çağrısı başarısız`, { cause: lastError });
}

interface ApiLine {
  Id: number;
  Name: string;
  LongDescription: string;
  IsActive: boolean;
}
interface ApiStation {
  Id: number;
  Name: string;
  LineId: number;
  LineName: string;
  Description: string;
  Order: number;
  DetailInfo: { Latitude: string; Longitude: string } | null;
}
interface ApiDirection {
  LineId: number;
  LineName: string;
  DirectionId: number;
  DirectionName: string;
  DirectionValue: number;
}
interface ApiTimeTable {
  FirstStation: string;
  LastStation: string;
  TimeInfos: { Times: string[] };
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

// ------------------------------------------------------------------ yardımcılar

function modeOf(lineName: string): Mode {
  if (/^TF\d/i.test(lineName)) return "cablecar";
  if (/^F\d/i.test(lineName)) return "funicular";
  if (/^T\d/i.test(lineName)) return "tram";
  if (/^M\d/i.test(lineName)) return "metro";
  throw new Error(`Bilinmeyen hat türü: ${lineName}`);
}

function nextDow(isoDate: string, dow: number): string {
  for (let i = 1; i <= 7; i++) {
    const d = addDaysIso(isoDate, i);
    if (new Date(`${d}T00:00:00Z`).getUTCDay() === dow) return d;
  }
  throw new Error("beklenmeyen");
}

/** "HH:MM" listesini gün başından saniyeye çevirir; gece yarısını geçince 24 saat ekler. */
function toSeconds(times: string[]): number[] {
  const out: number[] = [];
  let offset = 0;
  let prev = -1;
  for (const t of times) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
    if (!m) throw new Error(`Geçersiz saat: ${t}`);
    const s = Number(m[1]) * 3600 + Number(m[2]) * 60;
    if (prev >= 0 && s + offset < prev) offset += 86400;
    out.push(s + offset);
    prev = s + offset;
  }
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/**
 * Ardışık iki istasyonun saat listelerini eşleştirir (trenler birbirini geçmez).
 * Dönen dizi, B'nin her saati için A'daki karşılığının indeksidir (-1: eşleşme yok, sefer burada başlıyor).
 */
function matchLists(a: number[], b: number[]): { matchOfB: number[]; legSeconds: number } {
  const diffs: number[] = [];
  let k = 0;
  for (const t of a) {
    while (k < b.length && b[k]! < t) k++;
    if (k >= b.length) break;
    diffs.push(b[k]! - t);
    k++;
  }
  const leg = diffs.length ? median(diffs) : 120;
  const tol = 90;
  const matchOfB = new Array<number>(b.length).fill(-1);
  k = 0;
  for (let j = 0; j < a.length; j++) {
    const lo = a[j]! + leg - tol;
    const hi = a[j]! + leg + tol;
    while (k < b.length && b[k]! < lo) k++;
    if (k < b.length && b[k]! <= hi) {
      matchOfB[k] = j;
      k++;
    }
  }
  return { matchOfB, legSeconds: leg };
}

interface TripAcc {
  tp: number[];
}

/** İstasyon sırasına göre saat listelerinden seferler kurar. */
function chainTrips(perStation: number[][]): TripAcc[] {
  const all: TripAcc[] = [];
  let prevIndex = -1;
  let prevTrips: TripAcc[] = [];
  perStation.forEach((times, i) => {
    if (times.length === 0) return;
    const current: TripAcc[] = new Array(times.length);
    if (prevIndex < 0) {
      times.forEach((t, k) => {
        const trip = { tp: [i, t] };
        all.push(trip);
        current[k] = trip;
      });
    } else {
      const prevTimes = perStation[prevIndex]!;
      const { matchOfB } = matchLists(prevTimes, times);
      times.forEach((t, k) => {
        const j = matchOfB[k]!;
        if (j >= 0) {
          const trip = prevTrips[j]!;
          trip.tp.push(i, t);
          current[k] = trip;
        } else {
          const trip = { tp: [i, t] };
          all.push(trip);
          current[k] = trip;
        }
      });
    }
    prevIndex = i;
    prevTrips = current;
  });
  return all.filter((t) => t.tp.length >= 4);
}

// ------------------------------------------------------------------- ana akış

const DAY_TYPES = [
  { key: "wd", name: "Hafta içi", dow: 3, days: [1, 1, 1, 1, 1, 0, 0] },
  { key: "sa", name: "Cumartesi", dow: 6, days: [0, 0, 0, 0, 0, 1, 0] },
  { key: "su", name: "Pazar", dow: 0, days: [0, 0, 0, 0, 0, 0, 1] },
] as const;

async function main() {
  console.log(`Metro İstanbul çizelgesi indiriliyor (anlık görüntü tarihi: ${SNAPSHOT_DATE})`);
  const lines = (await call<ApiLine[]>("V2/GetLines")).filter((l) => l.IsActive !== false);
  const stations = await call<ApiStation[]>("V2/GetStations");
  console.log(`Hat: ${lines.length} | istasyon: ${stations.length}`);

  const sampleDates = DAY_TYPES.map((d) => ({ ...d, date: nextDow(SNAPSHOT_DATE, d.dow) }));
  console.log("Örnek günler:", sampleDates.map((d) => `${d.name}=${d.date}`).join(", "));

  const stops: RawStop[] = [];
  const stopIndexByStation = new Map<number, number>();
  const routes: RawRoute[] = [];
  const services: Record<string, RawService> = {};
  for (const d of DAY_TYPES) {
    services[`metro-${d.key}`] = {
      name: `Metro İstanbul · ${d.name}`,
      days: [...d.days],
      start: compactDate(SNAPSHOT_DATE),
      end: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
    };
  }

  for (const line of lines) {
    const mode = modeOf(line.Name);
    const lineStations = stations.filter((s) => s.LineId === line.Id).sort((a, b) => a.Order - b.Order);
    if (lineStations.length < 2) {
      console.warn(`Atlandı (istasyon yok): ${line.Name}`);
      continue;
    }
    for (const s of lineStations) {
      if (!s.DetailInfo) throw new Error(`Koordinat yok: ${line.Name} ${s.Description}`);
      const lat = Number(s.DetailInfo.Latitude);
      const lon = Number(s.DetailInfo.Longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error(`Koordinat geçersiz: ${line.Name} ${s.Description}`);
      stopIndexByStation.set(s.Id, stops.length);
      stops.push([
        `metro-${s.Id}`,
        `MET-${s.Id}`,
        s.Description.trim().toLocaleUpperCase("tr-TR"),
        line.Name,
        Math.round(lat * 1e6) / 1e6,
        Math.round(lon * 1e6) / 1e6,
        mode,
      ]);
    }

    const directions = (await call<ApiDirection[]>(`V2/GetDirectionById/${line.Id}`)).sort(
      (a, b) => a.DirectionValue - b.DirectionValue,
    );
    const stationNames = lineStations.map((s) => fold(s.Description));
    const indexOfName = (name: string | undefined): number => {
      if (!name) return -1;
      const exact = stationNames.indexOf(name);
      if (exact >= 0) return exact;
      const squash = (v: string) => v.replaceAll(" ", "");
      const included = stationNames.findIndex(
        (n) => n.includes(name) || name.includes(n) || squash(n).includes(squash(name)) || squash(name).includes(squash(n)),
      );
      if (included >= 0) return included;
      // Yön adı ile istasyon adı farklı yazılmış olabilir (ör. "Rumeli Hisarüstü" / "Boğaziçi Üniv./Hisarüstü").
      const words = new Set(name.split(" "));
      const scores = stationNames.map((n) => n.split(" ").filter((w) => words.has(w)).length);
      const best = Math.max(...scores);
      return best > 0 && scores.indexOf(best) === scores.lastIndexOf(best) ? scores.indexOf(best) : -1;
    };

    for (const dir of directions) {
      const [fromRaw, toRaw] = dir.DirectionName.split("->").map((s) => fold(s));
      const fromIndex = indexOfName(fromRaw);
      const toIndex = indexOfName(toRaw);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
        throw new Error(`Yön sırası belirlenemedi: ${line.Name} "${dir.DirectionName}"`);
      }
      const ascending = fromIndex < toIndex;
      const ordered = ascending ? lineStations : [...lineStations].reverse();

      // Gün tiplerine göre, istasyon sırasıyla saat listeleri (hizmet vermeyen istasyon: boş liste).
      const perDay = new Map<string, number[][]>();
      for (const day of sampleDates) {
        const perStation = await pool(ordered, CONCURRENCY, async (station) => {
          try {
            const data = await call<ApiTimeTable[]>("V3/GetTimeTable", {
              boardingStationId: station.Id,
              directionId: dir.DirectionId,
              dateTime: `${day.date}T00:00:00`,
            });
            return toSeconds(data[0]?.TimeInfos?.Times ?? []);
          } catch (err) {
            if (err instanceof NotServedError) return [];
            throw err;
          }
        });
        perDay.set(day.key, perStation);
      }

      // Yalnızca bu yönde hiç saati olan istasyonlar güzergâha girer.
      const served = ordered.map((_, i) => [...perDay.values()].some((p) => p[i]!.length > 0));
      const routeStations = ordered.filter((_, i) => served[i]);
      if (routeStations.length < 2) {
        console.warn(`Atlandı (yeterli istasyon yok): ${line.Name} ${dir.DirectionName}`);
        continue;
      }
      const skipped = ordered.filter((_, i) => !served[i]).map((s) => s.Description);
      if (skipped.length) console.log(`  ${line.Name} ${dir.DirectionName}: hizmet vermeyen istasyon: ${skipped.join(", ")}`);

      const trips: { id: string; svc: string; tp: number[] }[] = [];
      for (const day of sampleDates) {
        const perStation = perDay.get(day.key)!.filter((_, i) => served[i]);
        const chained = chainTrips(perStation);
        const longest = Math.max(...perStation.map((t) => t.length));
        console.log(`${line.Name} ${dir.DirectionName} · ${day.name}: ${chained.length} sefer (en çok saat: ${longest})`);
        chained.forEach((trip, n) => {
          trips.push({ id: `metro-${dir.DirectionId}-${day.key}-${n + 1}`, svc: `metro-${day.key}`, tp: trip.tp });
        });
      }
      trips.sort((a, b) => a.tp[1]! - b.tp[1]!);

      const first = routeStations[0]!.Description.trim();
      const last = routeStations[routeStations.length - 1]!.Description.trim();
      routes.push({
        id: `metro-${dir.DirectionId}`,
        line: line.Name,
        name: `${first.toLocaleUpperCase("tr-TR")} - ${last.toLocaleUpperCase("tr-TR")}`,
        headsign: last.toLocaleUpperCase("tr-TR"),
        dir: dir.DirectionValue === 0 || dir.DirectionValue === 1 ? dir.DirectionValue : null,
        mode,
        stops: routeStations.map((s) => stopIndexByStation.get(s.Id)!),
        trips: { id: trips.map((t) => t.id), svc: trips.map((t) => t.svc), tp: trips.map((t) => t.tp) },
      });
    }
  }

  const output: RawDataset = {
    meta: {
      sourceName: "Metro İstanbul (resmi mobil API)",
      sourceUrl: "https://www.metro.istanbul",
      snapshotDate: SNAPSHOT_DATE,
      validFrom: compactDate(SNAPSHOT_DATE),
      validTo: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
      generatedAt: new Date().toISOString(),
      modes: ["metro", "tram", "funicular", "cablecar"],
      notes: [
        "Metro, tramvay (T1, T3, T4, T5), füniküler (F1, F4) ve teleferik (TF1, TF2) hatları Metro İstanbul'un yayımladığı istasyon kalkış saatlerinden kurulmuştur.",
        "Çizelge hafta içi, cumartesi ve pazar için ayrı alınmıştır; resmi tatil ve özel günlerde saatler farklı olabilir.",
        "T2 (nostaljik tramvay, İETT verisinde) bu kaynağın dışındadır; Marmaray ayrı bir veri kaynağından yüklenir.",
      ],
    },
    services,
    stops,
    routes,
  };

  mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(output);
  const gz = gzipSync(json, { level: 9 });
  writeFileSync(OUT_PATH, gz);
  const tripCount = routes.reduce((n, r) => n + r.trips.id.length, 0);
  console.log(
    `Yazıldı: ${OUT_PATH} | ${stops.length} durak, ${routes.length} güzergâh, ${tripCount} sefer | JSON ${(json.length / 1e6).toFixed(1)} MB → gzip ${(gz.length / 1e6).toFixed(2)} MB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
