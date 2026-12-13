// Low Sun: the daily challenge. Every day (UTC), everyone gets the same road, the same start and the same traffic
// (seed drawn from the date), a mode and a timer. The day's best score, attempts and streak of days played stay on the device.

import { LIGNES } from './murphy.js';
const CLE = 'lowsun.daily';
const DEBUT = Date.UTC(2026, 11, 1);      // challenge no. 1: December 1, 2026
const JOUR = 86400000;
import { tr } from './i18n.js';
import { ownLinks } from './portal.js';
import { eventOfWeek } from './events.js';
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const TYPES = [
  { mode: 'nearmiss', lengthSec: 90, title: 'Near Miss · 90 seconds', short: 'Near Miss',
    description: 'Same road and traffic for everyone today. Score as many near misses as you can in 90 seconds. Touching anything loses your combo.',
    but: 'Pass cars as close as you can', helpText: 'Closer and faster scores more. Oncoming cars score extra. Chain passes for a combo; touching anything loses it.' },
  { mode: 'crash', lengthSec: 60, title: 'Crash · 60 seconds', short: 'Crash',
    description: 'Same road and traffic for everyone today. Cause as much damage as you can in 60 seconds. Your car respawns, the clock keeps running.',
    but: 'Wreck as much as you can', helpText: 'Hit cars and smash the scenery. Each extra car in a pile-up raises the multiplier. Barrel rolls score bonus points.' },
];
// hash of the date into a seed (FNV-1a)
function seedOf(txt) { let h = 2166136261; for (let i = 0; i < txt.length; i++) { h ^= txt.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const keyOf = (t) => new Date(t).toISOString().slice(0, 10);

export class Daily {
  constructor({ visible = true }) {
    this.active = false; this.t = 0; this.countdown = 0; this.resultInfo = false;
    this.onEnd = null;
    try { this.history = JSON.parse(localStorage.getItem(CLE) || '{}') || {}; } catch { this.history = {}; }
    if (visible) this.build();
  }
  get today() {
    const now = Date.now(), storeKey = keyOf(now), num = Math.floor((Date.parse(storeKey) - DEBUT) / JOUR) + 1, g = seedOf('lowsun-' + storeKey);
    return { storeKey, num, seedOf: g, ...TYPES[num % TYPES.length], launch: { k: 1 + (g % 14), ou: [-640, -330, 130, 470][(g >>> 8) % 4], laneOf: (g >>> 12) & 1 ? 1.95 : 5.45 } };
  }
  get moi() { return this.history[this.today.storeKey] || { best: 0, tries: 0 }; }
  seriesOf() {
    let n = 0, t = Date.now();
    if (!this.history[keyOf(t)]?.tries) t -= JOUR;      // not played yet today: the streak still runs from yesterday
    while (this.history[keyOf(t)]?.tries) { n++; t -= JOUR; }
    return n;
  }
  info() {
    const j = this.today, m = this.moi, rest_of = (Math.floor(Date.now() / JOUR) + 1) * JOUR - Date.now();
    const h = Math.floor(rest_of / 3600000), mn = Math.floor(rest_of / 60000) % 60;
    const ev = eventOfWeek();      // EVENTS: the week's theme
    return { num: j.num, title: j.title, description: j.description, eventTitle: ev.title, eventText: ev.text, best: m.best, bestTxt: fmt(m.best), tries: m.tries, streak: this.seriesOf(), active: this.active, within: h ? `${h}h ${mn}m` : `${mn}m` };
  }

  // the host resets the world (seed, start, mode), then the countdown freezes the game for three seconds
  // cfg: a round of a party with friends (party.js); without cfg, the daily challenge
  startIt(cfg) { const j = cfg || this.today; this.active = true; this.t = j.lengthSec; this.countdown = 4.2; this.type = j; this.hideResult(); this.cpt && (this.cpt.dataset.v = ''); return j; }
  quit() { this.active = false; this.countdown = 0; this.updateChip(); if (this.cpt) this.cpt.classList.remove('on'); }
  // real time, excluding pauses; returns true when the timer hits zero
  frame(dt, inPlay, dtReel = dt) {
    if (!this.active) return false;
    if (this.countdown > 0) { this.countdown -= dtReel; this.updateCountdown(); return false; }      // the countdown follows the clock, even if the frame rate stutters
    if (inPlay) this.t -= dt;
    this.updateChip();
    if (this.t <= 0) { this.active = false; this.updateChip(); return true; }
    return false;
  }
  saveIt(pts) {
    const j = this.today, m = this.history[j.storeKey] || { best: 0, tries: 0 };
    const avant = m.best;
    m.tries++; m.best = Math.max(m.best, Math.round(pts)); m.t = Date.now();
    this.history[j.storeKey] = m;
    // we keep two months of history, enough for the streak
    for (const k of Object.keys(this.history).sort().slice(0, -60)) delete this.history[k];
    try { localStorage.setItem(CLE, JSON.stringify(this.history)); } catch { /* nothing */ }
    return { record: pts > avant, avant };
  }
  captionText() {
    const j = this.today, m = this.moi, n = this.seriesOf();
    return `Low Sun Daily #${j.num}\n${tr(j.short)}: ${fmt(m.best)} pts${n > 1 ? ` · ${tr('{0}-day streak', n)}` : ''}${ownLinks ? `\n${location.origin}${location.pathname}` : ''}`;
  }
  // SHARE: a square picture of the day's result (number, mode, score, streak, where to play), in the game's dusk colours.
  // Nothing of the road on it: it doesn't spoil the challenge for whoever hasn't played yet.
  async resultImage() {
    const j = this.today, m = this.moi, n = this.seriesOf(), S = 1080;
    try { await document.fonts.load('700 100px Focal'); } catch { /* the system font then */ }
    const c = document.createElement('canvas'); c.width = S; c.height = S;
    const g = c.getContext('2d'), F = (w, px) => `${w} ${px}px Focal, system-ui, sans-serif`;
    const sky = g.createLinearGradient(0, 0, 0, S);
    sky.addColorStop(0, '#160e2b'); sky.addColorStop(0.45, '#5b2650'); sky.addColorStop(0.72, '#e0603a'); sky.addColorStop(0.8, '#ffb35c');
    g.fillStyle = sky; g.fillRect(0, 0, S, S);
    // the low sun with its slats, sinking behind the horizon
    const sun = g.createLinearGradient(0, 600, 0, 880); sun.addColorStop(0, '#ffe38f'); sun.addColorStop(1, '#ff8a3d');
    g.save(); g.beginPath(); g.rect(0, 0, S, 860); g.clip();
    g.fillStyle = sun; g.beginPath(); g.arc(S / 2, 860, 250, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e0603a'; g.fillRect(0, 770, S, 14); g.fillRect(0, 812, S, 20);
    g.restore();
    g.fillStyle = '#140d1d'; g.fillRect(0, 860, S, S - 860);
    g.fillStyle = 'rgba(255,214,140,.55)'; g.fillRect(0, 858, S, 3);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24;
    g.fillStyle = '#ffff00'; g.font = F(700, 40); g.letterSpacing = '8px'; g.fillText(tr('LOW SUN DAILY #{0}', j.num), S / 2, 150);
    g.letterSpacing = '0px'; g.fillStyle = '#fff'; g.font = F(600, 44); g.fillText(tr(j.title), S / 2, 222);
    g.fillStyle = '#ffff00'; g.font = F(700, 190); g.fillText(fmt(m.best), S / 2, 455);
    g.fillStyle = '#fff'; g.font = F(600, 44); g.fillText(n > 1 ? `${tr('points')}  ·  ${tr('{0}-day streak', n)}` : tr('points'), S / 2, 530);
    g.shadowBlur = 0; g.fillStyle = 'rgba(255,255,255,.88)'; g.font = F(600, 40); g.fillText(tr('Can you beat it?'), S / 2, 950);
    if (ownLinks) { g.fillStyle = 'rgba(255,255,255,.62)'; g.font = F(500, 34); g.fillText(tr('Play free:') + ' low-sun.berdal.dev', S / 2, 1010); }      // (PORTALS: no address)
    return new Promise((ok) => c.toBlob((b) => ok(b), 'image/png'));
  }
  async shareIt() {
    const txt = this.captionText();
    // with the picture where the device can share files (phones), the text alone otherwise
    try {
      if (navigator.share && navigator.canShare) {
        const b = await this.resultImage(), f = b && new File([b], `low-sun-daily-${this.today.num}.png`, { type: 'image/png' });
        if (f && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], text: txt }); return 'shared'; }
      }
    } catch (e) { if (e && e.name === 'AbortError') return ''; }
    try { if (navigator.share) { await navigator.share({ text: txt }); return 'shared'; } } catch (e) { if (e && e.name === 'AbortError') return ''; }
    try { await navigator.clipboard.writeText(txt); return 'Copied to clipboard'; } catch { return 'Could not copy'; }
  }

  // ---------- display ----------
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.chip = document.createElement('button'); this.chip.id = 'modechip'; this.chip.className = 'hudchip';
    document.body.appendChild(this.chip);
    this.cpt = document.createElement('div'); this.cpt.id = 'countdown'; document.body.appendChild(this.cpt);
    this.but = document.createElement('div'); this.but.id = 'dgoal'; document.body.appendChild(this.but);
    this.res = document.createElement('div'); this.res.id = 'dres'; this.res.setAttribute('role', 'dialog');
    document.body.appendChild(this.res);
    this.res.addEventListener('pointerdown', (e) => e.stopPropagation());
  }
  // badge at the top left: the current mode, or the challenge timer
  updateChip(modeTxt) {
    if (!this.chip) return;
    if (modeTxt !== undefined) this.modeTxt = modeTxt;
    if (this.but) { const g = this.active ? this.type.but : ''; if (this.but.textContent !== g) this.but.textContent = g; }
    if (this.active) {
      const s = Math.max(0, Math.ceil(this.t)), txt = `<b>${this.type.labelEl || 'Daily #' + this.type.num}</b><span>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</span>`;
      if (this.chip.innerHTML !== txt) this.chip.innerHTML = txt;
      this.chip.classList.toggle('urgent', s <= 10);
    } else {
      const txt = `<b>${this.modeTxt || ''}</b>`;
      if (this.chip.innerHTML !== txt) this.chip.innerHTML = txt;
      this.chip.classList.remove('urgent');
    }
  }
  // countdown: first the challenge's goal, then 3, 2, 1, GO; the instruction stays shown under the number
  updateCountdown() {
    if (!this.cpt) return;
    const j = this.type;
    if (!this.cpt.dataset.v) {
      this.cpt.innerHTML = `<small>${j.labelEl || 'Daily #' + j.num} · ${j.short} · ${j.lengthSec} s${j.labelEl ? '' : ' · ' + eventOfWeek().title}</small><h3>${j.but}</h3><b></b><p>${j.helpText}</p>`;
      this.cpt.classList.add('on');
    }
    const n = Math.ceil(this.countdown - 0.2);
    const txt = this.countdown > 3.2 ? 'ready' : this.countdown > 0.2 ? String(Math.min(3, n)) : 'GO';
    if (this.cpt.dataset.v !== txt) {
      this.cpt.dataset.v = txt;
      const b = this.cpt.querySelector('b');
      b.textContent = txt === 'ready' ? '' : txt;
      b.classList.remove('pop'); void b.offsetWidth; if (txt !== 'ready') b.classList.add('pop');
    }
    if (this.countdown <= 0) setTimeout(() => { if (!this.countdown || this.countdown <= 0) this.cpt.classList.remove('on'); }, 650);
  }
  showResult(pts, P, actions) {
    if (!this.res) return;
    const j = this.type || this.today, r = this.saveIt(pts), m = this.moi, n = this.seriesOf();
    const lineList = j.mode === 'nearmiss'
      ? [['Near misses', P.nm || 0], ['Best combo', '×' + Math.min(10, P.combo || 0)], ['Closest pass', P.nm ? Math.round(P.best * 100) + ' cm' : '—']]
      : [['Cars wrecked', P.carList || 0], ['Things smashed', P.objects || 0], ['Barrel rolls', P.laps || 0]];
    this.res.innerHTML = `
      <div class="dr-card">
        <div class="dr-k">Daily #${j.num} · ${j.short}</div>
        <div class="dr-s">${fmt(pts)}</div>
        <div class="dr-r">${m.tries === 1 ? 'First run today' : r.record ? 'New best today!' : `Best today: ${fmt(m.best)}`}</div>
        <div class="dr-l">${lineList.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
        <div class="dr-w"></div>
        <p class="dr-m">“${LIGNES.daily_fin[Math.floor(Math.random() * LIGNES.daily_fin.length)].t}” — Murphy</p>
        <div class="dr-st">${n > 1 ? `${n}-day streak` : 'Streak started. Come back tomorrow.'} · attempt ${m.tries}</div>
        ${actions.vs && pts > 0 ? '<button data-a="vs" class="dr-vs">Challenge a friend to beat it</button>' : ''}
        <div class="dr-b"><button data-a="retry">Try again</button><button data-a="top">Today’s top</button><button data-a="share">Share</button><button data-a="done" class="dr-go">Done</button></div>
        <div class="dr-msg"></div>
      </div>`;
    this.resultInfo = true;
    this.res.classList.add('on');
    this.res.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'share') { const t = await this.shareIt(); this.res.querySelector('.dr-msg').textContent = t === 'shared' ? '' : t; return; }
      if (b.dataset.a === 'vs') { this.res.querySelector('.dr-msg').textContent = await actions.vs(); return; }      // CHALLENGE: a link to this exact run
      this.hideResult();
      if (b.dataset.a === 'retry') actions.retry(); else { actions.done(); if (b.dataset.a === 'top' && actions.top) actions.top(); }
    };
    this.res.querySelector('.dr-card').tabIndex = -1;
    setTimeout(() => this.res.querySelector('.dr-card')?.focus({ preventScroll: true }), 50);
  }
  // response from the day's world leaderboard (null when offline: nothing to show)
  worldRank(r) {
    const el = this.res && this.res.querySelector('.dr-w'); if (!el || !r) return;
    el.textContent = r.rang ? `New best · World #${r.rang} today` : r.moi ? `Your best today: World #${r.moi}` : 'Not in today’s world top 100 yet';
  }
  boardOfDay() { const j = this.today; return { board: 'daily-' + j.storeKey, title: `Daily #${j.num} · today’s world top 100`, unitOf: j.mode === 'nearmiss' ? 'near misses' : 'cars', local: [], empty: 'No runs yet today. Be the first.' }; }
  hideResult() { if (this.res) this.res.classList.remove('on'); this.resultInfo = false; }
}

