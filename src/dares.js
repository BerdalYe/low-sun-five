// Low Sun : les défis de Murphy. En Crash et en Near Miss, quand tout est calme, Murphy lance un défi chronométré
// (« trois voitures dans le même carambolage, 25 secondes ») ; réussi, une prime tombe ; raté, il se moque.
// Pas de défi pendant le défi du jour, la soirée entre amis, la démo ou le premier tour.
import { LIGNES } from './murphy.js';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// n : objectif tiré au hasard ; prog(ctx) : où on en est ; bonus(n) : la prime
const DEFIS = {
  crash: [
    { id: 'pileup', n: [3, 4, 5], temps: 25, txt: (n) => `Wreck ${n} cars in one pile-up`, prog: (d) => d.serieAutos, bonus: (n) => 4000 * n },
    { id: 'roll', n: [1], temps: 25, txt: () => 'Make a car barrel-roll', prog: (d) => d.tonneaux, bonus: () => 6000 },
    { id: 'smash', n: [4, 6, 8], temps: 25, txt: (n) => `Smash ${n} things off the sidewalk`, prog: (d) => d.objets, bonus: (n) => 600 * n },
    { id: 'speed', n: [1], temps: 25, txt: () => 'Hit a car at over 180 km/h', prog: (d) => d.grosChoc, bonus: () => 5000 },
    { id: 'palm', n: [1, 2], temps: 25, txt: (n) => n > 1 ? `Knock down ${n} palm trees` : 'Knock down a palm tree', prog: (d) => d.palmiers, bonus: (n) => 3000 * n },
    { id: 'air', n: [1], temps: 30, txt: () => 'Get your car airborne', prog: (d) => d.sauts, bonus: () => 5000 },
  ],
  nearmiss: [
    { id: 'chain', n: [4, 6], temps: 15, txt: (n) => `${n} near misses in 15 seconds`, prog: (d) => d.froles, bonus: (n) => 700 * n },
    { id: 'razor', n: [1, 2], temps: 20, txt: (n) => n > 1 ? `${n} razor-close passes` : 'One razor-close pass', prog: (d) => d.rasants, bonus: (n) => 3000 * n },
    { id: 'oncoming', n: [2, 3], temps: 25, txt: (n) => `${n} near misses with oncoming cars`, prog: (d) => d.enFace, bonus: (n) => 1600 * n },
    { id: 'combo', n: [5, 8], temps: 30, txt: (n) => `Build a ×${n} combo`, prog: (d) => d.combo, bonus: (n) => 800 * n },
    { id: 'fast', n: [1], temps: 25, txt: () => 'A near miss above 180 km/h', prog: (d) => d.rapide, bonus: () => 4000 },
  ],
};

export class Dares {
  constructor({ score, crash, casse, sound, visible = true }) {
    this.score = score; this.crash = crash; this.casse = casse; this.sound = sound;
    this.cur = null; this.attente = 18 + Math.random() * 10; this.dernier = '';
    this.faits = 0; this.rates = 0;
    if (visible) this.build();
  }
  // compteurs pris au départ du défi, pour ne compter que ce qui arrive ensuite
  etat() {
    const c = this.crash, k = this.casse, S = this.score.serie, d = this.cur ? this.cur.ev : {};
    return {
      serieAutos: S && !S.nm ? S.autos.size : 0, tonneaux: (c.stats.tonneaux || 0) - this.cur.t0, objets: (k.stats.casses || 0) - this.cur.o0,
      palmiers: (k.stats.palmiers || 0) - this.cur.p0, combo: S && S.nm ? S.n : 0,
      grosChoc: d.grosChoc || 0, froles: d.froles || 0, rasants: d.rasants || 0, enFace: d.enFace || 0, rapide: d.rapide || 0, sauts: d.sauts || 0,
    };
  }
  // ---- événements, appelés par main.js ----
  choc(sev, joueur) { if (this.cur && joueur && sev * 3.6 >= 180) this.cur.ev.grosChoc = 1; }
  frole(pres, n, enFace, v) {
    const e = this.cur && this.cur.ev; if (!e) return;
    e.froles = (e.froles || 0) + 1; if (pres === 3) e.rasants = (e.rasants || 0) + 1; if (enFace) e.enFace = (e.enFace || 0) + 1; if (v * 3.6 >= 180) e.rapide = 1;
  }
  saut() { if (this.cur) this.cur.ev.sauts = (this.cur.ev.sauts || 0) + 1; }
  annuler() { if (this.cur) { this.cur = null; this.maj(); } this.attente = 15 + Math.random() * 10; }

