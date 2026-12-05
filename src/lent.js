// Low Sun : quand l'ordinateur n'y arrive pas.
// 1. Le navigateur dessine sans la carte graphique (accélération matérielle coupée, pilote bloqué) : tout passe par le processeur et le jeu
//    tourne à quelques images par seconde, même au plus bas. On le détecte, on passe en « minimum » et on explique comment rallumer
//    l'accélération dans ce navigateur.
// 2. Le jeu est trop lent (moins de 20 images par seconde pendant quelques secondes) : les graphismes descendent d'un cran, jusqu'au minimum,
//    tant que le joueur n'a pas choisi lui-même un préréglage pendant cette partie.

const ORDRE = ['minimum', 'lowest', 'low', 'medium', 'high', 'ultra', 'extreme'];
const VU = 'lowsun.logiciel.vu';

// le moteur de rendu : un nom de rendu logiciel, ou un contexte refusé quand on exige « sans perte de performances majeure »
export function detecterLogiciel(gl, opts) {
  let nom = '';
  try {
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    nom = String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
  } catch (err) { /* rien */ }
  let refuse = false;
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2', { ...opts, failIfMajorPerformanceCaveat: true });
    refuse = !g;
    if (g) { const l = g.getExtension('WEBGL_lose_context'); if (l) l.loseContext(); }
  } catch (err) { /* rien */ }
  const parNom = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|microsoft basic|\bwarp\b/i.test(nom);
  return { nom, logiciel: parNom || refuse };
}

function navigateur() {
  const u = navigator.userAgent;
  if (/Edg\//.test(u)) return { nom: 'Edge', adr: 'edge://settings/system', geste: 'turn on <b>Use graphics acceleration when available</b>, then click <b>Restart</b>.' };
  if (/OPR\//.test(u)) return { nom: 'Opera', adr: 'opera://settings/system', geste: 'turn on <b>Use hardware acceleration when available</b>, then restart Opera.' };
  if (/Firefox\//.test(u)) return { nom: 'Firefox', adr: 'about:preferences', geste: 'under <b>Performance</b>, untick <b>Use recommended performance settings</b>, tick <b>Use hardware acceleration when available</b>, then restart Firefox.' };
  if (/Chrome\//.test(u)) return { nom: 'Chrome', adr: 'chrome://settings/system', geste: 'turn on <b>Use graphics acceleration when available</b>, then click <b>Relaunch</b>.' };
  return { nom: 'your browser', adr: '', geste: 'look for <b>hardware acceleration</b> in its settings, turn it on and restart the browser.' };
}

export class Lenteur {
  constructor({ cfg, logiciel, nom, actif = true, resPeutBaisser = () => false }) {
    this.resPeutBaisser = resPeutBaisser;      // la résolution dynamique (Auto) descend d'abord
    this.cfg = cfg; this.logiciel = logiciel; this.nom = nom; this.actif = actif;
    this.acc = 0; this.n = 0; this.attente = 6; this.choisi = false; this.auto = false;
    // le joueur choisit un préréglage lui-même : on ne touche plus à rien pendant cette partie
    let vu = cfg.s.preset;
    cfg.onChange((s) => { if (s.preset !== vu) { if (!this.auto) this.choisi = true; vu = s.preset; this.attente = 6; this.acc = 0; this.n = 0; } });
    if (!actif) return;
    const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
    if (logiciel) {
      let deja = false; try { deja = !!localStorage.getItem(VU); localStorage.setItem(VU, '1'); } catch (e) { /* rien */ }
      if (!deja && cfg.s.preset !== 'minimum') this.baisser('minimum', false);      // la première fois seulement : ensuite c'est son choix
      setTimeout(() => this.carte(), 600);
    }
  }

  baisser(p, dire = true) {
    this.auto = true; this.cfg.set('preset', p); this.auto = false;
    if (dire) this.avis(`Graphics lowered to <b>${p === 'minimum' ? 'Min' : p[0].toUpperCase() + p.slice(1)}</b> to keep the game smooth. Change it in Settings → Graphics.`);
  }

  // ms : durée de l'image ; enJeu : ni pause, ni menu, ni onglet caché
  // (moins pressé qu'avant : un gros carambolage en flammes ralentit un moment même un bon téléphone, et le jeu restait ensuite en bas.
  // Il faut être lent deux fois de suite, sur cinq secondes chaque fois, hors des plans de crash au ralenti ; et sans rendu logiciel, on ne
  // descend jamais sous Low tout seul — le reste est au choix du joueur, à qui on le suggère.)
  frame(ms, enJeu, calme = true) {
    if (!this.actif || !enJeu || this.choisi) { this.acc = 0; this.n = 0; return; }
    if (this.attente > 0) { this.attente -= ms / 1000; return; }
    if (!calme) return;
    this.acc += Math.min(ms, 400); this.n++;
    if (this.acc < 5000) return;
    const moy = this.acc / this.n; this.acc = 0; this.n = 0;
    if (moy < 55 || this.resPeutBaisser()) { this.lentN = 0; return; }      // 18 images par seconde ou mieux, ou la résolution Auto a encore de la marge
    this.lentN = (this.lentN || 0) + 1;
    if (this.lentN < 2) return;
    this.lentN = 0;
    const i = ORDRE.indexOf(this.cfg.s.preset), plancher = this.logiciel ? 0 : ORDRE.indexOf('low');
    const vers = i < 0 ? 'low' : i > plancher ? ORDRE[i - 1] : null;
    if (vers) { this.baisser(vers); this.attente = 6; }
    else if (!this.suggere) { this.suggere = true; this.avis('Still slow? Try <b>Lowest</b> or <b>Min</b> in Settings → Graphics.'); }
  }

  avis(html) {
    let el = document.getElementById('avis');
    if (!el) { el = document.createElement('div'); el.id = 'avis'; document.body.appendChild(el); }
    el.innerHTML = html; el.classList.add('on');
    clearTimeout(this.tAvis); this.tAvis = setTimeout(() => el.classList.remove('on'), 7000);
  }

  carte() {
    if (document.getElementById('lent')) return;
    const nv = navigateur();
    const el = document.createElement('div'); el.id = 'lent'; el.setAttribute('role', 'dialog');
    el.innerHTML = `<h3>Your graphics card isn't being used</h3>
<p>${nv.nom === 'your browser' ? 'Your browser' : nv.nom} is drawing the game with the processor alone, so it runs very slowly. Graphics are on <b>Min</b> for now.</p>
<p><b>To fix it:</b> ${nv.adr ? `open <code>${nv.adr}</code> in a new tab, ` : ''}${nv.geste}</p>
<p class="lt-p">Still slow after that? Update the graphics driver (Windows Update → Advanced options → Optional updates) or try another browser.</p>
${this.nom ? `<p class="lt-n">Renderer: ${this.nom.replace(/[<>&]/g, '')}</p>` : ''}
<div class="lt-b">${nv.adr ? '<button data-a="copier">Copy address</button>' : ''}<button data-a="ok" class="lt-ok">Got it</button></div>`;
    document.body.appendChild(el);
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'ok') el.remove();
      if (a === 'copier') {
        const b = e.target.closest('button');
        (navigator.clipboard ? navigator.clipboard.writeText(nv.adr) : Promise.reject()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = nv.adr; });
      }
    });
  }
}

