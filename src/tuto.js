// Low Sun: the first round. On the very first game, Murphy teaches accelerating, changing lanes, braking,
// hitting a car, and shows the menu. Each step waits until the player has done it; "Skip" stops everything.
// Done once per device (localStorage), can be restarted from the menu.
import { TUTO } from './murphy.js';

const CLE = 'lowsun.tuto.v1';

export class Tutorial {
  constructor({ isTouch, visible = true }) {
    this.isTouch = isTouch; this.on = false; this.i = -1; this.t = 0;
    try { this.doneFlag = localStorage.getItem(CLE) === '1'; } catch { this.doneFlag = true; }
    this.onFinish = () => {}; this.onStep = () => {};
    if (visible) this.build();
  }
  // the steps: text (keyboard, touch), success condition, minimum time on screen
  get steps() {
    const T = this.isTouch;
    return [
      { title: 'Speed up', txt: T ? 'Hold one finger on the screen to accelerate.' : 'Hold ↑ (or W) to accelerate.', ok: (g) => g.p.v > 25 },
      { title: 'Change lanes', txt: T ? 'Tilt your phone, or swipe left and right, to steer.' : 'Steer with ← → (or A and D). Change lanes twice.', ok: (g) => g.lanes >= 2 },
      { title: 'Brake', txt: T ? 'Put two fingers down to brake. Keep them down when stopped to reverse.' : 'Brake with ↓ or S. Hold it when stopped to reverse. Space is the handbrake.', ok: (g) => g.freine },
      { title: 'Crash into a car', txt: 'Crash mode is on. Drive into any car.', ok: (g) => g.choc, crash: true },
      { title: 'Score', txt: 'Chain more cars into one crash for a bigger multiplier. Points bank when things calm down.', ok: (g) => g.absorbed || this.t > 9 },
      { title: 'The menu', txt: T ? 'Tap ☰ at the top for Near Miss, the daily challenge, replays, photo mode and settings.' : 'Press Esc (or ☰ at the top) for Near Miss, the daily challenge, replays, photo mode and settings.', ok: (g) => g.menu || this.t > 10 },
    ];
  }
  startIt() {
    if (!this.el) return;
    this.on = true; this.i = -1; this.g = { lanes: 0, freine: false, choc: false, absorbed: false, menu: false };
    this.nextOne();
  }
  nextOne() {
    this.i++; this.t = 0;
    const E = this.steps;
    if (this.i >= E.length) return this.finish();
    const e = E[this.i];
    this.vMax = 0;
    this.onStep(e, TUTO[this.i]);
    this.el.innerHTML = `<div class="tu-h"><small>Murphy’s driving lesson · ${this.i + 1}/${E.length}</small><button>Skip</button></div><b></b><p></p><div class="tu-d">${E.map((_, k) => `<i class="${k < this.i ? 'f' : k === this.i ? 'c' : ''}"></i>`).join('')}</div>`;
    this.el.querySelector('b').textContent = e.title;
    this.el.querySelector('p').textContent = e.txt;
    this.el.querySelector('button').onclick = () => this.finish();
    this.el.classList.remove('ok'); this.el.classList.add('on');
    document.documentElement.classList.add('lecon');      // the subtitles move up above the lesson
  }
  finish() {
    this.on = false;
    try { localStorage.setItem(CLE, '1'); } catch { /* nothing */ }
    this.doneFlag = true;
    if (this.el) this.el.classList.remove('on');
    document.documentElement.classList.remove('lecon');
    this.onFinish();
  }
  // game time; g: { p (car), input }
  frame(dt, p, input) {
    if (!this.on) return;
    this.t += dt;
    const g = this.g; g.p = p;
    const laneOf = p.d > 3.7 ? 1 : p.d > 0.2 ? 0 : -1;
    if (this.laneOf !== undefined && laneOf !== this.laneOf) g.lanes++;
    this.laneOf = laneOf;
    this.vMax = Math.max(this.vMax, p.v);
    if (input.brake > 0 && this.vMax - p.v > 8) g.freine = true;
    const e = this.steps[this.i];
    if (e && this.t > 1.5 && e.ok(g) && !this.waits) {
      this.waits = true;
      this.el.classList.add('ok');
      setTimeout(() => { this.waits = false; if (this.on) this.nextOne(); }, 900);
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
