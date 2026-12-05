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
    this.monter(S.autos.size * 0.24 + (S.objets || 0) * 0.04 + S.tours * 0.3);      // (plus doux qu'avant : 0,38 / 0,07 / 0,5)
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
    const sv = w.sensVue || 1, vS = Math.abs(p.v * Math.cos(p.yaw - (p.derive2 || 0)));      // vitesse du joueur le long du boulevard
    // renforts : une voiture par étoile, trois au plus, une toutes les six secondes ; elles arrivent par derrière, dans notre sens
    this.tSpawn -= dt;
    if (flics.length < Math.min(3, this.etoiles) && this.tSpawn <= 0 && !this.crash.playerDyn) {
      this.tSpawn = 6;
      const d = pick([1.95, 5.45, -1.95]), s = p.s - sv * (105 + Math.random() * 30);
      T.push({ s, d, lane: d > 3.7 ? 1 : d > 0 ? 0 : -1, v: vS + 6, cur: Math.max(15, vS), dir: sv, paint: 0, shape: 0, wheel: 0, police: true, tDemi: 0 });
    }
    // conduite : la police roule comme une voiture (pas de téléportation), plafonne à 200 km/h — on peut la semer en roulant plus vite —,
    // double par une autre file, ne vient pas emboutir le joueur par derrière, se met devant lui pour le ralentir sans piler
    let proche = 1e9;
    const VMAX = 56;
    for (const c of flics) {
      // le joueur a fait demi-tour : la voiture s'arrête, fait demi-tour à son tour (seulement loin de la caméra), puis repart
      if (c.dir !== sv) {
        c.v = 0; c.tDemi = (c.tDemi || 0) + dt;
        if (c.cur < 1.5 && c.tDemi > 1.2 && Math.abs(c.s - p.s) > 45) { c.dir = sv; c.cur = 4; c.tDemi = 0; c.d = sv > 0 ? 1.95 : -1.95; c._dPrev = undefined; c._vdL = 0; c.vdP = 0; }
        else if (c.tDemi > 6) c.s = -1e9;      // coincée trop longtemps : retirée, une autre viendra
        continue;
      }
      const ds = (c.s - p.s) * sv, dd = c.d - p.d;
      if (Math.hypot(ds, dd) < proche) this.devant = ds > 0;
      proche = Math.min(proche, Math.hypot(ds, dd));
      // changer de file : vers celle du joueur, mais pas à travers une autre voiture
      const libre = (dCible) => !T.some(o => o !== c && !o.body && Math.abs((o.s - c.s) * sv) < 9 && (o.d - c.d) * (dCible - c.d) > 0 && Math.abs(o.d - c.d) < Math.abs(dCible - c.d) + 1.9);
      let cible = clamp(p.d, -5.6, 5.6);
      // juste derrière le joueur, dans sa file : on reste derrière (pas de choc par l'arrière), ou on se décale pour doubler
      const derriere = ds < 0 && ds > -14 && Math.abs(dd) < 2.4;
      if (derriere && ds > -9) cible = p.d + (p.d > 2 ? -3.5 : 3.5);
      // changement de file en douceur : une vitesse latérale qui s'établit et retombe (la voiture braque, puis se redresse), bornée à 2,6 m/s
      const vdC = libre(cible) ? clamp((cible - c.d) * 1.3, -2.6, 2.6) : 0;
      c.vdP = (c.vdP || 0) + clamp(vdC - (c.vdP || 0), -4 * dt, 4 * dt);
      c.d += c.vdP * dt;
      c.lane = c.d > 3.7 ? 1 : c.d > 0 ? 0 : -1;
      // vitesse voulue : rattraper (au plus 25 km/h de plus que le joueur), suivre à côté, se placer devant et rouler un peu moins vite
      let vv = ds < -25 ? vS + 7 : ds < -6 ? vS + 3 : ds < 18 ? vS - 1.5 : vS - 4;
      if (derriere) vv = Math.min(vv, vS - 0.5);
      c.v = clamp(vv, 6, VMAX);
      if (ds < -450 || ds > 500) c.s = -1e9;      // trop loin : retirée au prochain ménage de la circulation
    }
    // semés : personne à moins de 140 m pendant 8 s ; et la chaleur retombe doucement (pas sous l'étoile entière) quand la police est loin
    this.proche = flics.length ? proche : 1e9;
    if (proche > 140 || !flics.length) { this.loin += dt; this.heat = Math.max(this.etoiles, this.heat - dt * 0.04); } else this.loin = 0;
    if (this.loin > 8) {
      const prime = 2500 * this.etoiles * this.etoiles;
      this.score.prime(prime, `Escaped ${'★'.repeat(this.etoiles)}`);
      this.sound.dire(pick(LIGNES.police_echappe));
      this.remettre(false);
      return;
    }
    // arrêté : immobile, une voiture de police collée à soi pendant 3 s
    const colle = flics.some(c => c.dir === sv && Math.abs(c.s - p.s) < 9 && Math.abs(c.d - p.d) < 3.5);
    if (colle && Math.abs(p.v) < 2 && !this.crash.playerDyn && !this.crash.fadePhase) this.colle += dt; else this.colle = Math.max(0, this.colle - dt * 2);
    if (this.colle > 3) { this.score.dire('Busted', `${'★'.repeat(this.etoiles)} lost`); this.sound.dire(pick(LIGNES.police_arrete), true); this.remettre(false); }
    this.majLoin();
  }

  // gyrophares : deux boîtes lumineuses sur le toit, rouge et bleu en alternance (ajoutées aux boîtes des voitures, voir main.js)
  // POLICE rampe lumineuse : en alternance, le côté rouge puis le côté bleu, chacun en double éclat (0,8 s le cycle). Renvoie [rouge, bleu], de 0 à 1.
  feux() {
    const t = (this.flash % 0.8) / 0.8, eclat = (u) => (u < 0.10 || (u > 0.17 && u < 0.27)) ? 1 : 0;
    return t < 0.5 ? [eclat(t * 2) , 0.0] : [0.0, eclat((t - 0.5) * 2)];
  }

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
    const g = 0.12 * clamp(1 - d / 200, 0, 1) ** 2;      // (avant : audible à 400 m, alors qu'on ne voit pas la police au-delà de ~100 m derrière soi)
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
    // où est la police : on l'entend, on doit savoir où elle est (elle arrive presque toujours par derrière, hors de l'image)
    const ou = this.proche < 1e8 ? ` · police ${Math.round(this.proche / 5) * 5} m ${this.devant ? 'ahead' : 'behind'}` : ' · police on the way';
    const txt = this.loin > 0.5 ? `Losing them… ${Math.ceil(8 - this.loin)}` : `Lose them for +${fmt(2500 * this.etoiles * this.etoiles)}${ou}`;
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
html.touch-ui #heat span { max-width: 150px; margin-left: auto; }      /* plus étroit sur un téléphone : il tient à côté du compteur (hudplace.js) */
html.photo #heat { visibility: hidden; }
html.framed #heat { top: calc(max(10px, env(safe-area-inset-top)) + 120px); }
`;
