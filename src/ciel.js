// Low Sun: the time of day. A clock (0 to 24 h) sets all the lighting: sun position and colour, sky, haze, ambient light,
// exposure. Between hand-tuned key hours, everything blends. Golden hour (18:36) is exactly the game's original lighting.
// At night, the main light becomes the moon (cold, faint); streetlights, windows and headlights take over (uNuit).
// Dynamic mode: time passes, a whole day in DUREE_JOUR seconds.

const DUREE_JOUR = 20 * 60;      // 20 minutes for 24 hours
export const HEURES = { dawn: 6.4, morning: 9, noon: 13, afternoon: 16, sunset: 18.6, dusk: 19.55, night: 23 };

// key hours: sun elevation and azimuth (degrees), sun colour, sky at the zenith and on the horizon, sun halo, haze,
// sky and ground light, clouds, disc, exposure (multiplier), night (lamps), stars
const K = [
  { h: 0,     el: -40, az: 205, sun: [0, 0, 0],          zen: [0.006, 0.010, 0.024], hor: [0.026, 0.030, 0.046], glow: 0,    haze: [0.026, 0.030, 0.042], ambS: [0.024, 0.028, 0.046], ambG: [0.014, 0.013, 0.016], nuag: 0.05, disk: 0,   expo: 2.6, night: 1,    etoiles: 1 },
  { h: 5.2,   el: -14, az: -150, sun: [0, 0, 0],         zen: [0.010, 0.016, 0.036], hor: [0.060, 0.050, 0.065], glow: 0.15, haze: [0.045, 0.042, 0.055], ambS: [0.035, 0.038, 0.058], ambG: [0.020, 0.018, 0.020], nuag: 0.08, disk: 0,   expo: 2.4, night: 1,    etoiles: 0.7 },
  { h: 6.4,   el: 2,   az: -140, sun: [1.30, 0.70, 0.52], zen: [0.20, 0.25, 0.46],   hor: [0.86, 0.56, 0.50],   glow: 1.2,  haze: [0.52, 0.44, 0.48],   ambS: [0.22, 0.23, 0.33],   ambG: [0.19, 0.15, 0.15],   nuag: 0.75, disk: 0.8, expo: 1.35, night: 0.35, etoiles: 0 },
  { h: 9,     el: 24,  az: -105, sun: [2.25, 1.95, 1.58], zen: [0.30, 0.45, 0.76],   hor: [0.74, 0.74, 0.76],   glow: 0.55, haze: [0.60, 0.63, 0.68],   ambS: [0.40, 0.45, 0.56],   ambG: [0.33, 0.29, 0.25],   nuag: 1.05, disk: 1,   expo: 0.98, night: 0,    etoiles: 0 },
  { h: 13,    el: 56,  az: -50,  sun: [2.65, 2.50, 2.30], zen: [0.26, 0.45, 0.86],   hor: [0.74, 0.82, 0.92],   glow: 0.32, haze: [0.64, 0.70, 0.78],   ambS: [0.46, 0.53, 0.67],   ambG: [0.38, 0.34, 0.30],   nuag: 1.15, disk: 1,   expo: 0.92, night: 0,    etoiles: 0 },
  { h: 16,    el: 33,  az: -12,  sun: [2.35, 1.95, 1.45], zen: [0.31, 0.47, 0.78],   hor: [0.73, 0.72, 0.72],   glow: 0.6,  haze: [0.60, 0.61, 0.63],   ambS: [0.41, 0.44, 0.53],   ambG: [0.34, 0.29, 0.25],   nuag: 1.05, disk: 1,   expo: 0.95, night: 0,    etoiles: 0 },
  { h: 18.6,  el: 8.5, az: 24,   sun: [1.95, 1.36, 0.88], zen: [0.36, 0.47, 0.68],   hor: [0.70, 0.66, 0.63],   glow: 1,    haze: [0.56, 0.55, 0.57],   ambS: [0.35, 0.37, 0.43],   ambG: [0.30, 0.25, 0.21],   nuag: 1,    disk: 1,   expo: 1,    night: 0,    etoiles: 0 },
  { h: 19.55, el: -3,  az: 36,   sun: [0, 0, 0],          zen: [0.10, 0.12, 0.25],   hor: [0.62, 0.34, 0.28],   glow: 0.7,  haze: [0.32, 0.25, 0.29],   ambS: [0.11, 0.11, 0.18],   ambG: [0.08, 0.065, 0.065], nuag: 0.55, disk: 0,   expo: 1.45, night: 0.7,  etoiles: 0.1 },
  { h: 20.6,  el: -12, az: 48,   sun: [0, 0, 0],          zen: [0.020, 0.028, 0.065], hor: [0.12, 0.08, 0.10],  glow: 0.3,  haze: [0.07, 0.06, 0.075],  ambS: [0.040, 0.044, 0.070], ambG: [0.024, 0.021, 0.024], nuag: 0.15, disk: 0,   expo: 2.4,  night: 1,    etoiles: 0.6 },
];
// the moon: the main light at night (fixed direction, high, behind the city), cold and faint
const LUNE = { el: 38, az: 200, e: [0.085, 0.105, 0.17] };

