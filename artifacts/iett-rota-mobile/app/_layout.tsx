import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Alert, Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AdsPrivacyProvider } from '@/components/AdsPrivacyContext';
import { AppOpenAdsController } from '@/components/AppOpenAdsController';
import { OneSignalService } from '@/services/OneSignalService';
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
const oneSignalService = new OneSignalService();

function RootLayoutNav() {
  return (
    <Stack screenOptions={{ headerShown: false }} />
  );
}

export default function RootLayout() {
  const [transitAssetsLoaded, setTransitAssetsLoaded] = useState(false);
  const [oneSignalReady, setOneSignalReady] = useState(Platform.OS === 'web');
  const [adStartupResolved, setAdStartupResolved] = useState(
    Platform.OS !== 'ios' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient,
  );
  const oneSignalDialogShown = useRef(false);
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

  useEffect(() => {
    let cleanup: () => void = () => undefined;
    try {
      cleanup = oneSignalService.initialize(() => {
        if (oneSignalDialogShown.current) return;
        oneSignalDialogShown.current = true;
        Alert.alert(
          'Your OneSignal SDK integration is complete!',
          'You can now send Push Notifications & In-App Messages through OneSignal. Tap below to enable push notifications.',
          [
            {
              text: 'Got it',
              onPress: () => {
                void oneSignalService.requestPushPermission().catch((error) => {
                  console.warn('OneSignal bildirim izni istenemedi.', error);
                });
              },
            },
          ],
          { cancelable: false },
        );
      });
    } catch (error) {
      console.warn('OneSignal başlatılamadı; uygulama bildirimsiz devam edecek.', error);
    } finally {
      setOneSignalReady(true);
    }
    return cleanup;
  }, []);

  const appAssetsReady = Boolean((fontsLoaded || fontError) && transitAssetsLoaded);
  const resolveAdStartup = useCallback(() => setAdStartupResolved(true), []);

  useEffect(() => {
    if (appAssetsReady && adStartupResolved && oneSignalReady) {
      SplashScreen.hideAsync();
    }
  }, [appAssetsReady, adStartupResolved, oneSignalReady]);

  return (
    <AdsPrivacyProvider>
      <AppOpenAdsController appReady={appAssetsReady} onStartupDecision={resolveAdStartup} />
      {appAssetsReady && adStartupResolved && oneSignalReady ? (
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
