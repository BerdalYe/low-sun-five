// Low Sun: the police (Crash mode). Damage raises the heat (one to five stars); police cars
// join the traffic, catch up with the player and try to cut them off. Losing them earns a bonus
// that grows with the stars; stopping right next to a police car means arrest (you lose the heat, not the points).
// No police during the daily challenge, the party with friends, the demo or the first round.
import { LIGNES } from './murphy.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const fmt = (n) => Math.round(n).toLocaleString('en-US');
export const PAINT_POLICE = [0.012, 0.014, 0.022], PAINT_POLICE2 = [0.86, 0.86, 0.84];

export class Heat {
  constructor({ world, crash, score, sound, visible = true }) {
    this.world = world; this.crash = crash; this.score = score; this.sound = sound;
    this.heat = 0; this.etoiles = 0; this.farAway = 0; this.stickTime = 0; this.tSpawn = 0; this.flash = 0;
    if (visible) this.build();
  }
  get cops() { return this.world.traffic.filter(c => c.police); }

  // a crash taken (score streak): the heat rises with the damage
  seriesOf(S) {
    if (!this.active || !S || S.nm) return;
    this.rise(S.carList.size * 0.24 + (S.objects || 0) * 0.04 + S.laps * 0.3);      // (gentler than before: 0.38 / 0.07 / 0.5)
  }
  // the player hit a police car: it counts double, and once destroyed, bonus and heat
  choc(A, B) {
    if (!this.active) return;
    for (const X of [A, B]) {
      const r = X && X.ref;
      if (r && r.police && !r.copWrecked) { r.copWrecked = true; this.score.bonusPts(3000, 'Cop car wrecked'); this.sound.speak(pick(LIGNES.police_casse)); this.rise(0.8); }
    }
  }
  rise(k) {
    const avant = this.etoiles;
    this.heat = clamp(this.heat + k, 0, 5.99);
    this.etoiles = Math.floor(this.heat);
    if (this.etoiles > avant) { this.sound.speak(pick(avant === 0 ? LIGNES.police_arrive : LIGNES.police_etoile)); this.farAway = 0; this.updateAll(true); }
  }
  resetCar(finished) {
    this.heat = 0; this.etoiles = 0; this.farAway = 0; this.stickTime = 0;
    // the police cars leave (removed when they are far away, or right away if the mode is left)
    for (const c of this.world.traffic) if (c.police) { c.police = false; c.exPolice = true; if (finished) c.s = -1e9; }
    this.updateAll();
  }

  // game time; actif: Crash mode, in game, with no challenge or demo
  frame(dt, active) {
    if (this.active && !active) this.resetCar(true);
    this.active = active;
    this.flash += dt;
    this.siren(dt);
    if (!active || !this.etoiles) return;
    const w = this.world, p = w.p, T = w.traffic, cops = T.filter(c => c.police && !c.body);
    const sv = w.viewDir || 1, vS = Math.abs(p.v * Math.cos(p.yaw - (p.drift2 || 0)));      // the player's speed along the boulevard
    // reinforcements: one car per star, three at most, one every six seconds; they come from behind, in our direction
    this.tSpawn -= dt;
    if (cops.length < Math.min(3, this.etoiles) && this.tSpawn <= 0 && !this.crash.playerDyn) {
      this.tSpawn = 6;
      const d = pick([1.95, 5.45, -1.95]), s = p.s - sv * (105 + Math.random() * 30);
      T.push({ s, d, lane: d > 3.7 ? 1 : d > 0 ? 0 : -1, v: vS + 6, cur: Math.max(15, vS), dir: sv, paint: 0, shape: 0, wheel: 0, police: true, tHalf: 0 });
    }
    // driving: the police drive like a car (no teleporting), top out at 200 km/h — you can lose them by driving faster —,
    // overtake through another lane, don't ram the player from behind, get in front to slow them without slamming the brakes
    let close_by = 1e9;
    const VMAX = 56;
    for (const c of cops) {
      // the player made a U-turn: the car stops, turns around in turn (only far from the camera), then sets off again
      if (c.dir !== sv) {
        c.v = 0; c.tHalf = (c.tHalf || 0) + dt;
        if (c.cur < 1.5 && c.tHalf > 1.2 && Math.abs(c.s - p.s) > 45) { c.dir = sv; c.cur = 4; c.tHalf = 0; c.d = sv > 0 ? 1.95 : -1.95; c._dPrev = undefined; c._vdL = 0; c.vdP = 0; }
        else if (c.tHalf > 6) c.s = -1e9;      // stuck too long: removed, another one will come
        continue;
      }
      const ds = (c.s - p.s) * sv, dd = c.d - p.d;
      if (Math.hypot(ds, dd) < close_by) this.aheadOf = ds > 0;
      close_by = Math.min(close_by, Math.hypot(ds, dd));
      // change lane: towards the player's, but not through another car
      const freePlay = (dCible) => !T.some(o => o !== c && !o.body && Math.abs((o.s - c.s) * sv) < 9 && (o.d - c.d) * (dCible - c.d) > 0 && Math.abs(o.d - c.d) < Math.abs(dCible - c.d) + 1.9);
      let targetVal = clamp(p.d, -5.6, 5.6);
      // right behind the player, in their lane: we stay behind (no rear impact), or move over to overtake
      const behind = ds < 0 && ds > -14 && Math.abs(dd) < 2.4;
      if (behind && ds > -9) targetVal = p.d + (p.d > 2 ? -3.5 : 3.5);
      // smooth lane change: a side speed that builds and falls back (the car steers, then straightens), capped at 2.6 m/s
      const vdC = freePlay(targetVal) ? clamp((targetVal - c.d) * 1.3, -2.6, 2.6) : 0;
      c.vdP = (c.vdP || 0) + clamp(vdC - (c.vdP || 0), -4 * dt, 4 * dt);
      c.d += c.vdP * dt;
      c.lane = c.d > 3.7 ? 1 : c.d > 0 ? 0 : -1;
      // wanted speed: catch up (at most 25 km/h more than the player), follow alongside, get in front and drive a little slower
      let vv = ds < -25 ? vS + 7 : ds < -6 ? vS + 3 : ds < 18 ? vS - 1.5 : vS - 4;
      if (behind) vv = Math.min(vv, vS - 0.5);
      c.v = clamp(vv, 6, VMAX);
      if (ds < -450 || ds > 500) c.s = -1e9;      // too far: removed at the next traffic housekeeping
    }
    // lost: nobody within 140 m for 8 s; and the heat slowly drops (not below the whole star) when the police are far away
    this.close_by = cops.length ? close_by : 1e9;
    if (close_by > 140 || !cops.length) { this.farAway += dt; this.heat = Math.max(this.etoiles, this.heat - dt * 0.04); } else this.farAway = 0;
    if (this.farAway > 8) {
      const bonusPts = 2500 * this.etoiles * this.etoiles;
      this.score.bonusPts(bonusPts, `Escaped ${'★'.repeat(this.etoiles)}`);
      this.sound.speak(pick(LIGNES.police_echappe));
      this.resetCar(false);
      return;
    }
    // arrested: still, with a police car right against you for 3 s
    const stickTime = cops.some(c => c.dir === sv && Math.abs(c.s - p.s) < 9 && Math.abs(c.d - p.d) < 3.5);
    if (stickTime && Math.abs(p.v) < 2 && !this.crash.playerDyn && !this.crash.fadePhase) this.stickTime += dt; else this.stickTime = Math.max(0, this.stickTime - dt * 2);
    if (this.stickTime > 3) { this.score.speak('Busted', `${'★'.repeat(this.etoiles)} lost`); this.sound.speak(pick(LIGNES.police_arrete), true); this.resetCar(false); }
    this.updateFar();
  }

