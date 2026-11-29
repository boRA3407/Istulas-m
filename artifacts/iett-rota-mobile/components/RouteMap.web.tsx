import type { Journey, Place } from '@workspace/api-client-react';

const DEFAULT_BOUNDS = { west: 28.84, south: 40.94, east: 29.1, north: 41.12 };

export function RouteMap({
  from,
  to,
  currentLocation,
  journeys,
  selectedIndex,
  mapOnly,
  onMapPress,
}: {
  from: Place | null;
  to: Place | null;
  currentLocation: { latitude: number; longitude: number } | null;
  journeys: Journey[];
  selectedIndex: number;
  mapOnly: boolean;
  onMapPress: () => void;
}) {
  const selected = journeys[selectedIndex] ?? null;
  const points = [
    ...(from ? [{ latitude: from.latitude, longitude: from.longitude }] : []),
    ...(to ? [{ latitude: to.latitude, longitude: to.longitude }] : []),
    ...(currentLocation ? [currentLocation] : []),
    ...(selected?.legs.flatMap((leg) => (
      leg.type === 'transit' && leg.mode === 'metrobus'
        ? leg.path
        : leg.roadGeometry?.length ? leg.roadGeometry : leg.path
    )) ?? []),
  ];
  const padding = mapOnly ? 0.009 : 0.035;
  const bounds = points.length
    ? {
        west: Math.min(...points.map((point) => point.longitude)) - padding,
        south: Math.min(...points.map((point) => point.latitude)) - padding * 0.72,
        east: Math.max(...points.map((point) => point.longitude)) + padding,
        north: Math.max(...points.map((point) => point.latitude)) + padding * 0.72,
      }
    : DEFAULT_BOUNDS;
  const marker = currentLocation ?? from ?? to;
  const params = new URLSearchParams({
    bbox: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
    layer: 'mapnik',
  });
  if (marker) params.set('marker', `${marker.latitude},${marker.longitude}`);

  return (
    <iframe
      title="İstanbul haritası"
      src={`https://www.openstreetmap.org/export/embed.html?${params.toString()}`}
      onFocus={() => onMapPress()}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        border: 0,
        backgroundColor: '#0b1118',
        filter: 'grayscale(.95) invert(1) sepia(.28) saturate(2.2) hue-rotate(28deg) brightness(.82) contrast(1.1)',
      }}
    />
  );
}
