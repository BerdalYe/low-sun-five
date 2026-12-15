// The world: road layout, scenery placement, the player's car, scenery cars.
// Everything is deterministic: the same distance always gives the same scenery.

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
// >>> GEARBOX five gears. vTop: speed (m/s) at max rpm in each gear; A: max thrust (m/s²) in each gear;
// upshift at 6,600 rpm, downshift below 2,300; during a shift, the engine stops pushing (0.22 s going up).
export const BOITE = { vTop: [15, 27, 40, 54, 74], A: [12.5, 9.6, 7.4, 5.6, 4.2],      // (punchier: 8.8 / 6.6 / 5 / 3.8 / 2.8 before)
  goesUp: 6600, descend: 2300, limit: 7000, tUp: 0.22, tDown: 0.12 };
export function revs(v, g) { return 900 + 6100 * v / BOITE.vTop[g - 1]; }
// <<< GEARBOX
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

// --- layout ---
// >>> JUNCTION every 960 m, the city street crosses the boulevard and carries on onto a drivable pier; a big curve leads to it
export const JCT = 960;
// TWO WAYS: we start ~100 km from the very beginning of the boulevard (104 junctions), to be able to drive towards the start almost endlessly
export const ORIGINE = 104 * JCT;
const FEU_VERT = { bd: 2, tr: 0 };
export function jctDist(s) { const j = Math.round(s / JCT); return j < 1 ? 1e9 : Math.abs(s - j * JCT); }
// <<< JUNCTION

