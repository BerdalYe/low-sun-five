// Low Sun: Murphy's dares. In Crash and Near Miss, when everything is calm, Murphy throws out a timed dare
// ("three cars in the same pile-up, 25 seconds"); succeed and a bonus drops; fail and he mocks you.
// No dares during the daily challenge, the party with friends, the demo or the first round.
import { LIGNES } from './murphy.js';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// n: goal drawn at random; prog(ctx): where we're at; bonus(n): the bonus
const DEFIS = {
  crash: [
    { id: 'pileup', n: [3, 4, 5], timing: 25, txt: (n) => `Wreck ${n} cars in one pile-up`, prog: (d) => d.carSeries, bonus: (n) => 4000 * n },
    { id: 'roll', n: [1], timing: 25, txt: () => 'Make a car barrel-roll', prog: (d) => d.barrelRolls, bonus: () => 6000 },
    { id: 'smash', n: [4, 6, 8], timing: 25, txt: (n) => `Smash ${n} things off the sidewalk`, prog: (d) => d.objects, bonus: (n) => 600 * n },
    { id: 'speed', n: [1], timing: 25, txt: () => 'Hit a car at over 180 km/h', prog: (d) => d.bigHit, bonus: () => 5000 },
    { id: 'palm', n: [1, 2], timing: 25, txt: (n) => n > 1 ? `Knock down ${n} palm trees` : 'Knock down a palm tree', prog: (d) => d.palmTrees, bonus: (n) => 3000 * n },
    { id: 'air', n: [1], timing: 30, txt: () => 'Get your car airborne', prog: (d) => d.jumps, bonus: () => 5000 },
  ],
  nearmiss: [
    { id: 'chain', n: [4, 6], timing: 15, txt: (n) => `${n} near misses in 15 seconds`, prog: (d) => d.froles, bonus: (n) => 700 * n },
    { id: 'razor', n: [1, 2], timing: 20, txt: (n) => n > 1 ? `${n} razor-close passes` : 'One razor-close pass', prog: (d) => d.grazing, bonus: (n) => 3000 * n },
    { id: 'oncoming', n: [2, 3], timing: 25, txt: (n) => `${n} near misses with oncoming cars`, prog: (d) => d.faceOn, bonus: (n) => 1600 * n },
    { id: 'combo', n: [5, 8], timing: 30, txt: (n) => `Build a ×${n} combo`, prog: (d) => d.combo, bonus: (n) => 800 * n },
    { id: 'fast', n: [1], timing: 25, txt: () => 'A near miss above 180 km/h', prog: (d) => d.fast, bonus: () => 4000 },
  ],
};

export class Dares {
  constructor({ score, crash, smash, sound, visible = true }) {
    this.score = score; this.crash = crash; this.smash = smash; this.sound = sound;
    this.cur = null; this.waitTime = 18 + Math.random() * 10; this.latest = '';
    this.doneList = 0; this.rates = 0;
    if (visible) this.build();
  }
  // counters taken at the start of the dare, to only count what happens afterwards
  stateOf() {
    const c = this.crash, k = this.smash, S = this.score.seriesOf, d = this.cur ? this.cur.ev : {};
    return {
      carSeries: S && !S.nm ? S.carList.size : 0, barrelRolls: (c.stats.barrelRolls || 0) - this.cur.t0, objects: (k.stats.smashed || 0) - this.cur.o0,
      palmTrees: (k.stats.palmTrees || 0) - this.cur.p0, combo: S && S.nm ? S.n : 0,
      bigHit: d.bigHit || 0, froles: d.froles || 0, grazing: d.grazing || 0, faceOn: d.faceOn || 0, fast: d.fast || 0, jumps: d.jumps || 0,
    };
  }
  // ---- events, called by main.js ----
  choc(sev, joueur) { if (this.cur && joueur && sev * 3.6 >= 180) this.cur.ev.bigHit = 1; }
  frole(nearTo, n, faceOn, v) {
    const e = this.cur && this.cur.ev; if (!e) return;
    e.froles = (e.froles || 0) + 1; if (nearTo === 3) e.grazing = (e.grazing || 0) + 1; if (faceOn) e.faceOn = (e.faceOn || 0) + 1; if (v * 3.6 >= 180) e.fast = 1;
  }
  jump() { if (this.cur) this.cur.ev.jumps = (this.cur.ev.jumps || 0) + 1; }
  annuler() { if (this.cur) { this.cur = null; this.updateAll(); } this.waitTime = 15 + Math.random() * 10; }

  // real time; ok: Crash or Near Miss mode, in game, with no daily challenge or demo
  frame(dt, mode, ok) {
    if (!ok || (mode !== 'crash' && mode !== 'nearmiss')) { if (this.cur) this.annuler(); return; }
    const c = this.crash, S = this.score.seriesOf;
    if (!this.cur) {
      // we wait for a calm moment: no crash in progress, car moving
      if (c.playerDyn || c.fadePhase || (S && !S.nm && S.carList.size) || c.world.p.v < 10) return;
      this.waitTime -= dt;
      if (this.waitTime <= 0) this.launchIt(mode);
      return;
    }
    const D = this.cur;
    D.t -= dt;
    const p = Math.min(D.n, D.def.prog(this.stateOf()));
    if (p !== D.p) { D.p = p; this.updateAll(); }
    if (p >= D.n) return this.finish(true);
    if (D.t <= 0) return this.finish(false);
    this.updateTime();
  }
  launchIt(mode) {
    const L = DEFIS[mode].filter(d => d.id !== this.latest), def = pick(L), n = pick(def.n), c = this.crash, k = this.smash;
    this.latest = def.id;
    this.cur = { def, mode, n, t: def.timing, timing: def.timing, p: 0, txt: def.txt(n), bonus: def.bonus(n), ev: {}, t0: c.stats.barrelRolls || 0, o0: k.stats.smashed || 0, p0: k.stats.palmTrees || 0 };
    this.sound.speak(pick(LIGNES.defi_intro), true);      // Murphy's intro, recorded; the dare itself is shown in its frame
    this.updateAll(true);
  }
  finish(ok) {
    const D = this.cur; this.cur = null;
    if (ok) { this.doneList++; this.score.bonusPts(D.bonus, 'Dare complete'); this.sound.speak(pick(LIGNES.defi_ok)); }
    else { this.rates++; this.sound.speak(pick(LIGNES.defi_rate)); }
    this.waitTime = 30 + Math.random() * 25;
    this.flash(ok, D);
  }

  // ---- display: a banner under the mode badge ----
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'dare'; document.body.appendChild(this.el);
  }
  updateAll(neuf) {
    const el = this.el; if (!el) return;
    const D = this.cur;
    if (!D) { el.classList.remove('on'); return; }
    el.className = 'on' + (neuf ? ' neuf' : '');
    el.innerHTML = `<small>Murphy’s dare</small><b></b><div class="dr-p"><i></i></div><span></span>`;
    el.querySelector('b').textContent = D.txt;
    el.querySelector('span').textContent = (D.n > 1 ? `${D.p}/${D.n} · ` : '') + `+${fmt(D.bonus)}`;
    this.updateTime();
  }
  updateTime() { const D = this.cur, i = this.el && this.el.querySelector('i'); if (D && i) i.style.width = `${Math.max(0, D.t / D.timing) * 100}%`; }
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
