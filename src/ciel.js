// Low Sun : l'heure du jour. Une horloge (0 à 24 h) règle tout l'éclairage : position et couleur du soleil, ciel, brume, lumière diffuse,
// exposition. Entre des heures-clés réglées à la main, tout se fond. L'heure dorée (18 h 36) est exactement l'éclairage d'origine du jeu.
// La nuit, la lumière principale devient la lune (froide, faible) ; les lampadaires, les fenêtres et les phares prennent le relais (uNuit).
// Mode dynamique : le temps passe, une journée entière en DUREE_JOUR secondes.

const DUREE_JOUR = 20 * 60;      // 20 minutes pour 24 heures
export const HEURES = { aube: 6.4, matin: 9, midi: 13, apres: 16, doree: 18.6, crepuscule: 19.55, nuit: 23 };

// heures-clés : élévation et azimut du soleil (degrés), couleur du soleil, ciel au zénith et à l'horizon, halo du soleil, brume,
// lumière du ciel et du sol, nuages, disque, exposition (multiplicateur), nuit (lampes), étoiles
const K = [
  { h: 0,     el: -40, az: 205, sun: [0, 0, 0],          zen: [0.006, 0.010, 0.024], hor: [0.026, 0.030, 0.046], glow: 0,    haze: [0.026, 0.030, 0.042], ambS: [0.024, 0.028, 0.046], ambG: [0.014, 0.013, 0.016], nuag: 0.05, disk: 0,   expo: 2.6, nuit: 1,    etoiles: 1 },
  { h: 5.2,   el: -14, az: -150, sun: [0, 0, 0],         zen: [0.010, 0.016, 0.036], hor: [0.060, 0.050, 0.065], glow: 0.15, haze: [0.045, 0.042, 0.055], ambS: [0.035, 0.038, 0.058], ambG: [0.020, 0.018, 0.020], nuag: 0.08, disk: 0,   expo: 2.4, nuit: 1,    etoiles: 0.7 },
  { h: 6.4,   el: 2,   az: -140, sun: [1.30, 0.70, 0.52], zen: [0.20, 0.25, 0.46],   hor: [0.86, 0.56, 0.50],   glow: 1.2,  haze: [0.52, 0.44, 0.48],   ambS: [0.22, 0.23, 0.33],   ambG: [0.19, 0.15, 0.15],   nuag: 0.75, disk: 0.8, expo: 1.35, nuit: 0.35, etoiles: 0 },
  { h: 9,     el: 24,  az: -105, sun: [2.25, 1.95, 1.58], zen: [0.30, 0.45, 0.76],   hor: [0.74, 0.74, 0.76],   glow: 0.55, haze: [0.60, 0.63, 0.68],   ambS: [0.40, 0.45, 0.56],   ambG: [0.33, 0.29, 0.25],   nuag: 1.05, disk: 1,   expo: 0.98, nuit: 0,    etoiles: 0 },
  { h: 13,    el: 56,  az: -50,  sun: [2.65, 2.50, 2.30], zen: [0.26, 0.45, 0.86],   hor: [0.74, 0.82, 0.92],   glow: 0.32, haze: [0.64, 0.70, 0.78],   ambS: [0.46, 0.53, 0.67],   ambG: [0.38, 0.34, 0.30],   nuag: 1.15, disk: 1,   expo: 0.92, nuit: 0,    etoiles: 0 },
  { h: 16,    el: 33,  az: -12,  sun: [2.35, 1.95, 1.45], zen: [0.31, 0.47, 0.78],   hor: [0.73, 0.72, 0.72],   glow: 0.6,  haze: [0.60, 0.61, 0.63],   ambS: [0.41, 0.44, 0.53],   ambG: [0.34, 0.29, 0.25],   nuag: 1.05, disk: 1,   expo: 0.95, nuit: 0,    etoiles: 0 },
  { h: 18.6,  el: 8.5, az: 24,   sun: [1.95, 1.36, 0.88], zen: [0.36, 0.47, 0.68],   hor: [0.70, 0.66, 0.63],   glow: 1,    haze: [0.56, 0.55, 0.57],   ambS: [0.35, 0.37, 0.43],   ambG: [0.30, 0.25, 0.21],   nuag: 1,    disk: 1,   expo: 1,    nuit: 0,    etoiles: 0 },
  { h: 19.55, el: -3,  az: 36,   sun: [0, 0, 0],          zen: [0.10, 0.12, 0.25],   hor: [0.62, 0.34, 0.28],   glow: 0.7,  haze: [0.32, 0.25, 0.29],   ambS: [0.11, 0.11, 0.18],   ambG: [0.08, 0.065, 0.065], nuag: 0.55, disk: 0,   expo: 1.45, nuit: 0.7,  etoiles: 0.1 },
  { h: 20.6,  el: -12, az: 48,   sun: [0, 0, 0],          zen: [0.020, 0.028, 0.065], hor: [0.12, 0.08, 0.10],  glow: 0.3,  haze: [0.07, 0.06, 0.075],  ambS: [0.040, 0.044, 0.070], ambG: [0.024, 0.021, 0.024], nuag: 0.15, disk: 0,   expo: 2.4,  nuit: 1,    etoiles: 0.6 },
];
// la lune : la lumière principale de la nuit (direction fixe, haute, derrière la ville), froide et faible
const LUNE = { el: 38, az: 200, e: [0.085, 0.105, 0.17] };