  // temps réel ; ok : mode Crash ou Near Miss, en jeu, sans défi du jour ni démo
  frame(dt, mode, ok) {
    if (!ok || (mode !== 'crash' && mode !== 'nearmiss')) { if (this.cur) this.annuler(); return; }
    const c = this.crash, S = this.score.serie;
    if (!this.cur) {
      // on attend un moment calme : pas d'accident en cours, voiture qui roule
      if (c.playerDyn || c.fadePhase || (S && !S.nm && S.autos.size) || c.world.p.v < 10) return;
      this.attente -= dt;
      if (this.attente <= 0) this.lancer(mode);
      return;
    }
    const D = this.cur;
    D.t -= dt;
    const p = Math.min(D.n, D.def.prog(this.etat()));
    if (p !== D.p) { D.p = p; this.maj(); }
    if (p >= D.n) return this.finir(true);
    if (D.t <= 0) return this.finir(false);
    this.majTemps();
  }
  lancer(mode) {
    const L = DEFIS[mode].filter(d => d.id !== this.dernier), def = pick(L), n = pick(def.n), c = this.crash, k = this.casse;
    this.dernier = def.id;
    this.cur = { def, mode, n, t: def.temps, temps: def.temps, p: 0, txt: def.txt(n), bonus: def.bonus(n), ev: {}, t0: c.stats.tonneaux || 0, o0: k.stats.casses || 0, p0: k.stats.palmiers || 0 };
    this.sound.dire(`${pick(LIGNES.defi_intro).t} ${this.cur.txt}.${/seconds/.test(this.cur.txt) ? '' : ` ${def.temps} seconds.`}`, true);
    this.maj(true);
  }
  finir(ok) {
    const D = this.cur; this.cur = null;
    if (ok) { this.faits++; this.score.prime(D.bonus, 'Dare complete'); this.sound.dire(pick(LIGNES.defi_ok)); }
    else { this.rates++; this.sound.dire(pick(LIGNES.defi_rate)); }
    this.attente = 30 + Math.random() * 25;
    this.flash(ok, D);
  }

  // ---- affichage : un bandeau sous la pastille du mode ----
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'dare'; document.body.appendChild(this.el);
  }
  maj(neuf) {
    const el = this.el; if (!el) return;
    const D = this.cur;
    if (!D) { el.classList.remove('on'); return; }
    el.className = 'on' + (neuf ? ' neuf' : '');
    el.innerHTML = `<small>Murphy’s dare</small><b></b><div class="dr-p"><i></i></div><span></span>`;
    el.querySelector('b').textContent = D.txt;
    el.querySelector('span').textContent = (D.n > 1 ? `${D.p}/${D.n} · ` : '') + `+${fmt(D.bonus)}`;
    this.majTemps();
  }
  majTemps() { const D = this.cur, i = this.el && this.el.querySelector('i'); if (D && i) i.style.width = `${Math.max(0, D.t / D.temps) * 100}%`; }
  flash(ok, D) {
    const el = this.el; if (!el) return;
    el.className = 'on ' + (ok ? 'ok' : 'rate');
    el.innerHTML = `<small>Murphy’s dare</small><b>${ok ? 'Complete!' : 'Failed'}</b><span>${ok ? '+' + fmt(D.bonus) : 'Next time, maybe'}</span>`;
    clearTimeout(this.tFlash); this.tFlash = setTimeout(() => { if (!this.cur) el.classList.remove('on'); }, 2600);
  }
}

const STYLE = `
#dare { position: fixed; z-index: 3; top: calc(max(12px, env(safe-area-inset-top)) + 40px); left: max(12px, env(safe-area-inset-left)); width: min(62vw, 270px); padding: 9px 12px 10px;
  border-radius: 12px; background: rgba(0,0,0,.45); color: #fff; font-family: Focal, system-ui, sans-serif; pointer-events: none; zoom: var(--hud, 1);
  opacity: 0; transform: translateX(-12px); transition: opacity .3s, transform .3s; box-shadow: 0 0 0 1px rgba(255,255,0,.25) inset; }
#dare.on { opacity: 1; transform: none; }
#dare.neuf { animation: darepop .6s ease-out; }
@keyframes darepop { 0% { transform: scale(.9); } 40% { transform: scale(1.04); } 100% { transform: none; } }
#dare small { display: block; font-size: 10px; font-weight: 600; letter-spacing: .2em; text-transform: uppercase; color: #ffff00; }
#dare b { display: block; margin-top: 3px; font-size: 15px; font-weight: 600; line-height: 1.25; }
#dare span { display: block; margin-top: 5px; font-size: 12px; font-weight: 600; opacity: .85; font-variant-numeric: tabular-nums; }
#dare .dr-p { height: 3px; margin-top: 7px; border-radius: 2px; background: rgba(255,255,255,.18); overflow: hidden; }
#dare .dr-p i { display: block; height: 100%; background: #ffff00; transition: width .2s linear; }
#dare.ok { box-shadow: 0 0 0 2px #ffff00 inset; }
#dare.rate b { opacity: .8; }
html.contrast #dare { background: rgba(0,0,0,.8); }
html.photo #dare { visibility: hidden; }
html.framed #dare { top: calc(max(12px, env(safe-area-inset-top)) + 110px); }
`;
