import type { PlanOption } from '@workspace/api-client-react';
import { motion } from 'framer-motion';
import { Footprints, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fmtM } from './route-map';
import { MODE_INFO } from '@/lib/mode';

function until(m: number) {
  if (m <= 0) return 'şimdi';
  if (m < 60) return `${m} dk`;
  return `${Math.floor(m / 60)} sa ${m % 60} dk`;
}

export function OptionCard({
  option,
  index,
  selected,
  onSelect,
}: {
  option: PlanOption;
  index: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const first = option.departures[0];
  const id = `${option.lineCode}-${index}`;
  const info = MODE_INFO[option.mode];
  const ModeIcon = info.icon;
  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, type: 'spring', stiffness: 320, damping: 30 }}
      whileTap={{ scale: 0.985 }}
      onClick={onSelect}
      data-testid={`card-option-${id}`}
      className={cn(
        'relative w-full overflow-hidden rounded-2xl border p-4 text-left transition-colors',
        selected
          ? 'border-accent bg-card shadow-[0_14px_30px_-18px_hsl(10_82%_40%/.7)]'
          : 'border-card-border bg-card/70 hover:bg-card',
      )}
    >
      {selected && <motion.span layoutId="sel-bar" className="absolute inset-y-0 left-0 w-1.5 bg-accent" />}
      <div className="flex items-start gap-3">
        <span
          data-testid={`text-line-${id}`}
          className={cn(
            'shrink-0 rounded-lg px-2.5 py-1 font-mono text-sm font-bold transition-colors',
            selected ? 'bg-accent text-accent-foreground' : 'bg-primary text-primary-foreground',
          )}
        >
          {option.lineCode}
        </span>
        <div className="min-w-0 flex-1">
          <div
            className="mb-0.5 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: info.color }}
            data-testid={`text-mode-${id}`}
          >
            <ModeIcon className="h-3 w-3" /> {info.label}
          </div>
          <div className="truncate text-sm font-semibold leading-tight">{option.headsign ?? option.routeName}</div>
          <div className="truncate text-[11px] text-muted-foreground">{option.routeName}</div>
        </div>
        {first && (
          <div className="text-right">
            <div className="font-mono text-xl font-bold leading-none tabular-nums" data-testid={`text-until-${id}`}>
              {until(first.minutesUntil)}
            </div>
            <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">sonra kalkar</div>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">Bin </span>
          <span className="font-semibold">{option.boardStop.name}</span>
        </span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="min-w-0 flex-1 truncate text-right">
          <span className="text-muted-foreground">İn </span>
          <span className="font-semibold">{option.alightStop.name}</span>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="font-mono">{option.stopCount} durak</span>
        {first && <span className="font-mono">{first.durationMinutes} dk yolculuk</span>}
        {(option.boardStop.distanceMeters ?? 0) > 0 && (
          <span className="inline-flex items-center gap-1"><Footprints className="h-3 w-3" />{fmtM(option.boardStop.distanceMeters)} binişe</span>
        )}
        {(option.alightStop.distanceMeters ?? 0) > 0 && (
          <span className="inline-flex items-center gap-1"><Footprints className="h-3 w-3" />{fmtM(option.alightStop.distanceMeters)} inişten</span>
        )}
      </div>

      {option.departures.length > 0 ? (
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {option.departures.map((d, i) => (
            <div
              key={d.tripId + i}
              data-testid={`text-departure-${id}-${i}`}
              className={cn('rounded-lg px-2 py-1.5', i === 0 && selected ? 'bg-accent/10' : 'bg-muted/70')}
            >
              <div className="flex items-baseline gap-0.5 font-mono text-sm font-bold tabular-nums">
                {d.estimated && <span className="text-muted-foreground" title="tahmini">~</span>}
                {d.time}
              </div>
              <div className="font-mono text-[10px] text-muted-foreground">
                {until(d.minutesUntil)} · var. {d.arrivalTime}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 rounded-lg bg-muted/70 px-2 py-1.5 text-xs text-muted-foreground">Yakın zamanda planlı sefer yok.</div>
      )}
    </motion.button>
  );
}
