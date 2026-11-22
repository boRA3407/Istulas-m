import app from "./app";
import { logger } from "./lib/logger";
import { loadDataset } from "./lib/gtfs/dataset";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const dataset = loadDataset();
logger.info(
  { stops: dataset.stops.length, lines: dataset.lineCodes.length, trips: dataset.tripCount },
  "GTFS verisi yüklendi",
);

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});
