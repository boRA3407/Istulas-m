import { Router, type IRouter } from "express";
import { GetDatasetInfoResponse } from "@workspace/api-zod";
import { datasetInfo } from "../lib/gtfs/queries";

const router: IRouter = Router();

router.get("/meta", (_req, res): void => {
  res.json(GetDatasetInfoResponse.parse(datasetInfo(Date.now())));
});

export default router;
