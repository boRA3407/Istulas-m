import { Router, type IRouter } from "express";
import healthRouter from "./health";
import datasetRouter from "./dataset";
import stopsRouter from "./stops";
import linesRouter from "./lines";

const router: IRouter = Router();

router.use(healthRouter);
router.use(datasetRouter);
router.use(stopsRouter);
router.use(linesRouter);

export default router;
