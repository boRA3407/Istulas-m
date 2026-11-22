/**
 * Şehir Hatları vapur çizelgesini API'nin okuduğu dosyaya çevirir.
 *
 * Kullanım:
 *   pnpm --filter @workspace/scripts run build-ferry
 *
 * Girdi: scripts/data/sehir-hatlari-2026-kis/*.md — sehirhatlari.istanbul/en/timetables altındaki hat sayfalarının
 * (kış tarifesi, 7 Eylül 2026 – 27 Haziran 2027) markdown dökümü. Site Cloudflare arkasında olduğu için
 * dosyalar tarayıcı benzeri bir getirici ile indirilip depoya konmuştur; yenilemek için aynı adreslerden
 * dosyaları tazeleyip bu betiği yeniden çalıştırın.
 *
 * Sayfalarda üç tablo biçimi var:
 *  1. Sefer tablosu: sütunlar iskeleler, satırlar seferler (iskeleye kalkış saati, "-" = uğramaz).
 *  2. Tek iskeleli listeler, aynı hatta birden fazla iskele için art arda gelir (ör. Kadıköy / Karaköy / Eminönü);
 *     satırlar aynı seferin iskelelerdeki saatleridir.
 *  3. Tek iskeleli listeler, iki iskeleli hatlarda her iskele ayrı sekmededir; liste o iskeleden karşı iskeleye
 *     kalkışlardır. Varış saati yayımlanmadığı için mesafeden hesaplanır ve tahmini olarak işaretlenir.
 * Satırlardaki yıldızlar (*, **) tablo başlığındaki açıklamaya göre gün tipine çevrilir.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { compactDate, fold, type RawDataset, type RawRoute, type RawService, type RawStop } from "./lib/raw-dataset.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const IN_DIR = path.resolve(here, "../data/sehir-hatlari-2026-kis");
const OUT_PATH = path.resolve(here, "../../artifacts/api-server/data/ferry.json.gz");

const SNAPSHOT_DATE = process.env["FERRY_SNAPSHOT_DATE"] ?? new Date().toISOString().slice(0, 10);
const VALID_FROM = "2026-09-07";
const VALID_TO = "2027-06-27";

// ---------------------------------------------------------------------- iskeleler

/**
 * İskele konumları OpenStreetMap'teki iskele noktalarından alınmıştır (yaklaşık, ~100–200 m).
 * Kadıköy'ün eski ve yeni iskeleleri tek durak olarak birleştirilmiştir.
 */
