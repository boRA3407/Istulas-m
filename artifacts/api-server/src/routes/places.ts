import { Router, type IRouter } from "express";
import { SearchPlacesQueryParams, SearchPlacesResponse } from "@workspace/api-zod";
import { searchPlaces } from "../lib/gtfs/places";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();

router.get("/places", async (req, res): Promise<void> => {
  const query = SearchPlacesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }
  const result = await searchPlaces(query.data.q, query.data.limit, query.data.includePlaces);
  res.json(SearchPlacesResponse.parse(result));
});

export default router;
