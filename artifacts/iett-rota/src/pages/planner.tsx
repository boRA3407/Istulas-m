import { useEffect, useState } from 'react';
import {
  getPlanJourneyQueryKey,
  useGetDatasetInfo,
  usePlanJourney,
  type Place,
} from '@workspace/api-client-react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, ChevronDown, ChevronUp, Info, MapPinned, RotateCw, Route as RouteIcon, WifiOff } from 'lucide-react';
import { JourneyCard } from '@/components/journey-card';
import { PlaceSearch } from '@/components/place-search';
import { RouteMap } from '@/components/route-map';
import { MODE_INFO } from '@/lib/mode';
import { cn } from '@/lib/utils';

function errMsg(error: unknown): string {
  const err = error as { data?: { error?: string } | null; status?: number };
  if (err?.data?.error) return err.data.error;
  if (err?.status) return 'Sunucu isteği işleyemedi.';
  return 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.';
}

function State({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  body?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center px-6 py-8 text-center"
      data-testid="status-panel"
    >
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-secondary text-primary">{icon}</div>
      <div className="font-semibold">{title}</div>
      {body && <div className="mt-1 max-w-xs text-sm text-muted-foreground">{body}</div>}
      {action && <div className="mt-4">{action}</div>}
    </motion.div>
  );
}