const lerp = (a, b, t) => a + (b - a) * t;
const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const dir = (elD, azD) => { const e = elD * Math.PI / 180, a = azD * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]; };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Heure {
  constructor() { this.t = HEURES.doree; this.dyn = false; this.L = {}; this.calc(); }
  regler(nom, dyn) {
    const h = HEURES[nom];
    if (h !== undefined && (!this.dyn || !dyn || this.nom !== nom)) this.t = h;      // (en dynamique, l'horloge garde son heure tant qu'on ne choisit pas une autre)
    this.nom = nom; this.dyn = !!dyn; this.calc();
  }
  frame(dt) { if (!this.dyn) return false; this.t = (this.t + dt * 24 / DUREE_JOUR) % 24; this.calc(); return true; }
  // l'éclairage de l'heure t : on trouve les deux heures-clés qui l'encadrent (en boucle sur 24 h), et on fond
  calc() {
    const t = this.t;
    let i = K.length - 1;
    for (let k = 0; k < K.length; k++) if (K[k].h <= t) i = k;
    const A = K[i], B = K[(i + 1) % K.length], span = ((B.h - A.h) + 24) % 24 || 24, u = sstep(0, 1, (((t - A.h) + 24) % 24) / span);
    const L = this.L;
    // l'azimut : par le plus court chemin
    let daz = ((B.az - A.az + 540) % 360) - 180;
    const el = lerp(A.el, B.el, u), az = A.az + daz * u;
    L.glowDir = dir(el, az);                                   // le soleil, même sous l'horizon (la lueur du couchant reste à sa place)
    const jour = sstep(-1, 4, el), lune = sstep(-1, -8, el);   // (aux deux bascules, les deux lumières sont presque éteintes)
    L.jour = jour;
    if (el > -1) { L.sunDir = dir(Math.max(el, 1.5), az); L.sunE = lerp3([0, 0, 0], lerp3(A.sun, B.sun, u), jour); }
    else { L.sunDir = dir(LUNE.el, LUNE.az); L.sunE = lerp3([0, 0, 0], LUNE.e, lune); }
    for (const k of ['zen', 'hor', 'haze', 'ambS', 'ambG']) L[k] = lerp3(A[k], B[k], u);
    for (const k of ['glow', 'nuag', 'expo', 'nuit', 'etoiles']) L[k] = lerp(A[k], B[k], u);
    L.disk = el > -1 ? lerp(A.disk, B.disk, u) * jour : 0.022 * lune;      // la nuit, le disque est la lune
    return L;
  }
  // « 18:36 »
  texte() { const h = Math.floor(this.t), m = Math.floor((this.t - h) * 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); }
}

