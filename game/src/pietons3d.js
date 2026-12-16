// 3D pedestrians: real generated characters (image then 3D model with a skeleton), lightened, whose walk has been
// baked vertex by vertex (sixteen poses + one standing pose per character, in game/persos/<name>.bin).
// Near the camera, each scenery pedestrian is drawn with one of the eight characters; far away, the flat silhouettes stay.
// Pedestrians who are hit (world.ragdolls) are drawn here too, flying then lying down.
import { Program } from './glx.js';
import { HEAD, COMMON } from './sh_common.js';
import { fetchPacked, unpackPedestrian } from './unpack.js';

const NOMS = ['lin', 'robe', 'coureur', 'blouse', 'chemise', 'sport', 'casquette', 'veste'];
export const PORTEE = 78;          // beyond this, the flat silhouettes take over
const MAXI = 96;                   // 3D pedestrians per character, at most

// >>> RAGDOLL
// A pedestrian who is hit is a rag doll: world.js simulates fourteen beads (their joints), from which we derive the pose of sixteen bones here,
// and the mesh, starting from its standing pose, follows its bones (four bones per vertex at most). One row of matrices per pedestrian, in a texture.
// Bones: 0 pelvis, 1 and 2 spine, 3 chest, 4 neck, 5 head, 6 left arm, 7 left forearm, 8 right arm, 9 right forearm,
// 10 left thigh, 11 left shin, 12 left foot, 13 right thigh, 14 right shin, 15 right foot. Beads: see world.js.
const MAXR = 96, NOS = 16, NB = 14;      // (rag dolls, then OCCUPANTS seated in the cars)
const m3 = () => new Float64Array(9);
// rotations: 3×3 matrices stored by rows
function mul(A, B, o) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = A[i] * B[j] + A[i + 1] * B[3 + j] + A[i + 2] * B[6 + j];
  return o;
}
function mulT(A, B, o) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = A[i] * B[j * 3] + A[i + 1] * B[j * 3 + 1] + A[i + 2] * B[j * 3 + 2];
  return o;
}
// the shortest rotation that brings a onto b (unit vectors)
function towards(ax, ay, az, bx, by, bz, o) {
  const kx = ay * bz - az * by, ky = az * bx - ax * bz, kz = ax * by - ay * bx, c = ax * bx + ay * by + az * bz;
  if (c < -0.9995) {                                  // half turn: around an axis perpendicular to a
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
// rotation by an angle around a unit axis
function lap(nx, ny, nz, an, o) {
  const c = Math.cos(an), s = Math.sin(an), t = 1 - c;
  o[0] = c + nx * nx * t; o[1] = nx * ny * t - nz * s; o[2] = nx * nz * t + ny * s;
  o[3] = ny * nx * t + nz * s; o[4] = c + ny * ny * t; o[5] = ny * nz * t - nx * s;
  o[6] = nz * nx * t - ny * s; o[7] = nz * ny * t + nx * s; o[8] = c + nz * nz * t;
  return o;
}
// frame of a torso triangle, in columns: right (from bead a to bead b), up, forward (like mqRepere in world.js)
function frameOf(P, a, b, c, travelDir, o) {
  a *= 3; b *= 3; c *= 3;
  let rx = P[b] - P[a], ry = P[b + 1] - P[a + 1], rz = P[b + 2] - P[a + 2], l = Math.hypot(rx, ry, rz) || 1;
  rx /= l; ry /= l; rz /= l;
  const ux = (P[c] - (P[a] + P[b]) * 0.5) * travelDir, uy = (P[c + 1] - (P[a + 1] + P[b + 1]) * 0.5) * travelDir, uz = (P[c + 2] - (P[a + 2] + P[b + 2]) * 0.5) * travelDir;
  let fx = ry * uz - rz * uy, fy = rz * ux - rx * uz, fz = rx * uy - ry * ux;
  l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
  o[0] = rx; o[3] = ry; o[6] = rz;
  o[1] = fy * rz - fz * ry; o[4] = fz * rx - fx * rz; o[7] = fx * ry - fy * rx;
  o[2] = fx; o[5] = fy; o[8] = fz;
  return o;
}
// between two rotations (via quaternions): t = 0 gives A, t = 1 gives B
function quat(M, q) {
  const tr = M[0] + M[4] + M[8];
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q[3] = s / 4; q[0] = (M[7] - M[5]) / s; q[1] = (M[2] - M[6]) / s; q[2] = (M[3] - M[1]) / s; }
  else if (M[0] > M[4] && M[0] > M[8]) { const s = Math.sqrt(1 + M[0] - M[4] - M[8]) * 2; q[3] = (M[7] - M[5]) / s; q[0] = s / 4; q[1] = (M[1] + M[3]) / s; q[2] = (M[2] + M[6]) / s; }
  else if (M[4] > M[8]) { const s = Math.sqrt(1 + M[4] - M[0] - M[8]) * 2; q[3] = (M[2] - M[6]) / s; q[0] = (M[1] + M[3]) / s; q[1] = s / 4; q[2] = (M[5] + M[7]) / s; }
  else { const s = Math.sqrt(1 + M[8] - M[0] - M[4]) * 2; q[3] = (M[3] - M[1]) / s; q[0] = (M[2] + M[6]) / s; q[1] = (M[5] + M[7]) / s; q[2] = s / 4; }
  return q;
}
const QA = new Float64Array(4), QB = new Float64Array(4);
function between(A, B, t, o) {
  quat(A, QA); quat(B, QB);
  const sg = QA[0] * QB[0] + QA[1] * QB[1] + QA[2] * QB[2] + QA[3] * QB[3] < 0 ? -1 : 1;
  let x = QA[0] + (QB[0] * sg - QA[0]) * t, y = QA[1] + (QB[1] * sg - QA[1]) * t, z = QA[2] + (QB[2] * sg - QA[2]) * t, w = QA[3] + (QB[3] * sg - QA[3]) * t;
  const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
  o[0] = 1 - 2 * (y * y + z * z); o[1] = 2 * (x * y - z * w); o[2] = 2 * (x * z + y * w);
  o[3] = 2 * (x * y + z * w); o[4] = 1 - 2 * (x * x + z * z); o[5] = 2 * (y * z - x * w);
  o[6] = 2 * (x * z - y * w); o[7] = 2 * (y * z + x * w); o[8] = 1 - 2 * (x * x + y * y);
  return o;
}
// how much a limb twists around itself so its hinge (elbow, knee) bends in its plane: x towards the side where it bends, y along its axis
// (limb almost straight: nothing, the bend direction means nothing)
function spinOut(x, y) {
  x = Math.max(x, 0);
  const l = Math.hypot(x, y), t = Math.min(1, Math.max(0, (l - 0.25) / 0.45));
  return Math.atan2(y, x + 0.15) * t * t * (3 - 2 * t);
}
// what must be known about a skeleton at rest to pose its bones, computed once per character
function prepare(sq) {
  const J = sq.J, u = (a, b) => { const x = J[b * 3] - J[a * 3], y = J[b * 3 + 1] - J[a * 3 + 1], z = J[b * 3 + 2] - J[a * 3 + 2], l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const Bp = frameOf(J, 0, 1, 2, 1, m3()), Bc = frameOf(J, 3, 4, 2, -1, m3());
  const em = [(J[9] + J[12]) / 2, (J[10] + J[13]) / 2, (J[11] + J[14]) / 2], hm = [(J[0] + J[3]) / 2, (J[1] + J[4]) / 2, (J[2] + J[5]) / 2];
  const lt = Math.hypot(J[15] - em[0], J[16] - em[1], J[17] - em[2]);
  const rd = { Bp, Bc, em, hm, headPart: [(J[15] - em[0]) / lt, (J[16] - em[1]) / lt, (J[17] - em[2]) / lt], armPair: [], leg: [] };
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1, d0 = u(3 + c, 6 + c * 2), e0 = u(6 + c * 2, 7 + c * 2);
    const Q0 = towards(sg * Bc[0], sg * Bc[3], sg * Bc[6], d0[0], d0[1], d0[2], m3());
    // at rest, the arm "spread out" (chest frame) turned by Q0: the front and the elbow axis
    const f = [Q0[0] * Bc[2] + Q0[1] * Bc[5] + Q0[2] * Bc[8], Q0[3] * Bc[2] + Q0[4] * Bc[5] + Q0[5] * Bc[8], Q0[6] * Bc[2] + Q0[7] * Bc[5] + Q0[8] * Bc[8]];
    const a = [Q0[0] * Bc[1] + Q0[1] * Bc[4] + Q0[2] * Bc[7], Q0[3] * Bc[1] + Q0[4] * Bc[4] + Q0[5] * Bc[7], Q0[6] * Bc[1] + Q0[7] * Bc[4] + Q0[8] * Bc[7]];
    rd.armPair.push({ Q0, e0, v0: spinOut(e0[0] * f[0] + e0[1] * f[1] + e0[2] * f[2], e0[0] * a[0] + e0[1] * a[1] + e0[2] * a[2]) });
    const t0 = u(c, 10 + c * 2), s0 = u(10 + c * 2, 11 + c * 2), g0 = u(11 + c * 2, 14 + c);
    // direction of the thigh at rest in the pelvis frame (like dC in world.js)
    const tb = [t0[0] * Bp[0] + t0[1] * Bp[3] + t0[2] * Bp[6], t0[0] * Bp[1] + t0[1] * Bp[4] + t0[2] * Bp[7], t0[0] * Bp[2] + t0[1] * Bp[5] + t0[2] * Bp[8]];
    rd.leg.push({ tb, s0, g0, lp: Math.hypot(J[(14 + c) * 3] - J[(11 + c * 2) * 3], J[(14 + c) * 3 + 1] - J[(11 + c * 2) * 3 + 1], J[(14 + c) * 3 + 2] - J[(11 + c * 2) * 3 + 2]), v0: spinOut(-(s0[0] * Bp[2] + s0[1] * Bp[5] + s0[2] * Bp[8]), s0[0] * Bp[0] + s0[1] * Bp[3] + s0[2] * Bp[6]) });
  }
  return rd;
}
const T_ = { Bp: m3(), Bc: m3(), Qp: m3(), Qc: m3(), A: m3(), B: m3(), C: m3(), D: m3(), E: m3(), L: m3() };
// A bone doesn't turn more than `pas` radians from one frame to the next: if the computed pose jumps (limb folded to the extreme,
// flipping over), the bone catches up in a few frames instead of snapping. K keeps each bone's orientation (quaternions).
function smoothed(K, k, R, stepLen) {
  const q = quat(R, QB);
  k *= 4;
  if (stepLen < 1e8) {
    let d = K[k] * q[0] + K[k + 1] * q[1] + K[k + 2] * q[2] + K[k + 3] * q[3];
    const sg = d < 0 ? -1 : 1; d = Math.min(1, d * sg);
    const an = 2 * Math.acos(d);
    if (an > stepLen) {
      const t = stepLen / an;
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
// writes a bone: its rotation R, and the translation that brings its attachment point at rest (r, in metres) onto its bead (c, relative to the pelvis)
function bones(M, o, R, rx, ry, rz, cx, cy, cz) {
  M[o] = R[0]; M[o + 1] = R[1]; M[o + 2] = R[2]; M[o + 3] = cx - (R[0] * rx + R[1] * ry + R[2] * rz);
  M[o + 4] = R[3]; M[o + 5] = R[4]; M[o + 6] = R[5]; M[o + 7] = cy - (R[3] * rx + R[4] * ry + R[5] * rz);
  M[o + 8] = R[6]; M[o + 9] = R[7]; M[o + 10] = R[8]; M[o + 11] = cz - (R[6] * rx + R[7] * ry + R[8] * rz);
}
// The sixteen bones of a rag doll (r, kept by world.js), into M (16 × 12 numbers: three matrix rows per bone), around its pelvis.
function setBones(world, r, M) {
  const sq = r.sq, rd = sq.rd || (sq.rd = prepare(sq)), P = r.P, J = sq.J, h = r.h, T = T_;
  // the twist of arms and thighs doesn't change faster than 10 rad/s: no jolt when a limb unfolds
  const V = r.vr || (r.vr = new Float32Array(6)), stepLen = r.vrT === undefined ? 1e9 : Math.max(r.t - r.vrT, 0) * 10;
  const OQ = r.oq || (r.oq = new Float32Array(NOS * 4)), stepBones = stepLen * 3;                 // and no bone faster than 30 rad/s
  r.vrT = r.t;
  const ox = (P[0] + P[3]) * 0.5, oy = (P[1] + P[4]) * 0.5, oz = (P[2] + P[5]) * 0.5;                 // the pelvis: the origin
  const ex = (P[9] + P[12]) * 0.5, ey = (P[10] + P[13]) * 0.5, ez = (P[11] + P[14]) * 0.5;             // the middle of the shoulders
  const Bp = frameOf(P, 0, 1, 2, 1, T.Bp), Bc = frameOf(P, 3, 4, 2, -1, T.Bc);
  const Qp = mulT(Bp, rd.Bp, T.Qp), Qc = mulT(Bc, rd.Bc, T.Qc);
  const em = rd.em, hm = rd.hm;
  bones(M, 0, smoothed(OQ, 0, Qp, stepBones), hm[0] * h, hm[1] * h, hm[2] * h, 0, 0, 0);
  bones(M, 12, smoothed(OQ, 1, between(Qp, Qc, 0.33, T.A), stepBones), J[6] * h, J[7] * h, J[8] * h, P[6] - ox, P[7] - oy, P[8] - oz);
  bones(M, 24, smoothed(OQ, 2, between(Qp, Qc, 0.67, T.A), stepBones), (J[6] * 0.55 + em[0] * 0.45) * h, (J[7] * 0.55 + em[1] * 0.45) * h, (J[8] * 0.55 + em[2] * 0.45) * h,
    P[6] * 0.55 + ex * 0.45 - ox, P[7] * 0.55 + ey * 0.45 - oy, P[8] * 0.55 + ez * 0.45 - oz);
  bones(M, 36, smoothed(OQ, 3, Qc, stepBones), em[0] * h, em[1] * h, em[2] * h, ex - ox, ey - oy, ez - oz);
  { // head and neck
    let dx = P[15] - ex, dy = P[16] - ey, dz = P[17] - ez; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const t = rd.headPart, ax = Qc[0] * t[0] + Qc[1] * t[1] + Qc[2] * t[2], ay = Qc[3] * t[0] + Qc[4] * t[1] + Qc[5] * t[2], az = Qc[6] * t[0] + Qc[7] * t[1] + Qc[8] * t[2];
    const Rt = mul(towards(ax, ay, az, dx, dy, dz, T.A), Qc, T.B);
    bones(M, 60, smoothed(OQ, 5, Rt, stepBones), J[15] * h, J[16] * h, J[17] * h, P[15] - ox, P[16] - oy, P[17] - oz);
    bones(M, 48, smoothed(OQ, 4, between(Qc, Rt, 0.5, T.A), stepBones), (em[0] * 0.65 + J[15] * 0.35) * h, (em[1] * 0.65 + J[16] * 0.35) * h, (em[2] * 0.65 + J[17] * 0.35) * h,
      ex * 0.65 + P[15] * 0.35 - ox, ey * 0.65 + P[16] * 0.35 - oy, ez * 0.65 + P[17] * 0.35 - oz);
  }
  for (let c = 0; c < 2; c++) {
    const sg = c ? 1 : -1;
    { // arm: shoulder S, elbow E, hand N
      const S = (3 + c) * 3, E = (6 + c * 2) * 3, N = (7 + c * 2) * 3, b = rd.armPair[c];
      let ux = P[E] - P[S], uy = P[E + 1] - P[S + 1], uz = P[E + 2] - P[S + 2], l = Math.hypot(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l;
      let sx = P[N] - P[E], sy = P[N + 1] - P[E + 1], sz = P[N + 2] - P[E + 2]; l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
      const Qs = towards(sg * Bc[0], sg * Bc[3], sg * Bc[6], ux, uy, uz, T.A);
      // the front and the elbow axis, carried by the arm; the arm twists so the elbow bends in its plane
      const fx = Qs[0] * Bc[2] + Qs[1] * Bc[5] + Qs[2] * Bc[8], fy = Qs[3] * Bc[2] + Qs[4] * Bc[5] + Qs[5] * Bc[8], fz = Qs[6] * Bc[2] + Qs[7] * Bc[5] + Qs[8] * Bc[8];
      const ax = Qs[0] * Bc[1] + Qs[1] * Bc[4] + Qs[2] * Bc[7], ay = Qs[3] * Bc[1] + Qs[4] * Bc[4] + Qs[5] * Bc[7], az = Qs[6] * Bc[1] + Qs[7] * Bc[4] + Qs[8] * Bc[7];
      let an = Math.max(-1.2, Math.min(1.2, spinOut(sx * fx + sy * fy + sz * fz, sx * ax + sy * ay + sz * az) - b.v0));
      an = V[c] = Math.max(V[c] - stepLen, Math.min(V[c] + stepLen, an));
      const Ra = mul(lap(fy * az - fz * ay, fz * ax - fx * az, fx * ay - fy * ax, an, T.B), mul(Qs, mulT(Qc, b.Q0, T.C), T.D), T.E);
      bones(M, (6 + c * 2) * 12, smoothed(OQ, 6 + c * 2, Ra, stepBones), J[S] * h, J[S + 1] * h, J[S + 2] * h, P[S] - ox, P[S + 1] - oy, P[S + 2] - oz);
      const e = b.e0, qx = Ra[0] * e[0] + Ra[1] * e[1] + Ra[2] * e[2], qy = Ra[3] * e[0] + Ra[4] * e[1] + Ra[5] * e[2], qz = Ra[6] * e[0] + Ra[7] * e[1] + Ra[8] * e[2];
      bones(M, (7 + c * 2) * 12, smoothed(OQ, 7 + c * 2, mul(towards(qx, qy, qz, sx, sy, sz, T.A), Ra, T.B), stepBones), J[E] * h, J[E + 1] * h, J[E + 2] * h, P[E] - ox, P[E + 1] - oy, P[E + 2] - oz);
    }
    { // leg: hip H, knee K, ankle A
      const H = c * 3, K = (10 + c * 2) * 3, A = (11 + c * 2) * 3, b = rd.leg[c], tb = b.tb;
      let tx = P[K] - P[H], ty = P[K + 1] - P[H + 1], tz = P[K + 2] - P[H + 2], l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      let sx = P[A] - P[K], sy = P[A + 1] - P[K + 1], sz = P[A + 2] - P[K + 2]; l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
      const Qs = towards(Bp[0] * tb[0] + Bp[1] * tb[1] + Bp[2] * tb[2], Bp[3] * tb[0] + Bp[4] * tb[1] + Bp[5] * tb[2], Bp[6] * tb[0] + Bp[7] * tb[1] + Bp[8] * tb[2], tx, ty, tz, T.A);
      // the back (where the shin bends) and the knee axis, carried by the thigh
      const fx = -(Qs[0] * Bp[2] + Qs[1] * Bp[5] + Qs[2] * Bp[8]), fy = -(Qs[3] * Bp[2] + Qs[4] * Bp[5] + Qs[5] * Bp[8]), fz = -(Qs[6] * Bp[2] + Qs[7] * Bp[5] + Qs[8] * Bp[8]);
      const ax = Qs[0] * Bp[0] + Qs[1] * Bp[3] + Qs[2] * Bp[6], ay = Qs[3] * Bp[0] + Qs[4] * Bp[3] + Qs[5] * Bp[6], az = Qs[6] * Bp[0] + Qs[7] * Bp[3] + Qs[8] * Bp[6];
      let an = Math.max(-0.75, Math.min(0.75, spinOut(sx * fx + sy * fy + sz * fz, sx * ax + sy * ay + sz * az) - b.v0));
      an = V[2 + c] = Math.max(V[2 + c] - stepLen, Math.min(V[2 + c] + stepLen, an));
      const Rc = mul(lap(fy * az - fz * ay, fz * ax - fx * az, fx * ay - fy * ax, an, T.B), mul(Qs, Qp, T.C), T.D);
      bones(M, (10 + c * 3) * 12, smoothed(OQ, 10 + c * 3, Rc, stepBones), J[H] * h, J[H + 1] * h, J[H + 2] * h, P[H] - ox, P[H + 1] - oy, P[H + 2] - oz);
      let e = b.s0, qx = Rc[0] * e[0] + Rc[1] * e[1] + Rc[2] * e[2], qy = Rc[3] * e[0] + Rc[4] * e[1] + Rc[5] * e[2], qz = Rc[6] * e[0] + Rc[7] * e[1] + Rc[8] * e[2];
      const Rt = mul(towards(qx, qy, qz, sx, sy, sz, T.A), Rc, T.B);
      bones(M, (11 + c * 3) * 12, smoothed(OQ, 11 + c * 3, Rt, stepBones), J[K] * h, J[K + 1] * h, J[K + 2] * h, P[K] - ox, P[K + 1] - oy, P[K + 2] - oz);
      // the foot follows the shin; if its toes were to enter the ground, the ankle flexes (toes pointed 50° at most, raised 20°
      // at most): the foot turns in the plane it makes with the shin, just enough to put the toes on the ground
      e = b.g0; qx = Rt[0] * e[0] + Rt[1] * e[1] + Rt[2] * e[2]; qy = Rt[3] * e[0] + Rt[4] * e[1] + Rt[5] * e[2]; qz = Rt[6] * e[0] + Rt[7] * e[1] + Rt[8] * e[2];
      const lp = b.lp * h, needed = (world.dummyGround(P[A + 2] + qz * lp, P[A] + qx * lp) + sq.R[14 + c] * h - P[A + 1]) / lp;
      const ps = qx * sx + qy * sy + qz * sz;
      let nx = sx - ps * qx, ny = sy - ps * qy, nz = sz - ps * qz, ap = 0;
      const ln = Math.hypot(nx, ny, nz) || 1;
      nx /= ln; ny /= ln; nz /= ln;
      if (qy < needed) {
        // toe height by angle: qy cos(ap) + ny sin(ap); the smallest angle that is enough, otherwise the best possible
        const am = Math.hypot(qy, ny), al = Math.atan2(ny, qy), ec = needed < am ? Math.acos(needed / am) : 0;
        ap = Math.max(-0.35, Math.min(0.87, al - ec > 0 ? al - ec : al + ec));
      }
      ap = V[4 + c] = Math.max(V[4 + c] - stepLen * 1.2, Math.min(V[4 + c] + stepLen * 1.2, ap));          // without jolts, like the twist
      const ca = Math.cos(ap), sa = Math.sin(ap), gx = qx * ca + nx * sa, gy = qy * ca + ny * sa, gz = qz * ca + nz * sa;
      bones(M, (12 + c * 3) * 12, smoothed(OQ, 12 + c * 3, mul(towards(qx, qy, qz, gx, gy, gz, T.A), Rt, T.C), stepBones), J[A] * h, J[A + 1] * h, J[A + 2] * h, P[A] - ox, P[A + 1] - oy, P[A + 2] - oz);
    }
  }
}
// <<< RAGDOLL
const VS = HEAD + `
layout(location = 0) in vec2 aUV;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec4 iPosTh;     // foot position, heading
layout(location = 3) in vec4 iPar;       // size, walk phase (negative: standing), tumble angle, tumble axis
// >>> RAGDOLL a pedestrian who is hit is a rag doll: iPar.y is -2, and iPar.z gives its row in uOs (no more tumbling in one piece)
layout(location = 4) in vec4 aOs;        // the four bones holding the vertex
layout(location = 5) in vec4 aPoids;     // and their weights
uniform sampler2D uBones;                   // rag doll bones: one row per rag doll, three texels per bone (the three rows of its matrix)
// <<< RAGDOLL
uniform mat4 uViewProj;
uniform highp usampler2D uVat;           // one row per pose, one column per vertex
uniform vec3 uLo;
uniform vec3 uHi;
uniform float uPoses;
out vec3 vPos;
out vec3 vN;
out vec2 vUV;
out float vTeinte;                       // OCCUPANTS: seen through a tinted window (ray-traced cars)
vec3 pose(int line){ return uLo + vec3(texelFetch(uVat, ivec2(gl_VertexID, line), 0).rgb) / 65535.0 * (uHi - uLo); }
void main(){
  int n = int(uPoses);
  vec3 p;
  if (iPar.y < 0.0) p = pose(n);
  else { float f = fract(iPar.y) * uPoses; int a = int(f); p = mix(pose(a), pose(a + 1 == n ? 0 : a + 1), fract(f)); }
  p *= iPar.x;
  vec3 nr = aNrm;
  // >>> RAGDOLL the pedestrian who was hit: the standing pose, driven by the rag doll's bones (position around its pelvis)
  if (iPar.y < -1.5) {
    int li = int(iPar.z + 0.5);
    vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
    for (int k = 0; k < 4; k++) {
      float w = aPoids[k];
      if (w <= 0.0) continue;
      int b = int(aOs[k] * 255.0 + 0.5) * 3;      // (sent as normalised bytes: WebGPU has no byte-to-float without normalising)
      r0 += w * texelFetch(uBones, ivec2(b, li), 0); r1 += w * texelFetch(uBones, ivec2(b + 1, li), 0); r2 += w * texelFetch(uBones, ivec2(b + 2, li), 0);
    }
    vec4 q = vec4(p, 1.0);
    p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
    nr = normalize(vec3(dot(r0.xyz, nr), dot(r1.xyz, nr), dot(r2.xyz, nr)));
  }
  // <<< RAGDOLL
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
  alb = alb * alb * (0.55 + 0.45 * alb);                 // the texture is in sRGB
  vec3 n = normalize(vN);
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  if (!gl_FrontFacing) n = -n;
  float ndl = max(dot(n, uSunDir), 0.0);
  // grazing end-of-day light: warm sun on one side, sky on the other, a little bounce from the ground
  vec3 col = alb * (SUN_E * ndl * 0.92 + ambient(n) * 1.05 + vec3(0.050, 0.038, 0.026) * max(-n.y, 0.0));
  col *= 0.72 + 0.28 * smoothstep(0.0, 0.35, vPos.y - 0.02);   // feet slightly darkened near the ground
  col *= 1.0 - 0.40 * vTeinte;                                  // OCCUPANTS: behind the tinted glass
  o = enc(applyHaze(col, toF / dist, dist), 0.30);
}
`;

// >>> RAGDOLL a rag doll's cast shadow: a soft spot on the ground, stretched away from the sun, which joins it when it lands
const OMBRE_VS = HEAD + `
layout(location = 0) in vec4 iPos;       // centre of the spot, opacity
layout(location = 1) in vec4 iAxis;       // major axis (x, z), half length, half width
uniform mat4 uViewProj;
out vec2 vQ;
out float vA;
void main(){
  vec2 q = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec3 wp = iPos.xyz + vec3(iAxis.x, 0.0, iAxis.y) * (q.x * iAxis.z) + vec3(-iAxis.y, 0.0, iAxis.x) * (q.y * iAxis.w);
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
// <<< RAGDOLL
export class Pedestrians3d {
  constructor(gl) {
    this.gl = gl;
    this.pret = false;
    this.prog = new Program(gl, VS, FS, '3D pedestrians');
    this.types = [];
    this.n = 0;
    // >>> RAGDOLL rag doll bone matrices: one row per rag doll (16 bones × 3 texels)
    this.bonesBuf = new Float32Array(MAXR * NOS * 12); this.nBones = 0;
    this.bonesTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.bonesTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, NOS * 3, MAXR, 0, gl.RGBA, gl.FLOAT, this.bonesBuf);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.shadowProg = new Program(gl, OMBRE_VS, OMBRE_FS, 'rag doll shadows');
    this.shadowData = new Float32Array(MAXR * 8);
    this.vaOmbre = gl.createVertexArray(); this.ibOmbre = gl.createBuffer();
    gl.bindVertexArray(this.vaOmbre);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibOmbre); gl.bufferData(gl.ARRAY_BUFFER, this.shadowData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    // <<< RAGDOLL
  }

  async load(base = 'persos/') {
    await Promise.all(NOMS.map((nameStr, i) => this.loadAll(base, nameStr, i)));
    this.pret = this.types.filter(Boolean).length === NOMS.length;
    return this;
  }

  async loadAll(base, nameStr, i) {
    const gl = this.gl;
    // LOADING: the packed copy (.pbz, 40% lighter: tools/pack_models.py), the original .bin if it is missing
    const buf = unpackPedestrian(await fetchPacked(base + nameStr + '.pbz', base + nameStr + '.bin'));
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x314f5350) throw new Error('unreadable pedestrian: ' + nameStr);
    const nV = dv.getUint32(4, true), nT = dv.getUint32(8, true), nP = dv.getUint32(12, true);
    const lo = new Float32Array(buf.slice(20, 32)), hi = new Float32Array(buf.slice(32, 44));
    let o = 44;
    const pos = new Uint16Array(buf.slice(o, o + (nP + 1) * nV * 6)); o += (nP + 1) * nV * 6;
    const nrm3 = new Int8Array(buf.slice(o, o + nV * 3)); o += nV * 3 + ((4 - (nV * 3) % 4) % 4);
    const nrm = new Int8Array(nV * 4); for (let v = 0; v < nV; v++) { nrm[v * 4] = nrm3[v * 3]; nrm[v * 4 + 1] = nrm3[v * 3 + 1]; nrm[v * 4 + 2] = nrm3[v * 3 + 2]; }      // (4 bytes a normal: WebGPU strides are multiples of 4)
    const uv = new Uint16Array(buf.slice(o, o + nV * 4)); o += nV * 4;
    const idx = new Uint16Array(buf.slice(o, o + nT * 6));
    // >>> RAGDOLL block added by cuire_mannequin.py: joints of each pose, body radii, bones and weights of each vertex
    o += nT * 6 + ((4 - (nT * 6) % 4) % 4);
    let sq = null, bonesV = null, weightV = null;
    if (dv.getUint32(16, true) === NOS && o + 8 <= buf.byteLength) {
      const nA = dv.getUint32(o, true), nR = dv.getUint32(o + 4, true); o += 8;
      const poses = new Float32Array(buf.slice(o, o + (nP + 1) * nA * 12)); o += (nP + 1) * nA * 12;
      const R = new Float32Array(buf.slice(o, o + nR * 4)); o += nR * 4;
      bonesV = new Uint8Array(buf.slice(o, o + nV * 4)); o += nV * 4;
      weightV = new Uint8Array(buf.slice(o, o + nV * 4));
      if (nA === 16 && nR >= 18) sq = { J: poses.slice(nP * 48, nP * 48 + 48), R, poses, nP };
    }
    // <<< RAGDOLL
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
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = () => ko(new Error('pedestrian texture ' + nameStr)); img.src = base + nameStr + '.jpg'; });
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
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.BYTE, true, 4, 0);
    const ib = gl.createBuffer(), inst = new Float32Array(MAXI * 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(3, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    // >>> RAGDOLL
    if (sq) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, bonesV, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, weightV, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    }
    // <<< RAGDOLL
    gl.bindVertexArray(null);
    this.types[i] = { nameStr, va, ib, inst, n: 0, vat, tex, lo, hi, nP, nIdx: nT * 3 };
    /* >>> RAGDOLL */ this.types[i].sq = sq; /* <<< RAGDOLL */
  }

  // Sorts nearby pedestrians (and flying ones) by character. cam: camera position in render space.
  update(world, time, cam) {
    if (!this.pret) return;
    for (const t of this.types) t.n = 0;
    const a = this._a || (this._a = {}), ox = world.origin.x, oz = world.origin.z;
    const pose = (character, s, d, y, th, h, phase, rot, axis) => {
      const t = this.types[((character % NOMS.length) + NOMS.length) % NOMS.length];
      if (t.n >= MAXI) return;
      world.road.at(s, a);
      const x = a.x + Math.cos(a.th) * d - ox, z = a.z - Math.sin(a.th) * d - oz;
      if (Math.hypot(x - cam[0], z - cam[2]) > PORTEE) return;
      const i = t.n++ * 8, I = t.inst;
      I[i] = x; I[i + 1] = y; I[i + 2] = z; I[i + 3] = a.th + th; I[i + 4] = h; I[i + 5] = phase; I[i + 6] = rot; I[i + 7] = axis;
      /* >>> RAGDOLL */ return true; /* <<< RAGDOLL */
    };
    for (const e of world.pietons) {
      if (e.flatOut) continue;
      const s = e.s + e.vel * (time - e.t0);
      pose(e.character, s, e.d, e.y, e.vel < 0 ? Math.PI : 0, e.h, e.vel === 0 ? -1 : (e.seed * 7 + time * Math.abs(e.vel) / (0.80 * e.h)) % 1, 0, 0);
    }
    // >>> RAGDOLL the rag dolls: world.js takes each character's skeleton from here; each gets a row of bone matrices
    if (!world.skeletons && this.types.every(t => t.sq)) world.skeletons = this.types.map(t => t.sq);
    let nR = 0;
    for (const r of world.ragdolls) {
      if (nR >= MAXR || !r.P || !this.types[((r.character % NOMS.length) + NOMS.length) % NOMS.length].sq || !pose(r.character, r.s, r.d, r.y, 0, r.h, -2, nR, 0)) continue;
      if (r.bonesVer !== r.worm) { setBones(world, r, r.bones || (r.bones = new Float32Array(NOS * 12))); this.ombre(world, r); r.bonesVer = r.worm; }       // a rag doll lying down isn't recomputed
      this.bonesBuf.set(r.bones, nR * NOS * 12);
      // its shadow, from the road frame to the render frame
      const O = r.ombre, k = nR++ * 8, B = this.shadowData;
      world.road.at(O[0], a);
      const ct = Math.cos(a.th), st = Math.sin(a.th);
      B[k] = a.x + ct * O[1] - ox; B[k + 1] = O[2] + 0.04; B[k + 2] = a.z - st * O[1] - oz; B[k + 3] = O[7];
      B[k + 4] = ct * O[3] + st * O[4]; B[k + 5] = -st * O[3] + ct * O[4]; B[k + 6] = O[5]; B[k + 7] = O[6];
    }
    this.nShadows = nR;
    // OCCUPANTS the people seated in the cars (occupants.js): same skeleton, pose recomputed every frame, no ground shadow
    for (const r of world.seated || []) {
      if (nR >= MAXR || !pose(r.character, r.s, r.d, r.y, 0, r.h, -2, nR, r.tintOf || 0)) continue;
      setBones(world, r, r.bones || (r.bones = new Float32Array(NOS * 12)));
      this.bonesBuf.set(r.bones, nR * NOS * 12);
      nR++;
    }
    this.nBones = nR;
    // <<< RAGDOLL
    this.n = 0;
    const gl = this.gl;
    for (const t of this.types) {
      this.n += t.n;
      if (!t.n) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, t.ib);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, t.inst, 0, t.n * 8);
    }
    // >>> RAGDOLL
    if (this.nBones) {
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.bonesTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NOS * 3, this.nBones, gl.RGBA, gl.FLOAT, this.bonesBuf);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ibOmbre);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.shadowData, 0, this.nShadows * 8);
    }
    // <<< RAGDOLL
  }

  // >>> RAGDOLL
  // A rag doll's shadow, in the road frame: its beads projected onto the ground in the sun's direction, summed up by an ellipse
  // (r.ombre: s, d, ground height, major axis (d, s), half length, half width, opacity).
  ombre(world, r) {
    const O = r.ombre || (r.ombre = new Float32Array(8)), P = r.P, a = this._a, S = world.sun;
    world.road.at(r.s, a);
    const ct = Math.cos(a.th), st = Math.sin(a.th), sx = (S[0] * ct - S[2] * st) / S[1], sz = (S[0] * st + S[2] * ct) / S[1];     // the sun in the road frame, per metre of height
    // each bead counts twice, by its underside and its top: lying down, the shadow starts at the body; in the air, it separates from it
    const R = r.sq.R, h = r.h;
    let g = world.dummyGround(r.s, r.d), mx = 0, mz = 0, haut = 0;
    for (let lap = 0; lap < 2; lap++) {            // two passes: the spot sometimes falls lower or higher than the rag doll (beach, pavement)
      mx = 0; mz = 0; haut = 0;
      for (let i = 0, j = 0; i < NB; i++, j += 3) {
        const t0 = Math.max(P[j + 1] - g - R[i] * h, 0), t1 = Math.max(P[j + 1] - g + R[i] * h, 0);
        mx += 2 * P[j] - sx * (t0 + t1); mz += 2 * P[j + 2] - sz * (t0 + t1); haut += t0;
      }
      mx /= NB * 2; mz /= NB * 2; haut /= NB;
      if (!lap) g = world.dummyGround(mz, mx);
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
  // <<< RAGDOLL
  // setCommon: sets the common uniforms (camera, sun…) on the program.
  draw(setCommon) {
    if (!this.pret || !this.n) return;
    const gl = this.gl, pr = this.prog;
    setCommon(pr);
    pr.set('uVat', 5); pr.set('uTex', 6);
    /* >>> RAGDOLL */ pr.set('uBones', 7); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.bonesTex); /* <<< RAGDOLL */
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
    // >>> RAGDOLL the rag dolls' shadows, blended with the ground already drawn
    if (this.nShadows) {
      setCommon(this.shadowProg);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
      gl.bindVertexArray(this.vaOmbre);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nShadows);
      gl.disable(gl.BLEND); gl.depthMask(true);
    }
    // <<< RAGDOLL
    gl.bindVertexArray(null);
  }
}
export const SHADERS_3D = { VS, FS, OMBRE_VS, OMBRE_FS };      // (for the WebGPU shader build: tools/wgsl.mjs)
