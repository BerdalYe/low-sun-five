// Low Sun : l'application installable. Enregistre le service worker (sw.js, jeu hors ligne) et garde la proposition d'installation du
// navigateur (Chrome, Edge : Android et ordinateur) pour le bouton « Install » du menu. Safari n'en fait pas : sur iPhone et iPad on explique
// le geste (Partager → Sur l'écran d'accueil), sur Mac (Fichier → Ajouter au Dock).

let invite = null;
const ecoute = [];
const prevenir = () => { for (const f of ecoute) f(); };

export function demarrerAppli({ actif = true } = {}) {
  if (!actif) return;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  // (en local, seulement avec ?sw=1 : un cache pendant le développement fait douter de ce qu'on voit)
  if ('serviceWorker' in navigator && (!local || new URLSearchParams(location.search).has('sw'))) {
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('sw : ' + e)));
  }
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); invite = e; prevenir(); });
  addEventListener('appinstalled', () => { invite = null; prevenir(); });
}

export const installee = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const safariMac = () => /Macintosh/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent) && navigator.maxTouchPoints <= 1;

// Ce que le menu peut proposer : 'installee' (rien), 'bouton' (le navigateur installe), 'ios', 'mac', ou 'menu' (par le menu du navigateur)
export function etatAppli() {
  if (installee()) return 'installee';
  if (invite) return 'bouton';
  if (ios()) return 'ios';
  if (safariMac()) return 'mac';
  return 'menu';
}
export async function installer() {
  if (!invite) return false;
  invite.prompt();
  const r = await invite.userChoice.catch(() => null);
  invite = null; prevenir();
  return !!(r && r.outcome === 'accepted');
}
export const surAppli = (f) => ecoute.push(f);
