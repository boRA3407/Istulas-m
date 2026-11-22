import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Marker, Polyline, UrlTile, type LatLng } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import type { Journey, Place } from '@workspace/api-client-react';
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

function mapPointsForLeg(leg: Journey['legs'][number]) {
  if (leg.type === 'transit' && leg.mode === 'metrobus') return leg.path;
  return leg.roadGeometry?.length ? leg.roadGeometry : leg.path;
}

const ISTANBUL_REGION = {
  latitude: 41.01,
  longitude: 28.97,
  latitudeDelta: 0.14,
  longitudeDelta: 0.14,
};

export function RouteMap({
  from,
  to,
  journeys,
  selectedIndex,
  mapOnly,
  onMapPress,
}: {
  from: Place | null;
  to: Place | null;
  journeys: Journey[];
  selectedIndex: number;
  mapOnly: boolean;
  onMapPress: () => void;
}) {
  const colors = useColors();
  const mapRef = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { height } = useWindowDimensions();
  const selected = journeys[selectedIndex] ?? null;
  const routePoints = useMemo<LatLng[]>(
    () => selected?.legs.flatMap((leg) => {
      const points = mapPointsForLeg(leg);
      return points.map((point) => ({
        latitude: point.latitude,
        longitude: point.longitude,
      }));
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
        initialRegion={ISTANBUL_REGION}
        mapType={Platform.OS === 'android' ? 'none' : 'standard'}
        rotateEnabled={false}
        onMapReady={() => setReady(true)}
        onPress={onMapPress}
        testID="map-view"
      >
        <UrlTile
          urlTemplate="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maximumZ={19}
          zIndex={1}
        />
        {selected?.legs.map((leg, index) => {
          const points = mapPointsForLeg(leg);
          const coordinates = points.map((point) => ({
            latitude: point.latitude,
            longitude: point.longitude,
          }));
          const color = leg.type === 'walk' ? colors.primary : MODE_INFO[leg.mode ?? 'bus'].color;
          const hasFurtherTransit = selected.legs.slice(index + 1).some((nextLeg) => nextLeg.type === 'transit');
          const nextWalk = selected.legs[index + 1]?.type === 'walk' ? selected.legs[index + 1] : null;
          const walkLabelPoint = leg.type === 'walk' ? segmentMidpoint(coordinates) : null;
          const hasTransitBefore = selected.legs.slice(0, index).some((previousLeg) => previousLeg.type === 'transit');
          const walkKind = hasTransitBefore && hasFurtherTransit
            ? 'Aktarma yürüyüşü'
            : hasTransitBefore
              ? 'Varış yürüyüşü'
              : 'Başlangıç yürüyüşü';
          return (
            <Fragment key={`leg-${selectedIndex}-${index}`}>
              {coordinates.length > 1 && (
                <Polyline
                  coordinates={coordinates}
                  strokeColor={color}
                  strokeWidth={leg.type === 'walk' ? 4 : 6}
                  lineDashPattern={leg.type === 'walk' ? [6, 6] : undefined}
                  onPress={onMapPress}
                />
              )}
              {leg.type === 'walk' && walkLabelPoint && (
                <Marker
                  coordinate={walkLabelPoint}
                  title={`${walkKind}: yaklaşık ${formatDistance(leg.meters)}`}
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
        {from && (
          <Marker
            coordinate={{ latitude: from.latitude, longitude: from.longitude }}
            title={`A · ${from.name}`}
            pinColor={colors.primary}
            onPress={onMapPress}
            testID="marker-from"
          />
        )}
        {to && (
          <Marker
            coordinate={{ latitude: to.latitude, longitude: to.longitude }}
            title={`B · ${to.name}`}
            pinColor={colors.accent}
            onPress={onMapPress}
            testID="marker-to"
          />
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
});
