// Mode crash : corps rigide complet (six degrés de liberté) pour une voiture accidentée.
// Repère local à la route : X = écart latéral d (vers la droite), Y = hauteur, Z = abscisse s (vers l'avant).
// Repère de la voiture : x à droite, y en haut, z vers l'avant ; b.R envoie la voiture dans le repère route.

export const G = 9.81;
export const HL = 2.30, HW = 0.92;      // demi-longueur, demi-largeur de la caisse (points d'appui au sol)
export const FL = 2.44, FW = 0.965;     // demi-longueur et demi-largeur hors tout, pare-chocs compris : l'emprise au sol
export const HC = 0.50;                 // hauteur du centre de gravité, voiture posée
export const BOXY = 0.70, BOXH = 0.60;  // boîte de caisse : centre à 0,70 m du sol, demi-hauteur 0,60 m
export const WALL = 7.6;                // bord de la chaussée (bordure de trottoir), de chaque côté
export const RW = 0.335;                // rayon de roue
export const WHEELS = [[-0.83, 1.40], [0.83, 1.40], [-0.83, -1.42], [0.83, -1.42]];   // AVG, AVD, ARG, ARD
const KS = 55000, CS = 4300, KB = 900000;     // ressort, amortisseur, butée de suspension
const KH = 1.2e6, CH = 20000, MUH = 0.55;      // tôle contre l'asphalte
// points de la caisse qui peuvent toucher le sol : bas de caisse, ceinture (capot, coffre), pavillon
export const HULL = [
  [-0.90, 0.24, 2.28], [0.90, 0.24, 2.28], [-0.90, 0.24, -2.28], [0.90, 0.24, -2.28],
  [-0.92, 0.80, 2.30], [0.92, 0.80, 2.30], [-0.92, 0.80, -2.30], [0.92, 0.80, -2.30],
  [-0.60, 1.27, 0.30], [0.60, 1.27, 0.30], [-0.60, 1.27, -1.05], [0.60, 1.27, -1.05],
];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function mkRigid(b, mass) {
  b.m = mass;
  const ix = mass * (1.3 * 1.3 + 4.6 * 4.6) / 12 * 0.9, iy = mass * (1.84 * 1.84 + 4.6 * 4.6) / 12, iz = mass * (1.84 * 1.84 + 1.3 * 1.3) / 12 * 1.1;
  b.I = new Float64Array([ix, iy, iz]);            // tangage, lacet, roulis
  b.q = new Float64Array([1, 0, 0, 0]);
  b.R = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  b.w = new Float64Array(3);
  b.lock = new Float32Array([1, 1, 1, 1]);          // roues bloquées (frein) ou libres
  b.wSlip = new Float32Array(4); b.wOn = new Uint8Array(4); b.wS = new Float64Array(4); b.wD = new Float64Array(4); b.wG = new Float32Array(4);
  b.wOff = new Uint8Array(4);                       // roue arrachée : elle ne porte plus rien
  b.scr = 0; b.scrS = 0; b.scrD = 0; b.scrY = 0; b.wallHit = 0; b.hitY = 0; b.hitD = 0; b.support = 0;
  b.cs = 0; b.cd = 0; b.cy = BOXY; b.eL = HL; b.eW = HW; b.eY = BOXH; b.upY = 1; b.crF = b.crF || 0; b.crR = b.crR || 0;
  return b;
}

// Orientation → matrice, angles lisibles, emprise au sol.
export function derive(b) {
  const q = b.q, R = b.R;
  const n = 1 / Math.hypot(q[0], q[1], q[2], q[3]);
  const w = q[0] *= n, x = q[1] *= n, y = q[2] *= n, z = q[3] *= n;
  R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - w * z); R[2] = 2 * (x * z + w * y);
  R[3] = 2 * (x * y + w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - w * x);
  R[6] = 2 * (x * z - w * y); R[7] = 2 * (y * z + w * x); R[8] = 1 - 2 * (x * x + y * y);
  let fx = R[2], fz = R[8];
  const fl = Math.hypot(fx, fz);
  if (fl > 0.25) { fx /= fl; fz /= fl; b.yaw = Math.atan2(fx, fz); }
  else { fx = Math.sin(b.yaw); fz = Math.cos(b.yaw); }      // voiture debout sur le nez : on garde le dernier cap
  b.upY = R[4];
  b.pitch = Math.asin(clamp(R[5], -1, 1));
  b.roll = Math.atan2(R[3], R[4]);
  // la caisse froissée est plus courte : l'emprise suit, pour que deux nez écrasés se touchent vraiment
  const hl = FL - 0.5 * (b.crF + b.crR), oz = 0.5 * (b.crR - b.crF);
  b.eL = hl * Math.abs(R[2] * fx + R[8] * fz) + FW * Math.abs(R[0] * fx + R[6] * fz) + BOXH * Math.abs(R[1] * fx + R[7] * fz);
  b.eW = hl * Math.abs(R[2] * fz - R[8] * fx) + FW * Math.abs(R[0] * fz - R[6] * fx) + BOXH * Math.abs(R[1] * fz - R[7] * fx);
  b.eY = hl * Math.abs(R[5]) + FW * Math.abs(R[3]) + BOXH * Math.abs(R[4]);
  const o = BOXY - HC;
  b.cd = b.d + R[1] * o + R[2] * oz; b.cy = b.y + R[4] * o + R[5] * oz; b.cs = b.s + R[7] * o + R[8] * oz;
}

