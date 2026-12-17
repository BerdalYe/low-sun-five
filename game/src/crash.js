// Crash mode: real collisions, crashed cars as rigid bodies, crumpled metal, effects, slow motion and crash camera.
// Everything lives here (and in crash_phys.js, crash_cam.js, sh_fx.js); existing files only call this module through small "CRASH" blocks.
import { Program } from './glx.js';
import { FX_VS, FX_FS, SKID_VS, SKID_FS, DEB_VS, DEB_FS } from './sh_fx.js';
import { CAR_PAINTS, CFG, JCT, jctDist } from './world.js';
import { G, HL, HW, FL, FW, HC, BOXY, BOXH, WALL, WHEELS, mkRigid, drift, setUpright, integrate, resolve, resolveFixe, obb, energy, lowest, contacts, overlap, dentDepth, dentRadius } from './crash_phys.js';
import { CrashCam } from './crash_cam.js';
import { GpuParticles } from './gpart.js';

const SERIEUX = 4.0;                             // closing speed (m/s) from which it is a real crash
const RALENTI = 6.5;                             // from here: slow motion and a camera cut
// GRIP: the player's car takes a firm bump or a side swipe from another car and keeps going (it pushes, sparks, loses a little speed);
// it only loses control beyond this closing speed (m/s): 7 nose or tail first (25 km/h), up to 9 side-on (32 km/h)
const GRIP_HEAD = 7.0, GRIP_SIDE = 9.0;
const holds = (sev, h) => sev < GRIP_HEAD + (GRIP_SIDE - GRIP_HEAD) * h.ny * h.ny;
const KF = 1.0e6, KR = 0.8e6, KSIDE = 1.6e6;     // stiffness of the crumple zones (N/m)
// >>> EFFECTS more kinds of particles (see sh_fx.js): a fourth attribute per instance, three more fields, more debris
const MAXP = 3200, PSTR = 16, MAXSK = 1700, MAXD = 250, DSTR = 16;
const PF = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux', 'kind', 'hits', 'gy', 'typ', 'heat', 'seed', 'ech'];
// draw group of each particle kind: 0 opaque (glass, flakes, drops), 1 glows, 2 ground shockwaves, 3 smoke and flames, 4 sparks and flashes
const GRP = [4, 0, 0, 3, 3, 0, 4, 2, 1];
const FUM_MAX = [60, 85, 110, 150];              // puffs allowed by priority: tyres and dust, steam, black smoke, fireball
const FLAMMES_MAX = 120;                         // flames at once
const COUV_MAX = 3.4;                            // tolerated smoke overlap, in full screens: beyond it the puffs get lighter
const MAX_DENTS = 12;                           // dents kept per car (the shaders read as many: uDents, uDentR)
const P_BOUM = 0.45, P_FEU = 0.66;              // (a few more explosions than originally: 0.30 and 0.52)              // fate of a crash, drawn at its start: below P_BOUM it can end in an explosion, below P_FEU in a plain fire
const ORANGE = [1.0, 0.30, 0.03], ROUGE = [0.80, 0.035, 0.02], CHROME = [0.55, 0.56, 0.58], NOIR = [0.035, 0.035, 0.04], APPRET = [0.40, 0.40, 0.38];
// <<< EFFECTS
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrapAround = (y) => Math.atan2(Math.sin(y), Math.cos(y));      // TWO WAYS: a heading wrapped between -π and π
const laneD = (lane) => (lane === 0 ? 1.95 : lane === 1 ? 5.45 : -1.95);

// A car's damage state, in its own frame (x to the right, y up, z forward, origin on the ground under the centre).
// It is the only source: the ray-traced cars' shader reads it through carUniforms(), another renderer can read it through damageOf().
const mkDamage = () => ({
  any: false,
  front: 0, rear: 0,            // shortening of the front (0 to 0.60 m, zone z > 1.10) and of the rear (0 to 0.34 m, zone z < -1.68)
  fBias: 0, rBias: 0,           // -1 impact offset to the left … +1 to the right
  roof: 0,                      // roof sag (m)
  hood: 0, trunk: 0,            // hood and trunk buckling, 0 to 1
  dents: [],                    // up to MAX_DENTS dents { x, y, z, w depth (m), r spread (m²) }
  glass: 0,                     // the worst window (0 intact, 1 cracked, 2 gone); the detail is in win
  win: [0, 0, 0, 0],            // each window: windscreen, rear window, left windows, right windows (same values)
  lamps: 0,                     // broken lights: 1 left tail light, 2 right, 4 left headlight, 8 right
  // panels whose latch has given way: angle (rad) and angular speed. Doors (hinge at the front), hood (hinge at the windscreen)
  porte: [0, 0], porteW: [0, 0], porteOn: [0, 0], capot: 0, hoodW: 0, hoodOn: 0,
  ray: [],                      // scratches on metal that scraped: { s side (-1, 1), y height, z0, z1 extent, k strength 0 to 1 }, at most four
  bumpF: 0, bumpR: 0,           // bumpers: 0 in place, 0 to 1 hanging, 2 torn off
  hangF: 1, hangR: 1,           // side that hangs: -1 left, +1 right
  tF: 0, tR: 0,                 // time before a hanging bumper falls off
  wheels: [0, 0, 0, 0],         // bent wheel, 0 to 1: FL, FR, RL, RR
  steam: 0, leak: 0, puddles: 0, // seconds of steam and leaking left
  // parts gone for good (1 = torn off); torn-off bumpers are bumpF and bumpR at 2
  parts: { wheels: [0, 0, 0, 0], hood: 0, trunk: 0, doors: [0, 0], mirrors: [0, 0] }      // wheels FL, FR, RL, RR; doors and mirrors left, right
});

// Kinds of loose parts, and their box in the car's frame: centre (origin on the ground under the car's centre) and half sides.
// For a part that comes in pairs, the centre given is the right or front one: x (or z) changes sign for the other.
export const PIECES = [
  { nameStr: 'eclat' },
  { nameStr: 'roue', c: [0.83, 0.335, 1.40], h: [0.11, 0.335, 0.335] },          // the axle is the x axis; exact centres in WHEELS
  { nameStr: 'capot', c: [0, 0.88, 1.62], h: [0.74, 0.02, 0.62] },
  { nameStr: 'coffre', c: [0, 0.90, -2.02], h: [0.70, 0.02, 0.30] },
  { nameStr: 'porte', c: [0.93, 0.70, -0.02], h: [0.03, 0.42, 0.55] },
  { nameStr: 'parechoc', c: [0, 0.455, 2.38], h: [0.93, 0.05, 0.055] },
  { nameStr: 'retro', c: [1.0, 1.0, 0.62], h: [0.06, 0.05, 0.08] },
];

