import { Router, type IRouter } from "express";
import { PlanJourneyQueryParams, PlanJourneyResponse } from "@workspace/api-zod";
import { planJourney, toJourneyResponse } from "../lib/gtfs/journey";
import { addRoadGeometry } from "../lib/gtfs/road-geometry";
import { parseAt } from "../lib/gtfs/time";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();

router.get("/journey", async (req, res): Promise<void> => {
  const query = PlanJourneyQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  const { fromLat, fromLon, toLat, toLon, fromName, toName, at, maxTransfers } = query.data;
  let atMs = Date.now();
  if (at !== undefined) {
    const parsed = parseAt(at);
    if (parsed === null) {
      res.status(400).json({ error: "`at` geçerli bir ISO 8601 tarih/saat olmalı (ör. 2026-11-22T14:30:00+03:00)." });
      return;
    }
    atMs = parsed;
  }
  const from = { name: fromName ?? "Başlangıç", latitude: fromLat, longitude: fromLon };
  const to = { name: toName ?? "Varış", latitude: toLat, longitude: toLon };
  const result = planJourney(from, to, atMs, { maxTransfers });
  await addRoadGeometry(result);
  res.json(PlanJourneyResponse.parse(toJourneyResponse(from, to, atMs, result)));
});

export default router;
