// Low Sun: the installable app. Registers the service worker (sw.js, offline play) and keeps the browser's install prompt
// (Chrome, Edge: Android and desktop) for the menu's "Install" button. Safari has none: on iPhone and iPad we explain
// the gesture (Share → Add to Home Screen), on Mac (File → Add to Dock).

import { onPortal } from './portal.js';

let installPrompt = null;
const listeners = [];
const notify = () => { for (const f of listeners) f(); };

export function startApp({ active = true } = {}) {
  if (!active || onPortal) return;      // PORTALS: no offline copy, no install of the portal's frame
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  // (locally, only with ?sw=1: a cache during development makes you doubt what you see)
  if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw: ' + e)));
  }
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; notify(); });
  addEventListener('appinstalled', () => { installPrompt = null; notify(); });
}

export const installee = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const safariMac = () => /Macintosh/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent) && navigator.maxTouchPoints <= 1;

// What the menu can offer: 'installee' (nothing), 'bouton' (the browser installs), 'ios', 'mac', or 'menu' (through the browser's menu)
export function appState() {
  if (installee() || onPortal) return 'installee';      // (PORTALS: the menu offers no install)
  if (installPrompt) return 'bouton';
  if (ios()) return 'ios';
  if (safariMac()) return 'mac';
  return 'menu';
}
export async function installer() {
  if (!installPrompt) return false;
  installPrompt.prompt();
  const r = await installPrompt.userChoice.catch(() => null);
  installPrompt = null; notify();
  return !!(r && r.outcome === 'accepted');
}
export const onAppChange = (f) => listeners.push(f);
