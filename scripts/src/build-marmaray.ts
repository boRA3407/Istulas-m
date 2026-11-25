/**
 * Marmaray istasyonlarını ve kaynak sayfadaki saat/headway verisini API çizelgesine çevirir.
 *
 * Kaynak: https://marmaray.istanbul/marmaray-saatleri/
 * Sayfa, ilk/son saatleri TCDD tarifesinden aldığını; ara seferleri 8/15 dakika aralıklarla
 * hesapladığını ve cuma/cumartesi geceleri 30 dakikada bir ek sefer bulunduğunu belirtiyor.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { addDaysIso, compactDate, type RawDataset, type RawRoute, type RawService, type RawStop } from "./lib/raw-dataset.js";

const SOURCE_URL = "https://marmaray.istanbul/marmaray-saatleri/";
const SNAPSHOT_DATE = process.env["MARMARAY_SNAPSHOT_DATE"] ?? "2026-11-21";
const VALID_DAYS = 120;
const DAY_SECONDS = 24 * 60 * 60;
const NIGHT_HEADWAY_SECONDS = 30 * 60;
const TOTAL_TRAVEL_SECONDS = 108 * 60;
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(here, "../../artifacts/api-server/data/marmaray.json.gz");

type Station = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
};

type PublishedTimes = readonly [first: string, second: string, last: string, weekendNightLast: string];

/** Gebze → Halkalı istasyon sırası. Koordinatlar OSM istasyon noktalarıdır; Fatih yaklaşık konumlandırılmıştır. */
const stations: Station[] = [
  { id: "gebze", name: "Gebze", latitude: 40.7838682, longitude: 29.4107806 },
  { id: "darica", name: "Darıca", latitude: 40.7914044, longitude: 29.3919092 },
  { id: "osmangazi", name: "Osmangazi", latitude: 40.7992416, longitude: 29.3801162 },
  { id: "fatih", name: "Fatih", latitude: 40.8051, longitude: 29.3624 },
  { id: "cayirova", name: "Çayırova", latitude: 40.8105337, longitude: 29.3473731 },
  { id: "tuzla", name: "Tuzla", latitude: 40.8299498, longitude: 29.3224266 },
  { id: "icmeler", name: "İçmeler", latitude: 40.8456867, longitude: 29.3000382 },
  { id: "aydintepe", name: "Aydıntepe", latitude: 40.8522949, longitude: 29.2931959 },
  { id: "guzelyali", name: "Güzelyalı", latitude: 40.8568284, longitude: 29.2836051 },
  { id: "tersane", name: "Tersane", latitude: 40.8611643, longitude: 29.2732939 },
  { id: "kaynarca", name: "Kaynarca", latitude: 40.8713681, longitude: 29.2559613 },
  { id: "pendik", name: "Pendik", latitude: 40.8802417, longitude: 29.231651 },
  { id: "yunus", name: "Yunus", latitude: 40.8845607, longitude: 29.2104051 },
  { id: "kartal", name: "Kartal", latitude: 40.8886924, longitude: 29.1910793 },
  { id: "basak", name: "Başak", latitude: 40.890264, longitude: 29.1774971 },
  { id: "atalar", name: "Atalar", latitude: 40.8987868, longitude: 29.1691914 },
  { id: "cevizli", name: "Cevizli", latitude: 40.9100807, longitude: 29.1559855 },
  { id: "maltepe", name: "Maltepe", latitude: 40.920811, longitude: 29.1332851 },
  { id: "sureyya-plaji", name: "Süreyya Plajı", latitude: 40.9267803, longitude: 29.1242545 },
  { id: "idealtepe", name: "İdealtepe", latitude: 40.9378351, longitude: 29.1142301 },
  { id: "kucukyali", name: "Küçükyalı", latitude: 40.946258, longitude: 29.1071674 },
  { id: "bostanci", name: "Bostancı", latitude: 40.9539323, longitude: 29.094902 },
  { id: "suadiye", name: "Suadiye", latitude: 40.9604766, longitude: 29.0844121 },
  { id: "erenkoy", name: "Erenköy", latitude: 40.971666, longitude: 29.0763755 },
  { id: "goztepe", name: "Göztepe", latitude: 40.9792053, longitude: 29.0626318 },
  { id: "feneryolu", name: "Feneryolu", latitude: 40.9787958, longitude: 29.0488297 },
  { id: "sogutlucesme", name: "Söğütlüçeşme", latitude: 40.9906464, longitude: 29.0379088 },
  { id: "ayrilik-cesmesi", name: "Ayrılık Çeşmesi", latitude: 41.000077, longitude: 29.0303357 },
  { id: "uskudar", name: "Üsküdar", latitude: 41.0253395, longitude: 29.0127634 },
  { id: "sirkeci", name: "Sirkeci", latitude: 41.0136066, longitude: 28.9771437 },
  { id: "yenikapi", name: "Yenikapı", latitude: 41.0056529, longitude: 28.9514872 },
  { id: "kazlicesme", name: "Kazlıçeşme", latitude: 40.9926732, longitude: 28.9168903 },
  { id: "zeytinburnu", name: "Zeytinburnu", latitude: 40.9858638, longitude: 28.9054568 },
  { id: "yenimahalle", name: "Yenimahalle", latitude: 40.9817239, longitude: 28.8810386 },
  { id: "bakirkoy", name: "Bakırköy", latitude: 40.9803568, longitude: 28.8724292 },
  { id: "atakoy", name: "Ataköy", latitude: 40.9802283, longitude: 28.8562288 },
  { id: "yesilyurt", name: "Yeşilyurt", latitude: 40.9654468, longitude: 28.8373253 },
  { id: "yesilkoy", name: "Yeşilköy", latitude: 40.9626534, longitude: 28.8248689 },
  { id: "florya-akvaryum", name: "Florya Akvaryum", latitude: 40.9678237, longitude: 28.7969908 },
  { id: "florya", name: "Florya", latitude: 40.9728979, longitude: 28.7876092 },
  { id: "kucukcekmece", name: "Küçükçekmece", latitude: 40.9885367, longitude: 28.7729609 },
  { id: "mustafa-kemal", name: "Mustafa Kemal", latitude: 41.0061674, longitude: 28.7738851 },
  { id: "halkali", name: "Halkalı", latitude: 41.0183702, longitude: 28.7665286 },
];