// Voiture remise d'aplomb, cap donné.
export function setUpright(b, yaw) {
  b.q[0] = Math.cos(yaw * 0.5); b.q[1] = 0; b.q[2] = Math.sin(yaw * 0.5); b.q[3] = 0;
  b.w[0] = b.w[1] = b.w[2] = 0;
  b.yaw = yaw;
  derive(b);
}

// I⁻¹ (repère route) appliqué à un vecteur.
function iinv(b, x, y, z, o) {
  const R = b.R, I = b.I;
  const lx = (R[0] * x + R[3] * y + R[6] * z) / I[0], ly = (R[1] * x + R[4] * y + R[7] * z) / I[1], lz = (R[2] * x + R[5] * y + R[8] * z) / I[2];
  o[0] = R[0] * lx + R[1] * ly + R[2] * lz; o[1] = R[3] * lx + R[4] * ly + R[5] * lz; o[2] = R[6] * lx + R[7] * ly + R[8] * lz;
  return o;
}

export function energy(b) {
  const R = b.R, w = b.w, I = b.I;
  const lx = R[0] * w[0] + R[3] * w[1] + R[6] * w[2], ly = R[1] * w[0] + R[4] * w[1] + R[7] * w[2], lz = R[2] * w[0] + R[5] * w[1] + R[8] * w[2];
  return 0.5 * b.m * (b.vs * b.vs + b.vd * b.vd + b.vy * b.vy) + 0.5 * (I[0] * lx * lx + I[1] * ly * ly + I[2] * lz * lz);
}

// Sol et obstacles pleins sous un point (s, X) : hauteur du sol, pente en travers, mur éventuel.
// Sur la chaussée tout est plat : on ne sonde le terrain que près des bords et au-delà.
const _g = { h: 0, nx: 0, ny: 1, wall: 0, wdir: 0, wpen: 0 };
function ground(T, s, X, y) {
  const g = _g;
  g.wall = 0;
  if (!T || (X < 7.45 && X > -7.45)) { g.h = 0; g.nx = 0; g.ny = 1; return g; }
  g.h = T.sol(s, X);
  const sl = clamp((T.sol(s, X + 0.09) - T.sol(s, X - 0.09)) / 0.18, -2.2, 2.2), k = 1 / Math.sqrt(1 + sl * sl);
  g.nx = -sl * k; g.ny = k;
  if (X < -13.4 || X > 18.9) {
    const mh = T.mur(s, X);
    if (mh > 0 && y < g.h + mh) {
      g.wall = mh;
      if (X < -13.9) { g.wdir = 1; g.wpen = -13.9 - X; }
      else if (X < 30) { if (X < 19.42) { g.wdir = -1; g.wpen = X - 19.26; } else { g.wdir = 1; g.wpen = 19.58 - X; } }
      else { g.wdir = X < 163.7 ? -1 : 1; g.wpen = X < 163.7 ? X - 160 : 167.5 - X; }
    }
  }
  return g;
}

// Hauteur du point le plus bas au-dessus du sol (caisse, et roues si la voiture est à l'endroit) : sert à ne jamais dessiner sous le sol.
export function lowest(b, T) {
  const R = b.R;
  let lo = 1e9;
  const plat = !T || (Math.abs(b.d) < 4.8);
  for (let i = 0; i < 12; i++) {
    const p = HULL[i], ly = p[1] - HC;
    let h = b.y + R[3] * p[0] + R[4] * ly + R[5] * p[2];
    if (!plat) h -= T.sol(b.s + R[6] * p[0] + R[7] * ly + R[8] * p[2], b.d + R[0] * p[0] + R[1] * ly + R[2] * p[2]);
    if (h < lo) lo = h;
  }
  if (b.upY > 0.45) for (let i = 0; i < 4; i++) {
    if (b.wOff[i]) continue;
    const lx = WHEELS[i][0], ly = RW - HC, lz = WHEELS[i][1];
    let h = b.y + R[3] * lx + R[4] * ly + R[5] * lz - RW;
    if (!plat) h -= T.sol(b.s + R[6] * lx + R[7] * ly + R[8] * lz, b.d + R[0] * lx + R[1] * ly + R[2] * lz);
    if (h < lo) lo = h;
  }
  return lo;
}

