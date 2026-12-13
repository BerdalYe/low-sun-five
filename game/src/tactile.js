// Low Sun: button touch controls and fullscreen.
// - Driving pad ("Touch steering" setting = Buttons): on the left a steering bar (the finger slides, the steering follows,
//   continuously), on the right the throttle, the brake (held when stopped: reverse) and the handbrake. Each button follows its own finger.
// - Fullscreen: a button in the top bar, the F key, and the "Fullscreen on start" setting (on the first touch: the browser
//   only accepts fullscreen after a player gesture). On iPhone, Safari doesn't allow it for pages: the button isn't shown.

const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
export const fsAvailable = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
export function fullscreen(on = !fsEl()) {
  try {
    if (on && !fsEl()) { const d = document.documentElement; (d.requestFullscreen || d.webkitRequestFullscreen).call(d, { navigationUI: 'hide' })?.catch?.(() => {}); }
    else if (!on && fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
  } catch (e) { /* refused: nothing */ }
}

export class TouchPad {
  constructor({ cfg, isTouch, visible = true, buzz = () => {}, gestureCb = () => {} }) {
    this.cfg = cfg; this.isTouch = isTouch; this.buzz = buzz; this.gestureCb = gestureCb;      // gesture: the first touch starts the game and the sound, as on the screen
    this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0;
    this.active = false;
    if (!visible) return;
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.fsButton();
    if (isTouch) this.pave();
    cfg.onChange(() => this.updateAll());
    this.updateAll();
    // "fullscreen on start" setting: on the first touch (or click, or key)
    const first_ = () => { if (this.cfg.s.autoFs) fullscreen(true); removeEventListener('pointerup', first_, true); removeEventListener('keyup', first_, true); };
    addEventListener('pointerup', first_, true); addEventListener('keyup', first_, true);
    addEventListener('keydown', (e) => { if ((e.key === 'f' || e.key === 'F') && !e.repeat && e.target.tagName !== 'INPUT') fullscreen(); });
  }

  fsButton() {
    const b = this.fs = document.createElement('button');
    b.id = 'fsbtn'; b.className = 'hudbtn'; b.setAttribute('aria-label', 'Fullscreen');
    const icon = () => { b.innerHTML = fsEl()
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'; };
    icon();
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', (e) => { e.stopPropagation(); fullscreen(); });
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, icon);
    if (fsAvailable()) document.body.appendChild(b);
  }

  // The pad: steering on the left, pedals on the right
  pave() {
    const p = this.el = document.createElement('div');
    p.id = 'pave';
    p.innerHTML = `
      <div class="pv-dir" aria-label="Steer"><span class="pv-g">‹</span><i></i><span class="pv-d">›</span></div>
      <div class="pv-ped">
        <button class="pv-hb" data-b="hand" aria-label="Handbrake">HB</button>
        <button class="pv-fr" data-b="brake" aria-label="Brake"><b>BRAKE</b></button>
        <button class="pv-ga" data-b="gas" aria-label="Accelerate"><b>GAS</b></button>
      </div>`;
    document.body.appendChild(p);
    // steering: the finger placed anywhere on the bar, the steering follows its position (centre = straight ahead); you can slide from one side to the other
    const dir = p.querySelector('.pv-dir'), cursor = dir.querySelector('i');
    let finger = null;
    const read = (e) => {
      const r = dir.getBoundingClientRect(), u = ((e.clientX - r.left) / r.width) * 2 - 1;
      const k = Math.sign(u) * Math.min(1, Math.max(0, Math.abs(u) - 0.08) / 0.62);      // small dead zone in the centre, full lock before the edge
      this.steer = k;
      cursor.style.transform = `translateX(${(k * 0.5 * (r.width - 44)).toFixed(1)}px)`;
      dir.classList.toggle('g', k < -0.05); dir.classList.toggle('d', k > 0.05);
    };
    dir.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); finger = e.pointerId; try { dir.setPointerCapture(e.pointerId); } catch (_) {} read(e); this.buzz(6); this.gestureCb(); });
    dir.addEventListener('pointermove', (e) => { if (e.pointerId === finger) read(e); });
    const released = (e) => { if (e.pointerId !== finger) return; finger = null; this.steer = 0; cursor.style.transform = ''; dir.classList.remove('g', 'd'); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) dir.addEventListener(ev, released);
    // pedals: held as long as the finger stays down
    for (const b of p.querySelectorAll('[data-b]')) {
      const k = b.dataset.b;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch (_) {} this[k] = 1; b.classList.add('on'); this.buzz(k === 'hand' ? 12 : 6); this.gestureCb(); });
      const off = () => { this[k] = 0; b.classList.remove('on'); };
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  // the effective steering mode; tiltDispo: the phone sends its tilt
  mode(tiltDispo) {
    const m = this.cfg.s.touchSteer;
    if (m === 'auto') return tiltDispo ? 'tilt' : 'swipe';
    return m;
  }
  updateAll() {
    this.active = this.isTouch && this.cfg.s.touchSteer === 'buttons';
    document.documentElement.classList.toggle('pad-buttons', this.active);
    document.documentElement.classList.toggle('pad-left', this.active && !!this.cfg.s.padLeft);      // LEFT-HANDED: pedals on the left, steering pad on the right
    if (!this.active) { this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0; }
  }
  releaseAll() { this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0; if (this.el) for (const b of this.el.querySelectorAll('.on')) b.classList.remove('on'); }
}

