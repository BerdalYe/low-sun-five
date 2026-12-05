// Low Sun : commandes tactiles à boutons et plein écran.
// - Pavé de conduite (réglage « Touch steering » = Buttons) : à gauche une barre de direction (le doigt glisse, la direction suit, en
//   continu), à droite l'accélérateur, le frein (tenu à l'arrêt : marche arrière) et le frein à main. Chaque bouton suit son propre doigt.
// - Plein écran : un bouton dans la barre du haut, la touche F, et le réglage « Fullscreen on start » (au premier toucher : le navigateur
//   n'accepte le plein écran qu'après un geste du joueur). Sur iPhone, Safari ne le permet pas aux pages : le bouton ne s'affiche pas.

const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
export const fsPossible = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
export function pleinEcran(on = !fsEl()) {
  try {
    if (on && !fsEl()) { const d = document.documentElement; (d.requestFullscreen || d.webkitRequestFullscreen).call(d, { navigationUI: 'hide' })?.catch?.(() => {}); }
    else if (!on && fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document)?.catch?.(() => {});
  } catch (e) { /* refusé : rien */ }
}

export class Tactile {
  constructor({ cfg, isTouch, visible = true, buzz = () => {}, geste = () => {} }) {
    this.cfg = cfg; this.isTouch = isTouch; this.buzz = buzz; this.geste = geste;      // geste : le premier toucher lance le jeu et le son, comme sur l'écran
    this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0;
    this.actif = false;
    if (!visible) return;
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.fsBouton();
    if (isTouch) this.pave();
    cfg.onChange(() => this.maj());
    this.maj();
    // réglage « plein écran au démarrage » : au premier toucher (ou clic, ou touche)
    const premier = () => { if (this.cfg.s.autoFs) pleinEcran(true); removeEventListener('pointerup', premier, true); removeEventListener('keyup', premier, true); };
    addEventListener('pointerup', premier, true); addEventListener('keyup', premier, true);
    addEventListener('keydown', (e) => { if ((e.key === 'f' || e.key === 'F') && !e.repeat && e.target.tagName !== 'INPUT') pleinEcran(); });
  }

  fsBouton() {
    const b = this.fs = document.createElement('button');
    b.id = 'fsbtn'; b.className = 'hudbtn'; b.setAttribute('aria-label', 'Fullscreen');
    const icone = () => { b.innerHTML = fsEl()
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'; };
    icone();
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', (e) => { e.stopPropagation(); pleinEcran(); });
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, icone);
    if (fsPossible()) document.body.appendChild(b);
  }

