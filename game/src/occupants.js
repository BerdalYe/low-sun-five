// Low Sun: the people in the cars. Each car driving near the camera has a driver (sometimes a passenger), and the player's
// car has its driver: they are the pedestrians' characters (pietons3d.js), posed seated by the same skeleton as the rag dolls.
// Their pose is recomputed every frame from the car (driving, or rolling over: its 3D frame). In a big impact,
// or when the car explodes, the occupant is ejected: they become a real rag doll (world.ejecter), with the speed the car had.
import { HC } from './crash_phys.js';
import { PORTEE } from './pietons3d.js';

const N = 14, MAXASSIS = 40, NP = 8;
// seats: pelvis (car frame: x to the right, y up from the ground, z forward), size, seat back, steering wheel
// (ray-traced cars: small, low cabin; the player's coupé: measured on car/coupe.glb)
const TRAFIC = { lx: -0.36, ly: 0.50, lz: 0.14, h0: 1.36, dh: 0.08, slope: 0.26, steeringWheel: [-0.36, 1.00, 0.36, 0.15] };
const HEROS = { lx: -0.36, ly: 0.50, lz: -0.10, h0: 1.62, dh: 0, slope: 0.28, steeringWheel: [-0.36, 0.86, 0.50, 0.15] };
const hash = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// elbow or knee: two segments of lengths a and b, from S to target T (shortened if out of reach), bending towards "pli"
function ik(S, T, a, b, fold, o) {
  let dx = T[0] - S[0], dy = T[1] - S[1], dz = T[2] - S[2], d = Math.hypot(dx, dy, dz) || 1e-6;
  const dm = Math.min(d, (a + b) * 0.995, Math.max(d, Math.abs(a - b) + 1e-3));
  dx /= d; dy /= d; dz /= d;
  T[0] = S[0] + dx * dm; T[1] = S[1] + dy * dm; T[2] = S[2] + dz * dm;
  const x = (a * a - b * b + dm * dm) / (2 * dm), hgt = Math.sqrt(Math.max(0, a * a - x * x));
  // direction of the bend, made perpendicular to the axis
  let px = fold[0], py = fold[1], pz = fold[2];
  const k = px * dx + py * dy + pz * dz; px -= k * dx; py -= k * dy; pz -= k * dz;
  const l = Math.hypot(px, py, pz) || 1; px /= l; py /= l; pz /= l;
  o[0] = S[0] + dx * x + px * hgt; o[1] = S[1] + dy * x + py * hgt; o[2] = S[2] + dz * x + pz * hgt;
  return o;
}
const L = (J, i, j) => Math.hypot(J[i * 3] - J[j * 3], J[i * 3 + 1] - J[j * 3 + 1], J[i * 3 + 2] - J[j * 3 + 2]);

// A character's seated pose, in the car's frame: 14 beads (x, y, z) in out. conduit: hands on the wheel.
function seatedPose(sq, h, placeAt, driven, out) {
  const J = sq.J, mx = (J[0] + J[3]) * 0.5, my = (J[1] + J[4]) * 0.5, mz = (J[2] + J[5]) * 0.5;
  const ca = Math.cos(placeAt.slope), sa = Math.sin(placeAt.slope), bx = placeAt.lx, by = placeAt.ly, bz = placeAt.lz;
  const met = (i, x, y, z) => { out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z; };
  // pelvis flat on the seat
  for (const i of [0, 1]) met(i, bx + (J[i * 3] - mx) * h, by, bz);
  // torso and head: the standing pose, tilted against the seat back around the pelvis
  for (const i of [2, 3, 4, 5]) {
    const x = (J[i * 3] - mx) * h, y = (J[i * 3 + 1] - my) * h, z = (J[i * 3 + 2] - mz) * h;
    met(i, bx + x, by + y * ca + z * sa, bz + z * ca - y * sa);
  }
  const S = [0, 0, 0], T = [0, 0, 0], E = [0, 0, 0];
  for (let c = 0; c < 2; c++) {
    const sg = J[(3 + c) * 3] < mx ? -1 : 1;      // side of this arm (towards the car's left: -1)
    // arm: shoulder → elbow → hand
    const sh = (3 + c) * 3, la = L(J, 3 + c, 6 + c * 2) * h, lf = L(J, 6 + c * 2, 7 + c * 2) * h;
    S[0] = out[sh]; S[1] = out[sh + 1]; S[2] = out[sh + 2];
    if (driven) { const V = placeAt.steeringWheel; T[0] = V[0] + sg * V[3] * 0.92; T[1] = V[1] + 0.02; T[2] = V[2] - 0.02; }
    else { T[0] = out[c * 3] + sg * 0.03; T[1] = by + 0.10 * h * 0.6; T[2] = bz + 0.17 * h; }
    ik(S, T, la, lf, driven ? [sg * 0.7, -1, -0.2] : [sg * 0.35, -0.3, -1], E);
    met(6 + c * 2, E[0], E[1], E[2]); met(7 + c * 2, T[0], T[1], T[2]);
    // leg: hip → knee → ankle, the foot placed in front, the knee raised
    const hp = c * 3, lt = L(J, c, 10 + c * 2) * h, ls = L(J, 10 + c * 2, 11 + c * 2) * h;
    S[0] = out[hp]; S[1] = out[hp + 1]; S[2] = out[hp + 2];
    T[0] = S[0] + sg * 0.03; T[1] = S[1] - 0.16 * h; T[2] = S[2] + 0.30 * h;
    ik(S, T, lt, ls, [0, 1, 0.35], E);
    met(10 + c * 2, E[0], E[1], E[2]); met(11 + c * 2, T[0], T[1], T[2]);
  }
  return out;
}