// Un pas de temps : poids, quatre roues (suspension et pneus), tôle contre le sol, bordures, talus, murets et façades.
// T : le terrain (sol(s, d) et mur(s, d)) ; sans lui, tout est plat.
export function integrate(b, h, T) {
  const R = b.R, m = b.m, w = b.w;
  let Fx = 0, Fy = -m * G, Fz = 0, Tx = 0, Ty = 0, Tz = 0;
  const vx = b.vd, vy = b.vy, vz = b.vs, wx = w[0], wy = w[1], wz = w[2];
  let support = 0, scr = 0, scrX = 0, scrZ = 0, scrY = 0, wallHit = 0, hitY = 0, hitX = 0;
  const up = R[4];
  const wf = up <= 0.15 ? 0 : up >= 0.45 ? 1 : (up - 0.15) / 0.30;
  let fx = R[2], fz = R[8];
  const fl = Math.hypot(fx, fz);
  if (fl > 1e-3) { fx /= fl; fz /= fl; } else { fx = 0; fz = 1; }
  const sx = fz, sz = -fx;
  const d0 = m * G / (4 * KS), mq = m * 0.22 / h, mu = b.dig > 0 ? 2.1 : 0.92;
  const TT = Math.abs(b.d) > 4.6 ? T : null;
  for (let i = 0; i < 4; i++) {
    b.wOn[i] = 0; b.wSlip[i] = 0;
    if (wf <= 0 || b.wOff[i]) continue;
    const lx = WHEELS[i][0], ly = RW - HC, lz = WHEELS[i][1];
    const rx = R[0] * lx + R[1] * ly + R[2] * lz, ry = R[3] * lx + R[4] * ly + R[5] * lz, rz = R[6] * lx + R[7] * ly + R[8] * lz;
    const X = b.d + rx, g = ground(TT, b.s + rz, X, b.y + ry - RW);
    const comp = RW + d0 - (b.y + ry - g.h);
    const cx = rx, cy = g.h - b.y, cz = rz;
    const pvx = vx + wy * cz - wz * cy, pvy = vy + wz * cx - wx * cz, pvz = vz + wx * cy - wy * cx;
    if (g.wall && g.wpen > 0) {
      // la roue bute contre un muret ou une façade
      let Fw = KH * 0.4 * g.wpen - CH * 0.6 * pvx * g.wdir;
      if (Fw > 0) {
        Fw = Math.min(Fw, m * G * 12);
        const vt = Math.hypot(pvy, pvz), k = -0.5 * Fw / Math.max(vt, 0.4);
        const ax = g.wdir * Fw, ay = k * pvy, az = k * pvz;
        Fx += ax; Fy += ay; Fz += az;
        Tx += ry * az - rz * ay; Ty += rz * ax - rx * az; Tz += rx * ay - ry * ax;
        if (-pvx * g.wdir > wallHit) { wallHit = -pvx * g.wdir; hitY = b.y + ry; hitX = X; }
      }
    }
    if (comp <= 0) continue;
    // vitesse le long de la normale du sol : sur une bordure ou un talus, la roue est repoussée de côté autant que vers le haut
    const vn = pvx * g.nx + pvy * g.ny;
    let Fn = KS * comp * g.ny - CS * vn;
    if (comp > 0.13) Fn += KB * (comp - 0.13);
    Fn *= wf;
    if (Fn <= 0) continue;
    Fn = Math.min(Fn, m * G * 6);
    b.wOn[i] = 1; support += Fn * g.ny;
    if (g.nx !== 0 && -pvx * Math.sign(g.nx) * Math.abs(g.nx) > wallHit) { wallHit = -pvx * Math.sign(g.nx) * Math.abs(g.nx); hitY = g.h; hitX = X; }
    const vlong = pvx * fx + pvz * fz, vlat = pvx * sx + pvz * sz, lock = b.lock[i];
    // le pneu retient en travers autant qu'il peut ; en long, pas plus que ce que le frein demande
    const lim = mu * Fn * (g.h < -0.15 ? 0.65 : 1), bl = lock * lim + 45 * Math.abs(vlong) + (g.h < -0.15 ? 0.25 * lim : 0);
    let flat = -vlat * mq, flong = clamp(-vlong * mq, -bl, bl);
    const mag = Math.hypot(flat, flong);
    if (mag > lim) { const k = lim / mag; flat *= k; flong *= k; b.wSlip[i] = Math.hypot(vlat, lock > 0.9 ? vlong : 0); }
    const ax = flat * sx + flong * fx + Fn * g.nx, ay = Fn * g.ny, az = flat * sz + flong * fz;
    Fx += ax; Fy += ay; Fz += az;
    Tx += cy * az - cz * ay; Ty += cz * ax - cx * az; Tz += cx * ay - cy * ax;
    b.wS[i] = b.s + cz; b.wD[i] = b.d + cx; b.wG[i] = g.h;
  }
  for (let i = 0; i < 12; i++) {
    const p = HULL[i], lx = p[0], ly = p[1] - HC, lz = p[2];
    const rx = R[0] * lx + R[1] * ly + R[2] * lz, ry = R[3] * lx + R[4] * ly + R[5] * lz, rz = R[6] * lx + R[7] * ly + R[8] * lz;
    const X = b.d + rx, Y = b.y + ry;
    if (!TT && Y >= 0) continue;
    const g = ground(TT, b.s + rz, X, Y), hy = Y - g.h;
    if (hy >= 0 && !g.wall) continue;
    const pvx = vx + wy * rz - wz * ry, pvy = vy + wz * rx - wx * rz, pvz = vz + wx * ry - wy * rx;
    if (hy < 0) {
      const vn = pvx * g.nx + pvy * g.ny;
      let Fn = -KH * hy * g.ny - CH * vn;
      if (Fn > 0) {
        Fn = Math.min(Fn, m * G * 14);
        // frottement dans le plan du sol
        const tx = pvx - vn * g.nx, ty = pvy - vn * g.ny, vt = Math.hypot(tx, ty, pvz), k = -(g.h < -0.15 ? 0.8 : MUH) * Fn / Math.max(vt, 0.3);
        const ax = k * tx + Fn * g.nx, ay = k * ty + Fn * g.ny, az = k * pvz;
        Fx += ax; Fy += ay; Fz += az;
        Tx += ry * az - rz * ay; Ty += rz * ax - rx * az; Tz += rx * ay - ry * ax;
        support += Fn * g.ny;
        if (vt > scr) { scr = vt; scrX = X; scrZ = b.s + rz; scrY = g.h + 0.03; }
        if (g.nx !== 0 && -pvx * Math.sign(g.nx) * Math.abs(g.nx) > wallHit) { wallHit = -pvx * Math.sign(g.nx) * Math.abs(g.nx); hitY = g.h; hitX = X; }
      }
    }
    if (g.wall && g.wpen > 0) {
      let Fw = KH * 0.4 * g.wpen - CH * 0.6 * pvx * g.wdir;
      if (Fw > 0) {
        Fw = Math.min(Fw, m * G * 12);
        const vt = Math.hypot(pvy, pvz), k = -0.45 * Fw / Math.max(vt, 0.4);
        const ax = g.wdir * Fw, ay = k * pvy, az = k * pvz;
        Fx += ax; Fy += ay; Fz += az;
        Tx += ry * az - rz * ay; Ty += rz * ax - rx * az; Tz += rx * ay - ry * ax;
        if (-pvx * g.wdir > wallHit) { wallHit = -pvx * g.wdir; hitY = Math.max(g.h + 0.05, Y); hitX = X; }
        if (vt > scr && hy < 1.2) { scr = vt; scrX = X; scrZ = b.s + rz; scrY = Math.max(g.h + 0.05, Y); }
      }
    }
  }
  // traînée de l'air
  const sp = Math.hypot(vx, vy, vz), drag = 0.00066 * sp;
  b.vd += (Fx / m - drag * vx) * h; b.vy += (Fy / m - drag * vy) * h; b.vs += (Fz / m - drag * vz) * h;
  // rotation : équations d'Euler dans le repère de la voiture (le moment cinétique se conserve en l'air)
  const I = b.I;
  let lx = R[0] * wx + R[3] * wy + R[6] * wz, ly = R[1] * wx + R[4] * wy + R[7] * wz, lz = R[2] * wx + R[5] * wy + R[8] * wz;
  const tx = R[0] * Tx + R[3] * Ty + R[6] * Tz, ty = R[1] * Tx + R[4] * Ty + R[7] * Tz, tz = R[2] * Tx + R[5] * Ty + R[8] * Tz;
  const dx = (tx - ly * lz * (I[2] - I[1])) / I[0], dy = (ty - lz * lx * (I[0] - I[2])) / I[1], dz = (tz - lx * ly * (I[1] - I[0])) / I[2];
  const damp = 1 - 0.12 * h;
  lx = (lx + dx * h) * damp; ly = (ly + dy * h) * damp; lz = (lz + dz * h) * damp;
  const wm = Math.hypot(lx, ly, lz);
  if (wm > 14) { const k = 14 / wm; lx *= k; ly *= k; lz *= k; }
  w[0] = R[0] * lx + R[1] * ly + R[2] * lz; w[1] = R[3] * lx + R[4] * ly + R[5] * lz; w[2] = R[6] * lx + R[7] * ly + R[8] * lz;
  b.d += b.vd * h; b.y += b.vy * h; b.s += b.vs * h;
  const q = b.q, hw = 0.5 * h;
  const qw = q[0], qx = q[1], qy = q[2], qz = q[3];
  q[0] += hw * -(w[0] * qx + w[1] * qy + w[2] * qz);
  q[1] += hw * (w[0] * qw + w[1] * qz - w[2] * qy);
  q[2] += hw * (w[1] * qw + w[2] * qx - w[0] * qz);
  q[3] += hw * (w[2] * qw + w[0] * qy - w[1] * qx);
  derive(b);
  b.support = support; b.air = support < m * G * 0.05;
  if (scr > b.scr) { b.scr = scr; b.scrS = scrZ; b.scrD = scrX; b.scrY = scrY; }
  if (wallHit > b.wallHit) { b.wallHit = wallHit; b.hitY = hitY; b.hitD = hitX; }
}

