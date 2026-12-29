import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './index.css';
import App from './App';

// Register offline-first PWA service worker (auto-updates silently when new build is deployed)
registerSW({ immediate: true });

// Request persistent local storage so iOS Safari / desktop browsers retain IndexedDB songs & recordings
if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
