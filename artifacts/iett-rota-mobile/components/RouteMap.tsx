import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Marker, Polygon, Polyline, UrlTile, type LatLng } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import type { IettLiveVehicle, Journey, JourneyLeg, Place } from '@workspace/api-client-react';
import { MODE_INFO } from '@/constants/modes';
import { useColors } from '@/hooks/useColors';

function formatDistance(meters: number | null) {
  if (meters == null) return 'mesafe bilinmiyor';
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

function segmentMidpoint(coordinates: LatLng[]): LatLng | null {
  if (coordinates.length < 2) return null;
  const middle = Math.floor(coordinates.length / 2);
  if (coordinates.length % 2 === 1) return coordinates[middle];
  const before = coordinates[middle - 1];
  const after = coordinates[middle];
  return {
    latitude: (before.latitude + after.latitude) / 2,
    longitude: (before.longitude + after.longitude) / 2,
  };
}

function distanceToPolylineMeters(
  point: { latitude: number; longitude: number },
  coordinates: Array<{ latitude: number; longitude: number }>,
): number {
  if (coordinates.length === 0) return Number.POSITIVE_INFINITY;
  const latitudeScale = 111_320;
  const longitudeScale = latitudeScale * Math.cos(point.latitude * Math.PI / 180);
  let nearest = Number.POSITIVE_INFINITY;

  for (let index = 0; index < coordinates.length; index += 1) {
    const start = coordinates[index];
    if (!start) continue;
    const startX = (start.longitude - point.longitude) * longitudeScale;
    const startY = (start.latitude - point.latitude) * latitudeScale;
    const next = coordinates[index + 1];
    if (!next) {
      nearest = Math.min(nearest, Math.hypot(startX, startY));
      continue;
    }
    const endX = (next.longitude - point.longitude) * longitudeScale;
    const endY = (next.latitude - point.latitude) * latitudeScale;
    const dx = endX - startX;
    const dy = endY - startY;
    const segmentLengthSquared = dx * dx + dy * dy;
    const progress = segmentLengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, -(startX * dx + startY * dy) / segmentLengthSquared));
    nearest = Math.min(nearest, Math.hypot(startX + progress * dx, startY + progress * dy));
  }

  return nearest;
}

