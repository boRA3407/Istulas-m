import { Router, type IRouter } from "express";
import { PlanTripQueryParams, PlanTripResponse } from "@workspace/api-zod";
import { findStop } from "../lib/gtfs/queries";
import { planTrip } from "../lib/gtfs/plan";
import { parseAt } from "../lib/gtfs/time";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();

router.get("/plan", (req, res): void => {
  const query = PlanTripQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  const { from, to, at, radius, limit, departuresPerLine } = query.data;
  const fromStop = findStop(from);
  if (!fromStop) {
    res.status(404).json({ error: `Durak bulunamadı: ${from}` });
    return;
  }
  const toStop = findStop(to);
  if (!toStop) {
    res.status(404).json({ error: `Durak bulunamadı: ${to}` });
    return;
  }
  if (fromStop === toStop) {
    res.status(400).json({ error: "Başlangıç ve varış durağı aynı olamaz." });
    return;
  }
  let atMs = Date.now();
  if (at !== undefined) {
    const parsed = parseAt(at);
    if (parsed === null) {
      res.status(400).json({ error: "`at` geçerli bir ISO 8601 tarih/saat olmalı (ör. 2026-11-22T14:30:00+03:00)." });
      return;
    }
    atMs = parsed;
  }
  res.json(PlanTripResponse.parse(planTrip(fromStop, toStop, atMs, { radius, limit, departuresPerLine })));
});

export default router;
