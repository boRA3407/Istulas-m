import { Platform } from 'react-native';
import {
  getIettLiveVehicles,
  type IettLiveVehicle,
  type IettLiveVehicleList,
} from '@workspace/api-client-react';

const IETT_LIVE_ENDPOINT = 'https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx';
const SERVER_WAIT_MS = 2_500;
const DIRECT_REQUEST_TIMEOUT_MS = 8_000;
const MAX_POSITION_AGE_MS = 3 * 60_000;

function decodeXml(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function extractJsonPayload(xml: string): string {
  const result = xml.match(
    /<(?:[\w.-]+:)?GetHatOtoKonum_jsonResult(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?GetHatOtoKonum_jsonResult>/i,
  );
  if (!result) throw new Error('İETT canlı konum yanıtında araç listesi bulunamadı.');
  return decodeXml(result[1] ?? '').trim();
}

function parseObservedAt(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.trim().replace(' ', 'T');
  const withTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)
    ? normalized
    : `${normalized}+03:00`;
  const parsed = new Date(withTimezone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseVehicles(payload: string, requestedLineCode: string): IettLiveVehicle[] {
  if (!payload || payload === 'null') return [];
  const parsed: unknown = JSON.parse(payload);
  if (!Array.isArray(parsed)) throw new Error('İETT canlı konum yanıtının biçimi beklenenden farklı.');

  const now = Date.now();
  return parsed.flatMap((item): IettLiveVehicle[] => {
    if (typeof item !== 'object' || item === null) return [];
    const record = item as Record<string, unknown>;
    const vehicleCode = typeof record.kapino === 'string' ? record.kapino.trim() : '';
    const lineCode = typeof record.hatkodu === 'string' && record.hatkodu.trim()
      ? record.hatkodu.trim()
      : requestedLineCode;
    const direction = typeof record.yon === 'string' ? record.yon.trim() : '';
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

    return [{
      lineCode,
      vehicleCode,
      direction,
      latitude,
      longitude,
      observedAt: observedAt.toISOString(),
      nearbyStopCode: record.yakinDurakKodu == null || record.yakinDurakKodu === ''
        ? null
        : String(record.yakinDurakKodu),
    }];
  });
}

function linkAbortSignal(parent: AbortSignal | undefined, controller: AbortController): () => void {
  if (!parent) return () => undefined;
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  return () => parent.removeEventListener('abort', abort);
}

async function getFromServer(lineCodes: string[], signal?: AbortSignal): Promise<IettLiveVehicleList> {
  const controller = new AbortController();
  const unlinkAbort = linkAbortSignal(signal, controller);
  const timeout = setTimeout(() => controller.abort(), SERVER_WAIT_MS);
  try {
    return await getIettLiveVehicles(
      { lineCodes: lineCodes.join(',') },
      { signal: controller.signal },
    );
  } finally {
    clearTimeout(timeout);
    unlinkAbort();
  }
}

async function fetchLineDirect(lineCode: string, parentSignal?: AbortSignal): Promise<IettLiveVehicle[]> {
  const controller = new AbortController();
  const unlinkAbort = linkAbortSignal(parentSignal, controller);
  const timeout = setTimeout(() => controller.abort(), DIRECT_REQUEST_TIMEOUT_MS);
  const requestBody = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetHatOtoKonum_json xmlns="http://tempuri.org/">
      <HatKodu>${escapeXml(lineCode)}</HatKodu>
    </GetHatOtoKonum_json>
  </soap:Body>
</soap:Envelope>`;

  try {
    const response = await fetch(IETT_LIVE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: '"http://tempuri.org/GetHatOtoKonum_json"',
      },
      body: requestBody,
      signal: controller.signal,
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`İETT servisi HTTP ${response.status}.`);
    return parseVehicles(extractJsonPayload(body), lineCode);
  } finally {
    clearTimeout(timeout);
    unlinkAbort();
  }
}

export async function fetchIettLiveVehiclesDirect(
  lineCodes: string[],
  signal?: AbortSignal,
): Promise<IettLiveVehicleList> {
  const requestedLineCodes = [...new Set(lineCodes.map((code) => code.trim()).filter(Boolean))];
  const results = await Promise.all(
    requestedLineCodes.map(async (lineCode) => {
      try {
        return { lineCode, vehicles: await fetchLineDirect(lineCode, signal), error: false };
      } catch {
        return { lineCode, vehicles: [] as IettLiveVehicle[], error: true };
      }
    }),
  );
  const unavailableLineCodes = results.flatMap((result) => result.error ? [result.lineCode] : []);
  if (unavailableLineCodes.length === requestedLineCodes.length && requestedLineCodes.length > 0) {
    throw new Error('İETT canlı araç servisine doğrudan da ulaşılamıyor.');
  }

  return {
    vehicles: results.flatMap((result) => result.vehicles),
    unavailableLineCodes,
    receivedAt: new Date().toISOString(),
  };
}

export async function fetchIettLiveVehiclesWithFallback(
  lineCodes: string[],
  signal?: AbortSignal,
  onDirectFallback?: () => void,
): Promise<IettLiveVehicleList> {
  const requestedLineCodes = [...new Set(lineCodes.map((code) => code.trim()).filter(Boolean))];
  if (Platform.OS === 'web') {
    return getIettLiveVehicles({ lineCodes: requestedLineCodes.join(',') }, { signal });
  }

  let serverResult: IettLiveVehicleList;
  try {
    serverResult = await getFromServer(requestedLineCodes, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    onDirectFallback?.();
    return fetchIettLiveVehiclesDirect(requestedLineCodes, signal);
  }

  if (!serverResult.unavailableLineCodes.length) return serverResult;

  onDirectFallback?.();
  const directResult = await fetchIettLiveVehiclesDirect(serverResult.unavailableLineCodes, signal);
  const vehiclesById = new Map<string, IettLiveVehicle>();
  for (const vehicle of [...serverResult.vehicles, ...directResult.vehicles]) {
    vehiclesById.set(`${vehicle.lineCode}\u0000${vehicle.vehicleCode}`, vehicle);
  }
  return {
    ...serverResult,
    vehicles: [...vehiclesById.values()],
    unavailableLineCodes: directResult.unavailableLineCodes,
    receivedAt: directResult.receivedAt,
  };
}