export class Occupants {
  constructor({ world, crash }) {
    this.world = world; this.crash = crash;
    this.t = 0; this.worm = 0; this.loc = new Float64Array(N * 3);
    this.heroCar = null; this.remVues = 0;
    world.seated = [];
  }
  // people in a traffic car: always the same draw for it
  creer(c) {
    const k = c._tir || (c._tir = Math.random() + 0.001), L = [];
    for (let i = 0; i < (hash(k * 9.7) < 0.36 ? 2 : 1); i++) {
      const sd = hash(k * 31.3 + i * 7.1);
      L.push({ character: Math.floor(sd * NP), h: TRAFIC.h0 + TRAFIC.dh * hash(sd * 5.3), seed: sd, driven: i === 0, cote: i === 0 ? -1 : 1, departed: false, r: null });
    }
    return L;
  }
  // car frame → road; R: 3D orientation of a wreck (rows: d, y, s; columns: side, up, forward), centre at HC above the ground
  placeIt(o, placeAt, f, P) {
    const sq = this.world.skeletons[o.character];
    const loc = seatedPose(sq, o.h, { ...placeAt, lx: placeAt.lx * o.cote * -1 }, o.driven, this.loc);
    for (let i = 0; i < N; i++) {
      const lx = loc[i * 3], ly = loc[i * 3 + 1], lz = loc[i * 3 + 2], j = i * 3;
      if (f.R) {
        const R = f.R, y = ly - HC;
        P[j] = f.d + R[0] * lx + R[1] * y + R[2] * lz; P[j + 1] = f.y + R[3] * lx + R[4] * y + R[5] * lz; P[j + 2] = f.s + R[6] * lx + R[7] * y + R[8] * lz;
      } else {
        P[j] = f.d + lz * f.sy + lx * f.cy; P[j + 1] = f.y + ly; P[j + 2] = f.s + lz * f.cy - lx * f.sy;
      }
    }
    return sq;
  }
  // a render record (same shape as a rag doll, for pietons3d.js)
  renderer(o, sq, tintOf) {
    const r = o.r || (o.r = { P: new Float64Array(N * 3), t: 0, worm: 0 });
    r.sq = sq; r.h = o.h; r.character = o.character; r.tintOf = tintOf; r.t = this.t; r.worm = this.worm;
    const P = r.P; r.s = (P[2] + P[5]) * 0.5; r.d = (P[0] + P[3]) * 0.5; r.y = (P[1] + P[4]) * 0.5;
    return r;
  }
  // ejection: the current seated pose becomes a rag doll, thrown at speed v (road frame: vs, vd, vy)
  eject(o, vs, vd, vy) {
    if (o.departed || !o.r) return;
    o.departed = true;
    const V = new Float64Array(N * 3);
    for (let j = 0; j < N * 3; j += 3) { V[j] = vd + (Math.random() - 0.5) * 1.6; V[j + 1] = vy + (Math.random() - 0.3) * 1.4; V[j + 2] = vs + (Math.random() - 0.5) * 1.6; }
    this.world.eject(o, o.r.sq, o.r.P, V);
  }

