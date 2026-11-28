import { useEffect, useState } from 'react';
import type { Journey } from '@workspace/api-client-react';
import { ArrowRight, ChevronDown, ChevronUp, Footprints, MapPin, Route as RouteIcon } from 'lucide-react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { MODE_INFO } from '@/lib/mode';

function arrivalLabel(minutes: number) {
  if (minutes <= 0) return 'Şimdi yola çık';
  if (minutes < 60) return `${minutes} dk sonra yola çık`;
  return `${Math.floor(minutes / 60)} sa ${minutes % 60} dk sonra yola çık`;
}

function useCurrentTimeMs() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

export function vehicleCountdown(minutes: number, mode: string | null | undefined, startDateTime: string, nowMs: number) {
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
  return minutes <= 0 ? 'şimdi' : `${minutes} dk sonra`;
}

function distanceLabel(meters: number | null) {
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
  const nowMs = useCurrentTimeMs();
  const id = `journey-${index}`;
  const transitCount = journey.legs.filter((leg) => leg.type === 'transit').length;
  const firstVehicle = journey.legs.find((leg) => leg.type === 'transit');

  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04 }}
      onClick={onSelect}
      data-testid={`card-journey-${index}`}
      aria-expanded={selected}
      className={cn(
        'relative w-full overflow-hidden rounded-xl border px-3.5 py-3 text-left transition-colors',
        selected ? 'border-accent bg-card shadow-sm' : 'border-card-border bg-card/80 hover:bg-card',
      )}
    >
      {selected && <span className="absolute inset-y-0 left-0 w-1 bg-accent" />}
      <div className="flex items-center justify-between gap-3 pl-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="font-mono text-lg font-bold tabular-nums">{journey.departureTime}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="font-mono text-lg font-bold tabular-nums">{journey.arrivalTime}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="text-right">
            <div className="text-sm font-semibold">{journey.durationMinutes} dk</div>
            <div className="text-[10px] text-muted-foreground">toplam</div>
          </div>
          {selected ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
        </div>
      </div>
      {firstVehicle && (
        <div
          className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-red-700 dark:bg-red-950/30 dark:text-red-300"
          data-testid={`text-next-vehicle-${index}`}
        >
          <span className="min-w-0 truncate text-xs font-semibold">
            {firstVehicle.lineCode} · {MODE_INFO[firstVehicle.mode ?? 'bus'].label}
          </span>
          <span className="shrink-0 font-mono text-base font-extrabold tabular-nums">{firstVehicle.startTime}</span>
          <span className="shrink-0 text-sm font-bold">
            {vehicleCountdown(firstVehicle.minutesUntilStart, firstVehicle.mode, firstVehicle.startDateTime, nowMs)}
          </span>
        </div>
      )}
      <div className="mt-1 flex items-center gap-x-3 gap-y-1 pl-1 text-[11px] text-muted-foreground">
        <span data-testid={`text-transfers-${index}`}>{journey.transfers === 0 ? 'Aktarmasız' : `${journey.transfers} aktarma`}</span>
        <span>{transitCount} araç</span>
        <span>{distanceLabel(journey.walkMeters)} yürüme</span>
        <span className="ml-auto">
          {firstVehicle?.mode === 'metrobus' ? 'Metrobüs şimdi gelecek' : arrivalLabel(journey.minutesUntilDeparture)}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1 pl-1" data-testid={`chain-journey-${index}`}>
        {journey.legs.map((leg, legIndex) => {
          if (leg.type === 'walk') {
            return (
              <span key={`${id}-walk-${legIndex}`} className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-1 text-[10px] text-muted-foreground">
                <Footprints className="h-3 w-3" /> {distanceLabel(leg.meters)}
              </span>
            );
          }
          const info = MODE_INFO[leg.mode ?? 'bus'];
          const Icon = info.icon;
          return (
            <span key={`${id}-line-${legIndex}`} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-semibold" style={{ color: info.color, backgroundColor: `${info.color}14` }}>
              <Icon className="h-3 w-3" /> {leg.lineCode}
            </span>
          );
        })}
      </div>

      {selected ? (
        <div className="mt-3 border-t border-border pt-3 text-sm leading-relaxed" data-testid={`details-journey-${index}`}>
          <div className="relative space-y-0.5">
            {journey.legs.map((leg, legIndex) => {
              if (leg.type === 'walk') {
                return (
                  <div key={`${id}-detail-${legIndex}`} className="relative flex gap-3 pb-3">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                      {legIndex === 0 || legIndex === journey.legs.length - 1 ? <MapPin className="h-4 w-4" /> : <Footprints className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">Yürü {distanceLabel(leg.meters)} · {leg.durationMinutes} dk</div>
                      <div className="text-[13px] text-muted-foreground">{leg.startTime}–{leg.endTime}</div>
                      <div className="text-[13px] text-muted-foreground">{leg.from.name} → {leg.to.name}</div>
                    </div>
                  </div>
                );
              }

              const info = MODE_INFO[leg.mode ?? 'bus'];
              const Icon = info.icon;
              const isTransfer = journey.legs.slice(0, legIndex).some((previous) => previous.type === 'transit');
              return (
                <div key={`${id}-detail-${legIndex}`} className="relative flex gap-3 pb-3">
                  <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: info.color }}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-red-700 dark:text-red-400">
                      <span className="text-[11px] font-bold uppercase tracking-wide">{isTransfer ? 'Aktarma aracı' : 'Gelecek araç'}</span>
                      <span className="font-mono text-xl font-extrabold tabular-nums">{leg.startTime}</span>
                      <span className="text-base font-bold">
                        {isTransfer
                          ? leg.mode === 'metrobus'
                            ? 'Şimdi gelecek'
                            : leg.waitMinutes > 0 ? `${leg.waitMinutes} dk sonra gelir` : 'yürüyüşten sonra hemen'
                          : vehicleCountdown(leg.minutesUntilStart, leg.mode, leg.startDateTime, nowMs)}
                      </span>
                    </div>
                    <div className="text-base font-semibold">
                      Bin: {leg.from.name}
                      {leg.from.direction && <span className="text-sm font-normal text-muted-foreground"> · {leg.from.direction} yönü</span>}
                    </div>
                    <div className="text-[14px] text-muted-foreground">
                      <span className="font-semibold" style={{ color: info.color }}>{leg.lineCode} · {info.label}</span>
                      {leg.headsign && <> · yön {leg.headsign}</>}
                    </div>
                    <div className="text-[13px] text-muted-foreground">
                      {leg.startTime}–{leg.endTime} · {leg.stopCount} durak · {leg.durationMinutes} dk
                      {leg.estimated && <span title="Tahmini saat"> · yaklaşık</span>}
                    </div>
                    <div className="mt-1 rounded-lg border border-t-[#310c0c] border-r-[#310c0c] border-b-[#310c0c] border-l-[#310c0c] bg-muted/50 px-2.5 py-2">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">İneceğiniz durak</div>
                      <div className="text-base font-bold text-foreground">{leg.to.name}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-1 border-t border-border pt-2 text-muted-foreground">
            <RouteIcon className="h-4 w-4" />
            Varış {journey.arrivalTime} · yaklaşık {journey.walkMeters} m yürüyüş
          </div>
        </div>
      ) : (
        <div className="mt-2 flex items-center gap-1 pl-1 text-xs font-medium text-primary">
          <span>Dokun: biniş, aktarma ve iniş ayrıntıları</span>
        </div>
      )}
    </motion.button>
  );
}