const STYLE = `
/* on the left, above the "look behind" button: at the top it got in the way of the score (right) or the daily challenge goal (left) */
#fsbtn { left: max(12px, env(safe-area-inset-left)); top: calc(50% - 72px); }
html.touch-ui #fsbtn { left: calc(max(12px, env(safe-area-inset-left)) + 3px); }
html.framed #fsbtn { top: calc(50% - 72px); }
#pave { display: none; position: fixed; left: 0; right: 0; bottom: 0; height: 0; z-index: 3; pointer-events: none; zoom: var(--hud, 1); }
html.pad-buttons #pave { display: block; }
#pave .pv-dir, #pave button { pointer-events: auto; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
#pave .pv-dir { position: fixed; left: max(14px, env(safe-area-inset-left)); bottom: max(18px, calc(env(safe-area-inset-bottom) + 8px)); box-sizing: border-box; height: 84px;
  width: clamp(120px, calc(100vw / var(--hud, 1) - 214px), 230px);      /* (in an enlarged element, vw is too: we divide by the HUD size, otherwise the bar went under BRAKE) */
  border-radius: 42px; background: rgba(0,0,0,.34); box-shadow: inset 0 0 0 1px rgba(255,255,255,.12); display: flex; align-items: center; justify-content: space-between; padding: 0 16px; color: rgba(255,255,255,.7); font: 600 34px/1 Focal, system-ui, sans-serif; }
#pave .pv-dir i { position: absolute; left: calc(50% - 22px); top: 20px; width: 44px; height: 44px; border-radius: 50%; background: rgba(255,255,255,.22); box-shadow: 0 0 0 1px rgba(255,255,255,.25); transition: transform .06s linear; }
#pave .pv-dir.g .pv-g, #pave .pv-dir.d .pv-d { color: #ffff00; }
#pave .pv-dir.g i, #pave .pv-dir.d i { background: rgba(255,255,0,.4); }
#pave .pv-ped { position: fixed; right: max(14px, env(safe-area-inset-right)); bottom: max(18px, calc(env(safe-area-inset-bottom) + 8px)); display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; gap: 10px; align-items: end; }
#pave button { border: 0; color: #fff; background: rgba(0,0,0,.36); box-shadow: inset 0 0 0 1px rgba(255,255,255,.14); font: 700 12px/1 Focal, system-ui, sans-serif; letter-spacing: .12em; }
#pave button.on { background: rgba(255,255,0,.42); color: #100d0a; }
#pave .pv-hb { grid-column: 1; grid-row: 1; justify-self: center; width: 56px; height: 56px; border-radius: 50%; }
#pave .pv-fr { grid-column: 1; grid-row: 2; width: 74px; height: 84px; border-radius: 18px; }
#pave .pv-ga { grid-column: 2; grid-row: 1 / 3; width: 84px; height: 150px; border-radius: 22px; }
#pave .pv-ga b, #pave .pv-fr b { font-weight: 700; }
/* LEFT-HANDED: the mirror image; GAS stays on the outer edge, under the thumb */
html.pad-left #pave .pv-dir { left: auto; right: max(14px, env(safe-area-inset-right)); }
html.pad-left #pave .pv-ped { right: auto; left: max(14px, env(safe-area-inset-left)); }
html.pad-left #pave .pv-hb, html.pad-left #pave .pv-fr { grid-column: 2; }
html.pad-left #pave .pv-ga { grid-column: 1; }
/* PHONE: a more compact HUD, and nothing under the thumbs. The hint moves to the top, under the score (at the bottom it overlapped the speedometer). */
html.touch-ui #speedo { transform: scale(.8); transform-origin: right bottom; }
html.touch-ui #hint { bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 92px); left: 64px; right: 64px; font-size: 13px; }
html.pad-buttons #speedo { top: calc(max(10px, env(safe-area-inset-top)) + 54px); bottom: auto; transform: scale(.62); transform-origin: right top; }      /* the pedals take the bottom: speedometer at the top right */
html.pad-buttons #hint { left: 96px; right: 96px; }
html.touch-ui #fps { right: auto; left: max(16px, env(safe-area-inset-left)); bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 44px); font-size: 11px; opacity: .8; }      /* under the mode button: at the bottom it landed on the pedals */
html.pad-buttons #radio { bottom: calc(max(18px, calc(env(safe-area-inset-bottom) + 8px)) + 96px); max-width: max(140px, calc(100vw / var(--hud, 1) - 226px)); }      /* above the steering bar, not under the pedals */
html.pad-buttons #radio em { max-width: none; }
html.pad-buttons #sub { bottom: calc(max(18px, env(safe-area-inset-bottom)) + 184px); max-width: calc(100vw - 28px); }
html.pad-buttons #resetbtn { bottom: calc(max(18px, env(safe-area-inset-bottom)) + 112px); }
/* phone in landscape: little height. Speedometer at the top right when the pedals take the bottom, subtitles and "Reset car"
   between the steering bar and the pedals, slightly shorter pedals */
@media (orientation: landscape) and (max-height: 520px) {
  html.touch-ui #speedo { transform: scale(.66); }
  html.touch-ui #hint { top: calc(max(10px, env(safe-area-inset-top)) + 88px); }
  html.touch-ui #sub { bottom: max(12px, env(safe-area-inset-bottom)); max-width: calc(100vw - 2 * var(--hud, 1) * 124px); }      /* between the "look behind" button and the speedometer */
  html.touch-ui #radio { left: calc(max(14px, env(safe-area-inset-left)) + 62px); }      /* to the right of the left edge's buttons: the radio can go up without touching them */
  html.pad-buttons #speedo { top: calc(max(10px, env(safe-area-inset-top)) + 52px); bottom: auto; transform: scale(.6); transform-origin: right top; }
  html.pad-buttons #sub { bottom: max(14px, env(safe-area-inset-bottom)); max-width: max(260px, calc(100vw - 2 * var(--hud, 1) * 258px)); }      /* between the bar and the pedals; if it doesn't fit, it moves up above (hudplace.js) */
  html.pad-buttons #radio { max-width: 320px; }
  html.pad-buttons #resetbtn { bottom: calc(max(14px, env(safe-area-inset-bottom)) + 58px); }
  #pave .pv-dir { height: 76px; border-radius: 38px; }
  /* lighter controls: in landscape they take a large share of a small screen, the road must show through */
  #pave .pv-dir { background: rgba(0,0,0,.2); }
  #pave button { background: rgba(0,0,0,.22); }
  #pave .pv-dir i { background: rgba(255,255,255,.18); }
  #pave .pv-dir i { top: 16px; }
  #pave .pv-ga { height: 130px; } #pave .pv-fr { height: 72px; } #pave .pv-hb { width: 50px; height: 50px; }
}
html.photo #pave, html.paused #pave, html.photo #fsbtn { visibility: hidden; }
`;
