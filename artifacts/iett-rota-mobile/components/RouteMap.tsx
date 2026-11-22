import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Marker, Polyline, UrlTile, type LatLng } from 'react-native-maps';
import type { Journey, Place } from '@workspace/api-client-react';
import { MODE_INFO } from '@/constants/modes';
import { useColors } from '@/hooks/useColors';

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
    () => selected?.legs.flatMap((leg) => leg.path.map((point) => ({
      latitude: point.latitude,
      longitude: point.longitude,
    }))) ?? [],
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
          const coordinates = leg.path.map((point) => ({
            latitude: point.latitude,
            longitude: point.longitude,
          }));
          const color = leg.type === 'walk' ? colors.primary : MODE_INFO[leg.mode ?? 'bus'].color;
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
              {leg.type === 'transit' && (
                <>
                  <Marker
                    coordinate={{ latitude: leg.from.latitude, longitude: leg.from.longitude }}
                    title={`Bin: ${leg.from.name}`}
                    description={`${leg.lineCode} · ${leg.headsign ?? ''}`}
                    onPress={onMapPress}
                  />
                  <Marker
                    coordinate={{ latitude: leg.to.latitude, longitude: leg.to.longitude }}
                    title={`İn: ${leg.to.name}`}
                    onPress={onMapPress}
                  />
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
});
