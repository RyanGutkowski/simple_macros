import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { store } from './store.ts';
import { startSync } from './sync.ts';
import './styles.css';

async function boot() {
  await store.open();
  startSync();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('service worker', e));
  }
}

boot().catch((e) => {
  document.getElementById('root')!.textContent = `Couldn't start: ${(e as Error).message}`;
});
