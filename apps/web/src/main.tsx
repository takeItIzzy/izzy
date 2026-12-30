import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/globals.css';
import { getDesktopBridge } from './api/desktopBridge';
import { App } from './App';

if (
  !getDesktopBridge() &&
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.isSecureContext
) {
  const registerSw = () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  };
  if (document.readyState === 'complete') {
    registerSw();
  } else {
    window.addEventListener('load', registerSw, { once: true });
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
