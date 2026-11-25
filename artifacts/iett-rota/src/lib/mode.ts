import { Bus, BusFront, CableCar, Ship, TrainFront, TrainTrack, TramFront, type LucideIcon } from 'lucide-react';
import type { Mode, Stop } from '@workspace/api-client-react';

export const MODE_INFO: Record<Mode, { label: string; icon: LucideIcon; color: string }> = {
  bus: { label: 'Otobüs', icon: Bus, color: 'hsl(10 82% 52%)' },
  metrobus: { label: 'Metrobüs', icon: BusFront, color: 'hsl(32 92% 44%)' },
  metro: { label: 'Metro', icon: TrainFront, color: 'hsl(215 80% 46%)' },
  tram: { label: 'Tramvay', icon: TramFront, color: 'hsl(150 55% 32%)' },
  funicular: { label: 'Füniküler', icon: TrainTrack, color: 'hsl(280 50% 46%)' },
  cablecar: { label: 'Teleferik', icon: CableCar, color: 'hsl(330 62% 46%)' },
  ferry: { label: 'Vapur', icon: Ship, color: 'hsl(190 85% 34%)' },
  marmaray: { label: 'Marmaray', icon: TrainFront, color: 'hsl(350 70% 42%)' },
};

/** Durak listesinde ve seçili durak satırında gösterilen kısa açıklama. */
export function stopSubtitle(stop: Pick<Stop, 'mode' | 'direction'>): string {
  const label = MODE_INFO[stop.mode].label;
  if (stop.mode === 'bus') return stop.direction ? `yön ${stop.direction}` : 'yön bilgisi yok';
  if (stop.mode === 'ferry') return 'Vapur iskelesi';
  return stop.direction ? `${label} · ${stop.direction}` : label;
}

/** Yalnızca İETT'nin sayısal durak kodları kullanıcıya `#kod` olarak gösterilir. */
export const showStopCode = (code: string) => /^\d+$/.test(code);
