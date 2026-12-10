// Crash mode: the camera that cuts to a dedicated angle at the moment of impact.
// Eight shots: low side tracking, low front three-quarter, wheel height, low chase, high wide shot,
// drone circling around, junction corner camera, crane for a wreck off the road.
// Everything is decided in the road's frame (s, d, height): the camera stays above the road, never inside a car.
import { HC } from './crash_phys.js';
// >>> CAMERAS
import { FL, FW, BOXY, BOXH } from './crash_phys.js';
import { CFG, jctDist } from './world.js';
// <<< CAMERAS

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const D_MIN = -4.7, D_MAX = 7.15;        // free corridor at head height: from the parked cars' lane to the kerb on the sea side
const SERRE = 0.68;                        // FRAMING: Lovis finds the crash camera a little far; all shots are tightened by a quarter
const CHARGE = 0.23;                      // maximum share of the screen taken by ray-traced cars (the player's, a mesh, doesn't count) — CAMERAS: 0.25 → 0.23, pile-ups put more wrecks in view
const MARGE = 1.7;                        // minimum distance to any car body
const HAUTS = { haut: 1, drone: 1, carrefour: 1, grue: 1 };
// >>> CAMERAS
const FUMEE_MAX = 0.55;                   // smoke tolerated between the camera and its subject: beyond it we don't cut there, and we don't stay there
// order of preference of shots by impact; HEROS: the angles kept for the biggest impact of the sequence (low, close, the metal comes at the lens)
const ORDRE = { arriere: ['cote', 'poursuite', 'avant', 'drone', 'roue', 'haut'], file: ['cote', 'drone', 'poursuite', 'avant', 'haut', 'roue'],
  frontal: ['cote', 'roue', 'drone', 'avant', 'haut', 'poursuite'], cote: ['avant', 'poursuite', 'drone', 'cote', 'haut', 'roue'],
  carrefour: ['carrefour', 'drone', 'cote', 'haut', 'avant', 'roue'], garee: ['roue', 'cote', 'poursuite', 'drone', 'haut', 'avant'],
  fixe: ['roue', 'cote', 'drone', 'poursuite', 'haut', 'avant'], suite: ['drone', 'cote', 'haut', 'avant', 'poursuite', 'roue'],
  arrivee: ['cote', 'avant', 'poursuite', 'roue', 'drone', 'haut'], relance: ['avant', 'cote', 'poursuite', 'drone', 'roue', 'haut'] };
const HEROS = { arriere: ['avant', 'cote', 'roue'], file: ['avant', 'cote', 'roue'], frontal: ['cote', 'avant', 'roue'], cote: ['avant', 'cote', 'roue'],
  carrefour: ['avant', 'carrefour', 'cote'], garee: ['cote', 'roue', 'avant'], fixe: ['cote', 'roue', 'avant'], suite: ['cote', 'avant', 'roue'] };
const BAS = { avant: 1, cote: 1, roue: 1 };
// <<< CAMERAS

// Distance from a point to a car's rectangle (negative inside), and the direction to move away.
function carDistance(ps, pd, c, out) {
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const dx = ps - c.cs, dy = pd - c.cd;
  const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
  const qx = Math.abs(lx) - c.eL, qy = Math.abs(ly) - c.eW;
  let dist, nx, ny;
  if (qx > 0 || qy > 0) {
    const ex = Math.max(qx, 0), ey = Math.max(qy, 0);
    dist = Math.hypot(ex, ey);
    nx = ex * Math.sign(lx) / (dist || 1); ny = ey * Math.sign(ly) / (dist || 1);
  } else if (qx > qy) { dist = qx; nx = Math.sign(lx) || 1; ny = 0; }
  else { dist = qy; nx = 0; ny = Math.sign(ly) || 1; }
  out.nx = nx * cs - ny * sn; out.ny = nx * sn + ny * cs;
  return dist;
}
// Does the camera → subject segment cross a car's rectangle?
function segCar(as, ad, bs, bd, c) {
  const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
  const ax = (as - c.cs) * cs + (ad - c.cd) * sn, ay = -(as - c.cs) * sn + (ad - c.cd) * cs;
  const bx = (bs - c.cs) * cs + (bd - c.cd) * sn, by = -(bs - c.cs) * sn + (bd - c.cd) * cs;
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay, eL = c.eL + 0.1, eW = c.eW + 0.1;
  for (let k = 0; k < 2; k++) {
    const o = k ? ay : ax, d = k ? dy : dx, e = k ? eW : eL;
    if (Math.abs(d) < 1e-6) { if (Math.abs(o) > e) return false; continue; }
    let u = (-e - o) / d, v = (e - o) / d;
    if (u > v) { const w = u; u = v; v = w; }
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    if (t0 > t1) return false;
  }
  return true;
}

export class CrashCam {
  constructor(crash) {
    this.c = crash;
    this.on = false; this.type = ''; this.t = 0; this.since = 9; this.cuts = 0; this.last = ''; this.last2 = '';
    this.ps = 0; this.pd = 0; this.py = 1; this.fs = 0; this.fd = 0; this.fy = 0.6;
    this.offS = 0; this.offD = 0; this.tau = 0.4; this.frameH = 4; this.tan = 0.2; this.dir = 1; this.fixe = false; this.ang = 0; this.vAng = 0;
    this.A = null; this.B = null; this.jolt = 0; this.ph = 0; this.lift = 0; this.blockT = 0; this.engineLoad = 0;
    this.seen = {};                          // how many times each shot was used (for tests)
    this._n = {}; this._cars = [];
    // >>> CAMERAS
    this.zoom = 1; this.zK = 1; this.py1 = 1; this.tauY = 1; this.offS1 = 0; this.tauO = 1; this.fitK = 1;      // the current shot's own movement
    this.panT = 0; this.follows = null; this.smokeT = 0; this.orbV = 0; this.nPieces2 = 0; this.heroVu = false; this.sevMax = 0; this.frontT = 0;
    this._bx = [{}, {}, {}]; this._la = { s: 0, d: 0, y: 0, v: 0 }; this._lb = { s: 0, d: 0, y: 0, v: 0 };
    // <<< CAMERAS
  }

  // All nearby car bodies: wrecks, player, intact traffic, crossing cars, parked cars.
  cars(s) {
    const c = this.c, w = c.world, L = this._cars;
    L.length = 0; c.kinN = 0;
    L.push(c.pb);
    for (const b of c.bodies) if (Math.abs(b.s - s) < 60) L.push(b);
    for (const t of w.traffic) if (!t.body && Math.abs(t.s - s) < 60) L.push(c.kinOf(t));
    for (const t of w.cross) if (!t.body && Math.abs(t.s - s) < 40 && Math.abs(t.d) < 30) { const K = c.kin(c.kinN++); K.cs = K.s = t.s; K.cd = K.d = t.d; K.yaw = t.yaw; K.vs = 0; K.vd = t.cur * t.dir; L.push(K); }
    for (const k of c.parked()) if (Math.abs(k.s - s) < 30) L.push(c.kinOfParked(k));
    return L;
  }

  // Share of the screen covered by ray-traced cars: that is what makes a frame's cost.
  // Beyond a threshold we widen the frame, which keeps the frame rate whatever the number of wrecks.
  // >>> CAMERAS the same measure also serves for a viewpoint being considered (o, aiming at fs0, fd0) before cutting to it
  load(tan, cars, o, fs0, fd0) {
    const cv = this.c.gl.canvas, asp = cv.width / cv.height, pb = this.c.pb;
    const ps = o ? o.ps : this.ps, pd = o ? o.pd : this.pd, py = o ? o.py : this.py;
    const ax = (o ? fs0 : this.fs) - ps, ay = (o ? fd0 : this.fd) - pd, al = Math.hypot(ax, ay) || 1;
    let L = 0, L2 = 0;
    for (const b of cars) {
      if (b === pb) continue;
      const bx = b.cs - ps, by = b.cd - pd, dot = (bx * ax + by * ay) / al;
      if (!(dot < 1 || Math.abs(bx * ay - by * ax) / al > dot * tan * asp * 1.25 + 2.5)) {
        const d = Math.max(2.5, Math.hypot(bx, by, b.cy - py));
        L += Math.min(0.55, 6.4 / (4 * d * d * tan * tan * asp));
      }
      // for a viewpoint being considered: where the moving cars will be in half a second (the one passing in front of the lens would fill the picture)
      if (!o) continue;
      const qx = bx + (b.vs || 0) * 0.55, qy = by + (b.vd || 0) * 0.55, dq = (qx * ax + qy * ay) / al;
      if (dq < 1 || Math.abs(qx * ay - qy * ax) / al > dq * tan * asp * 1.25 + 2.5) continue;
      const d2 = Math.max(2.5, Math.hypot(qx, qy, b.cy - py));
      L2 += Math.min(0.55, 6.4 / (4 * d2 * d2 * tan * tan * asp));
    }
    return Math.max(L, L2);
  }
  // <<< CAMERAS

