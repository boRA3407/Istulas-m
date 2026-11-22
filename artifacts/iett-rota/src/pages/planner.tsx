import { useEffect, useState } from 'react';
import {
  usePlanTrip,
  getPlanTripQueryKey,
  useGetDatasetInfo,
  type Stop,
} from '@workspace/api-client-react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpDown, RotateCw, Info, ChevronUp, MapPinned, Route as RouteIcon, WifiOff } from 'lucide-react';
import { RouteMap } from '@/components/route-map';
import { StopSearch } from '@/components/stop-search';
import { OptionCard } from '@/components/option-card';
import { cn } from '@/lib/utils';
import { MODE_INFO } from '@/lib/mode';

function errMsg(e: unknown): { status?: number; text: string } {
  const err = e as { status?: number; data?: { error?: string } | null; message?: string };
  if (err?.data?.error) return { status: err.status, text: err.data.error };
  if (err?.status) return { status: err.status, text: 'Sunucu isteği işleyemedi.' };
  return { text: 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.' };
}

function State({ icon, title, body, action }: { icon: React.ReactNode; title: string; body?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-center px-6 py-8 text-center" data-testid="status-panel">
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
      <button data-testid="button-data-info" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
        <Info className="h-3 w-3" /> Saatler planlanan sefer çizelgesindendir, canlı araç konumu değildir.
      </button>
      <AnimatePresence>
        {open && data && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg bg-muted/60 p-2.5" data-testid="text-data-info">
              {data.sources.map((src) => (
                <div key={src.name} data-testid={`text-source-${src.modes[0]}`}>
                  <div>
                    <span className="font-semibold text-foreground">{src.name}</span> · alındı {src.snapshotDate}
                  </div>
                  <div className="font-mono">
                    {src.modes.map((m) => MODE_INFO[m].label).join(', ')} · {src.validFrom} – {src.validTo}
                  </div>
                  <div className="font-mono">{src.stopCount.toLocaleString('tr-TR')} durak · {src.lineCount.toLocaleString('tr-TR')} hat</div>
                </div>
              ))}
              {data.notes.map((n, i) => <div key={i}>{n}</div>)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function Planner() {
  const [from, setFrom] = useState<Stop | null>(null);
  const [to, setTo] = useState<Stop | null>(null);
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState(true);

  const same = !!from && !!to && from.code === to.code;
  const params = { from: from?.code ?? '', to: to?.code ?? '' };
  const plan = usePlanTrip(params, {
    query: {
      enabled: !!from && !!to && !same,
      queryKey: getPlanTripQueryKey(params),
      refetchInterval: 30_000,
      placeholderData: (prev) => (prev && prev.from.code === params.from && prev.to.code === params.to ? prev : undefined),
    },
  });

  useEffect(() => setSelected(0), [from?.code, to?.code]);

  const data = !same && from && to ? plan.data : undefined;
  const options = data?.options ?? [];
  const anyEstimated = options.some((o) => o.departures.some((d) => d.estimated));

  const swap = () => {
    setFrom(to);
    setTo(from);
  };

  let body: React.ReactNode;
  if (!from || !to) {
    body = (
      <State
        icon={<MapPinned className="h-5 w-5" />}
        title={!from && !to ? 'Nereden nereye?' : !from ? 'Başlangıç durağını seçin' : 'Varış durağını seçin'}
        body="Durak adını ya da kodunu yazın. Aynı adlı duraklar yönleri ve kodlarıyla ayrılır."
      />
    );
  } else if (same) {
    body = <State icon={<RouteIcon className="h-5 w-5" />} title="Başlangıç ve varış aynı durak" body="Farklı bir varış durağı seçin." />;
  } else if (plan.isError) {
    const e = errMsg(plan.error);
    body = (
      <State
        icon={<WifiOff className="h-5 w-5" />}
        title={e.status === 404 ? 'Durak bulunamadı' : 'Rota alınamadı'}
        body={e.text}
        action={
          <button data-testid="button-retry" onClick={() => plan.refetch()} className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition active:scale-95">
            <RotateCw className="h-4 w-4" /> Tekrar dene
          </button>
        }
      />
    );
  } else if (!data) {
    body = (
      <div className="space-y-2 p-1" data-testid="status-loading">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-2xl bg-card/80" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    );
  } else if (options.length === 0) {
    body = (
      <State
        icon={<RouteIcon className="h-5 w-5" />}
        title="Bu iki durak arasında aktarmasız sefer bulunamadı"
        body={data.notice ?? `Durakların ${data.radiusMeters} m çevresinde aynı hatta binip inebileceğiniz bir sefer yok.`}
      />
    );
  } else {
    body = (
      <div className="space-y-2">
        <div className="flex items-center justify-between px-1 pb-1">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground" data-testid="text-option-count">
            {options.length} hat · en erken varış önce
          </div>
          {plan.isFetching && <RotateCw className="h-3 w-3 animate-spin text-muted-foreground" />}
        </div>
        {options.map((o, i) => (
          <OptionCard key={`${o.lineCode}-${o.boardStop.code}-${i}`} option={o} index={i} selected={i === selected} onSelect={() => setSelected(i)} />
        ))}
        {data.notice && <div className="rounded-lg bg-secondary/70 p-2.5 text-xs text-secondary-foreground" data-testid="text-notice">{data.notice}</div>}
        {anyEstimated && (
          <div className="px-1 text-[11px] text-muted-foreground" data-testid="text-estimated-note">
            <span className="font-mono font-bold">~</span> tahmini: bu durağın saati çizelgede yok, hat saatinden mesafeye göre hesaplandı.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="grain relative h-[100dvh] w-full overflow-hidden bg-background">
      <div className="absolute inset-x-0 top-0 h-[45dvh] md:inset-0 md:h-full">
        <RouteMap from={from} to={to} options={options} selectedIndex={selected} />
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
          onClick={() => setExpanded((e) => !e)}
          className="flex w-full justify-center pt-2 md:hidden"
          aria-label="Paneli aç/kapat"
        >
          <ChevronUp className={cn('h-5 w-5 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
        </button>
        <header className="px-5 pt-2 md:pt-5">
          <div className="flex items-baseline justify-between">
            <h1 className="text-xl font-extrabold tracking-tight">
              İETT <span className="text-accent">Rota</span>
            </h1>
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">plan saatleri</span>
          </div>
          <div className="relative mt-3 space-y-2">
            <StopSearch label="Nereden" kind="a" value={from} onChange={setFrom} />
            <StopSearch label="Nereye" kind="b" value={to} onChange={setTo} />
            <motion.button
              data-testid="button-swap"
              whileTap={{ rotate: 180, scale: 0.9 }}
              onClick={swap}
              aria-label="Yer değiştir"
              className="absolute right-12 top-1/2 z-10 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-sm transition hover:border-accent hover:text-accent"
            >
              <ArrowUpDown className="h-4 w-4" />
            </motion.button>
          </div>
        </header>
        <div className="mt-3 flex-1 overflow-y-auto px-4 pb-3">{body}</div>
        <footer className="border-t border-border px-5 py-2.5">
          <DataInfo />
        </footer>
      </aside>
    </div>
  );
}
