// Mode crash : la caméra qui coupe sur un angle dédié au moment du choc.
// Huit plans : travelling bas de côté, trois-quarts avant au ras du sol, hauteur de roue, poursuite basse, plan large en hauteur,
// drone qui tourne autour, caméra d'angle de carrefour, grue pour une épave sortie de la route.
// Tout se décide dans le repère de la route (s, d, hauteur) : la caméra reste au-dessus de la chaussée, jamais dans une voiture.
import { HC } from './crash_phys.js';
// >>> CAMÉRAS
import { FL, FW, BOXY, BOXH } from './crash_phys.js';
import { CFG, jctDist } from './world.js';
// <<< CAMÉRAS

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const D_MIN = -4.7, D_MAX = 7.15;        // couloir libre à hauteur d'homme : de la file des voitures garées à la bordure côté mer
const SERRE = 0.68;                        // CADRAGE : Lovis trouve la caméra de crash un peu loin ; tous les plans sont resserrés d'un quart
const CHARGE = 0.23;                      // part d'écran maximale occupée par les voitures tracées au rayon (celle du joueur, en maillage, ne compte pas) — CAMÉRAS : 0,25 → 0,23, les carambolages mettent plus d'épaves dans le champ
const MARGE = 1.7;                        // distance minimale à toute carrosserie
const HAUTS = { haut: 1, drone: 1, carrefour: 1, grue: 1 };
// >>> CAMÉRAS
const FUMEE_MAX = 0.55;                   // fumée tolérée entre la caméra et son sujet : au-delà on ne coupe pas là, et on n'y reste pas
// ordre de préférence des plans selon le choc ; HEROS : les angles gardés pour le plus gros choc de la séquence (bas, près, la tôle vient sur l'objectif)
const ORDRE = { arriere: ['cote', 'poursuite', 'avant', 'drone', 'roue', 'haut'], file: ['cote', 'drone', 'poursuite', 'avant', 'haut', 'roue'],
  frontal: ['cote', 'roue', 'drone', 'avant', 'haut', 'poursuite'], cote: ['avant', 'poursuite', 'drone', 'cote', 'haut', 'roue'],
  carrefour: ['carrefour', 'drone', 'cote', 'haut', 'avant', 'roue'], garee: ['roue', 'cote', 'poursuite', 'drone', 'haut', 'avant'],
  fixe: ['roue', 'cote', 'drone', 'poursuite', 'haut', 'avant'], suite: ['drone', 'cote', 'haut', 'avant', 'poursuite', 'roue'],
  arrivee: ['cote', 'avant', 'poursuite', 'roue', 'drone', 'haut'], relance: ['avant', 'cote', 'poursuite', 'drone', 'roue', 'haut'] };
const HEROS = { arriere: ['avant', 'cote', 'roue'], file: ['avant', 'cote', 'roue'], frontal: ['cote', 'avant', 'roue'], cote: ['avant', 'cote', 'roue'],
  carrefour: ['avant', 'carrefour', 'cote'], garee: ['cote', 'roue', 'avant'], fixe: ['cote', 'roue', 'avant'], suite: ['cote', 'avant', 'roue'] };
const BAS = { avant: 1, cote: 1, roue: 1 };
// <<< CAMÉRAS

