import Constants, { ExecutionEnvironment } from 'expo-constants';
import type { PushSubscriptionRegisteredHandler } from './OneSignalService';

const ONESIGNAL_APP_ID = '8f086f90-8850-4c3b-8645-844a3bf45872';

type OneSignalModule = typeof import('react-native-onesignal');
type OneSignalClient = OneSignalModule['OneSignal'];
type PushSubscriptionObserver = Parameters<
  OneSignalClient['User']['pushSubscription']['addEventListener']
>[1];

class OneSignalService {
  private sdk: OneSignalModule | null = null;
  private initialized = false;
  private observer: PushSubscriptionObserver | null = null;
  private readonly registeredHandlers = new Set<PushSubscriptionRegisteredHandler>();
  private registeredSubscriptionId: string | null = null;
  private verificationDialogShown = false;

  initialize(onRegistered: PushSubscriptionRegisteredHandler): () => void {
    const sdk = this.loadSdk();
    if (!sdk) return () => undefined;

    this.registeredHandlers.add(onRegistered);
    if (!this.initialized) {
      sdk.OneSignal.Debug.setLogLevel(
        __DEV__ ? sdk.LogLevel.Verbose : sdk.LogLevel.None,
      );
      sdk.OneSignal.initialize(ONESIGNAL_APP_ID);
      this.initialized = true;
    }

    this.attachPushSubscriptionObserver(sdk.OneSignal);
    if (this.registeredSubscriptionId) this.notifyRegisteredHandlers();

    return () => {
      this.registeredHandlers.delete(onRegistered);
      if (this.registeredHandlers.size === 0) {
        this.detachPushSubscriptionObserver(sdk.OneSignal);
      }
    };
  }

  requestPushPermission(): Promise<boolean> {
    const sdk = this.loadSdk();
    if (!sdk || !this.initialized) return Promise.resolve(false);
    return sdk.OneSignal.Notifications.requestPermission(true);
  }

  login(externalId: string): void {
    this.loadSdk()?.OneSignal.login(externalId);
  }

  logout(): void {
    this.loadSdk()?.OneSignal.logout();
  }

  addEmail(email: string): void {
    this.loadSdk()?.OneSignal.User.addEmail(email);
  }

  removeEmail(email: string): void {
    this.loadSdk()?.OneSignal.User.removeEmail(email);
  }

  addSms(phoneNumber: string): void {
    this.loadSdk()?.OneSignal.User.addSms(phoneNumber);
  }

  removeSms(phoneNumber: string): void {
    this.loadSdk()?.OneSignal.User.removeSms(phoneNumber);
  }

  addTag(key: string, value: string): void {
    this.loadSdk()?.OneSignal.User.addTag(key, value);
  }

  addTags(tags: Record<string, string>): void {
    this.loadSdk()?.OneSignal.User.addTags(tags);
  }

  removeTag(key: string): void {
    this.loadSdk()?.OneSignal.User.removeTag(key);
  }

  removeTags(keys: string[]): void {
    this.loadSdk()?.OneSignal.User.removeTags(keys);
  }

  private loadSdk(): OneSignalModule | null {
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
      return null;
    }
    if (!this.sdk) {
      this.sdk = require('react-native-onesignal') as OneSignalModule;
    }
    return this.sdk;
  }

  private attachPushSubscriptionObserver(oneSignal: OneSignalClient): void {
    if (this.observer) return;
    this.observer = (subscription) => {
      this.handleSubscriptionId(subscription.current.id);
    };
    oneSignal.User.pushSubscription.addEventListener('change', this.observer);
    void oneSignal.User.pushSubscription
      .getIdAsync()
      .then((id) => this.handleSubscriptionId(id))
      .catch((error) => {
        console.warn('OneSignal abonelik kimliği alınamadı.', error);
      });
  }

  private detachPushSubscriptionObserver(oneSignal: OneSignalClient): void {
    if (!this.observer) return;
    oneSignal.User.pushSubscription.removeEventListener('change', this.observer);
    this.observer = null;
  }

  private handleSubscriptionId(id: string | null | undefined): void {
    if (!id || id.startsWith('local-')) return;
    this.registeredSubscriptionId = id;
    this.notifyRegisteredHandlers();
  }

  private notifyRegisteredHandlers(): void {
    if (!this.registeredSubscriptionId || this.verificationDialogShown) return;
    if (this.registeredHandlers.size === 0) return;
    this.verificationDialogShown = true;
    this.registeredHandlers.forEach((handler) => handler());
  }
}

export { OneSignalService };
