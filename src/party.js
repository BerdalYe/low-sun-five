// Low Sun : la soirée entre amis. Deux à quatre joueurs se passent l'appareil : chacun fait une manche chronométrée
// sur la même route et dans la même circulation (même graine), puis le classement de la soirée s'affiche.
// Les manches passent par le même chemin que le défi du jour (main.js : startRun).
import { LIGNES } from './murphy.js';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TYPES = {
  crash: { mode: 'crash', duree: 60, court: 'Crash', but: 'Wreck as much as you can', aide: 'Hit cars and smash the scenery. Bigger pile-ups, bigger multiplier. The clock keeps running when you wreck.' },
  nearmiss: { mode: 'nearmiss', duree: 75, court: 'Near Miss', but: 'Pass cars as close as you can', aide: 'Closer and faster scores more. Chain passes for a combo. Touching anything loses it.' },
};

export class Party {
  constructor({ visible = true }) {
    this.on = false; this.ouvert = false;
    this.nb = 2; this.type = 'crash';
    try { this.noms = JSON.parse(localStorage.getItem('lowsun.party.noms') || '[]'); } catch { this.noms = []; }
    this.run = () => {}; this.finSoiree = () => {}; this.onOpen = () => {};
    if (visible) this.build();
  }
  nom(i) { return (this.noms[i] || '').trim() || `Player ${i + 1}`; }
  // ---- réglages de la soirée ----
  ouvrir() {
    const el = this.el;
    el.innerHTML = `
      <div class="pt-card">
        <small>Party mode</small><h2>Pass the device</h2>
        <p>Everyone drives the same road with the same traffic. Highest score wins.</p>
        <div class="pt-row"><span>Players</span><div class="pt-seg" data-k="nb">${[2, 3, 4].map(n => `<button data-v="${n}">${n}</button>`).join('')}</div></div>
        <div class="pt-row"><span>Game</span><div class="pt-seg" data-k="type"><button data-v="crash">Crash · 60 s</button><button data-v="nearmiss">Near Miss · 75 s</button></div></div>
        <div class="pt-noms"></div>
        <div class="pt-b"><button data-a="annuler">Cancel</button><button data-a="go" class="pt-go">Start</button></div>
      </div>`;
    const dessinerNoms = () => {
      el.querySelector('.pt-noms').innerHTML = Array.from({ length: this.nb }, (_, i) => `<input maxlength="12" placeholder="Player ${i + 1}" value="${esc(this.noms[i] || '')}" data-i="${i}" autocomplete="off" spellcheck="false">`).join('');
      for (const b of el.querySelectorAll('.pt-seg button')) b.classList.toggle('on', String(this[b.parentNode.dataset.k]) === b.dataset.v);
    };
    dessinerNoms();
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.v) { const k = b.parentNode.dataset.k; this[k] = k === 'nb' ? +b.dataset.v : b.dataset.v; return dessinerNoms(); }
      if (b.dataset.a === 'annuler') return this.fermer();
      if (b.dataset.a === 'go') this.commencer();
    };
    el.oninput = (e) => { const i = e.target.dataset.i; if (i !== undefined) { this.noms[+i] = e.target.value.replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 12); try { localStorage.setItem('lowsun.party.noms', JSON.stringify(this.noms)); } catch { /* rien */ } } };
    for (const ev of ['keydown', 'keyup']) el.addEventListener(ev, (e) => { if (e.target.tagName === 'INPUT') e.stopPropagation(); });
    this.afficher(true);
  }
  afficher(on) { this.ouvert = on; this.el.classList.toggle('on', on); this.onOpen(on); }
  fermer() { this.on = false; this.afficher(false); }

  commencer() {
    this.on = true; this.scores = []; this.i = 0;
    const g = Math.floor(Math.random() * 4294967295) >>> 0;
    this.cfg = { ...TYPES[this.type], graine: g, num: 0, depart: { k: 1 + (g % 14), ou: [-640, -330, 130, 470][(g >>> 8) % 4], voie: (g >>> 12) & 1 ? 1.95 : 5.45 } };
    this.tourSuivant();
  }
  // écran « au tour de… » : on passe l'appareil, puis le joueur lance sa manche
  tourSuivant() {
    const nom = this.nom(this.i), el = this.el, prec = this.scores[this.i - 1];
    el.innerHTML = `
      <div class="pt-card">
        <small>Party · ${this.cfg.court} · round ${this.i + 1} of ${this.nb}</small>
        ${prec ? `<div class="pt-prec">${esc(prec.nom)} scored <b>${fmt(prec.pts)}</b></div>` : ''}
        <h2>Pass to ${esc(nom)}</h2>
        <p class="pt-m">“${esc(pick(LIGNES.fete).t)}” — Murphy</p>
        <div class="pt-b"><button data-a="stop">End party</button><button data-a="pret" class="pt-go">${esc(nom)} is ready</button></div>
      </div>`;
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'stop') { this.fermer(); this.finSoiree(); return; }
      if (b.dataset.a === 'pret') { this.afficher(false); this.run({ ...this.cfg, etiquette: nom }, (pts, P) => this.finManche(pts, P)); }
    };
    this.afficher(true);
    setTimeout(() => el.querySelector('.pt-go')?.focus({ preventScroll: true }), 50);
  }
  finManche(pts, P) {
    this.scores.push({ nom: this.nom(this.i), pts: Math.round(pts), P });
    this.i++;
    if (this.i < this.nb) this.tourSuivant(); else this.resultats();
  }
  resultats() {
    const L = this.scores.slice().sort((a, b) => b.pts - a.pts), el = this.el, med = ['🥇', '🥈', '🥉', '4th'];
    el.innerHTML = `
      <div class="pt-card">
        <small>Party · ${this.cfg.court} · results</small>
        <h2>${esc(L[0].nom)} wins!</h2>
        <ol class="pt-res">${L.map((x, k) => `<li class="${k === 0 ? 'w' : ''}"><i>${med[k]}</i><span>${esc(x.nom)}</span><b>${fmt(x.pts)}</b></li>`).join('')}</ol>
        <p class="pt-m">“${esc(pick(LIGNES.gagnant).t)}” — Murphy</p>
        <div class="pt-b"><button data-a="fin">Done</button><button data-a="encore" class="pt-go">Rematch</button></div>
      </div>`;
    el.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'encore') this.commencer(); else { this.fermer(); this.finSoiree(); }
    };
    this.afficher(true);
  }

  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.el = document.createElement('div'); this.el.id = 'party'; this.el.setAttribute('role', 'dialog');
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(this.el);
  }
}