const PIERS: Record<string, { name: string; lat: number; lon: number }> = {
  kadikoy: { name: "Kadıköy", lat: 40.9929, lon: 29.0225 },
  karakoy: { name: "Karaköy", lat: 41.0215, lon: 28.9762 },
  eminonu: { name: "Eminönü", lat: 41.0176, lon: 28.9751 },
  uskudar: { name: "Üsküdar", lat: 41.0281, lon: 29.0154 },
  besiktas: { name: "Beşiktaş", lat: 41.04, lon: 29.0057 },
  kabatas: { name: "Kabataş", lat: 41.0331, lon: 28.9935 },
  moda: { name: "Moda", lat: 40.9789, lon: 29.0252 },
  bostanci: { name: "Bostancı", lat: 40.9516, lon: 29.0943 },
  kuzguncuk: { name: "Kuzguncuk", lat: 41.0369, lon: 29.0298 },
  cengelkoy: { name: "Çengelköy", lat: 41.051, lon: 29.0515 },
  beylerbeyi: { name: "Beylerbeyi", lat: 41.045, lon: 29.0446 },
  "anadolu-hisari": { name: "Anadolu Hisarı", lat: 41.0832, lon: 29.0667 },
  kucuksu: { name: "Küçüksu", lat: 41.0796, lon: 29.0654 },
  asiyan: { name: "Aşiyan", lat: 41.0811, lon: 29.0549 },
  kandilli: { name: "Kandilli", lat: 41.0746, lon: 29.0582 },
  bebek: { name: "Bebek", lat: 41.0763, lon: 29.0445 },
  arnavutkoy: { name: "Arnavutköy", lat: 41.0668, lon: 29.0434 },
  emirgan: { name: "Emirgan", lat: 41.103, lon: 29.0562 },
  kanlica: { name: "Kanlıca", lat: 41.1003, lon: 29.0652 },
  istinye: { name: "İstinye", lat: 41.1133, lon: 29.0612 },
  cubuklu: { name: "Çubuklu", lat: 41.1085, lon: 29.0819 },
  pasabahce: { name: "Paşabahçe", lat: 41.1167, lon: 29.0933 },
  beykoz: { name: "Beykoz", lat: 41.1343, lon: 29.0902 },
  buyukdere: { name: "Büyükdere", lat: 41.1618, lon: 29.0475 },
  sariyer: { name: "Sarıyer", lat: 41.1663, lon: 29.0576 },
  "rumeli-kavagi": { name: "Rumeli Kavağı", lat: 41.1816, lon: 29.0752 },
  "anadolu-kavagi": { name: "Anadolu Kavağı", lat: 41.1734, lon: 29.0879 },
  ortakoy: { name: "Ortaköy", lat: 41.0472, lon: 29.0257 },
  kasimpasa: { name: "Kasımpaşa", lat: 41.0303, lon: 28.9661 },
  fener: { name: "Fener", lat: 41.031, lon: 28.9526 },
  balat: { name: "Balat", lat: 41.0348, lon: 28.9493 },
  ayvansaray: { name: "Ayvansaray", lat: 41.0408, lon: 28.9449 },
  haskoy: { name: "Hasköy", lat: 41.0406, lon: 28.9491 },
  sutluce: { name: "Sütlüce", lat: 41.0466, lon: 28.9406 },
  eyupsultan: { name: "Eyüpsultan", lat: 41.0472, lon: 28.9378 },
  buyukada: { name: "Büyükada", lat: 40.8756, lon: 29.128 },
  heybeliada: { name: "Heybeliada", lat: 40.8769, lon: 29.1018 },
  burgazada: { name: "Burgazada", lat: 40.8811, lon: 29.0703 },
  kinaliada: { name: "Kınalıada", lat: 40.9106, lon: 29.0557 },
  maltepe: { name: "Maltepe", lat: 40.9182, lon: 29.1284 },
  tuzla: { name: "Tuzla", lat: 40.8148, lon: 29.3018 },
  pendik: { name: "Pendik", lat: 40.8746, lon: 29.2362 },
  "sedef-adasi": { name: "Sedef Adası", lat: 40.8514, lon: 29.1439 },
};

const squash = (value: string) => fold(value).replaceAll(" ", "");
const PIER_BY_KEY = new Map<string, string>();
for (const [slug, pier] of Object.entries(PIERS)) PIER_BY_KEY.set(squash(pier.name), slug);
PIER_BY_KEY.set("ahisari", "anadolu-hisari");

function pierFromHeader(raw: string): string {
  const cleaned = raw.replaceAll("*", "").replaceAll("\\", "").replace(/\(.*?\)/g, "").replace(/<br>/g, " ").trim();
  const slug = PIER_BY_KEY.get(squash(cleaned));
  if (!slug) throw new Error(`Bilinmeyen iskele: "${raw}"`);
  return slug;
}

// ------------------------------------------------------------------ hat listesi