// >>> MÉTÉO le temps qu'il fait, par-dessus l'heure : nuages (couv), brume, pluie, orage. Il se fond d'un état à l'autre ; la route se
// mouille sous la pluie (une minute) et sèche lentement (quelques minutes). Mode dynamique : il change tout seul toutes les 2 à 5 minutes.
export const METEOS = {
  clair:      { couv: 0,    brume: 0,    pluie: 0,    orage: 0 },      // (le ciel d'origine)
  nuageux:    { couv: 0.55, brume: 0.06, pluie: 0,    orage: 0 },
  couvert:    { couv: 0.93, brume: 0.22, pluie: 0,    orage: 0 },
  pluie:      { couv: 1,    brume: 0.32, pluie: 0.8,  orage: 0 },
  brouillard: { couv: 0.7,  brume: 1,    pluie: 0,    orage: 0 },
  orage:      { couv: 1,    brume: 0.42, pluie: 1,    orage: 1 },
};
const POIDS = { clair: 3, nuageux: 3, couvert: 2, pluie: 2, brouillard: 1, orage: 1 };
export class Meteo {
  constructor() {
    this.nom = 'clair'; this.dyn = false; this.cur = { ...METEOS.clair }; this.cible = { ...METEOS.clair };
    this.mouille = 0; this.eclair = 0; this.tEclair = 6; this.tChange = 180; this.tau = 3; this.onEclair = null; this.L = {};
  }
  regler(nom, dyn) {
    if (!METEOS[nom]) nom = 'clair';
    const neuf = nom !== this.nom || !this.init || (this.dyn && !dyn);      // (en coupant le mode dynamique, on revient au temps choisi)
    this.nom = nom; this.dyn = !!dyn;
    if (neuf) { this.cible = { ...METEOS[nom] }; this.tau = this.init ? 3 : 0.01; }
    if (!this.init) { this.init = true; this.cur = { ...this.cible }; this.mouille = this.cible.pluie > 0 ? 0.9 : 0; }
  }
  frame(dt) {
    const k = 1 - Math.exp(-dt / this.tau);
    for (const c of ['couv', 'brume', 'pluie', 'orage']) this.cur[c] += (this.cible[c] - this.cur[c]) * k;
    // la route : elle se mouille en une minute sous la pluie, sèche en quelques minutes après
    const p = this.cur.pluie;
    this.mouille = p > 0.1 ? Math.min(1, this.mouille + (Math.min(1, p * 1.2) - this.mouille) * dt / 20) : Math.max(0, this.mouille - dt / 150);
    if (this.dyn) {
      this.tChange -= dt;
      if (this.tChange <= 0) {
        let tot = 0; for (const n in POIDS) if (n !== this.nomDyn) tot += POIDS[n];
        let r = Math.random() * tot, choix = 'clair';
        for (const n in POIDS) { if (n === this.nomDyn) continue; r -= POIDS[n]; if (r <= 0) { choix = n; break; } }
        this.nomDyn = choix; this.cible = { ...METEOS[choix] }; this.tau = 35; this.tChange = 120 + Math.random() * 180;
      }
    }
    // les éclairs : un éclat bref, puis le tonnerre (audio.js) qui arrive plus ou moins tard selon la distance
    this.eclair *= Math.exp(-dt * 7);
    if (this.cur.orage > 0.5) {
      this.tEclair -= dt;
      if (this.tEclair <= 0) { this.eclair = 0.7 + Math.random() * 0.6; this.tEclair = 5 + Math.random() * 14; if (this.onEclair) this.onEclair(0.4 + Math.random() * 2.6); }
    }
  }
  // l'éclairage de l'heure, changé par le temps qu'il fait
  appliquer(B) {
    const L = this.L, c = this.cur.couv, b = this.cur.brume, p = this.cur.pluie, e = this.eclair;
    for (const k in B) L[k] = Array.isArray(B[k]) ? B[k].slice() : B[k];
    const cc = sstep(0.3, 1, c), voile = Math.pow(c, 1.3);
    // le jour qu'il fait (1 en plein jour, presque 0 la nuit) : sert à doser le gris d'un ciel couvert
    const jourK = (B.ambS[0] + B.ambS[1] + B.ambS[2]) / 3 / 0.40;
    const gris = [0.60 * jourK, 0.62 * jourK, 0.66 * jourK].map((v) => v * (1 - 0.3 * p));
    const sunK = (1 - 0.95 * cc) * (1 - 0.6 * p);      // (couvert : presque plus de soleil direct, donc presque plus d ombres nettes)
    L.sunE = B.sunE.map((v) => v * sunK);
    L.glow = B.glow * (1 - 0.88 * cc); L.disk = B.disk * (1 - sstep(0.4, 0.9, c));
    L.zen = lerp3(B.zen, gris.map((v) => v * 0.82), voile); L.hor = lerp3(B.hor, gris, voile);
    L.haze = lerp3(B.haze, gris.map((v) => v * 0.95), Math.max(voile * 0.8, b));
    // sous un ciel couvert la lumière vient de partout : le ciel éclaire plus, le contraste tombe ; un peu plus d'exposition compense
    L.ambS = B.ambS.map((v, i) => lerp(v, gris[i] * 0.75, voile * 0.7) * (1 + 0.35 * cc) * (1 - 0.2 * p));
    L.ambG = B.ambG.map((v) => v * (1 - 0.15 * p));
    L.nuag = B.nuag * (1 - 0.4 * cc * (0.5 + p)); L.etoiles = B.etoiles * (1 - c);
    L.expo = B.expo * (1 + 0.35 * cc);
    L.nuit = Math.max(B.nuit, p * 0.35 + this.cur.orage * 0.25, b * 0.3 * (1 - B.jour * 0.6));      // phares et lampes allumés sous la pluie et dans le brouillard
    // l'éclair : tout s'éclaire, bleuté, une fraction de seconde
    if (e > 0.01) { const f = [0.7 * e, 0.76 * e, 0.98 * e]; L.zen = L.zen.map((v, i) => v + f[i]); L.hor = L.hor.map((v, i) => v + f[i]); L.ambS = L.ambS.map((v, i) => v + f[i] * 0.6); L.haze = L.haze.map((v, i) => v + f[i] * 0.5); }
    L.jour = B.jour * (1 - 0.95 * cc);      // (reflets d'objectif et rayons : seulement si le soleil passe)
    L.meteo = [c, b, this.mouille, p];
    return L;
  }
}
// <<< MÉTÉO
