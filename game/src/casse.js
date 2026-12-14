// Drive anywhere and smash everything (crash mode).
// - The player's car leaves the road: pavement, promenade, beach, water, piers. It follows the ground (height, pitch, roll),
//   jumps the kerbs and the low wall, bogs down in the water, hits the facades and the railings.
// - Each scenery object is a group of boxes under a stable key (world.objet): when hit, it leaves the scenery for good,
//   its pieces fly on a real trajectory, a sound plays, points drop. Palm trees topple and stay down.
// - Pedestrians who are hit are handed to world.projeter. The buildings' ground floors break: shop windows, smashed walls, awnings.
// Everything lives in the road's frame (distance s, offset d, height y). Existing files only call this module through "SMASH" blocks.
import { Program } from './glx.js';
import { MORCEAU_VS, MORCEAU_FS, GRAIN_VS, GRAIN_FS, ORNIERE_VS, ORNIERE_FS, /* TREES */ OMBRE_VS, OMBRE_FS } from './sh_casse.js';
import { palmMesh } from './meshes.js';
import { jctDist } from './world.js';
import { HC } from './crash_phys.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const G = 9.81;
const DL = 2.30, DW = 0.92;                                   // half length and half width of the car
const ROUES = [[-0.83, 1.40], [0.83, 1.40], [-0.83, -1.42], [0.83, -1.42]];      // FL, FR, RL, RR (right, forward)
const CONTACT = [[0, DL], [-DW, DL - 0.25], [DW, DL - 0.25], [-DW, -DL + 0.3], [DW, -DL + 0.3], [-DW, 0], [DW, 0]];
const V_SAUT = 19;                                            // speed from which you jump the promenade's low wall
const MURET_HAUT = 0.54;                                      // top of the low wall
const MAXM = 460, MSTR = 20, MAXG = 1500, GSTR = 16, MAXO = 640, MAXCHUS = 28;
const SABLE = [0.52, 0.44, 0.365], MOUILLE = [0.30, 0.25, 0.20];
// >>> TREES felled palm trees: instances (28 floats, see PALM_VS), loose fronds, ground shadows
const PSTR = 28, MAXPALMES = 36, OSTR = 20, MAXOMBRES = 360;
const ECLAT = 0.20;                                           // half height of the splinter zone around the break (like ECL in sh_objects.js)
const RAYONS = [0.24, 0.19, 0.16, 0.14, 0.32];                // supports along the fallen trunk, from the broken end to the crown (it rests on its fronds)
const DUR = [0.50, 0.46, 0.40];                               // dust from hard ground
// product of two quaternions (x, y, z, w): b first, then a
const qmul = (a, b, o) => { const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  o[0] = aw * bx + ax * bw + ay * bz - az * by; o[1] = aw * by - ax * bz + ay * bw + az * bx; o[2] = aw * bz + ax * by - ay * bx + az * bw; o[3] = aw * bw - ax * bx - ay * by - az * bz; return o; };
// <<< TREES

// Scoring table. pts: points; nom: label shown; m: mass (kg), an object of 300 kg or more slows and damages the car;
// vMin: below this speed the object holds; perte: share of speed lost; mat: material (splinters and sound).
const TYPES = {
  palmTree:      { id: 1,  nameStr: 'Palm tree',       pts: 400, m: 900, vMin: 7,   loss: 0.14, mat: 'bois' },
  lampadaire:   { id: 2,  nameStr: 'Street lamp',     pts: 300, m: 320, vMin: 5,   loss: 0.08, mat: 'metal', elec: 1 },
  lampe:        { id: 3,  nameStr: 'Lamp post',       pts: 200, m: 120, vMin: 3,   loss: 0.04, mat: 'metal', elec: 1 },
  banc:         { id: 4,  nameStr: 'Bench',           pts: 150, m: 60,  vMin: 2,   loss: 0.02, mat: 'bois' },
  corbeille:    { id: 5,  nameStr: 'Trash bin',       pts: 80,  m: 20,  vMin: 1,   loss: 0.01, mat: 'metal' },
  jardiniere:   { id: 6,  nameStr: 'Planter',         pts: 120, m: 140, vMin: 3,   loss: 0.03, mat: 'pierre' },
  parasol:      { id: 7,  nameStr: 'Parasol',         pts: 100, m: 8,   vMin: 1,   loss: 0.005, mat: 'toile' },
  parasolT:     { id: 8,  nameStr: 'Parasol',         pts: 100, m: 12,  vMin: 1,   loss: 0.005, mat: 'toile' },
  transat:      { id: 9,  nameStr: 'Sunbed',          pts: 60,  m: 10,  vMin: 1,   loss: 0.005, mat: 'toile' },
  serviette:    { id: 10, nameStr: 'Towel',           pts: 20,  m: 1,   vMin: 3,   loss: 0,    mat: 'toile' },
  table:        { id: 11, nameStr: 'Table',           pts: 80,  m: 25,  vMin: 1,   loss: 0.01, mat: 'bois' },
  chaise:       { id: 12, nameStr: 'Chair',           pts: 40,  m: 6,   vMin: 1,   loss: 0.004, mat: 'bois' },
  bac:          { id: 13, nameStr: 'Planter',         pts: 120, m: 150, vMin: 3,   loss: 0.03, mat: 'plante' },
  muretJ:       { id: 14, nameStr: 'Garden wall',     pts: 150, m: 260, vMin: 4,   loss: 0.05, mat: 'pierre' },
  haie:         { id: 15, nameStr: 'Hedge',           pts: 60,  m: 40,  vMin: 1,   loss: 0.01, mat: 'plante' },
  parcmetre:    { id: 16, nameStr: 'Parking meter',   pts: 120, m: 35,  vMin: 2,   loss: 0.01, mat: 'metal' },
  borne:        { id: 17, nameStr: 'Fire hydrant',    pts: 350, m: 300, vMin: 4,   loss: 0.06, mat: 'metal', geyser: 1 },
  feu:          { id: 18, nameStr: 'Traffic light',   pts: 500, m: 380, vMin: 6,   loss: 0.10, mat: 'metal', elec: 1 },
  abribus:      { id: 19, nameStr: 'Bus shelter',     pts: 600, m: 450, vMin: 2.5, loss: 0.12, mat: 'verre' },
  boiteLettres: { id: 20, nameStr: 'Mailbox',         pts: 180, m: 90,  vMin: 2,   loss: 0.03, mat: 'metal' },
  poste:        { id: 21, nameStr: 'Lifeguard tower', pts: 700, m: 700, vMin: 2.5, loss: 0.16, mat: 'bois' },
  kiosque:      { id: 22, nameStr: 'Kiosk',           pts: 800, m: 800, vMin: 2.5, loss: 0.18, mat: 'bois' },
  planches:     { id: 23, nameStr: 'Surfboards',      pts: 300, m: 70,  vMin: 2,   loss: 0.02, mat: 'bois' },
  mat:          { id: 24, nameStr: 'Flagpole',        pts: 150, m: 40,  vMin: 2,   loss: 0.02, mat: 'metal' },
  volley:       { id: 25, nameStr: 'Volleyball net',  pts: 250, m: 30,  vMin: 2,   loss: 0.02, mat: 'toile' },
  catamaran:    { id: 26, nameStr: 'Catamaran',       pts: 700, m: 350, vMin: 2.5, loss: 0.12, mat: 'bois' },
  bar:          { id: 27, nameStr: 'Beach bar',       pts: 900, m: 900, vMin: 2.5, loss: 0.20, mat: 'bois' },
  guirlande:    { id: 28, nameStr: 'String lights',   pts: 50,  m: 1,   vMin: 0,   loss: 0,    mat: 'verre', elec: 1 },
  // buildings' ground floor: the building itself acts as a wall, what hangs on it falls when you hit the facade
  immeuble:     { id: 30, nameStr: '',                pts: 0,   m: 1e6, wallH: 1, mat: 'pierre' },
  marquise:     { id: 31, nameStr: 'Canopy',          pts: 200, m: 200, snagged: 1, mat: 'pierre' },
  auvent:       { id: 32, nameStr: 'Awning',          pts: 150, m: 30,  snagged: 1, mat: 'toile' },
  auventT:      { id: 33, nameStr: 'Awning',          pts: 150, m: 30,  snagged: 1, mat: 'toile' },
  neon:         { id: 34, nameStr: 'Neon sign',       pts: 250, m: 20,  snagged: 1, mat: 'verre', elec: 1 },
  enseigne:     { id: 35, nameStr: 'Shop sign',       pts: 200, m: 20,  snagged: 1, mat: 'verre', elec: 1 },
};
const VITRINE = { pts: 500, nameStr: 'Storefront' }, EVENTRE = { pts: 800, nameStr: 'Wall smash' }, SAUT = { pts: 250, nameStr: 'Wall jump' };
const storeKey = (id, s, d) => id * 1099511627776 + Math.round(s * 8) * 4096 + Math.round((d + 250) * 8);

export class Smash {
  constructor({ gl, world, crash, score, sound, palmTex }) {
    this.gl = gl; this.world = world; this.crash = crash; this.score = score; this.sound = sound; this.palmTex = palmTex;
    world.smash = this;
    this.seed = 20261128;
    // registry of the nearby scenery, rebuilt on every rebuild
    this.objs = new Map(); this.itemList = []; this.palms = []; this.poses = []; this.buildings = []; this.aFinir = false;
    this.goneList = new Map();              // key of a broken object → its distance (to forget it far behind)
    this.marks = new Map();             // palm trees marked "felled" in the table: key → { i, v, s }
    this.holesL = []; this.holes = new Float32Array(32);      // broken ground floors: distance, half width, top, bottom
    this.sale = 0;                        // scenery buffers to send back to the GPU: 1 boxes, 2 palm trees, 4 shadows
    // voiture
    this.y = 0; this.vy = 0; this.air = false; this.tAir = 0; this.gPrev = 0; this.ground0 = 0;
    this.pitch = 0; this.pw = 0; this.roll = 0; this.rw = 0; this.skids = 0; this.yawPrev = 0; this.vLacet = 0;
    this.surf = 0; this.outOf = 0; this.ombre = 0; this.boggedDown = 0; this.drowned = 0; this.jumpT = 0; this.stuck = 0;
    this.tBloc = 9; this.tFrotte = 9; this.tDry = 9; this.tSound = 9; this.tWater = 9;
    this.held = 0; this.heldSign = 0; this.camY = 0; this.shakeAmt = 0; this.time = 0; this.vAir = 0; this.inWater = 0;
    this.eSable = 0; this.eEau = 0; this.orn = [NaN, NaN, NaN, NaN, NaN, NaN];
    this.sPrev = world.p.s; this.dPrev = world.p.d;
    this.stats = { perWreck: 0, smashed: 0, passants: 0, palmTrees: 0, jumps: 0, vitrines: 0, gutted: 0, resets: 0, invalide: 0, subsoil: 0, guardRail: 0, boggedDown: 0, byType: {} };
    this._a = {}; this._pp = [];
    // pieces: boxes that spin, bounce and settle
    this.M = { n: 0, s: new Float64Array(MAXM), d: new Float32Array(MAXM), y: new Float32Array(MAXM), v: new Float32Array(MAXM * 3), q: new Float32Array(MAXM * 4),
      w: new Float32Array(MAXM * 3), h: new Float32Array(MAXM * 3), col: new Float32Array(MAXM * 4), style: new Uint8Array(MAXM), life: new Float32Array(MAXM), rest: new Uint8Array(MAXM) };
    // particles
    const Gr = this.Gr = { n: 0, s: new Float64Array(MAXG), kind: new Uint8Array(MAXG), pose: new Uint8Array(MAXG) };
    for (const k of ['d', 'y', 'vs', 'vd', 'vy', 'life', 'max', 'size', 'grow', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'gy', 'lum']) Gr[k] = new Float32Array(MAXG);
    this.GF = ['s', 'kind', 'pose', 'd', 'y', 'vs', 'vd', 'vy', 'life', 'max', 'size', 'grow', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'gy', 'lum'];
    this.Or = new Float64Array(MAXO * 8); this.nOr = 0; this.orHead = 0;
    this.fallen = [];                       // felled palm trees
    // >>> TREES
    this.fronds = [];                     // loose fronds, which glide then stay on the ground
    this.aBuf = new Float32Array(Math.max(MAXCHUS, MAXPALMES) * PSTR); this.sBuf = new Float32Array(MAXOMBRES * OSTR); this.nShadows = 0;
    this._q1 = [0, 0, 0, 1]; this._q2 = [0, 0, 0, 1]; this._q3 = [0, 0, 0, 1]; this._b = {};
    // <<< TREES
    this.jets = [];                       // fire hydrant geysers
    this.mBuf = new Float32Array(MAXM * MSTR); this.gBuf = new Float32Array(MAXG * GSTR); this.oBuf = new Float32Array(MAXO * 8); this.pBuf = new Float32Array(MAXCHUS * 12);
    this.initGL();
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  get freePlay() { const c = this.crash; return c.on && !c.playerDyn; }

  // ---------- terrain: world.js's base, completed ----------
  // Ground height. Adds the wooden pier on stilts (every 1200 m), missing from world.sol.
  groundH(s, d) {
    if (d > 19.3 && d < 180) {
      const b = Math.floor(s / 120);
      if (((b % 10) + 10) % 10 === 4 && Math.abs(s - b * 120 - 60) < 2.5) return 0;
    }
    return this.world.groundH(s, d);
  }
  // Solid obstacle: height above the ground, 0 if there is none. On the city side, where a building is known, the wall is its real facade.
  wallH(s, d) {
    const w = this.world;
    if (d < -13.4) {
      const im = this.buildingIn(s);
      return im ? (d < im.face ? 12 : 0) : w.wallH(s, d);
    }
    if (d < 19) return 0;
    let m = w.wallH(s, d);
    const jd = jctDist(s);
    if (jd < 16) {
      // junction pier: railings of the deck and the platform, pavilion (its real footprint)
      if (d > 19.6 && d < 143.3 && jd > 4.95 && jd < 5.35) m = Math.max(m, 1.1);
      if (d >= 143.1 && d < 165.3) {
        if (jd > 14.7 && jd < 15.1) m = Math.max(m, 1.0);
        if (d < 143.5 && jd > 5.35 && jd < 15.1) m = Math.max(m, 1.0);
        if (d > 164.9 && jd < 15.1) m = Math.max(m, 1.0);
        if (d > 156.2 && d < 163.2 && jd < 6) m = Math.max(m, 3.4);
      }
    }
    if (d > 19.6 && d < 180) {
      const b = Math.floor(s / 120);
      if (((b % 10) + 10) % 10 === 4) {
        const u = Math.abs(s - b * 120 - 60);
        if (u > 2.3 && u < 2.7) m = Math.max(m, 1.0);                 // railings of the wooden pier
        if (d > 165 && u < 4.5) m = Math.max(m, 3.2);                 // its pavilion
      }
    }
    return m;
  }
  buildingIn(s) { for (const o of this.buildings) if (s >= o.s0 && s <= o.s1) return o; return null; }
  // The car cannot go to (s, d): a wall, or a step too high (a pier's side seen from the sand).
  blocked(s, d) {
    const m = this.wallH(s, d);
    if (m > 0) return m < 0.5 ? !(this.jumpT > 0 || this.y > MURET_HAUT - 0.05) : true;
    return this.groundH(s, d) - this.y > 0.5;
  }
  rivage(s) { const t = this.time; return 73 + 2.6 * Math.sin(s * 0.021) + 1.6 * Math.sin(s * 0.057 + 1.3) + 1.6 * Math.sin(t * 0.6 + s * 0.035) + 0.6 * Math.sin(t * 1.1 + s * 0.11); }
  // 0 hard ground (road, pavement, promenade, pier), 1 dry sand, 2 wet sand, 3 water
  surface(s, d) {
    if (d < 19.3 || this.groundH(s, d) === 0) return 0;
    const wl = this.rivage(s);
    return d > wl + 0.3 ? 3 : d > wl - 6 ? 2 : 1;
  }

  // ---------- object registry (called by world.js while building the scenery) ----------
  debut() {
    const p = this.world.p;
    this.objs.clear(); this.itemList.length = 0; this.palms.length = 0; this.poses.length = 0; this.buildings.length = 0;
    this.aFinir = true; this.sale = 0;
    for (const [k, s] of this.goneList) if (s < p.s - 400) this.goneList.delete(k);
    let chg = false;
    for (const [k, m] of this.marks) if (m.s < p.s - 400) { this.world.palmTable[m.i] = m.v; this.marks.delete(k); chg = true; }
    if (chg) this.updateTable();
    this.holesL = this.holesL.filter(t => t.s > p.s - 300);
    this.updateHoles();
  }
  // Opens an object: returns its group, 0 if it was already broken (its boxes are then ignored), null if it is too far away to count.
  object(type, s, d) {
    const T = TYPES[type], p = this.world.p;
    if (!T || s < p.s - 110 || s > p.s + 160) return null;
    const k = storeKey(T.id, s, d);
    if (this.goneList.has(k)) return 0;
    let o = this.objs.get(k);
    if (!o) { o = { k, T, type, s, d, b: [], c: [], occ: null, lowPart: null, departed: false, cs: s, cd: d, hs: 0, hd: 0 }; this.objs.set(k, o); this.itemList.push(o); }
    return o;
  }
  boite(o, i) { o.b.push(i); }
  infoCard(o, i) { o.c.push(i); }
  // A scenery palm tree: false if it was felled. Palm trees within reach of the car are noted.
  palmTree(idx, s, d, y, h, rot, lx, lz, sc) {
    const p = this.world.p;
    if (d < -14 || s < p.s - 110 || s > p.s + 160) return true;
    const k = storeKey(1, s, d);
    if (this.goneList.has(k)) return false;
    this.palms.push({ k, idx, s, d, y, h, rot, lx, lz, sc, departed: false });
    return true;
  }
  // A person placed by the scenery (a café customer, a volleyball player…): rendered with the pedestrians, under a stable key.
  putDown(o, s, d, y, h, seed) {
    const k = storeKey(40, s, d);
    this.poses.push({ k, s, d, y, h, seed });
    if (o) (o.occ || (o.occ = [])).push(k);
  }
  occupants() {
    if (this.aFinir) this.finish();
    this.applyBends();      // TREES: knocked palms keep their lean
    const w = this.world;
    for (const q of this.poses) w.addPieton(q.k, q.s, q.d, q.y, q.h, q.seed, 0);
  }
  // End of building: each object's footprint (its low boxes), empty groups dropped.
  finish() {
    this.aFinir = false;
    const B = this.world.boxes, L = this.itemList;
    let n = 0;
    for (const o of L) {
      if (!o.b.length) { this.objs.delete(o.k); continue; }
      let s0 = 1e12, s1 = -1e12, d0 = 1e12, d1 = -1e12;
      o.lowPart = [];
      for (const i of o.b) {
        const bs = B[i + 12], bd = B[i + 13], hs = B[i + 4] * 0.5, hd = B[i + 6] * 0.5, g = this.groundH(bs, bd);
        s0 = Math.min(s0, bs - hs); s1 = Math.max(s1, bs + hs); d0 = Math.min(d0, bd - hd); d1 = Math.max(d1, bd + hd);
        if (B[i + 1] - g < 1.5 && B[i + 1] + B[i + 5] - g > 0.02) o.lowPart.push(bs, bd, hs + 0.02, hd + 0.02);
      }
      o.cs = (s0 + s1) * 0.5; o.cd = (d0 + d1) * 0.5; o.hs = (s1 - s0) * 0.5; o.hd = (d1 - d0) * 0.5;
      if (o.T.wallH) { const i = o.b[0]; o.s0 = s0; o.s1 = s1; o.face = d1; o.style = Math.round(B[i + 7]); o.col = [B[i + 8], B[i + 9], B[i + 10]]; this.buildings.push(o); }
      L[n++] = o;
    }
    L.length = n;
  }
  updateTable() {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.palmTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 2, gl.RGBA, gl.UNSIGNED_BYTE, this.world.palmTable);
  }
  // The eight nearest facade holes, for the buildings' shader.
  updateHoles() {
    const p = this.world.p, T = this.holes, L = this.holesL;
    L.sort((a, b) => Math.abs(a.s - p.s - 25) - Math.abs(b.s - p.s - 25));
    for (let i = 0; i < 8; i++) { const t = L[i]; T[i * 4] = t ? t.s : 0; T[i * 4 + 1] = t ? t.hw : 0; T[i * 4 + 2] = t ? t.y1 : 0; T[i * 4 + 3] = t ? t.y0 : 0; }
  }
  // What main.js must send back to the GPU after a smash (and a reset).
  aEnvoyer() { const s = this.sale; this.sale = 0; return s; }

