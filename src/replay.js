// Low Sun : replays et galerie. L'image du jeu est recopiée en petit dans une toile 2D filmée en continu par deux
// enregistreurs décalés (chacun repart toutes les 8 s) : au premier gros choc, celui qui tourne depuis le plus longtemps est gardé,
// ce qui donne quelques secondes avant l'impact. Il s'arrête quand tout s'est calmé ; la vidéo part dans la galerie (IndexedDB)
// et un replay instantané s'affiche dans le coin. Les photos du mode photo vont dans la même galerie.

const SEG = 8, AVANT_MIN = 0.8, QUEUE = 1.8, MAXI = 24, GARDE = 16;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
// avc3 d'abord : il accepte que la taille de l'image change en cours d'enregistrement (plein écran, téléphone qu'on tourne), avc1 non
const MIMES = ['video/mp4;codecs=avc3.42E01E,mp4a.40.2', 'video/mp4;codecs=avc3', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

// ---------- stockage ----------
class Store {
  constructor() { this.db = null; }
  ouvrir() {
    if (this.db) return Promise.resolve(this.db);
    return this.pr || (this.pr = new Promise((ok, ko) => {
      if (!window.indexedDB) return ko(new Error('pas d’IndexedDB'));
      const r = indexedDB.open('lowsun', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('media', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => { this.db = r.result; ok(this.db); };
      r.onerror = () => ko(r.error);
    }));
  }
  async tx(mode, fn) {
    const db = await this.ouvrir();
    return new Promise((ok, ko) => { const t = db.transaction('media', mode), st = t.objectStore('media'); const r = fn(st); t.oncomplete = () => ok(r && r.result); t.onerror = () => ko(t.error); });
  }
  ajouter(item) { return this.tx('readwrite', (st) => st.add(item)); }
  maj(item) { return this.tx('readwrite', (st) => st.put(item)); }
  suppr(id) { return this.tx('readwrite', (st) => st.delete(id)); }
  async tous() { const L = await this.tx('readonly', (st) => st.getAll()); return (L || []).sort((a, b) => b.t - a.t); }
  // on garde les 16 vidéos les plus récentes, plus toutes celles marquées d'une étoile
  async elaguer() {
    const L = (await this.tous()).filter(x => x.kind === 'clip' && !x.star);
    for (const x of L.slice(GARDE)) await this.suppr(x.id);
  }
}

export class Replay {
  constructor({ canvas, sound, cfg, isTouch, visible = true }) {
    this.src = canvas; this.sound = sound; this.cfg = cfg; this.isTouch = isTouch;
    this.store = new Store();
    this.slots = [{ n: 0 }, { n: 1 }];
    this.garde = null; this.pause = false; this.t = 0; this.audioAjoute = false;
    this.mime = typeof MediaRecorder !== 'undefined' ? MIMES.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) : null;
    this.ok = !!(this.mime && canvas.captureStream);
    this.viewer = null; this.onOpen = () => {};
    if (visible) this.build();
  }
  get actif() { return this.ok && this.cfg.s.record; }

  // ---------- enregistrement ----------
  preparer() {
    if (this.rc) return;
    const rc = this.rc = document.createElement('canvas');
    this.ctx = rc.getContext('2d', { alpha: false });
    this.taille();
    this.flux = rc.captureStream(30);
  }
  taille() {
    const w = this.src.width, h = this.src.height, L = this.isTouch ? 960 : 1280, k = Math.min(1, L / Math.max(w, h));
    const W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
    if (this.rc.width !== W || this.rc.height !== H) { this.rc.width = W; this.rc.height = H; }
  }
  lancer(slot) {
    // la piste du son arrive au premier geste : les enregistreurs qui démarrent ensuite l'emportent
    if (!this.audioAjoute && this.sound.flux) { const a = this.sound.flux(); if (a) { for (const t of a.getAudioTracks()) this.flux.addTrack(t); this.audioAjoute = true; } }
    let mr;
    try { mr = new MediaRecorder(this.flux, { mimeType: this.mime, videoBitsPerSecond: this.isTouch ? 2.5e6 : 4.5e6 }); } catch (e) { this.ok = false; console.warn('replay : ' + e); return; }
    // each recorder keeps its own chunks: a stopped recorder's last chunk arrives after the next one has started
    const parts = mr.parts = [];
    slot.mr = mr; slot.t0 = this.t; slot.garde = false;
    mr.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    mr.start(1000);
  }
  arreter(slot, garder) {
    const mr = slot.mr; if (!mr) return;
    slot.mr = null;
    const parts = mr.parts, meta = garder;
    if (garder) mr.onstop = () => this.finir(new Blob(parts, { type: this.mime.split(';')[0] }), meta);
    try { mr.stop(); } catch { /* rien */ }
  }
  // appelé après chaque image du jeu (temps réel) : recopie l'image, fait tourner les enregistreurs, ferme un replay calmé
  frame(dt, enPause, action, hud) {
    if (!this.actif) { if (this.rc) this.couper(); return; }
    this.preparer();
    if (enPause !== this.pause) { this.pause = enPause; for (const s of this.slots) if (s.mr) { try { enPause ? s.mr.pause() : s.mr.resume(); } catch { /* rien */ } } }
    if (enPause) return;
    this.t += dt;
    this.taille();
    const c = this.ctx, W = this.rc.width, H = this.rc.height;
    c.drawImage(this.src, 0, 0, W, H);
    this.incruster(c, W, H, hud);
    // deux enregistreurs décalés d'une demi-période
    for (const s of this.slots) {
      if (!s.mr && !s.garde && (s.n === 0 || this.t > SEG / 2)) this.lancer(s);
      else if (s.mr && !s.garde && this.t - s.t0 > SEG) { this.arreter(s, null); this.lancer(s); }
    }
    const g = this.garde;
    if (g) {
      if (!g.vignette && this.t > g.tVignette) g.vignette = this.vignette();
      if (action) g.tAction = this.t;
      g.hud = hud && hud.pts ? hud : g.hud;
      if (this.t - g.tAction > QUEUE || this.t - g.slot.t0 > MAXI) this.clore();
    }
  }
  // un choc du joueur : on garde l'enregistreur le plus ancien (ou on prolonge le replay en cours)
  marquer(titre) {
    if (!this.actif || !this.rc) return;
    if (this.garde) { this.garde.tAction = this.t; return; }
    const prets = this.slots.filter(s => s.mr && this.t - s.t0 > AVANT_MIN).sort((a, b) => a.t0 - b.t0);
    const s = prets[0]; if (!s) return;
    s.garde = true;
    this.garde = { slot: s, tAction: this.t, tVignette: this.t + 0.7, titre, debut: s.t0 };
  }
  clore() {
    const g = this.garde; this.garde = null;
    const s = g.slot, hud = g.hud || {};
    this.arreter(s, { titre: hud.pts ? `+${fmt(hud.pts)}` : g.titre, pts: hud.pts || 0, mode: g.titre, dur: this.t - s.t0, vignette: g.vignette || this.vignette() });
    s.garde = false;
  }
  couper() { for (const s of this.slots) this.arreter(s, null); this.garde = null; }
  vignette() {
    const v = document.createElement('canvas'), k = 320 / this.rc.width;
    v.width = 320; v.height = Math.round(this.rc.height * k);
    v.getContext('2d').drawImage(this.rc, 0, 0, v.width, v.height);
    return v.toDataURL('image/jpeg', 0.72);
  }
  incruster(c, W, H, hud) {
    const u = H / 720;
    c.save();
    c.textAlign = 'right'; c.textBaseline = 'alphabetic';
    c.font = `600 ${Math.round(20 * u)}px Focal, system-ui, sans-serif`;
    c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 12 * u;
    c.fillStyle = 'rgba(255,255,255,.85)';
    c.fillText('LOW SUN', W - 22 * u, H - 22 * u);
    if (hud && hud.pts > 0) {
      c.textAlign = 'center';
      c.font = `700 ${Math.round(40 * u)}px Focal, system-ui, sans-serif`;
      c.fillStyle = '#ffff00';
      const txt = `+${fmt(hud.pts)}${hud.mult > 1 ? `  ×${hud.mult}` : ''}`;
      c.fillText(txt, W / 2, 58 * u);
      if (hud.info) { c.font = `500 ${Math.round(17 * u)}px Focal, system-ui, sans-serif`; c.fillStyle = '#fff'; c.fillText(hud.info, W / 2, 86 * u); }
    }
    c.restore();
  }
  async finir(blob, meta) {
    if (!blob.size) return;
    const item = { kind: 'clip', t: Date.now(), blob, mime: blob.type, thumb: meta.vignette, titre: meta.titre, pts: meta.pts, mode: meta.mode, dur: meta.dur, star: false };
    try { item.id = await this.store.ajouter(item); await this.store.elaguer(); } catch (e) { console.warn('replay : ' + e); }
    this.instantane(item);
    if (this.onSaved) this.onSaved(item);
  }
  async ajouterPhoto(blob, thumb) {
    const item = { kind: 'photo', t: Date.now(), blob, mime: blob.type, thumb, titre: 'Photo', star: false };
    try { item.id = await this.store.ajouter(item); } catch (e) { console.warn('photo : ' + e); }
    return item;
  }

  // ---------- replay instantané ----------
  instantane(item) {
    if (!this.toast) return;
    clearTimeout(this.tToast);
    if (this.urlToast) URL.revokeObjectURL(this.urlToast);
    const url = this.urlToast = URL.createObjectURL(item.blob);
    this.toast.innerHTML = `<video muted playsinline loop autoplay src="${url}"></video><div class="rt-l"><span>Instant replay</span><b>${item.titre || ''}</b></div>`;
    this.toast.querySelector('video').playbackRate = 0.75;
    this.toast.classList.add('on');
    this.toast.onclick = () => { this.toast.classList.remove('on'); this.ouvrir(item); };
    this.tToast = setTimeout(() => this.toast.classList.remove('on'), 11000);
  }

  // ---------- galerie ----------
  async galerie(el) {
    if (!el) return;
    let L = [];
    try { L = await this.store.tous(); } catch { /* rien */ }
    if (!this.ok && !L.length) { el.innerHTML = '<p class="gl-vide">Video recording is not supported in this browser.</p>'; return; }
    if (!L.length) { el.innerHTML = '<p class="gl-vide">No replays yet. Crash into something, or take a photo in photo mode.</p>'; return; }
    el.innerHTML = '<div class="gl-grid"></div>';
    const g = el.firstChild;
    for (const x of L) {
      const b = document.createElement('button'); b.className = 'gl-it';
      const d = new Date(x.t);
      b.innerHTML = `<img alt="" src="${x.thumb || ''}"><i>${x.kind === 'photo' ? 'Photo' : `${Math.round(x.dur || 0)}s`}</i>${x.star ? '<em>★</em>' : ''}<span><b></b><small></small></span>`;
      b.querySelector('b').textContent = x.kind === 'photo' ? 'Photo' : (x.titre || 'Replay');
      b.querySelector('small').textContent = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      b.addEventListener('click', () => this.ouvrir(x, () => this.galerie(el)));
      g.appendChild(b);
    }
  }
  nomFichier(x) {
    const d = new Date(x.t), p = (n) => String(n).padStart(2, '0');
    const ext = x.kind === 'photo' ? (x.mime.includes('jpeg') ? 'jpg' : 'png') : (x.mime.includes('mp4') ? 'mp4' : 'webm');
    return `low-sun-${x.kind === 'photo' ? 'photo' : 'replay'}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
  }
  telecharger(x) {
    const a = document.createElement('a'), url = URL.createObjectURL(x.blob);
    a.href = url; a.download = this.nomFichier(x); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async partager(x) {
    const f = new File([x.blob], this.nomFichier(x), { type: x.mime.split(';')[0] });
    try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: 'Low Sun' }); return ''; } } catch (e) { if (e && e.name === 'AbortError') return ''; }
    this.telecharger(x); return 'Sharing isn’t available here, so it was downloaded instead.';
  }
  ouvrir(x, apres) {
    const v = this.viewer; if (!v) return;
    if (this.urlV) URL.revokeObjectURL(this.urlV);
    const url = this.urlV = URL.createObjectURL(x.blob), clip = x.kind === 'clip';
    v.innerHTML = `
      <div class="vw-card">
        <div class="vw-media">${clip ? `<video src="${url}" controls autoplay loop playsinline></video>` : `<img alt="Photo" src="${url}">`}</div>
        <div class="vw-bar">
          ${clip ? '<div class="vw-sp"><button data-r="0.25">¼×</button><button data-r="0.5">½×</button><button data-r="1" class="on">1×</button></div>' : ''}
          <button data-a="star" class="${x.star ? 'on' : ''}" aria-label="Keep">${x.star ? '★ Kept' : '☆ Keep'}</button>
          ${clip && !x.vertical ? '<button data-a="vert" title="9:16 for TikTok, Reels and Shorts">Make vertical</button>' : ''}
          <button data-a="share">Share</button><button data-a="dl">Download</button><button data-a="del">Delete</button><button data-a="close" class="vw-go">Close</button>
        </div>
        <div class="vw-msg"></div>
      </div>`;
    v.classList.add('on'); this.ouvert = true; this.onOpen(true);
    v.onclick = async (e) => {
      if (e.target === v) return this.fermer(apres);
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.r) { v.querySelector('video').playbackRate = +b.dataset.r; for (const o of v.querySelectorAll('[data-r]')) o.classList.toggle('on', o === b); return; }
      const a = b.dataset.a, msg = v.querySelector('.vw-msg');
      if (a === 'close') this.fermer(apres);
      if (a === 'dl') this.telecharger(x);
      if (a === 'share') msg.textContent = await this.partager(x);
      if (a === 'vert') { const vv = v.querySelector('video'); if (vv) vv.pause(); b.disabled = true; const v2 = await this.vertical(x, (k) => { msg.textContent = `Making vertical video… ${Math.round(k * 100)}%`; }); b.disabled = false; if (v2) { msg.textContent = ''; this.fermer(); this.ouvrir(v2, apres); } else msg.textContent = 'Could not make the vertical version in this browser.'; }
      if (a === 'star') { x.star = !x.star; b.classList.toggle('on', x.star); b.textContent = x.star ? '★ Kept' : '☆ Keep'; msg.textContent = x.star ? 'Kept: this one won’t be cleared out with old replays.' : ''; try { await this.store.maj(x); } catch { /* rien */ } }
      if (a === 'del') { if (b.dataset.sur) { try { await this.store.suppr(x.id); } catch { /* rien */ } this.fermer(apres); } else { b.dataset.sur = '1'; b.textContent = 'Delete for good?'; b.classList.add('vw-danger'); } }
    };
  }
  // VERTICAL : refilme le replay recadré en 9:16 (le milieu de l'image), avec le son, en temps réel ; la copie va dans la galerie
  vertical(x, progres) {
    return new Promise((ok) => {
      const v = document.createElement('video'), url = URL.createObjectURL(x.blob);
      v.src = url; v.playsInline = true; v.muted = false; v.volume = 0.0001;
      // dans la page (invisible) : un navigateur cesse de décoder une vidéo qui n'y est pas
      v.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1';
      document.body.appendChild(v);
      const nettoyer = () => { v.remove(); URL.revokeObjectURL(url); };
      v.onerror = () => { nettoyer(); ok(null); };
      v.onloadedmetadata = async () => {
        const vw = v.videoWidth, vh = v.videoHeight;
        if (!vw || !vh) { nettoyer(); return ok(null); }
        const H = 1280, W = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { alpha: false });
        const flux = c.captureStream(30);
        try { const a = (v.captureStream || v.mozCaptureStream).call(v); for (const t of a.getAudioTracks()) flux.addTrack(t); } catch { /* sans son */ }
        let mr; try { mr = new MediaRecorder(flux, { mimeType: this.mime, videoBitsPerSecond: 5e6 }); } catch { nettoyer(); return ok(null); }
        const parts = []; mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
        // recadrage : le milieu de l'image, à la hauteur pleine ; une source déjà verticale est simplement mise à l'échelle
        const sw = Math.min(vw, vh * W / H), sx = (vw - sw) / 2;
        let fini = false, thumb = null, tDessin = 0;
        const dessiner = () => {
          if (fini) return;
          tDessin = performance.now();
          g.drawImage(v, sx, 0, sw, vh, 0, 0, W, H);
          g.save(); g.textAlign = 'center'; g.font = '600 30px Focal, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.88)'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 16;
          g.fillText('LOW SUN', W / 2, H - 70); g.restore();
          if (!thumb && v.currentTime > Math.min(1, v.duration / 3)) { const t = document.createElement('canvas'); t.width = 180; t.height = 320; t.getContext('2d').drawImage(c, 0, 0, 180, 320); thumb = t.toDataURL('image/jpeg', 0.75); }
          if (isFinite(v.duration) && v.duration > 0) progres(Math.min(1, v.currentTime / v.duration));
        };
        const boucle = () => { if (fini) return; dessiner(); (v.requestVideoFrameCallback ? v.requestVideoFrameCallback.bind(v) : requestAnimationFrame)(boucle); };
        // filet : si les rappels d'image s'arrêtent, on dessine quand même à 30 images par seconde
        const filet = setInterval(() => { if (!fini && performance.now() - tDessin > 60) dessiner(); }, 33);
        v.onended = () => { fini = true; clearInterval(filet); try { mr.stop(); } catch { /* rien */ } };
        mr.onstop = async () => {
          nettoyer();
          const blob = new Blob(parts, { type: this.mime.split(';')[0] });
          if (!blob.size) return ok(null);
          const item = { kind: 'clip', vertical: true, t: Date.now(), blob, mime: blob.type, thumb, titre: (x.titre || 'Replay') + ' · vertical', pts: x.pts, mode: x.mode, dur: x.dur, star: false };
          try { item.id = await this.store.ajouter(item); } catch { /* rien */ }
          ok(item);
        };
        mr.start(1000);
        try { await v.play(); } catch { fini = true; clearInterval(filet); mr.stop(); return; }
        boucle();
      };
    });
  }
  fermer(apres) {
    const v = this.viewer; if (!v || !this.ouvert) return;
    v.classList.remove('on'); v.innerHTML = ''; this.ouvert = false;
    if (this.urlV) { URL.revokeObjectURL(this.urlV); this.urlV = null; }
    this.onOpen(false);
    if (apres) apres();
  }

  build() {
    const css = document.createElement('style'); css.textContent = STYLE; document.head.appendChild(css);
    this.toast = document.createElement('button'); this.toast.id = 'rtoast'; this.toast.setAttribute('aria-label', 'Open instant replay');
    this.viewer = document.createElement('div'); this.viewer.id = 'viewer'; this.viewer.setAttribute('role', 'dialog');
    for (const e of [this.toast, this.viewer]) { e.addEventListener('pointerdown', (ev) => ev.stopPropagation()); document.body.appendChild(e); }
  }
}

const STYLE = `
#rtoast { position: fixed; z-index: 6; left: max(14px, env(safe-area-inset-left)); bottom: max(54px, calc(env(safe-area-inset-bottom) + 42px)); width: min(42vw, 260px); padding: 0; border: 0; border-radius: 12px;
  overflow: hidden; background: #000; color: #fff; cursor: pointer; box-shadow: 0 0 0 1px rgba(255,255,255,.2), 0 10px 30px rgba(0,0,0,.45); opacity: 0; transform: translateY(12px); pointer-events: none;
  transition: opacity .35s, transform .35s; font-family: Focal, system-ui, sans-serif; text-align: left; }
#rtoast.on { opacity: 1; transform: none; pointer-events: auto; }
#rtoast video { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
#rtoast .rt-l { position: absolute; left: 0; right: 0; bottom: 0; padding: 18px 10px 7px; background: linear-gradient(transparent, rgba(0,0,0,.75)); }
#rtoast .rt-l span { display: block; font-size: 10px; font-weight: 600; letter-spacing: .2em; text-transform: uppercase; color: #ffff00; }
#rtoast .rt-l b { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
html.paused #rtoast, html.photo #rtoast { opacity: 0; pointer-events: none; }
/* TÉLÉPHONE : en haut à gauche, sous le bouton du mode. En bas à gauche il était sur la barre de direction (et au-dessus d'elle :
   il prenait le pouce, et un coup de volant ouvrait le replay) */
html.touch-ui #rtoast { bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 46px); width: min(40vw, 190px); transform: translateY(-12px); }
html.touch-ui #rtoast.on { transform: none; }
html.touch-ui #rtoast .rt-l { padding: 14px 8px 5px; }
html.touch-ui #rtoast .rt-l b { font-size: 13px; }
@media (orientation: landscape) and (max-height: 520px) { html.touch-ui #rtoast { left: calc(max(14px, env(safe-area-inset-left)) + 62px); width: min(28vw, 180px); } }      /* à droite des boutons du bord gauche */
#viewer { position: fixed; inset: 0; z-index: 30; display: none; align-items: center; justify-content: center; padding: max(14px, env(safe-area-inset-top)) 14px max(14px, env(safe-area-inset-bottom));
  background: rgba(0,0,0,.82); font-family: Focal, system-ui, sans-serif; color: #fff; }
#viewer.on { display: flex; }
#viewer .vw-card { width: min(100%, 1100px); max-height: 100%; display: flex; flex-direction: column; gap: 10px; }
#viewer .vw-media { min-height: 0; display: flex; justify-content: center; }
#viewer video, #viewer img { display: block; max-width: 100%; max-height: calc(100vh - 130px); max-height: calc(100dvh - 130px); border-radius: 12px; background: #000; box-shadow: 0 0 0 1px rgba(255,255,255,.12); }
#viewer .vw-bar { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
#viewer button { border: 0; border-radius: 10px; padding: 10px 14px; background: rgba(255,255,255,.12); color: #fff; font: 600 13.5px/1 Focal, system-ui, sans-serif; letter-spacing: .02em; cursor: pointer; }
#viewer button:hover { background: rgba(255,255,255,.2); }
#viewer button:focus-visible { outline: 2px solid #ffff00; outline-offset: 2px; }
#viewer button.on { color: #ffff00; }
#viewer .vw-sp { display: inline-flex; gap: 2px; padding: 3px; border-radius: 12px; background: rgba(255,255,255,.08); }
#viewer .vw-sp button { padding: 7px 10px; background: transparent; }
#viewer .vw-sp button.on { background: #ffff00; color: #111; }
#viewer .vw-go { background: #ffff00; color: #111; }
#viewer .vw-go:hover { background: #ffff55; }
#viewer .vw-danger { background: #a3241b; }
#viewer .vw-msg { min-height: 1em; text-align: center; font-size: 13px; opacity: .8; }
.gl-vide { margin: 4px 0; font-size: 14px; line-height: 1.45; opacity: .65; }
.gl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 10px; }
.gl-it { position: relative; display: block; padding: 0; border: 0; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); text-align: left; box-shadow: 0 0 0 1px rgba(255,255,255,.08) inset; }
.gl-it:hover { box-shadow: 0 0 0 2px #ffff00 inset; }
.gl-it img { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #222; }
#viewer button:disabled { opacity: .5; cursor: wait; }
.gl-it i { position: absolute; top: 6px; left: 6px; padding: 3px 6px; border-radius: 6px; background: rgba(0,0,0,.6); font-style: normal; font-size: 10.5px; font-weight: 600; letter-spacing: .08em; }
.gl-it em { position: absolute; top: 5px; right: 7px; font-style: normal; color: #ffff00; text-shadow: 0 1px 4px #000; }
.gl-it span { display: block; padding: 7px 9px 8px; }
.gl-it b { display: block; font-size: 13.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gl-it small { display: block; margin-top: 2px; font-size: 11px; opacity: .55; }
`;