const STYLE = `
.hudchip { position: fixed; z-index: 3; top: max(12px, env(safe-area-inset-top)); left: max(12px, env(safe-area-inset-left)); display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 12px;
  border: 0; border-radius: 15px; background: rgba(0,0,0,.30); color: #fff; font: 600 12px/1 Focal, system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; cursor: pointer;
  -webkit-tap-highlight-color: transparent; font-variant-numeric: tabular-nums; zoom: var(--hud, 1); }
.hudchip:empty, .hudchip b:empty { display: none; }
.hudchip span { color: #ffff00; font-size: 15px; letter-spacing: .04em; }
.hudchip.urgent { background: rgba(160,20,10,.55); animation: chippulse 1s ease-in-out infinite; }
@keyframes chippulse { 50% { transform: scale(1.06); } }
html.framed .hudchip { top: calc(max(12px, env(safe-area-inset-top)) + 70px); }
#countdown { position: fixed; inset: 0; z-index: 12; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 20px; pointer-events: none; opacity: 0;
  background: radial-gradient(60% 50% at 50% 50%, rgba(0,0,0,.42), rgba(0,0,0,0)); transition: opacity .4s;
  font-family: Focal, system-ui, sans-serif; color: #fff; text-align: center; text-shadow: 0 2px 24px rgba(0,0,0,.6); }
#countdown.on { opacity: 1; }
#countdown small { font-size: 13px; font-weight: 600; letter-spacing: .24em; text-transform: uppercase; color: #ffff00; }
#countdown h3 { margin: 2px 0 0; font-size: clamp(26px, 4.6vw, 44px); font-weight: 700; line-height: 1.1; letter-spacing: .01em; }
#countdown b { display: block; height: clamp(90px, 16vw, 170px); font-size: clamp(90px, 16vw, 170px); font-weight: 700; line-height: 1; color: #ffff00; }
#countdown b.pop { animation: cdpop .9s ease-out forwards; }
#countdown p { max-width: 520px; margin: 0; font-size: clamp(14px, 1.9vw, 17px); line-height: 1.45; opacity: .92; }
@keyframes cdpop { 0% { opacity: 0; transform: scale(1.4); } 15% { opacity: 1; transform: scale(1); } 75% { opacity: 1; } 100% { opacity: 0; transform: scale(.92); } }
#dgoal { position: fixed; z-index: 3; top: calc(max(12px, env(safe-area-inset-top)) + 36px); left: max(14px, env(safe-area-inset-left)); max-width: 46vw; pointer-events: none;
  font: 500 12.5px/1.3 Focal, system-ui, sans-serif; color: #fff; letter-spacing: .02em; text-shadow: 0 1px 10px rgba(0,0,0,.7); zoom: var(--hud, 1); }
#dgoal:empty { display: none; }
html.photo #dgoal { visibility: hidden; }
html.framed #dgoal { top: calc(max(12px, env(safe-area-inset-top)) + 106px); }
#dres { position: fixed; inset: 0; z-index: 15; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0,0,0,.35); opacity: 0; visibility: hidden;
  transition: opacity .3s, visibility 0s .3s; font-family: Focal, system-ui, sans-serif; color: #fff; font-variant-numeric: tabular-nums; }
#dres.on { opacity: 1; visibility: visible; transition: opacity .3s; }
#dres .dr-card { width: min(100%, 380px); padding: 22px 24px 18px; border-radius: 16px; text-align: center; background: rgba(12,10,8,.78); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 0 0 1px rgba(255,255,255,.1) inset, 0 24px 60px rgba(0,0,0,.45); }
#dres .dr-k { font-size: 12px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase; opacity: .75; }
#dres .dr-s { margin: 6px 0 2px; font-size: clamp(44px, 10vw, 66px); font-weight: 700; line-height: 1.05; color: #ffff00; }
#dres .dr-r { font-size: 15px; font-weight: 600; margin-bottom: 12px; }
#dres .dr-l div { display: flex; justify-content: space-between; padding: 5px 0; font-size: 14px; border-top: 1px solid rgba(255,255,255,.12); }
#dres .dr-l span { opacity: .75; }
#dres .dr-m { margin: 10px 0 0; font-size: 12.5px; font-style: italic; opacity: .7; }
#dres .dr-w { min-height: 1.2em; margin-top: 10px; font-size: 14px; font-weight: 600; color: #ffff00; }
#dres .dr-w:empty { min-height: 0; margin: 0; }
#dres .dr-st { margin: 12px 0 14px; font-size: 13px; opacity: .85; }
#dres .dr-b { display: flex; gap: 8px; }
#dres button { flex: 1; border: 0; border-radius: 10px; padding: 12px 4px; background: rgba(255,255,255,.1); color: #fff; font: 600 14px/1 Focal, system-ui, sans-serif; letter-spacing: .02em; cursor: pointer; }
#dres button:hover { background: rgba(255,255,255,.17); }
#dres button:focus-visible { outline: 2px solid #ffff00; outline-offset: 2px; }
#dres .dr-card:focus { outline: none; }
#dres .dr-go { background: #ffff00; color: #111; }
#dres .dr-go:hover { background: #ffff55; }
/* CHALLENGE the full-width button that sends a challenge link (challenge.js uses it too) */
#dres button.dr-vs { display: block; width: 100%; margin: 14px 0 8px; padding: 13px 4px; background: rgba(255,255,0,.14); box-shadow: 0 0 0 1.5px rgba(255,255,0,.6) inset; color: #ffff00; }
#dres button.dr-vs:hover { background: rgba(255,255,0,.22); }
#dres .dr-msg { min-height: 1em; margin-top: 10px; font-size: 12.5px; opacity: .75; }
`;
