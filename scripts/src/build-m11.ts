/**
 * M11 istasyonlarını ve kullanıcı görsellerindeki istasyon bazlı ilk/son tren saatlerini API veri dosyasına yazar.
 *
 * Görseller ara sefer sıklığını ve tarifenin geçerli olduğu gün türünü içermediği için bu kaynakta sefer üretilmez.
 * M11, tam kalkış aralıkları eklenene kadar yolculuk planlayıcısında kullanılmaz.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { RawDataset, RawRoute, RawStop } from "./lib/raw-dataset.js";

const SNAPSHOT_DATE = "2026-11-24";
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(here, "../../artifacts/api-server/data/m11-first-last.json.gz");

type Station = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
};

const stations: Station[] = [
  { id: "halkali", name: "Halkalı", latitude: 41.0183702, longitude: 28.7665286 },
  { id: "halkali-stadi", name: "Halkalı Stadı", latitude: 41.0565654, longitude: 28.7747072 },
  { id: "olimpiyatkoy", name: "Olimpiyatköy", latitude: 41.0780118, longitude: 28.7697409 },
  { id: "kayasehir", name: "Kayaşehir", latitude: 41.1173314, longitude: 28.7657083 },
  { id: "ibni-haldun", name: "İbni Haldun Üniversitesi", latitude: 41.1395626, longitude: 28.7937991 },
  { id: "arnavutkoy-hastane", name: "Arnavutköy-Hastane", latitude: 41.1790982, longitude: 28.7476829 },
  { id: "tasoluk", name: "Taşoluk", latitude: 41.2070653, longitude: 28.715889 },
  { id: "kargo-terminali", name: "Kargo Terminali", latitude: 41.2554335, longitude: 28.7126953 },
  { id: "istanbul-havalimani", name: "İstanbul Havalimanı", latitude: 41.2559331, longitude: 28.7425561 },
  { id: "ihsaniye", name: "İhsaniye", latitude: 41.242904, longitude: 28.8089418 },
  { id: "gokturk", name: "Göktürk", latitude: 41.1770052, longitude: 28.8836557 },
  { id: "kemerburgaz", name: "Kemerburgaz", latitude: 41.159163, longitude: 28.9102378 },
  { id: "hasdal-universite", name: "Hasdal-Üniversite", latitude: 41.1212167, longitude: 28.9468433 },
  { id: "kagithane", name: "Kağıthane", latitude: 41.079972, longitude: 28.97225 },
  { id: "gayrettepe", name: "Gayrettepe", latitude: 41.069001, longitude: 29.01092 },
];

const towardGayrettepe = [
  ["06:03", "23:48"],
  ["06:07", "23:52"],
  ["06:10", "23:55"],
  ["06:01", "23:59"],
  ["06:05", "00:03"],
  ["06:11", "00:09"],
  ["06:15", "00:13"],
  ["06:07", "00:18"],
  ["06:10", "00:21"],
  ["06:16", "00:27"],
  ["06:07", "00:35"],
  ["06:10", "00:38"],
  ["06:15", "00:43"],
  ["06:05", "00:48"],
  ["06:08", "00:51"],
] as const;

const towardHalkali = [
  ["05:58", "23:58"],
  ["06:02", "00:02"],
  ["06:07", "00:07"],
  ["06:12", "00:12"],
  ["06:00", "00:15"],
  ["06:08", "00:23"],
  ["06:14", "00:29"],
  ["06:17", "00:32"],
  ["06:07", "00:37"],
  ["06:11", "00:41"],
  ["06:17", "00:47"],
  ["06:06", "00:51"],
  ["06:10", "00:55"],
  ["06:13", "00:58"],
  ["06:17", "01:02"],
] as const;

const rawStops: RawStop[] = stations.map((station, index) => [
  `m11-${station.id}`,
  `MET-M11-${String(index + 1).padStart(2, "0")}`,
  station.name.toLocaleUpperCase("tr-TR"),
  "M11",
  station.latitude,
  station.longitude,
  "metro",
]);

function serviceTimes(times: readonly (readonly [string, string])[]) {
  return times.map(([firstTrain, lastTrain]) => ({
    firstTrain,
    lastTrain,
    lastTrainAfterMidnight: lastTrain < firstTrain,
  }));
}

const positions = stations.map((_, index) => index);
const routes: RawRoute[] = [
  {
    id: "m11-halkali-to-gayrettepe",
    line: "M11",
    name: "HALKALI - GAYRETTEPE",
    headsign: "GAYRETTEPE",
    dir: 0,
    mode: "metro",
    stops: positions,
    stationTimes: serviceTimes(towardGayrettepe),
    trips: { id: [], svc: [], tp: [] },
  },
  {
    id: "m11-gayrettepe-to-halkali",
    line: "M11",
    name: "GAYRETTEPE - HALKALI",
    headsign: "HALKALI",
    dir: 1,
    mode: "metro",
    stops: [...positions].reverse(),
    stationTimes: serviceTimes(towardHalkali),
    trips: { id: [], svc: [], tp: [] },
  },
];

const output: RawDataset = {
  meta: {
    sourceName: "M11 · istasyon bazında ilk/son tren saatleri",
    sourceUrl: "https://www.openstreetmap.org/",
    snapshotDate: SNAPSHOT_DATE,
    validFrom: SNAPSHOT_DATE.replaceAll("-", ""),
    validTo: SNAPSHOT_DATE.replaceAll("-", ""),
    generatedAt: new Date().toISOString(),
    modes: ["metro"],
    notes: [
      "M11 durak adları ve ilk/son tren saatleri kullanıcı tarafından sağlanan görsellerden aktarılmıştır; görsellerde tarifenin geçerlilik tarihi ve gün türü belirtilmemiştir.",
      "İstasyon koordinatları OpenStreetMap verisinden alınmıştır.",
      "Görseller ara sefer sıklığını veya tüm kalkış saatlerini içermediği için M11 yolculuk planlamasında kullanılmaz; /lines/M11/timetable yanıtında yalnızca ilk/son saatler gösterilir.",
    ],
  },
  services: {},
  stops: rawStops,
  routes,
};

writeFileSync(OUT_PATH, gzipSync(JSON.stringify(output), { level: 9 }));
console.log(`Yazıldı: ${OUT_PATH} | ${rawStops.length} istasyon, ${routes.length} yön, ara sefer çizelgesi yok`);