/** Kaynak tablosu sırası Gebze → Halkalı. Saatler: ilk, ikinci, son, gece son treni. */
const gebzeToHalkaliTimes: PublishedTimes[] = [
  ["06:05", "06:20", "23:20", "01:20"],
  ["06:07", "06:22", "23:22", "01:22"],
  ["06:09", "06:24", "23:24", "01:24"],
  ["06:11", "06:26", "23:26", "01:26"],
  ["06:13", "06:28", "23:28", "01:28"],
  ["06:03", "06:18", "23:32", "01:32"],
  ["06:06", "06:21", "23:35", "01:35"],
  ["06:08", "06:23", "23:37", "01:37"],
  ["06:10", "06:25", "23:39", "01:39"],
  ["06:12", "06:27", "23:41", "01:41"],
  ["06:14", "06:29", "23:43", "01:43"],
  ["06:02", "06:09", "23:46", "01:46"],
  ["06:05", "06:12", "23:49", "01:49"],
  ["06:00", "06:08", "23:52", "01:52"],
  ["06:02", "06:10", "23:54", "01:54"],
  ["06:04", "06:12", "23:56", "01:56"],
  ["06:06", "06:14", "23:58", "01:58"],
  ["06:02", "06:09", "00:01", "02:01"],
  ["06:04", "06:11", "00:03", "02:03"],
  ["06:06", "06:13", "00:05", "02:05"],
  ["06:00", "06:08", "00:07", "02:07"],
  ["06:03", "06:11", "00:10", "02:10"],
  ["06:05", "06:13", "00:12", "02:12"],
  ["06:00", "06:08", "00:15", "02:15"],
  ["06:02", "06:10", "00:17", "02:17"],
  ["06:04", "06:12", "00:19", "02:19"],
  ["06:00", "06:07", "00:22", "02:22"],
  ["06:03", "06:10", "00:25", "02:25"],
  ["05:59", "06:07", "00:29", "02:29"],
  ["06:03", "06:11", "00:33", "02:33"],
  ["05:59", "06:07", "00:36", "02:36"],
  ["06:03", "06:10", "00:40", "02:40"],
  ["06:05", "06:12", "00:42", "02:41"],
  ["06:02", "06:08", "00:45", "02:45"],
  ["06:04", "06:10", "00:47", "02:47"],
  ["06:06", "06:20", "00:49", "02:49"],
  ["06:09", "06:24", "00:52", "02:52"],
  ["06:11", "06:26", "00:54", "02:54"],
  ["06:14", "06:29", "00:57", "02:57"],
  ["06:16", "06:31", "00:59", "02:59"],
  ["06:19", "06:34", "01:02", "03:02"],
  ["06:22", "06:37", "01:05", "03:05"],
];

