import { Fragment, useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import type { Journey, Place } from '@workspace/api-client-react';
import { MODE_INFO } from '@/lib/mode';

const ISTANBUL: [number, number] = [41.01, 28.97];

const endIcon = (kind: 'a' | 'b') =>
  L.divIcon({
    className: 'stop-pin',
    html: `<div class="pin-end pin-${kind}"><span>${kind === 'a' ? 'A' : 'B'}</span></div>`,
    iconSize: [30, 30],
    iconAnchor: [4, 30],
  });
const boardIcon = L.divIcon({
  className: 'stop-pin',
  html: '<div style="position:relative"><div class="pulse"></div><div class="pin-board"></div></div>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});
const midIcon = L.divIcon({ className: 'stop-pin', html: '<div class="pin-mid"></div>', iconSize: [9, 9], iconAnchor: [4.5, 4.5] });
const A_ICON = endIcon('a');
const B_ICON = endIcon('b');

function linesForLeg(leg: Journey['legs'][number]) {
  if (leg.type === 'walk') {
    return leg.geometryStatus === 'routed' && leg.roadGeometry?.length ? [leg.roadGeometry] : [];
  }
  if (leg.type === 'transit' && leg.mode === 'bus' && leg.roadGeometryPaths !== null) {
    return leg.roadGeometryPaths;
  }
  return [leg.path];
}

function Fitter({ points, single }: { points: [number, number][]; single: [number, number] | null }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    const mobile = window.innerWidth < 768;
    if (points.length >= 2) {
      map.flyToBounds(L.latLngBounds(points), {
        paddingTopLeft: mobile ? [30, 30] : [440, 50],
        paddingBottomRight: mobile ? [30, 30] : [50, 50],
        duration: 1.1,
        maxZoom: 16,
      });
    } else if (single) {
      map.flyTo(single, 15, { duration: 1 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, single?.[0], single?.[1]]);
  return null;
}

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
  const fitPoints = useMemo(() => {
    const pts: [number, number][] = [];
    if (from) pts.push([from.latitude, from.longitude]);
    if (to) pts.push([to.latitude, to.longitude]);
    selected?.legs.forEach((leg) => linesForLeg(leg).forEach((path) =>
      path.forEach((point) => pts.push([point.latitude, point.longitude]))));
    return pts;
  }, [from, to, selected]);
  const single = from && !to ? ([from.latitude, from.longitude] as [number, number]) : to && !from ? ([to.latitude, to.longitude] as [number, number]) : null;

  return (
    <MapContainer center={ISTANBUL} zoom={11} zoomControl={false} className="h-full w-full" data-testid="map-route">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        className="route-map-dark-tiles"
      />
      <Fitter points={fitPoints} single={single} />
      {selected && (
        <>
          {selected.legs.map((leg, index) => {
            const paths = linesForLeg(leg);
            const color = leg.type === 'walk' ? 'hsl(198 78% 20%)' : MODE_INFO[leg.mode ?? 'bus'].color;
            return (
              <Fragment key={`leg-${selectedIndex}-${index}`}>
                {paths.map((path, pathIndex) => {
                  const positions = path.map((point) => [point.latitude, point.longitude] as [number, number]);
                  return positions.length > 1 ? (
                    <Fragment key={`leg-${selectedIndex}-${index}-path-${pathIndex}`}>
                      <Polyline
                        positions={positions}
                        pathOptions={{ color: 'hsl(44 60% 97%)', weight: leg.type === 'walk' ? 7 : 10, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }}
                      />
                      <Polyline
                        positions={positions}
                        pathOptions={{
                          color,
                          weight: leg.type === 'walk' ? 4 : 6,
                          opacity: 1,
                          lineCap: 'round',
                          lineJoin: 'round',
                          ...(leg.type === 'walk' ? { className: 'route-dash' } : {}),
                        }}
                      />
                    </Fragment>
                  ) : null;
                })}
                {leg.type === 'transit' && (
                  <>
                    <Marker position={[leg.from.latitude, leg.from.longitude]} icon={boardIcon} zIndexOffset={500}>
                      <Tooltip className="pin-tip" direction="right" offset={[10, 0]}>
                        Bin: {leg.from.name} · {leg.lineCode} yön {leg.headsign}
                      </Tooltip>
                    </Marker>
                    <Marker position={[leg.to.latitude, leg.to.longitude]} icon={midIcon} zIndexOffset={450}>
                      <Tooltip className="pin-tip" direction="top" offset={[0, -4]}>
                        İn: {leg.to.name}
                      </Tooltip>
                    </Marker>
                  </>
                )}
              </Fragment>
            );
          })}
        </>
      )}
      {from && (
        <Marker position={[from.latitude, from.longitude]} icon={A_ICON} zIndexOffset={1000}>
          <Tooltip className="pin-tip" direction="top" offset={[10, -30]}>
            {from.name}
          </Tooltip>
        </Marker>
      )}
      {to && (
        <Marker position={[to.latitude, to.longitude]} icon={B_ICON} zIndexOffset={1000}>
          <Tooltip className="pin-tip" direction="top" offset={[10, -30]}>
            {to.name}
          </Tooltip>
        </Marker>
      )}
    </MapContainer>
  );
}
