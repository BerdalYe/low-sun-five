// Low Sun: "Beat my score" challenge links. After a timed run (the daily challenge, or a challenge), the player can send a link:
// the same road and traffic (seed), the same mode and length, and their score to beat. Whoever opens it plays that exact run,
// on any day, then sees who won and can send their own score back.
// Link: <game>/?vs=<m><seconds>.<seed, base 36>.<score, base 36>&by=<name>      (m: c = Crash, n = Near Miss)
// The cards use the daily results panel (#dres, daily.js) and its look.

import { tr } from './i18n.js';
import { ownLinks, portalShareURL } from './portal.js';
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HOME = 'https://low-sun.berdal.dev/game/';
const MODES = {
  crash: { letter: 'c', short: 'Crash', but: 'Wreck as much as you can', helpText: 'Hit cars and smash the scenery. Bigger pile-ups, bigger multiplier. The clock keeps running when your car respawns.' },
  nearmiss: { letter: 'n', short: 'Near Miss', but: 'Pass cars as close as you can', helpText: 'Closer and faster scores more. Chain passes for a combo. Touching anything loses it.' },
};

// where the link points: this game's own address on its own site (or locally), the home address anywhere else (a portal's frame)
function base() {
  const h = location.hostname;
  return /(^|\.)berdal\.dev$|^localhost$|^127\.0\.0\.1$/.test(h) ? location.origin + location.pathname : HOME;
}

export function challengeLink({ mode, lengthSec, seedOf, pts, name }) {
  const m = (MODES[mode] || MODES.crash).letter;
  const vs = `${m}${Math.round(lengthSec)}.${(seedOf >>> 0).toString(36)}.${Math.max(0, Math.round(pts)).toString(36)}`;
  return `${base()}?vs=${vs}&by=${encodeURIComponent(String(name || '').slice(0, 16))}`;
}

