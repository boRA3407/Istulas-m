/**
 * API'nin okuduğu işlenmiş veri dosyalarının (gzip'li JSON) ortak biçimi.
 * `artifacts/api-server/src/lib/gtfs/dataset.ts` içindeki `RawDataset` ile aynı olmalıdır.
 */
export type Mode = "bus" | "metrobus" | "metro" | "tram" | "funicular" | "cablecar" | "ferry" | "marmaray";

export interface RawService {
  name: string;
  /** Pazartesi…pazar için 0/1 */
  days: number[];
  /** YYYYMMDD */
  start: string;
  /** YYYYMMDD */
  end: string;
}

/** [id, kod, ad, yön/hat, enlem, boylam, ulaşım türü] */
export type RawStop = [string, string, string, string | null, number, number, Mode];

export interface RawRoute {
  id: string;
  line: string;
  name: string;
  headsign: string | null;
  dir: number | null;
  mode: Mode;
  /** `stops` dizisindeki indeksler */
  stops: number[];
  /** Seferlerdeki saatleri yayımlanmış değil, hesaplanmış olan durak sıraları (bu güzergâhın tüm seferleri için). */
  estimatedPos?: number[];
  /** Kaynak yalnızca istasyon başına ilk ve son tren saatini veriyorsa. */
  stationTimes?: Array<{
    firstTrain: string;
    lastTrain: string;
    lastTrainAfterMidnight: boolean;
  }>;
  trips: {
    id: string[];
    svc: string[];
    /** Her sefer için [durak sırası, saniye, durak sırası, saniye, …] */
    tp: number[][];
  };
}

export interface RawDataset {
  meta: {
    sourceName: string;
    sourceUrl: string;
    snapshotDate: string;
    validFrom: string;
    validTo: string;
    generatedAt: string;
    /** Bu kaynağın kapsadığı ulaşım türleri (bilgi amaçlı). */
    modes: Mode[];
    notes: string[];
  };
  services: Record<string, RawService>;
  stops: RawStop[];
  routes: RawRoute[];
}

/** Arama/eşleştirme için Türkçe karakterleri ve harf büyüklüğünü yok sayan sade biçim. */
export function fold(value: string): string {
  const map: Record<string, string> = { ı: "i", İ: "i", I: "i", ş: "s", Ş: "s", ğ: "g", Ğ: "g", ü: "u", Ü: "u", ö: "o", Ö: "o", ç: "c", Ç: "c" };
  let out = "";
  for (const ch of value) out += map[ch] ?? ch.toLowerCase();
  return out.replace(/[^a-z0-9]+/g, " ").trim();
}

export function compactDate(isoDate: string): string {
  return isoDate.replaceAll("-", "");
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
