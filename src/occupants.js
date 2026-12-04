// Low Sun : les gens dans les voitures. Chaque voiture qui roule près de la caméra a un conducteur (parfois un passager), et la voiture
// du joueur a son pilote : ce sont les personnages des passants (pietons3d.js), posés assis par le même squelette que les pantins.
// Leur pose se recalcule à chaque image à partir de la voiture (qui roule, ou qui part en tonneau : son repère 3D). Dans un gros choc,
// ou quand la voiture explose, l'occupant est éjecté : il devient un vrai pantin (world.ejecter), avec la vitesse qu'avait la voiture.
import { HC } from './crash_phys.js';
import { PORTEE } from './pietons3d.js';

const N = 14, MAXASSIS = 40, NP = 8;
// places : bassin (repère de la voiture : x vers la droite, y vers le haut depuis le sol, z vers l'avant), taille, dossier, volant
// (voitures tracées au rayon : petites, habitacle bas ; coupé du joueur : mesuré sur car/coupe.glb)
const TRAFIC = { lx: -0.36, ly: 0.50, lz: 0.14, h0: 1.36, dh: 0.08, pente: 0.26, volant: [-0.36, 1.00, 0.36, 0.15] };
const HEROS = { lx: -0.36, ly: 0.50, lz: -0.10, h0: 1.62, dh: 0, pente: 0.28, volant: [-0.36, 0.86, 0.50, 0.15] };
const hash = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// coude ou genou : deux segments de longueurs a et b, de S vers la cible T (raccourcie si hors d'atteinte), qui plient vers « pli »
function ik(S, T, a, b, pli, o) {
  let dx = T[0] - S[0], dy = T[1] - S[1], dz = T[2] - S[2], d = Math.hypot(dx, dy, dz) || 1e-6;
  const dm = Math.min(d, (a + b) * 0.995, Math.max(d, Math.abs(a - b) + 1e-3));
  dx /= d; dy /= d; dz /= d;
  T[0] = S[0] + dx * dm; T[1] = S[1] + dy * dm; T[2] = S[2] + dz * dm;
  const x = (a * a - b * b + dm * dm) / (2 * dm), hgt = Math.sqrt(Math.max(0, a * a - x * x));
  // direction du pli, rendue perpendiculaire à l'axe
  let px = pli[0], py = pli[1], pz = pli[2];
  const k = px * dx + py * dy + pz * dz; px -= k * dx; py -= k * dy; pz -= k * dz;
  const l = Math.hypot(px, py, pz) || 1; px /= l; py /= l; pz /= l;
  o[0] = S[0] + dx * x + px * hgt; o[1] = S[1] + dy * x + py * hgt; o[2] = S[2] + dz * x + pz * hgt;
  return o;
}
const L = (J, i, j) => Math.hypot(J[i * 3] - J[j * 3], J[i * 3 + 1] - J[j * 3 + 1], J[i * 3 + 2] - J[j * 3 + 2]);