/** Hat kodları (arayüzde rozet olarak görünür): sayfa dosya adı → kod. */
const LINES: Record<string, string> = {
  "kadikoy-halic-line-2017": "KAD-HAL",
  "bostanci-moda-karakoy-kabatas-line-2024": "BOS-KAB",
  "cengelkoy-kuzguncuk-besiktas-kabatas-line-2021": "CEN-KAB",
  "besiktas-halic-line-2019": "BES-HAL",
  "uskudar-asiyan-2015": "USK-ASI",
  "asiyan-anadolu-hisari-kucuksu-circuit-line-2014": "ASI-KUC",
  "uskudarhalic-hatti-37": "USK-HAL",
  "kadikoy-karakoy-besiktas-768": "KAD-BES-GECE",
  "kadikoy-besiktas-165": "KAD-BES",
  "uskudar-karakoy-eminonu-164": "USK-EMI",
  "kadikoy-karakoy-eminonu-163": "KAD-EMI",
  "kadikoy-kabatas-766": "KAD-KAB",
  "istinye-cubuklu-3598": "IST-CUB",
  "ortakoy-besiktas-eminonu-2078": "ORT-EMI",
  "beykoz-sariyer-767": "BEY-SAR",
  "bebek-emirgan-595": "BEB-EMI",
  "kucuksu-istinye-175": "KUC-IST",
  "rumeli-kavagi-eminonu-174": "RUM-EMI",
  "ortakoy-uskudar-kadikoy-173": "ORT-KAD",
  "anadolu-kavagi-uskudar-172": "ANA-USK",
  "kadikoy-sariyer-171": "KAD-SAR",
  "cengelkoy-istinye-170": "CEN-IST",
  "kucuksu-besiktas-kabatas-169": "KUC-KAB",
  "anadolu-kavagi-rumeli-kavagi-sariyer-168": "ANA-SAR",
  "to-bosphorus-from-bosphorus-167": "BOGAZ",
  "tuzla-pendik-buyukada-line-3373": "TUZ-BUY",
  "maltepe-buyukada-heybeliada-burgazada-kinaliada-lines-2020": "MAL-ADA",
  "buyukada-sedef-adasi-line-895": "BUY-SED",
  "bostanci-adalar-circuit-line-770": "BOS-ADA",
  "adalar-besiktas-769": "ADA-BES",
  "kabatas-adalar-177": "KAB-ADA",
};

// -------------------------------------------------------------------- gün tipleri

/** Pazartesi…pazar */
type Mask = [boolean, boolean, boolean, boolean, boolean, boolean, boolean];

const WEEKDAYS: Mask = [true, true, true, true, true, false, false];
const SATURDAY: Mask = [false, false, false, false, false, true, false];
const SUNDAY: Mask = [false, false, false, false, false, false, true];
const ALL: Mask = [true, true, true, true, true, true, true];
const NIGHTS: Mask = [false, false, false, false, true, true, false]; // Cuma→Cumartesi ve Cumartesi→Pazar geceleri

const union = (...masks: Mask[]): Mask => ALL.map((_, i) => masks.some((m) => m[i])) as Mask;
const intersect = (a: Mask, b: Mask): Mask => a.map((v, i) => v && b[i]) as Mask;
const without = (a: Mask, b: Mask): Mask => a.map((v, i) => v && !b[i]) as Mask;
const maskKey = (m: Mask) => m.map((v) => (v ? "1" : "0")).join("");

function baseMask(title: string): Mask {
  const t = title.toLowerCase();
  if (t.includes("night")) return NIGHTS;
  if (t.includes("every")) return ALL;
  if (t.includes("weekday") && t.includes("saturday")) return union(WEEKDAYS, SATURDAY);
  if (t.includes("saturday") && t.includes("sunday")) return union(SATURDAY, SUNDAY);
  if (t.includes("weekday")) return WEEKDAYS;
  if (t.includes("sunday")) return SUNDAY;
  if (t.includes("saturday")) return SATURDAY;
  throw new Error(`Gün tipi anlaşılamadı: "${title}"`);
}

/** Bir açıklama cümlesinin (örn. "Sunday and public holidays are not made") günlere etkisi. */
function applyRule(text: string, mask: Mask): Mask {
  const t = text.toLowerCase();
  const mentioned: Mask[] = [];
  if (/weekday/.test(t)) mentioned.push(WEEKDAYS);
  if (/saturday/.test(t)) mentioned.push(SATURDAY);
  if (/sunday|holiday/.test(t)) mentioned.push(SUNDAY);
  if (mentioned.length === 0) return mask; // bilgi notu (iskele, yolcu alma vb.)
  const days = union(...mentioned);
  return /\bnot\b|n't/.test(t) ? without(mask, days) : intersect(mask, days);
}

