import React, { useCallback, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AdsPrivacyProvider } from '@/components/AdsPrivacyContext';
import { AppOpenAdsController } from '@/components/AppOpenAdsController';
import {
  BricolageGrotesque_400Regular,
  BricolageGrotesque_500Medium,
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
  BricolageGrotesque_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/bricolage-grotesque';
import { JetBrainsMono_400Regular, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Asset } from 'expo-asset';
import { setBaseUrl } from '@workspace/api-client-react';

setBaseUrl(`https://${process.env.EXPO_PUBLIC_DOMAIN}`);

const TRANSIT_IMAGE_ASSETS = [
  require('../assets/images/metro-istanbul-mark.png'),
  require('../assets/images/metrobus-mark.png'),
  require('../assets/images/tram-t1-mark.png'),
  require('../assets/images/tram-t4-mark.png'),
  require('../assets/images/tram-t5-mark.png'),
];

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }} />
  );
}

export default function RootLayout() {
  const [transitAssetsLoaded, setTransitAssetsLoaded] = useState(false);
  const [adStartupResolved, setAdStartupResolved] = useState(
    Platform.OS !== 'ios' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient,
  );
  const [fontsLoaded, fontError] = useFonts({
    BricolageGrotesque_400Regular,
    BricolageGrotesque_500Medium,
    BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold,
    BricolageGrotesque_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_700Bold,
  });

  useEffect(() => {
    let active = true;
    void Asset.loadAsync(TRANSIT_IMAGE_ASSETS)
      .catch(() => undefined)
      .finally(() => {
        if (active) setTransitAssetsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const appAssetsReady = Boolean((fontsLoaded || fontError) && transitAssetsLoaded);
  const resolveAdStartup = useCallback(() => setAdStartupResolved(true), []);

  useEffect(() => {
    if (appAssetsReady && adStartupResolved) {
      SplashScreen.hideAsync();
    }
  }, [appAssetsReady, adStartupResolved]);

  return (
    <AdsPrivacyProvider>
      <AppOpenAdsController appReady={appAssetsReady} onStartupDecision={resolveAdStartup} />
      {appAssetsReady && adStartupResolved ? (
        <SafeAreaProvider>
          <ErrorBoundary>
            <QueryClientProvider client={queryClient}>
              <GestureHandlerRootView style={{ flex: 1 }}>
                <KeyboardProvider>
                  <RootLayoutNav />
                </KeyboardProvider>
              </GestureHandlerRootView>
            </QueryClientProvider>
          </ErrorBoundary>
        </SafeAreaProvider>
      ) : null}
    </AdsPrivacyProvider>
  );
}
