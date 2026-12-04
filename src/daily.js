// Low Sun : le défi du jour. Chaque jour (heure UTC), tout le monde a la même route, le même départ et la même circulation
// (graine tirée de la date), un mode et un chrono. Meilleur score du jour, essais et série de jours joués restent sur l'appareil.

import { LIGNES } from './murphy.js';
const CLE = 'lowsun.daily';
const DEBUT = Date.UTC(2026, 11, 1);      // défi n° 1 : 1er décembre 2026
const JOUR = 86400000;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const TYPES = [
  { mode: 'nearmiss', duree: 90, titre: 'Near Miss · 90 seconds', court: 'Near Miss',
    desc: 'Same road and traffic for everyone today. Score as many near misses as you can in 90 seconds. Touching anything loses your combo.',
    but: 'Pass cars as close as you can', aide: 'Closer and faster scores more. Oncoming cars score extra. Chain passes for a combo; touching anything loses it.' },
  { mode: 'crash', duree: 60, titre: 'Crash · 60 seconds', court: 'Crash',
    desc: 'Same road and traffic for everyone today. Cause as much damage as you can in 60 seconds. Your car respawns, the clock keeps running.',
    but: 'Wreck as much as you can', aide: 'Hit cars and smash the scenery. Each extra car in a pile-up raises the multiplier. Barrel rolls score bonus points.' },
];
// hachage de la date en graine (FNV-1a)
function graine(txt) { let h = 2166136261; for (let i = 0; i < txt.length; i++) { h ^= txt.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const cleDu = (t) => new Date(t).toISOString().slice(0, 10);

export class Daily {
  constructor({ visible = true }) {
    this.actif = false; this.t = 0; this.compte = 0; this.resultat = false;
    this.onEnd = null;
    try { this.histo = JSON.parse(localStorage.getItem(CLE) || '{}') || {}; } catch { this.histo = {}; }
    if (visible) this.build();
  }
  get jour() {
    const now = Date.now(), cle = cleDu(now), num = Math.floor((Date.parse(cle) - DEBUT) / JOUR) + 1, g = graine('lowsun-' + cle);
    return { cle, num, graine: g, ...TYPES[num % TYPES.length], depart: { k: 1 + (g % 14), ou: [-640, -330, 130, 470][(g >>> 8) % 4], voie: (g >>> 12) & 1 ? 1.95 : 5.45 } };
  }
  get moi() { return this.histo[this.jour.cle] || { best: 0, tries: 0 }; }
  serie() {
    let n = 0, t = Date.now();
    if (!this.histo[cleDu(t)]?.tries) t -= JOUR;      // pas encore joué aujourd'hui : la série court encore depuis hier
    while (this.histo[cleDu(t)]?.tries) { n++; t -= JOUR; }
    return n;
  }
  info() {
    const j = this.jour, m = this.moi, reste = (Math.floor(Date.now() / JOUR) + 1) * JOUR - Date.now();
    const h = Math.floor(reste / 3600000), mn = Math.floor(reste / 60000) % 60;
    return { num: j.num, titre: j.titre, desc: j.desc, best: m.best, bestTxt: fmt(m.best), tries: m.tries, streak: this.serie(), actif: this.actif, dans: h ? `${h}h ${mn}m` : `${mn}m` };
  }

  // l'hôte remet le monde en place (graine, départ, mode), puis le compte à rebours fige le jeu trois secondes
  // cfg : une manche de soirée entre amis (party.js) ; sans cfg, le défi du jour
  demarrer(cfg) { const j = cfg || this.jour; this.actif = true; this.t = j.duree; this.compte = 4.2; this.type = j; this.masquerResultat(); this.cpt && (this.cpt.dataset.v = ''); return j; }
  quitter() { this.actif = false; this.compte = 0; this.majChip(); if (this.cpt) this.cpt.classList.remove('on'); }
  // temps réel, hors pause ; renvoie true quand le chrono tombe à zéro
  frame(dt, enJeu, dtReel = dt) {
    if (!this.actif) return false;
    if (this.compte > 0) { this.compte -= dtReel; this.majCompte(); return false; }      // le compte à rebours suit l'horloge, même si l'image rame
    if (enJeu) this.t -= dt;
    this.majChip();
    if (this.t <= 0) { this.actif = false; this.majChip(); return true; }
    return false;
  }
  enregistrer(pts) {
    const j = this.jour, m = this.histo[j.cle] || { best: 0, tries: 0 };
    const avant = m.best;
    m.tries++; m.best = Math.max(m.best, Math.round(pts)); m.t = Date.now();
    this.histo[j.cle] = m;
    // on garde deux mois d'historique, assez pour la série
    for (const k of Object.keys(this.histo).sort().slice(0, -60)) delete this.histo[k];
    try { localStorage.setItem(CLE, JSON.stringify(this.histo)); } catch { /* rien */ }
    return { record: pts > avant, avant };
  }
  texte() {
    const j = this.jour, m = this.moi, n = this.serie();
    return `Low Sun Daily #${j.num} 🌅\n${j.court}: ${fmt(m.best)} pts${n > 1 ? ` · 🔥${n}` : ''}\n${location.origin}${location.pathname}`;
  }
  async partager() {
    const txt = this.texte();
    try { if (navigator.share) { await navigator.share({ text: txt }); return 'shared'; } } catch (e) { if (e && e.name === 'AbortError') return ''; }
    try { await navigator.clipboard.writeText(txt); return 'Copied to clipboard'; } catch { return 'Could not copy'; }
  }

  // ---------- affichage ----------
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
  // pastille en haut à gauche : le mode en cours, ou le chrono du défi
  majChip(modeTxt) {
    if (!this.chip) return;
    if (modeTxt !== undefined) this.modeTxt = modeTxt;
    if (this.but) { const g = this.actif ? this.type.but : ''; if (this.but.textContent !== g) this.but.textContent = g; }
    if (this.actif) {
      const s = Math.max(0, Math.ceil(this.t)), txt = `<b>${this.type.etiquette || 'Daily #' + this.type.num}</b><span>${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</span>`;
      if (this.chip.innerHTML !== txt) this.chip.innerHTML = txt;
      this.chip.classList.toggle('urgent', s <= 10);
    } else {
      const txt = `<b>${this.modeTxt || ''}</b>`;
      if (this.chip.innerHTML !== txt) this.chip.innerHTML = txt;
      this.chip.classList.remove('urgent');
    }
  }
  // compte à rebours : d'abord le but du défi, puis 3, 2, 1, GO ; la consigne reste affichée sous le chiffre
  majCompte() {
    if (!this.cpt) return;
    const j = this.type;
    if (!this.cpt.dataset.v) {
      this.cpt.innerHTML = `<small>${j.etiquette || 'Daily #' + j.num} · ${j.court} · ${j.duree} s</small><h3>${j.but}</h3><b></b><p>${j.aide}</p>`;
      this.cpt.classList.add('on');
    }
    const n = Math.ceil(this.compte - 0.2);
    const txt = this.compte > 3.2 ? 'ready' : this.compte > 0.2 ? String(Math.min(3, n)) : 'GO';
    if (this.cpt.dataset.v !== txt) {
      this.cpt.dataset.v = txt;
      const b = this.cpt.querySelector('b');
      b.textContent = txt === 'ready' ? '' : txt;
      b.classList.remove('pop'); void b.offsetWidth; if (txt !== 'ready') b.classList.add('pop');
    }
    if (this.compte <= 0) setTimeout(() => { if (!this.compte || this.compte <= 0) this.cpt.classList.remove('on'); }, 650);
  }
  montrerResultat(pts, P, actions) {
    if (!this.res) return;
    const j = this.type || this.jour, r = this.enregistrer(pts), m = this.moi, n = this.serie();
    const lignes = j.mode === 'nearmiss'
      ? [['Near misses', P.nm || 0], ['Best combo', '×' + Math.min(10, P.combo || 0)], ['Closest pass', P.nm ? Math.round(P.best * 100) + ' cm' : '—']]
      : [['Cars wrecked', P.autos || 0], ['Things smashed', P.objets || 0], ['Barrel rolls', P.tours || 0]];
    this.res.innerHTML = `
      <div class="dr-card">
        <div class="dr-k">Daily #${j.num} · ${j.court}</div>
        <div class="dr-s">${fmt(pts)}</div>
        <div class="dr-r">${m.tries === 1 ? 'First run today' : r.record ? 'New best today!' : `Best today: ${fmt(m.best)}`}</div>
        <div class="dr-l">${lignes.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
        <div class="dr-w"></div>
        <p class="dr-m">“${LIGNES.daily_fin[Math.floor(Math.random() * LIGNES.daily_fin.length)].t}” — Murphy</p>
        <div class="dr-st">${n > 1 ? `🔥 ${n}-day streak` : '🔥 Streak started. Come back tomorrow.'} · attempt ${m.tries}</div>
        <div class="dr-b"><button data-a="retry">Try again</button><button data-a="top">Today’s top</button><button data-a="share">Share</button><button data-a="done" class="dr-go">Done</button></div>
        <div class="dr-msg"></div>
      </div>`;
    this.resultat = true;
    this.res.classList.add('on');
    this.res.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.a === 'share') { const t = await this.partager(); this.res.querySelector('.dr-msg').textContent = t === 'shared' ? '' : t; return; }
      this.masquerResultat();
      if (b.dataset.a === 'retry') actions.retry(); else { actions.done(); if (b.dataset.a === 'top' && actions.top) actions.top(); }
    };
    this.res.querySelector('.dr-card').tabIndex = -1;
    setTimeout(() => this.res.querySelector('.dr-card')?.focus({ preventScroll: true }), 50);
  }
  // réponse du classement mondial du jour (null hors ligne : rien à afficher)
  rangMonde(r) {
    const el = this.res && this.res.querySelector('.dr-w'); if (!el || !r) return;
    el.textContent = r.rang ? `New best · World #${r.rang} today` : r.moi ? `Your best today: World #${r.moi}` : 'Not in today’s world top 100 yet';
  }
  boardDuJour() { const j = this.jour; return { board: 'daily-' + j.cle, titre: `Daily #${j.num} · today’s world top 100`, unite: j.mode === 'nearmiss' ? 'near misses' : 'cars', local: [], vide: 'No runs yet today. Be the first.' }; }
  masquerResultat() { if (this.res) this.res.classList.remove('on'); this.resultat = false; }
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
#dres .dr-msg { min-height: 1em; margin-top: 10px; font-size: 12.5px; opacity: .75; }
`;