  // >>> CAMERAS
  // Smoke between a viewpoint and its subject: sum of the puffs the line of sight crosses before reaching the subject, weighted by their
  // opacity in the picture and the space they take there. Smoke left around the subject, low to the ground, doesn't count: it doesn't hide it.
  // A big dense puff is worth about 0.17; four stacked ones veil half the subject.
  smoking(ps, pd, py, fs, fd, fy) {
    const c = this.c, P = c.P;
    if (!c.nSmoke) return 0;
    const a = c.toWorld(ps, pd, c._b), ax = a.x, az = a.z, b = c.toWorld(fs, fd, c._w);
    const dx = b.x - ax, dy = fy - py, dz = b.z - az, L = Math.hypot(dx, dy, dz) || 1, ux = dx / L, uy = dy / L, uz = dz / L;
    let S = 0;
    for (let i = 0; i < P.n; i++) {
      if (P.kind[i] !== 3) continue;
      const x = P.x[i] - ax, y = P.y[i] - py, z = P.z[i] - az, t = x * ux + y * uy + z * uz;
      if (t < 1.0 || t > L - 0.8) continue;
      const r = P.size[i], q = Math.hypot(x - ux * t, y - uy * t, z - uz * t);
      if (q > r * 0.7 + 0.06 * t) continue;
      S += P.a[i] * 0.66 * Math.min(1, P.life[i] / P.max[i] * 2.2) * Math.min(1, t / 7.5) * Math.min(1, r / (0.2 * t));
    }
    return S;
  }
  // Where a car is, wrecked or still intact in traffic (road frame), and how fast it is going.
  worldPointOf(X, o) {
    const b = X.body || X;
    o.s = b.s; o.d = b.d;
    if (b.q) { o.y = b.y; o.v = Math.hypot(b.vs, b.vd); } else { o.y = HC; o.v = b.cur || 0; }
    return o;
  }
  // Does this car still exist?
  alive(X) {
    const c = this.c, w = c.world, b = X.body || X;
    if (b.q) return b === c.pb || c.bodies.indexOf(b) >= 0;
    return w.traffic.indexOf(X) >= 0 || w.cross.indexOf(X) >= 0;
  }
  // A car's bounding box, aligned with its heading.
  boite(X, o) {
    const b = X.body || X;
    if (b.q) { o.cs = b.cs; o.cd = b.cd; o.cy = b.cy; o.eL = b.eL; o.eW = b.eW; o.eY = b.eY; o.yaw = b.yaw; }
    else { o.cs = b.s; o.cd = b.d; o.cy = BOXY; o.eL = FL; o.eW = FW; o.eY = BOXH; o.yaw = b.cross ? b.yaw : (b.dir > 0 ? 0 : Math.PI); }
    return o;
  }
  // Aperture (tangent of the vertical half angle) needed to fit the first n boxes of _bx whole in the picture, seen from here.
  opening(n) {
    const cv = this.c.gl.canvas, asp = cv.width / cv.height;
    let fx = this.fs - this.ps, fy = this.fd - this.pd, fz = this.fy - this.py;
    const l = Math.hypot(fx, fy, fz) || 1; fx /= l; fy /= l; fz /= l;
    const h = Math.hypot(fx, fy) || 1e-3, rx = -fy / h, ry = fx / h, ux = -fx * fz / h, uy = -fy * fz / h, uz = h;
    let need = 0;
    for (let i = 0; i < n; i++) {
      const b = this._bx[i], cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
      for (let k = 0; k < 8; k++) {
        const lx = (k & 1 ? b.eL : -b.eL), ly = (k & 2 ? b.eW : -b.eW);
        const vx = b.cs + lx * cs - ly * sn - this.ps, vy = b.cd + lx * sn + ly * cs - this.pd, vz = Math.max(0.05, b.cy + (k & 4 ? b.eY : -b.eY)) - this.py;
        const z = Math.max(1.2, vx * fx + vy * fy + vz * fz);
        need = Math.max(need, Math.abs(vx * rx + vy * ry) / (z * asp), Math.abs(vx * ux + vy * uy + vz * uz) / z);
      }
    }
    return asp < 1.2 ? need / 1.5 : need;      // phone held upright: the requested aperture is multiplied by 1.5 there (see fovK)
  }
  // Does a palm trunk (the promenade's two rows, sea side) pass in front of the subject?
  frond(ps, pd, fs, fd) {
    if (fd < 8.6 && pd < 8.6) return false;
    const w = this.c.world;
    for (let row = 0; row < 2; row++) {
      const cf = row === 0 ? CFG.palmA : CFG.palmB;
      if ((cf.d - pd) * (cf.d - fd) >= 0) continue;                       // this row is not between the camera and the subject
      const t = (cf.d - pd) / (fd - pd), sx = ps + (fs - ps) * t, k0 = Math.round(sx / cf.sp);
      for (let k = k0 - 1; k <= k0 + 1; k++) { const p = w.palm(row, k); if (Math.abs(p.s - sx) < 0.9 + 1.5 * (1 - t) && jctDist(p.s) >= 12) return true; }
    }
    return false;
  }
  // Near a traffic light gantry (within marge metres, along the road): cranes don't go up there.
  nearGantry(s, margin) { return Math.abs(Math.abs(s - Math.round(s / 480) * 480) - 8.6) < margin; }
  // <<< CAMERAS

  // Does a traffic light gantry (every 480 m, arm 6 m high over two lanes) pass between the camera and the subject?
  potence(ps, pd, py, fs, fd, fy) {
    const c0 = Math.round(fs / 480) * 480;
    for (const side of [1, -1]) {
      const sa = c0 - 8.6 * side;
      if (Math.abs(ps - sa) < 0.9 && py > 4.4 && py < 7.2 && pd * side > 0.6) return true;      // the camera inside the arm itself
      if ((ps - sa) * (fs - sa) >= 0) continue;
      const t = (sa - ps) / (fs - ps), dt = pd + (fd - pd) * t, yt = py + (fy - py) * t;
      if (dt * side > 0.7 && dt * side < 9.0 && yt > 4.5 && yt < 7.0) return true;
    }
    return false;
  }