const STYLE = `
#party { position: fixed; inset: 0; z-index: 16; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(0,0,0,.42); opacity: 0; visibility: hidden;
  transition: opacity .3s, visibility 0s .3s; font-family: Focal, system-ui, sans-serif; color: #fff; }
#party.on { opacity: 1; visibility: visible; transition: opacity .3s; }
#party .pt-card { width: min(100%, 400px); padding: 22px 22px 18px; border-radius: 16px; background: rgba(12,10,8,.8); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 0 0 1px rgba(255,255,255,.1) inset, 0 24px 60px rgba(0,0,0,.45); text-align: center; }
#party small { font-size: 11px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase; color: #ffff00; }
#party h2 { margin: 6px 0 4px; font-size: 28px; font-weight: 700; line-height: 1.1; }
#party p { margin: 4px 0 14px; font-size: 14px; line-height: 1.4; opacity: .8; }
#party .pt-m { font-style: italic; opacity: .75; }
#party .pt-prec { margin-top: 10px; font-size: 14px; opacity: .85; }
#party .pt-prec b { color: #ffff00; }
#party .pt-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 8px 0; text-align: left; font-size: 14px; font-weight: 500; }
#party .pt-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 10px; background: rgba(255,255,255,.08); }
#party button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
#party button:focus-visible, #party input:focus-visible { outline: 2px solid #ffff00; outline-offset: 2px; }
#party .pt-seg button { border: 0; border-radius: 7px; min-width: 36px; padding: 7px 10px; background: transparent; font-size: 13px; font-weight: 600; opacity: .65; }
#party .pt-seg button.on { background: #ffff00; color: #111; opacity: 1; }
#party .pt-noms { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 12px 0 16px; }
#party input { width: 100%; box-sizing: border-box; padding: 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,.22); background: rgba(255,255,255,.07); color: #fff;
  font: 600 14px/1 Focal, system-ui, sans-serif; text-align: center; outline: none; }
#party input:focus { border-color: #ffff00; }
#party .pt-b { display: flex; gap: 8px; margin-top: 6px; }
#party .pt-b button { flex: 1; border: 0; border-radius: 10px; padding: 12px 8px; background: rgba(255,255,255,.1); font-size: 14px; font-weight: 600; }
#party .pt-b button:hover { background: rgba(255,255,255,.17); }
#party .pt-b .pt-go { flex: 1.6; background: #ffff00; color: #111; }
#party .pt-b .pt-go:hover { background: #ffff55; }
#party .pt-res { list-style: none; margin: 14px 0 8px; padding: 0; text-align: left; font-variant-numeric: tabular-nums; }
#party .pt-res li { display: flex; align-items: center; gap: 10px; padding: 8px 4px; border-top: 1px solid rgba(255,255,255,.12); font-size: 15px; }
#party .pt-res li i { width: 2em; font-style: normal; text-align: center; }
#party .pt-res li span { flex: 1; font-weight: 600; }
#party .pt-res li.w b { color: #ffff00; font-size: 17px; }
`;
