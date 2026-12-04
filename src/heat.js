// Low Sun : la police (mode Crash). Les dégâts font monter la chaleur (une à cinq étoiles) ; des voitures de police
// entrent dans la circulation, rattrapent le joueur et cherchent à lui couper la route. Les semer rapporte une prime
// qui grandit avec les étoiles ; s'arrêter collé à une voiture de police, c'est l'arrestation (on perd la chaleur, pas les points).
// Pas de police pendant le défi du jour, la soirée entre amis, la démo ou le premier tour.
import { LIGNES } from './murphy.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const fmt = (n) => Math.round(n).toLocaleString('en-US');
export const PAINT_POLICE = [0.012, 0.014, 0.022], PAINT_POLICE2 = [0.86, 0.86, 0.84];

export class Heat {
  constructor({ world, crash, score, sound, visible = true }) {
    this.world = world; this.crash = crash; this.score = score; this.sound = sound;
    this.heat = 0; this.etoiles = 0; this.loin = 0; this.colle = 0; this.tSpawn = 0; this.flash = 0;
    if (visible) this.build();
  }
  get flics() { return this.world.traffic.filter(c => c.police); }

  // un accident encaissé (série du score) : la chaleur monte avec les dégâts
  serie(S) {
    if (!this.actif || !S || S.nm) return;
    this.monter(S.autos.size * 0.38 + (S.objets || 0) * 0.07 + S.tours * 0.5);
  }
  // le joueur a percuté une voiture de police : elle compte double, et une fois détruite, prime et chaleur
  choc(A, B) {
    if (!this.actif) return;
    for (const X of [A, B]) {
      const r = X && X.ref;
      if (r && r.police && !r.flicCasse) { r.flicCasse = true; this.score.prime(3000, 'Cop car wrecked'); this.sound.dire(pick(LIGNES.police_casse)); this.monter(0.8); }
    }
  }
  monter(k) {
    const avant = this.etoiles;
    this.heat = clamp(this.heat + k, 0, 5.99);
    this.etoiles = Math.floor(this.heat);
    if (this.etoiles > avant) { this.sound.dire(pick(avant === 0 ? LIGNES.police_arrive : LIGNES.police_etoile)); this.loin = 0; this.maj(true); }
  }
  remettre(fini) {
    this.heat = 0; this.etoiles = 0; this.loin = 0; this.colle = 0;
    // les voitures de police repartent (on les retire quand elles sont loin, ou tout de suite si on quitte le mode)
    for (const c of this.world.traffic) if (c.police) { c.police = false; c.exPolice = true; if (fini) c.s = -1e9; }
    this.maj();
  }

  // temps de jeu ; actif : mode Crash, en jeu, sans défi ni démo
  frame(dt, actif) {
    if (this.actif && !actif) this.remettre(true);
    this.actif = actif;
    this.flash += dt;
    this.sirene(dt);
    if (!actif || !this.etoiles) return;
    const w = this.world, p = w.p, T = w.traffic, flics = T.filter(c => c.police && !c.body);
    // renforts : autant de voitures que d'étoiles (quatre au plus), elles arrivent par derrière
    this.tSpawn -= dt;
    if (flics.length < Math.min(4, this.etoiles) && this.tSpawn <= 0 && !this.crash.playerDyn) {
      this.tSpawn = 4;
      const sv = w.sensVue || 1, d = pick([1.95, 5.45, -1.95]), s = p.s - sv * (110 + Math.random() * 40);      // DEUX SENS : derrière nous, dans notre sens
      T.push({ s, d, lane: d > 3.7 ? 1 : d > 0 ? 0 : -1, v: p.v + 10, cur: Math.max(15, p.v), dir: sv, paint: 0, shape: 0, wheel: 0, police: true });
    }
    // conduite : rattraper le joueur, se mettre dans sa file, lui couper la route devant
    let proche = 1e9;
    const sv = w.sensVue || 1;
    for (const c of flics) {
      c.dir = sv;      // DEUX SENS : la police roule dans notre sens
      const ds = (c.s - p.s) * sv;
      proche = Math.min(proche, Math.hypot(ds, c.d - p.d));
      const cible = clamp(p.d, -5.6, 5.6);
      c.d += clamp(cible - c.d, -3.2 * dt, 3.2 * dt);
      c.lane = c.d > 3.7 ? 1 : c.d > 0 ? 0 : -1;
      c.v = clamp(ds < -6 ? p.v + 12 : ds < 12 ? p.v + 2 : p.v - 5, 8, 68);
      if (ds < -400 || ds > 500) c.s = -1e9;      // trop loin : retirée au prochain ménage de la circulation
    }
    // semés : personne à moins de 160 m pendant 10 s
    if (proche > 160 || !flics.length) this.loin += dt; else this.loin = 0;
    if (this.loin > 10) {
      const prime = 2500 * this.etoiles * this.etoiles;
      this.score.prime(prime, `Escaped ${'★'.repeat(this.etoiles)}`);
      this.sound.dire(pick(LIGNES.police_echappe));
      this.remettre(false);
      return;
    }
    // arrêté : immobile, une voiture de police collée à soi pendant 2,5 s
    const colle = flics.some(c => Math.abs(c.s - p.s) < 8 && Math.abs(c.d - p.d) < 3.5);
    if (colle && Math.abs(p.v) < 2.5 && !this.crash.playerDyn) this.colle += dt; else this.colle = Math.max(0, this.colle - dt);
    if (this.colle > 2.5) { this.score.dire('Busted', `${'★'.repeat(this.etoiles)} lost`); this.sound.dire(pick(LIGNES.police_arrete), true); this.remettre(false); }
    this.majLoin();
  }

