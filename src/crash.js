// Mode crash : collisions réelles, voitures accidentées en corps rigides, tôle froissée, effets, ralenti et caméra de crash.
// Tout vit ici (et dans crash_phys.js, crash_cam.js, sh_fx.js) ; les fichiers existants n'appellent ce module que par de petits blocs « CRASH ».
import { Program } from './glx.js';
import { FX_VS, FX_FS, SKID_VS, SKID_FS, DEB_VS, DEB_FS } from './sh_fx.js';
import { CAR_PAINTS, CFG, JCT, jctDist } from './world.js';
import { G, HL, HW, FL, FW, HC, BOXY, BOXH, WALL, WHEELS, mkRigid, derive, setUpright, integrate, resolve, resolveFixe, obb, energy, lowest, contacts, overlap, bosseW, bosseR } from './crash_phys.js';
import { CrashCam } from './crash_cam.js';

const SERIEUX = 4.0;                             // vitesse de rapprochement (m/s) à partir de laquelle c'est un vrai choc
const RALENTI = 6.5;                             // à partir de là : ralenti et coupe de caméra
const KF = 1.0e6, KR = 0.8e6, KSIDE = 1.6e6;     // raideur des zones de froissement (N/m)
// >>> EFFETS davantage de sortes de particules (voir sh_fx.js) : un quatrième attribut par instance, trois champs de plus, davantage de débris
const MAXP = 3200, PSTR = 16, MAXSK = 1700, MAXD = 250, DSTR = 16;
const PF = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux', 'kind', 'hits', 'gy', 'typ', 'heat', 'seed', 'ech'];
// groupe de dessin de chaque sorte de particule : 0 opaques (verre, écailles, gouttes), 1 lueurs, 2 ondes au sol, 3 fumées et flammes, 4 étincelles et éclairs
const GRP = [4, 0, 0, 3, 3, 0, 4, 2, 1];
const FUM_MAX = [60, 85, 110, 150];              // bouffées permises selon la priorité : pneus et poussière, vapeur, fumée noire, boule de feu
const FLAMMES_MAX = 120;                         // flammes à la fois
const COUV_MAX = 3.4;                            // recouvrement de la fumée toléré, en écrans pleins : au-delà les bouffées s'éclaircissent
const MAX_DENTS = 12;                           // enfoncements gardés par voiture (les nuanceurs en lisent autant : uDents, uDentR)
const P_BOUM = 0.45, P_FEU = 0.66;              // (un peu plus d'explosions qu'à l'origine : 0,30 et 0,52)              // sort d'un accident, tiré à son début : en dessous de P_BOUM il peut finir en explosion, en dessous de P_FEU en simple incendie
const ORANGE = [1.0, 0.30, 0.03], ROUGE = [0.80, 0.035, 0.02], CHROME = [0.55, 0.56, 0.58], NOIR = [0.035, 0.035, 0.04], APPRET = [0.40, 0.40, 0.38];
// <<< EFFETS
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const enrouler = (y) => Math.atan2(Math.sin(y), Math.cos(y));      // DEUX SENS : un cap ramené entre -π et π
const laneD = (lane) => (lane === 0 ? 1.95 : lane === 1 ? 5.45 : -1.95);

// État des dégâts d'une voiture, dans son propre repère (x à droite, y en haut, z vers l'avant, origine au sol sous le centre).
// C'est la seule source : le shader des voitures tracées au rayon le lit par carUniforms(), un autre rendu peut le lire par damageOf().
const mkDamage = () => ({
  any: false,
  front: 0, rear: 0,            // raccourcissement de l'avant (0 à 0,60 m, zone z > 1,10) et de l'arrière (0 à 0,34 m, zone z < -1,68)
  fBias: 0, rBias: 0,           // -1 choc décalé à gauche … +1 à droite
  roof: 0,                      // affaissement du pavillon (m)
  hood: 0, trunk: 0,            // capot et coffre qui gondolent, 0 à 1
  dents: [],                    // jusqu'à MAX_DENTS enfoncements { x, y, z, w profondeur (m), r étalement (m²) }
  glass: 0,                     // la pire des vitres (0 intactes, 1 étoilées, 2 tombées) ; le détail est dans win
  win: [0, 0, 0, 0],            // chaque vitre : pare-brise, lunette, vitres gauches, vitres droites (mêmes valeurs)
  lamps: 0,                     // optiques cassées : 1 feu arrière gauche, 2 droit, 4 phare gauche, 8 droit
  // ouvrants dont la serrure a lâché : angle (rad) et vitesse angulaire. Portes (charnière à l'avant), capot (charnière au pare-brise)
  porte: [0, 0], porteW: [0, 0], porteOn: [0, 0], capot: 0, capotW: 0, capotOn: 0,
  ray: [],                      // rayures de tôle qui a frotté : { s côté (-1, 1), y hauteur, z0, z1 étendue, k force 0 à 1 }, au plus quatre
  bumpF: 0, bumpR: 0,           // pare-chocs : 0 en place, 0 à 1 il pend, 2 arraché
  hangF: 1, hangR: 1,           // côté qui pend : -1 gauche, +1 droit
  tF: 0, tR: 0,                 // temps avant qu'un pare-chocs qui pend ne tombe
  wheels: [0, 0, 0, 0],         // roue pliée, 0 à 1 : AVG, AVD, ARG, ARD
  steam: 0, leak: 0, puddles: 0, // secondes de vapeur et de fuite restantes
  // pièces parties pour de bon (1 = arrachée) ; les pare-chocs arrachés sont bumpF et bumpR à 2
  parts: { wheels: [0, 0, 0, 0], hood: 0, trunk: 0, doors: [0, 0], mirrors: [0, 0] }      // roues AVG, AVD, ARG, ARD ; portes et rétroviseurs gauche, droite
});

// Sortes de pièces détachées, et leur boîte dans le repère de la voiture : centre (origine au sol sous le centre de la voiture) et demi-côtés.
// Pour une pièce à deux exemplaires, le centre donné est celui de droite ou d'avant : x (ou z) change de signe pour l'autre.
export const PIECES = [
  { nom: 'eclat' },
  { nom: 'roue', c: [0.83, 0.335, 1.40], h: [0.11, 0.335, 0.335] },          // l'essieu est l'axe x ; centres exacts dans WHEELS
  { nom: 'capot', c: [0, 0.88, 1.62], h: [0.74, 0.02, 0.62] },
  { nom: 'coffre', c: [0, 0.90, -2.02], h: [0.70, 0.02, 0.30] },
  { nom: 'porte', c: [0.93, 0.70, -0.02], h: [0.03, 0.42, 0.55] },
  { nom: 'parechoc', c: [0, 0.455, 2.38], h: [0.93, 0.05, 0.055] },
  { nom: 'retro', c: [1.0, 1.0, 0.62], h: [0.06, 0.05, 0.08] },
];

export class Crash {
  constructor({ gl, world, sound, Q }) {
    this.gl = gl; this.world = world; this.sound = sound;
    this.bot = Q.get('crashbot') || '';
    this.dense = Q.get('trafic') === 'dense';      // essai seulement, voir denseTraffic()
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
    this.botT = 0; this.botD = 1.95; this.botGas = 1;
    this.scrapeLvl = 0; this.skidLvl = 0; this.steamLvl = 0; this.nSmoke = 0; this.nCuts = 0; this.hs = false;
    this.stats = { chocs: 0, serieux: 0, remises: 0, reprises: 0, maxSev: 0, invalide: 0, ralentis: 0, coupes: 0, camDansVoiture: 0, sousLeSol: 0, tonneaux: 0, ecarts: 0, carambolages: 0, yMax: 0, pieces: 0, roues: 0, horsRoute: 0, fixes: 0, piecesPercutees: 0 };
    this._hit = {}; this._a = {}; this._b = {}; this._park = []; this._park2 = []; this._lead = { gap: 0, v: 0 }; this._v = {}; this._w = {};
    this._c = { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 };
    this._cl = []; for (let i = 0; i < 6; i++) this._cl.push({ nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, depth: 0 });
    this._cn = 0;
    this._kin = []; this.kinN = 0; this.parkList = []; this.parkS = -1e9;
    this._m9 = new Float32Array(9);
    const P = this.P = { n: 0 };
    for (const k of ['x', 'z']) P[k] = new Float64Array(MAXP);
    P.ech = new Uint8Array(MAXP);
    P.wkx = new Float32Array(MAXP); P.wkz = new Float32Array(MAXP);      // ÉCHAPPEMENT : la vitesse du sillage où la fumée se pose      // 1 : fumée d'échappement (pleine dès sa naissance, pour sortir du tuyau sans trou)
    for (const k of ['y', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b', 'a', 'rot', 'vrot', 'aux']) P[k] = new Float32Array(MAXP);
    P.kind = new Uint8Array(MAXP); P.hits = new Uint8Array(MAXP); P.gy = new Float32Array(MAXP);
    // >>> EFFETS sorte fine, chaleur et graine de chaque particule ; éclairs et lueurs des feux ; ce qu'un accident peut encore donner en feux
    P.typ = new Uint8Array(MAXP); P.heat = new Float32Array(MAXP); P.seed = new Float32Array(MAXP);
    this.fS = 20261128; this.nFl = 0; this.feuLvl = 0; this.wX = 0; this.wZ = 0;
    this.lum = [];                                // éclairs en cours : { x, y, z, r, cr, cg, cb, t, dur }
    this.lumFeu = []; this.nLumFeu = 0;           // lueurs des feux, refaites à chaque image
    this.boum = Q.get('boum');                    // essai seulement : boum=1, toute épave très abîmée brûle puis explose ; boum=feu, elle brûle sans exploser ; boum=0, jamais de feu
    this.feuLeft = 2; this.boumLeft = 0;
    Object.assign(this.stats, { incendies: 0, explosions: 0, accidents: 0, gros: 0, accFeu: 0, accBoum: 0 });
    // <<< EFFETS
    this.gNow = 0;                                // hauteur du sol là où naissent les particules
    // pièces détachées : de vraies boîtes qui tournent, rebondissent et se couchent
    // Repère de la route : s, d, hauteur ; vitesse (d, y, s) ; orientation comme celle des voitures.
    const D = this.D = { n: 0, s: new Float64Array(MAXD), d: new Float64Array(MAXD), y: new Float32Array(MAXD), v: new Float32Array(MAXD * 3), q: new Float32Array(MAXD * 4), w: new Float32Array(MAXD * 3),
      h: new Float32Array(MAXD * 3), col: new Float32Array(MAXD * 4), life: new Float32Array(MAXD), rest: new Uint8Array(MAXD),
      kind: new Uint8Array(MAXD), idx: new Uint8Array(MAXD), own: new Int32Array(MAXD), hero: new Uint8Array(MAXD), ctr: new Float32Array(MAXD * 3), tHit: new Float32Array(MAXD), g: new Float32Array(MAXD) };
    // >>> EFFETS sorte fine d'un éclat (1 morceau de pare-chocs, 2 enjoliveur, 3 optique de feu) ; secondes pendant lesquelles la pièce brûle encore
    D.sub = new Uint8Array(MAXD); D.feu = new Float32Array(MAXD); this._dp = -1;
    D.gr = new Float32Array(MAXD);
    D.gc = new Float32Array(MAXD).fill(-1e9); D.calme = new Float32Array(MAXD);      // PIÈCES : appui sur le toit ou le capot d'une voiture arrêtée ; temps passé presque immobile      // FORMES : une graine par pièce (sa forme déchirée, ses plis), stable tant qu'elle vit
    // <<< EFFETS
    this.piecesJoueurAilleurs = false;            // vrai : un autre rendu dessine les pièces de la voiture du joueur (voir pieces())
    this.sk = new Float64Array(MAXSK * 8); this.nSk = 0; this.skHead = 0;
    this.fxBuf = new Float32Array(MAXP * PSTR);
    this.skBuf = new Float32Array(MAXSK * 8);
    this.dbBuf = new Float32Array(MAXD * DSTR);
    this.cam = new CrashCam(this);
    this.overlap = overlap;                       // mesure d'essai : de combien deux carrosseries se traversent
    this.initGL();
    this.initUI();
    world.crash = this;
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0; return (this.seed >>> 0) / 4294967296; }
  // >>> EFFETS hasard des effets : une suite à part, pour que retoucher un effet ne change pas le déroulement des accidents
  fr() { this.fS = (Math.imul(this.fS, 1103515245) + 12345) | 0; return (this.fS >>> 0) / 4294967296; }
  // <<< EFFETS
  get camK() { return this.cam.on ? 1 : 0; }

  mkBody(kind, shape = 0) {
    const b = { id: this.nextId++, kind, s: 0, d: 0, y: HC, vs: 0, vd: 0, vy: 0, yaw: 0, roll: 0, pitch: 0,
      sleep: false, still: 0, dig: 0, air: false, wasAir: false, vyMin: 0, age: 0, dm: mkDamage(), crF: 0, crR: 0, smoke: 0, eSm: 0, eSp: 0, eSt: 0, tWall: 0, tLand: 0, flip: 0,
      ref: null, parkK: null, paint: 0, shape, wheel: 0, wPrev: new Float64Array(8).fill(NaN), lkX: NaN, lkZ: NaN, lkT: 0, free: false };
    // >>> EFFETS feu : délai avant les flammes, force (0 à 1), durée restante, foyer (1 moteur, -1 réservoir, 0 partout), mèche avant l'explosion, suie
    Object.assign(b, { feuT: 0, feu: 0, feuDur: 0, feuZ: 1, meche: 0, explose: false, boumFin: false, suie: 0, colT: 0, eFl: 0, eBr: 0, eFn: 0, eFb: 0, vuBoum: false, nGic: 0, enj: 0 });
    // <<< EFFETS
    // >>> CARAMBOLAGE les gros breaks (carrosserie 2, la plus haute) pèsent bien plus lourd : lancés, ils poussent le tas au lieu de s'y arrêter
    if (kind !== 'joueur' && shape % 4 === 2) return mkRigid(b, 2350);
    // <<< CARAMBOLAGE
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
  // En quittant le mode : plus d'épaves, la circulation normale reprend.
  clearAll() {
    const T = this.world.traffic;
    for (let i = T.length - 1; i >= 0; i--) if (T[i].body) T.splice(i, 1);
    this.bodies.length = 0; this.parkedGone.clear(); this.parkS = -1e9;
    this.P.n = 0; this.D.n = 0; this.nSk = 0; this.skHead = 0;
    this.pb.dm = mkDamage(); this.pb.crF = this.pb.crR = 0; this.pb.smoke = 0; this.pb.wOff.fill(0);
    // >>> EFFETS
    this.eteint(this.pb); this.lum.length = 0; this.nLumFeu = 0;
    // <<< EFFETS
    if (this.playerDyn) this.replace();
    this.cam.stop();
    this.slowHold = 0; this.fadePhase = 0; this.fade = 0;
  }

  // ---------- temps ----------
  scaleDt(dt) {
    this.tReal += dt;
    if (this.sansRalenti) { this.slowHold = 0; this.slowRun = 0; this.ts = 1; return dt; }      // RÉGLAGES : ralenti coupé par le joueur
    // >>> CAMÉRAS rythme du ralenti : entrée en rampe (elle commence un instant avant le choc, voir guette()), sortie en rampe longue,
    // d'abord douce puis franche ; entre deux chocs d'un carambolage le temps reprend, et replonge au choc suivant
    if (this.slowHold > 0 && this.slowRun < 7.5) {      // DURÉE : Lovis veut des crashs qui durent un peu plus longtemps
      this.ts += (this.slowTarget - this.ts) * (1 - Math.exp(-dt / 0.085));
      this.slowHold -= dt; this.slowRun += dt;
    } else {
      this.slowHold = 0;
      this.ts += (1 - this.ts) * (1 - Math.exp(-dt / (0.62 - 0.30 * clamp((this.ts - 0.2) / 0.6, 0, 1))));
      this.slowRun = Math.max(0, this.slowRun - dt * 0.7);
      if (this.ts > 0.985) { this.ts = 1; this.slowRun = 0; }
    }
    return dt * this.ts;
    // <<< CAMÉRAS
  }
  get expo() { const k = 1 - this.fade; return k * k; }
  // focale de la caméra de crash : on impose l'angle de champ voulu, quel que soit celui de la caméra de conduite
  get fovK() {
    if (!this.cam.on) return 1;
    const c = this.gl.canvas, aspect = c.width / c.height, cm = this.camRef, k = this.world.p.v / 72;
    let base = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
    if (aspect < 16 / 9) base = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
    base *= 1 + 0.20 * k * k + 0.035 * ((cm && cm.kick) || 0);
    return this.cam.tan * (aspect < 1.2 ? 1.5 : 1) / base;
  }
  get blurK() { return this.cam.on ? 0 : 0.25 + 0.75 * this.ts; }

  // ---------- repères ----------
  toWorld(s, d, out) {
    const a = this.world.road.at(s, this._a);
    out.x = a.x + Math.cos(a.th) * d; out.z = a.z - Math.sin(a.th) * d; out.th = a.th;
    return out;
  }
  velWorld(th, vs, vd, out) { out.vx = Math.sin(th) * vs + Math.cos(th) * vd; out.vz = Math.cos(th) * vs - Math.sin(th) * vd; return out; }
  // voiture intacte ou garée, vue comme un obstacle fixe dans sa file
  kin(i) { return this._kin[i] || (this._kin[i] = { cs: 0, cd: 0, s: 0, d: 0, yaw: 0, eL: FL, eW: FW, y: HC, cy: BOXY, eY: BOXH, vs: 0, vd: 0, upY: 1, shape: 0, dm: this.dm0 || (this.dm0 = mkDamage()), R: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]) }); }
  kinOf(t) { const k = this.kin(this.kinN++), f = t.dir > 0 ? 1 : -1; k.cs = k.s = t.s; k.cd = k.d = t.d; k.yaw = f > 0 ? 0 : Math.PI; k.vs = t.cur * t.dir; k.shape = t.shape; k.R[0] = k.R[8] = f; k.R[2] = k.R[6] = 0; return k; }
  kinOfParked(p) { const k = this.kin(this.kinN++); k.cs = k.s = p.s; k.cd = k.d = p.d; k.yaw = Math.PI; k.vs = 0; k.shape = p.shape; k.R[0] = k.R[8] = -1; k.R[2] = k.R[6] = 0; return k; }
  // les formes de deux voitures se touchent-elles vraiment (et pas seulement leurs emprises au sol) ?
  touch(A, B) { return contacts(A, B, this._cl, 6) > 0; }
  parked() {
    const p = this.world.p;
    if (Math.abs(p.s - this.parkS) > 8) { this.world.parkedNear(this.parkList); this.parkS = p.s; }
    return this.parkList;
  }

  // ---------- pas de simulation ----------
  step(dt, input) {
    this.dtCur = dt;
    if (!this.on) return;
    this.tSim += dt; this.kinN = 0;
    const w = this.world, p = w.p, pb = this.pb;
    if (this.bot) this.botInput(dt);
    if (this.dense) this.denseTraffic();
    // >>> CARAMBOLAGE début d'un accident : les conducteurs qui arrivent sont pris par surprise
    if (this.playerDyn && !this.accVu) this.surprise();
    // >>> EFFETS un nouvel accident : ce qu'il a le droit de donner en incendies et en explosion (tiré dès son premier choc, voir allume())
    if (this.playerDyn && !this.accOuvert) this.debutAccident();
    if (!this.playerDyn) this.accOuvert = false;
    // <<< EFFETS
    this.accVu = this.playerDyn;
    // <<< CARAMBOLAGE
    if (!this.playerDyn) {
      pb.s = p.s; pb.d = p.d; pb.y = HC; pb.vs = p.v * Math.cos(p.yaw - (p.derive2 || 0)); pb.vd = p.v * Math.sin(p.yaw - (p.derive2 || 0)); pb.vy = 0;      // CONDUITE : la trajectoire, pas le cap (en glissade)
      pb.sleep = false; pb.wheel = p.wheel; pb.air = false;
      setUpright(pb, p.yaw);
    }
    // les conducteurs intacts : ils s'écartent d'une épave (autre file, ou serrage dans la leur), puis reviennent au centre
    for (const c of w.traffic) {
      if (c.body) continue;
      // >>> CARAMBOLAGE coup de volant de panique (voir attention()) : roues bloquées, la voiture part en travers et arrive sur le tas en toupie
      if (c.perte) {
        const sg = c.perte; c.perte = 0;
        if (Math.abs(c.s - pb.s) < 140) {
          const X = this.bodyOf(c);
          X.w[1] = sg * c.dir * (1.2 + this.rnd() * 1.3); X.vd += sg * (0.8 + this.rnd() * 1.6); X.age = 0.3;
          this.stats.pertes = (this.stats.pertes || 0) + 1;
          continue;
        }
      }
      // <<< CARAMBOLAGE
      let ctr = c.police ? c.d : laneD(c.lane);      // POLICE : heat.js la place lui-même (vers la file du joueur)
      const og = c.obsGap || 1e9;
      if (c.laneT > 0) c.laneT -= dt;
      if (c.police) { /* POLICE : pas de déboîtement automatique */ }
      else if (c.dir > 0) {
        // une fois déboîté on ne revient pas tout de suite : pas de va-et-vient entre les files
        if (!(c.laneT > 0) && ((og < 46 && c.cur > 2) || (c.blockT || 0) > 1.0)) {
          const other = c.lane === 0 ? 1 : 0;
          if (this.laneFree(c.s + 6, laneD(other), 15, c)) { c.lane = other; c.blockT = 0; c.obsGap = 1e9; c.laneT = 5; ctr = laneD(other); this.stats.ecarts++; }
        }
      } else if (og < 42 && Math.abs(c.obsD - c.d) > 0.75) ctr += c.obsD > c.d ? -1.25 : 1.25;
      // on ne se décale vite qu'en roulant
      const lat = Math.min(2.6, 0.8 + c.cur * 0.2) * dt;
      if (Math.abs(c.d - ctr) > 0.005) c.d += clamp(ctr - c.d, -lat, lat);
    }
    // >>> CARAMBOLAGE le même coup de volant de panique pour ceux qui traversaient le carrefour (voir surprise())
    for (const c of w.cross) {
      if (c.body || !c.perte || this.tSim < c.perteT) continue;
      const sg = c.perte; c.perte = 0;
      const X = this.bodyOfCross(c);
      X.w[1] = sg * (1.0 + this.rnd() * 1.3); X.vs += sg * c.dir * (0.6 + this.rnd() * 1.6); X.age = 0.3;
      this.stats.pertes = (this.stats.pertes || 0) + 1;
    }
    // <<< CARAMBOLAGE
    for (const b of this.bodies) if (!b.sleep) this.stepBody(b, dt);
    if (this.playerDyn && !pb.sleep) this.stepBody(pb, dt);
    this.collide();
    // >>> CARAMBOLAGE dans un tas, une caisse poussée par une autre ne s'enfonce pas dans la chaussée (même garde-fou que dans stepBody, après les chocs)
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? pb : this.bodies[i];
      if (b.sleep || (i < 0 && !this.playerDyn)) continue;
      const lo = lowest(b, w);
      if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; derive(b); }
    }
    // <<< CARAMBOLAGE
    for (const b of this.bodies) if (b.ref) { b.ref.s = b.s; b.ref.d = b.d; b.ref.cur = Math.hypot(b.vs, b.vd); b.ref.wheel = b.wheel; }
    if (this.playerDyn) {
      p.s = pb.s; p.d = pb.d; p.v = Math.hypot(pb.vs, pb.vd); p.yaw = 0; p.derive2 = 0; p.rLacet = 0; p.steer = 0; p.acc = 0; p.brake = 1; p.roll = 0; p.pitch = 0;
      this.tDyn += dt;
    }
    if (!(Number.isFinite(pb.s) && Number.isFinite(pb.d) && Number.isFinite(pb.y) && Number.isFinite(pb.q[0] + pb.w[0] + pb.w[1] + pb.w[2]))) { this.stats.invalide++; this.replace(); }
    // ménage : épaves sorties de la circulation ou trop loin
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

