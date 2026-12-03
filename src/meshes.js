// Les rares formes du jeu, toutes générées par le code.
import { mulberry32 } from './world.js';

// Cube sans fond : x et z de -0,5 à 0,5, y de 0 à 1. Positions puis normales.
export function boxMesh() {
  const faces = [
    { n: [0, 0, 1], v: [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]] },
    { n: [0, 0, -1], v: [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]] },
    { n: [1, 0, 0], v: [[0.5, 0, 0.5], [0.5, 0, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5]] },
    { n: [-1, 0, 0], v: [[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, 1, 0.5], [-0.5, 1, -0.5]] },
    { n: [0, 1, 0], v: [[-0.5, 1, 0.5], [0.5, 1, 0.5], [0.5, 1, -0.5], [-0.5, 1, -0.5]] },
  ];
  const v = [], idx = [];
  faces.forEach((f, i) => {
    for (const p of f.v) v.push(...p, ...f.n);
    idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

// Cube de -1 à 1 pour la boîte englobante des voitures.
export function cubeMesh() {
  const v = [];
  for (let i = 0; i < 8; i++) v.push(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1);
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  return { v: new Float32Array(v), idx: new Uint16Array(idx) };
}

// >>> ARBRES palmier plus détaillé : tronc fuselé à plus d'anneaux, bouchons pour les cassures, palmes plus fournies, noix de coco
// Palmier : tronc (kind 0), bouchons du tronc (kind 0,25, y = −1 en bas et 2 en haut : le cœur du bois, visible seulement quand le tronc casse),
// palmes (kind 1 + i/64 vertes, 2 + i/64 sèches, i : numéro de la palme), noix de coco (kind 3). Position, normale, uv, kind.
// Renvoie aussi nTronc (indices du tronc et de ses bouchons, placés en tête : de quoi dessiner une souche seule)
// et palme (une palme presque à plat, pour dessiner les palmes détachées : premier indice, nombre, milieu, azimut).
export function palmMesh() {
  const v = [], idx = [];
  const push = (p, n, u, w, kind) => { v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, w, kind); return v.length / 9 - 1; };
  const NS = 7, NR = 10;
  for (let r = 0; r <= NR; r++) for (let a = 0; a <= NS; a++) {
    const ang = a / NS * Math.PI * 2;
    push([Math.cos(ang), r / NR, Math.sin(ang)], [Math.cos(ang), 0, Math.sin(ang)], a / NS, r / NR, 0);
  }
  for (let r = 0; r < NR; r++) for (let a = 0; a < NS; a++) {
    const i0 = r * (NS + 1) + a, i1 = i0 + 1, i2 = i0 + NS + 1, i3 = i2 + 1;
    idx.push(i0, i2, i1, i1, i2, i3);
  }
  for (const yc of [-1, 2]) {
    const c = push([0, yc, 0], [0, yc < 0 ? -1 : 1, 0], 0, 0, 0.25), b = c + 1;
    for (let a = 0; a <= NS; a++) { const ang = a / NS * Math.PI * 2; push([Math.cos(ang), yc, Math.sin(ang)], [0, yc < 0 ? -1 : 1, 0], Math.cos(ang), Math.sin(ang), 0.25); }
    for (let a = 0; a < NS; a++) idx.push(c, b + a, b + a + 1);
  }
  const nTronc = idx.length;
  const NF = 36, SEG = 5, HW = 0.60;
  const rng = mulberry32(77);
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let palme = null, plat = 9;
  for (let i = 0; i < NF; i++) {
    const t = i / (NF - 1);
    const phi = i * 2.39996 + rng() * 0.5;
    // du cœur dressé à la jupe de palmes sèches qui pendent le long du tronc
    const elev = 1.22 - 1.80 * Math.pow(t, 0.85) - 0.30 * Math.max(0, t - 0.8) / 0.2 + (rng() - 0.5) * 0.2;
    const L = (3.0 + 1.45 * Math.sin(Math.PI * Math.min(1, t * 1.1)) + rng() * 0.45) * (t < 0.08 ? 0.72 : 1);
    const droop = 0.35 + 0.6 * t + rng() * 0.18;
    const kind = (t > 0.80 ? 2 : 1) + i / 64;
    const vrille = (rng() - 0.5) * 0.5;                    // chaque palme tourne un peu sur sa nervure
    const hx = Math.cos(phi), hz = Math.sin(phi);
    const pts = [];
    for (let j = 0; j <= SEG; j++) {
      const u = j / SEG;
      const rr = L * u * Math.cos(elev) * (1 - 0.12 * u * droop) + 0.12;
      const yy = L * u * Math.sin(elev) - droop * L * u * u * 0.75;
      pts.push([hx * rr, yy, hz * rr]);
    }
    const base = v.length / 9, i0f = idx.length;
    for (let j = 0; j <= SEG; j++) {
      const a = pts[Math.max(0, j - 1)], b = pts[Math.min(SEG, j + 1)];
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const S0 = norm([T[2], 0, -T[0]]);
      const N0 = norm(cross(S0, T));
      const up0 = N0[1] < 0 ? [-N0[0], -N0[1], -N0[2]] : N0;
      const u = j / SEG, p = pts[j], ca = Math.cos(vrille * u), sa = Math.sin(vrille * u);
      const S = [S0[0] * ca + up0[0] * sa, S0[1] * ca + up0[1] * sa, S0[2] * ca + up0[2] * sa];
      const up = [up0[0] * ca - S0[0] * sa, up0[1] * ca - S0[1] * sa, up0[2] * ca - S0[2] * sa];
      const pli = 0.42 + 0.22 * u;                         // les folioles retombent davantage vers le bout
      for (const sg of [-1, 1]) {
        const e = [p[0] + S[0] * HW * sg - up[0] * HW * pli, p[1] + S[1] * HW * sg - up[1] * HW * pli, p[2] + S[2] * HW * sg - up[2] * HW * pli];
        const n = norm([up[0] + S[0] * pli * sg, up[1] + S[1] * pli * sg, up[2] + S[2] * pli * sg]);
        if (sg < 0) { push(e, n, -1, u, kind); push(p, n, 0, u, kind); } else { push(p, n, 0, u, kind); push(e, n, 1, u, kind); }
      }
    }
    for (let j = 0; j < SEG; j++) for (const h of [0, 2]) {
      const i0 = base + j * 4 + h, i1 = i0 + 1, i2 = i0 + 4, i3 = i2 + 1;
      idx.push(i0, i2, i1, i1, i2, i3);
    }
    // la palme la plus à plat sert de modèle aux palmes détachées
    const tip = pts[SEG], pente = Math.abs(Math.atan2(tip[1], Math.hypot(tip[0], tip[2])) - 0.04);
    const pm = pts[SEG >> 1], pn = pts[(SEG + 1) >> 1];
    if (kind < 2 && pente < plat) { plat = pente; palme = { debut: i0f, n: idx.length - i0f, centre: [(pm[0] + pn[0]) / 2, (pm[1] + pn[1]) / 2, (pm[2] + pn[2]) / 2], az: phi, L }; }
  }
  // régime de noix de coco sous la couronne : de petits octaèdres aux normales lissées (le budget de sommets va aux palmes)
  {
    const IV = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const IF = [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [4, 3, 0], [1, 3, 4], [5, 3, 1], [0, 3, 5]];
    for (let k = 0; k < 5; k++) {
      const an = k * 0.93 + rng() * 0.4, rad = 0.20 + rng() * 0.07, ry = 0.105 + rng() * 0.03, cy = -0.12 - (k % 3) * 0.17 - rng() * 0.06;
      const b = v.length / 9;
      for (const q of IV) push([Math.cos(an) * rad + q[0] * ry, cy + q[1] * ry * 1.12, Math.sin(an) * rad + q[2] * ry], q, k / 5, 0, 3);
      for (const f of IF) idx.push(b + f[0], b + f[1], b + f[2]);
    }
  }
  return { v: new Float32Array(v), idx: new Uint16Array(idx), nTronc, palme };
}
// <<< ARBRES
