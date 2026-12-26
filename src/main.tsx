import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  let refreshing = false;
  const hadController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        const triggerSkipWaiting = (worker: ServiceWorker | null) => {
          if (worker) {
            worker.postMessage({ type: 'SKIP_WAITING' });
          }
        };

        if (registration.waiting) {
          triggerSkipWaiting(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              triggerSkipWaiting(newWorker);
            }
          });
        });

        const checkForUpdate = () => {
          registration.update().catch(() => undefined);
        };

        checkForUpdate();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            checkForUpdate();
          }
        });
        window.setInterval(checkForUpdate, 5 * 60 * 1000);
      })
      .catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(<App />);
