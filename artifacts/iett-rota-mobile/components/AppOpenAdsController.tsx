import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';

export type NativeAppOpenAdsProps = {
  appReady: boolean;
  startupWindowOpen: boolean;
  onStartupDecision: () => void;
};

export function AppOpenAdsController({
  appReady,
  onStartupDecision,
}: {
  appReady: boolean;
  onStartupDecision: () => void;
}) {
  const [NativeAdsManager, setNativeAdsManager] = useState<ComponentType<NativeAppOpenAdsProps> | null>(null);
  const [startupWindowOpen, setStartupWindowOpen] = useState(true);
  const startupDecisionMade = useRef(false);

  const completeStartup = useCallback(() => {
    if (startupDecisionMade.current) return;
    startupDecisionMade.current = true;
    setStartupWindowOpen(false);
    onStartupDecision();
  }, [onStartupDecision]);

  useEffect(() => {
    if (Platform.OS !== 'ios' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
      completeStartup();
      return;
    }

    try {
      const nativeModule = require('./NativeAppOpenAds') as {
        NativeAppOpenAds: ComponentType<NativeAppOpenAdsProps>;
      };
      setNativeAdsManager(() => nativeModule.NativeAppOpenAds);
    } catch (error) {
      console.error('AdMob açılış reklamı modülü yüklenemedi.', error);
      completeStartup();
    }
  }, [completeStartup]);

  useEffect(() => {
    if (!appReady || startupDecisionMade.current) return;
    const timeout = setTimeout(completeStartup, 2500);
    return () => clearTimeout(timeout);
  }, [appReady, completeStartup]);

  if (!NativeAdsManager) return null;

  return (
    <NativeAdsManager
      appReady={appReady}
      startupWindowOpen={startupWindowOpen}
      onStartupDecision={completeStartup}
    />
  );
}
