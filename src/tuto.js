// Low Sun : le premier tour. À la toute première partie, Murphy apprend à accélérer, changer de file, freiner,
// percuter une voiture, et montre le menu. Chaque étape attend que le joueur l'ait faite ; « Skip » arrête tout.
// Fait une fois par appareil (localStorage), relançable depuis le menu.
import { TUTO } from './murphy.js';

const CLE = 'lowsun.tuto.v1';

export class Tuto {
  constructor({ isTouch, visible = true }) {
    this.isTouch = isTouch; this.on = false; this.i = -1; this.t = 0;
    try { this.fait = localStorage.getItem(CLE) === '1'; } catch { this.fait = true; }
    this.onFin = () => {}; this.onEtape = () => {};
    if (visible) this.build();
  }
  // les étapes : texte (clavier, tactile), condition de réussite, durée minimale à l'écran
  get etapes() {
    const T = this.isTouch;
    return [
      { titre: 'Speed up', txt: T ? 'Hold one finger on the screen to accelerate.' : 'Hold ↑ (or W) to accelerate.', ok: (g) => g.p.v > 25 },
      { titre: 'Change lanes', txt: T ? 'Tilt your phone, or swipe left and right, to steer.' : 'Steer with ← → (or A and D). Change lanes twice.', ok: (g) => g.voies >= 2 },
      { titre: 'Brake', txt: T ? 'Put two fingers down to brake. Keep them down when stopped to reverse.' : 'Brake with ↓ or S. Hold it when stopped to reverse. Space is the handbrake.', ok: (g) => g.freine },
      { titre: 'Crash into a car', txt: 'Crash mode is on. Drive into any car.', ok: (g) => g.choc, crash: true },
      { titre: 'Score', txt: 'Chain more cars into one crash for a bigger multiplier. Points bank when things calm down.', ok: (g) => g.encaisse || this.t > 9 },
      { titre: 'The menu', txt: T ? 'Tap ☰ at the top for Near Miss, the daily challenge, replays, photo mode and settings.' : 'Press Esc (or ☰ at the top) for Near Miss, the daily challenge, replays, photo mode and settings.', ok: (g) => g.menu || this.t > 10 },
    ];
  }
  demarrer() {
    if (!this.el) return;
    this.on = true; this.i = -1; this.g = { voies: 0, freine: false, choc: false, encaisse: false, menu: false };
    this.suivante();
  }
  suivante() {
    this.i++; this.t = 0;
    const E = this.etapes;
    if (this.i >= E.length) return this.finir();
    const e = E[this.i];
    this.vMax = 0;
    this.onEtape(e, TUTO[this.i]);
    this.el.innerHTML = `<div class="tu-h"><small>Murphy’s driving lesson · ${this.i + 1}/${E.length}</small><button>Skip</button></div><b></b><p></p><div class="tu-d">${E.map((_, k) => `<i class="${k < this.i ? 'f' : k === this.i ? 'c' : ''}"></i>`).join('')}</div>`;
    this.el.querySelector('b').textContent = e.titre;
    this.el.querySelector('p').textContent = e.txt;
    this.el.querySelector('button').onclick = () => this.finir();
    this.el.classList.remove('ok'); this.el.classList.add('on');
    document.documentElement.classList.add('lecon');      // les sous-titres montent au-dessus de la leçon
  }
  finir() {
    this.on = false;
    try { localStorage.setItem(CLE, '1'); } catch { /* rien */ }
    this.fait = true;
    if (this.el) this.el.classList.remove('on');
    document.documentElement.classList.remove('lecon');
    this.onFin();
  }
  // temps de jeu ; g : { p (voiture), input }
  frame(dt, p, input) {
    if (!this.on) return;
    this.t += dt;
    const g = this.g; g.p = p;
    const voie = p.d > 3.7 ? 1 : p.d > 0.2 ? 0 : -1;
    if (this.voie !== undefined && voie !== this.voie) g.voies++;
    this.voie = voie;
    this.vMax = Math.max(this.vMax, p.v);
    if (input.brake > 0 && this.vMax - p.v > 8) g.freine = true;
    const e = this.etapes[this.i];
    if (e && this.t > 1.5 && e.ok(g) && !this.attend) {
      this.attend = true;
      this.el.classList.add('ok');
      setTimeout(() => { this.attend = false; if (this.on) this.suivante(); }, 900);
    }
  }

  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'tuto';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(this.el);
  }
}

const STYLE = `
#tuto { position: fixed; z-index: 7; left: 50%; bottom: max(64px, calc(env(safe-area-inset-bottom) + 54px)); width: min(calc(100% - 28px), 420px); box-sizing: border-box; padding: 12px 16px 12px;
  border-radius: 14px; background: rgba(12,10,8,.74); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); color: #fff; font-family: Focal, system-ui, sans-serif;
  box-shadow: 0 0 0 1px rgba(255,255,0,.28) inset, 0 12px 34px rgba(0,0,0,.35); transform: translate(-50%, 16px); opacity: 0; pointer-events: none; transition: opacity .35s, transform .35s, box-shadow .3s; zoom: var(--hud, 1); }
#tuto.on { opacity: 1; transform: translate(-50%, 0); pointer-events: auto; }
#tuto.ok { box-shadow: 0 0 0 2px #ffff00 inset, 0 12px 34px rgba(0,0,0,.35); }
#tuto .tu-h { display: flex; justify-content: space-between; align-items: center; }
#tuto small { font-size: 10.5px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: #ffff00; }
#tuto button { border: 0; border-radius: 7px; padding: 5px 9px; background: rgba(255,255,255,.1); color: #fff; font: 600 11.5px/1 Focal, system-ui, sans-serif; letter-spacing: .06em; cursor: pointer; }
#tuto button:hover { background: rgba(255,255,255,.18); }
#tuto b { display: block; margin-top: 6px; font-size: 19px; font-weight: 600; }
#tuto p { margin: 3px 0 9px; font-size: 14px; line-height: 1.4; opacity: .88; }
#tuto .tu-d { display: flex; gap: 5px; }
#tuto .tu-d i { flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.18); }
#tuto .tu-d i.f { background: #ffff00; }
#tuto .tu-d i.c { background: rgba(255,255,0,.55); }
html.photo #tuto, html.paused #tuto { opacity: 0; pointer-events: none; }
`;
