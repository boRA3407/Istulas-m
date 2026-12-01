export type PushSubscriptionRegisteredHandler = () => void;

/**
 * Web preview fallback. OneSignal push requires a native iOS or Android build.
 */
export class OneSignalService {
  initialize(_onRegistered: PushSubscriptionRegisteredHandler): () => void {
    return () => undefined;
  }

  requestPushPermission(): Promise<boolean> {
    return Promise.resolve(false);
  }

  login(_externalId: string): void {}

  logout(): void {}

  addEmail(_email: string): void {}

  removeEmail(_email: string): void {}

  addSms(_phoneNumber: string): void {}

  removeSms(_phoneNumber: string): void {}

  addTag(_key: string, _value: string): void {}

  addTags(_tags: Record<string, string>): void {}

  removeTag(_key: string): void {}

  removeTags(_keys: string[]): void {}
}
