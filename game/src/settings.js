// Low Sun: all the player's settings (graphics, sound, controls, accessibility), their presets and their local save.
// Debug URL parameters take precedence over the save.

const CLE = 'lowsun.reglages.v2', ANCIENNE = 'lowsun.gfx.v1';

// What the graphics presets set: what costs. The "look" (bloom, blur, grain…) is a matter of taste, they don't touch it.
// post: the post-processing passes (bloom, rays, speed blur); off in "minimum", for a computer that draws without a graphics card
export const PERF = ['scale', 'maxRes', 'refl', 'cars', 'shadows', 'shadowDist', 'peds', 'aa', 'ao', 'dof', 'post'];      // ao: contact shadows (ambient occlusion)
export const PRESETS = {
  minimum: { scale: 0.5, maxRes: 640,  refl: 0, cars: 2,  shadows: false, shadowDist: 40, peds: false, aa: false, ao: false, dof: false, post: false },      // 320 × 180 upscaled
  lowest: { scale: 0.5,  maxRes: 1280, refl: 0, cars: 4,  shadows: false, shadowDist: 40, peds: false, aa: false, ao: false, dof: false, post: true },
  low:    { scale: 0.6,  maxRes: 1920, refl: 0, cars: 8,  shadows: false, shadowDist: 40, peds: false, aa: true, ao: false, dof: false, post: true },
  medium: { scale: 0,    maxRes: 1920, refl: 1, cars: 14, shadows: true,  shadowDist: 70, peds: true,  aa: true, ao: false, dof: true, post: true },
  high:   { scale: 0,    maxRes: 1920, refl: 3, cars: 18, shadows: true,  shadowDist: 170, peds: true,  aa: true, ao: true, dof: true, post: true },
  ultra:  { scale: 1,    maxRes: 2560, refl: 4, cars: 26, shadows: true,  shadowDist: 400, peds: true,  aa: true, ao: true, dof: true, post: true },
  extreme: { scale: 1.5, maxRes: 3840, refl: 5, cars: 40, shadows: true,  shadowDist: 600, peds: true,  aa: true, ao: true, dof: true, post: true },      // render above the screen's resolution
};
// Reflections: cube size, faces redrawn per frame (half = 3 of 6), palm trees in the reflection.
// PERFORMANCE: every level now redraws half the faces per frame (each face 30 times a second). On curved paint the difference
// can't be seen, and the cube cost a third of the GPU time on High (2.6 ms of 7.7 at 1080p), more on Ultra and Max.
export const REFL = [
  null,
  { size: 128, half: true, palms: false },
  { size: 256, half: true, palms: true },
  { size: 256, half: true, palms: true },
  { size: 512, half: true, palms: true },
  { size: 1024, half: true, palms: true },
];
const LOOK = { fpsMax: 0, bloom: 1, rays: 1, blur: 1, sharpen: 1, grain: 1, chroma: true, vignette: true, lensDrops: true, fov: 1, fps: false, timeOfDay: 'sunset', timeCycle: false, weather: 'clear', weatherCycle: false };      // weather: clear, cloudy, overcast, rain, fog, storm      // timeOfDay: dawn, morning, noon, afternoon, sunset, dusk, night; timeCycle: time passes
const SON = { vol: 1, music: 1, sfx: 1, engine: 1, voice: 1, voiceOn: true, murphy: 'normal', subs: true, subSize: 1, station: 0 };      // murphy : quiet, some, normal, chatty
const COMMANDES = { steer: 1, tilt: 1, haptics: true, touchSteer: 'auto', padLeft: false };      // padLeft: Buttons mode mirrored (pedals on the left)      // touchSteer: auto (tilt if the phone provides it), tilt, buttons, swipe
const CONFORT = { lang: 'auto', shake: 1, slowmo: true, crashCam: true, reduceMotion: false, hud: 1, contrast: false, speedo: true, autoFs: false };      // autoFs: fullscreen on the first touch
const REPLAYS = { record: true };
const VOITURE = { carPaint: 'teal', stripeColor: 'cream', stripesOn: true, carBody: 'fastback' };      // carBody: unlocks.js      // GARAGE: the car's colours (garage.js)

