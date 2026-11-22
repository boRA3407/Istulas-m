import { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet';
import type { Stop, PlanOption } from '@workspace/api-client-react';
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

function fmtM(m: number | null) {
  if (m == null) return '';
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

export function RouteMap({
  from,
  to,
  options,
  selectedIndex,
}: {
  from: Stop | null;
  to: Stop | null;
  options: PlanOption[];
  selectedIndex: number;
}) {
  const sel = options[selectedIndex] ?? null;
  const fitPoints = useMemo(() => {
    const pts: [number, number][] = [];
    if (from) pts.push([from.latitude, from.longitude]);
    if (to) pts.push([to.latitude, to.longitude]);
    sel?.path.forEach((s) => pts.push([s.latitude, s.longitude]));
    return pts;
  }, [from, to, sel]);
  const single = from && !to ? ([from.latitude, from.longitude] as [number, number]) : to && !from ? ([to.latitude, to.longitude] as [number, number]) : null;

  return (
    <MapContainer center={ISTANBUL} zoom={11} zoomControl={false} className="h-full w-full" data-testid="map-route">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Fitter points={fitPoints} single={single} />
      {options.map((o, i) =>
        i === selectedIndex ? null : (
          <Polyline
            key={`ghost-${o.lineCode}-${i}`}
            positions={o.path.map((s) => [s.latitude, s.longitude])}
            pathOptions={{ color: 'hsl(198 78% 20%)', weight: 3, opacity: 0.18 }}
          />
        ),
      )}
      {sel && (
        <>
          <Polyline
            key={`casing-${selectedIndex}`}
            positions={sel.path.map((s) => [s.latitude, s.longitude])}
            pathOptions={{ color: 'hsl(44 60% 97%)', weight: 10, opacity: 1, lineCap: 'round', lineJoin: 'round' }}
          />
          <Polyline
            key={`line-${selectedIndex}`}
            positions={sel.path.map((s) => [s.latitude, s.longitude])}
            pathOptions={{ color: MODE_INFO[sel.mode].color, weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' }}
          />
          {from && (
            <Polyline
              positions={[[from.latitude, from.longitude], [sel.boardStop.latitude, sel.boardStop.longitude]]}
              pathOptions={{ color: 'hsl(198 78% 20%)', weight: 4, className: 'route-dash' }}
            />
          )}
          {to && (
            <Polyline
              positions={[[sel.alightStop.latitude, sel.alightStop.longitude], [to.latitude, to.longitude]]}
              pathOptions={{ color: 'hsl(198 78% 20%)', weight: 4, className: 'route-dash' }}
            />
          )}
          {sel.path.slice(1, -1).map((s) => (
            <Marker key={`mid-${selectedIndex}-${s.sequence}`} position={[s.latitude, s.longitude]} icon={midIcon}>
              <Tooltip className="pin-tip" direction="top" offset={[0, -4]}>
                {s.name}
              </Tooltip>
            </Marker>
          ))}
          <Marker position={[sel.boardStop.latitude, sel.boardStop.longitude]} icon={boardIcon} zIndexOffset={500}>
            <Tooltip className="pin-tip" direction="right" offset={[10, 0]} permanent>
              Bin: {sel.boardStop.name}
              {sel.boardStop.distanceMeters ? ` · ${fmtM(sel.boardStop.distanceMeters)} yürü` : ''}
            </Tooltip>
          </Marker>
          <Marker position={[sel.alightStop.latitude, sel.alightStop.longitude]} icon={boardIcon} zIndexOffset={500}>
            <Tooltip className="pin-tip" direction="right" offset={[10, 0]} permanent>
              İn: {sel.alightStop.name}
              {sel.alightStop.distanceMeters ? ` · ${fmtM(sel.alightStop.distanceMeters)} yürü` : ''}
            </Tooltip>
          </Marker>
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

export { fmtM };
