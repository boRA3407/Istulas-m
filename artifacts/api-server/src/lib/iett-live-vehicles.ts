export interface IettLiveVehicle {
  lineCode: string;
  vehicleCode: string;
  direction: string;
  latitude: number;
  longitude: number;
  observedAt: Date;
  nearbyStopCode: string | null;
}

const IETT_ENDPOINT = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";
const CACHE_TTL_MS = 10_000;
const MAX_POSITION_AGE_MS = 3 * 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

const lineCache = new Map<string, { expiresAt: number; vehicles: IettLiveVehicle[] }>();

export class IettLiveVehiclesUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IettLiveVehiclesUnavailableError";
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function decodeXml(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function extractJsonPayload(xml: string): string {
  const result = xml.match(
    /<(?:[\w.-]+:)?GetHatOtoKonum_jsonResult(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?GetHatOtoKonum_jsonResult>/i,
  );
  if (result) return decodeXml(result[1] ?? "").trim();

  const fault = xml.match(/<(?:[\w.-]+:)?faultstring(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?faultstring>/i);
  throw new Error(fault ? decodeXml(fault[1] ?? "").trim() : "İETT SOAP yanıtında araç listesi bulunamadı.");
}

function parseObservedAt(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replace(" ", "T");
  const withTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)
    ? normalized
    : `${normalized}+03:00`;
  const parsed = new Date(withTimezone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseVehicleList(payload: string, requestedLineCode: string): IettLiveVehicle[] {
  if (!payload || payload === "null") return [];
  const parsed: unknown = JSON.parse(payload);
  if (!Array.isArray(parsed)) throw new Error("İETT araç verisinin biçimi beklenenden farklı.");

  const now = Date.now();
  return parsed.flatMap((item): IettLiveVehicle[] => {
    if (typeof item !== "object" || item === null) return [];
    const record = item as Record<string, unknown>;
    const vehicleCode = typeof record.kapino === "string" ? record.kapino.trim() : "";
    const lineCode = typeof record.hatkodu === "string" && record.hatkodu.trim()
      ? record.hatkodu.trim()
      : requestedLineCode;
    const direction = typeof record.yon === "string" ? record.yon.trim() : "";
    const latitude = Number(record.enlem);
    const longitude = Number(record.boylam);
    const observedAt = parseObservedAt(record.son_konum_zamani);
    const age = observedAt ? now - observedAt.getTime() : Number.POSITIVE_INFINITY;

    if (
      !vehicleCode
      || !observedAt
      || age > MAX_POSITION_AGE_MS
      || age < -60_000
      || !Number.isFinite(latitude)
      || !Number.isFinite(longitude)
      || latitude < -90
      || latitude > 90
      || longitude < -180
      || longitude > 180
    ) {
      return [];
    }

    const nearbyStopCode = record.yakinDurakKodu == null || record.yakinDurakKodu === ""
      ? null
      : String(record.yakinDurakKodu);

    return [{
      lineCode,
      vehicleCode,
      direction,
      latitude,
      longitude,
      observedAt,
      nearbyStopCode,
    }];
  });
}

async function fetchLine(lineCode: string): Promise<IettLiveVehicle[]> {
  const cached = lineCache.get(lineCode);
  if (cached && cached.expiresAt > Date.now()) return cached.vehicles;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const requestBody = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetHatOtoKonum_json xmlns="http://tempuri.org/">
      <HatKodu>${escapeXml(lineCode)}</HatKodu>
    </GetHatOtoKonum_json>
  </soap:Body>
</soap:Envelope>`;

  try {
    const response = await fetch(IETT_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: '"http://tempuri.org/GetHatOtoKonum_json"',
      },
      body: requestBody,
      signal: controller.signal,
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`İETT servisi HTTP ${response.status}: ${body.slice(0, 200)}`);
    }

    const vehicles = parseVehicleList(extractJsonPayload(body), lineCode);
    lineCache.set(lineCode, { expiresAt: Date.now() + CACHE_TTL_MS, vehicles });
    return vehicles;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getIettLiveVehicles(lineCodes: string[]): Promise<{
  vehicles: IettLiveVehicle[];
  unavailableLineCodes: string[];
}> {
  const results = await Promise.all(
    lineCodes.map(async (lineCode) => {
      try {
        return { lineCode, vehicles: await fetchLine(lineCode), error: null };
      } catch (error) {
        return { lineCode, vehicles: [] as IettLiveVehicle[], error };
      }
    }),
  );
  const unavailableLineCodes = results.flatMap((result) => result.error ? [result.lineCode] : []);

  if (unavailableLineCodes.length === lineCodes.length) {
    throw new IettLiveVehiclesUnavailableError("İBB canlı araç servisine şu anda ulaşılamıyor.");
  }

  return {
    vehicles: results.flatMap((result) => result.vehicles),
    unavailableLineCodes,
  };
}