  freePlay(ps, pd, py, fs, fd, cars) {
    if (py < 3 ? (pd < D_MIN || pd > D_MAX) : (pd < -5.2 || pd > 6.9)) return false;
    if (py > 2.5 && this.potence(ps, pd, py, fs, fd, 0.8)) return false;
    if (this.frond(ps, pd, fs, fd)) return false;      // CAMERAS
    for (const b of cars) {
      if (py > 2.6 + (b.y - HC)) continue;
      if (carDistance(ps, pd, b, this._n) < MARGE + 0.5) return false;
      // where this car will be in a third of a second
      const vs = b.vs || 0, vd = b.vd || 0;
      if (vs || vd) { const d = carDistance(ps - vs * 0.35, pd - vd * 0.35, b, this._n); if (d < MARGE) return false; }
      if (!this.suj(b) && py < 1.6 && segCar(ps, pd, fs, fd, b)) return false;      // CAMERAS: suj()
      // a car arriving in the camera's corridor would end up blocking the frame
      if (py < 2 && Math.abs(vs) > 2 && Math.abs(b.cd - pd) < 2.3) { const g = (ps - b.cs) * Math.sign(vs); if (g > 0 && g < 50) return false; }
    }
    return true;
  }
  // >>> CAMERAS
  // Is this car body one of the shot's two subjects? The subject may be a still intact car: its copy in the list of
  // car bodies is not the same object, we recognise it by its position.
  suj(b) {
    const A = this.A, B = this.B;
    if (b === A || b === B) return true;
    if (A && !A.q && b.s === A.s && b.d === A.d) return true;
    return !!(B && !B.q && b.s === B.s && b.d === B.d);
  }
  // <<< CAMERAS
  // Is the frame blocked by a car that isn't the subject?
  mouth(cars) {
    if (this.py > 2.5) return false;
    const ax = this.fs - this.ps, ay = this.fd - this.pd, al = Math.hypot(ax, ay) || 1;
    const pb = this.c.pb;
    for (const b of cars) {
      if (this.suj(b) || b === pb) continue;      // CAMERAS: suj()
      if (segCar(this.ps, this.pd, this.fs, this.fd, b)) return true;
      const bx = b.cs - this.ps, by = b.cd - this.pd, dot = (bx * ax + by * ay) / al;
      if (dot > 0 && dot < 6.5 && Math.abs(bx * ay - by * ax) / al < dot * this.tan * 1.78 + 2.4) return true;
    }
    return false;
  }

  placeAt(type, side, s0, d0, dir, sev) {
    const o = { type, ps: 0, pd: 0, py: 0, offS: 0, offD: 0, tau: 0.4, frameH: 4, fixe: false, ang: 0, vAng: 0 };
    if (type === 'cote') {
      o.pd = side > 0 ? Math.min(D_MAX - 0.15, d0 + 7.5) : Math.max(D_MIN + 0.1, d0 - 7.5);
      if (Math.abs(o.pd - d0) < 4.2) return null;
      o.offS = dir * 1.6; o.py = 0.55; o.tau = 0.32; o.frameH = 3.6;
    } else if (type === 'avant') {
      o.pd = clamp(d0 + side * 4.6, D_MIN + 0.1, D_MAX - 0.15);
      if (Math.abs(o.pd - d0) < 2.6) return null;
      o.offS = dir * clamp(10 + sev * 0.12, 10, 15); o.py = 0.42; o.tau = 0.95; o.frameH = 4.2;
    } else if (type === 'poursuite') {
      // behind, low, a little offset: you see the impact over the trunk
      o.pd = clamp(d0 + side * 2.2, D_MIN + 0.1, D_MAX - 0.15);
      o.offS = -dir * 9.5; o.py = 0.75; o.tau = 0.40; o.frameH = 4.0;
    } else if (type === 'haut') {
      o.pd = clamp(d0 * 0.4 + side * 1.6, -3.0, 3.6);
      o.offS = -dir * 9.5; o.py = 7.4; o.tau = 1.1; o.frameH = 11.5;
    } else if (type === 'drone') {
      // it slowly circles the impact, at mid height
      o.ang = Math.atan2(side * 0.8, -dir) + (this.c.rnd() - 0.5) * 0.8; o.vAng = (this.c.rnd() < 0.5 ? 1 : -1) * (0.16 + this.c.rnd() * 0.10);
      o.offS = Math.cos(o.ang) * 11.5; o.offD = Math.sin(o.ang) * 6.0;
      o.pd = clamp(d0 * 0.5 + o.offD, -5.0, 6.6); o.py = 4.6 + this.c.rnd() * 1.4; o.tau = 0.6; o.frameH = 7.6;
    } else if (type === 'carrefour') {
      // corner camera: high at the junction's corner, fixed, it pans onto the impact
      // on the side without a gantry
      o.pd = dir * 6.5; o.offS = dir * (10.5 + this.c.rnd() * 3); o.py = 4.4 + this.c.rnd() * 0.8; o.fixe = true; o.frameH = 8.2;
    } else if (type === 'grue') {
      // wreck off the road: we follow it from the edge of the road, high up, with a long lens
      o.pd = d0 > 0 ? 6.7 : -5.0; o.offS = -dir * 7.5 * side; o.py = 5.6; o.tau = 0.8; o.frameH = 7.0;      // CAMERAS: behind or in front, depending on the side asked
    } else {
      o.pd = clamp(d0 + side * 4.4, D_MIN + 0.1, D_MAX - 0.15);
      if (Math.abs(o.pd - d0) < 3.4) return null;
      o.offS = dir * 3.0; o.py = 0.36; o.tau = 0.28; o.frameH = 3.0;
    }
    o.ps = s0 + o.offS;
    // >>> CAMERAS each shot moves: arrival height py1 (crane going up or down), slow push-in (zK: share of the frame left at the end of the shot),
    // tracking slide (offS → offS1); fitK: share of the subject kept in the picture (1 = the whole cars)
    o.py1 = o.py; o.tauY = 1.8; o.zK = 0.88; o.offS1 = o.offS; o.tauO = 2.2; o.fitK = 1;
    if (type === 'cote') { o.py1 = 1.0; o.offS = dir * 4.4; o.offS1 = -dir * 1.2; o.tauO = 2.4; o.zK = 0.92; }      // the subject catches up with the camera then passes it: the scenery scrolls behind it
    else if (type === 'avant') { o.py1 = 0.7; o.zK = 0.93; }
    else if (type === 'poursuite') { o.py1 = 1.9; o.tauY = 2.4; o.zK = 0.92; }                                       // it rises gently behind the impact
    else if (type === 'haut') { o.py = 3.4; o.py1 = 8.2; o.tauY = 1.4; o.zK = 0.86; o.offS1 = o.offS * 0.35; o.tauO = 4.5; }      // crane rising, then the arm moves slowly over the subject
    else if (type === 'drone') { o.py1 = Math.max(3.3, o.py - 1.9); o.tauY = 2.6; o.zK = 0.86; }        // it comes down while circling
    else if (type === 'carrefour') { o.py1 = 2.3; o.tauY = 2.4; o.zK = 0.78; }                          // the corner camera comes down towards the metal
    else if (type === 'grue') { o.py = 2.4; o.py1 = 6.2; o.tauY = 1.6; o.offS1 = o.offS * 0.3; o.tauO = 3.2; }      // it rises while sliding along the edge of the road
    else if (type === 'roue') { o.py1 = 0.52; o.zK = 0.97; o.fitK = 0.72; }      // already very close: the player's car, a mesh, is expensive full frame
    o.ps = s0 + o.offS;
    if (o.py1 > 4.0 && this.nearGantry(o.ps, 16)) o.py1 = Math.min(o.py1, 4.0);
    // <<< CAMERAS
    return o;
  }

