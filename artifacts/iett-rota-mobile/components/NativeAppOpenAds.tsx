import { useEffect } from 'react';
import type { NativeAppOpenAdsProps } from './AppOpenAdsController';

// Non-iOS fallback. Metro selects the iOS-specific implementation in native iOS builds.
export function NativeAppOpenAds({ onStartupDecision }: NativeAppOpenAdsProps) {
  useEffect(() => {
    onStartupDecision();
  }, [onStartupDecision]);

  return null;
}