function DataInfo() {
  const [open, setOpen] = useState(false);
  const { data } = useGetDatasetInfo();
  return (
    <div className="text-[11px] text-muted-foreground">
      <button
        data-testid="button-data-info"
        onClick={() => setOpen((current) => !current)}
        className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
      >
        <Info className="h-3 w-3" /> Sefer saatleri planlıdır; yer araması OpenStreetMap'e iletilir.
      </button>
      <AnimatePresence>
        {open && data && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg bg-muted/60 p-2.5" data-testid="text-data-info">
              {data.sources.map((source) => (
                <div key={source.name} data-testid={`text-source-${source.modes[0]}`}>
                  <div><span className="font-semibold text-foreground">{source.name}</span> · alındı {source.snapshotDate}</div>
                  <div className="font-mono">{source.modes.map((mode) => MODE_INFO[mode].label).join(', ')} · {source.validFrom} – {source.validTo}</div>
                  <div className="font-mono">{source.stopCount.toLocaleString('tr-TR')} durak · {source.lineCount.toLocaleString('tr-TR')} hat</div>
                </div>
              ))}
              {data.notes.map((note, index) => <div key={index}>{note}</div>)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function Planner() {
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [journeyLimit, setJourneyLimit] = useState(3);

  const same = !!from && !!to && from.latitude === to.latitude && from.longitude === to.longitude;
  const params = {
    fromLat: from?.latitude ?? 0,
    fromLon: from?.longitude ?? 0,
    toLat: to?.latitude ?? 0,
    toLon: to?.longitude ?? 0,
    fromName: from?.name ?? '',
    toName: to?.name ?? '',
    maxTransfers: 3,
    journeyLimit,
    geometryJourneyIndex: selected ?? -1,
  };
  const plan = usePlanJourney(params, {
    query: {
      enabled: !!from && !!to && !same,
      queryKey: getPlanJourneyQueryKey(params),
      placeholderData: (previousData) => previousData,
      refetchInterval: 60_000,
    },
  });

  useEffect(() => setSelected(null), [from?.id, to?.id]);
  useEffect(() => {
    setJourneyLimit(3);
    setSelected(null);
  }, [from?.id, to?.id]);

  const data = from && to && !same ? plan.data : undefined;
  const journeys = data?.journeys ?? [];
  const hasMoreJourneys = data?.hasMore ?? false;
  const anyEstimated = journeys.some((journey) => journey.legs.some((leg) => leg.estimated));
  const swap = () => {
    setFrom(to);
    setTo(from);
  };

  let body: React.ReactNode;
  if (!from || !to) {
    body = (
      <State
        icon={<MapPinned className="h-5 w-5" />}
        title={!from && !to ? 'Nereden nereye?' : !from ? 'Başlangıç yerini seçin' : 'Varış yerini seçin'}
        body="Semt, adres, mekân veya durak adı yazın. Az aktarmalı ve yol süresi kısa rotalar hesaplanır."
      />
    );
  } else if (same) {
    body = <State icon={<RouteIcon className="h-5 w-5" />} title="Başlangıç ve varış aynı yer" body="Farklı bir varış noktası seçin." />;
  } else if (plan.isError) {
    body = (
      <State
        icon={<WifiOff className="h-5 w-5" />}
        title="Rota alınamadı"
        body={errMsg(plan.error)}
        action={
          <button
            data-testid="button-retry"
            onClick={() => plan.refetch()}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition active:scale-95"
          >
            <RotateCw className="h-4 w-4" /> Tekrar dene
          </button>
        }
      />
    );
  } else if (!data) {
    body = (
      <div className="space-y-2 p-1" data-testid="status-loading">
        {[0, 1, 2].map((index) => (
          <div key={index} className="h-24 animate-pulse rounded-xl bg-card/80" style={{ animationDelay: `${index * 120}ms` }} />
        ))}
      </div>
    );
  } else if (journeys.length === 0) {
    body = (
      <State
        icon={<RouteIcon className="h-5 w-5" />}
        title="Bu iki nokta arasında rota bulunamadı"
        body={data.notice ?? 'Seçtiğiniz yerlerin çevresinde uygun sefer bulunamadı.'}
      />
    );
  } else {
    body = (
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1 pb-1">
          <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground" data-testid="text-option-count">
            {journeys.length} rota · süreye göre sıralı
          </div>
          {plan.isFetching && <RotateCw className="h-3 w-3 animate-spin text-muted-foreground" />}
        </div>
        {journeys.map((journey, index) => (
          <JourneyCard
            key={`${journey.departureDateTime}-${index}`}
            journey={journey}
            index={index}
            selected={index === selected}
            onSelect={() => setSelected((current) => current === index ? null : index)}
          />
        ))}
        {hasMoreJourneys && (
          <button
            data-testid="button-show-more-journeys"
            disabled={plan.isFetching}
            onClick={() => {
              setSelected(null);
              setJourneyLimit((current) => Math.min(current + 3, 9));
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold text-primary transition hover:border-primary active:scale-[0.99]"
          >
            {plan.isFetching ? 'Diğer seçenekler aranıyor…' : 'Daha fazla seçenek göster'}
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
        {data.notice && <div className="rounded-lg bg-secondary/70 p-2.5 text-xs text-secondary-foreground" data-testid="text-notice">{data.notice}</div>}
        {anyEstimated && (
          <div className="px-1 text-[11px] text-muted-foreground" data-testid="text-estimated-note">
            ~ işaretli saatler, eksik çizelge saatlerinden yaklaşık hesaplanmıştır.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grain relative h-[100dvh] w-full overflow-hidden bg-background">
      <div className="absolute inset-x-0 top-0 h-[45dvh] md:inset-0 md:h-full">
        <RouteMap from={from} to={to} journeys={journeys} selectedIndex={selected ?? -1} />
      </div>

      <aside
        className={cn(
          'absolute inset-x-0 bottom-0 z-[1000] flex flex-col rounded-t-3xl border-t border-border bg-background/95 shadow-[0_-20px_40px_-20px_hsl(205_60%_12%/.35)] backdrop-blur transition-[height] duration-300 ease-out',
          expanded ? 'h-[62dvh]' : 'h-[260px]',
          'md:left-4 md:right-auto md:top-4 md:bottom-4 md:h-auto md:w-[400px] md:rounded-3xl md:border',
        )}
      >
        <button
          data-testid="button-toggle-sheet"
          onClick={() => setExpanded((current) => !current)}
          className="flex w-full justify-center pt-2 md:hidden"
          aria-label="Paneli aç/kapat"
        >
          <ChevronUp className={cn('h-5 w-5 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
        </button>
        <header className="px-5 pt-2 md:pt-5">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-extrabold tracking-tight">İETT <span className="text-accent">Rota</span></h1>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">sefer çizelgesi</span>
              <motion.button
                data-testid="button-swap"
                whileTap={{ rotate: 180, scale: 0.9 }}
                onClick={swap}
                aria-label="Başlangıç ve varış yerlerini değiştir"
                title="Başlangıç ve varış yerlerini değiştir"
                className="grid h-8 w-8 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm transition hover:border-accent hover:text-accent"
              >
                <ArrowUpDown className="h-4 w-4" />
              </motion.button>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            <PlaceSearch label="Nereden" kind="a" value={from} onChange={setFrom} />
            <PlaceSearch label="Nereye" kind="b" value={to} onChange={setTo} />
          </div>
        </header>
        <div className="mt-3 flex-1 overflow-y-auto px-4 pb-3">{body}</div>
        <footer className="border-t border-border px-5 py-2.5">
          <DataInfo />
          <div className="mt-1 text-[10px] text-muted-foreground">
            Başlangıç konumu ilk açılışta alınmak istenir; koordinatlar rota hesabı için kullanılır, arka planda takip edilmez.
          </div>
        </footer>
      </aside>
    </div>
  );
}