const _a = new Float64Array(3), _b = new Float64Array(3);
function kEff(b, rx, ry, rz, nx, ny, nz) {
  if (!b) return 0;
  iinv(b, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx, _a);
  const cx = _a[1] * rz - _a[2] * ry, cy = _a[2] * rx - _a[0] * rz, cz = _a[0] * ry - _a[1] * rx;
  return 1 / b.m + cx * nx + cy * ny + cz * nz;
}
function push(b, rx, ry, rz, jx, jy, jz) {
  b.vd += jx / b.m; b.vy += jy / b.m; b.vs += jz / b.m;
  iinv(b, ry * jz - rz * jy, rz * jx - rx * jz, rx * jy - ry * jx, _b);
  b.w[0] += _b[0]; b.w[1] += _b[1]; b.w[2] += _b[2];
}

// Choc entre deux corps au point P (repère route), normale de A vers B. Renvoie la vitesse de rapprochement (0 s'ils s'écartent).
export function resolve(A, B, nx, ny, nz, px, py, pz, e, mu) {
  const rax = px - A.d, ray = py - A.y, raz = pz - A.s, rbx = px - B.d, rby = py - B.y, rbz = pz - B.s;
  const wa = A.w, wb = B.w;
  const rvx = (B.vd + wb[1] * rbz - wb[2] * rby) - (A.vd + wa[1] * raz - wa[2] * ray);
  const rvy = (B.vy + wb[2] * rbx - wb[0] * rbz) - (A.vy + wa[2] * rax - wa[0] * raz);
  const rvz = (B.vs + wb[0] * rby - wb[1] * rbx) - (A.vs + wa[0] * ray - wa[1] * rax);
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn >= 0) return 0;
  const j = -(1 + e) * vn / (kEff(A, rax, ray, raz, nx, ny, nz) + kEff(B, rbx, rby, rbz, nx, ny, nz));
  let jx = j * nx, jy = j * ny, jz = j * nz;
  let tx = rvx - vn * nx, ty = rvy - vn * ny, tz = rvz - vn * nz;
  const tl = Math.hypot(tx, ty, tz);
  if (tl > 1e-4) {
    tx /= tl; ty /= tl; tz /= tl;
    const jt = Math.min(tl / (kEff(A, rax, ray, raz, tx, ty, tz) + kEff(B, rbx, rby, rbz, tx, ty, tz)), mu * j);
    jx -= jt * tx; jy -= jt * ty; jz -= jt * tz;
  }
  push(A, rax, ray, raz, -jx, -jy, -jz);
  push(B, rbx, rby, rbz, jx, jy, jz);
  return -vn;
}

