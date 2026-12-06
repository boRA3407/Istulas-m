import { createRoot } from 'react-dom/client';
import { setBaseUrl } from '@workspace/api-client-react';

import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';
import { initializeMedianBridge } from '@/lib/median';

import './index.css';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
if (import.meta.env.PROD && !apiUrl) {
  throw new Error(
    'VITE_API_URL is required in production. Configure it to use the Railway API.',
  );
}
if (apiUrl) setBaseUrl(apiUrl);

initializeMedianBridge();

createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
