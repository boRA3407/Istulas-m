// Türkiye 2016'dan beri sabit UTC+03:00 kullanıyor (yaz/kış saati yok).
export const TIMEZONE = "Europe/Istanbul";
const OFFSET_MS = 3 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");

export interface IstanbulParts {
  /** YYYY-MM-DD */
  date: string;
  /** 0 = pazar … 6 = cumartesi */
  dow: number;
  secondsOfDay: number;
}

export function partsAt(ms: number): IstanbulParts {
  const d = new Date(ms + OFFSET_MS);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    dow: d.getUTCDay(),
    secondsOfDay: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds(),
  };
}

/** İstanbul saatiyle gece yarısının gerçek zaman damgası (ms). */
export function midnightMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) - OFFSET_MS;
}

export function addDays(date: string, days: number): string {
  return partsAt(midnightMs(date) + days * DAY_MS + 12 * 3600 * 1000).date;
}

export function dowOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** `2026-11-22T14:05:00+03:00` biçimi. */
export function formatIso(ms: number): string {
  const d = new Date(ms + OFFSET_MS);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+03:00`
  );
}

/** Gün başından saniye → "HH:MM" (24 saati aşan değerler 24'e göre döner). */
export function formatHm(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
}

/** ISO tarih/saat metnini ms'ye çevirir; saat dilimi yoksa İstanbul saati kabul edilir. */
export function parseAt(input: string): number | null {
  let text = input.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text += "T00:00:00";
  // Saat kısmından sonra Z veya ±HH[:MM] yoksa İstanbul saati varsay.
  if (!/T[\d:.]+(Z|[+-]\d{2}(:?\d{2})?)$/i.test(text)) text += "+03:00";
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}