// Choc d'un corps contre un obstacle fixe ou lourd, au point P. masse = Infinity : il ne bouge pas. Renvoie la vitesse de rapprochement.
export function resolveFixe(A, nx, ny, nz, px, py, pz, e, mu, masse) {
  const rax = px - A.d, ray = py - A.y, raz = pz - A.s, wa = A.w;
  const rvx = -(A.vd + wa[1] * raz - wa[2] * ray), rvy = -(A.vy + wa[2] * rax - wa[0] * raz), rvz = -(A.vs + wa[0] * ray - wa[1] * rax);
  const vn = rvx * nx + rvy * ny + rvz * nz;
  if (vn >= 0) return 0;
  const im = masse > 0 && Number.isFinite(masse) ? 1 / masse : 0;
  const j = -(1 + e) * vn / (kEff(A, rax, ray, raz, nx, ny, nz) + im);
  let jx = j * nx, jy = j * ny, jz = j * nz;
  let tx = rvx - vn * nx, ty = rvy - vn * ny, tz = rvz - vn * nz;
  const tl = Math.hypot(tx, ty, tz);
  if (tl > 1e-4) {
    tx /= tl; ty /= tl; tz /= tl;
    const jt = Math.min(tl / (kEff(A, rax, ray, raz, tx, ty, tz) + im), mu * j);
    jx -= jt * tx; jy -= jt * ty; jz -= jt * tz;
  }
  push(A, rax, ray, raz, -jx, -jy, -jz);
  return -vn;
}