// La pose assise d'un personnage, dans le repère de la voiture : 14 billes (x, y, z) dans out. conduit : mains au volant.
function poseAssise(sq, h, place, conduit, out) {
  const J = sq.J, mx = (J[0] + J[3]) * 0.5, my = (J[1] + J[4]) * 0.5, mz = (J[2] + J[5]) * 0.5;
  const ca = Math.cos(place.pente), sa = Math.sin(place.pente), bx = place.lx, by = place.ly, bz = place.lz;
  const met = (i, x, y, z) => { out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z; };
  // bassin à plat sur le siège
  for (const i of [0, 1]) met(i, bx + (J[i * 3] - mx) * h, by, bz);
  // buste et tête : la pose debout, basculée contre le dossier autour du bassin
  for (const i of [2, 3, 4, 5]) {
    const x = (J[i * 3] - mx) * h, y = (J[i * 3 + 1] - my) * h, z = (J[i * 3 + 2] - mz) * h;
    met(i, bx + x, by + y * ca + z * sa, bz + z * ca - y * sa);
  }
  const S = [0, 0, 0], T = [0, 0, 0], E = [0, 0, 0];
  for (let c = 0; c < 2; c++) {
    const sg = J[(3 + c) * 3] < mx ? -1 : 1;      // côté de ce bras (vers la gauche de la voiture : -1)
    // bras : épaule → coude → main
    const sh = (3 + c) * 3, la = L(J, 3 + c, 6 + c * 2) * h, lf = L(J, 6 + c * 2, 7 + c * 2) * h;
    S[0] = out[sh]; S[1] = out[sh + 1]; S[2] = out[sh + 2];
    if (conduit) { const V = place.volant; T[0] = V[0] + sg * V[3] * 0.92; T[1] = V[1] + 0.02; T[2] = V[2] - 0.02; }
    else { T[0] = out[c * 3] + sg * 0.03; T[1] = by + 0.10 * h * 0.6; T[2] = bz + 0.17 * h; }
    ik(S, T, la, lf, conduit ? [sg * 0.7, -1, -0.2] : [sg * 0.35, -0.3, -1], E);
    met(6 + c * 2, E[0], E[1], E[2]); met(7 + c * 2, T[0], T[1], T[2]);
    // jambe : hanche → genou → cheville, le pied posé devant, le genou relevé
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
    this.t = 0; this.ver = 0; this.loc = new Float64Array(N * 3);
    this.heros = null; this.remVues = 0;
    world.assis = [];
  }
  // personnes d'une voiture de la circulation : toujours le même tirage pour elle
  creer(c) {
    const k = c._tir || (c._tir = Math.random() + 0.001), L = [];
    for (let i = 0; i < (hash(k * 9.7) < 0.36 ? 2 : 1); i++) {
      const sd = hash(k * 31.3 + i * 7.1);
      L.push({ perso: Math.floor(sd * NP), h: TRAFIC.h0 + TRAFIC.dh * hash(sd * 5.3), seed: sd, conduit: i === 0, cote: i === 0 ? -1 : 1, parti: false, r: null });
    }
    return L;
  }
  // repère de la voiture → route ; R : orientation 3D d'une épave (lignes : d, y, s ; colonnes : côté, haut, avant), centre à HC du sol
  placer(o, place, f, P) {
    const sq = this.world.squelettes[o.perso];
    const loc = poseAssise(sq, o.h, { ...place, lx: place.lx * o.cote * -1 }, o.conduit, this.loc);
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
  // un enregistrement de rendu (même forme qu'un pantin, pour pietons3d.js)
  rendu(o, sq, teinte) {
    const r = o.r || (o.r = { P: new Float64Array(N * 3), t: 0, ver: 0 });
    r.sq = sq; r.h = o.h; r.perso = o.perso; r.teinte = teinte; r.t = this.t; r.ver = this.ver;
    const P = r.P; r.s = (P[2] + P[5]) * 0.5; r.d = (P[0] + P[3]) * 0.5; r.y = (P[1] + P[4]) * 0.5;
    return r;
  }
  // éjection : la pose assise du moment devient un pantin, lancé à la vitesse v (repère de la route : vs, vd, vy)
  ejecter(o, vs, vd, vy) {
    if (o.parti || !o.r) return;
    o.parti = true;
    const V = new Float64Array(N * 3);
    for (let j = 0; j < N * 3; j += 3) { V[j] = vd + (Math.random() - 0.5) * 1.6; V[j + 1] = vy + (Math.random() - 0.3) * 1.4; V[j + 2] = vs + (Math.random() - 0.5) * 1.6; }
    this.world.ejecter(o, o.r.sq, o.r.P, V);
  }

  // temps (s) ; cam : position de la caméra dans l'espace du rendu ; actif : personnages chargés et affichés
  frame(temps, cam, actif) {
    const w = this.world, A = w.assis;
    A.length = 0;
    if (!actif || !w.squelettes) return;
    this.t = temps; this.ver++;
    const a = this._a || (this._a = {}), ox = w.origin.x, oz = w.origin.z, c0 = this.crash;
    // les voitures proches de la caméra, de la plus proche à la plus lointaine
    const cand = this._cand || (this._cand = []);
    cand.length = 0;
    const voir = (c) => {
      const s = c.body ? c.body.s : c.s, d = c.body ? c.body.d : c.d;
      w.road.at(s, a);
      const x = a.x + Math.cos(a.th) * d - ox, z = a.z - Math.sin(a.th) * d - oz, dist = Math.hypot(x - cam[0], z - cam[2]);
      c.occ3d = dist < PORTEE - 6;
      if (c.occ3d) cand.push([dist, c]);
    };
    for (const c of w.traffic) voir(c);
    for (const c of w.cross) voir(c);
    cand.sort((x, y) => x[0] - y[0]);
    for (const [, c] of cand) {
      if (A.length >= Math.min(MAXASSIS, this.max || MAXASSIS)) { c.occ3d = false; continue; }      // (limite selon les graphismes)
      const occ = c.occ || (c.occ = this.creer(c)), b = c.body;
      let f;
      if (b) {
        f = { R: b.R, s: b.s, d: b.d, y: b.y };
        // gros choc (la voiture perd d'un coup plus de 7 m/s) ou explosion : les occupants sont éjectés, avec l'élan d'avant le choc
        const v = Math.hypot(b.vs, b.vd, b.vy), pv = b._occV;
        if (pv && ((pv[3] - v > 7 && !b._occChoc) || (b.explose && !b._occBoum))) {
          const boum = b.explose && !b._occBoum;
          b._occChoc = true; if (boum) b._occBoum = true;
          for (const o of occ) if (!o.parti && o.r && (boum || hash(o.seed * 3.7 + 1) < 0.6)) this.ejecter(o, pv[0] * 0.9, pv[1] * 0.9, pv[2] * 0.6 + (boum ? 7 : 2.5));
        }
        b._occV = b._occV || [0, 0, 0, 0]; b._occV[0] = b.vs; b._occV[1] = b.vd; b._occV[2] = b.vy; b._occV[3] = v;
      } else {
        const yaw = (c.dir < 0 ? Math.PI : 0) + (c.yaw || 0);
        f = { s: c.s, d: c.d, y: 0, cy: Math.cos(yaw), sy: Math.sin(yaw) };
      }
      for (const o of occ) {
        if (o.parti) continue;
        const r = o.r || (o.r = { P: new Float64Array(N * 3), t: 0, ver: 0 });
        const sq = this.placer(o, TRAFIC, f, r.P);
        A.push(this.rendu(o, sq, 1));
      }
    }
    // le pilote de la voiture du joueur ; il est éjecté quand elle explose, et reprend sa place quand elle est remise sur la route
    const p = w.p, pb = c0 && c0.pb;
    if (c0 && (c0.stats.remises || 0) !== this.remVues) { this.remVues = c0.stats.remises || 0; this.heros = null; }
    const H = this.heros || (this.heros = { perso: 7, h: HEROS.h0, seed: 0.42, conduit: true, cote: -1, parti: false, r: null });
    if (!H.parti) {
      let f;
      if (c0 && c0.playerDyn && pb) {
        f = { R: pb.R, s: pb.s, d: pb.d, y: pb.y };
        if (pb.explose && H.r) this.ejecter(H, pb.vs, pb.vd, pb.vy + 7.5);
      } else {
        const yy = (w.casse && w.casse.libre ? w.casse.y : 0) || 0;
        f = { s: p.s, d: p.d, y: yy, cy: Math.cos(p.yaw), sy: Math.sin(p.yaw) };
      }
      if (!H.parti) {
        const r = H.r || (H.r = { P: new Float64Array(N * 3), t: 0, ver: 0 });
        const sq = this.placer(H, HEROS, f, r.P);
        A.push(this.rendu(H, sq, 0));
      }
    }
  }
}