function normalizeDirection(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isNearSelectedBusSection(vehicle: IettLiveVehicle, leg: JourneyLeg): boolean {
  const selectedDirection = normalizeDirection(leg.headsign);
  const vehicleDirection = normalizeDirection(vehicle.direction);
  if (!selectedDirection || vehicleDirection !== selectedDirection) return false;

  if (
    vehicle.nearbyStopCode
    && leg.path.some((point) => point.code === vehicle.nearbyStopCode)
  ) {
    return true;
  }
  const roadPaths = leg.roadGeometryPaths?.filter((path) => path.length >= 2) ?? [];
  if (roadPaths.length > 0) {
    return roadPaths.some((path) => distanceToPolylineMeters(vehicle, path) <= 800);
  }
  const coordinates = leg.roadGeometry?.length
    ? leg.roadGeometry
    : leg.path.map(({ latitude, longitude }) => ({ latitude, longitude }));
  return distanceToPolylineMeters(vehicle, coordinates) <= 800;
}

function mapLinesForLeg(leg: Journey['legs'][number]) {
  if (leg.type === 'walk') {
    return leg.geometryStatus === 'routed' && leg.roadGeometry?.length ? [leg.roadGeometry] : [];
  }
  if (leg.mode === 'metrobus') return [leg.path];
  if (leg.mode === 'bus' && leg.roadGeometryPaths !== null) return leg.roadGeometryPaths;
  return leg.roadGeometry?.length ? [leg.roadGeometry] : [leg.path];
}

const ISTANBUL_REGION = {
  latitude: 41.01,
  longitude: 28.97,
  latitudeDelta: 0.14,
  longitudeDelta: 0.14,
};

const DARK_MAP_MASK_COLOR = 'rgba(8, 14, 24, 0.58)';
const DARK_MAP_MASKS = Array.from({ length: 24 }, (_, index) => {
  const west = -180 + index * 15;
  const east = west + 15;
  return [
    { latitude: -85, longitude: west },
    { latitude: 85, longitude: west },
    { latitude: 85, longitude: east },
    { latitude: -85, longitude: east },
  ];
});

export function RouteMap({
  from,
  to,
  currentLocation,
  journeys,
  selectedIndex,
  liveIettVehicles,
  mapOnly,
  onMapPress,
}: {
  from: Place | null;
  to: Place | null;
  currentLocation: { latitude: number; longitude: number } | null;
  journeys: Journey[];
  selectedIndex: number;
  liveIettVehicles: IettLiveVehicle[];
  mapOnly: boolean;
  onMapPress: () => void;
}) {
  const colors = useColors();
  const mapRef = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { height } = useWindowDimensions();
  const selected = journeys[selectedIndex] ?? null;
  const liveBusLegs = selected?.legs.filter(
    (leg): leg is JourneyLeg & { type: 'transit'; mode: 'bus' } =>
      leg.type === 'transit' && leg.mode === 'bus' && !!leg.lineCode,
  ) ?? [];
  const selectedLiveVehicles = liveIettVehicles.filter((vehicle) =>
    liveBusLegs.some((leg) =>
      leg.lineCode?.trim().toLocaleUpperCase('tr-TR') === vehicle.lineCode.trim().toLocaleUpperCase('tr-TR')
      && isNearSelectedBusSection(vehicle, leg),
    ),
  );
  const routePoints = useMemo<LatLng[]>(
    () => selected?.legs.flatMap((leg) => {
      return mapLinesForLeg(leg).flatMap((points) => points.map((point) => ({
        latitude: point.latitude,
        longitude: point.longitude,
      })));
    }) ?? [],
    [selected],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const edgePadding = {
      top: mapOnly ? 70 : 90,
      right: 38,
      bottom: mapOnly ? 90 : Math.round(height * 0.57),
      left: 38,
    };
    if (selected && routePoints.length > 1) {
      mapRef.current.fitToCoordinates(routePoints, { edgePadding, animated: true });
      return;
    }
    if (from && to) {
      mapRef.current.fitToCoordinates(
        [
          { latitude: from.latitude, longitude: from.longitude },
          { latitude: to.latitude, longitude: to.longitude },
        ],
        { edgePadding, animated: true },
      );
      return;
    }
    const point = from ?? to;
    if (point) {
      mapRef.current.animateToRegion(
        { latitude: point.latitude, longitude: point.longitude, latitudeDelta: 0.035, longitudeDelta: 0.035 },
        500,
      );
    }
  }, [from, to, selected, routePoints, ready, height, mapOnly]);

  if (Platform.OS === 'web' && !mounted) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.webLoading, { backgroundColor: colors.background }]}>
        <Text style={[styles.webLoadingText, { color: colors.mutedForeground }]}>Harita yükleniyor…</Text>
      </View>
    );
  }

  return (
    <View style={StyleSheet.absoluteFill} testID="map-route">
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        userInterfaceStyle="dark"
        initialRegion={ISTANBUL_REGION}
        mapType={Platform.OS === 'android' ? 'none' : 'standard'}
        rotateEnabled={false}
        showsUserLocation={false}
        onMapReady={() => setReady(true)}
        onPress={onMapPress}
        testID="map-view"
      >
        {Platform.OS === 'android' && (
          <UrlTile
            urlTemplate="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            maximumZ={19}
            zIndex={0}
          />
        )}
        {Platform.OS === 'android' && DARK_MAP_MASKS.map((coordinates, index) => (
          <Polygon
            key={`dark-map-mask-${index}`}
            coordinates={coordinates}
            fillColor={DARK_MAP_MASK_COLOR}
            strokeColor={DARK_MAP_MASK_COLOR}
            strokeWidth={0}
            zIndex={1}
          />
        ))}
        {selected?.legs.map((leg, index) => {
          const paths = mapLinesForLeg(leg);
          const labelCoordinates = (paths[0] ?? []).map((point) => ({
            latitude: point.latitude,
            longitude: point.longitude,
          }));
          const color = leg.type === 'walk' ? colors.primary : MODE_INFO[leg.mode ?? 'bus'].color;
          const hasFurtherTransit = selected.legs.slice(index + 1).some((nextLeg) => nextLeg.type === 'transit');
          const nextWalk = selected.legs[index + 1]?.type === 'walk' ? selected.legs[index + 1] : null;
          const walkLabelPoint = leg.type === 'walk' ? segmentMidpoint(labelCoordinates) : null;
          const hasTransitBefore = selected.legs.slice(0, index).some((previousLeg) => previousLeg.type === 'transit');
          const walkKind = hasTransitBefore && hasFurtherTransit
            ? 'Aktarma yürüyüşü'
            : hasTransitBefore
              ? 'Varış yürüyüşü'
              : 'Başlangıç yürüyüşü';
          return (
            <Fragment key={`leg-${selectedIndex}-${index}`}>
              {paths.map((points, pathIndex) => {
                const coordinates = points.map((point) => ({
                  latitude: point.latitude,
                  longitude: point.longitude,
                }));
                return coordinates.length > 1 ? (
                  <Polyline
                    key={`leg-${selectedIndex}-${index}-path-${pathIndex}`}
                    coordinates={coordinates}
                    strokeColor={color}
                    strokeWidth={leg.type === 'walk' ? 4 : 6}
                    lineDashPattern={leg.type === 'walk' ? [6, 6] : undefined}
                    zIndex={2}
                    onPress={onMapPress}
                  />
                ) : null;
              })}
              {leg.type === 'walk' && walkLabelPoint && (
                <Marker
                  coordinate={walkLabelPoint}
                  title={`${walkKind}: ${formatDistance(leg.meters)} yaya yolu`}
                  description={`${leg.durationMinutes} dakika · ${leg.from.name} → ${leg.to.name}`}
                  anchor={{ x: 0.5, y: 0.5 }}
                  onPress={() => undefined}
                  testID={`map-walk-distance-${selectedIndex}-${index}`}
                >
                  <View style={[styles.walkBadge, { backgroundColor: colors.card, borderColor: colors.primary, shadowColor: colors.foreground }]}>
                    <Ionicons name="walk-outline" size={13} color={colors.primary} />
                    <Text style={[styles.walkBadgeText, { color: colors.foreground }]}>
                      {formatDistance(leg.meters)} · {leg.durationMinutes} dk
                    </Text>
                  </View>
                </Marker>
              )}
              {leg.type === 'transit' && (
                <>
                  <Marker
                    coordinate={{ latitude: leg.from.latitude, longitude: leg.from.longitude }}
                    title={`Bin: ${leg.from.name}`}
                    description={`${leg.lineCode} · ${leg.headsign ?? ''}`}
                    pinColor={color}
                    zIndex={3}
                    onPress={onMapPress}
                  />
                  <Marker
                    coordinate={{ latitude: leg.to.latitude, longitude: leg.to.longitude }}
                    title={hasFurtherTransit ? `Aktarma durağı: ${leg.to.name}` : `İn: ${leg.to.name}`}
                    description={nextWalk && hasFurtherTransit
                      ? `Sonraki araca yürüyüş: yaklaşık ${formatDistance(nextWalk.meters)} · ${nextWalk.durationMinutes} dk`
                      : hasFurtherTransit
                        ? 'Buradan sonraki araca geçin'
                        : 'Bu güzergâhtaki iniş durağı'}
                    pinColor={color}
                    zIndex={3}
                    onPress={onMapPress}
                  >
                    {hasFurtherTransit && (
                      <View style={[styles.transferBadge, { backgroundColor: colors.accent, borderColor: colors.card }]}>
                        <Ionicons name="swap-horizontal-outline" size={12} color={colors.primaryForeground} />
                        <Text style={[styles.transferBadgeText, { color: colors.primaryForeground }]}>Aktarma</Text>
                      </View>
                    )}
                  </Marker>
                  {leg.path.slice(1, -1).map((stop, stopIndex) => (
                    <Marker
                      key={`stop-${selectedIndex}-${index}-${stopIndex}`}
                      coordinate={{ latitude: stop.latitude, longitude: stop.longitude }}
                      title={`Durak ${stopIndex + 2}: ${stop.name}`}
                      description={[leg.lineCode, stop.direction ?? leg.headsign].filter(Boolean).join(' · ')}
                      anchor={{ x: 0.5, y: 0.5 }}
                      zIndex={3}
                      onPress={onMapPress}
                      testID={`map-stop-${selectedIndex}-${index}-${stopIndex}`}
                    >
                      <View style={[styles.stopDot, { backgroundColor: color, borderColor: colors.card, shadowColor: colors.foreground }]} />
                    </Marker>
                  ))}
                </>
              )}
            </Fragment>
          );
        })}
        {selectedLiveVehicles.map((vehicle) => {
          const updatedAt = new Date(vehicle.observedAt);
          const timeLabel = Number.isNaN(updatedAt.getTime())
            ? 'güncel konum'
            : updatedAt.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
          return (
            <Marker
              key={`iett-live-${vehicle.lineCode}-${vehicle.vehicleCode}`}
              coordinate={{ latitude: vehicle.latitude, longitude: vehicle.longitude }}
              title={`İETT ${vehicle.lineCode} · ${vehicle.vehicleCode}`}
              description={`${vehicle.direction || 'Yön bilgisi yok'} · ${timeLabel} itibarıyla`}
              anchor={{ x: 0.5, y: 0.5 }}
              zIndex={3}
              tracksViewChanges={false}
              testID={`marker-iett-live-${vehicle.lineCode}-${vehicle.vehicleCode}`}
            >
              <View style={[styles.liveVehicleMarker, { backgroundColor: colors.card, borderColor: colors.primary, shadowColor: colors.foreground }]}>
                <Ionicons name="bus" size={17} color={colors.primary} />
                <View style={[styles.liveVehiclePin, { backgroundColor: colors.accent, borderColor: colors.card }]}>
                  <Ionicons name="location" size={8} color={colors.primaryForeground} />
                </View>
              </View>
            </Marker>
          );
        })}
        {from && (
          <Marker
            coordinate={{ latitude: from.latitude, longitude: from.longitude }}
            title={`A · ${from.name}`}
            pinColor={colors.primary}
            zIndex={3}
            onPress={onMapPress}
            testID="marker-from"
          />
        )}
        {to && (
          <Marker
            coordinate={{ latitude: to.latitude, longitude: to.longitude }}
            title={`B · ${to.name}`}
            pinColor={colors.accent}
            zIndex={3}
            onPress={onMapPress}
            testID="marker-to"
          />
        )}
        {currentLocation && (
          <Marker
            coordinate={currentLocation}
            title="Mevcut konum"
            description="Konumunuz canlı olarak güncelleniyor"
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={3}
            tracksViewChanges={false}
            testID="marker-current-location"
          >
            <View style={[styles.currentLocationHalo, { backgroundColor: `${colors.primary}30` }]}>
              <View style={[styles.currentLocationDot, { backgroundColor: colors.primary, borderColor: colors.card }]} />
            </View>
          </Marker>
        )}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  webLoading: { alignItems: 'center', justifyContent: 'center' },
  webLoadingText: { fontSize: 12 },
  walkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 5,
    shadowOpacity: 0.18,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  walkBadgeText: { fontSize: 10, fontFamily: 'BricolageGrotesque_700Bold' },
  stopDot: {
    width: 11,
    height: 11,
    borderWidth: 2,
    borderRadius: 6,
    shadowOpacity: 0.2,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 4,
  },
  transferBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  transferBadgeText: { fontSize: 9, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  currentLocationHalo: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentLocationDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
  },
  liveVehicleMarker: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.24,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 7,
  },
  liveVehiclePin: {
    position: 'absolute',
    right: -5,
    top: -5,
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
