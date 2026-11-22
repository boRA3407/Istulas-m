import { loadDataset, timeAt, type Route, type Stop } from "./dataset";
import { coverageNotice, servicesForDate, toStop } from "./queries";
import { haversineMeters } from "./text";
import { addDays, formatHm, formatIso, midnightMs, partsAt } from "./time";

const naturalSort = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export interface PlanParams {
  radius: number;
  limit: number;
  departuresPerLine: number;
}

interface Near {
  pos: number;
  distance: number;
}

interface RouteCandidate {
  route: Route;
  board: Near[];
  alight: Near[];
}

interface Pair {
  route: Route;
  boardPos: number;
  alightPos: number;
  walk: number;
  segment: number;
}

interface Departure {
  absMs: number;
  arrivalMs: number;
  estimated: boolean;
  tripId: string;
}

function stopsWithin(center: Stop, radius: number): Map<number, number> {
  const ds = loadDataset();
  const out = new Map<number, number>();
  for (const stop of ds.stops) {
    const distance = haversineMeters(center.latitude, center.longitude, stop.latitude, stop.longitude);
    if (distance <= radius) out.set(stop.index, distance);
  }
  // Seçilen durak her zaman aday olmalı (yuvarlama/sınır farkına karşı).
  out.set(center.index, 0);
  return out;
}

/** Bir güzergâhta başlangıca yakın bir durakta binip varışa yakın sonraki bir durakta inmenin en kısa yürüyüşlü çifti. */
function bestPair(candidate: RouteCandidate): Pair | null {
  let best: Pair | null = null;
  for (const b of candidate.board) {
    for (const a of candidate.alight) {
      if (a.pos <= b.pos) continue;
      const walk = b.distance + a.distance;
      const segment = a.pos - b.pos;
      if (!best || walk < best.walk || (walk === best.walk && segment < best.segment)) {
        best = { route: candidate.route, boardPos: b.pos, alightPos: a.pos, walk, segment };
      }
    }
  }
  return best;
}

