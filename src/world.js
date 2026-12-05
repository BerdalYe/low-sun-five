// Le monde : tracé de la route, placement du décor, voiture du joueur, voitures de décor.
// Tout est déterministe : la même abscisse donne toujours le même décor.

export const CFG = {
  roadHalf: 7.6,
  lane: 3.65,
  palmA: { d: 9.4, sp: 13, jt: 4, h0: 9.5, hv: 4.5 },
  palmB: { d: 17.2, sp: 21, jt: 6, h0: 12, hv: 5 },
  cross: 480,
  block: 120,
  sunAz: 24 * Math.PI / 180,
  sunEl: 8.5 * Math.PI / 180,
};

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
// >>> BOÎTE cinq rapports. vTop : vitesse (m/s) au régime maxi de chaque rapport ; A : poussée maxi (m/s²) dans chaque rapport ;
// on monte à 6 600 tr/min, on redescend sous 2 300 ; pendant un passage, le moteur ne pousse plus (0,22 s en montant).
export const BOITE = { vTop: [15, 27, 40, 54, 74], A: [12.5, 9.6, 7.4, 5.6, 4.2],      // (plus nerveuse : 8,8 / 6,6 / 5 / 3,8 / 2,8 avant)
  monte: 6600, descend: 2300, limite: 7000, tMonte: 0.22, tDescend: 0.12 };
export function regime(v, g) { return 900 + 6100 * v / BOITE.vTop[g - 1]; }
// <<< BOÎTE
function hashN(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function snoise1(x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return (hashN(i) * (1 - u) + hashN(i + 1) * u) * 2 - 1; }
const lin = (hex) => [0, 2, 4].map(i => Math.pow(parseInt(hex.slice(i + 1, i + 3), 16) / 255, 2.2));

const PASTEL = ['#e9a39c', '#dcb0c6', '#a4dab4', '#9bd4cc', '#f0da94', '#f3c096', '#f2e9d8', '#a6cde0', '#f6f2ea'].map(lin);
const TOWER = ['#7fa6a8', '#8aa0b4', '#b5a48e', '#6f8f9a', '#9fb3b8'].map(lin);
const WHITE = lin('#efeae0');
const WOOD = lin('#8a6a4a');
const NEON = [[1.0, 0.22, 0.48], [0.18, 0.85, 0.85], [1.0, 0.62, 0.16], [0.75, 0.35, 1.0]];
const AWN = ['#c8553d', '#2f7f7a', '#d8a13a', '#3a5f94', '#b84a6a'].map(lin);
const UMB = ['#d9534a', '#e8b23c', '#2f8f8a', '#3d6fb0', '#f1ece2', '#e07a3c'].map(lin);
export const CAR_PAINTS = [
  [0.012, 0.012, 0.014], [0.30, 0.30, 0.31], [0.16, 0.17, 0.18], [0.30, 0.03, 0.025],
  [0.04, 0.08, 0.18], [0.36, 0.33, 0.27], [0.12, 0.14, 0.12], [0.38, 0.20, 0.04],
];

// --- tracé ---
// >>> CARREFOUR tous les 960 m, la rue de la ville traverse le boulevard et continue sur une jetée carrossable ; une grande courbe y mène
export const JCT = 960;
// DEUX SENS : on démarre à ~100 km du tout début du boulevard (104 carrefours), pour pouvoir rouler vers le début presque sans fin
export const ORIGINE = 104 * JCT;
const FEU_VERT = { bd: 2, tr: 0 };
export function jctDist(s) { const j = Math.round(s / JCT); return j < 1 ? 1e9 : Math.abs(s - j * JCT); }
// <<< CARREFOUR

export class Road {
  constructor() {
    this.ds = 2;
    this.x = [0]; this.z = [0]; this.th = [0]; this.k = [0];
  }
  curv(s, th) {
    let k = 0.0017 * smooth(380, 470, s) * (1 - smooth(650, 760, s));       // long virage à droite d'ouverture
    const on = smooth(820, 1000, s);
    // >>> CARREFOUR grande courbe serrée qui débouche 45 m avant chaque carrefour, un coup à gauche, un coup à droite
    const j = Math.ceil((s + 45) / JCT), u = j * JCT - s;
    const par = j >= 1 ? smooth(45, 80, u) * (1 - smooth(140, 175, u)) : 0;
    k += on * (1 - par) * (0.0020 * snoise1(s / 520 + 3.1) + 0.0010 * snoise1(s / 190 + 17));
    k += (j % 2 ? -1 : 1) * 0.0048 * par;
    const e = th / 0.27;
    k -= 0.0032 * e * e * e;
    return clamp(k, -0.0050, 0.0050);
    // <<< CARREFOUR
  }
  ensure(s) {
    while ((this.x.length - 1) * this.ds < s + 4) {
      const i = this.x.length - 1;
      const k = this.curv(i * this.ds, this.th[i]);
      const thm = this.th[i] + k * this.ds * 0.5;
      this.x.push(this.x[i] + Math.sin(thm) * this.ds);
      this.z.push(this.z[i] + Math.cos(thm) * this.ds);
      this.th.push(this.th[i] + k * this.ds);
      this.k.push(k);
    }
  }
  at(s, out = {}) {
    if (s <= 0) { out.x = 0; out.z = s; out.th = 0; out.k = 0; return out; }
    this.ensure(s);
    const f = s / this.ds, i = Math.floor(f), t = f - i;
    out.x = lerp(this.x[i], this.x[i + 1], t);
    out.z = lerp(this.z[i], this.z[i + 1], t);
    out.th = lerp(this.th[i], this.th[i + 1], t);
    out.k = lerp(this.k[i], this.k[i + 1], t);
    return out;
  }
}

const RP = [[7.6, 0], [7.6, 0.16], [7.97, 0.16], [19.2, 0.16], [19.25, -0.20], [34, -0.42], [73, -1.25], [150, -1.95]];
const LP = [[-7.6, 0], [-7.6, 1], [-7.97, 1], [-12.6, 1], [-70, 1], [-1300, 1]];   // y = 1 → hauteur de bordure
const MAXBOX = 9000, MAXPALM = 420, MAXPPL = 1400, MAXCARD = 2000;

function beachY(d) {
  for (let i = 4; i < RP.length - 1; i++) {
    if (d <= RP[i + 1][0]) return lerp(RP[i][1], RP[i + 1][1], (d - RP[i][0]) / (RP[i + 1][0] - RP[i][0]));
  }
  return -1.9;
}

// >>> MANNEQUIN
// Le passant percuté est un pantin désarticulé : quatorze billes (hanches, taille, épaules, tête, coudes, mains, genoux, chevilles)
// reliées par des tiges, avec des butées d'articulation (le genou ne plie que vers l'arrière, le coude vers l'avant, le buste
// surtout vers l'avant, la tête bascule…). Chaque bille touche le sol, y rebondit et y frotte : le corps vole, vrille, roule, glisse
// et finit couché à plat, jamais deux fois pareil. pietons3d.js en tire la pose des os du personnage.
// Repère des billes : x = écart latéral d, y = hauteur, z = distance s le long de la route. Longueurs du squelette en fractions de la taille.
// 0 hanche G, 1 hanche D, 2 taille, 3 épaule G, 4 épaule D, 5 tête, 6 coude G, 7 main G, 8 coude D, 9 main D,
// 10 genou G, 11 cheville G, 12 genou D, 13 cheville D. Le squelette d'un personnage compte aussi ses orteils (14 et 15 : pietons3d.js
// en tire l'orientation des pieds, sans bille) ; rayons 16 et 17 : milieu des épaules, milieu des hanches.
const MQ_N = 14, MQ_G = 9.81, MQ_MAX = 48;
const MQ_MASSE = [7, 7, 10, 6, 6, 5, 2.5, 1.8, 2.5, 1.8, 4.5, 4, 4.5, 4];
const MQ_W = MQ_MASSE.map(m => 1 / m), MQ_MTOT = MQ_MASSE.reduce((a, b) => a + b, 0);
const MQ_SECOUSSE = [0.5, 0.5, 0.7, 1.1, 1.1, 1.7, 2.0, 3.4, 2.0, 3.4, 1.8, 2.6, 1.8, 2.6];      // secousse de départ de chaque bille (m/s)
let mqW = MQ_W;                          // masses inverses du pantin en cours de résolution (une bille posée au sol pèse plus lourd)
let mqDose = 1;                          // ce qu'une butée peut déplacer en une passe (m) : elle ramène le membre sans le catapulter
// segments du corps, pour que deux pantins ne se traversent pas : cuisses, tibias, bras, avant-bras, hanches, épaules, flancs, cou
const MQ_SEG = [0, 10, 10, 11, 1, 12, 12, 13, 3, 6, 6, 7, 4, 8, 8, 9, 0, 1, 3, 4, 0, 3, 1, 4, 2, 5];
// squelette par défaut (tant que les personnages ne sont pas chargés) ; chaque personnage apporte le sien, mesuré sur son maillage
const MQ_DEFAUT = {
  J: new Float32Array([-0.052, 0.520, 0, 0.052, 0.520, 0, 0, 0.602, -0.008, -0.085, 0.762, -0.038, 0.085, 0.762, -0.038, 0, 0.946, -0.028,
    -0.112, 0.638, -0.025, -0.124, 0.485, 0.028, 0.112, 0.638, -0.025, 0.124, 0.485, 0.028,
    -0.062, 0.280, 0.004, -0.070, 0.058, -0.010, 0.062, 0.280, 0.004, 0.070, 0.058, -0.010, -0.100, 0.006, 0.062, 0.100, 0.006, 0.062]),
  R: new Float32Array([0.05, 0.05, 0.068, 0.043, 0.043, 0.055, 0.024, 0.016, 0.024, 0.016, 0.03, 0.034, 0.03, 0.034, 0.018, 0.018, 0.06, 0.07]),
  poses: null, nP: 0,
};
const MQ_F = new Float64Array(18), MQ_O = new Float64Array(3), MQ_O2 = new Float64Array(3), MQ_TRONC = new Float64Array(4);
// Repère d'un triangle du buste : droite (de la bille a vers la bille b), haut (du milieu de a-b vers c si sens = 1, l'inverse sinon), avant.
function mqRepere(P, a, b, c, sens, F, o) {
  a *= 3; b *= 3; c *= 3;
  let rx = P[b] - P[a], ry = P[b + 1] - P[a + 1], rz = P[b + 2] - P[a + 2], l = Math.hypot(rx, ry, rz) || 1;
  rx /= l; ry /= l; rz /= l;
  const ux = (P[c] - (P[a] + P[b]) * 0.5) * sens, uy = (P[c + 1] - (P[a + 1] + P[b + 1]) * 0.5) * sens, uz = (P[c + 2] - (P[a + 2] + P[b + 2]) * 0.5) * sens;
  let fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
  l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
  F[o] = rx; F[o + 1] = ry; F[o + 2] = rz;
  F[o + 3] = fy * rz - fz * ry; F[o + 4] = fz * rx - fx * rz; F[o + 5] = fx * ry - fy * rx;
  F[o + 6] = fx; F[o + 7] = fy; F[o + 8] = fz;
}
// La rotation la plus courte qui amène a sur b (unitaires), appliquée à v.
function mqPorte(ax, ay, az, bx, by, bz, vx, vy, vz, o) {
  const kx = ay * bz - az * by, ky = az * bx - ax * bz, kz = ax * by - ay * bx, c = ax * bx + ay * by + az * bz;
  if (c < -0.9995) { o[0] = vx; o[1] = vy; o[2] = vz; return o; }
  const q = (kx * vx + ky * vy + kz * vz) / (1 + c);
  o[0] = vx * c + ky * vz - kz * vy + kx * q; o[1] = vy * c + kz * vx - kx * vz + ky * q; o[2] = vz * c + kx * vy - ky * vx + kz * q;
  return o;
}
// Pousse la bille j d'une longueur q le long de n, et la bille i à l'opposé, chacune selon sa masse.
function mqPousse(P, i, j, nx, ny, nz, q) {
  const wi = mqW[i], wj = mqW[j], k = Math.min(q, mqDose) / (wi + wj);
  i *= 3; j *= 3;
  P[j] += nx * k * wj; P[j + 1] += ny * k * wj; P[j + 2] += nz * k * wj;
  P[i] -= nx * k * wi; P[i + 1] -= ny * k * wi; P[i + 2] -= nz * k * wi;
}
// Tiges et butées d'un squelette, calculées une fois par personnage.
function mqPrepare(sq) {
  const J = sq.J, R = sq.R, T = [], M = [];
  const d = (i, j) => Math.hypot(J[i * 3] - J[j * 3], J[i * 3 + 1] - J[j * 3 + 1], J[i * 3 + 2] - J[j * 3 + 2]);
  const tige = (i, j, a = 1, b = a) => { const l = d(i, j); T.push(i, j, l * a, l * b); };
  const ecart = (i, j, mini) => T.push(i, j, mini, 1e9);
  tige(0, 1); tige(0, 2); tige(1, 2); tige(3, 4); tige(3, 2); tige(4, 2);                                // bassin et poitrine : deux triangles autour de la taille
  tige(0, 3, 0.76, 1.02); tige(1, 4, 0.76, 1.02); tige(0, 4, 0.82, 1.03); tige(1, 3, 0.82, 1.03);        // le buste se plie et se tord, dans des limites
  tige(5, 3, 0.90, 1.04); tige(5, 4, 0.90, 1.04); tige(5, 2, 0.87, 1.02);                                // la tête bascule
  tige(3, 6); tige(6, 7); tige(4, 8); tige(8, 9);                                                        // bras
  tige(0, 10); tige(10, 11); tige(1, 12); tige(12, 13);                                                  // jambes
  ecart(3, 7, 0.45 * (d(3, 6) + d(6, 7))); ecart(4, 9, 0.45 * (d(4, 8) + d(8, 9)));                      // le coude ne se referme pas tout à fait
  ecart(0, 11, 0.52 * (d(0, 10) + d(10, 11))); ecart(1, 13, 0.52 * (d(1, 12) + d(12, 13)));              // le genou non plus
  // le corps ne se traverse pas lui-même
  for (const m of [7, 9]) { ecart(m, 2, R[2] + 0.025); ecart(m, 5, R[5] + 0.02); M.push(m, 3, 4, R[16] + 0.02, m, 0, 1, R[17] + 0.015); }
  for (const c of [6, 8]) { ecart(c, 2, R[2] + 0.02); M.push(c, 3, 4, R[16] + 0.015); }
  for (const g of [10, 12]) { ecart(g, 2, 0.14); ecart(g, 5, 0.13); M.push(g, 3, 4, 0.13); }
  for (const c of [11, 13]) M.push(c, 0, 1, 0.13);
  ecart(10, 12, 0.075); ecart(11, 13, 0.06); ecart(10, 13, 0.06); ecart(12, 11, 0.06); ecart(10, 1, 0.15); ecart(12, 0, 0.15);
  ecart(7, 9, 0.04);
  sq.T = new Float64Array(T); sq.M = new Float64Array(M);
  // direction de chaque cuisse au repos, dans le repère du bassin
  const F = new Float64Array(9), D = sq.dC = new Float64Array(6);
  mqRepere(J, 0, 1, 2, 1, F, 0);
  for (let c = 0; c < 2; c++) {
    const g = (10 + c * 2) * 3, hh = c * 3, l = d(10 + c * 2, c), x = (J[g] - J[hh]) / l, y = (J[g + 1] - J[hh + 1]) / l, z = (J[g + 2] - J[hh + 2]) / l;
    D[c * 3] = x * F[0] + y * F[1] + z * F[2]; D[c * 3 + 1] = x * F[3] + y * F[4] + z * F[5]; D[c * 3 + 2] = x * F[6] + y * F[7] + z * F[8];
  }
  return sq;
}
// Butées d'articulation, sur les positions en cours de résolution.
function mqButees(r) {
  const P = r.Q, F = MQ_F, o = MQ_O, o2 = MQ_O2, D = r.sq.dC;
  mqRepere(P, 0, 1, 2, 1, F, 0);        // bassin : droite 0-2, haut 3-5, avant 6-8
  mqRepere(P, 3, 4, 2, -1, F, 9);       // poitrine : droite 9-11, haut 12-14, avant 15-17
  { // le buste ne se plie presque pas en arrière
    const cx = (P[9] + P[12]) * 0.5 - P[6], cy = (P[10] + P[13]) * 0.5 - P[7], cz = (P[11] + P[14]) * 0.5 - P[8];
    const l = Math.hypot(cx, cy, cz), a = cx * F[6] + cy * F[7] + cz * F[8];
    if (a < -0.25 * l) { const q = (-0.25 * l - a) * 0.5; mqPousse(P, 2, 3, F[6], F[7], F[8], q); mqPousse(P, 2, 4, F[6], F[7], F[8], q); }
  }
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1;
    { // --- jambe : hanche H, genou K, cheville A ---
      const H = c, K = 10 + c * 2, A = 11 + c * 2;
      let tx = P[K * 3] - P[H * 3], ty = P[K * 3 + 1] - P[H * 3 + 1], tz = P[K * 3 + 2] - P[H * 3 + 2];
      const lt = Math.hypot(tx, ty, tz) || 1; tx /= lt; ty /= lt; tz /= lt;
      // la hanche : peu vers l'arrière, pas trop en travers, pas plus haut que la poitrine
      const zf = tx * F[6] + ty * F[7] + tz * F[8], xl = (tx * F[0] + ty * F[1] + tz * F[2]) * sg, yu = tx * F[3] + ty * F[4] + tz * F[5];
      if (zf < -0.34) mqPousse(P, H, K, F[6], F[7], F[8], (-0.34 - zf) * lt);
      if (xl > 0.62) mqPousse(P, H, K, -sg * F[0], -sg * F[1], -sg * F[2], (xl - 0.62) * lt);
      else if (xl < -0.26) mqPousse(P, H, K, sg * F[0], sg * F[1], sg * F[2], (-0.26 - xl) * lt);
      if (yu > 0.5) mqPousse(P, H, K, -F[3], -F[4], -F[5], (yu - 0.5) * lt);
      // le genou : le repère du bassin, porté par la cuisse, donne l'arrière (là où plie le tibia) et l'axe de la charnière
      const ax = F[0] * D[c * 3] + F[3] * D[c * 3 + 1] + F[6] * D[c * 3 + 2], ay = F[1] * D[c * 3] + F[4] * D[c * 3 + 1] + F[7] * D[c * 3 + 2], az = F[2] * D[c * 3] + F[5] * D[c * 3 + 1] + F[8] * D[c * 3 + 2];
      mqPorte(ax, ay, az, tx, ty, tz, -F[6], -F[7], -F[8], o);
      mqPorte(ax, ay, az, tx, ty, tz, F[0], F[1], F[2], o2);
      const sx = P[A * 3] - P[K * 3], sy = P[A * 3 + 1] - P[K * 3 + 1], sz = P[A * 3 + 2] - P[K * 3 + 2], ls = Math.hypot(sx, sy, sz) || 1;
      const x = sx * o[0] + sy * o[1] + sz * o[2], y = sx * o2[0] + sy * o2[1] + sz * o2[2];
      if (x < -0.12 * ls) mqPousse(P, K, A, o[0], o[1], o[2], -0.12 * ls - x);
      if (y > 0.4 * ls) mqPousse(P, K, A, -o2[0], -o2[1], -o2[2], y - 0.4 * ls);
      else if (y < -0.4 * ls) mqPousse(P, K, A, o2[0], o2[1], o2[2], -0.4 * ls - y);
    }
    { // --- bras : épaule S, coude E, main M ---
      const S = 3 + c, E = 6 + c * 2, M = 7 + c * 2;
      let ux = P[E * 3] - P[S * 3], uy = P[E * 3 + 1] - P[S * 3 + 1], uz = P[E * 3 + 2] - P[S * 3 + 2];
      const lu = Math.hypot(ux, uy, uz) || 1; ux /= lu; uy /= lu; uz /= lu;
      const ex = sg * F[9], ey = sg * F[10], ez = sg * F[11];              // vers l'extérieur du corps
      // l'épaule : le bras ne rentre pas dans le buste, et ne part pas loin dans le dos
      const xo = ux * ex + uy * ey + uz * ez, zb = ux * F[15] + uy * F[16] + uz * F[17];
      if (xo < -0.45) mqPousse(P, S, E, ex, ey, ez, (-0.45 - xo) * lu);
      if (zb < -0.75) mqPousse(P, S, E, F[15], F[16], F[17], (-0.75 - zb) * lu);
      // le coude plie vers l'avant du bras
      mqPorte(ex, ey, ez, ux, uy, uz, F[15], F[16], F[17], o);
      const sx = P[M * 3] - P[E * 3], sy = P[M * 3 + 1] - P[E * 3 + 1], sz = P[M * 3 + 2] - P[E * 3 + 2], ls = Math.hypot(sx, sy, sz) || 1;
      const x = sx * o[0] + sy * o[1] + sz * o[2];
      if (x < -0.15 * ls) mqPousse(P, E, M, o[0], o[1], o[2], -0.15 * ls - x);
    }
  }
}
// Ce qui rend le pantin lisible : on sépare le mouvement d'ensemble du corps (vitesse et rotation, comme un solide) de l'agitation
// de ses membres. L'agitation s'amortit (les articulations ne sont pas sans frottement) et reste bornée, la rotation d'ensemble aussi :
// un corps qui vrille à trois tours par seconde et des pieds qui fouettent à 25 m/s ne se lisent plus. Quantité de mouvement conservée.
function mqCalme(r, dt, touche) {
  const P = r.P, V = r.V;
  let cx = 0, cy = 0, cz = 0, ux = 0, uy = 0, uz = 0;
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) { const m = MQ_MASSE[i] / MQ_MTOT; cx += P[j] * m; cy += P[j + 1] * m; cz += P[j + 2] * m; ux += V[j] * m; uy += V[j + 1] * m; uz += V[j + 2] * m; }
  // moment cinétique et inertie autour du centre de gravité
  let lx = 0, ly = 0, lz = 0, ixx = 0, iyy = 0, izz = 0, ixy = 0, ixz = 0, iyz = 0;
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) {
    const m = MQ_MASSE[i], x = P[j] - cx, y = P[j + 1] - cy, z = P[j + 2] - cz, a = V[j] - ux, b = V[j + 1] - uy, c = V[j + 2] - uz;
    lx += m * (y * c - z * b); ly += m * (z * a - x * c); lz += m * (x * b - y * a);
    ixx += m * (y * y + z * z); iyy += m * (x * x + z * z); izz += m * (x * x + y * y); ixy -= m * x * y; ixz -= m * x * z; iyz -= m * y * z;
  }
  const e = 0.02 * MQ_MTOT * r.h * r.h; ixx += e; iyy += e; izz += e;                  // corps tout droit : l'inertie autour de son axe reste inversible
  const a11 = iyy * izz - iyz * iyz, a12 = ixz * iyz - ixy * izz, a13 = ixy * iyz - ixz * iyy, det = ixx * a11 + ixy * a12 + ixz * a13;
  if (!(Math.abs(det) > 1e-9)) return;
  let wx = (a11 * lx + a12 * ly + a13 * lz) / det, wy = (a12 * lx + (ixx * izz - ixz * ixz) * ly + (ixy * ixz - ixx * iyz) * lz) / det, wz = (a13 * lx + (ixy * ixz - ixx * iyz) * ly + (ixx * iyy - ixy * ixy) * lz) / det;
  const w = Math.hypot(wx, wy, wz), wmax = 11, garde = Math.exp(-dt * (touche > 2 ? 7 : touche ? 4.5 : 1.8));
  let tour = w > wmax ? wmax / w : 1;
  const vx0 = ux, vy0 = uy, vz0 = uz;                               // la vitesse d'ensemble avant qu'on la retouche
  // les rebonds décroissent : le corps ne repart jamais plus haut que la moitié de sa chute (une culbute à 100 km/h ne le renvoie pas
  // au ciel). Au sol et dans les petits sauts qui suivent, il perd sa vitesse en roulant (d'un coup à l'atterrissage, puis d'autant plus
  // vite qu'il va vite) : fauché à 130 km/h, il s'arrête une trentaine de mètres après avoir touché terre.
  if (touche) {
    const lim = 0.5 * r.chute + 0.4;
    if (uy > lim) uy = lim;
    if (r.vol > 0.08 && r.chute > 2) { ux *= 0.74; uz *= 0.74; }
    r.vol = 0;
  } else {
    r.vol += dt;
    if (uy > 0.5) r.chute = 0; else if (-uy > r.chute) r.chute = -uy;
  }
  if (r.vol < 0.25 && r.t > 0.3) {
    const v = Math.hypot(ux, uz), k = v > 1e-3 ? Math.max(0, v - (4 + 0.6 * v) * dt) / v : 0;
    ux *= k; uz *= k;
    tour *= Math.exp(-dt * (touche > 2 ? 4.5 : 2.2));           // et sa rotation s'épuise de même : il ne tourne pas sur place comme une toupie
    if (touche > 2 && v < 1.5) wx = wy = wz = 0;                 // presque arrêté, bien posé : il ne roule plus
  }
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) {
    const x = P[j] - cx, y = P[j + 1] - cy, z = P[j + 2] - cz;
    const sx = wy * z - wz * y, sy = wz * x - wx * z, sz = wx * y - wy * x;              // vitesse due à la rotation d'ensemble
    let ax = (V[j] - vx0 - sx) * garde, ay = (V[j + 1] - vy0 - sy) * garde, az = (V[j + 2] - vz0 - sz) * garde;
    const l = Math.hypot(ax, ay, az);
    if (l > 8) { const k = 8 / l; ax *= k; ay *= k; az *= k; }
    V[j] = ux + sx * tour + ax; V[j + 1] = uy + sy * tour + ay; V[j + 2] = uz + sz * tour + az;
  }
  r.tourne = Math.min(w, wmax);
}
// Dessus de la voiture du joueur (m au-dessus de ses roues), le long de sa longueur : nez, capot, pare-brise, pavillon, lunette, coffre.
const MQ_AUTO = [-2.44, 0.88, -1.9, 0.96, -0.6, 1.30, 0.35, 1.30, 1.10, 0.93, 2.44, 0.70];
function mqToit(lz) {
  const A = MQ_AUTO;
  for (let i = 2; i < A.length; i += 2) if (lz <= A[i]) return lerp(A[i - 1], A[i + 1], clamp((lz - A[i - 2]) / (A[i] - A[i - 2]), 0, 1));
  return A[A.length - 1];
}
// <<< MANNEQUIN
export class World {
  constructor() {
    this.road = new Road();
    this.palmTable = new Uint8Array(1024 * 2 * 4);
    const rng = mulberry32(20261127);
    for (let i = 0; i < this.palmTable.length; i++) this.palmTable[i] = Math.floor(rng() * 256);
    // >>> CASSE le quatrième octet à 0 veut dire « palmier abattu » (lu par les ombres et les jardinières) : aucun palmier ne naît avec
    for (let i = 3; i < this.palmTable.length; i += 4) if (!this.palmTable[i]) this.palmTable[i] = 1;
    this.casse = null; this._obj = null; this._gp = false;
    // <<< CASSE
    this.origin = { x: 0, z: 0 };
    this.sun = [Math.sin(CFG.sunAz) * Math.cos(CFG.sunEl), Math.sin(CFG.sunEl), Math.cos(CFG.sunAz) * Math.cos(CFG.sunEl)];
    this.ROWS = 420; this.STEP = 4;
    this.roadV = new Float32Array(this.ROWS * 2 * 6);
    this.rightV = new Float32Array(this.ROWS * RP.length * 6);
    this.leftV = new Float32Array(this.ROWS * LP.length * 6);
    this.boxes = new Float32Array(MAXBOX * 16); this.nBoxes = 0;
    this.palms = new Float32Array(MAXPALM * 8); this.nPalms = 0;
    this.people = new Float32Array(MAXPPL * 8); this.nPeople = 0;
    this.cards = new Float32Array(MAXCARD * 8); this.nCards = 0;
    this.builtS = -1e9; this.builtT = -1e9; this.sStart = 0; this.sEnd = 0;
    this.p = { s: 40, d: 1.95, v: 21, yaw: 0, steer: 0, roll: 0, pitch: 0, wheel: 0, brake: 0, acc: 0, alat: 0, scrape: 0 };
    this.traffic = [];
    this.trng = mulberry32(99);
    this.pietons = []; this.pietonsPartis = new Set(); this.ragdolls = [];       // TERRAIN : passants proches, passants percutés
    this.cross = []; this._feu = { bd: 2, tr: 0 }; this.tFeu = 0; this.xrng = mulberry32(4242);      // CARREFOUR : voitures qui traversent, horloge des feux
    this._a = {}; this._b = {};
  }