/** Kaynak tablosu sırası Halkalı → Gebze. */
const halkaliToGebzeTimes: PublishedTimes[] = [
  ["05:58", "06:13", "23:28", "01:28"],
  ["06:01", "06:15", "23:31", "01:31"],
  ["06:03", "06:18", "23:33", "01:33"],
  ["06:06", "06:21", "23:36", "01:36"],
  ["06:08", "06:23", "23:38", "01:38"],
  ["06:11", "06:25", "23:41", "01:41"],
  ["06:13", "06:28", "23:43", "01:43"],
  ["06:02", "06:09", "23:46", "01:46"],
  ["06:05", "06:12", "23:49", "01:49"],
  ["06:07", "06:14", "23:51", "01:51"],
  ["06:01", "06:10", "23:54", "01:54"],
  ["06:03", "06:12", "23:56", "01:56"],
  ["06:00", "06:07", "00:00", "02:00"],
  ["06:03", "06:10", "00:03", "02:03"],
  ["06:00", "06:07", "00:07", "02:07"],
  ["06:04", "06:11", "00:11", "02:11"],
  ["06:00", "06:07", "00:14", "02:14"],
  ["06:02", "06:09", "00:16", "02:16"],
  ["06:04", "06:11", "00:18", "02:18"],
  ["06:06", "06:13", "00:20", "02:20"],
  ["06:01", "06:09", "00:23", "02:23"],
  ["06:03", "06:11", "00:25", "02:25"],
  ["06:06", "06:14", "00:28", "02:28"],
  ["06:00", "06:08", "00:30", "02:30"],
  ["06:02", "06:10", "00:32", "02:32"],
  ["06:04", "06:12", "00:34", "02:34"],
  ["06:00", "06:07", "00:37", "02:37"],
  ["06:02", "06:09", "00:39", "02:39"],
  ["06:04", "06:11", "00:41", "02:41"],
  ["06:06", "06:13", "00:43", "02:43"],
  ["06:02", "06:09", "00:46", "02:46"],
  ["06:05", "06:12", "00:49", "02:49"],
  ["06:08", "06:23", "00:52", "02:52"],
  ["06:10", "06:25", "00:54", "02:54"],
  ["06:12", "06:27", "00:56", "02:56"],
  ["06:14", "06:29", "00:58", "02:58"],
  ["06:16", "06:31", "01:00", "03:00"],
  ["06:19", "06:33", "01:03", "03:03"],
  ["06:22", "06:35", "01:06", "03:06"],
  ["06:25", "06:37", "01:09", "03:09"],
  ["06:27", "06:39", "01:11", "03:11"],
  ["06:29", "06:41", "01:13", "03:13"],
];

