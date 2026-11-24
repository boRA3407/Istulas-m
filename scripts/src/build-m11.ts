/**
 * M11 istasyonlarını ve kullanıcı görsellerindeki ilk/son tren saatlerini API veri dosyasına yazar.
 * Kullanıcının bildirdiği 15 dakikalık aralıkla ara kalkışlar üretilir; seyahat süreleri tahminidir.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { addDaysIso, compactDate, type RawDataset, type RawRoute, type RawService, type RawStop } from "./lib/raw-dataset.js";

const SNAPSHOT_DATE = new Date().toISOString().slice(0, 10);
const VALID_DAYS = 120;
const HEADWAY_SECONDS = 15 * 60;
const SERVICE_ID = "m11-daily";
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

function secondsFromClock(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`M11 için geçersiz saat: ${value}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60;
}

function departuresBetween(first: string, last: string): number[] {
  const firstSeconds = secondsFromClock(first);
  let lastSeconds = secondsFromClock(last);
  if (lastSeconds < firstSeconds) lastSeconds += 24 * 60 * 60;

  const departures: number[] = [];
  for (let time = firstSeconds; time <= lastSeconds; time += HEADWAY_SECONDS) departures.push(time);
  if (departures.at(-1) !== lastSeconds) departures.push(lastSeconds);
  return departures;
}

function matchAdjacentStations(previous: number[], next: number[]): number[] {
  const differences: number[] = [];
  let cursor = 0;
  for (const time of previous) {
    while (cursor < next.length && next[cursor]! < time) cursor++;
    if (cursor >= next.length) break;
    differences.push(next[cursor]! - time);
    cursor++;
  }
  const sorted = [...differences].sort((a, b) => a - b);
  const legSeconds = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 120;
  const toleranceSeconds = 90;
  const matchOfNext = new Array<number>(next.length).fill(-1);
  cursor = 0;
  for (let previousIndex = 0; previousIndex < previous.length; previousIndex++) {
    const low = previous[previousIndex]! + legSeconds - toleranceSeconds;
    const high = previous[previousIndex]! + legSeconds + toleranceSeconds;
    while (cursor < next.length && next[cursor]! < low) cursor++;
    if (cursor < next.length && next[cursor]! <= high) {
      matchOfNext[cursor] = previousIndex;
      cursor++;
    }
  }
  return matchOfNext;
}

/** Aynı 15 dakikalık kalkış dizisindeki ardışık istasyon saatlerini seferlere bağlar. */
function chainTrips(perStation: number[][]): number[][] {
  const all: Array<{ tp: number[] }> = [];
  let previousStation = -1;
  let previousTrips: Array<{ tp: number[] }> = [];

  perStation.forEach((times, stationIndex) => {
    if (times.length === 0) return;
    const currentTrips = new Array<{ tp: number[] }>(times.length);
    if (previousStation < 0) {
      times.forEach((time, timeIndex) => {
        const trip = { tp: [stationIndex, time] };
        all.push(trip);
        currentTrips[timeIndex] = trip;
      });
    } else {
      const matches = matchAdjacentStations(perStation[previousStation]!, times);
      times.forEach((time, timeIndex) => {
        const previousIndex = matches[timeIndex]!;
        if (previousIndex >= 0) {
          const trip = previousTrips[previousIndex]!;
          trip.tp.push(stationIndex, time);
          currentTrips[timeIndex] = trip;
        } else {
          const trip = { tp: [stationIndex, time] };
          all.push(trip);
          currentTrips[timeIndex] = trip;
        }
      });
    }
    previousStation = stationIndex;
    previousTrips = currentTrips;
  });

  const lastPosition = perStation.length - 1;
  return all
    .map((trip) => trip.tp)
    .filter((tp) => tp.length === perStation.length * 2 && tp[0] === 0 && tp[tp.length - 2] === lastPosition);
}

function rawTrips(routeId: string, times: readonly (readonly [string, string])[]) {
  const trips = chainTrips(times.map(([first, last]) => departuresBetween(first, last)));
  return {
    id: trips.map((_, index) => `${routeId}-${String(index + 1).padStart(3, "0")}`),
    svc: trips.map(() => SERVICE_ID),
    tp: trips,
  };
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
    estimatedPos: positions,
    stationTimes: serviceTimes(towardGayrettepe),
    trips: rawTrips("m11-halkali-to-gayrettepe", towardGayrettepe),
  },
  {
    id: "m11-gayrettepe-to-halkali",
    line: "M11",
    name: "GAYRETTEPE - HALKALI",
    headsign: "HALKALI",
    dir: 1,
    mode: "metro",
    stops: [...positions].reverse(),
    estimatedPos: positions,
    stationTimes: serviceTimes(towardHalkali),
    trips: rawTrips("m11-gayrettepe-to-halkali", towardHalkali),
  },
];

const m11Service: RawService = {
  name: "M11 · her gün, 15 dakikada bir (tahmini)",
  days: [1, 1, 1, 1, 1, 1, 1],
  start: compactDate(SNAPSHOT_DATE),
  end: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
};

const output: RawDataset = {
  meta: {
    sourceName: "M11 · istasyon bazında ilk/son tren saatleri",
    sourceUrl: "https://www.openstreetmap.org/",
    snapshotDate: SNAPSHOT_DATE,
    validFrom: compactDate(SNAPSHOT_DATE),
    validTo: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
    generatedAt: new Date().toISOString(),
    modes: ["metro"],
    notes: [
      "M11 durak adları ve ilk/son tren saatleri kullanıcı tarafından sağlanan görsellerden aktarılmıştır; görsellerde tarifenin geçerlilik tarihi ve gün türü belirtilmemiştir.",
      "İstasyon koordinatları OpenStreetMap verisinden alınmıştır.",
      "15 dakikalık sefer aralığı kullanıcı tarafından bildirilmiştir; ilk/son saatler arasındaki ara kalkışlar bu aralıkla türetilir, sefer eşlemesi ve seyahat süreleri tahminidir.",
      "Görseller gün türünü belirtmediği için günlük hizmet varsayılmıştır; veri 120 gün geçerli kabul edilir ve tarife tarihi doğrulanmalıdır.",
    ],
  },
  services: { [SERVICE_ID]: m11Service },
  stops: rawStops,
  routes,
};

writeFileSync(OUT_PATH, gzipSync(JSON.stringify(output), { level: 9 }));
console.log(
  `Yazıldı: ${OUT_PATH} | ${rawStops.length} istasyon, ${routes.length} yön, ` +
    `${routes.reduce((count, route) => count + route.trips.id.length, 0)} tahmini sefer`,
);