export function planTrip(from: Stop, to: Stop, atMs: number, params: PlanParams) {
  const ds = loadDataset();
  const atMinute = Math.floor(atMs / 60000) * 60000;
  const today = partsAt(atMs).date;

  const nearFrom = stopsWithin(from, params.radius);
  const nearTo = stopsWithin(to, params.radius);

  // 1) Hem başlangıca hem varışa yakın durağı olan güzergâhlar.
  const candidates = new Map<Route, RouteCandidate>();
  const entryOf = (route: Route): RouteCandidate => {
    let entry = candidates.get(route);
    if (!entry) {
      entry = { route, board: [], alight: [] };
      candidates.set(route, entry);
    }
    return entry;
  };
  for (const [stopIndex, distance] of nearFrom) {
    for (const { route, pos } of ds.occurrences.get(stopIndex) ?? []) {
      if (pos === route.stops.length - 1) continue; // son durak: yolcu alınmaz
      entryOf(route).board.push({ pos, distance });
    }
  }
  for (const [stopIndex, distance] of nearTo) {
    for (const { route, pos } of ds.occurrences.get(stopIndex) ?? []) {
      if (pos === 0) continue; // ilk durak: oraya varılmaz
      entryOf(route).alight.push({ pos, distance });
    }
  }

  // 2) Güzergâh başına en iyi biniş/iniş çifti, hat başına en kısa yürüyüşlü çift.
  const bestByLine = new Map<string, Pair[]>();
  for (const candidate of candidates.values()) {
    if (candidate.board.length === 0 || candidate.alight.length === 0) continue;
    const pair = bestPair(candidate);
    if (!pair) continue;
    const list = bestByLine.get(pair.route.line);
    if (list) list.push(pair);
    else bestByLine.set(pair.route.line, [pair]);
  }

  const days = [-1, 0, 1].map((offset) => {
    const date = addDays(today, offset);
    return { base: midnightMs(date), serviceIds: servicesForDate(ds, date) };
  });
  const anyService = days.some((d) => d.serviceIds.length > 0);

  interface Option {
    pair: Pair;
    departures: Departure[];
    firstArrivalMs: number;
  }
  const options: Option[] = [];
  let candidateLines = 0;

  for (const pairs of bestByLine.values()) {
    candidateLines++;
    const chosen = pairs.reduce((a, b) => (b.walk < a.walk || (b.walk === a.walk && b.segment < a.segment) ? b : a));
    const boardStop = chosen.route.stops[chosen.boardPos]!;
    const alightStop = chosen.route.stops[chosen.alightPos]!;

    // Aynı biniş ve iniş durağını kullanan varyantların seferlerini birleştir.
    const variants = pairs.filter(
      (p) =>
        p.route.stops[p.boardPos] === boardStop && p.route.stops[p.alightPos] === alightStop,
    );
    // Güzergâh çizgisi için en çok seferi olan varyant temsilci olur.
    const representative = variants.reduce((a, b) => (b.route.trips.length > a.route.trips.length ? b : a));

    const departures: Departure[] = [];
    for (const variant of variants) {
      for (const day of days) {
        for (const serviceId of day.serviceIds) {
          for (const trip of variant.route.byService.get(serviceId) ?? []) {
            const board = timeAt(variant.route, trip, variant.boardPos);
            const arrival = timeAt(variant.route, trip, variant.alightPos);
            const absMs = day.base + Math.round(board.seconds / 60) * 60000;
            if (absMs < atMinute) continue;
            const arrivalMs = day.base + Math.round(arrival.seconds / 60) * 60000;
            departures.push({
              absMs,
              arrivalMs,
              estimated: board.estimated || arrival.estimated,
              tripId: trip.id,
            });
          }
        }
      }
    }
    if (departures.length === 0) continue;
    departures.sort((a, b) => a.absMs - b.absMs || naturalSort(a.tripId, b.tripId));
    // Çevrim hatlarında aynı yolculuk birden fazla güzergâh varyantında geçebilir; aynı kalkış/varış bir kez gösterilir.
    const unique = departures.filter(
      (d, i) => i === 0 || d.absMs !== departures[i - 1]!.absMs || d.arrivalMs !== departures[i - 1]!.arrivalMs,
    );
    const kept = unique.slice(0, params.departuresPerLine);
    options.push({
      pair: representative,
      departures: kept,
      firstArrivalMs: Math.min(...kept.map((d) => d.arrivalMs)),
    });
  }

  options.sort(
    (a, b) =>
      a.firstArrivalMs - b.firstArrivalMs ||
      a.departures[0]!.absMs - b.departures[0]!.absMs ||
      naturalSort(a.pair.route.line, b.pair.route.line),
  );

  let notice: string | null = null;
  if (options.length === 0) {
    if (!anyService) notice = `Bu tarih için çizelge yok. ${coverageNotice(ds)}`;
    else if (candidateLines === 0) {
      notice = `Bu iki durak arasında (${params.radius} m çevresinde) aktarmasız sefer bulunamadı. Yolculuk aktarma gerektiriyor olabilir.`;
    } else notice = "Bu güzergâh için yaklaşan planlanan sefer bulunamadı.";
  }

  return {
    from: toStop(from),
    to: toStop(to),
    requestedAt: formatIso(atMs),
    radiusMeters: params.radius,
    notice,
    options: options.slice(0, params.limit).map(({ pair, departures }) => {
      const { route, boardPos, alightPos } = pair;
      const point = (stop: Stop, pos: number, center: Stop | null) => ({
        sequence: pos + 1,
        code: stop.code,
        name: stop.name,
        direction: stop.direction,
        latitude: stop.latitude,
        longitude: stop.longitude,
        distanceMeters:
          center === null
            ? null
            : Math.round(haversineMeters(center.latitude, center.longitude, stop.latitude, stop.longitude)),
      });
      const path = route.stops
        .slice(boardPos, alightPos + 1)
        .map((stop, i) =>
          point(stop, boardPos + i, i === 0 ? from : boardPos + i === alightPos ? to : null),
        );
      return {
        lineCode: route.line,
        mode: route.mode,
        routeName: route.name,
        headsign: route.headsign,
        direction: route.direction,
        boardStop: path[0]!,
        alightStop: path[path.length - 1]!,
        stopCount: alightPos - boardPos,
        path,
        departures: departures.map((d) => ({
          time: formatHm((d.absMs - midnightMs(partsAt(d.absMs).date)) / 1000),
          arrivalTime: formatHm((d.arrivalMs - midnightMs(partsAt(d.arrivalMs).date)) / 1000),
          dateTime: formatIso(d.absMs),
          arrivalDateTime: formatIso(d.arrivalMs),
          minutesUntil: Math.round((d.absMs - atMinute) / 60000),
          durationMinutes: Math.max(0, Math.round((d.arrivalMs - d.absMs) / 60000)),
          estimated: d.estimated,
          tripId: d.tripId,
        })),
      };
    }),
  };
}