  // ---------- driving: called by world.step ----------
  // Steering held off the road (or at a junction, at moderate speed): the possible steering grows, up to driving sideways.
  // A short pulse behaves as before.
  yawRate(yawT, yawMax, dt, yaw = this.world.p.yaw) {      // TWO WAYS: yaw, the heading in the frame of the driving direction
    const p = this.world.p, st = p.steer, sg = st > 0.55 ? 1 : st < -0.55 ? -1 : 0;
    const ou = Math.max(this.outOf, jctDist(p.s) < 34 && p.v < 27 ? 1 : 0);
    if (sg && sg === this.heldSign) this.held = Math.min(1, this.held + dt * 1.5 * ou);
    else this.held = Math.max(0, this.held - dt * 3.5);
    if (sg) this.heldSign = sg;
    const slack = this.surf && !this.air ? 0.6 : 1;                 // on sand, the car responds more softly
    if (this.held <= 0) return yaw + (yawT - yaw) * slack;
    const lat = Math.min(5.2, 1.2 + p.v * 0.16) + this.held * (this.surf ? 10 : 12.5);
    const ym = Math.asin(Math.min(1, lat / Math.max(p.v, 3)));
    return yaw + (st * Math.max(yawMax, ym) * clamp(p.v / 3, -1, 1) - yaw) * slack;
  }

  // ---------- one simulation step (after world.step and crash.step) ----------
  step(dt, input, time) {
    const w = this.world, p = w.p, c = this.crash;
    this.time = time;
    this.tBloc += dt; this.tFrotte += dt; this.tDry += dt; this.tSound += dt; this.tWater += dt;
    if (this.jumpT > 0) this.jumpT -= dt;
    this.wrecks();
    if (c.playerDyn) {
      // car out of control: the crash module holds it. Its physics assume flat ground and an impassable kerb at 7.55 m:
      // if losing control starts off the road, the car is thrown back at an absurd speed. Safeguard: calm it and put it back on the road.
      const pb = c.pb, sp = Math.hypot(pb.vs, pb.vd, pb.vy);
      if (sp > 95 || (Math.abs(pb.d) > 7.75 && (Math.abs(pb.vd) > 22 || sp > 80))) {
        const k = Math.min(1, 12 / sp); pb.vs *= k; pb.vd *= k; pb.vy *= k;
        if (!c.fadePhase) { c.fadePhase = 1; this.stats.guardRail++; }
      }
      this.y = 0; this.vy = 0; this.air = false; this.pitch = this.roll = this.pw = this.rw = 0; this.skids = 0; this.boggedDown = 0; this.outOf = 0; this.ombre = 0; this.surf = 0;
      this.gPrev = 0; this.ground0 = 0; this.sPrev = p.s; this.dPrev = p.d; this.yawPrev = 0;
      return;
    }
    // back on the road (or a position jump): start again flat
    if (Math.abs(p.d - this.dPrev) > 3 || Math.abs(p.s - this.sPrev) > 8) {
      this.y = this.gPrev = this.groundH(p.s, p.d); this.vy = 0; this.air = false; this.pitch = this.roll = this.pw = this.rw = 0; this.boggedDown = 0; this.drowned = 0; this.inWater = 0; this.stuck = 0; this.held = 0;
      this.orn.fill(NaN);
    }
    if (!c.on) {
      // normal mode: nothing changes on the road; if crash mode was left far outside, come back gently
      if (Math.abs(p.d) < 6.6) { this.y = 0; this.vy = 0; this.air = false; this.pitch = this.roll = 0; this.outOf = 0; this.ombre = 0; this.surf = 0; this.gPrev = 0; this.sPrev = p.s; this.dPrev = p.d; return; }
      p.d += clamp((p.d > 0 ? 6.4 : -6.4) - p.d, -6 * dt, 6 * dt);
    }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    this.vLacet = (p.yaw - this.yawPrev) / dt; this.yawPrev = p.yaw;
    this.outOf = smooth(7.0, 9.5, Math.abs(p.d));
    this.ombre = Math.abs(p.d) > 5 ? 1 : 0;
    if (c.on && !c.fadePhase) {
      this.lowWall(cy, sy);
      this.walls(dt);
      this.bumps(cy, sy);
      this.pietons(cy, sy);
    }
    this.terrain(dt, input);
    // far from everything, or stuck against a wall: back on the road
    if (c.on && !c.fadePhase) {
      this.stuck = this.tBloc < 0.3 && p.v < 1.2 ? this.stuck + dt : Math.max(0, this.stuck - dt * 0.5);
      if (this.stuck > 1.4 || p.d < -60 || p.d > 260 || this.drowned > 0.9) this.resetCar();
    }
    if (!(Number.isFinite(this.y) && Number.isFinite(this.vy) && Number.isFinite(this.pitch) && Number.isFinite(this.roll) && Number.isFinite(p.s) && Number.isFinite(p.d) && Number.isFinite(p.v) && Number.isFinite(p.yaw))) {
      this.stats.invalide++;
      this.y = this.vy = this.pitch = this.roll = this.pw = this.rw = 0; this.air = false;
      if (!Number.isFinite(p.yaw)) p.yaw = 0;
      if (!Number.isFinite(p.v)) p.v = 0;
    }
    this.sPrev = p.s; this.dPrev = p.d;
  }
  // Fade then back on the road, through the crash module (same path as "stuck against a wreck").
  resetCar() {
    const c = this.crash;
    if (c.fadePhase) return;
    c.fadePhase = 1; this.stats.resets++;
    this.stuck = 0; this.drowned = 0;
  }