  // gyrophares : deux boîtes lumineuses sur le toit, rouge et bleu en alternance (ajoutées aux boîtes des voitures, voir main.js)
  feux() { const on = Math.floor(this.flash * 6) % 2; return on ? [[1.0, 0.06, 0.04], [0.05, 0.12, 0.35]] : [[0.35, 0.03, 0.02], [0.08, 0.25, 1.0]]; }

  // sirène à deux tons, discrète, plus forte quand une voiture de police est proche (synthèse : pas de fichier de sirène)
  sirene(dt) {
    const S = this.sound, ctx = S.ctx;
    if (!ctx || !S.monde) return;
    if (!this.osc) {
      this.osc = ctx.createOscillator(); this.osc.type = 'triangle'; this.osc.frequency.value = 700;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
      this.gSir = ctx.createGain(); this.gSir.gain.value = 0;
      this.osc.connect(lp); lp.connect(this.gSir); this.gSir.connect(S.monde); this.osc.start();
    }
    const p = this.world.p, t = ctx.currentTime;
    let d = 1e9;
    if (this.actif && this.etoiles) for (const c of this.world.traffic) if (c.police && !c.body) d = Math.min(d, Math.hypot(c.s - p.s, c.d - p.d));
    const g = d < 400 ? 0.10 * clamp(1 - d / 400, 0, 1) ** 1.5 : 0;
    this.gSir.gain.setTargetAtTime(g, t, 0.2);
    this.osc.frequency.setTargetAtTime(Math.floor(this.flash * 1.6) % 2 ? 960 : 720, t, 0.03);
  }

  // ---- étoiles en haut à droite, sous les boutons ----
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'heat'; document.body.appendChild(this.el);
  }
  maj(neuf) {
    const el = this.el; if (!el) return;
    if (!this.etoiles) { el.classList.remove('on'); return; }
    el.innerHTML = `<small>Wanted</small><b>${'★'.repeat(this.etoiles)}<i>${'★'.repeat(5 - this.etoiles)}</i></b><span>Lose them for +${fmt(2500 * this.etoiles * this.etoiles)}</span>`;
    el.className = 'on' + (neuf ? ' neuf' : '');
  }
  majLoin() {
    const sp = this.el && this.el.querySelector('span'); if (!sp) return;
    const txt = this.loin > 0.5 ? `Losing them… ${Math.ceil(10 - this.loin)}` : `Lose them for +${fmt(2500 * this.etoiles * this.etoiles)}`;
    if (sp.textContent !== txt) sp.textContent = txt;
  }
}

const STYLE = `
#heat { position: fixed; z-index: 3; top: calc(max(10px, env(safe-area-inset-top)) + 50px); right: max(12px, env(safe-area-inset-right)); padding: 7px 12px 8px; border-radius: 12px;
  background: rgba(0,0,0,.42); color: #fff; text-align: right; font-family: Focal, system-ui, sans-serif; pointer-events: none; zoom: var(--hud, 1);
  opacity: 0; transform: translateX(12px); transition: opacity .3s, transform .3s; }
#heat.on { opacity: 1; transform: none; }
#heat.neuf { animation: heatpop .7s ease-out; }
@keyframes heatpop { 0%, 40% { box-shadow: 0 0 0 2px #ff2a1a inset; } 20%, 60% { box-shadow: 0 0 0 2px #2a6bff inset; } 100% { box-shadow: none; } }
#heat small { display: block; font-size: 10px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase; opacity: .7; }
#heat b { display: block; font-size: 20px; letter-spacing: .06em; color: #ffff00; line-height: 1.1; }
#heat b i { font-style: normal; color: rgba(255,255,255,.22); }
#heat span { display: block; margin-top: 2px; font-size: 11.5px; font-weight: 600; opacity: .85; font-variant-numeric: tabular-nums; }
html.contrast #heat { background: rgba(0,0,0,.8); }
html.photo #heat { visibility: hidden; }
html.framed #heat { top: calc(max(10px, env(safe-area-inset-top)) + 120px); }
`;