// Recouvrement de deux emprises au sol (rectangles orientés). Normale de A vers B, profondeur, point de contact.
export function obb(a, b, out) {
  const dx = b.cs - a.cs, dy = b.cd - a.cd;
  if (dx * dx + dy * dy > 30) return false;
  const ca = Math.cos(a.yaw), sa = Math.sin(a.yaw), cb = Math.cos(b.yaw), sb = Math.sin(b.yaw);
  const aL = a.eL, aW = a.eW, bL = b.eL, bW = b.eW;
  let best = 1e9, nx = 0, ny = 0;
  for (let i = 0; i < 4; i++) {
    const ux = i === 0 ? ca : i === 1 ? -sa : i === 2 ? cb : -sb;
    const uy = i === 0 ? sa : i === 1 ? ca : i === 2 ? sb : cb;
    const ra = aL * Math.abs(ux * ca + uy * sa) + aW * Math.abs(-ux * sa + uy * ca);
    const rb = bL * Math.abs(ux * cb + uy * sb) + bW * Math.abs(-ux * sb + uy * cb);
    const dist = dx * ux + dy * uy;
    const ov = ra + rb - Math.abs(dist);
    if (ov <= 0) return false;
    if (ov < best) { best = ov; const sg = dist < 0 ? -1 : 1; nx = ux * sg; ny = uy * sg; }
  }
  let px = 0, py = 0, n = 0;
  for (let i = 0; i < 4; i++) {
    let x = i & 1 ? bL : -bL, y = i & 2 ? bW : -bW;
    let wx = b.cs + cb * x - sb * y, wy = b.cd + sb * x + cb * y;
    let lx = (wx - a.cs) * ca + (wy - a.cd) * sa, ly = -(wx - a.cs) * sa + (wy - a.cd) * ca;
    if (Math.abs(lx) <= aL + 0.02 && Math.abs(ly) <= aW + 0.02) { px += wx; py += wy; n++; }
    x = i & 1 ? aL : -aL; y = i & 2 ? aW : -aW;
    wx = a.cs + ca * x - sa * y; wy = a.cd + sa * x + ca * y;
    lx = (wx - b.cs) * cb + (wy - b.cd) * sb; ly = -(wx - b.cs) * sb + (wy - b.cd) * cb;
    if (Math.abs(lx) <= bL + 0.02 && Math.abs(ly) <= bW + 0.02) { px += wx; py += wy; n++; }
  }
  if (n === 0) { px = a.cs + dx * 0.5; py = a.cd + dy * 0.5; n = 1; }
  out.nx = nx; out.ny = ny; out.depth = best; out.px = px / n; out.py = py / n;
  return true;
}

// ---------- contact fidèle aux formes ----------
// La forme de collision d'une voiture reprend celle qu'on dessine (sh_car.js) : caisse arrondie, pavillon taillé par ses plans
// (pare-brise, lunette selon la carrosserie, flancs), zones de froissement et enfoncements compris. Deux voitures se touchent
// donc là où on les voit se toucher, et une tôle enfoncée laisse entrer ce qui l'a enfoncée.
export const TYPES = [[0, 0], [1, 0.02], [2, 0.17], [1, 0.10]];      // comme SHAPES dans main.js : carrosserie (0 fastback, 1 berline, 2 break), hauteur en plus
const ZF = 1.10, LF = 1.32, ZR = -1.68, LR = 0.74;                   // zones de froissement, comme dans sh_car.js
const RS = [0.215, 0.62, 1.7], RP = [-0.32, -1.00, -1.98];

// Distance signée à la carrosserie de b, au point (x, y, z) de son repère (origine au sol sous le centre). Négative dedans.
export function carSdf(b, x, y, z) {
  const dm = b.dm;
  let k = 1;
  if (z > ZF && dm.front > 0) { const cf = dm.front * clamp(1 + dm.fBias * x * 0.8, 0.30, 1), kk = LF / (LF - cf); z = ZF + (z - ZF) * kk; k = 1 / kk; }
  else if (z < ZR && dm.rear > 0) { const cr = dm.rear * clamp(1 + dm.rBias * x * 0.8, 0.30, 1), kk = LR / (LR - cr); z = ZR + (z - ZR) * kk; k = 1 / kk; }
  if (y > 0.86 && dm.roof > 0) { const kk = 0.46 / (0.46 - dm.roof); y = 0.86 + (y - 0.86) * kk; if (1 / kk < k) k = 1 / kk; }
  const ax = Math.abs(x), T = TYPES[b.shape & 3], t = T[0], h = T[1];
  const qx = ax - 0.795, qy = Math.abs(y - 0.555) - 0.185, qz = Math.abs(z + 0.01) - 2.28;
  const mx = Math.max(qx, 0), my = Math.max(qy, 0), mz = Math.max(qz, 0);
  let d = Math.sqrt(mx * mx + my * my + mz * mz) + Math.min(Math.max(qx, qy, qz), 0) - 0.16;
  const rs = RS[t];
  const cab = Math.max(y - (1.292 + h - 0.13 * ax * ax), ((y - 0.90) + 0.62 * (z - 1.13)) * 0.85, ((y - 1.30 - h) - rs * (z - RP[t])) / Math.sqrt(1 + rs * rs),
    ((ax - 0.82) + 0.34 * (y - 0.90)) * 0.9468, 0.82 - y, -(z + 2.33));
  if (cab < d) d = cab;
  const D = dm.dents;
  // cuvette à fond plat et bord franc, comme dans sh_car.js
  for (let i = 0; i < D.length; i++) { const e = D[i], ex = x - e.x, ey = y - e.y, ez = z - e.z, u = (ex * ex + ey * ey + ez * ez) / bosseR(e.r); d += bosseW(e.w) * 0.9 * Math.exp(-u * u); }
  return d * k;
}

