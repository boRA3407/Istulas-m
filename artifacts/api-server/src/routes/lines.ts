import { Router, type IRouter } from "express";
import {
  GetLineParams,
  GetLineResponse,
  GetLineTimetableParams,
  GetLineTimetableQueryParams,
  GetLineTimetableResponse,
  ListLinesQueryParams,
  ListLinesResponse,
} from "@workspace/api-zod";
import { findLine, lineDetail, lineTimetable, resolveDay, searchLines } from "../lib/gtfs/queries";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();

router.get("/lines", (req, res): void => {
  const query = ListLinesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  res.json(ListLinesResponse.parse(searchLines(query.data)));
});

router.get("/lines/:code", (req, res): void => {
  const params = GetLineParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: validationMessage(params.error) });
    return;
  }
  const line = findLine(params.data.code);
  if (!line) {
    res.status(404).json({ error: `Hat bulunamadı: ${params.data.code}` });
    return;
  }
  res.json(GetLineResponse.parse(lineDetail(line)));
});

router.get("/lines/:code/timetable", (req, res): void => {
  const params = GetLineTimetableParams.safeParse(req.params);
  const query = GetLineTimetableQueryParams.safeParse(req.query);
  if (!params.success || !query.success) {
    res.status(400).json({ error: validationMessage(params.success ? query.error! : params.error) });
    return;
  }
  const line = findLine(params.data.code);
  if (!line) {
    res.status(404).json({ error: `Hat bulunamadı: ${params.data.code}` });
    return;
  }
  const day = resolveDay({ day: query.data.day, date: query.data.date }, Date.now());
  if (!day.ok) {
    res.status(400).json({ error: day.error });
    return;
  }
  res.json(GetLineTimetableResponse.parse(lineTimetable(line, day.selection)));
});

export default router;
