import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

type PrivacyOptionsHandler = () => Promise<void>;

type AdsPrivacyContextValue = {
  privacyOptionsRequired: boolean;
  setPrivacyOptionsRequired: (required: boolean) => void;
  registerPrivacyOptionsHandler: (handler: PrivacyOptionsHandler | null) => void;
  openPrivacyOptions: () => Promise<void>;
};

const AdsPrivacyContext = createContext<AdsPrivacyContextValue | null>(null);

export function AdsPrivacyProvider({ children }: PropsWithChildren) {
  const [privacyOptionsRequired, setPrivacyOptionsRequired] = useState(false);
  const [privacyOptionsHandler, setPrivacyOptionsHandler] = useState<PrivacyOptionsHandler | null>(null);

  const registerPrivacyOptionsHandler = useCallback((handler: PrivacyOptionsHandler | null) => {
    setPrivacyOptionsHandler(() => handler);
  }, []);

  const openPrivacyOptions = useCallback(async () => {
    if (!privacyOptionsHandler) {
      throw new Error('AdMob gizlilik tercihleri henüz hazır değil.');
    }
    await privacyOptionsHandler();
  }, [privacyOptionsHandler]);

  const value = useMemo(
    () => ({
      privacyOptionsRequired,
      setPrivacyOptionsRequired,
      registerPrivacyOptionsHandler,
      openPrivacyOptions,
    }),
    [
      privacyOptionsRequired,
      setPrivacyOptionsRequired,
      registerPrivacyOptionsHandler,
      openPrivacyOptions,
    ],
  );

  return <AdsPrivacyContext.Provider value={value}>{children}</AdsPrivacyContext.Provider>;
}

export function useAdsPrivacy() {
  const value = useContext(AdsPrivacyContext);
  if (!value) {
    throw new Error('useAdsPrivacy, AdsPrivacyProvider içinde kullanılmalıdır.');
  }
  return value;
}