function secondsFromClock(value: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error(`Marmaray için geçersiz saat: ${value}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60;
}

function unwrappedEnd(start: number, clock: string): number {
  let end = secondsFromClock(clock);
  while (end < start) end += DAY_SECONDS;
  return end;
}

function headwayFor(times: PublishedTimes): number {
  const difference = unwrappedEnd(secondsFromClock(times[0]), times[1]) - secondsFromClock(times[0]);
  return difference >= 6 * 60 && difference <= 10 * 60 ? 8 * 60 : 15 * 60;
}

function intervalDepartures(first: string, last: string, headway: number): number[] {
  const start = secondsFromClock(first);
  const end = unwrappedEnd(start, last);
  const departures: number[] = [];
  for (let time = start; time <= end; time += headway) departures.push(time);
  if (departures.at(-1) !== end) departures.push(end);
  return departures;
}

function weekendNightDepartures(first: string, last: string, nightLast: string): number[] {
  const regularLast = unwrappedEnd(secondsFromClock(first), last);
  let nightEnd = secondsFromClock(nightLast);
  while (nightEnd <= regularLast) nightEnd += DAY_SECONDS;
  const departures: number[] = [];
  for (let time = regularLast + NIGHT_HEADWAY_SECONDS; time <= nightEnd; time += NIGHT_HEADWAY_SECONDS) {
    departures.push(time);
  }
  return departures;
}

function distanceMeters(a: Station, b: Station): number {
  const radians = Math.PI / 180;
  const lat1 = a.latitude * radians;
  const lat2 = b.latitude * radians;
  const dLat = (b.latitude - a.latitude) * radians;
  const dLon = (b.longitude - a.longitude) * radians;
  const haversine = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(haversine));
}

function estimatedElapsedSeconds(routeStations: Station[], totalSeconds = TOTAL_TRAVEL_SECONDS): number[] {
  const distances = [0];
  for (let index = 1; index < routeStations.length; index++) {
    distances.push(distances[index - 1]! + distanceMeters(routeStations[index - 1]!, routeStations[index]!));
  }
  const totalDistance = distances.at(-1)!;
  return distances.map((distance) => Math.round((distance / totalDistance) * totalSeconds / 60) * 60);
}

function timesForRoute(
  routeStations: Station[],
  times: PublishedTimes[],
  routeId: string,
  serviceIds: string[],
  totalSeconds = TOTAL_TRAVEL_SECONDS,
  headwayOverride?: number,
) {
  const elapsed = estimatedElapsedSeconds(routeStations, totalSeconds);
  const ids: string[] = [];
  const svc: string[] = [];
  const tp: number[][] = [];
  const firstStopTimes = times[0]!;
  const schedules = [
    {
      service: serviceIds[0]!,
      values: intervalDepartures(firstStopTimes[0], firstStopTimes[2], headwayOverride ?? headwayFor(firstStopTimes)),
    },
    {
      service: serviceIds[1]!,
      values: weekendNightDepartures(firstStopTimes[0], firstStopTimes[2], firstStopTimes[3]),
    },
  ];
  let number = 0;

  for (const schedule of schedules) {
    for (const departure of schedule.values) {
      number++;
      const tripTimes: number[] = [];
      for (let pos = 0; pos < routeStations.length; pos++) {
        tripTimes.push(pos, departure + elapsed[pos]!);
      }
      ids.push(`${routeId}-${String(number).padStart(5, "0")}`);
      svc.push(schedule.service);
      tp.push(tripTimes);
    }
  }

  return { id: ids, svc, tp };
}

const directions = [
  {
    id: "marmaray-gebze-to-halkali",
    name: "GEBZE - HALKALI",
    headsign: "HALKALI",
    direction: 0,
    routeStations: stations,
    times: gebzeToHalkaliTimes,
  },
  {
    id: "marmaray-halkali-to-gebze",
    name: "HALKALI - GEBZE",
    headsign: "GEBZE",
    direction: 1,
    routeStations: [...stations].reverse(),
    times: halkaliToGebzeTimes,
  },
] as const;

const rawStops: RawStop[] = stations.map((station, index) => [
  `marmaray-${station.id}`,
  `MRM-${String(index + 1).padStart(2, "0")}`,
  station.name.toLocaleUpperCase("tr-TR"),
  "MARMARAY",
  station.latitude,
  station.longitude,
  "marmaray",
]);

const dailyService: RawService = {
  name: "Marmaray · günlük planlı sefer aralıkları",
  days: [1, 1, 1, 1, 1, 1, 1],
  start: compactDate(SNAPSHOT_DATE),
  end: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
};
const weekendNightService: RawService = {
  name: "Marmaray · cuma ve cumartesi gece ek seferleri",
  days: [0, 0, 0, 0, 1, 1, 0],
  start: compactDate(SNAPSHOT_DATE),
  end: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
};

function makeRoute({
  id,
  name,
  headsign,
  direction,
  routeStations,
  times,
  totalSeconds,
  headwayOverride,
}: {
  id: string;
  name: string;
  headsign: string;
  direction: number;
  routeStations: Station[];
  times: PublishedTimes[];
  totalSeconds?: number;
  headwayOverride?: number;
}): RawRoute {
  const routeStops = routeStations.map((station) => stations.indexOf(station));
  const stationTimes = times.map(([firstTrain, , lastTrain]) => ({
    firstTrain,
    lastTrain,
    lastTrainAfterMidnight: secondsFromClock(lastTrain) < secondsFromClock(firstTrain),
  }));
  return {
    id,
    line: "MARMARAY",
    name,
    headsign,
    dir: direction,
    mode: "marmaray",
    stops: routeStops,
    estimatedPos: routeStations.map((_, index) => index),
    stationTimes,
    trips: timesForRoute(
      routeStations,
      times,
      id,
      ["marmaray-daily", "marmaray-weekend-night"],
      totalSeconds,
      headwayOverride,
    ),
  };
}

const pendikPosition = stations.findIndex((station) => station.id === "pendik");
const atakoyPosition = stations.findIndex((station) => station.id === "atakoy");
const zeytinburnuPosition = stations.findIndex((station) => station.id === "zeytinburnu");
const [gebzeToHalkali, halkaliToGebze] = directions;
const mainRoutes: RawRoute[] = directions.map((direction) =>
  makeRoute({
    id: direction.id,
    name: direction.name,
    headsign: direction.headsign,
    direction: direction.direction,
    routeStations: direction.routeStations,
    times: direction.times,
  }),
);
const shortTurnCutoff = 20 * 3600 + 50 * 60;
const localHeadway = 8 * 60;
const localDuration = 63 * 60;
const mainElapsed = estimatedElapsedSeconds(gebzeToHalkali.routeStations);
const shortTurnDuration = mainElapsed[zeytinburnuPosition]! - mainElapsed[pendikPosition]!;
const pendikToAtakoy = makeRoute({
  id: "marmaray-pendik-to-atakoy",
  name: "PENDİK - ATAKÖY (Ara sefer)",
  headsign: "ATAKÖY",
  direction: 0,
  routeStations: gebzeToHalkali.routeStations.slice(pendikPosition, atakoyPosition + 1),
  times: gebzeToHalkaliTimes.slice(pendikPosition, atakoyPosition + 1),
  totalSeconds: localDuration,
  headwayOverride: localHeadway,
});
const atakoyToPendik = makeRoute({
  id: "marmaray-atakoy-to-pendik",
  name: "ATAKÖY - PENDİK (Ara sefer)",
  headsign: "PENDİK",
  direction: 1,
  routeStations: halkaliToGebze.routeStations.slice(
    halkaliToGebze.routeStations.findIndex((station) => station.id === "atakoy"),
    halkaliToGebze.routeStations.findIndex((station) => station.id === "pendik") + 1,
  ),
  times: halkaliToGebzeTimes.slice(
    halkaliToGebze.routeStations.findIndex((station) => station.id === "atakoy"),
    halkaliToGebze.routeStations.findIndex((station) => station.id === "pendik") + 1,
  ),
  totalSeconds: localDuration,
  headwayOverride: localHeadway,
});
const pendikToZeytinburnu = makeRoute({
  id: "marmaray-pendik-to-zeytinburnu",
  name: "PENDİK - ZEYTİNBURNU (Akşam seferi)",
  headsign: "ZEYTİNBURNU",
  direction: 0,
  routeStations: gebzeToHalkali.routeStations.slice(pendikPosition, zeytinburnuPosition + 1),
  times: gebzeToHalkaliTimes.slice(pendikPosition, zeytinburnuPosition + 1),
  totalSeconds: shortTurnDuration,
  headwayOverride: localHeadway,
});
const filterTrips = (route: RawRoute, include: (departure: number) => boolean): RawRoute => {
  const keep = route.trips.tp.map((trip, index) => include(trip[1]!) ? index : -1).filter((index) => index >= 0);
  return {
    ...route,
    trips: {
      id: keep.map((index) => route.trips.id[index]!),
      svc: keep.map((index) => route.trips.svc[index]!),
      tp: keep.map((index) => route.trips.tp[index]!),
    },
  };
};
const routes: RawRoute[] = [
  ...mainRoutes,
  filterTrips(pendikToAtakoy, (departure) => departure < shortTurnCutoff),
  atakoyToPendik,
  filterTrips(pendikToZeytinburnu, (departure) => departure >= shortTurnCutoff),
];

const output: RawDataset = {
  meta: {
    sourceName: "Marmaray saatleri · marmaray.istanbul",
    sourceUrl: SOURCE_URL,
    snapshotDate: SNAPSHOT_DATE,
    validFrom: compactDate(SNAPSHOT_DATE),
    validTo: compactDate(addDaysIso(SNAPSHOT_DATE, VALID_DAYS)),
    generatedAt: new Date().toISOString(),
    modes: ["marmaray"],
    notes: [
      "43 istasyonun sırası, ilk/ikinci/son tren saatleri ve gece son saatleri kaynak sayfadaki Gebze–Halkalı ve Halkalı–Gebze tablolarından aktarılmıştır.",
      "Kaynak sayfa, Marmaray hattında genellikle 15 dakika; Ataköy–Pendik kesiminde 8 dakika, cuma/cumartesi geceleri 30 dakika aralık bildirmektedir. İstasyon satırlarındaki ilk iki saat kullanılarak 8/15 dakikalık aralık seçilir; bu yayınlanmış tam bir sefer çizelgesi değildir.",
      "Kaynak sayfadaki 108 dakikalık Halkalı–Gebze yolculuk süresi istasyonlar arası mesafeye paylaştırılmıştır. Ara istasyon geçiş saatleri ve bu nedenle bütün varış süreleri tahminidir.",
      "Kaynak sayfa, 20:50 sonrasında Pendik'ten Halkalı yönüne kalkan seferlerin Zeytinburnu'nda sonlandığını belirtir; bu saat sonrası Pendik kalkışları ayrı, Zeytinburnu son duraklı güzergâh olarak gösterilir.",
      "Kaynak marmaray.istanbul bir TCDD resmi sitesi değildir; sayfa saatleri TCDD ilk/son sefer bilgilerine dayandırdığını belirtir. Seferler canlı veri değildir; tarife değişiklikleriyle doğrulanmalıdır.",
      "İstasyon koordinatları OpenStreetMap'ten alınmıştır; Fatih istasyonunun koordinatı komşu istasyonlar arasından yaklaşık belirlenmiştir.",
      "Hafta sonu gece sütunundaki 30 dakikalık ek seferler, cuma ve cumartesi hizmet günlerine atanmıştır.",
    ],
  },
  services: {
    "marmaray-daily": dailyService,
    "marmaray-weekend-night": weekendNightService,
  },
  stops: rawStops,
  routes,
};

writeFileSync(OUT_PATH, gzipSync(JSON.stringify(output), { level: 9 }));
const tripCount = routes.reduce((count, route) => count + route.trips.id.length, 0);
console.log(
  `Yazıldı: ${OUT_PATH} | ${rawStops.length} istasyon, ${routes.length} Marmaray yönü/sefer modeli, ${tripCount} planlı kalkış`,
);