interface Caption {
  base: Mask;
  /** yıldız sayısı → açıklama */
  rules: Map<number, string>;
}

function parseCaption(raw: string): Caption {
  const text = raw.trim().replace(/^\|/, "").replace(/\|$/, "");
  const segments = text
    .split("<br>")
    .map((s) => s.replaceAll("**", "").trim())
    .filter(Boolean);
  if (segments.length === 0) throw new Error(`Boş tablo başlığı: ${raw}`);
  let base = baseMask(segments[0]!);
  const rules = new Map<number, string>();
  for (const segment of segments.slice(1)) {
    const m = /^((?:\\*\*)+)\s*(.*)$/.exec(segment);
    if (m) rules.set(m[1]!.replaceAll("\\", "").length, m[2]!);
    else base = applyRule(segment, base);
  }
  return { base, rules };
}

// ------------------------------------------------------------------------ tablolar

interface Cell {
  seconds: number | null;
  stars: number;
}

function parseCell(raw: string): Cell | undefined {
  const text = raw.replaceAll("\u00a0", " ").replaceAll("\\", "").trim();
  const stars = (text.match(/\*/g) ?? []).length;
  const plain = text.replaceAll("*", "").trim();
  if (plain === "-" || plain === "") return { seconds: null, stars };
  const m = /^\(?(\d{1,2}):(\d{2})\)?$/.exec(plain);
  if (!m) return undefined;
  return { seconds: Number(m[1]) * 3600 + Number(m[2]) * 60, stars };
}

const splitRow = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");

interface Table {
  caption: Caption;
  piers: string[];
  rows: Cell[][];
}

interface Tab {
  tables: Table[];
}

function parsePage(markdown: string, file: string): Tab[] {
  const start = markdown.indexOf("\nUpdate\n");
  if (start < 0) throw new Error(`${file}: "Update" işareti yok`);
  const lines = markdown.slice(start).split("\n");
  const tabs: Tab[] = [{ tables: [] }];
  let block: string[] = [];
  const flush = () => {
    if (block.length >= 3) {
      const caption = parseCaption(block[0]!);
      const piers = splitRow(block[1]!).map(pierFromHeader);
      const rows: Cell[][] = [];
      for (const line of block.slice(2)) {
        const cells = splitRow(line).map(parseCell);
        if (cells.some((c) => c === undefined)) continue; // başlık satırı (Departure/Arrival)
        if (cells.length !== piers.length) throw new Error(`${file}: ${piers.length} iskele, ${cells.length} hücre: ${line}`);
        rows.push(cells as Cell[]);
      }
      tabs[tabs.length - 1]!.tables.push({ caption, piers, rows });
    }
    block = [];
  };
  for (const line of lines) {
    if (line.startsWith("|")) {
      block.push(line);
      continue;
    }
    flush();
    if (line.trim() === "←" && tabs[tabs.length - 1]!.tables.length > 0) tabs.push({ tables: [] });
  }
  flush();
  return tabs.filter((t) => t.tables.length > 0);
}

// ------------------------------------------------------------------------- seferler

interface RawTrip {
  /** [iskele, saniye] — varış sırasıyla */
  points: Array<[string, number]>;
  mask: Mask;
  /** true ise ikinci iskeledeki saat hesaplanmıştır */
  estimated: boolean;
}

function cellMask(table: Table, cell: Cell): Mask {
  if (cell.stars === 0) return table.caption.base;
  const rule = table.caption.rules.get(cell.stars);
  return rule === undefined ? table.caption.base : applyRule(rule, table.caption.base);
}

