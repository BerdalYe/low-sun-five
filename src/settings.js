// Low Sun : tous les réglages du joueur (graphismes, son, commandes, accessibilité), leurs préréglages et leur sauvegarde locale.
// Les paramètres d'URL de mise au point gardent la main sur la sauvegarde.

const CLE = 'lowsun.reglages.v2', ANCIENNE = 'lowsun.gfx.v1';

// Ce que les préréglages graphiques règlent : ce qui coûte. Le « rendu » (halo, flou, grain…) est un goût, ils n'y touchent pas.
// post : les passes d'après-rendu (halo, rayons, flou de vitesse) ; coupées en « minimum », pour un ordinateur qui dessine sans carte graphique
export const PERF = ['scale', 'maxRes', 'refl', 'cars', 'shadows', 'shadowDist', 'peds', 'aa', 'dof', 'post'];
export const PRESETS = {
  minimum: { scale: 0.5, maxRes: 640,  refl: 0, cars: 2,  shadows: false, shadowDist: 40, peds: false, aa: false, dof: false, post: false },      // 320 × 180 agrandi
  lowest: { scale: 0.5,  maxRes: 1280, refl: 0, cars: 4,  shadows: false, shadowDist: 40, peds: false, aa: false, dof: false, post: true },
  low:    { scale: 0.6,  maxRes: 1920, refl: 0, cars: 8,  shadows: false, shadowDist: 40, peds: false, aa: true, dof: false, post: true },
  medium: { scale: 0,    maxRes: 1920, refl: 1, cars: 14, shadows: true,  shadowDist: 70, peds: true,  aa: true, dof: true, post: true },
  high:   { scale: 0,    maxRes: 1920, refl: 3, cars: 18, shadows: true,  shadowDist: 170, peds: true,  aa: true, dof: true, post: true },
  ultra:  { scale: 1,    maxRes: 2560, refl: 4, cars: 26, shadows: true,  shadowDist: 400, peds: true,  aa: true, dof: true, post: true },
  extreme: { scale: 1.5, maxRes: 3840, refl: 5, cars: 40, shadows: true,  shadowDist: 600, peds: true,  aa: true, dof: true, post: true },      // rendu au-dessus de la résolution de l'écran
};
// Reflets : taille du cube, faces redessinées par image (moitié = 3 sur 6), palmiers dans le reflet.
export const REFL = [
  null,
  { size: 128, half: true,  palms: false },
  { size: 256, half: true,  palms: true },
  { size: 256, half: false, palms: true },
  { size: 512, half: false, palms: true },
  { size: 1024, half: false, palms: true },
];
const LOOK = { fpsMax: 0, bloom: 1, rays: 1, blur: 1, sharpen: 1, grain: 1, chroma: true, vignette: true, fov: 1, fps: false, heure: 'doree', cycle: false, meteo: 'clair', meteoDyn: false };      // meteo : clair, nuageux, couvert, pluie, brouillard, orage      // heure : aube, matin, midi, apres, doree, crepuscule, nuit ; cycle : le temps passe
const SON = { vol: 1, music: 1, sfx: 1, engine: 1, voice: 1, voiceOn: true, murphy: 'normal', subs: true, subSize: 1, station: 0 };      // murphy : quiet, some, normal, chatty
const COMMANDES = { steer: 1, tilt: 1, haptics: true, touchSteer: 'auto' };      // touchSteer : auto (inclinaison si le téléphone la donne), tilt, buttons, swipe
const CONFORT = { shake: 1, slowmo: true, crashCam: true, reduceMotion: false, hud: 1, contrast: false, speedo: true, autoFs: false };      // autoFs : plein écran au premier toucher
const REPLAYS = { record: true };

export class Settings {
  constructor({ isTouch, Q }) {
    this.isTouch = isTouch;
    this.s = this.defaults();
    let v = null;
    try { v = JSON.parse(localStorage.getItem(CLE) || localStorage.getItem(ANCIENNE) || 'null'); } catch (e) {}
    if (v && typeof v === 'object') for (const k in this.s) if (k in v && typeof v[k] === typeof this.s[k]) this.s[k] = v[k];
    const num = (k) => (Q.has(k) && !Number.isNaN(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : null);
    const u = { scale: num('scale'), bloom: num('bloom') !== null ? num('bloom') / 0.09 : null, rays: num('rays') !== null ? num('rays') / 0.045 : null, blur: num('blur'), fov: num('fov'), cars: num('nsdf') };
    for (const k in u) if (u[k] !== null) this.s[k] = u[k];
    if (Q.get('env') === '0') this.s.refl = 0;
    if (Q.get('ombre') === '0') this.s.shadows = false;
    if (Q.get('pietons') === '0') this.s.peds = false;
    if (Q.get('dof') === '0') this.s.dof = false;
    if (Q.get('voix') === '0') this.s.voiceOn = false;
    if (Q.has('fps')) this.s.fps = true;
    if (typeof MediaRecorder === 'undefined') this.s.record = false;
    this.ecoute = [];
  }
  defaults() { const p = this.isTouch ? 'medium' : 'high'; return { preset: p, ...PRESETS[p], ...LOOK, ...SON, ...COMMANDES, ...CONFORT, ...REPLAYS }; }
  // valeurs effectives : « moins de mouvement » coupe tremblements, flou de vitesse et caméra de crash
  get shake() { return this.s.reduceMotion ? 0 : this.s.shake; }
  get blur() { return this.s.reduceMotion ? 0 : this.s.blur; }
  get crashCam() { return this.s.crashCam && !this.s.reduceMotion; }
  save() { try { localStorage.setItem(CLE, JSON.stringify(this.s)); } catch (e) {} }
  matchPreset() { for (const k in PRESETS) if (PERF.every(f => PRESETS[k][f] === this.s[f])) return k; return 'custom'; }
  set(k, v) {
    if (k === 'preset') { Object.assign(this.s, PRESETS[v]); this.s.preset = v; }
    else { this.s[k] = v; if (PERF.includes(k)) this.s.preset = this.matchPreset(); }
    this.save(); this.changed();
  }
  // remet une partie des réglages (une rubrique) à son état d'origine
  reset(cles) { const d = this.defaults(); for (const k of cles || Object.keys(d)) this.s[k] = d[k]; if (cles && cles.some(k => PERF.includes(k))) this.s.preset = this.matchPreset(); this.save(); this.changed(); }
  onChange(fn) { this.ecoute.push(fn); }
  changed() { for (const fn of this.ecoute) fn(this.s); }
}
export const RUBRIQUES = {
  graphics: ['preset', ...PERF, ...Object.keys(LOOK)],
  audio: Object.keys(SON),
  controls: Object.keys(COMMANDES),
  access: Object.keys(CONFORT),
};