  take(o, info) {
    Object.assign(this, o);
    this.gel = false;
    this.on = true; this.t = 0; this.since = 0; this.cuts++; this.last2 = this.last; this.last = o.type; this.lift = 0; this.blockT = 0;
    this.seen[o.type] = (this.seen[o.type] || 0) + 1;
    if (info) {
      this.dir = info.dir;
      this.fs = info.s; this.fd = info.d; this.fy = clamp(info.y, 0.35, 1.4);
      this.jolt = clamp(info.sev * 0.0012, 0.006, 0.03);
      this.ph = this.c.rnd() * 20;
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    this.tan = clamp(this.frameH * SERRE / (2 * dist), 0.05, 0.42);
    // >>> CAMERAS the starting frame holds the whole subject; the shot's own movement restarts from zero
    this.zoom = 1; this.panT = 0; this.smokeT = 0; this.orbV = 0; this.longT = 0;
    if (o.py1 === undefined) { this.py1 = this.py; this.zK = 1; this.offS1 = this.offS; this.fitK = 1; this.tauY = 1.8; this.tauO = 2.2; }
    if (o.type !== 'gros' && o.type !== 'piece') { const n = this.subjects(); if (n) this.tan = Math.max(this.tan, Math.min(0.5, this.opening(n) * 1.1 * this.fitK)); }
    // <<< CAMERAS
    const L0 = this.load(this.tan, this._cars);
    if (L0 > CHARGE) this.tan = Math.min(0.5, this.tan * Math.sqrt(L0 / CHARGE));
  }
  // >>> CAMERAS
  // The cars held in the frame: fills _bx, returns their number. The two cars of an impact while they stay close;
  // otherwise ours and the one it hit.
  subjects() {
    const c = this.c, pb = c.pb, bx = this._bx, T = this.indicator;
    if (this.follows && this.follows.on) return 0;
    if (T) {
      if (!this.alive(T.A)) return 0;
      this.boite(T.A, bx[0]);
      if (!T.B || T.B === T.A || !this.alive(T.B)) return 1;
      // two cars that have separated: we only keep the one the camera aims at (T.k, see update); before the impact of a shot taken
      // early, it is the wreck about to be hit, and the other car enters the frame as it arrives
      if (Math.hypot(bx[0].cs - (T.B.body || T.B).s, bx[0].cd - (T.B.body || T.B).d) > (T.avant && !T.choc ? 11 : 7)) { if (T.k > 0.5) this.boite(T.B, bx[0]); return 1; }
      this.boite(T.B, bx[1]);
      return 2;
    }
    this.boite(pb, bx[0]);
    const B = this.B && this.B !== pb && c.bodies.indexOf(this.B) >= 0 ? this.B : null, A = this.A && this.A !== pb && c.bodies.indexOf(this.A) >= 0 ? this.A : null, O = B || A;
    if (O && Math.hypot(O.s - pb.s, O.d - pb.d) < 8) { this.boite(O, bx[1]); return 2; }
    return 1;
  }
  // <<< CAMERAS

  // Hard cut to an angle chosen by impact. Returns false if no safe angle exists (we then keep the driving camera).
  cut(info) {
    const c = this.c;
    // >>> CAMERAS choosing the shot: see choisir(); an impact between two other cars is sometimes taken with a whip pan, without a cut
    const pb = c.pb, was = this.on;
    if (!was) { this.sevMax = 0; this.heroVu = false; this.nPieces2 = 0; }
    // OTHERS (Lovis's request): when the impact happens between two other cars, far from ours, the camera follows them, for a few seconds
    const others = (info.kind === 'suite' || info.kind === 'arrivee') && info.A && info.B && (info.A.body || info.A) !== pb && (info.B.body || info.B) !== pb
      && this.alive(info.A) && this.alive(info.B) && Math.hypot(info.s - pb.s, info.d - pb.d) > 6.5;
    const T = others ? { A: info.A, B: info.B, t: 0, dur: info.kind === 'arrivee' ? 3.2 : 2.6, avant: info.kind === 'arrivee' } : null;
    if (T && was && info.kind === 'suite' && this.panTo(info, T)) return true;
    // the biggest impact of the sequence gets the best angle; a modest first impact keeps it in reserve
    const gros = info.hero || (info.sev >= 13 && info.sev > this.sevMax * 1.15 && info.kind !== 'arrivee');
    let order = ORDRE[info.kind] || ['cote', 'avant', 'drone', 'haut', 'roue'];
    if (gros && !this.heroVu && HEROS[info.kind]) order = HEROS[info.kind].concat(order.filter(t => HEROS[info.kind].indexOf(t) < 0));
    const cars = this.cars(info.s);
    const A0 = this.A, B0 = this.B;
    this.A = info.A ? (info.A.body || info.A) : null; this.B = info.B ? (info.B.body || info.B) : null;
    const pick = this.choose(info, order, cars, gros ? 0.5 : 1.3, !gros && !this.heroVu && info.sev < 13 && !T);
    if (!pick) { this.A = A0; this.B = B0; return false; }
    this.sevMax = Math.max(this.sevMax, info.sev || 0);
    if (gros && BAS[pick.type]) this.heroVu = true;
    this.indicator = T;
    if (this.follows && (this.follows.on || c.tReal - this.follows.t0 > 0.1)) this.follows = null;      // a part that just left, in this very impact, is still to be followed
    this.take(pick, info);
    if (T) c.stats.indicators = (c.stats.indicators || 0) + 1;
    return true;
    // <<< CAMERAS
  }
  // >>> CAMERAS
  // The best safe shot for this subject. Each possible angle is scored: rank in the order of preference, smoke between the camera and the subject,
  // shot already seen, two cars one behind the other (in profile you see both), and a share of chance. reserve: keeps the low angles
  // for a bigger impact. Returns null if no angle is safe.
  choose(info, order, cars, hasard, reserveOf) {
    const c = this.c, side0 = info.side || (c.rnd() < 0.5 ? 1 : -1);
    let best = null, bs = 1e9, ax = 0, ay = 0, cj = 0;
    if (info.A && info.B) {
      const la = this.worldPointOf(info.A, this._la), lb = this.worldPointOf(info.B, this._lb), l = Math.hypot(lb.s - la.s, lb.d - la.d);
      if (l > 1.5) { ax = (lb.s - la.s) / l; ay = (lb.d - la.d) / l; }
    }
    // a subject off the road is only filmed from high up, from the edge of the road
    if (Math.abs(info.d) > 9.5) order = ['grue', 'drone'];
    // at a junction, the corner camera (which comes down towards the metal) is one of the possible shots, right after the first choice
    else if (order.indexOf('carrefour') < 0 && jctDist(info.s) < 22) order = [order[0], 'carrefour'].concat(order.slice(1));
    this._fum = 0;
    for (let i = 0; i < order.length; i++) {
      const type = order[i];
      for (const side of [side0, -side0]) {
        const o = this.placeAt(type, side, info.s, info.d, info.dir, info.sev);
        if (!o || !this.freePlay(o.ps, o.pd, o.py, info.s, info.d, cars)) continue;
        // too many ray-traced car bodies in view for this frame: the shot wouldn't fit the budget, we don't go there
        const dist = Math.hypot(o.ps - info.s, o.pd - info.d, o.py - 0.7), tan0 = clamp(o.frameH * SERRE / (2 * dist), 0.05, 0.42), L0 = this.load(tan0, cars, o, info.s, info.d);
        if (L0 > CHARGE && tan0 * Math.sqrt(L0 / CHARGE) > 0.47) continue;
        const puff = this.smoking(o.ps, o.pd, Math.max(o.py, o.py1 * 0.6), info.s, info.d, 0.7);
        // against the light in the low sun, a camera at ground level gives its finest pictures
        if (o.py < 2.5) { const a = c.toWorld(o.ps, o.pd, c._b), vs = info.s - o.ps, vd = info.d - o.pd, vl = Math.hypot(vs, vd) || 1, sun = c.world.sun;
          cj = ((Math.sin(a.th) * vs + Math.cos(a.th) * vd) * sun[0] + (Math.cos(a.th) * vs - Math.sin(a.th) * vd) * sun[2]) / vl; } else cj = 0;
        let sc = i - 0.9 * Math.max(0, cj) + puff * 4.5 + (puff > FUMEE_MAX ? 6 : 0) + (type === this.last ? 5 : type === this.last2 ? 1.6 : 0) + c.rnd() * hasard + (side === side0 ? 0 : 0.35);
        if (reserveOf && BAS[type]) sc += 2.2;
        if (o.py < 2.5 && (ax || ay)) { const vx = info.s - o.ps, vy = info.d - o.pd, cs = (vx * ax + vy * ay) / (Math.hypot(vx, vy) || 1); sc += 3.2 * cs * cs; }
        // a low camera right against one of the two cars: it would spill out of the frame
        if (o.py < 2.5) { let g = 9; for (const b of cars) if (this.suj(b) || b === c.pb) g = Math.min(g, carDistance(o.ps, o.pd, b, this._n)); if (g < 2.6) continue; if (g < 4) sc += (4 - g) * 1.5; }
        if (sc < bs) { bs = sc; best = o; this._fum = puff; }
      }
    }
    return best;
  }
  // Whip pan: the camera stays where it is and lunges at another impact. Possible if it sees it well from where it is.
  panTo(info, T) {
    const c = this.c;
    if (this.gel || this.follows || this.lift || this.since < 0.7 || this.panT > 0 || c.rnd() < 0.4) return false;
    const dx = info.s - this.ps, dy = info.d - this.pd, dist = Math.hypot(dx, dy, this.py - 0.7);
    if (dist < 6 || dist > 26) return false;
    // a real change of direction, otherwise it is only a reframe
    const fx = this.fs - this.ps, fy = this.fd - this.pd, cs = (dx * fx + dy * fy) / ((Math.hypot(dx, dy) || 1) * (Math.hypot(fx, fy) || 1));
    if (cs > 0.96 || cs < -0.6) return false;
    const cars = this.cars(this.ps), A = T.A.body || T.A, B = T.B.body || T.B;
    if (this.py < 2.5) for (const b of cars) if (b !== A && b !== B && b.s !== A.s && b.s !== B.s && segCar(this.ps, this.pd, info.s, info.d, b)) return false;
    if (this.py > 2.5 && this.potence(this.ps, this.pd, this.py, info.s, info.d, 0.8)) return false;
    if (this.smoking(this.ps, this.pd, this.py, info.s, info.d, 0.7) > FUMEE_MAX) return false;
    // a car body in the foreground in that direction: the frame would have to widen to keep the cost, better to cut
    if (this.load(clamp(5 / dist, 0.08, 0.3), cars, this, info.s, info.d) > CHARGE * 0.8) return false;
    this.indicator = T; this.A = A; this.B = B;
    this.panT = 0.30; this.fixe = true; this.vAng = 0; this.offS = 0; this.offS1 = 0; this.py1 = this.py; this.since = 0; this.longT = 0;
    this.frameH = this.py > 2.5 ? 7.4 : 4.2; this.zoom = 1; this.zK = 0.8; this.fitK = 1; this.pano = true;
    c.stats.indicators = (c.stats.indicators || 0) + 1; c.stats.panes = (c.stats.panes || 0) + 1;
    return true;
  }
  // A part has just left a car: we'll follow it for a moment (a rolling wheel, a gliding hood), once or twice per crash.
  pieceSeen(kind, s, d, y) {
    const c = this.c;
    // the part leaves at the moment of impact, so just before the cut: we'll pick it up a second later, once the new shot has lived
    if ((this.follows && c.tReal - this.follows.t0 < 4) || this.gel || this.lift || (this.on && this.nPieces2 >= 2) || !(kind === 1 || kind === 2 || kind === 5)) return;
    if (this.on && this.indicator && this.indicator.avant && !this.indicator.choc) return;
    if (Math.abs(d) > 7 || Math.abs(s - c.pb.s) > 30 || c.rnd() > (kind === 1 ? 0.7 : 0.45)) return;
    this.follows = { kind, s, d, y, t: -1.05, t0: c.tReal, dur: 1.15 + c.rnd() * 0.45, on: false, vs: 0, vd: 0 };
  }
  // The followed part, found from frame to frame by its position (indices change when other parts disappear). Returns its index, or -1.
  findPiece(S) {
    const D = this.c.D;
    let best = -1, bd = 2.6;
    for (let i = 0; i < D.n; i++) {
      if (D.kind[i] !== S.kind) continue;
      const g = Math.hypot(D.s[i] - S.s, D.d[i] - S.d, D.y[i] - S.y);
      if (g < bd) { bd = g; best = i; }
    }
    if (best >= 0) { S.s = D.s[best]; S.d = D.d[best]; S.y = D.y[best]; S.vd = D.v[best * 3]; S.vs = D.v[best * 3 + 2]; S.restTime = D.rest[best] === 1; }
    return best;
  }
  // Start of the shot on the part: with a whip pan if we can see it from here, otherwise with a cut to a ground-level camera, in front of it.
  pieceStart() {
    const c = this.c, S = this.follows, cars = this.cars(S.s), v = Math.hypot(S.vs, S.vd);
    if (v < 3.5 || Math.abs(S.d) > 7.2) return false;
    const dist = Math.hypot(S.s - this.ps, S.d - this.pd, S.y - this.py);
    let viewOf = dist > 3.5 && dist < 17 && !(this.py > 2.5 && this.potence(this.ps, this.pd, this.py, S.s, S.d, S.y)) && this.smoking(this.ps, this.pd, this.py, S.s, S.d, S.y) < FUMEE_MAX;
    if (viewOf && this.py < 2.5) for (const b of cars) if (segCar(this.ps, this.pd, S.s, S.d, b)) { viewOf = false; break; }
    if (viewOf && this.load(clamp(1.1 / dist, 0.06, 0.3), cars, this, S.s, S.d) > CHARGE * 0.8) viewOf = false;
    if (viewOf && c.rnd() < 0.6) {
      this.panT = 0.24; this.fixe = true; this.vAng = 0; this.py1 = this.py; this.pano = true;
      c.stats.panes = (c.stats.panes || 0) + 1;
    } else {
      // in front of the part, a little to the side, at ground level: it comes at the lens
      const ux = S.vs / v, uy = S.vd / v;
      let o = null;
      for (const side of [1, -1]) for (const av of [6.5, 4.5, 9]) {
        const ps = S.s + ux * av - uy * side * 2.4, pd = S.d + uy * av + ux * side * 2.4;
        if (pd < D_MIN + 0.1 || pd > D_MAX - 0.15 || o) continue;
        let ok = this.smoking(ps, pd, 0.4, S.s, S.d, S.y) < FUMEE_MAX;
        for (const b of cars) { if (!ok) break; if (carDistance(ps, pd, b, this._n) < MARGE + 0.6 || segCar(ps, pd, S.s, S.d, b)) ok = false; else if ((b.vs || b.vd) && carDistance(ps - (b.vs || 0) * 0.5, pd - (b.vd || 0) * 0.5, b, this._n) < MARGE + 0.3) ok = false; }
        if (ok) o = { type: 'piece', ps, pd, py: 0.36, offS: 0, offD: 0, tau: 0.5, frameH: 3.8, fixe: true, ang: 0, vAng: 0, py1: 0.55, tauY: 1.2, zK: 0.9, offS1: 0, tauO: 2, fitK: 1 };
      }
      if (!o) return false;
      this.A = this.B = null; this.indicator = null;
      this.take(o, { s: S.s, d: S.d, y: S.y, dir: this.dir, sev: 3 });
      this.fy = S.y; this.pano = false;
      c.stats.cutCount++;
    }
    this.frameH = 3.8; this.zoom = 1; this.zK = 0.9; this.A = this.B = null; this.indicator = null;      // no tighter: behind the part, the player's car would fill the picture
    S.on = true; S.t = 0; this.nPieces2++; this.since = Math.min(this.since, 0.2);
    c.stats.followed = (c.stats.followed || 0) + 1;
    c.slowHold = Math.max(c.slowHold, S.dur * 0.75);
    return true;
  }
  // A car arrives on the pile and won't stop: the camera gets into place before the impact. c0: the car (still intact), B: what it will hit.
  overtake(c0, B, ttc) {
    const c = this.c, la = this.worldPointOf(c0, this._la), lb = this.worldPointOf(B, this._lb);
    // the meeting point, where the wreck will be at the moment of impact
    const s = lb.s + (B.vs || 0) * ttc, d = lb.d + (B.vd || 0) * ttc, dir = c0.cross ? (this.dir || 1) : c0.dir;
    return this.cut({ s, d, y: 0.7, A: c0, B, kind: 'arrivee', dir, sev: Math.max(7, la.v - lb.v), side: d > 1.2 ? -1 : 1 });
  }
  // The shot is lasting and the subject is still moving: we change angle.
  relance() {
    const c = this.c, pb = c.pb, T = this.indicator;
    const la = T ? this.worldPointOf(T.A, this._la) : null;
    const info = { s: T ? la.s : pb.s, d: clamp(T ? la.d : pb.d, -9, 9), y: 0.7, A: T ? T.A : pb, B: T ? T.B : this.B, dir: this.dir, sev: 8, kind: 'relance' };
    const cars = this.cars(info.s);
    const o = this.choose(info, ORDRE.relance, cars, 1.2, false);
    // we don't cut to get the same shot again, nor to fall back into the smoke
    if (!o || o.type === this.type || this._fum > FUMEE_MAX) return false;
    this.take(o, info);
    c.stats.cutCount++; c.stats.revives = (c.stats.revives || 0) + 1;
    return true;
  }
  // <<< CAMERAS
  // >>> CAMERAS
  // OTHERS: things are still moving elsewhere than with us — the liveliest wreck becomes the subject, with its neighbour. Returns false if there is none.
  elsewhere() {
    const c = this.c, pb = c.pb;
    let X = null, vm = 6, Y = null, g0 = 9;
    for (const b of c.bodies) { if (b.sleep || Math.abs(b.s - pb.s) > 55 || Math.abs(b.d) > 8.5 || Math.hypot(b.s - pb.s, b.d - pb.d) < 6.5) continue; const v = Math.hypot(b.vs, b.vd); if (v > vm) { vm = v; X = b; } }
    if (!X) return false;
    for (const b of c.bodies) { if (b === X) continue; const g = Math.hypot(b.s - X.s, b.d - X.d); if (g < g0) { g0 = g; Y = b; } }
    const info = { s: X.s, d: X.d, y: 0.7, A: X, B: Y, dir: X.vs >= 0 ? 1 : -1, sev: 8, kind: 'suite' };
    const A0 = this.A, B0 = this.B;
    this.A = X; this.B = Y;
    const o = this.choose(info, ORDRE.suite, this.cars(X.s), 1.2, false);
    if (!o) { this.A = A0; this.B = B0; return false; }
    this.indicator = { A: X, B: Y || X, t: 0, dur: 2.4 }; this.follows = null;
    this.take(o, info);
    c.stats.cutCount++; c.stats.indicators = (c.stats.indicators || 0) + 1;
    return true;
  }
  // <<< CAMERAS
  // OTHERS: end of the shot on the other cars, we come back to ours with a cut; without a safe angle, the camera comes back by itself.
  comeBack() {
    const c = this.c, pb = c.pb;
    this.indicator = null; this.A = pb; this.B = null;
    // >>> CAMERAS if our car is stopped and things are still moving elsewhere, we stay there: the liveliest wreck becomes the subject
    this.follows = null;
    if (this.pano) { this.pano = false; this.fixe = false; }
    if ((pb.sleep || Math.hypot(pb.vs, pb.vd) < 2.5) && this.elsewhere()) return true;
    {
      const info = { s: pb.s, d: clamp(pb.d, -9, 9), y: pb.y - HC + 0.6, A: pb, B: null, dir: this.dir, sev: 6, kind: 'relance' };
      const o = this.choose(info, ['drone', 'cote', 'poursuite', 'haut', 'avant'], this.cars(pb.s), 1.0, false);
      if (o) { this.take(o, info); c.stats.cutCount++; return true; }
      // no safe angle: the camera stays where it is and turns back towards our car
      this.fixe = true; this.offS = this.offS1 = this.ps - pb.s; this.frameH = this.py > 2.5 ? 7.4 : 4.2; this.zoom = 1;
      return false;
    }
    // <<< CAMERAS
  }
  // Fallback cut to a high shot, always clear: frame blocked, camera cornered, wreck off the road.
  upwards(cars, type = 'haut') {
    // >>> CAMERAS we were following a part: the shot ends there, and a single cut brings us back to the subject
    if (this.follows && this.follows.on) { this.follows = null; if (this.comeBack()) return true; }
    // <<< CAMERAS
    for (const side of [1, -1]) {
      const o = this.placeAt(type, side, this.fs, clamp(this.fd, -9, 9), this.dir, 10);
      if (o && this.freePlay(o.ps, o.pd, o.py, this.fs, this.fd, cars)) { this.take(o, null); this.c.stats.cutCount++; return true; }
    }
    return false;
  }
  stop() { this.on = false; this.A = this.B = null; this.gel = false; this.indicator = null; /* CAMERAS */ this.follows = null; this.pano = false; this.orbV = 0; this.crossV = 0; }
  // Close-up on the metal once everything has stopped: fixed camera, at hood height, right next to point (s, d) where the cars are wedged.
  gros(s, d, y) {
    const c = this.c, cars = this.cars(s), a0 = c.rnd() * 6.283;
    this.A = this.B = null; this.indicator = null;
    // >>> CAMERAS two rounds: first the viewpoints where the orbit has room to turn, then the others
    for (let j = 0; j < 20; j++) {
      const i = j % 10, lap = j < 10 ? 0 : 1;
    // <<< CAMERAS
      const an = a0 + i * 0.628 * (i & 1 ? 1 : -1), R = 4.4 + (i > 5 ? 1.0 : 0);
      const ps = s + Math.cos(an) * R, pd = d + Math.sin(an) * R, py = 0.95 + c.rnd() * 0.35;
      if (pd < D_MIN || pd > D_MAX) continue;
      let ok = !this.potence(ps, pd, py, s, d, 0.8);
      for (const b of cars) { if (!ok) break; if (carDistance(ps, pd, b, this._n) < MARGE + 0.25) ok = false; else if (Math.hypot(b.cs - s, b.cd - d) > 3.6 && segCar(ps, pd, s, d, b)) ok = false; }
      // >>> CAMERAS not in a lane where a car is still coming: it would chase the camera away mid close-up
      // (a car that will pass there within three seconds; further away, the close-up has time to finish)
      for (const b of cars) { if (!ok) break; const vs = b.vs || 0; if (Math.abs(vs) > 2 && Math.abs(b.cd - pd) < 2.4) { const g = (ps - b.cs) * Math.sign(vs); if (g > 0 && g < Math.max(12, Math.abs(vs) * 3.3)) ok = false; } }
      if (ok) for (const t of c.world.traffic) { if (t.body || t.cur < 3 || Math.abs(t.d - pd) > 2.4) continue; const g = (ps - t.s) * t.dir; if (g > 0 && g < Math.max(18, t.cur * 3.3)) { ok = false; break; } }
      // in the first round we only keep a viewpoint where the orbit has room to turn
      let travelDir = 0;
      if (ok) for (const sg of (c.rnd() < 0.5 ? [1, -1] : [-1, 1])) {
        let arc = true;
        for (const da of [0.15, 0.3, 0.45]) {
          const qs = s + Math.cos(an + sg * da) * R, qd = d + Math.sin(an + sg * da) * R;
          if (qd < D_MIN || qd > D_MAX) { arc = false; break; }
          for (const b of cars) if (carDistance(qs, qd, b, this._n) < MARGE + 0.3) { arc = false; break; }
          if (!arc) break;
        }
        if (arc) { travelDir = sg; break; }
      }
      if (ok && !travelDir && lap === 0) ok = false;
      // <<< CAMERAS
      if (!ok) continue;
      // the player's car, a mesh, is expensive when it fills the picture: this frame is the tightest that fits the budget
      this.take({ type: 'gros', ps, pd, py, offS: ps - s, offD: 0, tau: 0.5, frameH: 3.75, fixe: true, ang: 0, vAng: 0 }, { s, d, y, dir: this.dir, sev: 4 });
      this.gel = true;
      // >>> CAMERAS the close-up is no longer a still picture: a slow orbit around the metal, on the side where the arc is clear
      this.ang = an; this.orbR = R; this.orbS = s; this.orbD = d; this.orbK = 0; this.follows = null; this.crossV = 0;
      this.tan *= 1.05;      // a touch wider than the old fixed shot: while turning, the player's car goes full frame and the cost rises
      this.orbV = travelDir * (0.13 + c.rnd() * 0.05);
      c.stats.orbits = (c.stats.orbits || 0) + (this.orbV ? 1 : 0);
      // <<< CAMERAS
      return true;
    }
    // >>> CAMERAS
    return this.travelling(s, d, y, cars);
    // <<< CAMERAS
  }
  // >>> CAMERAS
  // The orbit has no room (wreck against the parked cars, a lane where traffic still moves) or the wreck is off the road: the final shot
  // is then a slow tracking shot along the wreck, from the edge of the road, above the roofs — the cars pass underneath.
  travelling(s, d, y, cars) {
    const c = this.c;
    if (!cars) { cars = this.cars(s); this.A = this.B = null; this.indicator = null; }
    for (const cote of (d > 1.2 ? [-1, 1] : [1, -1])) {
      const pd = clamp(d + cote * 4.8, D_MIN + 0.6, D_MAX - 0.3), gapAmt = Math.abs(pd - d);
      if (gapAmt < 3.2 || gapAmt > 11) continue;
      for (const sg of (c.rnd() < 0.5 ? [1, -1] : [-1, 1])) {
        const ps = s - sg * 1.7, py = 2.75;
        let ok = !this.potence(ps, pd, py, s, d, 0.8) && !this.frond(ps, pd, s, d) && !this.frond(ps + sg * 2.2, pd, s, d);
        // nothing tall on the path (a car sitting on another)
        for (const b of cars) { if (!ok) break; if (py < 2.6 + (b.y - HC) && (carDistance(ps, pd, b, this._n) < MARGE + 0.3 || carDistance(ps + sg * 2.2, pd, b, this._n) < MARGE + 0.3)) ok = false; }
        if (!ok) continue;
        this.take({ type: 'gros', ps, pd, py, offS: ps - s, offD: 0, tau: 0.5, frameH: gapAmt > 6 ? 4.4 : 3.75, fixe: true, ang: 0, vAng: 0 }, { s, d, y, dir: this.dir, sev: 4 });
        this.gel = true; this.orbV = 0; this.orbK = 0; this.follows = null; this.crossV = sg * 0.62;
        c.stats.orbits = (c.stats.orbits || 0) + 1;
        return true;
      }
    }
    return false;
  }
  // <<< CAMERAS

  update(dt) {
    this.since += dt;
    if (!this.on) return;
    this.t += dt;
    const c = this.c, pb = c.pb, B = this.B && c.bodies.indexOf(this.B) >= 0 ? this.B : null;
    // the subject: the player's car, and the other one while it stays close
    if (this.gel) {
      // fixed close-up: nothing moves, unless a car comes at the camera — then we cut to a high shot
      this.jolt *= Math.exp(-dt * 3.2);
      const cars = this.cars(this.ps);
      // >>> CAMERAS slow orbit around the metal, with a slight push-in; it stops by itself if a car body blocks the arc
      if (this.orbV) {
        this.orbK = Math.min(1, this.orbK + dt / 0.7);
        const an = this.ang + this.orbV * this.orbK * dt, R = this.orbR;      // same distance all the way: it is the tightest frame that fits the budget
        const qs = this.orbS + Math.cos(an) * R, qd = this.orbD + Math.sin(an) * R;
        let ok = qd > D_MIN && qd < D_MAX;
        if (ok) for (const b of cars) if (this.py < 2.6 + (b.y - HC) && carDistance(qs, qd, b, this._n) < MARGE + 0.15) { ok = false; break; }
        if (ok) { this.ang = an; this.ps = qs; this.pd = qd; this.py = Math.min(1.5, this.py + 0.04 * dt); }
        else { this.orbV = 0; }
      } else if (this.crossV) {
        // tracking shot along the wreck (see travelling())
        this.orbK = Math.min(1, this.orbK + dt / 0.7);
        const qs = this.ps + this.crossV * this.orbK * dt;
        let ok = true;
        for (const b of cars) if (this.py < 2.6 + (b.y - HC) && carDistance(qs, this.pd, b, this._n) < MARGE + 0.15) { ok = false; break; }
        if (ok) this.ps = qs; else this.crossV = 0;
      }
      // <<< CAMERAS
      this.engineLoad = this.load(this.tan, cars);
      let freePlay = true;
      for (const b of cars) if (this.py < 2.6 + (b.y - HC) && carDistance(this.ps, this.pd, b, this._n) < MARGE) { freePlay = false; break; }
      if (freePlay) return;
      this.gel = false;
      if (!this.upwards(cars, 'haut') && !this.upwards(cars, 'drone')) this.lift = 1;
      return;
    }
    let ts = pb.s, td = pb.d, ty = pb.y - HC + 0.6;
    const A = this.A && this.A !== pb && c.bodies.indexOf(this.A) >= 0 ? this.A : null;
    const O = B && B !== pb ? B : A;
    const T = this.indicator;
    // >>> CAMERAS an intact car we were following has just been hit: it is a wreck now
    if (this.A && this.A.body) this.A = this.A.body;
    if (this.B && this.B.body) this.B = this.B.body;
    const S = this.follows;
    if (S) {
      // PART: we follow a flying wheel or part for a moment
      S.t += dt;
      const i = this.findPiece(S);
      if (!S.on && S.t >= 0 && (i < 0 || this.since < 0.8 || this.nPieces2 >= 2 || !this.pieceStart())) this.follows = null;
      else if (S.on && (i < 0 || S.t > S.dur || (S.restTime && S.t > 0.7))) { this.comeBack(); return; }
    }
    if (this.follows && this.follows.on) { ts = S.s; td = S.d; ty = Math.max(0.2, S.y); }
    else
    // <<< CAMERAS
    if (T) {
      // OTHERS: the subject is the two cars that just hit each other; after two and a half seconds, or when they have calmed down, we come back
      T.t += dt;
      // >>> CAMERAS the two cars may still be intact (shot taken before the impact): we wait for the impact, then hold it
      const la = this.alive(T.A) && this.alive(T.B);
      const a = la ? this.worldPointOf(T.A, this._la) : null, b = la ? this.worldPointOf(T.B, this._lb) : null;
      if (T.avant && !T.choc && la && T.A.body) { T.choc = true; T.dur = T.t + 2.0; }
      if (!la || ((T.t > T.dur || (T.avant && !T.choc && T.t > 1.5) || (!(T.avant && !T.choc) && T.t > 1.6 && a.v < 1.5 && b.v < 1.5)) && this.since > 0.8 && !c.fadePhase)) { this.comeBack(); return; }
      // two cars that have separated: we stay on the liveliest
      const sep = Math.hypot(a.s - b.s, a.d - b.d);
      const k = T.avant && !T.choc ? clamp(0.5 + (sep - 5) / 12, 0.5, 1) : sep < 5.5 ? 0.5 : (a.v >= b.v ? Math.max(0, 0.5 - (sep - 5.5) * 0.2) : Math.min(1, 0.5 + (sep - 5.5) * 0.2));
      // once separated, we no longer switch from one to the other: the aim goes all the way to the one it chose
      if (!(T.avant && !T.choc) && T.k !== undefined && (T.k > 0.5) !== (k > 0.5) && sep > 7) T.k = T.k > 0.5 ? Math.min(1, T.k + dt) : Math.max(0, T.k - dt); else T.k = k;
      ts = a.s + (b.s - a.s) * T.k; td = a.d + (b.d - a.d) * T.k; ty = a.y + (b.y - a.y) * T.k - HC + 0.6;
      // <<< CAMERAS
    } else if (O && Math.hypot(O.s - pb.s, O.d - pb.d) < 16) {
      const k = c.playerDyn ? 0.45 : 0.62;
      // >>> CAMERAS the other car leaves the subject smoothly as it moves away
      const w = clamp((9.5 - Math.hypot(O.s - pb.s, O.d - pb.d)) / 3, 0, 1) * k;
      ts += (O.s - ts) * w; td += (O.d - td) * w; ty += (O.y - HC + 0.6 - ty) * w;
      // <<< CAMERAS
    }
    // >>> CAMERAS whip pan: the aim lunges at the new subject in a quarter of a second
    const kf = 1 - Math.exp(-dt / (this.panT > 0 ? 0.06 : this.follows && this.follows.on ? 0.10 : 0.22));
    if (this.panT > 0) this.panT -= dt;
    // <<< CAMERAS
    this.fs += (ts - this.fs) * kf; this.fd += (td - this.fd) * kf; this.fy += (ty - this.fy) * kf;
    // the camera follows, with an operator's lag; the drone circles; the corner camera doesn't move
    if (this.type === 'drone') {
      this.ang += this.vAng * dt;
      this.offS = Math.cos(this.ang) * 11.5; this.offD = Math.sin(this.ang) * 6.0;
      this.pd += (clamp(this.fd * 0.5 + this.offD, -5.0, 6.6) - this.pd) * (1 - Math.exp(-dt / 0.6));
    }
    // >>> CAMERAS the shot's own movement: crane going up or down, tracking sliding along the subject, slow push-in
    else if (!this.fixe) this.offS += (this.offS1 - this.offS) * (1 - Math.exp(-dt / this.tauO));
    if (!this.lift) this.py += (this.py1 - this.py) * (1 - Math.exp(-dt / this.tauY));
    this.zoom += (this.zK - this.zoom) * (1 - Math.exp(-dt / 2.4));
    // <<< CAMERAS
    if (!this.fixe) this.ps += (this.fs + this.offS - this.ps) * (1 - Math.exp(-dt / this.tau));
    // never inside a car: if one approaches, we back off, and if cornered we cut to a high shot
    const cars = this.cars(this.ps), n = this._n;
    let squeezed = false;
    for (let pass = 0; pass < 4; pass++) {
      let touch = false;
      for (const b of cars) {
        if (this.py > 2.6 + (b.y - HC)) continue;
        const d = carDistance(this.ps, this.pd, b, n);
        if (d < MARGE) {
          touch = true;
          this.ps += n.nx * (MARGE - d + 0.02); this.pd += n.ny * (MARGE - d + 0.02);
          if (this.pd < D_MIN - 0.4 || this.pd > D_MAX + 0.4) squeezed = true;
          this.pd = clamp(this.pd, this.py < 3 ? D_MIN : -5.2, this.py < 3 ? D_MAX : 6.9);
        }
      }
      if (!touch) break;
      if (pass === 3) squeezed = true;
    }
    const highOne = HAUTS[this.type] === 1;
    this.blockT = !highOne && this.mouth(cars) ? this.blockT + dt : 0;
    // the subject left the road: we follow it with the crane
    const outOf = Math.abs(this.fd) > 9.5 && this.type !== 'grue' && this.type !== 'drone';
    // >>> CAMERAS no flash cuts — a shot just taken holds at least three quarters of a second, unless the camera is cornered; the crane avoids palm trees
    if (this.type === 'grue' && Math.abs(this.offS1) < 16 && this.frond(this.ps, this.pd, this.fs, this.fd)) this.offS1 += (this.offS1 >= 0 ? 4 : -4) * dt;
    if (outOf && this.since > 0.75) this.upwards(cars, 'grue');
    else if ((squeezed || (this.blockT > 0.22 && this.since > 0.75)) && !this.lift && !highOne) { if (!this.upwards(cars, c.rnd() < 0.5 ? 'haut' : 'drone') && !this.upwards(cars) && squeezed) this.lift = 1; }
    // <<< CAMERAS
    else if (squeezed && !this.lift) this.lift = 1;
    if (this.lift) {
      this.py += (3.4 - this.py) * (1 - Math.exp(-dt / 0.25));
      this.pd = clamp(this.pd, -4.0, 5.0);
      // as a last resort the camera goes over the top: we guarantee the height right away
      for (const b of cars) if (carDistance(this.ps, this.pd, b, n) < 0.9) this.py = Math.max(this.py, 2.7 + Math.max(0, b.y - HC));
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    let want = clamp(this.frameH * SERRE / (2 * Math.max(dist, 2)), 0.05, 0.42), tau = 0.9;
    // >>> CAMERAS slow push-in during the shot, but never tighter than the whole subject (the two cars of the impact fit in the picture)
    want = clamp(want * this.zoom, 0.05, 0.42);
    { const nb = this.subjects(); if (nb) { const fit = Math.min(0.5, this.opening(nb) * 1.1 * this.fitK); if (fit > want) { want = fit; if (fit > this.tan * 1.15) tau = 0.35; } } }
    if (this.panT > 0) tau = 0.25;
    // <<< CAMERAS
    const want0 = want;      // CAMERAS: the wanted frame, before the render cost widens it
    const L = this.load(this.tan, cars);
    if (L > CHARGE) { want = Math.min(0.5, Math.max(want, this.tan * Math.sqrt(L / CHARGE))); tau = 0.15; }
    else { const Lw = this.load(want, cars); if (Lw > CHARGE) want = Math.min(0.5, want * Math.sqrt(Lw / CHARGE)); }
    this.tan += (want - this.tan) * (1 - Math.exp(-dt / tau));
    this.engineLoad = L;
    // car bodies too close to a low camera while the lens is already at its widest: we cut to a high shot
    this.overT = !highOne && L > CHARGE * 1.35 && this.tan > 0.46 ? (this.overT || 0) + dt : 0;
    if (this.overT > 0.05 && this.since > 0.5 && !this.lift) { this.overT = 0; if (!this.upwards(cars, c.rnd() < 0.5 ? 'drone' : 'haut')) this.upwards(cars); }      // CAMERAS: no flash cuts (since)
    // >>> CAMERAS the subject disappears in the smoke, or the shot drags on while things still move: we change angle
    if (!this.lift && !(this.follows && this.follows.on) && !c.fadePhase) {
      const vS = T ? Math.max(this._la.v, this._lb.v) : Math.hypot(pb.vs, pb.vd);
      // (around a smoking stopped wreck, we don't cycle from shot to shot: smoke only changes the angle if the subject moves)
      this.smokeT = this.since > 0.9 && vS > 2 && this.smoking(this.ps, this.pd, this.py, this.fs, this.fd, this.fy) > FUMEE_MAX * 1.5 ? this.smokeT + dt : 0;
      this.longT = vS > 3.5 && !(this.panT > 0) ? (this.longT || 0) + dt : 0;
      // car bodies filling the view force a wider frame (render cost) and the action becomes tiny: better another angle
      this.wideT = this.since > 0.9 && want > want0 * 1.45 ? (this.wideT || 0) + dt : 0;
      if ((this.smokeT > 0.4 || this.longT > 3.3 || this.wideT > 0.5) && c.nCuts < 14) { if (this.relance()) c.nCuts++; else { this.smokeT = 0; this.longT = 2.0; this.wideT = -1.5; } }
    }
    // <<< CAMERAS
    this.jolt *= Math.exp(-dt * 3.2);
  }
  kick(a) { if (this.on) this.jolt = Math.max(this.jolt, a); }

  // Position and aim in the render frame.
  out() {
    const c = this.c, w = c.world, ox = w.origin.x, oz = w.origin.z;
    const a = c.toWorld(this.ps, this.pd, c._b);
    const t = this.t + this.ph;
    // handheld shake: slow, light, in real time
    const hx = Math.sin(t * 4.1) * 0.5 + Math.sin(t * 6.7 + 1.3) * 0.3 + Math.sin(t * 11.3 + 0.4) * 0.2;
    const hy = Math.sin(t * 3.4 + 2.1) * 0.5 + Math.sin(t * 7.9 + 0.2) * 0.3 + Math.sin(t * 12.7 + 3.0) * 0.2;
    const amp = this.tan * 0.022 + this.jolt * (0.6 + 0.4 * Math.sin(t * 47));
    const px = a.x - ox + hx * 0.012, py = this.py + hy * 0.010, pz = a.z - oz;
    const b = c.toWorld(this.fs, this.fd, c._w);
    let fx = b.x - ox - px, fy = this.fy - py, fz = b.z - oz - pz;
    let L = Math.hypot(fx, fy, fz) || 1; fx /= L; fy /= L; fz /= L;
    let rx = fz, rz = -fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = fy * rz, uy = fz * rx - fx * rz, uz = -fy * rx;
    fx += (rx * hx + ux * hy) * amp; fy += uy * hy * amp; fz += (rz * hx + uz * hy) * amp;
    L = Math.hypot(fx, fy, fz) || 1;
    return { pos: [px, py, pz], f: [fx / L, fy / L, fz / L] };
  }
}
