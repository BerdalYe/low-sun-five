// Low Sun : mode photo. Le jeu se fige ; une caméra libre tourne autour de la voiture (glisser, molette ou pincer),
// avec mise au point, filtres, bandes cinéma, et la prise de vue part dans la galerie.

const FILTRES = {
  natural: { t: 'Natural', g: [1, 1, 0, 1] },
  golden:  { t: 'Golden',  g: [1.12, 1.06, 0.45, 1.04] },
  vivid:   { t: 'Vivid',   g: [1.4, 1.12, 0.05, 1.0] },
  noir:    { t: 'Noir',    g: [0, 1.3, 0, 1.02] },
  faded:   { t: 'Faded',   g: [0.7, 0.82, 0.15, 1.08] },
  cool:    { t: 'Cool',    g: [0.95, 1.06, -0.45, 0.98] },
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export class Photo {
  constructor({ canvas, visible = true }) {
    this.canvas = canvas; this.on = false;
    this.v = { filtre: 'natural', zoom: 1, flou: 0.35, expo: 1, tilt: 0, vig: 1, grain: 0.6, vitesse: 0, bandes: false };
    this.yaw = 0.55; this.el = 0.16; this.dist = 6.8; this.cache = false;
    this.ptr = new Map(); this.demande = false; this.onToggle = () => {}; this.onShot = null;
    if (visible) this.build();
  }
  toggle(on = !this.on) {
    if (!this.root || on === this.on) return;
    this.on = on;
    document.documentElement.classList.toggle('photo', on);
    this.root.classList.toggle('on', on);
    this.cacher(false);
    if (on) { this.yaw = 0.55; this.el = 0.16; this.dist = 6.8; this.sync(); }
    this.onToggle(on);
  }
  cacher(c) { this.cache = c; if (this.root) this.root.classList.toggle('cache', c); }
  get grade() { const g = FILTRES[this.v.filtre].g; return [g[0], g[1], g[2], g[3] * this.v.expo]; }
  // caméra : orbite autour de la cible (centre de la voiture), au-dessus du sol
  camera(cible) {
    const h = cible.heading + Math.PI + this.yaw, R = this.dist;
    const pos = [cible.x + Math.sin(h) * Math.cos(this.el) * R, cible.y + Math.sin(this.el) * R, cible.z + Math.cos(h) * Math.cos(this.el) * R];
    pos[1] = Math.max(pos[1], cible.sol + 0.18);
    const f = [cible.x - pos[0], cible.y - pos[1], cible.z - pos[2]], n = Math.hypot(f[0], f[1], f[2]) || 1;
    return { pos, f: [f[0] / n, f[1] / n, f[2] / n], roll: this.v.tilt * Math.PI / 180, zoom: this.v.zoom, focus: n };
  }

  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    const btn = this.btn = document.createElement('button');
    btn.id = 'photobtn'; btn.className = 'hudbtn'; btn.setAttribute('aria-label', 'Photo mode');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.toggle(); });
    document.body.appendChild(btn);
    const root = this.root = document.createElement('div');
    root.id = 'photo';
    root.innerHTML = `
      <div class="ph-flash"></div>
      <div class="ph-top"><span class="ph-k">Photo mode</span><span class="ph-h">Drag to orbit · scroll or pinch to zoom · H hides this panel · Esc exits</span></div>
      <div class="ph-panel">
        <div class="ph-filtres">${Object.entries(FILTRES).map(([k, f]) => `<button data-f="${k}">${f.t}</button>`).join('')}</div>
        <div class="ph-grid">
          ${sl('zoom', 'Zoom', 0.35, 1.4, 0.01)}${sl('flou', 'Background blur', 0, 1, 0.01)}${sl('expo', 'Exposure', 0.6, 1.6, 0.01)}${sl('tilt', 'Tilt', -15, 15, 0.5)}
          ${sl('vig', 'Vignette', 0, 2, 0.05)}${sl('grain', 'Grain', 0, 2, 0.05)}${sl('vitesse', 'Speed blur', 0, 1, 0.01)}
          <label class="ph-s ph-t"><span>Cinema bars</span><button class="ph-tog" data-k="bandes"><i></i></button></label>
        </div>
        <div class="ph-act"><button data-a="exit">Exit</button><button data-a="hide">Hide panel</button><button data-a="shot" class="ph-go"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/></svg>Take photo</button></div>
        <div class="ph-msg"></div>
      </div>`;
    document.body.appendChild(root);
    root.querySelector('.ph-panel').addEventListener('pointerdown', (e) => e.stopPropagation());
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.f) { this.v.filtre = b.dataset.f; return this.sync(); }
      if (b.dataset.k) { this.v[b.dataset.k] = !this.v[b.dataset.k]; return this.sync(); }
      if (b.dataset.a === 'exit') this.toggle(false);
      if (b.dataset.a === 'hide') this.cacher(true);
      if (b.dataset.a === 'shot') this.demande = true;
    });
    root.addEventListener('input', (e) => { const r = e.target; if (r.type === 'range') { this.v[r.dataset.k] = parseFloat(r.value); this.sync(); } });
    // orbite : glisser sur l'image ; deux doigts pour zoomer ; un clic sur l'image fait revenir le panneau caché
    const cv = this.canvas;
    cv.addEventListener('pointerdown', (e) => { if (!this.on) return; this.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.bouge = 0; });
    addEventListener('pointermove', (e) => {
      const p = this.ptr.get(e.pointerId); if (!this.on || !p) return;
      if (this.ptr.size === 1) { const dx = e.clientX - p.x, dy = e.clientY - p.y; this.yaw -= dx * 0.008; this.el = clamp(this.el + dy * 0.005, -0.08, 1.35); this.bouge += Math.abs(dx) + Math.abs(dy); }
      else if (this.ptr.size === 2) {
        const [a, b] = [...this.ptr.values()], d0 = Math.hypot(a.x - b.x, a.y - b.y);
        p.x = e.clientX; p.y = e.clientY;
        const d1 = Math.hypot(a.x - b.x, a.y - b.y);
        if (d0 > 0 && d1 > 0) this.dist = clamp(this.dist * d0 / d1, 2.4, 32);
        this.bouge += 10; return;
      }
      p.x = e.clientX; p.y = e.clientY;
    });
    const fin = (e) => { if (this.ptr.delete(e.pointerId) && this.on && this.cache && this.bouge < 6) this.cacher(false); };
    addEventListener('pointerup', fin); addEventListener('pointercancel', fin);
    cv.addEventListener('wheel', (e) => { if (!this.on) return; e.preventDefault(); this.dist = clamp(this.dist * Math.exp(e.deltaY * 0.0012), 2.4, 32); }, { passive: false });
    addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'text') return;
      if (!this.on) return;
      const k = e.key;
      if (k === 'ArrowLeft') this.yaw += 0.05; else if (k === 'ArrowRight') this.yaw -= 0.05;
      else if (k === 'ArrowUp') this.el = clamp(this.el + 0.04, -0.08, 1.35); else if (k === 'ArrowDown') this.el = clamp(this.el - 0.04, -0.08, 1.35);
      else if (k === '+' || k === '=') this.dist = clamp(this.dist * 0.92, 2.4, 32); else if (k === '-') this.dist = clamp(this.dist * 1.08, 2.4, 32);
      else if (k === 'h' || k === 'H') this.cacher(!this.cache);
      else if (k === ' ' || k === 'Enter') { if (e.target.tagName !== 'BUTTON') this.demande = true; else return; }
      else if (k === 'p' || k === 'P') this.toggle(false);
      else if (k !== 'Escape') { e.stopImmediatePropagation(); return; }
      if (k !== 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    this.sync();
  }
  sync() {
    if (!this.root) return;
    for (const b of this.root.querySelectorAll('[data-f]')) b.classList.toggle('on', b.dataset.f === this.v.filtre);
    for (const b of this.root.querySelectorAll('[data-k].ph-tog')) b.classList.toggle('on', !!this.v[b.dataset.k]);
    for (const r of this.root.querySelectorAll('input[type=range]')) {
      const k = r.dataset.k; r.value = this.v[k];
      r.style.setProperty('--p', (this.v[k] - r.min) / (r.max - r.min) * 100 + '%');
      const o = r.parentNode.querySelector('output');
      o.textContent = k === 'tilt' ? `${this.v[k]}°` : k === 'zoom' ? `${(1 / this.v[k]).toFixed(1)}×` : `${Math.round(this.v[k] * 100)}%`;
    }
  }
  // appelé juste après le rendu, dans la même tâche : l'image est encore dans la toile
  prendre() {
    this.demande = false;
    const c = this.canvas;
    const v = document.createElement('canvas'), k = 320 / c.width; v.width = 320; v.height = Math.round(c.height * k);
    v.getContext('2d').drawImage(c, 0, 0, v.width, v.height);
    const thumb = v.toDataURL('image/jpeg', 0.75);
    c.toBlob((blob) => {
      if (!blob) return;
      const f = this.root.querySelector('.ph-flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
      if (this.onShot) this.onShot(blob, thumb).then((msg) => { const m = this.root.querySelector('.ph-msg'); m.textContent = msg || ''; clearTimeout(this.tMsg); this.tMsg = setTimeout(() => { m.textContent = ''; }, 3500); });
    }, 'image/png');
  }
}
const sl = (k, t, a, b, st) => `<label class="ph-s"><span>${t}<output></output></span><input type="range" data-k="${k}" min="${a}" max="${b}" step="${st}"></label>`;