export class Crash {
  constructor({ gl, world, sound, Q }) {
    this.gl = gl; this.world = world; this.sound = sound;
    this.bot = Q.get('crashbot') || '';
    this.dense = Q.get('trafic') === 'dense';      // testing only, see denseTraffic()
    this.on = Q.get('mode') !== 'normal' || !!this.bot;
    this.seed = 20261128;
    this.nextId = 1;
    this.pb = this.mkBody('joueur');
    this.bodies = [];
    this.parkedGone = new Set();
    this.playerDyn = false;
    this.ts = 1; this.slowHold = 0; this.slowTarget = 0.2; this.slowRun = 0;
    this.fade = 0; this.fadePhase = 0;
    this.tDyn = 0; this.tReal = 0; this.calm = 0; this.softT = 0; this.sndT = 0; this.tSim = 0;
    this.shakeReq = 0; this.dtCur = 1 / 120;
    this.botT = 0; this.botRight = 1.95; this.botGas = 1;
    this.scrapeLvl = 0; this.skidLvl = 0; this.steamLvl = 0; this.nSmoke = 0; this.nCuts = 0; this.hs = false;
    this.stats = { chocs: 0, serious: 0, resets: 0, restarts: 0, maxSev: 0, invalide: 0, slowMos: 0, cutCount: 0, camInsideCar: 0, underground: 0, barrelRolls: 0, swerves: 0, pileUps: 0, yMax: 0, pieces: 0, wheelSet: 0, offRoad: 0, fixedOnes: 0, piecesHit: 0 };
    this._hit = {}; this._a = {}; this._b = {}; this._park = []; this._park2 = []; this._lead = { gap: 0, v: 0 }; this._v = {}; this._w = {};
    this._c = { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 };
    this._cl = []; for (let i = 0; i < 6; i++) this._cl.push({ nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 });
    this._cn = 0;
    this._kin = []; this.kinN = 0; this.parkList = []; this.parkS = -1e9;
    this._m9 = new Float32Array(9);
    const P = this.P = { n: 0 };
    for (const k of ['x', 'z']) P[k] = new Float64Array(MAXP);
    P.ech = new Uint8Array(MAXP);
    P.wkx = new Float32Array(MAXP); P.wkz = new Float32Array(MAXP);      // EXHAUST: the speed of the wake where the smoke settles      // 1: exhaust smoke (full from birth, to leave the pipe without a gap)
    for (const k of ['y', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux']) P[k] = new Float32Array(MAXP);
    P.kind = new Uint8Array(MAXP); P.hits = new Uint8Array(MAXP); P.gy = new Float32Array(MAXP);
    // >>> EFFECTS fine kind, heat and seed of each particle; flashes and glows of fires; what a crash can still give in fires
    P.typ = new Uint8Array(MAXP); P.heat = new Float32Array(MAXP); P.seed = new Float32Array(MAXP);
    this.fS = 20261128; this.nFl = 0; this.fireLvl = 0; this.wX = 0; this.wZ = 0;
    this.lum = [];                                // flashes in progress: { x, y, z, r, cr, cg, cb, t, dur }
    this.fireLights = []; this.nLumFeu = 0;           // glows of fires, redone every frame
    this.boum = Q.get('boum');                    // testing only: boum=1, every badly damaged wreck burns then explodes; boum=feu, it burns without exploding; boum=0, never any fire
    this.fireLeft = 2; this.boomLeft = 0;
    Object.assign(this.stats, { fires: 0, explosions: 0, accidents: 0, gros: 0, accFire: 0, accBoom: 0 });
    // <<< EFFECTS
    this.gNow = 0;                                // ground height where particles are born
    // loose parts: real boxes that spin, bounce and settle
    // Road frame: s, d, height; speed (d, y, s); orientation like the cars'.
    const D = this.D = { n: 0, s: new Float64Array(MAXD), d: new Float64Array(MAXD), y: new Float32Array(MAXD), v: new Float32Array(MAXD * 3), q: new Float32Array(MAXD * 4), w: new Float32Array(MAXD * 3),
      h: new Float32Array(MAXD * 3), col: new Float32Array(MAXD * 4), life: new Float32Array(MAXD), rest: new Uint8Array(MAXD),
      kind: new Uint8Array(MAXD), idx: new Uint8Array(MAXD), own: new Int32Array(MAXD), hero: new Uint8Array(MAXD), ctr: new Float32Array(MAXD * 3), tHit: new Float32Array(MAXD), g: new Float32Array(MAXD) };
    // >>> EFFECTS fine kind of a shard (1 bumper piece, 2 hubcap, 3 light lens); seconds the part keeps burning
    D.sub = new Uint8Array(MAXD); D.feu = new Float32Array(MAXD); this._dp = -1;
    D.gr = new Float32Array(MAXD);
    D.gc = new Float32Array(MAXD).fill(-1e9); D.calme = new Float32Array(MAXD);      // PARTS: resting on the roof or hood of a stopped car; time spent nearly still      // SHAPES: one seed per part (its torn shape, its folds), stable while it lives
    // <<< EFFECTS
    this.playerPiecesElsewhere = false;            // true: another renderer draws the player's car parts (see pieces())
    this.sk = new Float64Array(MAXSK * 8); this.nSk = 0; this.skHead = 0;
    this.fxBuf = new Float32Array(MAXP * PSTR);
    this.skBuf = new Float32Array(MAXSK * 8);
    this.dbBuf = new Float32Array(MAXD * DSTR);
    this.cam = new CrashCam(this);
    this.overlap = overlap;                       // test measure: how far two car bodies pass through each other
    this.initGL();
    this.initUI();
    world.crash = this;
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  // >>> EFFECTS randomness of the effects: a separate sequence, so that retouching an effect doesn't change how crashes play out
  fr() { this.fS = (Math.imul(this.fS, 1103515245) + 12345) | 0; return (this.fS >>> 0) / 4294967296; }
  // <<< EFFECTS
  get camK() { return this.cam.on ? 1 : 0; }

  mkBody(kind, shape = 0) {
    const b = { id: this.nextId++, kind, s: 0, d: 0, y: HC, vs: 0, vd: 0, vy: 0, yaw: 0, roll: 0, pitch: 0,
      sleep: false, still: 0, dig: 0, air: false, wasAir: false, vyMin: 0, age: 0, dm: mkDamage(), crF: 0, crR: 0, smoke: 0, eSm: 0, eSp: 0, eSt: 0, tWall: 0, tLand: 0, flip: 0,
      ref: null, parkK: null, paint: 0, shape, wheel: 0, wSpd: NaN, wPrev: new Float64Array(8).fill(NaN), lkX: NaN, lkZ: NaN, lkT: 0, free: false };
    // >>> EFFECTS fire: delay before the flames, strength (0 to 1), time left, seat (1 engine, -1 fuel tank, 0 everywhere), fuse before the explosion, soot
    Object.assign(b, { fireT: 0, feu: 0, fireDur: 0, fireZ: 1, strand: 0, exploded: false, boomEnd: false, soot: 0, colT: 0, eFl: 0, eBr: 0, eFn: 0, eFb: 0, vuBoum: false, nGic: 0, hubcaps: 0 });
    // <<< EFFECTS
    // >>> PILE-UP the big estate cars (body 2, the tallest) weigh much more: once moving, they push the pile instead of stopping on it
    if (kind !== 'joueur' && shape % 4 === 2) return mkRigid(b, 2350);
    // <<< PILE-UP
    return mkRigid(b, kind === 'joueur' ? 1450 : 1250 + 170 * (shape % 4));
  }

  // ---------- interface ----------
  initUI() {
    addEventListener('keydown', (e) => { if ((e.key === 'c' || e.key === 'C') && !e.repeat) this.setMode(!this.on); });
    this.btn = document.getElementById('crashbtn');
    if (this.btn) {
      this.btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.setMode(!this.on); });
      this.btn.classList.toggle('on', this.on);
    }
  }
  setMode(on) {
    this.on = on;
    if (this.btn) this.btn.classList.toggle('on', on);
    if (!on) this.clearAll();
  }
  // When leaving the mode: no more wrecks, normal traffic resumes.
  clearAll() {
    const T = this.world.traffic;
    for (let i = T.length - 1; i >= 0; i--) if (T[i].body) T.splice(i, 1);
    this.bodies.length = 0; this.parkedGone.clear(); this.parkS = -1e9;
    this.P.n = 0; this.D.n = 0; this.nSk = 0; this.skHead = 0;
    this.pb.dm = mkDamage(); this.pb.crF = this.pb.crR = 0; this.pb.smoke = 0; this.pb.wOff.fill(0);
    // >>> EFFECTS
    this.isOff(this.pb); this.lum.length = 0; this.nLumFeu = 0;
    // <<< EFFECTS
    if (this.playerDyn) this.replace();
    this.cam.stop();
    this.slowHold = 0; this.fadePhase = 0; this.fade = 0;
  }

  // ---------- time ----------
  scaleDt(dt) {
    this.tReal += dt;
    if (this.sansRalenti) { this.slowHold = 0; this.slowRun = 0; this.ts = 1; return dt; }      // SETTINGS: slow motion turned off by the player
    // >>> CAMERAS slow motion pacing: ramped entry (it starts a moment before the impact, see guette()), long ramped exit,
    // gentle at first then decisive; between two impacts of a pile-up time resumes, and dives again at the next impact
    if (this.slowHold > 0 && this.slowRun < 7.5) {      // DURATION: Lovis wants crashes that last a little longer
      this.ts += (this.slowTarget - this.ts) * (1 - Math.exp(-dt / 0.085));
      this.slowHold -= dt; this.slowRun += dt;
    } else {
      this.slowHold = 0;
      this.ts += (1 - this.ts) * (1 - Math.exp(-dt / (0.62 - 0.30 * clamp((this.ts - 0.2) / 0.6, 0, 1))));
      this.slowRun = Math.max(0, this.slowRun - dt * 0.7);
      if (this.ts > 0.985) { this.ts = 1; this.slowRun = 0; }
    }
    return dt * this.ts;
    // <<< CAMERAS
  }
  get expo() { const k = 1 - this.fade; return k * k; }
  // crash camera focal length: we force the wanted field of view, whatever the driving camera's
  get fovK() {
    if (!this.cam.on) return 1;
    const c = this.gl.canvas, aspect = c.width / c.height, cm = this.camRef, k = this.world.p.v / 72;
    let base = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
    if (aspect < 16 / 9) base = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
    base *= 1 + 0.20 * k * k + 0.035 * ((cm && cm.kick) || 0);
    return this.cam.tan * (aspect < 1.2 ? 1.5 : 1) / base;
  }
  get blurK() { return this.cam.on ? 0 : 0.25 + 0.75 * this.ts; }

  // ---------- frames ----------
  toWorld(s, d, out) {
    const a = this.world.road.at(s, this._a);
    out.x = a.x + Math.cos(a.th) * d; out.z = a.z - Math.sin(a.th) * d; out.th = a.th;
    return out;
  }
  velWorld(th, vs, vd, out) { out.vx = Math.sin(th) * vs + Math.cos(th) * vd; out.vz = Math.cos(th) * vs - Math.sin(th) * vd; return out; }
  // intact or parked car, seen as a fixed obstacle in its lane
  kin(i) { return this._kin[i] || (this._kin[i] = { cs: 0, cd: 0, s: 0, d: 0, yaw: 0, eL: FL, eW: FW, y: HC, cy: BOXY, eY: BOXH, vs: 0, vd: 0, upY: 1, shape: 0, dm: this.dm0 || (this.dm0 = mkDamage()), R: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]) }); }
  kinOf(t) { const k = this.kin(this.kinN++), f = t.dir > 0 ? 1 : -1; k.cs = k.s = t.s; k.cd = k.d = t.d; k.yaw = f > 0 ? 0 : Math.PI; k.vs = t.cur * t.dir; k.shape = t.shape; k.R[0] = k.R[8] = f; k.R[2] = k.R[6] = 0; return k; }
  kinOfParked(p) { const k = this.kin(this.kinN++); k.cs = k.s = p.s; k.cd = k.d = p.d; k.yaw = Math.PI; k.vs = 0; k.shape = p.shape; k.R[0] = k.R[8] = -1; k.R[2] = k.R[6] = 0; return k; }
  // do the shapes of two cars really touch (and not just their footprints)?
  touch(A, B) { return contacts(A, B, this._cl, 6) > 0; }
  parked() {
    const p = this.world.p;
    if (Math.abs(p.s - this.parkS) > 8) { this.world.parkedNear(this.parkList); this.parkS = p.s; }
    return this.parkList;
  }

  // ---------- simulation step ----------
  step(dt, input) {
    this.dtCur = dt;
    this.inputNow = input;      // CONTROL: the driver's hands during a crash (stepBody)
    if (!this.on) return;
    this.tSim += dt; this.kinN = 0;
    const w = this.world, p = w.p, pb = this.pb;
    if (this.bot) this.botInput(dt);
    if (this.dense) this.denseTraffic();
    // >>> PILE-UP start of a crash: the arriving drivers are caught by surprise
    if (this.playerDyn && !this.accSeen) this.surprise();
    // >>> EFFECTS a new crash: how much fire and explosion it is allowed to give (drawn on its first impact, see allume())
    if (this.playerDyn && !this.accOpen) this.crashStart();
    if (!this.playerDyn) this.accOpen = false;
    // <<< EFFECTS
    this.accSeen = this.playerDyn;
    // <<< PILE-UP
    if (!this.playerDyn) {
      pb.s = p.s; pb.d = p.d; pb.y = HC; pb.vs = p.v * Math.cos(p.yaw - (p.drift2 || 0)); pb.vd = p.v * Math.sin(p.yaw - (p.drift2 || 0)); pb.vy = 0;      // DRIVING: the trajectory, not the heading (when sliding)
      pb.sleep = false; pb.wheel = p.wheel; pb.wSpd = NaN; pb.air = false;
      const yaw0 = pb.yaw;
      setUpright(pb, p.yaw);
      // DOORS: driving on after a crash with a door or the hood unlatched, they keep swinging (braking, accelerating, cornering, the wind)
      if (dt > 1e-5 && (pb.dm.porteOn[0] || pb.dm.porteOn[1] || pb.dm.hoodOn)) { pb.w[1] = clamp(wrapAround(p.yaw - yaw0) / dt, -3, 3); this.openingParts(pb, dt); }
      else { pb.pv0 = pb.vd; pb.pv1 = pb.vy; pb.pv2 = pb.vs; }
    }
    // intact drivers: they move away from a wreck (other lane, or squeezing over in theirs), then return to the centre
    for (const c of w.traffic) {
      if (c.body) continue;
      // >>> PILE-UP panic swerve (see attention()): wheels locked, the car goes sideways and reaches the pile spinning
      if (c.loss) {
        const sg = c.loss; c.loss = 0;
        if (Math.abs(c.s - pb.s) < 140) {
          const X = this.bodyOf(c);
          X.w[1] = sg * c.dir * (1.2 + this.rnd() * 1.3); X.vd += sg * (0.8 + this.rnd() * 1.6); X.age = 0.3;
          this.stats.losses = (this.stats.losses || 0) + 1;
          continue;
        }
      }
      // <<< PILE-UP
      let ctr = c.police ? c.d : laneD(c.lane);      // POLICE: heat.js places it itself (towards the player's lane)
      const og = c.obsGap || 1e9;
      if (c.laneT > 0) c.laneT -= dt;
      if (c.police) { /* POLICE: no automatic lane change */ }
      else if (c.dir > 0) {
        // once it has pulled out it doesn't come back right away: no back and forth between lanes
        if (!(c.laneT > 0) && ((og < 46 && c.cur > 2) || (c.blockT || 0) > 1.0)) {
          const other = c.lane === 0 ? 1 : 0;
          if (this.laneFree(c.s + 6, laneD(other), 15, c)) { c.lane = other; c.blockT = 0; c.obsGap = 1e9; c.laneT = 5; ctr = laneD(other); this.stats.swerves++; }
        }
      } else if (og < 42 && Math.abs(c.obsD - c.d) > 0.75) ctr += c.obsD > c.d ? -1.25 : 1.25;
      // it only moves over fast while driving
      const lat = Math.min(2.6, 0.8 + c.cur * 0.2) * dt;
      if (Math.abs(c.d - ctr) > 0.005) c.d += clamp(ctr - c.d, -lat, lat);
    }
    // >>> PILE-UP the same panic swerve for those crossing the junction (see surprise())
    for (const c of w.cross) {
      if (c.body || !c.loss || this.tSim < c.lossT) continue;
      const sg = c.loss; c.loss = 0;
      const X = this.bodyOfCross(c);
      X.w[1] = sg * (1.0 + this.rnd() * 1.3); X.vs += sg * c.dir * (0.6 + this.rnd() * 1.6); X.age = 0.3;
      this.stats.losses = (this.stats.losses || 0) + 1;
    }
    // <<< PILE-UP
    for (const b of this.bodies) if (!b.sleep) this.stepBody(b, dt);
    if (this.playerDyn && !pb.sleep) this.stepBody(pb, dt);
    // WHEELS: a wreck at rest lets its wheels run down (quickly on the ground, slowly up in the air when it lies on its roof)
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? (this.playerDyn ? pb : null) : this.bodies[i];
      if (!b || !b.sleep) continue;
      if (b.wSpd) { b.wSpd = Math.abs(b.wSpd) < 0.05 ? 0 : b.wSpd * Math.exp(-dt * (b.upY > 0.5 ? 6 : 0.35)); b.wheel += b.wSpd * dt; }
      // DOORS: a door still swinging when the wreck comes to rest finishes its swing (and falls with gravity if the car lies tilted)
      const dm = b.dm;
      if ((dm.porteOn[0] && (Math.abs(dm.porteW[0]) > 0.02 || b.upY < 0.95)) || (dm.porteOn[1] && (Math.abs(dm.porteW[1]) > 0.02 || b.upY < 0.95)) || (dm.hoodOn && Math.abs(dm.hoodW) > 0.02)) this.openingParts(b, dt);
    }
    this.collide();
    // >>> PILE-UP in a pile, a body pushed by another doesn't sink into the road (same safeguard as in stepBody, after the impacts)
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? pb : this.bodies[i];
      if (b.sleep || (i < 0 && !this.playerDyn)) continue;
      const lo = lowest(b, w);
      if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; drift(b); }
    }
    // <<< PILE-UP
    for (const b of this.bodies) if (b.ref) { b.ref.s = b.s; b.ref.d = b.d; b.ref.cur = Math.hypot(b.vs, b.vd); b.ref.wheel = b.wheel; }
    if (this.playerDyn) {
      p.s = pb.s; p.d = pb.d; p.v = Math.hypot(pb.vs, pb.vd); p.yaw = 0; p.drift2 = 0; p.rLacet = 0; p.steer = 0; p.acc = 0; p.brake = 1; p.roll = 0; p.pitch = 0;
      this.tDyn += dt;
    }
    if (!(Number.isFinite(pb.s) && Number.isFinite(pb.d) && Number.isFinite(pb.y) && Number.isFinite(pb.q[0] + pb.w[0] + pb.w[1] + pb.w[2]))) { this.stats.invalide++; this.replace(); }
    // housekeeping: wrecks out of traffic or too far away
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      const bad = !Number.isFinite(b.s + b.d + b.y + b.q[0] + b.w[0] + b.w[1] + b.w[2]);
      if (bad) this.stats.invalide++;
      const gone = bad || (b.ref && w.traffic.indexOf(b.ref) < 0) || b.s < p.s - 170 || b.s > p.s + 1500;
      if (gone) { if (b.ref) { const k = w.traffic.indexOf(b.ref); if (k >= 0) w.traffic.splice(k, 1); } this.bodies.splice(i, 1); }
    }
    if (this.parkedGone.size > 40 && Math.abs(p.s - (this.pgS || 0)) > 500) { this.pgS = p.s; for (const k of this.parkedGone) if (Math.abs(k * 6.6 + 3.3 - p.s) > 3000) this.parkedGone.delete(k); this.parkS = -1e9; }
    if (this.bodies.length > 44) {
      let far = -1, fd = 0;
      for (let i = 0; i < this.bodies.length; i++) { const b = this.bodies[i]; const dd = Math.abs(b.s - p.s); if (b.sleep && dd > fd) { fd = dd; far = i; } }
      if (far >= 0) { const b = this.bodies[far]; if (b.ref) { const k = w.traffic.indexOf(b.ref); if (k >= 0) w.traffic.splice(k, 1); } this.bodies.splice(far, 1); }
    }
  }

  // Testing only (?trafic=dense): reproduces, in a copy of the game that doesn't have it yet, the traffic of the TRAFFIC block from game/
  // (twice as dense, lanes at 16-28 m/s, oncoming at 18-27 m/s, crossing at 12-18 m/s). Not to be used once that block is present.
  denseTraffic() {
    const w = this.world, T = w.traffic, n = T.length;
    for (let i = 0; i < n; i++) {
      const c = T[i];
      if (c._t || c.body) continue;
      c._t = 1;
      c.v = c.cur = c.dir > 0 ? (c.lane === 0 ? 20 + this.rnd() * 8 : 16 + this.rnd() * 6) : 18 + this.rnd() * 9;
      if (Math.abs(c.s - w.p.s) < 150) continue;
      const lane = c.dir > 0 ? (this.rnd() < 0.5 ? 0 : 1) : -1, s2 = c.s + c.dir * (24 + this.rnd() * 20), d2 = laneD(lane);
      let freePlay = true;
      for (const o of T) if (Math.abs(o.s - s2) < 14 && Math.abs(o.d - d2) < 1.9) { freePlay = false; break; }
      if (!freePlay) continue;
      const v = c.dir > 0 ? (lane === 0 ? 20 + this.rnd() * 8 : 16 + this.rnd() * 6) : 18 + this.rnd() * 9;
      T.push({ s: s2, d: d2, lane, v, cur: v, dir: c.dir, paint: Math.floor(this.rnd() * CAR_PAINTS.length), shape: Math.floor(this.rnd() * 4), wheel: 0, _t: 1 });
    }
    for (const c of w.cross) if (!c._t) { c._t = 1; if (!c.body) c.v = c.cur = 12.5 + this.rnd() * 6; }
  }

  laneFree(s, d, range, self) {
    const w = this.world, p = w.p;
    for (const c of w.traffic) if (c !== self && Math.abs(c.s - s) < range && Math.abs(c.d - d) < 1.9) return false;
    for (const b of this.bodies) if (Math.abs(b.s - s) < range + 8 && Math.abs(b.d - d) < 2.4 + b.eW - HW) return false;
    if (Math.abs(p.s - s) < range && Math.abs(p.d - d) < 1.9) return false;
    return true;
  }

  // Obstacle in front of an intact car: a wreck, a car out of control, or the player driving the wrong way.
  // A driver only reacts after their reaction time: that is what makes pile-ups possible.
  leadFor(c, lead) {
    let g0 = lead, best = null, bd0 = 0;
    // >>> PILE-UP it is no longer the wreck's age that counts but what the driver sees, and when: see attention()
    let hz = null;
    const p = this.world.p, pb = this.pb;
    // the player out of control is no longer a car you follow sensibly: it is a wreck like the others, which must be seen in time
    const ofPlayer = this.playerDyn && c.dir > 0 && Math.abs(lead - (p.s - c.s)) < 1e-4;
    if (ofPlayer) g0 += 0.01;
    const chk = (bs, bd, bv, ext, X) => {
      const g = (bs - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g < g0 && Math.abs(bd - c.d) < 1.95 + ext) { g0 = g; best = bv; bd0 = bd; hz = X; }
    };
    for (const b of this.bodies) chk(b.s, b.d, b.vs * c.dir, b.eW - HW, b);
    if (this.playerDyn) chk(pb.s, pb.d, pb.vs * c.dir, pb.eW - HW, pb);
    // the intact car in front, slamming on the brakes before the crash: same danger, and whoever follows it too closely hits it
    let leader = false;
    if (this.urgT > this.tSim - 4) for (const o of this.world.traffic) {
      if (o === c || o.body || o.lane !== c.lane || !(o.urg > this.tSim - 1.2)) continue;
      const g = (o.s - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g <= g0 + 0.01) { g0 = g; best = o.cur; bd0 = o.d; leader = true; hz = o; }
    }
    // what is in front of it and how long until it hits it: the camera uses this to be in place before the impact
    c.obs = hz; c.ttc = best !== null && c.cur - best > 0.5 ? Math.max(0, g0 - 4.9) / (c.cur - best) : 1e9; c.obsT = this.tSim;
    if (best !== null && !this.attention(c, g0, best, bd0)) {
      best = null;
      // it hasn't seen anything yet: it keeps its speed, even behind a car braking hard
      if (leader || ofPlayer) { c.blockT = 0; c.obsGap = 1e9; this._lead.gap = 1e9; this._lead.v = c.v; this._lead.dec = 8.5; return this._lead; }
    }
    this._lead.dec = 8.5;
    // <<< PILE-UP
    // AVOIDANCE: Lovis found the cars avoided him too much; facing the player driving the wrong way, nobody brakes or moves aside any more
    if (best === null) {
      c.blockT = 0; c.obsGap = 1e9;
      // Red light and queue. The game's speed target makes cars slide past the stop line (then they
      // pull away on red) and, in crash mode, nothing stops them overlapping when stopped: here the line and the car in front
      // become hard stops. That is what keeps the queue stopped at the light.
      let cap = 1e9;
      const j = c.dir > 0 ? Math.ceil((c.s + 9.5) / JCT) : Math.floor((c.s - 9.5) / JCT);
      if (j >= 1) {
        const g = (j * JCT - 9.5 * c.dir - c.s) * c.dir, e = this.world.feu(j).bd;
        if (g > -0.3 && g < 40 && (e === 0 || (e === 1 && g > c.cur * 1.1))) cap = Math.max(0, g) * 1.6;
      }
      if (lead < 8.5) cap = Math.min(cap, Math.max(0, lead - 5.2) * 3.5);
      if (cap > 30) return null;
      this._lead.gap = 7.5 + cap / 1.1; this._lead.v = 0;
      return this._lead;
    }
    if (g0 < 17 && c.cur < 1.5) c.blockT = (c.blockT || 0) + this.dtCur; else c.blockT = 0;
    c.obsGap = g0; c.obsD = bd0;
    this._lead.gap = g0; this._lead.v = Math.max(-6, best);
    // >>> PILE-UP everyone brakes as best they can; whoever slams on the brakes becomes in turn a danger for whoever follows
    // the distance is translated for the traffic's braking law: whoever saw it in time stops three metres from the wreck, whatever their braking
    const dec = this._lead.dec = c.dec || 8.5;
    this._lead.gap = 7.5 + Math.min(g0 - 7.5, Math.sqrt(1.5 * dec * Math.max(0, g0 - 8.2)) / 1.1);
    if (this._lead.v + (this._lead.gap - 7.5) * 1.1 < c.cur - 1 && c.cur > 3) { c.urg = this.tSim; this.urgT = this.tSim; }
    // <<< PILE-UP
    return this._lead;
  }

  // >>> PILE-UP
  // Has driver c seen the danger ahead of them, at distance gap, moving at bv in their direction (a wreck, a car braking hard)?
  // In the first seconds of a crash, more than one driver in two was looking elsewhere: they only react when the impact is one
  // second away, too late to stop, and they plough into the pile. The others brake after their reaction time. Once the wrecks
  // have settled, hazard lights on, almost everyone sees them: the chain reaction dies out by itself.
  attention(c, gap, bv, bd) {
    if (!(c.vuT > 0) || this.tSim - c.vuDer > 1.0) {
      c.vuT = 0; c.alarm = false;
      // those who were there at the moment of impact already have their profile (surprise()); those who arrive later see the wrecks from afar
      if (!(this.tSim - c.depthT < 14)) this.profile(c, 0.03);
    }
    c.vuT += this.dtCur; c.vuDer = this.tSim;
    if (c.alarm) return true;
    const closed = c.cur - bv;
    if (c.inattentive) {
      if (closed > 0.5 && (gap - 5.2) / closed < c.tauR) {
        c.alarm = true;
        // panic swerve: the car loses grip and spins towards the pile
        if (!c.cross && c.cur > 14 && this.rnd() < 0.40) c.loss = bd !== undefined && Math.abs(c.d - bd) > 0.3 ? Math.sign(c.d - bd) : (this.rnd() < 0.5 ? 1 : -1);
      }
    } else if (c.vuT > c.react) c.alarm = true;
    return c.alarm;
  }
  // A driver's profile facing a danger: inattentive with probability p, and how they brake.
  profile(c, p) {
    const heavy = (c.shape & 3) === 2;
    c.inattentive = this.rnd() < p;
    c.tauR = 0.45 + this.rnd() * 0.8;                               // the inattentive one reacts when the impact is less than tauR seconds away
    c.react = 0.45 + this.rnd() * 0.6;                              // the attentive one, after their reaction time
    c.dec = c.inattentive ? (6.0 + this.rnd() * 2.8) * (heavy ? 0.78 : 1) : 7.4 + this.rnd() * 1.4;      // braking (m/s²): when surprised, you brake badly, and a big estate car even worse
    c.depthT = this.tSim;
  }
  // The first big impact has just happened: everyone driving towards it, a few seconds away, is caught by surprise.
  // More than one in two among the nearest will only react at the last moment; those arriving later will see the wrecks from afar.
  surprise() {
    const pb = this.pb, w = this.world;
    for (const c of w.traffic) {
      if (c.body) continue;
      const g = (pb.s - c.s) * c.dir;                               // distance left to the impact site
      if (g > -12 && g < 230) this.profile(c, g < 120 ? 0.58 : 0.30);
    }
    // at the junction, those crossing: same surprise; and those pulling in see the impact under their nose — more than one in two slams the brakes,
    // goes sideways and stops in the middle of the junction, right in the others' path
    const carrefour = jctDist(pb.s) < 30;
    for (const c of w.cross) {
      if (c.body || Math.abs(c.s - pb.s) > 120) continue;
      const g = (0 - c.d) * c.dir;                                  // distance left to the boulevard's axis
      if (g > -8 && g < 90) this.profile(c, 0.55);
      if (carrefour && g > 2 && g < 44 && c.cur > 6 && this.rnd() < 0.62) { c.loss = this.rnd() < 0.5 ? 1 : -1; c.lossT = this.tSim + 0.12 + this.rnd() * 0.5; }
    }
  }
  // <<< PILE-UP

  // ---------- a car out of control: one step ----------
  stepBody(b, dt) {
    b.age += dt;
    const dm = b.dm, L = b.lock;
    // the driver stamps on the brake after their reaction time; a parked car has the handbrake on; a bent wheel no longer turns
    // the player, though, modulates: they only lock the wheels if the car is lost (too damaged, or sideways)
    const lost = b === this.pb && (this.hs || Math.abs(b.yaw) > 0.6);
    const br = b.free ? 0 : b.kind === 'garee' ? -1 : b === this.pb ? (lost ? 1 : 0.30) : (b.age > 0.25 ? 1 : 0.15);
    for (let i = 0; i < 4; i++) L[i] = dm.wheels[i] > 0.3 ? 1 : br < 0 ? (i > 1 ? 1 : 0.05) : br;
    // CONTROL after a crash: as long as the car sits on its wheels the driver still drives it. Steering turns the front wheels
    // (less at speed), the throttle pushes through the rear ones, the brake locks all four, the handbrake the rear ones.
    // Hands off, the car settles as before (wheels half braked, locked when it is lost). A wrecked car answers nothing.
    if (b === this.pb) {
      const inp = this.inputNow || {}, dead = this.hs || b.exploded, sp = Math.hypot(b.vs, b.vd);
      const steer = dead ? 0 : clamp(inp.steer || 0, -1, 1), gas = !dead && inp.gas > 0 && !(inp.brake > 0), brake = inp.brake > 0, hand = inp.hand > 0;
      b.steerA = steer * 0.42 / (1 + sp / 22);
      b.drive = gas ? b.m * 3.4 : 0;
      if (!dead && (steer || gas || brake || hand)) for (let i = 0; i < 4; i++) if (dm.wheels[i] <= 0.3) L[i] = brake || (hand && i > 1) ? 1 : 0.04;
    } else { b.steerA = 0; b.drive = 0; }
    // a rim catching the asphalt in a full slide: rare, and only at high speed
    if (b.dig > 0) b.dig -= dt;
    else {
      const sl = Math.max(b.wSlip[0], b.wSlip[1], b.wSlip[2], b.wSlip[3]);
      const fw = Math.abs(b.vs * Math.cos(b.yaw) + b.vd * Math.sin(b.yaw)), sp = Math.hypot(b.vs, b.vd);
      if (sl > 13 && sp > 17 && fw < sp * 0.55 && this.rnd() < dt * 0.9 * (sl - 13) / 10) b.dig = 0.32;
    }
    b.scr = 0; b.wallHit = 0;
    const vy0 = b.vy, up0 = b.upY;
    const T = this.world;
    integrate(b, dt * 0.5, T); integrate(b, dt * 0.5, T);
    // safeguard: never more than a dozen centimetres into the ground, even on the worst impact
    { const lo = lowest(b, T); if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; drift(b); } }
    if (b.vy > 13) b.vy = 13;
    if (Math.abs(b.d) > 8.2 && !b.outOf) { b.outOf = true; if (Math.abs(b.s - this.pb.s) < 90) this.stats.offRoad++; }
    b.crashT = (b.crashT || 0) + dt;
    if (b.y > this.stats.yMax) this.stats.yMax = b.y;
    const fwd = b.vs * Math.cos(b.yaw) + b.vd * Math.sin(b.yaw);
    // WHEELS: they turn with inertia. On the ground they follow the road (a wheel the driver locks slows to a stop);
    // in the air, on the side or on the roof they keep spinning and slowly run down. The player's own car never shows its wheels
    // frozen by the brake: they keep rolling with the car until it stops.
    { const roll = fwd / 0.335;
      if (!(b.wSpd === b.wSpd)) b.wSpd = roll;                       // a new wreck starts at the speed its wheels had
      if (!b.air && b.upY > 0.5) b.wSpd += (roll * (1 - (b === this.pb ? 0 : L[0])) - b.wSpd) * Math.min(1, dt * 10);
      else b.wSpd *= Math.exp(-dt * 0.35);
      b.wheel += b.wSpd * dt; }
    if (up0 > 0 && b.upY <= 0 && !b.flipped) { b.flipped = true; if (b === this.pb || b.perPlayer) this.stats.barrelRolls++; }      // POINTS: our car, or one we launched
    // landing on the ground
    if (b.air) { b.wasAir = true; b.vyMin = Math.min(b.vyMin, b.vy); }
    else if (b.wasAir) { if (b.vyMin < -2.6 && b.tLand <= 0) this.landing(b, -b.vyMin); b.wasAir = false; b.vyMin = 0; }
    if (!b.air && vy0 < -3.5 && b.vy > vy0 + 2.5 && b.tLand <= 0 && !b.wasAir) { this.landing(b, -vy0); }
    if (b.d > 5.5 && b.d < 21.5 && b.y < 2.2) this.palms(b);
    if (b.tLand > 0) b.tLand -= dt;
    if (b.tFix > 0) b.tFix -= dt;
    if (b.tWall > 0) b.tWall -= dt;
    else if (b.wallHit > 2.5) { this.curbHit(b, b.wallHit); b.tWall = 0.25; }
    this.trails(b, dt);
    this.openingParts(b, dt);
    // hanging bumper: it eventually falls off
    if (dm.bumpF > 0 && dm.bumpF < 1.5) { dm.tF -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tF <= 0) this.dropBumper(b, 1); }
    if (dm.bumpR > 0 && dm.bumpR < 1.5) { dm.tR -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tR <= 0) this.dropBumper(b, -1); }
    const sp = Math.hypot(b.vs, b.vd, b.vy), wm = Math.hypot(b.w[0], b.w[1], b.w[2]);
    // >>> PILE-UP nearly still against another body, the car frees itself from the last centimetres (see desserre())
    if (sp < 0.8 && wm < 1.0 && this.tSim > (b.tDes || 0) && (b.nDes || 0) < 20) {      // (even without ground support: a body held up by another)
      const rest_of = this.loosen(b);
      if (rest_of > 0) {
        b.nDes = (b.nDes || 0) + 1; b.still = Math.min(b.still, 0.3); b.tDes = this.tSim + 0.012;
        // it jitters against the other and goes back every time: we freeze it there, once freed
        if (b.nDes >= 6 && rest_of < 0.03) { b.sleep = true; b.frozen = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
      } else b.tDes = this.tSim + 0.25;
    }
    // <<< PILE-UP
    if (!b.air && sp < 0.30 && wm < 0.22) {
      b.still += dt;
      if (b.still > 0.6) { b.sleep = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
    } else b.still = 0;
  }

  // >>> PILE-UP
  // Last safeguard before rest, for piles: the physics contact points are a sampling, and in a tight pile there
  // can remain a few centimetres of metal inside each other. We redo the fine test measurement (overlap), lighter, and the body
  // moves away by that much — horizontally, or upwards if it rests on the other. Returns 0 if nothing moved, otherwise what remains
  // of penetration afterwards (in metres, never zero).
  loosen(b) {
    const pb = this.pb;
    let moving = false, rest_of = 0;
    for (let i = -1; i < this.bodies.length; i++) {
      const B = i < 0 ? pb : this.bodies[i];
      if (B === b || (i < 0 && !this.playerDyn) || Math.hypot(B.cs - b.cs, B.cd - b.cd) > 5.3) continue;
      const o = overlap(b, B, 2);
      if (o < 0.02) continue;
      const stepLen = Math.min(o * 1.15, 0.14) + 0.004;
      if (Math.abs(b.cy - B.cy) > 0.45) {
        // one on top of the other: the upper one rises
        if (b.cy > B.cy) { b.y += stepLen; drift(b); } else { B.y += stepLen; drift(B); }
      } else {
        // four possible directions: the line between centres, the other car's crosswise axis, its long axis, and upwards if it rests
        // on it; we keep the one that frees best
        const es = b.cs - B.cs, ed = b.cd - B.cd, l = Math.hypot(es, ed), cb = Math.cos(B.yaw), sb = Math.sin(B.yaw);
        const lat = (-es * sb + ed * cb) >= 0 ? 1 : -1, lon = (es * cb + ed * sb) >= 0 ? 1 : -1;
        const D = [l < 0.3 ? 0 : es / l, l < 0.3 ? (b.d >= B.d ? 1 : -1) : ed / l, -sb * lat, cb * lat, cb * lon, sb * lon];
        const s0 = b.s, d0 = b.d, y0 = b.y, nq = b.cy > B.cy - 0.12 ? 4 : 3;
        let best = 0, bo = 1e9;
        for (let q = 0; q < nq; q++) {
          if (q < 3) { b.s = s0 + D[q * 2] * stepLen; b.d = d0 + D[q * 2 + 1] * stepLen; b.y = y0; } else { b.s = s0; b.d = d0; b.y = y0 + stepLen; }
          drift(b);
          const o2 = overlap(b, B, 2);
          if (o2 < bo - 0.004) { bo = o2; best = q; }
          if (o2 < 0.01) break;
        }
        rest_of = Math.max(rest_of, bo);
        if (best === 3) {
          // resting on the other: it stays where it no longer passes through it, still
          b.s = s0; b.d = d0; b.y = y0 + stepLen; drift(b);
          if (bo < 0.03) { b.sleep = true; b.frozen = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
        } else {
          // the other is already asleep: we move away alone; otherwise each does half the way. Stuck (moving alone isn't enough, a
          // third car holds it): the other does its half too and wakes up, the pile loosens step by step.
          const stuck = B.sleep && !B.frozen && bo > 0.03;
          if (stuck) { B.sleep = false; B.still = 0.3; }
          const k = B.sleep ? 1 : 0.5, ns = D[best * 2], nd = D[best * 2 + 1];
          b.s = s0 + ns * stepLen * k; b.d = d0 + nd * stepLen * k; b.y = y0; drift(b);
          if (!B.sleep) { B.s -= ns * stepLen * 0.5; B.d -= nd * stepLen * 0.5; drift(B); }
        }
      }
      moving = true;
    }
    return moving ? Math.max(rest_of, 0.001) : 0;
  }
  // <<< PILE-UP

  // Impact of car X against a round obstacle, fixed or heavy, planted at (s, d). Returns the violence (m/s), 0 if there is no contact.
  fixe(X, s, d, radius, massOf) {
    const pb = this.pb, p = this.world.p;
    const c = Math.cos(X.yaw), sn = Math.sin(X.yaw), dx = s - X.cs, dy = d - X.cd;
    if (dx * dx + dy * dy > 16) return 0;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    const qx = clamp(lx, -X.eL, X.eL), qy = clamp(ly, -X.eW, X.eW);
    let ex = lx - qx, ey = ly - qy, dist = Math.hypot(ex, ey);
    if (dist > radius) return 0;
    if (dist < 1e-4) { const ax = X.eL - Math.abs(lx), ay = X.eW - Math.abs(ly); if (ax < ay) { ex = Math.sign(lx) || 1; ey = 0; dist = -ax; } else { ex = 0; ey = Math.sign(ly) || 1; dist = -ay; } }
    else { ex /= dist; ey /= dist; }
    const ns = ex * c - ey * sn, nd = ex * sn + ey * c, pen = radius - dist;
    const ps = X.cs + qx * c - qy * sn, pd = X.cd + qx * sn + qy * c;
    const vn = X.vs * ns + X.vd * nd;
    if (vn <= 0.2) return 0;
    const kin = X === pb && !this.playerDyn, leger = Number.isFinite(massOf) && massOf < 400;
    const py = X.y - HC + 0.30 + this.rnd() * 0.3;
    this.gNow = this.gAt(ps, pd);
    const spray = (n, k) => { const a = this.toWorld(ps, pd, this._b), v = this.velWorld(a.th, X.vs, X.vd, this._v); for (let i = 0; i < n; i++) this.spark(a.x, py + this.rnd() * 0.3, a.z, v.vx * 0.5, v.vz * 0.5, k); return a; };
    if (kin && (leger || vn < SERIEUX)) {
      // small obstacle, or slow impact: we keep control, the car takes it and slows down
      const dv = leger ? (1.2 * vn * massOf / (X.m + massOf)) : vn * 0.9;
      p.v = Math.max(0, p.v - dv);
      if (!leger) { p.s -= ns * (pen + 0.02); p.d -= nd * (pen + 0.02); p.yaw = wrapAround(p.yaw - nd * 0.04); }
      this.dent(X, clamp(ly, -0.95, 0.95), 0.55, clamp(lx, -2.3, 2.3), clamp(vn * (leger ? 0.004 : 0.012), 0.01, 0.08), 0.12, 0.12);
      if (Math.abs(lx) > 1.6 && vn > 9 && lx > 0 && X.dm.bumpF === 0) { X.dm.bumpF = 0.6; X.dm.hangF = ly >= 0 ? 1 : -1; X.dm.tF = 1 + this.rnd() * 2; }
      spray(4 + Math.min(10, vn * 0.4), 3 + vn * 0.1);
      this.shakeReq = Math.max(this.shakeReq, clamp(vn * 0.008, 0.02, 0.12));
      this.noise('choc', clamp(vn / 40, 0.12, 0.4));
      this.softT = this.tReal;
      return vn;
    }
    if (kin) { this.playerDyn = true; this.tDyn = 0; }
    X.sleep = false; X.still = 0;
    X.s -= ns * (pen + 0.01); X.d -= nd * (pen + 0.01);
    const e0 = energy(X);
    const sev = resolveFixe(X, nd, 0, ns, pd, py, ps, 0.08, 0.35, massOf);
    drift(X);
    if (sev <= 0) return 0;
    // as long as the metal stays pressed against the obstacle, it is the same impact: damage and effects only once
    if (X.tFix > 0 && sev < 6) { X.tFix = 0.25; return sev; }
    X.tFix = 0.25;
    const dE = Math.max(0, e0 - energy(X)) * (leger ? 0.5 : 0.85);
    this.stats.fixedOnes++; this.stats.chocs++;
    X.crashT = 0;
    const gain = this.crush(X, pd, py, ps, -nd, 0, -ns, dE, sev);
    if (gain > 0) { X.d += nd * gain; X.s += ns * gain; drift(X); }
    // a pole leaves a deep, narrow mark
    if (!leger && sev > 5) this.dent(X, clamp(ly, -0.95, 0.95), 0.6, clamp(lx, -2.3, 2.3), clamp(sev * 0.012, 0.05, 0.30), 0.09, 0.30);
    if (Math.abs(X.s - pb.s) < 70) {
      // >>> EFFECTS everything the impact throws out (see choc())
      this.choc(X, null, ps, pd, py, ns, nd, sev, 0, 0);
      // <<< EFFECTS
      this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
      this.noise('choc', clamp(sev / 28, 0.2, 1));
    }
    if (this.onImpact) this.onImpact(X, null, sev, true);                       // POINTS: impact against the scenery (B = null)
    if (sev >= SERIEUX) this.stats.serious++;
    if (X === pb && sev >= RALENTI) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      this.calm = 0; this.straighten = false; pb.free = false;
      this.shot({ s: ps, d: pd, y: py, A: pb, B: null, kind: 'fixe', dir: pb.vs >= 0 ? 1 : -1, sev, side: pd > pb.d ? -1 : 1 }, 0.9);
    }
    return sev;
  }
  // Public entry point: the player's car hits a fixed or heavy obstacle planted at (s, d) (palm tree, streetlight, bollard…).
  // radius in metres; mass in kg, Infinity (default) for an obstacle that doesn't move. Damage, speed loss, and losing control
  // if the impact is violent. Returns the violence (closing speed in m/s), 0 if there is no contact. Call it on every step while
  // the obstacle is close: without contact, nothing happens.
  hitFixed(s, d, radius = 0.25, massOf = Infinity) {
    if (!this.on || this.fadePhase) return 0;
    return this.fixe(this.pb, s, d, radius, massOf);
  }
  // A wreck that left the road meets the palm trees of both rows.
  palms(b) {
    const w = this.world;
    for (let row = 0; row < 2; row++) {
      const c = row === 0 ? CFG.palmA : CFG.palmB;
      if (Math.abs(b.d - c.d) > 3.6) continue;
      const k0 = Math.round(b.s / c.sp);
      for (let k = k0 - 1; k <= k0 + 1; k++) {
        const p = w.palm(row, k);
        if (Math.abs(p.s - b.s) > 3.6 || jctDist(p.s) < 12) continue;
        this.fixe(b, p.s, c.d, 0.24, Infinity);
      }
    }
  }

  // Continuous effects of a sliding car: marks and smoke from locked tyres, sparks from scraping metal, leaking fluid.
  trails(b, dt) {
    const dm = b.dm, pb = this.pb, near = Math.abs(b.s - pb.s) < 70;
    let slip = 0;
    // long segments in a straight line, short when the car spins
    const stepLen = clamp(Math.hypot(b.vs, b.vd) * 0.035 / (1 + Math.abs(b.w[1]) * 0.8), 0.22, 1.1);
    for (let i = 0; i < 4; i++) {
      const sl = b.wOn[i] ? b.wSlip[i] : 0;
      if (sl > 2.2) {
        const a = this.toWorld(b.wS[i], b.wD[i], this._b);
        this.gNow = b.wG[i];
        const px = b.wPrev[i * 2], pz = b.wPrev[i * 2 + 1], dd = Math.hypot(a.x - px, a.z - pz);
        if (!(dd < 3)) { b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        else if (dd > stepLen) { this.addSkid(px, pz, a.x, a.z, 0.20, Math.min(0.66, 0.16 + sl * 0.045), 0); b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        slip += sl;
        if (near && sl > 4.5) {
          b.eSm += dt * Math.min(11, sl * 0.9);
          if (b.eSm > 1) {
            b.eSm -= 1;
            // >>> EFFECTS burnt rubber, white and bluish, on the road; beige dust off the road
            const v = this.velWorld(a.th, b.vs, b.vd, this._v), g = 0.66 + this.fr() * 0.2, earth = Math.abs(b.wD[i]) > 7.5;
            this.puff(earth ? 2 : 0, 0, a.x, this.gNow + 0.14, a.z, v.vx * 0.22 + (this.fr() - 0.5), 0.3 + this.fr() * 0.7, v.vz * 0.22 + (this.fr() - 0.5),
              0.9 + this.fr() * 0.9, 0.24 + this.fr() * 0.2, earth ? g * 0.86 : g * 0.97, earth ? g * 0.76 : g * 0.98, earth ? g * 0.62 : g * 1.03, earth ? 0.30 : 0.24, earth ? 2.0 : 1.4);
            if (earth && this.gpOn(true)) this.gpGround(a.x, a.z, v.vx * 0.35, v.vz * 0.35, 4, 7, 1.2, 1, 0, 0);      // earth thrown by the wheel
            else if (this.gpOn(true)) {
              // GPU PARTICLES: and its rubber smoke, in swelling wisps
              this.gp.rebase(a.x, a.z);
              for (let q = 0; q < 10; q++) {
                const c = 0.78 + this.fr() * 0.1;
                this.gp.exhaust(a.x + (this.fr() - 0.5) * 0.4, this.gNow + 0.08 + this.fr() * 0.2, a.z + (this.fr() - 0.5) * 0.4, v.vx * 0.25 + (this.fr() - 0.5) * 2.2, 0.3 + this.fr() * 0.8, v.vz * 0.25 + (this.fr() - 0.5) * 2.2,
                  1.8 + this.fr() * 1.6, 0.06 + this.fr() * 0.05, c, v.vx * 0.3, v.vz * 0.3, 0.05 + 0.07 * this.fr(), this.gNow);
              }
            }
            // <<< EFFECTS
          }
        }
      } else { b.wPrev[i * 2] = NaN; }
    }
    if (near) this.skidLvl = Math.max(this.skidLvl, Math.min(1, slip / 30));
    // the metal scrapes: that is where, and only where, sparks are born
    this.gNow = Math.abs(b.d) < 7 ? 0 : this.gAt(b.s, b.d);
    if (b.scr > 3 && near) {
      b.eSp += dt * Math.min(130, b.scr * 7);
      const a = this.toWorld(b.scrS, b.scrD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
      while (b.eSp > 1) { b.eSp -= 1; this.spark(a.x + (this.rnd() - 0.5) * 0.5, b.scrY + 0.02, a.z + (this.rnd() - 0.5) * 0.5, v.vx * 0.6, v.vz * 0.6, 2.5 + b.scr * 0.12); }
      this.scrapeLvl = Math.max(this.scrapeLvl, Math.min(1, b.scr / 22));
      if (b.upY < 0.2) { dm.roof = Math.min(0.24, dm.roof + dt * b.scr * 0.004); dm.any = true; if (dm.glass < 2 && b.scr > 6) { this.windowsOnGround(b); this.glassBurst(a.x, 0.5, a.z, v.vx, v.vz, 40, 3); } }
      // metal rubbing the ground or a wall gets scratched
      { const q = this.local(b, b.scrD, b.scrY, b.scrS, this._loc || (this._loc = [0, 0, 0])); this.scratchMark(b, q[0], q[1], q[2], 0.35, dt * b.scr * 0.05); }
    }
    // leak: a dark trickle while it rolls, a puddle that spreads when stopped
    if (dm.leak > 0 && !b.air && b.upY > 0.3) {
      dm.leak -= dt;
      const R = b.R, lz = dm.front >= dm.rear * 0.8 ? 1.55 - dm.front : -1.75 + dm.rear;
      const a = this.toWorld(b.s + R[8] * lz, b.d + R[2] * lz, this._b);
      const dd = Math.hypot(a.x - b.lkX, a.z - b.lkZ);
      if (!(dd < 3)) { b.lkX = a.x; b.lkZ = a.z; }
      else if (dd > 0.30) { this.addSkid(b.lkX, b.lkZ, a.x, a.z, 0.13 + this.rnd() * 0.12, 0.40, 1); b.lkX = a.x; b.lkZ = a.z; b.lkT = 0; }
      else { b.lkT += dt; if (b.lkT > 0.55 && dm.puddles < 7) { b.lkT = 0; dm.puddles++; const r = 0.16 + dm.puddles * 0.075; this.addSkid(a.x - r, a.z + (this.rnd() - 0.5) * 0.2, a.x + r, a.z + (this.rnd() - 0.5) * 0.2, r * 2, 0.50, 2); } }
    }
  }

  // ---------- collisions ----------
  // Overlapping footprints → normal and contact point in three dimensions (X = d, Y = height, Z = s).
  contact(A, B) {
    const L = this._cl, n = this._cn = contacts(A, B, L, 6);
    if (!n) return null;
    const c = this._c, m = L[0];
    c.px = m.px; c.py = m.py; c.pz = m.pz; c.nx = m.nx; c.ny = m.ny; c.nz = m.nz; c.depth = m.depth;
    // between two cars on their wheels, the force goes through at bumper height, below the centre of gravity: the nose dives, the rear lightens
    if (Math.abs(c.ny) < 0.35 && A.upY > 0.85 && B.upY > 0.85 && Math.abs(A.y - B.y) < 0.3) c.py = Math.min(A.y, B.y) - HC + 0.27 + this.rnd() * 0.27;
    return c;
  }

  collide() {
    const w = this.world, pb = this.pb, h = this._hit;
    const act = [pb];
    for (const b of this.bodies) if (!b.sleep) act.push(b);
    const park = this.parked();
    for (let ai = 0; ai < act.length; ai++) {
      const A = act[ai];
      const kinA = A === pb && !this.playerDyn;
      if (kinA && this.fadePhase) continue;
      for (let bi = 0; bi < this.bodies.length; bi++) {
        const B = this.bodies[bi];
        if (B === A || (A !== pb && !B.sleep && B.id < A.id)) continue;
        if (Math.abs(A.s - B.s) > 6 || Math.abs(A.d - B.d) > 6) continue;
        if (kinA) {
          const c = this.contact(A, B);
          if (!c) continue;
          const hn = Math.hypot(c.nz, c.nx);
          if (hn < 0.2) continue;
          h.nx = c.nz / hn; h.ny = c.nx / hn; h.depth = c.depth * hn; h.px = c.pz; h.py = c.px;
          const sev = (A.vs - B.vs) * h.nx + (A.vd - B.vd) * h.ny;
          if (holds(sev, h)) { this.soft(null, h, sev, B); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        this.impact(A, B, h);
      }
      if (A.cy - A.eY > 1.5) continue;
      for (let ci = 0; ci < w.traffic.length; ci++) {
        const c = w.traffic[ci];
        if (c.body || Math.abs(c.s - A.s) > 6 || Math.abs(c.d - A.d) > 6) continue;
        const K = this.kinOf(c); this.kinN--;
        if (!obb(A, K, h) || !this.touch(A, K)) continue;
        if (kinA) {
          const sev = (A.vs - c.cur * c.dir) * h.nx + A.vd * h.ny;
          if (holds(sev, h)) { this.soft(c, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.pileUps++;
        this.impact(A, this.bodyOf(c), h);
      }
      // >>> JUNCTION cars crossing the boulevard
      for (let ci = 0; ci < w.cross.length; ci++) {
        const c = w.cross[ci];
        if (c.body || Math.abs(c.s - A.s) > 6 || Math.abs(c.d - A.d) > 6) continue;
        const K = this.kin(this.kinN++); this.kinN--;
        K.cs = K.s = c.s; K.cd = K.d = c.d; K.yaw = c.yaw; K.vs = 0; K.vd = c.cur * c.dir;
        const keyBind = obb(A, K, h);
        K.vd = 0;
        if (!keyBind) continue;
        if (kinA) {
          const sev = A.vs * h.nx + (A.vd - c.cur * c.dir) * h.ny;
          if (holds(sev, h)) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.pileUps++;
        this.impact(A, this.bodyOfCross(c), h);
      }
      // <<< JUNCTION
      for (let pi = 0; pi < park.length; pi++) {
        const k = park[pi];
        if (Math.abs(k.s - A.s) > 6 || Math.abs(k.d - A.d) > 6 || this.parkedGone.has(Math.round((k.s - 3.3) / 6.6))) continue;
        const K = this.kinOfParked(k); this.kinN--;
        if (!obb(A, K, h) || !this.touch(A, K)) continue;
        if (kinA) {
          const sev = A.vs * h.nx + A.vd * h.ny;
          if (holds(sev, h)) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        this.impact(A, this.bodyOfParked(k), h);
      }
    }
    // a driver who couldn't stop hits a still wreck, or the player's stopped car
    for (let ci = 0; ci < w.traffic.length; ci++) {
      const c = w.traffic[ci];
      if (c.body || c.cur < 0.6) continue;
      for (let bi = -1; bi < this.bodies.length; bi++) {
        const B = bi < 0 ? (this.playerDyn && pb.sleep ? pb : null) : this.bodies[bi];
        if (!B || !B.sleep || Math.abs(c.s - B.s) > 6 || Math.abs(c.d - B.d) > 6 || B.cy - B.eY > 1.5) continue;
        const K = this.kinOf(c); this.kinN--;
        if (!obb(K, B, h) || !this.touch(K, B)) continue;
        this.impact(this.bodyOf(c), B, h);
        this.stats.pileUps++;
        break;
      }
    }
    // >>> PILE-UP
    // two cars still intact: the one that didn't see the queue brake hits the one in front, and the chain reaction runs back up the queue.
    // Without momentum (a queue stopped behind a wreck or at a light), the one behind simply stops against it: two intact cars never overlap.
    {
      const T = w.traffic, accident = this.playerDyn || this.urgT > this.tSim - 6;
      for (let i = 0; i < T.length; i++) {
        const c = T[i];
        if (c.body || Math.abs(c.s - pb.s) > 260) continue;
        for (let k = i + 1; k < T.length; k++) {
          const o = T[k];
          if (o.body || o.dir !== c.dir || Math.abs(o.s - c.s) > 4.95 || Math.abs(o.d - c.d) > 1.9) continue;
          const behind = (c.s - o.s) * c.dir > 0 ? o : c, aheadOf = behind === o ? c : o;
          // (outside crashes too: a car that properly rams another, the police cutting in, that makes a real impact)
          if ((accident && behind.cur - aheadOf.cur >= 1.5) || behind.cur - aheadOf.cur >= 3) {
            const K1 = this.kinOf(behind), K2 = this.kinOf(aheadOf); this.kinN -= 2;
            if (!obb(K1, K2, h) || !this.touch(K1, K2)) continue;
            this.impact(this.bodyOf(behind), this.bodyOf(aheadOf), h);
            this.stats.pileUps++;
            break;
          }
          // (in the same lane only, and with no visible jump: the car behind backs off a few centimetres per step)
          if (Math.abs(o.d - c.d) < 1.0) { behind.s -= Math.min(4.95 - Math.abs(o.s - c.s), 8 * this.dtCur) * behind.dir; behind.cur = Math.min(behind.cur, aheadOf.cur); }
        }
      }
    }
    // a boulevard car and a crossing car meet at the junction (one didn't see the other): it's an impact, not a pass-through
    for (const x of w.cross) {
      if (x.body || Math.abs(x.s - pb.s) > 260) continue;
      for (const c of w.traffic) {
        if (c.body || Math.abs(c.s - x.s) > 4.4 || Math.abs(c.d - x.d) > 4.4) continue;
        const K1 = this.kinOf(c), K2 = this.kin(this.kinN++), f = x.dir > 0 ? 1 : -1; this.kinN -= 2;
        K2.cs = K2.s = x.s; K2.cd = K2.d = x.d; K2.yaw = x.yaw; K2.vs = 0; K2.vd = 0; K2.shape = x.shape; K2.R[0] = K2.R[8] = 0; K2.R[2] = f; K2.R[6] = -f;
        if (!obb(K1, K2, h) || !this.touch(K1, K2)) continue;
        this.impact(this.bodyOf(c), this.bodyOfCross(x), h);
        this.stats.pileUps++;
        break;
      }
    }
    // a car crossing the junction couldn't stop: it hits a still wreck, or the player's stopped car
    for (let ci = 0; ci < w.cross.length; ci++) {
      const c = w.cross[ci];
      if (c.body || c.cur < 0.6) continue;
      for (let bi = -1; bi < this.bodies.length; bi++) {
        const B = bi < 0 ? (this.playerDyn && pb.sleep ? pb : null) : this.bodies[bi];
        if (!B || !B.sleep || Math.abs(c.s - B.s) > 6 || Math.abs(c.d - B.d) > 6 || B.cy - B.eY > 1.5) continue;
        const K = this.kin(this.kinN++), f = c.dir > 0 ? 1 : -1; this.kinN--;
        K.cs = K.s = c.s; K.cd = K.d = c.d; K.yaw = c.yaw; K.vs = 0; K.vd = 0; K.shape = c.shape; K.R[0] = K.R[8] = 0; K.R[2] = f; K.R[6] = -f;
        if (!obb(K, B, h) || !this.touch(K, B)) continue;
        this.impact(this.bodyOfCross(c), B, h);
        this.stats.pileUps++;
        break;
      }
    }
    // <<< PILE-UP
  }

  bodyOf(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = c.cur * c.dir; b.ref = c; b.paint = c.paint; b.wheel = c.wheel; b.perPlayer = c.perPlayer;      // POINTS: the car the player clipped stays a wreck
    setUpright(b, c.dir > 0 ? 0 : Math.PI);
    if (c.yaw) setUpright(b, (c.dir > 0 ? 0 : Math.PI) + c.yaw);      // HEADING: the wreck leaves with the heading the car had
    c.body = b; c.lane = 99; this.bodies.push(b);
    return b;
  }
  // >>> JUNCTION
  bodyOfCross(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = 0; b.vd = c.cur * c.dir; b.paint = c.paint; b.wheel = c.wheel; b.perPlayer = c.perPlayer;
    setUpright(b, c.yaw);
    c.body = b; this.bodies.push(b);
    return b;
  }
  // <<< JUNCTION
  bodyOfParked(k) {
    const b = this.mkBody('garee', k.shape);
    b.s = k.s; b.d = k.d; b.paint = k.paint; b.parkK = Math.round((k.s - 3.3) / 6.6);
    setUpright(b, Math.PI);
    this.parkedGone.add(b.parkK); this.parkS = -1e9; this.bodies.push(b);
    return b;
  }

  // Graze: you stay in control, the two cars push each other apart in a shower of sparks.
  soft(c, h, sev, B) {
    const p = this.world.p, pb = this.pb;
    p.s -= h.nx * (h.depth + 0.01); p.d -= h.ny * (h.depth + 0.01);
    const s = Math.max(0, sev);
    p.v = Math.max(0, p.v - s * 0.5 * Math.abs(h.nx) - 0.6 * this.dtCur * p.v * 0.2);
    p.yaw = wrapAround(p.yaw - h.ny * Math.min(0.05, 0.012 + s * 0.01));
    const clip = c && c.dir > 0 && Math.abs(h.ny) > 0.7 && s > 0.9 && p.v > 12, shove = c && s >= SERIEUX;
    if (clip || shove) {
      // a hard clip at high speed, or a firm shove (GRIP): the other car loses grip and spins, the player drives on
      const X = this.bodyOf(c), off = clamp(h.px - c.s, -2, 2);
      X.vd += h.ny * (1.6 + s * 0.8);
      X.vs += h.nx * s * 0.55;
      X.w[1] += (off * h.ny || (this.rnd() - 0.5)) * (0.75 + s * 0.22) + (shove ? (this.rnd() - 0.5) * s * 0.3 : 0);
      X.age = 0.2;
      this.dent(X, h.py > X.d ? 0.95 : -0.95, 0.62, clamp(h.px - X.s, -2, 2), 0.05 + s * 0.012, 0.45);
      this.dent(pb, h.ny > 0 ? 0.95 : -0.95, 0.62, clamp(h.px - pb.s, -2, 2), 0.03 + s * 0.008, 0.40);
      this.stats.serious++;
      if (this.onImpact) this.onImpact(pb, X, 5 + s * 2.5, true);              // POINTS
      // slow motion and the camera cut only for the high-speed clip: after a shove the player keeps their view to drive on
      if (clip) { this.slowTarget = 0.24; this.slowHold = Math.max(this.slowHold, 2.4); this.shot({ s: h.px, d: h.py, y: 0.6, A: pb, B: X, kind: 'cote', dir: 1, sev: 9, side: h.ny > 0 ? -1 : 1 }, 0.05); }
      else this.shakeReq = Math.max(this.shakeReq, clamp(s * 0.012, 0.04, 0.12));
      this.noise('choc', clip ? 0.35 : clamp(s / 20, 0.3, 0.5));
      { const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
        for (let i = 0; i < 26; i++) this.spark(a.x, 0.40 + this.rnd() * 0.45, a.z, v.vx * 0.8, v.vz * 0.8, 5 + s * 1.5); }
      c = null;
    }
    if (c) { c.cur = Math.max(0, c.cur + s * 0.35 * h.nx * c.dir); c.d += h.ny * 0.03; c.perPlayer = performance.now(); }      // POINTS: a simple clip is enough, what it hits afterwards counts
    if (B && !B.sleep) { B.vs += h.nx * s * 0.3; B.vd += h.ny * s * 0.3; B.perPlayer = performance.now(); }
    if (this.tReal - this.softT > 0.035) {
      this.softT = this.tReal;
      const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
      const n = 2 + Math.floor(Math.min(6, p.v * 0.12));
      for (let i = 0; i < n; i++) this.spark(a.x, 0.45 + this.rnd() * 0.35, a.z, v.vx * 0.6, v.vz * 0.6, 3 + s);
      this.shakeReq = Math.max(this.shakeReq, 0.012 + s * 0.006);
      const c0 = Math.cos(pb.yaw), s0 = Math.sin(pb.yaw);
      const lxS = clamp(-(h.px - pb.s) * s0 + (h.py - pb.d) * c0, -0.95, 0.95), lzS = clamp((h.px - pb.s) * c0 + (h.py - pb.d) * s0, -2.3, 2.3);
      this.dent(pb, lxS, 0.62, lzS, 0.010 + s * 0.005, 0.30, 0.07);
      this.scratchMark(pb, lxS >= 0 ? 0.95 : -0.95, 0.50 + this.rnd() * 0.25, lzS, 0.6 + p.v * 0.02, 0.15 + s * 0.08);
      this.scrapeLvl = Math.max(this.scrapeLvl, 0.35 + s * 0.1);
    }
  }

  impact(A, B, h) {
    const c = this.contact(A, B);
    if (!c) return;
    const pb = this.pb, L = this._cl, nc = this._cn;
    let nx = c.nx, ny = c.ny, nz = c.nz;
    const rvs = B.vs - A.vs, rvd = B.vd - A.vd, sev0 = -(rvd * nx + (B.vy - A.vy) * ny + rvs * nz);
    // a still wreck touched gently acts as a support without waking: that is what lets a pile of metal settle for good
    const supportHeight = B.sleep && sev0 < 1.2;
    // >>> PILE-UP a body frozen by the rest safeguard (desserre) only wakes up on a real impact; the other one moves away
    if (sev0 >= 1.2) { A.frozen = false; B.frozen = false; }
    else if (A.frozen && A.sleep) { if (!B.sleep) this.impact(B, A, h); return; }
    // <<< PILE-UP
    A.sleep = false;
    if (!supportHeight) B.sleep = false;
    if (sev0 > 0.6) { A.still = 0; B.still = 0; }
    // we separate the two bodies until the metal touches without passing through, each according to its mass
    const correction = c.depth + 0.003, ka = supportHeight ? 1 : B.m / (A.m + B.m), kb = 1 - ka;
    A.d -= c.nx * correction * ka; A.y -= c.ny * correction * ka; A.s -= c.nz * correction * ka;
    B.d += c.nx * correction * kb; B.y += c.ny * correction * kb; B.s += c.nz * correction * kb;
    if (supportHeight) {
      let sv = resolveFixe(A, nx, ny, nz, c.px, c.py, c.pz, 0, 0.5, Infinity);
      for (let i = 1; i < nc; i++) { const q = L[i]; sv = Math.max(sv, resolveFixe(A, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.5, Infinity)); }
      drift(A);
      return;
    }
    // a nose dives under the other body, or climbs onto it: the normal tilts, more or less depending on the chance of the contact.
    // That is what lifts a car, makes it climb onto the other, or leaves it flat: two impacts in a row are never alike.
    if (Math.abs(ny) < 0.2 && sev0 > 8 && A.upY > 0.85 && B.upY > 0.85) {
      const k = Math.min(0.46, 0.05 + (sev0 - 8) * 0.012), u = this.rnd();
      ny = (u < 0.58 ? 1 : u < 0.86 ? -1 : 0) * k * (0.30 + this.rnd() * 0.70);
      const q = 1 / Math.hypot(nx, ny, nz); nx *= q; ny *= q; nz *= q;
    }
    // >>> PILE-UP a fast car arriving on a nearly stopped wreck: more than one time in three its nose climbs onto the metal, and it rides up onto the pile
    if (Math.abs(c.ny) < 0.2 && sev0 > 9 && A.upY > 0.85 && B.upY > 0.85) {
      const va = Math.hypot(A.vs, A.vd), vb = Math.hypot(B.vs, B.vd);
      const X = va > vb + 7 && vb < 5 ? A : vb > va + 7 && va < 5 ? B : null;
      if (X && this.rnd() < 0.40) {
        ny = (X === A ? -1 : 1) * (0.30 + this.rnd() * 0.24); nx = c.nx; nz = c.nz;
        const q = Math.sqrt(1 - ny * ny) / (Math.hypot(nx, nz) || 1); nx *= q; nz *= q;
        this.stats.rises = (this.stats.rises || 0) + 1;
      }
    }
    // <<< PILE-UP
    const e0 = energy(A) + energy(B), vyA = A.vy, vyB = B.vy;
    const sev = resolve(A, B, nx, ny, nz, c.px, c.py, c.pz, 0.05 + 0.22 * Math.exp(-Math.max(sev0, 0) / 5), 0.45);
    // the other contact points: there too the metal stops closing in
    for (let i = 1; i < nc; i++) { const q = L[i]; resolve(A, B, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.45); }
    drift(A); drift(B);
    if (sev <= 0) return;
    // the gain in vertical speed follows the violence of the impact: nothing at 30 km/h, a real takeoff at 200
    { const cap = Math.abs(c.ny) > 0.8 ? clamp(sev * 0.12, 1.5, 5) : clamp(sev * 0.19 - 0.4, 1.0, 10.5);
      if (A.vy > Math.max(vyA, 0) + cap) A.vy = Math.max(vyA, 0) + cap;
      if (B.vy > Math.max(vyB, 0) + cap) B.vy = Math.max(vyB, 0) + cap; }
    // hit from the side, a car goes into a slide: its tyres can catch and roll it, or let it spin away
    if (sev > 7) for (const X of [A, B]) {
      const vl = Math.abs(-X.vs * Math.sin(X.yaw) + X.vd * Math.cos(X.yaw));
      if (vl > 5.5 && X.upY > 0.8 && this.rnd() < clamp((vl - 5.5) / 13, 0.12, 0.8)) X.dig = Math.max(X.dig, 0.22 + this.rnd() * 0.33);
    }
    const dE = Math.max(0, e0 - energy(A) - energy(B));
    const near = Math.abs(A.s - pb.s) < 60;
    this.stats.chocs++; this.stats.maxSev = Math.max(this.stats.maxSev, sev);
    if (this.onImpact) this.onImpact(A, B, sev, near);                      // POINTS
    // the metal slides against each other: scratches on both, as long as the slide
    { const vn = rvd * c.nx + (B.vy - A.vy) * c.ny + rvs * c.nz, td = rvd - vn * c.nx, ty = (B.vy - A.vy) - vn * c.ny, ts = rvs - vn * c.nz, vt = Math.hypot(td, ty, ts);
      if (vt > 2.5) {
        const q = this._loc || (this._loc = [0, 0, 0]), len = clamp(vt * 0.06, 0.3, 1.6), k = clamp(vt * 0.035, 0.08, 0.6);
        this.local(A, c.px, c.py, c.pz, q); this.scratchMark(A, q[0] >= 0 ? 0.95 : -0.95, q[1], q[2], len, k);
        this.local(B, c.px, c.py, c.pz, q); this.scratchMark(B, q[0] >= 0 ? 0.95 : -0.95, q[1], q[2], len, k);
      } }
    if (sev < 1.2) return;
    A.crashT = 0; B.crashT = 0;
    A.nDes = 0; B.nDes = 0;      // PILE-UP: a real impact, the rest safeguard (desserre) starts from zero
    // the lost energy crumples the metal of both cars
    const sa = this.crush(A, c.px, c.py, c.pz, -nx, -ny, -nz, dE * 0.5, sev), sb = this.crush(B, c.px, c.py, c.pz, nx, ny, nz, dE * 0.5, sev);
    // the metal also marks at the other contact points
    if (sev > 4) for (let i = 1; i < nc && i < 4; i++) { const q = L[i]; if (Math.hypot(q.px - c.px, q.py - c.py, q.pz - c.pz) < 0.7) continue; this.dentAt(A, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); this.dentAt(B, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); }
    // crushed bodies move closer by that much: the dented metal lets in what dented it, with no gap or pass-through
    if (sa > 0) { A.d += nx * sa; A.s += nz * sa; drift(A); }
    if (sb > 0) { B.d -= nx * sb; B.s -= nz * sb; drift(B); }
    if (!near) return;
    // effects at the contact point
    const a = this.toWorld(c.pz, c.px, this._b);
    const v = this.velWorld(a.th, (A.vs + B.vs) * 0.5, (A.vd + B.vd) * 0.5, this._v);
    const cx = a.x, cz = a.z, cy = c.py;
    this.gNow = this.gAt(c.pz, c.px);
    // >>> EFFECTS everything the impact throws out (see choc()): flash, spray, glass, paint, dust, recognisable debris, fluids
    this.choc(A, B, c.pz, c.px, cy, nz, nx, sev, rvs + sev0 * nz, rvd + sev0 * nx);
    if (sev >= 15 && this.playerDyn && !this.accBig) { this.accBig = true; this.stats.gros++; }
    // <<< EFFECTS
    this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
    this.noise('choc', clamp(sev / 28, 0.2, 1));
    if (sev >= SERIEUX) this.stats.serious++;
    // >>> PILE-UP as long as things are still hitting around the player, the crash isn't over (see chaineVive())
    if (sev >= SERIEUX) this.tImpact = this.tReal;
    // <<< PILE-UP
    const joueur = A === pb || B === pb;
    if (sev >= RALENTI && (joueur || this.cam.on)) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      // >>> CAMERAS big impacts are held longer, and deeper; an impact between two other cars, less
      if (sev > 30) this.slowTarget = 0.135;
      if (joueur) this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.078, 1.5, 4.5));
      else if (this.slowHold < 1.0 + sev * 0.045) this.slowHold = Math.min(this.slowHold + 0.6, clamp(1.0 + sev * 0.045, 1.2, 2.6));
      // <<< CAMERAS
      this.calm = 0; this.straighten = false; pb.free = false;
      if (joueur || (this.cam.on && sev >= 7)) {      // OTHERS: threshold lowered from 9 to 7, the camera goes to see other cars' impacts more often
        const O = A === pb ? B : A;
        let kind = 'suite';
        if (joueur && !this.cam.on) {
          const lz = (c.pz - pb.s) * Math.cos(pb.yaw) + (c.px - pb.d) * Math.sin(pb.yaw);
          kind = (!O.ref && O.kind === 'trafic' && jctDist(c.pz) < 20) ? 'carrefour' : Math.abs(lz) < 1.2 ? 'cote' : O.kind === 'garee' ? 'garee' : (O.ref && O.ref.dir < 0 && lz > 0) ? 'frontal' : (O.ref && O.ref.cur < 2 && lz > 0) ? 'file' : 'arriere';
        }
        // >>> CAMERAS an impact between two other cars is filmed in their own driving direction
        if (!joueur) { this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: A.vs + B.vs >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, Math.hypot(pb.vs, pb.vd) < 4 ? 1.2 : 1.6); return; }
        // <<< CAMERAS
        this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: pb.vs + this.world.p.v >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, joueur ? 0.9 : 1.2);
      }
    }
  }

  // Camera cut: an angle dedicated to the impact. minGap: minimum real time since the previous cut.
  shot(info, minGap) {
    // >>> CAMERAS the biggest impact of the sequence gets its angle, even right after a cut; a long pile-up gets more shots;
    // we don't leave a shot taken ahead of its impact before it happens, nor the two cars already being watched, nor a part just picked up
    const C = this.cam, gros = C.on && info.sev >= 13 && info.sev > C.sevMax * 1.15 && !C.heroVu && info.kind !== 'arrivee';
    if (C.on && (C.since < (gros ? 0.5 : Math.max(minGap, 0.9)) || this.nCuts >= (gros ? 14 : 10))) return;
    if (C.on && !gros) {
      const T = C.indicator;
      if (T) { const a = T.A.body || T.A, b = T.B.body || T.B; if ((T.avant && !T.choc) || ((info.A === a || info.A === b || info.B === a || info.B === b) && T.t < 2.2)) return; }
      if (C.follows && C.follows.on && C.follows.t < 0.7) return;
    }
    // <<< CAMERAS
    const was = this.cam.on;
    if (!was) this.nCuts = 0;
    this.nCuts++;
    if (this.cam.cut(info)) { this.stats.cutCount++; if (!was) this.stats.slowMos++; }
    else if (!was && this.slowHold > 0 && this.ts > 0.9) this.stats.slowMos++;
  }

  paintOf(b) { return b === this.pb ? (this.playerPaint || [0.004, 0.165, 0.155]) : (CAR_PAINTS[b.paint] || [0.2, 0.2, 0.2]); }

  // Local dent (car frame): at most MAX_DENTS; a hit that lands in an existing hollow (measured by their
  // sizes) deepens it, elsewhere it makes a new one. When full, the list drops the shallowest.
  dent(X, lx, ly, lz, depth, r, cap = 0.36) {
    const dm = X.dm;
    let hit = null, best = 1e9;
    for (const d of dm.dents) {
      const g = Math.hypot(d.x - lx, d.z - lz), lim = 0.45 * (Math.sqrt(d.r) + Math.sqrt(r));
      if (g < lim && Math.abs(d.y - ly) < 0.5 && g / lim < best) { best = g / lim; hit = d; }
    }
    if (hit) { hit.w = Math.min(cap, Math.max(hit.w, depth) + depth * 0.3); hit.x = (hit.x + lx) * 0.5; hit.z = (hit.z + lz) * 0.5; hit.r = Math.max(hit.r, r); }
    else {
      dm.dents.push({ x: lx, y: ly, z: lz, w: Math.min(cap, depth), r });
      if (dm.dents.length > MAX_DENTS) { dm.dents.sort((u, v) => v.w - u.w); dm.dents.length = MAX_DENTS; }
    }
    dm.any = true;
  }

  // Small dent at point P (road frame) of car X.
  dentAt(X, px, py, pz, depth) {
    const R = X.R, dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    this.dent(X, clamp(R[0] * dx + R[3] * dy + R[6] * dz, -0.95, 0.95), clamp(R[1] * dx + R[4] * dy + R[7] * dz + HC, 0.2, 1.3), clamp(R[2] * dx + R[5] * dy + R[8] * dz, -2.3, 2.3), depth, 0.14, 0.14);
  }
  // Point P (road frame: d, y, s) in car X's frame (origin on the ground under its centre).
  local(X, px, py, pz, out) {
    const R = X.R, dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    out[0] = R[0] * dx + R[3] * dy + R[6] * dz; out[1] = R[1] * dx + R[4] * dy + R[7] * dz + HC; out[2] = R[2] * dx + R[5] * dy + R[8] * dz;
    return out;
  }
  // Window i (0 windscreen, 1 rear window, 2 left, 3 right) at least at level n; vitres(): all of them.
  windowPane(dm, i, n) { if (dm.win[i] < n) dm.win[i] = n; if (dm.glass < n) dm.glass = n; dm.any = true; }
  windows(dm, n) { for (let i = 0; i < 4; i++) this.windowPane(dm, i, n); }
  // A car on its side or upside down touching the ground: the windows on the scraping side fall out, all of them crack.
  windowsOnGround(X) {
    const dm = X.dm, up = X.R[3];            // vertical component of the side axis: lying on its side if it is large
    if (Math.abs(up) > 0.65) { this.windowPane(dm, up < 0 ? 3 : 2, 2); this.windowPane(dm, 0, 1); this.windowPane(dm, 1, 1); }
    else { this.windows(dm, 1); this.windowPane(dm, 2, 2); this.windowPane(dm, 3, 2); }
  }
  // A door's latch (0 left, 1 right) gives way: the door opens slightly and swings with the body's momentum.
  openDoor(X, i, w) {
    const dm = X.dm;
    if (dm.parts.doors[i] || dm.porteOn[i]) return;
    dm.porteOn[i] = 1; dm.porte[i] = 0.04; dm.porteW[i] = w; dm.any = true;
  }
  // The hood unlatches: its nose lifts, the wind and bumps make it flap.
  openHood(X, w) {
    const dm = X.dm;
    if (dm.parts.hood || dm.hoodOn) return;
    dm.hoodOn = 1; dm.capot = 0.03; dm.hoodW = w; dm.any = true;
  }
  // Unlatched doors and hood: each pivots on its hinge under what the body goes through (braking, impact, cornering,
  // spinning, gravity depending on whether it is upright or on its side) and, for the hood, the driving wind. A door that slams against its stop too hard
  // tears off; a hood flapping at high speed ends up flying away.
  openingParts(b, dt) {
    const dm = b.dm;
    if (!dm.porteOn[0] && !dm.porteOn[1] && !dm.hoodOn) { b.pv0 = b.vd; b.pv1 = b.vy; b.pv2 = b.vs; return; }
    const R = b.R, idt = dt > 1e-5 ? 1 / dt : 0;
    // body's acceleration (road frame), then the force felt by a free part: -acceleration + gravity
    const ad = ((b.vd - (b.pv0 ?? b.vd)) * idt), ay = ((b.vy - (b.pv1 ?? b.vy)) * idt), as = ((b.vs - (b.pv2 ?? b.vs)) * idt);
    b.pv0 = b.vd; b.pv1 = b.vy; b.pv2 = b.vs;
    const fd = clamp(-ad, -150, 150), fy = clamp(-ay - G, -150, 150), fs = clamp(-as, -150, 150);
    const fx = R[0] * fd + R[3] * fy + R[6] * fs, fyl = R[1] * fd + R[4] * fy + R[7] * fs, fz = R[2] * fd + R[5] * fy + R[8] * fs;
    const wy = R[1] * b.w[0] + R[4] * b.w[1] + R[7] * b.w[2];            // yaw in the car's frame: the spin flings the doors
    const sp = Math.hypot(b.vs, b.vd), u = Math.max(0, R[2] * b.vd + R[5] * b.vy + R[8] * b.vs);   // the car's forward speed
    for (let i = 0; i < 2; i++) {
      if (!dm.porteOn[i]) continue;
      if (dm.parts.doors[i]) { dm.porteOn[i] = 0; continue; }
      const sd = i ? 1 : -1, a = dm.porte[i], ca = Math.cos(a), sa = Math.sin(a);
      // door centre (0.56 m from the hinge); tangent of the opening direction
      const rx = sd * (0.92 + 0.56 * sa), rz = 0.70 - 0.56 * ca;
      // the wind of the car's own speed presses an open door back towards its frame (the hinge is at the front)
      const ft = (fx + wy * wy * rx) * sd * ca + (fz + wy * wy * rz) * sa - u * u * 0.018 * sa;
      let w = dm.porteW[i] + (ft * 1.34 - dm.porteW[i] * 1.6 + (sp > 2 ? (this.rnd() - 0.5) * 3 : 0)) * dt;
      let na = a + w * dt;
      if (na < 0) { na = 0; w = -w * 0.25; }
      if (na > 1.25) {
        na = 1.25;
        if (w > 7.5 && this.rnd() < 0.5) { this.detach(b, 4, i); dm.porteOn[i] = 0; dm.porte[i] = 0; continue; }
        w = -w * 0.3;
      }
      dm.porte[i] = na; dm.porteW[i] = w;
    }
    if (dm.hoodOn) {
      if (dm.parts.hood) dm.hoodOn = 0;
      else {
        const a = dm.capot, ca = Math.cos(a), sa = Math.sin(a);
        // the wind rushes under the open nose; turbulence makes it flap
        const air = u * u * (0.012 + 0.06 * sa) * ca + (u > 6 ? (this.rnd() - 0.5) * u * u * 0.05 : 0);
        const ft = fyl * ca - fz * sa;
        let w = dm.hoodW + (ft * 1.29 + air - dm.hoodW * 1.2) * dt;
        let na = a + w * dt;
        if (na < 0) { na = 0; w = -w * 0.35; }
        if (na > 1.1) {
          na = 1.1;
          if (w > 5 && u > 14 && this.rnd() < 0.35) { this.detach(b, 2, 0); dm.hoodOn = 0; dm.capot = 0; }
          w = -w * 0.3;
        }
        if (dm.hoodOn) { dm.capot = na; dm.hoodW = w; }
      }
    }
  }
  // The metal scrapes at local point (lx, ly, lz) of a side: a band of scratches, which grows as long as it scrapes.
  scratchMark(X, lx, ly, lz, len, k) {
    if (Math.abs(lx) < 0.6 || ly < 0.25 || ly > 0.93 || !(k > 0)) return;
    const dm = X.dm, s = lx > 0 ? 1 : -1, z0 = clamp(lz - len * 0.5, -2.4, 2.4), z1 = clamp(lz + len * 0.5, -2.4, 2.4);
    let h = null;
    for (const r of dm.ray) if (r.s === s && Math.abs(r.y - ly) < 0.14 && z0 < r.z1 + 0.4 && z1 > r.z0 - 0.4) h = r;
    if (h) { h.z0 = Math.min(h.z0, z0); h.z1 = Math.max(h.z1, z1); h.k = Math.min(1, h.k + k); h.y += (ly - h.y) * 0.15; }
    else {
      dm.ray.push({ s, y: ly, z0, z1, k: Math.min(1, k) });
      if (dm.ray.length > 4) { dm.ray.sort((a, b) => b.k * (b.z1 - b.z0) - a.k * (a.z1 - a.z0)); dm.ray.length = 4; }
    }
    dm.any = true;
  }
  // Energy E (joules) absorbed by car X, hit at point P in direction (fx, fy, fz).
  // Returns the shortening gained along its axis (to bring the bodies closer).
  crush(X, px, py, pz, fx, fy, fz, E, sev) {
    const R = X.R, dm = X.dm;
    const dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    const lx = clamp(R[0] * dx + R[3] * dy + R[6] * dz, -0.95, 0.95), ly = clamp(R[1] * dx + R[4] * dy + R[7] * dz + HC, 0.15, 1.3), lz = clamp(R[2] * dx + R[5] * dy + R[8] * dz, -2.3, 2.3);
    const nlx = R[0] * fx + R[3] * fy + R[6] * fz, nly = R[1] * fx + R[4] * fy + R[7] * fz, nlz = R[2] * fx + R[5] * fy + R[8] * fz;
    let gain = 0;
    dm.any = true;
    if (Math.abs(nlz) > 0.55 && Math.abs(lz) > 1.2 && lz * nlz < 0) {
      if (lz > 0) {
        const f0 = dm.front;
        dm.front = Math.min(0.60, Math.sqrt(f0 * f0 + 2 * E / KF));
        dm.fBias += (clamp(lx / 0.6, -1, 1) - dm.fBias) * (f0 > 0.05 ? 0.4 : 1);
        dm.hood = clamp(dm.front / 0.30, 0, 1);
        gain = dm.front - f0; X.crF = dm.front;
        if (dm.front > 0.20) dm.steam = Math.max(dm.steam, 7 + this.rnd() * 7);
        if (dm.front > 0.13) dm.leak = Math.max(dm.leak, 14);
        if (dm.front > 0.45) X.smoke = Math.max(X.smoke, 8 + this.rnd() * 6);
        if (sev > 3) dm.lamps |= lx < -0.25 ? 4 : lx > 0.25 ? 8 : 12;            // the headlights on the impact side
        if (dm.front > 0.09 && this.rnd() < 0.6) this.openHood(X, 1.5 + this.rnd() * 3 + sev * 0.12);
      } else {
        const r0 = dm.rear;
        dm.rear = Math.min(0.34, Math.sqrt(r0 * r0 + 2 * E / KR));
        dm.rBias += (clamp(lx / 0.6, -1, 1) - dm.rBias) * (r0 > 0.05 ? 0.4 : 1);
        dm.trunk = clamp(dm.rear / 0.22, 0, 1);
        gain = dm.rear - r0; X.crR = dm.rear;
        if (dm.rear > 0.22) dm.leak = Math.max(dm.leak, 10);
        if (sev > 3) dm.lamps |= lx < -0.25 ? 1 : lx > 0.25 ? 2 : 3;
      }
      gain *= Math.abs(nlz);
    } else if (Math.abs(nly) > 0.7) {
      if (ly > 0.9) dm.roof = Math.min(0.24, dm.roof + Math.sqrt(2 * E / 2.5e6));
    } else {
      // side dent: wide, at door height
      const side = lx >= 0 ? 0.95 : -0.95;
      let w0 = 0;
      for (const q of dm.dents) if (Math.abs(q.x - side) < 0.1 && Math.abs(q.z - lz) < 0.8) w0 = Math.max(w0, q.w);
      const w1 = Math.min(0.34, Math.sqrt(w0 * w0 + 2 * E / KSIDE));
      this.dent(X, side, clamp(ly, 0.45, 0.80), lz, w1, 1.15, 0.34);
      gain = (w1 - w0) * Math.abs(nlx) * 0.8;
    }
    // one more local hit, for detail
    if (sev > 2.5) this.dent(X, lx, ly, lz, clamp(sev * 0.005, 0.02, 0.11), 0.16, 0.16);
    for (let i = 0; i < 4; i++) if (sev > 8 && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 0.85) dm.wheels[i] = Math.max(dm.wheels[i], clamp((sev - 8) / 13, 0.25, 1));
    // windows break where it hits: a side loses its own, a nose cracks the windscreen, a rear the rear window; very big impacts
    // twist the body and crack everything
    if (sev > 7) {
      const sd = lx >= 0 ? 3 : 2;
      if (Math.abs(lx) > 0.6 && Math.abs(lz) < 1.8) this.windowPane(dm, sd, sev > 13 ? 2 : 1);
      if (lz > 0.9 || (ly > 0.95 && lz > -0.2)) this.windowPane(dm, 0, 1);
      if (lz < -1.2 || (ly > 0.95 && lz < 0.2)) this.windowPane(dm, 1, 1);
      if (sev > 19) { this.windows(dm, 1); if (Math.abs(lx) > 0.6) this.windowPane(dm, sd, 2); }
      if (sev > 28) this.windows(dm, 2);
    }
    if (sev > 6.5 && lz > 1.7 && dm.bumpF === 0) { dm.bumpF = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangF = lx >= 0 ? 1 : -1; dm.tF = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, 1); }
    // what leaves for good: a wheel caught in the impact, the hood of a crushed nose, the trunk, a door, a mirror
    { const P = dm.parts, lat = Math.abs(nlx) > 0.6 && Math.abs(nlz) <= 0.55;
      if (sev > 11) for (let i = 0; i < 4; i++) if (!P.wheels[i] && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 1.0 && this.rnd() < clamp((sev - 11) / 24, 0.12, 0.7)) this.detach(X, 1, i);
      if (lz > 1.2 && dm.front > 0.28 && !P.hood && this.rnd() < 0.5) this.detach(X, 2, 0);
      if (lz < -1.2 && dm.rear > 0.17 && !P.trunk && this.rnd() < 0.45) this.detach(X, 3, 0);
      // door: a square hit smashes it in and the latch gives way (it opens and flaps); only a very violent hit tears it off
      if (lat) {
        const sd = lx >= 0 ? 1 : 0;
        if (sev > 6 && Math.abs(lz) < 1.4) {
          if (sev > 16 && this.rnd() < 0.4) this.detach(X, 4, sd);
          else if (this.rnd() < 0.65) this.openDoor(X, sd, (this.rnd() - 0.3) * 2);
        }
        if (sev > 2.5 && this.rnd() < 0.7) this.detach(X, 6, sd);
      } else {
        if (sev > 14 && this.rnd() < 0.35) this.detach(X, 6, this.rnd() < 0.5 ? 0 : 1);
        // a big head-on or rear impact warps the body: a door can come unstuck
        if (sev > 11 && this.rnd() < 0.3) this.openDoor(X, this.rnd() < 0.5 ? 0 : 1, 0.5 + this.rnd() * 1.5);
      } }
    if (sev > 6.5 && lz < -1.7 && dm.bumpR === 0) { dm.bumpR = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangR = lx >= 0 ? 1 : -1; dm.tR = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, -1); }
    // >>> EFFECTS a crushed engine or a squashed fuel tank can catch fire (see allume())
    this.isLit(X, sev, lz);
    // <<< EFFECTS
    return Math.max(0, gain) * 0.9;
  }

  // The bumper comes off: a real chrome part that spins and falls back down.
  dropBumper(X, end) {
    if (end > 0) X.dm.bumpF = 2; else X.dm.bumpR = 2;
    this.detach(X, 5, end > 0 ? 0 : 1, true);
  }
  // A part leaves car X: wheel (1), hood (2), trunk (3), door (4), bumper (5), mirror (6). idx: which one.
  detach(X, kind, idx, already = false) {
    const dm = X.dm, P = dm.parts, R = X.R, pb = this.pb;
    dm.any = true;
    if (kind === 1) { if (P.wheels[idx]) return; P.wheels[idx] = 1; X.wOff[idx] = 1; this.stats.wheelSet++; }
    else if (kind === 2) { if (P.hood) return; P.hood = 1; }
    else if (kind === 3) { if (P.trunk) return; P.trunk = 1; }
    else if (kind === 4) { if (P.doors[idx]) return; P.doors[idx] = 1; }
    else if (kind === 6) { if (P.mirrors[idx]) return; P.mirrors[idx] = 1; }
    else if (kind === 5 && !already) { if ((idx ? dm.bumpR : dm.bumpF) > 1.5) return; if (idx) dm.bumpR = 2; else dm.bumpF = 2; }
    this.stats.pieces++;
    if (Math.abs(X.s - pb.s) > 110) return;
    // centre of the part in the car's frame
    const def = PIECES[kind];
    let cx = def.c[0], cy = def.c[1], cz = def.c[2];
    if (kind === 1) { cx = WHEELS[idx][0]; cz = WHEELS[idx][1]; }
    else if (kind === 4 || kind === 6) cx *= idx ? 1 : -1;
    else if (kind === 5) cz = idx ? -2.38 + dm.rear : 2.38 - dm.front;
    else if (kind === 2) cz -= dm.front * 0.5;
    else if (kind === 3) cz += dm.rear * 0.5;
    const lx = cx, ly = cy - HC, lz = cz;
    const rx = R[0] * lx + R[1] * ly + R[2] * lz, ry = R[3] * lx + R[4] * ly + R[5] * lz, rz = R[6] * lx + R[7] * ly + R[8] * lz;
    const w = X.w;
    // speed of the attachment point, plus the push that tears it off: outwards, and upwards for a hood caught by the wind
    let vd = X.vd + w[1] * rz - w[2] * ry, vy = X.vy + w[2] * rx - w[0] * rz, vs = X.vs + w[0] * ry - w[1] * rx;
    const ox = kind === 2 || kind === 3 || kind === 5 ? 0 : Math.sign(cx), sp = Math.hypot(X.vs, X.vd);
    const out = (kind === 1 ? 2.5 + this.rnd() * 4.5 : 1 + this.rnd() * 2.5), up = kind === 2 ? 2.5 + Math.min(6, sp * 0.16) * this.rnd() : kind === 3 ? 2 + this.rnd() * 2.5 : 1 + this.rnd() * 3;
    vd += R[0] * ox * out + R[1] * up + (this.rnd() - 0.5) * 2; vy += R[3] * ox * out + Math.abs(R[4]) * up + 0.5; vs += R[6] * ox * out + R[7] * up + (this.rnd() - 0.5) * 2;
    if (kind === 2) { vs *= 0.72; vd *= 0.72; }                 // a torn-off hood stays behind, it glides
    // >>> EFFECTS (blackened paint if the car has burned)
    const col = kind === 1 ? [0.03, 0.03, 0.032] : kind === 5 || kind === 6 ? [0.55, 0.56, 0.58] : this.paintNow(X);
    // <<< EFFECTS
    const i = this.piece(kind, X.s + rz, X.d + rx, X.y + ry, vs, vy, vd, def.h[0], def.h[1], def.h[2], col[0], col[1], col[2], kind === 1 ? 2 : kind === 5 || kind === 6 ? 1 : 0.5, 40);
    if (i < 0) return;
    const D = this.D, q = X.q;
    D.q[i * 4] = q[0]; D.q[i * 4 + 1] = q[1]; D.q[i * 4 + 2] = q[2]; D.q[i * 4 + 3] = q[3];
    const sw = kind === 1 ? 4 : kind === 2 ? 5 : 7;
    D.w[i * 3] = w[0] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 1] = w[1] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 2] = w[2] + (this.rnd() - 0.5) * sw;
    D.idx[i] = idx; D.own[i] = X.id; D.hero[i] = X === pb ? 1 : 0;
    D.ctr[i * 3] = cx; D.ctr[i * 3 + 1] = cy; D.ctr[i * 3 + 2] = cz;
    // >>> CAMERAS a wheel, a hood or a bumper flying off: the camera may follow it for a moment
    this.cam.pieceSeen(kind, D.s[i], D.d[i], D.y[i]);
    // <<< CAMERAS
    if (Math.abs(X.s - pb.s) < 60) this.noise('piece', kind === 1 ? 0.3 : 0.22);
  }
  // Ground height at (s, d): flat on the road, terrain elsewhere.
  gAt(s, d) { return d < 7.45 && d > -7.45 ? 0 : this.world.groundH(s, d); }
  // >>> EFFECTS shards of all sizes: a dust of glass that flies fast and high, bigger pieces that fall back near the metal
  glassBurst(x, y, z, vx, vz, n, sp) {
    // GPU PARTICLES: five times as many pieces, most of them the little cubes tempered glass breaks into
    if (this.gpOn(true)) {
      const g = this.gp, gy = this.gNow;
      for (let i = 0; i < n * 5; i++) {
        const an = this.fr() * 6.283, gros = this.fr() < 0.10, s = (0.5 + this.fr() * sp) * (gros ? 0.6 : 1) * (0.7 + this.fr() * 0.5), k = 0.7 + this.fr() * 0.3;
        g.shard(x + (this.fr() - 0.5) * 1.3, y + this.fr() * 0.5, z + (this.fr() - 0.5) * 1.3, vx * k + Math.cos(an) * s, 0.5 + this.fr() * (gros ? 2.6 : 4.6), vz * k + Math.sin(an) * s,
          16 + this.fr() * 9, gros ? 0.026 + this.fr() * 0.030 : 0.006 + this.fr() * 0.014, false, 1, 1, 1, (this.fr() - 0.5) * 24, gy);
      }
      this.tGlass = this.tReal;
      return;
    }
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, gros = this.fr() < 0.22, s = (0.5 + this.fr() * sp) * (gros ? 0.6 : 1), k = 0.7 + this.fr() * 0.3;
      this.fx(1, 0, x + (this.fr() - 0.5) * 1.3, y + this.fr() * 0.5, z + (this.fr() - 0.5) * 1.3, vx * k + Math.cos(an) * s, 0.5 + this.fr() * (gros ? 2.6 : 4.6), vz * k + Math.sin(an) * s,
        3, gros ? 0.030 + this.fr() * 0.030 : 0.009 + this.fr() * 0.017, 1, 1, 1, 1, this.fr() * 6, (this.fr() - 0.5) * 24);
    }
    this.tGlass = this.tReal;
  }
  // <<< EFFECTS
  landing(b, vin) {
    b.tLand = 0.3;
    const a = this.toWorld(b.s, b.d, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v), dm = b.dm;
    const g0 = this.gNow = this.gAt(b.s, b.d);
    // a violent landing tears off what sticks out: a wheel, a door, a mirror, the hood
    if (vin > 4.5) {
      const P = dm.parts, k = clamp((vin - 4.5) / 9, 0.08, 0.7);
      if (b.upY > 0.5) { for (let i = 0; i < 4; i++) if (this.rnd() < k * 0.45) { dm.wheels[i] = Math.max(dm.wheels[i], 0.5); if (this.rnd() < 0.5) this.detach(b, 1, i); } }
      else {
        const sd = b.R[3] < 0 ? 1 : 0;
        if (this.rnd() < k) this.detach(b, 6, sd);
        if (this.rnd() < k * 0.6) this.detach(b, 4, sd);
        if (!P.hood && dm.front > 0.15 && this.rnd() < k * 0.7) this.detach(b, 2, 0);
        if (this.rnd() < k * 0.35) this.detach(b, 1, Math.floor(this.rnd() * 4));
      }
    }
    if (Math.abs(b.s - this.pb.s) > 70) return;
    // >>> EFFECTS the body lands: a ring of beige dust blown along the ground, and paint flakes
    { const bvx = v.vx, bvz = v.vz, nb = Math.floor(clamp(2 + vin * 0.7, 3, 9));
      for (let i = 0; i < nb; i++) {
        const g = 0.52 + this.fr() * 0.12, an = (i + this.fr()) / nb * 6.283, sp = 1.5 + vin * 0.35 + this.fr() * 2;
        this.puff(2, 1, a.x + Math.cos(an) * 1.2, g0 + 0.2, a.z + Math.sin(an) * 1.2, bvx * 0.25 + Math.cos(an) * sp, 0.3 + this.fr() * 0.6, bvz * 0.25 + Math.sin(an) * sp,
          0.9 + this.fr() * 0.8, 0.32 + this.fr() * 0.25, g * 1.06, g * 0.95, g * 0.80, 0.24, 1.6 + vin * 0.1);
      }
      this.flakes(b, a.x, g0 + 0.3, a.z, bvx * 0.6, bvz * 0.6, Math.floor(clamp(vin * 2, 4, 20)), 2 + vin * 0.2);
      if (this.gpOn(true)) { this.gNow = g0; this.gpGround(a.x, a.z, bvx * 0.25, bvz * 0.25, Math.floor(clamp(10 + vin * 4, 14, 70)), Math.floor(clamp(25 + vin * 5, 30, 100)), 1.5 + vin * 0.3, 0, 0, 0); } }
    // <<< EFFECTS
    if (b.upY < 0.5) {
      this.windowsOnGround(b);
      if (b.upY < 0) dm.roof = Math.min(0.24, dm.roof + vin * 0.022);
      else this.dent(b, b.R[3] < 0 ? 0.95 : -0.95, 0.75, 0, clamp(vin * 0.03, 0.05, 0.22), 0.6);
      this.glassBurst(a.x, g0 + 0.4, a.z, v.vx, v.vz, Math.floor(clamp(vin * 9, 16, 70)), 2 + vin * 0.3);
    }
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.02, 0.02, 0.16)); this.noise('choc', clamp(vin / 14, 0.15, 0.6));
  }
  curbHit(b, vin) {
    const side = b.hitD > b.d ? 1 : -1, dm = b.dm;
    // kerb, low wall or facade hit at an angle: a wheel bends, sometimes it comes off
    if (vin > 6) { dm.any = true; for (let i = 0; i < 4; i++) if (WHEELS[i][0] * b.R[0] * side > 0 && this.rnd() < 0.6) { dm.wheels[i] = Math.max(dm.wheels[i], clamp(vin / 16, 0.25, 1)); if (vin > 9 && this.rnd() < 0.4) this.detach(b, 1, i); } }
    if (Math.abs(b.s - this.pb.s) > 60) return;
    const a = this.toWorld(b.s, b.hitD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
    this.gNow = this.gAt(b.s, b.hitD);
    for (let i = 0; i < 4 + vin * 1.5; i++) this.spark(a.x, b.hitY + 0.08 + this.rnd() * 0.15, a.z, v.vx * 0.6, v.vz * 0.6, 2.5 + vin * 0.5);
    if (vin > 3 && this.gpOn(true)) this.gpGround(a.x, a.z, v.vx * 0.4, v.vz * 0.4, Math.floor(8 + vin * 3), Math.floor(16 + vin * 6), 1 + vin * 0.25, 2, 0, 0);      // crumbs of the kerb
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.012, 0.02, 0.12)); this.noise('choc', clamp(vin / 16, 0.12, 0.5));
  }

  // >>> EXHAUST smoke from the two exhaust outlets of the player's car: a wisp at idle and cruising, grey puffs
  // at full load (thicker at launch and high in the revs), a cloud at each gear change, and when lifting off
  // at high rpm a pop: a black puff that glows for a moment. Lowest priority: it gives way to crash smoke.
  // EXHAUST: the tip of an outlet (lx: -0.50 or 0.50) as the car is drawn: heading, roll, pitch (the body squats under
  // acceleration, dives under braking, leans in corners), height (bumps, jumps). Same computation as carMatrix (main.js). The jet goes towards
  // the back of the body. Result in out: x, y, z (world), jx, jy, jz (jet direction).
  tailpipe(lx, out) {
    const w = this.world, p = w.p, a = this.toWorld(p.s, p.d, this._b), h = a.th + p.yaw, r = p.roll || 0, t = -(p.pitch || 0);
    const ch = Math.cos(h), sh = Math.sin(h), cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(t), sp = Math.sin(t);
    const col = (ax, ay, az) => { const y = ay * cp + az * sp, z = -ay * sp + az * cp; return [ax * ch + z * sh, y, -ax * sh + z * ch]; };
    const X = col(cr, sr, 0), Y = col(-sr, cr, 0), Z = col(0, 0, 1);
    const ly = 0.27, lz = -2.40, y0 = w.smash && w.smash.y ? w.smash.y : 0;
    out.x = a.x + X[0] * lx + Y[0] * ly + Z[0] * lz; out.y = y0 + X[1] * lx + Y[1] * ly + Z[1] * lz; out.z = a.z + X[2] * lx + Y[2] * ly + Z[2] * lz;
    out.jx = -Z[0]; out.jy = -Z[1]; out.jz = -Z[2];
    return out;
  }
  echappement(dt) {
    const w = this.world, p = w.p, ent = this.inputRef || {};
    if (this.playerDyn || !Number.isFinite(p.s) || this.fadePhase) { this.eEch = 0; return; }
    const gas = ent.brake > 0 ? 0 : (ent.gas || 0), rpm = p.rpm || 900, av = Math.abs(p.v), kRpm = clamp((rpm - 900) / 6100, 0, 1);
    this.tEngine = (this.tEngine || 0) + dt;
    this.gasEch = gas;
    // EXHAUST like a real one: the gases leave the pipe as a jet (faster the harder and faster the engine runs), slow down in the air
    // in less than a metre, then stay where the car left them, caught in its wake and the breeze, swelling and dissipating.
    // With a hot engine, they are barely visible. What you see: white vapour with a cold engine, and black puffs from a rich engine —
    // a brief burst when you floor the throttle (blacker low in the revs) or on a gear change, not a continuous plume.
    const froid = clamp(1 - this.tEngine / 60, 0, 1);
    const dg = gas - (this.gasNoir === undefined ? gas : this.gasNoir);
    this.gasNoir = gas;
    if (dg > 0.35) this.sootT = Math.max(this.sootT || 0, 0.55 + 0.45 * (1 - kRpm));
    if (p.passage !== this.exhaustShift) { if (this.exhaustShift !== undefined && gas > 0.4) this.sootT = Math.max(this.sootT || 0, 0.5); this.exhaustShift = p.passage; }
    this.sootT = (this.sootT || 0) * Math.exp(-dt * 2.6);
    const heavy = gas * (0.32 + 0.28 * (1 - kRpm));      // flat out: an old rich V8 smokes dark while accelerating (lower in the revs)
    const isBlack = clamp(this.sootT + heavy + froid * gas * 0.15, 0, 0.95);
    this.exhaustSoot = isBlack;
    // jet speed at the outlet (m/s, relative to the car); puff rate, which follows the engine
    const jet = 1.6 + gas * (1.6 + 2.6 * kRpm) + this.sootT * 1.6, jetG = 2.4 + gas * (2.0 + 3.0 * kRpm) + this.sootT * 2.0;      // (GPU: the jet as it leaves, before it mixes)      // (the hot jet mixes with the air within 20 to 40 cm: that is where the smoke appears)
    let flowRate = 7 + rpm / 450 * (0.4 + 0.6 * gas) + isBlack * 14;
    flowRate = Math.max(flowRate, Math.min(46, av * 1.2));
    if (this.leger) flowRate *= 0.55;      // (fewer puffs, a little bigger: same look)      // while driving: enough for a continuous wisp behind the car
    const ceiling = (av < 6 ? 36 : 52) * (this.leger ? 0.55 : 1);      // (tyre smoke keeps its place in the same budget)
    const kL = 1 / (1 + av / 30);      // (when fast, the smoke is quickly behind the camera: it lives less, and makes room for new ones)
    this.backfires(dt, gas, rpm, av);
    if (this.gpOn(true)) { this.gpExhaust(dt, gas, kRpm, isBlack, froid, jetG, av, rpm, kL); return; }
    this.eEch = (this.eEch || 0) + dt * flowRate;
    if (this.eEch < 1) return;
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * Math.cos(p.yaw), p.v * Math.sin(p.yaw), this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    const T = [this.tailpipe(-0.50, this._tu0 || (this._tu0 = {})), this.tailpipe(0.50, this._tu1 || (this._tu1 = {}))];
    // the air behind a moving car is dragged along with it: the wake carries the smoke at ~30 % of its speed
    // the wake: just behind a moving car, the air is dragged almost at its speed (the low-pressure bubble behind the
    // body); the smoke swirls there behind the bumper, then the wake runs out and it stays behind
    const wkx = vcx * 0.92, wkz = vcz * 0.92;
    while (this.eEch >= 1) {
      this.eEch -= 1;
      if (this.nSmoke >= ceiling - 1) { this.eEch = 0; break; }
      const u = this.eEch / flowRate;      // the exact age of this pair: we place it where it would be, for a wisp without clumps
      for (let si = 0; si < 2; si++) {
        const t = T[si];
        const sp = jet * (0.85 + 0.3 * this.fr()), ou = 0.10 * jet;      // a cone: the jet opens up a little
        const vx = vcx + t.jx * sp + (this.fr() - 0.5) * ou, vy = t.jy * sp * 0.3 + 0.8 + this.fr() * 0.5, vz = vcz + t.jz * sp + (this.fr() - 0.5) * ou;
        const x = t.x + (vx - vcx) * u * 0.6, y = Math.max(this.gNow + 0.05, t.y + vy * u * 0.6), z = t.z + (vz - vcz) * u * 0.6;      // (0.6: the jet is already slowing)
        let i;
        if (this.fr() < isBlack * 0.8) {
          // soot: dense, sharp-edged (kind 4, see sh_fx.js), it swells fast at the outlet then lingers
          const gn = 0.075 + this.fr() * 0.05;
          i = this.puff(4, 1, x, y, z, vx, vy, vz, (1.5 + this.fr() * 1.0) * kL, 0.06 + this.fr() * 0.03, gn, gn * 0.96, gn * 0.92,
            (0.65 + 0.3 * this.fr()) * (0.55 + 0.45 * isBlack), 1.1 + this.fr() * 0.7 + isBlack * 0.6);
        } else {
          // the gases: a light grey veil at idle, thicker when the engine pushes, white vapour with a cold engine
          const g = 0.60 + this.fr() * 0.12 + froid * 0.26;
          const a = (0.12 + 0.22 * gas * (0.6 + 0.4 * kRpm) + froid * 0.24) * (0.7 + 0.6 * this.fr());
          i = this.puff(0, 0, x, y, z, vx, vy, vz, (0.9 + this.fr() * 0.6 + gas * 0.4) * (1 + 0.6 * froid) * kL, 0.05 + this.fr() * 0.02, g * 0.96, g * 0.98, g,
            Math.min(0.9, a), 0.8 + this.fr() * 0.6 + gas * 0.6 + froid * 0.4);
        }
        if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = wkx; this.P.wkz[i] = wkz; }
      }
    }
  }
  // GPU PARTICLES the exhaust as hundreds of small wisps a second instead of a few puffs: a continuous plume that the jet carries out
  // of the pipes, the wake drags behind the car, the eddies tear apart and the air spreads. Faint grey when the engine is warm,
  // white vapour when it's cold, dark soot when a rich engine is floored or changes gear.
  gpExhaust(dt, gas, kRpm, isBlack, froid, jet, av, rpm, kL) {
    const w = this.world, p = w.p, g = this.gp;
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * Math.cos(p.yaw), p.v * Math.sin(p.yaw), this._v), vcx = vc.vx, vcz = vc.vz;
    g.rebase(a0.x, a0.z);
    this.gNow = this.gAt(p.s, p.d);
    const rate = 70 + rpm / 40 * (0.4 + 0.6 * gas) + isBlack * 480 + froid * 70 + av * 3;      // wisps a second, both pipes
    this.eGp = (this.eGp || 0) + dt * rate;
    if (this.eGp < 1) return;
    const T = [this.tailpipe(-0.50, this._tu0 || (this._tu0 = {})), this.tailpipe(0.50, this._tu1 || (this._tu1 = {}))];
    const wkx = vcx * 0.92, wkz = vcz * 0.92, gy = this.gNow;
    while (this.eGp >= 1) {
      this.eGp -= 1;
      const u = this.eGp / rate, t = T[this.fr() < 0.5 ? 0 : 1];      // (u: how long ago it left within this frame: no clumps)
      const sp = jet * (0.8 + 0.4 * this.fr()), ou = 0.35 * jet + 0.5;
      const vx = vcx + t.jx * sp + (this.fr() - 0.5) * ou, vy = t.jy * sp * 0.3 + 0.2 + this.fr() * 0.5, vz = vcz + t.jz * sp + (this.fr() - 0.5) * ou;
      // (born a few centimetres past the pipe's end, where the jet has started to mix with the air)
      const x = t.x + t.jx * 0.06 + (vx - vcx) * u * 0.6 + (this.fr() - 0.5) * 0.05, y = Math.max(gy + 0.05, t.y + vy * u * 0.6), z = t.z + t.jz * 0.06 + (vz - vcz) * u * 0.6 + (this.fr() - 0.5) * 0.05;
      if (this.fr() < isBlack * 0.85) {
        g.exhaust(x, y, z, vx, vy, vz, (1.4 + this.fr() * 1.0) * kL, 0.022 + this.fr() * 0.012, 0.05 + this.fr() * 0.05, wkx, wkz,
          (0.09 + 0.09 * this.fr()) * (0.5 + 0.5 * isBlack), gy);
      } else {
        g.exhaust(x, y, z, vx, vy, vz, (0.8 + this.fr() * 0.6 + gas * 0.4) * (1 + 0.6 * froid) * kL, 0.022 + this.fr() * 0.012, 0.62 + this.fr() * 0.12 + froid * 0.22, wkx, wkz,
          (0.025 + 0.05 * gas * (0.6 + 0.4 * kRpm) + froid * 0.07) * (0.7 + 0.6 * this.fr()), gy);
      }
    }
  }
  // EXHAUST backfires, worked out here from the engine (they used to come from the engine sound, so with the sound off there were no
  // flames): now and then on a flat-out upshift high in the revs; lifting off high in the revs, a big one; then the exhaust
  // burbles for a second and spits small ones
  backfires(dt, gas, rpm, av) {
    const p = this.world.p;
    this.tBf = (this.tBf || 0) + dt;
    if (p.passage !== this.bfShift) {
      const up = this.bfShift !== undefined && (p.gear || 0) > (this.bfGear || 0);
      this.bfShift = p.passage;
      if (up && gas > 0.5 && (this.bfRpm || 0) > 5600 && this.tBf > 1.6 && this.fr() < 0.4) { this.tBf = 0; this.petarade(0.7); }
    }
    this.bfGear = p.gear || 0;
    const load = this.bfLoad || 0;
    this.bfLoad = load + ((gas > 0 ? 1 : 0) - load) * (1 - Math.exp(-dt * 9));
    if (load > 0.8 && gas < 0.5 && rpm > 4200 && this.tBf > 4 && this.fr() < 0.6) { this.tBf = 0; this.bfDelay = 0.12; }
    if (this.bfDelay > 0 && (this.bfDelay -= dt) <= 0) this.petarade(1);
    if (load > 0.75 && gas < 0.5 && rpm > 3000 && av > 3) this.bfBurble = 0.4 + 0.7 * clamp((rpm - 900) / 6100, 0, 1);
    if (this.bfBurble > 0 && !(gas > 0.3)) {
      this.bfBurble -= dt; this.bfPop = (this.bfPop || 0) - dt;
      if (this.bfPop <= 0) {
        this.bfPop = 0.045 + this.fr() * 0.14;
        const k = (0.10 + this.fr() * 0.32) * clamp(this.bfBurble * 1.8, 0.35, 1);
        if (k > 0.28 && this.fr() < 0.45) this.petarade(k * 0.8, false);
      }
    } else if (gas > 0.3) this.bfBurble = 0;
    this.bfRpm = rpm;
  }
  // EXHAUST at engine start: it coughs a rich black puff, then the cold engine's vapour
  ignition() { this.sootT = 1; this.tEngine = 0; }
  // Backfire: the sound comes from audio.js (lifting off high in the revs, flat-out upshift); here is what you see. From each outlet, a
  // jet of orange and blue flame going backwards, a black puff that glows, two sparks. k: 0.7 small, 1 full.
  petarade(k = 1, suite = true) {
    const w = this.world, p = w.p;
    if (this.playerDyn || this.fadePhase || !Number.isFinite(p.s)) return;
    const a0 = this.toWorld(p.s, p.d, this._b), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), vc = this.velWorld(a0.th, p.v * cy, p.v * sy, this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    for (const lx of [-0.50, 0.50]) {
      // at the exact tip of the drawn pipe (the body may squat, lean, be in the air); the flame leaves along the pipe's axis
      const t = this.tailpipe(lx, this._tp || (this._tp = {})), x = t.x, y = Math.max(this.gNow + 0.06, t.y), z = t.z, jx = t.jx, jy = t.jy, jz = t.jz;
      // a dart: two or three tongues, the longest in the centre, flickering a little sideways
      for (let q = 0; q < 3; q++) {
        if (this.nFl >= FLAMMES_MAX) break;
        const L = (q === 0 ? 0.45 + this.fr() * 0.35 : 0.22 + this.fr() * 0.3) * k, wd = (q === 0 ? 0.075 : 0.05 + this.fr() * 0.03) * (0.7 + 0.3 * k);
        const ex = (this.fr() - 0.5) * 0.10 * L, ez = (this.fr() - 0.5) * 0.10 * L;
        this.fx(4, 2, x + jx * 0.02, y + jy * 0.02 - 0.015, z + jz * 0.02, vcx, 0.05, vcz, 0.06 + this.fr() * 0.07 + (q === 0 ? 0.04 : 0), wd, jx * L + ex, jy * L + 0.03 + this.fr() * 0.04, jz * L + ez, 1, 0, 0, 1, 1.0 + 0.4 * this.fr());
        this.nFl++;
      }
      // the pipe lights up: an orange glow on the bumper and the road, for a flash
      this.glowFlash(x + jx * 0.15, y, z + jz * 0.15, 1.1 + 0.6 * k, 1.6 * k, 0.55 * k, 0.12 * k, 0.16 + 0.08 * k);
      // a puff of black soot that leaves with the jet (not a fireball: the flame has burnt out by then)
      if (this.gpOn(true)) {
        for (let q = 0; q < 26 * k; q++) {
          const s = 2.5 + this.fr() * 3.5;
          this.gp.exhaust(x + jx * 0.1, y, z + jz * 0.1, vcx + jx * s + (this.fr() - 0.5) * 1.2, 0.2 + this.fr() * 0.5, vcz + jz * s + (this.fr() - 0.5) * 1.2,
            0.9 + this.fr() * 0.8, 0.02 + this.fr() * 0.015, 0.04 + this.fr() * 0.04, vcx * 0.92, vcz * 0.92, 0.22 + this.fr() * 0.18, this.gNow);
        }
      } else this.puff(3, 1, x + jx * 0.2, y, z + jz * 0.2, vcx * 0.85 + jx * 1.5, 0.4 + this.fr() * 0.3, vcz * 0.85 + jz * 1.5, 0.7 + this.fr() * 0.3, 0.06 * k + 0.03, 0.06, 0.055, 0.05, 0.5, 0.9, 0);
      // now and then a speck of glowing carbon spat out with it (GPU: a couple of thin ones, not a shower)
      if (this.gpOn(true)) { for (let q = 0; q < 3; q++) if (this.fr() < 0.5 * k) this.gp.spark(x, y, z, vcx * 0.9 + jx * (3 + this.fr() * 4) + (this.fr() - 0.5), 0.6 + this.fr() * 1.2, vcz * 0.9 + jz * (3 + this.fr() * 4) + (this.fr() - 0.5), 0.10 + this.fr() * 0.25, 0.004 + this.fr() * 0.004, 1, 0.6 + this.fr() * 0.4, this.gNow); }
      else for (let q = 0; q < 2; q++) this.emitSpark(x, y, z, vcx * 0.9 + jx * (3 + this.fr() * 3) + (this.fr() - 0.5), 0.6 + this.fr() * 1.2, vcz * 0.9 + jz * (3 + this.fr() * 3) + (this.fr() - 0.5), 1);
    }
    // a big backfire crackles afterwards: two or three small flames, over half a second
    if (suite && k > 0.6) { this.crackles = 1 + Math.floor(this.fr() * 3); this.tCrackle = 0.07 + this.fr() * 0.12; }
  }
  crackle(dt) {
    if (!this.crackles) return;
    this.tCrackle -= dt;
    if (this.tCrackle > 0) return;
    this.crackles--; this.tCrackle = 0.06 + this.fr() * 0.16;
    const k = 0.3 + this.fr() * 0.3;
    this.petarade(k, false);
    if (this.sound && this.sound.bang) this.sound.bang(k * 1.2);      // (each small flame has its backfire)
  }
  // <<< EXHAUST
  // >>> DRIVING the player's car slides (handbrake, drift): the rear wheels leave black marks and rubber smoke
  // LAUNCH: standing still, floored at once: the rear wheels spin for a second (rubber smoke, black marks, squeal)
  wheelspin(dt) {
    const p = this.world.p, ent = this.inputRef || {}, gas = ent.brake > 0 ? 0 : (ent.gas || 0), av = Math.abs(p.v);
    if (av < 1.5 && gas < 0.3) this.readyToLaunch = true;
    if (this.readyToLaunch && gas > 0.75 && av < 2) { this.toss = 0.8 + this.fr() * 0.5; this.readyToLaunch = false; }
    if (this.toss > 0 && gas > 0.5 && !this.playerDyn) { this.toss -= dt; this.spin = clamp(this.toss / 0.8, 0, 1) * clamp(1 - av / 15, 0, 1) * 0.9; }
    else { this.toss = 0; this.spin = 0; }
    if (this.sound) this.sound.spin = this.spin;
  }
  // WEATHER on a wet road, the rear wheels kick up a spray of water (a mist caught in the wake); in the rain, the drops
  // splash on the road around the car. this.mouille, this.pluie: set by main.js from the weather.
  rainEffects(dt) {
    const w = this.world, p = w.p, mo = this.wetness || 0, pl = this.rain || 0;
    if ((mo < 0.12 && pl < 0.15) || this.playerDyn || !Number.isFinite(p.s) || this.fadePhase) return;
    const av = Math.abs(p.v), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), lg = this.leger ? 0.5 : 1;
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * cy, p.v * sy, this._v), vcx = vc.vx, vcz = vc.vz;
    const g = this.gAt(p.s, p.d);
    if (this.gpOn(true)) { this.gpRain(dt, mo, pl, av, cy, sy, vcx, vcz, g, a0); return; }
    if (mo > 0.12 && av > 5) {
      // the mist: fine water caught in the wake, thicker the faster you go
      this.eGerbe = (this.eGerbe || 0) + dt * av * 0.8 * mo * lg;
      while (this.eGerbe >= 1 && this.nSmoke < 60) {
        this.eGerbe -= 1;
        for (const lx of [-0.8, 0.8]) {
          const a = this.toWorld(p.s - cy * 1.5 - sy * lx, p.d - sy * 1.5 + cy * lx, this._b), c = 0.74 + this.fr() * 0.1;
          const i = this.puff(0, 0, a.x, g + 0.12, a.z, vcx * 0.5 + (this.fr() - 0.5) * 1.4, 0.5 + this.fr() * 0.7, vcz * 0.5 + (this.fr() - 0.5) * 1.4,
            0.6 + this.fr() * 0.4, 0.16 + this.fr() * 0.10, c, c * 1.01, c * 1.04, (0.10 + 0.14 * this.fr()) * mo * Math.min(1, av / 26), 2.0 + this.fr() * 1.0);
          if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = vcx * 0.85; this.P.wkz[i] = vcz * 0.85; }
        }
      }
      // >>> RAIN the rooster tail: droplets flung back and up off each tyre's tread; they fall back within half a second
      this.eTail = (this.eTail || 0) + dt * Math.min(av, 40) * 3.2 * mo * lg;
      while (this.eTail >= 1) {
        this.eTail -= 1;
        const lx = this.fr() < 0.5 ? -0.82 : 0.82, back = this.fr() < 0.75 ? 1.42 : -1.3;      // (mostly the rear wheels)
        const a = this.toWorld(p.s - cy * back - sy * lx, p.d - sy * back + cy * lx, this._b), k = 0.45 + this.fr() * 0.35;
        this.waterDrop(a.x + (this.fr() - 0.5) * 0.2, g + 0.06 + this.fr() * 0.18, a.z + (this.fr() - 0.5) * 0.2,
          vcx * k + (this.fr() - 0.5) * 1.6, 1.0 + this.fr() * 2.6 * Math.min(1, av / 25), vcz * k + (this.fr() - 0.5) * 1.6, 0.0045 + this.fr() * 0.005);
      }
      // <<< RAIN
    }
    // >>> RAIN the cars around throw up their own spray: a veil you drive into behind them
    if (mo > 0.2 && w.traffic && this.nSmoke < 50) {
      let n = 0;
      for (const c of w.traffic) {
        if (c.body || c.s < -1e8 || Math.abs(c.s - p.s) > 45 || Math.abs(c.d - p.d) > 12) continue;
        const cur = c.cur || 0;
        if (cur < 8 || ++n > 6) continue;
        c._spr = (c._spr || 0) + dt * cur * 0.35 * mo * lg;
        if (c._spr < 1) continue;
        c._spr -= 1;
        const f = c.dir > 0 ? 1 : -1, lx = this.fr() < 0.5 ? -0.8 : 0.8, gy = this.gAt(c.s, c.d);
        const a = this.toWorld(c.s - f * 1.4, c.d + lx, this._b), v = this.velWorld(a.th, cur * f, 0, this._v), cc = 0.74 + this.fr() * 0.08;
        const i = this.puff(0, 0, a.x, gy + 0.12, a.z, v.vx * 0.55 + (this.fr() - 0.5) * 1.2, 0.5 + this.fr() * 0.6, v.vz * 0.55 + (this.fr() - 0.5) * 1.2,
          0.6 + this.fr() * 0.4, 0.14 + this.fr() * 0.08, cc, cc * 1.01, cc * 1.04, (0.06 + 0.10 * this.fr()) * mo * Math.min(1, cur / 24), 1.8 + this.fr() * 0.8);
        if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = v.vx * 0.85; this.P.wkz[i] = v.vz * 0.85; }
        if (this.fr() < 0.7) this.waterDrop(a.x, gy + 0.08, a.z, v.vx * 0.55 + (this.fr() - 0.5) * 1.4, 0.8 + this.fr() * 2.0, v.vz * 0.55 + (this.fr() - 0.5) * 1.4, 0.004 + this.fr() * 0.005);
      }
    }
    // <<< RAIN
    if (pl > 0.15) {
      // RAIN the drops landing around the car: each throws up a little crown of droplets (the shader draws the far ones)
      this.eGoutte = (this.eGoutte || 0) + dt * 36 * pl * lg;
      while (this.eGoutte >= 1) {
        this.eGoutte -= 1;
        const ds = 2 + this.fr() * 12, dd = (this.fr() - 0.5) * 9, a = this.toWorld(p.s + cy * ds, p.d + dd, this._b), gy = this.gAt(p.s + ds, p.d + dd);
        for (let q = 0, nq = 2 + (this.fr() * 3 | 0); q < nq; q++) {
          const an = this.fr() * 6.283, sp = 0.3 + this.fr() * 0.6;
          this.waterDrop(a.x, gy + 0.02, a.z, Math.cos(an) * sp, 0.7 + this.fr() * 0.8, Math.sin(an) * sp, 0.0022 + this.fr() * 0.0022);
        }
      }
    }
  }
  // GPU PARTICLES the same rain effects, finer and far more of them: the mist off the tyres is hundreds of small wisps that
  // ride the wake and spread; the rooster tails are real drops that arc up and fall back; the drops of rain landing around
  // the car each throw a crown of droplets
  gpRain(dt, mo, pl, av, cy, sy, vcx, vcz, g, a0) {
    const w = this.world, p = w.p, G = this.gp;
    G.rebase(a0.x, a0.z);
    if (mo > 0.12 && av > 4) {
      const k = Math.min(1, av / 26);
      this.eGerbe = (this.eGerbe || 0) + dt * av * 12 * mo;
      while (this.eGerbe >= 1) {
        this.eGerbe -= 1;
        const lx = this.fr() < 0.5 ? -0.8 : 0.8, back = this.fr() < 0.8 ? 1.5 : -1.2;
        const a = this.toWorld(p.s - cy * back - sy * lx, p.d - sy * back + cy * lx, this._b), c = 0.80 + this.fr() * 0.1;
        G.exhaust(a.x + (this.fr() - 0.5) * 0.3, g + 0.08 + this.fr() * 0.25, a.z + (this.fr() - 0.5) * 0.3, vcx * 0.6 + (this.fr() - 0.5) * 2.2, 0.4 + this.fr() * 1.2, vcz * 0.6 + (this.fr() - 0.5) * 2.2,
          0.8 + this.fr() * 0.8, 0.07 + this.fr() * 0.05, c, vcx * 0.85, vcz * 0.85, (0.06 + 0.09 * this.fr()) * mo * k, g);
      }
      this.eTail = (this.eTail || 0) + dt * Math.min(av, 40) * 14 * mo;
      while (this.eTail >= 1) {
        this.eTail -= 1;
        const lx = this.fr() < 0.5 ? -0.82 : 0.82, back = this.fr() < 0.75 ? 1.42 : -1.3;
        const a = this.toWorld(p.s - cy * back - sy * lx, p.d - sy * back + cy * lx, this._b), kk = 0.45 + this.fr() * 0.35;
        G.water(a.x + (this.fr() - 0.5) * 0.2, g + 0.06 + this.fr() * 0.18, a.z + (this.fr() - 0.5) * 0.2,
          vcx * kk + (this.fr() - 0.5) * 1.8, 1.0 + this.fr() * 2.8 * k, vcz * kk + (this.fr() - 0.5) * 1.8, 0.002 + this.fr() * 0.004, 0.22 + this.fr() * 0.22, g);
      }
    }
    // the cars around throw up their own spray
    if (mo > 0.2 && w.traffic) {
      let n = 0;
      for (const c of w.traffic) {
        if (c.body || c.s < -1e8 || Math.abs(c.s - p.s) > 45 || Math.abs(c.d - p.d) > 12) continue;
        const cur = c.cur || 0;
        if (cur < 8 || ++n > 6) continue;
        c._spr = (c._spr || 0) + dt * cur * 4 * mo;
        while (c._spr >= 1) {
          c._spr -= 1;
          const f = c.dir > 0 ? 1 : -1, lx = this.fr() < 0.5 ? -0.8 : 0.8, gy = this.gAt(c.s, c.d);
          const a = this.toWorld(c.s - f * 1.4, c.d + lx, this._b), v = this.velWorld(a.th, cur * f, 0, this._v), cc = 0.78 + this.fr() * 0.08;
          if (this.fr() < 0.6) G.exhaust(a.x, gy + 0.1 + this.fr() * 0.2, a.z, v.vx * 0.6 + (this.fr() - 0.5) * 2, 0.4 + this.fr() * 1.0, v.vz * 0.6 + (this.fr() - 0.5) * 2,
            0.7 + this.fr() * 0.5, 0.05 + this.fr() * 0.04, cc, v.vx * 0.85, v.vz * 0.85, (0.03 + 0.05 * this.fr()) * mo * Math.min(1, cur / 24), gy);
          else G.water(a.x, gy + 0.08, a.z, v.vx * 0.55 + (this.fr() - 0.5) * 1.6, 0.8 + this.fr() * 2.2, v.vz * 0.55 + (this.fr() - 0.5) * 1.6, 0.002 + this.fr() * 0.004, 0.22 + this.fr() * 0.22, gy);
        }
      }
    }
    if (pl > 0.15) {
      this.eGoutte = (this.eGoutte || 0) + dt * 90 * pl;
      while (this.eGoutte >= 1) {
        this.eGoutte -= 1;
        const ds = 1.5 + this.fr() * 16, dd = (this.fr() - 0.5) * 11, a = this.toWorld(p.s + cy * ds, p.d + dd, this._b), gy = this.gAt(p.s + ds, p.d + dd);
        for (let q = 0, nq = 4 + (this.fr() * 5 | 0); q < nq; q++) {
          const an = this.fr() * 6.283, sp = 0.3 + this.fr() * 0.7;
          G.water(a.x, gy + 0.02, a.z, Math.cos(an) * sp, 0.6 + this.fr() * 1.0, Math.sin(an) * sp, 0.0012 + this.fr() * 0.0016, 0.45 + this.fr() * 0.3, gy);
        }
      }
    }
  }
  // RAIN a drop of water in the air (a fluid drop that leaves no stain: the road is already wet)
  waterDrop(x, y, z, vx, vy, vz, size) {
    if (this.P.n > MAXP - 80) return -1;      // (the crash effects come first)
    const i = this.fx(5, 1, x, y, z, vx, vy, vz, 0.9, size, 0.62, 0.66, 0.72);
    return i;
  }
  // TRAFFIC: a wisp of exhaust from nearby cars (one outlet, right rear), thicker when they pull away from a stop
  echTrafic(dt) {
    const w = this.world, pb = w.p;
    if (!w.traffic || this.nSmoke > 40 * (this.leger ? 0.6 : 1)) return;
    let n = 0;
    for (const c of w.traffic) {
      if (c.body || c.s < -1e8 || Math.abs(c.s - pb.s) > 32 || Math.abs(c.d - pb.d) > 14) continue;
      if (++n > 5) break;
      const f = c.dir > 0 ? 1 : -1, cur = c.cur || 0, acc = clamp(((cur - (c._curEch === undefined ? cur : c._curEch)) / Math.max(dt, 1e-3)) / 3, 0, 1);
      c._curEch = cur;
      c._ech = (c._ech || 0) + dt * (3 + 7 * acc) * (this.leger ? 0.5 : 1);
      if (c._ech < 1) continue;
      c._ech -= 1;
      const a = this.toWorld(c.s - f * 2.35, c.d + f * 0.45, this._b), v = this.velWorld(a.th, cur * f, 0, this._v);
      const jx = -Math.sin(a.th) * f, jz = -Math.cos(a.th) * f, g = 0.6 + this.fr() * 0.12, gy = this.gAt(c.s, c.d);
      const i = this.puff(0, 0, a.x, gy + 0.28, a.z, v.vx + jx * 1.8 + (this.fr() - 0.5) * 0.3, 0.7 + this.fr() * 0.4, v.vz + jz * 1.8 + (this.fr() - 0.5) * 0.3,
        (0.7 + this.fr() * 0.4) / (1 + cur / 30), 0.045, g * 0.96, g * 0.98, g, (0.07 + 0.16 * acc) * (0.7 + 0.6 * this.fr()), 0.6 + this.fr() * 0.4 + acc * 0.4);
      if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = v.vx * 0.92; this.P.wkz[i] = v.vz * 0.92; }
    }
  }
  rubber(dt) {
    const w = this.world, p = w.p, gl = Math.max(p.handbrakeSlide || 0, this.spin || 0);      // (LAUNCH: wheelspin also leaves rubber and smoke)
    if (this.playerDyn || this.fadePhase || !Number.isFinite(p.s) || gl < 0.12 || (w.smash && w.smash.air)) { this.gPrev = null; return; }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cap = p.yaw - (p.drift2 || 0);
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * Math.cos(cap), p.v * Math.sin(cap), this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    const prev = this.gPrev || (this.gPrev = [null, null]);
    const launch = (p.handbrakeSlide || 0) < 0.12;      // LAUNCH: wheelspin on the spot, not a slide (less smoke: when stopped it piles up in front of the camera)
    const gpu = this.gpOn(true);
    this.eGom = (this.eGom || 0) + dt * (launch ? 9 : 26) * gl * (this.leger ? 0.6 : 1) * (gpu ? 0.45 : 1);
    const smokes = this.eGom >= 1; if (smokes) this.eGom -= Math.floor(this.eGom);
    if (gpu) {
      // GPU PARTICLES: the burnt rubber rolls off the tread in hundreds of wisps that swell, curl and drift in the wake
      const G = this.gp; G.rebase(a0.x, a0.z);
      this.eGomG = (this.eGomG || 0) + dt * (launch ? 140 : 320) * gl;
      while (this.eGomG >= 1) {
        this.eGomG -= 1;
        const lx = this.fr() < 0.5 ? -0.8 : 0.8, a = this.toWorld(p.s - cy * 1.38 - sy * lx, p.d - sy * 1.38 + cy * lx, this._b), c = 0.80 + this.fr() * 0.1;
        G.exhaust(a.x + (this.fr() - 0.5) * 0.35, this.gNow + 0.08 + this.fr() * 0.2, a.z + (this.fr() - 0.5) * 0.35,
          vcx * 0.25 + (this.fr() - 0.5) * 2.4, 0.3 + this.fr() * 0.8, vcz * 0.25 + (this.fr() - 0.5) * 2.4,
          (launch ? 1.4 : 2.2) + this.fr() * 1.6, 0.06 + this.fr() * 0.05, c, vcx * 0.35, vcz * 0.35, (0.05 + 0.07 * this.fr()) * (0.5 + 0.5 * gl), this.gNow);
      }
    }
    [-0.8, 0.8].forEach((lx, i) => {
      const a = this.toWorld(p.s - cy * 1.38 - sy * lx, p.d - sy * 1.38 + cy * lx, this._b), q = prev[i];
      if (q && Math.hypot(a.x - q[0], a.z - q[1]) < 3) {
        if (Math.hypot(a.x - q[0], a.z - q[1]) > 0.25) { this.addSkid(q[0], q[1], a.x, a.z, 0.21, Math.min(0.6, 0.18 + gl * 0.45), 0); prev[i] = [a.x, a.z]; }
      } else prev[i] = [a.x, a.z];
      if (smokes) {
        const g = 0.74 + this.fr() * 0.12;
        if (launch) this.puff(0, 0, a.x, this.gNow + 0.18, a.z, vcx * 0.2 + (this.fr() - 0.5) * 0.8, 0.3 + this.fr() * 0.3, vcz * 0.2 + (this.fr() - 0.5) * 0.8,
          0.8 + this.fr() * 0.5, 0.14 + this.fr() * 0.08, g, g, g * 1.02, 0.07 + 0.08 * gl, 0.6 + this.fr() * 0.4);
        else this.puff(0, 0, a.x, this.gNow + 0.25, a.z, vcx * 0.3 + (this.fr() - 0.5) * 1.2, 0.4 + this.fr() * 0.5, vcz * 0.3 + (this.fr() - 0.5) * 1.2,
          1.0 + this.fr() * 0.9, 0.22 + this.fr() * 0.14, g, g, g * 1.02, 0.16 + 0.16 * gl, 1.3 + this.fr() * 0.6);
      }
    });
  }
  // <<< DRIVING

  // ---------- particles, parts and marks ----------
  emit(kind, x, y, z, vx, vy, vz, life, size, r, g, b, a = 1, rot = 0, vrot = 0, aux = 1) {
    const P = this.P;
    if (P.n >= MAXP) return;
    // smoke is expensive in screen area: we keep only one puff in two
    // and never more than a hundred at once: a pile-up must not drown the screen
    if (kind === 3 && ((this.skipSm = ((this.skipSm || 0) + 1) % 10) < 5 || this.nSmoke > 100)) return;
    if (kind === 3) this.nSmoke++;
    const i = P.n++;
    P.kind[i] = kind; P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz;
    P.life[i] = life; P.max[i] = life; P.size[i] = size; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a; P.rot[i] = rot; P.vrot[i] = vrot; P.aux[i] = aux; P.hits[i] = 0; P.gy[i] = this.gNow;
    if (y < this.gNow + 0.02) P.y[i] = this.gNow + 0.02;
    // >>> EFFECTS
    P.typ[i] = 0; P.heat[i] = 0; P.seed[i] = this.fr();
    // <<< EFFECTS
  }
  // >>> EFFECTS
  // A particle of any kind (see sh_fx.js), with its fine kind, its heat and its seed. Returns its index, or -1.
  fx(kind, typ, x, y, z, vx, vy, vz, life, size, r, g, b, a = 1, rot = 0, vrot = 0, aux = 1, heat = 0) {
    const P = this.P;
    if (P.n >= MAXP) return -1;
    const i = P.n++;
    P.kind[i] = kind; P.typ[i] = typ; P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz;
    P.life[i] = life; P.max[i] = life; P.size[i] = size; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a; P.rot[i] = rot; P.vrot[i] = vrot; P.aux[i] = aux; P.hits[i] = 0; P.gy[i] = this.gNow;
    P.heat[i] = heat; P.seed[i] = this.fr(); P.ech[i] = 0;
    if (kind !== 4 && kind !== 6 && y < this.gNow + 0.02) P.y[i] = this.gNow + 0.02;
    return i;
  }
  // A puff. typ: 0 light smoke (rubber), 1 steam, 2 dust, 3 black smoke. prio: 0 to 3, see FUM_MAX — what matters least gives way.
  // grow: speed at which it spreads (m/s); heat: heat (it glows, rises faster, then turns black).
  puff(typ, prio, x, y, z, vx, vy, vz, life, size, r, g, b, a, grow, heat = 0) {
    // GPU PARTICLES: steam and black smoke (not the glowing fireballs) also break up into wisps that curl and drift on
    // their own; the puff itself, lighter, gives the body
    if ((typ === 1 || typ === 3) && heat < 0.5 && this.gpOn(true)) {
      const G = this.gp, grey = (r + g + b) / 3, n = typ === 3 ? 9 : 6;
      G.rebase(x, z);
      for (let q = 0; q < n; q++) {
        const j = size * 0.9;
        G.smoke(x + (this.fr() - 0.5) * j, y + (this.fr() - 0.5) * j, z + (this.fr() - 0.5) * j, vx + (this.fr() - 0.5) * 0.8, 0, vz + (this.fr() - 0.5) * 0.8,
          life * (0.75 + this.fr() * 0.5), size * (0.35 + this.fr() * 0.3), grey * (0.85 + this.fr() * 0.3), Math.max(0, vy) * (0.8 + this.fr() * 0.4),
          (grow || 1) * (0.45 + this.fr() * 0.3), a * (0.22 + this.fr() * 0.16), this.gNow);
      }
      a *= 0.5;
    }
    if (this.nSmoke >= FUM_MAX[prio] * (this.leger ? 0.6 : 1)) return -1;      // LIGHT: fewer puffs at once on a weak device
    const i = this.fx(3, typ, x, y, z, vx, vy, vz, life, size, r, g, b, a, this.fr() * 6.283, (this.fr() - 0.5) * 1.6, grow, heat);
    if (i >= 0) this.nSmoke++;
    return i;
  }
  // A spark thrown at speed (vx, vy, vz). typ: 0 ordinary, 1 thin and bright, 2 heavy (it bounces and breaks up), -1 random.
  emitSpark(x, y, z, vx, vy, vz, typ = -1) {
    const u = this.fr(), hot = 0.5 + this.fr() * 0.5;
    if (typ < 0) typ = u < 0.50 ? 0 : u < 0.86 ? 1 : 2;
    if (this.gpOn(true)) { this.gpSpark(x, y, z, vx, vy, vz, typ, hot); return -1; }
    if (typ === 1) return this.fx(0, 1, x, y, z, vx * 1.45, vy * 1.45, vz * 1.45, 0.10 + this.fr() * 0.30, 0.004 + this.fr() * 0.006, 21 * hot, 14 * hot * hot, 6 * hot * hot * hot);
    if (typ === 2) return this.fx(0, 2, x, y, z, vx * 0.6, vy * 0.6 + 0.8, vz * 0.6, 1.0 + this.fr() * 1.2, 0.013 + this.fr() * 0.013, 15 * hot, 5.5 * hot * hot, 0.9 * hot * hot * hot);
    return this.fx(0, 0, x, y, z, vx, vy, vz, 0.25 + this.fr() * 0.75, 0.008 + this.fr() * 0.013, 16 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot);
  }
  // >>> GPU PARTICLES
  gpOn(emit = false) { return !!this.gp && !this.leger && (emit || this.gp.alive); }
  // one spark asked for becomes a little shower: the same throw, each piece a bit different (most of them thin and short-lived)
  gpSpark(x, y, z, vx, vy, vz, typ, hot) {
    const g = this.gp, gy = this.gNow, n = typ === 2 ? 5 : 7;
    for (let i = 0; i < n; i++) {
      const first = i === 0, j = first ? 0 : 0.28, k = first ? 1 : 0.55 + this.fr() * 0.75;
      const ax = vx * k + (this.fr() - 0.5) * j * 9, ay = vy * k + (this.fr() - 0.5) * j * 6, az = vz * k + (this.fr() - 0.5) * j * 9;
      const t = first ? typ : this.fr() < 0.6 ? 1 : typ === 2 && this.fr() < 0.3 ? 2 : 0, h = first ? hot : 0.5 + this.fr() * 0.5;
      const sc = first ? 1 : 0.6 + this.fr() * 0.4;
      if (t === 1) g.spark(x, y, z, ax * 1.45, ay * 1.45, az * 1.45, 0.10 + this.fr() * 0.30, (0.004 + this.fr() * 0.006) * sc, 1, h, gy);
      else if (t === 2) g.spark(x, y, z, ax * 0.6, ay * 0.6 + 0.8, az * 0.6, 1.0 + this.fr() * 1.2, (0.013 + this.fr() * 0.013) * sc, 2, h, gy);
      else g.spark(x, y, z, ax, ay, az, 0.25 + this.fr() * 0.75, (0.008 + this.fr() * 0.013) * sc, 0, h, gy);
    }
  }
  drawGpShards(setCommon, ox, oz) {
    if (!this.gpOn()) return;
    const gl = this.gl;
    gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
    this.gp.drawShards(setCommon, ox, oz, this.gpHero(ox, oz));
  }
  // what the ground gives up when it's hit: crumbs (nG) that bounce and stay, and fine dust (nD) the air carries away.
  // mat: 0 asphalt, 1 earth, 2 concrete; (nx, nz): if not zero, the dust is blown out mostly to either side of it
  gpGround(x, z, vx, vz, nG, nD, sp, mat, nx, nz) {
    const g = this.gp, gy = this.gNow;
    const gc = mat === 1 ? [0.30, 0.24, 0.17] : mat === 2 ? [0.52, 0.51, 0.48] : [0.09, 0.09, 0.095];
    const dc = mat === 1 ? [0.62, 0.52, 0.39] : mat === 2 ? [0.70, 0.68, 0.64] : [0.62, 0.58, 0.51];
    for (let i = 0; i < nG; i++) {
      const an = this.fr() * 6.283, s = sp * (0.2 + this.fr() * 0.9), l = 0.7 + this.fr() * 0.6, mix = mat === 0 && this.fr() < 0.25;      // (a few pale ones: grit from the road's dust)
      const r = mix ? 0.42 : gc[0], gg = mix ? 0.40 : gc[1], b = mix ? 0.36 : gc[2];
      g.grit(x + (this.fr() - 0.5) * 0.8, gy + 0.03 + this.fr() * 0.2, z + (this.fr() - 0.5) * 0.8, vx + Math.cos(an) * s, 1 + this.fr() * sp * 0.9, vz + Math.sin(an) * s,
        9 + this.fr() * 8, 0.003 + this.fr() * this.fr() * 0.010, r * l, gg * l, b * l, (this.fr() - 0.5) * 30, gy);
    }
    const nl = Math.hypot(nx, nz);
    for (let i = 0; i < nD; i++) {
      let dx, dz;
      if (nl > 0.1) { const side = this.fr() < 0.5 ? -1 : 1, w = (this.fr() - 0.5) * 1.4; dx = (-nz * side + nx * w) / nl; dz = (nx * side + nz * w) / nl; }
      else { const an = this.fr() * 6.283; dx = Math.cos(an); dz = Math.sin(an); }
      const s = sp * (0.15 + this.fr() * 0.85), l = 0.85 + this.fr() * 0.3;
      g.dust(x + (this.fr() - 0.5) * 1.0, gy + 0.05 + this.fr() * 0.5, z + (this.fr() - 0.5) * 1.0, vx + dx * s, 0.2 + this.fr() * 1.2, vz + dz * s,
        2.5 + this.fr() * 3, 0.06 + this.fr() * 0.09, dc[0] * l, dc[1] * l, dc[2] * l, 0.05 + this.fr() * 0.08, gy);
    }
  }
  // NIGHT the player's car in the scene's frame, for the lights on the particles: x, z, the road's heading
  gpHero(ox, oz) {
    const p = this.world.p, h = this._gh || (this._gh = [0, 0, 0]);
    if (!Number.isFinite(p.s)) return h;
    const a = this.toWorld(p.s, p.d, this._b);
    h[0] = a.x - ox; h[1] = a.z - oz; h[2] = a.th;
    return h;
  }
  drawGp(setCommon, ox, oz) {
    if (!this.gpOn()) return;
    const gl = this.gl;
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.enable(gl.DEPTH_TEST);
    this.gp.drawDust(setCommon, ox, oz, this.gpHero(ox, oz));
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); gl.depthMask(false); gl.enable(gl.DEPTH_TEST);
    this.gp.draw(setCommon, ox, oz, 0.030 * (0.22 + 0.78 * this.ts));
  }
  // <<< GPU PARTICLES
  spark(x, y, z, bvx, bvz, sp) {
    const an = this.fr() * 6.283, el = this.fr() * 1.2, v = sp * (0.35 + this.fr() * 0.9), k = 0.3 + this.fr() * 0.5;
    this.emitSpark(x, y, z, bvx * k + Math.cos(an) * Math.cos(el) * v, Math.sin(el) * v * 0.9 + 0.6, bvz * k + Math.sin(an) * Math.cos(el) * v);
  }
  // <<< EFFECTS
  // A loose part, in the road's frame: box of half sides (hx, hy, hz), or a cylinder along x for a wheel.
  // mat: 0 matte, 0.5 painted metal, 1 chrome, 2 wheel. Returns its index, or -1.
  piece(kind, s, d, y, vs, vy, vd, hx, hy, hz, r, g, b, mat, life) {
    const D = this.D;
    let i = D.n;
    if (i >= MAXD) { i = -1; let lo = 1e9; for (let k = 0; k < MAXD; k++) if (D.rest[k] && D.kind[k] === 0 && D.life[k] < lo) { lo = D.life[k]; i = k; } if (i < 0) { if (kind === 0) return -1; for (let k = 0; k < MAXD; k++) if (D.kind[k] === 0) { i = k; break; } if (i < 0) return -1; } }
    else D.n++;
    D.s[i] = s; D.d[i] = d; D.y[i] = y; D.v[i * 3] = vd; D.v[i * 3 + 1] = vy; D.v[i * 3 + 2] = vs;
    const q = [this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5], ql = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    for (let k = 0; k < 4; k++) D.q[i * 4 + k] = q[k] / ql;
    for (let k = 0; k < 3; k++) D.w[i * 3 + k] = (this.rnd() - 0.5) * 22;
    D.h[i * 3] = hx; D.h[i * 3 + 1] = hy; D.h[i * 3 + 2] = hz;
    D.col[i * 4] = r; D.col[i * 4 + 1] = g; D.col[i * 4 + 2] = b; D.col[i * 4 + 3] = mat;
    D.life[i] = life; D.rest[i] = 0; D.kind[i] = kind; D.idx[i] = 0; D.own[i] = 0; D.hero[i] = 0; D.tHit[i] = 0.25; D.g[i] = this.gAt(s, d);
    // >>> EFFECTS
    D.sub[i] = 0; D.feu[i] = 0; this._dp = i; D.gr[i] = 0.02 + Math.random() * 0.96; D.gc[i] = -1e9; D.calme[i] = 0;
    // <<< EFFECTS
    D.ctr[i * 3] = D.ctr[i * 3 + 1] = D.ctr[i * 3 + 2] = 0;
    return i;
  }
  // The loose parts, for another renderer: kind, index (which wheel, which side), pose in the render frame.
  // pos: centre of the part; rot: 3×3 matrix in columns (right, up, forward of the original car); centre: that same point in the
  // car's frame (origin on the ground under its centre). A vertex v of the car mesh is drawn at pos + rot · (v - centre).
  pieces(out = []) {
    const D = this.D, w = this.world, L = this._pl || (this._pl = []);
    out.length = 0;
    for (let i = 0; i < D.n; i++) {
      const k = D.kind[i];
      if (k === 0) continue;
      const e = L[out.length] || (L[out.length] = { pos: [0, 0, 0], rot: new Float32Array(9), centreOf: [0, 0, 0], halfOf: [0, 0, 0] });
      const a = this.toWorld(D.s[i], D.d[i], this._b), ct = Math.cos(a.th), st = Math.sin(a.th);
      const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
      const R = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy), 2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx), 2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy)];
      for (let c = 0; c < 3; c++) { const ax = R[c], ay = R[3 + c], az = R[6 + c]; e.rot[c * 3] = ct * ax + st * az; e.rot[c * 3 + 1] = ay; e.rot[c * 3 + 2] = -st * ax + ct * az; }
      e.pos[0] = a.x - w.origin.x; e.pos[1] = D.y[i]; e.pos[2] = a.z - w.origin.z;
      e.subKind = PIECES[k].nameStr; e.rank = D.idx[i]; e.joueur = D.hero[i] === 1; e.byCar = D.own[i]; e.restTime = D.rest[i] === 1;
      e.centreOf[0] = D.ctr[i * 3]; e.centreOf[1] = D.ctr[i * 3 + 1]; e.centreOf[2] = D.ctr[i * 3 + 2];
      e.halfOf[0] = D.h[i * 3]; e.halfOf[1] = D.h[i * 3 + 1]; e.halfOf[2] = D.h[i * 3 + 2];
      e.s = D.s[i]; e.d = D.d[i];
      out.push(e);
    }
    return out;
  }
  addSkid(x0, z0, x1, z1, w, a, kind) {
    const i = this.skHead * 8, S = this.sk;
    S[i] = x0; S[i + 1] = z0; S[i + 2] = x1; S[i + 3] = z1; S[i + 4] = w; S[i + 5] = a; S[i + 6] = kind; S[i + 7] = this.gNow;
    this.skHead = (this.skHead + 1) % MAXSK;
    if (this.nSk < MAXSK) this.nSk++;
  }
  stepParticles(dt) {
    const P = this.P;
    let ns = 0;
    // >>> EFFECTS the sea breeze, towards the city: it bends the plumes and carries the embers (world frame, where the player is)
    const wv = this.velWorld(this.world.road.at(this.world.p.s, this._a).th, 0.25, -0.8, this._v), wX = this.wX = wv.vx, wZ = this.wZ = wv.vz;
    let nf = 0;
    // <<< EFFECTS
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      const k = P.kind[i];
      if (k === 3) ns++;
      if (P.life[i] <= 0) {
        const j = --P.n;
        if (i !== j) for (let f = 0; f < PF.length; f++) { const A = P[PF[f]]; A[i] = A[j]; }
        continue;
      }
      // >>> EFFECTS
      if (k === 4) nf++;
      if (k === 4 || k === 6 || k === 7) {
        // flame, flash, ground shockwave: they follow their momentum; the shockwave runs along the ground, slowing down
        P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt;
        if (k === 7) P.size[i] += P.aux[i] * dt * P.life[i] / P.max[i];
        continue;
      }
      if ((k === 1 || k === 2) && P.hits[i] > 200) continue;    // glass shard or flake lying on the road: they no longer move
      // <<< EFFECTS
      if (k === 3) {
        // >>> EFFECTS each smoke has its own behaviour: black smoke rises in a column, steam streams away, dust stays low; a hot puff
        // slows fast, swells and rises (an explosion's mushroom), then cools; all of them lean with the breeze
        const ty = P.typ[i], h = P.heat[i], hk = clamp((P.y[i] - P.gy[i]) / 3.5, 0.12, 1);
        if (P.ech[i]) {
          // EXHAUST: the jet slows hard in the air (it stops in less than a metre), then the smoke follows the wake and the breeze
          const age = P.max[i] - P.life[i], de = Math.exp(-dt * (age < 0.25 ? 9 : 2)), tx = P.wkx[i] + wX * hk, tz = P.wkz[i] + wZ * hk;
          P.vx[i] = tx + (P.vx[i] - tx) * de; P.vz[i] = tz + (P.vz[i] - tz) * de;
          P.wkx[i] *= Math.exp(-dt * 0.9); P.wkz[i] *= Math.exp(-dt * 0.9);      // the wake runs out
        } else {
          const dr = Math.exp(-dt * (h > 0.25 ? 3.0 : 1.3));
          P.vx[i] = wX * hk + (P.vx[i] - wX * hk) * dr; P.vz[i] = wZ * hk + (P.vz[i] - wZ * hk) * dr;
        }
        // (black smoke rises in a column: fast near the fire, then it slows and spreads at the top — it no longer bends towards the camera)
        const haut = P.y[i] - P.gy[i];
        const up = (ty === 3 ? 1.0 + 1.6 * clamp(1 - haut / 9, 0, 1) : ty === 4 ? 0.9 * clamp(1 - haut / 4, 0.3, 1) : ty === 1 ? 1.0 : ty === 2 ? 0.15 : 0.55 * P.aux[i] / 2) + h * 2.6;      // (4: exhaust soot, it rises gently then lingers)
        P.vy[i] += (up - P.vy[i]) * (1 - Math.exp(-dt * (h > 0.25 ? 2.4 : P.ech[i] ? 0.8 : 1.2)));      // (the exhaust keeps its upward momentum for a while)
        if (h > 0) { P.heat[i] = h * Math.exp(-dt / 0.46); P.size[i] += h * 1.5 * dt; }
        // <<< EFFECTS
        // >>> CAMERAS during a crash shot puffs spread half as much: plumes, not a sheet that drowns the picture
        P.size[i] += P.aux[i] * dt * (0.4 + 0.6 * P.life[i] / P.max[i]) * (this.cam.on ? 0.5 : 1) * (ty === 3 ? 0.45 + 0.55 * clamp(haut / 4, 0, 1) : 1);
        // <<< CAMERAS
      // >>> EFFECTS an ember rises in the hot air, tossed about; a paint flake flutters; the rest falls
      } else if (k === 0 && P.typ[i] === 3) {
        const q = 1 - Math.exp(-dt * 1.4), ph = P.seed[i] * 40 + P.life[i] * 4.5;
        P.vy[i] += (0.8 + 0.6 * Math.sin(ph * 1.7) - P.vy[i]) * q; P.vx[i] += (wX + Math.sin(ph) * 0.9 - P.vx[i]) * q; P.vz[i] += (wZ + Math.cos(ph * 1.3) * 0.9 - P.vz[i]) * q;
      } else if (k === 2) {
        const f = Math.exp(-dt * 1.7); P.vy[i] = (P.vy[i] - G * dt * 0.8) * f; P.vx[i] = wX * 0.3 + (P.vx[i] - wX * 0.3) * f; P.vz[i] = wZ * 0.3 + (P.vz[i] - wZ * 0.3) * f;
      } else P.vy[i] -= G * dt * (k === 0 ? 0.75 : 1);
      // <<< EFFECTS
      P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt; P.rot[i] += P.vrot[i] * dt;
      const floor = P.gy[i] + (k === 3 ? P.size[i] * 0.3 : 0.012);
      if (P.y[i] < floor) {
        P.y[i] = floor;
        if (k === 3) P.vy[i] = Math.abs(P.vy[i]) * 0.2;
        // >>> EFFECTS a drop splats and leaves its stain; a big spark bounces several times and breaks into small ones; an ember goes out
        else if (k === 5 && P.typ[i] === 1) P.life[i] = 0;      // RAIN: water falls back into the water
        else if (k === 5) {
          const sp = Math.hypot(P.vx[i], P.vz[i]) || 1, r = P.size[i] * (2.6 + 3.5 * P.seed[i]), ux = P.vx[i] / sp, uz = P.vz[i] / sp, e = Math.min(2.2, sp * 0.25);
          this.gNow = P.gy[i];
          this.addSkid(P.x[i] - ux * r, P.z[i] - uz * r, P.x[i] + ux * r * (1 + e), P.z[i] + uz * r * (1 + e), r * 2, 0.62, 4);
          P.life[i] = 0;
        } else if (k === 0 && P.typ[i] === 2 && P.hits[i] < 3 && P.vy[i] < -1.0) {
          P.hits[i]++;
          P.vy[i] *= -0.52; P.vx[i] *= 0.8; P.vz[i] *= 0.8;
          this.gNow = P.gy[i];
          for (let q = 0; q < 2; q++) this.emitSpark(P.x[i], floor + 0.01, P.z[i], P.vx[i] * 0.5 + (this.fr() - 0.5) * 2.4, P.vy[i] * (0.4 + this.fr() * 0.7), P.vz[i] * 0.5 + (this.fr() - 0.5) * 2.4, 1);
        } else if (k === 0 && P.typ[i] === 3) { P.vy[i] = 0; P.life[i] = Math.min(P.life[i], 0.5); }
        // <<< EFFECTS
        else {
          P.vy[i] = -P.vy[i] * (k === 0 ? 0.42 : 0.30); P.vx[i] *= 0.72; P.vz[i] *= 0.72; P.vrot[i] *= 0.6;
          if (++P.hits[i] > (k === 0 ? 1 : 5) || Math.abs(P.vy[i]) < 0.35) {
            P.vy[i] = 0;
            if (k === 0) P.life[i] = Math.min(P.life[i], 0.08);
            else if (Math.hypot(P.vx[i], P.vz[i]) < 0.25) { P.vx[i] = P.vz[i] = 0; P.vrot[i] = 0; P.hits[i] = 255; P.life[i] = P.max[i] = 16 + (i % 9); }
            else { const f = Math.exp(-dt * 5); P.vx[i] *= f; P.vz[i] *= f; }
          }
        }
      }
    }
    this.nSmoke = ns;
    // >>> EFFECTS
    this.nFl = nf;
    // <<< EFFECTS
  }
  stepDebris(dt) {
    const D = this.D, T = this.world;
    for (let i = D.n - 1; i >= 0; i--) {
      D.life[i] -= dt * (D.rest[i] ? 1 : 0.2);
      if (D.tHit[i] > 0) D.tHit[i] -= dt;
      if (D.life[i] <= 0 || D.s[i] < T.p.s - 170 || D.s[i] > T.p.s + 1500) {
        const j = --D.n;
        if (i !== j) {
          D.s[i] = D.s[j]; D.d[i] = D.d[j]; D.y[i] = D.y[j]; D.life[i] = D.life[j]; D.rest[i] = D.rest[j];
          D.kind[i] = D.kind[j]; D.idx[i] = D.idx[j]; D.own[i] = D.own[j]; D.hero[i] = D.hero[j]; D.tHit[i] = D.tHit[j]; D.g[i] = D.g[j];
          // >>> EFFECTS
          D.sub[i] = D.sub[j]; D.feu[i] = D.feu[j]; D.gr[i] = D.gr[j]; D.gc[i] = D.gc[j]; D.calme[i] = D.calme[j];
          // <<< EFFECTS
          for (let k = 0; k < 3; k++) { D.v[i * 3 + k] = D.v[j * 3 + k]; D.w[i * 3 + k] = D.w[j * 3 + k]; D.h[i * 3 + k] = D.h[j * 3 + k]; D.ctr[i * 3 + k] = D.ctr[j * 3 + k]; }
          for (let k = 0; k < 4; k++) { D.q[i * 4 + k] = D.q[j * 4 + k]; D.col[i * 4 + k] = D.col[j * 4 + k]; }
        }
        continue;
      }
      // >>> EFFECTS a burning part leaves a trail of fire and smoke, and keeps burning for a while where it lands
      if (D.feu[i] > 0) this.pieceOnFire(i, dt);
      // <<< EFFECTS
      if (D.rest[i]) {
        // resting on a car that drove off, or on ground that gave way: it falls
        if (D.y[i] - this.supportHeight(i) > Math.max(D.g[i], D.gc[i]) + 0.06) D.rest[i] = 0; else continue;
      }
      // PARTS: small steps (a hood landing on a corner must tip over, not pass through the ground)
      const nSub = Math.min(6, Math.ceil(dt / (1 / 120)));
      for (let k = 0; k < nSub && !D.rest[i]; k++) this.movePiece(i, dt / nSub);
    }
    this.chocsPieces();
  }
  // Height, under its centre, of the lowest point of part i in its current pose (box, or cylinder along x for a wheel).
  supportHeight(i) {
    const D = this.D, q = i * 4, v = i * 3, qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
    const roue = D.kind[i] === 1 || D.sub[i] === 2;
    return roue ? Math.abs(r0) * D.h[v] + Math.sqrt(Math.max(0, 1 - r0 * r0)) * D.h[v + 1] : Math.abs(r0) * D.h[v] + Math.abs(r1) * D.h[v + 1] + Math.abs(r2) * D.h[v + 2];
  }
  // Mass of a part (kg): it counts when two parts knock together.
  pieceMass(i) { const k = this.D.kind[i]; return k === 1 ? 18 : k === 2 ? 14 : k === 3 ? 10 : k === 4 ? 22 : k === 5 ? 9 : k === 6 ? 1 : 0.25; }
  // One step of part i: gravity, air, rotation, then the ground (or a car's roof) through its corners.
  movePiece(i, dt) {
    const D = this.D, T = this.world, v = i * 3, q = i * 4, kind = D.kind[i], roue = kind === 1 || D.sub[i] === 2;
    D.v[v + 1] -= G * dt;
    // the air: a flat panel glides when it falls flat (hood, trunk, door, paint flake), it drops fast when it falls edge-on
    if (!roue) {
      const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2], qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
      const ax = hx <= hy && hx <= hz ? 0 : hy <= hz ? 1 : 2;      // the thinnest axis: the panel's normal
      const nx = ax === 0 ? 1 - 2 * (qy * qy + qz * qz) : ax === 1 ? 2 * (qx * qy - qw * qz) : 2 * (qx * qz + qw * qy);
      const ny = ax === 0 ? 2 * (qx * qy + qw * qz) : ax === 1 ? 1 - 2 * (qx * qx + qz * qz) : 2 * (qy * qz - qw * qx);
      const nz = ax === 0 ? 2 * (qx * qz - qw * qy) : ax === 1 ? 2 * (qy * qz + qw * qx) : 1 - 2 * (qx * qx + qy * qy);
      const fin = Math.min(hx, hy, hz), flatOut = fin < 0.25 * Math.max(hx, hy, hz);
      if (flatOut) {
        const c = kind >= 2 && kind <= 4 ? 0.22 : D.col[i * 4 + 3] > 0.25 && D.col[i * 4 + 3] < 0.75 ? 0.9 : 0.05;
        const vn = D.v[v] * nx + D.v[v + 1] * ny + D.v[v + 2] * nz, f = Math.min(1, c * Math.abs(vn) * dt);
        D.v[v] -= nx * vn * f; D.v[v + 1] -= ny * vn * f; D.v[v + 2] -= nz * vn * f;
        // and it starts to flutter: a torque that makes it oscillate around its flat flying position
        if (Math.abs(vn) > 1.2) { const fl = Math.min(3, Math.abs(vn)) * c * dt * 6; D.w[v] += (this.rnd() - 0.5) * fl; D.w[v + 2] += (this.rnd() - 0.5) * fl; }      // (in flight only)
      }
    }
    D.d[i] += D.v[v] * dt; D.y[i] += D.v[v + 1] * dt; D.s[i] += D.v[v + 2] * dt;
    let qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const wx = D.w[v], wy = D.w[v + 1], wz = D.w[v + 2], hw = 0.5 * dt;
    const nw = qw - hw * (wx * qx + wy * qy + wz * qz), nx = qx + hw * (wx * qw + wy * qz - wz * qy), ny = qy + hw * (wy * qw + wz * qx - wx * qz), nz = qz + hw * (wz * qw + wx * qy - wy * qx);
    const nl = 1 / (Math.hypot(nw, nx, ny, nz) || 1);
    qw = D.q[q] = nw * nl; qx = D.q[q + 1] = nx * nl; qy = D.q[q + 2] = ny * nl; qz = D.q[q + 3] = nz * nl;
    // ground under the part (terrain off the road), low walls and facades; the roof or hood of a stopped car
    const dd = D.d[i];
    let g = 0;
    if (dd > 7.45 || dd < -7.45) {
      g = T.groundH(D.s[i], dd);
      if ((dd < -13.4 || dd > 18.9) && D.y[i] < g + T.wallH(D.s[i], dd)) { D.d[i] -= D.v[v] * dt * 1.5; D.v[v] *= -0.35; D.v[v + 2] *= 0.7; }
    }
    D.g[i] = g;
    const groundH = Math.max(g, D.gc[i]), sandy = g < -0.15 && D.gc[i] < g;
    if (roue) { this.wheelGround(i, groundH, sandy, dt); return; }
    this.pieceGround(i, groundH, sandy, dt);
  }
  // PARTS: the ground touched by the box's corners. Each sunk corner gets a push (bounce, friction) at its point: the part
  // tips, rolls over an edge, settles on its largest face by itself, without being laid flat by hand.
  pieceGround(i, groundH, sandy, dt) {
    const D = this.D, v = i * 3, q = i * 4;
    const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2], qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const R00 = 1 - 2 * (qy * qy + qz * qz), R01 = 2 * (qx * qy - qw * qz), R02 = 2 * (qx * qz + qw * qy);
    const R10 = 2 * (qx * qy + qw * qz), R11 = 1 - 2 * (qx * qx + qz * qz), R12 = 2 * (qy * qz - qw * qx);
    const R20 = 2 * (qx * qz - qw * qy), R21 = 2 * (qy * qz + qw * qx), R22 = 1 - 2 * (qx * qx + qy * qy);
    const sup = Math.abs(R10) * hx + Math.abs(R11) * hy + Math.abs(R12) * hz;
    if (D.y[i] - sup >= groundH) { if (D.y[i] - sup > groundH + 0.03) D.calme[i] = 0; return; }      // (a hair above the ground: it still counts as resting)
    const vin0 = -D.v[v + 1];
    D.y[i] = groundH + sup - 0.002;      // the lowest corner just on the ground
    // inertia of a solid box (mass 1): inverse, in the part's frame
    const iA = 3 / (hy * hy + hz * hz + 1e-5), iB = 3 / (hx * hx + hz * hz + 1e-5), iC = 3 / (hx * hx + hy * hy + 1e-5);
    const invI = (ax, ay, az, o) => {      // world → part → I⁻¹ → world
      const lx = R00 * ax + R10 * ay + R20 * az, ly = R01 * ax + R11 * ay + R21 * az, lz = R02 * ax + R12 * ay + R22 * az;
      const bx = lx * iA, by = ly * iB, bz = lz * iC;
      o[0] = R00 * bx + R01 * by + R02 * bz; o[1] = R10 * bx + R11 * by + R12 * bz; o[2] = R20 * bx + R21 * by + R22 * bz; return o;
    };
    const t3 = this._t3 || (this._t3 = [0, 0, 0]), c = this._cc || (this._cc = []);
    c.length = 0;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const rx = R00 * sx * hx + R01 * sy * hy + R02 * sz * hz, ry = R10 * sx * hx + R11 * sy * hy + R12 * sz * hz, rz = R20 * sx * hx + R21 * sy * hy + R22 * sz * hz;
      if (D.y[i] + ry < groundH + 0.012) c.push(rx, ry, rz);
    }
    const e = sandy ? 0.05 : 0.28, mu = sandy ? 0.9 : 0.55;
    for (let it = 0; it < 3; it++) {
      for (let k = 0; k < c.length; k += 3) {
        const rx = c[k], ry = c[k + 1], rz = c[k + 2];
        const w0 = D.w[v], w1 = D.w[v + 1], w2 = D.w[v + 2];
        const vpx = D.v[v] + w1 * rz - w2 * ry, vpy = D.v[v + 1] + w2 * rx - w0 * rz, vpz = D.v[v + 2] + w0 * ry - w1 * rx;
        if (vpy >= 0) continue;
        // r × n, n = (0, 1, 0) : (-rz, 0, rx)
        invI(-rz, 0, rx, t3);
        const kn = 1 + (t3[2] * rx - t3[0] * rz);      // n · ((I⁻¹ (r × n)) × r)
        const jn = -(1 + (it === 0 && vpy < -0.8 ? e : 0)) * vpy / kn;
        // friction, bounded by the Coulomb cone
        const vt = Math.hypot(vpx, vpz);
        let jx = 0, jz = 0;
        if (vt > 1e-5) {
          const tx = -vpx / vt, tz = -vpz / vt;
          const cx = ry * tz, cy = rz * tx - rx * tz, cz = -ry * tx;      // r × t
          invI(cx, cy, cz, t3);
          const kt = 1 + tx * (t3[1] * rz - t3[2] * ry) + tz * (t3[0] * ry - t3[1] * rx);
          const jt = Math.min(vt / Math.max(kt, 1e-4), mu * jn);
          jx = tx * jt; jz = tz * jt;
        }
        D.v[v] += jx; D.v[v + 1] += jn; D.v[v + 2] += jz;
        invI(ry * jz - rz * jn, rz * jx - rx * jz, rx * jn - ry * jx, t3);      // r × J
        D.w[v] += t3[0]; D.w[v + 1] += t3[1]; D.w[v + 2] += t3[2];
      }
    }
    // on the ground, the spinning momentum wears off (friction, metal deforming); a metal clang when it hits hard
    const damping = Math.exp(-dt * (sandy ? 6 : 1.6));
    D.w[v] *= damping; D.w[v + 1] *= damping; D.w[v + 2] *= damping;
    if (vin0 > 2.2 && D.kind[i] > 0 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('piece', clamp(vin0 / 14, 0.12, 0.4));
    // resting: almost no speed or rotation for a while
    const sp = Math.hypot(D.v[v], D.v[v + 1], D.v[v + 2]), wr = Math.hypot(D.w[v], D.w[v + 1], D.w[v + 2]);
    if (sp < 0.3 && wr < 0.8 && c.length >= 9) { D.calme[i] += dt; if (D.calme[i] > 0.3) { D.rest[i] = 1; D.v[v] = D.v[v + 1] = D.v[v + 2] = 0; D.w[v] = D.w[v + 1] = D.w[v + 2] = 0; } }
    else D.calme[i] = 0;
  }
  // A wheel (or a hubcap) on the ground: it rolls upright while it is fast, then lies down (as before).
  wheelGround(i, g, sandy, dt) {
    const D = this.D, v = i * 3, q = i * 4;
    const qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
    const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2];
    const sup = Math.abs(r0) * hx + Math.sqrt(Math.max(0, 1 - r0 * r0)) * hy;
    if (D.y[i] >= g + sup) return;
    D.y[i] = g + sup;
    const vin = -D.v[v + 1];
    if (vin > 0) {
      D.v[v + 1] = vin > 0.9 ? vin * (sandy ? 0.15 : 0.52) : 0;
      const f = sandy ? 0.5 : 0.93;
      D.v[v] *= f; D.v[v + 2] *= f;
      if (vin > 2.2 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('roue', clamp(vin / 14, 0.12, 0.4));
    }
    const sp = Math.hypot(D.v[v], D.v[v + 2]);
    const ax = 1 - 2 * (qy * qy + qz * qz), ay = r0, az = 2 * (qx * qz - qw * qy);
    if (sp > 1.3 && !sandy) {
      let tx = D.v[v + 2] / sp, tz = -D.v[v] / sp;
      if (tx * ax + tz * az < 0) { tx = -tx; tz = -tz; }
      const cxx = ay * tz, cyy = az * tx - ax * tz, czz = -ay * tx;
      D.w[v] = D.v[v + 2] / hy + cxx * 9; D.w[v + 1] = cyy * 9; D.w[v + 2] = -D.v[v] / hy + czz * 9;
      const fr = Math.max(0, 1 - 0.55 * dt / sp * (1 + 2.5 * Math.abs(ay))); D.v[v] *= fr; D.v[v + 2] *= fr;
    } else if (Math.abs(D.v[v + 1]) < 0.4) {
      const f = Math.exp(-dt * (sandy ? 9 : 5)); D.v[v] *= f; D.v[v + 2] *= f;
      const sg = ay >= 0 ? 1 : -1;
      D.w[v] = -az * sg * 9; D.w[v + 1] *= 0.9; D.w[v + 2] = ax * sg * 9;
      if (Math.abs(ay) > 0.996 && Math.hypot(D.v[v], D.v[v + 2]) < 0.2) { D.rest[i] = 1; D.y[i] = g + hx; D.v[v] = D.v[v + 1] = D.v[v + 2] = 0; }
    }
  }
  // PARTS against each other: big parts (wheels, hoods, doors, bumpers…) knock together and stack. The corners of one that enter
  // the other's box push it out through the nearest face, with a push that accounts for masses and lever arms.
  chocsPieces() {
    const D = this.D, L = this._grosses || (this._grosses = []);
    L.length = 0;
    for (let i = 0; i < D.n; i++) if (D.kind[i] > 0) L.push(i);
    if (L.length < 2) return;
    const Rm = (i, o) => { const q = i * 4, qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
      o[0] = 1 - 2 * (qy * qy + qz * qz); o[1] = 2 * (qx * qy - qw * qz); o[2] = 2 * (qx * qz + qw * qy);
      o[3] = 2 * (qx * qy + qw * qz); o[4] = 1 - 2 * (qx * qx + qz * qz); o[5] = 2 * (qy * qz - qw * qx);
      o[6] = 2 * (qx * qz - qw * qy); o[7] = 2 * (qy * qz + qw * qx); o[8] = 1 - 2 * (qx * qx + qy * qy); return o; };
    const RA = this._ra || (this._ra = new Float64Array(9)), RB = this._rb || (this._rb = new Float64Array(9));
    for (let a = 0; a < L.length; a++) for (let b = a + 1; b < L.length; b++) {
      const i = L[a], j = L[b];
      if (D.rest[i] && D.rest[j]) continue;
      const dx = D.d[i] - D.d[j], dy = D.y[i] - D.y[j], dz = D.s[i] - D.s[j];
      const ri = Math.hypot(D.h[i * 3], D.h[i * 3 + 1], D.h[i * 3 + 2]), rj = Math.hypot(D.h[j * 3], D.h[j * 3 + 1], D.h[j * 3 + 2]);
      if (dx * dx + dy * dy + dz * dz > (ri + rj) * (ri + rj)) continue;
      Rm(i, RA); Rm(j, RB);
      this.cornersInside(i, RA, j, RB); this.cornersInside(j, RB, i, RA);
    }
  }
  // The corners of part i that are inside part j's box: we separate them.
  cornersInside(i, RA, j, RB) {
    const D = this.D, hx = D.h[i * 3], hy = D.h[i * 3 + 1], hz = D.h[i * 3 + 2], bx = D.h[j * 3], by = D.h[j * 3 + 1], bz = D.h[j * 3 + 2];
    const mi = this.pieceMass(i), mj = this.pieceMass(j);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      // corner of i in the world (road frame: d, y, s)
      const cx = D.d[i] + RA[0] * sx * hx + RA[1] * sy * hy + RA[2] * sz * hz, cy = D.y[i] + RA[3] * sx * hx + RA[4] * sy * hy + RA[5] * sz * hz, cz = D.s[i] + RA[6] * sx * hx + RA[7] * sy * hy + RA[8] * sz * hz;
      const ex = cx - D.d[j], ey = cy - D.y[j], ez = cz - D.s[j];
      const lx = RB[0] * ex + RB[3] * ey + RB[6] * ez, ly = RB[1] * ex + RB[4] * ey + RB[7] * ez, lz = RB[2] * ex + RB[5] * ey + RB[8] * ez;
      const px = bx - Math.abs(lx), py = by - Math.abs(ly), pz = bz - Math.abs(lz);
      if (px <= 0.004 || py <= 0.004 || pz <= 0.004) continue;      // (a graze: nothing, otherwise two parts lying against each other tremble forever)
      // the nearest face of j: its normal (world) and the penetration
      let nx, ny, nz, pen;
      if (px <= py && px <= pz) { const s = lx >= 0 ? 1 : -1; nx = RB[0] * s; ny = RB[3] * s; nz = RB[6] * s; pen = px; }
      else if (py <= pz) { const s = ly >= 0 ? 1 : -1; nx = RB[1] * s; ny = RB[4] * s; nz = RB[7] * s; pen = py; }
      else { const s = lz >= 0 ? 1 : -1; nx = RB[2] * s; ny = RB[5] * s; nz = RB[8] * s; pen = pz; }
      // we push them apart, the lightest moves the most; a resting part doesn't move for a simple contact
      let ki = mj / (mi + mj), kj = mi / (mi + mj);
      if (D.rest[j] && !D.rest[i]) { ki = 1; kj = 0; } else if (D.rest[i] && !D.rest[j]) { ki = 0; kj = 1; }
      pen = Math.min(pen, 0.05) * 0.6;
      D.d[i] += nx * pen * ki; D.y[i] += ny * pen * ki; D.s[i] += nz * pen * ki;
      D.d[j] -= nx * pen * kj; D.y[j] -= ny * pen * kj; D.s[j] -= nz * pen * kj;
      // relative speed at the contact point, along the normal
      const vi = i * 3, vj = j * 3;
      const ri = [cx - D.d[i], cy - D.y[i], cz - D.s[i]], rj = [cx - D.d[j], cy - D.y[j], cz - D.s[j]];
      const vix = D.v[vi] + D.w[vi + 1] * ri[2] - D.w[vi + 2] * ri[1], viy = D.v[vi + 1] + D.w[vi + 2] * ri[0] - D.w[vi] * ri[2], viz = D.v[vi + 2] + D.w[vi] * ri[1] - D.w[vi + 1] * ri[0];
      const vjx = D.v[vj] + D.w[vj + 1] * rj[2] - D.w[vj + 2] * rj[1], vjy = D.v[vj + 1] + D.w[vj + 2] * rj[0] - D.w[vj] * rj[2], vjz = D.v[vj + 2] + D.w[vj] * rj[1] - D.w[vj + 1] * rj[0];
      const vn = (vix - vjx) * nx + (viy - vjy) * ny + (viz - vjz) * nz;
      if (vn >= -0.25) continue;      // (for a slow contact, pushing apart is enough)
      const J = -1.3 * vn / (1 / mi + 1 / mj + 0.8 / mi + 0.8 / mj);      // (lever arm: an average term, instead of the exact inertias)
      const Ji = J / mi, Jj = J / mj;
      D.v[vi] += nx * Ji; D.v[vi + 1] += ny * Ji; D.v[vi + 2] += nz * Ji;
      D.v[vj] -= nx * Jj; D.v[vj + 1] -= ny * Jj; D.v[vj + 2] -= nz * Jj;
      // and they start spinning around the point touched
      const tq = (r, s, m, o) => { D.w[o] += (r[1] * nz - r[2] * ny) * s * 2.5 / m; D.w[o + 1] += (r[2] * nx - r[0] * nz) * s * 2.5 / m; D.w[o + 2] += (r[0] * ny - r[1] * nx) * s * 2.5 / m; };
      tq(ri, J, mi * Math.max(0.05, hx * hx + hy * hy + hz * hz), vi); tq(rj, -J, mj * Math.max(0.05, bx * bx + by * by + bz * bz), vj);
      if (-vn > 1) { if (D.rest[i]) { D.rest[i] = 0; D.calme[i] = 0; } if (D.rest[j]) { D.rest[j] = 0; D.calme[j] = 0; } }      // a real hit wakes it up
      if (-vn > 2.5 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('piece', clamp(-vn / 16, 0.1, 0.35));
    }
  }
  // A car driving over a resting part or meeting it in flight sends it flying.
  hitPieces(dtReal) {
    const D = this.D, w = this.world, pb = this.pb, M = this._mv || (this._mv = []);
    if (!D.n) return;
    M.length = 0; this.kinN = 0;
    M.push(pb);
    for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 120) M.push(b);
    for (const t of w.traffic) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) M.push(this.kinOf(t));
    for (const t of w.cross) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) { const K = this.kin(this.kinN++); K.cs = K.s = t.s; K.cd = K.d = t.d; K.yaw = t.yaw; K.vs = 0; K.vd = t.cur * t.dir; M.push(K); }
    // PARTS: stopped cars (parked, stopped in the queue, wrecks) carry what falls on them, on the roof or the hood
    const A = this._appuis || (this._appuis = []);
    A.length = 0;
    for (const b of M) if (Math.hypot(b.vs || 0, b.vd || 0) < 1.5 && (!b.R || b.R[4] > 0.8)) A.push(b);
    for (const t of w.traffic) if (!t.body && t.cur <= 1.5 && Math.abs(t.s - pb.s) < 110) A.push(this.kinOf(t));
    for (const pk of this.parked()) if (!pk.body && Math.abs(pk.s - pb.s) < 110) A.push(this.kinOfParked(pk));
    for (let i = 0; i < D.n; i++) {
      D.gc[i] = -1e9;
      const ps = D.s[i], pd = D.d[i];
      for (const b of A) {
        const ds = ps - b.cs, dd = pd - b.cd;
        if (ds > 3 || ds < -3 || dd > 3 || dd < -3) continue;
        const c = Math.cos(b.yaw), sn = Math.sin(b.yaw), lx = ds * c + dd * sn, ly = -ds * sn + dd * c;
        if (Math.abs(lx) > b.eL || Math.abs(ly) > b.eW - 0.02) continue;
        const top = (b.y || HC) - HC + (Math.abs(lx) < 0.95 ? 1.30 : 0.92);
        if (D.y[i] - this.supportHeight(i) > top - 0.35) D.gc[i] = Math.max(D.gc[i], top);
      }
    }
    for (let i = 0; i < D.n; i++) {
      if (D.kind[i] === 0 || D.tHit[i] > 0 || D.y[i] - D.g[i] > 1.3) continue;
      const ps = D.s[i], pd = D.d[i];
      for (const b of M) {
        if (b.id !== undefined && b.id === D.own[i] && D.life[i] > 38.5) continue;
        const ds = ps - b.cs, dd = pd - b.cd;
        if (ds > 4 || ds < -4 || dd > 4 || dd < -4) continue;
        const vs = b.vs || 0, vd = b.vd || 0, sp = Math.hypot(vs, vd);
        const c = Math.cos(b.yaw), sn = Math.sin(b.yaw), lx = ds * c + dd * sn, ly = -ds * sn + dd * c;
        if (Math.abs(lx) > b.eL + 0.25 || Math.abs(ly) > b.eW + 0.25) continue;
        if (sp < 1.5) {
          if (D.gc[i] > -1e8) continue;      // PARTS: it rests on top (roof, hood)
          // stopped car: the part slides off by the nearest side, it doesn't stay stuck in the metal
          if (D.y[i] - D.g[i] < 1.5 && (b.id === undefined || b.id !== D.own[i] || D.life[i] < 39.4)) {
            const ex = b.eL + 0.3 - Math.abs(lx), ey = b.eW + 0.3 - Math.abs(ly), k = Math.min(1, dtReal * 6);
            if (ex < ey) { const m = (lx >= 0 ? 1 : -1) * ex * k; D.s[i] += c * m; D.d[i] += sn * m; } else { const m = (ly >= 0 ? 1 : -1) * ey * k; D.s[i] += -sn * m; D.d[i] += c * m; }
            if (D.rest[i]) { D.rest[i] = 0; D.v[i * 3] = D.v[i * 3 + 1] = D.v[i * 3 + 2] = 0; }
          }
          continue;
        }
        const v = i * 3, k = 0.7 + this.rnd() * 0.5, lat = (ly >= 0 ? 1 : -1) * (1 + this.rnd() * 3);
        D.v[v + 2] = vs * k - sn * lat; D.v[v] = vd * k + c * lat; D.v[v + 1] = 1.2 + this.rnd() * Math.min(5, 1 + sp * 0.12);
        for (let q = 0; q < 3; q++) D.w[v + q] = (this.rnd() - 0.5) * (D.kind[i] === 1 ? 6 : 16);
        D.rest[i] = 0; D.tHit[i] = 0.6; D.life[i] = Math.max(D.life[i], 18);
        if (D.y[i] < D.g[i] + 0.3) D.y[i] = D.g[i] + 0.3;
        this.stats.piecesHit++;
        if (Math.abs(ps - pb.s) < 50) {
          const a = this.toWorld(ps, pd, this._b), vw = this.velWorld(a.th, vs, vd, this._v);
          this.gNow = D.g[i];
          for (let q = 0; q < 5; q++) this.spark(a.x, D.g[i] + 0.1, a.z, vw.vx * 0.6, vw.vz * 0.6, 3 + sp * 0.1);
          this.noise('piece', clamp(sp / 40, 0.15, 0.45));
        }
        if (b === pb && !this.playerDyn) { w.p.v *= D.kind[i] === 1 ? 0.975 : 0.99; this.shakeReq = Math.max(this.shakeReq, 0.03); }
        break;
      }
    }
  }

  // >>> EFFECTS
  // ---------- effects: impacts, fire, explosion ----------
  // A car's colour as it is now: its paint, blackened if it has burned.
  paintNow(X) {
    const p = this.paintOf(X), k = X.soot || 0;
    return k > 0.02 ? [p[0] * (1 - k) + 0.012 * k, p[1] * (1 - k) + 0.011 * k, p[2] * (1 - k) + 0.010 * k] : p;
  }
  // A flash: for dur seconds, a light of radius r (m) lights the ground and the car bodies around the given point.
  // (cr, cg, cb): how much it multiplies the colour of what it touches, up close.
  glowFlash(x, y, z, r, cr, cg, cb, dur) {
    if (this.lum.length >= 5) this.lum.shift();
    this.lum.push({ x, y, z, r, cr, cg, cb, t: 0, dur });
  }
  // Where, in the road's frame, point (lx, ly, lz) of car X is (its frame: x to the right, y up from the ground, z forward).
  // Result in this._q: s, d, y.
  worldPointOf(X, lx, ly, lz) {
    const R = X.R, hy = ly - HC, q = this._q || (this._q = { s: 0, d: 0, y: 0 });
    q.d = X.d + R[0] * lx + R[1] * hy + R[2] * lz; q.y = X.y + R[3] * lx + R[4] * hy + R[5] * lz; q.s = X.s + R[6] * lx + R[7] * hy + R[8] * lz;
    return q;
  }
  // Flakes of paint and primer: light, they flutter, fall and stay on the road.
  flakes(X, x, y, z, vx, vz, n, sp) {
    const p = this.paintNow(X);
    if (this.gpOn(true)) {      // GPU PARTICLES: three times as many, fluttering down; they stay on the road
      const gy = this.gNow;
      for (let i = 0; i < n * 3; i++) {
        const u = this.fr(), c = u < 0.62 ? p : u < 0.86 ? APPRET : NOIR, g = 0.75 + this.fr() * 0.5, an = this.fr() * 6.283, s = this.fr() * sp;
        this.gp.flake(x + (this.fr() - 0.5) * 0.7, y + (this.fr() - 0.3) * 0.5, z + (this.fr() - 0.5) * 0.7, vx * (0.5 + this.fr() * 0.5) + Math.cos(an) * s, 0.8 + this.fr() * (2.5 + sp * 0.5), vz * (0.5 + this.fr() * 0.5) + Math.sin(an) * s,
          16 + this.fr() * 10, 0.006 + this.fr() * 0.014, c[0] * g, c[1] * g, c[2] * g, (this.fr() - 0.5) * 26, gy);
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      const u = this.fr(), c = u < 0.62 ? p : u < 0.86 ? APPRET : NOIR, g = 0.75 + this.fr() * 0.5, an = this.fr() * 6.283, s = this.fr() * sp;
      this.fx(2, 0, x + (this.fr() - 0.5) * 0.7, y + (this.fr() - 0.3) * 0.5, z + (this.fr() - 0.5) * 0.7, vx * (0.5 + this.fr() * 0.5) + Math.cos(an) * s, 0.8 + this.fr() * (2.5 + sp * 0.5), vz * (0.5 + this.fr() * 0.5) + Math.sin(an) * s,
        3.5, 0.007 + this.fr() * 0.016, c[0] * g, c[1] * g, c[2] * g, 1, this.fr() * 6, (this.fr() - 0.5) * 26);
    }
  }
  // A light's lenses fly into tinted shards: orange (indicators), red (tail lights), clear (headlights).
  lamps_(x, y, z, vx, vz, col, n, sp) {
    if (this.gpOn(true)) {      // GPU PARTICLES: three times as many
      const gy = this.gNow;
      for (let i = 0; i < n * 3; i++) {
        const an = this.fr() * 6.283, s = 0.5 + this.fr() * sp, k = 0.6 + this.fr() * 0.4, g = 0.8 + this.fr() * 0.4;
        this.gp.shard(x + (this.fr() - 0.5) * 0.5, y + (this.fr() - 0.5) * 0.3, z + (this.fr() - 0.5) * 0.5, vx * k + Math.cos(an) * s, 0.8 + this.fr() * 3.6, vz * k + Math.sin(an) * s,
          16 + this.fr() * 9, (0.008 + this.fr() * 0.020), true, col[0] * g, col[1] * g, col[2] * g, (this.fr() - 0.5) * 22, gy);
      }
      return;
    }
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, s = 0.5 + this.fr() * sp, k = 0.6 + this.fr() * 0.4, g = 0.8 + this.fr() * 0.4;
      this.fx(1, 1, x + (this.fr() - 0.5) * 0.5, y + (this.fr() - 0.5) * 0.3, z + (this.fr() - 0.5) * 0.5, vx * k + Math.cos(an) * s, 0.8 + this.fr() * 3.6, vz * k + Math.sin(an) * s,
        3, 0.012 + this.fr() * 0.022, col[0] * g, col[1] * g, col[2] * g, 1, this.fr() * 6, (this.fr() - 0.5) * 22);
    }
  }
  // A punctured radiator or fuel tank: the fluid squirts in drops, which fall as stains on the road; a first splash under the impact.
  // (us, ud): direction in which it goes, road frame.
  squirt(s, d, y, vs, vd, us, ud, n, force, col) {
    const a = this.toWorld(s, d, this._w), sn = Math.sin(a.th), cs = Math.cos(a.th), x = a.x, z = a.z;
    const bx = sn * vs + cs * vd, bz = cs * vs - sn * vd, ux = sn * us + cs * ud, uz = cs * us - sn * ud;
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, sp = force * (0.3 + this.fr() * 0.9), lat = (this.fr() - 0.5) * force * 1.3, g = 0.7 + this.fr() * 0.6;
      this.fx(5, 0, x + (this.fr() - 0.5) * 0.5, y + (this.fr() - 0.5) * 0.25, z + (this.fr() - 0.5) * 0.5, bx * 0.6 + ux * sp - uz * lat + Math.cos(an) * 0.6, 0.6 + this.fr() * force * 0.75, bz * 0.6 + uz * sp + ux * lat + Math.sin(an) * 0.6,
        4, 0.007 + this.fr() * 0.011, col[0] * g, col[1] * g, col[2] * g);
    }
    // the spray of the squirt: a light veil that falls at once
    for (let i = 0; i < 3; i++) this.puff(1, 1, x + (this.fr() - 0.5) * 0.4, y + this.fr() * 0.2, z + (this.fr() - 0.5) * 0.4, bx * 0.6 + ux * force * 0.5 + (this.fr() - 0.5) * 2, 0.8 + this.fr() * 1.2, bz * 0.6 + uz * force * 0.5 + (this.fr() - 0.5) * 2,
      0.5 + this.fr() * 0.4, 0.16 + this.fr() * 0.12, 0.62 + col[0], 0.66 + col[1], 0.60 + col[2], 0.30, 1.6);
    // what falls right away under the impact: a big splash and a few others around, on the side where it squirts
    for (let i = 0; i < 4; i++) {
      const r = i ? 0.10 + this.fr() * 0.16 : 0.26 + this.fr() * 0.2, an = this.fr() * 6.283, e = i ? 0.3 + this.fr() * 1.3 : 0, px = x + ux * e + (this.fr() - 0.5) * e, pz = z + uz * e + (this.fr() - 0.5) * e;
      this.addSkid(px - Math.cos(an) * r, pz - Math.sin(an) * r, px + Math.cos(an) * r, pz + Math.sin(an) * r, r * 2, 0.6, 4);
    }
  }
  // Everything an impact throws out at point (s, d, y): flash, shower of sparks, glass, lenses, paint, dust, recognisable debris, fluids.
  // (ns, nd): contact normal, from A to B; (ts, td): B sliding against A (m/s). B is null for a fixed obstacle.
  choc(A, B, s, d, y, ns, nd, sev, ts, td) {
    const a = this.toWorld(s, d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), cx = a.x, cz = a.z;
    const vms = B ? (A.vs + B.vs) * 0.5 : A.vs * 0.5, vmd = B ? (A.vd + B.vd) * 0.5 : A.vd * 0.5;
    const vx = sn * vms + cs * vmd, vz = cs * vms - sn * vmd;                        // average speed of the two bodies, world frame
    const nwx = sn * ns + cs * nd, nwz = cs * ns - sn * nd;                          // the normal, world frame
    const tl = Math.hypot(ts, td), gl = Math.min(1, tl / 12), twx = tl > 0.01 ? (sn * ts + cs * td) / tl : 0, twz = tl > 0.01 ? (cs * ts - sn * td) / tl : 0;
    const k = clamp((sev - 3) / 22, 0, 1);
    this.gNow = this.gAt(s, d);
    // the flash: brief, white, it lights the metal around
    if (sev > 5.5) {
      this.fx(6, 0, cx, y + 0.1, cz, vx, 0, vz, 0.030 + 0.030 * k, 0.45 + 1.0 * k, 13 + 20 * k, 10 + 14 * k, 5.5 + 7 * k, 1, this.fr() * 6.283);
      this.glowFlash(cx, y + 0.35, cz, 3 + 4 * k, 2 + 9 * k, 1.5 + 6 * k, 0.7 + 2.6 * k, 0.030 + 0.035 * k);
    }
    // the shower: it bursts from the contact plane, fanned out, laid down in the sliding direction; thin and bright, ordinary, heavy ones that bounce
    const nE = Math.floor(clamp(sev * 1.2 + (tl > 5 ? tl * 1.5 : 0), 3, 84)), sp = 3 + sev * 0.40;
    for (let i = 0; i < nE; i++) {
      const an = this.fr() * 6.283, ca = Math.cos(an), up = Math.sin(an), w = (this.fr() - 0.5) * 0.9, g = gl * this.fr() * 1.3, v = sp * (0.3 + this.fr() * 1.0), q = 0.35 + this.fr() * 0.5;
      this.emitSpark(cx, y + (this.fr() - 0.5) * 0.3, cz, vx * q + (-nwz * ca + nwx * w + twx * g) * v, (up < -0.25 ? -up * 0.5 : up) * v * 0.9 + 0.5, vz * q + (nwx * ca + nwz * w + twz * g) * v);
    }
    // the glass, and the light lenses when the impact is at one end of a car
    if (sev > 6) this.glassBurst(cx, y + 0.35, cz, vx, vz, Math.floor(clamp(sev * 3.2, 18, 110)), 3 + sev * 0.2);
    for (let q = 0; q < 2; q++) {
      const X = q ? B : A;
      if (!X) continue;
      const lz = (s - X.s) * Math.cos(X.yaw) + (d - X.d) * Math.sin(X.yaw), tipEnd = lz > 1.5 ? 1 : lz < -1.5 ? -1 : 0, dm = X.dm;
      if (sev > 4.5 && tipEnd) {
        const nb = Math.floor(clamp(sev * 0.9, 5, 22));
        if (tipEnd > 0) { this.lamps_(cx, y + 0.1, cz, vx, vz, ORANGE, nb >> 1, 2 + sev * 0.16); this.lamps_(cx, y + 0.1, cz, vx, vz, [0.9, 0.95, 0.9], nb >> 1, 2 + sev * 0.16); }
        else this.lamps_(cx, y + 0.1, cz, vx, vz, ROUGE, nb, 2 + sev * 0.16);
      }
      // the radiator bursts (coolant, green), a sump cracks (oil), a fuel tank leaks (petrol, amber)
      if (sev > 7.5 && tipEnd && X.nGic < 2 && (tipEnd > 0 ? dm.front > 0.13 : dm.rear > 0.20)) {
        X.nGic++;
        const sg = X === A ? 1 : -1, col = tipEnd < 0 ? [0.20, 0.13, 0.03] : X.nGic > 1 ? [0.02, 0.016, 0.012] : [0.08, 0.20, 0.05];
        this.squirt(s, d, y - 0.12, X.vs, X.vd, ns * sg * 0.3 + (this.fr() - 0.5), nd * sg * 0.3 + (this.fr() - 0.5), 9 + Math.floor(k * 17), 2.2 + sev * 0.13, col);
      }
      this.flakes(X, cx, y, cz, vx, vz, Math.floor(clamp(sev * 0.75, 3, 22)), 1.5 + sev * 0.16);
    }
    // dust from the road and the metal, blown to either side
    for (let i = 0, nb = 3 + Math.floor(k * 6); i < nb; i++) {
      const g = 0.56 + this.fr() * 0.14, ca = (this.fr() < 0.5 ? -1 : 1) * (1.5 + this.fr() * 3.5) * (0.5 + k), w = (this.fr() - 0.5) * 2;
      this.puff(2, 1, cx + (this.fr() - 0.5), Math.max(this.gNow + 0.3, y - 0.3 + this.fr() * 0.5), cz + (this.fr() - 0.5), vx * 0.3 - nwz * ca + nwx * w, 0.5 + this.fr() * 1.3, vz * 0.3 + nwx * ca + nwz * w,
        0.8 + this.fr() * 0.8, 0.26 + this.fr() * 0.3, g * 1.04, g * 0.97, g * 0.88, 0.42 + 0.22 * k, 1.8 + 1.8 * k);
    }
    if (this.gpOn(true)) this.gpGround(cx, cz, vx * 0.3, vz * 0.3, Math.floor(30 + k * 90), Math.floor(35 + k * 85), 1.5 + 4 * k, 0, nwx, nwz);
    this.debris(A, B, s, d, y, sev, vms, vmd);
  }
  // An impact's debris: torn painted metal, black grille plastic, chrome trim strips, lens pieces, bumper sections, hubcaps.
  debris(A, B, s, d, y, sev, vms, vmd) {
    const D = this.D, n = Math.floor(clamp(sev * 0.5, 2, 11));
    const toss = (X, kind, hx, hy, hz, col, mat, lifeOf) => {
      const an = this.fr() * 6.283, sp = 1 + this.fr() * (2.5 + sev * 0.22);
      return this.piece(kind, s + (this.fr() - 0.5) * 0.8, d + (this.fr() - 0.5) * 0.8, y + this.fr() * 0.3, vms + Math.cos(an) * sp, 1.2 + this.fr() * (2 + sev * 0.12), vmd + Math.sin(an) * sp, hx, hy, hz, col[0], col[1], col[2], mat, lifeOf);
    };
    for (let i = 0; i < n; i++) {
      const X = B && this.fr() < 0.5 ? B : A, r = this.fr();
      const lz = (s - X.s) * Math.cos(X.yaw) + (d - X.d) * Math.sin(X.yaw);
      if (r < 0.30) toss(X, 0, 0.04 + this.fr() * 0.10, 0.005 + this.fr() * 0.006, 0.03 + this.fr() * 0.08, this.paintNow(X), 0.5, 16 + this.fr() * 10);
      else if (r < 0.52) toss(X, 0, 0.022 + this.fr() * 0.05, 0.012 + this.fr() * 0.022, 0.022 + this.fr() * 0.05, NOIR, 0, 16 + this.fr() * 10);
      else if (r < 0.68) toss(X, 0, 0.07 + this.fr() * 0.15, 0.007, 0.011, CHROME, 1, 18 + this.fr() * 8);
      else {
        // a lens piece: red at the rear, orange or clear at the front and on the sides
        const col = lz < -1.3 ? ROUGE : this.fr() < 0.6 ? ORANGE : [0.78, 0.84, 0.82];
        const j = toss(X, 0, 0.022 + this.fr() * 0.04, 0.005 + this.fr() * 0.007, 0.018 + this.fr() * 0.03, col, 3, 18 + this.fr() * 8);
        if (j >= 0) D.sub[j] = 3;
      }
    }
    for (let q = 0; q < 2; q++) {
      const X = q ? B : A;
      if (!X) continue;
      const cy = Math.cos(X.yaw), sy = Math.sin(X.yaw), lz = (s - X.s) * cy + (d - X.d) * sy, lx = -(s - X.s) * sy + (d - X.d) * cy;
      // the chrome bumper breaks: one or two sections, sometimes an overrider
      if (sev > 9 && Math.abs(lz) > 1.6) {
        for (let i = 0, nb = 1 + (sev > 17 ? 1 : 0) + (this.fr() < 0.4 ? 1 : 0); i < nb; i++) { const j = toss(X, 0, 0.09 + this.fr() * 0.17, 0.045, 0.05, CHROME, 1, 22 + this.fr() * 8); if (j >= 0) D.sub[j] = 1; }
        if (this.fr() < 0.5) { const j = toss(X, 0, 0.032, 0.075, 0.035, CHROME, 1, 22); if (j >= 0) D.sub[j] = 1; }
      }
      // a hubcap pops off the wheel nearest the impact and rolls away
      if (sev > 7.5 && X.upY > 0.5) for (let i = 0; i < 4; i++) {
        if ((X.hubcaps >> i) & 1 || X.dm.parts.wheels[i] || Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) > 1.25 || this.fr() > 0.5) continue;
        X.hubcaps |= 1 << i;
        const sd = WHEELS[i][0] > 0 ? 1 : -1, p = this.worldPointOf(X, WHEELS[i][0] + sd * 0.14, 0.335, WHEELS[i][1]), R = X.R, out = 2 + this.fr() * 3.5;
        const j = this.piece(0, p.s, p.d, p.y, X.vs * 0.8 + R[6] * sd * out + (this.fr() - 0.5) * 2, 1 + this.fr() * 2.5, X.vd * 0.8 + R[0] * sd * out + (this.fr() - 0.5) * 2, 0.012, 0.178, 0.178, 0.6, 0.6, 0.62, 2, 30);
        if (j < 0) continue;
        D.sub[j] = 2;
        // it leaves upright, like the wheel that carried it
        const q0 = X.q; D.q[j * 4] = q0[0]; D.q[j * 4 + 1] = q0[1]; D.q[j * 4 + 2] = q0[2]; D.q[j * 4 + 3] = q0[3];
        D.w[j * 3] = (this.fr() - 0.5) * 6; D.w[j * 3 + 1] = (this.fr() - 0.5) * 6; D.w[j * 3 + 2] = (this.fr() - 0.5) * 6;
      }
    }
  }

  // A new crash starts: its fate is drawn here. A little over one in four can end in an explosion (the first wreck badly damaged
  // by a big impact catches fire, fuse lit), one in five in a plain fire, the others don't burn. A car still has to be
  // damaged enough, by a violent enough impact; and an explosion sometimes sets fire to its neighbour, which blows up in turn. Measured over long
  // series: between one big crash in three and one in four explodes, one in two burns.
  crashStart() {
    this.accOpen = true;
    this.stats.accidents++;
    this.accBig = false; this.accFireSeen = false; this.accBoomSeen = false;
    // (the draw also depends on the place: otherwise the first crash of a game would always have the same fate)
    this.fS = (this.fS ^ Math.imul(Math.floor(this.pb.s * 3.7) | 0, 0x9E3779B1)) | 0; this.fr();
    const u = this.fr(), v = this.fr();
    if (this.boum) { this.fireLeft = this.boum === '0' ? 0 : 3; this.boomLeft = this.boum === '1' ? 3 : 0; }
    else { this.boomLeft = u < P_BOUM ? (v < 0.3 ? 2 : 1) : 0; this.fireLeft = u < P_BOUM ? (v < 0.3 ? 3 : 2) : u < P_FEU ? (v < 0.3 ? 2 : 1) : 0; }      // a big pile-up can give two
  }
  isOff(b) { b.fireT = 0; b.feu = 0; b.fireDur = 0; b.strand = 0; b.exploded = false; b.boomEnd = false; b.soot = 0; b.colT = 0; b.vuBoum = false; b.nGic = 0; b.hubcaps = 0; }
  // Car X has just taken a hit (violence sev, at distance lz in its frame). Crushed engine or squashed fuel tank: it can catch fire,
  // after a moment of black smoke; if the crash's fate wants it (see debutAccident()), that fire has a fuse — it will end in an explosion.
  // A car already on fire that gets hit again blows up at once.
  // The player's car only burns once wrecked, and never explodes before the end of the sequence: stopped for good (see feux()).
  isLit(X, sev, lz) {
    const dm = X.dm, pb = this.pb;
    if (this.playerDyn && !this.accOpen) this.crashStart();      // (the crash's first impact: its fate is drawn now)
    if (this.boum === '0' || Math.abs(X.s - pb.s) > 90 || X.exploded) return;
    if (X.fireDur > 0 || X.fireT > 0) {
      if (X !== pb && X.strand === 0 && sev > 9.5 && this.boomLeft > 0) { X.strand = 0.10 + this.fr() * 0.25; this.boomLeft--; }
      return;
    }
    const avant = dm.front > (X === pb ? 0.42 : 0.33) && lz > 1.2, arriere = dm.rear > (X === pb ? 0.30 : 0.22) && lz < -1.2;
    if (!(avant || arriere) || sev < (X === pb ? 13 : 10.5)) return;
    if (this.fireLeft <= 0) return;
    this.fireLeft--;
    X.fireZ = avant ? 1 : -1;
    X.fireT = 0.35 + this.fr() * 1.0;
    X.smoke = Math.max(X.smoke, 8);
    if (this.boomLeft > 0 && sev > (X === pb ? 15 : 11.5)) {
      // (the player's car: only one time in four or five, and at the very end — otherwise it just burns, and the explosion is still up for grabs)
      if (X !== pb) { this.boomLeft--; X.strand = 1.3 + this.fr() * 2.2; }      // (the fuse only burns once the fire has caught)
      else if (this.boum === '1' || this.fr() < 0.32) { this.boomLeft--; X.boomEnd = true; }
    }
  }
  // Per frame: fires catch, burn, blacken the metal, go out; fuses burn down; flashes pass.
  trafficLights(dt) {
    const pb = this.pb;
    let lvl = 0;
    this.nLumFeu = 0;
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? pb : this.bodies[i];
      if (!(b.fireT > 0 || b.fireDur > 0 || b.feu > 0)) continue;
      if (b.fireT > 0) {
        b.fireT -= dt;
        if (b.fireT > 0) continue;
        b.fireT = 0; b.fireDur = 10 + this.fr() * 6;
        this.stats.fires++;
        if (this.playerDyn && !this.accFireSeen) { this.accFireSeen = true; this.stats.accFire++; }
      }
      const targetVal = b.fireDur > 0 ? (b.exploded ? 0.35 + 0.65 * Math.min(1, b.fireDur / 6) : Math.min(1, b.fireDur / 3)) : 0;
      if (b.fireDur > 0) b.fireDur -= dt;
      b.feu += (targetVal - b.feu) * (1 - Math.exp(-dt / (targetVal > b.feu ? 0.7 : 1.5)));
      if (b.fireDur <= 0 && b.feu < 0.04) { b.feu = 0; b.smoke = Math.max(b.smoke, 5); continue; }
      b.soot = Math.min(1, b.soot + dt * 0.13 * b.feu);
      const dist = Math.hypot(b.s - pb.s, b.d - pb.d);
      // the player's car: only once the sequence has played — it is stopped for good, in flames; then its fuse lights, short
      if (b === pb && b.boomEnd && !b.exploded && b.strand === 0 && this.playerDyn && !this.fadePhase && b.feu > 0.6 && (this.stopT || 0) > 0.8 && this.tDyn > 2.5) { b.boomEnd = false; b.strand = 0.6; }
      if (b.strand !== 0) {
        b.strand -= dt;
        // the fuse reaches its end right next to our wreck: the crash isn't over (no final close-up, no fade before the explosion)
        if (b.strand < 1.6 && dist < 45 && this.playerDyn && !this.fadePhase) this.tImpact = this.tReal;
        // just before: the crash camera, if it is rolling, gets into place (a shot request like any other, see shot())
        // (A and B are the same wreck: it is the one the camera follows, as for an impact between two other cars)
        if (b.strand < 0.8 * this.ts && !b.vuBoum && this.cam.on && this.playerDyn && !this.fadePhase && dist < 45) {
          b.vuBoum = true;
          this.shot({ s: b.s, d: b.d, y: 0.8, A: b, B: b === pb ? null : b, kind: 'suite', dir: b.vs >= 0 ? 1 : -1, sev: 24, side: b.d > 1.2 ? -1 : 1 }, 1.0);
        }
        // (not mid-air: the fuse waits for the wreck to have landed, two and a half seconds at most)
        if (b.strand <= 0) { if (b.y > HC + 0.45 && b.strand > -2.5) b.strand = Math.min(b.strand, -1e-3); else { b.strand = 0; this.explosion(b); } }
      }
      if (dist < 95) { this.burn(b, dt, dist > 40); lvl = Math.max(lvl, b.feu * clamp(1.25 - dist / 55, 0, 1)); }
    }
    this.fireLvl = lvl;
    for (let i = this.lum.length - 1; i >= 0; i--) { const L = this.lum[i]; L.t += dt; if (L.t >= L.dur) this.lum.splice(i, 1); }
  }
  // A burning car: flames licking the metal where the seat of the fire is, embers, a column of black smoke glowing at its base,
  // and its glow on the ground and the neighbouring cars.
  burn(b, dt, farAway = false) {
    const F = b.feu, dm = b.dm, R = b.R, tout = b.exploded;
    const a = this.toWorld(b.s, b.d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), ax = a.x, az = a.z;
    const bvx = sn * b.vs + cs * b.vd, bvz = cs * b.vs - sn * b.vd;
    this.gNow = this.gAt(b.s, b.d);
    // a point of the fire's seat, in the world frame
    let px = 0, py = 0, pz = 0;
    const foyer = () => {
      let lx = (this.fr() - 0.5) * 1.5, ly, lz;
      const z = tout ? (this.fr() < 0.4 ? 1 : this.fr() < 0.5 ? -1 : 0) : b.fireZ;
      if (z > 0) { lz = 0.80 + this.fr() * (1.30 - dm.front); ly = dm.parts.hood ? 0.60 + this.fr() * 0.2 : 0.84 + this.fr() * 0.08; }
      else if (z < 0) { lz = -2.20 + dm.rear + this.fr() * 0.95; ly = this.fr() < 0.35 ? 0.30 : 0.88; if (ly < 0.5) lx = (this.fr() < 0.5 ? -1 : 1) * (0.75 + this.fr() * 0.2); }
      else { lz = -0.9 + this.fr() * 1.5; ly = this.fr() < 0.5 ? 0.98 : 1.26 - dm.roof; lx *= 1.15; }
      const hy = ly - HC, rd = R[0] * lx + R[1] * hy + R[2] * lz, rs = R[6] * lx + R[7] * hy + R[8] * lz;
      px = ax + sn * rs + cs * rd; pz = az + cs * rs - sn * rd; py = Math.max(this.gNow + 0.15, b.y + R[3] * lx + R[4] * hy + R[5] * lz);
    };
    const mx = -bvx * 0.045 + this.wX * 0.22, mz = -bvz * 0.045 + this.wZ * 0.22;      // the flames bend in the driving wind and the breeze
    b.eFl += dt * (tout ? 95 : 76) * F;
    while (b.eFl >= 1) {
      b.eFl -= 1;
      if (this.nFl >= FLAMMES_MAX) continue;
      foyer();
      // one time in two the body of the blaze, squat, otherwise a tongue that rises
      // (bigger than before, and now and then a big tongue rising above the roof)
      const body2 = this.fr() < 0.5, w = (body2 ? 0.28 + this.fr() * 0.26 : 0.16 + this.fr() * 0.22) * (0.70 + 0.75 * F) * (tout ? 1.25 : 1);
      const h = w * (body2 ? 1.6 + this.fr() * 1.0 : (2.8 + this.fr() * 2.2) * (this.fr() < 0.14 ? 1.8 : 1));
      this.fx(4, body2 ? 1 : 0, px, py - 0.08, pz, bvx, 0.2 + this.fr() * 0.8, bvz, 0.24 + this.fr() * 0.22, w, mx * h, h, mz * h, 1, 0, 0, 1, 0.8 + 0.45 * this.fr());
      this.nFl++;
    }
    // GPU PARTICLES: a stream of embers carried up the column, instead of a few sparks
    if (this.gpOn(true)) {
      b.eBrG = (b.eBrG || 0) + dt * (tout ? 45 : 30) * F * (farAway ? 0.4 : 1);
      while (b.eBrG >= 1) {
        b.eBrG -= 1;
        foyer();
        this.gp.ember(px + (this.fr() - 0.5) * 0.3, py + 0.2 + this.fr() * 0.5, pz + (this.fr() - 0.5) * 0.3, bvx * 0.5 + (this.fr() - 0.5) * 1.4, 1.5 + this.fr() * 2.5, bvz * 0.5 + (this.fr() - 0.5) * 1.4,
          1.5 + this.fr() * 2.5, 0.003 + this.fr() * 0.005, this.gNow);
      }
    }
    b.eBr += dt * (this.gpOn(true) ? 0 : 7) * F;
    while (b.eBr >= 1) {
      b.eBr -= 1;
      foyer();
      const hot = 0.6 + this.fr() * 0.4;
      this.fx(0, 3, px, py + 0.3, pz, bvx * 0.5 + (this.fr() - 0.5) * 1.6, 1.5 + this.fr() * 2.6, bvz * 0.5 + (this.fr() - 0.5) * 1.6, 1.2 + this.fr() * 1.8, 0.010 + this.fr() * 0.012, 15 * hot, 5 * hot * hot, 0.7 * hot);
    }
    // (few puffs, but big and dense: the column rises four or five metres, leans with the breeze and fades)
    b.eFn += dt * (4 + 4 * F) * (farAway ? 0.5 : 1);
    while (b.eFn >= 1) {
      b.eFn -= 1;
      foyer();
      const g = 0.014 + this.fr() * 0.018;
      this.puff(3, 2, px, py + 0.25 + this.fr() * 0.6, pz, bvx * 0.6 + (this.fr() - 0.5) * 0.5, 1.8 + this.fr() * 0.9, bvz * 0.6 + (this.fr() - 0.5) * 0.5, 3.4 + this.fr() * 1.4, 0.26 + this.fr() * 0.16, g * 1.1, g, g * 0.92, 1.3, 0.75 + this.fr() * 0.35, 0.45 * F);
    }
    // fireballs rolling out of the blaze: bright orange, they rise fast, twist and blacken into smoke
    b.eFb += dt * 4.5 * F * (farAway ? 0.4 : 1);
    while (b.eFb >= 1) {
      b.eFb -= 1;
      foyer();
      const g = 0.02 + this.fr() * 0.02;
      this.puff(3, 2, px, py + 0.2, pz, bvx * 0.7 + (this.fr() - 0.5) * 0.8, 2.6 + this.fr() * 1.4, bvz * 0.7 + (this.fr() - 0.5) * 0.8, 1.7 + this.fr() * 0.7, 0.24 + this.fr() * 0.18, g * 1.1, g, g * 0.92, 1.3, 0.55 + this.fr() * 0.25, 0.95 + this.fr() * 0.3);
    }
    // after the explosion: the burning column that feeds the mushroom
    if (b.colT > 0) {
      b.colT -= dt;
      if (this.fr() < dt * 9) {
        const g = 0.02 + this.fr() * 0.02;
        this.puff(3, 3, ax + (this.fr() - 0.5) * 1.6, b.y + 0.6, az + (this.fr() - 0.5) * 1.6, bvx * 0.3, 4.5 + this.fr() * 2.5, bvz * 0.3, 2.2 + this.fr() * 1.2, 0.5 + this.fr() * 0.25, g * 1.1, g, g * 0.92, 1.2, 0.3, 0.8 + this.fr() * 0.3);
      }
    }
    // the fuse reaches its end: the engine spits sparks
    if (b.strand > 0 && b.strand < 0.7 && this.fr() < dt * 26) { foyer(); this.emitSpark(px, py + 0.1, pz, bvx + (this.fr() - 0.5) * 5, 3 + this.fr() * 6, bvz + (this.fr() - 0.5) * 5, this.fr() < 0.6 ? 1 : 0); }
    // the glow: it flickers
    if (this.nLumFeu < 2) {
      const t = this.tSim * 9 + b.id * 3.1, vac = 0.72 + 0.16 * Math.sin(t) + 0.12 * Math.sin(t * 2.7 + 1.3), k = F * vac * (tout ? 1.5 : 1);
      const L = this.fireLights[this.nLumFeu] || (this.fireLights[this.nLumFeu] = {});
      const lz = tout ? 0 : b.fireZ > 0 ? 1.4 - dm.front * 0.5 : -1.7, hy = 1.55 - HC;
      const rd = R[1] * hy + R[2] * lz, rs = R[7] * hy + R[8] * lz;
      L.x = ax + sn * rs + cs * rd; L.z = az + cs * rs - sn * rd; L.y = Math.max(this.gNow + 0.9, b.y + R[4] * hy + R[5] * lz);
      L.r = 5 + 2.5 * F; L.cr = 5.2 * k; L.cg = 1.7 * k; L.cb = 0.2 * k;
      this.nLumFeu++;
    }
  }
  // A burning part (index i): its trail of fire and smoke in flight, a few flames where it landed.
  pieceOnFire(i, dt) {
    const D = this.D;
    D.feu[i] -= dt;
    if (D.feu[i] <= 0) { D.feu[i] = 0; return; }
    const vol = !D.rest[i], k = Math.min(1, D.feu[i] / 1.2);
    if (Math.abs(D.s[i] - this.pb.s) > 80 || this.fr() > dt * (vol ? 34 : 13) * k) return;
    const a = this.toWorld(D.s[i], D.d[i], this._w), sn = Math.sin(a.th), cs = Math.cos(a.th), v = i * 3;
    const vx = sn * D.v[v + 2] + cs * D.v[v], vz = cs * D.v[v + 2] - sn * D.v[v], t = Math.max(D.h[v], D.h[v + 2]);
    this.gNow = D.g[i];
    if (this.nFl < FLAMMES_MAX) {
      const w = (0.07 + t * 0.5 + this.fr() * 0.08) * (0.6 + 0.4 * k), h = w * (2.2 + this.fr() * 1.6);
      this.fx(4, 0, a.x, D.y[i], a.z, vx * 0.55, D.v[v + 1] * 0.4 + 0.4, vz * 0.55, 0.26 + this.fr() * 0.26, w, (-vx * 0.02 + this.wX * 0.2) * h, h, (-vz * 0.02 + this.wZ * 0.2) * h, 1, 0, 0, 1, 0.7 + 0.4 * this.fr());
      this.nFl++;
    }
    if (this.fr() < 0.32) { const g = 0.03 + this.fr() * 0.03; this.puff(3, 2, a.x, D.y[i] + 0.1, a.z, vx * 0.3, 0.6 + this.fr() * 0.6, vz * 0.3, 1.2 + this.fr() * 0.8, 0.10 + t * 0.6, g, g, g, 0.5, 0.35, 0.25); }
  }
  // Car X's explosion: flash, fireball that unfolds then rises and blackens into a mushroom, ground shockwave, shower, glass, burning
  // debris; hood, trunk and doors blown off; the wreck jumps on the spot and stays charred; everything close is pushed (see souffle()).
  explosion(X) {
    const pb = this.pb, dm = X.dm, D = this.D;
    X.exploded = true; X.strand = 0; X.boomEnd = false; X.soot = 1; X.fireZ = 0; X.fireT = 0; X.feu = 1; X.fireDur = 9 + this.fr() * 5; X.smoke = 0; X.colT = 0.75;
    this.stats.explosions++;
    if (X === pb) { this.stats.playerExplosions = (this.stats.playerExplosions || 0) + 1; this.tPlayerBoom = this.tReal; }      // END OF ROUND: see frame()
    if (this.playerDyn && !this.accBoomSeen) { this.accBoomSeen = true; this.stats.accBoom++; }
    // the wreck jumps on the spot
    X.sleep = false; X.still = 0; X.frozen = false; X.nDes = 0;
    X.vy = Math.min(5.2, Math.max(X.vy, 0) * 0.5 + 3.3 + this.fr() * 1.5);
    X.w[0] += (this.fr() - 0.5) * 3.0; X.w[2] += (this.fr() - 0.5) * 3.4; X.w[1] += (this.fr() - 0.5) * 1.4;
    X.vs += (this.fr() - 0.5) * 2; X.vd += (this.fr() - 0.5) * 2;
    // not a window left, not a light; hood, trunk, doors and sometimes a wheel are blown off, in flames
    this.windows(dm, 2); dm.lamps = 15; dm.hood = 1; dm.trunk = Math.max(dm.trunk, 0.7); dm.steam = 0; dm.leak = 0;
    const part = (kind, idx, up, out) => {
      this._dp = -1; this.detach(X, kind, idx);
      const j = this._dp;
      if (j < 0) return;
      D.v[j * 3 + 1] += up; D.v[j * 3] *= out; D.v[j * 3 + 2] *= out;
      D.feu[j] = 2.5 + this.fr() * 3.5;
    };
    if (!dm.parts.hood) part(2, 0, 6 + this.fr() * 3.5, 1.4);
    if (!dm.parts.trunk && this.fr() < 0.75) part(3, 0, 4.5 + this.fr() * 3, 1.5);
    for (let sd = 0; sd < 2; sd++) if (!dm.parts.doors[sd] && this.fr() < 0.6) part(4, sd, 2 + this.fr() * 2.5, 2.4);
    for (let i = 0; i < 4; i++) { if (!dm.parts.wheels[i] && this.fr() < 0.28) part(1, i, 2.5 + this.fr() * 3, 1.6); else dm.wheels[i] = Math.max(dm.wheels[i], 0.6); }
    if (dm.bumpF < 1.5 && this.fr() < 0.6) this.dropBumper(X, 1);
    if (dm.bumpR < 1.5 && this.fr() < 0.6) this.dropBumper(X, -1);
    this.hiss(X, 13);
    const dist = Math.hypot(X.s - pb.s, X.d - pb.d);
    if (dist > 120) return;
    const a = this.toWorld(X.s, X.d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), x = a.x, z = a.z, y = X.y + 0.2;
    const g0 = this.gNow = this.gAt(X.s, X.d), bvx = (sn * X.vs + cs * X.vd) * 0.3, bvz = (cs * X.vs - sn * X.vd) * 0.3;
    const cam = this.camRef, crx = cam ? cam.r[0] : 1, crz = cam ? cam.r[2] : 0;
    // the flash, and its light over the whole junction
    this.fx(6, 0, x, y + 0.6, z, 0, 0, 0, 0.045, 4.0, 30, 24, 13, 1, this.fr() * 6.283);
    this.glowFlash(x, y + 2.2, z, 28, 60, 34, 12, 0.20);
    // the shockwave, and the dust it blows along the ground
    this.fx(7, 0, x, g0 + 0.04, z, 0, 0, 0, 0.42, 1.2, 0.60, 0.56, 0.50, 0.42, 0, 0, 58);
    for (let i = 0; i < 10; i++) {
      const an = (i + this.fr()) / 10 * 6.283, sp = 9 + this.fr() * 6, g = 0.50 + this.fr() * 0.1;
      this.puff(2, 1, x + Math.cos(an) * 1.6, g0 + 0.3, z + Math.sin(an) * 1.6, Math.cos(an) * sp, 0.3 + this.fr() * 0.5, Math.sin(an) * sp, 1.0 + this.fr() * 0.6, 0.4 + this.fr() * 0.25, g * 1.05, g * 0.96, g * 0.84, 0.24, 2.2);
    }
    // the fireball: burning swirls thrown in every direction, which their heat makes rise; they roll outwards
    for (let i = 0; i < 15; i++) {
      const an = this.fr() * 6.283, el = 0.25 + this.fr() * 1.2, sp = 3.5 + this.fr() * 5, dx = Math.cos(an) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(an) * Math.cos(el), g = 0.028 + this.fr() * 0.03;
      const j = this.puff(3, 3, x + dx * 0.8, y + 0.5 + dy * 0.6, z + dz * 0.8, bvx + dx * sp, dy * sp * 0.75 + 1.2, bvz + dz * sp, 2.5 + this.fr() * 1.5, 0.50 + this.fr() * 0.22, g * 1.1, g, g * 0.92, 1.2, 0.30 + this.fr() * 0.2, 0.85 + this.fr() * 0.25);
      if (j >= 0) this.P.vrot[j] = (dx * crx + dz * crz >= 0 ? -1 : 1) * (0.7 + this.fr() * 1.1);
    }
    // the shower and the embers falling back
    for (let i = 0; i < 70; i++) {
      const an = this.fr() * 6.283, el = this.fr() * 1.4, sp = 7 + this.fr() * 16;
      this.emitSpark(x + Math.cos(an) * 0.8, y + 0.5, z + Math.sin(an) * 0.8, Math.cos(an) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(an) * Math.cos(el) * sp);
    }
    for (let i = 0; i < 24; i++) {
      const an = this.fr() * 6.283, sp = 2 + this.fr() * 7, hot = 0.6 + this.fr() * 0.4;
      this.fx(0, 3, x + Math.cos(an), y + 1 + this.fr(), z + Math.sin(an), Math.cos(an) * sp, 4 + this.fr() * 7, Math.sin(an) * sp, 1.6 + this.fr() * 2.2, 0.012 + this.fr() * 0.014, 15 * hot, 5 * hot * hot, 0.7 * hot);
    }
    this.glassBurst(x, y + 0.6, z, bvx, bvz, 90, 10);
    this.flakes(X, x, y + 0.5, z, bvx, bvz, 30, 9);
    // the debris: burning pieces that fly high and fall back still burning, blackened metal sheets
    for (let i = 0; i < 18; i++) {
      const an = this.fr() * 6.283, sp = 3 + this.fr() * 9, onFire = i < 10, flatOut = this.fr() < 0.75;
      const j = this.piece(0, X.s + Math.cos(an) * 1.2, X.d + Math.sin(an) * 0.9, y + 0.6 + this.fr() * 0.5, X.vs * 0.3 + Math.cos(an) * sp, 4.5 + this.fr() * 8, X.vd * 0.3 + Math.sin(an) * sp,
        flatOut ? 0.06 + this.fr() * 0.15 : 0.03 + this.fr() * 0.05, flatOut ? 0.005 + this.fr() * 0.007 : 0.025 + this.fr() * 0.03, flatOut ? 0.05 + this.fr() * 0.11 : 0.03 + this.fr() * 0.05, 0, 0, 0, 4, 18 + this.fr() * 8);
      if (j >= 0 && onFire) D.feu[j] = 1.6 + this.fr() * 3.6;
    }
    // the burn mark on the road
    { const r = 3.0 + this.fr() * 0.8, an = this.fr() * 6.283; this.addSkid(x - Math.cos(an) * r, z - Math.sin(an) * r, x + Math.cos(an) * r, z + Math.sin(an) * r, r * 2, 0.88, 3); }
    const nearTo = clamp(1.25 - dist / 70, 0.15, 1);
    this.shakeReq = Math.max(this.shakeReq, 0.45 * nearTo);
    this.noise('explosion', nearTo);
    // during a crash sequence: the explosion is watched in slow motion, and the crash isn't over
    if (this.playerDyn && !this.fadePhase && dist < 70) {
      this.tImpact = this.tReal;
      if (this.cam.on) {
        this.slowTarget = 0.16; this.slowHold = Math.max(this.slowHold, 2.3);
        // the shot that was watching the wreck stays on it during the explosion
        const T = this.cam.indicator;
        if (T && (T.A === X || T.B === X)) T.t = Math.min(T.t, 0.3);
      }
    }
  }
  // An explosion's blast, within radius R: it pushes the wrecks (and the player's car if it is one), wakes parked or
  // stopped cars close by, sends pedestrians flying (slapstick register: rag dolls) and breaks light furniture.
  hiss(X, R) {
    const pb = this.pb, w = this.world;
    const push_ = (b) => {
      const ds = b.s - X.s, dd = b.d - X.d, l = Math.hypot(ds, dd);
      if (l > R || b === X) return;
      const k = 1 - l / R, f = k * k * 9.5 * Math.min(1.2, 1450 / b.m), us = l > 0.3 ? ds / l : 1, ud = l > 0.3 ? dd / l : 0;
      b.sleep = false; b.still = 0; b.frozen = false; b.nDes = 0;
      b.vs += us * f; b.vd += ud * f; b.vy = Math.min(4.5, Math.max(b.vy, 0) + f * 0.28);
      b.w[1] += (this.fr() - 0.5) * f * 0.35; b.w[2] += (this.fr() - 0.5) * f * 0.25;
      if (k > 0.3) this.windows(b.dm, k > 0.55 ? 2 : 1);
      // a neighbour already on fire blows up in turn, one time in two; a badly damaged neighbour catches fire
      if (b !== pb && !b.exploded && k > 0.45 && this.boum !== '0') {
        if (b.fireDur > 0 && b.strand === 0 && this.fr() < 0.5) b.strand = 0.5 + this.fr() * 0.7;
        else if (!(b.fireDur > 0 || b.fireT > 0) && (b.dm.front > 0.3 || b.dm.rear > 0.2) && this.fr() < 0.5) { b.fireZ = b.dm.front > 0.3 ? 1 : -1; b.fireT = 0.2 + this.fr() * 0.8; }
      }
    };
    for (const b of this.bodies) push_(b);
    if (this.playerDyn && X !== pb) push_(pb);
    let n = 0;
    for (const c of w.traffic) { if (c.body || n >= 3 || Math.hypot(c.s - X.s, c.d - X.d) > 7) continue; const b = this.bodyOf(c); b.age = 0.3; push_(b); n++; }
    for (const c of w.cross) { if (c.body || n >= 3 || Math.hypot(c.s - X.s, c.d - X.d) > 7) continue; const b = this.bodyOfCross(c); b.age = 0.3; push_(b); n++; }
    n = 0;
    for (const k of this.parked()) { if (n >= 2 || Math.hypot(k.s - X.s, k.d - X.d) > 6 || this.parkedGone.has(Math.round((k.s - 3.3) / 6.6))) continue; push_(this.bodyOfParked(k)); n++; }
    const cs = w.smash;
    if (!cs) return;
    if (w.pedestriansNear && cs.tipOver) {
      const L = w.pedestriansNear(cs.time || 0, this._pp || (this._pp = []));
      for (let i = L.length - 1; i >= 0; i--) {
        const e = L[i], ds = e.sn - X.s, dd = e.d - X.d, l = Math.hypot(ds, dd);
        if (l > 11) continue;
        const v = 4 + 9 * (1 - l / 11);
        cs.tipOver(e, ds / (l || 1) * v, dd / (l || 1) * v, this.fr() - 0.5, false);
      }
    }
    if (cs.itemList && cs.smashIt) for (const o of cs.itemList) {
      if (o.departed || o.T.wallH || o.T.snagged || o.T.m > 500) continue;
      const ds = o.cs - X.s, dd = o.cd - X.d, l0 = Math.hypot(ds, dd), l = Math.max(0, l0 - Math.max(o.hs, o.hd)), v = 16 * (1 - l / 8.5);
      if (l > 8.5 || v < Math.max(o.T.vMin, 3) + 2) continue;
      cs.smashIt(o, ds / (l0 || 1) * v, dd / (l0 || 1) * v, X.s, X.d);
    }
  }

  // Drawing all particles and glows, in five groups: opaque (glass, flakes, drops), glows cast on the scenery, ground shockwaves,
  // smoke and flames (sorted from farthest to nearest, bounded overlap), sparks and flashes.
  drawFx(setCommon, ox, oz) {
    const gl = this.gl, P = this.P, B = this.fxBuf, cam = this.camRef, nL = this.lum.length + this.nLumFeu + (this.policeLights ? this.policeLights.length : 0);
    if (!P.n && !nL) { this.drawGpShards(setCommon, ox, oz); this.drawGp(setCommon, ox, oz); return; }
    const idx = this._idx || (this._idx = new Uint16Array(MAXP)), key = this._key || (this._key = new Float32Array(MAXP)), cnt = this._cnt || (this._cnt = [0, 0, 0, 0, 0]);
    cnt[0] = cnt[1] = cnt[2] = cnt[3] = cnt[4] = 0;
    const cpx = cam ? cam.pos[0] + ox : 0, cpy = cam ? cam.pos[1] : 0, cpz = cam ? cam.pos[2] + oz : 0, fx = cam ? cam.f[0] : 0, fy = cam ? cam.f[1] : 0, fz = cam ? cam.f[2] : 1;
    const tanA = cam ? 4 * cam.tanX * cam.tanY : 1;
    // >>> CAMERAS during a crash shot the smoke is lighter, and fades from further in front of the lens: you see the metal through it
    // (when driving, the camera follows at 6.5 m: the exhaust smoke, just behind the bumper, must stay full)
    let smokeA = this.cam.on ? 0.66 : 1, smoke0 = this.cam.on ? 2.0 : 0.9, smoke1 = this.cam.on ? 7.5 : 3.4;
    // <<< CAMERAS
    // (in a tight shot, smoke at the subject's height or behind it stays full: only what passes in front of the lens fades)
    let sx = 0, sy = 0, sz = 0, suj = false;                  // the shot's subject, world frame
    if (this.cam.on) {
      const C = this.cam, ds = Math.hypot(C.ps - C.fs, C.pd - C.fd, C.py - C.fy), w = this.toWorld(C.fs, C.fd, this._w);
      if (ds > 1 && ds < 9.4) { smoke1 = Math.max(2.4, ds * 0.8); smoke0 = Math.min(2.0, smoke1 * 0.45); }
      sx = w.x; sy = C.fy; sz = w.z; suj = true;
    }
    const vis = this._vis || (this._vis = new Float32Array(MAXP));
    let nS = 0, couv = 0, coverageBlack = 0, lightning = false;
    for (let i = 0; i < P.n; i++) {
      const k = P.kind[i], g = GRP[k];
      if (k === 6) lightning = true;
      if (g !== 3) { cnt[g]++; continue; }
      const dx = P.x[i] - cpx, dy = P.y[i] - cpy, dz = P.z[i] - cpz, depthAlong = dx * fx + dy * fy + dz * fz, r = P.size[i];
      if (depthAlong < -r) continue;                                   // behind the camera
      if (k === 3) {
        // the space the puff takes in the picture; too close to the lens it is invisible, we don't draw it
        const dist = Math.hypot(dx, dy, dz), v = (dist - smoke0) / (smoke1 - smoke0);
        if (v < 0.04) continue;
        const c = Math.min(1, 2.4 * r * r / (Math.max(depthAlong, 0.5) * Math.max(depthAlong, 0.5) * tanA));
        if (P.typ[i] >= 3) coverageBlack += c; else couv += c;      // (exhaust soot goes with the black smoke)
        // what we keep first when there is too much: the shot subject's smoke, then the sharpest puffs (far from the lens),
        // then at random by their seed
        vis[i] = 0.25 * Math.min(1, v) + 0.40 * P.seed[i] + (suj ? 0.35 * clamp(1.5 - Math.hypot(P.x[i] - sx, P.y[i] - sy, P.z[i] - sz) / 6, 0, 1) : 0.2) + (P.heat[i] > 0.12 ? 0.6 : 0);
      }
      key[i] = depthAlong; idx[nS++] = i;
    }
    if (nS > 1 && cam) idx.subarray(0, nS).sort((a, b) => key[b] - key[a]);
    // too much smoke in the picture: each puff has its threshold, the first to fade are always the same (no flickering)
    // (black smoke and fireballs come first; dust, rubber and steam share what is left)
    const keepBlack = coverageBlack > COUV_MAX ? COUV_MAX / coverageBlack : 1, rest_of = Math.max(COUV_MAX - coverageBlack, COUV_MAX * 0.25), keep = couv > rest_of ? rest_of / couv : 1;
    this.couv = couv + coverageBlack;
    const stk = 0.030 * (0.22 + 0.78 * this.ts);                  // filmed in slow motion, sparks streak less: short strokes with a bright head
    const pose = (o, i, kq) => {
      const k = P.kind[i], lf = P.life[i] / P.max[i];
      B[o] = P.x[i] - ox; B[o + 1] = P.y[i]; B[o + 2] = P.z[i] - oz; B[o + 3] = P.size[i];
      B[o + 4] = P.r[i]; B[o + 5] = P.g[i]; B[o + 6] = P.b[i];
      // (exhaust soot fades earlier when approaching the lens: a plume around the car, not a veil over the picture)
      const kS = k === 3 && P.typ[i] === 4 && !this.cam.on ? clamp((Math.hypot(P.x[i] - cpx, P.y[i] - cpy, P.z[i] - cpz) - 1.3) / 1.7, 0, 1) : 1;
      B[o + 7] = k === 3 ? P.a[i] * kS * Math.min(1, lf * 2.2) * (P.ech[i] ? 1 : Math.min(1, (1 - lf) * (P.typ[i] === 3 && P.heat[i] < 0.5 ? 4.5 : 9) + 0.15)) * kq : k === 0 ? Math.min(1, lf * 3) : k === 6 ? P.a[i] * lf : k === 7 ? P.a[i] * lf * lf * Math.min(1, (1 - lf) * 8) : P.a[i];
      if (k === 0 || k === 5) { const f = k === 0 ? (P.typ[i] === 3 ? 0.012 : stk) : 0.010; B[o + 8] = P.vx[i] * f; B[o + 9] = P.vy[i] * f; B[o + 10] = P.vz[i] * f; }
      else if (k === 4) { const h = 0.70 + 0.55 * (1 - lf); B[o + 8] = P.r[i] * h; B[o + 9] = P.g[i] * h; B[o + 10] = P.b[i] * h; }
      else { B[o + 8] = P.rot[i]; B[o + 9] = P.hits[i] > 200 ? Math.min(1, P.life[i]) : 1; B[o + 10] = 0; }
      B[o + 11] = k;
      B[o + 12] = P.seed[i]; B[o + 13] = 1 - lf; B[o + 14] = P.typ[i];
      B[o + 15] = k === 3 || k === 4 ? P.heat[i] : P.hits[i] > 200 ? 1 : 0;
    };
    const group = (g) => { let n = 0; for (let i = 0; i < P.n; i++) if (GRP[P.kind[i]] === g) pose(n++ * PSTR, i, 1); return n; };
    const sendBuf = (n) => { gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * PSTR), gl.DYNAMIC_DRAW); gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n); };
    setCommon(this.pFx);
    gl.bindVertexArray(this.fxVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.fxVao.ib);
    this.pFx.set('uFum', smokeA, smoke0, smoke1);
    this.pFx.set('uSoft', 1, 1, 0);
    if (cnt[0]) { const n = group(0); gl.disable(gl.BLEND); gl.depthMask(true); sendBuf(n); }
    this.drawGpShards(setCommon, ox, oz);
    gl.bindVertexArray(this.fxVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.fxVao.ib); this.pFx.use();
    // the scene's depth: smoke blends into it, glows find what they light
    let soft = null;
    if (nS || nL || lightning) {
      soft = this.depthCopy();
      if (soft) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, soft.tex); this.pFx.set('uDepth', 7); this.pFx.set('uSoft', 1 / soft.w, 1 / soft.h, 1); }
    }
    gl.enable(gl.BLEND); gl.depthMask(false);
    if (nL && soft && cam) {
      // the glows, four at most, in a single full-screen pass clipped to the rectangle they cover in the picture
      // (no depth test: the copied depth says where the scene is)
      const U = this._lu || (this._lu = new Float32Array(16)), C = this._lc || (this._lc = new Float32Array(16));
      C.fill(0);
      let n = 0, x0 = 1, y0 = 1, x1 = -1, y1 = -1;
      const addLight = (x, y, z, r, cr, cg, cb) => {
        if (n >= 4) return;
        const dx = x - cpx, dy = y - cpy, dz = z - cpz, depthAlong = dx * fx + dy * fy + dz * fz;
        if (depthAlong < -r) return;
        const o = n++ * 4;
        U[o] = x - ox; U[o + 1] = y; U[o + 2] = z - oz; U[o + 3] = r; C[o] = cr; C[o + 1] = cg; C[o + 2] = cb; C[o + 3] = 1;
        if (depthAlong - r < 0.5) { x0 = y0 = -1; x1 = y1 = 1; return; }                // the camera is inside the lit sphere: the whole screen
        const px = (dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2]) / (depthAlong * cam.tanX), py = (dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2]) / (depthAlong * cam.tanY);
        const k = r / (depthAlong - r) * 1.05, rx = k / cam.tanX, ry = k / cam.tanY;
        x0 = Math.min(x0, px - rx); x1 = Math.max(x1, px + rx); y0 = Math.min(y0, py - ry); y1 = Math.max(y1, py + ry);
      };
      for (let i = this.lum.length - 1; i >= 0; i--) { const L = this.lum[i], q = 1 - L.t / L.dur, k = q * q; addLight(L.x, L.y, L.z, L.r, L.cr * k, L.cg * k, L.cb * k); }
      for (let i = 0; i < this.nLumFeu; i++) { const L = this.fireLights[i]; addLight(L.x, L.y, L.z, L.r, L.cr, L.cg, L.cb); }
      for (const L of this.policeLights || []) addLight(L.x, L.y, L.z, L.r, L.cr, L.cg, L.cb);      // POLICE: flashes of the light bar
      x0 = Math.max(x0, -1); y0 = Math.max(y0, -1); x1 = Math.min(x1, 1); y1 = Math.min(y1, 1);
      if (n && x1 > x0 && y1 > y0) {
        const sx = Math.floor((x0 * 0.5 + 0.5) * soft.w), sy = Math.floor((y0 * 0.5 + 0.5) * soft.h);
        this.pFx.set('uLum', U); this.pFx.set('uLumC', C);
        B.fill(0, 0, PSTR); B[11] = 8;
        gl.enable(gl.SCISSOR_TEST); gl.scissor(sx, sy, Math.ceil((x1 * 0.5 + 0.5) * soft.w) - sx, Math.ceil((y1 * 0.5 + 0.5) * soft.h) - sy);
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE, gl.ZERO, gl.ONE); gl.disable(gl.DEPTH_TEST);
        sendBuf(1);
        // >>> WET the same lights mirrored in the wet ground, added: their streak runs from below them down to the bottom of the picture
        if (this.wetness > 0.05) {
          const mx = (x1 - x0) * 0.25, ax0 = Math.max(-1, x0 - mx), ax1 = Math.min(1, x1 + mx);
          const rx0 = Math.floor((ax0 * 0.5 + 0.5) * soft.w), ry1 = Math.ceil((y1 * 0.5 + 0.5) * soft.h);
          gl.scissor(rx0, 0, Math.ceil((ax1 * 0.5 + 0.5) * soft.w) - rx0, ry1);
          B[11] = 9;
          gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
          sendBuf(1);
        }
        // <<< WET
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
      }
    }
    if (cnt[2]) {
      const n = group(2);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      sendBuf(n);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (nS) {
      let n = 0;
      for (let q = 0; q < nS; q++) {
        const i = idx[q], gq = P.typ[i] >= 3 ? keepBlack : keep, kq = P.kind[i] === 3 && gq < 1 ? clamp((gq - 1 + vis[i]) / 0.12 + 0.5, 0, 1) : 1;
        if (kq > 0) pose(n++ * PSTR, i, kq);
      }
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      if (n) sendBuf(n);
    }
    if (cnt[4]) { const n = group(4); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); sendBuf(n); }
    this.drawGp(setCommon, ox, oz);
    if (soft) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); }
  }
  // <<< EFFECTS

  // ---------- per frame ----------
  frame(dtReal, dt, cam) {
    const w = this.world, p = w.p, pb = this.pb;
    if (this.gp) { this.gp.pending += dt; this.gp.wx = this.wX; this.gp.wz = this.wZ; }      // GPU PARTICLES: they live on the crash's clock (slow motion included)
    this.camRef = cam;
    if (this.sound) this.sound.slow = this.ts;
    // crash camera: it holds until control is taken back; return by a hard cut
    const C = this.cam;
    if (C.on && !this.playerDyn && this.slowHold <= 0 && this.ts > 0.6) C.stop();
    if (C.on && !this.on) C.stop();
    C.update(dtReal);
    // >>> CAMERAS
    if (this.on && !this.fadePhase) this.watch();
    // <<< CAMERAS
    if (this.shakeReq > 0) {
      if (C.on) C.kick(this.shakeReq * 0.09); else if (cam) cam.shake = Math.max(cam.shake, this.shakeReq);
      this.shakeReq = 0;
    }
    if (C.on) {
      // measured safeguard: the camera must never be inside a car body
      const cs = C.cars(C.ps);
      for (const b of cs) {
        if (C.py > 2.2 + (b.y - HC)) continue;
        const lx = (C.ps - b.cs) * Math.cos(b.yaw) + (C.pd - b.cd) * Math.sin(b.yaw), ly = -(C.ps - b.cs) * Math.sin(b.yaw) + (C.pd - b.cd) * Math.cos(b.yaw);
        if (Math.abs(lx) < b.eL + 0.3 && Math.abs(ly) < b.eW + 0.3) this.stats.camInsideCar++;
      }
    }
    // the player has just been moved far away (new game): shards, smoke and marks left back there are no longer needed
    if (Math.abs(p.s - (this.sVu === undefined ? p.s : this.sVu)) > 400) { this.P.n = 0; this.nSmoke = 0; this.nSk = 0; this.skHead = 0; if (this.gp) this.gp.clear(); }
    this.sVu = p.s;
    this.stepParticles(dt);
    this.stepDebris(dt);
    if (this.on) this.hitPieces(dtReal);
    // smoke from hit engines, steam from the burst radiator
    let steam = 0;
    const smoking = (b) => {
      const dm = b.dm;
      if (b.smoke <= 0 && dm.steam <= 0) return;
      if (Math.abs(b.s - pb.s) > 80) { b.smoke -= dt; dm.steam -= dt; return; }
      const R = b.R, lz = 1.75 - dm.front * 0.8;
      const a = this.toWorld(b.s + R[8] * lz, b.d + R[2] * lz, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
      const y = Math.max(0.25, b.y + R[5] * lz + R[4] * 0.3);
      if (b.smoke > 0) {
        b.smoke -= dt; b.eSm += dt * 14;
        if (b.eSm >= 1) {
          b.eSm -= 1;
          // >>> EFFECTS hit engine: a grey, greasy smoke that rolls as it rises (the flames, if any, do their own: see brule())
          const g = 0.07 + this.fr() * 0.07;
          if (!(b.feu > 0.15)) this.puff(3, 2, a.x + (this.fr() - 0.5) * 0.5, y, a.z + (this.fr() - 0.5) * 0.5, v.vx * 0.5 + (this.fr() - 0.5) * 0.6, 1.0 + this.fr(), v.vz * 0.5 + (this.fr() - 0.5) * 0.6,
            1.9 + this.fr() * 1.5, 0.24 + this.fr() * 0.16, g * 1.1, g, g * 0.95, 0.50, 0.55 + this.fr() * 0.35);
          // <<< EFFECTS
        }
      }
      if (dm.steam > 0) {
        dm.steam -= dt; b.eSt += dt * (this.cam.on ? 15 : 26) * Math.min(1, dm.steam / 3);      // CAMERAS: thinner steam during a crash shot
        // >>> EFFECTS more steam once the engine is on fire
        if (b.feu > 0.3) { dm.steam = 0; b.eSt = 0; }
        // <<< EFFECTS
        steam = Math.max(steam, Math.min(1, dm.steam / 3));
        while (b.eSt >= 1) {
          b.eSt -= 1;
          // >>> EFFECTS burst radiator: jets of white steam, under pressure, that stream and fray
          const g = 0.88 + this.fr() * 0.10, an = this.fr() * 6.283, jet = this.fr() < 0.3 ? 2.4 : 1;
          this.puff(1, 1, a.x + (this.fr() - 0.5) * 0.7, y, a.z + (this.fr() - 0.5) * 0.7, v.vx * 0.6 + Math.cos(an) * 0.9 * jet, (1.6 + this.fr() * 1.6) * jet, v.vz * 0.6 + Math.sin(an) * 0.9 * jet,
            0.7 + this.fr() * 0.7, 0.10 + this.fr() * 0.10, g, g, g * 1.02, 0.34, 1.5 + this.fr() * 0.8);
          // <<< EFFECTS
        }
      }
    };
    for (const b of this.bodies) smoking(b);
    smoking(pb);
    this.steamLvl = steam;
    this.echappement(dtReal); this.crackle(dtReal);      // EXHAUST
    this.echTrafic(dtReal);      // TRAFFIC: nearby cars smoke a little, especially when pulling away
    this.wheelspin(dtReal);      // LAUNCH: floored from a stop, the rear wheels spin
    this.rainEffects(dtReal);      // WEATHER: water spray from the tyres, rain splashes
    this.rubber(dtReal);      // EXHAUST
    // >>> EFFECTS fires, fuses, explosions, glows
    this.trafficLights(dt);
    // <<< EFFECTS
    this.sounds(dtReal);
    // measurement: nothing must be drawn under the road
    if (this.on) { for (const b of this.bodies) if (!b.sleep && lowest(b, w) < -0.30) this.stats.underground++; if (this.playerDyn && lowest(pb, w) < -0.30) this.stats.underground++; }
    // fade for putting the car back on the road
    if (this.fadePhase === 1) { this.fade = Math.min(1, this.fade + dtReal / 0.30); if (this.fade >= 1) { this.replace(); this.fadePhase = 2; } }
    else if (this.fadePhase === 2) { this.fade = Math.max(0, this.fade - dtReal / 0.45); if (this.fade <= 0) this.fadePhase = 0; }
    // stuck against a wreck with no momentum: the same gentle reset
    if (this.on && !this.playerDyn && !this.fadePhase) {
      this.stuck = (this.tReal - this.softT < 0.4 && p.v < 2.5) ? (this.stuck || 0) + dtReal : Math.max(0, (this.stuck || 0) - dtReal * 0.5);
      if (this.stuck > 1.5) { this.stuck = 0; this.fadePhase = 1; }
    }
    if (!this.on || !this.playerDyn || this.fadePhase) return;
    // END OF ROUND: our car has exploded. We watch the fireball (≈3 real seconds, slow motion included), then a fade: the round is over
    if (this.pb.exploded && this.tPlayerBoom !== undefined && this.tReal - this.tPlayerBoom > 3.2) { this.fadePhase = 1; this.stopT = 0; this.tPlayerBoom = undefined; return; }
    // back to the controls: as soon as the car drives straight; back on the road if it is on its roof or stopped too long
    const cy = Math.cos(pb.yaw), sy = Math.sin(pb.yaw), vf = pb.vs * cy + pb.vd * sy, vl = -pb.vs * sy + pb.vd * cy;
    const wm = Math.hypot(pb.w[0], pb.w[1], pb.w[2]);
    const wheelSet = pb.wOn[0] + pb.wOn[1] + pb.wOn[2] + pb.wOn[3] >= 3;
    const dm = pb.dm, hs = this.hs = dm.front > 0.40 || dm.rear > 0.30 || dm.roof > 0.08 || Math.max(dm.wheels[0], dm.wheels[1], dm.wheels[2], dm.wheels[3]) > 0.55 || dm.parts.wheels[0] + dm.parts.wheels[1] + dm.parts.wheels[2] + dm.parts.wheels[3] > 0 || (Math.abs(pb.d) > 7.3 && !this.on)
      || pb.exploded || pb.feu > 0.05;      // END OF ROUND: a car on fire or one that blew up never drives off again; RESUME: off the road in crash mode, if
    // RESUME: control comes back as soon as the car is on its wheels and calm, whatever its heading (driving can turn, do a U-turn)
    const resumeIt = (v, lat = 0) => {
      this.playerDyn = false; this.straighten = false; pb.free = false; this.stats.restarts++;
      p.s = pb.s; p.d = this.on ? pb.d : clamp(pb.d, -6.5, 6.5); p.yaw = wrapAround(pb.yaw); p.rLacet = 0;
      // the car is still sliding at an angle: driving picks up the slide where it is (angle between heading and trajectory)
      p.drift2 = clamp(-Math.atan2(lat, Math.max(0.5, v)), -1.2, 1.2);
      p.v = Math.max(0, Math.hypot(v, lat)); p.brake = 0; p.steer = 0;      // (the speed was no longer carried over: the line had ended up inside a comment)
    };
    // a car too damaged (crushed engine, bent wheel, flattened roof) doesn't drive off: it stops, then we are put back on the road
    const straight = !hs && pb.upY > 0.985 && wm < 1.1 && wheelSet && !pb.air && Math.abs(vl) < 7 && vf > -0.5;
    this.calm = straight ? this.calm + dt : 0;
    if (straight && this.calm > 0.2 && this.tDyn > 0.45 && this.slowHold <= 0) { resumeIt(vf, vl); return; }
    const stopped = pb.sleep || (Math.hypot(pb.vs, pb.vd) < 0.8 && wm < 0.4 && !pb.air);
    // stopped on its wheels but crooked: the driver straightens up on the spot and drives off, without a fade
    const upright = pb.upY > 0.97 && wheelSet;
    if (!upright) this.straighten = false;
    // RESUME: stopped on its wheels, able to drive: control comes back right away, standing still, facing the way it is (no more automatic straightening)
    else if (stopped && !hs && this.slowHold <= 0 && pb.upY > 0.95) { resumeIt(0); return; }
    if (this.straighten) {
      pb.sleep = false; pb.still = 0; this.stopT = 0; pb.free = true;
      const ay = Math.abs(pb.yaw), v0 = Math.hypot(pb.vs, pb.vd);
      const yaw = pb.yaw - Math.sign(pb.yaw) * Math.min(ay, 1.7 * dtReal);
      const v = ay < 1.0 ? Math.min(4, v0 + 6 * dtReal) : v0 * 0.9;
      pb.y = HC; pb.vy = 0; setUpright(pb, yaw);
      pb.vs = v * Math.cos(yaw); pb.vd = v * Math.sin(yaw);
      if (this.tDyn > 9) { this.straighten = false; this.fadePhase = 1; }
      return;
    }
    this.stopT = stopped ? (this.stopT || 0) + dtReal : 0;
    // everything has stopped: before the fade, a fixed close-up on the metal, where the cars are wedged together
    // >>> PILE-UP the crash isn't over while the chain reaction continues around the player's wreck; once our car
    // has been stopped for four seconds, only a certain and very close impact still extends it
    const lively = this.liveChain(stopped && this.stopT > 4.0);
    // <<< PILE-UP
    // >>> CAMERAS our car has stopped but things are still hitting elsewhere: the camera goes there; the final close-up waits until everything is calm
    if (this.cam.gel) this.bigT = (this.bigT || 0) + dtReal;
    if (stopped && lively && this.stopT > 0.5 && this.cam.on && !this.cam.indicator && !this.cam.follows && this.cam.since > 1.5 && this.nCuts < 12 && this.cam.elsewhere()) this.nCuts++;
    if (this.bigSeen && !this.cam.gel && this.bigT < 1.2 && this.cam.since > 1.2 && (this.nBig || 0) < 2) this.bigSeen = false;      // close-up interrupted at once: it will come back, once
    if (stopped && this.stopT > 0.35 && !this.bigSeen && this.cam.on && this.slowHold <= 0 && !lively && !this.cam.gel && !this.cam.follows && !(this.cam.indicator && this.cam.since < 1.2)) {
      this.bigT = 0; this.nBig = (this.nBig || 0) + 1;
    // <<< CAMERAS
      this.bigSeen = true;
      let O = null, best = 4.6;
      for (const b of this.bodies) { const g = Math.hypot(b.s - pb.s, b.d - pb.d); if (g < best && Math.abs(b.y - pb.y) < 1.2) { best = g; O = b; } }
      const R = pb.R, lz = pb.dm.front >= pb.dm.rear ? 1.5 : -1.6;
      const fs = O ? (pb.s + O.s) * 0.5 : pb.s + R[8] * lz, fd = O ? (pb.d + O.d) * 0.5 : pb.d + R[2] * lz;
      if (Math.abs(fd) < 7 && this.cam.gros(fs, fd, pb.y - HC + 0.7)) this.stats.cutCount++;
      else if (Math.abs(fd) >= 7 && Math.abs(fd) < 16 && this.cam.travelling(fs, fd, pb.y - HC + 0.7)) this.stats.cutCount++;      // CAMERAS: wreck off the road, tracking shot from the edge of the road
      else { this.bigT = 9; if (this.cam.since > 1.5 && !this.cam.indicator && this.cam.relance()) this.nCuts++; }      // CAMERAS: no close-up possible here, at least change angle to finish
    }
    if (!stopped) this.bigSeen = this.bigSeen && this.stopT > 0;
    // >>> PILE-UP while the chain continues, no fade (vive, computed above); and the final close-up has time to roll
    const bigDone = !this.cam.on || (this.bigSeen && (this.bigT > 2.5 || (!this.cam.gel && this.bigT >= 1.2))) || (this.stopT > 7 && !this.cam.gel);
    if ((stopped && this.stopT > (hs ? 2.7 : 1.3) && this.slowHold <= 0 && !lively && bigDone) || this.tDyn > (lively ? 13 : 11)) { this.fadePhase = 1; this.stopT = 0; }
    // <<< PILE-UP
  }

  // >>> PILE-UP
  // Does the chain reaction continue near the player? A recent serious impact, a wreck still sliding fast,
  // or a car arriving on the pile without being able to stop.
  // strict: we only count what is certain and very close (a car that will hit within the second, even braking hard).
  liveChain(strict) {
    if (this.tReal - (this.tImpact === undefined ? -9 : this.tImpact) < (strict ? 0.9 : 1.4)) return true;
    const pb = this.pb;
    if (!strict) for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 60 && Math.hypot(b.vs, b.vd) > 5) return true;
    for (const c of this.world.traffic) {
      if (c.body || c.cur < 7 || !(c.ttc < (strict ? 1.1 : 2.2)) || this.tSim - c.obsT > 0.1 || Math.abs(c.s - pb.s) > 90) continue;
      if (!strict) return true;
      const hz = c.obs && (c.obs.body || c.obs), closed = c.cur - (hz && hz.q ? hz.vs * c.dir : 0);
      if (closed > 5 && closed * closed - 17 * c.ttc * closed > 16) return true;
    }
    return false;
  }
  // <<< PILE-UP

  // >>> CAMERAS
  // The camera anticipates impacts. A car arrives on the pile and won't be able to stop: we cut to it a moment before it
  // hits, and slow motion ramps in just before the impact. Same ramp for the player's very first impact, still at the wheel.
  watch() {
    const C = this.cam, pb = this.pb, w = this.world, p = w.p;
    if (!this.playerDyn) {
      if (p.v < 18 || this.slowHold > 0.1) return;
      // the player is about to hit the back or front of a car in their lane: time starts slowing a few frames before
      for (const c of w.traffic) {
        const g = c.s - p.s, closed = p.v - c.cur * c.dir;
        if (g < 4.9 || g > 16 || Math.abs(c.d - p.d) > 1.25 || closed < 9 || (g - 4.9) / closed > 0.13) continue;
        this.slowHold = 0.2; this.slowTarget = 0.42;
        return;
      }
      return;
    }
    if (!C.on) return;
    let X = null, tb = 1e9, sv = 0;
    for (const c of w.traffic) {
      if (c.body || !(c.ttc < 0.8) || this.tSim - c.obsT > 0.05 || !c.obs || Math.abs(c.s - pb.s) > 75) continue;
      const hz = c.obs.body || c.obs;
      if (!hz.q) continue;                                   // what is in front of them must be a wreck, or our car
      const closed = c.cur - hz.vs * c.dir;
      // it won't stop: even braking hard it arrives at more than 25 km/h
      if (closed < 9 || closed * closed - 18 * c.ttc * closed < 49) continue;
      if (c.ttc < tb) { tb = c.ttc; X = c; sv = closed; }
    }
    if (!X) return;
    const hz = X.obs.body || X.obs, T = C.indicator, real = tb / Math.max(this.ts, 0.15);
    // slow motion entry ramp: a fifth of a second before the impact, if that impact is the one the camera is watching
    const looks = T ? (T.A === X || T.B === X || (T.A.body || T.A) === hz || (T.B.body || T.B) === hz) : (hz === pb || Math.hypot(hz.s - pb.s, hz.d - pb.d) < 9);
    if (looks && real < 0.22 && this.slowHold < 0.3 && this.slowRun < 6.5) { this.slowHold = 0.3; this.slowTarget = 0.36; }
    // early cut: between half a second and a second before the impact
    if (real < 0.4 || real > 1.0 || C.since < 1.4 || this.nCuts >= 12 || this.tReal - (this.tBefore || -9) < 2.0) return;
    if ((T && T.avant && !T.choc) || (C.follows && C.follows.on && C.follows.t < 0.7) || Math.abs(hz.d) > 8) return;
    if (C.overtake(X, hz, tb)) { this.nCuts++; this.stats.cutCount++; this.stats.anticipated = (this.stats.anticipated || 0) + 1; this.tBefore = this.tReal; }
  }
  // <<< CAMERAS

  // Puts the player's car back on its wheels, in a free lane.
  replace() {
    const w = this.world, p = w.p, pb = this.pb;
    let s = Number.isFinite(pb.s) ? pb.s : p.s, d = 1.95;
    if (!Number.isFinite(s)) s = Number.isFinite(p.s) ? p.s : 40;
    // TWO WAYS: we drive off in the direction we were driving (towards the start of the boulevard: city side, heading reversed)
    const towards = (w.viewDir || 1) < 0 ? -1 : 1, lanes = towards > 0 ? [5.45, 1.95] : [-1.95, -3.8];
    d = lanes[1];
    let ok = false;
    for (let t = 0; t < 14 && !ok; t++) {
      for (const dd of [Math.abs(pb.d - lanes[0]) < Math.abs(pb.d - lanes[1]) ? lanes[0] : lanes[1], lanes[1], lanes[0]]) {
        if (this.laneFree2(s, dd, 9) && this.laneFree2(s + 17 * towards, dd, 9)) { d = dd; ok = true; break; }
      }
      if (!ok) s += 10 * towards;
    }
    this.playerDyn = false; this.stats.resets++;
    p.s = s; p.d = d; p.yaw = towards > 0 ? 0 : Math.PI; p.drift2 = 0; p.rLacet = 0; p.v = 9; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0; p.acc = 0;
    Object.assign(pb, { s, d, y: HC, vs: 9 * towards, vd: 0, vy: 0, sleep: false, still: 0, air: false, wasAir: false, vyMin: 0, smoke: 0, crF: 0, crR: 0, dig: 0, free: false, flipped: false, dm: mkDamage() });
    setUpright(pb, p.yaw);
    pb.wPrev.fill(NaN); pb.lkX = NaN; pb.wOff.fill(0); pb.outOf = false;
    // >>> EFFECTS
    this.isOff(pb);
    // <<< EFFECTS
    this.tDyn = 0; this.calm = 0; this.stopT = 0; this.straighten = false; this.hs = false; this.bigSeen = false;
    this.nBig = 0;      // CAMERAS
    pb.frozen = false; pb.nDes = 0;      // PILE-UP
    this.cam.stop();
    // the crash smoke clears fast so the car drives off in clear air
    { const P = this.P; for (let i = 0; i < P.n; i++) if (P.kind[i] === 3) { const k = Math.min(1, 0.55 / Math.max(P.life[i], 1e-3)); P.life[i] *= k; P.max[i] *= k; } }
  }
  laneFree2(s, d, range) {
    for (const c of this.world.traffic) if (Math.abs(c.s - s) < range && Math.abs(c.d - d) < 2.2) return false;
    for (const b of this.bodies) if (Math.abs(b.s - s) < range && Math.abs(b.d - d) < 2.6) return false;
    return true;
  }

  // ---------- camera ----------
  camera(pos, f) { return this.cam.on ? this.cam.out() : null; }

  // ---------- list of cars to draw ----------
  collect(others) {
    if (!this.bodies.length) return;
    let map = null;
    for (const c of this.world.traffic) if (c.body) { if (!map) map = new Map(); map.set(c.s, c); }
    if (map) for (const e of others) { const c = map.get(e.s); if (c && c.d === e.d) e.body = c.body; }
    for (const b of this.bodies) if (b.parkK !== null) others.push({ s: b.s, d: b.d, dir: -1, wheel: b.wheel, v: 0, paint: b.paint, shape: b.shape, body: b });
  }
  decorate(entry, c, road) {
    const X = c.body;
    if (!X) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.body = X; entry.dynPos = true;
  }
  decorateHero(entry, road) {
    const X = this.pb;
    entry.body = X;
    // in a close shot, the player's car does without its own shadow cast on itself (fourteen evaluations per pixel)
    if (this.cam.on) entry.hero = 0.45;
    if (!this.playerDyn) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.brake = 1; entry.steer = clamp((X.steerA || 0) / 0.32, -1, 1); entry.dynPos = true; entry.wheel = X.wheel;      // (CONTROL: the front wheels turn)
  }
  // Full position and orientation of a wreck in the render frame (for any renderer, ray-traced or mesh).
  // out.pos: the car's origin (on the ground under the centre); out.rot: 3×3 matrix in columns (right, up, forward).
  pose(X, out) {
    const a = this.toWorld(X.s, X.d, this._b), w = this.world, R = X.R, M = out.rot;
    const ct = Math.cos(a.th), st = Math.sin(a.th);
    for (let i = 0; i < 3; i++) { const ax = R[i], ay = R[3 + i], az = R[6 + i]; M[i * 3] = ct * ax + st * az; M[i * 3 + 1] = ay; M[i * 3 + 2] = -st * ax + ct * az; }
    const lift = Math.max(0, -lowest(X, w));
    out.pos[0] = a.x - w.origin.x - M[3] * HC; out.pos[1] = X.y + lift - M[4] * HC; out.pos[2] = a.z - w.origin.z - M[5] * HC;
    return out;
  }
  // A car's damage, ready for a shader: see mkDamage() for the meaning of each field.
  damageOf(X) {
    const dm = X.dm, o = this._dmg || (this._dmg = { dents: new Float32Array(MAX_DENTS * 4), spread: new Float32Array(MAX_DENTS), crush: new Float32Array(4), crush2: new Float32Array(4), wheels: new Float32Array(4), flags: new Float32Array(4), flags2: new Float32Array(4) });
    for (let i = 0; i < MAX_DENTS; i++) {
      const d = dm.dents[i];
      o.dents[i * 4] = d ? d.x : 0; o.dents[i * 4 + 1] = d ? d.y : 0; o.dents[i * 4 + 2] = d ? d.z : 0; o.dents[i * 4 + 3] = d ? dentDepth(d.w) : 0;      // DENTS
      o.spread[i] = d ? 1 / dentRadius(d.r) : 1;
    }
    o.nDents = Math.ceil(Math.min(dm.dents.length, MAX_DENTS) / 4);      // groups of four the shaders must read
    for (let i = 0; i < 4; i++) o.wheels[i] = dm.wheels[i];
    if (!o.glass4) { o.glass4 = new Float32Array(4); o.openParts = new Float32Array(4); o.scr = new Float32Array(16); }
    for (let i = 0; i < 4; i++) o.glass4[i] = dm.win[i];
    o.openParts[0] = dm.porteOn[0] ? dm.porte[0] : 0; o.openParts[1] = dm.porteOn[1] ? dm.porte[1] : 0; o.openParts[2] = dm.hoodOn ? dm.capot : 0; o.openParts[3] = 0;
    for (let i = 0; i < 4; i++) {
      const r = dm.ray[i];
      o.scr[i * 4] = r ? r.s * r.y : 0; o.scr[i * 4 + 1] = r ? r.z0 : 0; o.scr[i * 4 + 2] = r ? r.z1 : 0; o.scr[i * 4 + 3] = r ? r.k : 0;
    }
    o.crush[0] = dm.front; o.crush[1] = dm.rear; o.crush[2] = dm.fBias; o.crush[3] = dm.rBias;
    o.crush2[0] = dm.roof; o.crush2[1] = dm.hood; o.crush2[2] = dm.trunk; o.crush2[3] = 0;
    o.flags[0] = dm.bumpR; o.flags[1] = dm.glass; o.flags[2] = dm.lamps; o.flags[3] = dm.bumpF;
    // hazard lights: a wreck that isn't the player's blinks once stopped or nearly
    const haz = X !== this.pb && X.kind !== 'garee' && X.age > 1.0 && X.upY > 0.3 ? (Math.floor(this.tSim * 2.6 + X.id * 0.37) % 2 ? 1 : 0.02) : 0;
    o.flags2[0] = haz; o.flags2[1] = dm.hangF; o.flags2[2] = dm.hangR; o.flags2[3] = 0;
    // >>> EFFECTS a car on fire or burnt out has no more hazard lights
    if (X.feu > 0.25 || X.exploded) o.flags2[0] = 0;
    // <<< EFFECTS
    const P = dm.parts;
    if (!o.parts) { o.parts = new Float32Array(4); o.parts2 = new Float32Array(4); o.wheelSet = new Float32Array(4); }
    o.parts[0] = P.hood; o.parts[1] = P.trunk; o.parts[2] = P.doors[0]; o.parts[3] = P.doors[1];
    o.parts2[0] = P.mirrors[0]; o.parts2[1] = P.mirrors[1]; o.parts2[2] = 0; o.parts2[3] = 0;
    for (let i = 0; i < 4; i++) o.wheelSet[i] = P.wheels[i];
    return o;
  }
  carUniforms(prog, c) {
    const X = c.body;
    if (X && c.dynPos) {
      const o = this.pose(X, this._pose || (this._pose = { pos: [0, 0, 0], rot: this._m9 }));
      prog.set('uCarRot', o.rot);
      prog.set('uCarPos', o.pos[0], o.pos[1], o.pos[2]);
    }
    // box of the ray-traced car: widened for an open door, raised for a lifted hood
    const dmB = X && X.dm, oL = dmB && dmB.porteOn[0] ? dmB.porte[0] : 0, oR = dmB && dmB.porteOn[1] ? dmB.porte[1] : 0, oC = dmB && dmB.hoodOn ? dmB.capot : 0;
    if (oL || oR || oC) {
      const hx = Math.max(1.09, 1.0 + 1.12 * Math.sin(Math.max(oL, oR))), top = Math.max(1.58, 0.94 + 1.17 * Math.sin(oC));
      prog.set('uBoxC', 0, (top - 0.02) * 0.5, 0); prog.set('uBoxH', hx, (top + 0.02) * 0.5, 2.50);
    } else { prog.set('uBoxC', 0, 0.78, 0); prog.set('uBoxH', 1.09, 0.80, 2.50); }
    if (!X || !(X.dm.any || (X !== this.pb && X.age > 1.0))) { prog.set('uDmgOn', 0); return; }
    const o = this.damageOf(X);
    prog.set('uDmgOn', 1);
    prog.set('uGlass', o.glass4); prog.set('uOpenParts', o.openParts); prog.set('uScr', o.scr);
    prog.set('uDents', o.dents); prog.set('uDentR', o.spread); prog.set('uDentN', o.nDents);
    prog.set('uCrush', o.crush[0], o.crush[1], o.crush[2], o.crush[3]);
    prog.set('uCrush2', o.crush2[0], o.crush2[1], o.crush2[2], o.crush2[3]);
    prog.set('uWheel', o.wheels[0], o.wheels[1], o.wheels[2], o.wheels[3]);
    prog.set('uCrashC', o.flags[0], o.flags[1], o.flags[2], o.flags[3]);
    prog.set('uCrashD', o.flags2[0], o.flags2[1], o.flags2[2], o.flags2[3]);
    prog.set('uParts', o.parts[0], o.parts[1], o.parts[2], o.parts[3]);
    prog.set('uParts2', o.parts2[0], o.parts2[1], o.parts2[2], o.parts2[3]);
    prog.set('uWheelOff', o.wheelSet[0], o.wheelSet[1], o.wheelSet[2], o.wheelSet[3]);
    // >>> EFFECTS burnt wreck: its paint blackens. The cars' shaders have no "soot" input: we go through their colours, set
    // by main.js just before this call (uPaint, uPaint2, uStripes).
    if (X.soot > 0.01 && c.paint) {
      const k = Math.min(1, X.soot), q = 1 - k, p1 = c.paint, p2 = c.paint2 || c.paint;
      prog.set('uPaint', p1[0] * q + 0.011 * k, p1[1] * q + 0.010 * k, p1[2] * q + 0.009 * k);
      prog.set('uPaint2', p2[0] * q + 0.011 * k, p2[1] * q + 0.010 * k, p2[2] * q + 0.009 * k);
      prog.set('uStripes', (c.stripes || 0) * q);
    }
    // <<< EFFECTS
  }

  // ---------- effects rendering ----------
  initGL() {
    const gl = this.gl;
    this.pFx = new Program(gl, FX_VS, FX_FS, 'crash effects');
    // GPU PARTICLES: the sparks, by the thousand, moved by the graphics card (?gpart=0: as before, to compare)
    this.gp = new URLSearchParams(location.search).get('gpart') === '0' ? null : GpuParticles.create(gl);
    this.pSk = new Program(gl, SKID_VS, SKID_FS, 'tyre marks');
    this.pDb = new Program(gl, DEB_VS, DEB_FS, 'loose parts');
    const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    const mk = (stride, n) => {
      const va = gl.createVertexArray();
      gl.bindVertexArray(va);
      const qb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let i = 0; i < n; i++) { gl.enableVertexAttribArray(1 + i); gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, stride * 4, i * 16); gl.vertexAttribDivisor(1 + i, 1); }
      gl.bindVertexArray(null);
      return { va, ib };
    };
    // >>> EFFECTS (four attributes per particle)
    this.fxVao = mk(PSTR, 4);
    // <<< EFFECTS
    this.skVao = mk(8, 2);
    // SHAPES: a subdivided cube (5 × 5 tiles per face): the shader folds it into a domed, crumpled hood, a door, a curling bumper,
    // a torn metal shard. Position and normal of the face (the real normal is recomputed after folding).
    const cube = (NQ) => {
      const cv = [];
      const F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      for (const n of F) {
        const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
        for (let ia = 0; ia < NQ; ia++) for (let ib = 0; ib < NQ; ib++) {
          const a0 = -1 + 2 * ia / NQ, a1 = -1 + 2 * (ia + 1) / NQ, b0 = -1 + 2 * ib / NQ, b1 = -1 + 2 * (ib + 1) / NQ;
          for (const [a, b] of [[a0, b0], [a1, b0], [a1, b1], [a0, b0], [a1, b1], [a0, b1]]) cv.push(n[0] + u[0] * a + v[0] * b, n[1] + u[1] * a + v[1] * b, n[2] + u[2] * a + v[2] * b, n[0], n[1], n[2]);
        }
      }
      const va = gl.createVertexArray();
      gl.bindVertexArray(va);
      const cb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cv), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      const ib = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
      for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, DSTR * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
      gl.bindVertexArray(null);
      return { va, ib, n: cv.length / 6 };
    };
    this.dbVao = cube(5);      // SHAPES: 900 vertices, folded into real parts by the shader
    this.dbVaoS = cube(1);     // LIGHT (Min, Lowest): a plain 36-vertex box, the shader still folds it a little
    // wheel: a real cylinder along x (24 sides), sidewalls and tread
    const wv = [], NS = 24;
    for (let i = 0; i < NS; i++) {
      const a0 = i / NS * 6.2831853, a1 = (i + 1) / NS * 6.2831853, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      wv.push(-1, c0, s0, 0, c0, s0, 1, c0, s0, 0, c0, s0, 1, c1, s1, 0, c1, s1, -1, c0, s0, 0, c0, s0, 1, c1, s1, 0, c1, s1, -1, c1, s1, 0, c1, s1);
      for (const sx of [1, -1]) wv.push(sx, 0, 0, sx, 0, 0, sx, c0, s0, sx, 0, 0, sx, c1, s1, sx, 0, 0);
    }
    this.whN = wv.length / 6;
    const va2 = gl.createVertexArray();
    gl.bindVertexArray(va2);
    const wb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, wb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wv), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    const ib2 = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ib2); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, DSTR * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
    gl.bindVertexArray(null);
    this.whVao = { va: va2, ib: ib2 };
    this.dcp = null; this.softOk = true;
  }
  // Copy of the scene's depth into a texture: smoke blends into it instead of cutting the car bodies sharply.
  depthCopy() {
    const gl = this.gl;
    if (!this.softOk) return null;
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING), vp = gl.getParameter(gl.VIEWPORT), w = vp[2], h = vp[3];
    let S = this.dcp;
    if (!S || S.w !== w || S.h !== h) {
      if (S) { gl.deleteTexture(S.tex); gl.deleteFramebuffer(S.fb); }
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const f2 = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f2);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      S = this.dcp = { tex, fb: f2, w, h };
      if (!ok) { this.softOk = false; return null; }
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, S.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    if (!this.softChecked) { this.softChecked = true; if (gl.getError() !== gl.NO_ERROR) { this.softOk = false; return null; } }
    return S;
  }
  draw(setCommon) {
    const gl = this.gl, P = this.P, D = this.D;
    const gpOn = this.gpOn();
    if (!P.n && !this.nSk && !D.n && !gpOn) return;
    const ox = this.world.origin.x, oz = this.world.origin.z;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
    if (this.nSk) {
      const S = this.sk, B = this.skBuf;
      for (let i = 0; i < this.nSk; i++) {
        const k = i * 8, o = i * 8;
        B[o] = S[k] - ox; B[o + 1] = S[k + 1] - oz; B[o + 2] = S[k + 2] - ox; B[o + 3] = S[k + 3] - oz; B[o + 4] = S[k + 4]; B[o + 5] = S[k + 5]; B[o + 6] = S[k + 7] + 0.016; B[o + 7] = S[k + 6];
      }
      gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      setCommon(this.pSk);
      gl.bindVertexArray(this.skVao.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.skVao.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, this.nSk * 8), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.nSk);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (D.n) {
      // two passes on the same buffer: the boxes, then the wheels (cylinders)
      const B = this.dbBuf;
      gl.disable(gl.BLEND); gl.depthMask(true);
      let pret = false;
      for (let pass = 0; pass < 2; pass++) {
        let n = 0;
        for (let i = 0; i < D.n; i++) {
          // >>> EFFECTS (a hubcap is drawn with the wheels' cylinder)
          if ((D.kind[i] === 1 || D.sub[i] === 2) !== (pass === 1) || (D.hero[i] && this.playerPiecesElsewhere)) continue;
          // <<< EFFECTS
          const o = n++ * DSTR, a = this.toWorld(D.s[i], D.d[i], this._b), c1 = Math.cos(a.th * 0.5), s1 = Math.sin(a.th * 0.5);
          const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
          B[o] = a.x - ox; B[o + 1] = D.y[i]; B[o + 2] = a.z - oz; B[o + 3] = D.h[i * 3];
          B[o + 4] = c1 * qx + s1 * qz; B[o + 5] = c1 * qy + s1 * qw; B[o + 6] = c1 * qz - s1 * qx; B[o + 7] = c1 * qw - s1 * qy;
          B[o + 8] = D.col[i * 4]; B[o + 9] = D.col[i * 4 + 1]; B[o + 10] = D.col[i * 4 + 2]; B[o + 11] = D.col[i * 4 + 3];
          B[o + 12] = D.h[i * 3 + 1]; B[o + 13] = D.h[i * 3 + 2]; B[o + 14] = D.kind[i]; B[o + 15] = 0;
          // >>> EFFECTS fine kind; a charred part glows while it burns
          // SHAPES: integer part = fine kind (for a bumper: front 0, rear 1), decimal part = shape seed
          B[o + 15] = (D.kind[i] === 5 ? D.idx[i] : D.sub[i]) + D.gr[i] * 0.98;
          if (D.col[i * 4 + 3] > 3.5) B[o + 8] = Math.min(1, D.feu[i] / 1.2);
          // <<< EFFECTS
        }
        if (!n) continue;
        if (!pret) { setCommon(this.pDb); pret = true; }
        const V = pass ? this.whVao : this.leger ? this.dbVaoS : this.dbVao;
        gl.bindVertexArray(V.va);
        gl.bindBuffer(gl.ARRAY_BUFFER, V.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * DSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, pass ? this.whN : V.n, n);
      }
    }
    // >>> EFFECTS all particles and glows (see drawFx())
    this.drawFx(setCommon, ox, oz);
    // <<< EFFECTS
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }

  // ---------- sound: everything is synthesised ----------
  audio() {
    const snd = this.sound, ctx = snd && snd.ctx;
    if (!ctx || ctx.state !== 'running' || !snd.master) return null;
    if (!this.nb) {
      this.nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = this.nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return ctx;
  }
  // Continuous sounds: scraping metal, squealing tyres, hissing steam. Their volume follows what is happening on screen.
  sounds(dt) {
    const k = Math.exp(-dt * 7);
    if (this.sound && this.sound.event) {                                           // SOUNDS: the recorded loops follow these levels
      this.sound.grind = this.scrapeLvl; this.sound.skid = this.skidLvl; this.sound.steam = this.steamLvl;
      // >>> EFFECTS the fire loop follows the nearest fire
      this.sound.fire = this.fireLvl;
      // <<< EFFECTS
      this.scrapeLvl *= k; this.skidLvl *= k;
      return;
    }
    const ctx = this.audio();
    if (ctx) {
      if (!this.loops) {
        const mk = (type, f, q, rate) => {
          const s = ctx.createBufferSource(); s.buffer = this.nb; s.loop = true; s.playbackRate.value = rate;
          const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
          const g = ctx.createGain(); g.gain.value = 0;
          s.connect(b); b.connect(g); g.connect(this.sound.master); s.start();
          return { s, b, g, f };
        };
        this.loops = { scrapeTrack: mk('bandpass', 1900, 1.6, 1.3), scrape2: mk('bandpass', 420, 2.2, 0.7), squeal: mk('bandpass', 1150, 9, 1.0), vapeur: mk('highpass', 4200, 0.7, 1.6) };
        // the squeal: a narrow noise, modulated to vibrate like juddering rubber
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 31; lg.gain.value = 140; lfo.connect(lg); lg.connect(this.loops.squeal.b.frequency); lfo.start();
      }
      const t = ctx.currentTime, L = this.loops, q = 0.5 + 0.5 * this.ts;
      L.scrapeTrack.g.gain.setTargetAtTime(0.16 * this.scrapeLvl, t, 0.04); L.scrape2.g.gain.setTargetAtTime(0.20 * this.scrapeLvl, t, 0.04);
      L.squeal.g.gain.setTargetAtTime(0.11 * this.skidLvl, t, 0.05); L.vapeur.g.gain.setTargetAtTime(0.035 * this.steamLvl, t, 0.2);
      L.scrapeTrack.b.frequency.setTargetAtTime(L.scrapeTrack.f * q, t, 0.05); L.scrape2.b.frequency.setTargetAtTime(L.scrape2.f * q, t, 0.05); L.squeal.b.frequency.setTargetAtTime(L.squeal.f * q, t, 0.05);
    }
    this.scrapeLvl *= k; this.skidLvl *= k;
  }
  // An impact, in layers: dull thud, metal crumpling in jolts, metal resonance, rain of glass. Stretched and low during slow motion.
  noise(kind, k) {
    if (this.sound && this.sound.event) { this.sound.event(kind, k); return; }      // SOUNDS: real sound effects
    const ctx = this.audio();
    if (!ctx) return;
    const snd = this.sound, t = ctx.currentTime;
    if (t - this.sndT < 0.05) return;
    this.sndT = t;
    const q = 0.55 + 0.45 * this.ts, st = 1 / q;
    const src = (rate) => { const s = ctx.createBufferSource(); s.buffer = this.nb; s.playbackRate.value = rate * q; s.loop = true; return s; };
    const env = (g0, t0, dur) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(g0, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur * st); g.connect(snd.master); return g; };
    const band = (type, f, qq) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f * q; b.Q.value = qq; return b; };
    // dull thud
    const s1 = src(0.5), lp = band('lowpass', 180, 0.7), g1 = env(1.5 * k, t, 0.9 + k * 0.7);
    s1.connect(lp); lp.connect(g1); s1.start(t); s1.stop(t + 3 * st);
    const sub = ctx.createOscillator(); sub.type = 'sine';
    sub.frequency.setValueAtTime(84 * q, t); sub.frequency.exponentialRampToValueAtTime(28 * q, t + 1.3 * st);
    const gs = env(0.75 * k, t, 1.5); sub.connect(gs); sub.start(t); sub.stop(t + 2.5 * st);
    // crumpled metal: a burst of short jolts, further and further apart
    const ng = Math.floor(4 + k * 10);
    let tg = t + 0.01;
    for (let i = 0; i < ng; i++) {
      const s = src(0.7 + Math.random() * 0.9), b = band('bandpass', 500 + Math.random() * 1900, 1.2 + Math.random() * 2), g = env((0.30 + Math.random() * 0.35) * k, tg, 0.05 + Math.random() * 0.09);
      s.connect(b); b.connect(g); s.start(tg); s.stop(tg + 0.4 * st);
      tg += (0.012 + Math.random() * 0.05 * (1 + i * 0.35)) * st;
    }
    // metallic resonance
    for (const f of [96, 173, 311, 540]) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * q * (0.95 + Math.random() * 0.1), t);
      o.frequency.exponentialRampToValueAtTime(f * q * 0.55, t + 1.4 * st);
      const g = env(0.13 * k, t, 0.9 + Math.random() * 0.8);
      o.connect(g); o.start(t); o.stop(t + 3 * st);
    }
    // glass: a high hiss then tinkles trickling away
    if (k > 0.3 && this.tReal - (this.tGlass || -9) < 0.3) {
      const s3 = src(1.8), hp = band('highpass', 5200, 0.8), g3 = env(0.22 * k, t + 0.02, 0.35);
      s3.connect(hp); hp.connect(g3); s3.start(t); s3.stop(t + 1.2 * st);
      for (let i = 0; i < 18; i++) {
        const t0 = t + (0.05 + Math.random() * 1.1) * st, o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = (2600 + Math.random() * 4600) * q;
        g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.045 * k, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0006, t0 + 0.09 + Math.random() * 0.1);
        o.connect(g); g.connect(snd.master); o.start(t0); o.stop(t0 + 0.3);
      }
    }
  }

  // For test drivers: the lane (1.95 or 5.45) where the next slower car is furthest, with a little inertia.
  laneFree3(sMax) {
    const w = this.world, p = w.p;
    let g0 = 1e9, g1 = 1e9;
    for (const c of w.traffic) {
      if (c.dir <= 0 || c.s < p.s - 4 || c.s > Math.min(sMax, p.s + 140) || c.cur > p.v - 1) continue;
      const g = c.s - p.s;
      if (c.d < 3.7) g0 = Math.min(g0, g); else g1 = Math.min(g1, g);
    }
    const cur = this.botLane2 || (p.d > 3.7 ? 5.45 : 1.95), gc = cur < 3.7 ? g0 : g1, go = cur < 3.7 ? g1 : g0;
    if (go > gc + 12 && gc < 75) this.botLane2 = cur < 3.7 ? 5.45 : 1.95; else this.botLane2 = cur;
    return this.botLane2;
  }

  // ---------- test drivers: ?crashbot=rear|side|parked|head|clumsy ----------
  botInput(dt) {
    const w = this.world, p = w.p;
    if (this.playerDyn || this.fadePhase) { window.__input = { steer: 0, gas: 0, brake: 0 }; return; }
    const to = (d, k = 0.30) => clamp((d - p.d) * k - p.yaw * 3.0, -1, 1);
    let steer = 0, gas = 1, brake = 0;
    let T = null;
    for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s + 5.5 && (!T || c.s < T.s)) T = c;
    if (this.bot === 'rear') steer = T ? to(T.d) : 0;
    else if (this.bot === 'head') steer = to(-1.95);
    else if (this.bot === 'parked') steer = to(-6.25, 0.34);
    else if (this.bot === 'feu') {
      // rear-ending the queue stopped at the light: the junction's clock is set so it turns red at the start, the queue has time to form
      const j = Math.max(1, Math.ceil((p.s + 12) / JCT));
      if (!this.botSet) { this.botSet = true; w.tFeu += ((14.3 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // let the queue form, then flat out: slip into the clearest lane, and aim at the last stopped car
      let Q = null;
      for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s + 5.5 && c.s < j * JCT && c.cur < 3 && c.s > j * JCT - 130 && (!Q || c.s < Q.s)) Q = c;
      if (this.tSim < 4.8 && j * JCT - p.s > 150) { gas = 0; brake = p.v > 1 ? 1 : 0; steer = to(this.botLane || (this.botLane = 1.95)); }
      else steer = Q && Q.s - p.s < 120 ? to(Q.d + (this.botOff || (this.botOff = (this.rnd() - 0.5) * 1.2)), 0.5) : to(this.laneFree3(j * JCT - 125), 0.55);
    } else if (this.bot === 'croix') {
      // side impact at the junction: run the light while the cross street goes, aiming at a crossing car
      const j = Math.max(1, Math.ceil((p.s + 6) / JCT)), S = j * JCT;
      if (!this.botSet) { this.botSet = true; w.tFeu += ((15.5 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // the clearest lane, with no car stopped at the line; if both are taken, the oncoming lane over the last sixty metres
      if (!this.botX) {
        let l0 = true, l1 = true;
        for (const c of w.traffic) if (!c.body && c.dir > 0 && c.s > p.s + 3 && c.s < S && c.cur < 4 && c.s > S - 110) { if (c.d < 3.5) l0 = false; else l1 = false; }
        const v = this.laneFree3(S);
        this.botLane = (v < 3.5 ? l0 : l1) ? v : l0 ? 1.95 : l1 ? 5.45 : (S - p.s < 60 ? -1.95 : v);
      }
      steer = to(this.botLane, 0.5);
      // testing only: two seconds from the junction, the nearest crossing car is timed to pass in front of us on arrival
      gas = 1;
      const tp = (S - p.s) / Math.max(p.v, 5);
      if (!this.botX && tp < 2.0 && tp > 1.2) {
        let X = null, best = 1e9;
        for (const c of w.cross) { if (c.body || c.j !== j || c.cur < 4) continue; const e = Math.abs(p.d - c.dir * c.cur * tp - c.d); if (e < best) { best = e; X = c; } }
        if (X) { X.d = this.botLane - X.dir * X.cur * ((X.s - 2.5 - p.s) / Math.max(p.v, 5)); this.botX = X; }
      }
    } else if (this.bot === 'side') {
      let S = null;
      for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s - 1.5 && (!S || c.s < S.s)) S = c;
      if (S) {
        const other = S.d > 3.5 ? 1.95 : 5.45, gap = S.s - p.s, dv = p.v - S.cur;
        if (gap > 4.2) { steer = to(other); const want = S.cur + clamp((gap - 3.2) * 0.9, 0.8, 30); gas = p.v < want ? 1 : 0; brake = p.v > want + 2 ? 0.6 : 0; }
        else { steer = Math.sign(S.d - p.d) || 1; gas = dv < 2.5 ? 1 : 0; brake = dv > 5 ? 0.5 : 0; }
      }
    } else {
      this.botT -= dt;
      if (this.botT <= 0) { this.botT = 1.0 + this.rnd() * 2.4; this.botRight = -6.3 + this.rnd() * 12.6; this.botGas = this.rnd() < 0.85 ? 1 : 0; }
      steer = to(this.botRight, 0.4); gas = this.botGas;
    }
    window.__input = { steer, gas, brake };
  }
}
