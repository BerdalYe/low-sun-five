// Low Sun: when the computer can't keep up.
// 1. The browser draws without the graphics card (hardware acceleration off, driver blocked): everything goes through the CPU and the game
//    runs at a few frames per second, even at the lowest. We detect it, switch to "minimum" and explain how to turn
//    acceleration back on in this browser.
// 2. The game is too slow (under 20 frames per second for a few seconds): the graphics drop one notch, down to minimum,
//    as long as the player hasn't picked a preset themselves during this game.

const ORDRE = ['minimum', 'lowest', 'low', 'medium', 'high', 'ultra', 'extreme'];
const VU = 'lowsun.logiciel.vu';

// the renderer: a software renderer's name, or a context refused when we demand "no major performance caveat"
export function detectSoftware(gl, opts) {
  let nameStr = '';
  try {
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    nameStr = String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
  } catch (err) { /* nothing */ }
  let refuse = false;
  try {
    const c = document.createElement('canvas'), g = c.getContext('webgl2', { ...opts, failIfMajorPerformanceCaveat: true });
    refuse = !g;
    if (g) { const l = g.getExtension('WEBGL_lose_context'); if (l) l.loseContext(); }
  } catch (err) { /* nothing */ }
  const byName = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|microsoft basic|\bwarp\b/i.test(nameStr);
  return { nameStr, logiciel: byName || refuse };
}

function browserInfo() {
  const u = navigator.userAgent;
  if (/Edg\//.test(u)) return { nameStr: 'Edge', address: 'edge://settings/system', gestureCb: 'turn on <b>Use graphics acceleration when available</b>, then click <b>Restart</b>.' };
  if (/OPR\//.test(u)) return { nameStr: 'Opera', address: 'opera://settings/system', gestureCb: 'turn on <b>Use hardware acceleration when available</b>, then restart Opera.' };
  if (/Firefox\//.test(u)) return { nameStr: 'Firefox', address: 'about:preferences', gestureCb: 'under <b>Performance</b>, untick <b>Use recommended performance settings</b>, tick <b>Use hardware acceleration when available</b>, then restart Firefox.' };
  if (/Chrome\//.test(u)) return { nameStr: 'Chrome', address: 'chrome://settings/system', gestureCb: 'turn on <b>Use graphics acceleration when available</b>, then click <b>Relaunch</b>.' };
  return { nameStr: 'your browser', address: '', gestureCb: 'look for <b>hardware acceleration</b> in its settings, turn it on and restart the browser.' };
}

export class SlowGuard {
  constructor({ cfg, logiciel, nameStr, active = true, resCanDrop = () => false }) {
    this.resCanDrop = resCanDrop;      // dynamic resolution (Auto) drops first
    this.cfg = cfg; this.logiciel = logiciel; this.nameStr = nameStr; this.active = active;
    this.acc = 0; this.n = 0; this.waitTime = 6; this.chosen = false; this.auto = false;
    // the player picks a preset themselves: we don't touch anything for the rest of this game
    let vu = cfg.s.preset;
    cfg.onChange((s) => { if (s.preset !== vu) { if (!this.auto) this.chosen = true; vu = s.preset; this.waitTime = 6; this.acc = 0; this.n = 0; } });
    if (!active) return;
    const st = document.createElement('style'); st.textContent = STYLE; document.head.appendChild(st);
    if (logiciel) {
      let already = false; try { already = !!localStorage.getItem(VU); localStorage.setItem(VU, '1'); } catch (e) { /* nothing */ }
      if (!already && cfg.s.preset !== 'minimum') this.lower('minimum', false);      // the first time only: after that it's their choice
      setTimeout(() => this.infoCard(), 600);
    }
  }

  lower(p, speak = true) {
    this.auto = true; this.cfg.set('preset', p); this.auto = false;
    if (speak) this.avis(`Graphics lowered to <b>${p === 'minimum' ? 'Min' : p[0].toUpperCase() + p.slice(1)}</b> to keep the game smooth. Change it in Settings → Graphics.`);
  }

  // ms: frame time; enJeu: no pause, no menu, no hidden tab
  // (less eager than before: a big burning pile-up slows even a good phone for a while, and the game then stayed low.
  // It has to be slow twice in a row, over five seconds each time, outside slow-motion crash shots; and without software rendering, we never
  // drop below Low by ourselves — the rest is up to the player, to whom we suggest it.)
  frame(ms, inPlay, calme = true) {
    if (!this.active || !inPlay || this.chosen) { this.acc = 0; this.n = 0; return; }
    if (this.waitTime > 0) { this.waitTime -= ms / 1000; return; }
    if (!calme) return;
    this.acc += Math.min(ms, 400); this.n++;
    if (this.acc < 5000) return;
    const avgMs = this.acc / this.n; this.acc = 0; this.n = 0;
    if (avgMs < 55 || this.resCanDrop()) { this.slowCount = 0; return; }      // 18 frames per second or better, or Auto resolution still has room
    this.slowCount = (this.slowCount || 0) + 1;
    if (this.slowCount < 2) return;
    this.slowCount = 0;
    const i = ORDRE.indexOf(this.cfg.s.preset), floorAt = this.logiciel ? 0 : ORDRE.indexOf('low');
    const towards = i < 0 ? 'low' : i > floorAt ? ORDRE[i - 1] : null;
    if (towards) { this.lower(towards); this.waitTime = 6; }
    else if (!this.suggested) { this.suggested = true; this.avis('Still slow? Try <b>Lowest</b> or <b>Min</b> in Settings → Graphics.'); }
  }

  avis(html) {
    let el = document.getElementById('avis');
    if (!el) { el = document.createElement('div'); el.id = 'avis'; document.body.appendChild(el); }
    el.innerHTML = html; el.classList.add('on');
    clearTimeout(this.tNotice); this.tNotice = setTimeout(() => el.classList.remove('on'), 7000);
  }

  infoCard() {
    if (document.getElementById('lent')) return;
    const nv = browserInfo();
    const el = document.createElement('div'); el.id = 'lent'; el.setAttribute('role', 'dialog');
    el.innerHTML = `<h3>Your graphics card isn't being used</h3>
<p>${nv.nameStr === 'your browser' ? 'Your browser' : nv.nameStr} is drawing the game with the processor alone, so it runs very slowly. Graphics are on <b>Min</b> for now.</p>
<p><b>To fix it:</b> ${nv.address ? `open <code>${nv.address}</code> in a new tab, ` : ''}${nv.gestureCb}</p>
<p class="lt-p">Still slow after that? Update the graphics driver (Windows Update → Advanced options → Optional updates) or try another browser.</p>
${this.nameStr ? `<p class="lt-n">Renderer: ${this.nameStr.replace(/[<>&]/g, '')}</p>` : ''}
<div class="lt-b">${nv.address ? '<button data-a="copier">Copy address</button>' : ''}<button data-a="ok" class="lt-ok">Got it</button></div>`;
    document.body.appendChild(el);
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'ok') el.remove();
      if (a === 'copier') {
        const b = e.target.closest('button');
        (navigator.clipboard ? navigator.clipboard.writeText(nv.address) : Promise.reject()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = nv.address; });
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
