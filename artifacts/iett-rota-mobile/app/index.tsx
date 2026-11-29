import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  ActivityIndicator,
  Alert,
  Keyboard,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import {
  getPlanJourneyQueryKey,
  useGetIettLiveVehicles,
  usePlanJourney,
  type IettLiveVehicle,
  type Mode,
  type Place,
  type PlanJourneyParams,
} from '@workspace/api-client-react';
import {
  fetchIettLiveVehiclesDirect,
  fetchIettLiveVehiclesWithFallback,
} from '@/iett-live-fallback';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { PlaceSearch } from '@/components/PlaceSearch';
import { JourneyCard } from '@/components/JourneyCard';
import { RouteMap } from '@/components/RouteMap';
import { TransitModeIcon } from '@/components/TransitModeIcon';
import { useAdsPrivacy } from '@/components/AdsPrivacyContext';

type Endpoint = 'from' | 'to';
type LiveLocation = { latitude: number; longitude: number; accuracy: number | null };
type TransitPreferenceKey = 'includeMetrobus' | 'includeMetro' | 'includeBus' | 'includeMarmaray' | 'preferFewTransfers' | 'showIettLiveLocations';
type TransitPreferences = Record<TransitPreferenceKey, boolean>;

const DEFAULT_TRANSIT_PREFERENCES: TransitPreferences = {
  includeMetrobus: true,
  includeMetro: true,
  includeBus: true,
  includeMarmaray: true,
  preferFewTransfers: true,
  showIettLiveLocations: true,
};
const TRANSIT_PREFERENCES_STORAGE_KEY = 'istanbul-ulasim.transit-preferences.v1';
const INITIAL_JOURNEY_LIMIT = 3;
const MAX_JOURNEY_LIMIT = 9;
const JOURNEY_PAGE_SIZE = 3;

function readTransitPreferences(value: string | null): TransitPreferences | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    return {
      includeMetrobus: typeof record.includeMetrobus === 'boolean' ? record.includeMetrobus : true,
      includeMetro: typeof record.includeMetro === 'boolean' ? record.includeMetro : true,
      includeBus: typeof record.includeBus === 'boolean' ? record.includeBus : true,
      includeMarmaray: typeof record.includeMarmaray === 'boolean' ? record.includeMarmaray : true,
      preferFewTransfers: typeof record.preferFewTransfers === 'boolean' ? record.preferFewTransfers : true,
      showIettLiveLocations: typeof record.showIettLiveLocations === 'boolean'
        ? record.showIettLiveLocations
        : true,
    };
  } catch {
    return null;
  }
}

function useTransitPreferences() {
  const [preferences, setPreferences] = useState<TransitPreferences>(DEFAULT_TRANSIT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(TRANSIT_PREFERENCES_STORAGE_KEY)
      .then((stored) => {
        if (!active) return;
        const saved = readTransitPreferences(stored);
        if (saved) setPreferences(saved);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    void AsyncStorage.setItem(TRANSIT_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences)).catch(() => undefined);
  }, [loaded, preferences]);

  const toggle = useCallback((key: TransitPreferenceKey) => {
    setPreferences((current) => ({ ...current, [key]: !current[key] }));
  }, []);

  return { preferences, loaded, toggle };
}

