import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { Journey, Mode } from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { MODE_INFO } from '@/constants/modes';
import { hasTramLogo, TransitModeIcon } from '@/components/TransitModeIcon';

function useCurrentTimeMs() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

export function countdown(minutes: number, mode: string | null | undefined, startDateTime: string, nowMs: number) {
  if (mode === 'metrobus') return 'Şimdi gelecek';
  if (mode === 'bus') {
    const scheduledMs = Date.parse(startDateTime);
    if (Number.isFinite(scheduledMs)) {
      const minutesUntil = Math.ceil((scheduledMs - nowMs) / 60_000);
      if (minutesUntil >= -2 && minutesUntil <= 3) return 'Şimdi gelecek';
      if (minutesUntil > 3) return `${minutesUntil} dk sonra`;
      return `${Math.floor((nowMs - scheduledMs) / 60_000)} dk önce`;
    }
  }
  return minutes <= 0 ? 'Şimdi' : `${minutes} dk sonra`;
}

function durationLabel(meters: number | null) {
  if (meters == null) return '';
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function JourneyCard({
  journey,
  index,
  selected,
  onSelect,
}: {
  journey: Journey;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const colors = useColors();
  const nowMs = useCurrentTimeMs();
  const firstVehicle = journey.legs.find((leg) => leg.type === 'transit');
  const vehicleCount = journey.legs.filter((leg) => leg.type === 'transit').length;
  const firstMode = firstVehicle?.mode ?? 'bus';
  const hasEstimatedWalk = journey.legs.some((leg) => leg.type === 'walk' && leg.estimated);

  return (
    <Pressable
      testID={`card-journey-${index}`}
      accessibilityRole="button"
      accessibilityLabel={`Rota ${index + 1}, ${journey.departureTime} ile ${journey.arrivalTime}, ${journey.durationMinutes} dakika`}
      accessibilityState={{ expanded: selected }}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => undefined);
        onSelect();
      }}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: selected ? colors.accent : colors.border,
          opacity: pressed ? 0.94 : 1,
        },
      ]}
    >
      <View style={styles.cardTop}>
        <View style={styles.timePair}>
          <Text style={[styles.time, { color: colors.foreground, fontFamily: 'JetBrainsMono_700Bold' }]}>{journey.departureTime}</Text>
          <Ionicons name="arrow-forward" size={15} color={colors.mutedForeground} />
          <Text style={[styles.time, { color: colors.foreground, fontFamily: 'JetBrainsMono_700Bold' }]}>{journey.arrivalTime}</Text>
        </View>
        <View style={styles.duration}>
          <Text style={[styles.durationText, { color: colors.foreground }]}>{journey.durationMinutes} dk</Text>
          <Text style={[styles.durationLabel, { color: colors.mutedForeground }]}>toplam</Text>
        </View>
        <Ionicons name={selected ? 'chevron-up' : 'chevron-down'} size={19} color={colors.mutedForeground} />
      </View>

      {firstVehicle && (
        <View style={[styles.nextVehicle, { backgroundColor: colors.secondary }]} testID={`text-next-vehicle-${index}`}>
          <View style={styles.nextLine}>
            <TransitModeIcon mode={firstMode} lineCode={firstVehicle.lineCode} size={17} color={colors.destructive} />
            <Text
              style={[styles.nextLineText, { color: colors.destructive }]}
              numberOfLines={1}
              accessibilityLabel={
                firstMode === 'metro' || firstMode === 'marmaray' || (firstMode === 'tram' && hasTramLogo(firstVehicle.lineCode))
                  ? `${firstVehicle.lineCode} · ${MODE_INFO[firstMode].label}`
                  : undefined
              }
            >
              {firstMode === 'metro'
                ? 'Metro İstanbul'
                : firstMode === 'marmaray'
                  ? 'Marmaray'
                : firstMode === 'tram' && hasTramLogo(firstVehicle.lineCode)
                  ? MODE_INFO[firstMode].label
                  : `${firstVehicle.lineCode} · ${MODE_INFO[firstMode].label}`}
            </Text>
          </View>
          <Text style={[styles.nextTime, { color: colors.destructive, fontFamily: 'JetBrainsMono_700Bold' }]}>{firstVehicle.startTime}</Text>
          <Text style={[styles.nextCountdown, { color: colors.destructive }]}>
            {countdown(firstVehicle.minutesUntilStart, firstVehicle.mode, firstVehicle.startDateTime, nowMs)}
          </Text>
        </View>
      )}

      <View style={styles.summary}>
        <Text style={[styles.summaryText, { color: colors.mutedForeground }]}>
          {journey.transfers === 0 ? 'Aktarmasız' : `${journey.transfers} aktarma`} · {vehicleCount} araç · {durationLabel(journey.walkMeters)} yürüme
        </Text>
        {firstVehicle?.mode === 'metrobus' && (
          <Text style={[styles.metrobusNow, { color: colors.destructive }]}>Metrobüs şimdi gelecek</Text>
        )}
      </View>

      <View style={styles.routeTags}>
        {journey.legs.map((leg, legIndex) => {
          if (leg.type === 'walk') {
            return (
              <View key={`walk-${legIndex}`} style={[styles.tag, { backgroundColor: colors.muted }]}>
                <Ionicons name="walk-outline" size={13} color={colors.mutedForeground} />
                <Text style={[styles.tagText, { color: colors.mutedForeground }]}>{durationLabel(leg.meters)}</Text>
              </View>
            );
          }
          const modeKey = leg.mode ?? 'bus';
          const mode = MODE_INFO[modeKey];
          const isBrandedTram = modeKey === 'tram' && hasTramLogo(leg.lineCode);
          return (
            <View key={`line-${legIndex}`} style={[styles.tag, { backgroundColor: `${mode.color}18` }]}>
              <TransitModeIcon mode={modeKey} lineCode={leg.lineCode} size={14} color={mode.color} />
              <Text
                style={[styles.tagText, { color: mode.color }]}
                accessibilityLabel={modeKey === 'metro' || modeKey === 'marmaray' || isBrandedTram ? `${leg.lineCode} · ${mode.label}` : undefined}
              >
                {modeKey === 'metro' || modeKey === 'marmaray' || isBrandedTram ? mode.label : leg.lineCode}
              </Text>
            </View>
          );
        })}
      </View>

      {selected ? (
        <View style={[styles.detail, { borderTopColor: colors.border }]} testID={`details-journey-${index}`}>
          {journey.legs.map((leg, legIndex) => {
            if (leg.type === 'walk') {
              return (
                <View key={`detail-walk-${legIndex}`} style={styles.leg}>
                  <View style={[styles.legIcon, { backgroundColor: colors.muted }]}>
                    <Ionicons name={legIndex === 0 || legIndex === journey.legs.length - 1 ? 'location-outline' : 'walk-outline'} size={16} color={colors.mutedForeground} />
                  </View>
                  <View style={styles.legCopy}>
                    <Text style={[styles.walkTitle, { color: colors.foreground }]}>
                      Yürü {durationLabel(leg.meters)} · {leg.durationMinutes} dk
                      {leg.estimated ? (leg.geometryStatus === 'routed' ? ' · süre tahmini' : ' · tahmini') : ''}
                    </Text>
                    <Text style={[styles.detailMeta, { color: colors.mutedForeground }]}>{leg.startTime}–{leg.endTime}</Text>
                    <Text style={[styles.detailMeta, { color: colors.mutedForeground }]}>{leg.from.name} → {leg.to.name}</Text>
                  </View>
                </View>
              );
            }
            const modeKey = leg.mode ?? 'bus';
            const info = MODE_INFO[modeKey];
            const isBrandedTram = modeKey === 'tram' && hasTramLogo(leg.lineCode);
            const hasPreviousVehicle = journey.legs.slice(0, legIndex).some((previous) => previous.type === 'transit');
            return (
              <View key={`detail-transit-${legIndex}`} style={styles.leg}>
                <View style={[styles.legIcon, { backgroundColor: info.color }]}>
                  <TransitModeIcon mode={modeKey} lineCode={leg.lineCode} size={18} color={colors.primaryForeground} />
                </View>
                <View style={styles.legCopy}>
                  <View style={styles.vehicleTiming}>
                    <Text style={[styles.stepLabel, { color: colors.destructive }]}>
                      {hasPreviousVehicle ? 'AKTARMA ARACI' : 'GELECEK ARAÇ'}
                    </Text>
                    <Text style={[styles.detailTime, { color: colors.destructive, fontFamily: 'JetBrainsMono_700Bold' }]}>{leg.startTime}</Text>
                    <Text style={[styles.detailCountdown, { color: colors.destructive }]}>
                      {hasPreviousVehicle
                        ? leg.mode === 'metrobus'
                          ? 'Şimdi gelecek'
                          : leg.waitMinutes > 0 ? `${leg.waitMinutes} dk bekleme` : 'hemen'
                        : countdown(leg.minutesUntilStart, leg.mode, leg.startDateTime, nowMs)}
                    </Text>
                  </View>
                  <Text style={[styles.boardText, { color: colors.foreground }]}>Bin: {leg.from.name}</Text>
                  {leg.from.direction && (
                    <Text style={[styles.detailMeta, { color: colors.mutedForeground }]}>{leg.from.direction} yönü</Text>
                  )}
                  <Text
                    style={[styles.lineName, { color: info.color }]}
                    accessibilityLabel={modeKey === 'metro' || modeKey === 'marmaray' || isBrandedTram ? `${leg.lineCode} · ${info.label}` : undefined}
                  >
                    {modeKey === 'metro'
                      ? 'Metro İstanbul'
                      : modeKey === 'marmaray'
                        ? 'Marmaray'
                      : isBrandedTram
                        ? info.label
                        : `${leg.lineCode} · ${info.label}`}
                  </Text>
                  {leg.headsign && <Text style={[styles.detailMeta, { color: colors.mutedForeground }]}>Yön {leg.headsign}</Text>}
                  <Text style={[styles.detailMeta, { color: colors.mutedForeground }]}>
                    {leg.startTime}–{leg.endTime} · {leg.stopCount} durak · {leg.durationMinutes} dk{leg.estimated ? ' · yaklaşık' : ''}
                  </Text>
                  <View style={[styles.alight, { backgroundColor: colors.muted, borderColor: colors.border }]}>
                    <Text style={[styles.alightLabel, { color: colors.mutedForeground }]}>İNECEĞİNİZ DURAK</Text>
                    <Text style={[styles.alightName, { color: colors.foreground }]}>{leg.to.name}</Text>
                  </View>
                </View>
              </View>
            );
          })}
          {hasEstimatedWalk && (
            <Text style={[styles.walkEstimateNote, { color: colors.mutedForeground }]}>
              Yürüme mesafesi veya aktarma süresi tahmini olabilir.
            </Text>
          )}
          <View style={[styles.arrival, { borderTopColor: colors.border }]}>
            <Ionicons name="flag-outline" size={17} color={colors.primary} />
            <Text style={[styles.arrivalText, { color: colors.foreground }]}>
              Varış {journey.arrivalTime} · yaklaşık {journey.walkMeters} m yürüyüş
            </Text>
          </View>
        </View>
      ) : (
        <Text style={[styles.tapHint, { color: colors.primary }]}>Dokun: biniş, aktarma ve iniş ayrıntıları</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 13, overflow: 'hidden' },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  timePair: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  time: { fontSize: 17 },
  duration: { alignItems: 'flex-end' },
  durationText: { fontSize: 14, fontFamily: 'BricolageGrotesque_700Bold' },
  durationLabel: { fontSize: 10 },
  nextVehicle: { marginTop: 10, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 7 },
  nextLine: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  nextLineText: { fontSize: 12, fontFamily: 'BricolageGrotesque_700Bold', flexShrink: 1 },
  nextTime: { fontSize: 15 },
  nextCountdown: { fontSize: 12, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  summary: { marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  summaryText: { fontSize: 11 },
  metrobusNow: { fontSize: 11, fontFamily: 'BricolageGrotesque_700Bold' },
  routeTags: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  tag: { minHeight: 25, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 7, paddingHorizontal: 7 },
  tagText: { fontSize: 10, fontFamily: 'BricolageGrotesque_700Bold' },
  tapHint: { marginTop: 9, fontSize: 11, fontFamily: 'BricolageGrotesque_700Bold' },
  detail: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  leg: { flexDirection: 'row', gap: 10, paddingBottom: 15 },
  legIcon: { width: 29, height: 29, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  legCopy: { flex: 1, minWidth: 0 },
  walkTitle: { fontSize: 14, fontFamily: 'BricolageGrotesque_700Bold' },
  walkEstimateNote: { marginLeft: 44, fontSize: 11, lineHeight: 15 },
  detailMeta: { marginTop: 3, fontSize: 12 },
  vehicleTiming: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 7, marginBottom: 5 },
  stepLabel: { fontSize: 9, letterSpacing: 0.7, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  detailTime: { fontSize: 21 },
  detailCountdown: { fontSize: 14, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  boardText: { fontSize: 15, fontFamily: 'BricolageGrotesque_700Bold' },
  lineName: { marginTop: 3, fontSize: 13, fontFamily: 'BricolageGrotesque_700Bold' },
  alight: { marginTop: 7, borderWidth: 1, borderRadius: 11, paddingHorizontal: 10, paddingVertical: 8 },
  alightLabel: { fontSize: 9, letterSpacing: 0.7, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  alightName: { marginTop: 2, fontSize: 16, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  arrival: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 9, flexDirection: 'row', alignItems: 'center', gap: 7 },
  arrivalText: { fontSize: 12, fontFamily: 'BricolageGrotesque_600SemiBold' },
});
