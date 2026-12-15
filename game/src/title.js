// Low Sun: the title screen. It is in the page itself (index.html, #title) so it shows the moment the page opens, with a
// loading bar; the game loads behind it, then the demo car drives the boulevard behind the menu. "Play" (or a mode, the
// daily challenge, a party) starts the sound, shows a short loading screen while the sounds decode, then fades into the game.
// The host (main.js) gives it what it needs: the mode, the daily challenge's line, the sound's loading, and what to start.

const TIPS = [
  'Chain cars into one crash: every extra car raises the multiplier.',
  'A barrel roll scores bonus points.',
  'The handbrake (Space) swings the car round.',
  'After a crash you can still steer, brake and accelerate while the car is on its wheels.',
  'Every day the daily challenge is the same road for everyone.',
  'Challenge a friend from the daily results: same road, same traffic.',
  'Score 100,000 in one Crash run to unlock the Saloon.',
  'Near Miss: pass cars as close as you can without touching them.',
  'Photo mode (P) freezes the action for a picture.',
  'The radio has three stations: T switches between them.',
];
// what each mode is, shown under the mode buttons (on hover, focus, or the one chosen); the same words as the pause menu's
const MODE_TXT = {
  cruise: 'Just drive the coast. Radio on, no score, traffic keeps its distance.',
  crash: 'Smash into traffic, chain wrecks, barrel-roll for bonus points.',
  nearmiss: 'Thread through traffic at speed. Closer is better. Touch nothing.',
};
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Title {
  constructor({ host, isTouch }) {
    this.host = host; this.isTouch = isTouch;
    this.el = document.getElementById('title');
    this.on = !!this.el;
    this.ready = false; this.starting = false; this.prog = 0.35;      // the code has loaded: about a third of the way
    if (!this.on) return;
    document.documentElement.classList.add('titling');
    this.bar = this.el.querySelector('.tt-bar i'); this.lbl = this.el.querySelector('.tt-lt'); this.menu = this.el.querySelector('.tt-menu');
    this.el.classList.remove('ld0');      // (the bar stops sweeping: it now shows real progress)
    this.setProgress(this.prog, 'Loading the coast…');
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el.addEventListener('click', (e) => this.onClick(e));
    // a mode under the pointer (or the keyboard focus) says what it is; leaving it brings back the chosen one's line
    const say = (k) => { const p = this.menu.querySelector('.tt-md'); if (p) p.textContent = MODE_TXT[k] || ''; };
    const modeOf = (e) => e.target.closest && e.target.closest('[data-mode]');
    this.el.addEventListener('pointerover', (e) => { const b = modeOf(e); if (b) say(b.dataset.mode); });
    this.el.addEventListener('focusin', (e) => { const b = modeOf(e); if (b) say(b.dataset.mode); });
    this.el.addEventListener('pointerout', (e) => { const b = modeOf(e); if (b && !(e.relatedTarget && b.contains(e.relatedTarget))) say(this.chosen || this.host.mode()); });
  }

  setProgress(k, label) {
    if (!this.on) return;
    this.prog = Math.max(this.prog, Math.min(1, k));
    this.bar.style.width = `${(this.prog * 100).toFixed(1)}%`;
    if (label) this.lbl.textContent = label;
  }

  // the world is drawn and the car is in: the menu replaces the bar
  showMenu() {
    if (!this.on || this.ready) return;
    this.ready = true;
    this.setProgress(1);
    this.draw();
    setTimeout(() => { this.el.classList.add('menu'); this.menu.querySelector('.tt-play')?.focus({ preventScroll: true }); }, 250);
  }

  draw() {
    const h = this.host, d = h.dailyInfo(), m = this.chosen || h.mode(), modes = [['cruise', 'Cruise'], ['crash', 'Crash'], ['nearmiss', 'Near Miss']];
    const ch = h.challenge();
    this.menu.innerHTML = `
      ${ch ? `<button class="tt-ch" data-go="play"><small>Challenge</small><b>${esc(ch.name)}</b><span>${esc(ch.text)}</span></button>` : ''}
      <button class="tt-play" data-go="play"><b>Play</b><span class="tt-key">${this.isTouch ? '' : 'Enter'}</span></button>
      <div class="tt-modes" role="radiogroup">${modes.map(([k, t]) => `<button data-mode="${k}" class="${k === m ? 'on' : ''}" role="radio" aria-checked="${k === m}">${t}</button>`).join('')}</div>
      <p class="tt-md">${esc(MODE_TXT[m] || '')}</p>
      <button class="tt-daily" data-go="daily"><small>Daily challenge #${d.num}</small><b>${esc(d.title)}</b><span>${d.eventTitle ? esc(d.eventTitle) : ''}${d.best ? ` · <i>Your best today</i> ${esc(d.bestTxt)}` : ''}</span></button>
      <div class="tt-row"><button data-tab="garage">Garage</button><button data-go="party">Party mode</button><button data-tab="replays">Replays</button><button data-tab="settings">Settings</button></div>`;
  }

  onClick(e) {
    const b = e.target.closest('button'); if (!b || !this.ready || this.starting) return;
    if (b.dataset.mode) { this.chosen = b.dataset.mode; this.draw(); return; }      // (applied at Play: the demo drives in Crash meanwhile)
    if (b.dataset.tab) { this.host.openMenu(b.dataset.tab); return; }
    if (b.dataset.go) this.start(b.dataset.go);
  }
  // Enter / Space / a gamepad's A on the title screen
  key(k) { if (this.on && this.ready && !this.starting && (k === 'Enter' || k === ' ')) this.start('play'); }

  // what: 'play' (free play in the chosen mode), 'daily', 'party'. Called from the click itself: the sound may start.
  start(what) {
    this.starting = true;
    this.host.begin();      // sound on, tilt asked, the demo car stops
    const tip = TIPS[Math.floor(Math.random() * TIPS.length)];
    this.el.classList.add('going');
    this.menu.innerHTML = `<div class="tt-going"><div class="tt-bar"><i></i></div><span class="tt-lt">Loading sounds…</span><p class="tt-tip"><b>Tip</b> ${esc(tip)}</p></div>`;
    this.bar = this.menu.querySelector('.tt-bar i'); this.lbl = this.menu.querySelector('.tt-lt'); this.prog = 0;
    const t0 = performance.now();
    const step = () => {
      const s = this.host.soundProgress(), k = s.total ? s.done / s.total : 0, waited = performance.now() - t0;
      const soundDone = s.ready || s.failed || waited > 9000, gfx = !this.host.graphicsReady || this.host.graphicsReady();
      this.setProgress(soundDone ? (gfx ? 1 : 0.97) : k * 0.95);
      // the cars' shader still compiling (first visit after an update, some Windows drivers): it says so instead of seeming stuck
      if (soundDone && !gfx && this.lbl.dataset.w !== 'g') { this.lbl.dataset.w = 'g'; this.lbl.textContent = 'Preparing the cars…'; }
      // ready (or the sound can't load: no waiting forever), the cars can be drawn, and the bar seen for a moment
      if (soundDone && gfx && waited > 700) return this.finish(what);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // back from the pause menu: the menu again over the demo, no loading this time (everything is loaded)
  reopen() {
    if (!this.el || this.on) return;
    this.on = true; this.starting = false; this.ready = true;
    this.el.hidden = false;
    this.el.classList.remove('out', 'going');
    this.el.classList.add('menu');
    document.documentElement.classList.add('titling');
    this.draw();
    this.host.back();
    setTimeout(() => this.menu.querySelector('.tt-play')?.focus({ preventScroll: true }), 50);
  }
  finish(what) {
    this.setProgress(1, 'Ready');
    this.el.classList.add('out');
    document.documentElement.classList.remove('titling');
    setTimeout(() => { this.on = false; this.el.hidden = true; }, 650);      // (kept: the pause menu's "Title screen" brings it back)
    this.host.go(what, this.chosen);
  }
}