// Distance d'un point au rectangle d'une voiture (négative dedans), et direction pour s'en écarter.
function distCar(ps, pd, c, out) {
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
// Le segment caméra → sujet traverse-t-il le rectangle d'une voiture ?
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
    this.A = null; this.B = null; this.jolt = 0; this.ph = 0; this.lift = 0; this.blockT = 0; this.charge = 0;
    this.vus = {};                          // combien de fois chaque plan a servi (pour les essais)
    this._n = {}; this._cars = [];
    // >>> CAMÉRAS
    this.zoom = 1; this.zK = 1; this.py1 = 1; this.tauY = 1; this.offS1 = 0; this.tauO = 1; this.fitK = 1;      // mouvement propre du plan en cours
    this.panT = 0; this.suit = null; this.fumT = 0; this.orbV = 0; this.nPiece = 0; this.heroVu = false; this.sevMax = 0; this.avantT = 0;
    this._bx = [{}, {}, {}]; this._la = { s: 0, d: 0, y: 0, v: 0 }; this._lb = { s: 0, d: 0, y: 0, v: 0 };
    // <<< CAMÉRAS
  }

  // Toutes les carrosseries proches : épaves, joueur, circulation intacte, voitures qui traversent, voitures garées.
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

  // Part de l'écran couverte par des voitures tracées au rayon : c'est elle qui fait le coût d'une image.
  // Au-delà d'un seuil on élargit le cadre, ce qui garde la cadence quel que soit le nombre d'épaves.
  // >>> CAMÉRAS la même mesure sert aussi pour un point de vue qu'on envisage (o, visant fs0, fd0) avant d'y couper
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
      // pour un point de vue envisagé : où seront les voitures qui roulent, dans une demi-seconde (celle qui passe devant l'objectif remplirait l'image)
      if (!o) continue;
      const qx = bx + (b.vs || 0) * 0.55, qy = by + (b.vd || 0) * 0.55, dq = (qx * ax + qy * ay) / al;
      if (dq < 1 || Math.abs(qx * ay - qy * ax) / al > dq * tan * asp * 1.25 + 2.5) continue;
      const d2 = Math.max(2.5, Math.hypot(qx, qy, b.cy - py));
      L2 += Math.min(0.55, 6.4 / (4 * d2 * d2 * tan * tan * asp));
    }
    return Math.max(L, L2);
  }
  // <<< CAMÉRAS

  // >>> CAMÉRAS
  // Fumée entre un point de vue et son sujet : somme des bouffées que le regard traverse avant d'arriver au sujet, pondérées par leur
  // opacité à l'image et par la place qu'elles y prennent. La fumée restée autour du sujet, au ras du sol, ne compte pas : elle ne le cache pas.
  // Une grosse bouffée dense vaut à peu près 0,17 ; quatre empilées voilent la moitié du sujet.
  fumee(ps, pd, py, fs, fd, fy) {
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
  // Où est une voiture, épave ou encore intacte dans la circulation (repère de la route), et à quelle vitesse elle va.
  lieu(X, o) {
    const b = X.body || X;
    o.s = b.s; o.d = b.d;
    if (b.q) { o.y = b.y; o.v = Math.hypot(b.vs, b.vd); } else { o.y = HC; o.v = b.cur || 0; }
    return o;
  }
  // Cette voiture existe-t-elle encore ?
  vivant(X) {
    const c = this.c, w = c.world, b = X.body || X;
    if (b.q) return b === c.pb || c.bodies.indexOf(b) >= 0;
    return w.traffic.indexOf(X) >= 0 || w.cross.indexOf(X) >= 0;
  }
  // Boîte englobante d'une voiture, alignée sur son cap.
  boite(X, o) {
    const b = X.body || X;
    if (b.q) { o.cs = b.cs; o.cd = b.cd; o.cy = b.cy; o.eL = b.eL; o.eW = b.eW; o.eY = b.eY; o.yaw = b.yaw; }
    else { o.cs = b.s; o.cd = b.d; o.cy = BOXY; o.eL = FL; o.eW = FW; o.eY = BOXH; o.yaw = b.cross ? b.yaw : (b.dir > 0 ? 0 : Math.PI); }
    return o;
  }
  // Ouverture (tangente du demi-angle vertical) qu'il faut pour tenir entières dans l'image, vues d'ici, les n premières boîtes de _bx.
  ouverture(n) {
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
    return asp < 1.2 ? need / 1.5 : need;      // téléphone tenu debout : l'ouverture demandée y est multipliée par 1,5 (voir fovK)
  }
  // Un tronc de palmier (les deux rangées de la promenade, côté mer) passe-t-il devant le sujet ?
  palme(ps, pd, fs, fd) {
    if (fd < 8.6 && pd < 8.6) return false;
    const w = this.c.world;
    for (let row = 0; row < 2; row++) {
      const cf = row === 0 ? CFG.palmA : CFG.palmB;
      if ((cf.d - pd) * (cf.d - fd) >= 0) continue;                       // cette rangée n'est pas entre la caméra et le sujet
      const t = (cf.d - pd) / (fd - pd), sx = ps + (fs - ps) * t, k0 = Math.round(sx / cf.sp);
      for (let k = k0 - 1; k <= k0 + 1; k++) { const p = w.palm(row, k); if (Math.abs(p.s - sx) < 0.9 + 1.5 * (1 - t) && jctDist(p.s) >= 12) return true; }
    }
    return false;
  }
  // Près d'une potence de feux (à moins de marge mètres, le long de la route) : les grues n'y montent pas.
  presPotence(s, marge) { return Math.abs(Math.abs(s - Math.round(s / 480) * 480) - 8.6) < marge; }
  // <<< CAMÉRAS

  // Une potence de feux (tous les 480 m, bras à 6 m de haut au-dessus de deux voies) passe-t-elle entre la caméra et le sujet ?
  potence(ps, pd, py, fs, fd, fy) {
    const c0 = Math.round(fs / 480) * 480;
    for (const side of [1, -1]) {
      const sa = c0 - 8.6 * side;
      if (Math.abs(ps - sa) < 0.9 && py > 4.4 && py < 7.2 && pd * side > 0.6) return true;      // la caméra dans le bras lui-même
      if ((ps - sa) * (fs - sa) >= 0) continue;
      const t = (sa - ps) / (fs - ps), dt = pd + (fd - pd) * t, yt = py + (fy - py) * t;
      if (dt * side > 0.7 && dt * side < 9.0 && yt > 4.5 && yt < 7.0) return true;
    }
    return false;
  }

  libre(ps, pd, py, fs, fd, cars) {
    if (py < 3 ? (pd < D_MIN || pd > D_MAX) : (pd < -5.2 || pd > 6.9)) return false;
    if (py > 2.5 && this.potence(ps, pd, py, fs, fd, 0.8)) return false;
    if (this.palme(ps, pd, fs, fd)) return false;      // CAMÉRAS
    for (const b of cars) {
      if (py > 2.6 + (b.y - HC)) continue;
      if (distCar(ps, pd, b, this._n) < MARGE + 0.5) return false;
      // où sera cette voiture dans un tiers de seconde
      const vs = b.vs || 0, vd = b.vd || 0;
      if (vs || vd) { const d = distCar(ps - vs * 0.35, pd - vd * 0.35, b, this._n); if (d < MARGE) return false; }
      if (!this.suj(b) && py < 1.6 && segCar(ps, pd, fs, fd, b)) return false;      // CAMÉRAS : suj()
      // une voiture qui arrive dans le couloir de la caméra finirait par boucher le cadre
      if (py < 2 && Math.abs(vs) > 2 && Math.abs(b.cd - pd) < 2.3) { const g = (ps - b.cs) * Math.sign(vs); if (g > 0 && g < 50) return false; }
    }
    return true;
  }
  // >>> CAMÉRAS
  // Cette carrosserie est-elle l'un des deux sujets du plan ? Le sujet peut être une voiture encore intacte : sa copie dans la liste des
  // carrosseries n'est pas le même objet, on la reconnaît à sa position.
  suj(b) {
    const A = this.A, B = this.B;
    if (b === A || b === B) return true;
    if (A && !A.q && b.s === A.s && b.d === A.d) return true;
    return !!(B && !B.q && b.s === B.s && b.d === B.d);
  }
  // <<< CAMÉRAS
  // Le cadre est-il bouché par une voiture qui n'est pas le sujet ?
  bouche(cars) {
    if (this.py > 2.5) return false;
    const ax = this.fs - this.ps, ay = this.fd - this.pd, al = Math.hypot(ax, ay) || 1;
    const pb = this.c.pb;
    for (const b of cars) {
      if (this.suj(b) || b === pb) continue;      // CAMÉRAS : suj()
      if (segCar(this.ps, this.pd, this.fs, this.fd, b)) return true;
      const bx = b.cs - this.ps, by = b.cd - this.pd, dot = (bx * ax + by * ay) / al;
      if (dot > 0 && dot < 6.5 && Math.abs(bx * ay - by * ax) / al < dot * this.tan * 1.78 + 2.4) return true;
    }
    return false;
  }

  place(type, side, s0, d0, dir, sev) {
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
      // derrière, bas, un peu décalée : on voit le choc par-dessus le coffre
      o.pd = clamp(d0 + side * 2.2, D_MIN + 0.1, D_MAX - 0.15);
      o.offS = -dir * 9.5; o.py = 0.75; o.tau = 0.40; o.frameH = 4.0;
    } else if (type === 'haut') {
      o.pd = clamp(d0 * 0.4 + side * 1.6, -3.0, 3.6);
      o.offS = -dir * 9.5; o.py = 7.4; o.tau = 1.1; o.frameH = 11.5;
    } else if (type === 'drone') {
      // elle tourne lentement autour du choc, à mi-hauteur
      o.ang = Math.atan2(side * 0.8, -dir) + (this.c.rnd() - 0.5) * 0.8; o.vAng = (this.c.rnd() < 0.5 ? 1 : -1) * (0.16 + this.c.rnd() * 0.10);
      o.offS = Math.cos(o.ang) * 11.5; o.offD = Math.sin(o.ang) * 6.0;
      o.pd = clamp(d0 * 0.5 + o.offD, -5.0, 6.6); o.py = 4.6 + this.c.rnd() * 1.4; o.tau = 0.6; o.frameH = 7.6;
    } else if (type === 'carrefour') {
      // caméra d'angle : en hauteur au coin du carrefour, fixe, elle panote sur le choc
      // du côté sans potence
      o.pd = dir * 6.5; o.offS = dir * (10.5 + this.c.rnd() * 3); o.py = 4.4 + this.c.rnd() * 0.8; o.fixe = true; o.frameH = 8.2;
    } else if (type === 'grue') {
      // épave sortie de la route : on la suit depuis le bord de la chaussée, en hauteur, en longue focale
      o.pd = d0 > 0 ? 6.7 : -5.0; o.offS = -dir * 7.5 * side; o.py = 5.6; o.tau = 0.8; o.frameH = 7.0;      // CAMÉRAS : derrière ou devant, selon le côté demandé
    } else {
      o.pd = clamp(d0 + side * 4.4, D_MIN + 0.1, D_MAX - 0.15);
      if (Math.abs(o.pd - d0) < 3.4) return null;
      o.offS = dir * 3.0; o.py = 0.36; o.tau = 0.28; o.frameH = 3.0;
    }
    o.ps = s0 + o.offS;
    // >>> CAMÉRAS chaque plan bouge : hauteur d'arrivée py1 (grue qui monte ou descend), lente avancée (zK : part du cadre qui reste en fin de plan),
    // glissement du travelling (offS → offS1) ; fitK : part du sujet qu'on tient dans l'image (1 = les voitures entières)
    o.py1 = o.py; o.tauY = 1.8; o.zK = 0.88; o.offS1 = o.offS; o.tauO = 2.2; o.fitK = 1;
    if (type === 'cote') { o.py1 = 1.0; o.offS = dir * 4.4; o.offS1 = -dir * 1.2; o.tauO = 2.4; o.zK = 0.92; }      // le sujet rattrape la caméra puis la dépasse : le décor défile derrière lui
    else if (type === 'avant') { o.py1 = 0.7; o.zK = 0.93; }
    else if (type === 'poursuite') { o.py1 = 1.9; o.tauY = 2.4; o.zK = 0.92; }                                       // elle s'élève doucement derrière le choc
    else if (type === 'haut') { o.py = 3.4; o.py1 = 8.2; o.tauY = 1.4; o.zK = 0.86; o.offS1 = o.offS * 0.35; o.tauO = 4.5; }      // montée de grue, puis le bras avance lentement au-dessus du sujet
    else if (type === 'drone') { o.py1 = Math.max(3.3, o.py - 1.9); o.tauY = 2.6; o.zK = 0.86; }        // il descend en tournant
    else if (type === 'carrefour') { o.py1 = 2.3; o.tauY = 2.4; o.zK = 0.78; }                          // la caméra d'angle descend vers la tôle
    else if (type === 'grue') { o.py = 2.4; o.py1 = 6.2; o.tauY = 1.6; o.offS1 = o.offS * 0.3; o.tauO = 3.2; }      // elle monte en glissant le long du bord de la chaussée
    else if (type === 'roue') { o.py1 = 0.52; o.zK = 0.97; o.fitK = 0.72; }      // déjà très près : la voiture du joueur, en maillage, coûte cher plein cadre
    o.ps = s0 + o.offS;
    if (o.py1 > 4.0 && this.presPotence(o.ps, 16)) o.py1 = Math.min(o.py1, 4.0);
    // <<< CAMÉRAS
    return o;
  }

  prendre(o, info) {
    Object.assign(this, o);
    this.gel = false;
    this.on = true; this.t = 0; this.since = 0; this.cuts++; this.last2 = this.last; this.last = o.type; this.lift = 0; this.blockT = 0;
    this.vus[o.type] = (this.vus[o.type] || 0) + 1;
    if (info) {
      this.dir = info.dir;
      this.fs = info.s; this.fd = info.d; this.fy = clamp(info.y, 0.35, 1.4);
      this.jolt = clamp(info.sev * 0.0012, 0.006, 0.03);
      this.ph = this.c.rnd() * 20;
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    this.tan = clamp(this.frameH * SERRE / (2 * dist), 0.05, 0.42);
    // >>> CAMÉRAS le cadre de départ tient le sujet entier ; le mouvement propre du plan repart de zéro
    this.zoom = 1; this.panT = 0; this.fumT = 0; this.orbV = 0; this.longT = 0;
    if (o.py1 === undefined) { this.py1 = this.py; this.zK = 1; this.offS1 = this.offS; this.fitK = 1; this.tauY = 1.8; this.tauO = 2.2; }
    if (o.type !== 'gros' && o.type !== 'piece') { const n = this.sujets(); if (n) this.tan = Math.max(this.tan, Math.min(0.5, this.ouverture(n) * 1.1 * this.fitK)); }
    // <<< CAMÉRAS
    const L0 = this.load(this.tan, this._cars);
    if (L0 > CHARGE) this.tan = Math.min(0.5, this.tan * Math.sqrt(L0 / CHARGE));
  }
  // >>> CAMÉRAS
  // Les voitures qu'on tient dans le cadre : remplit _bx, renvoie leur nombre. Deux voitures d'un choc tant qu'elles restent proches ;
  // sinon la nôtre et celle qu'elle a percutée.
  sujets() {
    const c = this.c, pb = c.pb, bx = this._bx, T = this.temoin;
    if (this.suit && this.suit.on) return 0;
    if (T) {
      if (!this.vivant(T.A)) return 0;
      this.boite(T.A, bx[0]);
      if (!T.B || T.B === T.A || !this.vivant(T.B)) return 1;
      // deux voitures qui se sont séparées : on ne garde que celle que vise la caméra (T.k, voir update) ; avant le choc d'un plan pris
      // en avance, c'est l'épave qui va être percutée, et l'autre voiture entre dans le cadre en arrivant
      if (Math.hypot(bx[0].cs - (T.B.body || T.B).s, bx[0].cd - (T.B.body || T.B).d) > (T.avant && !T.choc ? 11 : 7)) { if (T.k > 0.5) this.boite(T.B, bx[0]); return 1; }
      this.boite(T.B, bx[1]);
      return 2;
    }
    this.boite(pb, bx[0]);
    const B = this.B && this.B !== pb && c.bodies.indexOf(this.B) >= 0 ? this.B : null, A = this.A && this.A !== pb && c.bodies.indexOf(this.A) >= 0 ? this.A : null, O = B || A;
    if (O && Math.hypot(O.s - pb.s, O.d - pb.d) < 8) { this.boite(O, bx[1]); return 2; }
    return 1;
  }
  // <<< CAMÉRAS

  // Coupe franche vers un angle choisi selon le choc. Renvoie false si aucun angle sûr n'existe (on garde alors la caméra de conduite).
  cut(info) {
    const c = this.c;
    // >>> CAMÉRAS le choix du plan : voir choisir() ; un choc entre deux autres voitures se prend parfois d'un panoramique vif, sans coupe
    const pb = c.pb, was = this.on;
    if (!was) { this.sevMax = 0; this.heroVu = false; this.nPiece = 0; }
    // AUTRES (demande de Lovis) : quand le choc se passe entre deux autres voitures, loin de la nôtre, la caméra les suit elles, quelques secondes
    const autres = (info.kind === 'suite' || info.kind === 'arrivee') && info.A && info.B && (info.A.body || info.A) !== pb && (info.B.body || info.B) !== pb
      && this.vivant(info.A) && this.vivant(info.B) && Math.hypot(info.s - pb.s, info.d - pb.d) > 6.5;
    const T = autres ? { A: info.A, B: info.B, t: 0, dur: info.kind === 'arrivee' ? 3.2 : 2.6, avant: info.kind === 'arrivee' } : null;
    if (T && was && info.kind === 'suite' && this.panVers(info, T)) return true;
    // le plus gros choc de la séquence a droit au meilleur angle ; un premier choc modeste le laisse en réserve
    const gros = info.hero || (info.sev >= 13 && info.sev > this.sevMax * 1.15 && info.kind !== 'arrivee');
    let ordre = ORDRE[info.kind] || ['cote', 'avant', 'drone', 'haut', 'roue'];
    if (gros && !this.heroVu && HEROS[info.kind]) ordre = HEROS[info.kind].concat(ordre.filter(t => HEROS[info.kind].indexOf(t) < 0));
    const cars = this.cars(info.s);
    const A0 = this.A, B0 = this.B;
    this.A = info.A ? (info.A.body || info.A) : null; this.B = info.B ? (info.B.body || info.B) : null;
    const pick = this.choisir(info, ordre, cars, gros ? 0.5 : 1.3, !gros && !this.heroVu && info.sev < 13 && !T);
    if (!pick) { this.A = A0; this.B = B0; return false; }
    this.sevMax = Math.max(this.sevMax, info.sev || 0);
    if (gros && BAS[pick.type]) this.heroVu = true;
    this.temoin = T;
    if (this.suit && (this.suit.on || c.tReal - this.suit.t0 > 0.1)) this.suit = null;      // une pièce partie à l'instant, dans ce choc même, reste à suivre
    this.prendre(pick, info);
    if (T) c.stats.temoins = (c.stats.temoins || 0) + 1;
    return true;
    // <<< CAMÉRAS
  }
  // >>> CAMÉRAS
  // Le meilleur plan sûr pour ce sujet. Chaque angle possible est noté : rang dans l'ordre de préférence, fumée entre la caméra et le sujet,
  // plan déjà vu, deux voitures l'une derrière l'autre (de profil on voit les deux), et une part de hasard. reserve : garde les angles bas
  // pour un plus gros choc. Renvoie null si aucun angle n'est sûr.
  choisir(info, ordre, cars, hasard, reserve) {
    const c = this.c, side0 = info.side || (c.rnd() < 0.5 ? 1 : -1);
    let best = null, bs = 1e9, ax = 0, ay = 0, cj = 0;
    if (info.A && info.B) {
      const la = this.lieu(info.A, this._la), lb = this.lieu(info.B, this._lb), l = Math.hypot(lb.s - la.s, lb.d - la.d);
      if (l > 1.5) { ax = (lb.s - la.s) / l; ay = (lb.d - la.d) / l; }
    }
    // un sujet sorti de la route ne se filme que de haut, depuis le bord de la chaussée
    if (Math.abs(info.d) > 9.5) ordre = ['grue', 'drone'];
    // dans un carrefour, la caméra d'angle (qui descend vers la tôle) fait partie des plans possibles, juste après le premier choix
    else if (ordre.indexOf('carrefour') < 0 && jctDist(info.s) < 22) ordre = [ordre[0], 'carrefour'].concat(ordre.slice(1));
    this._fum = 0;
    for (let i = 0; i < ordre.length; i++) {
      const type = ordre[i];
      for (const side of [side0, -side0]) {
        const o = this.place(type, side, info.s, info.d, info.dir, info.sev);
        if (!o || !this.libre(o.ps, o.pd, o.py, info.s, info.d, cars)) continue;
        // trop de carrosseries tracées au rayon dans le champ pour ce cadre : le plan ne tiendrait pas le budget, on n'y va pas
        const dist = Math.hypot(o.ps - info.s, o.pd - info.d, o.py - 0.7), tan0 = clamp(o.frameH * SERRE / (2 * dist), 0.05, 0.42), L0 = this.load(tan0, cars, o, info.s, info.d);
        if (L0 > CHARGE && tan0 * Math.sqrt(L0 / CHARGE) > 0.47) continue;
        const fum = this.fumee(o.ps, o.pd, Math.max(o.py, o.py1 * 0.6), info.s, info.d, 0.7);
        // à contre-jour dans le soleil bas, une caméra au ras du sol donne ses plus belles images
        if (o.py < 2.5) { const a = c.toWorld(o.ps, o.pd, c._b), vs = info.s - o.ps, vd = info.d - o.pd, vl = Math.hypot(vs, vd) || 1, sun = c.world.sun;
          cj = ((Math.sin(a.th) * vs + Math.cos(a.th) * vd) * sun[0] + (Math.cos(a.th) * vs - Math.sin(a.th) * vd) * sun[2]) / vl; } else cj = 0;
        let sc = i - 0.9 * Math.max(0, cj) + fum * 4.5 + (fum > FUMEE_MAX ? 6 : 0) + (type === this.last ? 5 : type === this.last2 ? 1.6 : 0) + c.rnd() * hasard + (side === side0 ? 0 : 0.35);
        if (reserve && BAS[type]) sc += 2.2;
        if (o.py < 2.5 && (ax || ay)) { const vx = info.s - o.ps, vy = info.d - o.pd, cs = (vx * ax + vy * ay) / (Math.hypot(vx, vy) || 1); sc += 3.2 * cs * cs; }
        // une caméra basse collée à l'une des deux voitures : elle déborderait du cadre
        if (o.py < 2.5) { let g = 9; for (const b of cars) if (this.suj(b) || b === c.pb) g = Math.min(g, distCar(o.ps, o.pd, b, this._n)); if (g < 2.6) continue; if (g < 4) sc += (4 - g) * 1.5; }
        if (sc < bs) { bs = sc; best = o; this._fum = fum; }
      }
    }
    return best;
  }
  // Panoramique vif : la caméra reste où elle est et se jette sur un autre choc. Possible si elle le voit bien d'où elle est.
  panVers(info, T) {
    const c = this.c;
    if (this.gel || this.suit || this.lift || this.since < 0.7 || this.panT > 0 || c.rnd() < 0.4) return false;
    const dx = info.s - this.ps, dy = info.d - this.pd, dist = Math.hypot(dx, dy, this.py - 0.7);
    if (dist < 6 || dist > 26) return false;
    // un vrai changement de direction, sinon ce n'est qu'un recadrage
    const fx = this.fs - this.ps, fy = this.fd - this.pd, cs = (dx * fx + dy * fy) / ((Math.hypot(dx, dy) || 1) * (Math.hypot(fx, fy) || 1));
    if (cs > 0.96 || cs < -0.6) return false;
    const cars = this.cars(this.ps), A = T.A.body || T.A, B = T.B.body || T.B;
    if (this.py < 2.5) for (const b of cars) if (b !== A && b !== B && b.s !== A.s && b.s !== B.s && segCar(this.ps, this.pd, info.s, info.d, b)) return false;
    if (this.py > 2.5 && this.potence(this.ps, this.pd, this.py, info.s, info.d, 0.8)) return false;
    if (this.fumee(this.ps, this.pd, this.py, info.s, info.d, 0.7) > FUMEE_MAX) return false;
    // une carrosserie au premier plan dans cette direction : le cadre devrait s'élargir pour tenir le coût, mieux vaut couper
    if (this.load(clamp(5 / dist, 0.08, 0.3), cars, this, info.s, info.d) > CHARGE * 0.8) return false;
    this.temoin = T; this.A = A; this.B = B;
    this.panT = 0.30; this.fixe = true; this.vAng = 0; this.offS = 0; this.offS1 = 0; this.py1 = this.py; this.since = 0; this.longT = 0;
    this.frameH = this.py > 2.5 ? 7.4 : 4.2; this.zoom = 1; this.zK = 0.8; this.fitK = 1; this.pano = true;
    c.stats.temoins = (c.stats.temoins || 0) + 1; c.stats.panos = (c.stats.panos || 0) + 1;
    return true;
  }
  // Une pièce vient de quitter une voiture : on la suivra un instant (une roue qui roule, un capot qui plane), une ou deux fois par accident.
  pieceVue(kind, s, d, y) {
    const c = this.c;
    // la pièce part au moment du choc, donc juste avant la coupe : on la prendra une seconde plus tard, quand le nouveau plan aura vécu
    if ((this.suit && c.tReal - this.suit.t0 < 4) || this.gel || this.lift || (this.on && this.nPiece >= 2) || !(kind === 1 || kind === 2 || kind === 5)) return;
    if (this.on && this.temoin && this.temoin.avant && !this.temoin.choc) return;
    if (Math.abs(d) > 7 || Math.abs(s - c.pb.s) > 30 || c.rnd() > (kind === 1 ? 0.7 : 0.45)) return;
    this.suit = { kind, s, d, y, t: -1.05, t0: c.tReal, dur: 1.15 + c.rnd() * 0.45, on: false, vs: 0, vd: 0 };
  }
  // La pièce suivie, retrouvée d'une image à l'autre par sa position (les rangs changent quand d'autres pièces disparaissent). Renvoie son rang, ou -1.
  trouvePiece(S) {
    const D = this.c.D;
    let best = -1, bd = 2.6;
    for (let i = 0; i < D.n; i++) {
      if (D.kind[i] !== S.kind) continue;
      const g = Math.hypot(D.s[i] - S.s, D.d[i] - S.d, D.y[i] - S.y);
      if (g < bd) { bd = g; best = i; }
    }
    if (best >= 0) { S.s = D.s[best]; S.d = D.d[best]; S.y = D.y[best]; S.vd = D.v[best * 3]; S.vs = D.v[best * 3 + 2]; S.repos = D.rest[best] === 1; }
    return best;
  }
  // Début du plan sur la pièce : d'un panoramique vif si on la voit d'ici, sinon d'une coupe sur une caméra au ras du sol, devant elle.
  debutPiece() {
    const c = this.c, S = this.suit, cars = this.cars(S.s), v = Math.hypot(S.vs, S.vd);
    if (v < 3.5 || Math.abs(S.d) > 7.2) return false;
    const dist = Math.hypot(S.s - this.ps, S.d - this.pd, S.y - this.py);
    let vue = dist > 3.5 && dist < 17 && !(this.py > 2.5 && this.potence(this.ps, this.pd, this.py, S.s, S.d, S.y)) && this.fumee(this.ps, this.pd, this.py, S.s, S.d, S.y) < FUMEE_MAX;
    if (vue && this.py < 2.5) for (const b of cars) if (segCar(this.ps, this.pd, S.s, S.d, b)) { vue = false; break; }
    if (vue && this.load(clamp(1.1 / dist, 0.06, 0.3), cars, this, S.s, S.d) > CHARGE * 0.8) vue = false;
    if (vue && c.rnd() < 0.6) {
      this.panT = 0.24; this.fixe = true; this.vAng = 0; this.py1 = this.py; this.pano = true;
      c.stats.panos = (c.stats.panos || 0) + 1;
    } else {
      // devant la pièce, un peu de côté, au ras du sol : elle arrive sur l'objectif
      const ux = S.vs / v, uy = S.vd / v;
      let o = null;
      for (const side of [1, -1]) for (const av of [6.5, 4.5, 9]) {
        const ps = S.s + ux * av - uy * side * 2.4, pd = S.d + uy * av + ux * side * 2.4;
        if (pd < D_MIN + 0.1 || pd > D_MAX - 0.15 || o) continue;
        let ok = this.fumee(ps, pd, 0.4, S.s, S.d, S.y) < FUMEE_MAX;
        for (const b of cars) { if (!ok) break; if (distCar(ps, pd, b, this._n) < MARGE + 0.6 || segCar(ps, pd, S.s, S.d, b)) ok = false; else if ((b.vs || b.vd) && distCar(ps - (b.vs || 0) * 0.5, pd - (b.vd || 0) * 0.5, b, this._n) < MARGE + 0.3) ok = false; }
        if (ok) o = { type: 'piece', ps, pd, py: 0.36, offS: 0, offD: 0, tau: 0.5, frameH: 3.8, fixe: true, ang: 0, vAng: 0, py1: 0.55, tauY: 1.2, zK: 0.9, offS1: 0, tauO: 2, fitK: 1 };
      }
      if (!o) return false;
      this.A = this.B = null; this.temoin = null;
      this.prendre(o, { s: S.s, d: S.d, y: S.y, dir: this.dir, sev: 3 });
      this.fy = S.y; this.pano = false;
      c.stats.coupes++;
    }
    this.frameH = 3.8; this.zoom = 1; this.zK = 0.9; this.A = this.B = null; this.temoin = null;      // pas plus serré : derrière la pièce, la voiture du joueur remplirait l'image
    S.on = true; S.t = 0; this.nPiece++; this.since = Math.min(this.since, 0.2);
    c.stats.suivis = (c.stats.suivis || 0) + 1;
    c.slowHold = Math.max(c.slowHold, S.dur * 0.75);
    return true;
  }
  // Une voiture arrive sur le tas et ne s'arrêtera pas : la caméra se met en place avant le choc. c0 : la voiture (encore intacte), B : ce qu'elle va percuter.
  devancer(c0, B, ttc) {
    const c = this.c, la = this.lieu(c0, this._la), lb = this.lieu(B, this._lb);
    // le point de rencontre, là où sera l'épave à l'instant du choc
    const s = lb.s + (B.vs || 0) * ttc, d = lb.d + (B.vd || 0) * ttc, dir = c0.cross ? (this.dir || 1) : c0.dir;
    return this.cut({ s, d, y: 0.7, A: c0, B, kind: 'arrivee', dir, sev: Math.max(7, la.v - lb.v), side: d > 1.2 ? -1 : 1 });
  }
  // Le plan dure et le sujet bouge encore : on change d'angle.
  relance() {
    const c = this.c, pb = c.pb, T = this.temoin;
    const la = T ? this.lieu(T.A, this._la) : null;
    const info = { s: T ? la.s : pb.s, d: clamp(T ? la.d : pb.d, -9, 9), y: 0.7, A: T ? T.A : pb, B: T ? T.B : this.B, dir: this.dir, sev: 8, kind: 'relance' };
    const cars = this.cars(info.s);
    const o = this.choisir(info, ORDRE.relance, cars, 1.2, false);
    // on ne coupe pas pour retrouver le même plan, ni pour retomber dans la fumée
    if (!o || o.type === this.type || this._fum > FUMEE_MAX) return false;
    this.prendre(o, info);
    c.stats.coupes++; c.stats.relances = (c.stats.relances || 0) + 1;
    return true;
  }
  // <<< CAMÉRAS
  // >>> CAMÉRAS
  // AUTRES : ça bouge encore ailleurs que chez nous — l'épave la plus vive devient le sujet, avec sa voisine. Renvoie false s'il n'y en a pas.
  ailleurs() {
    const c = this.c, pb = c.pb;
    let X = null, vm = 6, Y = null, g0 = 9;
    for (const b of c.bodies) { if (b.sleep || Math.abs(b.s - pb.s) > 55 || Math.abs(b.d) > 8.5 || Math.hypot(b.s - pb.s, b.d - pb.d) < 6.5) continue; const v = Math.hypot(b.vs, b.vd); if (v > vm) { vm = v; X = b; } }
    if (!X) return false;
    for (const b of c.bodies) { if (b === X) continue; const g = Math.hypot(b.s - X.s, b.d - X.d); if (g < g0) { g0 = g; Y = b; } }
    const info = { s: X.s, d: X.d, y: 0.7, A: X, B: Y, dir: X.vs >= 0 ? 1 : -1, sev: 8, kind: 'suite' };
    const A0 = this.A, B0 = this.B;
    this.A = X; this.B = Y;
    const o = this.choisir(info, ORDRE.suite, this.cars(X.s), 1.2, false);
    if (!o) { this.A = A0; this.B = B0; return false; }
    this.temoin = { A: X, B: Y || X, t: 0, dur: 2.4 }; this.suit = null;
    this.prendre(o, info);
    c.stats.coupes++; c.stats.temoins = (c.stats.temoins || 0) + 1;
    return true;
  }
  // <<< CAMÉRAS
  // AUTRES : fin du plan sur les autres voitures, on revient sur la nôtre par une coupe ; sans angle sûr, la caméra y revient d'elle-même.
  retour() {
    const c = this.c, pb = c.pb;
    this.temoin = null; this.A = pb; this.B = null;
    // >>> CAMÉRAS si notre voiture est arrêtée et que ça bouge encore ailleurs, on reste là-bas : l'épave la plus vive devient le sujet
    this.suit = null;
    if (this.pano) { this.pano = false; this.fixe = false; }
    if ((pb.sleep || Math.hypot(pb.vs, pb.vd) < 2.5) && this.ailleurs()) return true;
    {
      const info = { s: pb.s, d: clamp(pb.d, -9, 9), y: pb.y - HC + 0.6, A: pb, B: null, dir: this.dir, sev: 6, kind: 'relance' };
      const o = this.choisir(info, ['drone', 'cote', 'poursuite', 'haut', 'avant'], this.cars(pb.s), 1.0, false);
      if (o) { this.prendre(o, info); c.stats.coupes++; return true; }
      // aucun angle sûr : la caméra reste où elle est et se retourne vers notre voiture
      this.fixe = true; this.offS = this.offS1 = this.ps - pb.s; this.frameH = this.py > 2.5 ? 7.4 : 4.2; this.zoom = 1;
      return false;
    }
    // <<< CAMÉRAS
  }
  // Coupe de secours vers un plan en hauteur, toujours dégagé : cadre bouché, caméra acculée, épave sortie de la route.
  versHaut(cars, type = 'haut') {
    // >>> CAMÉRAS on suivait une pièce : le plan s'arrête là, et une seule coupe ramène au sujet
    if (this.suit && this.suit.on) { this.suit = null; if (this.retour()) return true; }
    // <<< CAMÉRAS
    for (const side of [1, -1]) {
      const o = this.place(type, side, this.fs, clamp(this.fd, -9, 9), this.dir, 10);
      if (o && this.libre(o.ps, o.pd, o.py, this.fs, this.fd, cars)) { this.prendre(o, null); this.c.stats.coupes++; return true; }
    }
    return false;
  }
  stop() { this.on = false; this.A = this.B = null; this.gel = false; this.temoin = null; /* CAMÉRAS */ this.suit = null; this.pano = false; this.orbV = 0; this.travV = 0; }
  // Gros plan sur la tôle une fois tout arrêté : caméra fixe, à hauteur de capot, tout près du point (s, d) où les voitures sont encastrées.
  gros(s, d, y) {
    const c = this.c, cars = this.cars(s), a0 = c.rnd() * 6.283;
    this.A = this.B = null; this.temoin = null;
    // >>> CAMÉRAS deux tours : d'abord les points de vue d'où l'orbite a la place de tourner, puis les autres
    for (let j = 0; j < 20; j++) {
      const i = j % 10, tour = j < 10 ? 0 : 1;
    // <<< CAMÉRAS
      const an = a0 + i * 0.628 * (i & 1 ? 1 : -1), R = 4.4 + (i > 5 ? 1.0 : 0);
      const ps = s + Math.cos(an) * R, pd = d + Math.sin(an) * R, py = 0.95 + c.rnd() * 0.35;
      if (pd < D_MIN || pd > D_MAX) continue;
      let ok = !this.potence(ps, pd, py, s, d, 0.8);
      for (const b of cars) { if (!ok) break; if (distCar(ps, pd, b, this._n) < MARGE + 0.25) ok = false; else if (Math.hypot(b.cs - s, b.cd - d) > 3.6 && segCar(ps, pd, s, d, b)) ok = false; }
      // >>> CAMÉRAS pas dans une file où une voiture arrive encore : elle chasserait la caméra en plein gros plan
      // (une voiture qui y passera dans les trois secondes ; plus loin, le gros plan a le temps de finir)
      for (const b of cars) { if (!ok) break; const vs = b.vs || 0; if (Math.abs(vs) > 2 && Math.abs(b.cd - pd) < 2.4) { const g = (ps - b.cs) * Math.sign(vs); if (g > 0 && g < Math.max(12, Math.abs(vs) * 3.3)) ok = false; } }
      if (ok) for (const t of c.world.traffic) { if (t.body || t.cur < 3 || Math.abs(t.d - pd) > 2.4) continue; const g = (ps - t.s) * t.dir; if (g > 0 && g < Math.max(18, t.cur * 3.3)) { ok = false; break; } }
      // au premier tour on ne garde qu'un point de vue d'où l'orbite a la place de tourner
      let sens = 0;
      if (ok) for (const sg of (c.rnd() < 0.5 ? [1, -1] : [-1, 1])) {
        let arc = true;
        for (const da of [0.15, 0.3, 0.45]) {
          const qs = s + Math.cos(an + sg * da) * R, qd = d + Math.sin(an + sg * da) * R;
          if (qd < D_MIN || qd > D_MAX) { arc = false; break; }
          for (const b of cars) if (distCar(qs, qd, b, this._n) < MARGE + 0.3) { arc = false; break; }
          if (!arc) break;
        }
        if (arc) { sens = sg; break; }
      }
      if (ok && !sens && tour === 0) ok = false;
      // <<< CAMÉRAS
      if (!ok) continue;
      // la voiture du joueur, en maillage, coûte cher quand elle remplit l'image : ce cadre est le plus serré qui tienne le budget
      this.prendre({ type: 'gros', ps, pd, py, offS: ps - s, offD: 0, tau: 0.5, frameH: 3.75, fixe: true, ang: 0, vAng: 0 }, { s, d, y, dir: this.dir, sev: 4 });
      this.gel = true;
      // >>> CAMÉRAS le gros plan n'est plus une image figée : lente orbite autour de la tôle, du côté où l'arc est dégagé
      this.ang = an; this.orbR = R; this.orbS = s; this.orbD = d; this.orbK = 0; this.suit = null; this.travV = 0;
      this.tan *= 1.05;      // un rien plus large que l'ancien plan fixe : en tournant, la voiture du joueur passe plein cadre et le coût monte
      this.orbV = sens * (0.13 + c.rnd() * 0.05);
      c.stats.orbites = (c.stats.orbites || 0) + (this.orbV ? 1 : 0);
      // <<< CAMÉRAS
      return true;
    }
    // >>> CAMÉRAS
    return this.travelling(s, d, y, cars);
    // <<< CAMÉRAS
  }
  // >>> CAMÉRAS
  // L'orbite n'a pas la place (épave contre les voitures garées, file où ça roule encore) ou l'épave est sortie de la route : le plan final
  // est alors un lent travelling le long de l'épave, depuis le bord de la chaussée, au-dessus des toits — les voitures passent dessous.
  travelling(s, d, y, cars) {
    const c = this.c;
    if (!cars) { cars = this.cars(s); this.A = this.B = null; this.temoin = null; }
    for (const cote of (d > 1.2 ? [-1, 1] : [1, -1])) {
      const pd = clamp(d + cote * 4.8, D_MIN + 0.6, D_MAX - 0.3), ecart = Math.abs(pd - d);
      if (ecart < 3.2 || ecart > 11) continue;
      for (const sg of (c.rnd() < 0.5 ? [1, -1] : [-1, 1])) {
        const ps = s - sg * 1.7, py = 2.75;
        let ok = !this.potence(ps, pd, py, s, d, 0.8) && !this.palme(ps, pd, s, d) && !this.palme(ps + sg * 2.2, pd, s, d);
        // rien de haut sur le trajet (une voiture montée sur une autre)
        for (const b of cars) { if (!ok) break; if (py < 2.6 + (b.y - HC) && (distCar(ps, pd, b, this._n) < MARGE + 0.3 || distCar(ps + sg * 2.2, pd, b, this._n) < MARGE + 0.3)) ok = false; }
        if (!ok) continue;
        this.prendre({ type: 'gros', ps, pd, py, offS: ps - s, offD: 0, tau: 0.5, frameH: ecart > 6 ? 4.4 : 3.75, fixe: true, ang: 0, vAng: 0 }, { s, d, y, dir: this.dir, sev: 4 });
        this.gel = true; this.orbV = 0; this.orbK = 0; this.suit = null; this.travV = sg * 0.62;
        c.stats.orbites = (c.stats.orbites || 0) + 1;
        return true;
      }
    }
    return false;
  }
  // <<< CAMÉRAS

  update(dt) {
    this.since += dt;
    if (!this.on) return;
    this.t += dt;
    const c = this.c, pb = c.pb, B = this.B && c.bodies.indexOf(this.B) >= 0 ? this.B : null;
    // le sujet : la voiture du joueur, et l'autre tant qu'elle reste près
    if (this.gel) {
      // gros plan fixe : rien ne bouge, sauf si une voiture vient sur la caméra — alors on coupe vers un plan en hauteur
      this.jolt *= Math.exp(-dt * 3.2);
      const cars = this.cars(this.ps);
      // >>> CAMÉRAS lente orbite autour de la tôle, avec une légère avancée ; elle s'arrête d'elle-même si une carrosserie barre l'arc
      if (this.orbV) {
        this.orbK = Math.min(1, this.orbK + dt / 0.7);
        const an = this.ang + this.orbV * this.orbK * dt, R = this.orbR;      // même distance tout du long : c'est le cadre le plus serré qui tienne le budget
        const qs = this.orbS + Math.cos(an) * R, qd = this.orbD + Math.sin(an) * R;
        let ok = qd > D_MIN && qd < D_MAX;
        if (ok) for (const b of cars) if (this.py < 2.6 + (b.y - HC) && distCar(qs, qd, b, this._n) < MARGE + 0.15) { ok = false; break; }
        if (ok) { this.ang = an; this.ps = qs; this.pd = qd; this.py = Math.min(1.5, this.py + 0.04 * dt); }
        else { this.orbV = 0; }
      } else if (this.travV) {
        // travelling le long de l'épave (voir travelling())
        this.orbK = Math.min(1, this.orbK + dt / 0.7);
        const qs = this.ps + this.travV * this.orbK * dt;
        let ok = true;
        for (const b of cars) if (this.py < 2.6 + (b.y - HC) && distCar(qs, this.pd, b, this._n) < MARGE + 0.15) { ok = false; break; }
        if (ok) this.ps = qs; else this.travV = 0;
      }
      // <<< CAMÉRAS
      this.charge = this.load(this.tan, cars);
      let libre = true;
      for (const b of cars) if (this.py < 2.6 + (b.y - HC) && distCar(this.ps, this.pd, b, this._n) < MARGE) { libre = false; break; }
      if (libre) return;
      this.gel = false;
      if (!this.versHaut(cars, 'haut') && !this.versHaut(cars, 'drone')) this.lift = 1;
      return;
    }
    let ts = pb.s, td = pb.d, ty = pb.y - HC + 0.6;
    const A = this.A && this.A !== pb && c.bodies.indexOf(this.A) >= 0 ? this.A : null;
    const O = B && B !== pb ? B : A;
    const T = this.temoin;
    // >>> CAMÉRAS une voiture intacte qu'on suivait vient d'être percutée : c'est une épave maintenant
    if (this.A && this.A.body) this.A = this.A.body;
    if (this.B && this.B.body) this.B = this.B.body;
    const S = this.suit;
    if (S) {
      // PIÈCE : on suit un instant une roue ou une pièce qui vole
      S.t += dt;
      const i = this.trouvePiece(S);
      if (!S.on && S.t >= 0 && (i < 0 || this.since < 0.8 || this.nPiece >= 2 || !this.debutPiece())) this.suit = null;
      else if (S.on && (i < 0 || S.t > S.dur || (S.repos && S.t > 0.7))) { this.retour(); return; }
    }
    if (this.suit && this.suit.on) { ts = S.s; td = S.d; ty = Math.max(0.2, S.y); }
    else
    // <<< CAMÉRAS
    if (T) {
      // AUTRES : le sujet, ce sont les deux voitures qui viennent de se percuter ; au bout de deux secondes et demie, ou quand elles sont calmées, on revient
      T.t += dt;
      // >>> CAMÉRAS les deux voitures peuvent être encore intactes (plan pris avant le choc) : on attend le choc, puis on le tient
      const la = this.vivant(T.A) && this.vivant(T.B);
      const a = la ? this.lieu(T.A, this._la) : null, b = la ? this.lieu(T.B, this._lb) : null;
      if (T.avant && !T.choc && la && T.A.body) { T.choc = true; T.dur = T.t + 2.0; }
      if (!la || ((T.t > T.dur || (T.avant && !T.choc && T.t > 1.5) || (!(T.avant && !T.choc) && T.t > 1.6 && a.v < 1.5 && b.v < 1.5)) && this.since > 0.8 && !c.fadePhase)) { this.retour(); return; }
      // deux voitures qui se sont séparées : on reste sur la plus vive
      const sep = Math.hypot(a.s - b.s, a.d - b.d);
      const k = T.avant && !T.choc ? clamp(0.5 + (sep - 5) / 12, 0.5, 1) : sep < 5.5 ? 0.5 : (a.v >= b.v ? Math.max(0, 0.5 - (sep - 5.5) * 0.2) : Math.min(1, 0.5 + (sep - 5.5) * 0.2));
      // une fois séparées, on ne passe plus de l'une à l'autre : la visée va jusqu'au bout vers celle qu'elle a choisie
      if (!(T.avant && !T.choc) && T.k !== undefined && (T.k > 0.5) !== (k > 0.5) && sep > 7) T.k = T.k > 0.5 ? Math.min(1, T.k + dt) : Math.max(0, T.k - dt); else T.k = k;
      ts = a.s + (b.s - a.s) * T.k; td = a.d + (b.d - a.d) * T.k; ty = a.y + (b.y - a.y) * T.k - HC + 0.6;
      // <<< CAMÉRAS
    } else if (O && Math.hypot(O.s - pb.s, O.d - pb.d) < 16) {
      const k = c.playerDyn ? 0.45 : 0.62;
      // >>> CAMÉRAS l'autre voiture sort du sujet en douceur quand elle s'éloigne
      const w = clamp((9.5 - Math.hypot(O.s - pb.s, O.d - pb.d)) / 3, 0, 1) * k;
      ts += (O.s - ts) * w; td += (O.d - td) * w; ty += (O.y - HC + 0.6 - ty) * w;
      // <<< CAMÉRAS
    }
    // >>> CAMÉRAS panoramique vif : la visée se jette sur le nouveau sujet en un quart de seconde
    const kf = 1 - Math.exp(-dt / (this.panT > 0 ? 0.06 : this.suit && this.suit.on ? 0.10 : 0.22));
    if (this.panT > 0) this.panT -= dt;
    // <<< CAMÉRAS
    this.fs += (ts - this.fs) * kf; this.fd += (td - this.fd) * kf; this.fy += (ty - this.fy) * kf;
    // la caméra suit, avec le retard d'un opérateur ; le drone tourne ; la caméra d'angle ne bouge pas
    if (this.type === 'drone') {
      this.ang += this.vAng * dt;
      this.offS = Math.cos(this.ang) * 11.5; this.offD = Math.sin(this.ang) * 6.0;
      this.pd += (clamp(this.fd * 0.5 + this.offD, -5.0, 6.6) - this.pd) * (1 - Math.exp(-dt / 0.6));
    }
    // >>> CAMÉRAS mouvement propre du plan : grue qui monte ou descend, travelling qui glisse le long du sujet, lente avancée
    else if (!this.fixe) this.offS += (this.offS1 - this.offS) * (1 - Math.exp(-dt / this.tauO));
    if (!this.lift) this.py += (this.py1 - this.py) * (1 - Math.exp(-dt / this.tauY));
    this.zoom += (this.zK - this.zoom) * (1 - Math.exp(-dt / 2.4));
    // <<< CAMÉRAS
    if (!this.fixe) this.ps += (this.fs + this.offS - this.ps) * (1 - Math.exp(-dt / this.tau));
    // jamais dans une voiture : si l'une approche, on recule, et si on est acculé on coupe vers un plan en hauteur
    const cars = this.cars(this.ps), n = this._n;
    let squeezed = false;
    for (let pass = 0; pass < 4; pass++) {
      let touch = false;
      for (const b of cars) {
        if (this.py > 2.6 + (b.y - HC)) continue;
        const d = distCar(this.ps, this.pd, b, n);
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
    const haute = HAUTS[this.type] === 1;
    this.blockT = !haute && this.bouche(cars) ? this.blockT + dt : 0;
    // le sujet a quitté la route : on le suit à la grue
    const hors = Math.abs(this.fd) > 9.5 && this.type !== 'grue' && this.type !== 'drone';
    // >>> CAMÉRAS pas de coupe éclair — un plan qui vient d'être pris tient au moins trois quarts de seconde, sauf caméra acculée ; la grue évite les palmiers
    if (this.type === 'grue' && Math.abs(this.offS1) < 16 && this.palme(this.ps, this.pd, this.fs, this.fd)) this.offS1 += (this.offS1 >= 0 ? 4 : -4) * dt;
    if (hors && this.since > 0.75) this.versHaut(cars, 'grue');
    else if ((squeezed || (this.blockT > 0.22 && this.since > 0.75)) && !this.lift && !haute) { if (!this.versHaut(cars, c.rnd() < 0.5 ? 'haut' : 'drone') && !this.versHaut(cars) && squeezed) this.lift = 1; }
    // <<< CAMÉRAS
    else if (squeezed && !this.lift) this.lift = 1;
    if (this.lift) {
      this.py += (3.4 - this.py) * (1 - Math.exp(-dt / 0.25));
      this.pd = clamp(this.pd, -4.0, 5.0);
      // en dernier recours la caméra passe au-dessus : on garantit la hauteur tout de suite
      for (const b of cars) if (distCar(this.ps, this.pd, b, n) < 0.9) this.py = Math.max(this.py, 2.7 + Math.max(0, b.y - HC));
    }
    const dist = Math.hypot(this.ps - this.fs, this.pd - this.fd, this.py - this.fy);
    let want = clamp(this.frameH * SERRE / (2 * Math.max(dist, 2)), 0.05, 0.42), tau = 0.9;
    // >>> CAMÉRAS lente avancée pendant le plan, mais jamais plus serré que le sujet entier (les deux voitures du choc tiennent dans l'image)
    want = clamp(want * this.zoom, 0.05, 0.42);
    { const nb = this.sujets(); if (nb) { const fit = Math.min(0.5, this.ouverture(nb) * 1.1 * this.fitK); if (fit > want) { want = fit; if (fit > this.tan * 1.15) tau = 0.35; } } }
    if (this.panT > 0) tau = 0.25;
    // <<< CAMÉRAS
    const want0 = want;      // CAMÉRAS : le cadre voulu, avant que le coût de rendu ne l'élargisse
    const L = this.load(this.tan, cars);
    if (L > CHARGE) { want = Math.min(0.5, Math.max(want, this.tan * Math.sqrt(L / CHARGE))); tau = 0.15; }
    else { const Lw = this.load(want, cars); if (Lw > CHARGE) want = Math.min(0.5, want * Math.sqrt(Lw / CHARGE)); }
    this.tan += (want - this.tan) * (1 - Math.exp(-dt / tau));
    this.charge = L;
    // des carrosseries trop près d'une caméra basse alors que la focale est déjà au plus large : on coupe vers un plan en hauteur
    this.overT = !haute && L > CHARGE * 1.35 && this.tan > 0.46 ? (this.overT || 0) + dt : 0;
    if (this.overT > 0.05 && this.since > 0.5 && !this.lift) { this.overT = 0; if (!this.versHaut(cars, c.rnd() < 0.5 ? 'drone' : 'haut')) this.versHaut(cars); }      // CAMÉRAS : pas de coupe éclair (since)
    // >>> CAMÉRAS le sujet disparaît dans la fumée, ou le plan s'éternise alors que ça bouge encore : on change d'angle
    if (!this.lift && !(this.suit && this.suit.on) && !c.fadePhase) {
      const vS = T ? Math.max(this._la.v, this._lb.v) : Math.hypot(pb.vs, pb.vd);
      // (autour d'une épave arrêtée qui fume, on ne tourne pas d'un plan à l'autre : la fumée ne fait changer d'angle que si le sujet bouge)
      this.fumT = this.since > 0.9 && vS > 2 && this.fumee(this.ps, this.pd, this.py, this.fs, this.fd, this.fy) > FUMEE_MAX * 1.5 ? this.fumT + dt : 0;
      this.longT = vS > 3.5 && !(this.panT > 0) ? (this.longT || 0) + dt : 0;
      // des carrosseries plein champ obligent à élargir (coût de rendu) et l'action devient minuscule : mieux vaut un autre angle
      this.largeT = this.since > 0.9 && want > want0 * 1.45 ? (this.largeT || 0) + dt : 0;
      if ((this.fumT > 0.4 || this.longT > 3.3 || this.largeT > 0.5) && c.nCuts < 14) { if (this.relance()) c.nCuts++; else { this.fumT = 0; this.longT = 2.0; this.largeT = -1.5; } }
    }
    // <<< CAMÉRAS
    this.jolt *= Math.exp(-dt * 3.2);
  }
  kick(a) { if (this.on) this.jolt = Math.max(this.jolt, a); }

  // Position et visée dans le repère de rendu.
  out() {
    const c = this.c, w = c.world, ox = w.origin.x, oz = w.origin.z;
    const a = c.toWorld(this.ps, this.pd, c._b);
    const t = this.t + this.ph;
    // tremblé d'épaule : lent, léger, en temps réel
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
