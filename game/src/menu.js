// Low Sun: the pause menu (Esc). Three tabs: Play (modes, daily challenge, photo mode), Replays (the gallery), Settings.
// The menu doesn't know the game: the host gives it its actions (host.*) and the gallery draws itself in its tab.

import { RUBRIQUES } from './settings.js';
import { UPDATES } from './notes.js';
import { fullscreen, fsAvailable } from './tactile.js';
import { appState, installer, onAppChange } from './appli.js';
import { PEINTURES, BANDES } from './garage.js';
import { LANGS } from './i18n.js';
import { ownLinks } from './portal.js';
import { BODIES } from './unlocks.js';
// NOTES: the last update note read (localStorage); as long as it isn't the latest, a badge flags what's new
const NOTES_CLE = 'lowsun.notesVues';
const notesVues = () => { try { return localStorage.getItem(NOTES_CLE); } catch (e) { return null; } };

const OPTS = {
  preset: [['minimum', 'Min'], ['lowest', 'Lowest'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['extreme', 'Extreme']],
  scale: [[0, 'Auto'], [0.5, '50%'], [0.72, '72%'], [0.85, '85%'], [1, '100%'], [1.25, '125%'], [1.5, '150%']],
  fpsMax: [[0, 'Off'], [30, '30'], [60, '60'], [90, '90'], [120, '120'], [144, '144']],
  maxRes: [[640, '360p'], [1280, '720p'], [1920, '1080p'], [2560, '1440p'], [3840, '4K']],
  refl: [[0, 'Off'], [1, 'Low'], [2, 'Med'], [3, 'High'], [4, 'Ultra'], [5, 'Max']],
  cars: [[2, '2'], [4, '4'], [8, '8'], [14, '14'], [18, '18'], [26, '26'], [40, '40']],
  shadowDist: [[40, '40 m'], [70, '70 m'], [110, '110 m'], [170, '170 m'], [250, '250 m'], [400, '400 m'], [600, '600 m']],
  subSize: [[0.85, 'S'], [1, 'M'], [1.25, 'L'], [1.5, 'XL']],
  hud: [[0.85, 'S'], [1, 'M'], [1.2, 'L'], [1.4, 'XL']],
  station: [[0, 'Low Sun FM'], [1, 'Glitterball 98'], [2, 'After Hours']],
  touchSteer: [['auto', 'Auto'], ['tilt', 'Tilt'], ['buttons', 'Buttons'], ['swipe', 'Swipe']],
  timeOfDay: [['dawn', 'Dawn'], ['morning', 'Morning'], ['noon', 'Noon'], ['afternoon', 'Afternoon'], ['sunset', 'Sunset'], ['dusk', 'Dusk'], ['night', 'Night']],
  weather: [['clear', 'Clear'], ['cloudy', 'Cloudy'], ['overcast', 'Overcast'], ['rain', 'Rain'], ['fog', 'Fog'], ['storm', 'Storm']],
  lang: LANGS,      // LANGUAGE: the names stay in their own language
  murphy: [['quiet', 'Quiet'], ['some', 'Some'], ['normal', 'Normal'], ['chatty', 'Chatty']],
};
const NOTES = {
  minimum: 'Min: for computers with no working graphics card. Tiny resolution, no glow or blur, two detailed cars.',
  lowest: 'Lowest: light, at 720p. For very old devices or saving battery.',
  extreme: 'Extreme: renders above screen resolution (150%) with max reflections and 40 detailed cars. For high-end GPUs only.',
  low: 'Low: the fastest. For older phones and laptops.', medium: 'Medium: balanced. Good on most phones.',
  high: 'High: the full picture at a steady frame rate.', ultra: 'Ultra: full resolution, sharper reflections, more detailed traffic. Needs a strong GPU.',
  custom: 'Custom: your own mix of performance settings.',
};
const NOTES_TOUCH = {
  auto: 'Auto: tilt the phone to steer if it can, otherwise swipe. One finger accelerates, two brake.',
  tilt: 'Tilt: tilt the phone to steer. One finger accelerates, two brake; two fingers while steering hard pulls the handbrake.',
  buttons: 'Buttons: steering pad bottom left (slide your thumb), GAS, BRAKE and handbrake (HB) bottom right. Left-handed swaps the sides.',
  swipe: 'Swipe: hold one finger to accelerate and slide it sideways to steer. Two fingers brake.',
};
const MODES = [
  ['cruise', 'Cruise', 'Just drive the coast. Radio on, no score, traffic keeps its distance.'],
  ['crash', 'Crash', 'Smash into traffic, chain wrecks, barrel-roll for bonus points.'],
  ['nearmiss', 'Near Miss', 'Thread through traffic at speed. Closer is better. Touch nothing.'],
];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Menu {
  constructor({ cfg, host, visible = true }) {
    this.cfg = cfg; this.host = host;
    this.open = false; this.tab = 'play'; this.sub = 'graphics';
    this.onOpen = () => {};
    if (visible) this.build();
    cfg.onChange(() => this.sync());
    onAppChange(() => { if (this.open && this.tab === 'play') this.drawPlay(); });      // APP: the install button appears when the browser allows it
  }

  toggle(on = !this.open, tab) {
    if (!this.root) return;
    if (on && !this.open) {      // TITLE: opened from the title screen it is a plain panel: no "Paused", Back instead of Resume, no Play tab (the title has it)
      const t = !!this.host.titleOn?.();
      this.root.classList.toggle('mn-title', t);
      this.root.querySelector('footer .gx-go').textContent = t ? 'Back' : 'Resume';
      if (t && !tab && this.tab === 'play') tab = 'garage';
      if (!t && !tab && this.wasTitle) tab = 'play';      // (the first pause after the title opens on Play)
      this.wasTitle = t;
    }
    if (tab) this.show(tab);
    if (on === this.open) return;
    this.open = on;
    this.root.classList.toggle('on', on);
    this.btn.classList.toggle('on', on);
    if (on) { this.rafraichir(); setTimeout(() => this.root.querySelector('.mn-card')?.focus({ preventScroll: true }), 0); }      // focus on the card (no outline on a button); Tab leads to the tabs
    else document.getElementById('c')?.focus({ preventScroll: true });
    this.onOpen(on);
  }
  show(tab) {
    this.tab = tab;
    for (const b of this.root.querySelectorAll('.mn-tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
    for (const p of this.root.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
    this.root.classList.toggle('mn-dock', tab === 'settings');
    this.root.classList.toggle('mn-gar-on', tab === 'garage');      // GARAGE: the camera circles the car beside the panel
    this.rafraichir();
  }
  rafraichir() {
    if (!this.root || !this.open) return;
    if (this.tab === 'play') this.drawPlay();
    if (this.tab === 'garage') this.drawGarage();
    if (this.tab === 'replays' && this.host.gallery) this.host.gallery(this.root.querySelector('[data-pane="replays"] .mn-gal'));
    this.sync();
  }

  // ---------- building ----------
  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    const btn = this.btn = document.createElement('button');
    btn.id = 'menubtn'; btn.className = 'hudbtn'; btn.setAttribute('aria-label', 'Menu and settings');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.toggle(); });
    document.body.appendChild(btn);
    btn.classList.toggle('neuf', ownLinks && notesVues() !== UPDATES[0].id);      // NOTES: an update not read yet

    const root = this.root = document.createElement('div');
    root.id = 'menu'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Menu');
    root.innerHTML = `
      <div class="mn-card" tabindex="-1">
        <header>
          <div class="mn-top"><div><div class="mn-k">Paused</div><h2>Low Sun</h2></div><button class="mn-x" data-act="close" aria-label="Close"><span class="mn-xk">Esc</span><span class="mn-xt">Close</span></button></div>
          <nav class="mn-tabs" role="tablist"><button data-tab="play">Play</button><button data-tab="garage">Garage</button><button data-tab="replays">Replays</button><button data-tab="settings">Settings</button></nav>
        </header>
        <div data-pane="play"><div class="mn-play"></div></div>
        <div data-pane="garage" hidden><div class="mn-gar"></div></div>
        <div data-pane="replays" hidden>
          <section>${row('Auto-record crashes', tog('record'), 'Your crashes are saved here as short videos')}</section>
          <section class="mn-gal"></section>
        </div>
        <div data-pane="settings" hidden>
          <nav class="gx-seg mn-sub"><button data-sub="graphics">Graphics</button><button data-sub="audio">Audio</button><button data-sub="controls">Controls</button><button data-sub="access">Comfort</button></nav>
          <div data-sec="graphics">
            <section><div class="gx-seg gx-presets" data-k="preset">${OPTS.preset.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div><p class="gx-note" data-note></p></section>
            <section><h3>Performance</h3>
              ${row('Render scale', seg('scale'), 'Auto lowers it when the frame rate drops. Above 100% renders sharper than your screen')}
              ${row('Max resolution', seg('maxRes'))}
              ${row('Frame rate limit', seg('fpsMax'), 'Caps frames per second: steadier, cooler and easier on the battery. Off follows your screen')}
              ${row('Reflections', seg('refl'), 'Live environment on the paintwork. From High, the wet road also mirrors the street')}
              ${row('Detailed cars', seg('cars'), 'Nearby cars drawn in full detail')}
              ${row('Car shadows', tog('shadows'))}
              ${row('Shadow distance', seg('shadowDist'), 'How far away cars still cast shadows')}
              ${row('3D pedestrians', tog('peds'))}
              ${row('Anti-aliasing', tog('aa'))}
              ${row('Contact shadows', tog('ao'), 'Soft shadows where things meet: under the cars, around the wheels, at the foot of walls')}
              ${row('Crash-cam depth of field', tog('dof'))}
              ${row('Post effects', tog('post'), 'Bloom, sun rays and motion blur. Off is much faster on a weak computer')}
            </section>
            <section><h3>Time of day</h3>
              ${row('Time', seg('timeOfDay'))}
              ${row('Dynamic time', tog('timeCycle'), 'The sun moves on from the time you picked: a full day and night in 20 minutes')}
            </section>
            <section><h3>Weather</h3>
              ${row('Weather', seg('weather'))}
              ${row('Dynamic weather', tog('weatherCycle'), 'The weather changes by itself every few minutes, from clear skies to storms')}
            </section>
            <section><h3>Look</h3>
              ${row('Bloom', rng('bloom', 0, 2, 0.05))}
              ${row('Sun rays', rng('rays', 0, 2, 0.05))}
              ${row('Motion blur', rng('blur', 0, 2, 0.05))}
              ${row('Sharpening', rng('sharpen', 0, 2, 0.05))}
              ${row('Film grain', rng('grain', 0, 2, 0.05))}
              ${row('Chromatic aberration', tog('chroma'))}
              ${row('Vignette', tog('vignette'))}
              ${row('Raindrops on the lens', tog('lensDrops'), 'In the rain, drops land on the camera and run down; at speed the wind blows them off')}
              ${row('Field of view', rng('fov', 0.85, 1.25, 0.01))}
              ${row('Show FPS', tog('fps'))}
            </section>
          </div>
          <div data-sec="audio" hidden>
            <section><h3>Volume</h3>
              ${row('Master', rng('vol', 0, 1, 0.05))}
              ${row('Music', rng('music', 0, 1, 0.05), 'The car radio')}
              ${row('Radio station', seg('station'), 'Funk, disco or chill · T to switch')}
              ${row('Effects', rng('sfx', 0, 1, 0.05), 'Engine, road, crashes')}
              ${row('Engine', rng('engine', 0, 1.5, 0.05), 'Engine, exhaust pops and backfires, on top of Effects')}
              ${row('Murphy', rng('voice', 0, 1, 0.05), 'Your co-driver')}
            </section>
            <section><h3>Voice</h3>
              ${row('Murphy commentary', tog('voiceOn'))}
              ${row('Murphy talks', seg('murphy'), 'How often he comments')}
              ${row('Subtitles', tog('subs'))}
              ${row('Subtitle size', seg('subSize'))}
            </section>
          </div>
          <div data-sec="controls" hidden>
            <section><h3>Steering</h3>
              ${row('Steering sensitivity', rng('steer', 0.5, 1.5, 0.05), 'Keyboard, swipe and gamepad')}
              ${row('Touch steering', seg('touchSteer'), 'Phones and tablets')}
              <p class="gx-note" data-note-touch></p>
              ${row('Left-handed', tog('padLeft'), 'Buttons: pedals on the left, steering on the right')}
              ${row('Tilt sensitivity', rng('tilt', 0.5, 1.5, 0.05), 'Phones')}
              ${row('Vibration', tog('haptics'), 'Phone buzz and controller rumble on impacts')}
            </section>
            <section><h3>Keys</h3><dl class="mn-keys">
              <dt>Arrows / WASD</dt><dd>Drive</dd><dt>↓ / S</dt><dd>Brake (hold when stopped to reverse)</dd><dt>Space</dt><dd>Handbrake: steer and pull it to slide the car round</dd><dt>Enter</dt><dd>Reset the car after a crash</dd><dt>B (hold)</dt><dd>Look behind</dd><dt>C</dt><dd>Crash mode</dd><dt>N</dt><dd>Near Miss mode</dd>
              <dt>P</dt><dd>Photo mode</dd><dt>R</dt><dd>Next radio track</dd><dt>T</dt><dd>Next radio station</dd><dt>M</dt><dd>Mute</dd><dt>L</dt><dd>Top 100</dd><dt>Esc</dt><dd>This menu</dd>
            </dl></section>
          </div>
          <div data-sec="access" hidden>
            <section><h3>Motion</h3>
              ${row('Reduce motion', tog('reduceMotion'), 'No camera shake, speed blur or crash camera')}
              ${row('Camera shake', rng('shake', 0, 1.5, 0.05))}
              ${row('Crash slow motion', tog('slowmo'))}
              ${row('Cinematic crash camera', tog('crashCam'), 'Cuts to dramatic angles during big crashes')}
            </section>
            <section><h3>Display</h3>
              ${row('Language', seg('lang'), 'The game restarts in the chosen language. Murphy speaks English, for now')}
              ${row('Speedometer', tog('speedo'), 'Speed, gear and revs, bottom right')}
              ${row('Fullscreen on start', tog('autoFs'), fsAvailable() ? 'Goes fullscreen at your first tap. Button top right, or F' : 'Not offered by this browser. On iPhone: Share → Add to Home Screen')}
              ${row('HUD size', seg('hud'))}
              ${row('High-contrast HUD', tog('contrast'), 'Dark backing behind scores and text')}
            </section>
          </div>
        </div>
        <p class="mn-copy">© 2026 Berdal Productions</p>
        <footer><button data-act="reset" class="mn-reset">Reset</button><button data-act="title" class="mn-home">Title screen</button><button class="gx-go" data-act="close">Resume</button></footer>
      </div>`;
    document.body.appendChild(root);

    root.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); if (e.target !== root) return;
      if (this.tab !== 'garage') return this.toggle(false);
      // GARAGE: a drag beside the panel turns the car; a plain tap still closes
      let x0 = e.clientX, moved = 0;
      const mv = (m) => { const dx = m.clientX - x0; x0 = m.clientX; moved += Math.abs(dx); this.host.garageSpin?.(dx); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved < 6) this.toggle(false); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tab) return this.show(b.dataset.tab);
      if (b.dataset.sub) { this.sub = b.dataset.sub; return this.sync(); }
      if (b.dataset.act === 'close') return this.toggle(false);
      if (b.dataset.act === 'title') { this.toggle(false); return this.host.toTitle?.(); }      // TITLE: back to the title screen
      if (b.dataset.act === 'reset') return this.cfg.reset(RUBRIQUES[this.sub]);
      if (b.dataset.play) return this.action(b.dataset.play, b.dataset.v);
      if (b.dataset.notes) { this.notesOuvert = b.dataset.notes === 'ouvrir' ? !this.notesOuvert : this.notesOuvert; if (b.dataset.notes === 'tout') this.notesTout = !this.notesTout; this.markNotesRead(); return this.drawPlay(); }
      // UNLOCKS: a body not earned yet says how to earn it
      if (b.dataset.lock) { const n = this.root.querySelector('[data-lock-note]'); if (n) n.textContent = b.dataset.lock; return; }
      const g = b.closest('[data-k]'); if (!g) return;
      const k = g.dataset.k;
      if (g.classList.contains('gx-tog')) { this.cfg.set(k, !this.cfg.s[k]); if (k === 'autoFs') fullscreen(this.cfg.s.autoFs); return; }      // FULLSCREEN: right away (the click is the gesture the browser requires)
      const v = b.dataset.v, n = parseFloat(v);
      this.cfg.set(k, k === 'preset' || Number.isNaN(n) ? v : n);      // (settings with named choices: touchSteer)
    });
    root.addEventListener('input', (e) => { const r = e.target; if (r.type === 'range') this.cfg.set(r.dataset.k, parseFloat(r.value)); });
    root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

    // keyboard: Esc or G open and close; with the menu open, no key goes to the game
    addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'text') return;
      if (e.key === 'Escape' && this.host.escape && this.host.escape()) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if ((e.key === 'Escape' || ((e.key === 'g' || e.key === 'G') && !this.host.blocked?.())) && !e.repeat) {
        if (e.key === 'Escape' && !this.open && document.getElementById('top')?.classList.contains('on')) return;
        e.preventDefault(); e.stopImmediatePropagation(); this.toggle(); return;
      }
      if (this.open) e.stopImmediatePropagation();
    }, true);
    this.show('play');
  }

  action(a, v) {
    const h = this.host;
    if (a === 'mode') { h.setMode(v); this.toggle(false); }
    else if (a === 'daily') { this.toggle(false); h.startDaily(); }
    else if (a === 'quitdaily') { h.quitDaily(); this.drawPlay(); }
    else if (a === 'photo') { this.toggle(false); h.photo(); }
    else if (a === 'top') { this.toggle(false); h.top(); }
    else if (a === 'party') { this.toggle(false); h.party(); }
    else if (a === 'lecon') { this.toggle(false); h.lecon(); }
    else if (a === 'share') h.shareDaily();
    else if (a === 'dailytop') { this.toggle(false); h.dailyTop(); }
    else if (a === 'installer') installer().then(() => this.drawPlay());
  }

  // NOTES: the last note counts as read as soon as it is opened
  markNotesRead() {
    if (!this.notesOuvert) return;
    try { localStorage.setItem(NOTES_CLE, UPDATES[0].id); } catch (e) { /* private browsing */ }
    this.btn.classList.remove('neuf');
  }
  notesHtml() {
    if (!ownLinks) return '';      // PORTALS: the notes talk about the game's own site
    const neuf = notesVues() !== UPDATES[0].id, u = UPDATES[0];
    const itemList = (n) => `<ul>${n.items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
    return `
      <section class="mn-notes${this.notesOuvert ? ' ouvert' : ''}">
        <button class="mn-nh" data-notes="ouvrir" aria-expanded="${!!this.notesOuvert}">
          <span class="mn-k">What's new</span>${neuf ? '<i class="mn-new">New</i>' : ''}
          <b>${esc(u.title)}</b><span class="mn-nd">${esc(u.date)}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
        ${this.notesOuvert ? `${itemList(u)}
          ${this.notesTout ? UPDATES.slice(1).map(n => `<div class="mn-old"><b>${esc(n.title)}</b><span class="mn-nd">${esc(n.date)}</span>${itemList(n)}</div>`).join('') : ''}
          <button class="mn-more" data-notes="tout">${this.notesTout ? 'Hide older updates' : 'Older updates'}</button>` : ''}
      </section>`;
  }

  // APP: install the game as an app (icon, fullscreen, offline)
  appliHtml() {
    const e = appState();
    if (e === 'installee') return '';
    const txt = {
      bouton: 'Play from your home screen or desktop, fullscreen and offline.',
      ios: 'On iPhone or iPad: tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>.',
      mac: 'In Safari: <b>File → Add to Dock</b>.',
      menu: 'Use your browser’s menu: <b>Install app</b> or <b>Add to Home screen</b>. Chrome and Edge also show an install button in the address bar.',
    }[e];
    return `<section class="mn-app"><h3>Get the app</h3><p>${txt}</p>${e === 'bouton' ? '<button class="mn-btn mn-go" data-play="installer">Install Low Sun</button>' : ''}</section>`;
  }

  // GARAGE: its own tab (it made the Play tab long): body (unlocks.js), paint, stripes
  drawGarage() {
    const el = this.root.querySelector('.mn-gar'); if (!el) return;
    el.innerHTML = `
      <section class="mn-garage"><p class="mn-gi">Earn new bodies by playing; paint and stripes are yours to pick.</p>
        <div class="gx-l">Body</div>
        <div class="gx-seg mn-body" data-k="carBody">${BODIES.map((b) => { const got = !this.host.unlocks || this.host.unlocks.has(b.id); return `<button data-v="${b.id}"${got ? '' : ` class="mn-lock" data-lock="${esc(b.hint)}"`}><b>${esc(b.nameStr)}</b>${got ? '' : '<small>Locked</small>'}</button>`; }).join('')}</div>
        <p class="gx-note mn-body-n" data-lock-note></p>
        <div class="mn-gh"><span class="gx-l">Paint</span><span class="mn-cn" data-cn="carPaint"></span></div>
        <div class="gx-seg mn-swatch" data-k="carPaint">${Object.entries(PEINTURES).map(([k, p]) => `<button data-v="${k}" style="--c:${p.css}" title="${p.nameStr}" aria-label="${p.nameStr} paint"><i></i></button>`).join('')}</div>
        <div class="mn-gh"><span class="gx-l">Stripes</span><span class="mn-cn" data-cn="stripeColor"></span>${tog('stripesOn')}</div>
        <div class="gx-seg mn-swatch mn-stripes" data-k="stripeColor">${Object.entries(BANDES).map(([k, p]) => `<button data-v="${k}" style="--c:${p.css}" title="${p.nameStr}" aria-label="${p.nameStr} stripes"><i></i></button>`).join('')}</div>
        <p class="mn-spin">Drag beside the menu to turn the car.</p>
      </section>
`;
    this.sync();
  }
  drawPlay() {
    const el = this.root.querySelector('.mn-play'), h = this.host, m = h.mode(), d = h.dailyInfo();
    el.innerHTML = this.notesHtml() + `
      <section class="mn-daily">
        <div class="mn-dh"><span class="mn-k">Daily challenge #${d.num}</span><span class="mn-streak">${d.streak > 1 ? `${d.streak}-day streak` : d.streak === 1 ? '1-day streak' : ''}</span></div>
        <div class="mn-dt">${esc(d.title)}</div>
        <p class="mn-dd">${esc(d.description)}</p>
        ${d.eventTitle ? `<p class="mn-ev"><b>${esc(d.eventTitle)}</b><span>${esc(d.eventText)}</span></p>` : ''}
        <div class="mn-dr">
          <div><span>Your best today</span><b>${d.best ? d.bestTxt : '—'}</b></div>
          <div><span>Attempts</span><b>${d.tries}</b></div>
          <div><span>Next challenge</span><b>${esc(d.within)}</b></div>
        </div>
        <div class="mn-row2">
          ${d.active ? '<button class="mn-btn" data-play="quitdaily">Quit challenge</button>' : `<button class="mn-btn mn-go" data-play="daily">${d.tries ? 'Try again' : 'Play today’s challenge'}</button>`}
          <button class="mn-btn" data-play="dailytop">Today’s top</button>
          ${d.best ? '<button class="mn-btn" data-play="share">Share</button>' : ''}
        </div>
      </section>
      <section><h3>Free play</h3>
        <div class="mn-modes">${MODES.map(([k, t, s]) => `<button class="mn-mode${m === k ? ' on' : ''}" data-play="mode" data-v="${k}"><b>${t}</b><span>${s}</span>${m === k ? '<i>Playing</i>' : ''}</button>`).join('')}</div>
      </section>
      <section class="mn-cond"><h3>Time and weather</h3>
        ${seg('timeOfDay')}
        ${seg('weather')}
        <div class="mn-cond-t">${row('Dynamic time', tog('timeCycle'))}${row('Dynamic weather', tog('weatherCycle'))}</div>
      </section>
      <section><h3>With friends</h3>
        <button class="mn-mode" data-play="party"><b>Party mode</b><span>2 to 4 players pass the device. Same road, same traffic, highest score wins.</span></button>
      </section>
      ${this.appliHtml()}
      <section class="mn-row2">
        <button class="mn-btn" data-play="lecon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 9l9-5 9 5-9 5z"/><path d="M7 11v5c3 2 7 2 10 0v-5"/></svg>Driving lesson</button>
        <button class="mn-btn" data-play="photo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>Photo mode</button>
        <button class="mn-btn" data-play="top"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8"/></svg>Top 100</button>
      </section>`;
    this.sync();      // (the time, weather and garage buttons show the current setting)
  }

  sync() {
    if (!this.root) return;
    const s = this.cfg.s;
    for (const b of this.root.querySelectorAll('.mn-sub button')) b.classList.toggle('on', b.dataset.sub === this.sub);
    for (const p of this.root.querySelectorAll('[data-sec]')) p.hidden = p.dataset.sec !== this.sub;
    this.root.querySelector('.mn-reset').hidden = this.tab !== 'settings';
    this.root.querySelector('.mn-home').hidden = this.tab === 'settings' || !this.host.hasTitle?.() || !!this.host.titleOn?.();      // (not from the title itself; Settings has Reset there)
    for (const g of this.root.querySelectorAll('[data-k]')) {
      const k = g.dataset.k;
      if (g.classList.contains('gx-seg')) for (const b of g.children) { const on = String(s[k]) === b.dataset.v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); if (on) { const cn = this.root.querySelector(`[data-cn="${k}"]`); if (cn) cn.textContent = b.title; } }
      else if (g.classList.contains('gx-tog')) { g.classList.toggle('on', !!s[k]); g.setAttribute('aria-checked', !!s[k]); }
      else if (g.type === 'range') {
        g.value = s[k];
        g.style.setProperty('--p', (s[k] - g.min) / (g.max - g.min) * 100 + '%');
        const out = g.parentNode.querySelector('output');
        if (out) out.textContent = k === 'fov' ? `${Math.round(s[k] * 100)}%` : s[k] === 0 ? 'Off' : `${Math.round(s[k] * 100)}%`;
      }
    }
    const note = this.root.querySelector('[data-note]');
    if (note) note.textContent = NOTES[s.preset] || '';
    const nt = this.root.querySelector('[data-note-touch]');
    if (nt) nt.textContent = NOTES_TOUCH[s.touchSteer] || '';
    // "reduce motion" greys out the settings it replaces
    this.root.querySelector('.mn-stripes')?.classList.toggle('mn-dim', !s.stripesOn);
    for (const k of ['shake', 'crashCam', 'blur']) { const r = this.root.querySelector(`[data-k="${k}"]`)?.closest('.gx-row'); if (r) r.classList.toggle('mn-off', s.reduceMotion); }
  }
}

const seg = (k) => `<div class="gx-seg${OPTS[k].length >= 6 ? ' large' : ''}" data-k="${k}">${OPTS[k].map(([v, t]) => `<button data-v="${v}">${t}</button>`).join('')}</div>`;
const tog = (k) => `<button class="gx-tog" data-k="${k}" role="switch"><i></i></button>`;
const rng = (k, a, b, st) => `<div class="gx-rng"><input type="range" data-k="${k}" min="${a}" max="${b}" step="${st}"><output></output></div>`;
const row = (label, ctl, sub) => `<div class="gx-row"><div class="gx-l">${label}${sub ? `<small>${sub}</small>` : ''}</div>${ctl}</div>`;

const STYLE = `
.hudbtn { position: fixed; top: max(10px, env(safe-area-inset-top)); width: 38px; height: 38px; padding: 8px; border: 0; border-radius: 50%; background: rgba(0,0,0,.28); color: #fff; opacity: .6;
  touch-action: none; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.hudbtn svg { display: block; width: 100%; height: 100%; }
.hudbtn.on { opacity: 1; color: #ffff00; background: rgba(0,0,0,.45); }
#menubtn { right: calc(max(12px, env(safe-area-inset-right)) + 48px); }
/* GARAGE: colour swatches; the car behind the menu changes at once */
#menu .gx-seg.mn-body { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-bottom: 4px; }
#menu .gx-seg.mn-body button { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 9px 4px; font-size: 13px; }
#menu .gx-seg.mn-body button small { font-size: 10.5px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; opacity: .7; }
#menu .gx-seg.mn-body button.mn-lock { opacity: .55; }
#menu .mn-body-n:empty { display: none; }
#menu .gx-seg.mn-swatch { display: flex; flex-wrap: wrap; gap: 8px; padding: 2px 0 10px; background: none; box-shadow: none; }
#menu .gx-seg.mn-swatch button { flex: none; width: 34px; height: 34px; padding: 0; border-radius: 50%; background: var(--c); box-shadow: inset 0 0 0 2px rgba(255,255,255,.22); }
#menu .gx-seg.mn-swatch button.on { background: var(--c); box-shadow: 0 0 0 3px #ffff00, inset 0 0 0 2px rgba(0,0,0,.35); }
#menu .mn-garage .gx-l { margin: 4px 0 8px; }
#menu .mn-garage-b { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
#menu .mn-cond .gx-seg { margin-bottom: 8px; }
#menu .mn-cond .gx-seg button { flex: 1 0 calc(25% - 4px); }
#menu .mn-cond .gx-seg { flex-wrap: wrap; row-gap: 4px; }
#menu .mn-cond-t .gx-row { padding: 6px 0; }
#menu .mn-app p { margin: 6px 0 10px; font-size: 13px; line-height: 1.45; opacity: .85; }
#menu .mn-app p:last-child { margin-bottom: 2px; }
#menu .mn-app .mn-btn { width: 100%; }
#menubtn.neuf::after { content: ''; position: absolute; top: 5px; right: 5px; width: 8px; height: 8px; border-radius: 50%; background: #ffff00; box-shadow: 0 0 0 2px rgba(0,0,0,.45); }
#menu .mn-notes { padding-top: 10px; padding-bottom: 10px; }
#menu .mn-nh { width: 100%; display: grid; grid-template-columns: auto auto 1fr auto auto; align-items: center; gap: 4px 8px; border: 0; background: none; padding: 4px 0; text-align: left; color: inherit; }
#menu .mn-nh .mn-k { grid-column: 1; }
#menu .mn-nh .mn-new { grid-column: 2; font-style: normal; font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #100d0a; background: #ffff00; border-radius: 4px; padding: 2px 5px; }
#menu .mn-nh b { grid-column: 1 / 4; grid-row: 2; font-size: 15px; font-weight: 600; }
#menu .mn-nh .mn-nd, #menu .mn-old .mn-nd { font-size: 12px; opacity: .55; }
#menu .mn-nh .mn-nd { grid-column: 4; grid-row: 2; }
#menu .mn-nh svg { grid-column: 5; grid-row: 1 / 3; width: 18px; height: 18px; opacity: .6; transition: transform .2s; }
#menu .mn-notes.ouvert .mn-nh svg { transform: rotate(180deg); }
#menu .mn-notes ul { margin: 8px 0 4px; padding-left: 18px; font-size: 13px; line-height: 1.45; opacity: .88; }
#menu .mn-notes li + li { margin-top: 4px; }
#menu .mn-old { margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.08); }
#menu .mn-old b { font-size: 14px; font-weight: 600; margin-right: 8px; }
#menu .mn-more { border: 0; background: none; padding: 6px 0 2px; font-size: 13px; font-weight: 600; color: #ffff00; opacity: .85; }
#menu .mn-more:hover { opacity: 1; }
html.framed .hudbtn { top: calc(max(10px, env(safe-area-inset-top)) + 70px); }
#menu { position: fixed; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center; padding: max(16px, env(safe-area-inset-top)) 14px max(16px, env(safe-area-inset-bottom));
  background: rgba(0,0,0,.42); opacity: 0; visibility: hidden; transition: opacity .22s, visibility 0s .22s, background .3s;
  font-family: Focal, system-ui, sans-serif; color: #fff; -webkit-user-select: none; user-select: none; }
#menu.on { opacity: 1; visibility: visible; transition: opacity .22s, background .3s; }
#menu .mn-card { width: min(100%, 480px); max-height: 100%; overflow: auto; overflow-x: hidden; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; border-radius: 16px;
  background: rgba(12,10,8,.76); backdrop-filter: blur(18px) saturate(1.2); -webkit-backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 0 0 1px rgba(255,255,255,.10) inset, 0 24px 60px rgba(0,0,0,.45); transform: translateY(10px) scale(.985); transition: transform .28s cubic-bezier(.2,.8,.2,1); scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.25) transparent; }
#menu.on .mn-card { transform: none; }
/* PERFORMANCE: on phones and tablets a lighter glass (a wide blur over the 3D picture is costly), a little more opaque instead */
html.touch-ui #menu .mn-card { background: rgba(12,10,8,.86); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
#menu .mn-card:focus { outline: none; }
#menu header { position: sticky; top: 0; z-index: 3; padding: 18px 20px 10px; background: #100d0a; box-shadow: 0 1px 0 rgba(255,255,255,.08); }
#menu .mn-top { display: flex; align-items: flex-end; justify-content: space-between; margin-bottom: 14px; }
#menu .mn-k { font-size: 11px; font-weight: 500; letter-spacing: .22em; text-transform: uppercase; color: #ffff00; opacity: .9; }
#menu h2 { margin: 2px 0 0; font-size: 26px; font-weight: 600; letter-spacing: .01em; line-height: 1; }
#menu h3 { margin: 0 0 6px; font-size: 11px; font-weight: 500; letter-spacing: .2em; text-transform: uppercase; opacity: .55; }
#menu section { padding: 14px 20px; }
#menu section + section { border-top: 1px solid rgba(255,255,255,.08); }
#menu button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
#menu button:focus-visible, #menu input:focus-visible { outline: 2px solid #ffff00; outline-offset: 2px; }
#menu [hidden] { display: none !important; }
#menu .mn-x { border: 0; border-radius: 8px; padding: 6px 9px; background: rgba(255,255,255,.08); font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; opacity: .75; }
#menu .mn-x:hover { opacity: 1; background: rgba(255,255,255,.14); }
#menu .mn-xt, html.touch-ui #menu .mn-xk { display: none; }      /* a touch screen has no Esc key: the button says Close */
html.touch-ui #menu .mn-xt { display: inline; }
#menu .mn-tabs { display: flex; gap: 20px; overflow-x: auto; scrollbar-width: none; }
#menu .mn-tabs::-webkit-scrollbar { display: none; }
#menu .mn-gi { margin: 0 0 12px; font-size: 13px; opacity: .75; }
@media (max-width: 430px) { #menu .mn-tabs { gap: 13px; } #menu .mn-tabs button { font-size: 14px; } }
#menu .mn-tabs button { position: relative; flex: none; white-space: nowrap; border: 0; background: none; padding: 6px 0 8px; font-size: 15px; font-weight: 600; letter-spacing: .02em; opacity: .5; }
#menu .mn-tabs button:hover { opacity: .85; }
#menu .mn-tabs button.on { opacity: 1; }
#menu .mn-tabs button.on::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; border-radius: 1px; background: #ffff00; }
#menu .mn-sub { display: flex; margin: 14px 20px 0; }
#menu .mn-sub button { flex: 1 1 auto; padding: 9px 6px; font-size: 13px; white-space: nowrap; }      /* LANGUAGE: each tab as wide as its word ("Steuerung", "Commandes") */
@media (max-width: 400px) { #menu .mn-sub button { padding: 9px 4px; font-size: 12px; } }
#menu .gx-note { margin: 10px 2px 0; min-height: 1.3em; font-size: 13px; line-height: 1.35; opacity: .7; }
#menu .gx-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; min-height: 44px; padding: 3px 0; transition: opacity .2s; }
/* a row of six choices or more goes under its title, full width (no more title squashed word by word, no more button overflowing) */
#menu .gx-row:has(.gx-seg.large) { flex-direction: column; align-items: stretch; gap: 8px; padding: 8px 0 6px; }
#menu .gx-seg.large { display: flex; width: 100%; box-sizing: border-box; }
#menu .gx-seg.large button { flex: 1; min-width: 0; padding: 7px 2px; white-space: nowrap; }
#menu .gx-l { flex: 1 1 auto; min-width: 0; }
#menu .gx-row.mn-off { opacity: .35; pointer-events: none; }
#menu .gx-l { font-size: 14.5px; font-weight: 500; line-height: 1.2; }
#menu .gx-l small { display: block; margin-top: 2px; font-size: 11.5px; font-weight: 400; opacity: .5; }
#menu .gx-seg { display: inline-flex; flex-shrink: 0; padding: 3px; gap: 2px; border-radius: 10px; background: rgba(255,255,255,.07); box-shadow: 0 0 0 1px rgba(255,255,255,.06) inset; }
#menu .gx-seg button { border: 0; border-radius: 7px; min-width: 38px; padding: 7px 8px; background: transparent; font-size: 12.5px; font-weight: 600; letter-spacing: .02em; opacity: .62; transition: background .15s, color .15s, opacity .15s; font-variant-numeric: tabular-nums; }
#menu .gx-seg button:hover { opacity: 1; }
#menu .gx-seg button.on { background: #ffff00; color: #111; opacity: 1; }
#menu .gx-presets { display: flex; width: 100%; box-sizing: border-box; padding: 4px; border-radius: 12px; }
#menu .gx-presets button { flex: 1; min-width: 0; padding: 11px 2px; font-size: 13px; letter-spacing: .02em; }
@media (max-width: 560px) { #menu .gx-presets { flex-wrap: wrap; row-gap: 4px; } #menu .gx-presets button { flex: 1 0 calc(25% - 4px); } }
@media (max-width: 560px) { #menu .gx-seg[data-k="timeOfDay"], #menu .gx-seg[data-k="weather"] { flex-wrap: wrap; row-gap: 4px; } #menu .gx-seg[data-k="timeOfDay"] button { flex: 1 0 calc(25% - 4px); } #menu .gx-seg[data-k="weather"] button { flex: 1 0 calc(33% - 4px); } }      /* seven times: two rows */      /* seven presets: two rows on a phone */
#menu .gx-tog { position: relative; flex-shrink: 0; width: 46px; height: 28px; border: 0; border-radius: 14px; padding: 0; background: rgba(255,255,255,.16); transition: background .18s; }
#menu .gx-tog i { position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.35); transition: transform .2s cubic-bezier(.3,.7,.3,1.2); }
#menu .gx-tog.on { background: #ffff00; }
#menu .gx-tog.on i { transform: translateX(18px); background: #111; }
#menu .gx-rng { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
#menu .gx-rng output { width: 3.2em; text-align: right; font-size: 12.5px; font-weight: 600; opacity: .8; font-variant-numeric: tabular-nums; }
#menu input[type=range], #photo input[type=range] { -webkit-appearance: none; appearance: none; width: 150px; height: 28px; margin: 0; background: transparent; cursor: pointer; touch-action: pan-y; }
#menu input[type=range]::-webkit-slider-runnable-track, #photo input[type=range]::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, #ffff00 var(--p, 50%), rgba(255,255,255,.18) var(--p, 50%)); }
#menu input[type=range]::-moz-range-track, #photo input[type=range]::-moz-range-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, #ffff00 var(--p, 50%), rgba(255,255,255,.18) var(--p, 50%)); }
#menu input[type=range]::-webkit-slider-thumb, #photo input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -7px; border-radius: 50%; background: #fff; box-shadow: 0 1px 5px rgba(0,0,0,.4); }
#menu input[type=range]::-moz-range-thumb, #photo input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border: 0; border-radius: 50%; background: #fff; box-shadow: 0 1px 5px rgba(0,0,0,.4); }
#menu footer { position: sticky; bottom: 0; z-index: 3; display: flex; gap: 10px; padding: 12px 20px 18px; background: #100d0a; box-shadow: 0 -1px 0 rgba(255,255,255,.08); }
#menu footer button { flex: 1; border: 0; border-radius: 10px; padding: 12px; background: #2a2724; font-size: 14px; font-weight: 600; letter-spacing: .04em; }
#menu footer button:hover { background: #36322e; }
#menu .gx-go, #menu .mn-go { background: #ffff00 !important; color: #111; }
#menu footer .gx-go { flex: 2; }
#menu .mn-copy { margin: 4px 20px 14px; text-align: center; font-size: 11px; letter-spacing: .08em; opacity: .45; }
#menu .mn-daily { background: linear-gradient(135deg, rgba(255,190,90,.16), rgba(255,255,0,.04) 60%, transparent); }
/* EVENTS the week's theme under the daily challenge */
#menu .mn-ev { display: flex; flex-direction: column; gap: 2px; margin: 10px 0 0; padding: 9px 12px; border-radius: 10px; background: rgba(255,255,0,.08); box-shadow: inset 0 0 0 1px rgba(255,255,0,.3); font-size: 13px; line-height: 1.35; }
#menu .mn-ev b { color: #ffff00; font-size: 11px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
#menu .mn-dh { display: flex; justify-content: space-between; align-items: baseline; }
#menu .mn-streak { font-size: 13px; font-weight: 600; }
#menu .mn-dt { margin-top: 6px; font-size: 22px; font-weight: 600; line-height: 1.1; }
#menu .mn-dd { margin: 6px 0 12px; font-size: 13.5px; line-height: 1.4; opacity: .75; }
#menu .mn-dr { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
#menu .mn-dr div { padding: 8px 10px; border-radius: 10px; background: rgba(255,255,255,.06); }
#menu .mn-dr span { display: block; font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; opacity: .55; }
#menu .mn-dr b { display: block; margin-top: 3px; font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
#menu .mn-row2 { display: flex; flex-wrap: wrap; gap: 10px; }
#menu .mn-row2 .mn-btn { min-width: 40%; }
#menu .mn-btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 10px; padding: 12px 10px; background: rgba(255,255,255,.09); font-size: 14px; font-weight: 600; letter-spacing: .02em; }
#menu .mn-btn:hover { background: rgba(255,255,255,.15); }
#menu .mn-btn svg { width: 18px; height: 18px; }
#menu .mn-modes { display: grid; gap: 8px; }
#menu .mn-mode { position: relative; display: block; text-align: left; border: 0; border-radius: 12px; padding: 12px 14px; background: rgba(255,255,255,.06); box-shadow: 0 0 0 1px rgba(255,255,255,.06) inset; transition: background .15s; }
#menu .mn-mode:hover { background: rgba(255,255,255,.11); }
#menu .mn-mode b { display: block; font-size: 16px; font-weight: 600; }
#menu .mn-mode span { display: block; margin-top: 3px; padding-right: 70px; font-size: 12.5px; line-height: 1.35; opacity: .65; }
#menu .mn-mode i { position: absolute; top: 12px; right: 14px; font-style: normal; font-size: 10.5px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: #ffff00; }
#menu .mn-mode.on { box-shadow: 0 0 0 1.5px #ffff00 inset; }
#menu .mn-keys { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 4px 0 0; font-size: 13.5px; }
#menu .mn-keys dt { font-weight: 600; color: #ffff00; }
#menu .mn-keys dd { margin: 0; opacity: .75; }
/* phone in landscape: little height. Title, tabs and Esc on a single line, thinner footer, wider card: the content
   keeps its room (before, barely 150 px were left between the header and the footer) */
@media (orientation: landscape) and (max-height: 520px) {
  #menu { padding: max(8px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(8px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left)); }
  #menu .mn-card { width: min(100%, 640px); border-radius: 14px; }
  #menu header { display: grid; grid-template-columns: auto 1fr auto; align-items: center; column-gap: 22px; padding: 8px 16px; }
  #menu .mn-top { display: contents; }
  #menu .mn-top .mn-k { display: none; }
  #menu h2 { font-size: 20px; margin: 0; }
  #menu .mn-tabs { grid-column: 2; grid-row: 1; gap: 18px; }
  #menu .mn-tabs button { padding: 6px 0; font-size: 14px; }
  #menu .mn-x { grid-column: 3; grid-row: 1; }
  #menu section { padding: 10px 16px; }
  #menu .mn-sub { margin: 10px 16px 0; }
  #menu footer { padding: 8px 16px 10px; }
  #menu footer button { padding: 9px; }
}
@media (min-width: 900px) {
  #menu.mn-dock { justify-content: flex-start; padding-left: max(24px, env(safe-area-inset-left)); background: linear-gradient(90deg, rgba(0,0,0,.38), rgba(0,0,0,0) 540px); }
}
@media (max-width: 440px) {
  #menu .gx-row { flex-wrap: wrap; gap: 6px 14px; padding: 6px 0; }
  #menu .gx-row > .gx-seg { margin-left: auto; }
  #menu input[type=range] { width: 120px; }
  #menu .gx-seg button { min-width: 34px; padding: 7px 6px; }
  #menu .mn-dr b { font-size: 13.5px; }
}

/* LOOK: like the title screen. A panel down the left side over a soft shade, the game in view on the right;
   big heavy title, the yellow button as on the title */
#menu { justify-content: flex-start; align-items: stretch; padding: 0; background: linear-gradient(90deg, rgba(10,6,14,.6) 0%, rgba(10,6,14,.3) 520px, rgba(10,6,14,0) 860px); }
#menu.mn-dock { padding: 0; background: linear-gradient(90deg, rgba(10,6,14,.6) 0%, rgba(10,6,14,.3) 520px, rgba(10,6,14,0) 860px); }
#menu .mn-card { width: min(100%, 470px); height: 100%; max-height: none; border-radius: 0; padding-left: env(safe-area-inset-left); box-sizing: border-box; display: flex; flex-direction: column;
  background: rgba(14,10,10,.84); box-shadow: 1px 0 0 rgba(255,255,255,.08); transform: translateX(-28px); }
html.touch-ui #menu .mn-card { background: rgba(14,10,10,.9); }
#menu.on .mn-card { transform: none; }
#menu header { padding: max(26px, calc(env(safe-area-inset-top) + 14px)) 28px 8px; background: rgba(14,10,10,.96); box-shadow: none; }
#menu .mn-top { margin-bottom: 16px; }
#menu h2 { margin-top: 4px; font-size: 40px; font-weight: 700; letter-spacing: -.03em; line-height: .95; }
#menu .mn-tabs { gap: 22px; box-shadow: 0 1px 0 rgba(255,255,255,.08); }
#menu .mn-tabs button { font-size: 16px; padding-bottom: 10px; }
#menu section { padding: 16px 28px; }
#menu section + section { border-top: 0; padding-top: 4px; }
#menu .mn-sub { margin: 14px 28px 0; }
#menu .mn-copy { margin: auto 28px 12px; padding-top: 14px; text-align: left; }
#menu footer { padding: 12px 28px max(22px, calc(env(safe-area-inset-bottom) + 12px)); background: rgba(14,10,10,.96); box-shadow: none; }
#menu footer button { border-radius: 14px; padding: 15px; font-size: 15px; }
#menu footer .gx-go { font-size: 18px; font-weight: 700; letter-spacing: .02em; box-shadow: 0 10px 30px rgba(255,255,0,.14); }
#menu footer .gx-go:hover { background: #ffff55 !important; }
#menu.mn-title .mn-top .mn-k, #menu.mn-title .mn-tabs [data-tab="play"] { display: none; }
@media (max-width: 560px) {
  #menu .mn-card { width: 100%; }
  #menu header { padding-left: 20px; padding-right: 20px; }
  #menu h2 { font-size: 32px; }
  #menu .mn-tabs { gap: 16px; }
  #menu section { padding-left: 20px; padding-right: 20px; }
  #menu .mn-sub { margin-left: 20px; margin-right: 20px; }
  #menu .mn-copy { margin-left: 20px; }
  #menu footer { padding-left: 20px; padding-right: 20px; }
  /* GARAGE on a phone held upright: the panel leaves the top of the screen to the car */
  #menu.mn-gar-on { align-items: flex-end; background: linear-gradient(0deg, rgba(10,6,14,.5), rgba(10,6,14,0) 70%); }
  #menu.mn-gar-on .mn-card { height: 64%; border-radius: 18px 18px 0 0; box-shadow: 0 -1px 0 rgba(255,255,255,.08); transform: translateY(24px); }
  #menu.mn-gar-on.on .mn-card { transform: none; }
  #menu.mn-gar-on header { padding-top: 18px; }
  #menu.mn-gar-on .mn-top { margin-bottom: 8px; }
  #menu.mn-gar-on h2 { font-size: 24px; }
  #menu.mn-gar-on .mn-top .mn-k { display: none; }
}
@media (orientation: landscape) and (max-height: 520px) {
  #menu .mn-card { width: min(100%, 560px); border-radius: 0; }
  #menu header { padding: max(8px, env(safe-area-inset-top)) 18px 0; }
  #menu .mn-top { margin-bottom: 0; }
  #menu h2 { font-size: 22px; }
  #menu .mn-tabs { box-shadow: none; }
  #menu .mn-tabs button { padding: 10px 0; font-size: 14px; }
  #menu section { padding: 10px 18px; }
  #menu .mn-sub { margin: 10px 18px 0; }
  #menu .mn-copy { display: none; }
  #menu footer { padding: 8px 18px max(10px, env(safe-area-inset-bottom)); }
  #menu footer button { padding: 10px; }
}
/* GARAGE: bodies as quiet cards (the chosen one outlined in yellow), colours as round swatches in an even grid, the chosen colour named */
#menu .mn-garage .gx-l { margin: 0; font-size: 15px; font-weight: 600; }
#menu .gx-seg.mn-body { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 0; margin: 10px 0 6px; background: none; box-shadow: none; }
#menu .gx-seg.mn-body button { min-height: 58px; padding: 10px 12px; align-items: flex-start; justify-content: center; border-radius: 12px; background: rgba(255,255,255,.06); color: #fff; opacity: 1; text-align: left; font-size: 14.5px;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.08); }
#menu .gx-seg.mn-body button:hover { background: rgba(255,255,255,.1); }
#menu .gx-seg.mn-body button.on { background: rgba(255,255,0,.1); color: #fff; box-shadow: inset 0 0 0 2px #ffff00; }
#menu .gx-seg.mn-body button.mn-lock { opacity: 1; color: rgba(255,255,255,.5); background: rgba(255,255,255,.03); }
#menu .gx-seg.mn-body button.mn-lock small { opacity: 1; color: rgba(255,255,255,.45); }
#menu .gx-seg.mn-body button b { font-weight: 600; }
#menu .mn-gh { display: flex; align-items: center; gap: 10px; min-height: 30px; margin: 14px 0 10px; }
#menu .mn-gh .gx-l { flex: none; }
#menu .mn-cn { flex: 1; font-size: 13px; opacity: .6; }
#menu .gx-seg.mn-swatch { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 10px; padding: 0; margin: 0; background: none; box-shadow: none; }
#menu .gx-seg.mn-swatch button { position: relative; width: 100%; min-width: 0; height: auto; aspect-ratio: 1 / 1; padding: 0; border-radius: 50%; opacity: 1;
  background: var(--c); box-shadow: inset 0 0 0 1px rgba(255,255,255,.18), inset 0 -6px 10px rgba(0,0,0,.25); transition: transform .12s; }
#menu .gx-seg.mn-swatch button i { position: absolute; inset: 18% 22% auto; height: 22%; border-radius: 50%; background: rgba(255,255,255,.22); filter: blur(1.5px); }      /* a little shine, like paint */
#menu .gx-seg.mn-swatch button:hover { transform: scale(1.08); }
#menu .gx-seg.mn-swatch button.on { background: var(--c); box-shadow: 0 0 0 2px #0e0a0a, 0 0 0 4px #ffff00, inset 0 -6px 10px rgba(0,0,0,.25); }
#menu .mn-stripes { transition: opacity .2s; }
#menu .mn-stripes.mn-dim { opacity: .3; }
html.garage #score, html.garage #hint, html.garage #speedo, html.garage #radiobtn, html.garage .hudchip, html.garage #lookbtn, html.garage #fsbtn, html.garage #pave,
html.garage #demo, html.garage #tuto, html.garage #sub, html.garage #radio, html.garage #rtoast, html.garage #heat, html.garage #photobtn { visibility: hidden !important; }
#menu .mn-spin { margin: 18px 0 0; font-size: 12.5px; opacity: .5; }
@media (max-width: 560px) { #menu .mn-spin { display: none; } }
@media (orientation: landscape) and (max-height: 520px) { #menu .gx-seg.mn-body button { min-height: 0; padding: 7px 10px; flex-direction: row; justify-content: space-between; align-items: center; } #menu .mn-gi, #menu .mn-spin { display: none; } #menu .mn-gh { margin: 8px 0 6px; } }
@media (max-width: 480px) { #menu .gx-seg.mn-swatch { grid-template-columns: repeat(5, 40px); gap: 12px 14px; } #menu .gx-seg.mn-swatch.mn-stripes { grid-template-columns: repeat(6, 40px); gap: 12px; } }      /* phone: two even rows of paint, one row of stripes */
`;