// the challenge in the address, checked; null if there is none or it is broken
export function readChallenge(Q) {
  const m = /^([cn])(\d{2,3})\.([0-9a-z]{1,7})\.([0-9a-z]{1,8})$/.exec(Q.get('vs') || '');
  if (!m) return null;
  const lengthSec = +m[2], seedOf = parseInt(m[3], 36) >>> 0, pts = parseInt(m[4], 36);
  if (lengthSec < 20 || lengthSec > 300 || !(pts >= 0) || pts > 5e7) return null;
  const name = (Q.get('by') || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'A friend';
  return { mode: m[1] === 'n' ? 'nearmiss' : 'crash', lengthSec, seedOf, pts, name };
}

// the run's settings, as startRun (main.js) expects them; the start on the road comes from the seed, as for the daily challenge and parties
export function runOf(ch) {
  const g = ch.seedOf, t = MODES[ch.mode];
  return { mode: ch.mode, lengthSec: ch.lengthSec, short: t.short, but: t.but, helpText: t.helpText, title: `${t.short} · ${ch.lengthSec} seconds`,
    seedOf: g, num: 0, labelEl: 'vs ' + ch.name, launch: { k: 1 + (g % 14), ou: [-640, -330, 130, 470][(g >>> 8) % 4], laneOf: (g >>> 12) & 1 ? 1.95 : 5.45 } };
}

// sends the link: the share sheet on a phone, the clipboard otherwise; returns a message for the card ('' when shared)
export async function sendChallenge(run, pts, name) {
  let url = challengeLink({ ...run, pts, name });
  // PORTALS: their own sharing link, which opens the game on the portal with the challenge in it
  if (!ownLinks) url = await portalShareURL({ vs: new URL(url).searchParams.get('vs'), by: String(name || '').slice(0, 16) }) || '';
  const text = tr('I scored {0} in Low Sun ({1}, {2} s). Same road, same traffic: can you beat it?', fmt(pts), tr(MODES[run.mode].short), run.lengthSec);
  try { if (navigator.share) { await navigator.share(url ? { title: tr('Low Sun challenge'), text, url } : { title: tr('Low Sun challenge'), text }); return ''; } } catch (e) { if (e && e.name === 'AbortError') return ''; }
  try { await navigator.clipboard.writeText(url ? `${text}\n${url}` : text); return tr('Challenge link copied. Paste it to a friend.'); } catch { return url; }
}

export class Challenge {
  // daily: its results panel and pause flag; myName(): the player's name (the leaderboard name)
  constructor({ daily, Q, myName }) {
    this.daily = daily; this.myName = myName;
    this.pending = readChallenge(Q);
    this.current = null;
  }
  get busy() { return !!(this.pending || this.current); }

  card(html, onClick) {
    const res = this.daily.res; if (!res) return;
    res.innerHTML = `<div class="dr-card">${html}<div class="dr-msg"></div></div>`;
    this.daily.resultInfo = true;      // the game waits behind the card
    res.classList.add('on');
    res.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const msg = await onClick(b.dataset.a);
      if (typeof msg === 'string') res.querySelector('.dr-msg').textContent = msg;
    };
    setTimeout(() => res.querySelector('button.dr-go')?.focus({ preventScroll: true }), 60);
  }

  // the link was opened: who sent it, the target, accept or not
  intro(start, cancel) {
    const ch = this.pending; if (!ch) return;
    const t = MODES[ch.mode];
    this.card(`
      <div class="dr-k">Challenge · ${t.short} · ${ch.lengthSec} s</div>
      <div class="dr-s">${fmt(ch.pts)}</div>
      <div class="dr-r">${esc(ch.name)} scored this. Same road, same traffic: can you beat it?</div>
      <div class="dr-l"><div><span>Mode</span><b>${t.short}</b></div><div><span>Time</span><b>${ch.lengthSec} seconds</b></div><div><span>Goal</span><b>${esc(t.but)}</b></div></div>
      <div class="dr-b" style="margin-top:16px"><button data-a="no">Not now</button><button data-a="go" class="dr-go">Accept</button></div>`,
    (a) => {
      this.daily.hideResult();
      // the challenge leaves the address (a reload is then a normal game)
      try { const u = new URL(location.href); u.searchParams.delete('vs'); u.searchParams.delete('by'); history.replaceState(null, '', u.pathname + u.search + u.hash); } catch { /* nothing */ }
      if (a === 'go') { this.current = this.pending; this.pending = null; start(runOf(this.current)); }
      else { this.pending = null; cancel(); }
    });
  }

  // the end of the challenge run: who won, send yours back, try again
  result(pts, P, again, done) {
    const ch = this.current; if (!ch) return;
    const won = pts > ch.pts, tie = Math.round(pts) === Math.round(ch.pts), t = MODES[ch.mode];
    const lineList = ch.mode === 'nearmiss'
      ? [['Near misses', P.nm || 0], ['Best combo', '×' + Math.min(10, P.combo || 0)]]
      : [['Cars wrecked', P.carList || 0], ['Things smashed', P.objects || 0]];
    this.card(`
      <div class="dr-k">Challenge · ${t.short} · vs ${esc(ch.name)}</div>
      <div class="dr-s">${fmt(pts)}</div>
      <div class="dr-r">${tie ? `A tie with ${esc(ch.name)}!` : won ? `You beat ${esc(ch.name)} (${fmt(ch.pts)})!` : `${esc(ch.name)} wins with ${fmt(ch.pts)}.`}</div>
      <div class="dr-l">${lineList.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
      <button data-a="back" class="dr-vs">${won ? 'Send it back: beat that' : 'Challenge a friend'}</button>
      <div class="dr-b"><button data-a="again">Try again</button><button data-a="done" class="dr-go">Done</button></div>`,
    async (a) => {
      if (a === 'back') return sendChallenge(runOf(ch), pts, this.myName());
      this.daily.hideResult();
      if (a === 'again') again(runOf(ch)); else { this.current = null; done(); }
    });
  }
}