const STYLE = `
#photobtn { right: calc(max(12px, env(safe-area-inset-right)) + 144px); }
html.photo #score, html.photo #sub, html.photo #radio, html.photo #hint, html.photo #fin, html.photo .hudbtn, html.photo #crashbtn, html.photo #radiobtn, html.photo .hudchip, html.photo #demo, html.photo #fps { visibility: hidden !important; }
#photo { position: fixed; inset: 0; z-index: 18; pointer-events: none; display: none; font-family: Focal, system-ui, sans-serif; color: #fff; }
#photo.on { display: block; }
#photo .ph-flash { position: absolute; inset: 0; background: #fff; opacity: 0; }
#photo .ph-flash.on { animation: phflash .45s ease-out; }
@keyframes phflash { 0% { opacity: .85; } 100% { opacity: 0; } }
#photo .ph-top { position: absolute; top: max(12px, env(safe-area-inset-top)); left: 0; right: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; text-shadow: 0 1px 10px rgba(0,0,0,.6); transition: opacity .25s; }
#photo .ph-k { font-size: 12px; font-weight: 600; letter-spacing: .24em; text-transform: uppercase; color: #ffff00; }
#photo .ph-h { font-size: 12.5px; opacity: .8; text-align: center; padding: 0 12px; }
#photo .ph-panel { position: absolute; left: 50%; bottom: max(14px, env(safe-area-inset-bottom)); transform: translateX(-50%); width: min(calc(100% - 24px), 760px); box-sizing: border-box; padding: 14px 16px 12px;
  border-radius: 16px; background: rgba(12,10,8,.72); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 0 0 1px rgba(255,255,255,.1) inset, 0 20px 50px rgba(0,0,0,.4);
  pointer-events: auto; transition: opacity .25s, transform .25s; }
#photo.cache .ph-panel, #photo.cache .ph-top { opacity: 0; pointer-events: none; }
#photo.cache .ph-panel { transform: translate(-50%, 20px); }
#photo button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
#photo button:focus-visible, #photo input:focus-visible { outline: 2px solid #ffff00; outline-offset: 2px; }
#photo .ph-filtres { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
#photo .ph-filtres button { flex: 1 0 auto; border: 0; border-radius: 9px; padding: 9px 12px; background: rgba(255,255,255,.08); font-size: 13px; font-weight: 600; letter-spacing: .03em; opacity: .75; }
#photo .ph-filtres button.on { background: #ffff00; color: #111; opacity: 1; }
#photo .ph-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px 16px; margin: 10px 0 8px; }
#photo .ph-s { display: flex; flex-direction: column; gap: 0; font-size: 12px; font-weight: 500; }
#photo .ph-s span { display: flex; justify-content: space-between; opacity: .8; }
#photo .ph-s output { font-weight: 600; font-variant-numeric: tabular-nums; }
#photo .ph-s input[type=range] { width: 100%; }
#photo .ph-t { justify-content: center; }
#photo .ph-t span { margin-bottom: 4px; }
#photo .ph-tog { position: relative; width: 46px; height: 28px; border: 0; border-radius: 14px; padding: 0; background: rgba(255,255,255,.16); }
#photo .ph-tog i { position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: #fff; transition: transform .2s; }
#photo .ph-tog.on { background: #ffff00; }
#photo .ph-tog.on i { transform: translateX(18px); background: #111; }
#photo .ph-act { display: flex; gap: 8px; }
#photo .ph-act button { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 10px; padding: 12px; background: rgba(255,255,255,.1); font-size: 14px; font-weight: 600; }
#photo .ph-act button:hover { background: rgba(255,255,255,.17); }
#photo .ph-act .ph-go { flex: 2; background: #ffff00; color: #111; }
#photo .ph-act .ph-go:hover { background: #ffff55; }
#photo .ph-act svg { width: 18px; height: 18px; }
#photo .ph-msg { min-height: 1em; margin-top: 8px; text-align: center; font-size: 12.5px; opacity: .8; }
@media (max-width: 640px) { #photo .ph-grid { grid-template-columns: repeat(2, 1fr); } #photo .ph-h { display: none; } }
`;