function distanceBetweenLocations(a: LiveLocation, b: LiveLocation) {
  const radians = Math.PI / 180;
  const latitudeDelta = (b.latitude - a.latitude) * radians;
  const longitudeDelta = (b.longitude - a.longitude) * radians;
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(a.latitude * radians) * Math.cos(b.latitude * radians) * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function makeLocationPlace(latitude: number, longitude: number, accuracy: number | null): Place {
  const roundedAccuracy = Math.max(1, Math.round(accuracy ?? 0));
  return {
    id: `location:${latitude.toFixed(6)},${longitude.toFixed(6)}`,
    name: 'Mevcut konum',
    subtitle: `Konum doğruluğu yaklaşık ±${roundedAccuracy} m`,
    kind: 'place',
    mode: null,
    latitude,
    longitude,
  };
}

function formatDistance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

function usePlannerModel(preferences: TransitPreferences, preferencesLoaded: boolean) {
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [swapRevision, setSwapRevision] = useState(0);
  const [journeyLimit, setJourneyLimit] = useState(INITIAL_JOURNEY_LIMIT);
  const same = !!from && !!to && from.latitude === to.latitude && from.longitude === to.longitude;
  const params: PlanJourneyParams = {
    fromLat: from?.latitude ?? 0,
    fromLon: from?.longitude ?? 0,
    toLat: to?.latitude ?? 0,
    toLon: to?.longitude ?? 0,
    fromName: from?.name ?? '',
    toName: to?.name ?? '',
    maxTransfers: 3,
    journeyLimit,
    geometryJourneyIndex: selected ?? -1,
    includeMetrobus: preferences.includeMetrobus,
    includeMetro: preferences.includeMetro,
    includeBus: preferences.includeBus,
    includeMarmaray: preferences.includeMarmaray,
    preferFewTransfers: preferences.preferFewTransfers,
  };
  const plan = usePlanJourney(params, {
    query: {
      enabled: preferencesLoaded && !!from && !!to && !same,
      queryKey: getPlanJourneyQueryKey(params),
      placeholderData: (previousData) => previousData,
      refetchInterval: 60_000,
    },
  });
  const journeys = useMemo(
    () => (from && to && !same ? plan.data?.journeys ?? [] : []),
    [from, to, same, plan.data?.journeys],
  );

  const setPlace = useCallback((endpoint: Endpoint, place: Place | null) => {
    if (endpoint === 'from') setFrom(place);
    else setTo(place);
    setSelected(null);
  }, []);

  useEffect(() => {
    setJourneyLimit(INITIAL_JOURNEY_LIMIT);
    setSelected(null);
  }, [
    from?.id,
    to?.id,
    preferences.includeMetrobus,
    preferences.includeMetro,
    preferences.includeBus,
    preferences.includeMarmaray,
    preferences.preferFewTransfers,
  ]);

  const loadMoreJourneys = useCallback(() => {
    setSelected(null);
    setJourneyLimit((current) => Math.min(current + JOURNEY_PAGE_SIZE, MAX_JOURNEY_LIMIT));
  }, []);

  const swap = useCallback(() => {
    Keyboard.dismiss();
    setFrom(to);
    setTo(from);
    setSelected(null);
    setJourneyLimit(INITIAL_JOURNEY_LIMIT);
    setSwapRevision((current) => current + 1);
    void Haptics.selectionAsync().catch(() => undefined);
  }, [from, to]);

  return {
    from,
    to,
    selected,
    setSelected,
    swapRevision,
    setPlace,
    swap,
    loadMoreJourneys,
    same,
    plan,
    journeys,
  };
}

function TransitPreferenceRow({
  mode,
  title,
  subtitle,
  enabled,
  onToggle,
  testID,
}: {
  mode: Mode;
  title: string;
  subtitle: string;
  enabled: boolean;
  onToggle: () => void;
  testID: string;
}) {
  const colors = useColors();

  return (
    <View style={[styles.preferenceRow, { borderBottomColor: colors.border }]}>
      <View style={[styles.preferenceIcon, { backgroundColor: colors.secondary }]}>
        {mode === 'bus' ? (
          <View style={styles.iettMark}>
            <Ionicons name="bus-outline" size={17} color={colors.primary} />
            <Text style={[styles.iettMarkText, { color: colors.primary }]}>İETT</Text>
          </View>
        ) : (
          <TransitModeIcon mode={mode} size={24} color={colors.primary} />
        )}
      </View>
      <View style={styles.preferenceCopy}>
        <Text style={[styles.preferenceTitle, { color: colors.foreground }]}>{title}</Text>
        <Text style={[styles.preferenceSubtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
      </View>
      <View style={styles.preferenceControl}>
        <Text style={[styles.preferenceState, { color: enabled ? colors.primary : colors.mutedForeground }]}>
          {enabled ? 'AÇIK' : 'KAPALI'}
        </Text>
        <Switch
          testID={testID}
          accessibilityLabel={`${title} ${enabled ? 'açık' : 'kapalı'}`}
          value={enabled}
          onValueChange={onToggle}
          trackColor={{ false: colors.muted, true: colors.primary }}
          thumbColor={colors.card}
          ios_backgroundColor={colors.muted}
        />
      </View>
    </View>
  );
}

function IettLiveLocationPreferenceRow({
  enabled,
  onToggle,
}: {
  enabled: boolean;
  onToggle: () => void;
}) {
  const colors = useColors();

  return (
    <View style={[styles.preferenceRow, { borderBottomColor: colors.border }]}>
      <View style={[styles.preferenceIcon, { backgroundColor: colors.secondary }]}>
        <View style={styles.liveLocationIcon}>
          <Ionicons name="bus-outline" size={18} color={colors.primary} />
          <View style={[styles.liveLocationPin, { backgroundColor: colors.primary }]}>
            <Ionicons name="location" size={9} color={colors.primaryForeground} />
          </View>
        </View>
      </View>
      <View style={styles.preferenceCopy}>
        <Text style={[styles.preferenceTitle, { color: colors.foreground }]}>İETT canlı konumu</Text>
        <Text style={[styles.preferenceSubtitle, { color: colors.mutedForeground }]}>
          Seçili rotadaki otobüsleri haritada göster
        </Text>
      </View>
      <View style={styles.preferenceControl}>
        <Text style={[styles.preferenceState, { color: enabled ? colors.primary : colors.mutedForeground }]}>
          {enabled ? 'AÇIK' : 'KAPALI'}
        </Text>
        <Switch
          testID="switch-show-iett-live-locations"
          accessibilityLabel={`İETT canlı konumu ${enabled ? 'açık' : 'kapalı'}`}
          value={enabled}
          onValueChange={onToggle}
          trackColor={{ false: colors.muted, true: colors.primary }}
          thumbColor={colors.card}
          ios_backgroundColor={colors.muted}
        />
      </View>
    </View>
  );
}

function RouteSettingsSheet({
  visible,
  preferences,
  onToggle,
  onClose,
}: {
  visible: boolean;
  preferences: TransitPreferences;
  onToggle: (key: TransitPreferenceKey) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { privacyOptionsRequired, openPrivacyOptions } = useAdsPrivacy();

  const toggle = (key: TransitPreferenceKey) => {
    void Haptics.selectionAsync().catch(() => undefined);
    onToggle(key);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.settingsModalRoot} testID="route-settings-sheet">
        <Pressable
          testID="button-close-route-settings-backdrop"
          accessibilityRole="button"
          accessibilityLabel="Rota ayarlarını kapat"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: `${colors.foreground}66` }]}
        />
        <View
          style={[
            styles.settingsSheet,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 12) + 12,
            },
          ]}
        >
          <View style={[styles.settingsHandle, { backgroundColor: colors.border }]} />
          <View style={styles.settingsHeader}>
            <View style={styles.settingsHeaderCopy}>
              <Text style={[styles.settingsTitle, { color: colors.foreground }]}>Rota ayarları</Text>
              <Text style={[styles.settingsSubtitle, { color: colors.mutedForeground }]}>
                Ulaşım türlerini ve canlı araç görünümünü yönetin.
              </Text>
            </View>
            <Pressable
              testID="button-close-route-settings"
              accessibilityRole="button"
              accessibilityLabel="Ayarları kapat"
              onPress={onClose}
              style={({ pressed }) => [styles.settingsClose, pressed && styles.pressed]}
            >
              <Ionicons name="close-outline" size={23} color={colors.mutedForeground} />
            </Pressable>
          </View>

          <TransitPreferenceRow
            mode="metrobus"
            title="Metrobüs"
            subtitle="Metrobüs hatları"
            enabled={preferences.includeMetrobus}
            onToggle={() => toggle('includeMetrobus')}
            testID="switch-include-metrobus"
          />
          <TransitPreferenceRow
            mode="metro"
            title="Metro"
            subtitle="Metro, tramvay, füniküler ve teleferik"
            enabled={preferences.includeMetro}
            onToggle={() => toggle('includeMetro')}
            testID="switch-include-metro"
          />
          <TransitPreferenceRow
            mode="bus"
            title="İETT otobüsleri"
            subtitle="Metrobüs hariç otobüs hatları"
            enabled={preferences.includeBus}
            onToggle={() => toggle('includeBus')}
            testID="switch-include-bus"
          />
          <TransitPreferenceRow
            mode="marmaray"
            title="Marmaray"
            subtitle="Halkalı–Gebze ve ara istasyon seferleri"
            enabled={preferences.includeMarmaray}
            onToggle={() => toggle('includeMarmaray')}
            testID="switch-include-marmaray"
          />
          <View style={[styles.preferenceRow, { borderBottomColor: colors.border }]}>
            <View style={[styles.preferenceIcon, { backgroundColor: colors.secondary }]}>
              <Ionicons name="git-branch-outline" size={21} color={colors.primary} />
            </View>
            <View style={styles.preferenceCopy}>
              <Text style={[styles.preferenceTitle, { color: colors.foreground }]}>En az aktarma</Text>
              <Text style={[styles.preferenceSubtitle, { color: colors.mutedForeground }]}>
                Açıkken daha az aktarmalı, kapalıyken daha kısa süreli rotalar önce gelir
              </Text>
            </View>
            <View style={styles.preferenceControl}>
              <Text style={[styles.preferenceState, { color: preferences.preferFewTransfers ? colors.primary : colors.mutedForeground }]}>
                {preferences.preferFewTransfers ? 'AÇIK' : 'KAPALI'}
              </Text>
              <Switch
                testID="switch-prefer-few-transfers"
                accessibilityLabel={`En az aktarma ${preferences.preferFewTransfers ? 'açık' : 'kapalı'}`}
                value={preferences.preferFewTransfers}
                onValueChange={() => toggle('preferFewTransfers')}
                trackColor={{ false: colors.muted, true: colors.primary }}
                thumbColor={colors.card}
                ios_backgroundColor={colors.muted}
              />
            </View>
          </View>
          <IettLiveLocationPreferenceRow
            enabled={preferences.showIettLiveLocations}
            onToggle={() => toggle('showIettLiveLocations')}
          />

          {privacyOptionsRequired && (
            <Pressable
              testID="button-ad-privacy-options"
              accessibilityRole="button"
              accessibilityLabel="Reklam gizlilik tercihlerini yönet"
              onPress={() => {
                void openPrivacyOptions().catch((error) => {
                  console.warn('AdMob gizlilik tercihleri açılamadı.', error);
                  Alert.alert('Gizlilik tercihleri açılamadı', 'Lütfen daha sonra tekrar deneyin.');
                });
              }}
              style={({ pressed }) => [
                styles.adPrivacyButton,
                { borderColor: colors.border, backgroundColor: colors.card },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={colors.primary} />
              <Text style={[styles.adPrivacyButtonText, { color: colors.foreground }]}>
                Reklam gizlilik tercihleri
              </Text>
              <Ionicons name="chevron-forward-outline" size={16} color={colors.mutedForeground} />
            </Pressable>
          )}

          <Text style={[styles.settingsFootnote, { color: colors.mutedForeground }]}>
            Canlı konum yalnızca seçili rotadaki İETT otobüsleri içindir.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

function PlannerScreen({
  model,
  locate,
  locating,
  locationError,
  canAskAgain,
  locationPending,
  currentLocation,
  onManualChange,
  preferences,
  preferencesLoaded,
  onTogglePreference,
}: {
  model: ReturnType<typeof usePlannerModel>;
  locate: (endpoint: Endpoint) => void;
  locating: Record<Endpoint, boolean>;
  locationError: string | null;
  canAskAgain: boolean;
  locationPending: boolean;
  currentLocation: LiveLocation | null;
  onManualChange: () => void;
  preferences: TransitPreferences;
  preferencesLoaded: boolean;
  onTogglePreference: (key: TransitPreferenceKey) => void;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(true);
  const [mapOnly, setMapOnly] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  const sheetTranslation = useRef(new Animated.Value(0)).current;
  const directIettFallbackActive = useRef(false);
  const { from, to, plan, journeys, selected, same, loadMoreJourneys } = model;
  const activeJourney = selected == null ? null : journeys[selected] ?? null;
  const hasMoreJourneys = plan.data?.hasMore ?? false;
  const selectedIettLineCodes = useMemo(() => {
    if (!activeJourney) return [];
    const lineCodes = activeJourney.legs.flatMap((leg) =>
      leg.type === 'transit' && leg.mode === 'bus' && leg.lineCode ? [leg.lineCode] : [],
    );
    return [...new Set(lineCodes)].slice(0, 4);
  }, [activeJourney]);
  const liveIettQuery = useGetIettLiveVehicles(
    { lineCodes: selectedIettLineCodes.join(',') },
    {
      query: {
        enabled: preferences.showIettLiveLocations && selectedIettLineCodes.length > 0,
        refetchInterval: Platform.OS === 'web' ? 15_000 : 30_000,
        staleTime: 10_000,
        retry: 1,
        queryFn: ({ signal }) => {
          if (Platform.OS !== 'web' && directIettFallbackActive.current) {
            return fetchIettLiveVehiclesDirect(selectedIettLineCodes, signal).catch((error) => {
              directIettFallbackActive.current = false;
              throw error;
            });
          }
          return fetchIettLiveVehiclesWithFallback(
            selectedIettLineCodes,
            signal,
            () => {
              directIettFallbackActive.current = true;
            },
          );
        },
      },
    },
  );
  const liveIettVehicles: IettLiveVehicle[] = preferences.showIettLiveLocations
    ? liveIettQuery.data?.vehicles ?? []
    : [];
  const liveIettUnavailable = liveIettQuery.isError
    || (liveIettQuery.data?.unavailableLineCodes.length ?? 0) > 0;
  const hasRoadGeometry = activeJourney?.legs.some(
    (leg) => leg.type === 'transit' && leg.mode !== 'metrobus' && leg.geometryStatus === 'routed',
  ) ?? false;
  const hasRoadGeometryFallback = activeJourney?.legs.some(
    (leg) => leg.type === 'transit' && leg.mode !== 'metrobus' && leg.geometryStatus === 'stops',
  ) ?? false;
  const hasStopLinkedMetrobus = activeJourney?.legs.some(
    (leg) => leg.type === 'transit' && leg.mode === 'metrobus',
  ) ?? false;
  const contentPaddingTop = Platform.OS === 'web' ? insets.top + 67 : 8;
  const contentPaddingBottom = insets.bottom + (Platform.OS === 'web' ? 34 : 18);

  useEffect(() => {
    const animation = Animated.timing(sheetTranslation, {
      toValue: mapOnly ? sheetHeight : 0,
      duration: 260,
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [mapOnly, sheetHeight, sheetTranslation]);
  const choosePlace = (endpoint: Endpoint, place: Place | null) => {
    onManualChange();
    model.setPlace(endpoint, place);
  };

  let routeState: React.ReactNode;
  if (same) {
    routeState = <StatusState icon="swap-horizontal-outline" title="Başlangıç ve varış aynı yer" body="Farklı bir varış noktası seçin." />;
  } else if (from && to && !preferencesLoaded) {
    routeState = (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.accent} />
        <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>Rota ayarları yükleniyor…</Text>
      </View>
    );
  } else if (from && to && plan.isError) {
    routeState = (
      <StatusState
        icon="cloud-offline-outline"
        title="Rota alınamadı"
        body="Bağlantınızı kontrol edip yeniden deneyin."
        action={
          <Pressable
            testID="button-retry"
            onPress={() => void plan.refetch()}
            style={({ pressed }) => [styles.retryButton, { backgroundColor: colors.primary }, pressed && styles.pressed]}
          >
            <Ionicons name="refresh-outline" size={16} color={colors.primaryForeground} />
            <Text style={[styles.retryLabel, { color: colors.primaryForeground }]}>Tekrar dene</Text>
          </Pressable>
        }
      />
    );
  } else if (from && to && plan.isFetching && !plan.data) {
    routeState = (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.accent} />
        <Text style={[styles.loadingText, { color: colors.mutedForeground }]}>En uygun güzergâhlar bulunuyor…</Text>
      </View>
    );
  } else if (from && to && journeys.length === 0 && plan.data) {
    routeState = (
      <StatusState
        icon="git-branch-outline"
        title="Güzergâh bulunamadı"
        body={plan.data.notice ?? 'Üzgünüz size uygun rota bulunamadı.'}
      />
    );
  } else if (!from && !to) {
    routeState = (
      <StatusState
        icon="navigate-outline"
        title={locationPending ? 'Konumunuz alınıyor' : 'Nereden nereye?'}
        body={locationPending ? 'Başlangıç noktasını haritaya ekliyoruz.' : 'Başlangıç ve varış noktalarını seçerek rota oluşturun.'}
      />
    );
  } else if (from && !to) {
    routeState = (
      <StatusState
        icon="search-outline"
        title="Varış yerini seçin"
        body="Az aktarmalı ve yol süresi kısa rotalar hesaplanır."
      />
    );
  } else {
    routeState = (
      <StatusState
        icon="navigate-outline"
        title="Başlangıç yerini seçin"
        body="Konumunuzu kullanın veya bir adres ya da durak arayın."
      />
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <RouteMap
        from={from}
        to={to}
        currentLocation={currentLocation}
        journeys={journeys}
        selectedIndex={selected ?? -1}
        liveIettVehicles={liveIettVehicles}
        mapOnly={mapOnly}
        onMapPress={() => setMapOnly((current) => !current)}
      />
      {(Platform.OS === 'web' || mapOnly) && (
        <Pressable
          testID={mapOnly ? 'button-show-route-panel' : 'button-expand-map'}
          accessibilityRole="button"
          accessibilityLabel={mapOnly ? 'Rota panelini göster' : 'Haritayı tam ekran göster'}
          onPress={() => setMapOnly((current) => !current)}
          style={({ pressed }) => [
            styles.mapModeButton,
            { top: insets.top + 12, backgroundColor: colors.card, borderColor: colors.border },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name={mapOnly ? 'chevron-down-outline' : 'expand-outline'} size={16} color={colors.primary} />
          <Text style={[styles.mapModeButtonText, { color: colors.foreground }]}>
            {mapOnly ? 'Paneli aç' : 'Haritayı büyüt'}
          </Text>
        </Pressable>
      )}
      <Pressable
        testID="button-route-settings"
        accessibilityRole="button"
        accessibilityLabel="Rota ayarlarını aç"
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          setSettingsOpen(true);
        }}
        style={({ pressed }) => [
          styles.routeSettingsButton,
          {
            top: insets.top + 12,
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="settings-outline" size={21} color={colors.primary} />
      </Pressable>
      <Animated.View
        style={[
          styles.sheet,
          {
            maxHeight: expanded ? '79%' : '39%',
            backgroundColor: colors.background,
            borderColor: colors.border,
            shadowColor: colors.foreground,
            transform: [{ translateY: sheetTranslation }],
          },
        ]}
        onLayout={(event) => setSheetHeight(event.nativeEvent.layout.height)}
        pointerEvents={mapOnly ? 'none' : 'auto'}
        importantForAccessibility={mapOnly ? 'no-hide-descendants' : 'auto'}
      >
        <KeyboardAwareScrollViewCompat
          style={styles.sheetScroll}
          contentContainerStyle={{
            paddingTop: contentPaddingTop,
            paddingBottom: contentPaddingBottom,
            paddingHorizontal: 16,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          bottomOffset={20}
          showsVerticalScrollIndicator={false}
        >
          <Pressable
            testID="button-toggle-sheet"
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Paneli küçült' : 'Paneli büyüt'}
            onPress={() => setExpanded((current) => !current)}
            style={styles.handleArea}
          >
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
          </Pressable>

          <View style={styles.header}>
            <View>
              <Text style={[styles.logo, { color: colors.foreground }]}>
                İstanbul <Text style={{ color: colors.accent }}>Ulaşım</Text>
              </Text>
              <Text style={[styles.kicker, { color: colors.mutedForeground }]}>İSTANBUL TOPLU TAŞIMA</Text>
            </View>
            <Pressable
              testID="button-swap"
              accessibilityRole="button"
              accessibilityLabel="Başlangıç ve varış yerlerini değiştir"
              onPress={model.swap}
              style={({ pressed }) => [
                styles.swapButton,
                { borderColor: colors.border, backgroundColor: colors.card },
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="swap-vertical-outline" size={20} color={colors.primary} />
            </Pressable>
          </View>

          <View style={styles.searchStack}>
            <PlaceSearch
              key={`from-${model.swapRevision}`}
              label="Nereden"
              kind="from"
              value={from}
              onChange={(place) => choosePlace('from', place)}
              onLocate={() => locate('from')}
              locating={locating.from}
            />
            <PlaceSearch
              key={`to-${model.swapRevision}`}
              label="Nereye"
              kind="to"
              value={to}
              onChange={(place) => choosePlace('to', place)}
              onLocate={() => locate('to')}
              locating={locating.to}
            />
          </View>

          {locationError && (
            <View style={[styles.locationError, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Ionicons name="location-outline" size={17} color={colors.destructive} />
              <Text testID="error-location" style={[styles.locationErrorText, { color: colors.destructive }]}>
                {locationError}
              </Text>
              {!canAskAgain && Platform.OS !== 'web' && (
                <Pressable
                  testID="button-open-settings"
                  accessibilityRole="button"
                  onPress={() => void Linking.openSettings().catch(() => Alert.alert('Ayarlar açılamadı', 'Konum iznini cihaz ayarlarından değiştirebilirsiniz.'))}
                  style={({ pressed }) => [styles.settingsButton, pressed && styles.pressed]}
                >
                  <Text style={[styles.settingsText, { color: colors.primary }]}>Ayarlar</Text>
                </Pressable>
              )}
            </View>
          )}

          {from && to && (
            <View style={[styles.resultsHeader, { borderTopColor: colors.border }]}>
              <View>
                <Text style={[styles.resultsTitle, { color: colors.foreground }]}>
                  {journeys.length ? `${journeys.length} rota alternatifi` : 'Rota seçenekleri'}
                </Text>
                <Text style={[styles.resultsSubtitle, { color: colors.mutedForeground }]}>
                  {preferences.preferFewTransfers ? 'Aktarma sayısına göre sıralı' : 'Toplam süreye göre sıralı'}
                </Text>
              </View>
              {plan.isFetching && <ActivityIndicator size="small" color={colors.accent} />}
            </View>
          )}

          {from && to && journeys.length > 0
            ? journeys.map((journey, index) => (
                <JourneyCard
                  key={`${journey.departureDateTime}-${index}`}
                  journey={journey}
                  index={index}
                  selected={index === selected}
                  onSelect={() => model.setSelected((current) => current === index ? null : index)}
                />
              ))
            : routeState}

          {hasMoreJourneys && (
            <Pressable
              testID="button-show-more-journeys"
              accessibilityRole="button"
              accessibilityLabel="Daha fazla rota seçeneği göster"
              disabled={plan.isFetching}
              onPress={loadMoreJourneys}
              style={({ pressed }) => [
                styles.moreOptionsButton,
                { borderColor: colors.border, backgroundColor: colors.card },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.moreOptionsText, { color: colors.primary }]}>
                {plan.isFetching ? 'Diğer seçenekler aranıyor…' : 'Daha fazla seçenek göster'}
              </Text>
              {plan.isFetching
                ? <ActivityIndicator size="small" color={colors.primary} />
                : <Ionicons name="chevron-down-outline" size={17} color={colors.primary} />}
            </Pressable>
          )}

          {!!plan.data?.notice && journeys.length > 0 && (
            <Text style={[styles.notice, { color: colors.mutedForeground }]}>{plan.data.notice}</Text>
          )}
          <Text style={[styles.attribution, { color: colors.mutedForeground }]}>
            Sefer saatleri planlıdır · Harita © {Platform.OS === 'ios' ? 'Apple Maps' : 'OpenStreetMap'}
          </Text>
        </KeyboardAwareScrollViewCompat>
      </Animated.View>

      {mapOnly && (
        <Text
          style={[
            styles.mapAttribution,
            { bottom: Math.max(insets.bottom, 10), backgroundColor: colors.card, color: colors.mutedForeground },
          ]}
        >
          Harita © {Platform.OS === 'ios' ? 'Apple Maps' : 'OpenStreetMap'}
        </Text>
      )}

      {activeJourney && (
        <View
          testID={`map-route-summary-${selected}`}
          accessibilityLabel={`${activeJourney.transfers === 0 ? 'Aktarmasız' : `${activeJourney.transfers} aktarma`}, yaklaşık ${formatDistance(activeJourney.walkMeters)} yürüme`}
          style={[
            styles.mapHint,
            {
              top: Platform.OS === 'web' ? 70 : insets.top + 58,
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          <Ionicons name="map-outline" size={14} color={colors.primary} />
          <View style={styles.mapHintCopy}>
            <Text style={[styles.mapHintText, { color: colors.foreground }]} numberOfLines={1}>
              {activeJourney.departureTime}–{activeJourney.arrivalTime} · Rota {selected! + 1}
            </Text>
            <Text style={[styles.mapHintMeta, { color: colors.mutedForeground }]} numberOfLines={1}>
              {activeJourney.transfers === 0 ? 'Aktarmasız' : `${activeJourney.transfers} aktarma`} · yaklaşık {formatDistance(activeJourney.walkMeters)} yürüme
            </Text>
            {hasRoadGeometryFallback && (
              <Text
                style={[
                  styles.mapHintStatus,
                  { color: colors.destructive },
                ]}
                numberOfLines={1}
              >
                Otobüs yol ağı bulunamadı; duraklar yaklaşık bağlandı.
              </Text>
            )}
            {hasRoadGeometry && (
              <Text style={[styles.mapHintStatus, { color: colors.mutedForeground }]} numberOfLines={1}>
                Otobüs çizgisi yol ağına yaklaşık oturtuldu.
              </Text>
            )}
            {hasStopLinkedMetrobus && (
              <Text style={[styles.mapHintStatus, { color: colors.mutedForeground }]} numberOfLines={1}>
                Metrobüs durakları sırayla düz çizgiyle bağlandı.
              </Text>
            )}
            {preferences.showIettLiveLocations && selectedIettLineCodes.length > 0 && liveIettUnavailable && (
              <Text testID="live-iett-status" style={[styles.mapHintStatus, { color: colors.destructive }]} numberOfLines={1}>
                İETT canlı konumu geçici olarak alınamadı.
              </Text>
            )}
          </View>
        </View>
      )}
      <RouteSettingsSheet
        visible={settingsOpen}
        preferences={preferences}
        onClose={() => setSettingsOpen(false)}
        onToggle={(key) => {
          if (key !== 'showIettLiveLocations') model.setSelected(null);
          onTogglePreference(key);
        }}
      />
    </View>
  );
}

function StatusState({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body?: string;
  action?: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={[styles.statusState, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[styles.statusIcon, { backgroundColor: colors.secondary }]}>
        <Ionicons name={icon} size={21} color={colors.primary} />
      </View>
      <Text style={[styles.statusTitle, { color: colors.foreground }]}>{title}</Text>
      {!!body && <Text style={[styles.statusBody, { color: colors.mutedForeground }]}>{body}</Text>}
      {action}
    </View>
  );
}

function NativePlanner() {
  const transitPreferences = useTransitPreferences();
  const model = usePlannerModel(transitPreferences.preferences, transitPreferences.loaded);
  const [permission, requestPermission] = Location.useForegroundPermissions();
  const [locating, setLocating] = useState<Record<Endpoint, boolean>>({ from: false, to: false });
  const [locationError, setLocationError] = useState<string | null>(null);
  const [currentLocation, setCurrentLocation] = useState<LiveLocation | null>(null);
  const [canAskAgain, setCanAskAgain] = useState(true);
  const initialAttempt = useRef(false);
  const manualOriginChange = useRef(false);
  const originRef = useRef(model.from);
  const lastRouteLocation = useRef<LiveLocation | null>(null);

  useEffect(() => {
    originRef.current = model.from;
  }, [model.from]);

  const acceptPosition = useCallback((position: Location.LocationObject) => {
    const live: LiveLocation = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
    setCurrentLocation(live);
    setLocationError(null);

    if (manualOriginChange.current || originRef.current?.name !== 'Mevcut konum') return;
    const last = lastRouteLocation.current;
    if (last && distanceBetweenLocations(last, live) < 50) return;

    const place = makeLocationPlace(live.latitude, live.longitude, live.accuracy);
    lastRouteLocation.current = live;
    originRef.current = place;
    model.setPlace('from', place);
  }, [model.setPlace]);

  useEffect(() => {
    if (!permission?.granted) return;
    let active = true;
    let subscription: Location.LocationSubscription | null = null;

    void Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        distanceInterval: 10,
        timeInterval: 5_000,
      },
      acceptPosition,
    ).then((nextSubscription) => {
      if (active) subscription = nextSubscription;
      else nextSubscription.remove();
    }).catch(() => {
      if (active) setLocationError('Canlı konum alınamıyor. Cihazınızın konum ayarlarını kontrol edin.');
    });

    return () => {
      active = false;
      subscription?.remove();
    };
  }, [permission?.granted, acceptPosition]);

  const locate = useCallback(async (endpoint: Endpoint, initial = false) => {
    setLocationError(null);
    setLocating((current) => ({ ...current, [endpoint]: true }));
    try {
      const currentPermission = permission?.granted ? permission : await requestPermission();
      setCanAskAgain(currentPermission.canAskAgain);
      if (!currentPermission.granted) {
        setLocationError(
          currentPermission.canAskAgain
            ? 'Konum izni verilmedi. Konum simgesine dokunup tekrar deneyin.'
            : 'Konum izni kapalı. Cihaz ayarlarından İstanbul Ulaşım için konum izni verin.',
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (initial && endpoint === 'from' && manualOriginChange.current) return;
      const place = makeLocationPlace(
        position.coords.latitude,
        position.coords.longitude,
        position.coords.accuracy,
      );
      setCurrentLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
      });
      if (endpoint === 'from') {
        manualOriginChange.current = false;
        originRef.current = place;
        lastRouteLocation.current = {
          latitude: place.latitude,
          longitude: place.longitude,
          accuracy: position.coords.accuracy,
        };
      }
      model.setPlace(endpoint, place);
      setLocationError(null);
    } catch {
      setLocationError('Konum alınamadı. Cihazınızın konum ayarlarını kontrol edip tekrar deneyin.');
    } finally {
      setLocating((current) => ({ ...current, [endpoint]: false }));
    }
  }, [model.setPlace, permission, requestPermission]);

  useEffect(() => {
    if (!permission || initialAttempt.current) return;
    initialAttempt.current = true;
    void locate('from', true);
  }, [permission, locate]);

  return (
    <PlannerScreen
      model={model}
      locate={(endpoint) => void locate(endpoint)}
      locating={locating}
      locationError={locationError}
      canAskAgain={canAskAgain}
      locationPending={locating.from}
      currentLocation={currentLocation}
      onManualChange={() => { manualOriginChange.current = true; setLocationError(null); }}
      preferences={transitPreferences.preferences}
      preferencesLoaded={transitPreferences.loaded}
      onTogglePreference={transitPreferences.toggle}
    />
  );
}

function WebPlanner() {
  const transitPreferences = useTransitPreferences();
  const model = usePlannerModel(transitPreferences.preferences, transitPreferences.loaded);
  const [locating, setLocating] = useState<Record<Endpoint, boolean>>({ from: false, to: false });
  const [locationError, setLocationError] = useState<string | null>(null);
  const [currentLocation, setCurrentLocation] = useState<LiveLocation | null>(null);
  const initialAttempt = useRef(false);
  const manualOriginChange = useRef(false);
  const originRef = useRef(model.from);
  const lastRouteLocation = useRef<LiveLocation | null>(null);

  useEffect(() => {
    originRef.current = model.from;
  }, [model.from]);

  const acceptPosition = useCallback((position: GeolocationPosition) => {
    const live: LiveLocation = {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
    };
    setCurrentLocation(live);
    setLocationError(null);

    if (manualOriginChange.current || originRef.current?.name !== 'Mevcut konum') return;
    const last = lastRouteLocation.current;
    if (last && distanceBetweenLocations(last, live) < 50) return;

    const place = makeLocationPlace(live.latitude, live.longitude, live.accuracy);
    lastRouteLocation.current = live;
    originRef.current = place;
    model.setPlace('from', place);
  }, [model.setPlace]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      acceptPosition,
      undefined,
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [acceptPosition]);

  const locate = useCallback((endpoint: Endpoint, initial = false) => {
    setLocationError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Bu tarayıcı konum almayı desteklemiyor.');
      return;
    }
    setLocating((current) => ({ ...current, [endpoint]: true }));
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (initial && endpoint === 'from' && manualOriginChange.current) {
          setLocating((current) => ({ ...current, [endpoint]: false }));
          return;
        }
        const place = makeLocationPlace(
          position.coords.latitude,
          position.coords.longitude,
          position.coords.accuracy,
        );
        setCurrentLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
        if (endpoint === 'from') {
          manualOriginChange.current = false;
          originRef.current = place;
          lastRouteLocation.current = {
            latitude: place.latitude,
            longitude: place.longitude,
            accuracy: position.coords.accuracy,
          };
        }
        model.setPlace(endpoint, place);
        setLocationError(null);
        setLocating((current) => ({ ...current, [endpoint]: false }));
      },
      (error) => {
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? 'Konum izni verilmedi. Nereden alanındaki konum simgesinden yeniden deneyin.'
            : error.code === error.TIMEOUT
              ? 'Konum alınırken zaman aşımına uğradı. Tekrar deneyin.'
              : 'Konum alınamadı. Cihazınızın konum ayarlarını kontrol edin.',
        );
        setLocating((current) => ({ ...current, [endpoint]: false }));
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  }, [model.setPlace]);

  useEffect(() => {
    if (initialAttempt.current) return;
    initialAttempt.current = true;
    locate('from', true);
  }, [locate]);

  return (
    <PlannerScreen
      model={model}
      locate={(endpoint) => locate(endpoint)}
      locating={locating}
      locationError={locationError}
      canAskAgain
      locationPending={locating.from}
      currentLocation={currentLocation}
      onManualChange={() => { manualOriginChange.current = true; setLocationError(null); }}
      preferences={transitPreferences.preferences}
      preferencesLoaded={transitPreferences.loaded}
      onTogglePreference={transitPreferences.toggle}
    />
  );
}

export default function Planner() {
  return Platform.OS === 'web' ? <WebPlanner /> : <NativePlanner />;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 25,
    borderTopRightRadius: 25,
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    shadowColor: '#0c2231',
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -5 },
    elevation: 12,
  },
  sheetScroll: { flexGrow: 0 },
  handleArea: { alignItems: 'center', paddingTop: 3, paddingBottom: 11 },
  handle: { width: 36, height: 4, borderRadius: 3 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  logo: { fontSize: 22, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  kicker: { marginTop: 1, fontSize: 9, letterSpacing: 1.35, fontFamily: 'BricolageGrotesque_600SemiBold' },
  swapButton: { width: 39, height: 39, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  searchStack: { gap: 7 },
  locationError: { marginTop: 8, borderWidth: 1, borderRadius: 11, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 8 },
  locationErrorText: { flex: 1, fontSize: 11, lineHeight: 15 },
  settingsButton: { paddingHorizontal: 3, paddingVertical: 5 },
  settingsText: { fontSize: 11, fontFamily: 'BricolageGrotesque_700Bold' },
  resultsHeader: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 14, paddingTop: 12, marginBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultsTitle: { fontSize: 16, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  resultsSubtitle: { marginTop: 1, fontSize: 10 },
  statusState: { alignItems: 'center', borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 18, marginTop: 12 },
  statusIcon: { width: 42, height: 42, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginBottom: 7 },
  statusTitle: { fontSize: 15, textAlign: 'center', fontFamily: 'BricolageGrotesque_700Bold' },
  statusBody: { marginTop: 4, maxWidth: 280, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  retryButton: { marginTop: 12, minHeight: 38, borderRadius: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 15 },
  retryLabel: { fontSize: 12, fontFamily: 'BricolageGrotesque_700Bold' },
  loading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingVertical: 20 },
  loadingText: { fontSize: 12 },
  notice: { marginTop: 9, fontSize: 10, lineHeight: 15 },
  attribution: { marginTop: 13, fontSize: 9, textAlign: 'center' },
  mapHint: { position: 'absolute', left: 15, right: 15, minHeight: 45, borderWidth: 1, borderRadius: 14, paddingHorizontal: 11, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 7, zIndex: 5 },
  mapHintCopy: { flex: 1, minWidth: 0 },
  mapHintText: { fontSize: 10, fontFamily: 'BricolageGrotesque_700Bold' },
  mapHintMeta: { marginTop: 2, fontSize: 10 },
  mapHintStatus: { marginTop: 2, fontSize: 9 },
  mapModeButton: { position: 'absolute', left: 14, zIndex: 20, minHeight: 38, paddingHorizontal: 12, borderWidth: 1, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 6, shadowColor: '#0c2231', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  mapModeButtonText: { fontSize: 11, fontFamily: 'BricolageGrotesque_700Bold' },
  routeSettingsButton: { position: 'absolute', right: 14, zIndex: 21, width: 44, height: 44, borderWidth: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center', shadowColor: '#0c2231', shadowOpacity: 0.14, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
  settingsModalRoot: { flex: 1, justifyContent: 'flex-end' },
  settingsSheet: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 25, borderTopRightRadius: 25, paddingHorizontal: 18, paddingTop: 11 },
  settingsHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 12 },
  settingsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 },
  settingsHeaderCopy: { flex: 1, minWidth: 0, paddingRight: 8 },
  settingsTitle: { fontSize: 20, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  settingsSubtitle: { marginTop: 3, fontSize: 12, lineHeight: 17 },
  settingsClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  preferenceRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  preferenceIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  iettMark: { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 1 },
  iettMarkText: { fontSize: 8, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  liveLocationIcon: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  liveLocationPin: { position: 'absolute', right: -3, top: -2, width: 14, height: 14, borderRadius: 7, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#fff' },
  preferenceCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  preferenceTitle: { fontSize: 14, fontFamily: 'BricolageGrotesque_700Bold' },
  preferenceSubtitle: { marginTop: 2, fontSize: 10, lineHeight: 14 },
  preferenceControl: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  preferenceState: { minWidth: 43, textAlign: 'right', fontSize: 8, letterSpacing: 0.4, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  adPrivacyButton: { minHeight: 46, marginTop: 12, paddingHorizontal: 12, borderWidth: 1, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 9 },
  adPrivacyButtonText: { flex: 1, fontSize: 12, fontFamily: 'BricolageGrotesque_700Bold' },
  settingsFootnote: { marginTop: 10, fontSize: 10, lineHeight: 14 },
  moreOptionsButton: { minHeight: 44, marginTop: 10, marginBottom: 4, borderWidth: StyleSheet.hairlineWidth, borderRadius: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  moreOptionsText: { fontSize: 13, fontFamily: 'BricolageGrotesque_700Bold' },
  mapAttribution: { position: 'absolute', left: 10, paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7, overflow: 'hidden', fontSize: 9 },
  pressed: { opacity: 0.65 },
});
