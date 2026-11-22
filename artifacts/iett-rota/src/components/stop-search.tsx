import { useEffect, useRef, useState } from 'react';
import { useListStops, getListStopsQueryKey, type Stop } from '@workspace/api-client-react';
import { X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MODE_INFO, showStopCode, stopSubtitle } from '@/lib/mode';

export function StopSearch({
  label,
  kind,
  value,
  onChange,
}: {
  label: string;
  kind: 'a' | 'b';
  value: Stop | null;
  onChange: (s: Stop | null) => void;
}) {
  const [text, setText] = useState(value?.name ?? '');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setText(value?.name ?? '');
  }, [value?.code, value?.name]);

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const params = { q, limit: 30 };
  const enabled = open && q.length >= 2;
  const { data, isFetching, isError } = useListStops(params, {
    query: { enabled, queryKey: getListStopsQueryKey(params), staleTime: 60_000 },
  });
  const items = data?.items ?? [];

  const pick = (s: Stop) => {
    onChange(s);
    setText(s.name);
    setOpen(false);
  };

  const id = kind === 'a' ? 'from' : 'to';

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
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
          <input
            data-testid={`input-${id}`}
            value={text}
            placeholder="Durak adı veya kodu"
            onFocus={(e) => {
              setOpen(true);
              e.currentTarget.select();
            }}
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
              setHi(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, items.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              if (e.key === 'Enter' && items[hi]) { e.preventDefault(); pick(items[hi]); }
              if (e.key === 'Escape') setOpen(false);
            }}
            className="w-full bg-transparent text-[15px] font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground/70"
          />
          {value && !open && (
            <div className="truncate font-mono text-[11px] text-muted-foreground" data-testid={`text-${id}-meta`}>
              {value.mode === 'bus' && value.direction ? `${value.direction} yönü` : stopSubtitle(value)}
              {showStopCode(value.code) ? ` · #${value.code}` : ''}
            </div>
          )}
        </div>
        {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        {(text || value) && (
          <button
            data-testid={`button-clear-${id}`}
            aria-label="Temizle"
            onClick={() => {
              setText('');
              onChange(null);
            }}
            className="rounded-full p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && q.length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-[1200] mt-2 max-h-80 overflow-auto rounded-xl border border-popover-border bg-popover p-1 shadow-[0_18px_40px_-16px_hsl(205_60%_12%/.45)] animate-in fade-in slide-in-from-top-1 duration-150">
          {isError && <div className="p-3 text-sm text-destructive">Duraklar yüklenemedi. Bağlantınızı kontrol edin.</div>}
          {!isError && data && items.length === 0 && (
            <div className="p-3 text-sm text-muted-foreground">"{q}" ile eşleşen durak yok.</div>
          )}
          {!data && !isError && (
            <div className="space-y-1 p-1">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-11 animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          )}
          {items.map((s, i) => {
            const info = MODE_INFO[s.mode];
            const Icon = info.icon;
            return (
              <button
                key={s.code}
                data-testid={`option-stop-${s.code}`}
                onMouseEnter={() => setHi(i)}
                onClick={() => pick(s)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors',
                  hi === i ? 'bg-secondary' : '',
                )}
              >
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-white"
                  style={{ backgroundColor: info.color }}
                  title={info.label}
                  data-testid={`icon-stop-mode-${s.code}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{s.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {s.mode === 'bus' && s.direction ? (
                      <>yön <span className="font-semibold text-foreground/80">{s.direction}</span></>
                    ) : (
                      stopSubtitle(s)
                    )}
                  </div>
                </div>
                {showStopCode(s.code) && (
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">#{s.code}</span>
                )}
              </button>
            );
          })}
          {data && data.total > items.length && (
            <div className="px-3 py-2 text-[11px] text-muted-foreground">
              {data.total} sonuçtan ilk {items.length} gösteriliyor. Daha net için kodu yazın.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
