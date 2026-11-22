import type { Journey, Place } from '@workspace/api-client-react';

const DEFAULT_BOUNDS = { west: 28.84, south: 40.94, east: 29.1, north: 41.12 };

export function RouteMap({
  from,
  to,
  journeys,
  selectedIndex,
}: {
  from: Place | null;
  to: Place | null;
  journeys: Journey[];
  selectedIndex: number;
}) {
  const selected = journeys[selectedIndex] ?? null;
  const points = [
    ...(from ? [{ latitude: from.latitude, longitude: from.longitude }] : []),
    ...(to ? [{ latitude: to.latitude, longitude: to.longitude }] : []),
    ...(selected?.legs.flatMap((leg) => leg.path) ?? []),
  ];
  const bounds = points.length
    ? {
        west: Math.min(...points.map((point) => point.longitude)) - 0.035,
        south: Math.min(...points.map((point) => point.latitude)) - 0.025,
        east: Math.max(...points.map((point) => point.longitude)) + 0.035,
        north: Math.max(...points.map((point) => point.latitude)) + 0.025,
      }
    : DEFAULT_BOUNDS;
  const marker = from ?? to;
  const params = new URLSearchParams({
    bbox: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
    layer: 'mapnik',
  });
  if (marker) params.set('marker', `${marker.latitude},${marker.longitude}`);

  return (
    <iframe
      title="İstanbul haritası"
      src={`https://www.openstreetmap.org/export/embed.html?${params.toString()}`}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        border: 0,
      }}
    />
  );
}