  // beacons: two light boxes on the roof, red and blue alternating (added to the cars' boxes, see main.js)
  // POLICE light bar: alternating, the red side then the blue side, each with a double flash (0.8 s per cycle). Returns [red, blue], from 0 to 1.
  trafficLights() {
    const t = (this.flash % 0.8) / 0.8, eclat = (u) => (u < 0.10 || (u > 0.17 && u < 0.27)) ? 1 : 0;
    return t < 0.5 ? [eclat(t * 2) , 0.0] : [0.0, eclat((t - 0.5) * 2)];
  }

  // two-tone siren, discreet, louder when a police car is close (synthesised: no siren file)
  siren(dt) {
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
    if (this.active && this.etoiles) for (const c of this.world.traffic) if (c.police && !c.body) d = Math.min(d, Math.hypot(c.s - p.s, c.d - p.d));
    const g = 0.12 * clamp(1 - d / 200, 0, 1) ** 2;      // (before: audible at 400 m, while you can't see the police beyond ~100 m behind you)
    this.gSir.gain.setTargetAtTime(g, t, 0.2);
    this.osc.frequency.setTargetAtTime(Math.floor(this.flash * 1.6) % 2 ? 960 : 720, t, 0.03);
  }

  // ---- stars at the top right, under the buttons ----
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'heat'; document.body.appendChild(this.el);
  }
  updateAll(neuf) {
    const el = this.el; if (!el) return;
    if (!this.etoiles) { el.classList.remove('on'); return; }
    el.innerHTML = `<small>Wanted</small><b>${'★'.repeat(this.etoiles)}<i>${'★'.repeat(5 - this.etoiles)}</i></b><span>Lose them for +${fmt(2500 * this.etoiles * this.etoiles)}</span>`;
    el.className = 'on' + (neuf ? ' neuf' : '');
  }
  updateFar() {
    const sp = this.el && this.el.querySelector('span'); if (!sp) return;
    // where the police are: you hear them, you must know where they are (they almost always come from behind, out of the picture)
    const ou = this.close_by < 1e8 ? ` · police ${Math.round(this.close_by / 5) * 5} m ${this.aheadOf ? 'ahead' : 'behind'}` : ' · police on the way';
    const txt = this.farAway > 0.5 ? `Losing them… ${Math.ceil(8 - this.farAway)}` : `Lose them for +${fmt(2500 * this.etoiles * this.etoiles)}${ou}`;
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
html.touch-ui #heat span { max-width: 150px; margin-left: auto; }      /* narrower on a phone: it fits next to the speedometer (hudplace.js) */
html.photo #heat { visibility: hidden; }
html.framed #heat { top: calc(max(10px, env(safe-area-inset-top)) + 120px); }
`;
