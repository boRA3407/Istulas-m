const FOLD: Record<string, string> = {
  ı: "i",
  İ: "i",
  I: "i",
  ş: "s",
  Ş: "s",
  ğ: "g",
  Ğ: "g",
  ü: "u",
  Ü: "u",
  ö: "o",
  Ö: "o",
  ç: "c",
  Ç: "c",
};

/** Arama için: Türkçe karakterleri ve harf büyüklüğünü yok sayan sade biçim. */
export function foldTr(value: string): string {
  let out = "";
  for (const ch of value) out += FOLD[ch] ?? ch.toLowerCase();
  return out.replace(/\s+/g, " ").trim();
}

export function normalizeLineCode(value: string): string {
  return value.trim().toLocaleUpperCase("en-US");
}

/** İki koordinat arası mesafe (metre). */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
