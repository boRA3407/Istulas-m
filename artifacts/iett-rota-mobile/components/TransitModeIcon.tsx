import { Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Mode } from '@workspace/api-client-react';
import { MODE_INFO } from '@/constants/modes';

const metroMark = require('../assets/images/metro-istanbul-mark.png');
const metroM3Mark = require('../assets/images/metro-m3-mark.png');
const metrobusMark = require('../assets/images/metrobus-mark.png');
const tramT1Mark = require('../assets/images/tram-t1-mark.png');
const tramT4Mark = require('../assets/images/tram-t4-mark.png');
const tramT5Mark = require('../assets/images/tram-t5-mark.png');

export function hasTramLogo(lineCode?: string | null) {
  return lineCode === 'T1' || lineCode === 'T4' || lineCode === 'T5';
}

export function TransitModeIcon({
  mode,
  lineCode,
  size,
  color,
}: {
  mode: Mode;
  lineCode?: string | null;
  size: number;
  color: string;
}) {
  if (mode === 'metro' && lineCode === 'M3') {
    return (
      <Image
        source={metroM3Mark}
        accessible={false}
        resizeMode="contain"
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }

  if (mode === 'metro') {
    return (
      <Image
        source={metroMark}
        accessible={false}
        resizeMode="contain"
        style={{ width: size * 0.8, height: size, borderRadius: 3 }}
      />
    );
  }

  if (mode === 'tram' && hasTramLogo(lineCode)) {
    const source = lineCode === 'T1' ? tramT1Mark : lineCode === 'T4' ? tramT4Mark : tramT5Mark;
    return <Image source={source} accessible={false} resizeMode="contain" style={{ width: size, height: size }} />;
  }

  if (mode === 'metrobus') {
    return (
      <Image
        source={metrobusMark}
        accessible={false}
        resizeMode="contain"
        style={{ width: size * 1.2, height: size, borderRadius: 3 }}
      />
    );
  }

  return <Ionicons name={MODE_INFO[mode].icon} size={size} color={color} />;
}
