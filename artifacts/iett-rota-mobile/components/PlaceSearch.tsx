import { useState } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  getSearchPlacesQueryKey,
  useSearchPlaces,
  type Place,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { MODE_INFO } from '@/constants/modes';
import { hasTramLogo, TransitModeIcon } from '@/components/TransitModeIcon';

type PlaceSearchProps = {
  label: string;
  kind: 'from' | 'to';
  value: Place | null;
  onChange: (place: Place | null) => void;
  onLocate: () => void;
  locating: boolean;
};

export function PlaceSearch({
  label,
  kind,
  value,
  onChange,
  onLocate,
  locating,
}: PlaceSearchProps) {
  const colors = useColors();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [focused, setFocused] = useState(false);
  const [includePlaces, setIncludePlaces] = useState(false);
  const text = editing ? draft : value?.name ?? '';
  const query = text.trim();
  const params = {
    q: query,
    limit: 20,
    ...(includePlaces ? { includePlaces: true } : {}),
  };
  const { data, isFetching, isError } = useSearchPlaces(params, {
    query: {
      enabled: focused && query.length >= 2,
      queryKey: getSearchPlacesQueryKey(params),
      staleTime: 6 * 60 * 60_000,
    },
  });
  const items = data?.items ?? [];

  const choose = (place: Place) => {
    Keyboard.dismiss();
    setFocused(false);
    setEditing(false);
    setDraft('');
    setIncludePlaces(false);
    onChange(place);
  };

  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.field,
          {
            backgroundColor: colors.card,
            borderColor: focused ? colors.accent : colors.border,
          },
        ]}
      >
        <View style={[styles.letter, { backgroundColor: kind === 'from' ? colors.primary : colors.accent }]}>
          <Text style={[styles.letterText, { color: colors.primaryForeground }]}>{kind === 'from' ? 'A' : 'B'}</Text>
        </View>
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
          <TextInput
            testID={`input-${kind}`}
            value={text}
            placeholder="Yer, adres veya durak"
            placeholderTextColor={colors.mutedForeground}
            onFocus={() => {
              setFocused(true);
              setEditing(true);
              setDraft(value?.name ?? draft);
            }}
            onChangeText={(nextText) => {
              setEditing(true);
              setDraft(nextText);
              setIncludePlaces(false);
              setFocused(true);
              onChange(null);
            }}
            selectTextOnFocus
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => setIncludePlaces(true)}
            style={[styles.input, { color: colors.foreground, fontFamily: 'BricolageGrotesque_600SemiBold' }]}
          />
          {!!value && !focused && (
            <Text style={[styles.subtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
              {value.subtitle ?? (value.mode ? MODE_INFO[value.mode].label : 'İstanbul')}
            </Text>
          )}
        </View>
        {isFetching && <Ionicons name="sync-outline" size={18} color={colors.mutedForeground} />}
        <Pressable
          testID={`button-location-${kind}`}
          accessibilityRole="button"
          accessibilityLabel={`${label} olarak mevcut konumumu kullan`}
          onPress={() => {
            Keyboard.dismiss();
            setFocused(false);
            setEditing(false);
            setDraft('');
            onLocate();
          }}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        >
          <Ionicons
            name={locating ? 'hourglass-outline' : 'locate-outline'}
            size={20}
            color={locating ? colors.accent : colors.primary}
          />
        </Pressable>
        {(text || value) && (
          <Pressable
            testID={`button-clear-${kind}`}
            accessibilityRole="button"
            accessibilityLabel={`${label} alanını temizle`}
            onPress={() => {
              setDraft('');
              setEditing(true);
              setFocused(true);
              setIncludePlaces(false);
              onChange(null);
            }}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
          >
            <Ionicons name="close-circle" size={19} color={colors.mutedForeground} />
          </Pressable>
        )}
      </View>

      {focused && query.length >= 2 && (
        <View style={[styles.suggestions, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {data?.warning && (
            <Text style={[styles.warning, { color: colors.mutedForeground }]}>{data.warning}</Text>
          )}
          {isError && (
            <Text testID={`error-search-${kind}`} style={[styles.emptyText, { color: colors.destructive }]}>
              Arama yapılamadı. Bağlantınızı kontrol edip tekrar deneyin.
            </Text>
          )}
          {!isError && !isFetching && data && items.length === 0 && (
            <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
              {includePlaces
                ? `“${query}” için mekân veya durak bulunamadı. Mekân OpenStreetMap’te kayıtlı olmayabilir.`
                : `“${query}” adlı durak bulunamadı.`}
            </Text>
          )}
          {items.length > 0 && (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              style={styles.results}
              showsVerticalScrollIndicator={false}
            >
              {items.map((place) => {
                const info = place.mode ? MODE_INFO[place.mode] : null;
                const tramLines = place.mode === 'tram' ? (place.lineCodes ?? []).filter(hasTramLogo).slice(0, 2) : [];
                return (
                  <Pressable
                    key={place.id}
                    testID={`option-place-${place.id}`}
                    accessibilityRole="button"
                    onPress={() => choose(place)}
                    style={({ pressed }) => [
                      styles.result,
                      { borderBottomColor: colors.border },
                      pressed && { backgroundColor: colors.secondary },
                    ]}
                  >
                    {tramLines.length > 0 ? (
                      <View style={styles.resultTramLogos}>
                        {tramLines.map((lineCode) => (
                          <TransitModeIcon
                            key={lineCode}
                            mode="tram"
                            lineCode={lineCode}
                            size={22}
                            color={info?.color ?? colors.primary}
                          />
                        ))}
                      </View>
                    ) : (
                      <View style={[styles.resultIcon, { backgroundColor: info?.color ?? colors.primary }]}>
                        {info && place.mode ? (
                          <TransitModeIcon
                            mode={place.mode}
                            lineCode={place.lineCodes?.[0]}
                            size={22}
                            color={colors.primaryForeground}
                          />
                        ) : (
                          <Ionicons name="location-outline" size={17} color={colors.primaryForeground} />
                        )}
                      </View>
                    )}
                    <View style={styles.resultCopy}>
                      <Text style={[styles.resultName, { color: colors.foreground }]} numberOfLines={1}>
                        {place.name}
                      </Text>
                      <Text style={[styles.resultSub, { color: colors.mutedForeground }]} numberOfLines={1}>
                        {place.subtitle ?? (info?.label ?? 'İstanbul')}
                      </Text>
                    </View>
                    <Text style={[styles.resultKind, { color: colors.mutedForeground }]}>
                      {place.kind === 'place' ? 'YER' : info?.label.toLocaleUpperCase('tr-TR')}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {query.length >= 3 && !includePlaces && (
            <Pressable
              testID={`button-search-map-${kind}`}
              accessibilityRole="button"
              onPress={() => setIncludePlaces(true)}
              style={({ pressed }) => [
                styles.mapSearch,
                { borderTopColor: colors.border },
                pressed && { backgroundColor: colors.secondary },
              ]}
            >
              <Ionicons name="map-outline" size={16} color={colors.primary} />
              <Text style={[styles.mapSearchText, { color: colors.primary }]}>Mekan, adres veya işletme ara</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { zIndex: 10 },
  field: {
    minHeight: 62,
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 11,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  letter: { width: 29, height: 29, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  letterText: { fontSize: 13, fontFamily: 'BricolageGrotesque_800ExtraBold' },
  inputGroup: { flex: 1, minWidth: 0 },
  label: { fontSize: 10, letterSpacing: 1.1, textTransform: 'uppercase', fontFamily: 'BricolageGrotesque_700Bold' },
  input: { padding: 0, minHeight: 23, fontSize: 15 },
  subtitle: { fontSize: 11, marginTop: 1, fontFamily: 'BricolageGrotesque_400Regular' },
  iconButton: { width: 32, height: 34, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.58 },
  suggestions: { marginTop: 5, borderWidth: 1, borderRadius: 13, overflow: 'hidden' },
  warning: { paddingHorizontal: 12, paddingTop: 9, fontSize: 12 },
  emptyText: { paddingHorizontal: 12, paddingVertical: 12, fontSize: 13 },
  results: { maxHeight: 210 },
  result: { minHeight: 53, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  resultIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  resultTramLogos: { minWidth: 29, flexDirection: 'row', alignItems: 'center', gap: 2 },
  resultCopy: { flex: 1, minWidth: 0 },
  resultName: { fontSize: 13, fontFamily: 'BricolageGrotesque_700Bold' },
  resultSub: { fontSize: 11, marginTop: 1 },
  resultKind: { fontSize: 9, letterSpacing: 0.5 },
  mapSearch: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 42, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth },
  mapSearchText: { fontSize: 12, fontFamily: 'BricolageGrotesque_700Bold' },
});
