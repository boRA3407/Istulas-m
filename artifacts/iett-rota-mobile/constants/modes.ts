import type { Mode } from '@workspace/api-client-react';
import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';

type IconName = ComponentProps<typeof Ionicons>['name'];

export const MODE_INFO: Record<Mode, { label: string; color: string; icon: IconName }> = {
  bus: { label: 'Otobüs', color: '#e94220', icon: 'bus-outline' },
  metrobus: { label: 'Metrobüs', color: '#d77709', icon: 'bus-outline' },
  metro: { label: 'Metro', color: '#1766d3', icon: 'train-outline' },
  tram: { label: 'Tramvay', color: '#257e52', icon: 'train-outline' },
  funicular: { label: 'Füniküler', color: '#893bb0', icon: 'train-outline' },
  cablecar: { label: 'Teleferik', color: '#be2d75', icon: 'train-outline' },
  ferry: { label: 'Vapur', color: '#0d88a0', icon: 'boat-outline' },
  marmaray: { label: 'Marmaray', color: '#b51f32', icon: 'train-outline' },
};