  // Le pavé : direction à gauche, pédales à droite
  pave() {
    const p = this.el = document.createElement('div');
    p.id = 'pave';
    p.innerHTML = `
      <div class="pv-dir" aria-label="Steer"><span class="pv-g">‹</span><i></i><span class="pv-d">›</span></div>
      <div class="pv-ped">
        <button class="pv-hb" data-b="hand" aria-label="Handbrake">HB</button>
        <button class="pv-fr" data-b="brake" aria-label="Brake"><b>BRAKE</b></button>
        <button class="pv-ga" data-b="gas" aria-label="Accelerate"><b>GAS</b></button>
      </div>`;
    document.body.appendChild(p);
    // direction : le doigt posé n'importe où sur la barre, la direction suit sa position (centre = tout droit) ; on peut glisser d'un côté à l'autre
    const dir = p.querySelector('.pv-dir'), curseur = dir.querySelector('i');
    let doigt = null;
    const lire = (e) => {
      const r = dir.getBoundingClientRect(), u = ((e.clientX - r.left) / r.width) * 2 - 1;
      const k = Math.sign(u) * Math.min(1, Math.max(0, Math.abs(u) - 0.08) / 0.62);      // petite zone morte au centre, plein braquage avant le bord
      this.steer = k;
      curseur.style.transform = `translateX(${(k * 0.5 * (r.width - 44)).toFixed(1)}px)`;
      dir.classList.toggle('g', k < -0.05); dir.classList.toggle('d', k > 0.05);
    };
    dir.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); doigt = e.pointerId; try { dir.setPointerCapture(e.pointerId); } catch (_) {} lire(e); this.buzz(6); this.geste(); });
    dir.addEventListener('pointermove', (e) => { if (e.pointerId === doigt) lire(e); });
    const lache = (e) => { if (e.pointerId !== doigt) return; doigt = null; this.steer = 0; curseur.style.transform = ''; dir.classList.remove('g', 'd'); };
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) dir.addEventListener(ev, lache);
    // pédales : tenues tant que le doigt reste posé
    for (const b of p.querySelectorAll('[data-b]')) {
      const k = b.dataset.b;
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch (_) {} this[k] = 1; b.classList.add('on'); this.buzz(k === 'hand' ? 12 : 6); this.geste(); });
      const off = () => { this[k] = 0; b.classList.remove('on'); };
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  // le mode de direction effectif ; tiltDispo : le téléphone envoie son inclinaison
  mode(tiltDispo) {
    const m = this.cfg.s.touchSteer;
    if (m === 'auto') return tiltDispo ? 'tilt' : 'swipe';
    return m;
  }
  maj() {
    this.actif = this.isTouch && this.cfg.s.touchSteer === 'buttons';
    document.documentElement.classList.toggle('pad-buttons', this.actif);
    if (!this.actif) { this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0; }
  }
  relacher() { this.steer = 0; this.gas = 0; this.brake = 0; this.hand = 0; if (this.el) for (const b of this.el.querySelectorAll('.on')) b.classList.remove('on'); }
}