function haversine(a: string, b: string): number {
  const p = PIERS[a]!;
  const q = PIERS[b]!;
  const rad = Math.PI / 180;
  const dLat = (q.lat - p.lat) * rad;
  const dLon = (q.lon - p.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

/** İki iskele arası yolculuk süresi tahmini (dk): kalkış/yanaşma payı + ~22 km/sa. */
function estimateMinutes(a: string, b: string): number {
  return Math.max(5, Math.round(5 + ((haversine(a, b) / 1000) * 60) / 22));
}

const DAY = 86400;

/** Aynı listedeki satırlar arasında gece yarısını geçen seferlerin başlangıcına 24 saat ekler. */
class StartUnwrapper {
  private offset = 0;
  private prev = -1;
  clone(): StartUnwrapper {
    const copy = new StartUnwrapper();
    copy.offset = this.offset;
    copy.prev = this.prev;
    return copy;
  }
  assign(other: StartUnwrapper): void {
    this.offset = other.offset;
    this.prev = other.prev;
  }
  next(seconds: number): number {
    let s = seconds + this.offset;
    if (this.prev >= 0 && s < this.prev && this.prev >= 16 * 3600 && s + DAY - this.prev < 6 * 3600) {
      this.offset += DAY;
      s += DAY;
    }
    this.prev = s;
    return s;
  }
}

/**
 * Bir satırdaki saatleri zaman sırasına dizer. Sayfalar iskeleleri sütun sırasıyla verir, ama bazı seferler
 * iskelelere farklı sırayla uğrar (parantezli saatler, ters sıralı ikinci sekme); gerçek sıra saatlerden okunur.
 * Gece yarısını geçen satırlarda küçük saatlere 24 saat eklenir.
 */
function placeTrip(
  points: Array<[string, number]>,
  start: StartUnwrapper,
  context: string,
): Array<[string, number]> {
  const values = points.map(([, sec]) => sec);
  const wraps = Math.max(...values) - Math.min(...values) > 12 * 3600;
  const sorted = points
    .map(([pier, sec], i) => ({ pier, sec: wraps && sec < 12 * 3600 ? sec + DAY : sec, i }))
    .sort((a, b) => a.sec - b.sec || a.i - b.i);
  const first = sorted[0]!.sec;
  const shift = start.next(first) - first;
  const out = sorted.map(({ pier, sec }) => [pier, sec + shift] as [string, number]);
  const duration = out[out.length - 1]![1] - out[0]![1];
  if (duration > 4 * 3600) throw new Error(`${context}: sefer süresi ${Math.round(duration / 60)} dk, saatler tutarsız`);
  return out;
}

/** Aynı satırdaki saatlerin gerçekten tek sefere ait olduğunu kabul etmek için en uzun süre. */
const MAX_LIST_TRIP_SECONDS = 90 * 60;
/** Satır hizası tutmayan listelerde, aynı seferin ardışık iskeleleri arasında izin verilen en uzun bekleme. */
const MAX_CLUSTER_GAP_SECONDS = 45 * 60;

/**
 * İskele başına ayrı listelerden (her tablo tek iskele) seferler kurar.
 * Önce satırların aynı sefere ait olduğu varsayılır; saatler tutarsızsa (satır sayıları ya da yönler karışık)
 * tüm saatler zamana göre sıralanıp, aynı yöne giden yakın saatler tek sefer olarak kümelenir.
 */
function listGroupTrips(group: Table[], context: string): Array<{ points: Array<[string, number]>; mask: Mask }> {
  const rowCount = Math.max(...group.map((t) => t.rows.length));
  const aligned: Array<{ points: Array<[string, number]>; mask: Mask }> = [];
  let alignedOk = true;
  const start = new StartUnwrapper();
  for (let r = 0; r < rowCount && alignedOk; r++) {
    const points: Array<[string, number]> = [];
    let mask: Mask | null = null;
    for (const table of group) {
      const cell = table.rows[r]?.[0];
      if (!cell || cell.seconds === null) continue;
      points.push([table.piers[0]!, cell.seconds]);
      const cm = cellMask(table, cell);
      mask = mask ? intersect(mask, cm) : cm;
    }
    if (points.length < 2 || !mask) continue;
    try {
      const placed = placeTrip(points, start, `${context} satır ${r + 1}`);
      if (placed[placed.length - 1]![1] - placed[0]![1] > MAX_LIST_TRIP_SECONDS) throw new Error("uzun sefer");
      aligned.push({ points: placed, mask });
    } catch {
      alignedOk = false;
    }
  }
  if (alignedOk) return aligned;

  const order = new Map(group.map((t, i) => [t.piers[0]!, i]));
  const entries = group
    .flatMap((table) =>
      table.rows.flatMap((row) => {
        const cell = row[0];
        return cell && cell.seconds !== null ? [{ pier: table.piers[0]!, sec: cell.seconds, mask: cellMask(table, cell) }] : [];
      }),
    )
    .sort((a, b) => a.sec - b.sec);
  const out: Array<{ points: Array<[string, number]>; mask: Mask }> = [];
  let current: typeof entries = [];
  let direction = 0;
  const flush = () => {
    if (current.length >= 2) {
      const mask = current.map((e) => e.mask).reduce((a, b) => intersect(a, b));
      out.push({ points: current.map((e) => [e.pier, e.sec] as [string, number]), mask });
    }
    current = [];
    direction = 0;
  };
  for (const entry of entries) {
    const last = current[current.length - 1];
    if (last) {
      const delta = order.get(entry.pier)! - order.get(last.pier)!;
      const sign = Math.sign(delta);
      const fits =
        delta !== 0 && entry.sec - last.sec <= MAX_CLUSTER_GAP_SECONDS && (direction === 0 || sign === direction);
      if (!fits) flush();
      else direction = sign;
    }
    current.push(entry);
  }
  flush();
  return out;
}

function tripsFromPage(tabs: Tab[], file: string): RawTrip[] {
  const trips: RawTrip[] = [];
  const seen = new Set<string>();
  const push = (trip: RawTrip, key: string) => {
    const full = `${key}|${maskKey(trip.mask)}`;
    if (seen.has(full)) return;
    seen.add(full);
    trips.push(trip);
  };

  const pairOrigins: Array<{ pier: string; tables: Table[] }> = [];

  tabs.forEach((tab, tabIndex) => {
    // Tek iskeleli tabloları, iskele tekrarlanana kadar aynı gruba topla.
    const groups: Table[][] = [];
    let current: Table[] = [];
    const flushGroup = () => {
      if (current.length) groups.push(current);
      current = [];
    };
    for (const table of tab.tables) {
      if (table.piers.length > 1) {
        flushGroup();
        groups.push([table]);
        continue;
      }
      if (current.some((t) => t.piers[0] === table.piers[0])) flushGroup();
      current.push(table);
    }
    flushGroup();

    for (const group of groups) {
      const first = group[0]!;
      if (first.piers.length > 1) {
        // 1) Sefer tablosu
        const start = new StartUnwrapper();
        first.rows.forEach((row, rowIndex) => {
          const context = `${file} sekme ${tabIndex + 1} satır ${rowIndex + 1}`;
          const points: Array<[string, number]> = [];
          let mask = first.caption.base;
          row.forEach((cell, i) => {
            if (cell.seconds === null) return;
            points.push([first.piers[i]!, cell.seconds]);
            mask = intersect(mask, cellMask(first, cell));
          });
          if (points.length < 2) return;
          const key = points.map(([p, s]) => `${p}@${s}`).sort().join(",");
          const shifted = placeTrip(points, start, context);
          push({ points: shifted, mask, estimated: false }, key);
        });
      } else if (group.length === 1) {
        // 3) Tek iskeleden kalkış listesi (karşı iskele diğer sekmeden bulunur)
        pairOrigins.push({ pier: first.piers[0]!, tables: group });
      } else {
        // 2) İskele başına ayrı listeler: satırlar aynı seferin saatleridir
        for (const { points, mask } of listGroupTrips(group, `${file} sekme ${tabIndex + 1}`)) {
          const key = points.map(([p, s]) => `${p}@${s}`).sort().join(",");
          push({ points, mask, estimated: false }, key);
        }
      }
    }
  });

  if (pairOrigins.length > 0) {
    const piers = [...new Set(pairOrigins.map((o) => o.pier))];
    if (piers.length !== 2) throw new Error(`${file}: iki iskeleli liste bekleniyordu, bulunan: ${piers.join(", ")}`);
    for (const origin of pairOrigins) {
      const dest = piers.find((p) => p !== origin.pier)!;
      const minutes = estimateMinutes(origin.pier, dest);
      for (const table of origin.tables) {
        const start = new StartUnwrapper();
        for (const row of table.rows) {
          const cell = row[0]!;
          if (cell.seconds === null) continue;
          const s = start.next(cell.seconds);
          push(
            {
              points: [
                [origin.pier, s],
                [dest, s + minutes * 60],
              ],
              mask: cellMask(table, cell),
              estimated: true,
            },
            `${origin.pier}>${dest}@${s}`,
          );
        }
      }
    }
  }
  return trips;
}

/**
 * Daha uzun bir seferin aynı saatli, ardışık bir parçası olan (ve en az aynı günlerde çalışan) seferleri atar:
 * çevrim hatlarında sayfa aynı yolculuğu iki sekmede, farklı kesitlerle tekrar eder.
 */
function dropContained(trips: RawTrip[]): RawTrip[] {
  const contains = (big: RawTrip, small: RawTrip): boolean => {
    if (big === small || small.points.length > big.points.length) return false;
    if (small.mask.some((v, i) => v && !big.mask[i])) return false;
    for (let offset = 0; offset + small.points.length <= big.points.length; offset++) {
      if (small.points.every(([p, sec], i) => big.points[offset + i]![0] === p && big.points[offset + i]![1] === sec)) {
        return true;
      }
    }
    return false;
  };
  return trips.filter(
    (small, i) =>
      !trips.some((big, j) => contains(big, small) && (big.points.length > small.points.length || j < i)),
  );
}

// ----------------------------------------------------------------------- ana akış

const MASK_NAMES: Record<string, string> = {
  [maskKey(WEEKDAYS)]: "Hafta içi",
  [maskKey(SATURDAY)]: "Cumartesi",
  [maskKey(SUNDAY)]: "Pazar",
  [maskKey(union(WEEKDAYS, SATURDAY))]: "Hafta içi ve cumartesi",
  [maskKey(union(SATURDAY, SUNDAY))]: "Cumartesi ve pazar",
  [maskKey(ALL)]: "Her gün",
  [maskKey(NIGHTS)]: "Cuma ve cumartesi geceleri",
};

const upper = (value: string) => value.toLocaleUpperCase("tr-TR");

function main() {
  const files = readdirSync(IN_DIR).filter((f) => f.endsWith(".md"));
  const unknown = files.filter((f) => !(f.replace(/\.md$/, "") in LINES));
  if (unknown.length) throw new Error(`Hat kodu tanımsız dosyalar: ${unknown.join(", ")}`);
  const missing = Object.keys(LINES).filter((l) => !files.includes(`${l}.md`));
  if (missing.length) throw new Error(`Eksik hat sayfaları: ${missing.join(", ")}`);

  const stops: RawStop[] = [];
  const stopIndex = new Map<string, number>();
  const stopOf = (slug: string): number => {
    let i = stopIndex.get(slug);
    if (i === undefined) {
      const pier = PIERS[slug]!;
      i = stops.length;
      stopIndex.set(slug, i);
      stops.push([`ferry-${slug}`, `VAP-${slug.toUpperCase()}`, `${upper(pier.name)} İSKELESİ`, "Vapur", pier.lat, pier.lon, "ferry"]);
    }
    return i;
  };

  const services: Record<string, RawService> = {};
  const routes: RawRoute[] = [];
  const dropped: string[] = [];

  for (const file of files.sort()) {
    const slug = file.replace(/\.md$/, "");
    const code = LINES[slug]!;
    const markdown = readFileSync(path.join(IN_DIR, file), "utf8");
    const trips = dropContained(tripsFromPage(parsePage(markdown, file), file));

    interface Acc {
      piers: string[];
      estimated: boolean;
      trips: Array<{ svc: string; points: Array<[string, number]> }>;
    }
    const byPattern = new Map<string, Acc>();
    let usable = 0;
    for (const trip of trips) {
      const key = maskKey(trip.mask);
      if (!trip.mask.some(Boolean)) {
        dropped.push(`${code}: hiçbir güne denk gelmeyen sefer (${trip.points.map(([p, s]) => `${p}=${s}`).join(", ")})`);
        continue;
      }
      const svc = `ferry-${key}`;
      services[svc] ??= {
        name: `Şehir Hatları · ${MASK_NAMES[key] ?? key}`,
        days: trip.mask.map((v) => (v ? 1 : 0)),
        start: compactDate(VALID_FROM),
        end: compactDate(VALID_TO),
      };
      const piers = trip.points.map(([p]) => p);
      const patternKey = `${piers.join(">")}|${trip.estimated ? "e" : "p"}`;
      let acc = byPattern.get(patternKey);
      if (!acc) {
        acc = { piers, estimated: trip.estimated, trips: [] };
        byPattern.set(patternKey, acc);
      }
      acc.trips.push({ svc, points: trip.points });
      usable++;
    }

    let n = 0;
    for (const acc of byPattern.values()) {
      acc.trips.sort((a, b) => a.points[0]![1] - b.points[0]![1]);
      const first = PIERS[acc.piers[0]!]!.name;
      const lastPier = acc.piers[acc.piers.length - 1]!;
      const last = PIERS[lastPier]!.name;
      const name =
        acc.piers[0] === lastPier
          ? acc.piers.map((p) => upper(PIERS[p]!.name)).join(" - ")
          : `${upper(first)} - ${upper(last)}`;
      n++;
      routes.push({
        id: `ferry-${code}-${n}`,
        line: code,
        name,
        headsign: upper(last),
        dir: null,
        mode: "ferry",
        stops: acc.piers.map(stopOf),
        ...(acc.estimated ? { estimatedPos: acc.piers.slice(1).map((_, i) => i + 1) } : {}),
        trips: {
          id: acc.trips.map((_, i) => `ferry-${code}-${n}-${i + 1}`),
          svc: acc.trips.map((t) => t.svc),
          tp: acc.trips.map((t) => t.points.flatMap(([p, s], pos) => [pos, s])),
        },
      });
    }
    console.log(`${code.padEnd(13)} ${String(usable).padStart(4)} sefer, ${byPattern.size} güzergâh  (${slug})`);
  }

  for (const w of dropped) console.warn("Atlandı:", w);

  const output: RawDataset = {
    meta: {
      sourceName: "Şehir Hatları (şehir içi vapur kış tarifesi)",
      sourceUrl: "https://sehirhatlari.istanbul/en/timetables",
      snapshotDate: SNAPSHOT_DATE,
      validFrom: compactDate(VALID_FROM),
      validTo: compactDate(VALID_TO),
      generatedAt: new Date().toISOString(),
      modes: ["ferry"],
      notes: [
        "Vapur seferleri Şehir Hatları'nın 7 Eylül 2026 – 27 Haziran 2027 kış tarifesinden alınmıştır; İDO, Turyol, Dentur ve özel deniz taksi hatları yoktur.",
        "Bazı hatlarda (ör. Kadıköy–Kabataş, Kadıköy–Beşiktaş) çizelgede yalnızca kalkış saatleri yayımlanıyor; varış saati mesafeden hesaplanır ve estimated: true ile işaretlenir.",
        "Kadıköy–Karaköy–Eminönü ve Üsküdar–Karaköy–Eminönü hatlarında çizelge yalnızca Anadolu yakasından Eminönü yönündeki seferleri veriyor; dönüş seferleri veride yok.",
        "İskele konumları yaklaşıktır (~100–200 m). Resmi tatil günleri için ayrı çizelge işlenmemiştir.",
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
  const tripCount = routes.reduce((sum, r) => sum + r.trips.id.length, 0);
  console.log(
    `Yazıldı: ${OUT_PATH} | ${stops.length} iskele, ${routes.length} güzergâh, ${tripCount} sefer, ${Object.keys(services).length} servis | gzip ${(gz.length / 1e3).toFixed(0)} KB`,
  );
}

main();
