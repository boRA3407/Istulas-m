import { Router, type IRouter } from "express";
import {
  GetStopDeparturesParams,
  GetStopDeparturesQueryParams,
  GetStopDeparturesResponse,
  GetStopParams,
  GetStopResponse,
  GetStopScheduleParams,
  GetStopScheduleQueryParams,
  GetStopScheduleResponse,
  ListStopsQueryParams,
  ListStopsResponse,
} from "@workspace/api-zod";
import {
  findStop,
  resolveDay,
  searchStops,
  stopDepartures,
  stopDetail,
  stopSchedule,
} from "../lib/gtfs/queries";
import { validationMessage } from "../lib/validation";
import { parseAt } from "../lib/gtfs/time";

const router: IRouter = Router();

router.get("/stops", (req, res): void => {
  const query = ListStopsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  const { q, lat, lon, radius, limit, offset } = query.data;
  if ((lat === undefined) !== (lon === undefined)) {
    res.status(400).json({ error: "`lat` ve `lon` birlikte verilmelidir." });
    return;
  }
  res.json(ListStopsResponse.parse(searchStops({ q, lat, lon, radius, limit, offset })));
});

router.get("/stops/:code", (req, res): void => {
  const params = GetStopParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: validationMessage(params.error) });
    return;
  }
  const stop = findStop(params.data.code);
  if (!stop) {
    res.status(404).json({ error: `Durak bulunamadı: ${params.data.code}` });
    return;
  }
  res.json(GetStopResponse.parse(stopDetail(stop)));
});

router.get("/stops/:code/departures", (req, res): void => {
  const params = GetStopDeparturesParams.safeParse(req.params);
  const query = GetStopDeparturesQueryParams.safeParse(req.query);
  if (!params.success || !query.success) {
    res.status(400).json({ error: validationMessage(params.success ? query.error! : params.error) });
    return;
  }
  const stop = findStop(params.data.code);
  if (!stop) {
    res.status(404).json({ error: `Durak bulunamadı: ${params.data.code}` });
    return;
  }
  let atMs = Date.now();
  if (query.data.at !== undefined) {
    const parsed = parseAt(query.data.at);
    if (parsed === null) {
      res.status(400).json({ error: "`at` geçerli bir ISO 8601 tarih/saat olmalı (ör. 2026-11-22T14:30:00+03:00)." });
      return;
    }
    atMs = parsed;
  }
  res.json(GetStopDeparturesResponse.parse(stopDepartures(stop, atMs, query.data.limit, query.data.line)));
});

router.get("/stops/:code/schedule", (req, res): void => {
  const params = GetStopScheduleParams.safeParse(req.params);
  const query = GetStopScheduleQueryParams.safeParse(req.query);
  if (!params.success || !query.success) {
    res.status(400).json({ error: validationMessage(params.success ? query.error! : params.error) });
    return;
  }
  const stop = findStop(params.data.code);
  if (!stop) {
    res.status(404).json({ error: `Durak bulunamadı: ${params.data.code}` });
    return;
  }
  const day = resolveDay({ day: query.data.day, date: query.data.date }, Date.now());
  if (!day.ok) {
    res.status(400).json({ error: day.error });
    return;
  }
  res.json(GetStopScheduleResponse.parse(stopSchedule(stop, day.selection, query.data.line)));
});

export default router;
