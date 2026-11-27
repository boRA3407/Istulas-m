import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
} from 'expo-tracking-transparency';
import {
  AdsConsent,
  AdsConsentPrivacyOptionsRequirementStatus,
  MobileAds,
  TestIds,
  useAppOpenAdManager,
  type AdsConsentInfo,
} from 'react-native-google-mobile-ads';
import { useAdsPrivacy } from './AdsPrivacyContext';
import type { NativeAppOpenAdsProps } from './AppOpenAdsController';

const APP_OPEN_AD_UNIT_ID = 'ca-app-pub-6078064983500043/7177172387';
const APP_OPEN_COUNT_KEY = 'istanbul-ulasim.app-open-count.v1';
const AD_FREE_STARTUPS = 2;

function nextLaunchCount(savedValue: string | null) {
  const previousCount = Number.parseInt(savedValue ?? '0', 10);
  return Number.isSafeInteger(previousCount) && previousCount >= 0 ? previousCount + 1 : 1;
}

export function NativeAppOpenAds({
  appReady,
  startupWindowOpen,
  onStartupDecision,
}: NativeAppOpenAdsProps) {
  const [adUnitId, setAdUnitId] = useState<string | null>(null);
  const eligibleForAds = useRef(false);
  const coldStartHandled = useRef(false);
  const { setPrivacyOptionsRequired, registerPrivacyOptionsHandler } = useAdsPrivacy();

  const adManager = useAppOpenAdManager({ adUnitId });

  const updatePrivacyOptions = useCallback((info: AdsConsentInfo) => {
    setPrivacyOptionsRequired(
      info.privacyOptionsRequirementStatus === AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
    );
  }, [setPrivacyOptionsRequired]);

  const enableAdsIfAllowed = useCallback(async (info: AdsConsentInfo) => {
    updatePrivacyOptions(info);
    const canLoad = info.canRequestAds && eligibleForAds.current;
    if (!canLoad) {
      setAdUnitId(null);
      return;
    }

    await MobileAds().initialize();
    setAdUnitId(__DEV__ ? TestIds.APP_OPEN : APP_OPEN_AD_UNIT_ID);
  }, [updatePrivacyOptions]);

  const showPrivacyOptions = useCallback(async () => {
    const updatedInfo = await AdsConsent.showPrivacyOptionsForm();
    await enableAdsIfAllowed(updatedInfo);
  }, [enableAdsIfAllowed]);

  useEffect(() => {
    registerPrivacyOptionsHandler(showPrivacyOptions);
    return () => registerPrivacyOptionsHandler(null);
  }, [registerPrivacyOptionsHandler, showPrivacyOptions]);

  useEffect(() => {
    if (!appReady) return;
    let cancelled = false;

    void (async () => {
      let launchCount = 1;
      try {
        launchCount = nextLaunchCount(await AsyncStorage.getItem(APP_OPEN_COUNT_KEY));
        await AsyncStorage.setItem(APP_OPEN_COUNT_KEY, String(launchCount));
      } catch (error) {
        console.warn('AdMob açılış sayacı kaydedilemedi; ilk açılışta reklam gösterilmeyecek.', error);
      }
      eligibleForAds.current = launchCount > AD_FREE_STARTUPS;

      try {
        const trackingPermission = await getTrackingPermissionsAsync();
        if (trackingPermission.status === 'undetermined') {
          await requestTrackingPermissionsAsync();
        }
        if (cancelled) return;

        const consentInfo = await AdsConsent.gatherConsent();
        if (cancelled) return;

        updatePrivacyOptions(consentInfo);
        if (!consentInfo.canRequestAds || !eligibleForAds.current) {
          setAdUnitId(null);
          onStartupDecision();
          return;
        }

        await MobileAds().initialize();
        if (cancelled) return;
        setAdUnitId(__DEV__ ? TestIds.APP_OPEN : APP_OPEN_AD_UNIT_ID);
      } catch (error) {
        console.warn('AdMob başlatılamadı; reklam gösterilmeden uygulama açılacak.', error);
        if (!cancelled) {
          setAdUnitId(null);
          onStartupDecision();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [appReady, onStartupDecision, updatePrivacyOptions]);

  useEffect(() => {
    if (!appReady || !startupWindowOpen || coldStartHandled.current) return;

    if (adManager.status === 'loaded') {
      coldStartHandled.current = true;
      adManager.showAdIfAvailable();
      onStartupDecision();
      return;
    }

    if (adManager.status === 'no-fill' || adManager.status === 'error') {
      coldStartHandled.current = true;
      onStartupDecision();
    }
  }, [
    adManager.status,
    adManager.showAdIfAvailable,
    appReady,
    onStartupDecision,
    startupWindowOpen,
  ]);

  return null;
}