  static stripIndices(rows, k) {
    const idx = new Uint16Array((rows - 1) * (k - 1) * 6);
    let n = 0;
    for (let r = 0; r < rows - 1; r++) for (let j = 0; j < k - 1; j++) {
      const a = r * k + j, b = a + 1, c = a + k, d = c + 1;
      idx[n++] = a; idx[n++] = c; idx[n++] = b; idx[n++] = b; idx[n++] = c; idx[n++] = d;
    }
    return idx;
  }
  get rightK() { return RP.length; }
  get leftK() { return LP.length; }

  palm(row, k) {
    const c = row === 0 ? CFG.palmA : CFG.palmB;
    const i = (row * 1024 + (((k % 1024) + 1024) % 1024)) * 4, t = this.palmTable;
    return { s: k * c.sp + (t[i] / 255 - 0.5) * c.jt, h: c.h0 + (t[i + 1] / 255) * c.hv, lean: t[i + 2] / 255, v: t[i + 3] / 255, d: c.d };
  }
  // >>> TERRAIN socle pour rouler partout et tout casser
  // Hauteur du sol en (s, d) : chaussée à 0, trottoir côté ville, promenade (abaissée aux carrefours), sable en pente jusqu'à l'eau, jetées.
  sol(s, d) {
    if (d > 7.6) {
      const jd = jctDist(s), fr = smooth(5.0, 11.0, jd);
      if (d < 19.2) return 0.16 * fr * smooth(7.6, 7.75, d);
      if (jd < 5.3 && d < 143.2) return 0;                        // tablier de la jetée du carrefour
      if (jd < 15 && d >= 143.2 && d < 165.2) return 0;           // plate-forme du bout
      if (d < 19.3) return lerp(0.16 * fr, -0.20, (d - 19.2) / 0.1);
      return beachY(d);
    }
    if (d < -7.6) return this.curbH(s) * smooth(7.6, 7.75, -d);
    return 0;
  }
  // Obstacle plein en (s, d) ? Renvoie sa hauteur au-dessus du sol (0 si rien) : façades côté ville, muret de la promenade, pavillon de la jetée.
  mur(s, d) {
    if (d < -13.9) { const cs = Math.abs(((s + 240) % 480 + 480) % 480 - 240); return cs < 7 ? 0 : 12; }
    if (d > 19.26 && d < 19.58) {
      if (jctDist(s) < 12) return 0;
      const u = ((s % 120) + 120) % 120, i = Math.floor(u / 12);
      return i < 10 && i % 5 !== 2 && Math.abs(u - (i * 12 + 6)) < 5.85 ? 0.38 : 0;      // 0,38 m au-dessus de la promenade ; un passage tous les 60 m
    }
    if (d > 160 && d < 167.5 && jctDist(s) < 6) return 3.4;       // pavillon au bout de la jetée
    return 0;
  }
  // Passants proches du joueur, à leur position de maintenant : { k, s, d, y, h, vel }. k est stable d'une image à l'autre.
  pietonsProches(time, out = []) {
    out.length = 0;
    for (const e of this.pietons) { e.sn = e.s + e.vel * (time - e.t0); out.push(e); }
    return out;
  }
  // Un passant percuté : il disparaît du décor et part en vol plané (vitesses dans le repère de la route, m/s). Renvoie l'objet lancé.
  // >>> MANNEQUIN le passant devient un pantin désarticulé (voir plus haut). choc, facultatif, décrit le coup :
  // { ns, nd : direction de ce qui frappe ; v : sa vitesse ; bas : 1 = fauché aux jambes (il culbute) ; cote : -1…1 = pris de côté (il part en toupie) ;
  //   avance : de combien le replacer vers l'avant, hors de ce qui le frappe }
  projeter(k, vs, vd, vy = 4.5, choc = null) {
    const i = this.pietons.findIndex(e => e.k === k);
    if (i < 0 || this.pietonsPartis.has(k)) return null;
    const e = this.pietons[i];
    this.pietons.splice(i, 1); this.pietonsPartis.add(k);
    const r = { k, s: e.sn === undefined ? e.s : e.sn, d: e.d, y: e.y, vs, vd, vy, h: e.h, seed: e.seed, perso: e.perso, t: 0, pose: false };
    this.lancerMannequin(r, e, choc);
    this.ragdolls.push(r);
    if (this.ragdolls.length > MQ_MAX) this.ragdolls.shift();
    this.builtT = -1e9;                      // la silhouette du décor est retirée à la prochaine image
    return r;
  }
  // OCCUPANTS un occupant éjecté d'une voiture : sa pose assise (billes P) et leurs vitesses V deviennent un pantin libre
  ejecter(o, sq, P, V) {
    if (!sq.T) mqPrepare(sq);
    const r = { k: 2e9 + (this.nEjectes = (this.nEjectes || 0) + 1), s: (P[2] + P[5]) * 0.5, d: (P[0] + P[3]) * 0.5, y: (P[1] + P[4]) * 0.5,
      vs: V[2], vd: V[0], vy: V[1], h: o.h, seed: o.seed, perso: o.perso, t: 0, pose: false, sq };
    r.P = Float64Array.from(P); r.V = Float64Array.from(V);
    r.Q = new Float64Array(MQ_N * 3); r.G = new Float64Array(18); r.C = new Uint8Array(MQ_N); r.N = new Float64Array(MQ_N * 3); r.W = new Float64Array(MQ_N);
    r.calme = 0; r.ver = 0; r.sol = 0; r.chute = 2 * Math.abs(V[1]); r.vol = 0;
    this.ragdolls.push(r);
    if (this.ragdolls.length > MQ_MAX) this.ragdolls.shift();
    return r;
  }
  // Les billes du pantin, dans la pose qu'avait le passant (en pleine foulée ou debout), et leur vitesse de départ : celle du corps,
  // une vrille choisie d'après le coup, et de quoi le désarticuler (jambes fauchées, tête à la traîne, bras qui partent).
  lancerMannequin(r, e, choc) {
    const sq = r.sq = (this.squelettes && this.squelettes[((r.perso % 8) + 8) % 8]) || MQ_DEFAUT;
    if (!sq.T) mqPrepare(sq);
    const h = r.h, rng = mulberry32((Math.floor(r.seed * 1e6) + Math.floor(r.k % 1000003) * 7919) | 0);      // le hasard de ce passant : toujours le même pour lui
    const P = r.P = new Float64Array(MQ_N * 3), V = r.V = new Float64Array(MQ_N * 3);
    r.Q = new Float64Array(MQ_N * 3); r.G = new Float64Array(18); r.C = new Uint8Array(MQ_N); r.N = new Float64Array(MQ_N * 3); r.W = new Float64Array(MQ_N);
    r.calme = 0; r.ver = 0; r.sol = 0; r.chute = 2 * Math.abs(r.vy); r.vol = 0;
    const vel = e.vel || 0, nP = sq.nP, src = sq.poses || sq.J, sens = vel < 0 ? -1 : 1;
    let a = sq.poses ? nP * 48 : 0, b = a, f = 0;
    if (sq.poses && vel) {
      const temps = e.t0 + (r.s - e.s) / vel, ph = ((((e.seed * 7 + temps * Math.abs(vel) / (0.80 * h)) % 1) + 1) % 1) * nP;
      a = (Math.floor(ph) % nP) * 48; b = (a + 48) % (nP * 48); f = ph - Math.floor(ph);
    }
    if (choc && choc.avance) { r.s += choc.ns * choc.avance; r.d += choc.nd * choc.avance; }
    let gx = 0, gy = 0, gz = 0;
    for (let i = 0; i < MQ_N * 3; i += 3) {
      P[i] = r.d + sens * lerp(src[a + i], src[b + i], f) * h; P[i + 1] = r.y + lerp(src[a + i + 1], src[b + i + 1], f) * h; P[i + 2] = r.s + sens * lerp(src[a + i + 2], src[b + i + 2], f) * h;
      const m = MQ_MASSE[i / 3] / MQ_MTOT; gx += P[i] * m; gy += P[i + 1] * m; gz += P[i + 2] * m;
    }
    const hv = Math.hypot(r.vs, r.vd), v = choc ? choc.v : hv;
    const nz = choc ? choc.ns : hv > 0.1 ? r.vs / hv : 1, nx = choc ? choc.nd : hv > 0.1 ? r.vd / hv : 0;
    const bas = choc ? choc.bas : 0.7, cote = choc ? choc.cote : rng() * 2 - 1, fo = clamp(v / 20, 0.3, 1.3);
    // vrille : culbute (les pieds partent devant, la tête bascule vers ce qui frappe), toupie autour de la verticale, un peu de roulis
    const w1 = -bas * (3 + 4 * rng()) * fo, w2 = (cote * (4.5 + 4.5 * rng()) + (rng() - 0.5) * 2) * fo, w3 = (rng() - 0.5) * 4 * fo;
    const ox = w1 * nz + w3 * nx, oy = w2, oz = -w1 * nx + w3 * nz;
    // ce qui fait le pantin : les jambes fauchées partent devant, la tête reste à la traîne, le buste se casse en deux (vers l'avant ou
    // vers l'arrière, au hasard), et chaque articulation reçoit sa secousse, d'autant plus forte qu'elle est loin du tronc
    const fauche = bas * clamp(0.2 * v, 1.8, 4.5), traine = Math.min(0.12 * v, 3), pli = (rng() * 2 - 0.7) * Math.min(1.2 + 0.08 * v, 3), se = clamp(v / 14, 0.6, 1.2);
    let kx = 0, ky = 0, kz = 0;
    for (let i = 0; i < MQ_N; i++) {
      const j = i * 3, px = P[j] - gx, py = P[j + 1] - gy, pz = P[j + 2] - gz;
      const ax = oy * pz - oz * py, ay = oz * px - ox * pz, az = ox * py - oy * px;         // la vrille
      const al = MQ_SECOUSSE[i] * se * (0.5 + rng()), th = rng() * 6.283, el = (rng() - 0.35) * 1.4;
      let cx = Math.cos(th) * al, cy = el * al, cz = Math.sin(th) * al;
      const q = (i === 11 || i === 13 ? 1.1 * fauche : i === 10 || i === 12 ? 0.55 * fauche : i === 5 ? pli - traine : i === 3 || i === 4 ? pli : i < 2 ? -0.5 * pli : 0);
      cx += nx * q; cz += nz * q; if (i >= 10) cy += 0.3 * q;
      V[j] = ax + cx; V[j + 1] = ay + cy; V[j + 2] = az + cz;
      const m = MQ_MASSE[i] / MQ_MTOT; kx += cx * m; ky += cy * m; kz += cz * m;
    }
    for (let j = 0; j < MQ_N * 3; j += 3) { V[j] += r.vd - kx; V[j + 1] += r.vy - ky; V[j + 2] += r.vs - kz; }     // le centre de gravité part à la vitesse demandée
  }
  // Hauteur du sol pour un pantin : le sol du monde, et le muret de la promenade, vu comme une bosse aux flancs raides
  // (une marche franche ferait sauter les billes d'un coup : un corps resté en travers du muret n'en finirait pas de tressauter).
  solMannequin(s, d) {
    if (d > 19.0 && d < 19.84) {
      const m = this.mur(s, 19.42);
      if (m > 0 && m < 1) return lerp(this.sol(s, d), this.sol(s, 19.1) + m, clamp(Math.min(d - 19.0, 19.84 - d) / 0.26, 0, 1));
    }
    return this.sol(s, d);
  }
  // Un pas de pantin : chaque bille avance, puis tiges, butées et contacts (sol, voiture du joueur, façades) sont résolus sur les positions ;
  // les vitesses en découlent, avec rebond et frottement pour les billes qui touchent le sol.
  pasMannequin(r, dt, auto, voisins) {
    const P = r.P, V = r.V, Q = r.Q, G = r.G, C = r.C, N = r.N, sq = r.sq, Rr = sq.R, h = r.h, T = sq.T, M = sq.M, W = r.W;
    // le sol sous chaque bille, là où elle sera à la fin du pas, épaisseur du corps comprise ; garde la plus petite garde au sol
    let garde = 9;
    for (let i = 0; i < MQ_N; i++) {
      const j = i * 3;
      G[i] = this.solMannequin(P[j + 2] + V[j + 2] * dt, P[j] + V[j] * dt) + Rr[i] * h;
      garde = Math.min(garde, P[j + 1] + Math.min(V[j + 1], 0) * dt - G[i]);
    }
    G[16] = this.solMannequin((P[11] + P[14]) * 0.5, (P[9] + P[12]) * 0.5) + Rr[16] * h;
    G[17] = this.solMannequin((P[2] + P[5]) * 0.5, (P[0] + P[3]) * 0.5) + Rr[17] * h;
    if (auto && (Math.abs(P[2] - auto.s) > 7 || Math.abs(P[0] - auto.d) > 7)) auto = null;
    // les palmiers de la promenade tout proches (un par rangée au plus), s'ils sont encore debout : des troncs à ne pas traverser
    let nt = 0;
    for (let row = 0; row < 2; row++) {
      const c = row ? CFG.palmB : CFG.palmA;
      if (Math.abs(r.d - c.d) > 1.6) continue;
      const k0 = Math.round(r.s / c.sp);
      for (let k = k0 - 1; k <= k0 + 1 && nt < 4; k++) {
        const i = (row * 1024 + (((k % 1024) + 1024) % 1024)) * 4, s = k * c.sp + (this.palmTable[i] / 255 - 0.5) * c.jt;
        if (this.palmTable[i + 3] && Math.abs(s - r.s) < 1.6 && jctDist(s) >= 12) { MQ_TRONC[nt++] = s; MQ_TRONC[nt++] = c.d; }
      }
    }
    // en l'air, un pas suffit ; près du sol, de la voiture ou d'un tronc, trois petits pas : les chocs se résolvent bien mieux
    const pas = garde < 0.12 || auto || nt ? Math.max(1, Math.ceil(dt * 300 - 1e-6)) : 1, IT = 4, dtTout = dt;
    dt /= pas;
    let vmax = 0, touche = 0, cx = 0, cy = 0, cz = 0;
    for (let sp = 0; sp < pas; sp++) {
      // une bille en appui (sol, voiture, tronc, façade) pèse cinq fois plus lourd tant qu'elle y est : le corps s'appuie sur elle,
      // ou s'arrête avec elle, au lieu de la chasser ou de s'étirer
      for (let i = 0; i < MQ_N; i++) W[i] = MQ_W[i] * (C[i] ? 0.2 : 1);
      mqW = W;
      for (let j = 0; j < MQ_N * 3; j += 3) { V[j + 1] -= MQ_G * dt; Q[j] = P[j] + V[j] * dt; Q[j + 1] = P[j + 1] + V[j + 1] * dt; Q[j + 2] = P[j + 2] + V[j + 2] * dt; }
      // les tiges sont rigides ; les butées (écarts à tenir, articulations) ne corrigent qu'à 1,5 m/s par passe : elles amortissent, elles n'éjectent pas
      const dose = mqDose = 1.5 * dt;
      for (let it = 0; it < IT; it++) {
        for (let k = 0; k < T.length; k += 4) {
          const a = T[k], b = T[k + 1], i = a * 3, j = b * 3;
          const dx = Q[j] - Q[i], dy = Q[j + 1] - Q[i + 1], dz = Q[j + 2] - Q[i + 2], l = Math.hypot(dx, dy, dz), lo = T[k + 2] * h, hi = T[k + 3] * h;
          if ((l >= lo && l <= hi) || l < 1e-9) continue;
          const wi = W[a], wj = W[b];
          let e = l - (l < lo ? lo : hi);
          if (lo !== hi) e = clamp(e, -dose, dose);
          const q = e / (l * (wi + wj));
          Q[i] += dx * q * wi; Q[i + 1] += dy * q * wi; Q[i + 2] += dz * q * wi;
          Q[j] -= dx * q * wj; Q[j + 1] -= dy * q * wj; Q[j + 2] -= dz * q * wj;
        }
        // le milieu des épaules et celui des hanches tiennent mains, coudes, genoux et chevilles à distance
        for (let k = 0; k < M.length; k += 4) {
          const i = M[k] * 3, a = M[k + 1] * 3, b = M[k + 2] * 3, mini = M[k + 3] * h;
          const dx = Q[i] - (Q[a] + Q[b]) * 0.5, dy = Q[i + 1] - (Q[a + 1] + Q[b + 1]) * 0.5, dz = Q[i + 2] - (Q[a + 2] + Q[b + 2]) * 0.5, l = Math.hypot(dx, dy, dz);
          if (l >= mini || l < 1e-9) continue;
          const wi = W[M[k]], wa = W[M[k + 1]] * 0.5, wb = W[M[k + 2]] * 0.5, q = Math.min(mini - l, dose) / (l * (wi + (wa + wb) * 0.5));
          Q[i] += dx * q * wi; Q[i + 1] += dy * q * wi; Q[i + 2] += dz * q * wi;
          Q[a] -= dx * q * wa; Q[a + 1] -= dy * q * wa; Q[a + 2] -= dz * q * wa;
          Q[b] -= dx * q * wb; Q[b + 1] -= dy * q * wb; Q[b + 2] -= dz * q * wb;
        }
        if ((it & 1) || it === IT - 1) mqButees(r);
        C.fill(0);
        // la voiture du joueur (première et dernière passes : entre les deux, les tiges font suivre le reste du corps) : une bille qui
        // venait du dessus reste sur la tôle, les autres sortent par le plus court (nez, arrière ou flanc), sans jamais être déplacées
        // plus vite que la voiture ne vient sur elles ; ce qui est couché passe dessous
        if (auto && (it === 0 || it === IT - 1)) for (let i = 0; i < MQ_N; i++) {
          const j = i * 3, rad = Rr[i] * h, dx = Q[j] - auto.d, dz = Q[j + 2] - auto.s;
          const lz = dz * auto.cy + dx * auto.sy, lx = -dz * auto.sy + dx * auto.cy, ly = Q[j + 1] - auto.y;
          const co = 0.965 + rad - Math.abs(lx), av = 2.44 + rad - lz, ar = lz + 2.44 + rad;
          if (co <= 0 || av <= 0 || ar <= 0 || ly < 0.30) continue;
          const up = mqToit(lz) + rad - ly;
          if (up <= 0) continue;
          const lz0 = (P[j + 2] - auto.s) * auto.cy + (P[j] - auto.d) * auto.sy + auto.v * dt;        // où elle était, vue de la voiture
          let ax = 0, ay = 0, az = 0, m = up;
          if (r.t > 0.12 && P[j + 1] - auto.y >= mqToit(lz0) + rad - 0.1) ay = 1;                  // (à l'instant du choc, c'est le nez qui pousse)
          else {
            m = Math.min(av, ar, co);
            if (m === av) { ax = auto.sy; az = auto.cy; }
            else if (m === ar) { ax = -auto.sy; az = -auto.cy; }
            else { const g = lx >= 0 ? 1 : -1; ax = auto.cy * g; az = -auto.sy * g; }
          }
          const q = Math.min(m, (3 + Math.hypot(V[j] - auto.v * auto.sy, V[j + 1], V[j + 2] - auto.v * auto.cy)) * dt);
          Q[j] += ax * q; Q[j + 1] += ay * q; Q[j + 2] += az * q;
          N[j] = ax; N[j + 1] = ay; N[j + 2] = az; C[i] |= 2; W[i] = MQ_W[i] * 0.2;
        }
        // les façades, les troncs des palmiers (le corps s'y enroule)
        for (let i = 0; i < MQ_N; i++) {
          const j = i * 3, lim = -13.9 + Rr[i] * h;
          if (Q[j] < lim && P[j] > lim - 0.3 && this.mur(Q[j + 2], -14) > 1) { Q[j] = lim; C[i] |= 4; }
          if (it >= IT - 2) for (let t = 0; t < nt; t += 2) {
            const dx = Q[j] - MQ_TRONC[t + 1], dz = Q[j + 2] - MQ_TRONC[t], l = Math.hypot(dx, dz), manque = 0.24 + Rr[i] * h - l;
            if (manque <= 0 || l < 1e-6 || Q[j + 1] - G[i] > 5) continue;
            const q = Math.min(manque, (1 + 0.5 * Math.hypot(V[j], V[j + 2])) * dt) / l;
            Q[j] += dx * q; Q[j + 2] += dz * q; C[i] |= 4; W[i] = MQ_W[i] * 0.2;
          }
        }
        // les autres pantins (cinq au plus : c'est ce qui coûte le plus quand toute une terrasse vole) : chaque bille reste hors de
        // leurs membres ; un pantin couché ne bouge plus, un pantin en mouvement cède la moitié
        if (voisins && it >= IT - 2) for (const o of voisins) {
          const B = o.P, Ro = o.sq.R, part = o.pose ? 1 : 0.5;
          for (let i = 0; i < MQ_N; i++) {
            const j = i * 3, x = Q[j], y = Q[j + 1], z = Q[j + 2], ri = Rr[i] * h;
            let pire = 0, px = 0, py = 0, pz = 0;                 // le membre le plus enfoncé décide, lui seul
            for (let k = 0; k < MQ_SEG.length; k += 2) {
              const a = MQ_SEG[k] * 3, b = MQ_SEG[k + 1] * 3, ex = B[b] - B[a], ey = B[b + 1] - B[a + 1], ez = B[b + 2] - B[a + 2];
              const u = clamp(((x - B[a]) * ex + (y - B[a + 1]) * ey + (z - B[a + 2]) * ez) / (ex * ex + ey * ey + ez * ez + 1e-9), 0, 1);
              const dx = x - B[a] - ex * u, dy = y - B[a + 1] - ey * u, dz = z - B[a + 2] - ez * u, l = Math.hypot(dx, dy, dz);
              const manque = ri + lerp(Ro[MQ_SEG[k]], Ro[MQ_SEG[k + 1]], u) * o.h - l;
              if (manque > pire && l > 1e-6) { pire = manque; px = dx / l; py = dy / l; pz = dz / l; }
            }
            if (pire > 0) { const q = Math.min(pire, dose * 1.5) * part; Q[j] += px * q; Q[j + 1] += py * q; Q[j + 2] += pz * q; }
          }
        }
        // le sol
        for (let i = 0; i < MQ_N; i++) if (Q[i * 3 + 1] < G[i]) { Q[i * 3 + 1] = G[i]; C[i] |= 1; W[i] = MQ_W[i] * 0.2; }
        let m = (Q[10] + Q[13]) * 0.5;
        if (m < G[16]) { Q[10] += G[16] - m; Q[13] += G[16] - m; C[3] |= 1; C[4] |= 1; }
        m = (Q[1] + Q[4]) * 0.5;
        if (m < G[17]) { Q[1] += G[17] - m; Q[4] += G[17] - m; C[0] |= 1; C[1] |= 1; }
      }
      mqW = MQ_W;
      // vitesses ; au sol : rebond (le buste et la tête rebondissent plus que les membres ; le sable amortit) et frottement
      const inv = 1 / dt;
      let somme = 0;
      vmax = 0; touche = 0; cx = 0; cy = 0; cz = 0;
      for (let i = 0; i < MQ_N; i++) {
        const j = i * 3;
        let vx = (Q[j] - P[j]) * inv, vy = (Q[j + 1] - P[j + 1]) * inv, vz = (Q[j + 2] - P[j + 2]) * inv;
        if (C[i] & 2) {
          // contre la voiture : la bille prend au plus la vitesse de la tôle, elle n'est pas catapultée
          const ax = N[j], ay = N[j + 1], az = N[j + 2], ux = auto.v * auto.sy, uz = auto.v * auto.cy;
          const vn = (vx - ux) * ax + vy * ay + (vz - uz) * az, v0 = (V[j] - ux) * ax + V[j + 1] * ay + (V[j + 2] - uz) * az;
          const trop = vn - Math.max(v0, ay ? Math.min(vn, 2.5) : 0);                   // par-dessus, le capot ou le pare-brise le soulève un peu
          if (trop > 0) { vx -= ax * trop; vy -= ay * trop; vz -= az * trop; }
        }
        if (C[i] & 1) {
          const v0 = V[j + 1], sable = Q[j] > 19.3;
          const rebond = v0 < -1.5 ? -v0 * (sable ? 0.10 : i < 6 ? 0.42 : 0.28) : 0;
          vy = Math.max(rebond, Math.min(vy, 0.5));
          const jt = (sable ? 1.3 : 0.8) * Math.max(vy - v0, 0), vt = Math.hypot(vx, vz);
          if (vt <= jt) vx = vz = 0; else { const k = 1 - jt / vt; vx *= k; vz *= k; }
          touche++;
        }
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > 14400) { const k = 120 / Math.sqrt(v2); vx *= k; vy *= k; vz *= k; }           // garde-fou, jamais atteint en jeu
        if (v2 > vmax) vmax = v2;
        V[j] = vx; V[j + 1] = vy; V[j + 2] = vz; P[j] = Q[j]; P[j + 1] = Q[j + 1]; P[j + 2] = Q[j + 2];
        const mm = MQ_MASSE[i] / MQ_MTOT; cx += vx * mm; cy += vy * mm; cz += vz * mm; somme += vx + vy + vz + Q[j] + Q[j + 1] + Q[j + 2];
      }
      if (!Number.isFinite(somme)) { r.invalide = true; return; }
      mqCalme(r, dt, touche);
    }
    dt = dtTout;
    r.s = (P[2] + P[5]) * 0.5; r.d = (P[0] + P[3]) * 0.5; r.y = (P[1] + P[4]) * 0.5;       // le bassin
    r.vs = cz; r.vd = cx; r.vy = cy; r.sol = touche; r.ver++;
    // il ne bouge plus (ou presque : posé, le corps arrêté, un membre qui frémit encore sur un voisin) : il reste couché là
    r.calme = touche && (vmax < 0.16 || (touche > 1 && vmax < 1 && cx * cx + cy * cy + cz * cz < 0.05)) ? r.calme + dt : 0;
    if (r.calme > (vmax < 0.16 ? 0.5 : 0.8) || (r.t > 20 && touche)) { r.pose = true; V.fill(0); }
  }
  stepRagdolls(dt) {
    const R = this.ragdolls;
    if (!R.length || !(dt > 0)) return;
    const p = this.p, c = this.casse;
    let auto = null;
    if (c && !(this.crash && this.crash.playerDyn)) {
      auto = this._auto || (this._auto = {});
      auto.s = p.s; auto.d = p.d; auto.y = c.y || 0; auto.v = p.v; auto.cy = Math.cos(p.yaw); auto.sy = Math.sin(p.yaw);
    }
    for (let i = R.length - 1; i >= 0; i--) {
      const r = R[i];
      r.t += dt;
      if (!r.pose) {
        let voisins = null;
        for (const o of R) if (o !== r && o.P && Math.abs(o.s - r.s) < 2.4 && Math.abs(o.d - r.d) < 2.4 && Math.abs(o.y - r.y) < 2.4 && (voisins || (voisins = [])).push(o) >= 5) break;
        this.pasMannequin(r, dt, auto, voisins);
      }
      if (r.t > 45 || Math.abs(r.s - this.p.s) > 400 || r.invalide) R.splice(i, 1);
    }
  }
  // <<< MANNEQUIN
  // <<< TERRAIN
  // >>> CASSE objets cassables : les boîtes (et l'ombre, et les personnes) ajoutées après objet(type, s, d) forment un seul objet, jusqu'au prochain objet()
  objet(type, s, d) { this._obj = type && this.casse ? this.casse.objet(type, s, d) : null; }
  // <<< CASSE
  curbH(s) {
    const cs = Math.abs(((s + 240) % 480 + 480) % 480 - 240);
    return 0.16 * smooth(6.0, 9.0, cs);
  }
  // position dans l'espace du rendu
  toRender(s, d, out) {
    const a = this.road.at(s, this._a);
    out.x = a.x + Math.cos(a.th) * d - this.origin.x;
    out.z = a.z - Math.sin(a.th) * d - this.origin.z;
    out.th = a.th;
    return out;
  }

  needsBuild(time) {
    if (Math.abs(this.p.s - this.builtS) > 64 || (this.sensVue || 1) !== (this.builtSens || 1)) return 'tout';      // DEUX SENS : on rebâtit en faisant demi-tour
    return time - this.builtT > 2.0 ? 'passants' : '';
  }

  buildPeople(time) {
    this.nPeople = 0;
    this.nCards = this.nCardsFixe;
    this.genPeople(time);
    this.builtT = time;
  }

  build(time) {
    const road = this.road, sP = this.p.s;
    const sv = this.sensVue || 1;      // DEUX SENS : le monde s'étend devant, dans le sens où l'on regarde
    const sStart = Math.floor((sv > 0 ? sP - 260 : sP + 260 - (this.ROWS - 1) * this.STEP) / this.STEP) * this.STEP;      // DERRIÈRE : 260 m bâtis derrière soi (96 avant) : on voit la police arriver
    const sEnd = sStart + (this.ROWS - 1) * this.STEP;
    road.ensure(sEnd + 60);
    const o = road.at(sP, this._b);
    this.origin.x = o.x; this.origin.z = o.z;
    this.sStart = sStart; this.sEnd = sEnd;
    const ox = o.x, oz = o.z, a = this._a;
    const RK = RP.length, LK = LP.length;
    for (let r = 0; r < this.ROWS; r++) {
      const s = sStart + r * this.STEP;
      road.at(s, a);
      const cx = Math.cos(a.th), sn = Math.sin(a.th), bx = a.x - ox, bz = a.z - oz;
      let i = r * 2 * 6;
      for (const d of [-7.6, 7.6]) {
        this.roadV[i++] = bx + cx * d; this.roadV[i++] = 0; this.roadV[i++] = bz - sn * d;
        this.roadV[i++] = s; this.roadV[i++] = d; this.roadV[i++] = a.th;
      }
      i = r * RK * 6;
      const fr = smooth(5.0, 11.0, jctDist(s));      // CARREFOUR : promenade à niveau de la route
      for (let j = 0; j < RK; j++) {
        const d = RP[j][0];
        this.rightV[i++] = bx + cx * d; this.rightV[i++] = RP[j][1] > 0 ? RP[j][1] * fr : RP[j][1]; this.rightV[i++] = bz - sn * d;
        this.rightV[i++] = s; this.rightV[i++] = d; this.rightV[i++] = a.th;
      }
      const ch = this.curbH(s);
      const lim = a.k < -1e-5 ? -0.85 / -a.k : -1e9;
      i = r * LK * 6;
      for (let j = 0; j < LK; j++) {
        const d = LP[j][0], dd = Math.max(d, lim);
        this.leftV[i++] = bx + cx * dd; this.leftV[i++] = LP[j][1] * ch; this.leftV[i++] = bz - sn * dd;
        this.leftV[i++] = s; this.leftV[i++] = d; this.leftV[i++] = a.th;
      }
    }
    // décor instancié
    this.nBoxes = 0; this.nPalms = 0; this.nPeople = 0; this.nCards = 0;
    /* >>> CASSE */ if (this.casse) this.casse.debut(); /* <<< CASSE */
    const b0 = Math.floor(sStart / CFG.block), b1 = Math.floor(sEnd / CFG.block);
    for (let b = b0; b <= b1; b++) { this.genLeft(b); this.genRight(b); }
    for (let row = 0; row < 2; row++) {
      const c = row === 0 ? CFG.palmA : CFG.palmB;
      for (let k = Math.ceil((sStart + 4) / c.sp); k <= Math.floor((sEnd - 4) / c.sp); k++) {
        const p = this.palm(row, k);
        if (jctDist(p.s) < 12) continue;               // CARREFOUR
        const la = (p.lean - 0.5) * 2.2, lb = (p.v - 0.5) * 1.6;
        this.addPalm(p.s, p.d, 0.16, p.h, p.v * 6.283, la, lb, row === 0 ? 0.95 : 1.12);
      }
    }
    for (let k = Math.ceil((sStart + 8) / 13); k < Math.floor((sEnd - 20) / 13); k++) {
      const p0 = this.palm(0, k), p1 = this.palm(0, k + 1);
      /* >>> CASSE */ this.objet('guirlande', (p0.s + p1.s) / 2, 9.4); /* <<< CASSE */
      for (let i = 1; i < 9; i++) {
        const t = i / 9;
        this.addBox(lerp(p0.s, p1.s, t), 9.4, 0.16 + 5.6 - 1.1 * Math.sin(Math.PI * t), 0.09, 0.11, 0.09, 5, [0.46, 0.30, 0.12], 0.5);
      }
      const ms = (p0.s + p1.s) / 2;
      /* >>> CASSE */ this.objet('jardiniere', ms, 8.60); /* <<< CASSE */
      this.addBox(ms, 8.60, 0.16, 2.4, 0.36, 0.56, 6, [0.58, 0.54, 0.48], 0.4);
      this.addBox(ms, 8.60, 0.48, 2.2, 0.30, 0.44, 7, [0.5, 0.5, 0.5], 0.13 + (k % 5) * 0.2);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    this.nCardsFixe = this.nCards;
    this.genPeople(time);
    this.builtS = sP; this.builtT = time; this.builtSens = sv;
  }

  addBox(s, d, y, sx, sy, sz, style, col, seed, p0 = 0, p1 = 0) {
    if (this.nBoxes >= MAXBOX || s < this.sStart - 40 || s > this.sEnd + 40) return;
    if (!this._jetee && d > 7.6 && d < 150 && jctDist(s) < (d < 19.6 ? 12 : 7.5 + sx * 0.5)) return;      // CARREFOUR : passage dégagé
    /* >>> CASSE objet déjà cassé : ses boîtes ne reviennent pas */ if (this._obj === 0) return; /* <<< CASSE */
    const a = this.road.at(s, this._a);
    const i = this.nBoxes++ * 16, B = this.boxes;
    B[i] = a.x + Math.cos(a.th) * d - this.origin.x; B[i + 1] = y; B[i + 2] = a.z - Math.sin(a.th) * d - this.origin.z; B[i + 3] = a.th;
    B[i + 4] = sx; B[i + 5] = sy; B[i + 6] = sz; B[i + 7] = style;
    B[i + 8] = col[0]; B[i + 9] = col[1]; B[i + 10] = col[2]; B[i + 11] = seed;
    B[i + 12] = s; B[i + 13] = d; B[i + 14] = p0; B[i + 15] = p1;
    /* >>> CASSE */ if (this._obj) this.casse.boite(this._obj, i, s, d); /* <<< CASSE */
  }
  addPalm(s, d, y, h, rot, leanX, leanZ, sc) {
    if (this.nPalms >= MAXPALM || s < this.sStart || s > this.sEnd) return;
    /* >>> CASSE palmier abattu : il ne revient pas */ if (this.casse && !this.casse.palmier(this.nPalms, s, d, y, h, rot, leanX, leanZ, sc)) return; /* <<< CASSE */
    const a = this.road.at(s, this._a);
    const i = this.nPalms++ * 8, P = this.palms;
    P[i] = a.x + Math.cos(a.th) * d - this.origin.x; P[i + 1] = y; P[i + 2] = a.z - Math.sin(a.th) * d - this.origin.z; P[i + 3] = h;
    P[i + 4] = rot; P[i + 5] = leanX; P[i + 6] = leanZ; P[i + 7] = sc;
  }
  // Un passant du décor, avec sa clé : ignoré s'il a été percuté ; noté dans la liste des proches s'il est près du joueur.
  addPieton(k, s, d, y, h, seed, vel) {
    if (this.pietonsPartis.has(k)) return;
    const proche = Math.abs(s - this.p.s - 30 * (this.sensVue || 1)) < 110, n0 = this.nPeople;
    this.addPerson(s, d, y, h, seed, vel);
    if (proche && this.nPeople > n0) {
      // les clients assis (petite taille, immobiles) gardent leur silhouette : les personnages en volume n'ont pas de pose assise
      const plat = vel === 0 && h < 1.45;
      this.pietons.push({ k, s, d, y, h, seed, vel, t0: this._tGen, perso: Math.floor(seed * 977) % 8, plat });
      if (!plat) this.people[n0 * 8 + 7] = 1;            // sa silhouette s'efface près de la caméra : un personnage en volume la remplace
    }
  }
  addPerson(s, d, y, h, seed, vel) {
    // >>> CASSE les personnes posées par le décor (terrasses, abribus, bar, volley, jetées) sont gardées à part et rendues avec les passants : on peut les percuter
    if (!this._gp && this.casse) { this.casse.poser(this._obj, s, d, y, h, seed); return; }
    // <<< CASSE
    if (this.nPeople >= MAXPPL || s < this.sStart + 2 || s > this.sEnd - 2) return;
    const a = this.road.at(s, this._a);
    const x = a.x + Math.cos(a.th) * d - this.origin.x, z = a.z - Math.sin(a.th) * d - this.origin.z;
    let i = this.nPeople++ * 8;
    const P = this.people;
    P[i] = x; P[i + 1] = y; P[i + 2] = z; P[i + 3] = h; P[i + 4] = seed; P[i + 5] = vel; P[i + 6] = a.th; P[i + 7] = 0;
    this.addCard(x, y, z, Math.min(h / Math.tan(CFG.sunEl), 9.5), 0.50, 0.40, vel, a.th);
  }
  addCard(x, y, z, len, wid, alpha, vel, th) {
    if (this.nCards >= MAXCARD) return;
    /* >>> CASSE l'ombre d'un objet cassé part avec lui */ if (this._obj === 0) return; if (this._obj) this.casse.carte(this._obj, this.nCards * 8); /* <<< CASSE */
    const i = this.nCards++ * 8, C = this.cards;
    C[i] = x; C[i + 1] = y; C[i + 2] = z; C[i + 3] = len; C[i + 4] = wid; C[i + 5] = alpha; C[i + 6] = vel; C[i + 7] = th;
  }

  genLeft(b) {
    const rng = mulberry32(b * 9973 + 17);
    const S0 = b * CFG.block, S1 = S0 + CFG.block;
    const dF = -14.2;
    let s = S0 + 1 + rng() * 3;
    for (let guard = 0; guard < 12; guard++) {
      let w = 15 + rng() * 15;
      if (s + w > S1 - 1) w = S1 - 1 - s;
      if (w < 11) break;
      const sc = s + w / 2;
      const cross = Math.round(sc / CFG.cross) * CFG.cross;
      if (Math.abs(sc - cross) < w / 2 + 9) { s += w + 2; continue; }
      const t = rng(), seed = rng();
      const col = PASTEL[Math.floor(rng() * PASTEL.length)];
      const acc = Math.floor(rng() * 6);
      const pale = col.map(c => lerp(c, 0.85, 0.45));
      if (t < 0.70) {
        const floors = 2 + Math.floor(rng() * 3);
        const H = floors * 3.3 + 0.9, depth = 14 + rng() * 6;
        /* >>> CASSE */ this.objet('immeuble', sc, dF); /* <<< CASSE */
        this.addBox(sc, dF - depth / 2, 0, w, H, depth, 0, col, seed, floors, acc);
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
        for (let f = 0; f < floors; f++) this.addBox(sc, dF + 0.42, f * 3.3 + 2.64, w - 1.0, 0.20, 0.95, 6, WHITE, 0.5);
        if (floors >= 2 && rng() < 0.65) {
          const nb = 1 + Math.floor(rng() * 2), iron = [0.05, 0.05, 0.055];
          for (let i = 0; i < nb; i++) {
            const bx = sc + (i - (nb - 1) / 2) * w * 0.46 + (rng() - 0.5) * 1.2;
            for (let f = 1; f < floors; f++) {
              const y = f * 3.3 + 0.62;
              this.addBox(bx, dF + 0.62, y, 2.9, 0.12, 1.24, 6, WHITE, 0.5);
              this.addBox(bx, dF + 1.22, y + 0.12, 2.9, 0.98, 0.04, 10, iron, 0.5);
              this.addBox(bx - 1.43, dF + 0.62, y + 0.12, 0.04, 0.98, 1.24, 10, iron, 0.5);
              this.addBox(bx + 1.43, dF + 0.62, y + 0.12, 0.04, 0.98, 1.24, 10, iron, 0.5);
            }
          }
        }
        if (rng() < 0.55) {
          const fw = 2.2 + rng() * 2.2, off = (rng() - 0.5) * w * 0.35;
          this.addBox(sc + off, dF + 0.15, 0, fw, H + 1.4 + rng() * 1.8, 1.1, 6, col.map((c, i) => lerp(c, [0.72, 0.30, 0.30, 0.25, 0.58, 0.55][(acc * 3 + i) % 6], 0.55)), rng());
        }
        /* >>> CASSE */ this.objet('marquise', sc, dF); /* <<< CASSE */
        if (rng() < 0.8) this.addBox(sc + (rng() - 0.5) * w * 0.2, dF + 1.15, 2.92, w * (0.35 + rng() * 0.3), 0.22, 2.3, 6, WHITE, rng());
        /* >>> CASSE */ this.objet('auvent', sc, dF); /* <<< CASSE */
        if (rng() < 0.6) this.addBox(sc - w * 0.25 + rng() * w * 0.5, dF + 0.80, 2.34, w * (0.25 + rng() * 0.2), 0.12, 1.5, 8, AWN[Math.floor(rng() * AWN.length)], rng());
        /* >>> CASSE */ this.objet('neon', sc, dF); /* <<< CASSE */
        if (rng() < 0.55) {
          const nc = NEON[Math.floor(rng() * NEON.length)], nx = sc + (rng() - 0.5) * w * 0.7;
          this.addBox(nx, dF + 0.12, 3.6, 0.12, Math.max(1.5, H - 5.2), 0.12, 5, nc, 0.5);
          if (rng() < 0.5) this.addBox(nx + 0.45, dF + 0.12, 3.6, 0.12, Math.max(1.5, H - 6.2), 0.12, 5, nc, 0.5);
        }
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
        for (let i = 0; i < 2; i++) this.addBox(sc + (rng() - 0.5) * w * 0.7, dF - depth * (0.25 + rng() * 0.5), H, 1.2 + rng() * 1.6, 0.8 + rng() * 0.8, 1.2 + rng() * 1.4, 6, [0.36, 0.35, 0.33], rng());
        /* >>> CASSE */ this.objet('enseigne', sc, dF); /* <<< CASSE */
        if (rng() < 0.6) {
          const nc = NEON[Math.floor(rng() * NEON.length)];
          this.addBox(sc + (rng() - 0.5) * w * 0.5, dF + 0.05, 3.05, 2.0 + rng() * 2.2, 0.42, 0.06, 5, nc.map(c => c * 0.42), 0.5);
        }
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
        this.addBox(sc + (rng() - 0.5) * w * 0.5, dF - depth * 0.3, H + 0.5, 0.10, 3.4 + rng() * 2.5, 0.10, 6, [0.20, 0.20, 0.20], rng());
        if (rng() < 0.45) this.addBox(sc - w * 0.3, dF - depth * 0.5, H, 2.0, 1.9, 2.0, 6, [0.30, 0.25, 0.20], rng());
        if (floors >= 3 && rng() < 0.4) this.addBox(sc, dF - depth * 0.5, H, w * 0.5, 2.7, depth * 0.5, 6, col, rng());
        this.addBox(sc + w * 0.18, dF - depth * 0.6, H, 3.0, 1.6, 3.0, 6, [0.32, 0.31, 0.30], rng());
      } else if (t < 0.88) {
        const floors = 6 + Math.floor(rng() * 5);
        const H = floors * 3.2 + 1.0, depth = 16 + rng() * 4;
        const c2 = [PASTEL[6], PASTEL[8], PASTEL[5], PASTEL[3], PASTEL[7]][Math.floor(rng() * 5)];
        /* >>> CASSE */ this.objet('immeuble', sc, dF - 1.5); /* <<< CASSE */
        this.addBox(sc, dF - 1.5 - depth / 2, 0, w, H, depth, 1, c2, seed, floors, acc);
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
        for (let f = 1; f < floors; f++) {
          this.addBox(sc, dF - 1.5 + 0.65, f * 3.2 - 0.02, w - 0.8, 0.24, 1.4, 6, WHITE, 0.5);
          this.addBox(sc, dF - 1.5 + 1.33, f * 3.2 + 0.22, w - 0.8, 1.0, 0.04, 10, [0.05, 0.05, 0.055], 0.5);
        }
        this.addBox(sc - w * 0.2, dF - 1.5 - depth * 0.5, H, w * 0.3, 2.6, depth * 0.4, 6, c2, rng());
        if (rng() < 0.5) {
          this.addBox(sc + w * 0.1, dF - 2.2, H + 1.3, w * 0.5, 3.0, 0.24, 8, AWN[Math.floor(rng() * AWN.length)], rng());
          for (const o of [-0.2, 0.2]) this.addBox(sc + w * (0.1 + o), dF - 2.5, H, 0.14, 1.4, 0.14, 6, [0.15, 0.15, 0.15], 0.2);
        }
        /* >>> CASSE */ this.objet('auvent', sc, dF - 1.5); /* <<< CASSE */
        this.addBox(sc, dF - 1.5 + 0.9, 2.55, w * 0.8, 0.12, 1.7, 8, AWN[Math.floor(rng() * AWN.length)], rng());
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
      } else {
        const n = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) this.addPalm(s + 2 + rng() * (w - 4), -15 - rng() * 9, this.curbH(sc), 7 + rng() * 5, rng() * 6.28, (rng() - 0.5) * 1.6, (rng() - 0.5) * 1.6, 0.85 + rng() * 0.2);
        this.addBox(sc, dF - 9, 0, w * 0.6, 0.5, 9, 6, [0.20, 0.19, 0.18], rng());
      }
      // muret pastel, haies, petit palmier de jardin
      const gap = 1.4 + rng() * 1.2, wl = w / 2 - gap - 0.4;
      const terrasse = t < 0.70 && rng() < 0.5;
      if (terrasse) {
        // terrasse de café : parasols crème, tables, chaises, clients assis, bacs de verdure aux deux bouts
        const yc = this.curbH(sc), nt = Math.max(2, Math.floor((w - 3) / 3.6));
        for (let i = 0; i < nt; i++) {
          const ts = s + 1.8 + (i + 0.5) * (w - 3.6) / nt, td = -11.55 + (rng() - 0.5) * 0.5;
          /* >>> CASSE */ this.objet('parasolT', ts, td); /* <<< CASSE */
          this.addBox(ts, td, yc, 0.06, 2.35, 0.06, 6, [0.10, 0.10, 0.10], 0.2);
          this.addBox(ts, td, yc + 2.28, 2.9, 0.62, 2.9, 9, [0.78, 0.72, 0.60], 0.35);
          /* >>> CASSE */ this.objet('table', ts, td); /* <<< CASSE */
          this.addBox(ts, td, yc, 0.78, 0.74, 0.78, 6, [0.10, 0.085, 0.07], 0.2);
          for (const sg of [-1, 1]) {
            /* >>> CASSE */ this.objet('chaise', ts + sg * 0.78, td); /* <<< CASSE */
            this.addBox(ts + sg * 0.78, td, yc, 0.42, 0.84, 0.42, 6, [0.16, 0.12, 0.09], 0.2);
            if (rng() < 0.75) this.addPerson(ts + sg * 0.80, td + 0.02, yc, 1.30 + rng() * 0.08, rng(), 0);
          }
          const a = this.road.at(ts, this._a);
          /* >>> CASSE */ this.objet('parasolT', ts, td); /* <<< CASSE */
          this.addCard(a.x + Math.cos(a.th) * td - this.origin.x, yc + 0.01, a.z - Math.sin(a.th) * td - this.origin.z, 9.0, 2.7, 0.36, 0, a.th);
        }
        /* >>> CASSE */ this.objet('bac', s + 0.7, -11.55); /* <<< CASSE */
        this.addBox(s + 0.7, -11.55, yc, 0.55, 0.95, 2.4, 7, col, rng());
        /* >>> CASSE */ this.objet('bac', s + w - 0.7, -11.55); /* <<< CASSE */
        this.addBox(s + w - 0.7, -11.55, yc, 0.55, 0.95, 2.4, 7, col, rng());
        /* >>> CASSE */ this.objet('auventT', sc, dF); /* <<< CASSE */
        this.addBox(sc, dF + 0.72, 2.40, w * 0.86, 0.12, 1.5, 8, AWN[Math.floor(rng() * AWN.length)], rng());
      } else if (wl > 1.5) {
        /* >>> CASSE */ this.objet('muretJ', sc - gap - wl / 2, -12.95); /* <<< CASSE */
        this.addBox(sc - gap - wl / 2, -12.95, this.curbH(sc), wl, 0.92, 0.26, 6, pale, rng());
        /* >>> CASSE */ this.objet('muretJ', sc + gap + wl / 2, -12.95); /* <<< CASSE */
        this.addBox(sc + gap + wl / 2, -12.95, this.curbH(sc), wl, 0.92, 0.26, 6, pale, rng());
        /* >>> CASSE */ this.objet('haie', sc - gap - wl / 2, -13.62); /* <<< CASSE */
        this.addBox(sc - gap - wl / 2, -13.62, this.curbH(sc), wl * (0.5 + rng() * 0.45), 1.15 + rng() * 0.5, 0.95, 7, col, rng());
        /* >>> CASSE */ this.objet('haie', sc + gap + wl / 2, -13.62); /* <<< CASSE */
        if (rng() < 0.8) this.addBox(sc + gap + wl * (0.3 + rng() * 0.3), -13.62, this.curbH(sc), wl * 0.45, 1.0 + rng() * 0.7, 0.95, 7, col, rng());
        /* >>> CASSE */ this.objet(); /* <<< CASSE */
      }
      /* >>> CASSE */ this.objet(); /* <<< CASSE */
      if (rng() < 0.5) this.addPalm(s + w + 0.8, -13.4, this.curbH(sc), 5.5 + rng() * 4.5, rng() * 6.28, (rng() - 0.5) * 1.4, (rng() - 0.5) * 1.4, 0.8);
      s += w + 1.5 + rng() * 4;
      if (s > S1 - 11) break;
    }
    // tours de la deuxième et de la troisième ligne
    const n2 = 1 + (rng() < 0.65 ? 1 : 0);
    for (let i = 0; i < n2; i++) {
      const sc = S0 + (i + 0.2 + rng() * 0.6) * CFG.block / n2;
      const floors = 14 + Math.floor(rng() * 20), style = rng() < 0.5 ? 2 : 3;
      const w = 22 + rng() * 14, depth = 20 + rng() * 6, H = floors * (style === 2 ? 3.6 : 3.3) + 2;
      const dC = -38 - rng() * 12 - depth / 2;
      this.addBox(sc, dC, 0, w, H, depth, style, style === 2 ? TOWER[Math.floor(rng() * TOWER.length)] : WHITE, rng(), floors, 0);
      this.addBox(sc, dC, H, w * 0.35, 3.5, depth * 0.4, 6, [0.42, 0.41, 0.39], rng());
    }
    const n3 = 1 + (rng() < 0.5 ? 1 : 0);
    for (let i = 0; i < n3; i++) {
      const sc = S0 + rng() * CFG.block;
      const floors = 18 + Math.floor(rng() * 26), style = rng() < 0.6 ? 2 : 3;
      const w = 26 + rng() * 16, depth = 24 + rng() * 8, H = floors * 3.5 + 2;
      this.addBox(sc, -95 - rng() * 120, 0, w, H, depth, style, style === 2 ? TOWER[Math.floor(rng() * TOWER.length)] : WHITE, rng(), floors, 0);
    }
    // parcmètres, bornes à incendie, feux aux carrefours
    for (let s2 = Math.ceil(S0 / 8) * 8; s2 < S1; s2 += 8) {
      const cs = Math.abs(((s2 + 240) % 480 + 480) % 480 - 240);
      if (cs < 11) continue;
      const y = this.curbH(s2);
      /* >>> CASSE */ this.objet('parcmetre', s2 + 2, -8.18); /* <<< CASSE */
      this.addBox(s2 + 2, -8.18, y, 0.07, 1.12, 0.07, 6, [0.07, 0.075, 0.08], 0.3);
      this.addBox(s2 + 2, -8.18, y + 1.12, 0.17, 0.24, 0.13, 6, [0.22, 0.23, 0.24], 0.3);
      /* >>> CASSE */ this.objet('borne', s2 + 5, -8.35); /* <<< CASSE */
      if (((s2 / 8) % 7 + 7) % 7 === 3) this.addBox(s2 + 5, -8.35, y, 0.26, 0.64, 0.26, 6, [0.42, 0.05, 0.04], 0.3);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    const crossS = Math.round((S0 + 60) / CFG.cross) * CFG.cross;
    if (crossS >= S0 && crossS < S1) {
      for (const side of [-1, 1]) {
        const sp = crossS + 8.6 * side * -1;
        /* >>> CASSE */ this.objet('feu', sp, 8.45 * side); /* <<< CASSE */
        this.addBox(sp, 8.45 * side, 0.16 * (side > 0 ? 1 : 0), 0.20, 6.3, 0.20, 6, [0.07, 0.075, 0.08], 0.2);
        this.addBox(sp, 4.85 * side, 6.05, 0.14, 0.14, 7.2, 6, [0.07, 0.075, 0.08], 0.2);
        for (const dd of [5.5, 1.9]) {
          this.addBox(sp, dd * side, 5.05, 0.30, 1.0, 0.34, 6, [0.035, 0.035, 0.035], 0.2);
          this.addBox(sp + 0.17 * side, dd * side, 5.12, 0.04, 0.20, 0.20, 5, [0.10, 1.0, 0.45], 0.2, 1);
        }
      }
      /* >>> CASSE */ this.objet(); /* <<< CASSE */
    }
    // abribus vitré tous les 240 m, boîtes aux lettres
    if (((b % 2) + 2) % 2 === 1) {
      const s2 = S0 + 30, y = this.curbH(s2);
      /* >>> CASSE */ this.objet('abribus', s2, -9.3); /* <<< CASSE */
      for (const o of [-1.9, 1.9]) this.addBox(s2 + o, -8.9, y, 0.08, 2.4, 0.08, 6, [0.10, 0.10, 0.11], 0.2);
      this.addBox(s2, -9.1, y + 2.4, 4.3, 0.10, 1.7, 6, [0.14, 0.15, 0.16], 0.2);
      this.addBox(s2, -9.75, y + 0.3, 4.0, 2.0, 0.05, 11, [0.3, 0.35, 0.36], 0.2);
      this.addBox(s2, -9.5, y, 2.6, 0.45, 0.40, 6, WOOD, 0.3);
      this.addPerson(s2 - 0.6, -9.2, y, 1.7, 0.31 + (b % 7) * 0.09, 0);
      this.addPerson(s2 + 1.1, -9.0, y, 1.62, 0.77 - (b % 5) * 0.11, 0);
    }
    /* >>> CASSE */ this.objet('boiteLettres', S0 + 77, -8.5); /* <<< CASSE */
    if (((b % 3) + 3) % 3 === 0) this.addBox(S0 + 77, -8.5, this.curbH(S0 + 77), 0.52, 1.15, 0.52, 6, [0.04, 0.10, 0.30], 0.3);
    // réverbères côté ville
    for (let s2 = Math.ceil(S0 / 40) * 40; s2 < S1; s2 += 40) {
      const cs = Math.abs(((s2 + 240) % 480 + 480) % 480 - 240);
      if (cs < 12) continue;
      /* >>> CASSE */ this.objet('lampadaire', s2 + 6, -8.35); /* <<< CASSE */
      this.addBox(s2 + 6, -8.35, this.curbH(s2), 0.16, 7.6, 0.16, 6, [0.10, 0.11, 0.11], 0.3);
      this.addBox(s2 + 6, -7.45, this.curbH(s2) + 7.5, 0.12, 0.12, 2.0, 6, [0.10, 0.11, 0.11], 0.3);
      this.addBox(s2 + 6, -6.55, this.curbH(s2) + 7.38, 0.34, 0.12, 0.60, 6, [0.55, 0.54, 0.50], 0.3);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
  }

  genRight(b) {
    const rng = mulberry32(b * 7127 + 5);
    const S0 = b * CFG.block;
    // bancs et corbeilles sur la promenade
    for (let i = 0; i < 3; i++) {
      const s = S0 + 12 + i * 40 + rng() * 10;
      /* >>> CASSE */ this.objet('banc', s, 18.45); /* <<< CASSE */
      this.addBox(s, 18.35, 0.16, 1.9, 0.46, 0.50, 6, WOOD, rng());
      this.addBox(s, 18.62, 0.16, 1.9, 0.92, 0.08, 6, WOOD, rng());
      /* >>> CASSE */ this.objet('corbeille', s + 2.2, 18.4); /* <<< CASSE */
      if (rng() < 0.6) this.addBox(s + 2.2, 18.4, 0.16, 0.5, 0.85, 0.5, 6, [0.10, 0.16, 0.14], rng());
    }
    // poste de secours pastel, une fois par bloc pair
    if (((b % 2) + 2) % 2 === 0) {
      const s = S0 + 60 + rng() * 20, d = 44 + rng() * 6, y = beachY(d);
      const col = PASTEL[Math.floor(rng() * PASTEL.length)];
      /* >>> CASSE */ this.objet('poste', s, d); /* <<< CASSE */
      for (const [ds, dd] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) this.addBox(s + ds, d + dd, y, 0.16, 1.7, 0.16, 6, WOOD, 0.2);
      this.addBox(s, d, y + 1.7, 3.2, 0.14, 3.2, 6, WHITE, 0.4);
      this.addBox(s, d, y + 1.84, 2.5, 2.0, 2.5, 6, col, 0.6);
      this.addBox(s, d, y + 3.84, 3.3, 0.16, 3.3, 6, WHITE, 0.5);
      this.addBox(s, d - 2.6, y + 0.85, 1.0, 0.10, 2.4, 6, WOOD, 0.1);
    }
    // parasols, transats, serviettes
    const n = 13 + Math.floor(rng() * 9);
    for (let i = 0; i < n; i++) {
      const s = S0 + rng() * CFG.block, d = 26 + rng() * 38, y = beachY(d);
      const uc = UMB[Math.floor(rng() * UMB.length)];
      /* >>> CASSE */ this.objet('parasol', s, d); /* <<< CASSE */
      this.addBox(s, d, y, 0.05, 2.0, 0.05, 6, [0.5, 0.5, 0.5], 0.1);
      this.addBox(s, d, y + 1.95, 2.4, 0.55, 2.4, 9, uc, rng());
      /* >>> CASSE */ this.objet('transat', s - 0.7, d + 0.5); /* <<< CASSE */
      this.addBox(s - 0.7, d + 0.5, y + 0.02, 0.62, 0.30, 1.9, 6, WHITE, rng());
      /* >>> CASSE */ this.objet('transat', s + 0.7, d + 0.5); /* <<< CASSE */
      if (rng() < 0.7) this.addBox(s + 0.7, d + 0.5, y + 0.02, 0.62, 0.30, 1.9, 6, WHITE, rng());
      /* >>> CASSE */ this.objet('serviette', s, d + 3); /* <<< CASSE */
      if (rng() < 0.6) this.addBox(s + (rng() - 0.5) * 5, d + 2.5 + rng() * 2, y + 0.01, 0.9, 0.03, 1.8, 8, UMB[Math.floor(rng() * UMB.length)], rng());
      const a = this.road.at(s, this._a);
      /* >>> CASSE */ this.objet('parasol', s, d); /* <<< CASSE */
      this.addCard(a.x + Math.cos(a.th) * d - this.origin.x, y + 0.02, a.z - Math.sin(a.th) * d - this.origin.z, 9.0, 2.2, 0.34, 0, a.th);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    // muret entre la promenade et le sable, avec un passage tous les 60 m
    for (let i = 0; i < 10; i++) {
      if (i % 5 === 2) continue;
      this.addBox(S0 + i * 12 + 6, 19.42, -0.20, 11.7, 0.74, 0.32, 6, [0.62, 0.57, 0.51], 0.3 + i * 0.05);
    }
    // lampadaires bas côté mer
    for (let i = 0; i < 5; i++) {
      const s = S0 + i * 24 + 9;
      /* >>> CASSE */ this.objet('lampe', s, 18.95); /* <<< CASSE */
      this.addBox(s, 18.95, 0.16, 0.10, 3.5, 0.10, 6, [0.08, 0.085, 0.09], 0.3);
      this.addBox(s, 18.95, 3.62, 0.36, 0.36, 0.36, 6, [0.78, 0.76, 0.70], 0.3);
    }
    // kiosque pastel à auvent rayé, un bloc sur deux
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    if (((b % 2) + 2) % 2 === 1) {
      const k = Math.round((S0 + 60) / CFG.palmB.sp), s = k * CFG.palmB.sp + CFG.palmB.sp / 2;
      const col = PASTEL[Math.floor(rng() * PASTEL.length)], ac = AWN[Math.floor(rng() * AWN.length)];
      /* >>> CASSE */ this.objet('kiosque', s, 17.3); /* <<< CASSE */
      this.addBox(s, 17.3, 0.16, 3.4, 2.5, 2.4, 6, col, 0.6);
      this.addBox(s, 17.3, 2.66, 3.9, 0.16, 2.9, 6, WHITE, 0.5);
      this.addBox(s, 15.55, 2.18, 3.6, 0.10, 1.3, 8, ac, 0.4);
      this.addBox(s, 16.02, 1.02, 3.0, 0.08, 0.5, 6, WOOD, 0.4);
      this.addBox(s, 16.12, 1.25, 2.6, 1.0, 0.06, 6, [0.05, 0.05, 0.055], 0.4);
    }
    // râtelier de planches de surf au pied de la promenade
    if (rng() < 0.75) {
      const s = S0 + 18 + rng() * 80;
      /* >>> CASSE */ this.objet('planches', s, 21.5); /* <<< CASSE */
      this.addBox(s, 21.4, -0.24, 4.4, 1.05, 0.08, 6, WOOD, 0.3);
      for (let i = 0; i < 6; i++) this.addBox(s - 1.85 + i * 0.74, 21.7, -0.26, 0.52, 2.15, 0.07, 6, UMB[(i + ((b % 6) + 6)) % 6], 0.3 + i * 0.1);
    }
    // mâts à fanion
    for (let i = 0; i < 2; i++) {
      const s = S0 + 28 + i * 62 + rng() * 6, d = 22.5 + rng() * 2, y = beachY(d);
      /* >>> CASSE */ this.objet('mat', s, d); /* <<< CASSE */
      this.addBox(s, d, y, 0.07, 5.6, 0.07, 6, [0.72, 0.72, 0.70], 0.2);
      this.addBox(s - 0.55, d, y + 4.75, 1.05, 0.62, 0.03, 6, UMB[Math.floor(rng() * UMB.length)], 0.5);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    // cerfs-volants au-dessus de la plage
    if (rng() < 0.65) {
      const nk = 1 + Math.floor(rng() * 3);
      for (let i = 0; i < nk; i++) {
        const s = S0 + rng() * CFG.block, d = 38 + rng() * 55, h = 16 + rng() * 24, kc = UMB[Math.floor(rng() * UMB.length)];
        this.addBox(s, d, h, 0.04, 1.5, 1.3, 6, kc, 0.5);
        for (let j = 1; j < 6; j++) this.addBox(s - j * 0.45, d - j * 0.30, h - j * 0.70, 0.04, 0.20, 0.20, 6, kc, 0.5);
      }
    }
    // terrain de volley
    if (((b % 3) + 3) % 3 === 1) {
      const s = S0 + 34 + rng() * 40, d = 36 + rng() * 6, y = beachY(d);
      /* >>> CASSE */ this.objet('volley', s, d); /* <<< CASSE */
      for (const o of [-4.6, 4.6]) this.addBox(s + o, d, y, 0.10, 2.5, 0.10, 6, [0.70, 0.70, 0.68], 0.2);
      this.addBox(s, d, y + 1.45, 9.2, 1.0, 0.03, 10, [0.80, 0.80, 0.78], 0.5);
      /* >>> CASSE */ this.objet(); /* <<< CASSE */
      for (let i = 0; i < 4; i++) this.addPerson(s + (i < 2 ? -2.6 : 2.6) + rng(), d + (i % 2 ? 2.2 : -2.2), y, 1.62 + rng() * 0.25, rng(), 0);
    }
    // catamarans posés sur le sable
    if (rng() < 0.55) {
      const s = S0 + rng() * CFG.block, d = 61 + rng() * 5, y = beachY(d), sc = UMB[Math.floor(rng() * UMB.length)];
      /* >>> CASSE */ this.objet('catamaran', s, d); /* <<< CASSE */
      for (const o of [-1.0, 1.0]) this.addBox(s, d + o, y, 5.4, 0.48, 0.42, 6, WHITE, 0.4);
      this.addBox(s, d, y + 0.48, 2.2, 0.06, 2.4, 6, [0.10, 0.10, 0.12], 0.4);
      this.addBox(s + 0.6, d, y + 0.5, 0.09, 7.6, 0.09, 6, [0.70, 0.70, 0.70], 0.4);
      this.addBox(s - 0.9, d, y + 1.3, 2.9, 6.0, 0.10, 9, sc, 0.4);
    }
    // bar de plage à toit de paille, un bloc sur deux
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    if (((b % 2) + 2) % 2 === 0) {
      const s = S0 + 96 + rng() * 14, d = 27.5, y = beachY(d);
      /* >>> CASSE */ this.objet('bar', s, d); /* <<< CASSE */
      for (const [a1, a2] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) this.addBox(s + a1, d + a2, y, 0.16, 2.5, 0.16, 6, WOOD, 0.2);
      this.addBox(s, d, y + 2.45, 6.0, 1.9, 6.0, 9, [0.50, 0.40, 0.22], 0.7);
      this.addBox(s, d, y, 3.4, 1.05, 3.4, 6, WOOD, 0.5);
      this.addBox(s, d, y + 1.05, 3.8, 0.08, 3.8, 6, [0.20, 0.14, 0.09], 0.5);
      for (let i = 0; i < 3; i++) this.addPerson(s - 2.4 + i * 1.2, d - 2.4, y, 1.6 + rng() * 0.25, rng(), 0);
      for (let i = 0; i < 6; i++) this.addBox(s - 2.6 + i * 1.04, d - 3.0, y + 2.35 - 0.25 * Math.sin(Math.PI * i / 5), 0.10, 0.12, 0.10, 5, [0.46, 0.30, 0.12], 0.5);
    }
    /* >>> CASSE */ this.objet(); /* <<< CASSE */
    // >>> CARREFOUR jetée carrossable dans l'axe de la rue : tablier, pilotis, garde-corps, lampadaires, pavillon au bout
    if (((b % 8) + 8) % 8 === 0 && b >= 8) {
      const s = S0, L = 124, d0 = 19.2, dm = d0 + L / 2, gris = [0.105, 0.100, 0.096];
      this._jetee = true;
      this.addBox(s, dm, -0.42, 10.6, 0.42, L, 6, gris, 0.35);
      for (const o of [-5.15, 5.15]) {
        this.addBox(s + o, dm, 0.0, 0.30, 0.14, L, 6, [0.46, 0.44, 0.41], 0.4);
        this.addBox(s + o, dm, 0.14, 0.05, 0.95, L, 10, [0.78, 0.77, 0.73], 0.5);
      }
      for (let i = 0; i < 9; i++) for (const o of [-4.5, 4.5]) this.addBox(s + o, 30 + i * 14, -3.6, 0.42, 3.2, 0.42, 6, [0.22, 0.20, 0.18], 0.3);
      for (let i = 0; i < 6; i++) {
        const o = i % 2 ? -4.85 : 4.85, d = 30 + i * 20;
        /* >>> CASSE */ this.objet('lampe', s + o, d); /* <<< CASSE */
        this.addBox(s + o, d, 0.14, 0.10, 4.4, 0.10, 6, [0.08, 0.085, 0.09], 0.3);
        this.addBox(s + o * 0.94, d, 4.5, 0.34, 0.30, 0.34, 5, [0.60, 0.44, 0.20], 0.3);
      }
      /* >>> CASSE */ this.objet(); /* <<< CASSE */
      // ligne médiane
      for (let i = 0; i < 20; i++) this.addBox(s, 24 + i * 6, 0.0, 0.12, 0.012, 2.6, 6, [0.50, 0.49, 0.46], 0.4);
      // plate-forme du bout et pavillon
      const de = d0 + L + 11;
      this.addBox(s, de, -0.42, 30, 0.42, 22, 6, gris, 0.35);
      for (const [o, q] of [[-13, -9], [13, -9], [-13, 9], [13, 9], [0, 9]]) this.addBox(s + o, de + q, -3.8, 0.5, 3.4, 0.5, 6, [0.22, 0.20, 0.18], 0.3);
      for (const o of [-14.9, 14.9]) this.addBox(s + o, de, 0.0, 0.05, 1.0, 22, 10, [0.78, 0.77, 0.73], 0.5);
      this.addBox(s, de + 10.9, 0.0, 30, 1.0, 0.05, 10, [0.78, 0.77, 0.73], 0.5);
      for (const o of [-10.2, 10.2]) this.addBox(s + o, de - 10.9, 0.0, 9.4, 1.0, 0.05, 10, [0.78, 0.77, 0.73], 0.5);
      this.addBox(s, de + 5.5, 0.0, 12, 3.4, 7, 6, WHITE, 0.6);
      this.addBox(s, de + 5.5, 3.4, 14, 1.9, 9, 9, AWN[((b % 5) + 5) % 5], 0.5);
      this.addBox(s, de + 1.9, 2.5, 12.4, 0.10, 1.6, 8, AWN[((b % 4) + 4) % 4], 0.4);
      for (let i = 0; i < 4; i++) this.addPerson(s - 9 + i * 6 + rng() * 2, de - 6 + rng() * 3, 0.0, 1.6 + rng() * 0.25, rng(), 0);
      this._jetee = false;
    }
    // <<< CARREFOUR
    // jetée sur pilotis, tous les 1200 m
    if (((b % 10) + 10) % 10 === 4) {
      const s = S0 + 60;
      this.addBox(s, 24.6, -0.30, 5.0, 0.30, 11.2, 6, WOOD, 0.4);
      this.addBox(s, 105, -0.30, 5.0, 0.30, 150, 6, WOOD, 0.4);
      for (let i = 0; i < 9; i++) for (const o of [-2.1, 2.1]) this.addBox(s + o, 40 + i * 17, -3.2, 0.32, 2.9, 0.32, 6, [0.20, 0.17, 0.14], 0.3);
      for (const o of [-2.46, 2.46]) this.addBox(s + o, 105, 0.0, 0.05, 1.0, 150, 10, [0.75, 0.74, 0.70], 0.5);
      this.addBox(s, 171, 0.0, 9.0, 3.2, 12.0, 6, WHITE, 0.6);
      this.addBox(s, 171, 3.2, 11.0, 2.2, 14.0, 9, AWN[((b % 5) + 5) % 5], 0.5);
      for (let i = 0; i < 12; i++) this.addBox(s - 2.35, 34 + i * 12, 1.0, 0.10, 0.12, 0.10, 5, [0.46, 0.30, 0.12], 0.5);
      for (let i = 0; i < 9; i++) this.addPerson(s + (rng() - 0.5) * 3.4, 34 + rng() * 120, 0.0, 1.58 + rng() * 0.3, rng(), 0);
    }
    // voiliers au large
    if (rng() < 0.45) {
      const s = S0 + rng() * CFG.block, d = 240 + rng() * 620;
      this.addBox(s, d, -1.95, 7.0, 1.1, 2.3, 6, WHITE, 0.4);
      this.addBox(s + 0.6, d, -0.9, 3.8, 10.5, 0.22, 9, WHITE, 0.4);
      this.addBox(s - 2.2, d, -0.9, 2.4, 7.5, 0.20, 9, [0.75, 0.72, 0.66], 0.4);
    }
  }

  genPeople(time) {
    const G = 2400;
    this.pietons.length = 0; this._tGen = time;
    /* >>> CASSE */ this._gp = true; this._obj = null; /* <<< CASSE */
    const g0 = Math.floor(this.sStart / G), g1 = Math.floor(this.sEnd / G);
    for (let g = g0; g <= g1; g++) {
      const rng = mulberry32(g * 331 + 7);
      for (let i = 0; i < 430; i++) {
        const u0 = rng() * G, zone = rng(), seed = rng(), h = 1.56 + rng() * 0.34;
        const sp = (1.05 + rng() * 0.6) * (rng() < 0.5 ? 1 : -1) * (rng() < 0.12 ? 2.4 : 1);   // quelques coureurs
        const lat = rng();
        const s = g * G + (((u0 + sp * time) % G) + G) % G;
        if (s < this.sStart + 2 || s > this.sEnd - 2) continue;
        const duo = seed > 0.55;
        if (zone < 0.34) {
          const dd = -(8.5 + lat * 1.5), k = g * 8192 + i * 4;
          this.addPieton(k, s, dd, this.curbH(s), h, seed, sp);
          if (duo) this.addPieton(k + 1, s + 0.2, dd - 0.62, this.curbH(s), 1.56 + seed * 0.3, seed * 0.77 + 0.11, sp);
        } else {
          const dd = 11.2 + lat * 4.0, k = g * 8192 + i * 4;
          this.addPieton(k, s, dd, this.sol(s, dd), h, seed, sp);
          if (duo) this.addPieton(k + 1, s - 0.15, dd + 0.64, this.sol(s, dd + 0.64), 1.56 + seed * 0.3, seed * 0.77 + 0.11, sp);
          if (seed > 0.86) this.addPieton(k + 2, s + 0.3, dd + 1.25, this.sol(s, dd + 1.25), 1.30 + seed * 0.3, seed * 0.53 + 0.2, sp);
        }
      }
      // gens sur la plage, immobiles
      for (let i = 0; i < 620; i++) {
        const s = g * G + rng() * G, d = 24 + rng() * 44, seed = rng(), h = 1.5 + rng() * 0.36;
        const walk = rng() < 0.18 ? (rng() < 0.5 ? 0.9 : -0.9) : 0;
        if (s < this.sStart + 2 || s > this.sEnd - 2) continue;
        this.addPieton(g * 8192 + 4096 + i, s, walk ? 66 + (d - 24) * 0.1 : d, beachY(walk ? 66 + (d - 24) * 0.1 : d), h, seed, walk);
      }
    }
    /* >>> CASSE les personnes posées par le décor, à chaque reconstruction */ if (this.casse) this.casse.occupants(); this._gp = false; /* <<< CASSE */
  }

  // voitures garées le long du trottoir côté ville, toujours aux mêmes places
  parkedNear(out) {
    const p = this.p;
    out.length = 0;
    const sv = this.sensVue || 1, a0 = sv > 0 ? p.s - 260 : p.s - 1400, a1 = sv > 0 ? p.s + 1400 : p.s + 260;      // DEUX SENS ; DERRIÈRE
    for (let k = Math.floor(a0 / 6.6); k <= Math.floor(a1 / 6.6); k++) {
      if (hashN(k * 3.17 + 11) > 0.55) continue;
      const s = k * 6.6 + 3.3;
      // >>> CRASH voiture garée arrachée de sa place
      if (this.crash && this.crash.parkedGone.has(k)) continue;
      // <<< CRASH
      if (Math.abs(((s + 240) % 480 + 480) % 480 - 240) < 13) continue;
      out.push({ s, d: -6.40 + (hashN(k * 1.3) - 0.5) * 0.18, paint: Math.floor(hashN(k * 7.7) * CAR_PAINTS.length), shape: Math.floor(hashN(k * 5.1) * 4) });
    }
    return out;
  }

  // --- voiture du joueur ---
  step(dt, input) {
    const p = this.p, a = this.road.at(p.s, this._a);
    // >>> DEUX SENS on peut rouler dans les deux sens du boulevard : « sens » dit lequel (cap à plus de 90° de la route : vers le début).
    // Le volant, l'assistance de file et le changement de file travaillent dans le repère de ce sens (cap « rel » autour de 0 ou de π).
    const base = Math.abs(p.yaw) > Math.PI / 2 ? (p.yaw > 0 ? Math.PI : -Math.PI) : 0, sens = base ? -1 : 1;
    p.sens = sens;
    // le monde se charge dans le sens où l'on regarde, avec un peu d'hystérésis pour ne pas tout rebâtir à chaque hésitation
    // <<< DEUX SENS
    // >>> CRASH voiture en perdition : c'est le module crash qui la déplace (son cap n'a plus de sens : on garde le sens de marche d'avant)
    if (this.crash && this.crash.playerDyn) { this.stepTraffic(dt); this.stepCross(dt); this.stepRagdolls(dt); return; }
    // <<< CRASH
    const cy0 = Math.cos(p.yaw);      // DEUX SENS : sens où l'on regarde, avec hystérésis
    if ((this.sensVue || 1) > 0 && cy0 < -0.2) this.sensVue = -1; else if ((this.sensVue || 1) < 0 && cy0 > 0.2) this.sensVue = 1;
    const cruise = this.cruise || 21, VREC = 9;
    let acc;
    // >>> RECUL à l'arrêt, frein tenu un instant : marche arrière (jusqu'à 32 km/h) ; en marche arrière, l'accélérateur freine
    if (input.rev && input.brake > 0 && p.v <= 0.3) this.tArret = (this.tArret || 0) + dt; else this.tArret = 0;
    const recule = p.v < -0.05 || this.tArret > 0.35;
    // >>> DEMI-TOUR cap par rapport au sens de marche ; « glisse » : frein à main tiré en roulant (voir CONDUITE) ;
    // « demiTour » : un demi-tour est en cours (au pas, très de biais, ou en glisse) et le reste tant que la voiture n'est pas redressée
    const relD = Math.atan2(Math.sin(p.yaw - base), Math.cos(p.yaw - base));
    const glisse = !recule && input.hand > 0 && p.v > 2.5;
    if (Math.abs(p.v) < 6 || (Math.abs(relD) > 0.8 && Math.abs(p.v) < 12) || glisse) this.demiTour = true;
    else if (Math.abs(relD) < 0.25 || (Math.abs(p.v) > 16 && Math.abs(relD) < 0.6)) this.demiTour = false;      // (vite mais encore très de travers : on attend, sinon le bord la retournait d'un coup)
    // <<< DEMI-TOUR
    // >>> BOÎTE cinq rapports, couple selon le régime, coupure pendant le passage du rapport, résistance de l'air
    const B = BOITE, av = Math.abs(p.v), drag = 0.15 + 0.00038 * av * av;
    if (p.shiftT > 0) p.shiftT = Math.max(0, p.shiftT - dt);
    let g = p.gear || 1;
    // RÉGIME la pédale vue par la boîte : elle monte tout de suite, mais redescend en une seconde environ. Lever le pied ne fait donc plus
    // passer le rapport supérieur à l'instant (le régime tombait de 5000 à 3000 tr/min d'une image à l'autre) : la boîte attend un peu.
    const charge0 = input.brake > 0 ? 0 : (input.gas || 0);
    p.chargeL = p.chargeL === undefined ? charge0 : p.chargeL + (charge0 - p.chargeL) * (1 - Math.exp(-dt * (charge0 > p.chargeL ? 10 : 1.4)));
    if (recule) g = 0;
    else {
      if (g < 1) g = 1;
      if (!p.shiftT) {
        // BOÎTE automatique selon la pédale : en croisière on passe tôt (moteur calme), à fond on monte haut dans les tours,
        // et un grand coup d'accélérateur à bas régime fait rétrograder (kickdown)
        const charge = charge0, cL = p.chargeL, monte = cL > 0.6 ? B.monte : cL > 0.05 ? 4600 : 3100, descend = cL > 0.6 ? B.descend : 1500;
        if (g < B.vTop.length && regime(av, g) > monte && regime(av, g + 1) > 1300) { g++; p.shiftT = B.tMonte; p.passage = (p.passage || 0) + 1; }
        else if (g > 1 && (regime(av, g) < descend || (charge > 0.8 && regime(av, g) < 3400 && regime(av, g - 1) < 6000))) { g--; p.shiftT = B.tDescend; p.passage = (p.passage || 0) + 1; }
      }
    }
    p.gear = g;
    const rpmT = g === 0 ? 900 + 4800 * Math.min(1, av / VREC) : Math.max(900, Math.min(B.limite, regime(av, g)));
    // RÉGIME le moteur a de l'inertie : le régime affiché et entendu rejoint celui des roues en douceur (vite en montée, un peu moins
    // en descente, et sur un passage de rapport il plonge en un dixième de seconde au lieu de sauter)
    if (p.rpm === undefined || !Number.isFinite(p.rpm)) p.rpm = rpmT;
    p.rpm += (rpmT - p.rpm) * (1 - Math.exp(-dt * (p.shiftT > 0 ? 16 : rpmT > p.rpm ? 20 : 11)));
    const couple = g === 0 ? 1 : Math.max(0.52, 1 - ((rpmT - 4800) / 4700) ** 2), coupe = p.shiftT > 0 ? 0 : 1;
    const pousse = g === 0 ? 0 : B.A[g - 1] * couple * coupe * (rpmT >= B.limite - 20 && g === B.vTop.length ? 0 : 1);
    // <<< BOÎTE
    if (recule) {
      if (input.gas > 0) acc = 18 * input.gas;
      else if (input.brake > 0) acc = -5.5 * input.brake * (1 - Math.pow(Math.min(1, -p.v / VREC), 2));
      else acc = clamp(-p.v * 1.2, 0, 2.5);
    }
    // <<< RECUL
    else if (input.brake > 0) acc = -14 * input.brake - drag;
    else if (input.gas > 0) acc = pousse * input.gas - drag;
    else if (input.hand > 0) acc = -drag;      // frein à main sans gaz : le régulateur ne relance pas la voiture (le freinage est dans CONDUITE)
    // SANS AIDE en mode Crash et Near Miss, pas de régulateur : pied levé, la voiture roule sur son élan et ralentit (frein moteur, air)
    else if (this.crash && this.crash.on) acc = p.v > 0.05 ? -(0.55 + drag + 0.012 * p.v) : 0;
    else {
      acc = Math.min(clamp((cruise - p.v) * 0.55, -3.5, 3.0), pousse * 0.7 - drag);      // régulateur, limité par le moteur
      // DEMI-TOUR : volant tenu au pas ou voiture bien de biais : le régulateur vise une allure de manœuvre (~14 km/h), pas la vitesse de croisière
      if (Math.abs(relD) > 0.35 || (Math.abs(p.steer) > 0.6 && p.v < 9)) acc = clamp((4 - p.v) * 0.8, -2.5, pousse * 0.5);
    }
    const v0 = p.v;
    p.v = recule ? Math.min(0, Math.max(-VREC, p.v + acc * dt)) : Math.max(0, p.v + acc * dt);
    if (recule && p.v > -0.05 && input.brake <= 0) p.v = 0;      // fin de la marche arrière : vraiment à l'arrêt
    p.recule = p.v < -0.05;
    // >>> CRASH
    const vLibre = p.v;
    // <<< CRASH
    // circulation : on suit la voiture de devant au lieu de la percuter, et on ne se rabat pas sur une voiture.
    // DEUX SENS : tout se lit dans le repère du sens de marche (s et d multipliés par sens) ; vers le début, on roule côté ville.
    const dR = p.d * sens, sR = p.s * sens;
    let bloqueG = 1.05, bloqueD = sens > 0 ? 6.5 : 4.6, suit = false, sLimite = 1e12, vLimite = 0;
    for (const c of this.traffic) {
      if (c.dir !== sens) continue;
      const ds = c.s * sens - sR, dd = c.d * sens - dR;
      if (Math.abs(dd) < 1.92 && ds > 0 && ds < 70) {
        const gap = ds - 4.95;
        const vmaxF = Math.max(0, c.cur + Math.max(gap, 0) * 0.85 - (gap < 0.3 ? 3 : 0));
        if (p.v > vmaxF) { p.v = Math.max(vmaxF, p.v - 34 * dt); suit = true; }
        if (c.s * sens - 4.96 < sLimite) { sLimite = c.s * sens - 4.96; vLimite = c.cur; }
      }
      const marge = 5.4 + Math.max(0, p.v - c.cur) * 0.42;
      if (ds > -5.4 && ds < marge && Math.abs(dd) > 1.2) { if (dd > 0) bloqueD = Math.min(bloqueD, c.d * sens - 2.02); else bloqueG = Math.max(bloqueG, c.d * sens + 2.02); }
    }
    if (bloqueG > bloqueD) { bloqueG = Math.min(bloqueG, dR); bloqueD = Math.max(bloqueD, dR); }
    // DEUX SENS : au pas (moins de 22 km/h), ou en plein demi-tour (de biais à plus de 45°), on a toute la largeur de la chaussée, moins les places de parking
    if (this.demiTour) { bloqueG = sens > 0 ? -4.6 : -6.5; bloqueD = sens > 0 ? 6.5 : 4.6; }
    // >>> CRASH en mode crash, plus d'assistance : on peut percuter, et franchir la ligne jaune
    if (this.crash && this.crash.on) { p.v = vLibre; bloqueG = -6.5; bloqueD = 6.5; suit = false; sLimite = 1e12; }
    // <<< CRASH
    // >>> CASSE en mode crash on roule partout (trottoir, promenade, plage, jetées) : plus de couloir, les murs et le terrain sont l'affaire de casse.js
    const libre = this.casse && this.casse.libre;
    if (libre) { bloqueG = -1e6; bloqueD = 1e6; }
    // <<< CASSE
    // bornes dans le repère du sens (loR, hiR) et sur la route (lo, hi)
    const loR = bloqueG, hiR = bloqueD, lo = sens > 0 ? loR : -hiR, hi = sens > 0 ? hiR : -loR;
    p.acc += (acc - p.acc) * (1 - Math.exp(-dt * 6));
    const ralentit = p.v > 0 && (p.v - v0) / dt < -3.0;
    p.brake += (((input.brake > 0 && !recule) || (recule && input.gas > 0) || ralentit ? 1 : 0) - p.brake) * (1 - Math.exp(-dt * 14));
    p.steer += (input.steer - p.steer) * (1 - Math.exp(-dt * 13));      // volant plus vif
    // >>> CONDUITE une seule physique à toutes les vitesses (plus de « changement de file » qui redresse la voiture tout seul) :
    //  - les roues donnent la rotation (empattement 2,6 m, braquage jusqu'à 33°), et l'angle des roues baisse avec la vitesse pour que
    //    l'accélération latérale ne dépasse pas l'adhérence (≈1,1 g) : à 30 km/h on tourne court, à 150 on prend une vraie courbe ;
    //  - la voiture peut glisser : « derive » est l'angle entre le cap (où pointe le capot) et la trajectoire (où elle va). D'habitude
    //    l'adhérence le ramène presque à zéro ; au frein à main l'arrière décroche, la voiture pivote sur elle-même et glisse de biais ;
    //  - une aide au maintien de cap, douce, ramène la voiture dans l'axe du boulevard quand on lâche le volant presque droit.
    const vif = this.crash && this.crash.on, L = 2.6, avB = Math.abs(p.v), marge = 1.4, yaw0 = p.yaw;
    const surSable = libre && this.casse.surf && !this.casse.air;
    const grip = (vif ? 21 : 18) * (surSable ? 0.6 : 1);      // adhérence d'arcade (≈1,8 g) : on tourne franchement à toutes les vitesses
    const dMax = Math.min(0.58, Math.atan(L * grip / Math.max(avB * avB, 0.01)));
    let derive = p.derive2 || 0;
    if (!Number.isFinite(derive)) derive = 0;
    let rel = p.yaw - base;
    // rotation voulue : celle des roues (en marche arrière elle s'inverse d'elle-même), puis l'arrière qui se recale sur la trajectoire
    // DÉRIVE en glissade, les roues avant tiennent encore et peuvent braquer bien plus (contre-braquage) ; une propulsion qu'on garde
    // à l'accélérateur en pleine glissade ne retrouve pas son adhérence arrière (survirage de puissance) : on tient la dérive au gaz et au volant
    const gaz = input.brake > 0 ? 0 : (input.gas || 0), slide = smooth(0.08, 0.30, Math.abs(derive)) * Math.min(1, avB / 5);
    // en glissade l'avant braque plus (contre-braquage), mais moins à grande vitesse : à 150 km/h un coup de volant faisait virer la caisse
    // de 200°/s
    const dGl = Math.max(dMax, Math.min(0.50, 6 / Math.max(avB, 1)));
    let rCible = p.v * Math.tan((dMax + (dGl - dMax) * slide) * p.steer) / L;
    if (glisse) {
      // frein à main : les roues arrière bloquées ne tiennent plus de côté ; la voiture pivote selon le braquage, et une glissade déjà
      // commencée s'entretient d'elle-même (plus de rotation imposée : elle s'emballe ou se rattrape selon le volant)
      // La rotation suit la vitesse (une voiture qui ralentit tourne moins vite : plus de toupie sur place), elle ne s'auto-entretient plus,
      // et au-delà d'une cinquantaine de degrés de travers l'avant qui tient la ramène : on dérape, on ne fait pas des ronds.
      rCible = rCible * 0.45 + p.steer * Math.min(0.9, 0.06 * avB) * smooth(1.5, 7, avB) + derive * 0.1
        - Math.sign(derive) * Math.max(0, Math.abs(derive) - 0.45) * 7;
      const rMax = Math.min(avB / 3.2, 1.7);      // pas plus serré qu'un cercle de 3 m, et pas une toupie à pleine vitesse
      rCible = clamp(rCible, -rMax, rMax);
    } else rCible -= derive * (2.2 + 0.08 * avB) * Math.min(1, avB / 4) * (1 - 0.3 * slide - 0.5 * gaz * slide);      // DÉRIVE : l'arrière se recale peu à peu (et encore moins au gaz)
    // aide au cap : volant presque lâché, voiture presque dans l'axe, en roulant : elle se remet droite (moins en mode crash)
    if (!vif && !glisse && Math.abs(p.steer) < 0.12 && avB > 7 && Math.abs(rel) < 0.35) rCible -= rel * 1.3;      // SANS AIDE : en Crash et Near Miss, rien
    const r0 = p.rLacet || 0;
    p.rLacet = r0 + (rCible - r0) * (1 - Math.exp(-dt * (glisse ? 3.2 : 14 - 7 * slide)));      // DÉRIVE : en glissade, la caisse garde son élan de rotation      // la caisse a de l'inertie : la rotation s'établit, puis se maintient
    const dsRoute = p.v * Math.cos(p.yaw - derive) / Math.max(0.5, 1 - a.k * p.d);
    rel += (p.rLacet - a.k * dsRoute) * dt;      // DEUX SENS : la route tourne sous la voiture d'autant qu'elle avance (dsRoute porte déjà le signe) : pas de « sens » ici
    // la trajectoire suit le cap autant que l'adhérence le permet : beaucoup sur l'asphalte, peu au frein à main ou sur le sable
    const aTraj = glisse ? 9 : grip * (1.3 - 0.35 * slide - 0.55 * gaz * slide), raideur = 7 + 30 / (1 + avB);      // DÉRIVE : la trajectoire suit mieux le cap (moins de travers)      // DÉRIVE : au gaz, la trajectoire rattrape le cap plus lentement
    const wTraj = clamp(derive * raideur, -aTraj / Math.max(avB, 0.5), aTraj / Math.max(avB, 0.5));
    // la trajectoire ne tourne que de ce que les pneus peuvent tenir (wTraj) : si le capot pivote plus loin que le travers maximal, c'est
    // lui qu'on retient (la caisse bute sur le grip de l'avant), et non la trajectoire qu'on traîne avec : sinon, à 150 km/h, tout l'élan
    // partait de côté d'un coup (une dizaine de g, la voiture « lancée » sur le côté)
    derive += (p.rLacet - wTraj) * dt;
    if (Math.abs(derive) > 1.0) {
      const exces = derive - Math.sign(derive) * 1.0;
      rel -= exces; derive -= exces;
      p.rLacet = wTraj + (p.rLacet - wTraj) * 0.5;
    }
    if (avB < 0.4) derive *= 1 - Math.min(1, dt * 8);      // à l'arrêt, plus de glissade
    // contre une limite (file, assistance) : on se remet droit en douceur ; en demi-tour, le bord arrête seulement l'écart
    const relT = rel - derive;
    const fB = relT > 0 ? clamp((hiR - dR) / marge, 0, 1) : relT < 0 ? clamp((dR - loR) / marge, 0, 1) : 1;
    // (la trajectoire ne s'y redresse pas plus vite que l'adhérence ne le permet : sinon, en sortie de glissade contre le bord, la voiture
    // repartait d'un coup dans l'axe, plusieurs g de côté)
    if (!this.demiTour && !glisse && fB < 1) {
      const k = 1 - (1 - fB) * Math.min(1, dt * 6), cap0 = rel - derive, lim = 0.4 * aTraj / Math.max(avB, 0.5) * dt;      // (en plus de l'adhérence, qui tourne déjà la trajectoire)
      rel += clamp(rel * (k - 1), -1.2 * dt, 1.2 * dt); p.rLacet *= k;      // le capot se remet dans l'axe à 70°/s au plus : pas de coup de raquette
      const cap1 = cap0 + clamp(rel - derive * k - cap0, -lim, lim);
      derive = clamp(rel - cap1, -1.0, 1.0); rel = cap1 + derive;
    }
    // la glissade coûte de la vitesse (les pneus frottent de biais) ; le frein à main freine l'arrière
    { const perte = (Math.abs(Math.sin(derive)) * (glisse ? 12 : 8) + (input.hand > 0 && !recule ? 4.5 : 0)) * dt;
      p.v = p.v > 0 ? Math.max(0, p.v - perte) : Math.min(0, p.v + perte); }
    p.derive2 = derive;
    p.glisse = clamp(Math.abs(derive) * 2.4 - 0.08, 0, 1) * Math.min(1, avB / 6);      // pour le crissement, la fumée et les traces de pneus
    // <<< CONDUITE
    p.yaw = Math.atan2(Math.sin(base + rel), Math.cos(base + rel));
    const yr = Math.atan2(Math.sin(p.yaw - yaw0), Math.cos(p.yaw - yaw0)) / dt;
    const cap = p.yaw - derive;      // la trajectoire
    p.d = clamp(p.d + p.v * Math.sin(cap) * dt, Math.min(lo, p.d), Math.max(hi, p.d));
    // >>> CARREFOUR dans la grande courbe, la voiture tire vers l'extérieur : il faut la tenir
    { const kx = Math.sign(a.k) * Math.max(0, Math.abs(a.k) - 0.0031); p.derive = clamp(-p.v * p.v * kx * 0.40, -4.2, 4.2); p.d = clamp(p.d + p.derive * dt, Math.min(lo, p.d), Math.max(hi, p.d)); }
    // <<< CARREFOUR
    p.s += p.v * Math.cos(cap) * dt / Math.max(0.5, 1 - a.k * p.d);
    if (p.s * sens > sLimite && p.s * sens - sLimite < 3.0) { p.s = sens * Math.max(sLimite, p.s * sens - p.v * dt); p.v = Math.min(p.v, vLimite); }
    if (p.s < 30) { p.s = 30; if (Math.cos(p.yaw) * p.v < 0) p.v = 0; }      // DEUX SENS : le tout début du boulevard
    p.scrape = 0;
    const alat = p.v * yr + p.v * p.v * a.k * sens;
    p.alat += (alat - p.alat) * (1 - Math.exp(-dt * 7));
    p.roll += (clamp(p.alat * 0.0055, -0.05, 0.05) - p.roll) * (1 - Math.exp(-dt * 6));
    // BOÎTE : la caisse plonge au freinage, se cabre à l'accélération, et bascule un instant vers l'avant à chaque passage de rapport
    p.pitch += (clamp(-p.acc * 0.0042, -0.05, 0.06) - p.pitch) * (1 - Math.exp(-dt * 6));
    p.wheel += p.v / 0.335 * dt;
    this.stepTraffic(dt);
    this.stepCross(dt);
    this.stepRagdolls(dt);
  }

  // >>> CARREFOUR
  // État des feux du carrefour j : bd pour le boulevard, tr pour la rue transversale (0 rouge, 1 orange, 2 vert).
  // Hors mode crash, le joueur a l'onde verte : le boulevard passe au vert à son approche et la traversée attend.
  feu(j) {
    const p = this.p, S = j * JCT, libre = this.crash && this.crash.on;
    if (!libre && p.s > S - Math.max(150, p.v * 7) && p.s < S + 16) return FEU_VERT;
    const x = ((this.tFeu + j * 7.3) % 26 + 26) % 26;
    this._feu.bd = x < 12 ? 2 : x < 14.2 ? 1 : 0;
    this._feu.tr = x >= 15.4 && x < 22.6 ? 2 : (x >= 22.6 && x < 24.8 ? 1 : 0);
    return this._feu;
  }
  // Voitures qui traversent le boulevard, de la rue de la ville à la jetée et retour. s fixe (une voie par sens), d qui avance.
  stepCross(dt) {
    const p = this.p, X = this.cross, rng = this.xrng;
    this.tFeu += dt;
    const sv = this.sensVue || 1, j0 = Math.max(1, Math.floor((p.s - (sv > 0 ? 300 : 900)) / JCT) + 1), j1 = Math.floor((p.s + (sv > 0 ? 900 : 300)) / JCT);      // DEUX SENS
    const epaves = this.crash ? this.crash.bodies : null;
    for (let i = X.length - 1; i >= 0; i--) {
      const c = X[i];
      if (c.body) { if (!epaves || epaves.indexOf(c.body) < 0) X.splice(i, 1); }
      else if (c.j < j0 || c.j > j1 || (c.dir > 0 ? c.d > 152 : c.d < -96)) X.splice(i, 1);
    }
    for (let j = j0; j <= j1; j++) for (const dir of [1, -1]) {
      const depart = dir > 0 ? -95 : 150;
      let n = 0, proche = 1e9;
      for (const c of X) if (c.j === j && c.dir === dir) { n++; proche = Math.min(proche, Math.abs(c.d - depart)); }
      if (n < 6 && proche > 15 && rng() < dt * 0.6) {
        const v = this.crash && this.crash.on ? 12.5 + rng() * 6 : 9.5 + rng() * 4;
        X.push({ j, dir, s: j * JCT - 1.75 * dir, d: depart, v, cur: v, yaw: dir > 0 ? Math.PI / 2 : -Math.PI / 2, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0, cross: 1 });
      }
    }
    for (const c of X) {
      if (c.body) continue;
      let lead = 1e9, vLead = c.v;
      for (const o of X) { if (o === c || o.j !== c.j || o.dir !== c.dir) continue; const g = (o.d - c.d) * c.dir; if (g > 0 && g < lead) { lead = g; vLead = o.cur; } }
      // ligne d'arrêt avant le boulevard : feu, et hors mode crash on laisse toujours passer le joueur
      const g = (-9.6 * c.dir - c.d) * c.dir;
      if (g > -0.5 && g < 60) {
        const S = c.j * JCT, e = this.feu(c.j).tr, libre = this.crash && this.crash.on;
        const joueur = !libre && p.s > S - Math.max(90, p.v * 6) && p.s < S + 14;
        if ((e !== 2 && !(e === 1 && g < 4)) || joueur) { if (g + 7.5 < lead) { lead = Math.max(0.01, g + 7.5); vLead = 0; } }
        // même au vert, on ne s'engage pas devant une voiture du boulevard qui arrive (feu grillé, police, retardataire)
        else if (g + 7.5 < lead) for (const o of this.traffic) {
          if (o.body) continue;
          const ga = (c.s - o.s) * o.dir;                      // ce qu'il lui reste avant notre traversée
          if (ga > -4 && ga < 6 + o.cur * 2.2 && o.cur > 0.8) { lead = Math.max(0.01, g + 7.5); vLead = 0; break; }
        }
      }
      // une épave ou la voiture du joueur en travers de la voie : on freine
      // >>> CARAMBOLAGE ceux qui traversent ne s'arrêtent plus net devant une épave : ils la voient plus ou moins tard (crash.attention)
      // et freinent comme ils peuvent ; celui qui n'a pas le temps la percute
      let epave = false;
      const cur0 = c.cur;
      if (epaves && this.crash.on) {
        const obst = (b) => {
          const g2 = (b.d - c.d) * c.dir;
          if (g2 > 1 && g2 < 60 && g2 < lead && Math.abs(b.cs - c.s) < 0.9 + b.eL && this.crash.attention(c, g2, b.vd * c.dir)) { lead = g2; vLead = 0; epave = true; }
        };
        for (const b of epaves) obst(b);
        if (this.crash.playerDyn) obst(this.crash.pb);
      }
      // déjà engagée ou pas : une voiture du boulevard dont le capot est dans sa voie (à moins de 3,4 m de son axe : arrêtée trop loin, feu
      // grillé, police) a la priorité, elle passe et celle-ci l'attend (la même règle, vue de l'autre côté, dans stepTraffic : jamais les deux
      // ne s'attendent, jamais les deux ne passent)
      for (const o of this.traffic) {
        if (o.body || Math.abs(o.s - c.s) > 3.4) continue;
        const g2 = (o.d - c.d) * c.dir;
        if (g2 > 0 && g2 < 40 && Math.max(0.01, g2 - 3.4) + 7.5 < lead) {
          if (this.crash && this.crash.on && Math.abs(c.s - p.s) < 240 && !this.crash.attention(c, g2, 0)) continue;
          lead = Math.max(0.01, g2 - 3.4) + 7.5; vLead = 0;
        }
      }
      const cible = lead < 45 ? Math.min(c.v, Math.max(0, vLead + (lead - 7.5) * 0.7)) : c.v;
      c.cur += (cible - c.cur) * (1 - Math.exp(-dt * 2.2));
      if (epave) c.cur = Math.max(c.cur, cur0 - (c.dec || 8.5) * dt, 0);
      else if (lead < 5.3) c.cur = Math.min(c.cur, Math.max(0, vLead));
      // <<< CARAMBOLAGE
      c.d += c.cur * c.dir * dt;
      c.wheel += c.cur / 0.335 * dt;
    }
  }
  // <<< CARREFOUR

  // Circulation : des voitures dans nos deux files, plus lentes, qu'on rattrape et qu'on double ; celles d'en face.
  // Elles naissent au fond, hors de vue, gardent leurs distances, et ne sortent qu'une fois loin derrière.
  stepTraffic(dt) {
    const p = this.p, T = this.traffic, rng = this.trng, FAR = 1440;
    // DEUX SENS : la circulation naît devant, dans le sens où l'on regarde (sv) ; dir +1 roule vers la fin du boulevard, dir -1 vers le début
    const sv = this.sensVue || 1;
    let bordSame = p.s + 25 * sv, bordOn = p.s + 10 * sv;
    for (const c of T) { if (c.dir > 0) { if ((c.s - bordSame) * sv > 0) bordSame = c.s; } else if ((c.s - bordOn) * sv > 0) bordOn = c.s; }
    // >>> TRAFIC en mode crash (retour de Lovis) : circulation deux fois plus dense et nettement plus rapide, pour de gros carambolages
    const dense = this.crash && this.crash.on;
    // <<< TRAFIC
    for (let g = 0; g < 90 && (bordSame - p.s) * sv < FAR && bordSame > 60; g++) {
      bordSame += sv * (dense ? 22 + rng() * 44 : 42 + rng() * 85);
      const lane = rng() < 0.5 ? 0 : 1;
      const v = dense ? (lane === 0 ? 20 + rng() * 8 : 16 + rng() * 6) : (lane === 0 ? 15.5 + rng() * 3.5 : 12.5 + rng() * 3.5);
      T.push({ s: bordSame, d: lane === 0 ? 1.95 : 5.45, lane, v, cur: v, dir: 1, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0 });
    }
    for (let g = 0; g < 90 && (bordOn - p.s) * sv < FAR && bordOn > 60; g++) {
      bordOn += sv * (dense ? 22 + rng() * 42 : 38 + rng() * 75);
      const v = dense ? 18 + rng() * 9 : 13 + rng() * 6;
      T.push({ s: bordOn, d: -1.95, lane: -1, v, cur: v, dir: -1, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0 });
    }
    for (const c of T) {
      // >>> CRASH une épave ne conduit plus
      if (c.body) continue;
      // <<< CRASH
      let lead = 1e9, vLead = c.v;
      // la voiture de devant : toute voiture de notre sens qui déborde sur notre trajectoire, pas seulement celle « de notre file » (une
      // voiture à cheval sur deux files, la police qui change de file, étaient invisibles : on leur passait au travers)
      for (const o of T) {
        if (o === c || o.body || o.dir !== c.dir || Math.abs(o.d - c.d) > 1.9) continue;
        const gap = (o.s - c.s) * c.dir;
        if (gap > 0 && gap < lead) { lead = gap; vLead = o.cur; }
      }
      if (!c.police) {      // POLICE : elle ne garde pas ses distances avec le joueur ; DEUX SENS : on suit le joueur s'il roule devant, dans notre sens
        const gap = (p.s - c.s) * c.dir, vS = p.v * Math.cos(p.yaw) * c.dir;
        if (gap > 0 && gap < lead && Math.abs(p.d - c.d) < 1.92 && vS > -1) { lead = gap; vLead = Math.max(0, vS); }
      }
      // >>> CARREFOUR feu orange ou rouge : arrêt à la ligne (un feu orange trop proche se franchit)
      {
        const j = c.dir > 0 ? Math.ceil((c.s + 9.5) / JCT) : Math.floor((c.s - 9.5) / JCT);
        if (j >= 1) {
          const g = (j * JCT - 9.5 * c.dir - c.s) * c.dir, e = this.feu(j).bd;
          if (g > 0 && g < 90 && (e === 0 || (e === 1 && g > c.cur * 1.1)) && g + 9.5 < lead) { lead = g + 9.5; vLead = 0; }
        }
      }
      // une voiture qui traverse le carrefour devant soi (déjà engagée, ou qui arrive) : on la laisse passer au lieu de lui passer au travers
      for (const x of this.cross) {
        if (x.body) continue;
        const g = (x.s - c.s) * c.dir;
        if (g > 70 || g + 3.5 >= lead) continue;
        const dx = (c.d - x.d) * x.dir;                       // > 0 : notre file est encore devant elle
        if (dx < -2.4) continue;                               // elle a déjà dégagé notre file
        if (g < 3.4 && dx > 0) continue;      // déjà le capot dans sa voie, et elle n'y est pas encore : on dégage, c'est elle qui attend
        const engagee = Math.abs(x.d) < 8.6;
        if (!engagee && !(x.cur > 1 && dx < 2.4 + x.cur * 2.0)) continue;      // arrêtée à sa ligne : elle attend, nous passons
        if (this.crash && this.crash.on && Math.abs(c.s - p.s) < 240 && !this.crash.attention(c, g, 0)) continue;   // en mode crash, il arrive qu'on ne la voie pas (seulement là où les chocs existent)
        lead = g + 3.5; vLead = 0;      // (arrêt à 6 m de son axe : le capot reste hors de sa voie)
      }
      // <<< CARREFOUR
      // >>> CRASH les conducteurs freinent devant une épave ou une voiture à contresens
      const leadVu = lead, vLeadVu = vLead;      // ce qui est vraiment devant (le conducteur distrait de leadFor peut l'ignorer, la butée non)
      const cur0 = c.cur, cb = this.crash && this.crash.on ? this.crash.leadFor(c, lead) : null;
      if (cb) { lead = cb.gap; vLead = cb.v; }
      // <<< CRASH
      const target = lead < 60 ? Math.min(c.v, Math.max(0, vLead + (lead - 9.5) * 0.6)) : c.v;
      c.cur += (target - c.cur) * (1 - Math.exp(-dt * 1.6));
      // >>> CRASH freinage d'urgence, limité par l'adhérence
      // >>> CARAMBOLAGE chacun freine comme il peut (cb.dec, en m/s²) : celui qui a vu trop tard ne s'arrête pas à temps
      if (cb) c.cur = Math.max(Math.min(c.cur, Math.max(0, cb.v + (cb.gap - 7.5) * 1.1)), cur0 - (cb.dec || 8.5) * dt, 0);
      // <<< CARAMBOLAGE
      // <<< CRASH
      c.s += c.cur * c.dir * dt;
      // >>> CRASH en mode crash, plus de garde-fou : les voitures peuvent se toucher
      const sansChoc = !(this.crash && this.crash.on) || Math.abs(c.s - p.s) > 250;      // (au-delà de 250 m, le module de crash ne teste plus les chocs : la butée reprend, sinon les files d'attente se chevauchaient)
      // <<< CRASH
      if (sansChoc && leadVu < 5.25 && leadVu > 0) { c.s -= (5.25 - leadVu) * c.dir * Math.min(1, dt * 20); c.cur = Math.min(c.cur, vLeadVu); }
      if (sansChoc && Math.abs(p.d - c.d) < 1.92 && (p.s - c.s) * c.dir > 0 && (p.s - c.s) * c.dir < 4.96 && p.v * Math.cos(p.yaw) * c.dir > -1) { c.s = p.s - 4.96 * c.dir; c.cur = Math.min(c.cur, Math.max(0, p.v * Math.cos(p.yaw) * c.dir)); }
      c.wheel += c.cur / 0.335 * dt;
      // CAP une voiture qui change de file (ou que la police déplace) tourne dans le sens où elle va : plus de pas de côté en crabe.
      // On mesure son écart latéral d'une image à l'autre (ce qui l'a déplacée : crash.js, heat.js) et on en tire son cap.
      if (dt > 0) {
        const vd = c._dPrev === undefined ? 0 : clamp((c.d - c._dPrev) / dt, -6, 6);
        c._vdL = (c._vdL || 0) + (vd - (c._vdL || 0)) * (1 - Math.exp(-dt * 8));
        c.yaw = clamp(Math.atan2(c._vdL, Math.max(c.cur, 4)) * c.dir, -0.4, 0.4);
      }
      c._dPrev = c.d;
    }
    for (let i = T.length - 1; i >= 0; i--) {
      const c = T[i];
      const r = (c.s - p.s) * sv;      // DEUX SENS : derrière nous (dans le sens où l'on regarde), on oublie vite ; loin devant aussi
      if (r < -(c.dir === sv ? (c.police ? 460 : 300) : 220) || r > FAR + 300) T.splice(i, 1);      // DERRIÈRE : les voitures dépassées restent un moment visibles      // POLICE : elle peut traîner loin derrière (heat.js la retire)
    }
  }
}
