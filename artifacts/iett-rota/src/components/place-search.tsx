import { useCallback, useEffect, useRef, useState } from 'react';
import { getSearchPlacesQueryKey, useSearchPlaces, type Place } from '@workspace/api-client-react';
import { Locate, Loader2, MapPin, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MODE_INFO } from '@/lib/mode';

export function PlaceSearch({
  label,
  kind,
  value,
  onChange,
}: {
  label: string;
  kind: 'a' | 'b';
  value: Place | null;
  onChange: (place: Place | null) => void;
}) {
  const [text, setText] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [placeSearchQuery, setPlaceSearchQuery] = useState<string | null>(null);
  const [findingLocation, setFindingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const preserveInputOnClear = useRef(false);
  const initialLocationRequested = useRef(false);
  const id = kind === 'a' ? 'from' : 'to';
  const query = text.trim();

  useEffect(() => {
    if (!value && preserveInputOnClear.current) {
      preserveInputOnClear.current = false;
      return;
    }
    setText(value?.name ?? '');
  }, [value?.id, value?.name]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const params = { q: query, limit: 20 };
  const includePlaces = placeSearchQuery === query;
  const searchParams = { ...params, ...(includePlaces ? { includePlaces: true } : {}) };
  const enabled = open && query.length >= 2;
  const { data, isFetching, isError } = useSearchPlaces(searchParams, {
    query: {
      enabled,
      queryKey: getSearchPlacesQueryKey(searchParams),
      staleTime: 6 * 60 * 60_000,
    },
  });
  const items = data?.items ?? [];

  const choose = (place: Place) => {
    setLocationError(null);
    onChange(place);
    setText(place.name);
    setOpen(false);
  };

  const useCurrentLocation = useCallback(() => {
    setLocationError(null);
    if (!navigator.geolocation) {
      setLocationError('Bu tarayıcı konum almayı desteklemiyor.');
      return;
    }

    setFindingLocation(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const latitude = coords.latitude;
        const longitude = coords.longitude;
        const accuracy = Math.max(1, Math.round(coords.accuracy));
        const place: Place = {
          id: `location:${latitude.toFixed(6)},${longitude.toFixed(6)}`,
          name: 'Mevcut konum',
          subtitle: `Konum doğruluğu yaklaşık ±${accuracy} m`,
          kind: 'place',
          mode: null,
          latitude,
          longitude,
        };
        setFindingLocation(false);
        setPlaceSearchQuery(null);
        onChange(place);
        setText(place.name);
        setOpen(false);
      },
      (error) => {
        const message =
          error.code === error.PERMISSION_DENIED
            ? 'Konum izni verilmedi. Tarayıcı ayarlarından izin verip tekrar deneyin.'
            : error.code === error.TIMEOUT
              ? 'Konum alınırken zaman aşımına uğradı. Tekrar deneyin.'
              : 'Konum alınamadı. Cihazınızın konum ayarlarını kontrol edin.';
        setFindingLocation(false);
        setLocationError(message);
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  }, [onChange]);

  useEffect(() => {
    if (kind !== 'a' || value || initialLocationRequested.current) return;
    initialLocationRequested.current = true;
    useCurrentLocation();
  }, [kind, useCurrentLocation, value]);

  return (
    <div ref={wrap} className="relative">
      <div
        className={cn(
          'flex items-center gap-3 rounded-xl border bg-card px-3 py-2 transition-all',
          open ? 'border-accent ring-4 ring-accent/15' : 'border-card-border',
        )}
      >
        <span
          className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-full font-mono text-xs font-bold text-primary-foreground',
            kind === 'a' ? 'bg-[hsl(198_78%_20%)]' : 'bg-accent',
          )}
        >
          {kind === 'a' ? 'A' : 'B'}
        </span>
        <div className="min-w-0 flex-1">
          <label htmlFor={`input-${id}`} className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {label}
          </label>
          <input
            id={`input-${id}`}
            data-testid={`input-${id}`}
            role="combobox"
            aria-expanded={open}
            aria-controls={`list-${id}`}
            aria-autocomplete="list"
            value={text}
            placeholder="Yer, adres veya durak"
            onFocus={(event) => {
              setOpen(true);
              event.currentTarget.select();
            }}
            onChange={(event) => {
              setText(event.target.value);
              setPlaceSearchQuery(null);
              setLocationError(null);
              if (value) {
                preserveInputOnClear.current = true;
                onChange(null);
              }
              setOpen(true);
              setHighlighted(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setHighlighted((current) => Math.min(current + 1, Math.max(0, items.length - 1)));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setHighlighted((current) => Math.max(current - 1, 0));
              }
              if (event.key === 'Enter' && items[highlighted]) {
                event.preventDefault();
                choose(items[highlighted]!);
              } else if (event.key === 'Enter' && query.length >= 3) {
                event.preventDefault();
                setPlaceSearchQuery(query);
              }
              if (event.key === 'Escape') setOpen(false);
            }}
            className="w-full bg-transparent text-[15px] font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground/70"
          />
          {value && !open && (
            <div className="truncate text-[11px] text-muted-foreground" data-testid={`text-${id}-meta`}>
              {value.subtitle ?? (value.mode ? MODE_INFO[value.mode].label : 'İstanbul')}
            </div>
          )}
        </div>
        {findingLocation ? (
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-label="Konum alınıyor" />
        ) : (
          <button
            type="button"
            data-testid={`button-location-${id}`}
            aria-label={`${label} olarak mevcut konumumu kullan`}
            title="Mevcut konumumu kullan"
            onClick={useCurrentLocation}
            className="rounded-full p-1 text-muted-foreground transition hover:bg-secondary hover:text-primary"
          >
            <Locate className="h-4 w-4" />
          </button>
        )}
        {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Aranıyor" />}
        {(text || value) && (
          <button
            type="button"
            data-testid={`button-clear-${id}`}
            aria-label={`${label} alanını temizle`}
            onClick={() => {
              setText('');
              onChange(null);
              setLocationError(null);
              setOpen(true);
            }}
            className="rounded-full p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {locationError && (
        <div className="mt-1 px-2 text-xs text-destructive" role="alert" data-testid={`error-location-${id}`}>
          {locationError}
        </div>
      )}

      {open && query.length >= 2 && (
        <div
          id={`list-${id}`}
          role="listbox"
          className="absolute left-0 right-0 top-full z-[1200] mt-2 max-h-80 overflow-auto rounded-xl border border-popover-border bg-popover p-1 shadow-[0_18px_40px_-16px_hsl(205_60%_12%/.45)] animate-in fade-in slide-in-from-top-1 duration-150"
        >
          {isError && (
            <div className="p-3 text-sm text-destructive" data-testid={`status-search-error-${id}`}>
              Arama yapılamadı. Bağlantınızı kontrol edip tekrar deneyin.
            </div>
          )}
          {data?.warning && (
            <div className="px-3 py-2 text-xs text-amber-700 dark:text-amber-300" data-testid={`text-search-warning-${id}`}>
              {data.warning}
            </div>
          )}
          {query.length >= 3 && !includePlaces && !isError && (
            <button
              type="button"
              data-testid={`button-search-map-${id}`}
              onClick={() => setPlaceSearchQuery(query)}
              className="flex w-full items-center gap-2 rounded-lg border-b border-border px-3 py-2.5 text-left text-sm font-medium text-primary hover:bg-secondary"
            >
              <Search className="h-4 w-4" />
              Mekan, adres veya işletme ara: <span className="truncate">{query}</span>
            </button>
          )}
          {!isError && !isFetching && data && items.length === 0 && (
            <div className="p-3 text-sm text-muted-foreground" data-testid={`text-no-results-${id}`}>
              {includePlaces
                ? `“${query}” için mekân veya durak bulunamadı. Mekân OpenStreetMap’te kayıtlı olmayabilir.`
                : `“${query}” adlı durak bulunamadı.`}
            </div>
          )}
          {!data && !isError && (
            <div className="space-y-1 p-1">
              {[0, 1, 2].map((index) => <div key={index} className="h-11 animate-pulse rounded-lg bg-muted" />)}
            </div>
          )}
          {items.map((place, index) => {
            const Icon = place.mode ? MODE_INFO[place.mode].icon : place.kind === 'place' ? MapPin : Search;
            const color = place.mode ? MODE_INFO[place.mode].color : 'hsl(198 78% 28%)';
            return (
              <button
                key={place.id}
                type="button"
                role="option"
                aria-selected={highlighted === index}
                data-testid={`option-place-${place.id}`}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => choose(place)}
                className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors', highlighted === index && 'bg-secondary')}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-white" style={{ backgroundColor: color }}>
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{place.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {place.subtitle ?? (place.mode ? MODE_INFO[place.mode].label : 'İstanbul')}
                  </span>
                </span>
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                  {place.kind === 'place' ? 'Yer' : MODE_INFO[place.mode ?? 'bus'].label}
                </span>
              </button>
            );
          })}
          {query.length === 2 && (
            <div className="px-3 py-2 text-[11px] text-muted-foreground">Yer ve adres araması için en az 3 harf yazın.</div>
          )}
          {isFetching && data && <div className="px-3 py-2 text-[11px] text-muted-foreground">Yeni sonuçlar aranıyor…</div>}
        </div>
      )}
    </div>
  );
}
