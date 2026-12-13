// Crash mode points. Each impact scores by its violence; each extra car caught in the same streak
// raises the multiplier; rolls give a bonus. The streak is banked when everything calms down, then we start again.
// The crash module reports through crash.onImpact(A, B, violence, proche); everything else is read here.

const fmt = (n) => Math.round(n).toLocaleString('en-US');
// PORTALS: on its own site the game asks its leaderboard with a relative address; anywhere else (a game portal), the full one
const API = /(^|\.)berdal\.dev$/.test(location.hostname) ? 'api/scores' : 'https://low-sun.berdal.dev/game/api/scores';
// >>> NEAR MISS Near Miss mode: you score by grazing cars at speed; the slightest contact loses the current streak
const CLES_TOP = { crash: 'lowsun.top', nearmiss: 'lowsun.top.nm' };
const NM_ECART = 1.6, NM_CALME = 3.5;      // maximum side gap (m) between the car bodies; streak banked after 3.5 s without a near miss
// <<< NEAR MISS

export class Score {
  constructor({ crash, hud = true }) {
    this.crash = crash;
    this.total = 0; this.vu = 0;                 // banked total, shown total (which catches up with it)
    this.seriesOf = null;                           // { pts, autos: Set, chocs, tours, calme, max }
    this.record = 0; this.bestOne = 0;
    this.roll0 = null; this.rollAcc = 0;
    this.pop = []; this.fin = 0;
    this.nSeries = 0;
    // current game: everything restarts from zero with each destroyed car (Lovis's request)
    this.gameRun = this.newGame();
    this.remVues = 0; this.onFinish = null;
    // NEAR MISS: one leaderboard per mode; the game mode (crash or nearmiss) is set by main.js. CHALLENGE: this.daily, set by daily.js
    this.mode = 'crash'; this.daily = null; this.onDaily = null; this.tops = {};
    for (const m in CLES_TOP) { try { this.tops[m] = JSON.parse(localStorage.getItem(CLES_TOP[m]) || '[]').filter(x => x && x.s > 0).slice(0, 100); } catch { this.tops[m] = []; } }
    // world leaderboard (the online site's api/scores function): nickname kept on the device, editable in the leaderboard
    this.nameStr = '';
    try { this.nameStr = (localStorage.getItem('lowsun.nom') || '').slice(0, 12); } catch { /* nothing */ }
    if (this.nameStr.length < 2) { this.nameStr = 'DRIVER' + (100 + Math.floor(Math.random() * 900)); try { localStorage.setItem('lowsun.nom', this.nameStr); } catch { /* nothing */ } }
    // random device id: a single row per player on the world leaderboard, even if they change nickname (never shown)
    try { this.pid = localStorage.getItem('lowsun.pid') || ''; } catch { this.pid = ''; }
    if (!/^[A-Za-z0-9_-]{12,40}$/.test(this.pid)) {
      const a = new Uint8Array(12); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => { a[i] = Math.random() * 256; });
      this.pid = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('lowsun.pid', this.pid); } catch { /* nothing */ }
    }
    this.worldTops = {};      // world leaderboards already read, by name (crash, nearmiss, daily-…)
    this.online = !/^(localhost|127\.|192\.168\.)/.test(location.hostname) && location.protocol === 'https:';      // no world leaderboard locally
    this.onEvent = null;                         // (nom) : 'choc_leger', 'choc_fort', 'tonneau', 'carambolage', 'record'
    try { this.record = +localStorage.getItem('lowsun.record') || 0; } catch { /* storage unavailable */ }
    crash.onImpact = (A, B, sev, close_by) => this.impact(A, B, sev, close_by);
    this.el = hud ? { box: document.getElementById('score'), total: document.getElementById('sc-total'), seriesOf: document.getElementById('sc-serie'),
      pts: document.getElementById('sc-pts'), mult: document.getElementById('sc-mult'), info: document.getElementById('sc-info'), pop: document.getElementById('sc-pop') } : null;
    if (this.el && !this.el.box) this.el = null;
    this.tAff = 0;
  }

  get top() { return this.tops[this.mode] || this.tops.crash; }
  get mult() { return this.seriesOf ? Math.min(10, Math.max(1, this.seriesOf.nm ? this.seriesOf.n : this.seriesOf.carList.size)) : 1; }
  newGame() { return { carList: 0, objects: 0, laps: 0, seriesList: 0, max: 0, nm: 0, combo: 0, best: 9, vmax: 0 }; }
  // resets the score to zero (new race, demo, mode change)
  resetCar() { this.seriesOf = null; this.total = 0; this.vu = 0; this.pop = []; this.fin = 0; this.gameRun = this.newGame(); this.remVues = this.crash.stats.resets || 0; }

  // >>> NEAR MISS
  // Looks for cars that have just passed or been overtaken very close, at a good speed.
  watch() {
    const c = this.crash, w = c.world, p = w.p, active = this.mode === 'nearmiss' && c.on && !c.playerDyn && !c.fadePhase && !this.demo;
    for (const t of w.traffic) {
      const ds = t.s - p.s, d0 = t._nm;
      t._nm = ds;
      if (!active || t.body || d0 === undefined || (d0 > 0) === (ds > 0) || Math.abs(ds) > 10) continue;
      const vS = p.v * Math.cos(p.yaw - (p.drift2 || 0)), gap = Math.abs(t.d - p.d) - 1.88, dv = Math.abs(vS - t.cur * t.dir);      // TWO WAYS: speeds along the boulevard
      if (gap > NM_ECART || p.v < 14 || dv < 8) continue;
      this.frole(Math.max(0, gap), dv, t.dir * Math.sign(vS || 1) < 0, p.v);
    }
  }
  frole(gap, dv, faceOn, v) {
    if (!this.seriesOf) { this.seriesOf = { nm: true, pts: 0, n: 0, best: 9, calme: 0, carList: new Set(), laps: 0, max: 0 }; this.nSeries++; }
    const S = this.seriesOf;
    S.n++; S.calme = 0; S.best = Math.min(S.best, gap); S.max = Math.max(S.max, v);
    const nearTo = gap < 0.45 ? 3 : gap < 0.9 ? 2 : 1;
    const base = Math.round(25 * (dv / 10) * nearTo * (faceOn ? 1.5 : 1)) * 10, g = base * this.mult;
    S.pts += g;
    const nameStr = nearTo === 3 ? 'Razor close' : nearTo === 2 ? 'Close call' : 'Near miss';
    this.speak(faceOn ? `${nameStr} · oncoming` : nameStr, `+${fmt(g)}`);
    if (this.onNearMiss) this.onNearMiss(nearTo, S.n, faceOn, v);
  }
  // a contact: the current streak is lost
  lose(reason) {
    const S = this.seriesOf;
    if (!S || !S.nm) return;
    this.seriesOf = null;
    if (S.n > 0) this.speak(reason, `combo lost · ${fmt(S.pts)}`);
    if (S.n >= 3 && this.onLost) this.onLost(S);
  }
  // DARES, POLICE: a bonus paid straight into the game's total
  bonusPts(pts, title) {
    if (!(pts > 0) || !this.crash.on) return;
    this.total += pts; this.gameRun.bonuses = (this.gameRun.bonuses || 0) + pts;
    this.speak(title, `+${fmt(pts)}`);
  }
  // STUNT: a jump (time in the air) counts in the current streak, with its multiplier; in Near Miss, without breaking the combo
  cascade(pts, title) {
    const c = this.crash;
    if (!c.on || !(pts > 0)) return 0;
    if (!this.seriesOf) {
      this.seriesOf = this.mode === 'nearmiss' ? { nm: true, pts: 0, n: 0, best: 9, calme: 0, carList: new Set(), laps: 0, max: 0 } : { pts: 0, carList: new Set(), chocs: 0, laps: 0, calme: 0, max: 0, objects: 0 };
      this.nSeries++; this.tonesSeen = c.stats.barrelRolls || 0;
    }
    const S = this.seriesOf, g = Math.round(pts * this.mult);
    S.pts += g; S.calme = 0; S.jumps = (S.jumps || 0) + 1;
    this.gameRun.jumps = (this.gameRun.jumps || 0) + 1;
    this.speak(title, `+${fmt(g)}`);
    return g;
  }
  // <<< NEAR MISS

  impact(A, B, sev, close_by) {
    const c = this.crash;
    if (!c.on) return;
    const pb = c.pb, joueur = A === pb || B === pb;
    // POINTS: a car touched by the player (even a light clip) is "launched" for 25 s: everything it hits counts,
    // and what it hits is launched in turn (chain reaction). Marked before the threshold: a small knock that sends it spinning counts.
    const now = performance.now(), frais = (X) => X && X !== pb && X.perPlayer && now - X.perPlayer < 25000;
    if (joueur || frais(A) || frais(B)) { if (A && A !== pb) A.perPlayer = now; if (B && B !== pb) B.perPlayer = now; }
    if (sev < 1.2) return;
    if (this.mode === 'nearmiss') { if (joueur) this.lose(sev > 9 ? 'Crash' : 'Contact'); return; }
    // POINTS: only what the player set in motion counts. A car they hit is "launched" (parJoueur), and so are the ones it
    // hits in turn (chain reaction). Two cars clipping each other without them, at the junction or further on: nothing.
    void close_by;
    if (!(A && A.perPlayer === now) && !(B && B.perPlayer === now) && !joueur) return;      // nothing to do with the player
    // a streak opens on a player impact, or on an impact by a car they launched (even after their own impact was banked)
    if (!this.seriesOf) {
      this.seriesOf = { pts: 0, carList: new Set(), chocs: 0, laps: 0, calme: 0, max: 0 };
      this.tonesSeen = c.stats.barrelRolls || 0;
      this.nSeries++;
    }
    const S = this.seriesOf;
    S.calme = 0; S.chocs++; S.max = Math.max(S.max, sev);
    let news = 0;
    for (const X of [A, B]) if (X && X !== pb && !S.carList.has(X)) { S.carList.add(X); news++; }
    const m = this.mult;
    const base = Math.round(40 * Math.pow(sev, 1.5) / 10) * 10;
    let gain = base * m;
    if (news) {
      gain += 1000 * S.carList.size * news;
      if (S.carList.size >= 2) this.speak(`${S.carList.size} cars`, `×${m}`);
      if (S.carList.size === 3 && this.onEvent) this.onEvent('carambolage');
    }
    S.pts += gain;
    if (sev > 22 && joueur) this.speak('Big hit', `+${fmt(base * m)}`);
    if (joueur && this.onEvent) this.onEvent(sev > 16 ? 'choc_fort' : (sev < 7 ? 'choc_leger' : ''));
  }

  // A scenery object or a pedestrian is hit: it counts in the current streak (or opens one), with the multiplier.
  smash(pts, label) {
    const c = this.crash;
    if (!c.on || !(pts > 0)) return 0;
    // POINTS: broken by a wreck the player didn't launch, it doesn't count; by a launched wreck, it counts in the open streak
    const parapet = this.author;
    if (parapet && parapet !== c.pb && !(parapet.perPlayer && performance.now() - parapet.perPlayer < 25000)) return 0;      // wreck launched by the player less than 25 s ago
    if (this.mode === 'nearmiss') { if (!parapet) this.lose('Contact'); return 0; }      // NEAR MISS: knocking over scenery counts as touching
    if (!this.seriesOf) { this.seriesOf = { pts: 0, carList: new Set(), chocs: 0, laps: 0, calme: 0, max: 0, objects: 0 }; this.nSeries++; this.tonesSeen = c.stats.barrelRolls || 0; }
    const S = this.seriesOf, g = Math.round(pts * this.mult);
    S.calme = 0; S.objects = (S.objects || 0) + 1; S.pts += g;
    if (label) this.speak(label, `+${fmt(g)}`);
    return g;
  }

  speak(title, detail) {
    this.pop.push({ title, detail, t: 0 });
    if (this.pop.length > 3) this.pop.shift();
  }

  // real dt (not the game's slowed time)
  frame(dt) {
    const c = this.crash, S = this.seriesOf;
    this.watch();      // NEAR MISS
    if (S && S.nm) { S.calme += dt; if (S.calme > NM_CALME) this.absorb(); }
    else if (S) {
      // rolls: each car that flips over near the player (crash module counter)
      const nt = c.stats.barrelRolls || 0;
      if (this.tonesSeen === undefined) this.tonesSeen = nt;
      while (this.tonesSeen < nt) {
        this.tonesSeen++; S.laps++;
        const g = 1500 * this.mult; S.pts += g; S.calme = 0;
        this.speak(S.laps > 1 ? `${S.laps} barrel rolls` : 'Barrel roll', `+${fmt(g)}`);
        if (S.laps === 1 && this.onEvent) this.onEvent('tonneau');
      }
      S.calme += dt;
      if (S.calme > 2.4 && !c.playerDyn) this.absorb();
    }
    // the car has just been put back on the road: the game is over
    const rem = c.stats.resets || 0;
    // CHALLENGE: during the daily challenge, a destroyed car doesn't end the game (the timer does)
    if (rem !== this.remVues) { this.remVues = rem; if (this.daily) { if (this.seriesOf && !this.seriesOf.nm) this.absorb(); else this.seriesOf = null; } else this.gameOver(); }
    for (const p of this.pop) p.t += dt;
    while (this.pop.length && this.pop[0].t > 2.2) this.pop.shift();
    if (this.fin > 0) this.fin -= dt;
    this.vu += (this.total - this.vu) * (1 - Math.exp(-dt * 5));
    if (this.total - this.vu < 6) this.vu = this.total;
    this.tAff -= dt;
    if (this.el && this.tAff <= 0) { this.tAff = 0.05; this.showMsg(); }
  }

  absorb() {
    const S = this.seriesOf;
    this.seriesOf = null; this.roll0 = null; this.rollAcc = 0;
    if (!S || S.pts <= 0) return;
    this.total += S.pts;
    const P = this.gameRun; P.carList += S.carList.size; P.objects += S.objects || 0; P.laps += S.laps; P.seriesList++;
    if (S.nm) { P.nm += S.n; P.combo = Math.max(P.combo, S.n); P.best = Math.min(P.best, S.best); P.vmax = Math.max(P.vmax, S.max); } else P.max = Math.max(P.max, S.max);
    if (this.onBank) this.onBank(S);
    this.lastOne = S; this.fin = 2.6;
    this.bestOne = Math.max(this.bestOne, S.pts);
    if (S.pts > this.record) { this.record = S.pts; try { localStorage.setItem('lowsun.record', String(S.pts)); } catch { /* nothing */ } }
  }

  // End of game: the car is destroyed and put back on the road. The score is ranked, the tally is shown, everything restarts from zero.
  gameOver() {
    if (this.demo) { this.seriesOf = null; this.total = 0; this.vu = 0; this.gameRun = { carList: 0, objects: 0, laps: 0, seriesList: 0, max: 0 }; return; }      // DEMO: nothing is ranked
    if (this.seriesOf) this.absorb();
    const pts = Math.round(this.total), P = this.gameRun;
    // CHALLENGE: the daily challenge has its own summary (daily.js)
    if (this.daily) { this.daily = null; const D = this.onDaily; this.total = 0; this.vu = 0; this.gameRun = this.newGame(); this.lastOne = null; this.fin = 0; if (this.el) this.el.seriesOf.classList.remove('on', 'fin'); if (D) D(pts, P); return; }
    let rank = 0;
    if (pts > 0) {
      this.top.push(this.mode === 'nearmiss' ? { s: pts, t: Date.now(), nm: P.nm, c: P.combo } : { s: pts, t: Date.now(), a: P.carList, o: P.objects });
      this.top.sort((x, y) => y.s - x.s);
      this.top.length = Math.min(this.top.length, 100);
      rank = this.top.findIndex(x => x.s === pts) + 1;
      try { localStorage.setItem(CLES_TOP[this.mode] || CLES_TOP.crash, JSON.stringify(this.top)); } catch { /* storage unavailable */ }
    }
    const f = document.getElementById('fin');
    if (f && pts > 0 && this.el) {
      const lineList = [];
      if (P.carList) lineList.push([P.carList > 1 ? 'Cars wrecked' : 'Car wrecked', P.carList]);
      if (P.objects) lineList.push(['Things smashed', P.objects]);
      if (P.laps) lineList.push([P.laps > 1 ? 'Barrel rolls' : 'Barrel roll', P.laps]);
      if (P.max > 0) lineList.push(['Biggest hit', Math.round(P.max * 3.6) + ' km/h']);
      if (P.nm) { lineList.length = 0; lineList.push(['Near misses', P.nm], ['Best combo', '×' + Math.min(10, P.combo) + (P.combo > 10 ? ` (${P.combo})` : '')], ['Closest pass', Math.round(P.best * 100) + ' cm'], ['Top speed', Math.round(P.vmax * 3.6) + ' km/h']); }
      f.innerHTML = '<div class="t">' + (this.mode === 'nearmiss' ? 'Near Miss · run over' : 'Run over') + '</div><div class="s"></div><div class="r"></div><div class="l"></div>';
      f.querySelector('.s').textContent = fmt(pts);
      f.querySelector('.r').textContent = rank ? (rank === 1 ? 'New best run' : `#${rank} of your top ${this.top.length}`) : '';
      const l = f.querySelector('.l');
      for (const [k, v] of lineList) { const d = document.createElement('div'); d.innerHTML = '<span></span><b></b>'; d.firstChild.textContent = k; d.lastChild.textContent = v; l.appendChild(d); }
      f.classList.add('on'); clearTimeout(this.tEnd); this.tEnd = setTimeout(() => f.classList.remove('on'), 5200);
      const rankLine = f.querySelector('.r'), local = rankLine.textContent;
      this.send(pts, this.mode === 'nearmiss' ? P.nm : P.carList, this.mode === 'nearmiss' ? 'nearmiss' : 'crash').then((j) => { if (j && j.rang) rankLine.textContent = `New best · World #${j.rang} · ${this.nameStr}`; else if (j && j.moi) rankLine.textContent = `Your best: World #${j.moi}`; else if (j) rankLine.textContent = local + ' · not in the world top 100 yet'; });
    }
    this.lastOne = null; this.fin = 0;
    if (this.el) this.el.seriesOf.classList.remove('on', 'fin');
    this.total = 0; this.vu = 0; this.gameRun = this.newGame();
    if (this.onFinish) this.onFinish(pts, rank);
    if (this.onEvent && rank === 1 && pts > 0) this.onEvent('record');
  }

  // Sends a game to the world leaderboard; with no network or outside the online site, we stay on the device's leaderboard.
  // board: crash (default), nearmiss, daily-YYYY-MM-DD; c: cars (crash) or near misses (nearmiss)
  async send(pts, c, board = 'crash') {
    if (!this.online) return null;
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: this.nameStr, s: pts, c, board, pid: this.pid }) });
      if (!r.ok) return null;
      const j = await r.json();
      if (j && j.top) this.worldTops[board] = j.top;
      return j;
    } catch { return null; }
  }
  async readWorld(board = 'crash', per = 'all') {
    // PERIODS: best of the day, the month, the year (the all-time leaderboard: per = 'all')
    if (per && per !== 'all') {
      if (!this.online) return null;
      const storeKey = board + '@' + per;
      try { const r = await fetch(API + '?board=' + encodeURIComponent(board) + '&period=' + per + '&pid=' + encodeURIComponent(this.pid)); if (!r.ok) return null; const j = await r.json(); return (this.worldTops[storeKey] = j.top || []); } catch { return null; }
    }
    if (!this.online) return null;
    try { const r = await fetch(API + '?board=' + encodeURIComponent(board) + '&pid=' + encodeURIComponent(this.pid)); if (!r.ok) return null; const j = await r.json(); return (this.worldTops[board] = j.top || []); } catch { return null; }
  }
  get monde() { return this.worldTops.crash || null; }

  // Leaderboard: the 100 best games of all players (or, offline, those of this device).
  // o: { board, title, unite, local }; by default, the current mode's leaderboard (crash or Near Miss)
  leaderboard(show, o) {
    const b = document.getElementById('top');
    if (!b) return;
    const see = show === undefined ? !b.classList.contains('on') : show;
    if (see) {
      const nm = this.mode === 'nearmiss';
      o = o || (nm ? { board: 'nearmiss', title: 'Near Miss · world top 100', unitOf: 'near misses', local: this.tops.nearmiss, localTitle: 'Near Miss · top 100 on this device' }
                   : { board: 'crash', title: 'World top 100', unitOf: 'cars', local: this.tops.crash, localTitle: 'Top 100 runs on this device' });
      // PERIODS: all time / year / month / day tabs, for the crash and Near Miss leaderboards (not for a daily challenge)
      const withPeriod = this.online && (o.board === 'crash' || o.board === 'nearmiss'), per = withPeriod ? (this.period || 'all') : 'all';
      const NOMS_PER = { all: 'All time', year: 'This year', month: 'This month', day: 'Today' };
      const drawIt = (L, worldwide) => {
        b.innerHTML = '<div class="t"></div>' + (withPeriod ? '<nav class="per">' + Object.keys(NOMS_PER).map(k => `<button data-per="${k}"${k === per ? ' class="on"' : ''}>${NOMS_PER[k]}</button>`).join('') + '</nav>' : '') +
          '<div class="n"><span>Your name</span><input maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false"></div><ol></ol><div class="c">L or tap outside the list to close</div>';
        b.querySelector('.t').textContent = worldwide ? (per === 'all' ? o.title : o.title.replace('top 100', 'top 100 · ' + NOMS_PER[per].toLowerCase())) : (o.localTitle || o.title);
        for (const bt of b.querySelectorAll('.per button')) bt.addEventListener('click', (e) => { e.stopPropagation(); this.period = bt.dataset.per; this.leaderboard(true, o); });
        const inp = b.querySelector('input');
        inp.value = this.nameStr;
        for (const ev of ['keydown', 'keyup', 'pointerdown', 'touchstart']) inp.addEventListener(ev, (e) => e.stopPropagation());
        inp.addEventListener('input', () => {
          const v = inp.value.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 12);
          if (v !== inp.value) inp.value = v;
          if (v.trim().length >= 2) { this.nameStr = v.trim(); try { localStorage.setItem('lowsun.nom', this.nameStr); } catch { /* nothing */ } }
        });
        const ol = b.querySelector('ol');
        if (!L.length) { const li = document.createElement('li'); li.textContent = o.empty || (this.online ? 'No runs yet. Be the first.' : 'No run yet. Go break something.'); li.className = 'v'; ol.appendChild(li); }
        L.forEach((x) => {
          const li = document.createElement('li'), d = new Date(x.t);
          li.innerHTML = '<b></b><i></i><span></span>'; li.firstChild.textContent = fmt(x.s);
          li.children[1].textContent = worldwide ? x.n : '';
          if (worldwide && (x.moi !== undefined ? x.moi : x.n === this.nameStr)) li.className = 'moi';      // only their own row
          const k = worldwide ? x.c : (x.nm !== undefined ? x.nm : x.a);
          li.lastChild.textContent = `${k || 0} ${o.unitOf} · ${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}`;
          ol.appendChild(li);
        });
      };
      const storeKey = per === 'all' ? o.board : o.board + '@' + per, cache = this.worldTops[storeKey];
      if (cache) drawIt(cache, true); else if (per === 'all') drawIt(o.local || [], false); else drawIt([], true);
      this.readWorld(o.board, per).then((L) => { if (L && b.classList.contains('on') && document.activeElement !== b.querySelector('input')) drawIt(L, true); });
    }
    b.classList.toggle('on', see);
  }

  showMsg() {
    const e = this.el, c = this.crash, S = this.seriesOf, D = this.fin > 0 ? this.lastOne : null;
    const on = c.on;
    if (e.box.classList.contains('on') !== on) e.box.classList.toggle('on', on);
    if (!on) return;
    const t = fmt(this.vu);
    if (e.total.textContent !== t) e.total.textContent = t;
    const active = S || D;
    if (e.seriesOf.classList.contains('on') !== !!active) e.seriesOf.classList.toggle('on', !!active);
    e.seriesOf.classList.toggle('fin', !S && !!D);
    if (active) {
      const X = S || D, m = Math.min(10, Math.max(1, X.nm ? X.n : X.carList.size));
      e.pts.textContent = '+' + fmt(X.pts);
      e.mult.textContent = m > 1 ? '×' + m : '';
      const ends = [];
      if (X.nm) ends.push(X.n > 1 ? `${X.n} near misses` : X.n ? '1 near miss' : '', X.n ? `closest ${Math.round(X.best * 100)} cm` : '');
      if (X.jumps) ends.push(X.jumps > 1 ? `${X.jumps} jumps` : '1 jump');      // NEAR MISS
      if (X.carList.size) ends.push(X.carList.size > 1 ? `${X.carList.size} cars` : '1 car');
      if (X.laps) ends.push(X.laps > 1 ? `${X.laps} barrel rolls` : '1 barrel roll');
      if (X.objects) ends.push(X.objects > 1 ? `${X.objects} things smashed` : '1 thing smashed');
      e.info.textContent = ends.filter(Boolean).join(' · ');
    }
    const p = this.pop[this.pop.length - 1];
    const txt = p ? `${p.title} ${p.detail}` : '';
    if (e.pop.textContent !== txt) { e.pop.textContent = txt; e.pop.classList.remove('on'); void e.pop.offsetWidth; if (txt) e.pop.classList.add('on'); }
  }

  stateOf() {
    const S = this.seriesOf;
    return { total: this.total, seriesOf: S ? S.pts : 0, mult: this.mult, carList: S ? S.carList.size : 0, laps: S ? S.laps : 0, seriesList: this.nSeries, bestOne: this.bestOne, record: this.record };
  }
}