// Points de la surface d'une voiture (repère local, avant froissement) qu'on teste contre la forme de l'autre.
// BOSSES : ce qu'on voit (et ce qui se touche) d'un enfoncement. Les enfoncements gardent leur profondeur « d'énergie » (ce que la tôle a
// absorbé, voir crush()), mais la forme montrée est plus petite : un flanc frotté enlevait sinon un mètre de carrosserie sur 34 cm de
// profondeur, la moitié de la voiture. Rayon² au plus 0,30 (≈ 0,55 m), profondeur au plus 13 cm.
export const bosseW = (w) => Math.min(w * 0.5, 0.13);
export const bosseR = (r) => Math.min(r, 0.30);

const PTS = [];
for (let t = 0; t < 3; t++) {
  const P = [];
  const ZS = [-2.43, -1.85, -1.25, -0.62, 0, 0.62, 1.25, 1.85, 2.41];
  // flancs, sur trois hauteurs ; dessous de caisse ; bouts
  for (const z of ZS) for (const x of [-0.955, 0.955]) for (const y of [0.24, 0.55, 0.86]) P.push(x, y, z);
  for (const z of ZS) for (const x of [-0.62, 0, 0.62]) P.push(x, 0.215, z);
  for (const z of [-2.44, 2.42]) for (const x of [-0.6, 0, 0.6]) for (const y of [0.24, 0.55, 0.86]) P.push(x, y, z);
  // dessus du capot, et du coffre s'il y en a un (un break porte son pavillon jusqu'au bout)
  for (const z of [1.25, 1.6, 1.95, 2.3]) for (const x of [-0.62, 0, 0.62]) P.push(x, 0.9, z);
  if (t < 2) for (const z of (t === 0 ? [-2.05, -2.32] : [-1.75, -2.05, -2.32])) for (const x of [-0.62, 0, 0.62]) P.push(x, 0.9, z);
  PTS.push(P);
}
// le pavillon dépend de la hauteur : une liste par carrosserie du jeu
const PTS4 = TYPES.map(([t, h]) => {
  const P = PTS[t].slice(), top = 1.275 + h, zr = RP[t], zb = Math.max(zr - (1.30 + h - 0.95) / RS[t], -2.25);
  // pavillon : une grille ; puis la ceinture de caisse, le pare-brise et la lunette
  for (let i = 0; i <= 3; i++) { const z = 0.48 + (zr - 0.48) * i / 3; for (const x of [-0.68, 0, 0.68]) P.push(x, top - (x ? 0.06 : 0), z); }
  for (const x of [-0.80, 0.80]) P.push(x, 0.95, 1.02, x, 0.95, zb, x, 0.95, (1.02 + zb) * 0.5, x * 0.92, 1.12, (0.48 + zr) * 0.5, x * 0.92, 1.12, 0.7, x * 0.92, 1.12, zr + (zb - zr) * 0.5);
  for (const x of [-0.5, 0, 0.5]) P.push(x, 1.08, 0.82, x, 1.08, zr + (zb - zr) * 0.5);
  return new Float64Array(P);
});

