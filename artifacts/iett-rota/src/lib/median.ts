import Median from 'median-js-bridge';

export type MedianPlatform = Awaited<ReturnType<typeof Median.getPlatform>>;

/** Median documents a `median` user-agent token for its native WebView. */
export function isMedianApp(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    navigator.userAgent.toLowerCase().includes('median')
  );
}

/** Initialize the Median bridge and expose runtime status to the web app. */
export function initializeMedianBridge(): void {
  if (typeof document === 'undefined') return;

  const runningInMedian = isMedianApp();
  document.documentElement.dataset.medianApp = String(runningInMedian);
  document.documentElement.dataset.medianPlatform = runningInMedian
    ? 'pending'
    : 'web';

  if (!runningInMedian) {
    console.info('[Median] isMedianApp=false');
    return;
  }

  Median.onReady(() => {
    void Median.getPlatform().then(
      (platform) => {
        document.documentElement.dataset.medianPlatform = platform;
        console.info(`[Median] isMedianApp=true (${platform})`);
      },
      (error: unknown) => {
        console.warn('[Median] Could not detect the native platform.', error);
      },
    );
  });
}

export { Median };