  // time (s); cam: camera position in render space; actif: characters loaded and shown
  frame(timing, cam, active) {
    const w = this.world, A = w.seated;
    A.length = 0;
    if (!active || !w.skeletons) return;
    this.t = timing; this.worm++;
    const a = this._a || (this._a = {}), ox = w.origin.x, oz = w.origin.z, c0 = this.crash;
    // the cars near the camera, from nearest to farthest
    const cand = this._cand || (this._cand = []);
    cand.length = 0;
    const see = (c) => {
      const s = c.body ? c.body.s : c.s, d = c.body ? c.body.d : c.d;
      w.road.at(s, a);
      const x = a.x + Math.cos(a.th) * d - ox, z = a.z - Math.sin(a.th) * d - oz, dist = Math.hypot(x - cam[0], z - cam[2]);
      c.occ3d = dist < PORTEE - 6;
      if (c.occ3d) cand.push([dist, c]);
    };
    for (const c of w.traffic) see(c);
    for (const c of w.cross) see(c);
    cand.sort((x, y) => x[0] - y[0]);
    for (const [, c] of cand) {
      if (A.length >= Math.min(MAXASSIS, this.max || MAXASSIS)) { c.occ3d = false; continue; }      // (limit depending on the graphics)
      const occ = c.occ || (c.occ = this.creer(c)), b = c.body;
      let f;
      if (b) {
        f = { R: b.R, s: b.s, d: b.d, y: b.y };
        // big impact (the car suddenly loses more than 7 m/s) or explosion: the occupants are ejected, with the momentum from before the impact
        const v = Math.hypot(b.vs, b.vd, b.vy), pv = b._occV;
        if (pv && ((pv[3] - v > 7 && !b._occChoc) || (b.exploded && !b._occBoum))) {
          const boum = b.exploded && !b._occBoum;
          b._occChoc = true; if (boum) b._occBoum = true;
          for (const o of occ) if (!o.departed && o.r && (boum || hash(o.seed * 3.7 + 1) < 0.6)) this.eject(o, pv[0] * 0.9, pv[1] * 0.9, pv[2] * 0.6 + (boum ? 7 : 2.5));
        }
        b._occV = b._occV || [0, 0, 0, 0]; b._occV[0] = b.vs; b._occV[1] = b.vd; b._occV[2] = b.vy; b._occV[3] = v;
      } else {
        const yaw = (c.dir < 0 ? Math.PI : 0) + (c.yaw || 0);
        f = { s: c.s, d: c.d, y: 0, cy: Math.cos(yaw), sy: Math.sin(yaw) };
      }
      for (const o of occ) {
        if (o.departed) continue;
        const r = o.r || (o.r = { P: new Float64Array(N * 3), t: 0, worm: 0 });
        const sq = this.placeIt(o, TRAFIC, f, r.P);
        A.push(this.renderer(o, sq, 1));
      }
    }
    // the driver of the player's car; ejected when it explodes, back in their seat when it is put back on the road
    const p = w.p, pb = c0 && c0.pb;
    if (c0 && (c0.stats.resets || 0) !== this.remVues) { this.remVues = c0.stats.resets || 0; this.heroCar = null; }
    const H = this.heroCar || (this.heroCar = { character: 7, h: HEROS.h0, seed: 0.42, driven: true, cote: -1, departed: false, r: null });
    if (!H.departed) {
      let f;
      if (c0 && c0.playerDyn && pb) {
        f = { R: pb.R, s: pb.s, d: pb.d, y: pb.y };
        if (pb.exploded && H.r) this.eject(H, pb.vs, pb.vd, pb.vy + 7.5);
      } else {
        const yy = (w.smash && w.smash.freePlay ? w.smash.y : 0) || 0;
        f = { s: p.s, d: p.d, y: yy, cy: Math.cos(p.yaw), sy: Math.sin(p.yaw) };
      }
      if (!H.departed) {
        const r = H.r || (H.r = { P: new Float64Array(N * 3), t: 0, worm: 0 });
        const sq = this.placeIt(H, HEROS, f, r.P);
        A.push(this.renderer(H, sq, 0));
      }
    }
  }
}