export class Road {
  constructor() {
    this.ds = 2;
    this.x = [0]; this.z = [0]; this.th = [0]; this.k = [0];
  }
  curv(s, th) {
    let k = 0.0017 * smooth(380, 470, s) * (1 - smooth(650, 760, s));       // long opening right-hand bend
    const on = smooth(820, 1000, s);
    // >>> JUNCTION big tight curve that comes out 45 m before each junction, once to the left, once to the right
    const j = Math.ceil((s + 45) / JCT), u = j * JCT - s;
    const parapet = j >= 1 ? smooth(45, 80, u) * (1 - smooth(140, 175, u)) : 0;
    k += on * (1 - parapet) * (0.0020 * snoise1(s / 520 + 3.1) + 0.0010 * snoise1(s / 190 + 17));
    k += (j % 2 ? -1 : 1) * 0.0048 * parapet;
    const e = th / 0.27;
    k -= 0.0032 * e * e * e;
    return clamp(k, -0.0050, 0.0050);
    // <<< JUNCTION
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
const LP = [[-7.6, 0], [-7.6, 1], [-7.97, 1], [-12.6, 1], [-70, 1], [-1300, 1]];   // y = 1 → kerb height
const MAXBOX = 9000, MAXPALM = 420, MAXPPL = 1400, MAXCARD = 2000;

function beachY(d) {
  for (let i = 4; i < RP.length - 1; i++) {
    if (d <= RP[i + 1][0]) return lerp(RP[i][1], RP[i + 1][1], (d - RP[i][0]) / (RP[i + 1][0] - RP[i][0]));
  }
  return -1.9;
}

// >>> RAGDOLL
// The pedestrian who is hit is a floppy rag doll: fourteen beads (hips, waist, shoulders, head, elbows, hands, knees, ankles)
// linked by rods, with joint limits (the knee only bends backwards, the elbow forwards, the torso
// mostly forwards, the head tips…). Each bead touches the ground, bounces and scrapes on it: the body flies, spins, rolls, slides
// and ends lying flat, never the same way twice. pietons3d.js derives the character's bone pose from it.
// Bead frame: x = side offset d, y = height, z = distance s along the road. Skeleton lengths in fractions of the height.
// 0 left hip, 1 right hip, 2 waist, 3 left shoulder, 4 right shoulder, 5 head, 6 left elbow, 7 left hand, 8 right elbow, 9 right hand,
// 10 left knee, 11 left ankle, 12 right knee, 13 right ankle. A character's skeleton also counts its toes (14 and 15: pietons3d.js
// derives the feet's orientation from them, without a bead); radii 16 and 17: middle of the shoulders, middle of the hips.
const MQ_N = 14, MQ_G = 9.81, MQ_MAX = 48;
const MQ_MASSE = [7, 7, 10, 6, 6, 5, 2.5, 1.8, 2.5, 1.8, 4.5, 4, 4.5, 4];
const MQ_W = MQ_MASSE.map(m => 1 / m), MQ_MTOT = MQ_MASSE.reduce((a, b) => a + b, 0);
const MQ_SECOUSSE = [0.5, 0.5, 0.7, 1.1, 1.1, 1.7, 2.0, 3.4, 2.0, 3.4, 1.8, 2.6, 1.8, 2.6];      // starting jolt of each bead (m/s)
let mqW = MQ_W;                          // inverse masses of the rag doll being solved (a bead resting on the ground weighs more)
let mqDose = 1;                          // how far a limit can move in one pass (m): it brings the limb back without catapulting it
// body segments, so two rag dolls don't pass through each other: thighs, shins, arms, forearms, hips, shoulders, flanks, neck
const MQ_SEG = [0, 10, 10, 11, 1, 12, 12, 13, 3, 6, 6, 7, 4, 8, 8, 9, 0, 1, 3, 4, 0, 3, 1, 4, 2, 5];
// default skeleton (until the characters are loaded); each character brings its own, measured on its mesh
const MQ_DEFAUT = {
  J: new Float32Array([-0.052, 0.520, 0, 0.052, 0.520, 0, 0, 0.602, -0.008, -0.085, 0.762, -0.038, 0.085, 0.762, -0.038, 0, 0.946, -0.028,
    -0.112, 0.638, -0.025, -0.124, 0.485, 0.028, 0.112, 0.638, -0.025, 0.124, 0.485, 0.028,
    -0.062, 0.280, 0.004, -0.070, 0.058, -0.010, 0.062, 0.280, 0.004, 0.070, 0.058, -0.010, -0.100, 0.006, 0.062, 0.100, 0.006, 0.062]),
  R: new Float32Array([0.05, 0.05, 0.068, 0.043, 0.043, 0.055, 0.024, 0.016, 0.024, 0.016, 0.03, 0.034, 0.03, 0.034, 0.018, 0.018, 0.06, 0.07]),
  poses: null, nP: 0,
};
const MQ_F = new Float64Array(18), MQ_O = new Float64Array(3), MQ_O2 = new Float64Array(3), MQ_TRONC = new Float64Array(4);
// Frame of a torso triangle: right (from bead a to bead b), up (from the middle of a-b towards c if sens = 1, the opposite otherwise), forward.
function mqRepere(P, a, b, c, travelDir, F, o) {
  a *= 3; b *= 3; c *= 3;
  let rx = P[b] - P[a], ry = P[b + 1] - P[a + 1], rz = P[b + 2] - P[a + 2], l = Math.hypot(rx, ry, rz) || 1;
  rx /= l; ry /= l; rz /= l;
  const ux = (P[c] - (P[a] + P[b]) * 0.5) * travelDir, uy = (P[c + 1] - (P[a + 1] + P[b + 1]) * 0.5) * travelDir, uz = (P[c + 2] - (P[a + 2] + P[b + 2]) * 0.5) * travelDir;
  let fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
  l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
  F[o] = rx; F[o + 1] = ry; F[o + 2] = rz;
  F[o + 3] = fy * rz - fz * ry; F[o + 4] = fz * rx - fx * rz; F[o + 5] = fx * ry - fy * rx;
  F[o + 6] = fx; F[o + 7] = fy; F[o + 8] = fz;
}
// The shortest rotation that brings a onto b (unit vectors), applied to v.
function mqPorte(ax, ay, az, bx, by, bz, vx, vy, vz, o) {
  const kx = ay * bz - az * by, ky = az * bx - ax * bz, kz = ax * by - ay * bx, c = ax * bx + ay * by + az * bz;
  if (c < -0.9995) { o[0] = vx; o[1] = vy; o[2] = vz; return o; }
  const q = (kx * vx + ky * vy + kz * vz) / (1 + c);
  o[0] = vx * c + ky * vz - kz * vy + kx * q; o[1] = vy * c + kz * vx - kx * vz + ky * q; o[2] = vz * c + kx * vy - ky * vx + kz * q;
  return o;
}
// Pushes bead j by a length q along n, and bead i the opposite way, each according to its mass.
function mqPousse(P, i, j, nx, ny, nz, q) {
  const wi = mqW[i], wj = mqW[j], k = Math.min(q, mqDose) / (wi + wj);
  i *= 3; j *= 3;
  P[j] += nx * k * wj; P[j + 1] += ny * k * wj; P[j + 2] += nz * k * wj;
  P[i] -= nx * k * wi; P[i + 1] -= ny * k * wi; P[i + 2] -= nz * k * wi;
}
// A skeleton's rods and limits, computed once per character.
function mqPrepare(sq) {
  const J = sq.J, R = sq.R, T = [], M = [];
  const d = (i, j) => Math.hypot(J[i * 3] - J[j * 3], J[i * 3 + 1] - J[j * 3 + 1], J[i * 3 + 2] - J[j * 3 + 2]);
  const stem = (i, j, a = 1, b = a) => { const l = d(i, j); T.push(i, j, l * a, l * b); };
  const gapAmt = (i, j, tiny) => T.push(i, j, tiny, 1e9);
  stem(0, 1); stem(0, 2); stem(1, 2); stem(3, 4); stem(3, 2); stem(4, 2);                                // pelvis and chest: two triangles around the waist
  stem(0, 3, 0.76, 1.02); stem(1, 4, 0.76, 1.02); stem(0, 4, 0.82, 1.03); stem(1, 3, 0.82, 1.03);        // the torso bends and twists, within limits
  stem(5, 3, 0.90, 1.04); stem(5, 4, 0.90, 1.04); stem(5, 2, 0.87, 1.02);                                // the head tips
  stem(3, 6); stem(6, 7); stem(4, 8); stem(8, 9);                                                        // arms
  stem(0, 10); stem(10, 11); stem(1, 12); stem(12, 13);                                                  // legs
  gapAmt(3, 7, 0.45 * (d(3, 6) + d(6, 7))); gapAmt(4, 9, 0.45 * (d(4, 8) + d(8, 9)));                      // the elbow doesn't fully close
  gapAmt(0, 11, 0.52 * (d(0, 10) + d(10, 11))); gapAmt(1, 13, 0.52 * (d(1, 12) + d(12, 13)));              // nor does the knee
  // the body doesn't pass through itself
  for (const m of [7, 9]) { gapAmt(m, 2, R[2] + 0.025); gapAmt(m, 5, R[5] + 0.02); M.push(m, 3, 4, R[16] + 0.02, m, 0, 1, R[17] + 0.015); }
  for (const c of [6, 8]) { gapAmt(c, 2, R[2] + 0.02); M.push(c, 3, 4, R[16] + 0.015); }
  for (const g of [10, 12]) { gapAmt(g, 2, 0.14); gapAmt(g, 5, 0.13); M.push(g, 3, 4, 0.13); }
  for (const c of [11, 13]) M.push(c, 0, 1, 0.13);
  gapAmt(10, 12, 0.075); gapAmt(11, 13, 0.06); gapAmt(10, 13, 0.06); gapAmt(12, 11, 0.06); gapAmt(10, 1, 0.15); gapAmt(12, 0, 0.15);
  gapAmt(7, 9, 0.04);
  sq.T = new Float64Array(T); sq.M = new Float64Array(M);
  // direction of each thigh at rest, in the pelvis frame
  const F = new Float64Array(9), D = sq.dC = new Float64Array(6);
  mqRepere(J, 0, 1, 2, 1, F, 0);
  for (let c = 0; c < 2; c++) {
    const g = (10 + c * 2) * 3, hh = c * 3, l = d(10 + c * 2, c), x = (J[g] - J[hh]) / l, y = (J[g + 1] - J[hh + 1]) / l, z = (J[g + 2] - J[hh + 2]) / l;
    D[c * 3] = x * F[0] + y * F[1] + z * F[2]; D[c * 3 + 1] = x * F[3] + y * F[4] + z * F[5]; D[c * 3 + 2] = x * F[6] + y * F[7] + z * F[8];
  }
  return sq;
}
// Joint limits, on the positions being solved.
function mqButees(r) {
  const P = r.Q, F = MQ_F, o = MQ_O, o2 = MQ_O2, D = r.sq.dC;
  mqRepere(P, 0, 1, 2, 1, F, 0);        // pelvis: right 0-2, up 3-5, forward 6-8
  mqRepere(P, 3, 4, 2, -1, F, 9);       // chest: right 9-11, up 12-14, forward 15-17
  { // the torso barely bends backwards
    const cx = (P[9] + P[12]) * 0.5 - P[6], cy = (P[10] + P[13]) * 0.5 - P[7], cz = (P[11] + P[14]) * 0.5 - P[8];
    const l = Math.hypot(cx, cy, cz), a = cx * F[6] + cy * F[7] + cz * F[8];
    if (a < -0.25 * l) { const q = (-0.25 * l - a) * 0.5; mqPousse(P, 2, 3, F[6], F[7], F[8], q); mqPousse(P, 2, 4, F[6], F[7], F[8], q); }
  }
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1;
    { // --- leg: hip H, knee K, ankle A ---
      const H = c, K = 10 + c * 2, A = 11 + c * 2;
      let tx = P[K * 3] - P[H * 3], ty = P[K * 3 + 1] - P[H * 3 + 1], tz = P[K * 3 + 2] - P[H * 3 + 2];
      const lt = Math.hypot(tx, ty, tz) || 1; tx /= lt; ty /= lt; tz /= lt;
      // the hip: little backwards, not too far across, no higher than the chest
      const zf = tx * F[6] + ty * F[7] + tz * F[8], xl = (tx * F[0] + ty * F[1] + tz * F[2]) * sg, yu = tx * F[3] + ty * F[4] + tz * F[5];
      if (zf < -0.34) mqPousse(P, H, K, F[6], F[7], F[8], (-0.34 - zf) * lt);
      if (xl > 0.62) mqPousse(P, H, K, -sg * F[0], -sg * F[1], -sg * F[2], (xl - 0.62) * lt);
      else if (xl < -0.26) mqPousse(P, H, K, sg * F[0], sg * F[1], sg * F[2], (-0.26 - xl) * lt);
      if (yu > 0.5) mqPousse(P, H, K, -F[3], -F[4], -F[5], (yu - 0.5) * lt);
      // the knee: the pelvis frame, carried by the thigh, gives the back (where the shin bends) and the hinge axis
      const ax = F[0] * D[c * 3] + F[3] * D[c * 3 + 1] + F[6] * D[c * 3 + 2], ay = F[1] * D[c * 3] + F[4] * D[c * 3 + 1] + F[7] * D[c * 3 + 2], az = F[2] * D[c * 3] + F[5] * D[c * 3 + 1] + F[8] * D[c * 3 + 2];
      mqPorte(ax, ay, az, tx, ty, tz, -F[6], -F[7], -F[8], o);
      mqPorte(ax, ay, az, tx, ty, tz, F[0], F[1], F[2], o2);
      const sx = P[A * 3] - P[K * 3], sy = P[A * 3 + 1] - P[K * 3 + 1], sz = P[A * 3 + 2] - P[K * 3 + 2], ls = Math.hypot(sx, sy, sz) || 1;
      const x = sx * o[0] + sy * o[1] + sz * o[2], y = sx * o2[0] + sy * o2[1] + sz * o2[2];
      if (x < -0.12 * ls) mqPousse(P, K, A, o[0], o[1], o[2], -0.12 * ls - x);
      if (y > 0.4 * ls) mqPousse(P, K, A, -o2[0], -o2[1], -o2[2], y - 0.4 * ls);
      else if (y < -0.4 * ls) mqPousse(P, K, A, o2[0], o2[1], o2[2], -0.4 * ls - y);
    }
    { // --- arms: shoulder S, elbow E, hand M ---
      const S = 3 + c, E = 6 + c * 2, M = 7 + c * 2;
      let ux = P[E * 3] - P[S * 3], uy = P[E * 3 + 1] - P[S * 3 + 1], uz = P[E * 3 + 2] - P[S * 3 + 2];
      const lu = Math.hypot(ux, uy, uz) || 1; ux /= lu; uy /= lu; uz /= lu;
      const ex = sg * F[9], ey = sg * F[10], ez = sg * F[11];              // towards the outside of the body
      // the shoulder: the arm doesn't go into the torso, nor far into the back
      const xo = ux * ex + uy * ey + uz * ez, zb = ux * F[15] + uy * F[16] + uz * F[17];
      if (xo < -0.45) mqPousse(P, S, E, ex, ey, ez, (-0.45 - xo) * lu);
      if (zb < -0.75) mqPousse(P, S, E, F[15], F[16], F[17], (-0.75 - zb) * lu);
      // the elbow bends towards the front of the arm
      mqPorte(ex, ey, ez, ux, uy, uz, F[15], F[16], F[17], o);
      const sx = P[M * 3] - P[E * 3], sy = P[M * 3 + 1] - P[E * 3 + 1], sz = P[M * 3 + 2] - P[E * 3 + 2], ls = Math.hypot(sx, sy, sz) || 1;
      const x = sx * o[0] + sy * o[1] + sz * o[2];
      if (x < -0.15 * ls) mqPousse(P, E, M, o[0], o[1], o[2], -0.15 * ls - x);
    }
  }
}
// What makes the rag doll readable: we separate the body's overall motion (speed and rotation, like a solid) from the flailing
// of its limbs. The flailing is damped (the joints aren't frictionless) and stays bounded, and so does the overall rotation:
// a body spinning at three turns per second and feet whipping at 25 m/s no longer read. Momentum is conserved.
function mqCalme(r, dt, keyBind) {
  const P = r.P, V = r.V;
  let cx = 0, cy = 0, cz = 0, ux = 0, uy = 0, uz = 0;
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) { const m = MQ_MASSE[i] / MQ_MTOT; cx += P[j] * m; cy += P[j + 1] * m; cz += P[j + 2] * m; ux += V[j] * m; uy += V[j + 1] * m; uz += V[j + 2] * m; }
  // angular momentum and inertia around the centre of gravity
  let lx = 0, ly = 0, lz = 0, ixx = 0, iyy = 0, izz = 0, ixy = 0, ixz = 0, iyz = 0;
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) {
    const m = MQ_MASSE[i], x = P[j] - cx, y = P[j + 1] - cy, z = P[j + 2] - cz, a = V[j] - ux, b = V[j + 1] - uy, c = V[j + 2] - uz;
    lx += m * (y * c - z * b); ly += m * (z * a - x * c); lz += m * (x * b - y * a);
    ixx += m * (y * y + z * z); iyy += m * (x * x + z * z); izz += m * (x * x + y * y); ixy -= m * x * y; ixz -= m * x * z; iyz -= m * y * z;
  }
  const e = 0.02 * MQ_MTOT * r.h * r.h; ixx += e; iyy += e; izz += e;                  // body perfectly straight: the inertia around its axis stays invertible
  const a11 = iyy * izz - iyz * iyz, a12 = ixz * iyz - ixy * izz, a13 = ixy * iyz - ixz * iyy, det = ixx * a11 + ixy * a12 + ixz * a13;
  if (!(Math.abs(det) > 1e-9)) return;
  let wx = (a11 * lx + a12 * ly + a13 * lz) / det, wy = (a12 * lx + (ixx * izz - ixz * ixz) * ly + (ixy * ixz - ixx * iyz) * lz) / det, wz = (a13 * lx + (ixy * ixz - ixx * iyz) * ly + (ixx * iyy - ixy * ixy) * lz) / det;
  const w = Math.hypot(wx, wy, wz), wmax = 11, keep = Math.exp(-dt * (keyBind > 2 ? 7 : keyBind ? 4.5 : 1.8));
  let lap = w > wmax ? wmax / w : 1;
  const vx0 = ux, vy0 = uy, vz0 = uz;                               // the overall speed before we adjust it
  // the bounces decrease: the body never goes back up higher than half its fall (a tumble at 100 km/h doesn't send it
  // skywards). On the ground and in the small hops that follow, it loses speed by rolling (at once on landing, then faster
  // the faster it goes): mown down at 130 km/h, it stops about thirty metres after touching down.
  if (keyBind) {
    const lim = 0.5 * r.fall + 0.4;
    if (uy > lim) uy = lim;
    if (r.vol > 0.08 && r.fall > 2) { ux *= 0.74; uz *= 0.74; }
    r.vol = 0;
  } else {
    r.vol += dt;
    if (uy > 0.5) r.fall = 0; else if (-uy > r.fall) r.fall = -uy;
  }
  if (r.vol < 0.25 && r.t > 0.3) {
    const v = Math.hypot(ux, uz), k = v > 1e-3 ? Math.max(0, v - (4 + 0.6 * v) * dt) / v : 0;
    ux *= k; uz *= k;
    lap *= Math.exp(-dt * (keyBind > 2 ? 4.5 : 2.2));           // and its rotation wears off the same way: it doesn't spin on the spot like a top
    if (keyBind > 2 && v < 1.5) wx = wy = wz = 0;                 // nearly stopped, resting well: it no longer rolls
  }
  for (let i = 0, j = 0; i < MQ_N; i++, j += 3) {
    const x = P[j] - cx, y = P[j + 1] - cy, z = P[j + 2] - cz;
    const sx = wy * z - wz * y, sy = wz * x - wx * z, sz = wx * y - wy * x;              // speed due to the overall rotation
    let ax = (V[j] - vx0 - sx) * keep, ay = (V[j + 1] - vy0 - sy) * keep, az = (V[j + 2] - vz0 - sz) * keep;
    const l = Math.hypot(ax, ay, az);
    if (l > 8) { const k = 8 / l; ax *= k; ay *= k; az *= k; }
    V[j] = ux + sx * lap + ax; V[j + 1] = uy + sy * lap + ay; V[j + 2] = uz + sz * lap + az;
  }
  r.turns = Math.min(w, wmax);
}
// Top of the player's car (m above its wheels), along its length: nose, hood, windscreen, roof, rear window, trunk.
const MQ_AUTO = [-2.44, 0.88, -1.9, 0.96, -0.6, 1.30, 0.35, 1.30, 1.10, 0.93, 2.44, 0.70];
function mqToit(lz) {
  const A = MQ_AUTO;
  for (let i = 2; i < A.length; i += 2) if (lz <= A[i]) return lerp(A[i - 1], A[i + 1], clamp((lz - A[i - 2]) / (A[i] - A[i - 2]), 0, 1));
  return A[A.length - 1];
}
// <<< RAGDOLL
export class World {
  constructor() {
    this.road = new Road();
    this.palmTable = new Uint8Array(1024 * 2 * 4);
    const rng = mulberry32(20261127);
    for (let i = 0; i < this.palmTable.length; i++) this.palmTable[i] = Math.floor(rng() * 256);
    // >>> SMASH the fourth byte at 0 means "felled palm tree" (read by the shadows and the planters): no palm tree is born with it
    for (let i = 3; i < this.palmTable.length; i += 4) if (!this.palmTable[i]) this.palmTable[i] = 1;
    this.smash = null; this._obj = null; this._gp = false;
    // <<< SMASH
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
    this.pietons = []; this.pedestriansGone = new Set(); this.ragdolls = [];       // TERRAIN: nearby pedestrians, pedestrians who were hit
    this.cross = []; this._feu = { bd: 2, tr: 0 }; this.tFeu = 0; this.xrng = mulberry32(4242);      // JUNCTION: crossing cars, traffic light clock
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
  // >>> TERRAIN base for driving anywhere and smashing everything
  // Ground height at (s, d): road at 0, pavement on the city side, promenade (lowered at junctions), sand sloping down to the water, piers.
  groundH(s, d) {
    if (d > 7.6) {
      const jd = jctDist(s), fr = smooth(5.0, 11.0, jd);
      if (d < 19.2) return 0.16 * fr * smooth(7.6, 7.75, d);
      if (jd < 5.3 && d < 143.2) return 0;                        // deck of the junction pier
      if (jd < 15 && d >= 143.2 && d < 165.2) return 0;           // platform at the end
      if (d < 19.3) return lerp(0.16 * fr, -0.20, (d - 19.2) / 0.1);
      return beachY(d);
    }
    if (d < -7.6) return this.curbH(s) * smooth(7.6, 7.75, -d);
    return 0;
  }
  // Solid obstacle at (s, d)? Returns its height above the ground (0 if nothing): city-side facades, promenade low wall, pier pavilion.
  wallH(s, d) {
    if (d < -13.9) { const cs = Math.abs(((s + 240) % 480 + 480) % 480 - 240); return cs < 7 ? 0 : 12; }
    if (d > 19.26 && d < 19.58) {
      if (jctDist(s) < 12) return 0;
      const u = ((s % 120) + 120) % 120, i = Math.floor(u / 12);
      return i < 10 && i % 5 !== 2 && Math.abs(u - (i * 12 + 6)) < 5.85 ? 0.38 : 0;      // 0.38 m above the promenade; a gap every 60 m
    }
    if (d > 160 && d < 167.5 && jctDist(s) < 6) return 3.4;       // pavilion at the end of the pier
    return 0;
  }
  // Pedestrians near the player, at their current position: { k, s, d, y, h, vel }. k is stable from frame to frame.
  pedestriansNear(time, out = []) {
    out.length = 0;
    for (const e of this.pietons) { e.sn = e.s + e.vel * (time - e.t0); out.push(e); }
    return out;
  }
  // A pedestrian is hit: they disappear from the scenery and go flying (speeds in the road frame, m/s). Returns the launched object.
  // >>> RAGDOLL the pedestrian becomes a floppy rag doll (see above). choc, optional, describes the hit:
  // { ns, nd: direction of what hits; v: its speed; bas: 1 = swept off their legs (they tumble); cote: -1…1 = hit from the side (they spin);
  //   avance: how far to move them forward, out of what hits them }
  cast(k, vs, vd, vy = 4.5, choc = null) {
    const i = this.pietons.findIndex(e => e.k === k);
    if (i < 0 || this.pedestriansGone.has(k)) return null;
    const e = this.pietons[i];
    this.pietons.splice(i, 1); this.pedestriansGone.add(k);
    const r = { k, s: e.sn === undefined ? e.s : e.sn, d: e.d, y: e.y, vs, vd, vy, h: e.h, seed: e.seed, character: e.character, t: 0, pose: false };
    this.launchDummy(r, e, choc);
    this.ragdolls.push(r);
    if (this.ragdolls.length > MQ_MAX) this.ragdolls.shift();
    this.builtT = -1e9;                      // the scenery silhouette is removed on the next frame
    return r;
  }
  // OCCUPANTS an occupant ejected from a car: their seated pose (beads P) and their speeds V become a free rag doll
  eject(o, sq, P, V) {
    if (!sq.T) mqPrepare(sq);
    const r = { k: 2e9 + (this.nEjected = (this.nEjected || 0) + 1), s: (P[2] + P[5]) * 0.5, d: (P[0] + P[3]) * 0.5, y: (P[1] + P[4]) * 0.5,
      vs: V[2], vd: V[0], vy: V[1], h: o.h, seed: o.seed, character: o.character, t: 0, pose: false, sq };
    r.P = Float64Array.from(P); r.V = Float64Array.from(V);
    r.Q = new Float64Array(MQ_N * 3); r.G = new Float64Array(18); r.C = new Uint8Array(MQ_N); r.N = new Float64Array(MQ_N * 3); r.W = new Float64Array(MQ_N);
    r.calme = 0; r.worm = 0; r.groundH = 0; r.fall = 2 * Math.abs(V[1]); r.vol = 0;
    this.ragdolls.push(r);
    if (this.ragdolls.length > MQ_MAX) this.ragdolls.shift();
    return r;
  }
  // The rag doll's beads, in the pose the pedestrian had (mid-stride or standing), and their starting speed: the body's,
  // a spin chosen from the hit, and enough to make it floppy (legs swept, head trailing, arms flying out).
  launchDummy(r, e, choc) {
    const sq = r.sq = (this.skeletons && this.skeletons[((r.character % 8) + 8) % 8]) || MQ_DEFAUT;
    if (!sq.T) mqPrepare(sq);
    const h = r.h, rng = mulberry32((Math.floor(r.seed * 1e6) + Math.floor(r.k % 1000003) * 7919) | 0);      // this pedestrian's randomness: always the same for them
    const P = r.P = new Float64Array(MQ_N * 3), V = r.V = new Float64Array(MQ_N * 3);
    r.Q = new Float64Array(MQ_N * 3); r.G = new Float64Array(18); r.C = new Uint8Array(MQ_N); r.N = new Float64Array(MQ_N * 3); r.W = new Float64Array(MQ_N);
    r.calme = 0; r.worm = 0; r.groundH = 0; r.fall = 2 * Math.abs(r.vy); r.vol = 0;
    const vel = e.vel || 0, nP = sq.nP, src = sq.poses || sq.J, travelDir = vel < 0 ? -1 : 1;
    let a = sq.poses ? nP * 48 : 0, b = a, f = 0;
    if (sq.poses && vel) {
      const timing = e.t0 + (r.s - e.s) / vel, ph = ((((e.seed * 7 + timing * Math.abs(vel) / (0.80 * h)) % 1) + 1) % 1) * nP;
      a = (Math.floor(ph) % nP) * 48; b = (a + 48) % (nP * 48); f = ph - Math.floor(ph);
    }
    if (choc && choc.advance) { r.s += choc.ns * choc.advance; r.d += choc.nd * choc.advance; }
    let gx = 0, gy = 0, gz = 0;
    for (let i = 0; i < MQ_N * 3; i += 3) {
      P[i] = r.d + travelDir * lerp(src[a + i], src[b + i], f) * h; P[i + 1] = r.y + lerp(src[a + i + 1], src[b + i + 1], f) * h; P[i + 2] = r.s + travelDir * lerp(src[a + i + 2], src[b + i + 2], f) * h;
      const m = MQ_MASSE[i / 3] / MQ_MTOT; gx += P[i] * m; gy += P[i + 1] * m; gz += P[i + 2] * m;
    }
    const hv = Math.hypot(r.vs, r.vd), v = choc ? choc.v : hv;
    const nz = choc ? choc.ns : hv > 0.1 ? r.vs / hv : 1, nx = choc ? choc.nd : hv > 0.1 ? r.vd / hv : 0;
    const lowPart = choc ? choc.lowPart : 0.7, cote = choc ? choc.cote : rng() * 2 - 1, fo = clamp(v / 20, 0.3, 1.3);
    // spin: tumble (the feet go forward, the head tips towards what hits), spin around the vertical, a little roll
    const w1 = -lowPart * (3 + 4 * rng()) * fo, w2 = (cote * (4.5 + 4.5 * rng()) + (rng() - 0.5) * 2) * fo, w3 = (rng() - 0.5) * 4 * fo;
    const ox = w1 * nz + w3 * nx, oy = w2, oz = -w1 * nx + w3 * nz;
    // what makes the rag doll: the swept legs go forward, the head trails behind, the torso folds in two (forwards or
    // backwards, at random), and each joint gets its jolt, the stronger the further it is from the trunk
    const mowed = lowPart * clamp(0.2 * v, 1.8, 4.5), trailing = Math.min(0.12 * v, 3), fold = (rng() * 2 - 0.7) * Math.min(1.2 + 0.08 * v, 3), se = clamp(v / 14, 0.6, 1.2);
    let kx = 0, ky = 0, kz = 0;
    for (let i = 0; i < MQ_N; i++) {
      const j = i * 3, px = P[j] - gx, py = P[j + 1] - gy, pz = P[j + 2] - gz;
      const ax = oy * pz - oz * py, ay = oz * px - ox * pz, az = ox * py - oy * px;         // the spin
      const al = MQ_SECOUSSE[i] * se * (0.5 + rng()), th = rng() * 6.283, el = (rng() - 0.35) * 1.4;
      let cx = Math.cos(th) * al, cy = el * al, cz = Math.sin(th) * al;
      const q = (i === 11 || i === 13 ? 1.1 * mowed : i === 10 || i === 12 ? 0.55 * mowed : i === 5 ? fold - trailing : i === 3 || i === 4 ? fold : i < 2 ? -0.5 * fold : 0);
      cx += nx * q; cz += nz * q; if (i >= 10) cy += 0.3 * q;
      V[j] = ax + cx; V[j + 1] = ay + cy; V[j + 2] = az + cz;
      const m = MQ_MASSE[i] / MQ_MTOT; kx += cx * m; ky += cy * m; kz += cz * m;
    }
    for (let j = 0; j < MQ_N * 3; j += 3) { V[j] += r.vd - kx; V[j + 1] += r.vy - ky; V[j + 2] += r.vs - kz; }     // the centre of gravity leaves at the requested speed
  }
  // Ground height for a rag doll: the world's ground, and the promenade's low wall, seen as a steep-sided bump
  // (a sharp step would make the beads jump at once: a body left across the wall would never stop jittering).
  dummyGround(s, d) {
    if (d > 19.0 && d < 19.84) {
      const m = this.wallH(s, 19.42);
      if (m > 0 && m < 1) return lerp(this.groundH(s, d), this.groundH(s, 19.1) + m, clamp(Math.min(d - 19.0, 19.84 - d) / 0.26, 0, 1));
    }
    return this.groundH(s, d);
  }
  // One rag doll step: each bead moves, then rods, limits and contacts (ground, player's car, facades) are solved on the positions;
  // the speeds follow, with bounce and friction for the beads touching the ground.
  stepDummy(r, dt, auto, neighbours) {
    const P = r.P, V = r.V, Q = r.Q, G = r.G, C = r.C, N = r.N, sq = r.sq, Rr = sq.R, h = r.h, T = sq.T, M = sq.M, W = r.W;
    // the ground under each bead, where it will be at the end of the step, body thickness included; keeps the smallest ground clearance
    let keep = 9;
    for (let i = 0; i < MQ_N; i++) {
      const j = i * 3;
      G[i] = this.dummyGround(P[j + 2] + V[j + 2] * dt, P[j] + V[j] * dt) + Rr[i] * h;
      keep = Math.min(keep, P[j + 1] + Math.min(V[j + 1], 0) * dt - G[i]);
    }
    G[16] = this.dummyGround((P[11] + P[14]) * 0.5, (P[9] + P[12]) * 0.5) + Rr[16] * h;
    G[17] = this.dummyGround((P[2] + P[5]) * 0.5, (P[0] + P[3]) * 0.5) + Rr[17] * h;
    if (auto && (Math.abs(P[2] - auto.s) > 7 || Math.abs(P[0] - auto.d) > 7)) auto = null;
    // the promenade palm trees close by (one per row at most), if still standing: trunks not to pass through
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
    // in the air, one step is enough; near the ground, the car or a trunk, three small steps: impacts are solved much better
    const stepLen = keep < 0.12 || auto || nt ? Math.max(1, Math.ceil(dt * 300 - 1e-6)) : 1, IT = 4, dtTout = dt;
    dt /= stepLen;
    let vmax = 0, keyBind = 0, cx = 0, cy = 0, cz = 0;
    for (let sp = 0; sp < stepLen; sp++) {
      // a bead resting on something (ground, car, trunk, facade) weighs five times more while it is there: the body leans on it,
      // or stops with it, instead of pushing it away or stretching
      for (let i = 0; i < MQ_N; i++) W[i] = MQ_W[i] * (C[i] ? 0.2 : 1);
      mqW = W;
      for (let j = 0; j < MQ_N * 3; j += 3) { V[j + 1] -= MQ_G * dt; Q[j] = P[j] + V[j] * dt; Q[j + 1] = P[j + 1] + V[j + 1] * dt; Q[j + 2] = P[j + 2] + V[j + 2] * dt; }
      // the rods are rigid; the limits (gaps to keep, joints) only correct at 1.5 m/s per pass: they damp, they don't eject
      const amount = mqDose = 1.5 * dt;
      for (let it = 0; it < IT; it++) {
        for (let k = 0; k < T.length; k += 4) {
          const a = T[k], b = T[k + 1], i = a * 3, j = b * 3;
          const dx = Q[j] - Q[i], dy = Q[j + 1] - Q[i + 1], dz = Q[j + 2] - Q[i + 2], l = Math.hypot(dx, dy, dz), lo = T[k + 2] * h, hi = T[k + 3] * h;
          if ((l >= lo && l <= hi) || l < 1e-9) continue;
          const wi = W[a], wj = W[b];
          let e = l - (l < lo ? lo : hi);
          if (lo !== hi) e = clamp(e, -amount, amount);
          const q = e / (l * (wi + wj));
          Q[i] += dx * q * wi; Q[i + 1] += dy * q * wi; Q[i + 2] += dz * q * wi;
          Q[j] -= dx * q * wj; Q[j + 1] -= dy * q * wj; Q[j + 2] -= dz * q * wj;
        }
        // the middle of the shoulders and of the hips keep hands, elbows, knees and ankles at a distance
        for (let k = 0; k < M.length; k += 4) {
          const i = M[k] * 3, a = M[k + 1] * 3, b = M[k + 2] * 3, tiny = M[k + 3] * h;
          const dx = Q[i] - (Q[a] + Q[b]) * 0.5, dy = Q[i + 1] - (Q[a + 1] + Q[b + 1]) * 0.5, dz = Q[i + 2] - (Q[a + 2] + Q[b + 2]) * 0.5, l = Math.hypot(dx, dy, dz);
          if (l >= tiny || l < 1e-9) continue;
          const wi = W[M[k]], wa = W[M[k + 1]] * 0.5, wb = W[M[k + 2]] * 0.5, q = Math.min(tiny - l, amount) / (l * (wi + (wa + wb) * 0.5));
          Q[i] += dx * q * wi; Q[i + 1] += dy * q * wi; Q[i + 2] += dz * q * wi;
          Q[a] -= dx * q * wa; Q[a + 1] -= dy * q * wa; Q[a + 2] -= dz * q * wa;
          Q[b] -= dx * q * wb; Q[b + 1] -= dy * q * wb; Q[b + 2] -= dz * q * wb;
        }
        if ((it & 1) || it === IT - 1) mqButees(r);
        C.fill(0);
        // the player's car (first and last passes: in between, the rods make the rest of the body follow): a bead that
        // came from above stays on the metal, the others leave by the shortest way (nose, rear or side), never being moved
        // faster than the car comes at them; what is lying down goes underneath
        if (auto && (it === 0 || it === IT - 1)) for (let i = 0; i < MQ_N; i++) {
          const j = i * 3, rad = Rr[i] * h, dx = Q[j] - auto.d, dz = Q[j + 2] - auto.s;
          const lz = dz * auto.cy + dx * auto.sy, lx = -dz * auto.sy + dx * auto.cy, ly = Q[j + 1] - auto.y;
          const co = 0.965 + rad - Math.abs(lx), av = 2.44 + rad - lz, ar = lz + 2.44 + rad;
          if (co <= 0 || av <= 0 || ar <= 0 || ly < 0.30) continue;
          const up = mqToit(lz) + rad - ly;
          if (up <= 0) continue;
          const lz0 = (P[j + 2] - auto.s) * auto.cy + (P[j] - auto.d) * auto.sy + auto.v * dt;        // where it was, seen from the car
          let ax = 0, ay = 0, az = 0, m = up;
          if (r.t > 0.12 && P[j + 1] - auto.y >= mqToit(lz0) + rad - 0.1) ay = 1;                  // (at the moment of impact, it's the nose that pushes)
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
        // the facades, the palm trunks (the body wraps around them)
        for (let i = 0; i < MQ_N; i++) {
          const j = i * 3, lim = -13.9 + Rr[i] * h;
          if (Q[j] < lim && P[j] > lim - 0.3 && this.wallH(Q[j + 2], -14) > 1) { Q[j] = lim; C[i] |= 4; }
          if (it >= IT - 2) for (let t = 0; t < nt; t += 2) {
            const dx = Q[j] - MQ_TRONC[t + 1], dz = Q[j + 2] - MQ_TRONC[t], l = Math.hypot(dx, dz), missing = 0.24 + Rr[i] * h - l;
            if (missing <= 0 || l < 1e-6 || Q[j + 1] - G[i] > 5) continue;
            const q = Math.min(missing, (1 + 0.5 * Math.hypot(V[j], V[j + 2])) * dt) / l;
            Q[j] += dx * q; Q[j + 2] += dz * q; C[i] |= 4; W[i] = MQ_W[i] * 0.2;
          }
        }
        // the other rag dolls (five at most: that is what costs most when a whole café terrace flies): each bead stays out of
        // their limbs; a rag doll lying down no longer moves, a moving rag doll gives way by half
        if (neighbours && it >= IT - 2) for (const o of neighbours) {
          const B = o.P, Ro = o.sq.R, part = o.pose ? 1 : 0.5;
          for (let i = 0; i < MQ_N; i++) {
            const j = i * 3, x = Q[j], y = Q[j + 1], z = Q[j + 2], ri = Rr[i] * h;
            let worstOne = 0, px = 0, py = 0, pz = 0;                 // the most deeply sunk limb decides, alone
            for (let k = 0; k < MQ_SEG.length; k += 2) {
              const a = MQ_SEG[k] * 3, b = MQ_SEG[k + 1] * 3, ex = B[b] - B[a], ey = B[b + 1] - B[a + 1], ez = B[b + 2] - B[a + 2];
              const u = clamp(((x - B[a]) * ex + (y - B[a + 1]) * ey + (z - B[a + 2]) * ez) / (ex * ex + ey * ey + ez * ez + 1e-9), 0, 1);
              const dx = x - B[a] - ex * u, dy = y - B[a + 1] - ey * u, dz = z - B[a + 2] - ez * u, l = Math.hypot(dx, dy, dz);
              const missing = ri + lerp(Ro[MQ_SEG[k]], Ro[MQ_SEG[k + 1]], u) * o.h - l;
              if (missing > worstOne && l > 1e-6) { worstOne = missing; px = dx / l; py = dy / l; pz = dz / l; }
            }
            if (worstOne > 0) { const q = Math.min(worstOne, amount * 1.5) * part; Q[j] += px * q; Q[j + 1] += py * q; Q[j + 2] += pz * q; }
          }
        }
        // the ground
        for (let i = 0; i < MQ_N; i++) if (Q[i * 3 + 1] < G[i]) { Q[i * 3 + 1] = G[i]; C[i] |= 1; W[i] = MQ_W[i] * 0.2; }
        let m = (Q[10] + Q[13]) * 0.5;
        if (m < G[16]) { Q[10] += G[16] - m; Q[13] += G[16] - m; C[3] |= 1; C[4] |= 1; }
        m = (Q[1] + Q[4]) * 0.5;
        if (m < G[17]) { Q[1] += G[17] - m; Q[4] += G[17] - m; C[0] |= 1; C[1] |= 1; }
      }
      mqW = MQ_W;
      // speeds; on the ground: bounce (the torso and head bounce more than the limbs; sand damps) and friction
      const inv = 1 / dt;
      let sum = 0;
      vmax = 0; keyBind = 0; cx = 0; cy = 0; cz = 0;
      for (let i = 0; i < MQ_N; i++) {
        const j = i * 3;
        let vx = (Q[j] - P[j]) * inv, vy = (Q[j + 1] - P[j + 1]) * inv, vz = (Q[j + 2] - P[j + 2]) * inv;
        if (C[i] & 2) {
          // against the car: the bead takes at most the metal's speed, it isn't catapulted
          const ax = N[j], ay = N[j + 1], az = N[j + 2], ux = auto.v * auto.sy, uz = auto.v * auto.cy;
          const vn = (vx - ux) * ax + vy * ay + (vz - uz) * az, v0 = (V[j] - ux) * ax + V[j + 1] * ay + (V[j + 2] - uz) * az;
          const tooMuch = vn - Math.max(v0, ay ? Math.min(vn, 2.5) : 0);                   // over the top, the hood or the windscreen lifts it a little
          if (tooMuch > 0) { vx -= ax * tooMuch; vy -= ay * tooMuch; vz -= az * tooMuch; }
        }
        if (C[i] & 1) {
          const v0 = V[j + 1], sandy = Q[j] > 19.3;
          const bounce = v0 < -1.5 ? -v0 * (sandy ? 0.10 : i < 6 ? 0.42 : 0.28) : 0;
          vy = Math.max(bounce, Math.min(vy, 0.5));
          const jt = (sandy ? 1.3 : 0.8) * Math.max(vy - v0, 0), vt = Math.hypot(vx, vz);
          if (vt <= jt) vx = vz = 0; else { const k = 1 - jt / vt; vx *= k; vz *= k; }
          keyBind++;
        }
        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > 14400) { const k = 120 / Math.sqrt(v2); vx *= k; vy *= k; vz *= k; }           // safeguard, never reached in play
        if (v2 > vmax) vmax = v2;
        V[j] = vx; V[j + 1] = vy; V[j + 2] = vz; P[j] = Q[j]; P[j + 1] = Q[j + 1]; P[j + 2] = Q[j + 2];
        const mm = MQ_MASSE[i] / MQ_MTOT; cx += vx * mm; cy += vy * mm; cz += vz * mm; sum += vx + vy + vz + Q[j] + Q[j + 1] + Q[j + 2];
      }
      if (!Number.isFinite(sum)) { r.invalide = true; return; }
      mqCalme(r, dt, keyBind);
    }
    dt = dtTout;
    r.s = (P[2] + P[5]) * 0.5; r.d = (P[0] + P[3]) * 0.5; r.y = (P[1] + P[4]) * 0.5;       // the pelvis
    r.vs = cz; r.vd = cx; r.vy = cy; r.groundH = keyBind; r.worm++;
    // it no longer moves (or barely: resting, the body stopped, a limb still quivering on a neighbour): it stays lying there
    r.calme = keyBind && (vmax < 0.16 || (keyBind > 1 && vmax < 1 && cx * cx + cy * cy + cz * cz < 0.05)) ? r.calme + dt : 0;
    if (r.calme > (vmax < 0.16 ? 0.5 : 0.8) || (r.t > 20 && keyBind)) { r.pose = true; V.fill(0); }
  }
  stepRagdolls(dt) {
    const R = this.ragdolls;
    if (!R.length || !(dt > 0)) return;
    const p = this.p, c = this.smash;
    let auto = null;
    if (c && !(this.crash && this.crash.playerDyn)) {
      auto = this._auto || (this._auto = {});
      auto.s = p.s; auto.d = p.d; auto.y = c.y || 0; auto.v = p.v; auto.cy = Math.cos(p.yaw); auto.sy = Math.sin(p.yaw);
    }
    for (let i = R.length - 1; i >= 0; i--) {
      const r = R[i];
      r.t += dt;
      if (!r.pose) {
        let neighbours = null;
        for (const o of R) if (o !== r && o.P && Math.abs(o.s - r.s) < 2.4 && Math.abs(o.d - r.d) < 2.4 && Math.abs(o.y - r.y) < 2.4 && (neighbours || (neighbours = [])).push(o) >= 5) break;
        this.stepDummy(r, dt, auto, neighbours);
      }
      if (r.t > 45 || Math.abs(r.s - this.p.s) > 400 || r.invalide) R.splice(i, 1);
    }
  }
  // <<< RAGDOLL
  // <<< TERRAIN
  // >>> SMASH breakable objects: the boxes (and the shadow, and the people) added after objet(type, s, d) form a single object, until the next objet()
  object(type, s, d) { this._obj = type && this.smash ? this.smash.object(type, s, d) : null; }
  // <<< SMASH
  curbH(s) {
    const cs = Math.abs(((s + 240) % 480 + 480) % 480 - 240);
    return 0.16 * smooth(6.0, 9.0, cs);
  }
  // position in render space
  toRender(s, d, out) {
    const a = this.road.at(s, this._a);
    out.x = a.x + Math.cos(a.th) * d - this.origin.x;
    out.z = a.z - Math.sin(a.th) * d - this.origin.z;
    out.th = a.th;
    return out;
  }

  needsBuild(time) {
    if (Math.abs(this.p.s - this.builtS) > 64 || (this.viewDir || 1) !== (this.builtSens || 1)) return 'tout';      // TWO WAYS: we rebuild when making a U-turn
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
    const sv = this.viewDir || 1;      // TWO WAYS: the world extends ahead, in the direction we look
    const sStart = Math.floor((sv > 0 ? sP - 260 : sP + 260 - (this.ROWS - 1) * this.STEP) / this.STEP) * this.STEP;      // BEHIND: 260 m built behind you (96 before): you see the police coming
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
      const fr = smooth(5.0, 11.0, jctDist(s));      // JUNCTION: promenade level with the road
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
    // instanced scenery
    this.nBoxes = 0; this.nPalms = 0; this.nPeople = 0; this.nCards = 0;
    /* >>> SMASH */ if (this.smash) this.smash.debut(); /* <<< SMASH */
    const b0 = Math.floor(sStart / CFG.block), b1 = Math.floor(sEnd / CFG.block);
    for (let b = b0; b <= b1; b++) { this.genLeft(b); this.genRight(b); }
    for (let row = 0; row < 2; row++) {
      const c = row === 0 ? CFG.palmA : CFG.palmB;
      for (let k = Math.ceil((sStart + 4) / c.sp); k <= Math.floor((sEnd - 4) / c.sp); k++) {
        const p = this.palm(row, k);
        if (jctDist(p.s) < 12) continue;               // JUNCTION
        const la = (p.lean - 0.5) * 2.2, lb = (p.v - 0.5) * 1.6;
        this.addPalm(p.s, p.d, 0.16, p.h, p.v * 6.283, la, lb, row === 0 ? 0.95 : 1.12);
      }
    }
    for (let k = Math.ceil((sStart + 8) / 13); k < Math.floor((sEnd - 20) / 13); k++) {
      const p0 = this.palm(0, k), p1 = this.palm(0, k + 1);
      /* >>> SMASH */ this.object('guirlande', (p0.s + p1.s) / 2, 9.4); /* <<< SMASH */
      for (let i = 1; i < 9; i++) {
        const t = i / 9;
        this.addBox(lerp(p0.s, p1.s, t), 9.4, 0.16 + 5.6 - 1.1 * Math.sin(Math.PI * t), 0.09, 0.11, 0.09, 5, [0.46, 0.30, 0.12], 0.5);
      }
      const ms = (p0.s + p1.s) / 2;
      /* >>> SMASH */ this.object('jardiniere', ms, 8.60); /* <<< SMASH */
      this.addBox(ms, 8.60, 0.16, 2.4, 0.36, 0.56, 6, [0.58, 0.54, 0.48], 0.4);
      this.addBox(ms, 8.60, 0.48, 2.2, 0.30, 0.44, 7, [0.5, 0.5, 0.5], 0.13 + (k % 5) * 0.2);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    this.nCardsFixe = this.nCards;
    this.genPeople(time);
    this.builtS = sP; this.builtT = time; this.builtSens = sv;
  }

  addBox(s, d, y, sx, sy, sz, style, col, seed, p0 = 0, p1 = 0) {
    if (this.nBoxes >= MAXBOX || s < this.sStart - 40 || s > this.sEnd + 40) return;
    if (!this._jetee && d > 7.6 && d < 150 && jctDist(s) < (d < 19.6 ? 12 : 7.5 + sx * 0.5)) return;      // JUNCTION: clear crossing
    /* >>> SMASH object already broken: its boxes don't come back */ if (this._obj === 0) return; /* <<< SMASH */
    const a = this.road.at(s, this._a);
    const i = this.nBoxes++ * 16, B = this.boxes;
    B[i] = a.x + Math.cos(a.th) * d - this.origin.x; B[i + 1] = y; B[i + 2] = a.z - Math.sin(a.th) * d - this.origin.z; B[i + 3] = a.th;
    B[i + 4] = sx; B[i + 5] = sy; B[i + 6] = sz; B[i + 7] = style;
    B[i + 8] = col[0]; B[i + 9] = col[1]; B[i + 10] = col[2]; B[i + 11] = seed;
    B[i + 12] = s; B[i + 13] = d; B[i + 14] = p0; B[i + 15] = p1;
    /* >>> SMASH */ if (this._obj) this.smash.boite(this._obj, i, s, d); /* <<< SMASH */
  }
  addPalm(s, d, y, h, rot, leanX, leanZ, sc) {
    if (this.nPalms >= MAXPALM || s < this.sStart || s > this.sEnd) return;
    /* >>> SMASH felled palm tree: it doesn't come back */ if (this.smash && !this.smash.palmTree(this.nPalms, s, d, y, h, rot, leanX, leanZ, sc)) return; /* <<< SMASH */
    const a = this.road.at(s, this._a);
    const i = this.nPalms++ * 8, P = this.palms;
    P[i] = a.x + Math.cos(a.th) * d - this.origin.x; P[i + 1] = y; P[i + 2] = a.z - Math.sin(a.th) * d - this.origin.z; P[i + 3] = h;
    P[i + 4] = rot; P[i + 5] = leanX; P[i + 6] = leanZ; P[i + 7] = sc;
  }
  // A scenery pedestrian, with their key: ignored if they were hit; added to the nearby list if close to the player.
  addPieton(k, s, d, y, h, seed, vel) {
    if (this.pedestriansGone.has(k)) return;
    const close_by = Math.abs(s - this.p.s - 30 * (this.viewDir || 1)) < 110, n0 = this.nPeople;
    this.addPerson(s, d, y, h, seed, vel);
    if (close_by && this.nPeople > n0) {
      // seated customers (small, still) keep their silhouette: the 3D characters have no seated pose
      const flatOut = vel === 0 && h < 1.45;
      this.pietons.push({ k, s, d, y, h, seed, vel, t0: this._tGen, character: Math.floor(seed * 977) % 8, flatOut });
      if (!flatOut) this.people[n0 * 8 + 7] = 1;            // their silhouette fades out near the camera: a 3D character replaces it
    }
  }
  addPerson(s, d, y, h, seed, vel) {
    // >>> SMASH the people placed by the scenery (café terraces, bus shelters, bar, volleyball, piers) are kept apart and rendered with the pedestrians: they can be hit
    if (!this._gp && this.smash) { this.smash.putDown(this._obj, s, d, y, h, seed); return; }
    // <<< SMASH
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
    /* >>> SMASH a broken object's shadow goes with it */ if (this._obj === 0) return; if (this._obj) this.smash.infoCard(this._obj, this.nCards * 8); /* <<< SMASH */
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
        /* >>> SMASH */ this.object('immeuble', sc, dF); /* <<< SMASH */
        this.addBox(sc, dF - depth / 2, 0, w, H, depth, 0, col, seed, floors, acc);
        /* >>> SMASH */ this.object(); /* <<< SMASH */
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
        /* >>> SMASH */ this.object('marquise', sc, dF); /* <<< SMASH */
        if (rng() < 0.8) this.addBox(sc + (rng() - 0.5) * w * 0.2, dF + 1.15, 2.92, w * (0.35 + rng() * 0.3), 0.22, 2.3, 6, WHITE, rng());
        /* >>> SMASH */ this.object('auvent', sc, dF); /* <<< SMASH */
        if (rng() < 0.6) this.addBox(sc - w * 0.25 + rng() * w * 0.5, dF + 0.80, 2.34, w * (0.25 + rng() * 0.2), 0.12, 1.5, 8, AWN[Math.floor(rng() * AWN.length)], rng());
        /* >>> SMASH */ this.object('neon', sc, dF); /* <<< SMASH */
        if (rng() < 0.55) {
          const nc = NEON[Math.floor(rng() * NEON.length)], nx = sc + (rng() - 0.5) * w * 0.7;
          this.addBox(nx, dF + 0.12, 3.6, 0.12, Math.max(1.5, H - 5.2), 0.12, 5, nc, 0.5);
          if (rng() < 0.5) this.addBox(nx + 0.45, dF + 0.12, 3.6, 0.12, Math.max(1.5, H - 6.2), 0.12, 5, nc, 0.5);
        }
        /* >>> SMASH */ this.object(); /* <<< SMASH */
        for (let i = 0; i < 2; i++) this.addBox(sc + (rng() - 0.5) * w * 0.7, dF - depth * (0.25 + rng() * 0.5), H, 1.2 + rng() * 1.6, 0.8 + rng() * 0.8, 1.2 + rng() * 1.4, 6, [0.36, 0.35, 0.33], rng());
        /* >>> SMASH */ this.object('enseigne', sc, dF); /* <<< SMASH */
        if (rng() < 0.6) {
          const nc = NEON[Math.floor(rng() * NEON.length)];
          this.addBox(sc + (rng() - 0.5) * w * 0.5, dF + 0.05, 3.05, 2.0 + rng() * 2.2, 0.42, 0.06, 5, nc.map(c => c * 0.42), 0.5);
        }
        /* >>> SMASH */ this.object(); /* <<< SMASH */
        this.addBox(sc + (rng() - 0.5) * w * 0.5, dF - depth * 0.3, H + 0.5, 0.10, 3.4 + rng() * 2.5, 0.10, 6, [0.20, 0.20, 0.20], rng());
        if (rng() < 0.45) this.addBox(sc - w * 0.3, dF - depth * 0.5, H, 2.0, 1.9, 2.0, 6, [0.30, 0.25, 0.20], rng());
        if (floors >= 3 && rng() < 0.4) this.addBox(sc, dF - depth * 0.5, H, w * 0.5, 2.7, depth * 0.5, 6, col, rng());
        this.addBox(sc + w * 0.18, dF - depth * 0.6, H, 3.0, 1.6, 3.0, 6, [0.32, 0.31, 0.30], rng());
      } else if (t < 0.88) {
        const floors = 6 + Math.floor(rng() * 5);
        const H = floors * 3.2 + 1.0, depth = 16 + rng() * 4;
        const c2 = [PASTEL[6], PASTEL[8], PASTEL[5], PASTEL[3], PASTEL[7]][Math.floor(rng() * 5)];
        /* >>> SMASH */ this.object('immeuble', sc, dF - 1.5); /* <<< SMASH */
        this.addBox(sc, dF - 1.5 - depth / 2, 0, w, H, depth, 1, c2, seed, floors, acc);
        /* >>> SMASH */ this.object(); /* <<< SMASH */
        for (let f = 1; f < floors; f++) {
          this.addBox(sc, dF - 1.5 + 0.65, f * 3.2 - 0.02, w - 0.8, 0.24, 1.4, 6, WHITE, 0.5);
          this.addBox(sc, dF - 1.5 + 1.33, f * 3.2 + 0.22, w - 0.8, 1.0, 0.04, 10, [0.05, 0.05, 0.055], 0.5);
        }
        this.addBox(sc - w * 0.2, dF - 1.5 - depth * 0.5, H, w * 0.3, 2.6, depth * 0.4, 6, c2, rng());
        if (rng() < 0.5) {
          this.addBox(sc + w * 0.1, dF - 2.2, H + 1.3, w * 0.5, 3.0, 0.24, 8, AWN[Math.floor(rng() * AWN.length)], rng());
          for (const o of [-0.2, 0.2]) this.addBox(sc + w * (0.1 + o), dF - 2.5, H, 0.14, 1.4, 0.14, 6, [0.15, 0.15, 0.15], 0.2);
        }
        /* >>> SMASH */ this.object('auvent', sc, dF - 1.5); /* <<< SMASH */
        this.addBox(sc, dF - 1.5 + 0.9, 2.55, w * 0.8, 0.12, 1.7, 8, AWN[Math.floor(rng() * AWN.length)], rng());
        /* >>> SMASH */ this.object(); /* <<< SMASH */
      } else {
        const n = 2 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) this.addPalm(s + 2 + rng() * (w - 4), -15 - rng() * 9, this.curbH(sc), 7 + rng() * 5, rng() * 6.28, (rng() - 0.5) * 1.6, (rng() - 0.5) * 1.6, 0.85 + rng() * 0.2);
        this.addBox(sc, dF - 9, 0, w * 0.6, 0.5, 9, 6, [0.20, 0.19, 0.18], rng());
      }
      // pastel low wall, hedges, small garden palm tree
      const gap = 1.4 + rng() * 1.2, wl = w / 2 - gap - 0.4;
      const terrace = t < 0.70 && rng() < 0.5;
      if (terrace) {
        // café terrace: cream parasols, tables, chairs, seated customers, planters at both ends
        const yc = this.curbH(sc), nt = Math.max(2, Math.floor((w - 3) / 3.6));
        for (let i = 0; i < nt; i++) {
          const ts = s + 1.8 + (i + 0.5) * (w - 3.6) / nt, td = -11.55 + (rng() - 0.5) * 0.5;
          /* >>> SMASH */ this.object('parasolT', ts, td); /* <<< SMASH */
          this.addBox(ts, td, yc, 0.06, 2.35, 0.06, 6, [0.10, 0.10, 0.10], 0.2);
          this.addBox(ts, td, yc + 2.28, 2.9, 0.62, 2.9, 9, [0.78, 0.72, 0.60], 0.35);
          /* >>> SMASH */ this.object('table', ts, td); /* <<< SMASH */
          this.addBox(ts, td, yc, 0.78, 0.74, 0.78, 6, [0.10, 0.085, 0.07], 0.2);
          for (const sg of [-1, 1]) {
            /* >>> SMASH */ this.object('chaise', ts + sg * 0.78, td); /* <<< SMASH */
            this.addBox(ts + sg * 0.78, td, yc, 0.42, 0.84, 0.42, 6, [0.16, 0.12, 0.09], 0.2);
            if (rng() < 0.75) this.addPerson(ts + sg * 0.80, td + 0.02, yc, 1.30 + rng() * 0.08, rng(), 0);
          }
          const a = this.road.at(ts, this._a);
          /* >>> SMASH */ this.object('parasolT', ts, td); /* <<< SMASH */
          this.addCard(a.x + Math.cos(a.th) * td - this.origin.x, yc + 0.01, a.z - Math.sin(a.th) * td - this.origin.z, 9.0, 2.7, 0.36, 0, a.th);
        }
        /* >>> SMASH */ this.object('bac', s + 0.7, -11.55); /* <<< SMASH */
        this.addBox(s + 0.7, -11.55, yc, 0.55, 0.95, 2.4, 7, col, rng());
        /* >>> SMASH */ this.object('bac', s + w - 0.7, -11.55); /* <<< SMASH */
        this.addBox(s + w - 0.7, -11.55, yc, 0.55, 0.95, 2.4, 7, col, rng());
        /* >>> SMASH */ this.object('auventT', sc, dF); /* <<< SMASH */
        this.addBox(sc, dF + 0.72, 2.40, w * 0.86, 0.12, 1.5, 8, AWN[Math.floor(rng() * AWN.length)], rng());
      } else if (wl > 1.5) {
        /* >>> SMASH */ this.object('muretJ', sc - gap - wl / 2, -12.95); /* <<< SMASH */
        this.addBox(sc - gap - wl / 2, -12.95, this.curbH(sc), wl, 0.92, 0.26, 6, pale, rng());
        /* >>> SMASH */ this.object('muretJ', sc + gap + wl / 2, -12.95); /* <<< SMASH */
        this.addBox(sc + gap + wl / 2, -12.95, this.curbH(sc), wl, 0.92, 0.26, 6, pale, rng());
        /* >>> SMASH */ this.object('haie', sc - gap - wl / 2, -13.62); /* <<< SMASH */
        this.addBox(sc - gap - wl / 2, -13.62, this.curbH(sc), wl * (0.5 + rng() * 0.45), 1.15 + rng() * 0.5, 0.95, 7, col, rng());
        /* >>> SMASH */ this.object('haie', sc + gap + wl / 2, -13.62); /* <<< SMASH */
        if (rng() < 0.8) this.addBox(sc + gap + wl * (0.3 + rng() * 0.3), -13.62, this.curbH(sc), wl * 0.45, 1.0 + rng() * 0.7, 0.95, 7, col, rng());
        /* >>> SMASH */ this.object(); /* <<< SMASH */
      }
      /* >>> SMASH */ this.object(); /* <<< SMASH */
      if (rng() < 0.5) this.addPalm(s + w + 0.8, -13.4, this.curbH(sc), 5.5 + rng() * 4.5, rng() * 6.28, (rng() - 0.5) * 1.4, (rng() - 0.5) * 1.4, 0.8);
      s += w + 1.5 + rng() * 4;
      if (s > S1 - 11) break;
    }
    // towers in the second and third rows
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
    // parking meters, fire hydrants, lights at the junctions
    for (let s2 = Math.ceil(S0 / 8) * 8; s2 < S1; s2 += 8) {
      const cs = Math.abs(((s2 + 240) % 480 + 480) % 480 - 240);
      if (cs < 11) continue;
      const y = this.curbH(s2);
      /* >>> SMASH */ this.object('parcmetre', s2 + 2, -8.18); /* <<< SMASH */
      this.addBox(s2 + 2, -8.18, y, 0.07, 1.12, 0.07, 6, [0.07, 0.075, 0.08], 0.3);
      this.addBox(s2 + 2, -8.18, y + 1.12, 0.17, 0.24, 0.13, 6, [0.22, 0.23, 0.24], 0.3);
      /* >>> SMASH */ this.object('borne', s2 + 5, -8.35); /* <<< SMASH */
      if (((s2 / 8) % 7 + 7) % 7 === 3) this.addBox(s2 + 5, -8.35, y, 0.26, 0.64, 0.26, 6, [0.42, 0.05, 0.04], 0.3);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    const crossS = Math.round((S0 + 60) / CFG.cross) * CFG.cross;
    if (crossS >= S0 && crossS < S1) {
      for (const side of [-1, 1]) {
        const sp = crossS + 8.6 * side * -1;
        /* >>> SMASH */ this.object('feu', sp, 8.45 * side); /* <<< SMASH */
        this.addBox(sp, 8.45 * side, 0.16 * (side > 0 ? 1 : 0), 0.20, 6.3, 0.20, 6, [0.07, 0.075, 0.08], 0.2);
        this.addBox(sp, 4.85 * side, 6.05, 0.14, 0.14, 7.2, 6, [0.07, 0.075, 0.08], 0.2);
        for (const dd of [5.5, 1.9]) {
          this.addBox(sp, dd * side, 5.05, 0.30, 1.0, 0.34, 6, [0.035, 0.035, 0.035], 0.2);
          this.addBox(sp + 0.17 * side, dd * side, 5.12, 0.04, 0.20, 0.20, 5, [0.10, 1.0, 0.45], 0.2, 1);
        }
      }
      /* >>> SMASH */ this.object(); /* <<< SMASH */
    }
    // glazed bus shelter every 240 m, letter boxes
    if (((b % 2) + 2) % 2 === 1) {
      const s2 = S0 + 30, y = this.curbH(s2);
      /* >>> SMASH */ this.object('abribus', s2, -9.3); /* <<< SMASH */
      for (const o of [-1.9, 1.9]) this.addBox(s2 + o, -8.9, y, 0.08, 2.4, 0.08, 6, [0.10, 0.10, 0.11], 0.2);
      this.addBox(s2, -9.1, y + 2.4, 4.3, 0.10, 1.7, 6, [0.14, 0.15, 0.16], 0.2);
      this.addBox(s2, -9.75, y + 0.3, 4.0, 2.0, 0.05, 11, [0.3, 0.35, 0.36], 0.2);
      this.addBox(s2, -9.5, y, 2.6, 0.45, 0.40, 6, WOOD, 0.3);
      this.addPerson(s2 - 0.6, -9.2, y, 1.7, 0.31 + (b % 7) * 0.09, 0);
      this.addPerson(s2 + 1.1, -9.0, y, 1.62, 0.77 - (b % 5) * 0.11, 0);
    }
    /* >>> SMASH */ this.object('boiteLettres', S0 + 77, -8.5); /* <<< SMASH */
    if (((b % 3) + 3) % 3 === 0) this.addBox(S0 + 77, -8.5, this.curbH(S0 + 77), 0.52, 1.15, 0.52, 6, [0.04, 0.10, 0.30], 0.3);
    // streetlights on the city side
    for (let s2 = Math.ceil(S0 / 40) * 40; s2 < S1; s2 += 40) {
      const cs = Math.abs(((s2 + 240) % 480 + 480) % 480 - 240);
      if (cs < 12) continue;
      /* >>> SMASH */ this.object('lampadaire', s2 + 6, -8.35); /* <<< SMASH */
      this.addBox(s2 + 6, -8.35, this.curbH(s2), 0.16, 7.6, 0.16, 6, [0.10, 0.11, 0.11], 0.3);
      this.addBox(s2 + 6, -7.45, this.curbH(s2) + 7.5, 0.12, 0.12, 2.0, 6, [0.10, 0.11, 0.11], 0.3);
      this.addBox(s2 + 6, -6.55, this.curbH(s2) + 7.38, 0.34, 0.12, 0.60, 6, [0.55, 0.54, 0.50], 0.3);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
  }

  genRight(b) {
    const rng = mulberry32(b * 7127 + 5);
    const S0 = b * CFG.block;
    // benches and bins on the promenade
    for (let i = 0; i < 3; i++) {
      const s = S0 + 12 + i * 40 + rng() * 10;
      /* >>> SMASH */ this.object('banc', s, 18.45); /* <<< SMASH */
      this.addBox(s, 18.35, 0.16, 1.9, 0.46, 0.50, 6, WOOD, rng());
      this.addBox(s, 18.62, 0.16, 1.9, 0.92, 0.08, 6, WOOD, rng());
      /* >>> SMASH */ this.object('corbeille', s + 2.2, 18.4); /* <<< SMASH */
      if (rng() < 0.6) this.addBox(s + 2.2, 18.4, 0.16, 0.5, 0.85, 0.5, 6, [0.10, 0.16, 0.14], rng());
    }
    // pastel lifeguard post, once per even block
    if (((b % 2) + 2) % 2 === 0) {
      const s = S0 + 60 + rng() * 20, d = 44 + rng() * 6, y = beachY(d);
      const col = PASTEL[Math.floor(rng() * PASTEL.length)];
      /* >>> SMASH */ this.object('poste', s, d); /* <<< SMASH */
      for (const [ds, dd] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) this.addBox(s + ds, d + dd, y, 0.16, 1.7, 0.16, 6, WOOD, 0.2);
      this.addBox(s, d, y + 1.7, 3.2, 0.14, 3.2, 6, WHITE, 0.4);
      this.addBox(s, d, y + 1.84, 2.5, 2.0, 2.5, 6, col, 0.6);
      this.addBox(s, d, y + 3.84, 3.3, 0.16, 3.3, 6, WHITE, 0.5);
      this.addBox(s, d - 2.6, y + 0.85, 1.0, 0.10, 2.4, 6, WOOD, 0.1);
    }
    // parasols, sun loungers, towels
    const n = 13 + Math.floor(rng() * 9);
    for (let i = 0; i < n; i++) {
      const s = S0 + rng() * CFG.block, d = 26 + rng() * 38, y = beachY(d);
      const uc = UMB[Math.floor(rng() * UMB.length)];
      /* >>> SMASH */ this.object('parasol', s, d); /* <<< SMASH */
      this.addBox(s, d, y, 0.05, 2.0, 0.05, 6, [0.5, 0.5, 0.5], 0.1);
      this.addBox(s, d, y + 1.95, 2.4, 0.55, 2.4, 9, uc, rng());
      /* >>> SMASH */ this.object('transat', s - 0.7, d + 0.5); /* <<< SMASH */
      this.addBox(s - 0.7, d + 0.5, y + 0.02, 0.62, 0.30, 1.9, 6, WHITE, rng());
      /* >>> SMASH */ this.object('transat', s + 0.7, d + 0.5); /* <<< SMASH */
      if (rng() < 0.7) this.addBox(s + 0.7, d + 0.5, y + 0.02, 0.62, 0.30, 1.9, 6, WHITE, rng());
      /* >>> SMASH */ this.object('serviette', s, d + 3); /* <<< SMASH */
      if (rng() < 0.6) this.addBox(s + (rng() - 0.5) * 5, d + 2.5 + rng() * 2, y + 0.01, 0.9, 0.03, 1.8, 8, UMB[Math.floor(rng() * UMB.length)], rng());
      const a = this.road.at(s, this._a);
      /* >>> SMASH */ this.object('parasol', s, d); /* <<< SMASH */
      this.addCard(a.x + Math.cos(a.th) * d - this.origin.x, y + 0.02, a.z - Math.sin(a.th) * d - this.origin.z, 9.0, 2.2, 0.34, 0, a.th);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    // low wall between the promenade and the sand, with a gap every 60 m
    for (let i = 0; i < 10; i++) {
      if (i % 5 === 2) continue;
      this.addBox(S0 + i * 12 + 6, 19.42, -0.20, 11.7, 0.74, 0.32, 6, [0.62, 0.57, 0.51], 0.3 + i * 0.05);
    }
    // low lamps on the sea side
    for (let i = 0; i < 5; i++) {
      const s = S0 + i * 24 + 9;
      /* >>> SMASH */ this.object('lampe', s, 18.95); /* <<< SMASH */
      this.addBox(s, 18.95, 0.16, 0.10, 3.5, 0.10, 6, [0.08, 0.085, 0.09], 0.3);
      this.addBox(s, 18.95, 3.62, 0.36, 0.36, 0.36, 6, [0.78, 0.76, 0.70], 0.3);
    }
    // pastel kiosk with a striped awning, every other block
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    if (((b % 2) + 2) % 2 === 1) {
      const k = Math.round((S0 + 60) / CFG.palmB.sp), s = k * CFG.palmB.sp + CFG.palmB.sp / 2;
      const col = PASTEL[Math.floor(rng() * PASTEL.length)], ac = AWN[Math.floor(rng() * AWN.length)];
      /* >>> SMASH */ this.object('kiosque', s, 17.3); /* <<< SMASH */
      this.addBox(s, 17.3, 0.16, 3.4, 2.5, 2.4, 6, col, 0.6);
      this.addBox(s, 17.3, 2.66, 3.9, 0.16, 2.9, 6, WHITE, 0.5);
      this.addBox(s, 15.55, 2.18, 3.6, 0.10, 1.3, 8, ac, 0.4);
      this.addBox(s, 16.02, 1.02, 3.0, 0.08, 0.5, 6, WOOD, 0.4);
      this.addBox(s, 16.12, 1.25, 2.6, 1.0, 0.06, 6, [0.05, 0.05, 0.055], 0.4);
    }
    // surfboard rack at the foot of the promenade
    if (rng() < 0.75) {
      const s = S0 + 18 + rng() * 80;
      /* >>> SMASH */ this.object('planches', s, 21.5); /* <<< SMASH */
      this.addBox(s, 21.4, -0.24, 4.4, 1.05, 0.08, 6, WOOD, 0.3);
      for (let i = 0; i < 6; i++) this.addBox(s - 1.85 + i * 0.74, 21.7, -0.26, 0.52, 2.15, 0.07, 6, UMB[(i + ((b % 6) + 6)) % 6], 0.3 + i * 0.1);
    }
    // pennant masts
    for (let i = 0; i < 2; i++) {
      const s = S0 + 28 + i * 62 + rng() * 6, d = 22.5 + rng() * 2, y = beachY(d);
      /* >>> SMASH */ this.object('mat', s, d); /* <<< SMASH */
      this.addBox(s, d, y, 0.07, 5.6, 0.07, 6, [0.72, 0.72, 0.70], 0.2);
      this.addBox(s - 0.55, d, y + 4.75, 1.05, 0.62, 0.03, 6, UMB[Math.floor(rng() * UMB.length)], 0.5);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    // kites above the beach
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
      /* >>> SMASH */ this.object('volley', s, d); /* <<< SMASH */
      for (const o of [-4.6, 4.6]) this.addBox(s + o, d, y, 0.10, 2.5, 0.10, 6, [0.70, 0.70, 0.68], 0.2);
      this.addBox(s, d, y + 1.45, 9.2, 1.0, 0.03, 10, [0.80, 0.80, 0.78], 0.5);
      /* >>> SMASH */ this.object(); /* <<< SMASH */
      for (let i = 0; i < 4; i++) this.addPerson(s + (i < 2 ? -2.6 : 2.6) + rng(), d + (i % 2 ? 2.2 : -2.2), y, 1.62 + rng() * 0.25, rng(), 0);
    }
    // catamarans resting on the sand
    if (rng() < 0.55) {
      const s = S0 + rng() * CFG.block, d = 61 + rng() * 5, y = beachY(d), sc = UMB[Math.floor(rng() * UMB.length)];
      /* >>> SMASH */ this.object('catamaran', s, d); /* <<< SMASH */
      for (const o of [-1.0, 1.0]) this.addBox(s, d + o, y, 5.4, 0.48, 0.42, 6, WHITE, 0.4);
      this.addBox(s, d, y + 0.48, 2.2, 0.06, 2.4, 6, [0.10, 0.10, 0.12], 0.4);
      this.addBox(s + 0.6, d, y + 0.5, 0.09, 7.6, 0.09, 6, [0.70, 0.70, 0.70], 0.4);
      this.addBox(s - 0.9, d, y + 1.3, 2.9, 6.0, 0.10, 9, sc, 0.4);
    }
    // straw-roofed beach bar, every other block
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    if (((b % 2) + 2) % 2 === 0) {
      const s = S0 + 96 + rng() * 14, d = 27.5, y = beachY(d);
      /* >>> SMASH */ this.object('bar', s, d); /* <<< SMASH */
      for (const [a1, a2] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) this.addBox(s + a1, d + a2, y, 0.16, 2.5, 0.16, 6, WOOD, 0.2);
      this.addBox(s, d, y + 2.45, 6.0, 1.9, 6.0, 9, [0.50, 0.40, 0.22], 0.7);
      this.addBox(s, d, y, 3.4, 1.05, 3.4, 6, WOOD, 0.5);
      this.addBox(s, d, y + 1.05, 3.8, 0.08, 3.8, 6, [0.20, 0.14, 0.09], 0.5);
      for (let i = 0; i < 3; i++) this.addPerson(s - 2.4 + i * 1.2, d - 2.4, y, 1.6 + rng() * 0.25, rng(), 0);
      for (let i = 0; i < 6; i++) this.addBox(s - 2.6 + i * 1.04, d - 3.0, y + 2.35 - 0.25 * Math.sin(Math.PI * i / 5), 0.10, 0.12, 0.10, 5, [0.46, 0.30, 0.12], 0.5);
    }
    /* >>> SMASH */ this.object(); /* <<< SMASH */
    // >>> JUNCTION drivable pier in line with the street: deck, stilts, railings, lamps, pavilion at the end
    if (((b % 8) + 8) % 8 === 0 && b >= 8) {
      const s = S0, L = 124, d0 = 19.2, dm = d0 + L / 2, grey = [0.105, 0.100, 0.096];
      this._jetee = true;
      this.addBox(s, dm, -0.42, 10.6, 0.42, L, 6, grey, 0.35);
      for (const o of [-5.15, 5.15]) {
        this.addBox(s + o, dm, 0.0, 0.30, 0.14, L, 6, [0.46, 0.44, 0.41], 0.4);
        this.addBox(s + o, dm, 0.14, 0.05, 0.95, L, 10, [0.78, 0.77, 0.73], 0.5);
      }
      for (let i = 0; i < 9; i++) for (const o of [-4.5, 4.5]) this.addBox(s + o, 30 + i * 14, -3.6, 0.42, 3.2, 0.42, 6, [0.22, 0.20, 0.18], 0.3);
      for (let i = 0; i < 6; i++) {
        const o = i % 2 ? -4.85 : 4.85, d = 30 + i * 20;
        /* >>> SMASH */ this.object('lampe', s + o, d); /* <<< SMASH */
        this.addBox(s + o, d, 0.14, 0.10, 4.4, 0.10, 6, [0.08, 0.085, 0.09], 0.3);
        this.addBox(s + o * 0.94, d, 4.5, 0.34, 0.30, 0.34, 5, [0.60, 0.44, 0.20], 0.3);
      }
      /* >>> SMASH */ this.object(); /* <<< SMASH */
      // centre line
      for (let i = 0; i < 20; i++) this.addBox(s, 24 + i * 6, 0.0, 0.12, 0.012, 2.6, 6, [0.50, 0.49, 0.46], 0.4);
      // end platform and pavilion
      const de = d0 + L + 11;
      this.addBox(s, de, -0.42, 30, 0.42, 22, 6, grey, 0.35);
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
    // <<< JUNCTION
    // pier on stilts, every 1200 m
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
    // sailing boats offshore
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
    /* >>> SMASH */ this._gp = true; this._obj = null; /* <<< SMASH */
    const g0 = Math.floor(this.sStart / G), g1 = Math.floor(this.sEnd / G);
    for (let g = g0; g <= g1; g++) {
      const rng = mulberry32(g * 331 + 7);
      for (let i = 0; i < 430; i++) {
        const u0 = rng() * G, zone = rng(), seed = rng(), h = 1.56 + rng() * 0.34;
        const sp = (1.05 + rng() * 0.6) * (rng() < 0.5 ? 1 : -1) * (rng() < 0.12 ? 2.4 : 1);   // a few joggers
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
          this.addPieton(k, s, dd, this.groundH(s, dd), h, seed, sp);
          if (duo) this.addPieton(k + 1, s - 0.15, dd + 0.64, this.groundH(s, dd + 0.64), 1.56 + seed * 0.3, seed * 0.77 + 0.11, sp);
          if (seed > 0.86) this.addPieton(k + 2, s + 0.3, dd + 1.25, this.groundH(s, dd + 1.25), 1.30 + seed * 0.3, seed * 0.53 + 0.2, sp);
        }
      }
      // people on the beach, still
      for (let i = 0; i < 620; i++) {
        const s = g * G + rng() * G, d = 24 + rng() * 44, seed = rng(), h = 1.5 + rng() * 0.36;
        const walk = rng() < 0.18 ? (rng() < 0.5 ? 0.9 : -0.9) : 0;
        if (s < this.sStart + 2 || s > this.sEnd - 2) continue;
        this.addPieton(g * 8192 + 4096 + i, s, walk ? 66 + (d - 24) * 0.1 : d, beachY(walk ? 66 + (d - 24) * 0.1 : d), h, seed, walk);
      }
    }
    /* >>> SMASH the people placed by the scenery, on each rebuild */ if (this.smash) this.smash.occupants(); this._gp = false; /* <<< SMASH */
  }

  // cars parked along the city-side kerb, always in the same places
  parkedNear(out) {
    const p = this.p;
    out.length = 0;
    const sv = this.viewDir || 1, a0 = sv > 0 ? p.s - 260 : p.s - 1400, a1 = sv > 0 ? p.s + 1400 : p.s + 260;      // TWO WAYS; BEHIND
    for (let k = Math.floor(a0 / 6.6); k <= Math.floor(a1 / 6.6); k++) {
      if (hashN(k * 3.17 + 11) > 0.55) continue;
      const s = k * 6.6 + 3.3;
      // >>> CRASH parked car knocked out of its place
      if (this.crash && this.crash.parkedGone.has(k)) continue;
      // <<< CRASH
      if (Math.abs(((s + 240) % 480 + 480) % 480 - 240) < 13) continue;
      out.push({ s, d: -6.40 + (hashN(k * 1.3) - 0.5) * 0.18, paint: Math.floor(hashN(k * 7.7) * CAR_PAINTS.length), shape: Math.floor(hashN(k * 5.1) * 4) });
    }
    return out;
  }

  // --- the player's car ---
  // WEATHER a puddle at (s, d)? The same noise as the road shader (sh_world.js: vnoise(d × 0.35 + 9, s × 0.12), noise texture
  // 256 × 256, red channel, linear filtering): the car loses grip exactly where you see the water. 0 to 1.
  puddle(s, d) {
    const m = this.wetness || 0, T = this.noiseAmt;
    if (m < 0.3 || !T || Math.abs(d) > 7.2) return 0;
    const x = d * 0.35 + 9, y = s * 0.12, ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const v = (i, j) => T[((((iy + j) % 256) + 256) % 256 * 256 + (((ix + i) % 256) + 256) % 256) * 4] / 255;
    const n = (v(0, 0) * (1 - fx) + v(1, 0) * fx) * (1 - fy) + (v(0, 1) * (1 - fx) + v(1, 1) * fx) * fy;
    return smooth(0.62, 0.74, n) * smooth(0.3, 0.8, m);
  }
  step(dt, input) {
    const p = this.p, a = this.road.at(p.s, this._a);
    // WEATHER: wet road, a little less grip; in a puddle, much less (light aquaplaning)
    this.traction = Math.max(0.5, 1 - 0.16 * (this.wetness || 0) - 0.38 * this.puddle(p.s, p.d));
    // >>> TWO WAYS you can drive both ways along the boulevard: "sens" says which (heading more than 90° from the road: towards the start).
    // The steering, lane assist and lane changing work in this direction's frame (heading "rel" around 0 or π).
    const base = Math.abs(p.yaw) > Math.PI / 2 ? (p.yaw > 0 ? Math.PI : -Math.PI) : 0, travelDir = base ? -1 : 1;
    p.travelDir = travelDir;
    // the world loads in the direction we look, with a little hysteresis so as not to rebuild everything at each hesitation
    // <<< TWO WAYS
    // >>> CRASH car out of control: the crash module moves it (its heading means nothing any more: we keep the previous driving direction)
    if (this.crash && this.crash.playerDyn) { this.stepTraffic(dt); this.stepCross(dt); this.stepRagdolls(dt); return; }
    // <<< CRASH
    const cy0 = Math.cos(p.yaw);      // TWO WAYS: the direction we look, with hysteresis
    if ((this.viewDir || 1) > 0 && cy0 < -0.2) this.viewDir = -1; else if ((this.viewDir || 1) < 0 && cy0 > 0.2) this.viewDir = 1;
    const cruise = this.cruise || 21, VREC = 9;
    let acc;
    // >>> REVERSE standing still, brake held a moment: reverse gear (up to 32 km/h); in reverse, the throttle brakes
    if (input.rev && input.brake > 0 && p.v <= 0.3) this.tStop = (this.tStop || 0) + dt; else this.tStop = 0;
    const reversing = p.v < -0.05 || this.tStop > 0.35;
    // >>> U-TURN heading relative to the driving direction; "glisse": handbrake pulled while moving (see DRIVING);
    // "demiTour": a U-turn is in progress (at walking pace, at a steep angle, or sliding) and stays so until the car is straightened
    const relD = Math.atan2(Math.sin(p.yaw - base), Math.cos(p.yaw - base));
    const handbrakeSlide = !reversing && input.hand > 0 && p.v > 2.5;
    if (Math.abs(p.v) < 6 || (Math.abs(relD) > 0.8 && Math.abs(p.v) < 12) || handbrakeSlide) this.uTurn = true;
    else if (Math.abs(relD) < 0.25 || (Math.abs(p.v) > 16 && Math.abs(relD) < 0.6)) this.uTurn = false;      // (fast but still very crooked: we wait, otherwise the edge flipped it round at once)
    // <<< U-TURN
    // >>> GEARBOX five gears, torque by rpm, power cut during the gear change, air resistance
    const B = BOITE, av = Math.abs(p.v), drag = 0.15 + 0.00038 * av * av;
    if (p.shiftT > 0) p.shiftT = Math.max(0, p.shiftT - dt);
    let g = p.gear || 1;
    // RPM the pedal as the gearbox sees it: it rises at once, but falls back in about a second. So lifting off no longer
    // shifts up instantly (the rpm dropped from 5000 to 3000 from one frame to the next): the gearbox waits a little.
    const load0 = input.brake > 0 ? 0 : (input.gas || 0);
    p.loadLag = p.loadLag === undefined ? load0 : p.loadLag + (load0 - p.loadLag) * (1 - Math.exp(-dt * (load0 > p.loadLag ? 10 : 1.4)));
    if (reversing) g = 0;
    else {
      if (g < 1) g = 1;
      if (!p.shiftT) {
        // automatic GEARBOX by pedal: when cruising it shifts early (calm engine), flat out it revs high,
        // and a big stab of throttle at low rpm makes it shift down (kickdown)
        const engineLoad = load0, cL = p.loadLag, goesUp = cL > 0.6 ? B.goesUp : cL > 0.05 ? 4600 : 3100, descend = cL > 0.6 ? B.descend : 1500;
        if (g < B.vTop.length && revs(av, g) > goesUp && revs(av, g + 1) > 1300) { g++; p.shiftT = B.tUp; p.passage = (p.passage || 0) + 1; }
        else if (g > 1 && (revs(av, g) < descend || (engineLoad > 0.8 && revs(av, g) < 3400 && revs(av, g - 1) < 6000))) { g--; p.shiftT = B.tDown; p.passage = (p.passage || 0) + 1; }
      }
    }
    p.gear = g;
    const rpmT = g === 0 ? 900 + 4800 * Math.min(1, av / VREC) : Math.max(900, Math.min(B.limit, revs(av, g)));
    // RPM the engine has inertia: the shown and heard rpm joins the wheels' smoothly (fast going up, a little slower
    // going down, and on a gear change it dips in a tenth of a second instead of jumping)
    if (p.rpm === undefined || !Number.isFinite(p.rpm)) p.rpm = rpmT;
    p.rpm += (rpmT - p.rpm) * (1 - Math.exp(-dt * (p.shiftT > 0 ? 16 : rpmT > p.rpm ? 20 : 11)));
    const torque = g === 0 ? 1 : Math.max(0.52, 1 - ((rpmT - 4800) / 4700) ** 2), cutIt = p.shiftT > 0 ? 0 : 1;
    const push_ = g === 0 ? 0 : B.A[g - 1] * torque * cutIt * (rpmT >= B.limit - 20 && g === B.vTop.length ? 0 : 1);
    // <<< GEARBOX
    if (reversing) {
      if (input.gas > 0) acc = 18 * input.gas;
      else if (input.brake > 0) acc = -5.5 * input.brake * (1 - Math.pow(Math.min(1, -p.v / VREC), 2));
      else acc = clamp(-p.v * 1.2, 0, 2.5);
    }
    // <<< REVERSE
    else if (input.brake > 0) acc = -14 * input.brake * (0.55 + 0.45 * (this.traction || 1)) - drag;      // (WEATHER: braking is weaker in the wet)
    else if (input.gas > 0) acc = push_ * input.gas - drag;
    else if (input.hand > 0) acc = -drag;      // handbrake without throttle: the cruise control doesn't push the car (braking is in DRIVING)
    // NO ASSIST in Crash and Near Miss mode, no cruise control: foot off, the car coasts on its momentum and slows down (engine braking, air)
    else if (this.crash && this.crash.on) acc = p.v > 0.05 ? -(0.55 + drag + 0.012 * p.v) : 0;
    else {
      acc = Math.min(clamp((cruise - p.v) * 0.55, -3.5, 3.0), push_ * 0.7 - drag);      // cruise control, limited by the engine
      // U-TURN: steering held at walking pace or car well askew: the cruise control aims for a manoeuvring pace (~14 km/h), not the cruising speed
      if (Math.abs(relD) > 0.35 || (Math.abs(p.steer) > 0.6 && p.v < 9)) acc = clamp((4 - p.v) * 0.8, -2.5, push_ * 0.5);
    }
    const v0 = p.v;
    p.v = reversing ? Math.min(0, Math.max(-VREC, p.v + acc * dt)) : Math.max(0, p.v + acc * dt);
    if (reversing && p.v > -0.05 && input.brake <= 0) p.v = 0;      // end of reversing: really stopped
    p.reversing = p.v < -0.05;
    // >>> CRASH
    const vLibre = p.v;
    // <<< CRASH
    // traffic: we follow the car in front instead of hitting it, and we don't cut in on a car.
    // TWO WAYS: everything is read in the driving direction's frame (s and d multiplied by sens); towards the start, we drive on the city side.
    const dR = p.d * travelDir, sR = p.s * travelDir;
    let blockedLeft = 1.05, blockedRight = travelDir > 0 ? 6.5 : 4.6, follows = false, sLimite = 1e12, vLimite = 0;
    for (const c of this.traffic) {
      if (c.dir !== travelDir) continue;
      const ds = c.s * travelDir - sR, dd = c.d * travelDir - dR;
      if (Math.abs(dd) < 1.92 && ds > 0 && ds < 70) {
        const gap = ds - 4.95;
        const vmaxF = Math.max(0, c.cur + Math.max(gap, 0) * 0.85 - (gap < 0.3 ? 3 : 0));
        if (p.v > vmaxF) { p.v = Math.max(vmaxF, p.v - 34 * dt); follows = true; }
        if (c.s * travelDir - 4.96 < sLimite) { sLimite = c.s * travelDir - 4.96; vLimite = c.cur; }
      }
      const margin = 5.4 + Math.max(0, p.v - c.cur) * 0.42;
      if (ds > -5.4 && ds < margin && Math.abs(dd) > 1.2) { if (dd > 0) blockedRight = Math.min(blockedRight, c.d * travelDir - 2.02); else blockedLeft = Math.max(blockedLeft, c.d * travelDir + 2.02); }
    }
    if (blockedLeft > blockedRight) { blockedLeft = Math.min(blockedLeft, dR); blockedRight = Math.max(blockedRight, dR); }
    // TWO WAYS: at walking pace (under 22 km/h), or in the middle of a U-turn (askew by more than 45°), we have the whole road width, minus the parking spaces
    if (this.uTurn) { blockedLeft = travelDir > 0 ? -4.6 : -6.5; blockedRight = travelDir > 0 ? 6.5 : 4.6; }
    // >>> CRASH in crash mode, no more assistance: you can hit things, and cross the yellow line
    if (this.crash && this.crash.on) { p.v = vLibre; blockedLeft = -6.5; blockedRight = 6.5; follows = false; sLimite = 1e12; }
    // <<< CRASH
    // >>> SMASH in crash mode you drive anywhere (pavement, promenade, beach, piers): no more corridor, walls and terrain are casse.js's business
    const freePlay = this.smash && this.smash.freePlay;
    if (freePlay) { blockedLeft = -1e6; blockedRight = 1e6; }
    // <<< SMASH
    // limits in the direction's frame (loR, hiR) and on the road (lo, hi)
    const loR = blockedLeft, hiR = blockedRight, lo = travelDir > 0 ? loR : -hiR, hi = travelDir > 0 ? hiR : -loR;
    p.acc += (acc - p.acc) * (1 - Math.exp(-dt * 6));
    const slows = p.v > 0 && (p.v - v0) / dt < -3.0;
    p.brake += (((input.brake > 0 && !reversing) || (reversing && input.gas > 0) || slows ? 1 : 0) - p.brake) * (1 - Math.exp(-dt * 14));
    p.steer += (input.steer - p.steer) * (1 - Math.exp(-dt * 17));      // quicker steering (17: a little more eager than the old 13)
    // >>> DRIVING one physics model at every speed (no more "lane change" that straightens the car by itself):
    //  - the wheels give the rotation (2.6 m wheelbase, steering up to 33°), and the wheel angle drops with speed so that
    //    lateral acceleration doesn't exceed the grip (≈1.1 g): at 30 km/h you turn tight, at 150 you take a real curve;
    //  - the car can slide: "derive" is the angle between the heading (where the hood points) and the trajectory (where it goes). Usually
    //    grip brings it back almost to zero; on the handbrake the rear lets go, the car pivots and slides sideways;
    //  - a gentle heading assist brings the car back in line with the boulevard when you let go of the wheel nearly straight.
    const live = this.crash && this.crash.on, L = 2.6, avB = Math.abs(p.v), margin = 1.4, yaw0 = p.yaw;
    const onSand = freePlay && this.smash.surf && !this.smash.air;
    const grip = (live ? 21 : 18) * (onSand ? 0.6 : 1) * (this.traction || 1);      // (WEATHER: less grip in the wet)      // arcade grip (≈1.8 g): you turn decisively at every speed
    const dMax = Math.min(0.58, Math.atan(L * grip * 1.15 / Math.max(avB * avB, 0.01)));      // (×1.15: the wheel turns a little further at speed; tight turns slow down unchanged)
    let drift = p.drift2 || 0;
    if (!Number.isFinite(drift)) drift = 0;
    let rel = p.yaw - base;
    // wanted rotation: the wheels' (in reverse it inverts by itself), then the rear realigning with the trajectory
    // DRIFT in a slide, the front wheels still grip and can steer much more (countersteer); a rear-wheel-drive car kept
    // on the throttle in a full slide doesn't regain its rear grip (power oversteer): you hold the drift with throttle and steering
    const throttle = input.brake > 0 ? 0 : (input.gas || 0), slide = smooth(0.08, 0.30, Math.abs(drift)) * Math.min(1, avB / 5);
    // in a slide the front steers more (countersteer), but less at high speed: at 150 km/h a flick of the wheel spun the body round
    // de 200°/s
    const dGl = Math.max(dMax, Math.min(0.50, 6 / Math.max(avB, 1)));
    let rCible = p.v * Math.tan((dMax + (dGl - dMax) * slide) * p.steer) / L;
    if (handbrakeSlide) {
      // handbrake: the locked rear wheels no longer hold sideways; the car pivots by the steering, and a slide already
      // started sustains itself (no more imposed rotation: it runs away or recovers depending on the wheel)
      // Rotation follows speed (a slowing car turns more slowly: no more spinning on the spot), it no longer sustains itself,
      // and beyond about fifty degrees askew the gripping front brings it back: you drift, you don't do doughnuts.
      rCible = rCible * 0.45 + p.steer * Math.min(0.9, 0.06 * avB) * smooth(1.5, 7, avB) + drift * 0.1
        - Math.sign(drift) * Math.max(0, Math.abs(drift) - 0.45) * 7;
      const rMax = Math.min(avB / 3.2, 1.7);      // no tighter than a 3 m circle, and no spinning at full speed
      rCible = clamp(rCible, -rMax, rMax);
    } else rCible -= drift * (2.2 + 0.08 * avB) * Math.min(1, avB / 4) * (1 - 0.3 * slide - 0.5 * throttle * slide);      // DRIFT: the rear realigns little by little (and even less on the throttle)
    // heading assist: wheel nearly released, car nearly in line, while moving: it straightens itself (less in crash mode)
    if (!live && !handbrakeSlide && Math.abs(p.steer) < 0.12 && avB > 7 && Math.abs(rel) < 0.35) rCible -= rel * 1.3;      // NO ASSIST: in Crash and Near Miss, nothing
    const r0 = p.rLacet || 0;
    p.rLacet = r0 + (rCible - r0) * (1 - Math.exp(-dt * (handbrakeSlide ? 3.2 : 14 - 7 * slide)));      // DRIFT: in a slide, the body keeps its rotational momentum      // the body has inertia: the rotation builds, then holds
    const dsRoad = p.v * Math.cos(p.yaw - drift) / Math.max(0.5, 1 - a.k * p.d);
    rel += (p.rLacet - a.k * dsRoad) * dt;      // TWO WAYS: the road turns under the car as much as it advances (dsRoute already carries the sign): no "sens" here
    // the trajectory follows the heading as much as grip allows: a lot on asphalt, little on the handbrake or on sand
    const aTraj = handbrakeSlide ? 9 : grip * (1.3 - 0.35 * slide - 0.55 * throttle * slide), stiffness = 7 + 30 / (1 + avB);      // DRIFT: the trajectory follows the heading better (less askew)      // DRIFT: on the throttle, the trajectory catches up with the heading more slowly
    const wTraj = clamp(drift * stiffness, -aTraj / Math.max(avB, 0.5), aTraj / Math.max(avB, 0.5));
    // the trajectory only turns by what the tyres can hold (wTraj): if the hood pivots past the maximum slip angle, it is
    // the hood we hold back (the body hits the front's grip), not the trajectory we drag along: otherwise, at 150 km/h, all the momentum
    // went sideways at once (about ten g, the car "thrown" sideways)
    drift += (p.rLacet - wTraj) * dt;
    if (Math.abs(drift) > 1.0) {
      const excess = drift - Math.sign(drift) * 1.0;
      rel -= excess; drift -= excess;
      p.rLacet = wTraj + (p.rLacet - wTraj) * 0.5;
    }
    if (avB < 0.4) drift *= 1 - Math.min(1, dt * 8);      // stopped, no more sliding
    // against a limit (lane, assist): we straighten gently; in a U-turn, the edge only stops the offset
    const relT = rel - drift;
    const fB = relT > 0 ? clamp((hiR - dR) / margin, 0, 1) : relT < 0 ? clamp((dR - loR) / margin, 0, 1) : 1;
    // (the trajectory doesn't straighten there faster than grip allows: otherwise, coming out of a slide against the edge, the car
    // shot back in line at once, several g sideways)
    if (!this.uTurn && !handbrakeSlide && fB < 1) {
      const k = 1 - (1 - fB) * Math.min(1, dt * 6), cap0 = rel - drift, lim = 0.4 * aTraj / Math.max(avB, 0.5) * dt;      // (on top of the grip, which already turns the trajectory)
      rel += clamp(rel * (k - 1), -1.2 * dt, 1.2 * dt); p.rLacet *= k;      // the hood comes back in line at 70°/s at most: no snap
      const cap1 = cap0 + clamp(rel - drift * k - cap0, -lim, lim);
      drift = clamp(rel - cap1, -1.0, 1.0); rel = cap1 + drift;
    }
    // sliding costs speed (the tyres scrub sideways); the handbrake brakes the rear
    { const loss = (Math.abs(Math.sin(drift)) * (handbrakeSlide ? 12 : 8) + (input.hand > 0 && !reversing ? 4.5 : 0)) * dt;
      p.v = p.v > 0 ? Math.max(0, p.v - loss) : Math.min(0, p.v + loss); }
    p.drift2 = drift;
    p.handbrakeSlide = clamp(Math.abs(drift) * 2.4 - 0.08, 0, 1) * Math.min(1, avB / 6);      // for the squeal, the smoke and the tyre marks
    // <<< DRIVING
    p.yaw = Math.atan2(Math.sin(base + rel), Math.cos(base + rel));
    const yr = Math.atan2(Math.sin(p.yaw - yaw0), Math.cos(p.yaw - yaw0)) / dt;
    const cap = p.yaw - drift;      // the trajectory
    p.d = clamp(p.d + p.v * Math.sin(cap) * dt, Math.min(lo, p.d), Math.max(hi, p.d));
    // >>> JUNCTION in the big curve, the car pulls outwards: you have to hold it
    { const kx = Math.sign(a.k) * Math.max(0, Math.abs(a.k) - 0.0031); p.drift = clamp(-p.v * p.v * kx * 0.40, -4.2, 4.2); p.d = clamp(p.d + p.drift * dt, Math.min(lo, p.d), Math.max(hi, p.d)); }
    // <<< JUNCTION
    p.s += p.v * Math.cos(cap) * dt / Math.max(0.5, 1 - a.k * p.d);
    if (p.s * travelDir > sLimite && p.s * travelDir - sLimite < 3.0) { p.s = travelDir * Math.max(sLimite, p.s * travelDir - p.v * dt); p.v = Math.min(p.v, vLimite); }
    if (p.s < 30) { p.s = 30; if (Math.cos(p.yaw) * p.v < 0) p.v = 0; }      // TWO WAYS: the very start of the boulevard
    p.scrape = 0;
    const alat = p.v * yr + p.v * p.v * a.k * travelDir;
    p.alat += (alat - p.alat) * (1 - Math.exp(-dt * 7));
    p.roll += (clamp(p.alat * 0.0055, -0.05, 0.05) - p.roll) * (1 - Math.exp(-dt * 6));
    // GEARBOX: the body dives under braking, rears up under acceleration, and tips forward for a moment at each gear change
    p.pitch += (clamp(-p.acc * 0.0042, -0.05, 0.06) - p.pitch) * (1 - Math.exp(-dt * 6));
    p.wheel += p.v / 0.335 * dt;
    this.stepTraffic(dt);
    this.stepCross(dt);
    this.stepRagdolls(dt);
  }

  // >>> JUNCTION
  // State of junction j's lights: bd for the boulevard, tr for the cross street (0 red, 1 amber, 2 green).
  // Outside crash mode, the player gets the green wave: the boulevard turns green as they approach and the crossing waits.
  feu(j) {
    const p = this.p, S = j * JCT, freePlay = this.crash && this.crash.on;
    if (!freePlay && p.s > S - Math.max(150, p.v * 7) && p.s < S + 16) return FEU_VERT;
    const x = ((this.tFeu + j * 7.3) % 26 + 26) % 26;
    this._feu.bd = x < 12 ? 2 : x < 14.2 ? 1 : 0;
    this._feu.tr = x >= 15.4 && x < 22.6 ? 2 : (x >= 22.6 && x < 24.8 ? 1 : 0);
    return this._feu;
  }
  // Cars crossing the boulevard, from the city street to the pier and back. Fixed s (one lane per direction), d that advances.
  stepCross(dt) {
    const p = this.p, X = this.cross, rng = this.xrng;
    this.tFeu += dt;
    const sv = this.viewDir || 1, j0 = Math.max(1, Math.floor((p.s - (sv > 0 ? 300 : 900)) / JCT) + 1), j1 = Math.floor((p.s + (sv > 0 ? 900 : 300)) / JCT);      // TWO WAYS
    const wrecks = this.crash ? this.crash.bodies : null;
    for (let i = X.length - 1; i >= 0; i--) {
      const c = X[i];
      if (c.body) { if (!wrecks || wrecks.indexOf(c.body) < 0) X.splice(i, 1); }
      else if (c.j < j0 || c.j > j1 || (c.dir > 0 ? c.d > 152 : c.d < -96)) X.splice(i, 1);
    }
    for (let j = j0; j <= j1; j++) for (const dir of [1, -1]) {
      const launch = dir > 0 ? -95 : 150;
      let n = 0, close_by = 1e9;
      for (const c of X) if (c.j === j && c.dir === dir) { n++; close_by = Math.min(close_by, Math.abs(c.d - launch)); }
      if (n < 6 && close_by > 15 && rng() < dt * 0.6) {
        const v = this.crash && this.crash.on ? 12.5 + rng() * 6 : 9.5 + rng() * 4;
        X.push({ j, dir, s: j * JCT - 1.75 * dir, d: launch, v, cur: v, yaw: dir > 0 ? Math.PI / 2 : -Math.PI / 2, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0, cross: 1 });
      }
    }
    for (const c of X) {
      if (c.body) continue;
      let lead = 1e9, vLead = c.v;
      for (const o of X) { if (o === c || o.j !== c.j || o.dir !== c.dir) continue; const g = (o.d - c.d) * c.dir; if (g > 0 && g < lead) { lead = g; vLead = o.cur; } }
      // stop line before the boulevard: a light, and outside crash mode we always let the player through
      const g = (-9.6 * c.dir - c.d) * c.dir;
      if (g > -0.5 && g < 60) {
        const S = c.j * JCT, e = this.feu(c.j).tr, freePlay = this.crash && this.crash.on;
        const joueur = !freePlay && p.s > S - Math.max(90, p.v * 6) && p.s < S + 14;
        if ((e !== 2 && !(e === 1 && g < 4)) || joueur) { if (g + 7.5 < lead) { lead = Math.max(0.01, g + 7.5); vLead = 0; } }
        // even on green, we don't pull out in front of an oncoming boulevard car (light run, police, latecomer)
        else if (g + 7.5 < lead) for (const o of this.traffic) {
          if (o.body) continue;
          const ga = (c.s - o.s) * o.dir;                      // what it has left before our crossing
          if (ga > -4 && ga < 6 + o.cur * 2.2 && o.cur > 0.8) { lead = Math.max(0.01, g + 7.5); vLead = 0; break; }
        }
      }
      // a wreck or the player's car across the lane: we brake
      // >>> PILE-UP crossing cars no longer stop dead in front of a wreck: they see it sooner or later (crash.attention)
      // and brake as best they can; whoever doesn't have time hits it
      let wreck = false;
      const cur0 = c.cur;
      if (wrecks && this.crash.on) {
        const obst = (b) => {
          const g2 = (b.d - c.d) * c.dir;
          if (g2 > 1 && g2 < 60 && g2 < lead && Math.abs(b.cs - c.s) < 0.9 + b.eL && this.crash.attention(c, g2, b.vd * c.dir)) { lead = g2; vLead = 0; wreck = true; }
        };
        for (const b of wrecks) obst(b);
        if (this.crash.playerDyn) obst(this.crash.pb);
      }
      // already pulled out or not: a boulevard car whose hood is in its lane (within 3.4 m of its axis: stopped too far, light
      // run, police) has priority, it goes and this one waits (the same rule, seen from the other side, in stepTraffic: never do both
      // wait for each other, never do both go)
      for (const o of this.traffic) {
        if (o.body || Math.abs(o.s - c.s) > 3.4) continue;
        const g2 = (o.d - c.d) * c.dir;
        if (g2 > 0 && g2 < 40 && Math.max(0.01, g2 - 3.4) + 7.5 < lead) {
          if (this.crash && this.crash.on && Math.abs(c.s - p.s) < 240 && !this.crash.attention(c, g2, 0)) continue;
          lead = Math.max(0.01, g2 - 3.4) + 7.5; vLead = 0;
        }
      }
      const targetVal = lead < 45 ? Math.min(c.v, Math.max(0, vLead + (lead - 7.5) * 0.7)) : c.v;
      c.cur += (targetVal - c.cur) * (1 - Math.exp(-dt * 2.2));
      if (wreck) c.cur = Math.max(c.cur, cur0 - (c.dec || 8.5) * dt, 0);
      else if (lead < 5.3) c.cur = Math.min(c.cur, Math.max(0, vLead));
      // <<< PILE-UP
      c.d += c.cur * c.dir * dt;
      c.wheel += c.cur / 0.335 * dt;
    }
  }
  // <<< JUNCTION

  // Traffic: cars in our two lanes, slower, which we catch up with and overtake; the oncoming ones.
  // They are born far ahead, out of sight, keep their distances, and only leave once far behind.
  stepTraffic(dt) {
    const p = this.p, T = this.traffic, rng = this.trng, FAR = 1440;
    // TWO WAYS: traffic is born ahead, in the direction we look (sv); dir +1 drives towards the end of the boulevard, dir -1 towards the start
    const sv = this.viewDir || 1;
    let edgeSame = p.s + 25 * sv, edgeOn = p.s + 10 * sv;
    for (const c of T) { if (c.dir > 0) { if ((c.s - edgeSame) * sv > 0) edgeSame = c.s; } else if ((c.s - edgeOn) * sv > 0) edgeOn = c.s; }
    // >>> TRAFFIC in crash mode (Lovis's feedback): traffic twice as dense and clearly faster, for big pile-ups
    const dense = this.crash && this.crash.on;
    // <<< TRAFFIC
    for (let g = 0; g < 90 && (edgeSame - p.s) * sv < FAR && edgeSame > 60; g++) {
      edgeSame += sv * (dense ? 22 + rng() * 44 : 42 + rng() * 85);
      const lane = rng() < 0.5 ? 0 : 1;
      const v = dense ? (lane === 0 ? 20 + rng() * 8 : 16 + rng() * 6) : (lane === 0 ? 15.5 + rng() * 3.5 : 12.5 + rng() * 3.5);
      T.push({ s: edgeSame, d: lane === 0 ? 1.95 : 5.45, lane, v, cur: v, dir: 1, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0 });
    }
    for (let g = 0; g < 90 && (edgeOn - p.s) * sv < FAR && edgeOn > 60; g++) {
      edgeOn += sv * (dense ? 22 + rng() * 42 : 38 + rng() * 75);
      const v = dense ? 18 + rng() * 9 : 13 + rng() * 6;
      T.push({ s: edgeOn, d: -1.95, lane: -1, v, cur: v, dir: -1, paint: Math.floor(rng() * CAR_PAINTS.length), shape: Math.floor(rng() * 4), wheel: 0 });
    }
    for (const c of T) {
      // >>> CRASH a wreck no longer drives
      if (c.body) continue;
      // <<< CRASH
      let lead = 1e9, vLead = c.v;
      // the car in front: any car in our direction that spills over onto our path, not only the one "in our lane" (a
      // car straddling two lanes, the police changing lanes, were invisible: we drove straight through them)
      for (const o of T) {
        if (o === c || o.body || o.dir !== c.dir || Math.abs(o.d - c.d) > 1.9) continue;
        const gap = (o.s - c.s) * c.dir;
        if (gap > 0 && gap < lead) { lead = gap; vLead = o.cur; }
      }
      if (!c.police) {      // POLICE: it doesn't keep its distance from the player; TWO WAYS: we follow the player if they drive ahead, in our direction
        const gap = (p.s - c.s) * c.dir, vS = p.v * Math.cos(p.yaw) * c.dir;
        if (gap > 0 && gap < lead && Math.abs(p.d - c.d) < 1.92 && vS > -1) { lead = gap; vLead = Math.max(0, vS); }
      }
      // >>> JUNCTION amber or red light: stop at the line (an amber light too close is driven through)
      {
        const j = c.dir > 0 ? Math.ceil((c.s + 9.5) / JCT) : Math.floor((c.s - 9.5) / JCT);
        if (j >= 1) {
          const g = (j * JCT - 9.5 * c.dir - c.s) * c.dir, e = this.feu(j).bd;
          if (g > 0 && g < 90 && (e === 0 || (e === 1 && g > c.cur * 1.1)) && g + 9.5 < lead) { lead = g + 9.5; vLead = 0; }
        }
      }
      // a car crossing the junction in front (already pulled out, or arriving): we let it pass instead of driving through it
      for (const x of this.cross) {
        if (x.body) continue;
        const g = (x.s - c.s) * c.dir;
        if (g > 70 || g + 3.5 >= lead) continue;
        const dx = (c.d - x.d) * x.dir;                       // > 0: our lane is still ahead of it
        if (dx < -2.4) continue;                               // it has already cleared our lane
        if (g < 3.4 && dx > 0) continue;      // already with its hood in its lane, and it isn't there yet: we clear the way, it's the one that waits
        const engagee = Math.abs(x.d) < 8.6;
        if (!engagee && !(x.cur > 1 && dx < 2.4 + x.cur * 2.0)) continue;      // stopped at its line: it waits, we go
        if (this.crash && this.crash.on && Math.abs(c.s - p.s) < 240 && !this.crash.attention(c, g, 0)) continue;   // in crash mode, sometimes it isn't seen (only where impacts exist)
        lead = g + 3.5; vLead = 0;      // (stop 6 m from its axis: the hood stays out of its lane)
      }
      // <<< JUNCTION
      // >>> CRASH drivers brake in front of a wreck or a car going the wrong way
      const leadVu = lead, vLeadVu = vLead;      // what is really in front (leadFor's distracted driver may ignore it, the stop doesn't)
      const cur0 = c.cur, cb = this.crash && this.crash.on ? this.crash.leadFor(c, lead) : null;
      if (cb) { lead = cb.gap; vLead = cb.v; }
      // <<< CRASH
      const target = lead < 60 ? Math.min(c.v, Math.max(0, vLead + (lead - 9.5) * 0.6)) : c.v;
      c.cur += (target - c.cur) * (1 - Math.exp(-dt * 1.6));
      // >>> CRASH emergency braking, limited by grip
      // >>> PILE-UP everyone brakes as best they can (cb.dec, in m/s²): whoever saw it too late doesn't stop in time
      if (cb) c.cur = Math.max(Math.min(c.cur, Math.max(0, cb.v + (cb.gap - 7.5) * 1.1)), cur0 - (cb.dec || 8.5) * dt, 0);
      // <<< PILE-UP
      // <<< CRASH
      c.s += c.cur * c.dir * dt;
      // >>> CRASH in crash mode, no more safeguard: cars can touch
      const sansChoc = !(this.crash && this.crash.on) || Math.abs(c.s - p.s) > 250;      // (beyond 250 m, the crash module no longer tests impacts: the stop takes over, otherwise queues overlapped)
      // <<< CRASH
      if (sansChoc && leadVu < 5.25 && leadVu > 0) { c.s -= (5.25 - leadVu) * c.dir * Math.min(1, dt * 20); c.cur = Math.min(c.cur, vLeadVu); }
      if (sansChoc && Math.abs(p.d - c.d) < 1.92 && (p.s - c.s) * c.dir > 0 && (p.s - c.s) * c.dir < 4.96 && p.v * Math.cos(p.yaw) * c.dir > -1) { c.s = p.s - 4.96 * c.dir; c.cur = Math.min(c.cur, Math.max(0, p.v * Math.cos(p.yaw) * c.dir)); }
      c.wheel += c.cur / 0.335 * dt;
      // HEADING a car changing lanes (or moved by the police) turns in the direction it is going: no more crab-like sidestep.
      // We measure its side offset from one frame to the next (what moved it: crash.js, heat.js) and derive its heading from it.
      if (dt > 0) {
        const vd = c._dPrev === undefined ? 0 : clamp((c.d - c._dPrev) / dt, -6, 6);
        c._vdL = (c._vdL || 0) + (vd - (c._vdL || 0)) * (1 - Math.exp(-dt * 8));
        c.yaw = clamp(Math.atan2(c._vdL, Math.max(c.cur, 4)) * c.dir, -0.4, 0.4);
      }
      c._dPrev = c.d;
    }
    for (let i = T.length - 1; i >= 0; i--) {
      const c = T[i];
      const r = (c.s - p.s) * sv;      // TWO WAYS: behind us (in the direction we look), we forget quickly; far ahead too
      if (r < -(c.dir === sv ? (c.police ? 460 : 300) : 220) || r > FAR + 300) T.splice(i, 1);      // BEHIND: overtaken cars stay visible for a while      // POLICE: it can trail far behind (heat.js removes it)
    }
  }
}