const _g3 = new Float64Array(3);
// Points de A à l'intérieur de B : chacun donne un contact (point, normale de A vers B, profondeur). sens = 1 pour A dans B, -1 pour B dans A.
function probe(A, B, sens, out, n, max) {
  const P = PTS4[A.shape & 3], RA = A.R, RB = B.R, dmA = A.dm;
  const ox = A.d - B.d, oy = A.y - B.y, oz = A.s - B.s;
  for (let i = 0; i < P.length; i += 3) {
    let lx = P[i], ly = P[i + 1], lz = P[i + 2];
    // le point suit la tôle froissée
    if (lz > ZF && dmA.front > 0) lz = ZF + (lz - ZF) * (LF - dmA.front * clamp(1 + dmA.fBias * lx * 0.8, 0.30, 1)) / LF;
    else if (lz < ZR && dmA.rear > 0) lz = ZR + (lz - ZR) * (LR - dmA.rear * clamp(1 + dmA.rBias * lx * 0.8, 0.30, 1)) / LR;
    if (ly > 0.86 && dmA.roof > 0) ly = 0.86 + (ly - 0.86) * (0.46 - dmA.roof) / 0.46;
    ly -= HC;
    const wx = RA[0] * lx + RA[1] * ly + RA[2] * lz + ox, wy = RA[3] * lx + RA[4] * ly + RA[5] * lz + oy, wz = RA[6] * lx + RA[7] * ly + RA[8] * lz + oz;
    if (wx * wx + wy * wy + wz * wz > 8.2) continue;
    const bx = RB[0] * wx + RB[3] * wy + RB[6] * wz, by = RB[1] * wx + RB[4] * wy + RB[7] * wz + HC, bz = RB[2] * wx + RB[5] * wy + RB[8] * wz;
    const d = carSdf(B, bx, by, bz);
    if (d >= 0) continue;
    // normale : gradient de la distance, ramené dans le repère de la route
    const e = 0.03, gx = carSdf(B, bx + e, by, bz) - d, gy = carSdf(B, bx, by + e, bz) - d, gz = carSdf(B, bx, by, bz + e) - d;
    let nx = RB[0] * gx + RB[1] * gy + RB[2] * gz, ny = RB[3] * gx + RB[4] * gy + RB[5] * gz, nz = RB[6] * gx + RB[7] * gy + RB[8] * gz;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) continue;
    nx /= nl; ny /= nl; nz /= nl;
    // on garde les plus profonds
    let j = n;
    if (n >= max) { j = 0; for (let q = 1; q < max; q++) if (out[q].depth < out[j].depth) j = q; if (out[j].depth >= -d) continue; } else n++;
    const c = out[j];
    c.px = B.d + wx; c.py = B.y + wy; c.pz = B.s + wz; c.depth = -d;
    c.nx = -nx * sens; c.ny = -ny * sens; c.nz = -nz * sens;
  }
  return n;
}
// Tous les contacts entre deux voitures (au plus max, les plus profonds). Renvoie leur nombre ; out[0] est le plus profond.
export function contacts(A, B, out, max = 6) {
  const dx = A.d - B.d, dy = A.y - B.y, dz = A.s - B.s;
  if (dx * dx + dy * dy + dz * dz > 34) return 0;
  let n = probe(A, B, 1, out, 0, max);
  n = probe(B, A, -1, out, n, max);
  if (n > 1) { let j = 0; for (let q = 1; q < n; q++) if (out[q].depth > out[j].depth) j = q; if (j) { const t = out[0]; out[0] = out[j]; out[j] = t; } }
  return n;
}
// Mesure, pour les essais : de combien la peau d'une voiture se trouve à l'intérieur de l'autre, au pire (en mètres).
// On lance des rayons depuis l'axe de chaque voiture (et depuis ses deux bouts), on cherche sa surface, on lit la distance à l'autre.
// >>> CARAMBOLAGE pas : 1 pour la mesure d'essai (tous les rayons) ; 2 pour le garde-fou du jeu, quatre fois moins de rayons (crash.desserre)
export function overlap(A, B, pas = 1) {
// <<< CARAMBOLAGE
  const dx = A.d - B.d, dy = A.y - B.y, dz = A.s - B.s;
  if (dx * dx + dy * dy + dz * dz > 34) return 0;
  let worst = 0;
  for (let pass = 0; pass < 2; pass++) {
    const X = pass ? B : A, Y = pass ? A : B, RX = X.R, RY = Y.R;
    const dans = (lx, ly, lz) => {
      ly -= HC;
      const wx = RX[0] * lx + RX[1] * ly + RX[2] * lz + X.d - Y.d, wy = RX[3] * lx + RX[4] * ly + RX[5] * lz + X.y - Y.y, wz = RX[6] * lx + RX[7] * ly + RX[8] * lz + X.s - Y.s;
      if (wx * wx + wy * wy + wz * wz > 9) return;
      const d = carSdf(Y, RY[0] * wx + RY[3] * wy + RY[6] * wz, RY[1] * wx + RY[4] * wy + RY[7] * wz + HC, RY[2] * wx + RY[5] * wy + RY[8] * wz);
      if (-d > worst) worst = -d;
    };
    const surf = (ox, oy, oz, ux, uy, uz) => {
      if (carSdf(X, ox, oy, oz) >= 0) return;
      let a = 0, b = 3;
      for (let i = 0; i < 14; i++) { const m = (a + b) * 0.5; if (carSdf(X, ox + ux * m, oy + uy * m, oz + uz * m) < 0) a = m; else b = m; }
      dans(ox + ux * a, oy + uy * a, oz + uz * a);
    };
    // >>> CARAMBOLAGE (pas)
    for (let iz = 0; iz <= 40; iz += pas) { const z = -2.35 + iz * (4.7 / 40); for (let k = 0; k < 20; k += pas) { const an = k / 20 * 6.2832; surf(0, 0.6, z, Math.cos(an), Math.sin(an), 0); } }
    for (const sg of [1, -1]) for (let ix = -4; ix <= 4; ix += pas) for (let iy = 0; iy <= 4; iy += pas) surf(ix * 0.2, 0.3 + iy * 0.18, sg * 1.2, 0, 0, sg);
    // <<< CARAMBOLAGE
  }
  return worst;
}