const STYLE = `
#avis { position: fixed; left: 50%; top: calc(max(12px, env(safe-area-inset-top)) + 96px); transform: translate(-50%, -8px); max-width: min(90vw, 460px); padding: 9px 14px; border-radius: 10px;
  background: rgba(0,0,0,.66); color: #fff; font: 500 13.5px/1.35 Focal, system-ui, sans-serif; text-align: center; opacity: 0; pointer-events: none; transition: opacity .3s, transform .3s; z-index: 30; }
#avis.on { opacity: 1; transform: translate(-50%, 0); }
#avis b { color: #ffff00; font-weight: 600; }
#lent { position: fixed; left: 50%; top: max(16px, env(safe-area-inset-top)); transform: translateX(-50%); width: min(92vw, 470px); box-sizing: border-box; max-height: calc(100vh - 32px); overflow: auto;
  padding: 16px 18px 14px; border-radius: 16px; background: rgba(16,13,10,.94); box-shadow: 0 0 0 1.5px #ffff00 inset, 0 16px 40px rgba(0,0,0,.5);
  color: #fff; font: 400 14px/1.45 Focal, system-ui, sans-serif; z-index: 60; }
#lent h3 { margin: 0 0 8px; font-size: 17px; font-weight: 700; color: #ffff00; }
#lent p { margin: 0 0 9px; }
#lent b { font-weight: 600; }
#lent code { padding: 1px 6px; border-radius: 5px; background: rgba(255,255,255,.12); font: 500 13px/1.3 ui-monospace, Consolas, monospace; white-space: nowrap; }
#lent .lt-p { font-size: 13px; opacity: .8; }
#lent .lt-n { font-size: 11px; opacity: .5; word-break: break-word; }
#lent .lt-b { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
#lent button { padding: 9px 14px; border: 0; border-radius: 999px; background: rgba(255,255,255,.12); color: #fff; font: 600 13.5px/1 Focal, system-ui, sans-serif; cursor: pointer; }
#lent button.lt-ok { background: #ffff00; color: #100d0a; }
`;