const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const dir = (elD, azD) => { const e = elD * Math.PI / 180, a = azD * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]; };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Clock {
  constructor() { this.t = HEURES.sunset; this.dyn = false; this.L = {}; this.calc(); }
  set_up(nameStr, dyn) {
    const h = HEURES[nameStr];
    if (h !== undefined && (!this.dyn || !dyn || this.nameStr !== nameStr)) this.t = h;      // (in dynamic mode, the clock keeps its time until another one is picked)
    this.nameStr = nameStr; this.dyn = !!dyn; this.calc();
  }
  frame(dt) { if (!this.dyn) return false; this.t = (this.t + dt * 24 / DUREE_JOUR) % 24; this.calc(); return true; }
  // the lighting at time t: find the two key hours around it (looping over 24 h), and blend
  calc() {
    const t = this.t;
    let i = K.length - 1;
    for (let k = 0; k < K.length; k++) if (K[k].h <= t) i = k;
    const A = K[i], B = K[(i + 1) % K.length], span = ((B.h - A.h) + 24) % 24 || 24, u = sstep(0, 1, (((t - A.h) + 24) % 24) / span);
    const L = this.L;
    // the azimuth: by the shortest path
    let daz = ((B.az - A.az + 540) % 360) - 180;
    const el = lerp(A.el, B.el, u), az = A.az + daz * u;
    L.glowDir = dir(el, az);                                   // the sun, even below the horizon (the sunset glow stays in place)
    const daylight = sstep(-1, 4, el), moon = sstep(-1, -8, el);   // (at both switchovers, both lights are almost off)
    L.daylight = daylight;
    if (el > -1) { L.sunDir = dir(Math.max(el, 1.5), az); L.sunE = lerp3([0, 0, 0], lerp3(A.sun, B.sun, u), daylight); }
    else { L.sunDir = dir(LUNE.el, LUNE.az); L.sunE = lerp3([0, 0, 0], LUNE.e, moon); }
    for (const k of ['zen', 'hor', 'haze', 'ambS', 'ambG']) L[k] = lerp3(A[k], B[k], u);
    for (const k of ['glow', 'nuag', 'expo', 'night', 'etoiles']) L[k] = lerp(A[k], B[k], u);
    L.disk = el > -1 ? lerp(A.disk, B.disk, u) * daylight : 0.022 * moon;      // at night, the disc is the moon
    return L;
  }
  // « 18:36 »
  captionText() { const h = Math.floor(this.t), m = Math.floor((this.t - h) * 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); }
}

