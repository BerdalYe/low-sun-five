// Low Sun: the first round. On the very first game, Murphy teaches accelerating, changing lanes, braking,
// hitting a car, and shows the menu. Each step waits until the player has done it; "Skip" stops everything.
// Done once per device (localStorage), can be restarted from the menu.
import { TUTO } from './murphy.js';

const CLE = 'lowsun.tuto.v1';

export class Tutorial {
  // controls(): how the player drives right now: 'keys', 'tilt', 'swipe' or 'buttons' (the text of each step follows it)
  constructor({ isTouch, visible = true, controls }) {
    this.isTouch = isTouch; this.on = false; this.i = -1; this.t = 0;
    this.controls = controls || (() => (isTouch ? 'tilt' : 'keys'));
    // phone in landscape: the lesson is a one-line strip (see STYLE), its progress label is the short one
    this.strip = matchMedia('(orientation: landscape) and (max-height: 520px)');
    try { this.doneFlag = localStorage.getItem(CLE) === '1'; } catch { this.doneFlag = true; }
    this.onFinish = () => {}; this.onStep = () => {};
    if (visible) this.build();
  }
  // the steps: title, text, a small key or gesture badge, success condition, progress (0 to 1) and its label.
  // (Six steps, in this order: Murphy's voice lines in murphy.js follow them.)
  get steps() {
    const C = this.controls(), K = C === 'keys', B = C === 'buttons', L = document.documentElement.classList.contains('pad-left');      // L: left-handed buttons
    const kmh = (v) => Math.round(v * 3.6);
    return [
      { title: 'Speed up', badge: K ? 'W' : B ? 'GAS' : 'HOLD',
        txt: K ? 'Hold the Up arrow (or W) to accelerate.' : B ? (L ? 'Hold GAS, bottom left.' : 'Hold GAS, bottom right.') : 'Hold one finger anywhere on the screen.',
        ok: (g) => g.p.v > 25, prog: (g) => g.p.v / 25, label: (g) => `${kmh(g.p.v)} / 90 km/h`, short: (g) => `${kmh(g.p.v)} / 90` },
      { title: 'Change lanes', badge: K ? 'A D' : B ? 'PAD' : C === 'tilt' ? 'TILT' : 'SWIPE',
        txt: K ? 'Steer with the Left and Right arrows (or A and D).' : B ? (L ? 'Steering pad, bottom right.' : 'Steering pad, bottom left.') : C === 'tilt' ? 'Tilt your phone like a steering wheel.' : 'Slide your finger left and right.',
        ok: (g) => g.lanes >= 2, prog: (g) => g.lanes / 2, label: (g) => `${Math.min(2, g.lanes)} / 2 lane changes`, short: (g) => `${Math.min(2, g.lanes)} / 2` },
      { title: 'Brake', badge: K ? 'S' : B ? 'BRAKE' : '2 FINGERS',
        txt: K ? 'Hold the Down arrow (or S) to brake hard. Space is the handbrake.' : B ? 'Hold BRAKE. HB is the handbrake.' : 'Put a second finger down to brake hard.',
        ok: (g) => g.freine, prog: (g) => g.brakeK, label: () => 'Brake hard', short: () => 'Brake' },
      { title: 'Crash into a car', badge: 'HIT', txt: 'Crash mode is on. Drive into any car.', crash: true,
        ok: (g) => g.choc, prog: (g) => (g.choc ? 1 : 0), label: () => 'Hit any car', short: () => 'Hit a car' },
      { title: 'Score', badge: '×2', txt: 'Chain cars in one crash for a bigger multiplier.',
        ok: (g) => g.absorbed || this.t > 9, prog: (g) => (g.absorbed ? 1 : this.t / 9), label: (g) => (g.absorbed ? 'Banked' : 'Watch the points'), short: (g) => (g.absorbed ? 'Banked' : 'Points') },
      { title: 'The menu', badge: K ? 'ESC' : 'MENU',
        txt: K ? 'Press Esc for modes, the daily challenge, replays and settings.' : 'The menu button has modes, replays and settings.',
        ok: (g) => g.menu || this.t > 10, prog: (g) => (g.menu ? 1 : this.t / 10), label: () => 'Open it, or wait', short: () => 'Menu' },
    ];
  }
  startIt() {
    if (!this.el) return;
    clearTimeout(this.endT);
    this.on = true; this.i = -1; this.g = { lanes: 0, freine: false, brakeK: 0, choc: false, absorbed: false, menu: false };
    this.laneOf = undefined; this.dPrev = undefined;
    this.nextOne();
  }
  nextOne() {
    this.i++; this.t = 0;
    const E = this.steps;
    if (this.i >= E.length) return this.complete();
    const e = this.cur = E[this.i];
    this.vMax = 0;
    // each step counts from its own start (a crash while learning to steer doesn't tick off "Crash into a car" in advance)
    this.g = { lanes: 0, freine: false, brakeK: 0, choc: false, absorbed: false, menu: false };
    this.onStep(e, TUTO[this.i]);
    this.el.innerHTML = `<div class="tu-h"><small>Driving lesson · ${this.i + 1}/${E.length}</small><button type="button">Skip</button></div>`
      + `<div class="tu-m"><span class="tu-k"></span><div><b></b><p></p></div></div>`
      + `<div class="tu-p"><i></i><span></span></div>`
      + `<div class="tu-d">${E.map((_, k) => `<i class="${k < this.i ? 'f' : k === this.i ? 'c' : ''}"></i>`).join('')}</div>`;
    this.el.querySelector('.tu-k').textContent = e.badge;
    this.el.querySelector('b').textContent = e.title;
    this.el.querySelector('p').textContent = e.txt;
    this.bar = this.el.querySelector('.tu-p i'); this.lbl = this.el.querySelector('.tu-p span'); this.shown = -1;
    this.el.querySelector('button').onclick = () => this.finish();
    this.el.classList.remove('ok', 'end'); this.el.classList.add('on');
    document.documentElement.classList.add('lecon');      // the hint hides; on a computer the subtitles move up above the lesson
  }
  // all six steps done: a short "you're ready" card, then it fades by itself (a tap closes it sooner)
  complete() {
    this.on = false;
    this.save();
    this.el.innerHTML = `<div class="tu-h"><small>Driving lesson · done</small><button type="button">Close</button></div>`
      + `<div class="tu-m"><span class="tu-k">GO</span><div><b>You’re ready</b><p></p></div></div>`;
    this.el.querySelector('p').textContent = this.controls() === 'keys'
      ? 'Crash for points, or try Near Miss and the daily challenge from the menu (Esc). The lesson is in the menu if you need it again.'
      : 'Crash for points, or try Near Miss and the daily challenge from the menu button at the top. The lesson is in the menu if you need it again.';
    this.el.classList.add('on', 'ok', 'end');
    const close = () => { clearTimeout(this.endT); this.finish(); };
    this.el.querySelector('button').onclick = close;
    this.endT = setTimeout(close, 6500);
  }
  save() {
    try { localStorage.setItem(CLE, '1'); } catch { /* nothing */ }
    this.doneFlag = true;
  }
  finish() {
    this.on = false;
    this.save();
    if (this.el) this.el.classList.remove('on');
    document.documentElement.classList.remove('lecon');
    this.onFinish();
  }
  // game time; g: { p (car), input }
  frame(dt, p, input) {
    if (!this.on) return;
    this.t += dt;
    const g = this.g; g.p = p;
    // a lane change counts once the car has stayed a moment in the new lane (riding the line doesn't count twice)
    const laneOf = p.d > 3.7 ? 1 : p.d > 0.2 ? 0 : -1;
    const jump = this.dPrev !== undefined && Math.abs(p.d - this.dPrev) > 1.2;      // the car put back on the road: not a lane change
    this.dPrev = p.d;
    if (this.laneOf === undefined || jump) { this.laneOf = laneOf; this.laneT = 0; }
    else if (laneOf !== this.laneOf) { this.laneT = (this.laneT || 0) + dt; if (this.laneT > 0.35) { g.lanes++; this.laneOf = laneOf; this.laneT = 0; } }
    else this.laneT = 0;
    this.vMax = Math.max(this.vMax, p.v);
    if (input.brake > 0) g.brakeK = Math.max(g.brakeK, Math.min(1, (this.vMax - p.v) / 8));
    if (input.brake > 0 && this.vMax - p.v > 8) g.freine = true;
    const e = this.cur;
    if (!e) return;
    // live progress of the step (the bar fills, the label counts)
    if (!this.waits) {
      const k = Math.max(0, Math.min(1, e.prog(g) || 0)), lb = (this.isTouch && this.strip.matches ? e.short : e.label)(g);
      if (Math.abs(k - this.shown) > 0.004 || lb !== this.lblTxt) { this.shown = k; this.lblTxt = lb; this.bar.style.width = `${(k * 100).toFixed(1)}%`; this.lbl.textContent = lb; }
    }
    if (this.t > 1.5 && e.ok(g) && !this.waits) {
      this.waits = true;
      this.bar.style.width = '100%'; this.lbl.textContent = 'Nice';
      this.el.classList.add('ok');
      setTimeout(() => { this.waits = false; if (this.on) this.nextOne(); }, 1100);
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
#tuto { position: fixed; z-index: 7; left: 50%; bottom: max(64px, calc(env(safe-area-inset-bottom) + 54px)); width: min(calc(100% - 28px), 430px); box-sizing: border-box; padding: 12px 14px 12px;
  border-radius: 14px; background: rgba(12,10,8,.76); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); color: #fff; font-family: Focal, system-ui, sans-serif;
  box-shadow: 0 0 0 1px rgba(255,255,0,.28) inset, 0 12px 34px rgba(0,0,0,.35); transform: translate(-50%, 16px); opacity: 0; pointer-events: none; transition: opacity .35s, transform .35s, box-shadow .3s, translate .25s; zoom: var(--hud, 1); }
#tuto.on { opacity: 1; transform: translate(-50%, 0); pointer-events: auto; }
#tuto.ok { box-shadow: 0 0 0 2px #ffff00 inset, 0 12px 34px rgba(0,0,0,.35); }
#tuto .tu-h { display: flex; justify-content: space-between; align-items: center; }
#tuto small { font-size: 10.5px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; color: #ffff00; }
#tuto button { border: 0; border-radius: 7px; padding: 6px 10px; background: rgba(255,255,255,.1); color: #fff; font: 600 11.5px/1 Focal, system-ui, sans-serif; letter-spacing: .06em; cursor: pointer; }
#tuto button:hover { background: rgba(255,255,255,.18); }
#tuto .tu-m { display: flex; align-items: center; gap: 12px; margin-top: 8px; }
#tuto .tu-k { flex: none; min-width: 44px; height: 44px; padding: 0 8px; box-sizing: border-box; border-radius: 10px; display: grid; place-items: center;
  background: rgba(255,255,0,.12); box-shadow: 0 0 0 1px rgba(255,255,0,.45) inset; color: #ffff00; font: 700 12px/1 Focal, system-ui, sans-serif; letter-spacing: .1em; white-space: nowrap; }
#tuto.ok .tu-k { background: #ffff00; color: #14110c; }
#tuto b { display: block; font-size: 18px; font-weight: 600; line-height: 1.2; }
#tuto p { margin: 2px 0 0; font-size: 13.5px; line-height: 1.35; opacity: .88; }
#tuto .tu-p { position: relative; display: flex; align-items: center; height: 18px; margin: 10px 0 8px; border-radius: 9px; background: rgba(255,255,255,.08); overflow: hidden; }
#tuto .tu-p i { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: rgba(255,255,0,.30); transition: width .18s linear; }
#tuto.ok .tu-p i { background: rgba(255,255,0,.55); }
#tuto .tu-p span { position: relative; padding: 0 9px; font-size: 11px; font-weight: 600; letter-spacing: .06em; font-variant-numeric: tabular-nums; opacity: .9; }
#tuto .tu-d { display: flex; gap: 5px; }
#tuto .tu-d i { flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.18); }
#tuto .tu-d i.f { background: #ffff00; }
#tuto .tu-d i.c { background: rgba(255,255,0,.55); }
#tuto.end .tu-m { margin-bottom: 2px; }
/* phones and tablets: the lesson sits at the top, under the score, away from the thumbs, the pedals and the speedometer (hudplace.js
   moves it lower when something grows there); a little more compact */
html.touch-ui #tuto { bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 92px); transform: translate(-50%, -16px); padding: 10px 12px; }
html.touch-ui #tuto.on { transform: translate(-50%, 0); }
html.touch-ui #tuto .tu-m { margin-top: 6px; gap: 10px; }
html.touch-ui #tuto .tu-k { min-width: 38px; height: 38px; font-size: 11px; }
html.touch-ui #tuto b { font-size: 16.5px; }
html.touch-ui #tuto p { font-size: 13px; }
html.touch-ui #tuto .tu-p { margin: 8px 0 7px; }
/* phone in landscape: little height. The lesson becomes a slim strip under the top bar, one line: title and instruction,
   then the progress, then Skip (no badge, no step dots: "2/6" is in the progress); the road stays visible. No subtitles
   during the lesson (the strip says what to do, the voice still plays). */
@media (orientation: landscape) and (max-height: 520px) {
  html.touch-ui #tuto { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; column-gap: 10px;
    width: min(calc(100% - 28px), 600px); top: calc(max(10px, env(safe-area-inset-top)) + 84px); padding: 6px 6px 6px 12px; border-radius: 12px; }
  html.touch-ui #tuto .tu-h { display: contents; }
  html.touch-ui #tuto small { display: none; }
  html.touch-ui #tuto button { grid-column: 3; grid-row: 1; }
  html.touch-ui #tuto .tu-m { grid-column: 1; grid-row: 1; margin: 0; min-width: 0; }
  html.touch-ui #tuto .tu-m > div { min-width: 0; display: flex; align-items: baseline; gap: 8px; }
  html.touch-ui #tuto .tu-k, html.touch-ui #tuto .tu-d { display: none; }
  html.touch-ui #tuto b { flex: none; font-size: 14px; }
  html.touch-ui #tuto p { margin: 0; font-size: 12.5px; line-height: 1.25; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }      /* a long instruction wraps onto a second line rather than being cut */
  html.touch-ui #tuto .tu-p { grid-column: 2; grid-row: 1; width: 82px; height: 22px; margin: 0; border-radius: 11px; }
  /* with the Buttons controls the speedometer is at the top right: the strip starts at the left and stops before it */
  html.pad-buttons #tuto { left: max(14px, env(safe-area-inset-left)); width: min(calc(100% - 28px - 96px), 600px); transform: translateY(-16px); }
  html.pad-buttons #tuto.on { transform: none; }
  html.touch-ui #tuto .tu-p span { white-space: nowrap; }
  html.touch-ui #tuto.end { grid-template-columns: minmax(0, 1fr) auto; }
  html.touch-ui #tuto.end button { grid-column: 2; }
  html.touch-ui.lecon #sub { opacity: 0 !important; }
}
html.photo #tuto, html.paused #tuto { opacity: 0; pointer-events: none; }
/* during the lesson, fewer things on screen: no controls hint (the lesson says it), no "now playing" caption */
html.lecon #hint, html.lecon #radio { opacity: 0 !important; transition: none !important; }
/* on a phone or tablet, the fullscreen and look-behind buttons (left edge, mid-height) step aside during the lesson: the card can stay at the top */
html.touch-ui.lecon #fsbtn, html.touch-ui.lecon #lookbtn { visibility: hidden; }
`;