  // Essai seulement (?trafic=dense) : reproduit, dans une copie du jeu qui ne l'a pas encore, la circulation du bloc TRAFIC de game/
  // (deux fois plus dense, files à 16-28 m/s, sens inverse à 18-27 m/s, traversée à 12-18 m/s). À ne pas utiliser une fois ce bloc présent.
  denseTraffic() {
    const w = this.world, T = w.traffic, n = T.length;
    for (let i = 0; i < n; i++) {
      const c = T[i];
      if (c._t || c.body) continue;
      c._t = 1;
      c.v = c.cur = c.dir > 0 ? (c.lane === 0 ? 20 + this.rnd() * 8 : 16 + this.rnd() * 6) : 18 + this.rnd() * 9;
      if (Math.abs(c.s - w.p.s) < 150) continue;
      const lane = c.dir > 0 ? (this.rnd() < 0.5 ? 0 : 1) : -1, s2 = c.s + c.dir * (24 + this.rnd() * 20), d2 = laneD(lane);
      let libre = true;
      for (const o of T) if (Math.abs(o.s - s2) < 14 && Math.abs(o.d - d2) < 1.9) { libre = false; break; }
      if (!libre) continue;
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

  // Obstacle devant une voiture intacte : épave, voiture en perdition, ou le joueur à contresens.
  // Un conducteur ne réagit qu'après son temps de réaction : c'est ce qui rend les carambolages possibles.
  leadFor(c, lead) {
    let g0 = lead, best = null, bd0 = 0;
    // >>> CARAMBOLAGE ce n'est plus l'âge de l'épave qui compte mais ce que le conducteur voit, et quand : voir attention()
    let hz = null;
    const p = this.world.p, pb = this.pb;
    // le joueur en perdition n'est plus une voiture qu'on suit sagement : c'est une épave comme les autres, qu'il faut avoir vue à temps
    const duJoueur = this.playerDyn && c.dir > 0 && Math.abs(lead - (p.s - c.s)) < 1e-4;
    if (duJoueur) g0 += 0.01;
    const chk = (bs, bd, bv, ext, X) => {
      const g = (bs - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g < g0 && Math.abs(bd - c.d) < 1.95 + ext) { g0 = g; best = bv; bd0 = bd; hz = X; }
    };
    for (const b of this.bodies) chk(b.s, b.d, b.vs * c.dir, b.eW - HW, b);
    if (this.playerDyn) chk(pb.s, pb.d, pb.vs * c.dir, pb.eW - HW, pb);
    // la voiture de devant, intacte, qui pile devant l'accident : même danger, et celui qui la suit de trop près la percute
    let meneur = false;
    if (this.urgT > this.tSim - 4) for (const o of this.world.traffic) {
      if (o === c || o.body || o.lane !== c.lane || !(o.urg > this.tSim - 1.2)) continue;
      const g = (o.s - c.s) * c.dir;
      if (g > 0.5 && g < 75 && g <= g0 + 0.01) { g0 = g; best = o.cur; bd0 = o.d; meneur = true; hz = o; }
    }
    // ce qu'il a devant lui et dans combien de temps il le touche : la caméra s'en sert pour être en place avant le choc
    c.obs = hz; c.ttc = best !== null && c.cur - best > 0.5 ? Math.max(0, g0 - 4.9) / (c.cur - best) : 1e9; c.obsT = this.tSim;
    if (best !== null && !this.attention(c, g0, best, bd0)) {
      best = null;
      // il n'a encore rien vu : il garde sa vitesse, même derrière une voiture qui freine à fond
      if (meneur || duJoueur) { c.blockT = 0; c.obsGap = 1e9; this._lead.gap = 1e9; this._lead.v = c.v; this._lead.dec = 8.5; return this._lead; }
    }
    this._lead.dec = 8.5;
    // <<< CARAMBOLAGE
    // ÉVITEMENT : Lovis trouvait que les voitures l'évitaient trop ; face au joueur à contresens, plus personne ne freine ni ne s'écarte
    if (best === null) {
      c.blockT = 0; c.obsGap = 1e9;
      // Feu rouge et file d'attente. La consigne de vitesse du jeu fait glisser les voitures au-delà de la ligne d'arrêt (puis elles
      // repartent au rouge) et, en mode crash, plus rien ne les empêche de se chevaucher à l'arrêt : ici la ligne et la voiture de devant
      // deviennent des butées franches. C'est ce qui fait tenir la file arrêtée au feu.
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
    // >>> CARAMBOLAGE chacun freine comme il peut ; celui qui pile devient à son tour un danger pour celui qui le suit
    // la distance est traduite pour la loi de freinage de la circulation : celui qui a vu à temps s'arrête à trois mètres de l'épave, quel que soit son freinage
    const dec = this._lead.dec = c.dec || 8.5;
    this._lead.gap = 7.5 + Math.min(g0 - 7.5, Math.sqrt(1.5 * dec * Math.max(0, g0 - 8.2)) / 1.1);
    if (this._lead.v + (this._lead.gap - 7.5) * 1.1 < c.cur - 1 && c.cur > 3) { c.urg = this.tSim; this.urgT = this.tSim; }
    // <<< CARAMBOLAGE
    return this._lead;
  }

  // >>> CARAMBOLAGE
  // Le conducteur c a-t-il vu le danger qui est devant lui, à la distance gap, et qui roule à bv dans son sens (épave, voiture qui pile) ?
  // Dans les premières secondes d'un accident, plus d'un conducteur sur deux regardait ailleurs : il ne réagit que lorsque le choc est à une
  // seconde, trop tard pour s'arrêter, et il s'encastre dans le tas. Les autres freinent après leur temps de réaction. Une fois les épaves
  // posées, feux de détresse allumés, presque tout le monde les voit : la réaction en chaîne s'éteint d'elle-même.
  attention(c, gap, bv, bd) {
    if (!(c.vuT > 0) || this.tSim - c.vuDer > 1.0) {
      c.vuT = 0; c.alerte = false;
      // ceux qui étaient là au moment du choc ont déjà leur profil (surprise()) ; ceux qui arrivent plus tard voient les épaves de loin
      if (!(this.tSim - c.profT < 14)) this.profil(c, 0.03);
    }
    c.vuT += this.dtCur; c.vuDer = this.tSim;
    if (c.alerte) return true;
    const clos = c.cur - bv;
    if (c.inatt) {
      if (clos > 0.5 && (gap - 5.2) / clos < c.tauR) {
        c.alerte = true;
        // coup de volant de panique : la voiture décroche et part en toupie vers le tas
        if (!c.cross && c.cur > 14 && this.rnd() < 0.40) c.perte = bd !== undefined && Math.abs(c.d - bd) > 0.3 ? Math.sign(c.d - bd) : (this.rnd() < 0.5 ? 1 : -1);
      }
    } else if (c.vuT > c.react) c.alerte = true;
    return c.alerte;
  }
  // Profil d'un conducteur devant un danger : inattentif avec la probabilité p, et comment il freine.
  profil(c, p) {
    const lourd = (c.shape & 3) === 2;
    c.inatt = this.rnd() < p;
    c.tauR = 0.45 + this.rnd() * 0.8;                               // l'inattentif réagit quand le choc est à moins de tauR secondes
    c.react = 0.45 + this.rnd() * 0.6;                              // l'attentif, après son temps de réaction
    c.dec = c.inatt ? (6.0 + this.rnd() * 2.8) * (lourd ? 0.78 : 1) : 7.4 + this.rnd() * 1.4;      // freinage (m/s²) : surpris, on freine mal, et un gros break encore moins bien
    c.profT = this.tSim;
  }
  // Le premier gros choc vient d'avoir lieu : tous ceux qui roulent vers lui, à quelques secondes de là, sont pris par surprise.
  // Plus d'un sur deux parmi les plus proches ne réagira qu'au dernier moment ; ceux qui arriveront après verront les épaves de loin.
  surprise() {
    const pb = this.pb, w = this.world;
    for (const c of w.traffic) {
      if (c.body) continue;
      const g = (pb.s - c.s) * c.dir;                               // distance qui lui reste jusqu'au lieu du choc
      if (g > -12 && g < 230) this.profil(c, g < 120 ? 0.58 : 0.30);
    }
    // au carrefour, ceux qui traversent : même surprise ; et ceux qui s'engageaient voient le choc sous leur nez — plus d'un sur deux pile,
    // part en travers et s'immobilise au milieu du carrefour, en plein passage des autres
    const carrefour = jctDist(pb.s) < 30;
    for (const c of w.cross) {
      if (c.body || Math.abs(c.s - pb.s) > 120) continue;
      const g = (0 - c.d) * c.dir;                                  // distance qui lui reste jusqu'à l'axe du boulevard
      if (g > -8 && g < 90) this.profil(c, 0.55);
      if (carrefour && g > 2 && g < 44 && c.cur > 6 && this.rnd() < 0.62) { c.perte = this.rnd() < 0.5 ? 1 : -1; c.perteT = this.tSim + 0.12 + this.rnd() * 0.5; }
    }
  }
  // <<< CARAMBOLAGE

  // ---------- une voiture hors de contrôle : un pas ----------
  stepBody(b, dt) {
    b.age += dt;
    const dm = b.dm, L = b.lock;
    // le conducteur écrase le frein après son temps de réaction ; une voiture garée a le frein à main ; une roue pliée ne tourne plus
    // le joueur, lui, dose : il ne bloque les roues que si la voiture est perdue (trop abîmée, ou en travers)
    const perdu = b === this.pb && (this.hs || Math.abs(b.yaw) > 0.6);
    const br = b.free ? 0 : b.kind === 'garee' ? -1 : b === this.pb ? (perdu ? 1 : 0.30) : (b.age > 0.25 ? 1 : 0.15);
    for (let i = 0; i < 4; i++) L[i] = dm.wheels[i] > 0.3 ? 1 : br < 0 ? (i > 1 ? 1 : 0.05) : br;
    // jante qui accroche le bitume en pleine glissade : rare, et seulement très vite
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
    // garde-fou : jamais plus d'une douzaine de centimètres dans le sol, même au pire choc
    { const lo = lowest(b, T); if (lo < -0.12) { b.y += -0.12 - lo; if (b.vy < 0) b.vy *= 0.5; derive(b); } }
    if (b.vy > 13) b.vy = 13;
    if (Math.abs(b.d) > 8.2 && !b.hors) { b.hors = true; if (Math.abs(b.s - this.pb.s) < 90) this.stats.horsRoute++; }
    b.crashT = (b.crashT || 0) + dt;
    if (b.y > this.stats.yMax) this.stats.yMax = b.y;
    const fwd = b.vs * Math.cos(b.yaw) + b.vd * Math.sin(b.yaw);
    b.wheel += fwd / 0.335 * dt * (1 - L[0]);
    if (up0 > 0 && b.upY <= 0 && !b.flipped) { b.flipped = true; if (b === this.pb || b.parJoueur) this.stats.tonneaux++; }      // POINTS : notre voiture, ou une qu'on a lancée
    // réception au sol
    if (b.air) { b.wasAir = true; b.vyMin = Math.min(b.vyMin, b.vy); }
    else if (b.wasAir) { if (b.vyMin < -2.6 && b.tLand <= 0) this.landing(b, -b.vyMin); b.wasAir = false; b.vyMin = 0; }
    if (!b.air && vy0 < -3.5 && b.vy > vy0 + 2.5 && b.tLand <= 0 && !b.wasAir) { this.landing(b, -vy0); }
    if (b.d > 5.5 && b.d < 21.5 && b.y < 2.2) this.palms(b);
    if (b.tLand > 0) b.tLand -= dt;
    if (b.tFix > 0) b.tFix -= dt;
    if (b.tWall > 0) b.tWall -= dt;
    else if (b.wallHit > 2.5) { this.curbHit(b, b.wallHit); b.tWall = 0.25; }
    this.trails(b, dt);
    this.ouvrants(b, dt);
    // pare-chocs qui pend : il finit par tomber
    if (dm.bumpF > 0 && dm.bumpF < 1.5) { dm.tF -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tF <= 0) this.dropBumper(b, 1); }
    if (dm.bumpR > 0 && dm.bumpR < 1.5) { dm.tR -= dt * (0.3 + Math.min(1, Math.hypot(b.vs, b.vd) / 8)); if (dm.tR <= 0) this.dropBumper(b, -1); }
    const sp = Math.hypot(b.vs, b.vd, b.vy), wm = Math.hypot(b.w[0], b.w[1], b.w[2]);
    // >>> CARAMBOLAGE presque immobile contre une autre carrosserie, la caisse se dégage des derniers centimètres (voir desserre())
    if (sp < 0.8 && wm < 1.0 && this.tSim > (b.tDes || 0) && (b.nDes || 0) < 20) {      // (même sans appui au sol : une caisse retenue par une autre)
      const reste = this.desserre(b);
      if (reste > 0) {
        b.nDes = (b.nDes || 0) + 1; b.still = Math.min(b.still, 0.3); b.tDes = this.tSim + 0.012;
        // elle tremblote contre l'autre et y retourne à chaque fois : on l'immobilise là, une fois dégagée
        if (b.nDes >= 6 && reste < 0.03) { b.sleep = true; b.gele = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
      } else b.tDes = this.tSim + 0.25;
    }
    // <<< CARAMBOLAGE
    if (!b.air && sp < 0.30 && wm < 0.22) {
      b.still += dt;
      if (b.still > 0.6) { b.sleep = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
    } else b.still = 0;
  }

  // >>> CARAMBOLAGE
  // Dernier garde-fou avant le repos, pour les tas : les points de contact de la physique sont un échantillonnage, et dans un tas serré il
  // peut rester quelques centimètres de tôle l'une dans l'autre. On reprend la mesure fine des essais (overlap), en plus léger, et la caisse
  // s'écarte d'autant — à l'horizontale, ou vers le haut si elle est posée sur l'autre. Renvoie 0 si rien n'a bougé, sinon ce qui reste
  // de pénétration après coup (en mètres, jamais nul).
  desserre(b) {
    const pb = this.pb;
    let bouge = false, reste = 0;
    for (let i = -1; i < this.bodies.length; i++) {
      const B = i < 0 ? pb : this.bodies[i];
      if (B === b || (i < 0 && !this.playerDyn) || Math.hypot(B.cs - b.cs, B.cd - b.cd) > 5.3) continue;
      const o = overlap(b, B, 2);
      if (o < 0.02) continue;
      const pas = Math.min(o * 1.15, 0.14) + 0.004;
      if (Math.abs(b.cy - B.cy) > 0.45) {
        // l'une sur l'autre : celle du dessus remonte
        if (b.cy > B.cy) { b.y += pas; derive(b); } else { B.y += pas; derive(B); }
      } else {
        // quatre directions possibles : la ligne des centres, le travers de l'autre voiture, son axe, et vers le haut si elle s'appuie
        // dessus ; on garde celle qui dégage le mieux
        const es = b.cs - B.cs, ed = b.cd - B.cd, l = Math.hypot(es, ed), cb = Math.cos(B.yaw), sb = Math.sin(B.yaw);
        const lat = (-es * sb + ed * cb) >= 0 ? 1 : -1, lon = (es * cb + ed * sb) >= 0 ? 1 : -1;
        const D = [l < 0.3 ? 0 : es / l, l < 0.3 ? (b.d >= B.d ? 1 : -1) : ed / l, -sb * lat, cb * lat, cb * lon, sb * lon];
        const s0 = b.s, d0 = b.d, y0 = b.y, nq = b.cy > B.cy - 0.12 ? 4 : 3;
        let best = 0, bo = 1e9;
        for (let q = 0; q < nq; q++) {
          if (q < 3) { b.s = s0 + D[q * 2] * pas; b.d = d0 + D[q * 2 + 1] * pas; b.y = y0; } else { b.s = s0; b.d = d0; b.y = y0 + pas; }
          derive(b);
          const o2 = overlap(b, B, 2);
          if (o2 < bo - 0.004) { bo = o2; best = q; }
          if (o2 < 0.01) break;
        }
        reste = Math.max(reste, bo);
        if (best === 3) {
          // posée sur l'autre : elle reste là où elle ne la traverse plus, immobile
          b.s = s0; b.d = d0; b.y = y0 + pas; derive(b);
          if (bo < 0.03) { b.sleep = true; b.gele = true; b.vs = b.vd = b.vy = 0; b.w[0] = b.w[1] = b.w[2] = 0; }
        } else {
          // l'autre dort déjà : on s'écarte seule ; sinon chacune fait la moitié du chemin. Coincée (s'écarter seule ne suffit pas, une
          // troisième voiture la retient) : l'autre fait sa moitié aussi et se réveille, le tas se desserre de proche en proche.
          const coince = B.sleep && !B.gele && bo > 0.03;
          if (coince) { B.sleep = false; B.still = 0.3; }
          const k = B.sleep ? 1 : 0.5, ns = D[best * 2], nd = D[best * 2 + 1];
          b.s = s0 + ns * pas * k; b.d = d0 + nd * pas * k; b.y = y0; derive(b);
          if (!B.sleep) { B.s -= ns * pas * 0.5; B.d -= nd * pas * 0.5; derive(B); }
        }
      }
      bouge = true;
    }
    return bouge ? Math.max(reste, 0.001) : 0;
  }
  // <<< CARAMBOLAGE

  // Choc de la voiture X contre un obstacle rond, fixe ou lourd, planté en (s, d). Renvoie la violence (m/s), 0 s'il n'y a pas contact.
  fixe(X, s, d, rayon, masse) {
    const pb = this.pb, p = this.world.p;
    const c = Math.cos(X.yaw), sn = Math.sin(X.yaw), dx = s - X.cs, dy = d - X.cd;
    if (dx * dx + dy * dy > 16) return 0;
    const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
    const qx = clamp(lx, -X.eL, X.eL), qy = clamp(ly, -X.eW, X.eW);
    let ex = lx - qx, ey = ly - qy, dist = Math.hypot(ex, ey);
    if (dist > rayon) return 0;
    if (dist < 1e-4) { const ax = X.eL - Math.abs(lx), ay = X.eW - Math.abs(ly); if (ax < ay) { ex = Math.sign(lx) || 1; ey = 0; dist = -ax; } else { ex = 0; ey = Math.sign(ly) || 1; dist = -ay; } }
    else { ex /= dist; ey /= dist; }
    const ns = ex * c - ey * sn, nd = ex * sn + ey * c, pen = rayon - dist;
    const ps = X.cs + qx * c - qy * sn, pd = X.cd + qx * sn + qy * c;
    const vn = X.vs * ns + X.vd * nd;
    if (vn <= 0.2) return 0;
    const kin = X === pb && !this.playerDyn, leger = Number.isFinite(masse) && masse < 400;
    const py = X.y - HC + 0.30 + this.rnd() * 0.3;
    this.gNow = this.gAt(ps, pd);
    const gerbe = (n, k) => { const a = this.toWorld(ps, pd, this._b), v = this.velWorld(a.th, X.vs, X.vd, this._v); for (let i = 0; i < n; i++) this.spark(a.x, py + this.rnd() * 0.3, a.z, v.vx * 0.5, v.vz * 0.5, k); return a; };
    if (kin && (leger || vn < SERIEUX)) {
      // petit obstacle, ou choc lent : on garde la main, la voiture encaisse et ralentit
      const dv = leger ? (1.2 * vn * masse / (X.m + masse)) : vn * 0.9;
      p.v = Math.max(0, p.v - dv);
      if (!leger) { p.s -= ns * (pen + 0.02); p.d -= nd * (pen + 0.02); p.yaw = enrouler(p.yaw - nd * 0.04); }
      this.dent(X, clamp(ly, -0.95, 0.95), 0.55, clamp(lx, -2.3, 2.3), clamp(vn * (leger ? 0.004 : 0.012), 0.01, 0.08), 0.12, 0.12);
      if (Math.abs(lx) > 1.6 && vn > 9 && lx > 0 && X.dm.bumpF === 0) { X.dm.bumpF = 0.6; X.dm.hangF = ly >= 0 ? 1 : -1; X.dm.tF = 1 + this.rnd() * 2; }
      gerbe(4 + Math.min(10, vn * 0.4), 3 + vn * 0.1);
      this.shakeReq = Math.max(this.shakeReq, clamp(vn * 0.008, 0.02, 0.12));
      this.noise('choc', clamp(vn / 40, 0.12, 0.4));
      this.softT = this.tReal;
      return vn;
    }
    if (kin) { this.playerDyn = true; this.tDyn = 0; }
    X.sleep = false; X.still = 0;
    X.s -= ns * (pen + 0.01); X.d -= nd * (pen + 0.01);
    const e0 = energy(X);
    const sev = resolveFixe(X, nd, 0, ns, pd, py, ps, 0.08, 0.35, masse);
    derive(X);
    if (sev <= 0) return 0;
    // tant que la tôle reste appuyée contre l'obstacle, c'est le même choc : dégâts et effets une seule fois
    if (X.tFix > 0 && sev < 6) { X.tFix = 0.25; return sev; }
    X.tFix = 0.25;
    const dE = Math.max(0, e0 - energy(X)) * (leger ? 0.5 : 0.85);
    this.stats.fixes++; this.stats.chocs++;
    X.crashT = 0;
    const gain = this.crush(X, pd, py, ps, -nd, 0, -ns, dE, sev);
    if (gain > 0) { X.d += nd * gain; X.s += ns * gain; derive(X); }
    // un poteau marque profond et étroit
    if (!leger && sev > 5) this.dent(X, clamp(ly, -0.95, 0.95), 0.6, clamp(lx, -2.3, 2.3), clamp(sev * 0.012, 0.05, 0.30), 0.09, 0.30);
    if (Math.abs(X.s - pb.s) < 70) {
      // >>> EFFETS tout ce que projette le choc (voir choc())
      this.choc(X, null, ps, pd, py, ns, nd, sev, 0, 0);
      // <<< EFFETS
      this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
      this.noise('choc', clamp(sev / 28, 0.2, 1));
    }
    if (this.onImpact) this.onImpact(X, null, sev, true);                       // POINTS : choc contre le décor (B = null)
    if (sev >= SERIEUX) this.stats.serieux++;
    if (X === pb && sev >= RALENTI) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      this.calm = 0; this.redresse = false; pb.free = false;
      this.shot({ s: ps, d: pd, y: py, A: pb, B: null, kind: 'fixe', dir: pb.vs >= 0 ? 1 : -1, sev, side: pd > pb.d ? -1 : 1 }, 0.9);
    }
    return sev;
  }
  // Point d'entrée public : la voiture du joueur percute un obstacle fixe ou lourd planté en (s, d) (palmier, lampadaire, borne…).
  // rayon en mètres ; masse en kg, Infinity (défaut) pour un obstacle qui ne bouge pas. Dégâts, perte de vitesse, et passage en perdition
  // si le choc est violent. Renvoie la violence (vitesse de rapprochement en m/s), 0 s'il n'y a pas contact. À appeler à chaque pas tant
  // que l'obstacle est proche : sans contact, rien ne se passe.
  percuteFixe(s, d, rayon = 0.25, masse = Infinity) {
    if (!this.on || this.fadePhase) return 0;
    return this.fixe(this.pb, s, d, rayon, masse);
  }
  // Une épave sortie de la route rencontre les palmiers des deux rangées.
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

  // Effets continus d'une voiture qui glisse : traces et fumée des pneus bloqués, étincelles de la tôle qui racle, liquide qui fuit.
  trails(b, dt) {
    const dm = b.dm, pb = this.pb, near = Math.abs(b.s - pb.s) < 70;
    let slip = 0;
    // segments longs en ligne droite, courts quand la voiture tourne sur elle-même
    const pas = clamp(Math.hypot(b.vs, b.vd) * 0.035 / (1 + Math.abs(b.w[1]) * 0.8), 0.22, 1.1);
    for (let i = 0; i < 4; i++) {
      const sl = b.wOn[i] ? b.wSlip[i] : 0;
      if (sl > 2.2) {
        const a = this.toWorld(b.wS[i], b.wD[i], this._b);
        this.gNow = b.wG[i];
        const px = b.wPrev[i * 2], pz = b.wPrev[i * 2 + 1], dd = Math.hypot(a.x - px, a.z - pz);
        if (!(dd < 3)) { b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        else if (dd > pas) { this.addSkid(px, pz, a.x, a.z, 0.20, Math.min(0.66, 0.16 + sl * 0.045), 0); b.wPrev[i * 2] = a.x; b.wPrev[i * 2 + 1] = a.z; }
        slip += sl;
        if (near && sl > 4.5) {
          b.eSm += dt * Math.min(11, sl * 0.9);
          if (b.eSm > 1) {
            b.eSm -= 1;
            // >>> EFFETS gomme brûlée, blanche et bleutée, sur la chaussée ; poussière beige hors de la route
            const v = this.velWorld(a.th, b.vs, b.vd, this._v), g = 0.66 + this.fr() * 0.2, terre = Math.abs(b.wD[i]) > 7.5;
            this.fum(terre ? 2 : 0, 0, a.x, this.gNow + 0.14, a.z, v.vx * 0.22 + (this.fr() - 0.5), 0.3 + this.fr() * 0.7, v.vz * 0.22 + (this.fr() - 0.5),
              0.9 + this.fr() * 0.9, 0.24 + this.fr() * 0.2, terre ? g * 0.86 : g * 0.97, terre ? g * 0.76 : g * 0.98, terre ? g * 0.62 : g * 1.03, terre ? 0.30 : 0.24, terre ? 2.0 : 1.4);
            // <<< EFFETS
          }
        }
      } else { b.wPrev[i * 2] = NaN; }
    }
    if (near) this.skidLvl = Math.max(this.skidLvl, Math.min(1, slip / 30));
    // la tôle racle : c'est là, et seulement là, que naissent les étincelles
    this.gNow = Math.abs(b.d) < 7 ? 0 : this.gAt(b.s, b.d);
    if (b.scr > 3 && near) {
      b.eSp += dt * Math.min(130, b.scr * 7);
      const a = this.toWorld(b.scrS, b.scrD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
      while (b.eSp > 1) { b.eSp -= 1; this.spark(a.x + (this.rnd() - 0.5) * 0.5, b.scrY + 0.02, a.z + (this.rnd() - 0.5) * 0.5, v.vx * 0.6, v.vz * 0.6, 2.5 + b.scr * 0.12); }
      this.scrapeLvl = Math.max(this.scrapeLvl, Math.min(1, b.scr / 22));
      if (b.upY < 0.2) { dm.roof = Math.min(0.24, dm.roof + dt * b.scr * 0.004); dm.any = true; if (dm.glass < 2 && b.scr > 6) { this.vitresAuSol(b); this.glassBurst(a.x, 0.5, a.z, v.vx, v.vz, 40, 3); } }
      // la tôle qui frotte le sol ou un mur se raye
      { const q = this.local(b, b.scrD, b.scrY, b.scrS, this._loc || (this._loc = [0, 0, 0])); this.rayure(b, q[0], q[1], q[2], 0.35, dt * b.scr * 0.05); }
    }
    // fuite : un filet sombre tant que ça roule, une flaque qui s'étale à l'arrêt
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
  // Emprises qui se recouvrent → normale et point de contact en trois dimensions (X = d, Y = hauteur, Z = s).
  contact(A, B) {
    const L = this._cl, n = this._cn = contacts(A, B, L, 6);
    if (!n) return null;
    const c = this._c, m = L[0];
    c.px = m.px; c.py = m.py; c.pz = m.pz; c.nx = m.nx; c.ny = m.ny; c.nz = m.nz; c.depth = m.depth;
    // entre deux voitures sur leurs roues, l'effort passe à hauteur de pare-chocs, sous le centre de gravité : le nez plonge, l'arrière se déleste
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
          if (sev < SERIEUX) { this.soft(null, h, sev, B); continue; }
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
          if (sev < SERIEUX) { this.soft(c, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.carambolages++;
        this.impact(A, this.bodyOf(c), h);
      }
      // >>> CARREFOUR voitures qui traversent le boulevard
      for (let ci = 0; ci < w.cross.length; ci++) {
        const c = w.cross[ci];
        if (c.body || Math.abs(c.s - A.s) > 6 || Math.abs(c.d - A.d) > 6) continue;
        const K = this.kin(this.kinN++); this.kinN--;
        K.cs = K.s = c.s; K.cd = K.d = c.d; K.yaw = c.yaw; K.vs = 0; K.vd = c.cur * c.dir;
        const touche = obb(A, K, h);
        K.vd = 0;
        if (!touche) continue;
        if (kinA) {
          const sev = A.vs * h.nx + (A.vd - c.cur * c.dir) * h.ny;
          if (sev < SERIEUX) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        if (A !== pb) this.stats.carambolages++;
        this.impact(A, this.bodyOfCross(c), h);
      }
      // <<< CARREFOUR
      for (let pi = 0; pi < park.length; pi++) {
        const k = park[pi];
        if (Math.abs(k.s - A.s) > 6 || Math.abs(k.d - A.d) > 6 || this.parkedGone.has(Math.round((k.s - 3.3) / 6.6))) continue;
        const K = this.kinOfParked(k); this.kinN--;
        if (!obb(A, K, h) || !this.touch(A, K)) continue;
        if (kinA) {
          const sev = A.vs * h.nx + A.vd * h.ny;
          if (sev < SERIEUX) { this.soft(null, h, sev, null); continue; }
          this.playerDyn = true; this.tDyn = 0;
        }
        this.impact(A, this.bodyOfParked(k), h);
      }
    }
    // un conducteur qui n'a pas pu s'arrêter percute une épave immobile, ou la voiture du joueur à l'arrêt
    for (let ci = 0; ci < w.traffic.length; ci++) {
      const c = w.traffic[ci];
      if (c.body || c.cur < 0.6) continue;
      for (let bi = -1; bi < this.bodies.length; bi++) {
        const B = bi < 0 ? (this.playerDyn && pb.sleep ? pb : null) : this.bodies[bi];
        if (!B || !B.sleep || Math.abs(c.s - B.s) > 6 || Math.abs(c.d - B.d) > 6 || B.cy - B.eY > 1.5) continue;
        const K = this.kinOf(c); this.kinN--;
        if (!obb(K, B, h) || !this.touch(K, B)) continue;
        this.impact(this.bodyOf(c), B, h);
        this.stats.carambolages++;
        break;
      }
    }
    // >>> CARAMBOLAGE
    // deux voitures encore intactes : celle qui n'a pas vu la file piler percute celle de devant, et la réaction en chaîne remonte la file.
    // Sans élan (file à l'arrêt derrière une épave ou à un feu), celle de derrière bute simplement : deux voitures intactes ne se chevauchent jamais.
    {
      const T = w.traffic, accident = this.playerDyn || this.urgT > this.tSim - 6;
      for (let i = 0; i < T.length; i++) {
        const c = T[i];
        if (c.body || Math.abs(c.s - pb.s) > 260) continue;
        for (let k = i + 1; k < T.length; k++) {
          const o = T[k];
          if (o.body || o.dir !== c.dir || Math.abs(o.s - c.s) > 4.95 || Math.abs(o.d - c.d) > 1.9) continue;
          const derriere = (c.s - o.s) * c.dir > 0 ? o : c, devant = derriere === o ? c : o;
          // (hors accident aussi : une voiture qui en emboutit une autre franchement, la police qui se rabat, ça fait un vrai choc)
          if ((accident && derriere.cur - devant.cur >= 1.5) || derriere.cur - devant.cur >= 3) {
            const K1 = this.kinOf(derriere), K2 = this.kinOf(devant); this.kinN -= 2;
            if (!obb(K1, K2, h) || !this.touch(K1, K2)) continue;
            this.impact(this.bodyOf(derriere), this.bodyOf(devant), h);
            this.stats.carambolages++;
            break;
          }
          // (dans la même file seulement, et sans saut visible : la voiture de derrière recule de quelques centimètres par pas)
          if (Math.abs(o.d - c.d) < 1.0) { derriere.s -= Math.min(4.95 - Math.abs(o.s - c.s), 8 * this.dtCur) * derriere.dir; derriere.cur = Math.min(derriere.cur, devant.cur); }
        }
      }
    }
    // une voiture du boulevard et une qui traverse se rencontrent au carrefour (l'une n'a pas vu l'autre) : c'est un choc, pas une traversée
    for (const x of w.cross) {
      if (x.body || Math.abs(x.s - pb.s) > 260) continue;
      for (const c of w.traffic) {
        if (c.body || Math.abs(c.s - x.s) > 4.4 || Math.abs(c.d - x.d) > 4.4) continue;
        const K1 = this.kinOf(c), K2 = this.kin(this.kinN++), f = x.dir > 0 ? 1 : -1; this.kinN -= 2;
        K2.cs = K2.s = x.s; K2.cd = K2.d = x.d; K2.yaw = x.yaw; K2.vs = 0; K2.vd = 0; K2.shape = x.shape; K2.R[0] = K2.R[8] = 0; K2.R[2] = f; K2.R[6] = -f;
        if (!obb(K1, K2, h) || !this.touch(K1, K2)) continue;
        this.impact(this.bodyOf(c), this.bodyOfCross(x), h);
        this.stats.carambolages++;
        break;
      }
    }
    // une voiture qui traverse le carrefour n'a pas pu s'arrêter : elle percute une épave immobile, ou la voiture du joueur à l'arrêt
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
        this.stats.carambolages++;
        break;
      }
    }
    // <<< CARAMBOLAGE
  }

  bodyOf(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = c.cur * c.dir; b.ref = c; b.paint = c.paint; b.wheel = c.wheel; b.parJoueur = c.parJoueur;      // POINTS : la voiture accrochée par le joueur le reste en épave
    setUpright(b, c.dir > 0 ? 0 : Math.PI);
    if (c.yaw) setUpright(b, (c.dir > 0 ? 0 : Math.PI) + c.yaw);      // CAP : l'épave part avec le cap qu'avait la voiture
    c.body = b; c.lane = 99; this.bodies.push(b);
    return b;
  }
  // >>> CARREFOUR
  bodyOfCross(c) {
    const b = this.mkBody('trafic', c.shape);
    b.s = c.s; b.d = c.d; b.vs = 0; b.vd = c.cur * c.dir; b.paint = c.paint; b.wheel = c.wheel; b.parJoueur = c.parJoueur;
    setUpright(b, c.yaw);
    c.body = b; this.bodies.push(b);
    return b;
  }
  // <<< CARREFOUR
  bodyOfParked(k) {
    const b = this.mkBody('garee', k.shape);
    b.s = k.s; b.d = k.d; b.paint = k.paint; b.parkK = Math.round((k.s - 3.3) / 6.6);
    setUpright(b, Math.PI);
    this.parkedGone.add(b.parkK); this.parkS = -1e9; this.bodies.push(b);
    return b;
  }

  // Frôlement : on reste aux commandes, les deux voitures se repoussent dans une gerbe d'étincelles.
  soft(c, h, sev, B) {
    const p = this.world.p, pb = this.pb;
    p.s -= h.nx * (h.depth + 0.01); p.d -= h.ny * (h.depth + 0.01);
    const s = Math.max(0, sev);
    p.v = Math.max(0, p.v - s * 0.5 * Math.abs(h.nx) - 0.6 * this.dtCur * p.v * 0.2);
    p.yaw = enrouler(p.yaw - h.ny * Math.min(0.05, 0.012 + s * 0.01));
    if (c && c.dir > 0 && Math.abs(h.ny) > 0.7 && s > 0.9 && p.v > 12) {
      // accrochage appuyé à grande vitesse : l'autre voiture décroche et part en tête-à-queue
      const X = this.bodyOf(c), off = clamp(h.px - c.s, -2, 2);
      X.vd += h.ny * (1.6 + s * 0.8);
      X.w[1] += (off * h.ny || (this.rnd() - 0.5)) * (0.75 + s * 0.22);
      X.age = 0.2;
      this.dent(X, h.py > X.d ? 0.95 : -0.95, 0.62, clamp(h.px - X.s, -2, 2), 0.05 + s * 0.012, 0.45);
      this.dent(pb, h.ny > 0 ? 0.95 : -0.95, 0.62, clamp(h.px - pb.s, -2, 2), 0.03 + s * 0.008, 0.40);
      this.stats.serieux++;
      if (this.onImpact) this.onImpact(pb, X, 5 + s * 2.5, true);              // POINTS
      this.slowTarget = 0.24; this.slowHold = Math.max(this.slowHold, 2.4);
      this.noise('choc', 0.35);
      this.shot({ s: h.px, d: h.py, y: 0.6, A: pb, B: X, kind: 'cote', dir: 1, sev: 9, side: h.ny > 0 ? -1 : 1 }, 0.05);
      { const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
        for (let i = 0; i < 26; i++) this.spark(a.x, 0.40 + this.rnd() * 0.45, a.z, v.vx * 0.8, v.vz * 0.8, 5 + s * 1.5); }
      c = null;
    }
    if (c) { c.cur = Math.max(0, c.cur + s * 0.35 * h.nx * c.dir); c.d += h.ny * 0.03; c.parJoueur = performance.now(); }      // POINTS : un simple accrochage suffit, ce qu'elle percute ensuite compte
    if (B && !B.sleep) { B.vs += h.nx * s * 0.3; B.vd += h.ny * s * 0.3; B.parJoueur = performance.now(); }
    if (this.tReal - this.softT > 0.035) {
      this.softT = this.tReal;
      const a = this.toWorld(h.px, h.py, this._b), v = this.velWorld(a.th, pb.vs, pb.vd, this._v);
      const n = 2 + Math.floor(Math.min(6, p.v * 0.12));
      for (let i = 0; i < n; i++) this.spark(a.x, 0.45 + this.rnd() * 0.35, a.z, v.vx * 0.6, v.vz * 0.6, 3 + s);
      this.shakeReq = Math.max(this.shakeReq, 0.012 + s * 0.006);
      const c0 = Math.cos(pb.yaw), s0 = Math.sin(pb.yaw);
      const lxS = clamp(-(h.px - pb.s) * s0 + (h.py - pb.d) * c0, -0.95, 0.95), lzS = clamp((h.px - pb.s) * c0 + (h.py - pb.d) * s0, -2.3, 2.3);
      this.dent(pb, lxS, 0.62, lzS, 0.010 + s * 0.005, 0.30, 0.07);
      this.rayure(pb, lxS >= 0 ? 0.95 : -0.95, 0.50 + this.rnd() * 0.25, lzS, 0.6 + p.v * 0.02, 0.15 + s * 0.08);
      this.scrapeLvl = Math.max(this.scrapeLvl, 0.35 + s * 0.1);
    }
  }

  impact(A, B, h) {
    const c = this.contact(A, B);
    if (!c) return;
    const pb = this.pb, L = this._cl, nc = this._cn;
    let nx = c.nx, ny = c.ny, nz = c.nz;
    const rvs = B.vs - A.vs, rvd = B.vd - A.vd, sev0 = -(rvd * nx + (B.vy - A.vy) * ny + rvs * nz);
    // une épave immobile qu'on touche doucement sert d'appui sans se réveiller : c'est ce qui laisse un tas de tôle se poser pour de bon
    const appui = B.sleep && sev0 < 1.2;
    // >>> CARAMBOLAGE une caisse immobilisée par le garde-fou de repos (desserre) ne se réveille que sur un vrai choc ; c'est l'autre qui s'écarte
    if (sev0 >= 1.2) { A.gele = false; B.gele = false; }
    else if (A.gele && A.sleep) { if (!B.sleep) this.impact(B, A, h); return; }
    // <<< CARAMBOLAGE
    A.sleep = false;
    if (!appui) B.sleep = false;
    if (sev0 > 0.6) { A.still = 0; B.still = 0; }
    // on sépare les deux caisses jusqu'à ce que les tôles se touchent sans se traverser, chacune selon sa masse
    const corr = c.depth + 0.003, ka = appui ? 1 : B.m / (A.m + B.m), kb = 1 - ka;
    A.d -= c.nx * corr * ka; A.y -= c.ny * corr * ka; A.s -= c.nz * corr * ka;
    B.d += c.nx * corr * kb; B.y += c.ny * corr * kb; B.s += c.nz * corr * kb;
    if (appui) {
      let sv = resolveFixe(A, nx, ny, nz, c.px, c.py, c.pz, 0, 0.5, Infinity);
      for (let i = 1; i < nc; i++) { const q = L[i]; sv = Math.max(sv, resolveFixe(A, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.5, Infinity)); }
      derive(A);
      return;
    }
    // un nez plonge sous l'autre caisse, ou lui monte dessus : la normale s'incline, plus ou moins selon le hasard du contact.
    // C'est ce qui soulève une voiture, la fait monter sur l'autre, ou la laisse à plat : deux chocs de suite ne se ressemblent pas.
    if (Math.abs(ny) < 0.2 && sev0 > 8 && A.upY > 0.85 && B.upY > 0.85) {
      const k = Math.min(0.46, 0.05 + (sev0 - 8) * 0.012), u = this.rnd();
      ny = (u < 0.58 ? 1 : u < 0.86 ? -1 : 0) * k * (0.30 + this.rnd() * 0.70);
      const q = 1 / Math.hypot(nx, ny, nz); nx *= q; ny *= q; nz *= q;
    }
    // >>> CARAMBOLAGE une voiture lancée qui arrive sur une épave presque arrêtée : plus d'une fois sur trois son nez grimpe sur la tôle, et elle monte sur le tas
    if (Math.abs(c.ny) < 0.2 && sev0 > 9 && A.upY > 0.85 && B.upY > 0.85) {
      const va = Math.hypot(A.vs, A.vd), vb = Math.hypot(B.vs, B.vd);
      const X = va > vb + 7 && vb < 5 ? A : vb > va + 7 && va < 5 ? B : null;
      if (X && this.rnd() < 0.40) {
        ny = (X === A ? -1 : 1) * (0.30 + this.rnd() * 0.24); nx = c.nx; nz = c.nz;
        const q = Math.sqrt(1 - ny * ny) / (Math.hypot(nx, nz) || 1); nx *= q; nz *= q;
        this.stats.montees = (this.stats.montees || 0) + 1;
      }
    }
    // <<< CARAMBOLAGE
    const e0 = energy(A) + energy(B), vyA = A.vy, vyB = B.vy;
    const sev = resolve(A, B, nx, ny, nz, c.px, c.py, c.pz, 0.05 + 0.22 * Math.exp(-Math.max(sev0, 0) / 5), 0.45);
    // les autres points de contact : là aussi les tôles cessent de se rapprocher
    for (let i = 1; i < nc; i++) { const q = L[i]; resolve(A, B, q.nx, q.ny, q.nz, q.px, q.py, q.pz, 0, 0.45); }
    derive(A); derive(B);
    if (sev <= 0) return;
    // le gain de vitesse verticale suit la violence du choc : rien à 30 km/h, un vrai envol à 200
    { const cap = Math.abs(c.ny) > 0.8 ? clamp(sev * 0.12, 1.5, 5) : clamp(sev * 0.19 - 0.4, 1.0, 10.5);
      if (A.vy > Math.max(vyA, 0) + cap) A.vy = Math.max(vyA, 0) + cap;
      if (B.vy > Math.max(vyB, 0) + cap) B.vy = Math.max(vyB, 0) + cap; }
    // frappée de côté, une voiture part en glissade : ses pneus peuvent accrocher et la coucher, ou la laisser partir en toupie
    if (sev > 7) for (const X of [A, B]) {
      const vl = Math.abs(-X.vs * Math.sin(X.yaw) + X.vd * Math.cos(X.yaw));
      if (vl > 5.5 && X.upY > 0.8 && this.rnd() < clamp((vl - 5.5) / 13, 0.12, 0.8)) X.dig = Math.max(X.dig, 0.22 + this.rnd() * 0.33);
    }
    const dE = Math.max(0, e0 - energy(A) - energy(B));
    const near = Math.abs(A.s - pb.s) < 60;
    this.stats.chocs++; this.stats.maxSev = Math.max(this.stats.maxSev, sev);
    if (this.onImpact) this.onImpact(A, B, sev, near);                      // POINTS
    // les tôles glissent l'une contre l'autre : des rayures sur les deux, aussi longues que la glissade
    { const vn = rvd * c.nx + (B.vy - A.vy) * c.ny + rvs * c.nz, td = rvd - vn * c.nx, ty = (B.vy - A.vy) - vn * c.ny, ts = rvs - vn * c.nz, vt = Math.hypot(td, ty, ts);
      if (vt > 2.5) {
        const q = this._loc || (this._loc = [0, 0, 0]), len = clamp(vt * 0.06, 0.3, 1.6), k = clamp(vt * 0.035, 0.08, 0.6);
        this.local(A, c.px, c.py, c.pz, q); this.rayure(A, q[0] >= 0 ? 0.95 : -0.95, q[1], q[2], len, k);
        this.local(B, c.px, c.py, c.pz, q); this.rayure(B, q[0] >= 0 ? 0.95 : -0.95, q[1], q[2], len, k);
      } }
    if (sev < 1.2) return;
    A.crashT = 0; B.crashT = 0;
    A.nDes = 0; B.nDes = 0;      // CARAMBOLAGE : un vrai choc, le garde-fou de repos (desserre) repart de zéro
    // l'énergie perdue froisse la tôle des deux voitures
    const sa = this.crush(A, c.px, c.py, c.pz, -nx, -ny, -nz, dE * 0.5, sev), sb = this.crush(B, c.px, c.py, c.pz, nx, ny, nz, dE * 0.5, sev);
    // la tôle marque aussi aux autres points de contact
    if (sev > 4) for (let i = 1; i < nc && i < 4; i++) { const q = L[i]; if (Math.hypot(q.px - c.px, q.py - c.py, q.pz - c.pz) < 0.7) continue; this.dentAt(A, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); this.dentAt(B, q.px, q.py, q.pz, clamp(sev * 0.004, 0.02, 0.09)); }
    // les caisses écrasées se rapprochent d'autant : la tôle enfoncée laisse entrer ce qui l'a enfoncée, sans vide ni traversée
    if (sa > 0) { A.d += nx * sa; A.s += nz * sa; derive(A); }
    if (sb > 0) { B.d -= nx * sb; B.s -= nz * sb; derive(B); }
    if (!near) return;
    // effets au point de contact
    const a = this.toWorld(c.pz, c.px, this._b);
    const v = this.velWorld(a.th, (A.vs + B.vs) * 0.5, (A.vd + B.vd) * 0.5, this._v);
    const cx = a.x, cz = a.z, cy = c.py;
    this.gNow = this.gAt(c.pz, c.px);
    // >>> EFFETS tout ce que projette le choc (voir choc()) : éclair, gerbe, verre, peinture, poussière, débris reconnaissables, liquides
    this.choc(A, B, c.pz, c.px, cy, nz, nx, sev, rvs + sev0 * nz, rvd + sev0 * nx);
    if (sev >= 15 && this.playerDyn && !this.accGros) { this.accGros = true; this.stats.gros++; }
    // <<< EFFETS
    this.shakeReq = Math.max(this.shakeReq, clamp(sev * 0.012, 0.03, 0.30));
    this.noise('choc', clamp(sev / 28, 0.2, 1));
    if (sev >= SERIEUX) this.stats.serieux++;
    // >>> CARAMBOLAGE tant que ça tape encore autour du joueur, l'accident n'est pas fini (voir chaineVive())
    if (sev >= SERIEUX) this.tChoc = this.tReal;
    // <<< CARAMBOLAGE
    const joueur = A === pb || B === pb;
    if (sev >= RALENTI && (joueur || this.cam.on)) {
      this.slowTarget = sev > 20 ? 0.16 : 0.21;
      this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.06, 1.5, 3.6));
      // >>> CAMÉRAS les gros chocs sont tenus plus longtemps, et plus profond ; un choc entre deux autres voitures, moins
      if (sev > 30) this.slowTarget = 0.135;
      if (joueur) this.slowHold = Math.max(this.slowHold, clamp(1.2 + sev * 0.078, 1.5, 4.5));
      else if (this.slowHold < 1.0 + sev * 0.045) this.slowHold = Math.min(this.slowHold + 0.6, clamp(1.0 + sev * 0.045, 1.2, 2.6));
      // <<< CAMÉRAS
      this.calm = 0; this.redresse = false; pb.free = false;
      if (joueur || (this.cam.on && sev >= 7)) {      // AUTRES : seuil abaissé de 9 à 7, la caméra va voir plus souvent les chocs des autres voitures
        const O = A === pb ? B : A;
        let kind = 'suite';
        if (joueur && !this.cam.on) {
          const lz = (c.pz - pb.s) * Math.cos(pb.yaw) + (c.px - pb.d) * Math.sin(pb.yaw);
          kind = (!O.ref && O.kind === 'trafic' && jctDist(c.pz) < 20) ? 'carrefour' : Math.abs(lz) < 1.2 ? 'cote' : O.kind === 'garee' ? 'garee' : (O.ref && O.ref.dir < 0 && lz > 0) ? 'frontal' : (O.ref && O.ref.cur < 2 && lz > 0) ? 'file' : 'arriere';
        }
        // >>> CAMÉRAS un choc entre deux autres voitures se filme dans leur sens de marche à elles
        if (!joueur) { this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: A.vs + B.vs >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, Math.hypot(pb.vs, pb.vd) < 4 ? 1.2 : 1.6); return; }
        // <<< CAMÉRAS
        this.shot({ s: c.pz, d: c.px, y: c.py, A, B, kind, dir: pb.vs + this.world.p.v >= 0 ? 1 : -1, sev, side: c.px > 1.2 ? -1 : 1 }, joueur ? 0.9 : 1.2);
      }
    }
  }

  // Coupe de caméra : un angle dédié au choc. minGap : temps réel minimal depuis la coupe précédente.
  shot(info, minGap) {
    // >>> CAMÉRAS le plus gros choc de la séquence a droit à son angle, même juste après une coupe ; un long carambolage a droit à plus de plans ;
    // on ne quitte pas un plan pris en avance avant son choc, ni les deux voitures qu'on regarde déjà, ni une pièce qu'on vient de prendre
    const C = this.cam, gros = C.on && info.sev >= 13 && info.sev > C.sevMax * 1.15 && !C.heroVu && info.kind !== 'arrivee';
    if (C.on && (C.since < (gros ? 0.5 : Math.max(minGap, 0.9)) || this.nCuts >= (gros ? 14 : 10))) return;
    if (C.on && !gros) {
      const T = C.temoin;
      if (T) { const a = T.A.body || T.A, b = T.B.body || T.B; if ((T.avant && !T.choc) || ((info.A === a || info.A === b || info.B === a || info.B === b) && T.t < 2.2)) return; }
      if (C.suit && C.suit.on && C.suit.t < 0.7) return;
    }
    // <<< CAMÉRAS
    const was = this.cam.on;
    if (!was) this.nCuts = 0;
    this.nCuts++;
    if (this.cam.cut(info)) { this.stats.coupes++; if (!was) this.stats.ralentis++; }
    else if (!was && this.slowHold > 0 && this.ts > 0.9) this.stats.ralentis++;
  }

  paintOf(b) { return b === this.pb ? [0.004, 0.165, 0.155] : (CAR_PAINTS[b.paint] || [0.2, 0.2, 0.2]); }

  // Enfoncement local (repère de la voiture) : au plus MAX_DENTS ; un coup qui tombe dans une cuvette existante (à la mesure de leurs
  // tailles) la creuse, ailleurs il en fait une nouvelle. Pleine, la liste perd la moins profonde.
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

  // Petit enfoncement au point P (repère de la route) de la voiture X.
  dentAt(X, px, py, pz, depth) {
    const R = X.R, dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    this.dent(X, clamp(R[0] * dx + R[3] * dy + R[6] * dz, -0.95, 0.95), clamp(R[1] * dx + R[4] * dy + R[7] * dz + HC, 0.2, 1.3), clamp(R[2] * dx + R[5] * dy + R[8] * dz, -2.3, 2.3), depth, 0.14, 0.14);
  }
  // Point P (repère de la route : d, y, s) dans le repère de la voiture X (origine au sol sous son centre).
  local(X, px, py, pz, out) {
    const R = X.R, dx = px - X.d, dy = py - X.y, dz = pz - X.s;
    out[0] = R[0] * dx + R[3] * dy + R[6] * dz; out[1] = R[1] * dx + R[4] * dy + R[7] * dz + HC; out[2] = R[2] * dx + R[5] * dy + R[8] * dz;
    return out;
  }
  // Vitre i (0 pare-brise, 1 lunette, 2 gauches, 3 droites) au moins au niveau n ; vitres() : toutes.
  vitre(dm, i, n) { if (dm.win[i] < n) dm.win[i] = n; if (dm.glass < n) dm.glass = n; dm.any = true; }
  vitres(dm, n) { for (let i = 0; i < 4; i++) this.vitre(dm, i, n); }
  // Une voiture couchée ou retournée qui touche le sol : les vitres du côté qui frotte tombent, toutes se fendent.
  vitresAuSol(X) {
    const dm = X.dm, up = X.R[3];            // composante verticale de l'axe latéral : couchée sur le flanc si elle est grande
    if (Math.abs(up) > 0.65) { this.vitre(dm, up < 0 ? 3 : 2, 2); this.vitre(dm, 0, 1); this.vitre(dm, 1, 1); }
    else { this.vitres(dm, 1); this.vitre(dm, 2, 2); this.vitre(dm, 3, 2); }
  }
  // La serrure d'une portière (0 gauche, 1 droite) lâche : la porte s'entrouvre et part avec l'élan de la caisse.
  ouvrePorte(X, i, w) {
    const dm = X.dm;
    if (dm.parts.doors[i] || dm.porteOn[i]) return;
    dm.porteOn[i] = 1; dm.porte[i] = 0.04; dm.porteW[i] = w; dm.any = true;
  }
  // Le capot se déverrouille : son nez se soulève, le vent et les cahots le font battre.
  ouvreCapot(X, w) {
    const dm = X.dm;
    if (dm.parts.hood || dm.capotOn) return;
    dm.capotOn = 1; dm.capot = 0.03; dm.capotW = w; dm.any = true;
  }
  // Portes et capot déverrouillés : chacun pivote sur sa charnière sous l'effet de ce que subit la caisse (freinage, choc, virage,
  // toupie, pesanteur selon qu'elle est droite ou couchée) et, pour le capot, du vent de la course. Une porte qui claque en butée trop fort
  // s'arrache ; un capot qui bat à grande vitesse finit par s'envoler.
  ouvrants(b, dt) {
    const dm = b.dm;
    if (!dm.porteOn[0] && !dm.porteOn[1] && !dm.capotOn) { b.pv0 = b.vd; b.pv1 = b.vy; b.pv2 = b.vs; return; }
    const R = b.R, idt = dt > 1e-5 ? 1 / dt : 0;
    // accélération de la caisse (repère de la route), puis force ressentie par une pièce libre : -accélération + pesanteur
    const ad = ((b.vd - (b.pv0 ?? b.vd)) * idt), ay = ((b.vy - (b.pv1 ?? b.vy)) * idt), as = ((b.vs - (b.pv2 ?? b.vs)) * idt);
    b.pv0 = b.vd; b.pv1 = b.vy; b.pv2 = b.vs;
    const fd = clamp(-ad, -150, 150), fy = clamp(-ay - G, -150, 150), fs = clamp(-as, -150, 150);
    const fx = R[0] * fd + R[3] * fy + R[6] * fs, fyl = R[1] * fd + R[4] * fy + R[7] * fs, fz = R[2] * fd + R[5] * fy + R[8] * fs;
    const wy = R[1] * b.w[0] + R[4] * b.w[1] + R[7] * b.w[2];            // lacet dans le repère de la voiture : la toupie projette les portes
    const sp = Math.hypot(b.vs, b.vd), u = Math.max(0, R[2] * b.vd + R[5] * b.vy + R[8] * b.vs);   // vitesse vers l'avant de la voiture
    for (let i = 0; i < 2; i++) {
      if (!dm.porteOn[i]) continue;
      if (dm.parts.doors[i]) { dm.porteOn[i] = 0; continue; }
      const sd = i ? 1 : -1, a = dm.porte[i], ca = Math.cos(a), sa = Math.sin(a);
      // centre de la porte (0,56 m de la charnière) ; tangente du sens d'ouverture
      const rx = sd * (0.92 + 0.56 * sa), rz = 0.70 - 0.56 * ca;
      const ft = (fx + wy * wy * rx) * sd * ca + (fz + wy * wy * rz) * sa;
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
    if (dm.capotOn) {
      if (dm.parts.hood) dm.capotOn = 0;
      else {
        const a = dm.capot, ca = Math.cos(a), sa = Math.sin(a);
        // le vent s'engouffre sous le nez ouvert ; la turbulence le fait battre
        const air = u * u * (0.012 + 0.06 * sa) * ca + (u > 6 ? (this.rnd() - 0.5) * u * u * 0.05 : 0);
        const ft = fyl * ca - fz * sa;
        let w = dm.capotW + (ft * 1.29 + air - dm.capotW * 1.2) * dt;
        let na = a + w * dt;
        if (na < 0) { na = 0; w = -w * 0.35; }
        if (na > 1.1) {
          na = 1.1;
          if (w > 5 && u > 14 && this.rnd() < 0.35) { this.detach(b, 2, 0); dm.capotOn = 0; dm.capot = 0; }
          w = -w * 0.3;
        }
        if (dm.capotOn) { dm.capot = na; dm.capotW = w; }
      }
    }
  }
  // La tôle frotte au point local (lx, ly, lz) d'un flanc : une bande de rayures, qui s'allonge tant que ça frotte.
  rayure(X, lx, ly, lz, len, k) {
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
  // L'énergie E (joules) absorbée par la voiture X, frappée au point P dans la direction (fx, fy, fz).
  // Renvoie le raccourcissement gagné le long de son axe (pour rapprocher les caisses).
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
        if (sev > 3) dm.lamps |= lx < -0.25 ? 4 : lx > 0.25 ? 8 : 12;            // les phares du côté du choc
        if (dm.front > 0.09 && this.rnd() < 0.6) this.ouvreCapot(X, 1.5 + this.rnd() * 3 + sev * 0.12);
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
      // enfoncement latéral : large, à hauteur de portière
      const side = lx >= 0 ? 0.95 : -0.95;
      let w0 = 0;
      for (const q of dm.dents) if (Math.abs(q.x - side) < 0.1 && Math.abs(q.z - lz) < 0.8) w0 = Math.max(w0, q.w);
      const w1 = Math.min(0.34, Math.sqrt(w0 * w0 + 2 * E / KSIDE));
      this.dent(X, side, clamp(ly, 0.45, 0.80), lz, w1, 1.15, 0.34);
      gain = (w1 - w0) * Math.abs(nlx) * 0.8;
    }
    // un coup local en plus, pour le détail
    if (sev > 2.5) this.dent(X, lx, ly, lz, clamp(sev * 0.005, 0.02, 0.11), 0.16, 0.16);
    for (let i = 0; i < 4; i++) if (sev > 8 && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 0.85) dm.wheels[i] = Math.max(dm.wheels[i], clamp((sev - 8) / 13, 0.25, 1));
    // les vitres cassent là où ça tape : un flanc perd les siennes, un nez fend le pare-brise, un arrière la lunette ; les très gros chocs
    // tordent la caisse et fendent tout
    if (sev > 7) {
      const sd = lx >= 0 ? 3 : 2;
      if (Math.abs(lx) > 0.6 && Math.abs(lz) < 1.8) this.vitre(dm, sd, sev > 13 ? 2 : 1);
      if (lz > 0.9 || (ly > 0.95 && lz > -0.2)) this.vitre(dm, 0, 1);
      if (lz < -1.2 || (ly > 0.95 && lz < 0.2)) this.vitre(dm, 1, 1);
      if (sev > 19) { this.vitres(dm, 1); if (Math.abs(lx) > 0.6) this.vitre(dm, sd, 2); }
      if (sev > 28) this.vitres(dm, 2);
    }
    if (sev > 6.5 && lz > 1.7 && dm.bumpF === 0) { dm.bumpF = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangF = lx >= 0 ? 1 : -1; dm.tF = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, 1); }
    // ce qui part pour de bon : une roue prise dans le choc, le capot d'un nez enfoncé, le coffre, une portière, un rétroviseur
    { const P = dm.parts, lat = Math.abs(nlx) > 0.6 && Math.abs(nlz) <= 0.55;
      if (sev > 11) for (let i = 0; i < 4; i++) if (!P.wheels[i] && Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) < 1.0 && this.rnd() < clamp((sev - 11) / 24, 0.12, 0.7)) this.detach(X, 1, i);
      if (lz > 1.2 && dm.front > 0.28 && !P.hood && this.rnd() < 0.5) this.detach(X, 2, 0);
      if (lz < -1.2 && dm.rear > 0.17 && !P.trunk && this.rnd() < 0.45) this.detach(X, 3, 0);
      // portière : un coup franc la défonce et la serrure lâche (elle s'ouvre et bat) ; seul un coup très violent l'arrache
      if (lat) {
        const sd = lx >= 0 ? 1 : 0;
        if (sev > 6 && Math.abs(lz) < 1.4) {
          if (sev > 16 && this.rnd() < 0.4) this.detach(X, 4, sd);
          else if (this.rnd() < 0.65) this.ouvrePorte(X, sd, (this.rnd() - 0.3) * 2);
        }
        if (sev > 2.5 && this.rnd() < 0.7) this.detach(X, 6, sd);
      } else {
        if (sev > 14 && this.rnd() < 0.35) this.detach(X, 6, this.rnd() < 0.5 ? 0 : 1);
        // un gros choc de face ou par l'arrière voile la caisse : une porte peut se débloquer
        if (sev > 11 && this.rnd() < 0.3) this.ouvrePorte(X, this.rnd() < 0.5 ? 0 : 1, 0.5 + this.rnd() * 1.5);
      } }
    if (sev > 6.5 && lz < -1.7 && dm.bumpR === 0) { dm.bumpR = clamp(0.3 + sev * 0.03, 0.4, 1); dm.hangR = lx >= 0 ? 1 : -1; dm.tR = 0.5 + this.rnd() * 2.4; if (sev > 20) this.dropBumper(X, -1); }
    // >>> EFFETS un moteur enfoncé ou un réservoir écrasé peut prendre feu (voir allume())
    this.allume(X, sev, lz);
    // <<< EFFETS
    return Math.max(0, gain) * 0.9;
  }