const STYLE = `
/* à gauche, au-dessus du bouton « regarder derrière » : en haut il gênait le score (à droite) ou l'objectif du défi du jour (à gauche) */
#fsbtn { left: max(12px, env(safe-area-inset-left)); top: calc(50% - 72px); }
html.touch-ui #fsbtn { left: calc(max(12px, env(safe-area-inset-left)) + 3px); }
html.framed #fsbtn { top: calc(50% - 72px); }
#pave { display: none; position: fixed; left: 0; right: 0; bottom: 0; height: 0; z-index: 3; pointer-events: none; zoom: var(--hud, 1); }
html.pad-buttons #pave { display: block; }
#pave .pv-dir, #pave button { pointer-events: auto; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
#pave .pv-dir { position: fixed; left: max(14px, env(safe-area-inset-left)); bottom: max(18px, calc(env(safe-area-inset-bottom) + 8px)); box-sizing: border-box; height: 84px;
  width: clamp(120px, calc(100vw / var(--hud, 1) - 214px), 230px);      /* (dans un élément agrandi, vw l'est aussi : on divise par la taille du HUD, sinon la barre passait sous FREIN) */
  border-radius: 42px; background: rgba(0,0,0,.34); box-shadow: inset 0 0 0 1px rgba(255,255,255,.12); display: flex; align-items: center; justify-content: space-between; padding: 0 16px; color: rgba(255,255,255,.7); font: 600 34px/1 Focal, system-ui, sans-serif; }
#pave .pv-dir i { position: absolute; left: calc(50% - 22px); top: 20px; width: 44px; height: 44px; border-radius: 50%; background: rgba(255,255,255,.22); box-shadow: 0 0 0 1px rgba(255,255,255,.25); transition: transform .06s linear; }
#pave .pv-dir.g .pv-g, #pave .pv-dir.d .pv-d { color: #ffff00; }
#pave .pv-dir.g i, #pave .pv-dir.d i { background: rgba(255,255,0,.4); }
#pave .pv-ped { position: fixed; right: max(14px, env(safe-area-inset-right)); bottom: max(18px, calc(env(safe-area-inset-bottom) + 8px)); display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; gap: 10px; align-items: end; }
#pave button { border: 0; color: #fff; background: rgba(0,0,0,.36); box-shadow: inset 0 0 0 1px rgba(255,255,255,.14); font: 700 12px/1 Focal, system-ui, sans-serif; letter-spacing: .12em; }
#pave button.on { background: rgba(255,255,0,.42); color: #100d0a; }
#pave .pv-hb { grid-column: 1; grid-row: 1; justify-self: center; width: 56px; height: 56px; border-radius: 50%; }
#pave .pv-fr { grid-column: 1; grid-row: 2; width: 74px; height: 84px; border-radius: 18px; }
#pave .pv-ga { grid-column: 2; grid-row: 1 / 3; width: 84px; height: 150px; border-radius: 22px; }
#pave .pv-ga b, #pave .pv-fr b { font-weight: 700; }
/* TÉLÉPHONE : un HUD plus compact, et rien sous les pouces. L'aide passe en haut, sous le score (en bas elle chevauchait le compteur). */
html.touch-ui #speedo { transform: scale(.8); transform-origin: right bottom; }
html.touch-ui #hint { bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 92px); left: 64px; right: 64px; font-size: 13px; }
html.pad-buttons #speedo { top: calc(max(10px, env(safe-area-inset-top)) + 54px); bottom: auto; transform: scale(.62); transform-origin: right top; }      /* les pédales prennent le bas : compteur en haut à droite */
html.pad-buttons #hint { left: 96px; right: 96px; }
html.touch-ui #fps { right: auto; left: max(16px, env(safe-area-inset-left)); bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 44px); font-size: 11px; opacity: .8; }      /* sous le bouton du mode : en bas il tombait sur les pédales */
html.pad-buttons #radio { bottom: calc(max(18px, calc(env(safe-area-inset-bottom) + 8px)) + 96px); max-width: max(140px, calc(100vw / var(--hud, 1) - 226px)); }      /* au-dessus de la barre de direction, pas sous les pédales */
html.pad-buttons #radio em { max-width: none; }
html.pad-buttons #sub { bottom: calc(max(18px, env(safe-area-inset-bottom)) + 184px); max-width: calc(100vw - 28px); }
html.pad-buttons #resetbtn { bottom: calc(max(18px, env(safe-area-inset-bottom)) + 112px); }
/* téléphone en paysage : peu de hauteur. Compteur en haut à droite quand les pédales prennent le bas, sous-titres et « Reset car »
   entre la barre de direction et les pédales, pédales un peu moins hautes */
@media (orientation: landscape) and (max-height: 520px) {
  html.touch-ui #speedo { transform: scale(.66); }
  html.touch-ui #hint { top: calc(max(10px, env(safe-area-inset-top)) + 88px); }
  html.touch-ui #sub { bottom: max(12px, env(safe-area-inset-bottom)); max-width: calc(100vw - 2 * var(--hud, 1) * 124px); }      /* entre le bouton « regarder derrière » et le compteur */
  html.touch-ui #radio { left: calc(max(14px, env(safe-area-inset-left)) + 62px); }      /* à droite des boutons du bord gauche : la radio peut monter sans les toucher */
  html.pad-buttons #speedo { top: calc(max(10px, env(safe-area-inset-top)) + 52px); bottom: auto; transform: scale(.6); transform-origin: right top; }
  html.pad-buttons #sub { bottom: max(14px, env(safe-area-inset-bottom)); max-width: max(260px, calc(100vw - 2 * var(--hud, 1) * 258px)); }      /* entre la barre et les pédales ; s'il n'y tient pas, il monte au-dessus (hudplace.js) */
  html.pad-buttons #radio { max-width: 320px; }
  html.pad-buttons #resetbtn { bottom: calc(max(14px, env(safe-area-inset-bottom)) + 58px); }
  #pave .pv-dir { height: 76px; border-radius: 38px; }
  #pave .pv-dir i { top: 16px; }
  #pave .pv-ga { height: 130px; } #pave .pv-fr { height: 72px; } #pave .pv-hb { width: 50px; height: 50px; }
}
html.photo #pave, html.paused #pave, html.photo #fsbtn { visibility: hidden; }
`;
