// Low Sun: game portals. On its own site the game needs none of this. A portal build (tools/build_portal.py) sets
// window.LOWSUN_PORTAL before the game starts; ?portal=<name> does the same for tests. Then:
// - crazygames / poki: their SDK is loaded and told when the game has loaded, when play starts and stops, and when a big
//   moment happens; ad breaks only come through their SDK, between runs, with the game paused and muted;
//   their rules forbid sending players to the game's own site: no address on clips, no "Get the app", and challenge links
//   are the portal's own sharing links.
// - itch / newgrounds: no SDK; links to the game's site are fine there.
// Every call is guarded: an SDK that fails to load leaves the game playable.

export const PORTAL = String(window.LOWSUN_PORTAL || new URLSearchParams(location.search).get('portal') || '').toLowerCase();
export const onPortal = !!PORTAL;
// may the game show or share its own address (the website, low-sun.berdal.dev)?
export const ownLinks = !onPortal || PORTAL === 'itch' || PORTAL === 'newgrounds';

const SDK_URL = { crazygames: 'https://sdk.crazygames.com/crazygames-sdk-v3.js', poki: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js' };
let sdk = null, ready = null, playing = false, adOn = false, lastHappy = 0;

const loadScript = (src) => new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });

// started at once (before the game builds its world), so the portal can measure the loading
export function startPortal() {
  if (ready) return ready;
  ready = (async () => {
    if (!SDK_URL[PORTAL]) return null;
    try {
      await loadScript(SDK_URL[PORTAL]);
      if (PORTAL === 'crazygames' && window.CrazyGames && window.CrazyGames.SDK) {
        await window.CrazyGames.SDK.init();
        sdk = window.CrazyGames.SDK;
        try { sdk.game.loadingStart(); } catch { /* nothing */ }
      } else if (PORTAL === 'poki' && window.PokiSDK) {
        await window.PokiSDK.init();
        sdk = window.PokiSDK;
      }
    } catch (e) { console.warn('portal SDK: ' + e); sdk = null; }
    return sdk;
  })();
  return ready;
}

// the game is ready to play (first frame drawn)
export async function portalLoaded() {
  await startPortal();
  try {
    if (PORTAL === 'crazygames' && sdk) sdk.game.loadingStop();
    if (PORTAL === 'poki' && sdk) sdk.gameLoadingFinished();
  } catch { /* nothing */ }
}

// play is going on (true) or stopped: menu, pause, results, countdown (false). Called every frame; only changes are sent.
export function portalPlaying(on) {
  if (!sdk || adOn || on === playing) return;
  playing = on;
  try {
    if (PORTAL === 'crazygames') on ? sdk.game.gameplayStart() : sdk.game.gameplayStop();
    if (PORTAL === 'poki') on ? sdk.gameplayStart() : sdk.gameplayStop();
  } catch { /* nothing */ }
}

// a big moment (a huge pile-up, a record): CrazyGames celebrates it; at most once a minute
export function portalHappy() {
  if (!sdk || PORTAL !== 'crazygames' || performance.now() - lastHappy < 60000) return;
  lastHappy = performance.now();
  try { sdk.game.happytime(); } catch { /* nothing */ }
}

// an ad break between runs. mute()/unmute(): the game's sound; resolves when play can go on (at once without a portal)
export const portalAdOn = () => adOn;      // the game stays paused and silent meanwhile
export async function portalBreak(mute, unmute) {
  if (!sdk || adOn) return;
  adOn = true;
  const wasPlaying = playing;
  portalPlaying(false);
  try {
    if (PORTAL === 'crazygames') {
      await new Promise((done) => {
        try { sdk.ad.requestAd('midgame', { adStarted: () => mute(), adFinished: () => done(), adError: () => done() }); } catch { done(); }
      });
    } else if (PORTAL === 'poki') {
      await sdk.commercialBreak(() => mute());
    }
  } catch { /* the game goes on */ }
  unmute();
  adOn = false;
  if (wasPlaying) portalPlaying(true);
}

// a sharing link on the portal itself, carrying the challenge (params: { vs, by }); null without one
export async function portalShareURL(params) {
  if (!sdk) return null;
  try {
    if (PORTAL === 'crazygames' && sdk.game.inviteLink) return await sdk.game.inviteLink(params);
    if (PORTAL === 'poki' && sdk.shareableURL) return await sdk.shareableURL(params);
  } catch { /* nothing */ }
  return null;
}

// a challenge parameter that came through the portal's sharing link
export function portalParam(name) {
  if (!sdk) return null;
  try {
    if (PORTAL === 'crazygames' && sdk.game.getInviteParam) return sdk.game.getInviteParam(name);
    if (PORTAL === 'poki' && sdk.getURLParam) return sdk.getURLParam(name);
  } catch { /* nothing */ }
  return null;
}

// the portal's own mute switch (CrazyGames asks games to follow it): fn(true) to mute, fn(false) to play sound again
export async function portalMuteWatch(fn) {
  await startPortal();
  if (!sdk || PORTAL !== 'crazygames') return;
  try {
    fn(!!sdk.game.settings.muteAudio);
    sdk.game.addSettingsChangeListener((s) => fn(!!(s && s.muteAudio)));
  } catch { /* nothing */ }
}

if (onPortal) startPortal();