  // Le pare-chocs se détache : une vraie pièce chromée qui tournoie et retombe.
  dropBumper(X, end) {
    if (end > 0) X.dm.bumpF = 2; else X.dm.bumpR = 2;
    this.detach(X, 5, end > 0 ? 0 : 1, true);
  }
  // Une pièce quitte la voiture X : roue (1), capot (2), coffre (3), porte (4), pare-chocs (5), rétroviseur (6). idx : laquelle.
  detach(X, kind, idx, deja = false) {
    const dm = X.dm, P = dm.parts, R = X.R, pb = this.pb;
    dm.any = true;
    if (kind === 1) { if (P.wheels[idx]) return; P.wheels[idx] = 1; X.wOff[idx] = 1; this.stats.roues++; }
    else if (kind === 2) { if (P.hood) return; P.hood = 1; }
    else if (kind === 3) { if (P.trunk) return; P.trunk = 1; }
    else if (kind === 4) { if (P.doors[idx]) return; P.doors[idx] = 1; }
    else if (kind === 6) { if (P.mirrors[idx]) return; P.mirrors[idx] = 1; }
    else if (kind === 5 && !deja) { if ((idx ? dm.bumpR : dm.bumpF) > 1.5) return; if (idx) dm.bumpR = 2; else dm.bumpF = 2; }
    this.stats.pieces++;
    if (Math.abs(X.s - pb.s) > 110) return;
    // centre de la pièce dans le repère de la voiture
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
    // vitesse du point d'attache, plus l'élan qui l'arrache : vers l'extérieur, et vers le haut pour un capot pris par le vent
    let vd = X.vd + w[1] * rz - w[2] * ry, vy = X.vy + w[2] * rx - w[0] * rz, vs = X.vs + w[0] * ry - w[1] * rx;
    const ox = kind === 2 || kind === 3 || kind === 5 ? 0 : Math.sign(cx), sp = Math.hypot(X.vs, X.vd);
    const out = (kind === 1 ? 2.5 + this.rnd() * 4.5 : 1 + this.rnd() * 2.5), up = kind === 2 ? 2.5 + Math.min(6, sp * 0.16) * this.rnd() : kind === 3 ? 2 + this.rnd() * 2.5 : 1 + this.rnd() * 3;
    vd += R[0] * ox * out + R[1] * up + (this.rnd() - 0.5) * 2; vy += R[3] * ox * out + Math.abs(R[4]) * up + 0.5; vs += R[6] * ox * out + R[7] * up + (this.rnd() - 0.5) * 2;
    if (kind === 2) { vs *= 0.72; vd *= 0.72; }                 // un capot arraché reste en arrière, il plane
    // >>> EFFETS (peinture noircie si la voiture a brûlé)
    const col = kind === 1 ? [0.03, 0.03, 0.032] : kind === 5 || kind === 6 ? [0.55, 0.56, 0.58] : this.peint(X);
    // <<< EFFETS
    const i = this.piece(kind, X.s + rz, X.d + rx, X.y + ry, vs, vy, vd, def.h[0], def.h[1], def.h[2], col[0], col[1], col[2], kind === 1 ? 2 : kind === 5 || kind === 6 ? 1 : 0.5, 40);
    if (i < 0) return;
    const D = this.D, q = X.q;
    D.q[i * 4] = q[0]; D.q[i * 4 + 1] = q[1]; D.q[i * 4 + 2] = q[2]; D.q[i * 4 + 3] = q[3];
    const sw = kind === 1 ? 4 : kind === 2 ? 5 : 7;
    D.w[i * 3] = w[0] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 1] = w[1] + (this.rnd() - 0.5) * sw; D.w[i * 3 + 2] = w[2] + (this.rnd() - 0.5) * sw;
    D.idx[i] = idx; D.own[i] = X.id; D.hero[i] = X === pb ? 1 : 0;
    D.ctr[i * 3] = cx; D.ctr[i * 3 + 1] = cy; D.ctr[i * 3 + 2] = cz;
    // >>> CAMÉRAS une roue, un capot ou un pare-chocs qui s'envole : la caméra le suivra peut-être un instant
    this.cam.pieceVue(kind, D.s[i], D.d[i], D.y[i]);
    // <<< CAMÉRAS
    if (Math.abs(X.s - pb.s) < 60) this.noise('piece', kind === 1 ? 0.3 : 0.22);
  }
  // Hauteur du sol en (s, d) : plat sur la chaussée, terrain ailleurs.
  gAt(s, d) { return d < 7.45 && d > -7.45 ? 0 : this.world.sol(s, d); }
  // >>> EFFETS des éclats de toutes tailles : une poussière de verre qui part vite et haut, des morceaux plus gros qui retombent près de la tôle
  glassBurst(x, y, z, vx, vz, n, sp) {
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, gros = this.fr() < 0.22, s = (0.5 + this.fr() * sp) * (gros ? 0.6 : 1), k = 0.7 + this.fr() * 0.3;
      this.fx(1, 0, x + (this.fr() - 0.5) * 1.3, y + this.fr() * 0.5, z + (this.fr() - 0.5) * 1.3, vx * k + Math.cos(an) * s, 0.5 + this.fr() * (gros ? 2.6 : 4.6), vz * k + Math.sin(an) * s,
        3, gros ? 0.030 + this.fr() * 0.030 : 0.009 + this.fr() * 0.017, 1, 1, 1, 1, this.fr() * 6, (this.fr() - 0.5) * 24);
    }
    this.tGlass = this.tReal;
  }
  // <<< EFFETS
  landing(b, vin) {
    b.tLand = 0.3;
    const a = this.toWorld(b.s, b.d, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v), dm = b.dm;
    const g0 = this.gNow = this.gAt(b.s, b.d);
    // une réception violente arrache ce qui dépasse : une roue, une portière, un rétroviseur, le capot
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
    // >>> EFFETS la caisse retombe : une couronne de poussière beige chassée au ras du sol, et des écailles de peinture
    { const bvx = v.vx, bvz = v.vz, nb = Math.floor(clamp(2 + vin * 0.7, 3, 9));
      for (let i = 0; i < nb; i++) {
        const g = 0.52 + this.fr() * 0.12, an = (i + this.fr()) / nb * 6.283, sp = 1.5 + vin * 0.35 + this.fr() * 2;
        this.fum(2, 1, a.x + Math.cos(an) * 1.2, g0 + 0.2, a.z + Math.sin(an) * 1.2, bvx * 0.25 + Math.cos(an) * sp, 0.3 + this.fr() * 0.6, bvz * 0.25 + Math.sin(an) * sp,
          0.9 + this.fr() * 0.8, 0.32 + this.fr() * 0.25, g * 1.06, g * 0.95, g * 0.80, 0.24, 1.6 + vin * 0.1);
      }
      this.ecailles(b, a.x, g0 + 0.3, a.z, bvx * 0.6, bvz * 0.6, Math.floor(clamp(vin * 2, 4, 20)), 2 + vin * 0.2); }
    // <<< EFFETS
    if (b.upY < 0.5) {
      this.vitresAuSol(b);
      if (b.upY < 0) dm.roof = Math.min(0.24, dm.roof + vin * 0.022);
      else this.dent(b, b.R[3] < 0 ? 0.95 : -0.95, 0.75, 0, clamp(vin * 0.03, 0.05, 0.22), 0.6);
      this.glassBurst(a.x, g0 + 0.4, a.z, v.vx, v.vz, Math.floor(clamp(vin * 9, 16, 70)), 2 + vin * 0.3);
    }
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.02, 0.02, 0.16)); this.noise('choc', clamp(vin / 14, 0.15, 0.6));
  }
  curbHit(b, vin) {
    const side = b.hitD > b.d ? 1 : -1, dm = b.dm;
    // bordure, muret ou façade pris de travers : une roue plie, parfois elle part
    if (vin > 6) { dm.any = true; for (let i = 0; i < 4; i++) if (WHEELS[i][0] * b.R[0] * side > 0 && this.rnd() < 0.6) { dm.wheels[i] = Math.max(dm.wheels[i], clamp(vin / 16, 0.25, 1)); if (vin > 9 && this.rnd() < 0.4) this.detach(b, 1, i); } }
    if (Math.abs(b.s - this.pb.s) > 60) return;
    const a = this.toWorld(b.s, b.hitD, this._b), v = this.velWorld(a.th, b.vs, b.vd, this._v);
    this.gNow = this.gAt(b.s, b.hitD);
    for (let i = 0; i < 4 + vin * 1.5; i++) this.spark(a.x, b.hitY + 0.08 + this.rnd() * 0.15, a.z, v.vx * 0.6, v.vz * 0.6, 2.5 + vin * 0.5);
    this.shakeReq = Math.max(this.shakeReq, clamp(vin * 0.012, 0.02, 0.12)); this.noise('choc', clamp(vin / 16, 0.12, 0.5));
  }

  // >>> ÉCHAPPEMENT fumée des deux sorties d'échappement de la voiture du joueur : un filet au ralenti et en croisière, des bouffées grises
  // à pleine charge (plus épaisses au démarrage et haut dans les tours), un nuage à chaque passage de rapport, et au lever de pied
  // à haut régime un claquement : une bouffée noire qui rougeoie un instant. Priorité la plus basse : elle cède la place aux fumées de crash.
  // ÉCHAPPEMENT : le bout d'une sortie (lx : -0,50 ou 0,50) tel que la voiture est dessinée : cap, roulis, tangage (la caisse s'assied à
  // l'accélération, plonge au freinage, penche en virage), hauteur (bosses, sauts). Même calcul que carMatrix (main.js). Le jet part vers
  // l'arrière de la caisse. Résultat dans out : x, y, z (monde), jx, jy, jz (direction du jet).
  tuyau(lx, out) {
    const w = this.world, p = w.p, a = this.toWorld(p.s, p.d, this._b), h = a.th + p.yaw, r = p.roll || 0, t = -(p.pitch || 0);
    const ch = Math.cos(h), sh = Math.sin(h), cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(t), sp = Math.sin(t);
    const col = (ax, ay, az) => { const y = ay * cp + az * sp, z = -ay * sp + az * cp; return [ax * ch + z * sh, y, -ax * sh + z * ch]; };
    const X = col(cr, sr, 0), Y = col(-sr, cr, 0), Z = col(0, 0, 1);
    const ly = 0.27, lz = -2.40, y0 = w.casse && w.casse.y ? w.casse.y : 0;
    out.x = a.x + X[0] * lx + Y[0] * ly + Z[0] * lz; out.y = y0 + X[1] * lx + Y[1] * ly + Z[1] * lz; out.z = a.z + X[2] * lx + Y[2] * ly + Z[2] * lz;
    out.jx = -Z[0]; out.jy = -Z[1]; out.jz = -Z[2];
    return out;
  }
  echappement(dt) {
    const w = this.world, p = w.p, ent = this.entree || {};
    if (this.playerDyn || !Number.isFinite(p.s) || this.fadePhase) { this.eEch = 0; return; }
    const gas = ent.brake > 0 ? 0 : (ent.gas || 0), rpm = p.rpm || 900, av = Math.abs(p.v), kRpm = clamp((rpm - 900) / 6100, 0, 1);
    this.tMoteur = (this.tMoteur || 0) + dt;
    this.gasEch = gas;
    // ÉCHAPPEMENT comme un vrai : les gaz sortent du tuyau en jet (d'autant plus vite que le moteur pousse et tourne vite), freinent dans l'air
    // en moins d'un mètre, puis restent là où la voiture les a laissés, pris dans son sillage et la brise, en gonflant et en se dissipant.
    // Moteur chaud, ils se voient à peine. Ce qui se voit : la vapeur blanche moteur froid, et les bouffées noires d'un moteur riche —
    // un coup bref quand on écrase l'accélérateur (plus noir bas dans les tours) ou au passage d'un rapport, pas un panache continu.
    const froid = clamp(1 - this.tMoteur / 60, 0, 1);
    const dg = gas - (this.gasNoir === undefined ? gas : this.gasNoir);
    this.gasNoir = gas;
    if (dg > 0.35) this.noirT = Math.max(this.noirT || 0, 0.55 + 0.45 * (1 - kRpm));
    if (p.passage !== this.passageEch) { if (this.passageEch !== undefined && gas > 0.4) this.noirT = Math.max(this.noirT || 0, 0.5); this.passageEch = p.passage; }
    this.noirT = (this.noirT || 0) * Math.exp(-dt * 2.6);
    const lourd = gas * (0.32 + 0.28 * (1 - kRpm));      // pied au plancher : un vieux V8 riche fume sombre tant qu'on accélère (plus bas dans les tours)
    const noir = clamp(this.noirT + lourd + froid * gas * 0.15, 0, 0.95);
    this.noirEch = noir;
    // vitesse du jet à la sortie (m/s, par rapport à la voiture) ; cadence des bouffées, qui suit le moteur
    const jet = 1.6 + gas * (1.6 + 2.6 * kRpm) + this.noirT * 1.6;      // (le jet chaud se mélange à l'air en 20 à 40 cm : c'est là que la fumée apparaît)
    let debit = 7 + rpm / 450 * (0.4 + 0.6 * gas) + noir * 14;
    debit = Math.max(debit, Math.min(46, av * 1.2));
    if (this.leger) debit *= 0.55;      // (moins de bouffées, un peu plus grosses : même allure)      // en roulant : assez pour un filet continu derrière la voiture
    const plafond = (av < 6 ? 36 : 52) * (this.leger ? 0.55 : 1);      // (la fumée des pneus garde sa place dans le même budget)
    const kL = 1 / (1 + av / 30);      // (vite, la fumée est vite derrière la caméra : elle vit moins, et laisse la place aux nouvelles)
    this.eEch = (this.eEch || 0) + dt * debit;
    if (this.eEch < 1) return;
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * Math.cos(p.yaw), p.v * Math.sin(p.yaw), this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    const T = [this.tuyau(-0.50, this._tu0 || (this._tu0 = {})), this.tuyau(0.50, this._tu1 || (this._tu1 = {}))];
    // l'air derrière une voiture qui roule est entraîné avec elle : le sillage emporte la fumée à ~30 % de sa vitesse
    // le sillage : juste derrière une voiture qui roule, l'air est entraîné presque à sa vitesse (la bulle de dépression derrière la
    // caisse) ; la fumée y tourbillonne derrière le pare-chocs, puis le sillage s'essouffle et elle reste en arrière
    const wkx = vcx * 0.92, wkz = vcz * 0.92;
    while (this.eEch >= 1) {
      this.eEch -= 1;
      if (this.nSmoke >= plafond - 1) { this.eEch = 0; break; }
      const u = this.eEch / debit;      // l'âge exact de cette paire : on la place où elle serait, pour un filet sans paquets
      for (let si = 0; si < 2; si++) {
        const t = T[si];
        const sp = jet * (0.85 + 0.3 * this.fr()), ou = 0.10 * jet;      // un cône : le jet s'ouvre un peu
        const vx = vcx + t.jx * sp + (this.fr() - 0.5) * ou, vy = t.jy * sp * 0.3 + 0.8 + this.fr() * 0.5, vz = vcz + t.jz * sp + (this.fr() - 0.5) * ou;
        const x = t.x + (vx - vcx) * u * 0.6, y = Math.max(this.gNow + 0.05, t.y + vy * u * 0.6), z = t.z + (vz - vcz) * u * 0.6;      // (0,6 : le jet freine déjà)
        let i;
        if (this.fr() < noir * 0.8) {
          // suie : dense, à bord net (sorte 4, voir sh_fx.js), elle gonfle vite à la sortie puis traîne
          const gn = 0.075 + this.fr() * 0.05;
          i = this.fum(4, 1, x, y, z, vx, vy, vz, (1.5 + this.fr() * 1.0) * kL, 0.06 + this.fr() * 0.03, gn, gn * 0.96, gn * 0.92,
            (0.65 + 0.3 * this.fr()) * (0.55 + 0.45 * noir), 1.1 + this.fr() * 0.7 + noir * 0.6);
        } else {
          // les gaz : un voile gris léger au ralenti, plus épais quand le moteur pousse, une vapeur blanche moteur froid
          const g = 0.60 + this.fr() * 0.12 + froid * 0.26;
          const a = (0.12 + 0.22 * gas * (0.6 + 0.4 * kRpm) + froid * 0.24) * (0.7 + 0.6 * this.fr());
          i = this.fum(0, 0, x, y, z, vx, vy, vz, (0.9 + this.fr() * 0.6 + gas * 0.4) * (1 + 0.6 * froid) * kL, 0.05 + this.fr() * 0.02, g * 0.96, g * 0.98, g,
            Math.min(0.9, a), 0.8 + this.fr() * 0.6 + gas * 0.6 + froid * 0.4);
        }
        if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = wkx; this.P.wkz[i] = wkz; }
      }
    }
  }
  // ÉCHAPPEMENT au démarrage du moteur : il tousse une bouffée riche et noire, puis la vapeur du moteur froid
  allumage() { this.noirT = 1; this.tMoteur = 0; }
  // Pétarade : le son vient d'audio.js (lever de pied haut dans les tours, montée de rapport à fond) ; ici ce qu'on voit. Par chaque sortie, un
  // jet de flamme orange et bleu qui part vers l'arrière, une bouffée noire qui rougeoie, deux étincelles. k : 0,7 petite, 1 franche.
  petarade(k = 1, suite = true) {
    const w = this.world, p = w.p;
    if (this.playerDyn || this.fadePhase || !Number.isFinite(p.s)) return;
    const a0 = this.toWorld(p.s, p.d, this._b), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), vc = this.velWorld(a0.th, p.v * cy, p.v * sy, this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    for (const lx of [-0.50, 0.50]) {
      // au bout exact du tuyau dessiné (la caisse peut être assise, penchée, en l'air) ; la flamme part dans l'axe du tuyau
      const t = this.tuyau(lx, this._tp || (this._tp = {})), x = t.x, y = Math.max(this.gNow + 0.06, t.y), z = t.z, jx = t.jx, jy = t.jy, jz = t.jz;
      // un dard : deux ou trois langues, la plus longue au centre, qui tremblent un peu de côté
      for (let q = 0; q < 3; q++) {
        if (this.nFl >= FLAMMES_MAX) break;
        const L = (q === 0 ? 0.45 + this.fr() * 0.35 : 0.22 + this.fr() * 0.3) * k, wd = (q === 0 ? 0.075 : 0.05 + this.fr() * 0.03) * (0.7 + 0.3 * k);
        const ex = (this.fr() - 0.5) * 0.10 * L, ez = (this.fr() - 0.5) * 0.10 * L;
        this.fx(4, 0, x + jx * 0.02, y + jy * 0.02 - 0.015, z + jz * 0.02, vcx, 0.05, vcz, 0.06 + this.fr() * 0.07 + (q === 0 ? 0.04 : 0), wd, jx * L + ex, jy * L + 0.03 + this.fr() * 0.04, jz * L + ez, 1, 0, 0, 1, 1.0 + 0.4 * this.fr());
        this.nFl++;
      }
      // le tuyau s'allume : une lueur orange sur le pare-chocs et la route, le temps d'un éclair
      this.lueur(x + jx * 0.15, y, z + jz * 0.15, 1.1 + 0.6 * k, 1.6 * k, 0.55 * k, 0.12 * k, 0.16 + 0.08 * k);
      // une bouffée de suie noire qui part avec le jet
      this.fum(3, 1, x + jx * 0.2, y, z + jz * 0.2, vcx * 0.85 + jx * 1.5, 0.4 + this.fr() * 0.3, vcz * 0.85 + jz * 1.5, 0.7 + this.fr() * 0.3, 0.08 * k + 0.03, 0.06, 0.055, 0.05, 0.6, 1.0, 1.3);
      for (let q = 0; q < 2; q++) this.etinc(x, y, z, vcx * 0.9 + jx * (3 + this.fr() * 3) + (this.fr() - 0.5), 0.6 + this.fr() * 1.2, vcz * 0.9 + jz * (3 + this.fr() * 3) + (this.fr() - 0.5), 1);
    }
    // une grosse pétarade crépite ensuite : deux ou trois petites flammes, sur une demi-seconde
    if (suite && k > 0.6) { this.crepite = 1 + Math.floor(this.fr() * 3); this.tCrepite = 0.07 + this.fr() * 0.12; }
  }
  crepiter(dt) {
    if (!this.crepite) return;
    this.tCrepite -= dt;
    if (this.tCrepite > 0) return;
    this.crepite--; this.tCrepite = 0.06 + this.fr() * 0.16;
    const k = 0.3 + this.fr() * 0.3;
    this.petarade(k, false);
    if (this.sound && this.sound.bang) this.sound.bang(k * 1.2);      // (chaque petite flamme a sa pétarade)
  }
  // <<< ÉCHAPPEMENT
  // >>> CONDUITE la voiture du joueur glisse (frein à main, dérapage) : les roues arrière laissent des traces noires et une fumée de gomme
  // DÉPART : à l'arrêt, pied au plancher d'un coup : les roues arrière patinent une seconde (fumée de gomme, traces noires, crissement)
  patinage(dt) {
    const p = this.world.p, ent = this.entree || {}, gas = ent.brake > 0 ? 0 : (ent.gas || 0), av = Math.abs(p.v);
    if (av < 1.5 && gas < 0.3) this.pretDepart = true;
    if (this.pretDepart && gas > 0.75 && av < 2) { this.lance = 0.8 + this.fr() * 0.5; this.pretDepart = false; }
    if (this.lance > 0 && gas > 0.5 && !this.playerDyn) { this.lance -= dt; this.patine = clamp(this.lance / 0.8, 0, 1) * clamp(1 - av / 15, 0, 1) * 0.9; }
    else { this.lance = 0; this.patine = 0; }
    if (this.sound) this.sound.patine = this.patine;
  }
  // MÉTÉO sur route mouillée, les roues arrière soulèvent une gerbe d'eau (une brume prise dans le sillage) ; sous la pluie, les gouttes
  // éclaboussent la route autour de la voiture. this.mouille, this.pluie : posés par main.js depuis la météo.
  pluieFx(dt) {
    const w = this.world, p = w.p, mo = this.mouille || 0, pl = this.pluie || 0;
    if ((mo < 0.12 && pl < 0.15) || this.playerDyn || !Number.isFinite(p.s) || this.fadePhase) return;
    const av = Math.abs(p.v), cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), lg = this.leger ? 0.5 : 1;
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * cy, p.v * sy, this._v), vcx = vc.vx, vcz = vc.vz;
    const g = this.gAt(p.s, p.d);
    if (mo > 0.12 && av > 5) {
      this.eGerbe = (this.eGerbe || 0) + dt * av * 0.7 * mo * lg;
      while (this.eGerbe >= 1 && this.nSmoke < 60) {
        this.eGerbe -= 1;
        for (const lx of [-0.8, 0.8]) {
          const a = this.toWorld(p.s - cy * 1.5 - sy * lx, p.d - sy * 1.5 + cy * lx, this._b), c = 0.74 + this.fr() * 0.1;
          const i = this.fum(0, 0, a.x, g + 0.12, a.z, vcx * 0.5 + (this.fr() - 0.5) * 1.4, 0.5 + this.fr() * 0.7, vcz * 0.5 + (this.fr() - 0.5) * 1.4,
            0.5 + this.fr() * 0.35, 0.10 + this.fr() * 0.08, c, c * 1.01, c * 1.04, (0.06 + 0.10 * this.fr()) * mo * Math.min(1, av / 28), 1.6 + this.fr() * 0.8);
          if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = vcx * 0.85; this.P.wkz[i] = vcz * 0.85; }
        }
      }
    }
    if (pl > 0.15) {
      this.eGoutte = (this.eGoutte || 0) + dt * 28 * pl * lg;
      while (this.eGoutte >= 1) {
        this.eGoutte -= 1;
        const ds = 3 + this.fr() * 16, dd = (this.fr() - 0.5) * 12, a = this.toWorld(p.s + cy * ds, p.d + dd, this._b), c = 0.8;
        this.fum(0, 0, a.x, this.gAt(p.s + ds, p.d + dd) + 0.03, a.z, (this.fr() - 0.5) * 0.4, 0.5 + this.fr() * 0.4, (this.fr() - 0.5) * 0.4, 0.22 + this.fr() * 0.12, 0.04, c, c, c * 1.03, 0.22 * pl, 1.0);
      }
    }
  }
  // TRAFIC : un filet d'échappement des voitures proches (une sortie, à droite derrière), plus épais quand elles repartent d'un arrêt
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
      const i = this.fum(0, 0, a.x, gy + 0.28, a.z, v.vx + jx * 1.8 + (this.fr() - 0.5) * 0.3, 0.7 + this.fr() * 0.4, v.vz + jz * 1.8 + (this.fr() - 0.5) * 0.3,
        (0.7 + this.fr() * 0.4) / (1 + cur / 30), 0.045, g * 0.96, g * 0.98, g, (0.07 + 0.16 * acc) * (0.7 + 0.6 * this.fr()), 0.6 + this.fr() * 0.4 + acc * 0.4);
      if (i >= 0) { this.P.ech[i] = 1; this.P.wkx[i] = v.vx * 0.92; this.P.wkz[i] = v.vz * 0.92; }
    }
  }
  gomme(dt) {
    const w = this.world, p = w.p, gl = Math.max(p.glisse || 0, this.patine || 0);      // (DÉPART : un patinage laisse aussi gomme et fumée)
    if (this.playerDyn || this.fadePhase || !Number.isFinite(p.s) || gl < 0.12 || (w.casse && w.casse.air)) { this.gPrev = null; return; }
    const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), cap = p.yaw - (p.derive2 || 0);
    const a0 = this.toWorld(p.s, p.d, this._b), vc = this.velWorld(a0.th, p.v * Math.cos(cap), p.v * Math.sin(cap), this._v), vcx = vc.vx, vcz = vc.vz;
    this.gNow = this.gAt(p.s, p.d);
    const prev = this.gPrev || (this.gPrev = [null, null]);
    const depart = (p.glisse || 0) < 0.12;      // DÉPART : un patinage sur place, pas une glissade (moins de fumée : à l'arrêt elle s'entasse devant la caméra)
    this.eGom = (this.eGom || 0) + dt * (depart ? 9 : 26) * gl * (this.leger ? 0.6 : 1);
    const fume = this.eGom >= 1; if (fume) this.eGom -= Math.floor(this.eGom);
    [-0.8, 0.8].forEach((lx, i) => {
      const a = this.toWorld(p.s - cy * 1.38 - sy * lx, p.d - sy * 1.38 + cy * lx, this._b), q = prev[i];
      if (q && Math.hypot(a.x - q[0], a.z - q[1]) < 3) {
        if (Math.hypot(a.x - q[0], a.z - q[1]) > 0.25) { this.addSkid(q[0], q[1], a.x, a.z, 0.21, Math.min(0.6, 0.18 + gl * 0.45), 0); prev[i] = [a.x, a.z]; }
      } else prev[i] = [a.x, a.z];
      if (fume) {
        const g = 0.74 + this.fr() * 0.12;
        if (depart) this.fum(0, 0, a.x, this.gNow + 0.18, a.z, vcx * 0.2 + (this.fr() - 0.5) * 0.8, 0.3 + this.fr() * 0.3, vcz * 0.2 + (this.fr() - 0.5) * 0.8,
          0.8 + this.fr() * 0.5, 0.14 + this.fr() * 0.08, g, g, g * 1.02, 0.07 + 0.08 * gl, 0.6 + this.fr() * 0.4);
        else this.fum(0, 0, a.x, this.gNow + 0.25, a.z, vcx * 0.3 + (this.fr() - 0.5) * 1.2, 0.4 + this.fr() * 0.5, vcz * 0.3 + (this.fr() - 0.5) * 1.2,
          1.0 + this.fr() * 0.9, 0.22 + this.fr() * 0.14, g, g, g * 1.02, 0.16 + 0.16 * gl, 1.3 + this.fr() * 0.6);
      }
    });
  }
  // <<< CONDUITE

  // ---------- particules, pièces et traces ----------
  emit(kind, x, y, z, vx, vy, vz, life, size, r, g, b, a = 1, rot = 0, vrot = 0, aux = 1) {
    const P = this.P;
    if (P.n >= MAXP) return;
    // la fumée coûte cher en surface d'écran : on n'en garde qu'une bouffée sur deux
    // et jamais plus d'une centaine à la fois : un carambolage ne doit pas noyer l'écran
    if (kind === 3 && ((this.skipSm = ((this.skipSm || 0) + 1) % 10) < 5 || this.nSmoke > 100)) return;
    if (kind === 3) this.nSmoke++;
    const i = P.n++;
    P.kind[i] = kind; P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz;
    P.life[i] = life; P.max[i] = life; P.size[i] = size; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.a[i] = a; P.rot[i] = rot; P.vrot[i] = vrot; P.aux[i] = aux; P.hits[i] = 0; P.gy[i] = this.gNow;
    if (y < this.gNow + 0.02) P.y[i] = this.gNow + 0.02;
    // >>> EFFETS
    P.typ[i] = 0; P.heat[i] = 0; P.seed[i] = this.fr();
    // <<< EFFETS
  }
  // >>> EFFETS
  // Une particule de n'importe quelle sorte (voir sh_fx.js), avec sa sorte fine, sa chaleur et sa graine. Renvoie son rang, ou -1.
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
  // Une bouffée. typ : 0 fumée claire (gomme), 1 vapeur, 2 poussière, 3 fumée noire. prio : 0 à 3, voir FUM_MAX — ce qui compte le moins cède la place.
  // grow : vitesse à laquelle elle s'étale (m/s) ; heat : chaleur (elle rougeoie, monte plus vite, puis noircit).
  fum(typ, prio, x, y, z, vx, vy, vz, life, size, r, g, b, a, grow, heat = 0) {
    if (this.nSmoke >= FUM_MAX[prio] * (this.leger ? 0.6 : 1)) return -1;      // LÉGER : moins de bouffées à la fois sur un appareil faible
    const i = this.fx(3, typ, x, y, z, vx, vy, vz, life, size, r, g, b, a, this.fr() * 6.283, (this.fr() - 0.5) * 1.6, grow, heat);
    if (i >= 0) this.nSmoke++;
    return i;
  }
  // Une étincelle lancée à la vitesse (vx, vy, vz). typ : 0 courante, 1 fine et vive, 2 lourde (elle rebondit et se brise), -1 au hasard.
  etinc(x, y, z, vx, vy, vz, typ = -1) {
    const u = this.fr(), hot = 0.5 + this.fr() * 0.5;
    if (typ < 0) typ = u < 0.50 ? 0 : u < 0.86 ? 1 : 2;
    if (typ === 1) return this.fx(0, 1, x, y, z, vx * 1.45, vy * 1.45, vz * 1.45, 0.10 + this.fr() * 0.30, 0.004 + this.fr() * 0.006, 21 * hot, 14 * hot * hot, 6 * hot * hot * hot);
    if (typ === 2) return this.fx(0, 2, x, y, z, vx * 0.6, vy * 0.6 + 0.8, vz * 0.6, 1.0 + this.fr() * 1.2, 0.013 + this.fr() * 0.013, 15 * hot, 5.5 * hot * hot, 0.9 * hot * hot * hot);
    return this.fx(0, 0, x, y, z, vx, vy, vz, 0.25 + this.fr() * 0.75, 0.008 + this.fr() * 0.013, 16 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot);
  }
  spark(x, y, z, bvx, bvz, sp) {
    const an = this.fr() * 6.283, el = this.fr() * 1.2, v = sp * (0.35 + this.fr() * 0.9), k = 0.3 + this.fr() * 0.5;
    this.etinc(x, y, z, bvx * k + Math.cos(an) * Math.cos(el) * v, Math.sin(el) * v * 0.9 + 0.6, bvz * k + Math.sin(an) * Math.cos(el) * v);
  }
  // <<< EFFETS
  // Une pièce détachée, dans le repère de la route : boîte de demi-côtés (hx, hy, hz), ou cylindre d'axe x pour une roue.
  // mat : 0 mat, 0,5 tôle peinte, 1 chrome, 2 roue. Renvoie son rang, ou -1.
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
    // >>> EFFETS
    D.sub[i] = 0; D.feu[i] = 0; this._dp = i; D.gr[i] = 0.02 + Math.random() * 0.96; D.gc[i] = -1e9; D.calme[i] = 0;
    // <<< EFFETS
    D.ctr[i * 3] = D.ctr[i * 3 + 1] = D.ctr[i * 3 + 2] = 0;
    return i;
  }
  // Les pièces détachées, pour un autre rendu : sorte, rang (quelle roue, quel côté), pose dans le repère de rendu.
  // pos : centre de la pièce ; rot : matrice 3×3 en colonnes (droite, haut, avant de la voiture d'origine) ; centre : ce même point dans le
  // repère de la voiture (origine au sol sous son centre). Un sommet v du maillage de la voiture se dessine en pos + rot · (v - centre).
  pieces(out = []) {
    const D = this.D, w = this.world, L = this._pl || (this._pl = []);
    out.length = 0;
    for (let i = 0; i < D.n; i++) {
      const k = D.kind[i];
      if (k === 0) continue;
      const e = L[out.length] || (L[out.length] = { pos: [0, 0, 0], rot: new Float32Array(9), centre: [0, 0, 0], demi: [0, 0, 0] });
      const a = this.toWorld(D.s[i], D.d[i], this._b), ct = Math.cos(a.th), st = Math.sin(a.th);
      const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
      const R = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qw * qz), 2 * (qx * qz + qw * qy), 2 * (qx * qy + qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qw * qx), 2 * (qx * qz - qw * qy), 2 * (qy * qz + qw * qx), 1 - 2 * (qx * qx + qy * qy)];
      for (let c = 0; c < 3; c++) { const ax = R[c], ay = R[3 + c], az = R[6 + c]; e.rot[c * 3] = ct * ax + st * az; e.rot[c * 3 + 1] = ay; e.rot[c * 3 + 2] = -st * ax + ct * az; }
      e.pos[0] = a.x - w.origin.x; e.pos[1] = D.y[i]; e.pos[2] = a.z - w.origin.z;
      e.sorte = PIECES[k].nom; e.rang = D.idx[i]; e.joueur = D.hero[i] === 1; e.voiture = D.own[i]; e.repos = D.rest[i] === 1;
      e.centre[0] = D.ctr[i * 3]; e.centre[1] = D.ctr[i * 3 + 1]; e.centre[2] = D.ctr[i * 3 + 2];
      e.demi[0] = D.h[i * 3]; e.demi[1] = D.h[i * 3 + 1]; e.demi[2] = D.h[i * 3 + 2];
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
    // >>> EFFETS la brise de mer, vers la ville : elle couche les panaches et emporte les braises (repère du monde, là où est le joueur)
    const wv = this.velWorld(this.world.road.at(this.world.p.s, this._a).th, 0.25, -0.8, this._v), wX = this.wX = wv.vx, wZ = this.wZ = wv.vz;
    let nf = 0;
    // <<< EFFETS
    for (let i = P.n - 1; i >= 0; i--) {
      P.life[i] -= dt;
      const k = P.kind[i];
      if (k === 3) ns++;
      if (P.life[i] <= 0) {
        const j = --P.n;
        if (i !== j) for (let f = 0; f < PF.length; f++) { const A = P[PF[f]]; A[i] = A[j]; }
        continue;
      }
      // >>> EFFETS
      if (k === 4) nf++;
      if (k === 4 || k === 6 || k === 7) {
        // flamme, éclair, onde au sol : ils suivent leur élan ; l'onde court sur le sol en ralentissant
        P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt;
        if (k === 7) P.size[i] += P.aux[i] * dt * P.life[i] / P.max[i];
        continue;
      }
      if ((k === 1 || k === 2) && P.hits[i] > 200) continue;    // éclat de verre ou écaille posés sur la route : ils ne bougent plus
      // <<< EFFETS
      if (k === 3) {
        // >>> EFFETS chaque fumée a son allure : la noire monte en colonne, la vapeur file, la poussière reste au sol ; une bouffée chaude
        // freine vite, gonfle et s'élève (le champignon d'une explosion), puis refroidit ; toutes penchent avec la brise
        const ty = P.typ[i], h = P.heat[i], hk = clamp((P.y[i] - P.gy[i]) / 3.5, 0.12, 1);
        if (P.ech[i]) {
          // ÉCHAPPEMENT : le jet freine fort dans l'air (il s'arrête en moins d'un mètre), puis la fumée suit le sillage et la brise
          const age = P.max[i] - P.life[i], de = Math.exp(-dt * (age < 0.25 ? 9 : 2)), tx = P.wkx[i] + wX * hk, tz = P.wkz[i] + wZ * hk;
          P.vx[i] = tx + (P.vx[i] - tx) * de; P.vz[i] = tz + (P.vz[i] - tz) * de;
          P.wkx[i] *= Math.exp(-dt * 0.9); P.wkz[i] *= Math.exp(-dt * 0.9);      // le sillage s'essouffle
        } else {
          const dr = Math.exp(-dt * (h > 0.25 ? 3.0 : 1.3));
          P.vx[i] = wX * hk + (P.vx[i] - wX * hk) * dr; P.vz[i] = wZ * hk + (P.vz[i] - wZ * hk) * dr;
        }
        // (la fumée noire monte en colonne : vite près du feu, puis elle ralentit et s'étale en haut — elle ne se couche plus vers la caméra)
        const haut = P.y[i] - P.gy[i];
        const up = (ty === 3 ? 1.0 + 1.6 * clamp(1 - haut / 9, 0, 1) : ty === 4 ? 0.9 * clamp(1 - haut / 4, 0.3, 1) : ty === 1 ? 1.0 : ty === 2 ? 0.15 : 0.55 * P.aux[i] / 2) + h * 2.6;      // (4 : suie d'échappement, elle monte doucement puis traîne)
        P.vy[i] += (up - P.vy[i]) * (1 - Math.exp(-dt * (h > 0.25 ? 2.4 : P.ech[i] ? 0.8 : 1.2)));      // (l'échappement garde son élan vers le haut un moment)
        if (h > 0) { P.heat[i] = h * Math.exp(-dt / 0.46); P.size[i] += h * 1.5 * dt; }
        // <<< EFFETS
        // >>> CAMÉRAS pendant un plan de crash les bouffées s'étalent deux fois moins : des panaches, pas une nappe qui noie l'image
        P.size[i] += P.aux[i] * dt * (0.4 + 0.6 * P.life[i] / P.max[i]) * (this.cam.on ? 0.5 : 1) * (ty === 3 ? 0.45 + 0.55 * clamp(haut / 4, 0, 1) : 1);
        // <<< CAMÉRAS
      // >>> EFFETS une braise monte dans l'air chaud, ballottée ; une écaille de peinture papillonne ; le reste tombe
      } else if (k === 0 && P.typ[i] === 3) {
        const q = 1 - Math.exp(-dt * 1.4), ph = P.seed[i] * 40 + P.life[i] * 4.5;
        P.vy[i] += (0.8 + 0.6 * Math.sin(ph * 1.7) - P.vy[i]) * q; P.vx[i] += (wX + Math.sin(ph) * 0.9 - P.vx[i]) * q; P.vz[i] += (wZ + Math.cos(ph * 1.3) * 0.9 - P.vz[i]) * q;
      } else if (k === 2) {
        const f = Math.exp(-dt * 1.7); P.vy[i] = (P.vy[i] - G * dt * 0.8) * f; P.vx[i] = wX * 0.3 + (P.vx[i] - wX * 0.3) * f; P.vz[i] = wZ * 0.3 + (P.vz[i] - wZ * 0.3) * f;
      } else P.vy[i] -= G * dt * (k === 0 ? 0.75 : 1);
      // <<< EFFETS
      P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt; P.rot[i] += P.vrot[i] * dt;
      const floor = P.gy[i] + (k === 3 ? P.size[i] * 0.3 : 0.012);
      if (P.y[i] < floor) {
        P.y[i] = floor;
        if (k === 3) P.vy[i] = Math.abs(P.vy[i]) * 0.2;
        // >>> EFFETS une goutte s'écrase et laisse sa tache ; une grosse étincelle rebondit plusieurs fois et se brise en petites ; une braise s'éteint
        else if (k === 5) {
          const sp = Math.hypot(P.vx[i], P.vz[i]) || 1, r = P.size[i] * (2.6 + 3.5 * P.seed[i]), ux = P.vx[i] / sp, uz = P.vz[i] / sp, e = Math.min(2.2, sp * 0.25);
          this.gNow = P.gy[i];
          this.addSkid(P.x[i] - ux * r, P.z[i] - uz * r, P.x[i] + ux * r * (1 + e), P.z[i] + uz * r * (1 + e), r * 2, 0.62, 4);
          P.life[i] = 0;
        } else if (k === 0 && P.typ[i] === 2 && P.hits[i] < 3 && P.vy[i] < -1.0) {
          P.hits[i]++;
          P.vy[i] *= -0.52; P.vx[i] *= 0.8; P.vz[i] *= 0.8;
          this.gNow = P.gy[i];
          for (let q = 0; q < 2; q++) this.etinc(P.x[i], floor + 0.01, P.z[i], P.vx[i] * 0.5 + (this.fr() - 0.5) * 2.4, P.vy[i] * (0.4 + this.fr() * 0.7), P.vz[i] * 0.5 + (this.fr() - 0.5) * 2.4, 1);
        } else if (k === 0 && P.typ[i] === 3) { P.vy[i] = 0; P.life[i] = Math.min(P.life[i], 0.5); }
        // <<< EFFETS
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
    // >>> EFFETS
    this.nFl = nf;
    // <<< EFFETS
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
          // >>> EFFETS
          D.sub[i] = D.sub[j]; D.feu[i] = D.feu[j]; D.gr[i] = D.gr[j]; D.gc[i] = D.gc[j]; D.calme[i] = D.calme[j];
          // <<< EFFETS
          for (let k = 0; k < 3; k++) { D.v[i * 3 + k] = D.v[j * 3 + k]; D.w[i * 3 + k] = D.w[j * 3 + k]; D.h[i * 3 + k] = D.h[j * 3 + k]; D.ctr[i * 3 + k] = D.ctr[j * 3 + k]; }
          for (let k = 0; k < 4; k++) { D.q[i * 4 + k] = D.q[j * 4 + k]; D.col[i * 4 + k] = D.col[j * 4 + k]; }
        }
        continue;
      }
      // >>> EFFETS une pièce en flammes laisse un sillage de feu et de fumée, et brûle encore un moment là où elle retombe
      if (D.feu[i] > 0) this.pieceEnFeu(i, dt);
      // <<< EFFETS
      if (D.rest[i]) {
        // posée sur une voiture qui est repartie, ou sur un sol qui s'est dérobé : elle retombe
        if (D.y[i] - this.appui(i) > Math.max(D.g[i], D.gc[i]) + 0.06) D.rest[i] = 0; else continue;
      }
      // PIÈCES : pas fins (un capot qui tombe sur un coin doit basculer, pas traverser le sol)
      const nSub = Math.min(6, Math.ceil(dt / (1 / 120)));
      for (let k = 0; k < nSub && !D.rest[i]; k++) this.bougePiece(i, dt / nSub);
    }
    this.chocsPieces();
  }
  // Hauteur, sous son centre, du point le plus bas de la pièce i dans sa pose actuelle (boîte, ou cylindre d'axe x pour une roue).
  appui(i) {
    const D = this.D, q = i * 4, v = i * 3, qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
    const roue = D.kind[i] === 1 || D.sub[i] === 2;
    return roue ? Math.abs(r0) * D.h[v] + Math.sqrt(Math.max(0, 1 - r0 * r0)) * D.h[v + 1] : Math.abs(r0) * D.h[v] + Math.abs(r1) * D.h[v + 1] + Math.abs(r2) * D.h[v + 2];
  }
  // Masse d'une pièce (kg) : elle compte quand deux pièces se cognent.
  massePiece(i) { const k = this.D.kind[i]; return k === 1 ? 18 : k === 2 ? 14 : k === 3 ? 10 : k === 4 ? 22 : k === 5 ? 9 : k === 6 ? 1 : 0.25; }
  // Un pas de la pièce i : pesanteur, air, rotation, puis le sol (ou le toit d'une voiture) par ses coins.
  bougePiece(i, dt) {
    const D = this.D, T = this.world, v = i * 3, q = i * 4, kind = D.kind[i], roue = kind === 1 || D.sub[i] === 2;
    D.v[v + 1] -= G * dt;
    // l'air : une tôle plate plane quand elle tombe à plat (capot, coffre, portière, éclat de peinture), elle file quand elle tombe sur la tranche
    if (!roue) {
      const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2], qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
      const ax = hx <= hy && hx <= hz ? 0 : hy <= hz ? 1 : 2;      // l'axe le plus fin : la normale de la tôle
      const nx = ax === 0 ? 1 - 2 * (qy * qy + qz * qz) : ax === 1 ? 2 * (qx * qy - qw * qz) : 2 * (qx * qz + qw * qy);
      const ny = ax === 0 ? 2 * (qx * qy + qw * qz) : ax === 1 ? 1 - 2 * (qx * qx + qz * qz) : 2 * (qy * qz - qw * qx);
      const nz = ax === 0 ? 2 * (qx * qz - qw * qy) : ax === 1 ? 2 * (qy * qz + qw * qx) : 1 - 2 * (qx * qx + qy * qy);
      const fin = Math.min(hx, hy, hz), plat = fin < 0.25 * Math.max(hx, hy, hz);
      if (plat) {
        const c = kind >= 2 && kind <= 4 ? 0.22 : D.col[i * 4 + 3] > 0.25 && D.col[i * 4 + 3] < 0.75 ? 0.9 : 0.05;
        const vn = D.v[v] * nx + D.v[v + 1] * ny + D.v[v + 2] * nz, f = Math.min(1, c * Math.abs(vn) * dt);
        D.v[v] -= nx * vn * f; D.v[v + 1] -= ny * vn * f; D.v[v + 2] -= nz * vn * f;
        // et elle se met à battre : un couple qui la fait osciller autour de sa position de vol à plat
        if (Math.abs(vn) > 1.2) { const fl = Math.min(3, Math.abs(vn)) * c * dt * 6; D.w[v] += (this.rnd() - 0.5) * fl; D.w[v + 2] += (this.rnd() - 0.5) * fl; }      // (en vol seulement)
      }
    }
    D.d[i] += D.v[v] * dt; D.y[i] += D.v[v + 1] * dt; D.s[i] += D.v[v + 2] * dt;
    let qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const wx = D.w[v], wy = D.w[v + 1], wz = D.w[v + 2], hw = 0.5 * dt;
    const nw = qw - hw * (wx * qx + wy * qy + wz * qz), nx = qx + hw * (wx * qw + wy * qz - wz * qy), ny = qy + hw * (wy * qw + wz * qx - wx * qz), nz = qz + hw * (wz * qw + wx * qy - wy * qx);
    const nl = 1 / (Math.hypot(nw, nx, ny, nz) || 1);
    qw = D.q[q] = nw * nl; qx = D.q[q + 1] = nx * nl; qy = D.q[q + 2] = ny * nl; qz = D.q[q + 3] = nz * nl;
    // sol sous la pièce (terrain hors de la chaussée), murets et façades ; le toit ou le capot d'une voiture arrêtée
    const dd = D.d[i];
    let g = 0;
    if (dd > 7.45 || dd < -7.45) {
      g = T.sol(D.s[i], dd);
      if ((dd < -13.4 || dd > 18.9) && D.y[i] < g + T.mur(D.s[i], dd)) { D.d[i] -= D.v[v] * dt * 1.5; D.v[v] *= -0.35; D.v[v + 2] *= 0.7; }
    }
    D.g[i] = g;
    const sol = Math.max(g, D.gc[i]), sable = g < -0.15 && D.gc[i] < g;
    if (roue) { this.solRoue(i, sol, sable, dt); return; }
    this.solPiece(i, sol, sable, dt);
  }
  // PIÈCES : le sol touché par les coins de la boîte. Chaque coin enfoncé reçoit une poussée (rebond, frottement) en son point : la pièce
  // bascule, roule sur une arête, se couche sur sa plus grande face d'elle-même, sans qu'on la remette à plat.
  solPiece(i, sol, sable, dt) {
    const D = this.D, v = i * 3, q = i * 4;
    const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2], qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const R00 = 1 - 2 * (qy * qy + qz * qz), R01 = 2 * (qx * qy - qw * qz), R02 = 2 * (qx * qz + qw * qy);
    const R10 = 2 * (qx * qy + qw * qz), R11 = 1 - 2 * (qx * qx + qz * qz), R12 = 2 * (qy * qz - qw * qx);
    const R20 = 2 * (qx * qz - qw * qy), R21 = 2 * (qy * qz + qw * qx), R22 = 1 - 2 * (qx * qx + qy * qy);
    const sup = Math.abs(R10) * hx + Math.abs(R11) * hy + Math.abs(R12) * hz;
    if (D.y[i] - sup >= sol) { if (D.y[i] - sup > sol + 0.03) D.calme[i] = 0; return; }      // (à un cheveu du sol : elle compte encore comme posée)
    const vin0 = -D.v[v + 1];
    D.y[i] = sol + sup - 0.002;      // le coin le plus bas juste sur le sol
    // inertie d'une boîte pleine (masse 1) : inverse, dans le repère de la pièce
    const iA = 3 / (hy * hy + hz * hz + 1e-5), iB = 3 / (hx * hx + hz * hz + 1e-5), iC = 3 / (hx * hx + hy * hy + 1e-5);
    const invI = (ax, ay, az, o) => {      // monde → pièce → I⁻¹ → monde
      const lx = R00 * ax + R10 * ay + R20 * az, ly = R01 * ax + R11 * ay + R21 * az, lz = R02 * ax + R12 * ay + R22 * az;
      const bx = lx * iA, by = ly * iB, bz = lz * iC;
      o[0] = R00 * bx + R01 * by + R02 * bz; o[1] = R10 * bx + R11 * by + R12 * bz; o[2] = R20 * bx + R21 * by + R22 * bz; return o;
    };
    const t3 = this._t3 || (this._t3 = [0, 0, 0]), c = this._cc || (this._cc = []);
    c.length = 0;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const rx = R00 * sx * hx + R01 * sy * hy + R02 * sz * hz, ry = R10 * sx * hx + R11 * sy * hy + R12 * sz * hz, rz = R20 * sx * hx + R21 * sy * hy + R22 * sz * hz;
      if (D.y[i] + ry < sol + 0.012) c.push(rx, ry, rz);
    }
    const e = sable ? 0.05 : 0.28, mu = sable ? 0.9 : 0.55;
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
        // frottement, borné par le cône de Coulomb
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
    // au sol, l'élan tournant s'use (frottements, déformation de la tôle) ; un bruit de tôle quand elle tape fort
    const amort = Math.exp(-dt * (sable ? 6 : 1.6));
    D.w[v] *= amort; D.w[v + 1] *= amort; D.w[v + 2] *= amort;
    if (vin0 > 2.2 && D.kind[i] > 0 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('piece', clamp(vin0 / 14, 0.12, 0.4));
    // posée : presque plus de vitesse ni de rotation pendant un moment
    const sp = Math.hypot(D.v[v], D.v[v + 1], D.v[v + 2]), wr = Math.hypot(D.w[v], D.w[v + 1], D.w[v + 2]);
    if (sp < 0.3 && wr < 0.8 && c.length >= 9) { D.calme[i] += dt; if (D.calme[i] > 0.3) { D.rest[i] = 1; D.v[v] = D.v[v + 1] = D.v[v + 2] = 0; D.w[v] = D.w[v + 1] = D.w[v + 2] = 0; } }
    else D.calme[i] = 0;
  }
  // Une roue (ou un enjoliveur) au sol : elle roule debout tant qu'elle va vite, puis se couche (comme avant).
  solRoue(i, g, sable, dt) {
    const D = this.D, v = i * 3, q = i * 4;
    const qw = D.q[q], qx = D.q[q + 1], qy = D.q[q + 2], qz = D.q[q + 3];
    const r0 = 2 * (qx * qy + qw * qz), r1 = 1 - 2 * (qx * qx + qz * qz), r2 = 2 * (qy * qz - qw * qx);
    const hx = D.h[v], hy = D.h[v + 1], hz = D.h[v + 2];
    const sup = Math.abs(r0) * hx + Math.sqrt(Math.max(0, 1 - r0 * r0)) * hy;
    if (D.y[i] >= g + sup) return;
    D.y[i] = g + sup;
    const vin = -D.v[v + 1];
    if (vin > 0) {
      D.v[v + 1] = vin > 0.9 ? vin * (sable ? 0.15 : 0.52) : 0;
      const f = sable ? 0.5 : 0.93;
      D.v[v] *= f; D.v[v + 2] *= f;
      if (vin > 2.2 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('roue', clamp(vin / 14, 0.12, 0.4));
    }
    const sp = Math.hypot(D.v[v], D.v[v + 2]);
    const ax = 1 - 2 * (qy * qy + qz * qz), ay = r0, az = 2 * (qx * qz - qw * qy);
    if (sp > 1.3 && !sable) {
      let tx = D.v[v + 2] / sp, tz = -D.v[v] / sp;
      if (tx * ax + tz * az < 0) { tx = -tx; tz = -tz; }
      const cxx = ay * tz, cyy = az * tx - ax * tz, czz = -ay * tx;
      D.w[v] = D.v[v + 2] / hy + cxx * 9; D.w[v + 1] = cyy * 9; D.w[v + 2] = -D.v[v] / hy + czz * 9;
      const fr = Math.max(0, 1 - 0.55 * dt / sp * (1 + 2.5 * Math.abs(ay))); D.v[v] *= fr; D.v[v + 2] *= fr;
    } else if (Math.abs(D.v[v + 1]) < 0.4) {
      const f = Math.exp(-dt * (sable ? 9 : 5)); D.v[v] *= f; D.v[v + 2] *= f;
      const sg = ay >= 0 ? 1 : -1;
      D.w[v] = -az * sg * 9; D.w[v + 1] *= 0.9; D.w[v + 2] = ax * sg * 9;
      if (Math.abs(ay) > 0.996 && Math.hypot(D.v[v], D.v[v + 2]) < 0.2) { D.rest[i] = 1; D.y[i] = g + hx; D.v[v] = D.v[v + 1] = D.v[v + 2] = 0; }
    }
  }
  // PIÈCES entre elles : les grosses pièces (roues, capots, portières, pare-chocs…) se cognent et s'empilent. Les coins de l'une qui entrent
  // dans la boîte de l'autre la repoussent par la face la plus proche, avec une poussée qui tient compte des masses et des bras de levier.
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
      this.coinsDans(i, RA, j, RB); this.coinsDans(j, RB, i, RA);
    }
  }
  // Les coins de la pièce i qui sont dans la boîte de la pièce j : on les sépare.
  coinsDans(i, RA, j, RB) {
    const D = this.D, hx = D.h[i * 3], hy = D.h[i * 3 + 1], hz = D.h[i * 3 + 2], bx = D.h[j * 3], by = D.h[j * 3 + 1], bz = D.h[j * 3 + 2];
    const mi = this.massePiece(i), mj = this.massePiece(j);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      // coin de i dans le monde (repère de la route : d, y, s)
      const cx = D.d[i] + RA[0] * sx * hx + RA[1] * sy * hy + RA[2] * sz * hz, cy = D.y[i] + RA[3] * sx * hx + RA[4] * sy * hy + RA[5] * sz * hz, cz = D.s[i] + RA[6] * sx * hx + RA[7] * sy * hy + RA[8] * sz * hz;
      const ex = cx - D.d[j], ey = cy - D.y[j], ez = cz - D.s[j];
      const lx = RB[0] * ex + RB[3] * ey + RB[6] * ez, ly = RB[1] * ex + RB[4] * ey + RB[7] * ez, lz = RB[2] * ex + RB[5] * ey + RB[8] * ez;
      const px = bx - Math.abs(lx), py = by - Math.abs(ly), pz = bz - Math.abs(lz);
      if (px <= 0.004 || py <= 0.004 || pz <= 0.004) continue;      // (un frôlement : rien, sinon deux pièces couchées l'une contre l'autre tremblent sans fin)
      // la face de j la plus proche : sa normale (monde) et l'enfoncement
      let nx, ny, nz, pen;
      if (px <= py && px <= pz) { const s = lx >= 0 ? 1 : -1; nx = RB[0] * s; ny = RB[3] * s; nz = RB[6] * s; pen = px; }
      else if (py <= pz) { const s = ly >= 0 ? 1 : -1; nx = RB[1] * s; ny = RB[4] * s; nz = RB[7] * s; pen = py; }
      else { const s = lz >= 0 ? 1 : -1; nx = RB[2] * s; ny = RB[5] * s; nz = RB[8] * s; pen = pz; }
      // on les écarte, la plus légère bouge le plus ; une pièce posée ne bouge pas pour un simple contact
      let ki = mj / (mi + mj), kj = mi / (mi + mj);
      if (D.rest[j] && !D.rest[i]) { ki = 1; kj = 0; } else if (D.rest[i] && !D.rest[j]) { ki = 0; kj = 1; }
      pen = Math.min(pen, 0.05) * 0.6;
      D.d[i] += nx * pen * ki; D.y[i] += ny * pen * ki; D.s[i] += nz * pen * ki;
      D.d[j] -= nx * pen * kj; D.y[j] -= ny * pen * kj; D.s[j] -= nz * pen * kj;
      // vitesse relative au point de contact, le long de la normale
      const vi = i * 3, vj = j * 3;
      const ri = [cx - D.d[i], cy - D.y[i], cz - D.s[i]], rj = [cx - D.d[j], cy - D.y[j], cz - D.s[j]];
      const vix = D.v[vi] + D.w[vi + 1] * ri[2] - D.w[vi + 2] * ri[1], viy = D.v[vi + 1] + D.w[vi + 2] * ri[0] - D.w[vi] * ri[2], viz = D.v[vi + 2] + D.w[vi] * ri[1] - D.w[vi + 1] * ri[0];
      const vjx = D.v[vj] + D.w[vj + 1] * rj[2] - D.w[vj + 2] * rj[1], vjy = D.v[vj + 1] + D.w[vj + 2] * rj[0] - D.w[vj] * rj[2], vjz = D.v[vj + 2] + D.w[vj] * rj[1] - D.w[vj + 1] * rj[0];
      const vn = (vix - vjx) * nx + (viy - vjy) * ny + (viz - vjz) * nz;
      if (vn >= -0.25) continue;      // (au contact lent, l'écartement suffit)
      const J = -1.3 * vn / (1 / mi + 1 / mj + 0.8 / mi + 0.8 / mj);      // (bras de levier : un terme moyen, à la place des inerties exactes)
      const Ji = J / mi, Jj = J / mj;
      D.v[vi] += nx * Ji; D.v[vi + 1] += ny * Ji; D.v[vi + 2] += nz * Ji;
      D.v[vj] -= nx * Jj; D.v[vj + 1] -= ny * Jj; D.v[vj + 2] -= nz * Jj;
      // et elles se mettent à tourner autour du point touché
      const tq = (r, s, m, o) => { D.w[o] += (r[1] * nz - r[2] * ny) * s * 2.5 / m; D.w[o + 1] += (r[2] * nx - r[0] * nz) * s * 2.5 / m; D.w[o + 2] += (r[0] * ny - r[1] * nx) * s * 2.5 / m; };
      tq(ri, J, mi * Math.max(0.05, hx * hx + hy * hy + hz * hz), vi); tq(rj, -J, mj * Math.max(0.05, bx * bx + by * by + bz * bz), vj);
      if (-vn > 1) { if (D.rest[i]) { D.rest[i] = 0; D.calme[i] = 0; } if (D.rest[j]) { D.rest[j] = 0; D.calme[j] = 0; } }      // un vrai coup réveille
      if (-vn > 2.5 && Math.abs(D.s[i] - this.world.p.s) < 45) this.noise('piece', clamp(-vn / 16, 0.1, 0.35));
    }
  }
  // Une voiture qui roule sur une pièce posée ou qui la croise en vol l'envoie valser.
  hitPieces(dtReal) {
    const D = this.D, w = this.world, pb = this.pb, M = this._mv || (this._mv = []);
    if (!D.n) return;
    M.length = 0; this.kinN = 0;
    M.push(pb);
    for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 120) M.push(b);
    for (const t of w.traffic) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) M.push(this.kinOf(t));
    for (const t of w.cross) if (!t.body && t.cur > 1.5 && Math.abs(t.s - pb.s) < 110) { const K = this.kin(this.kinN++); K.cs = K.s = t.s; K.cd = K.d = t.d; K.yaw = t.yaw; K.vs = 0; K.vd = t.cur * t.dir; M.push(K); }
    // PIÈCES : les voitures arrêtées (garées, à l'arrêt dans la file, épaves) portent ce qui leur tombe dessus, sur le toit ou le capot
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
        if (D.y[i] - this.appui(i) > top - 0.35) D.gc[i] = Math.max(D.gc[i], top);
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
          if (D.gc[i] > -1e8) continue;      // PIÈCES : elle est posée dessus (toit, capot)
          // voiture à l'arrêt : la pièce glisse dehors par le côté le plus proche, elle ne reste pas plantée dans la tôle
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
        this.stats.piecesPercutees++;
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

  // >>> EFFETS
  // ---------- effets : chocs, feu, explosion ----------
  // Couleur d'une voiture telle qu'elle est maintenant : sa peinture, noircie si elle a brûlé.
  peint(X) {
    const p = this.paintOf(X), k = X.suie || 0;
    return k > 0.02 ? [p[0] * (1 - k) + 0.012 * k, p[1] * (1 - k) + 0.011 * k, p[2] * (1 - k) + 0.010 * k] : p;
  }
  // Un éclair : pendant dur secondes, une lumière de rayon r (m) éclaire le sol et les carrosseries autour du point donné.
  // (cr, cg, cb) : de combien elle multiplie la couleur de ce qu'elle touche, tout près.
  lueur(x, y, z, r, cr, cg, cb, dur) {
    if (this.lum.length >= 5) this.lum.shift();
    this.lum.push({ x, y, z, r, cr, cg, cb, t: 0, dur });
  }
  // Où se trouve, dans le repère de la route, le point (lx, ly, lz) de la voiture X (son repère : x à droite, y en haut depuis le sol, z vers l'avant).
  // Résultat dans this._q : s, d, y.
  lieu(X, lx, ly, lz) {
    const R = X.R, hy = ly - HC, q = this._q || (this._q = { s: 0, d: 0, y: 0 });
    q.d = X.d + R[0] * lx + R[1] * hy + R[2] * lz; q.y = X.y + R[3] * lx + R[4] * hy + R[5] * lz; q.s = X.s + R[6] * lx + R[7] * hy + R[8] * lz;
    return q;
  }
  // Des écailles de peinture et d'apprêt : légères, elles papillonnent, retombent et restent sur la chaussée.
  ecailles(X, x, y, z, vx, vz, n, sp) {
    const p = this.peint(X);
    for (let i = 0; i < n; i++) {
      const u = this.fr(), c = u < 0.62 ? p : u < 0.86 ? APPRET : NOIR, g = 0.75 + this.fr() * 0.5, an = this.fr() * 6.283, s = this.fr() * sp;
      this.fx(2, 0, x + (this.fr() - 0.5) * 0.7, y + (this.fr() - 0.3) * 0.5, z + (this.fr() - 0.5) * 0.7, vx * (0.5 + this.fr() * 0.5) + Math.cos(an) * s, 0.8 + this.fr() * (2.5 + sp * 0.5), vz * (0.5 + this.fr() * 0.5) + Math.sin(an) * s,
        3.5, 0.007 + this.fr() * 0.016, c[0] * g, c[1] * g, c[2] * g, 1, this.fr() * 6, (this.fr() - 0.5) * 26);
    }
  }
  // Les optiques d'un feu volent en éclats teintés : orange (clignotants), rouge (feux arrière), clair (phares).
  optiques(x, y, z, vx, vz, col, n, sp) {
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, s = 0.5 + this.fr() * sp, k = 0.6 + this.fr() * 0.4, g = 0.8 + this.fr() * 0.4;
      this.fx(1, 1, x + (this.fr() - 0.5) * 0.5, y + (this.fr() - 0.5) * 0.3, z + (this.fr() - 0.5) * 0.5, vx * k + Math.cos(an) * s, 0.8 + this.fr() * 3.6, vz * k + Math.sin(an) * s,
        3, 0.012 + this.fr() * 0.022, col[0] * g, col[1] * g, col[2] * g, 1, this.fr() * 6, (this.fr() - 0.5) * 22);
    }
  }
  // Un radiateur ou un réservoir crevé : le liquide gicle en gouttes, qui retombent en taches sur la chaussée ; une première éclaboussure sous le choc.
  // (us, ud) : direction dans laquelle ça part, repère de la route.
  giclee(s, d, y, vs, vd, us, ud, n, force, col) {
    const a = this.toWorld(s, d, this._w), sn = Math.sin(a.th), cs = Math.cos(a.th), x = a.x, z = a.z;
    const bx = sn * vs + cs * vd, bz = cs * vs - sn * vd, ux = sn * us + cs * ud, uz = cs * us - sn * ud;
    for (let i = 0; i < n; i++) {
      const an = this.fr() * 6.283, sp = force * (0.3 + this.fr() * 0.9), lat = (this.fr() - 0.5) * force * 1.3, g = 0.7 + this.fr() * 0.6;
      this.fx(5, 0, x + (this.fr() - 0.5) * 0.5, y + (this.fr() - 0.5) * 0.25, z + (this.fr() - 0.5) * 0.5, bx * 0.6 + ux * sp - uz * lat + Math.cos(an) * 0.6, 0.6 + this.fr() * force * 0.75, bz * 0.6 + uz * sp + ux * lat + Math.sin(an) * 0.6,
        4, 0.007 + this.fr() * 0.011, col[0] * g, col[1] * g, col[2] * g);
    }
    // l'embrun de la giclée : un voile clair qui retombe aussitôt
    for (let i = 0; i < 3; i++) this.fum(1, 1, x + (this.fr() - 0.5) * 0.4, y + this.fr() * 0.2, z + (this.fr() - 0.5) * 0.4, bx * 0.6 + ux * force * 0.5 + (this.fr() - 0.5) * 2, 0.8 + this.fr() * 1.2, bz * 0.6 + uz * force * 0.5 + (this.fr() - 0.5) * 2,
      0.5 + this.fr() * 0.4, 0.16 + this.fr() * 0.12, 0.62 + col[0], 0.66 + col[1], 0.60 + col[2], 0.30, 1.6);
    // ce qui tombe tout de suite sous le choc : une grande éclaboussure et quelques autres autour, du côté où ça gicle
    for (let i = 0; i < 4; i++) {
      const r = i ? 0.10 + this.fr() * 0.16 : 0.26 + this.fr() * 0.2, an = this.fr() * 6.283, e = i ? 0.3 + this.fr() * 1.3 : 0, px = x + ux * e + (this.fr() - 0.5) * e, pz = z + uz * e + (this.fr() - 0.5) * e;
      this.addSkid(px - Math.cos(an) * r, pz - Math.sin(an) * r, px + Math.cos(an) * r, pz + Math.sin(an) * r, r * 2, 0.6, 4);
    }
  }
  // Tout ce que projette un choc au point (s, d, y) : éclair, gerbe d'étincelles, verre, optiques, peinture, poussière, débris reconnaissables, liquides.
  // (ns, nd) : normale du contact, de A vers B ; (ts, td) : glissement de B contre A (m/s). B est nul pour un obstacle fixe.
  choc(A, B, s, d, y, ns, nd, sev, ts, td) {
    const a = this.toWorld(s, d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), cx = a.x, cz = a.z;
    const vms = B ? (A.vs + B.vs) * 0.5 : A.vs * 0.5, vmd = B ? (A.vd + B.vd) * 0.5 : A.vd * 0.5;
    const vx = sn * vms + cs * vmd, vz = cs * vms - sn * vmd;                        // vitesse moyenne des deux caisses, repère du monde
    const nwx = sn * ns + cs * nd, nwz = cs * ns - sn * nd;                          // la normale, repère du monde
    const tl = Math.hypot(ts, td), gl = Math.min(1, tl / 12), twx = tl > 0.01 ? (sn * ts + cs * td) / tl : 0, twz = tl > 0.01 ? (cs * ts - sn * td) / tl : 0;
    const k = clamp((sev - 3) / 22, 0, 1);
    this.gNow = this.gAt(s, d);
    // l'éclair : bref, blanc, il éclaire la tôle autour
    if (sev > 5.5) {
      this.fx(6, 0, cx, y + 0.1, cz, vx, 0, vz, 0.030 + 0.030 * k, 0.45 + 1.0 * k, 13 + 20 * k, 10 + 14 * k, 5.5 + 7 * k, 1, this.fr() * 6.283);
      this.lueur(cx, y + 0.35, cz, 3 + 4 * k, 2 + 9 * k, 1.5 + 6 * k, 0.7 + 2.6 * k, 0.030 + 0.035 * k);
    }
    // la gerbe : elle jaillit du plan de contact, en éventail, couchée dans le sens du glissement ; fines et vives, courantes, lourdes qui rebondissent
    const nE = Math.floor(clamp(sev * 1.2 + (tl > 5 ? tl * 1.5 : 0), 3, 84)), sp = 3 + sev * 0.40;
    for (let i = 0; i < nE; i++) {
      const an = this.fr() * 6.283, ca = Math.cos(an), up = Math.sin(an), w = (this.fr() - 0.5) * 0.9, g = gl * this.fr() * 1.3, v = sp * (0.3 + this.fr() * 1.0), q = 0.35 + this.fr() * 0.5;
      this.etinc(cx, y + (this.fr() - 0.5) * 0.3, cz, vx * q + (-nwz * ca + nwx * w + twx * g) * v, (up < -0.25 ? -up * 0.5 : up) * v * 0.9 + 0.5, vz * q + (nwx * ca + nwz * w + twz * g) * v);
    }
    // le verre, et les optiques des feux quand le choc est à un bout d'une voiture
    if (sev > 6) this.glassBurst(cx, y + 0.35, cz, vx, vz, Math.floor(clamp(sev * 3.2, 18, 110)), 3 + sev * 0.2);
    for (let q = 0; q < 2; q++) {
      const X = q ? B : A;
      if (!X) continue;
      const lz = (s - X.s) * Math.cos(X.yaw) + (d - X.d) * Math.sin(X.yaw), bout = lz > 1.5 ? 1 : lz < -1.5 ? -1 : 0, dm = X.dm;
      if (sev > 4.5 && bout) {
        const nb = Math.floor(clamp(sev * 0.9, 5, 22));
        if (bout > 0) { this.optiques(cx, y + 0.1, cz, vx, vz, ORANGE, nb >> 1, 2 + sev * 0.16); this.optiques(cx, y + 0.1, cz, vx, vz, [0.9, 0.95, 0.9], nb >> 1, 2 + sev * 0.16); }
        else this.optiques(cx, y + 0.1, cz, vx, vz, ROUGE, nb, 2 + sev * 0.16);
      }
      // le radiateur crève (liquide de refroidissement, vert), un carter se fend (huile), un réservoir fuit (essence, ambrée)
      if (sev > 7.5 && bout && X.nGic < 2 && (bout > 0 ? dm.front > 0.13 : dm.rear > 0.20)) {
        X.nGic++;
        const sg = X === A ? 1 : -1, col = bout < 0 ? [0.20, 0.13, 0.03] : X.nGic > 1 ? [0.02, 0.016, 0.012] : [0.08, 0.20, 0.05];
        this.giclee(s, d, y - 0.12, X.vs, X.vd, ns * sg * 0.3 + (this.fr() - 0.5), nd * sg * 0.3 + (this.fr() - 0.5), 9 + Math.floor(k * 17), 2.2 + sev * 0.13, col);
      }
      this.ecailles(X, cx, y, cz, vx, vz, Math.floor(clamp(sev * 0.75, 3, 22)), 1.5 + sev * 0.16);
    }
    // la poussière de la route et des tôles, chassée de part et d'autre
    for (let i = 0, nb = 3 + Math.floor(k * 6); i < nb; i++) {
      const g = 0.56 + this.fr() * 0.14, ca = (this.fr() < 0.5 ? -1 : 1) * (1.5 + this.fr() * 3.5) * (0.5 + k), w = (this.fr() - 0.5) * 2;
      this.fum(2, 1, cx + (this.fr() - 0.5), Math.max(this.gNow + 0.3, y - 0.3 + this.fr() * 0.5), cz + (this.fr() - 0.5), vx * 0.3 - nwz * ca + nwx * w, 0.5 + this.fr() * 1.3, vz * 0.3 + nwx * ca + nwz * w,
        0.8 + this.fr() * 0.8, 0.26 + this.fr() * 0.3, g * 1.04, g * 0.97, g * 0.88, 0.42 + 0.22 * k, 1.8 + 1.8 * k);
    }
    this.debris(A, B, s, d, y, sev, vms, vmd);
  }
  // Les débris d'un choc : tôle peinte déchirée, plastique noir de la calandre, baguettes chromées, morceaux d'optiques, tronçons de pare-chocs, enjoliveurs.
  debris(A, B, s, d, y, sev, vms, vmd) {
    const D = this.D, n = Math.floor(clamp(sev * 0.5, 2, 11));
    const lance = (X, kind, hx, hy, hz, col, mat, vie) => {
      const an = this.fr() * 6.283, sp = 1 + this.fr() * (2.5 + sev * 0.22);
      return this.piece(kind, s + (this.fr() - 0.5) * 0.8, d + (this.fr() - 0.5) * 0.8, y + this.fr() * 0.3, vms + Math.cos(an) * sp, 1.2 + this.fr() * (2 + sev * 0.12), vmd + Math.sin(an) * sp, hx, hy, hz, col[0], col[1], col[2], mat, vie);
    };
    for (let i = 0; i < n; i++) {
      const X = B && this.fr() < 0.5 ? B : A, r = this.fr();
      const lz = (s - X.s) * Math.cos(X.yaw) + (d - X.d) * Math.sin(X.yaw);
      if (r < 0.30) lance(X, 0, 0.04 + this.fr() * 0.10, 0.005 + this.fr() * 0.006, 0.03 + this.fr() * 0.08, this.peint(X), 0.5, 16 + this.fr() * 10);
      else if (r < 0.52) lance(X, 0, 0.022 + this.fr() * 0.05, 0.012 + this.fr() * 0.022, 0.022 + this.fr() * 0.05, NOIR, 0, 16 + this.fr() * 10);
      else if (r < 0.68) lance(X, 0, 0.07 + this.fr() * 0.15, 0.007, 0.011, CHROME, 1, 18 + this.fr() * 8);
      else {
        // un morceau d'optique : rouge à l'arrière, orange ou clair à l'avant et sur les flancs
        const col = lz < -1.3 ? ROUGE : this.fr() < 0.6 ? ORANGE : [0.78, 0.84, 0.82];
        const j = lance(X, 0, 0.022 + this.fr() * 0.04, 0.005 + this.fr() * 0.007, 0.018 + this.fr() * 0.03, col, 3, 18 + this.fr() * 8);
        if (j >= 0) D.sub[j] = 3;
      }
    }
    for (let q = 0; q < 2; q++) {
      const X = q ? B : A;
      if (!X) continue;
      const cy = Math.cos(X.yaw), sy = Math.sin(X.yaw), lz = (s - X.s) * cy + (d - X.d) * sy, lx = -(s - X.s) * sy + (d - X.d) * cy;
      // le pare-chocs chromé casse : un ou deux tronçons, parfois un butoir
      if (sev > 9 && Math.abs(lz) > 1.6) {
        for (let i = 0, nb = 1 + (sev > 17 ? 1 : 0) + (this.fr() < 0.4 ? 1 : 0); i < nb; i++) { const j = lance(X, 0, 0.09 + this.fr() * 0.17, 0.045, 0.05, CHROME, 1, 22 + this.fr() * 8); if (j >= 0) D.sub[j] = 1; }
        if (this.fr() < 0.5) { const j = lance(X, 0, 0.032, 0.075, 0.035, CHROME, 1, 22); if (j >= 0) D.sub[j] = 1; }
      }
      // un enjoliveur saute de la roue la plus proche du choc et part en roulant
      if (sev > 7.5 && X.upY > 0.5) for (let i = 0; i < 4; i++) {
        if ((X.enj >> i) & 1 || X.dm.parts.wheels[i] || Math.hypot(lx - WHEELS[i][0], lz - WHEELS[i][1]) > 1.25 || this.fr() > 0.5) continue;
        X.enj |= 1 << i;
        const sd = WHEELS[i][0] > 0 ? 1 : -1, p = this.lieu(X, WHEELS[i][0] + sd * 0.14, 0.335, WHEELS[i][1]), R = X.R, out = 2 + this.fr() * 3.5;
        const j = this.piece(0, p.s, p.d, p.y, X.vs * 0.8 + R[6] * sd * out + (this.fr() - 0.5) * 2, 1 + this.fr() * 2.5, X.vd * 0.8 + R[0] * sd * out + (this.fr() - 0.5) * 2, 0.012, 0.178, 0.178, 0.6, 0.6, 0.62, 2, 30);
        if (j < 0) continue;
        D.sub[j] = 2;
        // il part debout, comme la roue qui le portait
        const q0 = X.q; D.q[j * 4] = q0[0]; D.q[j * 4 + 1] = q0[1]; D.q[j * 4 + 2] = q0[2]; D.q[j * 4 + 3] = q0[3];
        D.w[j * 3] = (this.fr() - 0.5) * 6; D.w[j * 3 + 1] = (this.fr() - 0.5) * 6; D.w[j * 3 + 2] = (this.fr() - 0.5) * 6;
      }
    }
  }

  // Un nouvel accident commence : son sort est tiré ici. Un peu plus d'un sur quatre peut finir en explosion (la première épave très abîmée
  // par un gros choc prend feu, mèche allumée), un sur cinq en simple incendie, les autres ne brûlent pas. Encore faut-il qu'une voiture soit
  // assez abîmée, par un choc assez violent ; et une explosion met parfois le feu à sa voisine, qui saute à son tour. Mesuré sur de longues
  // séries : entre un gros accident sur trois et un sur quatre explose, un sur deux brûle.
  debutAccident() {
    this.accOuvert = true;
    this.stats.accidents++;
    this.accGros = false; this.accFeuVu = false; this.accBoumVu = false;
    // (le tirage dépend aussi de l'endroit : sinon le premier accident d'une partie aurait toujours le même sort)
    this.fS = (this.fS ^ Math.imul(Math.floor(this.pb.s * 3.7) | 0, 0x9E3779B1)) | 0; this.fr();
    const u = this.fr(), v = this.fr();
    if (this.boum) { this.feuLeft = this.boum === '0' ? 0 : 3; this.boumLeft = this.boum === '1' ? 3 : 0; }
    else { this.boumLeft = u < P_BOUM ? (v < 0.3 ? 2 : 1) : 0; this.feuLeft = u < P_BOUM ? (v < 0.3 ? 3 : 2) : u < P_FEU ? (v < 0.3 ? 2 : 1) : 0; }      // un gros carambolage peut en donner deux
  }
  eteint(b) { b.feuT = 0; b.feu = 0; b.feuDur = 0; b.meche = 0; b.explose = false; b.boumFin = false; b.suie = 0; b.colT = 0; b.vuBoum = false; b.nGic = 0; b.enj = 0; }
  // La voiture X vient d'encaisser un choc (violence sev, à l'abscisse lz de son repère). Moteur enfoncé ou réservoir écrasé : elle peut prendre feu,
  // après un instant de fumée noire ; si le sort de l'accident le veut (voir debutAccident()), ce feu a une mèche — il finira en explosion.
  // Une voiture déjà en feu qu'on percute de nouveau saute aussitôt.
  // La voiture du joueur ne brûle qu'une fois hors d'usage, et n'explose jamais avant la fin de la séquence : arrêtée pour de bon (voir feux()).
  allume(X, sev, lz) {
    const dm = X.dm, pb = this.pb;
    if (this.playerDyn && !this.accOuvert) this.debutAccident();      // (le premier choc de l'accident : son sort se tire maintenant)
    if (this.boum === '0' || Math.abs(X.s - pb.s) > 90 || X.explose) return;
    if (X.feuDur > 0 || X.feuT > 0) {
      if (X !== pb && X.meche === 0 && sev > 9.5 && this.boumLeft > 0) { X.meche = 0.10 + this.fr() * 0.25; this.boumLeft--; }
      return;
    }
    const avant = dm.front > (X === pb ? 0.42 : 0.33) && lz > 1.2, arriere = dm.rear > (X === pb ? 0.30 : 0.22) && lz < -1.2;
    if (!(avant || arriere) || sev < (X === pb ? 13 : 10.5)) return;
    if (this.feuLeft <= 0) return;
    this.feuLeft--;
    X.feuZ = avant ? 1 : -1;
    X.feuT = 0.35 + this.fr() * 1.0;
    X.smoke = Math.max(X.smoke, 8);
    if (this.boumLeft > 0 && sev > (X === pb ? 15 : 11.5)) {
      // (la voiture du joueur : une fois sur quatre ou cinq seulement, et à la toute fin — sinon elle brûle sans plus, et l'explosion reste à prendre)
      if (X !== pb) { this.boumLeft--; X.meche = 1.3 + this.fr() * 2.2; }      // (la mèche ne brûle qu'une fois le feu pris)
      else if (this.boum === '1' || this.fr() < 0.32) { this.boumLeft--; X.boumFin = true; }
    }
  }
  // Par image : les feux prennent, brûlent, noircissent la tôle, s'éteignent ; les mèches se consument ; les éclairs passent.
  feux(dt) {
    const pb = this.pb;
    let lvl = 0;
    this.nLumFeu = 0;
    for (let i = -1; i < this.bodies.length; i++) {
      const b = i < 0 ? pb : this.bodies[i];
      if (!(b.feuT > 0 || b.feuDur > 0 || b.feu > 0)) continue;
      if (b.feuT > 0) {
        b.feuT -= dt;
        if (b.feuT > 0) continue;
        b.feuT = 0; b.feuDur = 10 + this.fr() * 6;
        this.stats.incendies++;
        if (this.playerDyn && !this.accFeuVu) { this.accFeuVu = true; this.stats.accFeu++; }
      }
      const cible = b.feuDur > 0 ? (b.explose ? 0.35 + 0.65 * Math.min(1, b.feuDur / 6) : Math.min(1, b.feuDur / 3)) : 0;
      if (b.feuDur > 0) b.feuDur -= dt;
      b.feu += (cible - b.feu) * (1 - Math.exp(-dt / (cible > b.feu ? 0.7 : 1.5)));
      if (b.feuDur <= 0 && b.feu < 0.04) { b.feu = 0; b.smoke = Math.max(b.smoke, 5); continue; }
      b.suie = Math.min(1, b.suie + dt * 0.13 * b.feu);
      const dist = Math.hypot(b.s - pb.s, b.d - pb.d);
      // la voiture du joueur : seulement une fois la séquence jouée — elle est arrêtée pour de bon, en flammes ; alors sa mèche s'allume, courte
      if (b === pb && b.boumFin && !b.explose && b.meche === 0 && this.playerDyn && !this.fadePhase && b.feu > 0.6 && (this.stopT || 0) > 0.8 && this.tDyn > 2.5) { b.boumFin = false; b.meche = 0.6; }
      if (b.meche !== 0) {
        b.meche -= dt;
        // la mèche arrive au bout tout près de notre épave : l'accident n'est pas fini (ni gros plan final, ni fondu avant l'explosion)
        if (b.meche < 1.6 && dist < 45 && this.playerDyn && !this.fadePhase) this.tChoc = this.tReal;
        // juste avant : la caméra de crash, si elle tourne, vient se placer (une demande de plan comme une autre, voir shot())
        // (A et B sont la même épave : c'est elle que la caméra suit, comme pour un choc entre deux autres voitures)
        if (b.meche < 0.8 * this.ts && !b.vuBoum && this.cam.on && this.playerDyn && !this.fadePhase && dist < 45) {
          b.vuBoum = true;
          this.shot({ s: b.s, d: b.d, y: 0.8, A: b, B: b === pb ? null : b, kind: 'suite', dir: b.vs >= 0 ? 1 : -1, sev: 24, side: b.d > 1.2 ? -1 : 1 }, 1.0);
        }
        // (pas en plein vol : la mèche attend que l'épave soit retombée, deux secondes et demie au plus)
        if (b.meche <= 0) { if (b.y > HC + 0.45 && b.meche > -2.5) b.meche = Math.min(b.meche, -1e-3); else { b.meche = 0; this.explosion(b); } }
      }
      if (dist < 95) { this.brule(b, dt, dist > 40); lvl = Math.max(lvl, b.feu * clamp(1.25 - dist / 55, 0, 1)); }
    }
    this.feuLvl = lvl;
    for (let i = this.lum.length - 1; i >= 0; i--) { const L = this.lum[i]; L.t += dt; if (L.t >= L.dur) this.lum.splice(i, 1); }
  }
  // Une voiture qui brûle : des flammes qui lèchent la tôle là où est le foyer, des braises, une colonne de fumée noire qui rougeoie à sa base,
  // et sa lueur sur le sol et les voitures voisines.
  brule(b, dt, loin = false) {
    const F = b.feu, dm = b.dm, R = b.R, tout = b.explose;
    const a = this.toWorld(b.s, b.d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), ax = a.x, az = a.z;
    const bvx = sn * b.vs + cs * b.vd, bvz = cs * b.vs - sn * b.vd;
    this.gNow = this.gAt(b.s, b.d);
    // un point du foyer, dans le repère du monde
    let px = 0, py = 0, pz = 0;
    const foyer = () => {
      let lx = (this.fr() - 0.5) * 1.5, ly, lz;
      const z = tout ? (this.fr() < 0.4 ? 1 : this.fr() < 0.5 ? -1 : 0) : b.feuZ;
      if (z > 0) { lz = 0.80 + this.fr() * (1.30 - dm.front); ly = dm.parts.hood ? 0.60 + this.fr() * 0.2 : 0.84 + this.fr() * 0.08; }
      else if (z < 0) { lz = -2.20 + dm.rear + this.fr() * 0.95; ly = this.fr() < 0.35 ? 0.30 : 0.88; if (ly < 0.5) lx = (this.fr() < 0.5 ? -1 : 1) * (0.75 + this.fr() * 0.2); }
      else { lz = -0.9 + this.fr() * 1.5; ly = this.fr() < 0.5 ? 0.98 : 1.26 - dm.roof; lx *= 1.15; }
      const hy = ly - HC, rd = R[0] * lx + R[1] * hy + R[2] * lz, rs = R[6] * lx + R[7] * hy + R[8] * lz;
      px = ax + sn * rs + cs * rd; pz = az + cs * rs - sn * rd; py = Math.max(this.gNow + 0.15, b.y + R[3] * lx + R[4] * hy + R[5] * lz);
    };
    const mx = -bvx * 0.045 + this.wX * 0.22, mz = -bvz * 0.045 + this.wZ * 0.22;      // les flammes se couchent dans le vent de la course et la brise
    b.eFl += dt * (tout ? 95 : 76) * F;
    while (b.eFl >= 1) {
      b.eFl -= 1;
      if (this.nFl >= FLAMMES_MAX) continue;
      foyer();
      // une fois sur deux le corps du brasier, trapu, sinon une langue qui monte
      // (plus grandes qu'avant, et de temps en temps une grande langue qui monte au-dessus du toit)
      const corps = this.fr() < 0.5, w = (corps ? 0.28 + this.fr() * 0.26 : 0.16 + this.fr() * 0.22) * (0.70 + 0.75 * F) * (tout ? 1.25 : 1);
      const h = w * (corps ? 1.6 + this.fr() * 1.0 : (2.8 + this.fr() * 2.2) * (this.fr() < 0.14 ? 1.8 : 1));
      this.fx(4, corps ? 1 : 0, px, py - 0.08, pz, bvx, 0.2 + this.fr() * 0.8, bvz, 0.24 + this.fr() * 0.22, w, mx * h, h, mz * h, 1, 0, 0, 1, 0.8 + 0.45 * this.fr());
      this.nFl++;
    }
    b.eBr += dt * 7 * F;
    while (b.eBr >= 1) {
      b.eBr -= 1;
      foyer();
      const hot = 0.6 + this.fr() * 0.4;
      this.fx(0, 3, px, py + 0.3, pz, bvx * 0.5 + (this.fr() - 0.5) * 1.6, 1.5 + this.fr() * 2.6, bvz * 0.5 + (this.fr() - 0.5) * 1.6, 1.2 + this.fr() * 1.8, 0.010 + this.fr() * 0.012, 15 * hot, 5 * hot * hot, 0.7 * hot);
    }
    // (peu de bouffées, mais grosses et denses : la colonne monte à quatre ou cinq mètres, penche avec la brise et s'efface)
    b.eFn += dt * (4 + 4 * F) * (loin ? 0.5 : 1);
    while (b.eFn >= 1) {
      b.eFn -= 1;
      foyer();
      const g = 0.014 + this.fr() * 0.018;
      this.fum(3, 2, px, py + 0.25 + this.fr() * 0.6, pz, bvx * 0.6 + (this.fr() - 0.5) * 0.5, 1.8 + this.fr() * 0.9, bvz * 0.6 + (this.fr() - 0.5) * 0.5, 3.4 + this.fr() * 1.4, 0.26 + this.fr() * 0.16, g * 1.1, g, g * 0.92, 1.3, 0.75 + this.fr() * 0.35, 0.45 * F);
    }
    // des boules de feu qui roulent hors du brasier : orange vif, elles montent vite, se tordent et noircissent en fumée
    b.eFb += dt * 4.5 * F * (loin ? 0.4 : 1);
    while (b.eFb >= 1) {
      b.eFb -= 1;
      foyer();
      const g = 0.02 + this.fr() * 0.02;
      this.fum(3, 2, px, py + 0.2, pz, bvx * 0.7 + (this.fr() - 0.5) * 0.8, 2.6 + this.fr() * 1.4, bvz * 0.7 + (this.fr() - 0.5) * 0.8, 1.7 + this.fr() * 0.7, 0.24 + this.fr() * 0.18, g * 1.1, g, g * 0.92, 1.3, 0.55 + this.fr() * 0.25, 0.95 + this.fr() * 0.3);
    }
    // après l'explosion : la colonne brûlante qui nourrit le champignon
    if (b.colT > 0) {
      b.colT -= dt;
      if (this.fr() < dt * 9) {
        const g = 0.02 + this.fr() * 0.02;
        this.fum(3, 3, ax + (this.fr() - 0.5) * 1.6, b.y + 0.6, az + (this.fr() - 0.5) * 1.6, bvx * 0.3, 4.5 + this.fr() * 2.5, bvz * 0.3, 2.2 + this.fr() * 1.2, 0.5 + this.fr() * 0.25, g * 1.1, g, g * 0.92, 1.2, 0.3, 0.8 + this.fr() * 0.3);
      }
    }
    // la mèche arrive au bout : le moteur crache des étincelles
    if (b.meche > 0 && b.meche < 0.7 && this.fr() < dt * 26) { foyer(); this.etinc(px, py + 0.1, pz, bvx + (this.fr() - 0.5) * 5, 3 + this.fr() * 6, bvz + (this.fr() - 0.5) * 5, this.fr() < 0.6 ? 1 : 0); }
    // la lueur : elle vacille
    if (this.nLumFeu < 2) {
      const t = this.tSim * 9 + b.id * 3.1, vac = 0.72 + 0.16 * Math.sin(t) + 0.12 * Math.sin(t * 2.7 + 1.3), k = F * vac * (tout ? 1.5 : 1);
      const L = this.lumFeu[this.nLumFeu] || (this.lumFeu[this.nLumFeu] = {});
      const lz = tout ? 0 : b.feuZ > 0 ? 1.4 - dm.front * 0.5 : -1.7, hy = 1.55 - HC;
      const rd = R[1] * hy + R[2] * lz, rs = R[7] * hy + R[8] * lz;
      L.x = ax + sn * rs + cs * rd; L.z = az + cs * rs - sn * rd; L.y = Math.max(this.gNow + 0.9, b.y + R[4] * hy + R[5] * lz);
      L.r = 5 + 2.5 * F; L.cr = 5.2 * k; L.cg = 1.7 * k; L.cb = 0.2 * k;
      this.nLumFeu++;
    }
  }
  // Une pièce en flammes (rang i) : son sillage de feu et de fumée en vol, quelques flammes là où elle est retombée.
  pieceEnFeu(i, dt) {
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
    if (this.fr() < 0.32) { const g = 0.03 + this.fr() * 0.03; this.fum(3, 2, a.x, D.y[i] + 0.1, a.z, vx * 0.3, 0.6 + this.fr() * 0.6, vz * 0.3, 1.2 + this.fr() * 0.8, 0.10 + t * 0.6, g, g, g, 0.5, 0.35, 0.25); }
  }
  // L'explosion de la voiture X : éclair, boule de feu qui se déploie puis monte et noircit en champignon, onde de choc au sol, gerbe, verre, débris
  // en flammes ; capot, coffre et portières soufflés ; l'épave saute sur place et reste calcinée ; tout ce qui est proche est poussé (voir souffle()).
  explosion(X) {
    const pb = this.pb, dm = X.dm, D = this.D;
    X.explose = true; X.meche = 0; X.boumFin = false; X.suie = 1; X.feuZ = 0; X.feuT = 0; X.feu = 1; X.feuDur = 9 + this.fr() * 5; X.smoke = 0; X.colT = 0.75;
    this.stats.explosions++;
    if (X === pb) { this.stats.explosionsJoueur = (this.stats.explosionsJoueur || 0) + 1; this.tBoumJoueur = this.tReal; }      // FIN DE MANCHE : voir frame()
    if (this.playerDyn && !this.accBoumVu) { this.accBoumVu = true; this.stats.accBoum++; }
    // l'épave saute sur place
    X.sleep = false; X.still = 0; X.gele = false; X.nDes = 0;
    X.vy = Math.min(5.2, Math.max(X.vy, 0) * 0.5 + 3.3 + this.fr() * 1.5);
    X.w[0] += (this.fr() - 0.5) * 3.0; X.w[2] += (this.fr() - 0.5) * 3.4; X.w[1] += (this.fr() - 0.5) * 1.4;
    X.vs += (this.fr() - 0.5) * 2; X.vd += (this.fr() - 0.5) * 2;
    // plus une vitre, plus un feu ; capot, coffre, portières et parfois une roue sont soufflés, en flammes
    this.vitres(dm, 2); dm.lamps = 15; dm.hood = 1; dm.trunk = Math.max(dm.trunk, 0.7); dm.steam = 0; dm.leak = 0;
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
    this.souffle(X, 13);
    const dist = Math.hypot(X.s - pb.s, X.d - pb.d);
    if (dist > 120) return;
    const a = this.toWorld(X.s, X.d, this._b), sn = Math.sin(a.th), cs = Math.cos(a.th), x = a.x, z = a.z, y = X.y + 0.2;
    const g0 = this.gNow = this.gAt(X.s, X.d), bvx = (sn * X.vs + cs * X.vd) * 0.3, bvz = (cs * X.vs - sn * X.vd) * 0.3;
    const cam = this.camRef, crx = cam ? cam.r[0] : 1, crz = cam ? cam.r[2] : 0;
    // l'éclair, et sa lumière sur tout le carrefour
    this.fx(6, 0, x, y + 0.6, z, 0, 0, 0, 0.045, 4.0, 30, 24, 13, 1, this.fr() * 6.283);
    this.lueur(x, y + 2.2, z, 28, 60, 34, 12, 0.20);
    // l'onde de choc, et la poussière qu'elle chasse au ras du sol
    this.fx(7, 0, x, g0 + 0.04, z, 0, 0, 0, 0.42, 1.2, 0.60, 0.56, 0.50, 0.42, 0, 0, 58);
    for (let i = 0; i < 10; i++) {
      const an = (i + this.fr()) / 10 * 6.283, sp = 9 + this.fr() * 6, g = 0.50 + this.fr() * 0.1;
      this.fum(2, 1, x + Math.cos(an) * 1.6, g0 + 0.3, z + Math.sin(an) * 1.6, Math.cos(an) * sp, 0.3 + this.fr() * 0.5, Math.sin(an) * sp, 1.0 + this.fr() * 0.6, 0.4 + this.fr() * 0.25, g * 1.05, g * 0.96, g * 0.84, 0.24, 2.2);
    }
    // la boule de feu : des volutes brûlantes lancées en tous sens, que leur chaleur fait monter ; elles roulent vers l'extérieur
    for (let i = 0; i < 15; i++) {
      const an = this.fr() * 6.283, el = 0.25 + this.fr() * 1.2, sp = 3.5 + this.fr() * 5, dx = Math.cos(an) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(an) * Math.cos(el), g = 0.028 + this.fr() * 0.03;
      const j = this.fum(3, 3, x + dx * 0.8, y + 0.5 + dy * 0.6, z + dz * 0.8, bvx + dx * sp, dy * sp * 0.75 + 1.2, bvz + dz * sp, 2.5 + this.fr() * 1.5, 0.50 + this.fr() * 0.22, g * 1.1, g, g * 0.92, 1.2, 0.30 + this.fr() * 0.2, 0.85 + this.fr() * 0.25);
      if (j >= 0) this.P.vrot[j] = (dx * crx + dz * crz >= 0 ? -1 : 1) * (0.7 + this.fr() * 1.1);
    }
    // la gerbe et les braises qui retombent
    for (let i = 0; i < 70; i++) {
      const an = this.fr() * 6.283, el = this.fr() * 1.4, sp = 7 + this.fr() * 16;
      this.etinc(x + Math.cos(an) * 0.8, y + 0.5, z + Math.sin(an) * 0.8, Math.cos(an) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(an) * Math.cos(el) * sp);
    }
    for (let i = 0; i < 24; i++) {
      const an = this.fr() * 6.283, sp = 2 + this.fr() * 7, hot = 0.6 + this.fr() * 0.4;
      this.fx(0, 3, x + Math.cos(an), y + 1 + this.fr(), z + Math.sin(an), Math.cos(an) * sp, 4 + this.fr() * 7, Math.sin(an) * sp, 1.6 + this.fr() * 2.2, 0.012 + this.fr() * 0.014, 15 * hot, 5 * hot * hot, 0.7 * hot);
    }
    this.glassBurst(x, y + 0.6, z, bvx, bvz, 90, 10);
    this.ecailles(X, x, y + 0.5, z, bvx, bvz, 30, 9);
    // les débris : des morceaux en flammes qui montent haut et retombent en brûlant, des tôles noircies
    for (let i = 0; i < 18; i++) {
      const an = this.fr() * 6.283, sp = 3 + this.fr() * 9, enFeu = i < 10, plat = this.fr() < 0.75;
      const j = this.piece(0, X.s + Math.cos(an) * 1.2, X.d + Math.sin(an) * 0.9, y + 0.6 + this.fr() * 0.5, X.vs * 0.3 + Math.cos(an) * sp, 4.5 + this.fr() * 8, X.vd * 0.3 + Math.sin(an) * sp,
        plat ? 0.06 + this.fr() * 0.15 : 0.03 + this.fr() * 0.05, plat ? 0.005 + this.fr() * 0.007 : 0.025 + this.fr() * 0.03, plat ? 0.05 + this.fr() * 0.11 : 0.03 + this.fr() * 0.05, 0, 0, 0, 4, 18 + this.fr() * 8);
      if (j >= 0 && enFeu) D.feu[j] = 1.6 + this.fr() * 3.6;
    }
    // la brûlure sur la chaussée
    { const r = 3.0 + this.fr() * 0.8, an = this.fr() * 6.283; this.addSkid(x - Math.cos(an) * r, z - Math.sin(an) * r, x + Math.cos(an) * r, z + Math.sin(an) * r, r * 2, 0.88, 3); }
    const pres = clamp(1.25 - dist / 70, 0.15, 1);
    this.shakeReq = Math.max(this.shakeReq, 0.45 * pres);
    this.noise('explosion', pres);
    // pendant une séquence de crash : l'explosion se regarde au ralenti, et l'accident n'est pas fini
    if (this.playerDyn && !this.fadePhase && dist < 70) {
      this.tChoc = this.tReal;
      if (this.cam.on) {
        this.slowTarget = 0.16; this.slowHold = Math.max(this.slowHold, 2.3);
        // le plan qui regardait l'épave reste sur elle le temps de l'explosion
        const T = this.cam.temoin;
        if (T && (T.A === X || T.B === X)) T.t = Math.min(T.t, 0.3);
      }
    }
  }
  // Le souffle d'une explosion, dans un rayon R : il pousse les épaves (et la voiture du joueur si elle en est une), réveille les voitures garées
  // ou arrêtées toutes proches, envoie valser les passants (registre burlesque : des pantins) et casse le mobilier léger.
  souffle(X, R) {
    const pb = this.pb, w = this.world;
    const pousse = (b) => {
      const ds = b.s - X.s, dd = b.d - X.d, l = Math.hypot(ds, dd);
      if (l > R || b === X) return;
      const k = 1 - l / R, f = k * k * 9.5 * Math.min(1.2, 1450 / b.m), us = l > 0.3 ? ds / l : 1, ud = l > 0.3 ? dd / l : 0;
      b.sleep = false; b.still = 0; b.gele = false; b.nDes = 0;
      b.vs += us * f; b.vd += ud * f; b.vy = Math.min(4.5, Math.max(b.vy, 0) + f * 0.28);
      b.w[1] += (this.fr() - 0.5) * f * 0.35; b.w[2] += (this.fr() - 0.5) * f * 0.25;
      if (k > 0.3) this.vitres(b.dm, k > 0.55 ? 2 : 1);
      // une voisine déjà en feu saute à son tour, une fois sur deux ; une voisine très abîmée prend feu
      if (b !== pb && !b.explose && k > 0.45 && this.boum !== '0') {
        if (b.feuDur > 0 && b.meche === 0 && this.fr() < 0.5) b.meche = 0.5 + this.fr() * 0.7;
        else if (!(b.feuDur > 0 || b.feuT > 0) && (b.dm.front > 0.3 || b.dm.rear > 0.2) && this.fr() < 0.5) { b.feuZ = b.dm.front > 0.3 ? 1 : -1; b.feuT = 0.2 + this.fr() * 0.8; }
      }
    };
    for (const b of this.bodies) pousse(b);
    if (this.playerDyn && X !== pb) pousse(pb);
    let n = 0;
    for (const c of w.traffic) { if (c.body || n >= 3 || Math.hypot(c.s - X.s, c.d - X.d) > 7) continue; const b = this.bodyOf(c); b.age = 0.3; pousse(b); n++; }
    for (const c of w.cross) { if (c.body || n >= 3 || Math.hypot(c.s - X.s, c.d - X.d) > 7) continue; const b = this.bodyOfCross(c); b.age = 0.3; pousse(b); n++; }
    n = 0;
    for (const k of this.parked()) { if (n >= 2 || Math.hypot(k.s - X.s, k.d - X.d) > 6 || this.parkedGone.has(Math.round((k.s - 3.3) / 6.6))) continue; pousse(this.bodyOfParked(k)); n++; }
    const cs = w.casse;
    if (!cs) return;
    if (w.pietonsProches && cs.renverser) {
      const L = w.pietonsProches(cs.time || 0, this._pp || (this._pp = []));
      for (let i = L.length - 1; i >= 0; i--) {
        const e = L[i], ds = e.sn - X.s, dd = e.d - X.d, l = Math.hypot(ds, dd);
        if (l > 11) continue;
        const v = 4 + 9 * (1 - l / 11);
        cs.renverser(e, ds / (l || 1) * v, dd / (l || 1) * v, this.fr() - 0.5, false);
      }
    }
    if (cs.liste && cs.casser) for (const o of cs.liste) {
      if (o.parti || o.T.mur || o.T.accroche || o.T.m > 500) continue;
      const ds = o.cs - X.s, dd = o.cd - X.d, l0 = Math.hypot(ds, dd), l = Math.max(0, l0 - Math.max(o.hs, o.hd)), v = 16 * (1 - l / 8.5);
      if (l > 8.5 || v < Math.max(o.T.vMin, 3) + 2) continue;
      cs.casser(o, ds / (l0 || 1) * v, dd / (l0 || 1) * v, X.s, X.d);
    }
  }

  // Dessin de toutes les particules et des lueurs, en cinq groupes : opaques (verre, écailles, gouttes), lueurs portées sur le décor, ondes au sol,
  // fumées et flammes (triées de la plus lointaine à la plus proche, recouvrement borné), étincelles et éclairs.
  drawFx(setCommon, ox, oz) {
    const gl = this.gl, P = this.P, B = this.fxBuf, cam = this.camRef, nL = this.lum.length + this.nLumFeu + (this.lumPolice ? this.lumPolice.length : 0);
    if (!P.n && !nL) return;
    const idx = this._idx || (this._idx = new Uint16Array(MAXP)), key = this._key || (this._key = new Float32Array(MAXP)), cnt = this._cnt || (this._cnt = [0, 0, 0, 0, 0]);
    cnt[0] = cnt[1] = cnt[2] = cnt[3] = cnt[4] = 0;
    const cpx = cam ? cam.pos[0] + ox : 0, cpy = cam ? cam.pos[1] : 0, cpz = cam ? cam.pos[2] + oz : 0, fx = cam ? cam.f[0] : 0, fy = cam ? cam.f[1] : 0, fz = cam ? cam.f[2] : 1;
    const tanA = cam ? 4 * cam.tanX * cam.tanY : 1;
    // >>> CAMÉRAS pendant un plan de crash la fumée est plus légère, et s'efface de plus loin devant l'objectif : on voit la tôle à travers
    // (en conduite, la caméra suit à 6,5 m : la fumée d'échappement, juste derrière le pare-chocs, doit rester pleine)
    let fumA = this.cam.on ? 0.66 : 1, fum0 = this.cam.on ? 2.0 : 0.9, fum1 = this.cam.on ? 7.5 : 3.4;
    // <<< CAMÉRAS
    // (en plan serré, la fumée qui est à la hauteur du sujet ou derrière lui reste pleine : seule celle qui passe devant l'objectif s'efface)
    let sx = 0, sy = 0, sz = 0, suj = false;                  // le sujet du plan, repère du monde
    if (this.cam.on) {
      const C = this.cam, ds = Math.hypot(C.ps - C.fs, C.pd - C.fd, C.py - C.fy), w = this.toWorld(C.fs, C.fd, this._w);
      if (ds > 1 && ds < 9.4) { fum1 = Math.max(2.4, ds * 0.8); fum0 = Math.min(2.0, fum1 * 0.45); }
      sx = w.x; sy = C.fy; sz = w.z; suj = true;
    }
    const vis = this._vis || (this._vis = new Float32Array(MAXP));
    let nS = 0, couv = 0, couvN = 0, eclair = false;
    for (let i = 0; i < P.n; i++) {
      const k = P.kind[i], g = GRP[k];
      if (k === 6) eclair = true;
      if (g !== 3) { cnt[g]++; continue; }
      const dx = P.x[i] - cpx, dy = P.y[i] - cpy, dz = P.z[i] - cpz, dep = dx * fx + dy * fy + dz * fz, r = P.size[i];
      if (dep < -r) continue;                                   // derrière la caméra
      if (k === 3) {
        // la place que la bouffée prend à l'image ; trop près de l'objectif elle est invisible, on ne la dessine pas
        const dist = Math.hypot(dx, dy, dz), v = (dist - fum0) / (fum1 - fum0);
        if (v < 0.04) continue;
        const c = Math.min(1, 2.4 * r * r / (Math.max(dep, 0.5) * Math.max(dep, 0.5) * tanA));
        if (P.typ[i] >= 3) couvN += c; else couv += c;      // (la suie de l'échappement passe avec la fumée noire)
        // ce qu'on garde en premier quand il y en a trop : la fumée du sujet du plan, puis les bouffées les plus nettes (loin de l'objectif),
        // puis au hasard de leur graine
        vis[i] = 0.25 * Math.min(1, v) + 0.40 * P.seed[i] + (suj ? 0.35 * clamp(1.5 - Math.hypot(P.x[i] - sx, P.y[i] - sy, P.z[i] - sz) / 6, 0, 1) : 0.2) + (P.heat[i] > 0.12 ? 0.6 : 0);
      }
      key[i] = dep; idx[nS++] = i;
    }
    if (nS > 1 && cam) idx.subarray(0, nS).sort((a, b) => key[b] - key[a]);
    // trop de fumée à l'image : chaque bouffée a son seuil, les premières à s'effacer sont toujours les mêmes (pas de clignotement)
    // (la fumée noire et les boules de feu passent d'abord ; la poussière, la gomme et la vapeur se partagent ce qui reste)
    const gardeN = couvN > COUV_MAX ? COUV_MAX / couvN : 1, reste = Math.max(COUV_MAX - couvN, COUV_MAX * 0.25), garde = couv > reste ? reste / couv : 1;
    this.couv = couv + couvN;
    const stk = 0.030 * (0.22 + 0.78 * this.ts);                  // filmées au ralenti, les étincelles filent moins : des traits courts à tête vive
    const pose = (o, i, kq) => {
      const k = P.kind[i], lf = P.life[i] / P.max[i];
      B[o] = P.x[i] - ox; B[o + 1] = P.y[i]; B[o + 2] = P.z[i] - oz; B[o + 3] = P.size[i];
      B[o + 4] = P.r[i]; B[o + 5] = P.g[i]; B[o + 6] = P.b[i];
      // (la suie de l'échappement s'efface plus tôt en approchant de l'objectif : un panache autour de la voiture, pas un voile sur l'image)
      const kS = k === 3 && P.typ[i] === 4 && !this.cam.on ? clamp((Math.hypot(P.x[i] - cpx, P.y[i] - cpy, P.z[i] - cpz) - 1.3) / 1.7, 0, 1) : 1;
      B[o + 7] = k === 3 ? P.a[i] * kS * Math.min(1, lf * 2.2) * (P.ech[i] ? 1 : Math.min(1, (1 - lf) * (P.typ[i] === 3 && P.heat[i] < 0.5 ? 4.5 : 9) + 0.15)) * kq : k === 0 ? Math.min(1, lf * 3) : k === 6 ? P.a[i] * lf : k === 7 ? P.a[i] * lf * lf * Math.min(1, (1 - lf) * 8) : P.a[i];
      if (k === 0 || k === 5) { const f = k === 0 ? (P.typ[i] === 3 ? 0.012 : stk) : 0.010; B[o + 8] = P.vx[i] * f; B[o + 9] = P.vy[i] * f; B[o + 10] = P.vz[i] * f; }
      else if (k === 4) { const h = 0.70 + 0.55 * (1 - lf); B[o + 8] = P.r[i] * h; B[o + 9] = P.g[i] * h; B[o + 10] = P.b[i] * h; }
      else { B[o + 8] = P.rot[i]; B[o + 9] = P.hits[i] > 200 ? Math.min(1, P.life[i]) : 1; B[o + 10] = 0; }
      B[o + 11] = k;
      B[o + 12] = P.seed[i]; B[o + 13] = 1 - lf; B[o + 14] = P.typ[i];
      B[o + 15] = k === 3 || k === 4 ? P.heat[i] : P.hits[i] > 200 ? 1 : 0;
    };
    const groupe = (g) => { let n = 0; for (let i = 0; i < P.n; i++) if (GRP[P.kind[i]] === g) pose(n++ * PSTR, i, 1); return n; };
    const envoie = (n) => { gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * PSTR), gl.DYNAMIC_DRAW); gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, n); };
    setCommon(this.pFx);
    gl.bindVertexArray(this.fxVao.va); gl.bindBuffer(gl.ARRAY_BUFFER, this.fxVao.ib);
    this.pFx.set('uFum', fumA, fum0, fum1);
    this.pFx.set('uSoft', 1, 1, 0);
    if (cnt[0]) { const n = groupe(0); gl.disable(gl.BLEND); gl.depthMask(true); envoie(n); }
    // la profondeur de la scène : la fumée s'y fond, les lueurs y retrouvent ce qu'elles éclairent
    let soft = null;
    if (nS || nL || eclair) {
      soft = this.depthCopy();
      if (soft) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, soft.tex); this.pFx.set('uDepth', 7); this.pFx.set('uSoft', 1 / soft.w, 1 / soft.h, 1); }
    }
    gl.enable(gl.BLEND); gl.depthMask(false);
    if (nL && soft && cam) {
      // les lueurs, quatre au plus, en une seule passe plein écran découpée au rectangle qu'elles couvrent à l'image
      // (sans test de profondeur : c'est la profondeur copiée qui dit où est la scène)
      const U = this._lu || (this._lu = new Float32Array(16)), C = this._lc || (this._lc = new Float32Array(16));
      C.fill(0);
      let n = 0, x0 = 1, y0 = 1, x1 = -1, y1 = -1;
      const une = (x, y, z, r, cr, cg, cb) => {
        if (n >= 4) return;
        const dx = x - cpx, dy = y - cpy, dz = z - cpz, dep = dx * fx + dy * fy + dz * fz;
        if (dep < -r) return;
        const o = n++ * 4;
        U[o] = x - ox; U[o + 1] = y; U[o + 2] = z - oz; U[o + 3] = r; C[o] = cr; C[o + 1] = cg; C[o + 2] = cb; C[o + 3] = 1;
        if (dep - r < 0.5) { x0 = y0 = -1; x1 = y1 = 1; return; }                // la caméra est dans la sphère éclairée : tout l'écran
        const px = (dx * cam.r[0] + dy * cam.r[1] + dz * cam.r[2]) / (dep * cam.tanX), py = (dx * cam.u[0] + dy * cam.u[1] + dz * cam.u[2]) / (dep * cam.tanY);
        const k = r / (dep - r) * 1.05, rx = k / cam.tanX, ry = k / cam.tanY;
        x0 = Math.min(x0, px - rx); x1 = Math.max(x1, px + rx); y0 = Math.min(y0, py - ry); y1 = Math.max(y1, py + ry);
      };
      for (let i = this.lum.length - 1; i >= 0; i--) { const L = this.lum[i], q = 1 - L.t / L.dur, k = q * q; une(L.x, L.y, L.z, L.r, L.cr * k, L.cg * k, L.cb * k); }
      for (let i = 0; i < this.nLumFeu; i++) { const L = this.lumFeu[i]; une(L.x, L.y, L.z, L.r, L.cr, L.cg, L.cb); }
      for (const L of this.lumPolice || []) une(L.x, L.y, L.z, L.r, L.cr, L.cg, L.cb);      // POLICE : éclats de la rampe
      x0 = Math.max(x0, -1); y0 = Math.max(y0, -1); x1 = Math.min(x1, 1); y1 = Math.min(y1, 1);
      if (n && x1 > x0 && y1 > y0) {
        const sx = Math.floor((x0 * 0.5 + 0.5) * soft.w), sy = Math.floor((y0 * 0.5 + 0.5) * soft.h);
        this.pFx.set('uLum', U); this.pFx.set('uLumC', C);
        B.fill(0, 0, PSTR); B[11] = 8;
        gl.enable(gl.SCISSOR_TEST); gl.scissor(sx, sy, Math.ceil((x1 * 0.5 + 0.5) * soft.w) - sx, Math.ceil((y1 * 0.5 + 0.5) * soft.h) - sy);
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE, gl.ZERO, gl.ONE); gl.disable(gl.DEPTH_TEST);
        envoie(1);
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
      }
    }
    if (cnt[2]) {
      const n = groupe(2);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2);
      envoie(n);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (nS) {
      let n = 0;
      for (let q = 0; q < nS; q++) {
        const i = idx[q], gq = P.typ[i] >= 3 ? gardeN : garde, kq = P.kind[i] === 3 && gq < 1 ? clamp((gq - 1 + vis[i]) / 0.12 + 0.5, 0, 1) : 1;
        if (kq > 0) pose(n++ * PSTR, i, kq);
      }
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      if (n) envoie(n);
    }
    if (cnt[4]) { const n = groupe(4); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); envoie(n); }
    if (soft) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); }
  }
  // <<< EFFETS

  // ---------- par image ----------
  frame(dtReal, dt, cam) {
    const w = this.world, p = w.p, pb = this.pb;
    this.camRef = cam;
    if (this.sound) this.sound.slow = this.ts;
    // caméra de crash : elle tient tant qu'on n'a pas repris la main ; retour par coupe franche
    const C = this.cam;
    if (C.on && !this.playerDyn && this.slowHold <= 0 && this.ts > 0.6) C.stop();
    if (C.on && !this.on) C.stop();
    C.update(dtReal);
    // >>> CAMÉRAS
    if (this.on && !this.fadePhase) this.guette();
    // <<< CAMÉRAS
    if (this.shakeReq > 0) {
      if (C.on) C.kick(this.shakeReq * 0.09); else if (cam) cam.shake = Math.max(cam.shake, this.shakeReq);
      this.shakeReq = 0;
    }
    if (C.on) {
      // garde-fou mesuré : la caméra ne doit jamais se trouver dans une carrosserie
      const cs = C.cars(C.ps);
      for (const b of cs) {
        if (C.py > 2.2 + (b.y - HC)) continue;
        const lx = (C.ps - b.cs) * Math.cos(b.yaw) + (C.pd - b.cd) * Math.sin(b.yaw), ly = -(C.ps - b.cs) * Math.sin(b.yaw) + (C.pd - b.cd) * Math.cos(b.yaw);
        if (Math.abs(lx) < b.eL + 0.3 && Math.abs(ly) < b.eW + 0.3) this.stats.camDansVoiture++;
      }
    }
    // le joueur vient d'être déplacé loin (nouvelle partie) : éclats, fumée et traces restés là-bas ne servent plus à rien
    if (Math.abs(p.s - (this.sVu === undefined ? p.s : this.sVu)) > 400) { this.P.n = 0; this.nSmoke = 0; this.nSk = 0; this.skHead = 0; }
    this.sVu = p.s;
    this.stepParticles(dt);
    this.stepDebris(dt);
    if (this.on) this.hitPieces(dtReal);
    // fumée des moteurs touchés, vapeur du radiateur crevé
    let steam = 0;
    const fumee = (b) => {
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
          // >>> EFFETS moteur touché : une fumée grise et grasse, qui roule en montant (les flammes, s'il y en a, font la leur : voir brule())
          const g = 0.07 + this.fr() * 0.07;
          if (!(b.feu > 0.15)) this.fum(3, 2, a.x + (this.fr() - 0.5) * 0.5, y, a.z + (this.fr() - 0.5) * 0.5, v.vx * 0.5 + (this.fr() - 0.5) * 0.6, 1.0 + this.fr(), v.vz * 0.5 + (this.fr() - 0.5) * 0.6,
            1.9 + this.fr() * 1.5, 0.24 + this.fr() * 0.16, g * 1.1, g, g * 0.95, 0.50, 0.55 + this.fr() * 0.35);
          // <<< EFFETS
        }
      }
      if (dm.steam > 0) {
        dm.steam -= dt; b.eSt += dt * (this.cam.on ? 15 : 26) * Math.min(1, dm.steam / 3);      // CAMÉRAS : vapeur moins fournie pendant un plan de crash
        // >>> EFFETS plus de vapeur une fois le moteur en feu
        if (b.feu > 0.3) { dm.steam = 0; b.eSt = 0; }
        // <<< EFFETS
        steam = Math.max(steam, Math.min(1, dm.steam / 3));
        while (b.eSt >= 1) {
          b.eSt -= 1;
          // >>> EFFETS radiateur crevé : des jets de vapeur blanche, sous pression, qui filent et s'effilochent
          const g = 0.88 + this.fr() * 0.10, an = this.fr() * 6.283, jet = this.fr() < 0.3 ? 2.4 : 1;
          this.fum(1, 1, a.x + (this.fr() - 0.5) * 0.7, y, a.z + (this.fr() - 0.5) * 0.7, v.vx * 0.6 + Math.cos(an) * 0.9 * jet, (1.6 + this.fr() * 1.6) * jet, v.vz * 0.6 + Math.sin(an) * 0.9 * jet,
            0.7 + this.fr() * 0.7, 0.10 + this.fr() * 0.10, g, g, g * 1.02, 0.34, 1.5 + this.fr() * 0.8);
          // <<< EFFETS
        }
      }
    };
    for (const b of this.bodies) fumee(b);
    fumee(pb);
    this.steamLvl = steam;
    this.echappement(dtReal); this.crepiter(dtReal);      // ÉCHAPPEMENT
    this.echTrafic(dtReal);      // TRAFIC : les voitures proches fument un peu, surtout en repartant
    this.patinage(dtReal);      // DÉPART : pied au plancher à l'arrêt, les roues arrière patinent
    this.pluieFx(dtReal);      // MÉTÉO : gerbes d'eau des pneus, éclaboussures de pluie
    this.gomme(dtReal);      // ÉCHAPPEMENT
    // >>> EFFETS incendies, mèches, explosions, lueurs
    this.feux(dt);
    // <<< EFFETS
    this.sounds(dtReal);
    // mesure : rien ne doit se dessiner sous la route
    if (this.on) { for (const b of this.bodies) if (!b.sleep && lowest(b, w) < -0.30) this.stats.sousLeSol++; if (this.playerDyn && lowest(pb, w) < -0.30) this.stats.sousLeSol++; }
    // fondu de remise sur la route
    if (this.fadePhase === 1) { this.fade = Math.min(1, this.fade + dtReal / 0.30); if (this.fade >= 1) { this.replace(); this.fadePhase = 2; } }
    else if (this.fadePhase === 2) { this.fade = Math.max(0, this.fade - dtReal / 0.45); if (this.fade <= 0) this.fadePhase = 0; }
    // coincée contre une épave sans élan : même remise en douceur
    if (this.on && !this.playerDyn && !this.fadePhase) {
      this.coince = (this.tReal - this.softT < 0.4 && p.v < 2.5) ? (this.coince || 0) + dtReal : Math.max(0, (this.coince || 0) - dtReal * 0.5);
      if (this.coince > 1.5) { this.coince = 0; this.fadePhase = 1; }
    }
    if (!this.on || !this.playerDyn || this.fadePhase) return;
    // FIN DE MANCHE : notre voiture a explosé. On regarde la boule de feu (≈3 s réelles, ralenti compris), puis fondu : la manche est finie
    if (this.pb.explose && this.tBoumJoueur !== undefined && this.tReal - this.tBoumJoueur > 3.2) { this.fadePhase = 1; this.stopT = 0; this.tBoumJoueur = undefined; return; }
    // retour aux commandes : dès que la voiture roule droit ; remise sur la route si elle est sur le toit ou arrêtée trop longtemps
    const cy = Math.cos(pb.yaw), sy = Math.sin(pb.yaw), vf = pb.vs * cy + pb.vd * sy, vl = -pb.vs * sy + pb.vd * cy;
    const wm = Math.hypot(pb.w[0], pb.w[1], pb.w[2]);
    const roues = pb.wOn[0] + pb.wOn[1] + pb.wOn[2] + pb.wOn[3] >= 3;
    const dm = pb.dm, hs = this.hs = dm.front > 0.40 || dm.rear > 0.30 || dm.roof > 0.08 || Math.max(dm.wheels[0], dm.wheels[1], dm.wheels[2], dm.wheels[3]) > 0.55 || dm.parts.wheels[0] + dm.parts.wheels[1] + dm.parts.wheels[2] + dm.parts.wheels[3] > 0 || (Math.abs(pb.d) > 7.3 && !this.on)
      || pb.explose || pb.feu > 0.05;      // FIN DE MANCHE : une voiture en feu ou qui a sauté ne repart jamais ; REPRISE : hors chaussée en mode crash, si
    // REPRISE : on reprend la main dès que la voiture est sur ses roues et calme, quel que soit son cap (la conduite sait tourner, faire demi-tour)
    const reprendre = (v, lat = 0) => {
      this.playerDyn = false; this.redresse = false; pb.free = false; this.stats.reprises++;
      p.s = pb.s; p.d = this.on ? pb.d : clamp(pb.d, -6.5, 6.5); p.yaw = enrouler(pb.yaw); p.rLacet = 0;
      // la voiture glisse encore de biais : la conduite reprend la glissade là où elle en est (angle entre le cap et la trajectoire)
      p.derive2 = clamp(-Math.atan2(lat, Math.max(0.5, v)), -1.2, 1.2);
      p.v = Math.max(0, Math.hypot(v, lat)); p.brake = 0; p.steer = 0;      // (la vitesse n'était plus reprise : la ligne était passée dans un commentaire)
    };
    // une voiture trop abîmée (moteur enfoncé, roue pliée, pavillon écrasé) ne repart pas : elle s'arrête, puis on est remis sur la route
    const droit = !hs && pb.upY > 0.985 && wm < 1.1 && roues && !pb.air && Math.abs(vl) < 7 && vf > -0.5;
    this.calm = droit ? this.calm + dt : 0;
    if (droit && this.calm > 0.2 && this.tDyn > 0.45 && this.slowHold <= 0) { reprendre(vf, vl); return; }
    const arret = pb.sleep || (Math.hypot(pb.vs, pb.vd) < 0.8 && wm < 0.4 && !pb.air);
    // arrêtée sur ses roues mais de travers : le pilote redresse sur place et repart, sans fondu
    const debout = pb.upY > 0.97 && roues;
    if (!debout) this.redresse = false;
    // REPRISE : arrêtée sur ses roues, en état de rouler : on rend la main tout de suite, à l'arrêt, dans le sens où elle est (plus de redressement automatique)
    else if (arret && !hs && this.slowHold <= 0 && pb.upY > 0.95) { reprendre(0); return; }
    if (this.redresse) {
      pb.sleep = false; pb.still = 0; this.stopT = 0; pb.free = true;
      const ay = Math.abs(pb.yaw), v0 = Math.hypot(pb.vs, pb.vd);
      const yaw = pb.yaw - Math.sign(pb.yaw) * Math.min(ay, 1.7 * dtReal);
      const v = ay < 1.0 ? Math.min(4, v0 + 6 * dtReal) : v0 * 0.9;
      pb.y = HC; pb.vy = 0; setUpright(pb, yaw);
      pb.vs = v * Math.cos(yaw); pb.vd = v * Math.sin(yaw);
      if (this.tDyn > 9) { this.redresse = false; this.fadePhase = 1; }
      return;
    }
    this.stopT = arret ? (this.stopT || 0) + dtReal : 0;
    // tout est arrêté : avant le fondu, un gros plan fixe sur la tôle, là où les voitures sont encastrées
    // >>> CARAMBOLAGE l'accident n'est pas fini tant que la réaction en chaîne continue autour de l'épave du joueur ; une fois notre voiture
    // arrêtée depuis quatre secondes, seul un choc certain et tout proche le prolonge encore
    const vive = this.chaineVive(arret && this.stopT > 4.0);
    // <<< CARAMBOLAGE
    // >>> CAMÉRAS notre voiture est arrêtée mais ça tape encore ailleurs : la caméra y va ; le gros plan final attend que tout soit calme
    if (this.cam.gel) this.grosT = (this.grosT || 0) + dtReal;
    if (arret && vive && this.stopT > 0.5 && this.cam.on && !this.cam.temoin && !this.cam.suit && this.cam.since > 1.5 && this.nCuts < 12 && this.cam.ailleurs()) this.nCuts++;
    if (this.grosVu && !this.cam.gel && this.grosT < 1.2 && this.cam.since > 1.2 && (this.nGros || 0) < 2) this.grosVu = false;      // gros plan interrompu aussitôt : il reviendra, une fois
    if (arret && this.stopT > 0.35 && !this.grosVu && this.cam.on && this.slowHold <= 0 && !vive && !this.cam.gel && !this.cam.suit && !(this.cam.temoin && this.cam.since < 1.2)) {
      this.grosT = 0; this.nGros = (this.nGros || 0) + 1;
    // <<< CAMÉRAS
      this.grosVu = true;
      let O = null, best = 4.6;
      for (const b of this.bodies) { const g = Math.hypot(b.s - pb.s, b.d - pb.d); if (g < best && Math.abs(b.y - pb.y) < 1.2) { best = g; O = b; } }
      const R = pb.R, lz = pb.dm.front >= pb.dm.rear ? 1.5 : -1.6;
      const fs = O ? (pb.s + O.s) * 0.5 : pb.s + R[8] * lz, fd = O ? (pb.d + O.d) * 0.5 : pb.d + R[2] * lz;
      if (Math.abs(fd) < 7 && this.cam.gros(fs, fd, pb.y - HC + 0.7)) this.stats.coupes++;
      else if (Math.abs(fd) >= 7 && Math.abs(fd) < 16 && this.cam.travelling(fs, fd, pb.y - HC + 0.7)) this.stats.coupes++;      // CAMÉRAS : épave sortie de la route, travelling depuis le bord de la chaussée
      else { this.grosT = 9; if (this.cam.since > 1.5 && !this.cam.temoin && this.cam.relance()) this.nCuts++; }      // CAMÉRAS : pas de gros plan possible ici, on change au moins d'angle pour finir
    }
    if (!arret) this.grosVu = this.grosVu && this.stopT > 0;
    // >>> CARAMBOLAGE tant que la chaîne continue, pas de fondu (vive, calculé plus haut) ; et le gros plan final a le temps de tourner
    const grosFini = !this.cam.on || (this.grosVu && (this.grosT > 2.5 || (!this.cam.gel && this.grosT >= 1.2))) || (this.stopT > 7 && !this.cam.gel);
    if ((arret && this.stopT > (hs ? 2.7 : 1.3) && this.slowHold <= 0 && !vive && grosFini) || this.tDyn > (vive ? 13 : 11)) { this.fadePhase = 1; this.stopT = 0; }
    // <<< CARAMBOLAGE
  }

  // >>> CARAMBOLAGE
  // La réaction en chaîne continue-t-elle près du joueur ? Un choc sérieux tout récent, une épave qui glisse encore vite,
  // ou une voiture qui arrive sur le tas sans pouvoir s'arrêter.
  // strict : on ne compte plus que ce qui est certain et tout proche (une voiture qui tapera dans la seconde, même en freinant à fond).
  chaineVive(strict) {
    if (this.tReal - (this.tChoc === undefined ? -9 : this.tChoc) < (strict ? 0.9 : 1.4)) return true;
    const pb = this.pb;
    if (!strict) for (const b of this.bodies) if (!b.sleep && Math.abs(b.s - pb.s) < 60 && Math.hypot(b.vs, b.vd) > 5) return true;
    for (const c of this.world.traffic) {
      if (c.body || c.cur < 7 || !(c.ttc < (strict ? 1.1 : 2.2)) || this.tSim - c.obsT > 0.1 || Math.abs(c.s - pb.s) > 90) continue;
      if (!strict) return true;
      const hz = c.obs && (c.obs.body || c.obs), clos = c.cur - (hz && hz.q ? hz.vs * c.dir : 0);
      if (clos > 5 && clos * clos - 17 * c.ttc * clos > 16) return true;
    }
    return false;
  }
  // <<< CARAMBOLAGE

  // >>> CAMÉRAS
  // La caméra devance les chocs. Une voiture arrive sur le tas et ne pourra pas s'arrêter : on coupe sur elle un instant avant qu'elle
  // ne tape, et le ralenti s'installe en rampe juste avant le choc. Même rampe pour le tout premier choc du joueur, encore au volant.
  guette() {
    const C = this.cam, pb = this.pb, w = this.world, p = w.p;
    if (!this.playerDyn) {
      if (p.v < 18 || this.slowHold > 0.1) return;
      // le joueur va percuter l'arrière ou l'avant d'une voiture dans son couloir : le temps commence à ralentir quelques images avant
      for (const c of w.traffic) {
        const g = c.s - p.s, clos = p.v - c.cur * c.dir;
        if (g < 4.9 || g > 16 || Math.abs(c.d - p.d) > 1.25 || clos < 9 || (g - 4.9) / clos > 0.13) continue;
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
      if (!hz.q) continue;                                   // ce qu'il a devant lui doit être une épave, ou notre voiture
      const clos = c.cur - hz.vs * c.dir;
      // il ne s'arrêtera pas : même en freinant à fond il arrive à plus de 25 km/h
      if (clos < 9 || clos * clos - 18 * c.ttc * clos < 49) continue;
      if (c.ttc < tb) { tb = c.ttc; X = c; sv = clos; }
    }
    if (!X) return;
    const hz = X.obs.body || X.obs, T = C.temoin, reel = tb / Math.max(this.ts, 0.15);
    // rampe d'entrée du ralenti : à un cinquième de seconde du choc, si c'est ce choc-là que la caméra regarde
    const regarde = T ? (T.A === X || T.B === X || (T.A.body || T.A) === hz || (T.B.body || T.B) === hz) : (hz === pb || Math.hypot(hz.s - pb.s, hz.d - pb.d) < 9);
    if (regarde && reel < 0.22 && this.slowHold < 0.3 && this.slowRun < 6.5) { this.slowHold = 0.3; this.slowTarget = 0.36; }
    // coupe en avance : entre une demi-seconde et une seconde avant le choc
    if (reel < 0.4 || reel > 1.0 || C.since < 1.4 || this.nCuts >= 12 || this.tReal - (this.tAvant || -9) < 2.0) return;
    if ((T && T.avant && !T.choc) || (C.suit && C.suit.on && C.suit.t < 0.7) || Math.abs(hz.d) > 8) return;
    if (C.devancer(X, hz, tb)) { this.nCuts++; this.stats.coupes++; this.stats.anticipes = (this.stats.anticipes || 0) + 1; this.tAvant = this.tReal; }
  }
  // <<< CAMÉRAS

  // Remet la voiture du joueur sur ses roues, dans une file libre.
  replace() {
    const w = this.world, p = w.p, pb = this.pb;
    let s = Number.isFinite(pb.s) ? pb.s : p.s, d = 1.95;
    if (!Number.isFinite(s)) s = Number.isFinite(p.s) ? p.s : 40;
    // DEUX SENS : on repart dans le sens où l'on roulait (vers le début du boulevard : côté ville, cap retourné)
    const vers = (w.sensVue || 1) < 0 ? -1 : 1, voies = vers > 0 ? [5.45, 1.95] : [-1.95, -3.8];
    d = voies[1];
    let ok = false;
    for (let t = 0; t < 14 && !ok; t++) {
      for (const dd of [Math.abs(pb.d - voies[0]) < Math.abs(pb.d - voies[1]) ? voies[0] : voies[1], voies[1], voies[0]]) {
        if (this.laneFree2(s, dd, 9) && this.laneFree2(s + 17 * vers, dd, 9)) { d = dd; ok = true; break; }
      }
      if (!ok) s += 10 * vers;
    }
    this.playerDyn = false; this.stats.remises++;
    p.s = s; p.d = d; p.yaw = vers > 0 ? 0 : Math.PI; p.derive2 = 0; p.rLacet = 0; p.v = 9; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0; p.acc = 0;
    Object.assign(pb, { s, d, y: HC, vs: 9 * vers, vd: 0, vy: 0, sleep: false, still: 0, air: false, wasAir: false, vyMin: 0, smoke: 0, crF: 0, crR: 0, dig: 0, free: false, flipped: false, dm: mkDamage() });
    setUpright(pb, p.yaw);
    pb.wPrev.fill(NaN); pb.lkX = NaN; pb.wOff.fill(0); pb.hors = false;
    // >>> EFFETS
    this.eteint(pb);
    // <<< EFFETS
    this.tDyn = 0; this.calm = 0; this.stopT = 0; this.redresse = false; this.hs = false; this.grosVu = false;
    this.nGros = 0;      // CAMÉRAS
    pb.gele = false; pb.nDes = 0;      // CARAMBOLAGE
    this.cam.stop();
    // la fumée du crash se dissipe vite pour que la voiture reparte dans un air dégagé
    { const P = this.P; for (let i = 0; i < P.n; i++) if (P.kind[i] === 3) { const k = Math.min(1, 0.55 / Math.max(P.life[i], 1e-3)); P.life[i] *= k; P.max[i] *= k; } }
  }
  laneFree2(s, d, range) {
    for (const c of this.world.traffic) if (Math.abs(c.s - s) < range && Math.abs(c.d - d) < 2.2) return false;
    for (const b of this.bodies) if (Math.abs(b.s - s) < range && Math.abs(b.d - d) < 2.6) return false;
    return true;
  }

  // ---------- caméra ----------
  camera(pos, f) { return this.cam.on ? this.cam.out() : null; }

  // ---------- liste des voitures à dessiner ----------
  collect(autres) {
    if (!this.bodies.length) return;
    let map = null;
    for (const c of this.world.traffic) if (c.body) { if (!map) map = new Map(); map.set(c.s, c); }
    if (map) for (const e of autres) { const c = map.get(e.s); if (c && c.d === e.d) e.body = c.body; }
    for (const b of this.bodies) if (b.parkK !== null) autres.push({ s: b.s, d: b.d, dir: -1, wheel: b.wheel, v: 0, paint: b.paint, shape: b.shape, body: b });
  }
  decorate(entry, c, road) {
    const X = c.body;
    if (!X) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.body = X; entry.dynPos = true;
  }
  decorateHero(entry, road) {
    const X = this.pb;
    entry.body = X;
    // en plan rapproché, la voiture du joueur se passe de son ombre portée sur elle-même (quatorze évaluations par pixel)
    if (this.cam.on) entry.hero = 0.45;
    if (!this.playerDyn) return;
    entry.heading = road.th + X.yaw; entry.roll = 0; entry.pitch = 0; entry.yawRel = X.yaw; entry.brake = 1; entry.steer = 0; entry.dynPos = true;
  }
  // Position et orientation complètes d'une épave dans le repère de rendu (pour tout rendu, tracé au rayon ou maillage).
  // out.pos : origine de la voiture (au sol sous le centre) ; out.rot : matrice 3×3 en colonnes (droite, haut, avant).
  pose(X, out) {
    const a = this.toWorld(X.s, X.d, this._b), w = this.world, R = X.R, M = out.rot;
    const ct = Math.cos(a.th), st = Math.sin(a.th);
    for (let i = 0; i < 3; i++) { const ax = R[i], ay = R[3 + i], az = R[6 + i]; M[i * 3] = ct * ax + st * az; M[i * 3 + 1] = ay; M[i * 3 + 2] = -st * ax + ct * az; }
    const lift = Math.max(0, -lowest(X, w));
    out.pos[0] = a.x - w.origin.x - M[3] * HC; out.pos[1] = X.y + lift - M[4] * HC; out.pos[2] = a.z - w.origin.z - M[5] * HC;
    return out;
  }
  // Dégâts d'une voiture, prêts pour un shader : voir mkDamage() pour le sens de chaque champ.
  damageOf(X) {
    const dm = X.dm, o = this._dmg || (this._dmg = { dents: new Float32Array(MAX_DENTS * 4), spread: new Float32Array(MAX_DENTS), crush: new Float32Array(4), crush2: new Float32Array(4), wheels: new Float32Array(4), flags: new Float32Array(4), flags2: new Float32Array(4) });
    for (let i = 0; i < MAX_DENTS; i++) {
      const d = dm.dents[i];
      o.dents[i * 4] = d ? d.x : 0; o.dents[i * 4 + 1] = d ? d.y : 0; o.dents[i * 4 + 2] = d ? d.z : 0; o.dents[i * 4 + 3] = d ? bosseW(d.w) : 0;      // BOSSES
      o.spread[i] = d ? 1 / bosseR(d.r) : 1;
    }
    o.nDents = Math.ceil(Math.min(dm.dents.length, MAX_DENTS) / 4);      // groupes de quatre que les nuanceurs doivent lire
    for (let i = 0; i < 4; i++) o.wheels[i] = dm.wheels[i];
    if (!o.glass4) { o.glass4 = new Float32Array(4); o.ouvre = new Float32Array(4); o.scr = new Float32Array(16); }
    for (let i = 0; i < 4; i++) o.glass4[i] = dm.win[i];
    o.ouvre[0] = dm.porteOn[0] ? dm.porte[0] : 0; o.ouvre[1] = dm.porteOn[1] ? dm.porte[1] : 0; o.ouvre[2] = dm.capotOn ? dm.capot : 0; o.ouvre[3] = 0;
    for (let i = 0; i < 4; i++) {
      const r = dm.ray[i];
      o.scr[i * 4] = r ? r.s * r.y : 0; o.scr[i * 4 + 1] = r ? r.z0 : 0; o.scr[i * 4 + 2] = r ? r.z1 : 0; o.scr[i * 4 + 3] = r ? r.k : 0;
    }
    o.crush[0] = dm.front; o.crush[1] = dm.rear; o.crush[2] = dm.fBias; o.crush[3] = dm.rBias;
    o.crush2[0] = dm.roof; o.crush2[1] = dm.hood; o.crush2[2] = dm.trunk; o.crush2[3] = 0;
    o.flags[0] = dm.bumpR; o.flags[1] = dm.glass; o.flags[2] = dm.lamps; o.flags[3] = dm.bumpF;
    // feux de détresse : une épave qui n'est pas celle du joueur clignote une fois arrêtée ou presque
    const haz = X !== this.pb && X.kind !== 'garee' && X.age > 1.0 && X.upY > 0.3 ? (Math.floor(this.tSim * 2.6 + X.id * 0.37) % 2 ? 1 : 0.02) : 0;
    o.flags2[0] = haz; o.flags2[1] = dm.hangF; o.flags2[2] = dm.hangR; o.flags2[3] = 0;
    // >>> EFFETS une voiture en feu ou calcinée n'a plus de feux de détresse
    if (X.feu > 0.25 || X.explose) o.flags2[0] = 0;
    // <<< EFFETS
    const P = dm.parts;
    if (!o.parts) { o.parts = new Float32Array(4); o.parts2 = new Float32Array(4); o.roues = new Float32Array(4); }
    o.parts[0] = P.hood; o.parts[1] = P.trunk; o.parts[2] = P.doors[0]; o.parts[3] = P.doors[1];
    o.parts2[0] = P.mirrors[0]; o.parts2[1] = P.mirrors[1]; o.parts2[2] = 0; o.parts2[3] = 0;
    for (let i = 0; i < 4; i++) o.roues[i] = P.wheels[i];
    return o;
  }
  carUniforms(prog, c) {
    const X = c.body;
    if (X && c.dynPos) {
      const o = this.pose(X, this._pose || (this._pose = { pos: [0, 0, 0], rot: this._m9 }));
      prog.set('uCarRot', o.rot);
      prog.set('uCarPos', o.pos[0], o.pos[1], o.pos[2]);
    }
    // boîte de la voiture tracée au rayon : élargie pour une porte ouverte, rehaussée pour un capot levé
    const dmB = X && X.dm, oL = dmB && dmB.porteOn[0] ? dmB.porte[0] : 0, oR = dmB && dmB.porteOn[1] ? dmB.porte[1] : 0, oC = dmB && dmB.capotOn ? dmB.capot : 0;
    if (oL || oR || oC) {
      const hx = Math.max(1.09, 1.0 + 1.12 * Math.sin(Math.max(oL, oR))), top = Math.max(1.58, 0.94 + 1.17 * Math.sin(oC));
      prog.set('uBoxC', 0, (top - 0.02) * 0.5, 0); prog.set('uBoxH', hx, (top + 0.02) * 0.5, 2.50);
    } else { prog.set('uBoxC', 0, 0.78, 0); prog.set('uBoxH', 1.09, 0.80, 2.50); }
    if (!X || !(X.dm.any || (X !== this.pb && X.age > 1.0))) { prog.set('uDmgOn', 0); return; }
    const o = this.damageOf(X);
    prog.set('uDmgOn', 1);
    prog.set('uGlass', o.glass4); prog.set('uOuvre', o.ouvre); prog.set('uScr', o.scr);
    prog.set('uDents', o.dents); prog.set('uDentR', o.spread); prog.set('uDentN', o.nDents);
    prog.set('uCrush', o.crush[0], o.crush[1], o.crush[2], o.crush[3]);
    prog.set('uCrush2', o.crush2[0], o.crush2[1], o.crush2[2], o.crush2[3]);
    prog.set('uWheel', o.wheels[0], o.wheels[1], o.wheels[2], o.wheels[3]);
    prog.set('uCrashC', o.flags[0], o.flags[1], o.flags[2], o.flags[3]);
    prog.set('uCrashD', o.flags2[0], o.flags2[1], o.flags2[2], o.flags2[3]);
    prog.set('uParts', o.parts[0], o.parts[1], o.parts[2], o.parts[3]);
    prog.set('uParts2', o.parts2[0], o.parts2[1], o.parts2[2], o.parts2[3]);
    prog.set('uWheelOff', o.roues[0], o.roues[1], o.roues[2], o.roues[3]);
    // >>> EFFETS épave brûlée : sa peinture noircit. Les nuanceurs des voitures n'ont pas d'entrée « suie » : on passe par leurs couleurs, posées
    // par main.js juste avant cet appel (uPaint, uPaint2, uStripes).
    if (X.suie > 0.01 && c.paint) {
      const k = Math.min(1, X.suie), q = 1 - k, p1 = c.paint, p2 = c.paint2 || c.paint;
      prog.set('uPaint', p1[0] * q + 0.011 * k, p1[1] * q + 0.010 * k, p1[2] * q + 0.009 * k);
      prog.set('uPaint2', p2[0] * q + 0.011 * k, p2[1] * q + 0.010 * k, p2[2] * q + 0.009 * k);
      prog.set('uStripes', (c.stripes || 0) * q);
    }
    // <<< EFFETS
  }

  // ---------- rendu des effets ----------
  initGL() {
    const gl = this.gl;
    this.pFx = new Program(gl, FX_VS, FX_FS, 'effets de crash');
    this.pSk = new Program(gl, SKID_VS, SKID_FS, 'traces de pneus');
    this.pDb = new Program(gl, DEB_VS, DEB_FS, 'pièces détachées');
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
    // >>> EFFETS (quatre attributs par particule)
    this.fxVao = mk(PSTR, 4);
    // <<< EFFETS
    this.skVao = mk(8, 2);
    // FORMES : un cube découpé (5 × 5 carreaux par face) : le shader le plie en capot bombé et froissé, portière, pare-chocs qui s'enroule,
    // éclat de tôle déchiré. Position et normale de la face (la vraie normale est recalculée après pliage).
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
    this.dbVao = cube(5);      // FORMES : 900 sommets, pliés en vraies pièces par le shader
    this.dbVaoS = cube(1);     // LÉGER (Min, Lowest) : une simple boîte de 36 sommets, le shader la plie quand même un peu
    // roue : un vrai cylindre d'axe x (24 pans), flancs et bande de roulement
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
  // Copie de la profondeur de la scène dans une texture : la fumée s'y fond au lieu de couper net les carrosseries.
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
    if (!P.n && !this.nSk && !D.n) return;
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
      // deux passes sur le même tampon : les boîtes, puis les roues (cylindres)
      const B = this.dbBuf;
      gl.disable(gl.BLEND); gl.depthMask(true);
      let pret = false;
      for (let pass = 0; pass < 2; pass++) {
        let n = 0;
        for (let i = 0; i < D.n; i++) {
          // >>> EFFETS (un enjoliveur se dessine avec le cylindre des roues)
          if ((D.kind[i] === 1 || D.sub[i] === 2) !== (pass === 1) || (D.hero[i] && this.piecesJoueurAilleurs)) continue;
          // <<< EFFETS
          const o = n++ * DSTR, a = this.toWorld(D.s[i], D.d[i], this._b), c1 = Math.cos(a.th * 0.5), s1 = Math.sin(a.th * 0.5);
          const qw = D.q[i * 4], qx = D.q[i * 4 + 1], qy = D.q[i * 4 + 2], qz = D.q[i * 4 + 3];
          B[o] = a.x - ox; B[o + 1] = D.y[i]; B[o + 2] = a.z - oz; B[o + 3] = D.h[i * 3];
          B[o + 4] = c1 * qx + s1 * qz; B[o + 5] = c1 * qy + s1 * qw; B[o + 6] = c1 * qz - s1 * qx; B[o + 7] = c1 * qw - s1 * qy;
          B[o + 8] = D.col[i * 4]; B[o + 9] = D.col[i * 4 + 1]; B[o + 10] = D.col[i * 4 + 2]; B[o + 11] = D.col[i * 4 + 3];
          B[o + 12] = D.h[i * 3 + 1]; B[o + 13] = D.h[i * 3 + 2]; B[o + 14] = D.kind[i]; B[o + 15] = 0;
          // >>> EFFETS sorte fine ; une pièce calcinée rougeoie tant qu'elle brûle
          // FORMES : partie entière = sorte fine (pour un pare-chocs : avant 0, arrière 1), partie décimale = graine de forme
          B[o + 15] = (D.kind[i] === 5 ? D.idx[i] : D.sub[i]) + D.gr[i] * 0.98;
          if (D.col[i * 4 + 3] > 3.5) B[o + 8] = Math.min(1, D.feu[i] / 1.2);
          // <<< EFFETS
        }
        if (!n) continue;
        if (!pret) { setCommon(this.pDb); pret = true; }
        const V = pass ? this.whVao : this.leger ? this.dbVaoS : this.dbVao;
        gl.bindVertexArray(V.va);
        gl.bindBuffer(gl.ARRAY_BUFFER, V.ib); gl.bufferData(gl.ARRAY_BUFFER, B.subarray(0, n * DSTR), gl.DYNAMIC_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, pass ? this.whN : V.n, n);
      }
    }
    // >>> EFFETS toutes les particules et les lueurs (voir drawFx())
    this.drawFx(setCommon, ox, oz);
    // <<< EFFETS
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }

  // ---------- son : tout est synthétisé ----------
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
  // Sons continus : tôle qui racle, pneus qui crissent, vapeur qui siffle. Leur volume suit ce qui se passe à l'image.
  sounds(dt) {
    const k = Math.exp(-dt * 7);
    if (this.sound && this.sound.event) {                                           // SONS : les boucles enregistrées suivent ces niveaux
      this.sound.grind = this.scrapeLvl; this.sound.skid = this.skidLvl; this.sound.steam = this.steamLvl;
      // >>> EFFETS la boucle de feu suit l'incendie le plus proche
      this.sound.fire = this.feuLvl;
      // <<< EFFETS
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
        this.loops = { racle: mk('bandpass', 1900, 1.6, 1.3), racle2: mk('bandpass', 420, 2.2, 0.7), crisse: mk('bandpass', 1150, 9, 1.0), vapeur: mk('highpass', 4200, 0.7, 1.6) };
        // le crissement : un bruit étroit, modulé pour vibrer comme une gomme qui broute
        const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 31; lg.gain.value = 140; lfo.connect(lg); lg.connect(this.loops.crisse.b.frequency); lfo.start();
      }
      const t = ctx.currentTime, L = this.loops, q = 0.5 + 0.5 * this.ts;
      L.racle.g.gain.setTargetAtTime(0.16 * this.scrapeLvl, t, 0.04); L.racle2.g.gain.setTargetAtTime(0.20 * this.scrapeLvl, t, 0.04);
      L.crisse.g.gain.setTargetAtTime(0.11 * this.skidLvl, t, 0.05); L.vapeur.g.gain.setTargetAtTime(0.035 * this.steamLvl, t, 0.2);
      L.racle.b.frequency.setTargetAtTime(L.racle.f * q, t, 0.05); L.racle2.b.frequency.setTargetAtTime(L.racle2.f * q, t, 0.05); L.crisse.b.frequency.setTargetAtTime(L.crisse.f * q, t, 0.05);
    }
    this.scrapeLvl *= k; this.skidLvl *= k;
  }
  // Un choc, en couches : coup sourd, tôle qui se froisse par à-coups, résonance du métal, pluie de verre. Étiré et grave pendant le ralenti.
  noise(kind, k) {
    if (this.sound && this.sound.event) { this.sound.event(kind, k); return; }      // SONS : vrais bruitages
    const ctx = this.audio();
    if (!ctx) return;
    const snd = this.sound, t = ctx.currentTime;
    if (t - this.sndT < 0.05) return;
    this.sndT = t;
    const q = 0.55 + 0.45 * this.ts, st = 1 / q;
    const src = (rate) => { const s = ctx.createBufferSource(); s.buffer = this.nb; s.playbackRate.value = rate * q; s.loop = true; return s; };
    const env = (g0, t0, dur) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(g0, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur * st); g.connect(snd.master); return g; };
    const band = (type, f, qq) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f * q; b.Q.value = qq; return b; };
    // coup sourd
    const s1 = src(0.5), lp = band('lowpass', 180, 0.7), g1 = env(1.5 * k, t, 0.9 + k * 0.7);
    s1.connect(lp); lp.connect(g1); s1.start(t); s1.stop(t + 3 * st);
    const sub = ctx.createOscillator(); sub.type = 'sine';
    sub.frequency.setValueAtTime(84 * q, t); sub.frequency.exponentialRampToValueAtTime(28 * q, t + 1.3 * st);
    const gs = env(0.75 * k, t, 1.5); sub.connect(gs); sub.start(t); sub.stop(t + 2.5 * st);
    // tôle froissée : une rafale de courts à-coups, de plus en plus espacés
    const ng = Math.floor(4 + k * 10);
    let tg = t + 0.01;
    for (let i = 0; i < ng; i++) {
      const s = src(0.7 + Math.random() * 0.9), b = band('bandpass', 500 + Math.random() * 1900, 1.2 + Math.random() * 2), g = env((0.30 + Math.random() * 0.35) * k, tg, 0.05 + Math.random() * 0.09);
      s.connect(b); b.connect(g); s.start(tg); s.stop(tg + 0.4 * st);
      tg += (0.012 + Math.random() * 0.05 * (1 + i * 0.35)) * st;
    }
    // résonance métallique
    for (const f of [96, 173, 311, 540]) {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f * q * (0.95 + Math.random() * 0.1), t);
      o.frequency.exponentialRampToValueAtTime(f * q * 0.55, t + 1.4 * st);
      const g = env(0.13 * k, t, 0.9 + Math.random() * 0.8);
      o.connect(g); o.start(t); o.stop(t + 3 * st);
    }
    // verre : un souffle aigu puis des tintements qui s'égrènent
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

  // Pour les pilotes d'essai : la file (1,95 ou 5,45) où la prochaine voiture plus lente est la plus loin, avec un peu d'inertie.
  voieLibre(sMax) {
    const w = this.world, p = w.p;
    let g0 = 1e9, g1 = 1e9;
    for (const c of w.traffic) {
      if (c.dir <= 0 || c.s < p.s - 4 || c.s > Math.min(sMax, p.s + 140) || c.cur > p.v - 1) continue;
      const g = c.s - p.s;
      if (c.d < 3.7) g0 = Math.min(g0, g); else g1 = Math.min(g1, g);
    }
    const cur = this.botVoie || (p.d > 3.7 ? 5.45 : 1.95), gc = cur < 3.7 ? g0 : g1, go = cur < 3.7 ? g1 : g0;
    if (go > gc + 12 && gc < 75) this.botVoie = cur < 3.7 ? 5.45 : 1.95; else this.botVoie = cur;
    return this.botVoie;
  }

  // ---------- pilotes d'essai : ?crashbot=rear|side|parked|head|clumsy ----------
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
      // percussion dans la file arrêtée au feu : l'horloge du carrefour est réglée pour qu'il passe au rouge au départ, la file a le temps de se former
      const j = Math.max(1, Math.ceil((p.s + 12) / JCT));
      if (!this.botSet) { this.botSet = true; w.tFeu += ((14.3 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // on laisse la file se former, puis à fond : on se faufile dans la file la plus dégagée, et on vise la dernière voiture arrêtée
      let Q = null;
      for (const c of w.traffic) if (c.dir > 0 && !c.body && c.s > p.s + 5.5 && c.s < j * JCT && c.cur < 3 && c.s > j * JCT - 130 && (!Q || c.s < Q.s)) Q = c;
      if (this.tSim < 4.8 && j * JCT - p.s > 150) { gas = 0; brake = p.v > 1 ? 1 : 0; steer = to(this.botLane || (this.botLane = 1.95)); }
      else steer = Q && Q.s - p.s < 120 ? to(Q.d + (this.botOff || (this.botOff = (this.rnd() - 0.5) * 1.2)), 0.5) : to(this.voieLibre(j * JCT - 125), 0.55);
    } else if (this.bot === 'croix') {
      // choc de côté au carrefour : on grille le feu pendant que la rue transversale passe, en visant une voiture qui traverse
      const j = Math.max(1, Math.ceil((p.s + 6) / JCT)), S = j * JCT;
      if (!this.botSet) { this.botSet = true; w.tFeu += ((15.5 - (w.tFeu + j * 7.3)) % 26 + 26) % 26; }
      // la file la plus dégagée, sans voiture arrêtée à la ligne ; si les deux sont prises, la voie d'en face sur les soixante derniers mètres
      if (!this.botX) {
        let l0 = true, l1 = true;
        for (const c of w.traffic) if (!c.body && c.dir > 0 && c.s > p.s + 3 && c.s < S && c.cur < 4 && c.s > S - 110) { if (c.d < 3.5) l0 = false; else l1 = false; }
        const v = this.voieLibre(S);
        this.botLane = (v < 3.5 ? l0 : l1) ? v : l0 ? 1.95 : l1 ? 5.45 : (S - p.s < 60 ? -1.95 : v);
      }
      steer = to(this.botLane, 0.5);
      // essai seulement : à deux secondes du carrefour, la voiture qui traverse la plus proche est calée pour passer devant nous à l'arrivée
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
      if (this.botT <= 0) { this.botT = 1.0 + this.rnd() * 2.4; this.botD = -6.3 + this.rnd() * 12.6; this.botGas = this.rnd() < 0.85 ? 1 : 0; }
      steer = to(this.botD, 0.4); gas = this.botGas;
    }
    window.__input = { steer, gas, brake };
  }
}