  // The car follows the ground: height, pitch, roll; a bump and small hop on a kerb, takeoff from a step, bogging down in water.
  terrain(dt, input) {
    const p = this.world.p, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    let hF = 0, hR = 0, hG = 0, hD = 0;
    const haut = this.y + 0.5;
    for (let i = 0; i < 4; i++) {
      const lx = ROUES[i][0], lz = ROUES[i][1];
      const h = Math.min(this.groundH(p.s + lz * cy - lx * sy, p.d + lz * sy + lx * cy), haut);
      if (i < 2) hF += h * 0.5; else hR += h * 0.5;
      if (lx < 0) hG += h * 0.5; else hD += h * 0.5;
    }
    const surf = this.surf = this.surface(p.s, p.d);
    this.ground0 = (hF + hR) * 0.5;
    // grip and bogging down
    if (!this.air) {
      if (surf === 1) p.v = Math.max(0, p.v - 0.019 * p.v * p.v * dt);
      else if (surf === 2) p.v = Math.max(0, p.v - 0.014 * p.v * p.v * dt);
    }
    if (surf === 3 && this.y < this.ground0 + 0.3) {
      if (this.tWater > 1.5 && p.v > 4) this.splash(p.v);
      this.tWater = 0;
      // water slows the car, then it bogs down for good: the longer it stays, the less the engine can do
      this.inWater += dt;
      p.v = Math.min(Math.max(0, p.v - (5 + 1.4 * p.v) * dt), Math.max(0, 16 * (1 - this.inWater / 1.3)));
      this.boggedDown = Math.min(0.42, this.boggedDown + dt * 0.5);       // the wheels disappear under the surface
      if (p.v < 1.5) this.drowned += dt;
    } else { this.boggedDown = Math.max(0, this.boggedDown - dt * 0.6); this.drowned = 0; this.inWater = Math.max(0, this.inWater - dt * 2); }
    const gy = this.ground0 - this.boggedDown;
    const vg = (gy - this.gPrev) / dt;
    this.gPrev = gy;
    this.vy -= G * dt; this.y += this.vy * dt;
    if (this.y <= gy) {
      const vin = vg - this.vy, inAir = this.air;
      this.y = gy;
      this.vy = vg > 0 ? Math.min(vg * 0.55, 1.0 + 0.05 * p.v) : Math.max(vg, -4);
      if (inAir && this.tAir > 0.10 && vin > 2.0) this.land(vin);
      else if (!inAir && vg > 1.1 && this.tDry > 0.14) this.bumpAmt(vg);
      if (inAir && this.tAir > 0.45 && this.onLand) this.onLand(this.tAir, this.vAir);      // STUNT: a real jump, counted by main.js
      this.air = false;
    } else if (this.y > gy + 0.03) {
      if (!this.air) { this.air = true; this.tAir = 0; this.vAir = p.v; }
      this.tAir += dt;
      if (p.v > this.vAir) p.v = this.vAir;                       // wheels in the air: the engine no longer pushes
    }
    // pitch and roll: springs towards the ground's slope, free in the air
    if (!this.air) {
      const pT = clamp(Math.atan2(hF - hR, 2.82), -0.3, 0.3), rT = clamp(Math.atan2(hD - hG, 1.66), -0.3, 0.3);
      this.pw += ((pT - this.pitch) * 190 - this.pw * 15) * dt;
      this.rw += ((rT - this.roll) * 190 - this.rw * 15) * dt;
    } else { this.pw += (-0.35 - this.pw) * Math.min(1, dt * 2.5); this.rw *= Math.exp(-dt * 2); }
    const pm = this.air ? 0.22 : 0.4;
    this.pitch = clamp(this.pitch + this.pw * dt, -pm, pm); this.roll = clamp(this.roll + this.rw * dt, -0.4, 0.4);
    // on sand the rear slides out when turning
    const targetVal = this.air ? 0 : clamp(this.vLacet * (surf ? 0.24 : 0.07 * this.outOf) * Math.min(1, p.v / 14), -0.5, 0.5);
    this.skids += (targetVal - this.skids) * (1 - Math.exp(-dt * 5));
  }
  bumpAmt(vg) {
    this.tDry = 0;
    this.shakeAmt = Math.max(this.shakeAmt, clamp(vg * 0.011, 0.006, 0.045));
    this.sound.play('choc_leger_2', { gain: clamp(vg * 0.12, 0.1, 0.4), rate: 0.7 });
  }
  land(vin) {
    const p = this.world.p, surf = this.surf, g = this.ground0;
    p.v *= 1 - Math.min(0.08, vin * 0.012);
    this.shakeAmt = Math.max(this.shakeAmt, clamp(vin * 0.022, 0.02, 0.16));
    this.pw -= vin * 0.28;
    this.sound.event('choc', clamp(vin / 14, 0.12, 0.5));
    if (surf === 3) { this.splash(p.v + vin * 3); return; }
    const C = surf === 2 ? MOUILLE : surf === 1 ? SABLE : [0.42, 0.39, 0.35], n = Math.floor(clamp(vin * (surf ? 5 : 1.6), 3, 26));
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, r = 0.6 + this.rnd() * 1.6, k = 0.85 + this.rnd() * 0.3;
      this.grain(0, p.s + Math.cos(an) * r, g + 0.15, p.d + Math.sin(an) * r, Math.cos(an) * (1 + this.rnd() * 3) + p.v * 0.2, 0.5 + this.rnd() * 1.5, Math.sin(an) * (1 + this.rnd() * 3),
        0.7 + this.rnd() * 0.8, 0.35 + this.rnd() * 0.4, C[0] * k, C[1] * k, C[2] * k, surf ? 0.5 : 0.22, 1.6 + this.rnd(), 0.3);
      if (surf) this.grain(1, p.s + Math.cos(an) * r, g + 0.1, p.d + Math.sin(an) * r, Math.cos(an) * (2 + this.rnd() * 5) + p.v * 0.3, 2 + this.rnd() * 4, Math.sin(an) * (2 + this.rnd() * 5),
        0.4 + this.rnd() * 0.5, 0.02 + this.rnd() * 0.02, C[0] * 1.1, C[1] * 1.1, C[2] * 1.1, 0.9, 0, 0.2);
    }
  }
  // Entering the water: a big splash.
  splash(v) {
    const p = this.world.p, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), g = this.groundH(p.s, p.d), n = Math.floor(clamp(v * 1.7, 14, 52));
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, sp = 1.5 + this.rnd() * (3 + v * 0.22), lz = 1.2 + this.rnd() * 1.4, lx = (this.rnd() - 0.5) * 2;
      this.grain(1, p.s + lz * cy - lx * sy, g + 0.1, p.d + lz * sy + lx * cy, p.v * cy * 0.35 + Math.cos(an) * sp, 3 + this.rnd() * (3 + v * 0.22), p.v * sy * 0.35 + Math.sin(an) * sp,
        0.6 + this.rnd() * 0.7, 0.03 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.85, 0, 1);
      if (i % 5 === 0) this.grain(0, p.s + lz * cy - lx * sy, g + 0.3, p.d + lz * sy + lx * cy, p.v * cy * 0.3 + Math.cos(an) * sp * 0.5, 2 + this.rnd() * 3, p.v * sy * 0.3 + Math.sin(an) * sp * 0.5,
        0.7 + this.rnd() * 0.6, 0.45 + this.rnd() * 0.5, 0.80, 0.86, 0.90, 0.26, 1.5, 0.6);
    }
    this.shakeAmt = Math.max(this.shakeAmt, 0.06);
    this.sound.play('passage_2', { gain: clamp(v / 30, 0.3, 0.9), rate: 0.55 });
    this.sound.play('choc_leger_1', { gain: 0.4, rate: 0.6 });
    this.stats.boggedDown++;
  }

  // The promenade's low wall: at speed and not too slanted, the car jumps it.
  lowWall(cy, sy) {
    const p = this.world.p, w = this.world;
    if (this.jumpT > 0 || p.v < V_SAUT || sy < 0.12 || p.d > 19.4 || this.y < 0.05) return;
    for (let i = 0; i < 3; i++) {
      const lx = CONTACT[i][0], lz = CONTACT[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, m = w.wallH(s, d);
      if (!(m > 0 && m < 0.5)) continue;
      this.jumpT = 1.15; this.vy = Math.max(this.vy, 2.5 + 0.012 * p.v); this.y += 0.02; this.air = true; this.tAir = 0; this.vAir = p.v; this.pw += 0.9;
      p.v *= 0.97;
      for (let k = 0; k < 14; k++) {
        this.sparkHit(s, 0.5, d, p.v * cy * 0.6, p.v * sy * 0.6, 4);
        const g = 0.5 + this.rnd() * 0.2;
        this.grain(3, s + (this.rnd() - 0.5), 0.55, d, p.v * cy * (0.3 + this.rnd() * 0.5), 1.5 + this.rnd() * 3, 1 + this.rnd() * 4, 6, 0.03 + this.rnd() * 0.04, g, g * 0.94, g * 0.86, 1, 0, 0);
      }
      this.shakeAmt = Math.max(this.shakeAmt, 0.07);
      this.sound.event('choc', 0.3);
      this.score.smash(SAUT.pts, SAUT.nameStr); this.stats.jumps++;
      return;
    }
  }

  // Walls: facades, railings, pavilions, pier sides. You slide along a wall hit at an angle, you stop dead head-on.
  walls(dt) {
    const p = this.world.p, c = this.crash;
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
    for (let i = 0; i < CONTACT.length; i++) {
      const lx = CONTACT[i][0], lz = CONTACT[i][1];
      let s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy;
      if (!this.blocked(s, d)) continue;
      const e = 0.42;
      const bs = (this.blocked(s - e, d) ? 1 : 0) + (this.blocked(s + e, d) ? 1 : 0), bd = (this.blocked(s, d - e) ? 1 : 0) + (this.blocked(s, d + e) ? 1 : 0);
      let ns = 0, nd = 0;
      if (bs > bd) nd = p.d >= d ? 1 : -1; else if (bd > bs) ns = p.s >= s ? 1 : -1; else { ns = -cy; nd = -sy; }
      const im = d < -13.4 ? this.buildingIn(s) : null;
      const gentle = d < -13.4 && !im;                                // city side without a building: a limit without impact, which steers back to the street
      if (gentle) { ns = 0; nd = 1; }
      const s0 = s, d0 = d;
      for (let k = 0; k < (gentle ? 3 : 28) && this.blocked(s, d); k++) { p.s += ns * 0.04; p.d += nd * 0.04; s += ns * 0.04; d += nd * 0.04; }
      const vS = p.v * cy, vD = p.v * sy, vn = -(vS * ns + vD * nd), v0 = p.v;
      this.tBloc = 0;
      if (vn <= 0.05) return;
      if (vn / Math.max(Math.abs(v0), 0.1) > 0.80 && !gentle) {
        // head-on: dead stop, the car takes the hit
        p.v = 0;
        if (v0 > 2) {
          if (c.hitFixed) c.hitFixed(s0, d0, 1.2, 1e6);
          else c.crush(c.pb, p.d + sy * DL, 0.55, p.s + cy * DL, -sy, 0, -cy, 0.5 * 1450 * v0 * v0 * 0.3, Math.min(30, v0 * 0.9));
          this.sound.event('choc', clamp(v0 / 26, 0.25, 1));
          this.shakeAmt = Math.max(this.shakeAmt, clamp(v0 * 0.012, 0.04, 0.30));
          this.dust_(s0, this.y + 0.5, d0, 4 + Math.floor(v0 * 0.4), [0.5, 0.47, 0.43], vS * 0.1, vD * 0.1);
          for (let k = 0; k < 6 + v0 * 0.6; k++) this.sparkHit(s0, this.y + 0.3 + this.rnd() * 0.5, d0, 0, 0, 3 + v0 * 0.2);
        }
      } else {
        // at an angle: the speed keeps its share along the wall
        const ts = vS + vn * ns, td = vD + vn * nd;
        // the heading follows the slide and stays turned towards the road's forward direction; in reverse, it doesn't move
        const travelDir = v0 >= 0 ? 1 : -1, cap = Math.atan2(td * travelDir, ts * travelDir) + nd * 0.02;
        if (travelDir > 0) p.yaw = Math.atan2(Math.sin(cap), Math.cos(cap));      // TWO WAYS: the heading can face either way
        p.v = travelDir * Math.hypot(ts, td) * (1 - Math.min(0.25, 0.02 * vn)) * (gentle ? 1 : Math.exp(-dt * 0.8));
        if (!gentle && v0 > 3 && this.tFrotte > (vn > 1.2 ? 0.12 : 0.05)) {
          this.tFrotte = 0;
          const n = vn > 1.2 ? 4 + Math.floor(vn * 1.5) : 1 + Math.floor(v0 * 0.05);
          for (let k = 0; k < n; k++) this.sparkHit(s0, this.y + 0.3 + this.rnd() * 0.4, d0, vS * 0.7, vD * 0.7, 2.5 + vn * 0.6);
          this.sound.event('frotte', clamp(0.15 + vn / 8, 0.15, 1));
          if (vn > 1.2) {
            this.shakeAmt = Math.max(this.shakeAmt, clamp(vn * 0.012, 0.012, 0.12));
            if (c.hitFixed && vn > 6) c.hitFixed(s0, d0, 1.2, 1e6);
            else c.dent(c.pb, lx >= 0 ? 0.95 : -0.95, 0.6, clamp(lz, -2.2, 2.2), clamp(0.008 * vn, 0.01, 0.10), 0.35, 0.16);
            p.v = Math.max(0, p.v - vn * 0.25);
          }
        }
      }
      if (im && Math.max(vn, 0) > 3 && v0 > 3) this.facade(im, s0, vn, vS, vD);
      return;
    }
  }

  // A building's ground floor is hit: the shop window explodes; a hard hit smashes the wall. What hangs above falls.
  facade(im, s, vn, vS, vD) {
    const widthOf = im.s1 - im.s0, u = s - im.s0, fort = vn >= 9;
    const moyen = im.style === 1, nb = Math.max(1, Math.floor(widthOf / (moyen ? 4.2 : 3.5) + 0.5)), bw = widthOf / nb;
    const bay = im.s0 + (clamp(Math.floor(u / bw), 0, nb - 1) + 0.5) * bw;
    let t = null;
    for (const x of this.holesL) if (x.im === im.k && Math.abs(x.s - (x.fort ? s : bay)) < x.hw + (fort ? 1.2 : 0.3)) t = x;
    if (t && (t.fort || !fort)) return;
    const face = im.face, C = im.col;
    if (fort) {
      const hw = 1.5 + this.rnd() * 0.5, cs = clamp(s, im.s0 + hw + 0.5, im.s1 - hw - 0.5), haut = 2.75 + this.rnd() * 0.3;
      if (t) { t.s = cs; t.hw = hw; t.y1 = haut; t.y0 = -1; t.fort = true; } else this.holesL.push({ im: im.k, s: cs, hw, y1: haut, y0: -1, fort: true });
      // rubble: the wall's colour and raw concrete, thrown towards the street
      for (let i = 0; i < 16; i++) {
        const g = 0.30 + this.rnd() * 0.12, wallH = i % 3 !== 0, hx = 0.12 + this.rnd() * 0.26, hy = 0.08 + this.rnd() * 0.2, hz = 0.06 + this.rnd() * 0.12;
        this.chunk(cs + (this.rnd() - 0.5) * hw * 2, 0.3 + this.rnd() * haut * 0.85, face + 0.1 + this.rnd() * 0.3, hx, hy, hz, 6, wallH ? C[0] : g, wallH ? C[1] : g * 0.96, wallH ? C[2] : g * 0.9, this.rnd(),
          vS * (0.15 + this.rnd() * 0.35) + (this.rnd() - 0.5) * 5, 1 + this.rnd() * 4.5, 1.5 + this.rnd() * 5.5, 10);
      }
      this.dust_(cs, 1.3, face + 0.4, 14, [0.55, 0.50, 0.45], vS * 0.15, 2.5, 1.3);
      this.verre(cs, 1.4, face + 0.3, 46, vS * 0.3, 3);
      this.sound.event('choc', 0.85);
      this.score.smash(EVENTRE.pts, EVENTRE.nameStr); this.stats.gutted++;
    } else {
      const hw = moyen ? bw * 0.5 - 0.22 : bw * 0.30 + 0.05;
      this.holesL.push({ im: im.k, s: bay, hw, y1: 2.58, y0: moyen ? 0.92 : 0.27, fort: false });
      this.verre(bay, 1.5, face + 0.15, 70, vS * 0.3, 3.5);
      this.sound.play(this.rnd() < 0.5 ? 'verre_1' : 'verre_2', { gain: 0.9, rate: 0.9 + this.rnd() * 0.15 });
      this.score.smash(VITRINE.pts, VITRINE.nameStr); this.stats.vitrines++;
    }
    if (this.holesL.length > 24) this.holesL.shift();
    this.updateHoles();
    // awnings, canopies, signs above the impact
    const portee = fort ? 2.6 : 0.9;
    for (const o of this.itemList) if (!o.departed && o.T.snagged && Math.abs(o.cs - s) < o.hs + portee && Math.abs(o.cd - face) < 4) this.smashIt(o, vS * 0.25, 2 + this.rnd() * 2, s, face);
  }

  // Scenery objects and palm trees under the car.
  bumps(cy, sy) {
    const p = this.world.p, L = this.itemList;
    if (p.v < 0.3 || this.y > this.ground0 + 1.3) return;
    for (let j = 0; j < L.length; j++) {
      const o = L[j];
      if (o.departed || o.T.wallH || o.T.snagged) continue;
      const ds = o.cs - p.s, dd = o.cd - p.d;
      if (Math.abs(ds) > o.hs + 3.4 || Math.abs(dd) > o.hd + 3.4) continue;
      const A = o.lowPart;
      for (let k = 0; k < A.length; k += 4) {
        if (!this.keyBind(A[k] - p.s, A[k + 1] - p.d, A[k + 2], A[k + 3], cy, sy)) continue;
        if (p.v < o.T.vMin) this.resist(A[k], A[k + 1], cy, sy);
        else { const v = p.v; this.smashIt(o, v * cy, v * sy, p.s + cy * DL * 0.8, p.d + sy * DL * 0.8); this.choc(o.T, v, A[k], A[k + 1], cy, sy); }
        break;
      }
    }
    for (const q of this.palms) {
      if (q.departed) continue;
      const ds = q.s - p.s, dd = q.d - p.d;
      if (ds > 4 || ds < -4 || dd > 4 || dd < -4 || !this.keyBind(ds, dd, 0.26, 0.26, cy, sy)) continue;
      if (p.v < TYPES.palmTree.vMin) { if (p.v > 1.8) this.bend(q, cy, sy, p.v); this.resist(q.s, q.d, cy, sy); }      // TREES: a knock that doesn't fell it still marks it
      else { const v = p.v; this.knockDown(q, cy, sy, v); this.choc(TYPES.palmTree, v, q.s, q.d, cy, sy); }
    }
  }
  // The car's rectangle against a box aligned with the road (separating axes).
  keyBind(ds, dd, hs, hd, cy, sy) {
    const ac = Math.abs(cy), as = Math.abs(sy);
    if (Math.abs(ds) > hs + DL * ac + DW * as || Math.abs(dd) > hd + DL * as + DW * ac) return false;
    if (Math.abs(ds * cy + dd * sy) > DL + hs * ac + hd * as) return false;
    return Math.abs(-ds * sy + dd * cy) <= DW + hs * as + hd * ac;
  }
  // Too slow to break: the object holds, the car goes around it or stops against it.
  resist(bs, bd, cy, sy) {
    const p = this.world.p, ds = bs - p.s, dd = bd - p.d, r = -ds * sy + dd * cy;
    if (Math.abs(r) > 0.4) { const k = (r > 0 ? -1 : 1) * 0.03; p.s += -sy * k; p.d += cy * k; p.v *= 0.985; }
    else { if (p.v > 1.5 && this.tSound > 0.3) { this.tSound = 0; this.sound.event('choc', clamp(p.v / 20, 0.1, 0.3)); this.shakeAmt = Math.max(this.shakeAmt, 0.03); } p.v = 0; p.s -= cy * 0.04; p.d -= sy * 0.04; p.d += cy * (r > 0 ? -0.015 : 0.015); this.tBloc = 0; }
  }
  // What the object does to the car: a heavy object slows it down and damages it.
  choc(T, v, bs, bd, cy, sy) {
    const p = this.world.p, c = this.crash, heavy = T.m >= 300;
    // ON THE WAY THROUGH (Lovis's request): a breakable object, even one as heavy as a palm tree, breaks without sending the car out of control;
    // it takes a dent and loses speed. Only walls remain solid obstacles.
    if (heavy && c.hitFixed) { c.hitFixed(bs, bd, 0.4, Math.min(T.m, 380)); p.v = Math.max(0, p.v * (1 - T.loss * 0.6)); }
    else {
      p.v = Math.max(0, p.v * (1 - T.loss) - (heavy ? 1.2 : 0));
      if (heavy && v > 5) c.crush(c.pb, bd, 0.55, bs, -sy, 0, -cy, 0.5 * T.m * v * v * 0.04, Math.min(26, v * 0.3 * (T.m / 900 + 0.5)));
      else if (T.m >= 60 && v > 8) c.dent(c.pb, clamp(-(bs - p.s) * sy + (bd - p.d) * cy, -0.9, 0.9), 0.45, 2.2, 0.012, 0.25, 0.08);
    }
    this.shakeAmt = Math.max(this.shakeAmt, heavy ? clamp(v * 0.006 * (T.m / 600), 0.03, 0.22) : 0.012);
  }

  // WRECKS (Lovis's request): a car out of control — ours or another, sliding, rolling over or flying low —
  // knocks down pedestrians and breaks the furniture it meets, palm trees included. Before, it went straight through.
  wrecks() {
    const w = this.world, c = this.crash, p = w.p;
    if (!c.on || c.fadePhase) return;
    let L = null;
    const addLight = (b) => {
      if (b.sleep || Math.abs(b.s - p.s) > 90) return;
      const v = Math.hypot(b.vs, b.vd);
      if (!(v >= 2.5)) return;
      if (!(b.y - HC - this.groundH(b.s, b.d) < 2.2)) return;             // it passes over their heads
      const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw);
      if (!L) L = w.pedestriansNear(this.time, this._pp);
      for (let i = L.length - 1; i >= 0; i--) {
        const e = L[i], ds = e.sn - b.s, dd = e.d - b.d;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4) continue;
        const lat = -ds * sy + dd * cy;
        if (Math.abs(ds * cy + dd * sy) > DL + 0.3 || Math.abs(lat) > DW + 0.3) continue;
        this.tipOver(e, b.vs, b.vd, lat, false);
        this.stats.perWreck++;
      }
      if (v < 4) return;
      for (const o of this.itemList) {
        if (o.departed || o.T.wallH || o.T.snagged || v < Math.max(o.T.vMin, 4)) continue;
        if (Math.abs(o.cs - b.s) > o.hs + 3.4 || Math.abs(o.cd - b.d) > o.hd + 3.4) continue;
        const A = o.lowPart;
        for (let k = 0; k < A.length; k += 4) {
          if (!this.keyBind(A[k] - b.s, A[k + 1] - b.d, A[k + 2], A[k + 3], cy, sy)) continue;
          this.smashIt(o, b.vs, b.vd, b.s, b.d);
          const f = 1 - Math.min(0.5, o.T.loss * 1.5); b.vs *= f; b.vd *= f;
          this.stats.perWreck++;
          break;
        }
      }
      if (v < TYPES.palmTree.vMin + 2) return;
      for (const q of this.palms) {
        if (q.departed) continue;
        const ds = q.s - b.s, dd = q.d - b.d;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4 || !this.keyBind(ds, dd, 0.26, 0.26, cy, sy)) continue;
        this.knockDown(q, b.vs / v, b.vd / v, v, b);
        b.vs *= 0.7; b.vd *= 0.7;
        this.stats.perWreck++;
      }
    };
    // POINTS: what a wreck breaks only counts if the player is part of the story (their wreck, or a car they launched)
    for (const b of c.bodies) { this.score.author = b; addLight(b); }
    this.score.author = null;
    if (c.playerDyn) addLight(c.pb);
  }

  // Pedestrians: contact with the car → world.projeter, with a speed consistent with the impact.
  pietons(cy, sy) {
    const w = this.world, p = w.p;
    if (p.v < 2) return;
    const L = w.pedestriansNear(this.time, this._pp);
    for (let i = L.length - 1; i >= 0; i--) {
      const e = L[i], ds = e.sn - p.s, dd = e.d - p.d;
      if (ds > 5 || ds < -5 || dd > 5 || dd < -5) continue;
      const r = -ds * sy + dd * cy;
      if (Math.abs(ds * cy + dd * sy) > DL + 0.22 || Math.abs(r) > DW + 0.22 || Math.abs(e.y - this.y) > 1.3) continue;
      this.tipOver(e, p.v * cy, p.v * sy, r, true);
    }
  }
  tipOver(e, vs, vd, r, byCar) {
    const w = this.world, p = w.p, v = Math.hypot(vs, vd), ux = v > 0.1 ? vs / v : 1, uy = v > 0.1 ? vd / v : 0;
    const cote = (r >= 0 ? 1 : -1) * (1.2 + this.rnd() * 2.2 + v * 0.04), k = 0.95 + this.rnd() * 0.25;
    const s = e.sn === undefined ? e.s : e.sn, d = e.d, y = e.y, vel = e.vel || 0;
    // >>> RAGDOLL the hit decides the spin: hit head-on, they are swept off their legs and tumble (one time in three, over the roof);
    // hit by a corner of the body or by its side, they spin off sideways
    const lat = clamp(r / DW, -1, 1), edgeMask = Math.abs(lat);
    const lon = (s - p.s) * ux + (d - p.d) * uy, flanc = byCar && lon < DL - 0.7 ? 1 : 0;       // hit by the side of the car, not its nose
    const corner = Math.max(flanc, clamp((edgeMask - 0.45) / 0.4, 0, 1)), h1 = (e.seed * 977.13 + (e.k % 97) * 0.618) % 1, h2 = (h1 * 31.7) % 1;
    const roofOf = byCar && !corner && v > 9 && h1 < 0.36;
    const kf = roofOf ? 0.74 + 0.12 * h2 : k * (1 - 0.18 * corner), kc = cote * (roofOf ? 0.25 : 1 + 0.45 * corner);
    // (ahead: the pedestrian, found a little inside the car's nose, restarts from in front of the bumper)
    const choc = { ns: ux, nd: uy, v, lowPart: 1 - 0.7 * corner, cote: (lat >= 0 ? 1 : -1) * (0.15 * edgeMask + 0.85 * corner), advance: byCar && !flanc ? clamp(DL + 0.3 - lon, 0, 0.9) : 0 };
    if (!w.cast(e.k, vs * kf - uy * kc, vd * kf + ux * kc, roofOf ? clamp(3 + v * 0.1, 4.5, 6.8) : clamp(2.6 + v * 0.11, 3, 7.5), choc)) return;
    // <<< RAGDOLL
    this.stats.passants++;
    const coureur = Math.abs(vel) > 2.2;
    this.score.smash(coureur ? 600 : d > 21 && !vel ? 400 : 500, coureur ? 'Jogger' : d > 21 && !vel ? 'Sunbather' : 'Pedestrian');
    if (byCar) { p.v *= 0.985; this.shakeAmt = Math.max(this.shakeAmt, 0.02); }
    if (this.tSound > 0.06) { this.tSound = 0; this.sound.play('choc_leger_1', { gain: 0.55, rate: 0.72 + this.rnd() * 0.1 }); }
    // what they were holding flies off: hat, bag, sandals
    for (let i = 0; i < 3; i++) {
      const c = [[0.70, 0.62, 0.42], [0.10, 0.10, 0.12], [0.55, 0.12, 0.10], [0.15, 0.30, 0.45]][Math.floor(this.rnd() * 4)];
      this.chunk(s, y + 0.3 + this.rnd() * 1.3, d, i ? 0.12 : 0.16, i ? 0.03 : 0.07, i ? 0.05 : 0.16, 6, c[0], c[1], c[2], this.rnd(),
        vs * (0.5 + this.rnd() * 0.6) + (this.rnd() - 0.5) * 4, 3 + this.rnd() * 4, vd * (0.5 + this.rnd() * 0.6) + (this.rnd() - 0.5) * 4, 14);
    }
  }

  // ---------- an object breaks ----------
  // (vs, vd): speed of what hits it; (cs, cd): point of impact.
  smashIt(o, vs, vd, cs, cd) {
    if (o.departed) return;
    o.departed = true;
    const w = this.world, B = w.boxes, T = o.T;
    this.goneList.set(o.k, o.s);
    const part = o.b.length > 12 ? 0.6 : 1;
    for (const i of o.b) { this.burst(i, T, vs, vd, cs, cd, part); B[i + 4] = B[i + 5] = B[i + 6] = 0; }
    this.sale |= 1;
    if (o.c.length) { for (const i of o.c) w.cards[i + 5] = 0; this.sale |= 4; }
    if (o.occ) {
      const L = w.pedestriansNear(this.time, this._pp);
      for (const k of o.occ) { const e = L.find(x => x.k === k); if (e) this.tipOver(e, vs * 0.6 + (this.rnd() - 0.5) * 3, vd * 0.6 + (this.rnd() - 0.5) * 3, this.rnd() - 0.5, false); }
    }
    this.effects(o, vs, vd);
    if (T.pts) this.score.smash(T.pts, T.nameStr);
    this.stats.smashed++; this.stats.byType[o.type] = (this.stats.byType[o.type] || 0) + 1;
  }
  // A scenery box becomes pieces: planks for long things, panels for hollow things (kiosk, booth), shards for glass.
  burst(i, T, vs, vd, cs, cd, part) {
    const B = this.world.boxes;
    const bs = B[i + 12], bd = B[i + 13], y0 = B[i + 1], sx = B[i + 4], sy = B[i + 5], sz = B[i + 6], st = Math.round(B[i + 7]);
    if (!(sx * sy * sz > 0)) return;
    const col = [B[i + 8], B[i + 9], B[i + 10]], seed = B[i + 11];
    if (st === 11) { this.verre(bs, y0 + sy * 0.5, bd, Math.floor(clamp(sx * sy * 9, 14, 70)), vs * 0.5, 3, vd * 0.5); return; }
    const style = st === 6 ? (T.mat === 'bois' ? 12 : T.mat === 'metal' ? 13 : 6) : st;
    const leger = clamp(40 / (T.m + 10), 0.25, 1), V = Math.hypot(vs, vd);
    const toss = (ps, py, pd, hs, hy, hd) => {
      const haut = py - this.groundH(ps, pd);
      const toile = st === 9 || st === 8;
      const tr = (0.45 + 0.75 * this.rnd()) * (0.35 + 0.65 * leger) * clamp(1.5 - haut / 2.6, 0.12, 1) * (toile ? 0.55 : 1);
      let rs = ps - cs, rd = pd - cd;
      const rl = Math.hypot(rs, rd) || 1, ec = 0.8 + this.rnd() * 2.6;
      rs /= rl; rd /= rl;
      // everything moves away from the car's axis: nothing stays in view of the chase camera
      const co = V > 1 ? ((-(ps - cs) * vd + (pd - cd) * vs) / V >= 0 ? 1 : -1) * (1 + this.rnd() * 3.5) * Math.min(1, V / 12) : 0;
      const ux = V > 1 ? vs / V : 0, uy = V > 1 ? vd / V : 0;
      this.chunk(ps, py, pd, hs, hy, hd, style, col[0], col[1], col[2], seed, vs * tr + rs * ec - uy * co,
        toile ? 3.5 + this.rnd() * 3 + V * 0.05 : (1.0 + this.rnd() * 2.6 + V * 0.07 * leger) * clamp(1.3 - haut / 4, 0.2, 1), vd * tr + rd * ec + ux * co, 24);
    };
    const parts = (L) => (L > 1.7 ? Math.min(4, Math.ceil(L / 1.25 * part)) : 1);
    if (st === 9 || st === 5) { toss(bs, y0 + sy * 0.5, bd, sx * 0.5, sy * 0.5, sz * 0.5); if (st === 5 && this.rnd() < 0.5) this.sparkHit(bs, y0, bd, 0, 0, 3); return; }
    if (Math.min(sx, sy, sz) > 0.9) {
      // a shell: four walls and a roof
      const e = 0.07, nx = parts(sx), nz = parts(sz), ny = sy > 3 ? 2 : 1;
      for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (const sg of [-1, 1]) toss(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + (b + 0.5) * sy / ny, bd + sg * (sz * 0.5 - e), sx / nx * 0.5, sy / ny * 0.5, e);
      for (let a = 0; a < nz; a++) for (let b = 0; b < ny; b++) for (const sg of [-1, 1]) toss(bs + sg * (sx * 0.5 - e), y0 + (b + 0.5) * sy / ny, bd - sz * 0.5 + (a + 0.5) * sz / nz, e, sy / ny * 0.5, sz / nz * 0.5);
      for (let a = 0; a < nx; a++) for (let b = 0; b < Math.min(nz, 2); b++) toss(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + sy - e, bd - sz * 0.5 + (b + 0.5) * sz / Math.min(nz, 2), sx / nx * 0.5, e, sz / Math.min(nz, 2) * 0.5);
      return;
    }
    const nx = parts(sx), ny = parts(sy), nz = Math.min(parts(sz), nx > 1 ? 2 : 4);
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) for (let c = 0; c < nz; c++)
      toss(bs - sx * 0.5 + (a + 0.5) * sx / nx, y0 + (b + 0.5) * sy / ny, bd - sz * 0.5 + (c + 0.5) * sz / nz, sx / nx * 0.5, sy / ny * 0.5, sz / nz * 0.5);
  }
  // Shards, dust, sparks and sound depending on the material.
  effects(o, vs, vd) {
    const T = o.T, s = o.cs, d = o.cd, g = this.groundH(s, d), V = Math.hypot(vs, vd), k = clamp(V / 30, 0.15, 1), snd = this.sound;
    const gros = clamp((o.hs + o.hd) * 0.6, 0.4, 2.5);
    if (T.mat === 'bois') { this.chips(s, g + 0.6, d, Math.floor(6 + gros * 6), [0.36, 0.26, 0.17], vs, vd, 0, /* TREES splinters */ 0.25); this.dust_(s, g + 0.4, d, Math.floor(2 + gros * 2), [0.50, 0.44, 0.36], vs * 0.2, vd * 0.2); }
    else if (T.mat === 'pierre') { this.chips(s, g + 0.4, d, 10, [0.42, 0.39, 0.35], vs, vd); this.dust_(s, g + 0.4, d, 4, [0.55, 0.51, 0.46], vs * 0.2, vd * 0.2); }
    else if (T.mat === 'plante') this.chips(s, g + 0.6, d, 18, [0.06, 0.11, 0.03], vs, vd, 2.5);
    else if (T.mat === 'verre') this.verre(s, g + 1.2, d, 24, vs * 0.4, 3, vd * 0.4);
    else if (T.mat === 'metal') for (let i = 0; i < 8; i++) this.sparkHit(s, g + 0.3 + this.rnd() * 0.5, d, vs * 0.6, vd * 0.6, 3 + V * 0.1);
    if (T.elec) for (let i = 0; i < 26; i++) this.sparkHit(s + (this.rnd() - 0.5) * o.hs * 2, g + 0.5 + this.rnd() * 4, d, vs * 0.3, vd * 0.3, 5);
    if (d > 19.6 && g < -0.1) this.dust_(s, g + 0.3, d, Math.floor(3 + gros * 2), SABLE, vs * 0.3, vd * 0.3);
    if (T.geyser) { this.jets.push({ s, d, y: g, t: 0, dur: 7.5 }); snd.play('vapeur', { gain: 0.55, rate: 0.75 }); }
    // noise
    if (T.m >= 300) snd.event('choc', clamp(0.3 + k * 0.5 * Math.min(1, T.m / 700), 0.3, 0.9));
    else if (this.tSound > 0.05) {
      this.tSound = 0;
      if (T.mat === 'verre') snd.play(this.rnd() < 0.5 ? 'verre_1' : 'verre_2', { gain: 0.4 + 0.4 * k, rate: 0.95 + this.rnd() * 0.2 });
      else snd.play(this.rnd() < 0.5 ? 'choc_leger_1' : 'choc_leger_2', { gain: 0.3 + 0.5 * k, rate: (T.mat === 'metal' ? 1.2 : T.mat === 'toile' ? 0.6 : 0.85) + this.rnd() * 0.15 });
      if (T.m >= 40) snd.play('debris', { gain: 0.2 + 0.3 * k, rate: 0.9 + this.rnd() * 0.3, within: 0.12 });
    }
    if (T.mat === 'verre' && T.m >= 300) snd.play('verre_1', { gain: 0.8, rate: 0.9, within: 0.03 });
  }

  // A palm tree is hit: it leaves the scenery (and the shadow table), topples in the direction of the impact and stays down.
  // >>> TREES a knock too slow to fell the palm: it shakes, sheds a few fronds and keeps a lean, a little more each time
  // (kept for the rest of the drive: the lean comes back when the scenery is rebuilt, see applyBends)
  bend(q, cy, sy, v) {
    const now = performance.now();
    if (now - (q.tBend || -1e9) < 1000) return;      // one knock per contact, not one per frame
    q.tBend = now;
    const bends = this.bends || (this.bends = new Map());
    const th = this.world.road.at(q.s, this._bend || (this._bend = {})).th, k = Math.min(0.35, v * 0.05);
    // the car's direction (along the road cy, across it sy) in the world's axes, where the palm instances live
    const ex = (cy * Math.sin(th) + sy * Math.cos(th)) * k, ez = (cy * Math.cos(th) - sy * Math.sin(th)) * k;
    const b = bends.get(q.k) || { x: 0, z: 0 }, nx = clamp(b.x + ex, -1.6, 1.6), nz = clamp(b.z + ez, -1.6, 1.6);
    const P = this.world.palms; P[q.idx * 8 + 5] += nx - b.x; P[q.idx * 8 + 6] += nz - b.z; this.sale |= 2;
    b.x = nx; b.z = nz; bends.set(q.k, b);
    // a few fronds let go of the standing crown
    const crown = { cs: q.s, cd: q.d, cy: q.y + q.h, b: 0, th: 0, az: Math.atan2(sy, cy), vx: 0, vy: 0, w: 0, sc: q.sc, games: 0 };
    this.detachAll(crown, 1 + Math.min(2, Math.floor(v / 2.5)), 0.35 + v * 0.05);
    this.sound.play('choc_leger_2', { gain: 0.35, rate: 0.75 + this.rnd() * 0.15, within: 0.02 });      // the dull knock of the trunk
  }
  applyBends() {
    if (!this.bends || !this.bends.size) return;
    const P = this.world.palms;
    for (const q of this.palms) { const b = this.bends.get(q.k); if (b && !q.departed) { P[q.idx * 8 + 5] += b.x; P[q.idx * 8 + 6] += b.z; this.sale |= 2; } }
  }
  // <<< TREES
  knockDown(q, cy, sy, v, de = null) {      // de: what hits it (a wreck), otherwise the player's car
    const w = this.world;
    q.departed = true;
    this.goneList.set(q.k, q.s);
    w.palms[q.idx * 8 + 1] = -1e4; this.sale |= 2;
    // promenade rows: the shadow and the planter are read from the table, byte 3 at 0 = felled
    if (q.d === 9.4 || q.d === 17.2) {
      const row = q.d === 9.4 ? 0 : 1, kk = Math.round(q.s / (row ? 21 : 13)), i = (row * 1024 + (((kk % 1024) + 1024) % 1024)) * 4 + 3;
      if (!this.marks.has(q.k)) { this.marks.set(q.k, { i, v: w.palmTable[i], s: q.s }); w.palmTable[i] = 0; this.updateTable(); }
      if (row === 0) for (const o of this.itemList) if (!o.departed && o.type === 'guirlande' && Math.abs(o.cs - q.s) < 9) this.smashIt(o, 0, 0, q.s, q.d);
    }
    // >>> TREES the trunk breaks at the height of the impact, leaves a stump and falls for good (see tomber): no more pivoting in one piece around the foot
    this.fallDown(q, cy, sy, v, de);
    // <<< TREES
    this.score.smash(TYPES.palmTree.pts, TYPES.palmTree.nameStr);
    this.sound.event('choc', clamp(0.35 + v / 60, 0.4, 0.8));
    this.stats.smashed++; this.stats.palmTrees++; this.stats.byType.palmTree = (this.stats.byType.palmTree || 0) + 1;
  }
  // >>> TREES palm trees falling
  // The trunk breaks at bumper height and leaves a jagged stump. At low speed the car pushes it ahead: it tips
  // forward while sliding towards the corner of the bumper, then gets away (hit by the edge, or by a wreck, it pivots on its fibres and tears off
  // as it falls, or stays caught on its stump). Mown down at speed, its foot leaves with what hits it, goes over the hood,
  // the crown stays behind and it falls backwards, moving away from the impact axis.
  // The falling piece is a rigid bar in a vertical plane of heading az: centre of mass (cs, cd, cy), tilt th from vertical,
  // speeds vx (in the plane), vy, vz (across), rotations w (topple), wz (yaw), wphi (roll around itself).
  fallDown(q, cy, sy, v, de) {
    const p = de || this.world.p, rnd = () => this.rnd();
    const hc = clamp(0.45 + (rnd() - 0.5) * 0.14, 0.38, 0.56), hN = hc / q.h;
    const r = -(q.s - p.s) * sy + (q.d - p.d) * cy;                    // trunk's offset from the axis of what hits it
    const cote = Math.abs(r) < 0.06 ? (rnd() < 0.5 ? -1 : 1) : r > 0 ? 1 : -1, edgeMask = Math.min(1, Math.abs(r) / DW);
    const cap = Math.atan2(sy, cy), mowed = v > (de ? 15 : 22) + rnd() * 5;
    // rest shape, as in PALM_VS: from the broken end to the top
    const bow = 0.75 * hN * (1 - hN), cb = Math.cos(q.rot * 5), sb = Math.sin(q.rot * 5), e = Math.pow(hN, 1.7);
    const b0x = q.lx * e + cb * bow, b0z = q.lz * e + sb * bow, ax = q.lx - b0x, ay = q.h - hc, az = q.lz - b0z, L = Math.hypot(ax, ay, az);
    const nq = 1 / Math.hypot(az / L, ax / L, 1 + ay / L);
    // trunk's belly relative to its chord, at mid-length: lying down, it rolls until it sits flat
    const hm = (hN + 1) / 2, em = Math.pow(hm, 1.7), bm = 0.75 * hm * (1 - hm), dvx = q.lx * em + cb * bm - (b0x + ax * 0.5), dvz = q.lz * em + sb * bm - (b0z + az * 0.5);
    const o = { s: q.s, d: q.d, y: q.y, h: q.h, rot: q.rot, lx: q.lx, lz: q.lz, sc: q.sc, hc, L, a: 0.56 * L, b: 0.44 * L, k2: 0.105 * L * L,
      qa: [-az / L * nq, 0, ax / L * nq, (1 + ay / L) * nq], dev: Math.atan2(dvz, dvx), devM: Math.hypot(dvx, dvz), thR: this.world.road.at(q.s, this._a).th, seedOf: rnd(),
      mode: 0, t: 0, az: 0, th: 0.03, w: 0, wPrev: 0, cs: q.s, cd: q.d, cy: q.y + hc + 0.56 * L, vx: 0, vy: 0, vz: 0, wz: 0, phi: 0, wphi: 0,
      flex: 0, vflex: 0, arc: 0, varc: 0, crush: 0, vcrush: 0, targetVal: 0, shake: 1, trail: 0, games: 0, nuts: 0,
      snagged: false, porte: false, plz: 0, plx: 0, pSide: cote, pglisse: 0, tp: 0, rip: 9, groundC: q.y, calme: 0, tChocP: 9, tChocC: 9, chocs: 0, crushed: false, whistle: false, keyBind: 0, pose: false, farAway: false };
    if (mowed) {
      // a pulse at the foot: the centre of mass follows from afar, the crown goes backwards
      const vb = clamp(0.45 * v, 5, 12.5) * (0.85 + 0.3 * rnd()), k = 1 / (1 + o.a * o.a / o.k2);
      o.mode = 1; o.az = cap + Math.PI + cote * (rnd() - 0.35) * 0.5;
      o.vx = -vb * k; o.w = vb * o.a / o.k2 * k; o.vy = 0.8 + 0.085 * v;
      o.vz = (1.0 + 0.09 * v) * (0.45 + 0.5 * edgeMask + 0.4 * rnd()) * cote * (sy * Math.sin(o.az) + cy * Math.cos(o.az));
      o.wz = (rnd() - 0.5) * 0.5;
    } else if (!de && edgeMask < 0.78) {
      // pushed by the player's car: the pivot is on its bumper (plz ahead, plx across) and slides towards the corner
      o.porte = true; o.plz = (q.s - p.s) * cy + (q.d - p.d) * sy; o.plx = r; o.pglisse = (DW + 0.38 - Math.abs(r)) / 0.5;
      o.az = cap + cote * (0.25 + 0.3 * edgeMask + rnd() * 0.3);
      o.w = 0.25 + 0.07 * v; o.rip = 0.95 + rnd() * 0.35;
    } else {
      o.az = cap + cote * (de ? 0.30 + 0.45 * edgeMask + rnd() * 0.25 : 0.8 + rnd() * 0.5);
      o.w = 0.22 + 0.055 * v;
      o.snagged = rnd() < 0.45; o.rip = 0.8 + rnd() * 0.5;
    }
    // a wall where the crown would fall: it falls the other way
    if (this.wallH(q.s + Math.cos(o.az) * q.h * 0.7, q.d + Math.sin(o.az) * q.h * 0.7) >= 1.5) { o.az = -o.az; o.vz = -o.vz; }
    o.vflex = -0.2 * o.w;
    const st = Math.sin(o.th);
    o.cs = q.s + Math.cos(o.az) * o.a * st; o.cd = q.d + Math.sin(o.az) * o.a * st; o.cy = q.y + hc + o.a * Math.cos(o.th);
    if (this.fallen.length >= MAXCHUS) this.fallen.shift();
    this.fallen.push(o);
    this.impactShards(o, cy, sy, v, cote);
  }
  // At the moment of impact: bark plates and splinters from the core, chips, dust; the shaken crown drops leaves, one or two fronds and a few coconuts.
  impactShards(o, cy, sy, v, cote) {
    const rnd = () => this.rnd(), vs = v * cy, vd = v * sy, y0 = o.y + o.hc, k = Math.min(1, v / 12);
    const farAway = Math.abs(o.s - this.world.p.s) > 110;
    if (!farAway) {
      for (let i = 0; i < 9; i++) {
        const an = rnd() * 6.283, bark = i < 5, co = (rnd() < 0.8 ? cote : -cote) * (1.2 + rnd() * 4.5) * k, tr = 0.2 + rnd() * 0.5, g = 0.8 + rnd() * 0.4;
        this.chunk(o.s + Math.cos(an) * 0.2, y0 + (rnd() - 0.4) * 0.5, o.d + Math.sin(an) * 0.2, bark ? 0.05 + rnd() * 0.07 : 0.018 + rnd() * 0.02, bark ? 0.10 + rnd() * 0.16 : 0.16 + rnd() * 0.24, bark ? 0.014 : 0.018 + rnd() * 0.015, 12,
          (bark ? 0.26 : 0.60) * g, (bark ? 0.22 : 0.47) * g, (bark ? 0.17 : 0.28) * g, rnd(), vs * tr - sy * co + Math.cos(an) * 1.5, 1.2 + rnd() * 3.8 + v * 0.05, vd * tr + cy * co + Math.sin(an) * 1.5, 12);
      }
      this.chips(o.s, y0 + 0.1, o.d, 10, [0.30, 0.25, 0.19], vs, vd, 0, 0.25);
      this.chips(o.s, y0 + 0.1, o.d, 9, [0.62, 0.50, 0.31], vs, vd, 0, 0.25);
      this.dust_(o.s, y0, o.d, 4, o.d > 19.6 ? SABLE : DUR, vs * 0.2, vd * 0.2);
      this.detachAll(o, 1 + (rnd() < 0.5 ? 1 : 0), 0.6);
      this.nuts(o, 2 + Math.floor(rnd() * 2), 1.2);
    }
    this.chips(o.s, o.y + o.h, o.d, farAway ? 3 : 11, [0.07, 0.12, 0.03], vs * 0.1, vd * 0.1, 2.2);
    this.sound.play('choc_leger_2', { gain: farAway ? 0.15 : 0.55, rate: 1.5 + rnd() * 0.3, within: 0.02 });       // the cracking wood (the impact itself is played by abattre)
    this.sound.play('debris', { gain: 0.25, rate: 1.1 + rnd() * 0.2, within: 0.1 });
  }
  // Top of the falling trunk (where the crown attaches) and the ground below.
  cime(q, o) {
    const st = Math.sin(q.th);
    o.s = q.cs + Math.cos(q.az) * q.b * st; o.d = q.cd + Math.sin(q.az) * q.b * st; o.y = q.cy + q.b * Math.cos(q.th); o.g = this.groundH(o.s, o.d);
    o.vx = q.vx + q.w * q.b * Math.cos(q.th); o.vy = q.vy - q.w * q.b * st;
    return o;
  }
  // Fronds come off the crown: they glide while swaying, land, then fade.
  detachAll(q, n, force) {
    const c = this.cime(q, this._b), rnd = () => this.rnd(), us = Math.cos(q.az), ud = Math.sin(q.az);
    for (let i = 0; i < n; i++) {
      if (this.fronds.length >= MAXPALMES) this.fronds.shift();
      const an = rnd() * 6.283, sp = (1 + rnd() * 3) * force;
      this.fronds.push({ s: c.s + Math.cos(an) * 1.2, d: c.d + Math.sin(an) * 1.2, y: Math.max(c.y + (rnd() - 0.3) * 1.2, c.g + 0.6), g: c.g,
        vs: us * c.vx * 0.5 + Math.cos(an) * sp, vd: ud * c.vx * 0.5 + Math.sin(an) * sp, vy: c.vy * 0.3 + (1 + rnd() * 3) * force,
        cap: an + (rnd() - 0.5), wcap: (rnd() - 0.5) * 1.6, amp: 0.32 + rnd() * 0.3, om: 2.2 + rnd() * 1.2, ph: rnd() * 6.283, t: 0, tang: 0, rolling: 0,
        sc: q.sc * (0.75 + rnd() * 0.3), lifeOf: 16 + rnd() * 8, pose: false, seedOf: rnd() });
    }
    q.games = Math.min(0.34, q.games + n / 38);
  }
  // Coconuts fall from the crown.
  nuts(q, n, force) {
    const c = this.cime(q, this._b), rnd = () => this.rnd(), us = Math.cos(q.az), ud = Math.sin(q.az);
    for (let i = 0; i < n; i++) {
      const an = rnd() * 6.283, sp = (0.4 + rnd() * 2.2) * force, rr = 0.095 + rnd() * 0.03, isGreen = rnd() < 0.4, g = 0.85 + rnd() * 0.3;
      this.chunk(c.s + Math.cos(an) * 0.3, Math.max(c.y - 0.3, c.g + 0.3), c.d + Math.sin(an) * 0.3, rr, rr, rr, 15, 0.15 * g, (isGreen ? 0.17 : 0.095) * g, (isGreen ? 0.05 : 0.045) * g, rnd(),
        us * c.vx * 0.6 + Math.cos(an) * sp, c.vy * 0.4 + rnd() * 1.6 * force, ud * c.vx * 0.6 + Math.sin(an) * sp, 16);
    }
  }
  // What holds the trunk at (s, d): the ground, a low wall or a railing.
  supportHeight(s, d) {
    let g = this.groundH(s, d);
    if (d > 19.2 || d < -13.4) { const m = this.wallH(s, d); if (m > 0 && m < 1.5) g += m; }
    return g;
  }
  // One step of a trunk's fall.
  stepTrunk(q, h) {
    const us = Math.cos(q.az), ud = Math.sin(q.az), a = q.a, b = q.b, k2 = q.k2;
    if (q.mode === 0) {
      // hinge: the trunk pivots faster and faster on its fibres, at the top of the stump — or on the bumper of the car pushing it
      let ps = q.s, pd = q.d, py = q.y + q.hc, pvs = 0, pvd = 0, released = false;
      if (q.porte) {
        const p = this.world.p, c = this.crash, cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
        q.tp += h;
        if (q.tp > 0.08 && Math.abs(q.plx) < DW + 0.38) q.plx += q.pSide * q.pglisse * h;
        ps = p.s + cy * q.plz - sy * q.plx; pd = p.d + sy * q.plz + cy * q.plx; py = this.groundH(ps, pd) + q.hc; pvs = p.v * cy; pvd = p.v * sy;
        released = c.playerDyn || c.fadePhase || p.v < 1.5 || q.th > q.rip || q.tp > 2.2;
      }
      q.w += G * a * Math.sin(q.th) / (k2 + a * a) * h;
      q.th += q.w * h;
      let st = Math.sin(q.th), ct = Math.cos(q.th);
      const pose = () => { q.cs = ps + us * a * st; q.cd = pd + ud * a * st; q.cy = py + a * ct; q.vx = pvs * us + pvd * ud + a * q.w * ct; q.vz = -pvs * ud + pvd * us; q.vy = -a * q.w * st; };
      const g = this.supportHeight(ps + us * q.L * st, pd + ud * q.L * st) + RAYONS[4];
      if (py + q.L * ct < g && q.w > 0) {
        // the crown touches the ground
        const vi = q.w * q.L * Math.abs(st);
        pose();
        if (vi > 1.4 || !q.crushed) this.chocSol(q, b, vi);
        if (q.snagged) {
          q.th = Math.acos(clamp((g - py) / q.L, -1, 1)); st = Math.sin(q.th); ct = Math.cos(q.th);
          if (vi > 1.4) q.w = -q.w * 0.2; else { q.w = 0; q.mode = 2; }
        } else q.mode = 1;
      } else if (released || (!q.snagged && !q.porte && q.th > q.rip)) q.mode = 1;      // the fibres give way, or the trunk gets away from the car
      pose();
      if (q.mode === 2) q.vx = q.vy = q.vz = 0;
      q.porte = q.porte && q.mode === 0;
      q.keyBind = q.mode === 2 ? 3 : 1;
      return;
    }
    q.vy -= G * h;
    q.cs += (q.vx * us - q.vz * ud) * h; q.cd += (q.vx * ud + q.vz * us) * h; q.cy += q.vy * h;
    q.th += q.w * h; q.az += q.wz * h;
    // supports along the trunk (from the broken end to the crown), plus the stump if it passes over it: impulses, friction, then pushed out of the ground
    let keyBind = 0, impP = 0, rP = 0, impC = 0;                // strongest impacts of this step: foot side, crown side
    for (let it = 0; it < 2; it++) for (let j = 0; j < 6; j++) {
      const st = Math.sin(q.th), ct = Math.cos(q.th);
      let r, g, rad;
      if (j < 5) { r = -a + q.L * j / 4; rad = RAYONS[j]; g = this.supportHeight(q.cs + us * r * st, q.cd + ud * r * st); }
      else {
        if (Math.abs(st) < 0.2) continue;
        const zs = -(q.s - q.cs) * ud + (q.d - q.cd) * us;
        r = ((q.s - q.cs) * us + (q.d - q.cd) * ud) / st;
        if (Math.abs(zs) > 0.34 || r < -a * 0.85 || r > b) continue;
        g = q.y + q.hc - ECLAT * 0.45; rad = 0.19;
      }
      const rx = r * st, ry = r * ct, pen = g + rad - (q.cy + ry);
      if (pen <= 0) continue;
      keyBind |= r < 0 ? 1 : 2;
      const mn = 1 / (1 + rx * rx / k2), pvy = q.vy - q.w * rx;
      if (pvy < 0) {
        const jn = -pvy * mn * (pvy < -1.2 ? (j === 4 ? 1.12 : 1.28) : 1);
        q.vy += jn; q.w -= rx * jn / k2;
        const jt = clamp(-(q.vx + q.w * ry) / (1 + ry * ry / k2), -0.75 * jn, 0.75 * jn);
        q.vx += jt; q.w += ry * jt / k2;
        q.vz += clamp(-q.vz, -0.75 * jn, 0.75 * jn);
        q.wz *= Math.max(0, 1 - jn * 0.25);
        if (r > b * 0.5) impC = Math.max(impC, -pvy); else if (-pvy > impP) { impP = -pvy; rP = r; }
      }
      q.cy += pen * mn; q.th -= rx * pen * mn / k2;
    }
    q.keyBind = keyBind;
    if (impC > 1.4 && q.tChocC > 0.15) this.chocSol(q, b, impC);
    if (impP > 1.4 && q.tChocP > 0.15) this.chocSol(q, rP, impP);
    if (keyBind === 3) {
      // lying down: it slides a little more, then settles
      const f = Math.exp(-h * 3.5);
      q.vx *= f; q.vz *= f; q.wz *= f; q.w *= Math.exp(-h * 1.5);
      if (Math.abs(q.vy) < 0.5 && Math.abs(q.w) * q.L < 0.6 && Math.abs(q.vx) + Math.abs(q.vz) < 0.5) q.calme += h; else q.calme = 0;
      if (q.calme > 0.25) { q.mode = 2; q.vx = q.vy = q.vz = q.w = q.wz = 0; }
    } else q.calme = 0;
  }
  // The trunk hits the ground at distance r from its centre of mass, at speed vi: it bends, the crown crushes, and depending on the ground
  // a spray of dust, sand or water bursts out on both sides. On the crown's first impact: leaves, fronds, coconuts, and whatever was below breaks.
  chocSol(q, r, vi) {
    const p = this.world.p, rnd = () => this.rnd(), us = Math.cos(q.az), ud = Math.sin(q.az), st = Math.sin(q.th);
    const cime = r > q.b * 0.5, fort = clamp(vi / 9, 0.15, 1), dist = Math.abs(q.s - p.s);
    if (cime) q.tChocC = 0; else q.tChocP = 0;
    q.chocs++;
    q.varc += vi * (cime ? 0.012 : 0.007); q.shake = Math.max(q.shake, 0.35 + 0.65 * fort);
    q.wphi += (rnd() - 0.5) * vi * 0.3;
    if (cime) { q.targetVal = 1; q.vcrush += vi * 0.45; }
    if (dist > 110) { q.crushed = true; return; }
    // spray: along the part that touches, thrown to each side of the trunk
    const r0 = cime ? q.b * 0.35 : -q.a, r1 = cime ? q.b + 1.5 * q.sc : -q.a * 0.4;
    const slack = this.surface(q.cs + us * (r0 + r1) * 0.5 * st, q.cd + ud * (r0 + r1) * 0.5 * st) > 0, n = q.chocs > 5 ? 0 : Math.floor((3 + fort * (cime ? 7 : 3)) * (slack ? 1.9 : 1));
    for (let i = 0; i < n; i++) {
      const rr = r0 + (r1 - r0) * rnd(), ps = q.cs + us * rr * st, pd = q.cd + ud * rr * st, g = this.groundH(ps, pd), surf = this.surface(ps, pd);
      const sg = rnd() < 0.5 ? -1 : 1, sp = (1.5 + rnd() * 3.5) * (0.5 + fort), ks = 0.85 + rnd() * 0.3;
      const C = surf === 3 ? [0.80, 0.86, 0.90] : surf === 2 ? MOUILLE : surf === 1 ? SABLE : DUR;
      this.grain(0, ps, g + 0.2, pd, -ud * sg * sp + us * rnd() * 2, 0.4 + rnd() * (surf ? 2.6 : 1.4) * fort, us * sg * sp + ud * rnd() * 2, 0.9 + rnd() * 0.9, (0.35 + rnd() * 0.45) * (0.7 + 0.6 * fort) * (surf ? 1.5 : 1),
        C[0] * ks, C[1] * ks, C[2] * ks, surf ? 0.55 : 0.18, 1.5 + rnd() * 1.2, surf === 3 ? 0.6 : 0.3);
      if (surf) for (let k = 0; k < 5; k++) this.grain(1, ps, g + 0.08, pd, -ud * sg * sp * (0.6 + rnd() * 1.6) + (rnd() - 0.5) * 3, 2 + rnd() * (3 + 7 * fort), us * sg * sp * (0.6 + rnd() * 1.6) + (rnd() - 0.5) * 3,
        0.5 + rnd() * 0.6, surf === 3 ? 0.03 + rnd() * 0.04 : 0.02 + rnd() * 0.025, surf === 3 ? 0.85 : C[0] * 1.1, surf === 3 ? 0.92 : C[1] * 1.1, surf === 3 ? 0.96 : C[2] * 1.1, 0.9, 0, surf === 3 ? 1 : 0.2);
      else if (i % 3 === 0) { const gr = 0.34 + rnd() * 0.12; this.grain(3, ps, g + 0.1, pd, -ud * sg * sp, 1 + rnd() * 2.5, us * sg * sp, 5, 0.02 + rnd() * 0.03, gr, gr * 0.94, gr * 0.86, 1, 0, 0); }
    }
    const gain = clamp(1.1 - dist / 70, 0.12, 0.85) * (0.4 + 0.6 * fort);
    if (cime && !q.crushed) {
      const c = this.cime(q, this._b);
      this.chips(c.s + us * q.sc, c.g + 0.9, c.d + ud * q.sc, 18, [0.07, 0.12, 0.03], us * 3, ud * 3, 2.2);
      this.chips(c.s, c.g + 0.5, c.d, 6, [0.115, 0.085, 0.045], us * 2, ud * 2, 1.8);
      this.detachAll(q, 3 + Math.floor(rnd() * 3), 1);
      this.nuts(q, 3 + Math.floor(rnd() * 3), 1.6); q.nuts = 1;
      this.sound.play('choc_moyen_1', { gain, rate: 0.6 });
      this.sound.play('choc_leger_1', { gain: gain * 0.7, rate: 0.5, within: 0.03 });       // the rustle of the fronds
      this.sound.play('debris', { gain: gain * 0.4, rate: 0.7, within: 0.08 });
      if (dist < 30) this.shakeAmt = Math.max(this.shakeAmt, 0.02 + 0.05 * fort);
    } else {
      this.sound.play(cime ? 'choc_leger_1' : 'choc_moyen_2', { gain: gain * 0.6, rate: cime ? 0.55 : 0.5 + rnd() * 0.1 });
      if (dist < 30) this.shakeAmt = Math.max(this.shakeAmt, 0.03 * fort);
    }
    // whatever was under the trunk breaks too (once, when it comes down)
    if (!q.crushed && (cime || Math.abs(st) > 0.9)) {
      q.crushed = true;
      const bs = q.cs - us * q.a * st, bd = q.cd - ud * q.a * st, lg = q.L * Math.abs(st), sg = st >= 0 ? 1 : -1;
      for (const o of this.itemList) {
        if (o.departed || o.T.wallH || o.T.snagged || !o.lowPart.length) continue;
        const t = ((o.cs - bs) * us + (o.cd - bd) * ud) * sg, perp = Math.abs(-(o.cs - bs) * ud + (o.cd - bd) * us);
        if (t > 1.0 && t < lg + 2 && perp < 0.6 + Math.min(o.hs, o.hd) + (t > lg - 2.5 ? 1.8 : 0)) this.smashIt(o, us * sg * vi * 0.4, ud * sg * vi * 0.4, o.cs - us * sg, o.cd - ud * sg);
      }
    }
  }
  stepChus(dt) {
    const p = this.world.p, L = this.fallen;
    for (let i = L.length - 1; i >= 0; i--) {
      const q = L[i];
      if (q.s < p.s - 170) { L.splice(i, 1); continue; }
      if (q.pose || !(dt > 0)) continue;
      q.t += dt; q.tChocP += dt; q.tChocC += dt;
      if (q.mode < 2) { const n = clamp(Math.ceil(dt / 0.009), 1, 4); for (let k = 0; k < n && q.mode < 2; k++) this.stepTrunk(q, dt / n); }
      if (!Number.isFinite(q.cs + q.cd + q.cy + q.th + q.w + q.az + q.vx + q.vy + q.vz + q.phi)) {
        // safeguard: lay it down on the spot
        if (!Number.isFinite(q.az)) q.az = 0;
        q.th = Math.PI / 2; q.cs = q.s + Math.cos(q.az) * q.a; q.cd = q.d + Math.sin(q.az) * q.a; q.cy = this.groundH(q.cs, q.cd) + 0.25;
        q.vx = q.vy = q.vz = q.w = q.wz = q.wphi = 0; q.phi = 0; q.mode = 2; q.targetVal = 1;
        this.stats.trees = (this.stats.trees || 0) + 1;
      }
      if (q.mode < 2 && q.t > 9) { q.mode = 2; q.vx = q.vy = q.vz = q.w = q.wz = 0; }
      const c = this.cime(q, this._b);
      q.groundC = c.g;
      // the trunk flexes: its end drags when the rotation speeds up and whips when it stops; its middle bends on impacts; then everything vibrates and dampens
      const al = q.mode < 2 ? (q.w - q.wPrev) / dt : 0, nearTo = c.y - c.g < 1.2;
      q.wPrev = q.w;
      q.vflex += ((clamp(-0.016 * al, -0.07, 0.07) - q.flex) * 95 - q.vflex * 6.5) * dt; q.flex = clamp(q.flex + q.vflex * dt, -0.09, nearTo ? 0.004 : 0.09);
      q.varc += (-q.arc * 150 - q.varc * 7) * dt; q.arc = clamp(q.arc + q.varc * dt, -0.03, q.snagged ? 0.014 : 0.005);
      // the crown: it crushes on the ground (with a bounce), quivers after each impact, and its fronds drag in the air during the fall
      q.vcrush += ((q.targetVal - q.crush) * 70 - q.vcrush * 7.5) * dt; q.crush = clamp(q.crush + q.vcrush * dt, 0, 1.4);
      q.shake *= Math.exp(-dt * 2.2);
      const vt = q.mode < 2 ? q.vx * Math.cos(q.th) - q.vy * Math.sin(q.th) + q.w * q.b : 0;
      q.trail += (clamp(vt / 24, -0.5, 0.75) * (1 - Math.min(1, q.crush)) - q.trail) * (1 - Math.exp(-dt * 7));
      if (!q.whistle && vt > 9 && Math.abs(q.s - p.s) < 80) { q.whistle = true; this.sound.play('passage_1', { gain: clamp(0.6 - Math.abs(q.s - p.s) / 140, 0.1, 0.5), rate: 0.5 }); }
      // lying down, it rolls around itself until its belly sits flat, swaying
      if (q.mode > 0 && q.keyBind && Math.abs(Math.sin(q.th)) > 0.8) {
        const psi = q.dev - q.phi - (Math.PI / 2 - q.thR - q.az);
        q.wphi += (-14 * Math.min(1, q.devM / 0.12) * Math.sin(2 * psi) - 3.2 * q.wphi) * dt;
      } else q.wphi *= Math.exp(-dt * 0.5);
      q.phi += q.wphi * dt;
      if (q.mode === 2 && q.t > 2 && Math.abs(q.vflex) + Math.abs(q.varc) + Math.abs(q.wphi) * 0.1 + Math.abs(q.vcrush) * 0.05 + q.shake * 0.1 < 0.004) q.pose = true;
    }
    this.stepPalmes(dt);
  }
  // Loose fronds: fall slowed by the air, swaying, slipping one way then the other; once down, they stay a while then fade.
  stepPalmes(dt) {
    const p = this.world.p, P = this.fronds;
    for (let i = P.length - 1; i >= 0; i--) {
      const f = P[i];
      f.lifeOf -= dt; f.t += dt;
      if (f.lifeOf <= 0 || f.s < p.s - 120 || !Number.isFinite(f.s + f.d + f.y)) { P.splice(i, 1); continue; }
      if (!f.pose) {
        const ph = f.t * f.om + f.ph, k = Math.min(1, f.t * 2.5);
        f.tang = f.amp * k * Math.sin(ph); f.rolling = f.amp * 0.8 * k * Math.cos(ph * 0.83 + 1);
        const fx = Math.cos(f.cap), fz = Math.sin(f.cap), dr = Math.exp(-dt * 1.3);
        f.vs = (f.vs + (fx * f.tang - fz * f.rolling) * 7 * dt) * dr; f.vd = (f.vd + (fz * f.tang + fx * f.rolling) * 7 * dt) * dr;
        f.vy = (f.vy - G * dt) * Math.exp(-dt * 3.2);
        f.s += f.vs * dt; f.d += f.vd * dt; f.y += f.vy * dt; f.cap += f.wcap * dt;
        f.g = this.groundH(f.s, f.d);
        if (f.y <= f.g + 0.14 && f.vy < 0) { f.pose = true; f.y = f.g + 0.14; }
      } else {
        const k = Math.exp(-dt * 7);
        f.tang *= k; f.rolling *= k; f.vs *= k; f.vd *= k;
        f.s += f.vs * dt; f.d += f.vd * dt; f.g = this.groundH(f.s, f.d); f.y += (f.g + 0.05 - f.y) * (1 - k);
      }
    }
  }
  // <<< TREES

  // ---------- pieces ----------
  // A box of half sides (hs along the road, hy in height, hd across), thrown at (vs, vy, vd).
  chunk(s, y, d, hs, hy, hd, style, r, g, b, seed, vs, vy, vd, life) {
    const M = this.M;
    let i = M.n;
    if (i >= MAXM) { i = -1; let lo = 1e9; for (let k = 0; k < MAXM; k++) if (M.rest[k] && M.life[k] < lo) { lo = M.life[k]; i = k; } if (i < 0) return; }
    else M.n++;
    M.s[i] = s; M.y[i] = y; M.d[i] = d; M.v[i * 3] = vs; M.v[i * 3 + 1] = vy; M.v[i * 3 + 2] = vd;
    M.q[i * 4] = 1; M.q[i * 4 + 1] = 0; M.q[i * 4 + 2] = 0; M.q[i * 4 + 3] = 0;
    const k = clamp(4 / Math.max(hs, hy, hd, 0.25), 2, 16) * (0.4 + Math.hypot(vs, vd) / 20);
    for (let j = 0; j < 3; j++) M.w[i * 3 + j] = (this.rnd() - 0.5) * k;
    M.h[i * 3] = hs; M.h[i * 3 + 1] = hy; M.h[i * 3 + 2] = hd;
    M.col[i * 4] = r; M.col[i * 4 + 1] = g; M.col[i * 4 + 2] = b; M.col[i * 4 + 3] = seed;
    M.style[i] = style; M.life[i] = life + this.rnd() * 10; M.rest[i] = 0;
  }
  stepMorceaux(dt) {
    const M = this.M, p = this.world.p;
    for (let i = M.n - 1; i >= 0; i--) {
      M.life[i] -= dt * (M.rest[i] ? 1 : 0.25);
      if (M.life[i] <= 0 || M.s[i] < p.s - 80) {
        const j = --M.n;
        if (i !== j) {
          M.s[i] = M.s[j]; M.d[i] = M.d[j]; M.y[i] = M.y[j]; M.life[i] = M.life[j]; M.rest[i] = M.rest[j]; M.style[i] = M.style[j];
          for (let k = 0; k < 3; k++) { M.v[i * 3 + k] = M.v[j * 3 + k]; M.w[i * 3 + k] = M.w[j * 3 + k]; M.h[i * 3 + k] = M.h[j * 3 + k]; }
          for (let k = 0; k < 4; k++) { M.q[i * 4 + k] = M.q[j * 4 + k]; M.col[i * 4 + k] = M.col[j * 4 + k]; }
        }
        continue;
      }
      if (M.rest[i]) continue;
      const v = i * 3, q = i * 4;
      M.v[v + 1] -= G * dt;
      M.s[i] += M.v[v] * dt; M.y[i] += M.v[v + 1] * dt; M.d[i] += M.v[v + 2] * dt;
      let qw = M.q[q], qx = M.q[q + 1], qy = M.q[q + 2], qz = M.q[q + 3];
      const wx = M.w[v], wy = M.w[v + 1], wz = M.w[v + 2], hw = 0.5 * dt;
      const nw = qw - hw * (wx * qx + wy * qy + wz * qz), nx = qx + hw * (wx * qw + wy * qz - wz * qy), ny = qy + hw * (wy * qw + wz * qx - wx * qz), nz = qz + hw * (wz * qw + wx * qy - wy * qx);
      const nl = 1 / (Math.hypot(nw, nx, ny, nz) || 1);
      qw = M.q[q] = nw * nl; qx = M.q[q + 1] = nx * nl; qy = M.q[q + 2] = ny * nl; qz = M.q[q + 3] = nz * nl;
      // the box's resting height in this orientation
      const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
      const hx = M.h[v], hy = M.h[v + 1], hz = M.h[v + 2];
      const g = this.groundH(M.s[i], M.d[i]), sup = g + Math.abs(r0) * hx + Math.abs(r1) * hy + Math.abs(r2) * hz;
      if (M.y[i] >= sup) continue;
      M.y[i] = sup;
      const vin = -M.v[v + 1];
      if (vin > 0) {
        M.v[v + 1] = vin > 0.9 ? vin * 0.28 : 0;
        M.v[v] *= 0.72; M.v[v + 2] *= 0.72;
        if (vin > 0.9) { M.w[v] = M.w[v] * 0.6 + (this.rnd() - 0.5) * vin * 2; M.w[v + 2] = M.w[v + 2] * 0.6 + (this.rnd() - 0.5) * vin * 2; M.w[v + 1] *= 0.8; }
      }
      if (Math.abs(M.v[v + 1]) < 0.4) {
        // it lies down: its thinnest axis ends up vertical
        const f = Math.exp(-dt * 5); M.v[v] *= f; M.v[v + 2] *= f;
        const k = hx <= hy && hx <= hz ? 0 : hy <= hz ? 1 : 2;
        const ax = k === 0 ? 1 - 2 * (qy * qy + qz * qz) : k === 1 ? 2 * (qx * qy - qw * qz) : 2 * (qx * qz + qw * qy);
        const ay = k === 0 ? r0 : k === 1 ? r1 : r2;
        const az = k === 0 ? 2 * (qx * qz - qw * qy) : k === 1 ? 2 * (qy * qz + qw * qx) : 1 - 2 * (qx * qx + qy * qy);
        const sg = ay >= 0 ? 1 : -1;
        M.w[v] = -az * sg * 9; M.w[v + 1] *= 0.9; M.w[v + 2] = ax * sg * 9;
        if (Math.abs(ay) > 0.996 && Math.hypot(M.v[v], M.v[v + 2]) < 0.2) { M.rest[i] = 1; M.y[i] = g + Math.min(hx, hy, hz); }
      }
    }
  }

  // ---------- particles ----------
  // kind 0 puff, 1 streak (grain, drop), 2 spark, 3 shard. grow: growth (puff) or terminal falling speed (shard). lum: glint in the sun.
  grain(kind, s, y, d, vs, vy, vd, life, size, r, g, b, a, grow = 0, lum = 0) {
    const P = this.Gr;
    if (P.n >= MAXG || (kind === 0 && P.n > MAXG - 300)) return;
    const i = P.n++;
    P.kind[i] = kind; P.pose[i] = 0; P.s[i] = s; P.y[i] = y; P.d[i] = d; P.vs[i] = vs; P.vy[i] = vy; P.vd[i] = vd;
    P.life[i] = P.max[i] = life; P.size[i] = size; P.grow[i] = grow; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a;
    P.rot[i] = this.rnd() * 6.283; P.vrot[i] = (this.rnd() - 0.5) * (kind === 3 ? 18 : 1.2); P.gy[i] = kind === 0 ? this.groundH(s, d) : 0; P.lum[i] = lum;
  }
  sparkHit(s, y, d, bvs, bvd, sp) {
    const an = this.rnd() * 6.283, el = this.rnd() * 1.2, v = sp * (0.35 + this.rnd() * 0.9), hot = 0.5 + this.rnd() * 0.5;
    this.grain(2, s, y, d, bvs * (0.3 + this.rnd() * 0.5) + Math.cos(an) * Math.cos(el) * v, Math.sin(el) * v * 0.9 + 0.6, bvd * (0.3 + this.rnd() * 0.5) + Math.sin(an) * Math.cos(el) * v,
      0.25 + this.rnd() * 0.7, 0.010 + this.rnd() * 0.016, 16 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot, 1);
  }
  verre(s, y, d, n, vs, sp, vd = 0) {
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, v = 0.5 + this.rnd() * sp;
      this.grain(3, s + (this.rnd() - 0.5) * 1.6, y + (this.rnd() - 0.5) * 1.4, d + (this.rnd() - 0.5) * 0.5, vs * (0.6 + this.rnd() * 0.5) + Math.cos(an) * v, 0.5 + this.rnd() * 3.5, vd + Math.abs(Math.sin(an)) * v,
        7 + this.rnd() * 6, 0.016 + this.rnd() * 0.03, 1, 1, 1, 1, 0, 1);
    }
  }
  // leaves (slow fall) or chips, pebbles
  // >>> TREES shard shapes: shape 0 angular shard (pebbles), 0.25 thin splinter (wood); leaves are leaflets (0.4), a little bigger
  chips(s, y, d, n, c, vs, vd, fall = 0, shapeOf = 0) {
    for (let i = 0; i < n; i++) {
      const an = this.rnd() * 6.283, v = 0.5 + this.rnd() * 3.5, k = 0.7 + this.rnd() * 0.6;
      this.grain(3, s + (this.rnd() - 0.5) * 1.2, y + (this.rnd() - 0.5) * 0.8, d + (this.rnd() - 0.5) * 1.2, vs * (0.2 + this.rnd() * 0.6) + Math.cos(an) * v, 1 + this.rnd() * 4, vd * (0.2 + this.rnd() * 0.6) + Math.sin(an) * v,
        6 + this.rnd() * 6, fall ? 0.09 + this.rnd() * 0.11 : shapeOf ? 0.04 + this.rnd() * 0.07 : 0.025 + this.rnd() * 0.045, c[0] * k, c[1] * k, c[2] * k, 1, fall, fall ? 0.4 : shapeOf);
    }
  }
  // <<< TREES
  dust_(s, y, d, n, c, vs, vd, sizeOf = 1) {
    for (let i = 0; i < n; i++) {
      const k = 0.85 + this.rnd() * 0.3;
      this.grain(0, s + (this.rnd() - 0.5) * 1.6 * sizeOf, y + this.rnd() * 0.6 * sizeOf, d + (this.rnd() - 0.5) * 1.6 * sizeOf, vs + (this.rnd() - 0.5) * 3, 0.5 + this.rnd() * 1.6, vd + (this.rnd() - 0.5) * 3,
        0.8 + this.rnd() * 0.8, (0.3 + this.rnd() * 0.35) * sizeOf, c[0] * k, c[1] * k, c[2] * k, 0.20, 0.9 + this.rnd() * 0.7, 0.3);
    }
  }
  stepGrains(dt) {
    const P = this.Gr, F = this.GF;
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      if (P.life[i] <= 0) {
        const j = --P.n;
        if (i !== j) for (let f = 0; f < F.length; f++) { const A = P[F[f]]; A[i] = A[j]; }
        continue;
      }
      if (P.pose[i]) continue;
      const k = P.kind[i];
      if (k === 0) {
        const dr = Math.exp(-dt * 2.2);
        P.vs[i] *= dr; P.vd[i] *= dr; P.vy[i] += (0.25 - P.vy[i]) * (1 - Math.exp(-dt * 1.6));
        P.size[i] += P.grow[i] * dt * (0.35 + 0.65 * P.life[i] / P.max[i]);
        P.s[i] += P.vs[i] * dt; P.y[i] += P.vy[i] * dt; P.d[i] += P.vd[i] * dt;
        continue;
      }
      P.vy[i] -= G * dt * (k === 2 ? 0.75 : 1);
      if (k === 3 && P.grow[i] > 0 && P.vy[i] < -P.grow[i]) { P.vy[i] = -P.grow[i]; const dr = Math.exp(-dt * 1.5); P.vs[i] *= dr; P.vd[i] *= dr; }
      P.s[i] += P.vs[i] * dt; P.y[i] += P.vy[i] * dt; P.d[i] += P.vd[i] * dt; P.rot[i] += P.vrot[i] * dt;
      if (P.vy[i] > 0) continue;
      const g = this.groundH(P.s[i], P.d[i]);
      if (P.y[i] > g + 0.015) continue;
      if (k === 3) { P.y[i] = g + 0.015; P.pose[i] = 1; P.life[i] = Math.min(P.life[i], 9); P.max[i] = P.life[i]; }
      else if (k === 2 && P.vy[i] < -1.5 && P.life[i] > 0.15) { P.y[i] = g + 0.015; P.vy[i] *= -0.4; P.vs[i] *= 0.7; P.vd[i] *= 0.7; P.life[i] *= 0.5; }
      else P.life[i] = 0.0001;
    }
  }

  // ---------- per frame ----------
  frame(dtReel, dt, cam, time) {
    const w = this.world, p = w.p, c = this.crash;
    this.time = time;
    if (this.shakeAmt > 0) { if (cam && !c.cam.on) cam.shake = Math.max(cam.shake, this.shakeAmt); this.shakeAmt = 0; }
    this.camY += ((c.playerDyn ? 0 : this.air ? this.ground0 : this.y) - this.camY) * (1 - Math.exp(-dtReel * 5));
    if (!c.playerDyn && this.y < this.ground0 - this.boggedDown - 0.02) this.stats.subsoil++;
    if (!c.playerDyn) this.sprays(dt);
    this.stepChus(dt); this.stepMorceaux(dt); this.stepGrains(dt);
    // fire hydrant geysers
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.t += dt;
      if (j.t > j.dur || j.s < p.s - 120) { this.jets.splice(i, 1); continue; }
      const k = Math.min(1, (j.dur - j.t) / 1.6);
      j.e = (j.e || 0) + dt * 90 * k;
      while (j.e >= 1) {
        j.e -= 1;
        const an = this.rnd() * 6.283, sp = this.rnd() * 1.3;
        this.grain(1, j.s, j.y + 0.3, j.d, Math.cos(an) * sp, (8.5 + this.rnd() * 3.5) * (0.5 + 0.5 * k), Math.sin(an) * sp, 1.5 + this.rnd() * 0.8, 0.035 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.8, 0, 1);
        if (this.rnd() < 0.22) this.grain(0, j.s + Math.cos(an) * 0.4, j.y + 1 + this.rnd() * 4 * k, j.d + Math.sin(an) * 0.4, Math.cos(an) * 1.5, 1 + this.rnd() * 2, Math.sin(an) * 1.5, 1.0 + this.rnd() * 0.8, 0.5 + this.rnd() * 0.5, 0.80, 0.86, 0.90, 0.32, 1.8, 0.6);
      }
    }
  }
  // Sand sprays behind the wheels, splashes in the water, ruts.
  sprays(dt) {
    const p = this.world.p, v = p.v, surf = this.surf, road = this.world.road;
    if (!surf || this.air || v < 2) { this.orn.fill(NaN); return; }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), g = this.ground0;
    if (surf === 3) {
      this.orn.fill(NaN);
      this.eEau += dt * clamp(v * 5, 8, 90);
      while (this.eEau >= 1) {
        this.eEau -= 1;
        const i = Math.floor(this.rnd() * 4), lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, co = (lx > 0 ? 1 : -1) * (2 + this.rnd() * 5);
        this.grain(1, s, g + 0.1, d, v * cy * (0.3 + this.rnd() * 0.5) - sy * co, 3 + this.rnd() * (4 + v * 0.25), v * sy * (0.3 + this.rnd() * 0.5) + cy * co, 0.5 + this.rnd() * 0.6, 0.03 + this.rnd() * 0.05, 0.85, 0.92, 0.96, 0.8, 0, 1);
        if (this.rnd() < 0.15) this.grain(0, s, g + 0.3, d, v * cy * 0.3 - sy * co * 0.4, 1.5 + this.rnd() * 2.5, v * sy * 0.3 + cy * co * 0.4, 0.6 + this.rnd() * 0.5, 0.4 + this.rnd() * 0.4, 0.80, 0.86, 0.90, 0.24, 1.4, 0.6);
      }
      return;
    }
    const C = surf === 2 ? MOUILLE : SABLE;
    this.eSable += dt * 46 * clamp(v / 22, 0.15, 1) * (1 + Math.min(1.5, Math.abs(this.vLacet) * 1.2));
    while (this.eSable >= 1) {
      this.eSable -= 1;
      const i = Math.abs(this.skids) > 0.1 && this.rnd() < 0.35 ? Math.floor(this.rnd() * 2) : 2 + Math.floor(this.rnd() * 2);
      const lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, k = 0.85 + this.rnd() * 0.3, co = this.skids * 9;
      this.grain(0, s, g + 0.12, d, v * cy * 0.18 + (this.rnd() - 0.5) * 1.5 + sy * co, 0.8 + this.rnd() * 1.8, v * sy * 0.18 + (this.rnd() - 0.5) * 1.5 - cy * co,
        0.55 + this.rnd() * 0.6, 0.22 + this.rnd() * 0.25, C[0] * k, C[1] * k, C[2] * k, 0.42, 1.6 + this.rnd(), 0.3);
      for (let j = 0; j < 2; j++) this.grain(1, s, g + 0.08, d, v * cy * (0.05 + this.rnd() * 0.3) + (this.rnd() - 0.5) * 3 + sy * co, 1.5 + this.rnd() * (2.5 + v * 0.08), v * sy * (0.05 + this.rnd() * 0.3) + (this.rnd() - 0.5) * 3 - cy * co,
        0.35 + this.rnd() * 0.4, 0.018 + this.rnd() * 0.02, C[0] * 1.1, C[1] * 1.1, C[2] * 1.1, 0.9, 0, 0.2);
    }
    // rear wheel ruts (absolute coordinates: they don't move when the scenery is rebuilt)
    for (let i = 2; i < 4; i++) {
      const lx = ROUES[i][0], lz = ROUES[i][1], s = p.s + lz * cy - lx * sy, d = p.d + lz * sy + lx * cy, a = road.at(s, this._a);
      const x = a.x + Math.cos(a.th) * d, z = a.z - Math.sin(a.th) * d, y = this.groundH(s, d) + 0.012, o = (i - 2) * 3, O = this.orn;
      const dd = Math.hypot(x - O[o], z - O[o + 2]);
      if (!(dd < 4)) { O[o] = x; O[o + 1] = y; O[o + 2] = z; continue; }
      if (dd < 0.8) continue;
      const q = this.orHead * 8, R = this.Or;
      R[q] = O[o]; R[q + 1] = O[o + 1]; R[q + 2] = O[o + 2]; R[q + 3] = 0.25; R[q + 4] = x; R[q + 5] = y; R[q + 6] = z; R[q + 7] = surf === 2 ? 0.8 : 0.62;
      this.orHead = (this.orHead + 1) % MAXO; if (this.nOr < MAXO) this.nOr++;
      O[o] = x; O[o + 1] = y; O[o + 2] = z;
    }
  }

  // ---------- rendering: the car ----------
  // Height and tilt of the player's car (entry in main.js's draw list).
  decorateIt(e) {
    if (this.crash.playerDyn) return;
    e.y = this.y; e.pitch += this.pitch; e.roll += this.roll; e.heading += this.skids; e.yawRel += this.skids;
  }
  // Extra heading for the camera: beyond the usual steering, it turns with the car.
  capCamera(y = this.world.p.yaw) { const e = Math.abs(y) - 0.30; return this.crash.playerDyn || e <= 0 ? 0 : Math.sign(y) * e * 0.62; }
  shared(pr) { pr.set('uSmashed', this.crash.playerDyn ? 0 : this.y, this.crash.playerDyn ? 0 : this.ombre, 0, 0); pr.set('uHoles', this.holes); }

  // ---------- rendering: pieces, fallen palm trees, particles ----------
  initGL() {
    const gl = this.gl;
    this.pM = new Program(gl, MORCEAU_VS, MORCEAU_FS, 'pieces');
    this.pG = new Program(gl, GRAIN_VS, GRAIN_FS, 'sprays and shards');
    this.pO = new Program(gl, ORNIERE_VS, ORNIERE_FS, 'ruts');
    const inst = (first, n, stride) => { const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let i = 0; i < n; i++) { gl.enableVertexAttribArray(first + i); gl.vertexAttribPointer(first + i, 4, gl.FLOAT, false, stride * 4, i * 16); gl.vertexAttribDivisor(first + i, 1); } return ib; };
    // cube: 6 faces, position and normal
    const cv = [], F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (const n of F) {
      const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) cv.push(n[0] + u[0] * a + v[0] * b, n[1] + u[1] * a + v[1] * b, n[2] + u[2] * a + v[2] * b, n[0], n[1], n[2]);
    }
    let va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    this.mVao = { va, ib: inst(2, 5, MSTR) };
    const quad = (n, stride) => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      return { va: v, ib: inst(1, n, stride) };
    };
    this.gVao = quad(4, GSTR);
    this.oVao = quad(2, 8);
    // >>> TREES ground shadows of felled palm trees
    this.pS = new Program(gl, OMBRE_VS, OMBRE_FS, 'felled palm shadows');
    this.sVao = quad(5, OSTR);
    // <<< TREES
    // fallen palm trees: the scenery palm mesh, with an extra fall attribute
    const m = palmMesh(), FL = 4;
    va = gl.createVertexArray();
    gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
    for (const [loc, size, off] of [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 1, 8]]) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 9 * FL, off * FL); }
    // >>> TREES seven instance attributes (see PALM_VS); we keep enough to draw a lone stump and a lone frond
    const pib = inst(4, 7, PSTR);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
    this.pVao = { va, ib: pib, n: m.idx.length, nTrunk: m.nTrunk, frond: m.frond };
    // <<< TREES
    gl.bindVertexArray(null);
  }
  // Fills the particle buffer for a group: 0 opaque shards, 1 puffs and streaks, 2 sparks.
  fillIn(grp) {
    const P = this.Gr, B = this.gBuf, road = this.world.road, a = this._a, ox = this.world.origin.x, oz = this.world.origin.z;
    let n = 0;
    for (let i = 0; i < P.n; i++) {
      const k = P.kind[i];
      if ((grp === 0 && k !== 3) || (grp === 1 && k > 1) || (grp === 2 && k !== 2)) continue;
      road.at(P.s[i], a);
      const ct = Math.cos(a.th), st = Math.sin(a.th), o = n++ * GSTR, lf = P.life[i] / P.max[i];
      B[o] = a.x + ct * P.d[i] - ox; B[o + 1] = P.y[i]; B[o + 2] = a.z - st * P.d[i] - oz;
      B[o + 3] = k === 3 ? P.size[i] * Math.min(1, P.life[i]) : P.size[i];
      B[o + 4] = P.r[i]; B[o + 5] = P.g[i]; B[o + 6] = P.b[i];
      B[o + 7] = k === 0 ? P.a[i] * Math.min(1, lf * 2.5) * Math.min(1, (1 - lf) * 8 + 0.2) : k === 3 ? 1 : P.a[i] * Math.min(1, lf * 3);
      if (k === 1 || k === 2) { const f = k === 2 ? 0.030 : 0.022; B[o + 8] = (st * P.vs[i] + ct * P.vd[i]) * f; B[o + 9] = P.vy[i] * f; B[o + 10] = (ct * P.vs[i] - st * P.vd[i]) * f; }
      else { B[o + 8] = P.rot[i]; B[o + 9] = P.gy[i]; B[o + 10] = (i * 0.618) % 1; }
      B[o + 11] = 0; B[o + 12] = k; B[o + 13] = P.lum[i]; B[o + 14] = 0; B[o + 15] = 0;
    }
    return n;
  }
  // Opaque pass, right after the scenery: pieces, fallen palm trees, shards.
  drawSolid(setCommon, pPalm) {
    const gl = this.gl, M = this.M, w = this.world, road = w.road, a = this._a, ox = w.origin.x, oz = w.origin.z;
    if (M.n) {
      const B = this.mBuf;
      for (let i = 0; i < M.n; i++) {
        const o = i * MSTR;
        road.at(M.s[i], a);
        B[o] = a.x + Math.cos(a.th) * M.d[i] - ox; B[o + 1] = M.y[i]; B[o + 2] = a.z - Math.sin(a.th) * M.d[i] - oz; B[o + 3] = a.th;
        B[o + 4] = M.q[i * 4 + 1]; B[o + 5] = M.q[i * 4 + 2]; B[o + 6] = M.q[i * 4 + 3]; B[o + 7] = M.q[i * 4];
        B[o + 8] = M.h[i * 3]; B[o + 9] = M.h[i * 3 + 1]; B[o + 10] = M.h[i * 3 + 2]; B[o + 11] = M.style[i];
        B[o + 12] = M.col[i * 4]; B[o + 13] = M.col[i * 4 + 1]; B[o + 14] = M.col[i * 4 + 2]; B[o + 15] = M.col[i * 4 + 3];
        B[o + 16] = M.s[i]; B[o + 17] = M.d[i]; B[o + 18] = M.rest[i] ? Math.min(1, M.life[i] / 0.6) : 1; B[o + 19] = 0;
      }
      setCommon(this.pM);
      gl.bindVertexArray(this.mVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.mVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, M.n * MSTR), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, M.n);
    }
    // >>> TREES felled palm trees: the trunk and its crown, the stump, the loose fronds
    if (this.fallen.length || this.fronds.length) this.drawFallen(setCommon, pPalm);
    // <<< TREES
    if (this.Gr.n) {
      const n = this.fillIn(0);
      if (n) {
        setCommon(this.pG);
        gl.bindVertexArray(this.gVao.va);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.gVao.ib); gl.bufferData(gl.ARRAY_BUFFER, this.gBuf.subarray(0, n * GSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n);
      }
    }
    gl.bindVertexArray(null);
  }
  // >>> TREES
  // Felled palm trees, with the scenery palms' mesh and shader: three instanced draws (trunk and crown, stump, loose frond).
  drawFallen(setCommon, pPalm) {
    const gl = this.gl, w = this.world, road = w.road, a = this._a, ox = w.origin.x, oz = w.origin.z, B = this.aBuf, L = this.fallen, P = this.fronds, V = this.pVao;
    const q1 = this._q1, q2 = this._q2, q3 = this._q3;
    setCommon(pPalm);
    gl.bindVertexArray(V.va);
    gl.bindBuffer(gl.ARRAY_BUFFER, V.ib);
    if (L.length) {
      for (let i = 0; i < L.length; i++) {
        const q = L[i], o = i * PSTR;
        road.at(q.s, a);
        let ct = Math.cos(a.th), st = Math.sin(a.th);
        B[o] = a.x + ct * q.d - ox; B[o + 1] = q.y; B[o + 2] = a.z - st * q.d - oz; B[o + 3] = q.h;
        B[o + 4] = q.rot; B[o + 5] = q.lx; B[o + 6] = q.lz; B[o + 7] = q.sc;
        // orientation: straighten the piece's axis, it rolls around itself, then it topples in the plane of the fall
        const us = Math.cos(q.az), ud = Math.sin(q.az), ux = st * us + ct * ud, uz = ct * us - st * ud, sh = Math.sin(q.th * 0.5), cp = Math.cos(q.phi), sp = Math.sin(q.phi);
        q1[0] = uz * sh; q1[1] = 0; q1[2] = -ux * sh; q1[3] = Math.cos(q.th * 0.5);
        q2[0] = 0; q2[1] = Math.sin(q.phi * 0.5); q2[2] = 0; q2[3] = Math.cos(q.phi * 0.5);
        qmul(q1, qmul(q2, q.qa, q3), q3);
        B[o + 8] = ux * cp - uz * sp; B[o + 9] = ux * sp + uz * cp; B[o + 10] = 1; B[o + 11] = q.groundC;
        B[o + 12] = q3[0]; B[o + 13] = q3[1]; B[o + 14] = q3[2]; B[o + 15] = q3[3];
        const sth = Math.sin(q.th), bs = q.cs - us * q.a * sth, bd = q.cd - ud * q.a * sth;
        road.at(bs, a); ct = Math.cos(a.th); st = Math.sin(a.th);
        B[o + 16] = a.x + ct * bd - ox; B[o + 17] = q.cy - q.a * Math.cos(q.th); B[o + 18] = a.z - st * bd - oz; B[o + 19] = q.hc;
        B[o + 20] = q.flex; B[o + 21] = q.crush; B[o + 22] = q.shake; B[o + 23] = q.trail;
        B[o + 24] = q.games; B[o + 25] = q.seedOf; B[o + 26] = q.nuts; B[o + 27] = q.arc;
      }
      gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, L.length * PSTR), gl.DYNAMIC_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, V.n, gl.UNSIGNED_SHORT, 0, L.length);
      for (let i = 0; i < L.length; i++) B[i * PSTR + 10] = 2;
      gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, L.length * PSTR), gl.DYNAMIC_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, V.nTrunk, gl.UNSIGNED_SHORT, 0, L.length);
    }
    if (P.length) {
      const m = V.frond, cx = Math.cos(m.az), cz = Math.sin(m.az);
      for (let i = 0; i < P.length; i++) {
        const f = P[i], o = i * PSTR;
        road.at(f.s, a);
        const ct = Math.cos(a.th), st = Math.sin(a.th), dl = (m.az - Math.PI / 2 + a.th + f.cap) * 0.5, st2 = Math.sin(f.tang * 0.5), sr = Math.sin(f.rolling * 0.5);
        B[o] = m.centreOf[0]; B[o + 1] = m.centreOf[1]; B[o + 2] = m.centreOf[2]; B[o + 3] = 1;
        B[o + 4] = 0; B[o + 5] = 0; B[o + 6] = 0; B[o + 7] = f.sc;
        B[o + 8] = 0; B[o + 9] = 0; B[o + 10] = 3; B[o + 11] = f.g;
        // yaw (its heading), then pitch around its crosswise axis and roll around its midrib
        q1[0] = 0; q1[1] = Math.sin(dl); q1[2] = 0; q1[3] = Math.cos(dl);
        q2[0] = -cz * st2; q2[1] = 0; q2[2] = cx * st2; q2[3] = Math.cos(f.tang * 0.5);
        qmul(q1, q2, q2);
        q3[0] = cx * sr; q3[1] = 0; q3[2] = cz * sr; q3[3] = Math.cos(f.rolling * 0.5);
        qmul(q2, q3, q3);
        B[o + 12] = q3[0]; B[o + 13] = q3[1]; B[o + 14] = q3[2]; B[o + 15] = q3[3];
        B[o + 16] = a.x + ct * f.d - ox; B[o + 17] = f.y; B[o + 18] = a.z - st * f.d - oz; B[o + 19] = 0;
        B[o + 20] = Math.min(1, f.lifeOf / 1.5); B[o + 21] = 0; B[o + 22] = f.pose ? 0 : 0.5; B[o + 23] = 0;
        B[o + 24] = 0; B[o + 25] = f.seedOf; B[o + 26] = 0; B[o + 27] = 0;
      }
      gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, P.length * PSTR), gl.DYNAMIC_DRAW);
      gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, m.debut * 2, P.length);
    }
  }
  // <<< TREES
  // >>> TREES
  // Ground shadows of felled palm trees (the sun is low, they are long): the stump, the trunk falling then resting, the crown.
  // Ribbons laid on the ground and cut at the kerbs; each point casts its shadow at (height / tangent of the sun) from it.
  shadowData() {
    const w = this.world, p = w.p, road = w.road, a = this._a, sun = w.sun, B = this.sBuf, ox = w.origin.x, oz = w.origin.z;
    const hz = Math.hypot(sun[0], sun[2]), tanEl = sun[1] / hz, k = 1 / tanEl, T = this._t || (this._t = []);
    if (!(tanEl > 0.02)) return 0;
    let n = 0;
    const pen = (h) => h * k * 0.0093 + 0.03;                       // penumbra, as for standing palm trees
    // ribbon from (s0, d0) to (s1, d1): half widths l0 and l1, strengths f0 and f1; shape 1: the whole round spot, cut into sections
    const ribbon = (s0, d0, s1, d1, l0, l1, f0, f1, shapeOf, seedOf) => {
      T.length = 0; T.push(0, 1);
      const K = Math.min(5, 1 + Math.floor(Math.hypot(s1 - s0, d1 - d0) / 9));
      for (let i = 1; i < K; i++) T.push(i / K);
      for (const dc of [7.6, 7.75, -7.6, -7.75, 19.2, 19.3]) { const t = (dc - d0) / (d1 - d0); if (t > 0.002 && t < 0.998) T.push(t); }
      T.sort((x, y) => x - y);
      for (let i = 0; i + 1 < T.length && n < MAXOMBRES; i++) {
        const ta = T[i], tb = T[i + 1];
        if (tb - ta < 1e-4) continue;
        const o = n++ * OSTR, sa = s0 + (s1 - s0) * ta, da = d0 + (d1 - d0) * ta, sb = s0 + (s1 - s0) * tb, db = d0 + (d1 - d0) * tb;
        road.at(sa, a);
        B[o] = a.x + Math.cos(a.th) * da - ox; B[o + 1] = this.groundH(sa, da) + 0.015; B[o + 2] = a.z - Math.sin(a.th) * da - oz; B[o + 3] = l0 + (l1 - l0) * ta;
        B[o + 12] = sa; B[o + 13] = da; B[o + 14] = a.th; B[o + 15] = 0;
        road.at(sb, a);
        B[o + 4] = a.x + Math.cos(a.th) * db - ox; B[o + 5] = this.groundH(sb, db) + 0.015; B[o + 6] = a.z - Math.sin(a.th) * db - oz; B[o + 7] = l0 + (l1 - l0) * tb;
        B[o + 8] = f0 + (f1 - f0) * ta; B[o + 9] = f0 + (f1 - f0) * tb; B[o + 10] = shapeOf; B[o + 11] = seedOf;
        B[o + 16] = ta * 2 - 1; B[o + 17] = tb * 2 - 1; B[o + 18] = 0; B[o + 19] = 0;
      }
    };
    for (const q of this.fallen) {
      if (Math.abs(q.s - p.s) > 150 || q.d < 0) continue;
      const c = Math.cos(q.thR), s_ = Math.sin(q.thR), shx = sun[0] / hz, shz = sun[2] / hz;
      const ld = shx * c - shz * s_, ls = shx * s_ + shz * c;        // sun direction in the road's frame: towards the sea, forwards
      // stump
      const hs = q.hc + ECLAT * 0.4;
      ribbon(q.s, q.d, q.s - ls * hs * k, q.d - ld * hs * k, 0.24, 0.24 + pen(hs) * 0.5, 0.9, 0.75, 0, 0);
      // trunk: from the broken end to the top
      const us = Math.cos(q.az), ud = Math.sin(q.az), st = Math.sin(q.th), ct = Math.cos(q.th);
      const bs = q.cs - us * q.a * st, bd = q.cd - ud * q.a * st, ts = q.cs + us * q.b * st, td = q.cd + ud * q.b * st;
      let h0 = Math.max(0, q.cy - q.a * ct - this.groundH(bs, bd)), h1 = Math.max(0, q.cy + q.b * ct - this.groundH(ts, td));
      h0 = Math.max(0, q.cy - q.a * ct - this.groundH(bs - ls * h0 * k, bd - ld * h0 * k)); h1 = Math.max(0, q.cy + q.b * ct - this.groundH(ts - ls * h1 * k, td - ld * h1 * k));
      // half width of a cylinder's shadow: its edge lies along the direction perpendicular to the axis and to the sun
      const ce = 1 / Math.hypot(1, tanEl), Ss = ls * ce, Sy = tanEl * ce, Sd = ld * ce, As = us * st, Ay = ct, Ad = ud * st;
      let nx = Ay * Sd - Ad * Sy, ny = Ad * Ss - As * Sd, nz = As * Sy - Ay * Ss;
      const nl = Math.hypot(nx, ny, nz);
      let widthOf = 0.15;
      if (nl > 1e-3) {
        nx /= nl; ny /= nl; nz /= nl;
        const gs = nx - Ss * ny / Sy, gd = nz - Sd * ny / Sy, as = As - Ss * Ay / Sy, ad = Ad - Sd * Ay / Sy, al = Math.hypot(as, ad);
        if (al > 1e-3) widthOf = clamp(0.15 * Math.abs(gs * ad - gd * as) / al, 0.13, 1.3);
      }
      const p0 = pen(h0), p1 = pen(h1);
      ribbon(bs - ls * h0 * k, bd - ld * h0 * k, ts - ls * h1 * k, td - ld * h1 * k, widthOf * 1.25 + p0 * 0.5, widthOf + p1 * 0.5, 0.92 * Math.min(1, 0.30 / p0), 0.92 * Math.min(1, 0.30 / p1), 0, 0);
      // crown: a stretched spot in the sun's direction, longer the more upright the crown is
      const hC = q.cy + (q.b + 0.4 * q.sc) * ct - this.groundH(ts, td), rv = q.sc * (2.3 * ct * ct + 1.25 * st * st) * (1 - 0.2 * Math.min(1, q.crush));
      const lo = Math.max(0, hC - rv), hi = Math.max(0.3, hC + rv), hm = (lo + hi) * 0.5, lr = (hi - lo) * 0.5 * k + 2.4 * q.sc, pc = pen(hm);
      const cs = ts + us * 0.4 * q.sc * st - ls * hm * k, cd = td + ud * 0.4 * q.sc * st - ld * hm * k, f = 0.84 * Math.min(1, 0.30 / pc) * (1 - q.games);
      ribbon(cs + ls * lr, cd + ld * lr, cs - ls * lr, cd - ld * lr, 2.9 * q.sc, 2.9 * q.sc, f, f, 1, q.seedOf);
    }
    return n;
  }
  // <<< TREES
  // Effects pass, before the crash ones: ruts, puffs and streaks, sparks. Leaves the GL state as it found it.
  drawEffects(setCommon) {
    const gl = this.gl, P = this.Gr;
    /* >>> TREES */ const nShadows = this.fallen.length ? this.shadowData() : 0; /* <<< TREES */
    if (!this.nOr && !P.n && /* TREES */ !nShadows) return;
    const ox = this.world.origin.x, oz = this.world.origin.z;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(false);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    // >>> TREES shadows of felled palm trees: they darken the ground already drawn
    if (nShadows) {
      gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      setCommon(this.pS);
      gl.bindVertexArray(this.sVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.sVao.ib); gl.bufferData(gl.ARRAY_BUFFER, this.sBuf.subarray(0, nShadows * OSTR), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, nShadows);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    }
    // <<< TREES
    if (this.nOr) {
      const R = this.Or, B = this.oBuf;
      for (let i = 0; i < this.nOr; i++) { const k = i * 8; B[k] = R[k] - ox; B[k + 1] = R[k + 1]; B[k + 2] = R[k + 2] - oz; B[k + 3] = R[k + 3]; B[k + 4] = R[k + 4] - ox; B[k + 5] = R[k + 5]; B[k + 6] = R[k + 6] - oz; B[k + 7] = R[k + 7]; }
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      setCommon(this.pO);
      gl.bindVertexArray(this.oVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.oVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, this.nOr * 8), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.nOr);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (P.n) {
      let tied = false;
      for (let grp = 1; grp < 3; grp++) {
        const n = this.fillIn(grp);
        if (!n) continue;
        if (!tied) { setCommon(this.pG); gl.bindVertexArray(this.gVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.gVao.ib); tied = true; }
        if (grp === 2) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        gl.bufferData(gl.ARRAY_BUFFER, this.gBuf.subarray(0, n * GSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n);
      }
    }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }
}
