import { Router, type IRouter } from "express";
import {
  GetIettLiveVehiclesQueryParams,
  GetIettLiveVehiclesResponse,
} from "@workspace/api-zod";
import { getIettLiveVehicles, IettLiveVehiclesUnavailableError } from "../lib/iett-live-vehicles";
import { validationMessage } from "../lib/validation";

const router: IRouter = Router();
const MAX_LINE_CODES = 4;
const VALID_LINE_CODE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,15}$/u;

router.get("/live/iett-vehicles", async (req, res): Promise<void> => {
  const query = GetIettLiveVehiclesQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: validationMessage(query.error) });
    return;
  }

  const lineCodes = [...new Set(query.data.lineCodes.split(",").map((code) => code.trim()).filter(Boolean))];
  if (
    lineCodes.length === 0
    || lineCodes.length > MAX_LINE_CODES
    || lineCodes.some((code) => !VALID_LINE_CODE.test(code))
  ) {
    res.status(400).json({
      error: `lineCodes must contain one to ${MAX_LINE_CODES} valid IETT line codes separated by commas.`,
    });
    return;
  }

  try {
    const result = await getIettLiveVehicles(lineCodes);
    if (result.unavailableLineCodes.length) {
      req.log.warn(
        { lineCodes: result.unavailableLineCodes },
        "IETT live vehicle locations unavailable for some lines",
      );
    }
    res.json(GetIettLiveVehiclesResponse.parse({
      ...result,
      receivedAt: new Date(),
    }));
  } catch (error) {
    if (error instanceof IettLiveVehiclesUnavailableError) {
      req.log.error({ lineCodes }, error.message);
      res.status(502).json({ error: error.message });
      return;
    }
    throw error;
  }
});

export default router;
