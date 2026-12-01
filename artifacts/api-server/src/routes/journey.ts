import { Router, type IRouter } from "express";
import { PlanJourneyQueryParams, PlanJourneyResponse } from "@workspace/api-zod";
import { planJourney, toJourneyResponse } from "../lib/gtfs/journey";
import { addRoadGeometry } from "../lib/gtfs/road-geometry";
import { parseAt } from "../lib/gtfs/time";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();

const BOOLEAN_QUERY_PARAMS = ["includeMetrobus", "includeMetro", "includeBus", "includeMarmaray", "preferFewTransfers"] as const;

function isBooleanQueryValue(value: unknown): value is boolean | "true" | "false" | undefined {
  return value === undefined || value === true || value === false || value === "true" || value === "false";
}

function parseBooleanQueryValue(value: unknown): boolean | undefined {
  if (value === undefined) return undefined;
  return value === true || value === "true";
}

router.get("/journey", async (req, res): Promise<void> => {
  const invalidBooleanParam = BOOLEAN_QUERY_PARAMS.find((name) => !isBooleanQueryValue(req.query[name]));
  if (invalidBooleanParam) {
    res.status(400).json({ error: `"${invalidBooleanParam}" must be true or false.` });
    return;
  }
  const query = PlanJourneyQueryParams.safeParse({
    ...req.query,
    includeMetrobus: parseBooleanQueryValue(req.query.includeMetrobus),
    includeMetro: parseBooleanQueryValue(req.query.includeMetro),
    includeBus: parseBooleanQueryValue(req.query.includeBus),
    includeMarmaray: parseBooleanQueryValue(req.query.includeMarmaray),
    preferFewTransfers: parseBooleanQueryValue(req.query.preferFewTransfers),
  });
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  const {
    fromLat,
    fromLon,
    toLat,
    toLon,
    fromName,
    toName,
    at,
    journeyLimit,
    geometryJourneyIndex,
    maxTransfers,
    includeMetrobus,
    includeMetro,
    includeBus,
    includeMarmaray,
    preferFewTransfers,
  } = query.data;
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
  const journeyParams = {
    journeyLimit,
    maxTransfers,
    includeMetrobus,
    includeMetro,
    includeBus,
    includeMarmaray,
    preferFewTransfers,
  };
  let result = planJourney(from, to, atMs, journeyParams);
  // Measure OSM footpaths first, then rerun the candidate search with those distances.
  const walkDistanceOverrides = await addRoadGeometry(
    result,
    preferFewTransfers,
    geometryJourneyIndex,
    atMs,
  );
  if (walkDistanceOverrides.size > 0) {
    result = planJourney(from, to, atMs, {
      ...journeyParams,
      walkDistanceOverrides,
    });
    await addRoadGeometry(result, preferFewTransfers, geometryJourneyIndex, atMs);
  }
  res.json(PlanJourneyResponse.parse(toJourneyResponse(from, to, atMs, result)));
});

export default router;
