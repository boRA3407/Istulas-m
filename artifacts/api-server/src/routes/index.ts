import { Router, type IRouter } from "express";
import healthRouter from "./health";
import datasetRouter from "./dataset";
import stopsRouter from "./stops";
import linesRouter from "./lines";
import planRouter from "./plan";
import placesRouter from "./places";
import journeyRouter from "./journey";
import liveVehiclesRouter from "./live-vehicles";

const router: IRouter = Router();

router.use(healthRouter);
router.use(datasetRouter);
router.use(stopsRouter);
router.use(linesRouter);
router.use(planRouter);
router.use(placesRouter);
router.use(journeyRouter);
router.use(liveVehiclesRouter);

export default router;
