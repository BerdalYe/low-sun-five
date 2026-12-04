// Passants en volume : de vrais personnages générés (image puis modèle 3D avec squelette), allégés, dont la marche a été
// cuite sommet par sommet (seize poses + une pose debout par personnage, dans game/persos/<nom>.bin).
// Près de la caméra, chaque passant du décor est dessiné avec l'un des huit personnages ; au loin, les silhouettes plates restent.
// Les passants percutés (world.ragdolls) sont dessinés ici aussi, en vol puis couchés.
import { Program } from './glx.js';
import { HEAD, COMMON } from './sh_common.js';

const NOMS = ['lin', 'robe', 'coureur', 'blouse', 'chemise', 'sport', 'casquette', 'veste'];
export const PORTEE = 78;          // au-delà, les silhouettes plates prennent le relais
const MAXI = 96;                   // passants en volume par personnage, au plus

// >>> MANNEQUIN
// Un passant percuté est un pantin : world.js fait vivre quatorze billes (ses articulations), on en tire ici la pose de seize os,
// et le maillage, parti de sa pose debout, suit ses os (quatre os par sommet au plus). Une ligne de matrices par passant, dans une texture.
// Os : 0 bassin, 1 et 2 colonne, 3 poitrine, 4 cou, 5 tête, 6 bras G, 7 avant-bras G, 8 bras D, 9 avant-bras D,
// 10 cuisse G, 11 tibia G, 12 pied G, 13 cuisse D, 14 tibia D, 15 pied D. Billes : voir world.js.
const MAXR = 96, NOS = 16, NB = 14;      // (pantins, puis OCCUPANTS assis dans les voitures)
const m3 = () => new Float64Array(9);
// rotations : matrices 3×3 rangées par lignes
function mul(A, B, o) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = A[i] * B[j] + A[i + 1] * B[3 + j] + A[i + 2] * B[6 + j];
  return o;
}
function mulT(A, B, o) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = A[i] * B[j * 3] + A[i + 1] * B[j * 3 + 1] + A[i + 2] * B[j * 3 + 2];
  return o;
}
// la rotation la plus courte qui amène a sur b (unitaires)
function vers(ax, ay, az, bx, by, bz, o) {
  const kx = ay * bz - az * by, ky = az * bx - ax * bz, kz = ax * by - ay * bx, c = ax * bx + ay * by + az * bz;
  if (c < -0.9995) {                                  // demi-tour : autour d'un axe perpendiculaire à a
    const px = Math.abs(ax) > 0.8 ? 0 : 1, py = 1 - px;
    let nx = -az * py, ny = az * px, nz = ax * py - ay * px;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    o[0] = 2 * nx * nx - 1; o[1] = 2 * nx * ny; o[2] = 2 * nx * nz; o[3] = o[1]; o[4] = 2 * ny * ny - 1; o[5] = 2 * ny * nz; o[6] = o[2]; o[7] = o[5]; o[8] = 2 * nz * nz - 1;
    return o;
  }
  const q = 1 / (1 + c);
  o[0] = c + kx * kx * q; o[1] = kx * ky * q - kz; o[2] = kx * kz * q + ky;
  o[3] = ky * kx * q + kz; o[4] = c + ky * ky * q; o[5] = ky * kz * q - kx;
  o[6] = kz * kx * q - ky; o[7] = kz * ky * q + kx; o[8] = c + kz * kz * q;
  return o;
}
// rotation d'un angle autour d'un axe unitaire
function tour(nx, ny, nz, an, o) {
  const c = Math.cos(an), s = Math.sin(an), t = 1 - c;
  o[0] = c + nx * nx * t; o[1] = nx * ny * t - nz * s; o[2] = nx * nz * t + ny * s;
  o[3] = ny * nx * t + nz * s; o[4] = c + ny * ny * t; o[5] = ny * nz * t - nx * s;
  o[6] = nz * nx * t - ny * s; o[7] = nz * ny * t + nx * s; o[8] = c + nz * nz * t;
  return o;
}
// repère d'un triangle du buste, en colonnes : droite (de la bille a vers la bille b), haut, avant (comme mqRepere dans world.js)
function repere(P, a, b, c, sens, o) {
  a *= 3; b *= 3; c *= 3;
  let rx = P[b] - P[a], ry = P[b + 1] - P[a + 1], rz = P[b + 2] - P[a + 2], l = Math.hypot(rx, ry, rz) || 1;
  rx /= l; ry /= l; rz /= l;
  const ux = (P[c] - (P[a] + P[b]) * 0.5) * sens, uy = (P[c + 1] - (P[a + 1] + P[b + 1]) * 0.5) * sens, uz = (P[c + 2] - (P[a + 2] + P[b + 2]) * 0.5) * sens;
  let fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
  l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
  o[0] = rx; o[3] = ry; o[6] = rz;
  o[1] = fy * rz - fz * ry; o[4] = fz * rx - fx * rz; o[7] = fx * ry - fy * rx;
  o[2] = fx; o[5] = fy; o[8] = fz;
  return o;
}
// entre deux rotations (par les quaternions) : t = 0 donne A, t = 1 donne B
function quat(M, q) {
  const tr = M[0] + M[4] + M[8];
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q[3] = s / 4; q[0] = (M[7] - M[5]) / s; q[1] = (M[2] - M[6]) / s; q[2] = (M[3] - M[1]) / s; }
  else if (M[0] > M[4] && M[0] > M[8]) { const s = Math.sqrt(1 + M[0] - M[4] - M[8]) * 2; q[3] = (M[7] - M[5]) / s; q[0] = s / 4; q[1] = (M[1] + M[3]) / s; q[2] = (M[2] + M[6]) / s; }
  else if (M[4] > M[8]) { const s = Math.sqrt(1 + M[4] - M[0] - M[8]) * 2; q[3] = (M[2] - M[6]) / s; q[0] = (M[1] + M[3]) / s; q[1] = s / 4; q[2] = (M[5] + M[7]) / s; }
  else { const s = Math.sqrt(1 + M[8] - M[0] - M[4]) * 2; q[3] = (M[3] - M[1]) / s; q[0] = (M[2] + M[6]) / s; q[1] = (M[5] + M[7]) / s; q[2] = s / 4; }
  return q;
}
const QA = new Float64Array(4), QB = new Float64Array(4);
function entre(A, B, t, o) {
  quat(A, QA); quat(B, QB);
  const sg = QA[0] * QB[0] + QA[1] * QB[1] + QA[2] * QB[2] + QA[3] * QB[3] < 0 ? -1 : 1;
  let x = QA[0] + (QB[0] * sg - QA[0]) * t, y = QA[1] + (QB[1] * sg - QA[1]) * t, z = QA[2] + (QB[2] * sg - QA[2]) * t, w = QA[3] + (QB[3] * sg - QA[3]) * t;
  const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
  o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y - z * w); o[2] = 2 * (x * z + y * w);
  o[3] = 2 * (x * y + z * w); o[4] = 1 - 2 * (x * x + z * z); o[5] = 2 * (y * z - x * w);
  o[6] = 2 * (x * z - y * w); o[7] = 2 * (y * z + x * w); o[8] = 1 - 2 * (x * x + y * y);
  return o;
}
// de combien un membre tourne sur lui-même pour que sa charnière (coude, genou) plie dans son plan : x vers le côté où elle plie, y le long de son axe
// (membre presque droit : rien, la direction du pli ne veut rien dire)
function vrille(x, y) {
  x = Math.max(x, 0);
  const l = Math.hypot(x, y), t = Math.min(1, Math.max(0, (l - 0.25) / 0.45));
  return Math.atan2(y, x + 0.15) * t * t * (3 - 2 * t);
}
// ce qu'il faut savoir d'un squelette au repos pour poser ses os, calculé une fois par personnage
function preparer(sq) {
  const J = sq.J, u = (a, b) => { const x = J[b * 3] - J[a * 3], y = J[b * 3 + 1] - J[a * 3 + 1], z = J[b * 3 + 2] - J[a * 3 + 2], l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const Bp = repere(J, 0, 1, 2, 1, m3()), Bc = repere(J, 3, 4, 2, -1, m3());
  const em = [(J[9] + J[12]) / 2, (J[10] + J[13]) / 2, (J[11] + J[14]) / 2], hm = [(J[0] + J[3]) / 2, (J[1] + J[4]) / 2, (J[2] + J[5]) / 2];
  const lt = Math.hypot(J[15] - em[0], J[16] - em[1], J[17] - em[2]);
  const rd = { Bp, Bc, em, hm, tete: [(J[15] - em[0]) / lt, (J[16] - em[1]) / lt, (J[17] - em[2]) / lt], bras: [], jambe: [] };
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1, d0 = u(3 + c, 6 + c * 2), e0 = u(6 + c * 2, 7 + c * 2);
    const Q0 = vers(sg * Bc[0], sg * Bc[3], sg * Bc[6], d0[0], d0[1], d0[2], m3());
    // au repos, le bras « écarté » (repère de la poitrine) tourné par Q0 : l'avant et l'axe du coude
    const f = [Q0[0] * Bc[2] + Q0[1] * Bc[5] + Q0[2] * Bc[8], Q0[3] * Bc[2] + Q0[4] * Bc[5] + Q0[5] * Bc[8], Q0[6] * Bc[2] + Q0[7] * Bc[5] + Q0[8] * Bc[8]];
    const a = [Q0[0] * Bc[1] + Q0[1] * Bc[4] + Q0[2] * Bc[7], Q0[3] * Bc[1] + Q0[4] * Bc[4] + Q0[5] * Bc[7], Q0[6] * Bc[1] + Q0[7] * Bc[4] + Q0[8] * Bc[7]];
    rd.bras.push({ Q0, e0, v0: vrille(e0[0] * f[0] + e0[1] * f[1] + e0[2] * f[2], e0[0] * a[0] + e0[1] * a[1] + e0[2] * a[2]) });
    const t0 = u(c, 10 + c * 2), s0 = u(10 + c * 2, 11 + c * 2), g0 = u(11 + c * 2, 14 + c);
    // direction de la cuisse au repos dans le repère du bassin (comme dC dans world.js)
    const tb = [t0[0] * Bp[0] + t0[1] * Bp[3] + t0[2] * Bp[6], t0[0] * Bp[1] + t0[1] * Bp[4] + t0[2] * Bp[7], t0[0] * Bp[2] + t0[1] * Bp[5] + t0[2] * Bp[8]];
    rd.jambe.push({ tb, s0, g0, lp: Math.hypot(J[(14 + c) * 3] - J[(11 + c * 2) * 3], J[(14 + c) * 3 + 1] - J[(11 + c * 2) * 3 + 1], J[(14 + c) * 3 + 2] - J[(11 + c * 2) * 3 + 2]), v0: vrille(-(s0[0] * Bp[2] + s0[1] * Bp[5] + s0[2] * Bp[8]), s0[0] * Bp[0] + s0[1] * Bp[3] + s0[2] * Bp[6]) });
  }
  return rd;
}
const T_ = { Bp: m3(), Bc: m3(), Qp: m3(), Qc: m3(), A: m3(), B: m3(), C: m3(), D: m3(), E: m3(), L: m3() };
// Un os ne tourne pas de plus de `pas` radians d'une image à la suivante : si la pose calculée saute (membre replié à l'extrême,
// retournement), l'os la rejoint en quelques images au lieu de claquer. K garde l'orientation de chaque os (quaternions).
function lisse(K, k, R, pas) {
  const q = quat(R, QB);
  k *= 4;
  if (pas < 1e8) {
    let d = K[k] * q[0] + K[k + 1] * q[1] + K[k + 2] * q[2] + K[k + 3] * q[3];
    const sg = d < 0 ? -1 : 1; d = Math.min(1, d * sg);
    const an = 2 * Math.acos(d);
    if (an > pas) {
      const t = pas / an;
      let x = K[k] + (q[0] * sg - K[k]) * t, y = K[k + 1] + (q[1] * sg - K[k + 1]) * t, z = K[k + 2] + (q[2] * sg - K[k + 2]) * t, w = K[k + 3] + (q[3] * sg - K[k + 3]) * t;
      const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
      K[k] = x; K[k + 1] = y; K[k + 2] = z; K[k + 3] = w;
      const o = T_.L;
      o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y - z * w); o[2] = 2 * (x * z + y * w);
      o[3] = 2 * (x * y + z * w); o[4] = 1 - 2 * (x * x + z * z); o[5] = 2 * (y * z - x * w);
      o[6] = 2 * (x * z - y * w); o[7] = 2 * (y * z + x * w); o[8] = 1 - 2 * (x * x + y * y);
      return o;
    }
  }
  K[k] = q[0]; K[k + 1] = q[1]; K[k + 2] = q[2]; K[k + 3] = q[3];
  return R;
}
// écrit un os : sa rotation R, et la translation qui amène son point d'attache au repos (r, en mètres) sur sa bille (c, relative au bassin)
function os(M, o, R, rx, ry, rz, cx, cy, cz) {
  M[o] = R[0]; M[o + 1] = R[1]; M[o + 2] = R[2]; M[o + 3] = cx - (R[0] * rx + R[1] * ry + R[2] * rz);
  M[o + 4] = R[3]; M[o + 5] = R[4]; M[o + 6] = R[5]; M[o + 7] = cy - (R[3] * rx + R[4] * ry + R[5] * rz);
  M[o + 8] = R[6]; M[o + 9] = R[7]; M[o + 10] = R[8]; M[o + 11] = cz - (R[6] * rx + R[7] * ry + R[8] * rz);
}
// Les seize os d'un pantin (r, tenu par world.js), dans M (16 × 12 nombres : trois lignes de matrice par os), autour de son bassin.
function poserOs(world, r, M) {
  const sq = r.sq, rd = sq.rd || (sq.rd = preparer(sq)), P = r.P, J = sq.J, h = r.h, T = T_;
  // la vrille des bras et des cuisses ne change pas plus vite que 10 rad/s : pas d'à-coup quand un membre se déplie
  const V = r.vr || (r.vr = new Float32Array(6)), pas = r.vrT === undefined ? 1e9 : Math.max(r.t - r.vrT, 0) * 10;
  const OQ = r.oq || (r.oq = new Float32Array(NOS * 4)), pasOs = pas * 3;                 // et aucun os plus vite que 30 rad/s
  r.vrT = r.t;
  const ox = (P[0] + P[3]) * 0.5, oy = (P[1] + P[4]) * 0.5, oz = (P[2] + P[5]) * 0.5;                 // le bassin : l'origine
  const ex = (P[9] + P[12]) * 0.5, ey = (P[10] + P[13]) * 0.5, ez = (P[11] + P[14]) * 0.5;             // le milieu des épaules
  const Bp = repere(P, 0, 1, 2, 1, T.Bp), Bc = repere(P, 3, 4, 2, -1, T.Bc);
  const Qp = mulT(Bp, rd.Bp, T.Qp), Qc = mulT(Bc, rd.Bc, T.Qc);
  const em = rd.em, hm = rd.hm;
  os(M, 0, lisse(OQ, 0, Qp, pasOs), hm[0] * h, hm[1] * h, hm[2] * h, 0, 0, 0);
  os(M, 12, lisse(OQ, 1, entre(Qp, Qc, 0.33, T.A), pasOs), J[6] * h, J[7] * h, J[8] * h, P[6] - ox, P[7] - oy, P[8] - oz);
  os(M, 24, lisse(OQ, 2, entre(Qp, Qc, 0.67, T.A), pasOs), (J[6] * 0.55 + em[0] * 0.45) * h, (J[7] * 0.55 + em[1] * 0.45) * h, (J[8] * 0.55 + em[2] * 0.45) * h,
    P[6] * 0.55 + ex * 0.45 - ox, P[7] * 0.55 + ey * 0.45 - oy, P[8] * 0.55 + ez * 0.45 - oz);
  os(M, 36, lisse(OQ, 3, Qc, pasOs), em[0] * h, em[1] * h, em[2] * h, ex - ox, ey - oy, ez - oz);
  { // tête et cou
    let dx = P[15] - ex, dy = P[16] - ey, dz = P[17] - ez; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const t = rd.tete, ax = Qc[0] * t[0] + Qc[1] * t[1] + Qc[2] * t[2], ay = Qc[3] * t[0] + Qc[4] * t[1] + Qc[5] * t[2], az = Qc[6] * t[0] + Qc[7] * t[1] + Qc[8] * t[2];
    const Rt = mul(vers(ax, ay, az, dx, dy, dz, T.A), Qc, T.B);
    os(M, 60, lisse(OQ, 5, Rt, pasOs), J[15] * h, J[16] * h, J[17] * h, P[15] - ox, P[16] - oy, P[17] - oz);
    os(M, 48, lisse(OQ, 4, entre(Qc, Rt, 0.5, T.A), pasOs), (em[0] * 0.65 + J[15] * 0.35) * h, (em[1] * 0.65 + J[16] * 0.35) * h, (em[2] * 0.65 + J[17] * 0.35) * h,
      ex * 0.65 + P[15] * 0.35 - ox, ey * 0.65 + P[16] * 0.35 - oy, ez * 0.65 + P[17] * 0.35 - oz);
  }
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1;
    { // bras : épaule S, coude E, main N
      const S = (3 + c) * 3, E = (6 + c * 2) * 3, N = (7 + c * 2) * 3, b = rd.bras[c];
      let ux = P[E] - P[S], uy = P[E + 1] - P[S + 1], uz = P[E + 2] - P[S + 2], l = Math.hypot(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l;
      let sx = P[N] - P[E], sy = P[N + 1] - P[E + 1], sz = P[N + 2] - P[E + 2]; l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
      const Qs = vers(sg * Bc[0], sg * Bc[3], sg * Bc[6], ux, uy, uz, T.A);
      // l'avant et l'axe du coude, portés par le bras ; le bras tourne sur lui-même pour que le coude plie dans son plan
      const fx = Qs[0] * Bc[2] + Qs[1] * Bc[5] + Qs[2] * Bc[8], fy = Qs[3] * Bc[2] + Qs[4] * Bc[5] + Qs[5] * Bc[8], fz = Qs[6] * Bc[2] + Qs[7] * Bc[5] + Qs[8] * Bc[8];
      const ax = Qs[0] * Bc[1] + Qs[1] * Bc[4] + Qs[2] * Bc[7], ay = Qs[3] * Bc[1] + Qs[4] * Bc[4] + Qs[5] * Bc[7], az = Qs[6] * Bc[1] + Qs[7] * Bc[4] + Qs[8] * Bc[7];
      let an = Math.max(-1.2, Math.min(1.2, vrille(sx * fx + sy * fy + sz * fz, sx * ax + sy * ay + sz * az) - b.v0));
      an = V[c] = Math.max(V[c] - pas, Math.min(V[c] + pas, an));
      const Ra = mul(tour(fy * az - fz * ay, fz * ax - fx * az, fx * ay - fy * ax, an, T.B), mul(Qs, mulT(Qc, b.Q0, T.C), T.D), T.E);
      os(M, (6 + c * 2) * 12, lisse(OQ, 6 + c * 2, Ra, pasOs), J[S] * h, J[S + 1] * h, J[S + 2] * h, P[S] - ox, P[S + 1] - oy, P[S + 2] - oz);
      const e = b.e0, qx = Ra[0] * e[0] + Ra[1] * e[1] + Ra[2] * e[2], qy = Ra[3] * e[0] + Ra[4] * e[1] + Ra[5] * e[2], qz = Ra[6] * e[0] + Ra[7] * e[1] + Ra[8] * e[2];
      os(M, (7 + c * 2) * 12, lisse(OQ, 7 + c * 2, mul(vers(qx, qy, qz, sx, sy, sz, T.A), Ra, T.B), pasOs), J[E] * h, J[E + 1] * h, J[E + 2] * h, P[E] - ox, P[E + 1] - oy, P[E + 2] - oz);
    }
    { // jambe : hanche H, genou K, cheville A
      const H = c * 3, K = (10 + c * 2) * 3, A = (11 + c * 2) * 3, b = rd.jambe[c], tb = b.tb;
      let tx = P[K] - P[H], ty = P[K + 1] - P[H + 1], tz = P[K + 2] - P[H + 2], l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      let sx = P[A] - P[K], sy = P[A + 1] - P[K + 1], sz = P[A + 2] - P[K + 2]; l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
      const Qs = vers(Bp[0] * tb[0] + Bp[1] * tb[1] + Bp[2] * tb[2], Bp[3] * tb[0] + Bp[4] * tb[1] + Bp[5] * tb[2], Bp[6] * tb[0] + Bp[7] * tb[1] + Bp[8] * tb[2], tx, ty, tz, T.A);
      // l'arrière (là où plie le tibia) et l'axe du genou, portés par la cuisse
      const fx = -(Qs[0] * Bp[2] + Qs[1] * Bp[5] + Qs[2] * Bp[8]), fy = -(Qs[3] * Bp[2] + Qs[4] * Bp[5] + Qs[5] * Bp[8]), fz = -(Qs[6] * Bp[2] + Qs[7] * Bp[5] + Qs[8] * Bp[8]);
      const ax = Qs[0] * Bp[0] + Qs[1] * Bp[3] + Qs[2] * Bp[6], ay = Qs[3] * Bp[0] + Qs[4] * Bp[3] + Qs[5] * Bp[6], az = Qs[6] * Bp[0] + Qs[7] * Bp[3] + Qs[8] * Bp[6];
      let an = Math.max(-0.75, Math.min(0.75, vrille(sx * fx + sy * fy + sz * fz, sx * ax + sy * ay + sz * az) - b.v0));
      an = V[2 + c] = Math.max(V[2 + c] - pas, Math.min(V[2 + c] + pas, an));
      const Rc = mul(tour(fy * az - fz * ay, fz * ax - fx * az, fx * ay - fy * ax, an, T.B), mul(Qs, Qp, T.C), T.D);
      os(M, (10 + c * 3) * 12, lisse(OQ, 10 + c * 3, Rc, pasOs), J[H] * h, J[H + 1] * h, J[H + 2] * h, P[H] - ox, P[H + 1] - oy, P[H + 2] - oz);
      let e = b.s0, qx = Rc[0] * e[0] + Rc[1] * e[1] + Rc[2] * e[2], qy = Rc[3] * e[0] + Rc[4] * e[1] + Rc[5] * e[2], qz = Rc[6] * e[0] + Rc[7] * e[1] + Rc[8] * e[2];
      const Rt = mul(vers(qx, qy, qz, sx, sy, sz, T.A), Rc, T.B);
      os(M, (11 + c * 3) * 12, lisse(OQ, 11 + c * 3, Rt, pasOs), J[K] * h, J[K + 1] * h, J[K + 2] * h, P[K] - ox, P[K + 1] - oy, P[K + 2] - oz);
      // le pied suit le tibia ; si ses orteils devaient entrer dans le sol, la cheville joue (pointe tendue de 50° au plus, relevée de 20°
      // au plus) : le pied tourne dans le plan qu'il fait avec le tibia, juste assez pour poser les orteils sur le sol
      e = b.g0; qx = Rt[0] * e[0] + Rt[1] * e[1] + Rt[2] * e[2]; qy = Rt[3] * e[0] + Rt[4] * e[1] + Rt[5] * e[2]; qz = Rt[6] * e[0] + Rt[7] * e[1] + Rt[8] * e[2];
      const lp = b.lp * h, besoin = (world.solMannequin(P[A + 2] + qz * lp, P[A] + qx * lp) + sq.R[14 + c] * h - P[A + 1]) / lp;
      const ps = qx * sx + qy * sy + qz * sz;
      let nx = sx - ps * qx, ny = sy - ps * qy, nz = sz - ps * qz, ap = 0;
      const ln = Math.hypot(nx, ny, nz) || 1;
      nx /= ln; ny /= ln; nz /= ln;
      if (qy < besoin) {
        // hauteur des orteils selon l'angle : qy cos(ap) + ny sin(ap) ; le plus petit angle qui suffit, sinon le mieux possible
        const am = Math.hypot(qy, ny), al = Math.atan2(ny, qy), ec = besoin < am ? Math.acos(besoin / am) : 0;
        ap = Math.max(-0.35, Math.min(0.87, al - ec > 0 ? al - ec : al + ec));
      }
      ap = V[4 + c] = Math.max(V[4 + c] - pas * 1.2, Math.min(V[4 + c] + pas * 1.2, ap));          // sans à-coup, comme la vrille
      const ca = Math.cos(ap), sa = Math.sin(ap), gx = qx * ca + nx * sa, gy = qy * ca + ny * sa, gz = qz * ca + nz * sa;
      os(M, (12 + c * 3) * 12, lisse(OQ, 12 + c * 3, mul(vers(qx, qy, qz, gx, gy, gz, T.A), Rt, T.C), pasOs), J[A] * h, J[A + 1] * h, J[A + 2] * h, P[A] - ox, P[A + 1] - oy, P[A + 2] - oz);
    }
  }
}
// <<< MANNEQUIN
const VS = HEAD + `
layout(location = 0) in vec2 aUV;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec4 iPosTh;     // position du pied, cap
layout(location = 3) in vec4 iPar;       // taille, phase de marche (négatif : debout), angle de culbute, axe de culbute
// >>> MANNEQUIN un passant percuté est un pantin : iPar.y vaut -2, et iPar.z donne sa ligne dans uOs (plus de culbute d'un bloc)
layout(location = 4) in vec4 aOs;        // les quatre os qui tiennent le sommet
layout(location = 5) in vec4 aPoids;     // et leurs poids
uniform sampler2D uOs;                   // os des pantins : une ligne par pantin, trois texels par os (les trois lignes de sa matrice)
// <<< MANNEQUIN
uniform mat4 uViewProj;
uniform highp usampler2D uVat;           // une ligne par pose, une colonne par sommet
uniform vec3 uLo;
uniform vec3 uHi;
uniform float uPoses;
out vec3 vPos;
out vec3 vN;
out vec2 vUV;
out float vTeinte;                       // OCCUPANTS : vu derrière une vitre teintée (voitures tracées au rayon)
vec3 pose(int ligne){ return uLo + vec3(texelFetch(uVat, ivec2(gl_VertexID, ligne), 0).rgb) / 65535.0 * (uHi - uLo); }
void main(){
  int n = int(uPoses);
  vec3 p;
  if (iPar.y < 0.0) p = pose(n);
  else { float f = fract(iPar.y) * uPoses; int a = int(f); p = mix(pose(a), pose(a + 1 == n ? 0 : a + 1), fract(f)); }
  p *= iPar.x;
  vec3 nr = aNrm;
  // >>> MANNEQUIN le passant percuté : la pose debout, entraînée par les os du pantin (position autour de son bassin)
  if (iPar.y < -1.5) {
    int li = int(iPar.z + 0.5);
    vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      float w = aPoids[k];
      if (w <= 0.0) continue;
      int b = int(aOs[k] + 0.5) * 3;
      r0 += w * texelFetch(uOs, ivec2(b, li), 0); r1 += w * texelFetch(uOs, ivec2(b + 1, li), 0); r2 += w * texelFetch(uOs, ivec2(b + 2, li), 0);
    }
    vec4 q = vec4(p, 1.0);
    p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
    nr = normalize(vec3(dot(r0.xyz, nr), dot(r1.xyz, nr), dot(r2.xyz, nr)));
  }
  // <<< MANNEQUIN
  float th = iPosTh.w;
  vec3 fw = vec3(sin(th), 0.0, cos(th)), rt = vec3(cos(th), 0.0, -sin(th));
  vec3 wp = iPosTh.xyz + rt * p.x + vec3(0.0, p.y, 0.0) + fw * p.z;
  vPos = wp;
  vN = rt * nr.x + vec3(0.0, nr.y, 0.0) + fw * nr.z;
  vUV = aUV;
  vTeinte = iPar.y < -1.5 ? iPar.w : 0.0;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

const FS = HEAD + COMMON + `
in vec3 vPos;
in vec3 vN;
in vec2 vUV;
in float vTeinte;
uniform sampler2D uTex;
out vec4 o;
void main(){
  vec3 alb = texture(uTex, vUV).rgb;
  alb = alb * alb * (0.55 + 0.45 * alb);                 // la texture est en sRGB
  vec3 n = normalize(vN);
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  if (!gl_FrontFacing) n = -n;
  float ndl = max(dot(n, uSunDir), 0.0);
  // lumière rasante de fin de journée : soleil chaud d'un côté, ciel de l'autre, un peu de rebond du sol
  vec3 col = alb * (SUN_E * ndl * 0.92 + ambient(n) * 1.05 + vec3(0.050, 0.038, 0.026) * max(-n.y, 0.0));
  col *= 0.72 + 0.28 * smoothstep(0.0, 0.35, vPos.y - 0.02);   // pieds un peu assombris près du sol
  col *= 1.0 - 0.40 * vTeinte;                                  // OCCUPANTS : derrière le verre teinté
  o = enc(applyHaze(col, toF / dist, dist), 0.30);
}
`;

// >>> MANNEQUIN l'ombre portée d'un pantin : une tache douce sur le sol, allongée à l'opposé du soleil, qui le rejoint quand il retombe
const OMBRE_VS = HEAD + `
layout(location = 0) in vec4 iPos;       // centre de la tache, opacité
layout(location = 1) in vec4 iAxe;       // grand axe (x, z), demi-longueur, demi-largeur
uniform mat4 uViewProj;
out vec2 vQ;
out float vA;
void main(){
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 wp = iPos.xyz + vec3(iAxe.x, 0.0, iAxe.y) * (q.x * iAxe.z) + vec3(-iAxe.y, 0.0, iAxe.x) * (q.y * iAxe.w);
  vQ = q; vA = iPos.w;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;
const OMBRE_FS = HEAD + `
in vec2 vQ;
in float vA;
out vec4 o;
void main(){
  float r = length(vQ);
  o = vec4(0.0, 0.0, 0.0, vA * (1.0 - smoothstep(0.30, 1.0, r)));
}
`;
// <<< MANNEQUIN
export class Pietons3d {
  constructor(gl) {
    this.gl = gl;
    this.pret = false;
    this.prog = new Program(gl, VS, FS, 'passants en volume');
    this.types = [];
    this.n = 0;
    // >>> MANNEQUIN matrices des os des pantins : une ligne par pantin (16 os × 3 texels)
    this.osBuf = new Float32Array(MAXR * NOS * 12); this.nOs = 0;
    this.osTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.osTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, NOS * 3, MAXR, 0, gl.RGBA, gl.FLOAT, this.osBuf);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.progOmbre = new Program(gl, OMBRE_VS, OMBRE_FS, 'ombres des pantins');
    this.ombres = new Float32Array(MAXR * 8);
    this.vaOmbre = gl.createVertexArray(); this.ibOmbre = gl.createBuffer();
    gl.bindVertexArray(this.vaOmbre);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibOmbre); gl.bufferData(gl.ARRAY_BUFFER, this.ombres.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    // <<< MANNEQUIN
  }

  async load(base = 'persos/') {
    await Promise.all(NOMS.map((nom, i) => this.charger(base, nom, i)));
    this.pret = this.types.filter(Boolean).length === NOMS.length;
    return this;
  }

  async charger(base, nom, i) {
    const gl = this.gl;
    const buf = await (await fetch(base + nom + '.bin')).arrayBuffer();
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x314f5350) throw new Error('passant illisible : ' + nom);
    const nV = dv.getUint32(4, true), nT = dv.getUint32(8, true), nP = dv.getUint32(12, true);
    const lo = new Float32Array(buf.slice(20, 32)), hi = new Float32Array(buf.slice(32, 44));
    let o = 44;
    const pos = new Uint16Array(buf.slice(o, o + (nP + 1) * nV * 6)); o += (nP + 1) * nV * 6;
    const nrm = new Int8Array(buf.slice(o, o + nV * 3)); o += nV * 3 + ((4 - (nV * 3) % 4) % 4);
    const uv = new Uint16Array(buf.slice(o, o + nV * 4)); o += nV * 4;
    const idx = new Uint16Array(buf.slice(o, o + nT * 6));
    // >>> MANNEQUIN bloc ajouté par cuire_mannequin.py : articulations de chaque pose, rayons du corps, os et poids de chaque sommet
    o += nT * 6 + ((4 - (nT * 6) % 4) % 4);
    let sq = null, osV = null, poidsV = null;
    if (dv.getUint32(16, true) === NOS && o + 8 <= buf.byteLength) {
      const nA = dv.getUint32(o, true), nR = dv.getUint32(o + 4, true); o += 8;
      const poses = new Float32Array(buf.slice(o, o + (nP + 1) * nA * 12)); o += (nP + 1) * nA * 12;
      const R = new Float32Array(buf.slice(o, o + nR * 4)); o += nR * 4;
      osV = new Uint8Array(buf.slice(o, o + nV * 4)); o += nV * 4;
      poidsV = new Uint8Array(buf.slice(o, o + nV * 4));
      if (nA === 16 && nR >= 18) sq = { J: poses.slice(nP * 48, nP * 48 + 48), R, poses, nP };
    }
    // <<< MANNEQUIN
    const vat = gl.createTexture();
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, vat);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16UI, nV, nP + 1, 0, gl.RGB_INTEGER, gl.UNSIGNED_SHORT, pos);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const tex = gl.createTexture();
    const img = new Image();
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = () => ko(new Error('texture du passant ' + nom)); img.src = base + nom + '.jpg'; });
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    const va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, true, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, nrm, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, 0, 0);
    const ib = gl.createBuffer(), inst = new Float32Array(MAXI * 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    // >>> MANNEQUIN
    if (sq) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, osV, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, poidsV, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    }
    // <<< MANNEQUIN
    gl.bindVertexArray(null);
    this.types[i] = { nom, va, ib, inst, n: 0, vat, tex, lo, hi, nP, nIdx: nT * 3 };
    /* >>> MANNEQUIN */ this.types[i].sq = sq; /* <<< MANNEQUIN */
  }

  // Range les passants proches (et ceux qui volent) par personnage. cam : position de la caméra dans l'espace du rendu.
  update(world, time, cam) {
    if (!this.pret) return;
    for (const t of this.types) t.n = 0;
    const a = this._a || (this._a = {}), ox = world.origin.x, oz = world.origin.z;
    const pose = (perso, s, d, y, th, h, phase, rot, axe) => {
      const t = this.types[((perso % NOMS.length) + NOMS.length) % NOMS.length];
      if (t.n >= MAXI) return;
      world.road.at(s, a);
      const x = a.x + Math.cos(a.th) * d - ox, z = a.z - Math.sin(a.th) * d - oz;
      if (Math.hypot(x - cam[0], z - cam[2]) > PORTEE) return;
      const i = t.n++ * 8, I = t.inst;
      I[i] = x; I[i + 1] = y; I[i + 2] = z; I[i + 3] = a.th + th; I[i + 4] = h; I[i + 5] = phase; I[i + 6] = rot; I[i + 7] = axe;
      /* >>> MANNEQUIN */ return true; /* <<< MANNEQUIN */
    };
    for (const e of world.pietons) {
      if (e.plat) continue;
      const s = e.s + e.vel * (time - e.t0);
      pose(e.perso, s, e.d, e.y, e.vel < 0 ? Math.PI : 0, e.h, e.vel === 0 ? -1 : (e.seed * 7 + time * Math.abs(e.vel) / (0.80 * e.h)) % 1, 0, 0);
    }
    // >>> MANNEQUIN les pantins : world.js y prend le squelette de chaque personnage ; chacun reçoit une ligne de matrices d'os
    if (!world.squelettes && this.types.every(t => t.sq)) world.squelettes = this.types.map(t => t.sq);
    let nR = 0;
    for (const r of world.ragdolls) {
      if (nR >= MAXR || !r.P || !this.types[((r.perso % NOMS.length) + NOMS.length) % NOMS.length].sq || !pose(r.perso, r.s, r.d, r.y, 0, r.h, -2, nR, 0)) continue;
      if (r.osVer !== r.ver) { poserOs(world, r, r.os || (r.os = new Float32Array(NOS * 12))); this.ombre(world, r); r.osVer = r.ver; }       // un pantin couché ne se recalcule pas
      this.osBuf.set(r.os, nR * NOS * 12);
      // son ombre, du repère de la route à celui du rendu
      const O = r.ombre, k = nR++ * 8, B = this.ombres;
      world.road.at(O[0], a);
      const ct = Math.cos(a.th), st = Math.sin(a.th);
      B[k] = a.x + ct * O[1] - ox; B[k + 1] = O[2] + 0.04; B[k + 2] = a.z - st * O[1] - oz; B[k + 3] = O[7];
      B[k + 4] = ct * O[3] + st * O[4]; B[k + 5] = -st * O[3] + ct * O[4]; B[k + 6] = O[5]; B[k + 7] = O[6];
    }
    this.nOmb = nR;
    // OCCUPANTS les gens assis dans les voitures (occupants.js) : même squelette, pose recalculée à chaque image, pas d'ombre au sol
    for (const r of world.assis || []) {
      if (nR >= MAXR || !pose(r.perso, r.s, r.d, r.y, 0, r.h, -2, nR, r.teinte || 0)) continue;
      poserOs(world, r, r.os || (r.os = new Float32Array(NOS * 12)));
      this.osBuf.set(r.os, nR * NOS * 12);
      nR++;
    }
    this.nOs = nR;
    // <<< MANNEQUIN
    this.n = 0;
    const gl = this.gl;
    for (const t of this.types) {
      this.n += t.n;
      if (!t.n) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, t.ib);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, t.inst, 0, t.n * 8);
    }
    // >>> MANNEQUIN
    if (this.nOs) {
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.osTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NOS * 3, this.nOs, gl.RGBA, gl.FLOAT, this.osBuf);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ibOmbre);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.ombres, 0, this.nOmb * 8);
    }
    // <<< MANNEQUIN
  }

  // >>> MANNEQUIN
  // L'ombre d'un pantin, dans le repère de la route : ses billes projetées au sol dans la direction du soleil, résumées par une ellipse
  // (r.ombre : s, d, hauteur du sol, grand axe (d, s), demi-longueur, demi-largeur, opacité).
  ombre(world, r) {
    const O = r.ombre || (r.ombre = new Float32Array(8)), P = r.P, a = this._a, S = world.sun;
    world.road.at(r.s, a);
    const ct = Math.cos(a.th), st = Math.sin(a.th), sx = (S[0] * ct - S[2] * st) / S[1], sz = (S[0] * st + S[2] * ct) / S[1];     // le soleil dans le repère de la route, par mètre de hauteur
    // chaque bille compte deux fois, par son dessous et par son dessus : couché, l'ombre part du corps ; en l'air, elle s'en détache
    const R = r.sq.R, h = r.h;
    let g = world.solMannequin(r.s, r.d), mx = 0, mz = 0, haut = 0;
    for (let tour = 0; tour < 2; tour++) {            // deux passes : la tache tombe parfois plus bas ou plus haut que le pantin (plage, trottoir)
      mx = 0; mz = 0; haut = 0;
      for (let i = 0, j = 0; i < NB; i++, j += 3) {
        const t0 = Math.max(P[j + 1] - g - R[i] * h, 0), t1 = Math.max(P[j + 1] - g + R[i] * h, 0);
        mx += 2 * P[j] - sx * (t0 + t1); mz += 2 * P[j + 2] - sz * (t0 + t1); haut += t0;
      }
      mx /= NB * 2; mz /= NB * 2; haut /= NB;
      if (!tour) g = world.solMannequin(mz, mx);
    }
    let cxx = 0, czz = 0, cxz = 0;
    for (let i = 0, j = 0; i < NB; i++, j += 3) for (let k = -1; k < 2; k += 2) {
      const t = Math.max(P[j + 1] - g + k * R[i] * h, 0), x = P[j] - sx * t - mx, z = P[j + 2] - sz * t - mz;
      cxx += x * x; czz += z * z; cxz += x * z;
    }
    cxx /= NB * 2; czz /= NB * 2; cxz /= NB * 2;
    const m = (cxx + czz) * 0.5, e = Math.hypot((cxx - czz) * 0.5, cxz), an = 0.5 * Math.atan2(2 * cxz, cxx - czz);
    O[0] = mz; O[1] = mx; O[2] = g; O[3] = Math.cos(an); O[4] = Math.sin(an);
    O[5] = Math.min(1.75 * Math.sqrt(m + e) + 0.16 * r.h, 5.5); O[6] = Math.min(1.75 * Math.sqrt(Math.max(m - e, 0)) + 0.12 * r.h, 1.2);
    O[7] = 0.46 * Math.min(1, Math.max(0.3, 1 - haut / 7));
  }
  // <<< MANNEQUIN
  // setCommon : pose les uniformes communs (caméra, soleil…) sur le programme.
  draw(setCommon) {
    if (!this.pret || !this.n) return;
    const gl = this.gl, pr = this.prog;
    setCommon(pr);
    pr.set('uVat', 5); pr.set('uTex', 6);
    /* >>> MANNEQUIN */ pr.set('uOs', 7); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.osTex); /* <<< MANNEQUIN */
    gl.disable(gl.CULL_FACE);
    for (const t of this.types) {
      if (!t.n) continue;
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, t.vat);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, t.tex);
      pr.set('uLo', t.lo); pr.set('uHi', t.hi); pr.set('uPoses', t.nP);
      gl.bindVertexArray(t.va);
      gl.drawElementsInstanced(gl.TRIANGLES, t.nIdx, gl.UNSIGNED_SHORT, 0, t.n);
    }
    gl.activeTexture(gl.TEXTURE0);
    // >>> MANNEQUIN les ombres des pantins, mêlées au sol déjà dessiné
    if (this.nOmb) {
      setCommon(this.progOmbre);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
      gl.bindVertexArray(this.vaOmbre);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nOmb);
      gl.disable(gl.BLEND); gl.depthMask(true);
    }
    // <<< MANNEQUIN
    gl.bindVertexArray(null);
  }
}