// >>> WEATHER the weather, on top of the time of day: clouds (couv), haze, rain, storm. It blends from one state to the next; the road gets
// wet in the rain (one minute) and dries slowly (a few minutes). Dynamic mode: it changes by itself every 2 to 5 minutes.
export const METEOS = {
  clear:      { couv: 0,    brume: 0,    rain: 0,    storm: 0 },      // (the original sky)
  cloudy:    { couv: 0.55, brume: 0.06, rain: 0,    storm: 0 },
  overcast:    { couv: 0.93, brume: 0.22, rain: 0,    storm: 0 },
  rain:      { couv: 1,    brume: 0.32, rain: 0.8,  storm: 0 },
  fog: { couv: 0.7,  brume: 1,    rain: 0,    storm: 0 },
  storm:      { couv: 1,    brume: 0.42, rain: 1,    storm: 1 },
};
const POIDS = { clear: 3, cloudy: 3, overcast: 2, rain: 2, fog: 1, storm: 1 };
export class Weather {
  constructor() {
    this.nameStr = 'clear'; this.dyn = false; this.cur = { ...METEOS.clear }; this.targetVal = { ...METEOS.clear };
    this.wetness = 0; this.lightning = 0; this.tLightning = 6; this.tChange = 180; this.tau = 3; this.onLightning = null; this.L = {};
  }
  set_up(nameStr, dyn) {
    if (!METEOS[nameStr]) nameStr = 'clear';
    const neuf = nameStr !== this.nameStr || !this.init || (this.dyn && !dyn);      // (turning dynamic mode off returns to the picked weather)
    this.nameStr = nameStr; this.dyn = !!dyn;
    if (neuf) { this.targetVal = { ...METEOS[nameStr] }; this.tau = this.init ? 3 : 0.01; }
    if (!this.init) { this.init = true; this.cur = { ...this.targetVal }; this.wetness = this.targetVal.rain > 0 ? 0.9 : 0; }
  }
  frame(dt) {
    const k = 1 - Math.exp(-dt / this.tau);
    for (const c of ['couv', 'brume', 'rain', 'storm']) this.cur[c] += (this.targetVal[c] - this.cur[c]) * k;
    // the road: it gets wet in a minute in the rain, dries in a few minutes afterwards
    const p = this.cur.rain;
    this.wetness = p > 0.1 ? Math.min(1, this.wetness + (Math.min(1, p * 1.2) - this.wetness) * dt / 20) : Math.max(0, this.wetness - dt / 150);
    if (this.dyn) {
      this.tChange -= dt;
      if (this.tChange <= 0) {
        let tot = 0; for (const n in POIDS) if (n !== this.dynName) tot += POIDS[n];
        let r = Math.random() * tot, choice = 'clear';
        for (const n in POIDS) { if (n === this.dynName) continue; r -= POIDS[n]; if (r <= 0) { choice = n; break; } }
        this.dynName = choice; this.targetVal = { ...METEOS[choice] }; this.tau = 35; this.tChange = 120 + Math.random() * 180;
      }
    }
    // lightning: a brief flash, then the thunder (audio.js) arriving sooner or later depending on the distance
    this.lightning *= Math.exp(-dt * 7);
    if (this.cur.storm > 0.5) {
      this.tLightning -= dt;
      if (this.tLightning <= 0) { this.lightning = 0.7 + Math.random() * 0.6; this.tLightning = 5 + Math.random() * 14; if (this.onLightning) this.onLightning(0.4 + Math.random() * 2.6); }
    }
  }
  // the time of day's lighting, changed by the weather
  applySettings(B) {
    const L = this.L, c = this.cur.couv, b = this.cur.brume, p = this.cur.rain, e = this.lightning;
    for (const k in B) L[k] = Array.isArray(B[k]) ? B[k].slice() : B[k];
    const cc = sstep(0.3, 1, c), veil = Math.pow(c, 1.3);
    // how much daylight there is (1 in broad daylight, almost 0 at night): used to dose the grey of an overcast sky
    const dayK = (B.ambS[0] + B.ambS[1] + B.ambS[2]) / 3 / 0.40;
    const grey = [0.60 * dayK, 0.62 * dayK, 0.66 * dayK].map((v) => v * (1 - 0.3 * p));
    const sunK = (1 - 0.95 * cc) * (1 - 0.6 * p);      // (overcast: almost no direct sun, so almost no sharp shadows)
    L.sunE = B.sunE.map((v) => v * sunK);
    L.glow = B.glow * (1 - 0.88 * cc); L.disk = B.disk * (1 - sstep(0.4, 0.9, c));
    L.zen = lerp3(B.zen, grey.map((v) => v * 0.82), veil); L.hor = lerp3(B.hor, grey, veil);
    L.haze = lerp3(B.haze, grey.map((v) => v * 0.95), Math.max(veil * 0.8, b));
    // under an overcast sky the light comes from everywhere: the sky lights more, contrast drops; a little more exposure compensates
    L.ambS = B.ambS.map((v, i) => lerp(v, grey[i] * 0.75, veil * 0.7) * (1 + 0.35 * cc) * (1 - 0.2 * p));
    L.ambG = B.ambG.map((v) => v * (1 - 0.15 * p));
    L.nuag = B.nuag * (1 - 0.4 * cc * (0.5 + p)); L.etoiles = B.etoiles * (1 - c);
    L.expo = B.expo * (1 + 0.35 * cc);
    L.night = Math.max(B.night, p * 0.35 + this.cur.storm * 0.25, b * 0.3 * (1 - B.daylight * 0.6));      // headlights and lamps on in the rain and the fog
    // lightning: everything lights up, bluish, for a fraction of a second
    if (e > 0.01) { const f = [0.7 * e, 0.76 * e, 0.98 * e]; L.zen = L.zen.map((v, i) => v + f[i]); L.hor = L.hor.map((v, i) => v + f[i]); L.ambS = L.ambS.map((v, i) => v + f[i] * 0.6); L.haze = L.haze.map((v, i) => v + f[i] * 0.5); }
    L.daylight = B.daylight * (1 - 0.95 * cc);      // (lens flares and sun rays: only if the sun gets through)
    L.weather = [c, b, this.wetness, p];
    return L;
  }
}
// <<< WEATHER
