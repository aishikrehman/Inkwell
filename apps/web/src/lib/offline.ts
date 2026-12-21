import { ref } from 'vue';
import { startDraftSync } from './clouddrafts';

export const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
export const updateReady = ref(false);
export const offlineReady = ref(false);

let waiting: ServiceWorker | null = null;
let started = false;

function addManifest() {
  if (document.querySelector('link[rel="manifest"]')) return;
  const link = document.createElement('link');
  link.rel = 'manifest';
  link.href = '/api/reader/manifest';
  document.head.appendChild(link);
}

function watchWorker(reg: ServiceWorkerRegistration) {
  offlineReady.value = !!reg.active;
  const found = (w: ServiceWorker | null) => {
    if (!w) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) {
        waiting = w;
        updateReady.value = true;
      }
      if (w.state === 'activated') offlineReady.value = true;
    });
  };
  if (reg.waiting && navigator.serviceWorker.controller) {
    waiting = reg.waiting;
    updateReady.value = true;
  }
  found(reg.installing);
  reg.addEventListener('updatefound', () => found(reg.installing));
}

export function applyUpdate(): void {
  if (!waiting) {
    location.reload();
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage('skipWaiting');
}

export function initOffline(opts: { worker?: boolean } = {}): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const set = () => { online.value = navigator.onLine; };
  window.addEventListener('online', set);
  window.addEventListener('offline', set);
  addManifest();
  const worker = opts.worker ?? import.meta.env.PROD;
  if (worker && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
      watchWorker(reg);
      setInterval(() => { void reg.update().catch(() => undefined); }, 3_600_000);
    }).catch(() => undefined);
  }
  startDraftSync();
}