// Settings saved before the code was translated to English used French keys and values: carry them over once.
const OLD_KEYS = { heure: 'timeOfDay', cycle: 'timeCycle', meteo: 'weather', meteoDyn: 'weatherCycle' };
const OLD_VALUES = {
  timeOfDay: { aube: 'dawn', matin: 'morning', midi: 'noon', apres: 'afternoon', doree: 'sunset', crepuscule: 'dusk', nuit: 'night' },
  weather: { clair: 'clear', nuageux: 'cloudy', couvert: 'overcast', pluie: 'rain', brouillard: 'fog', orage: 'storm' },
};
function migrate(v) {
  for (const k in OLD_KEYS) if (k in v && !(OLD_KEYS[k] in v)) v[OLD_KEYS[k]] = v[k];
  for (const k in OLD_VALUES) if (OLD_VALUES[k][v[k]]) v[k] = OLD_VALUES[k][v[k]];
}

export class Settings {
  constructor({ isTouch, Q }) {
    this.isTouch = isTouch;
    this.s = this.defaults();
    let v = null;
    try { v = JSON.parse(localStorage.getItem(CLE) || localStorage.getItem(ANCIENNE) || 'null'); } catch (e) {}
    if (v && typeof v === 'object') migrate(v);
    if (v && typeof v === 'object') for (const k in this.s) if (k in v && typeof v[k] === typeof this.s[k]) this.s[k] = v[k];
    const num = (k) => (Q.has(k) && !Number.isNaN(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : null);
    const u = { scale: num('scale'), bloom: num('bloom') !== null ? num('bloom') / 0.09 : null, rays: num('rays') !== null ? num('rays') / 0.045 : null, blur: num('blur'), fov: num('fov'), cars: num('nsdf') };
    for (const k in u) if (u[k] !== null) this.s[k] = u[k];
    if (v && typeof v === 'object' && !('ao' in v)) this.s.ao = PRESETS[this.s.preset] ? PRESETS[this.s.preset].ao : this.s.refl >= 3;      // (a save from before contact shadows: what its preset would give)
    if (Q.get('ao') === '0') this.s.ao = false;
    if (Q.get('env') === '0') this.s.refl = 0;
    if (Q.get('ombre') === '0') this.s.shadows = false;
    if (Q.get('pietons') === '0') this.s.peds = false;
    if (Q.get('dof') === '0') this.s.dof = false;
    if (Q.get('voix') === '0') this.s.voiceOn = false;
    if (Q.has('fps')) this.s.fps = true;
    if (typeof MediaRecorder === 'undefined') this.s.record = false;
    this.listeners = [];
  }
  defaults() { const p = this.isTouch ? 'medium' : 'high'; return { preset: p, ...PRESETS[p], ...LOOK, ...SON, ...COMMANDES, ...CONFORT, ...REPLAYS, ...VOITURE }; }
  // effective values: "reduce motion" turns off shakes, speed blur and the crash camera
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
  // resets part of the settings (one section) to its original state
  reset(keyList) { const d = this.defaults(); for (const k of keyList || Object.keys(d)) this.s[k] = d[k]; if (keyList && keyList.some(k => PERF.includes(k))) this.s.preset = this.matchPreset(); this.save(); this.changed(); }
  onChange(fn) { this.listeners.push(fn); }
  changed() { for (const fn of this.listeners) fn(this.s); }
}
export const RUBRIQUES = {
  graphics: ['preset', ...PERF, ...Object.keys(LOOK)],
  audio: Object.keys(SON),
  controls: Object.keys(COMMANDES),
  access: Object.keys(CONFORT),
};
