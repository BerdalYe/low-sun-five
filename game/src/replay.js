// Low Sun: replays and gallery. The game image is copied small into a 2D canvas filmed continuously by two
// staggered recorders (each restarts every 8 s): on the first big impact, the one running the longest is kept,
// which gives a few seconds before the impact. It stops when everything has calmed down; the video goes to the gallery (IndexedDB)
// and an instant replay shows in the corner. Photo mode pictures go to the same gallery.

const SEG = 8, AVANT_MIN = 0.8, QUEUE = 1.8, MAXI = 24, GARDE = 16;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
import { tr } from './i18n.js';
import { ownLinks } from './portal.js';
const SITE = 'low-sun.berdal.dev';      // SHARE: on every clip, so whoever sees it knows where to play
// avc3 first: it accepts the image size changing mid-recording (fullscreen, phone being rotated), avc1 doesn't
const MIMES = ['video/mp4;codecs=avc3.42E01E,mp4a.40.2', 'video/mp4;codecs=avc3', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

// ---------- storage ----------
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
  addItem(item) { return this.tx('readwrite', (st) => st.add(item)); }
  updateAll(item) { return this.tx('readwrite', (st) => st.put(item)); }
  deleteIt(id) { return this.tx('readwrite', (st) => st.delete(id)); }
  async everyone() { const L = await this.tx('readonly', (st) => st.getAll()); return (L || []).map((x) => { if (x.title === undefined && x.titre !== undefined) x.title = x.titre; return x; }).sort((a, b) => b.t - a.t); }      // (clips saved before the English rename keep 'titre')
  // we keep the 16 most recent videos, plus all those marked with a star
  async prune() {
    const L = (await this.everyone()).filter(x => x.kind === 'clip' && !x.star);
    for (const x of L.slice(GARDE)) await this.deleteIt(x.id);
  }
}

export class Replay {
  constructor({ canvas, sound, cfg, isTouch, visible = true }) {
    this.src = canvas; this.sound = sound; this.cfg = cfg; this.isTouch = isTouch;
    this.store = new Store();
    this.slots = [{ n: 0 }, { n: 1 }];
    this.keep = null; this.pause = false; this.t = 0; this.audioAdded = false;
    this.mime = typeof MediaRecorder !== 'undefined' ? MIMES.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) : null;
    this.ok = !!(this.mime && canvas.captureStream);
    this.viewer = null; this.onOpen = () => {};
    if (visible) this.build();
  }
  get active() { return this.ok && this.cfg.s.record; }

  // ---------- recording ----------
  prepare() {
    if (this.rc) return;
    const rc = this.rc = document.createElement('canvas');
    this.ctx = rc.getContext('2d', { alpha: false });
    this.sizeOf();
    this.flux = rc.captureStream(30);
  }
  sizeOf() {
    const w = this.src.width, h = this.src.height, L = this.isTouch ? 960 : 1280, k = Math.min(1, L / Math.max(w, h));
    const W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
    if (this.rc.width !== W || this.rc.height !== H) { this.rc.width = W; this.rc.height = H; }
  }
  launchIt(slot) {
    // the sound track arrives on the first gesture: recorders that start afterwards take it
    if (!this.audioAdded && this.sound.flux) { const a = this.sound.flux(); if (a) { for (const t of a.getAudioTracks()) this.flux.addTrack(t); this.audioAdded = true; } }
    let mr;
    try { mr = new MediaRecorder(this.flux, { mimeType: this.mime, videoBitsPerSecond: this.isTouch ? 2.5e6 : 4.5e6 }); } catch (e) { this.ok = false; console.warn('replay: ' + e); return; }
    // each recorder keeps its own chunks: a stopped recorder's last chunk arrives after the next one has started
    const parts = mr.parts = [];
    slot.mr = mr; slot.t0 = this.t; slot.keep = false;
    mr.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    mr.start(1000);
  }
  stopAll(slot, keepIt) {
    const mr = slot.mr; if (!mr) return;
    slot.mr = null;
    const parts = mr.parts, meta = keepIt;
    if (keepIt) mr.onstop = () => this.finish(new Blob(parts, { type: this.mime.split(';')[0] }), meta);
    try { mr.stop(); } catch { /* nothing */ }
  }
  // called after each game frame (real time): copies the image, runs the recorders, closes a calmed replay
  frame(dt, paused, action, hud) {
    if (!this.active) { if (this.rc) this.cutOff(); return; }
    this.prepare();
    if (paused !== this.pause) { this.pause = paused; for (const s of this.slots) if (s.mr) { try { paused ? s.mr.pause() : s.mr.resume(); } catch { /* nothing */ } } }
    if (paused) return;
    this.t += dt;
    this.sizeOf();
    const c = this.ctx, W = this.rc.width, H = this.rc.height;
    c.drawImage(this.src, 0, 0, W, H);
    this.inlay(c, W, H, hud);
    // two recorders staggered by half a period
    for (const s of this.slots) {
      if (!s.mr && !s.keep && (s.n === 0 || this.t > SEG / 2)) this.launchIt(s);
      else if (s.mr && !s.keep && this.t - s.t0 > SEG) { this.stopAll(s, null); this.launchIt(s); }
    }
    const g = this.keep;
    if (g) {
      if (!g.vignette && this.t > g.tThumb) g.vignette = this.vignette();
      if (action) g.tAct = this.t;
      g.hud = hud && hud.pts ? hud : g.hud;
      if (this.t - g.tAct > QUEUE || this.t - g.slot.t0 > MAXI) this.closeIt();
    }
  }
  // a player impact: we keep the oldest recorder (or extend the replay in progress)
  mark(title) {
    if (!this.active || !this.rc) return;
    if (this.keep) { this.keep.tAct = this.t; return; }
    const readyList = this.slots.filter(s => s.mr && this.t - s.t0 > AVANT_MIN).sort((a, b) => a.t0 - b.t0);
    const s = readyList[0]; if (!s) return;
    s.keep = true;
    this.keep = { slot: s, tAct: this.t, tThumb: this.t + 0.7, title, debut: s.t0 };
  }
  closeIt() {
    const g = this.keep; this.keep = null;
    const s = g.slot, hud = g.hud || {};
    this.stopAll(s, { title: hud.pts ? `+${fmt(hud.pts)}` : g.title, pts: hud.pts || 0, mode: g.title, dur: this.t - s.t0, vignette: g.vignette || this.vignette() });
    s.keep = false;
  }
  cutOff() { for (const s of this.slots) this.stopAll(s, null); this.keep = null; }
  vignette() {
    const v = document.createElement('canvas'), k = 320 / this.rc.width;
    v.width = 320; v.height = Math.round(this.rc.height * k);
    v.getContext('2d').drawImage(this.rc, 0, 0, v.width, v.height);
    return v.toDataURL('image/jpeg', 0.72);
  }
  inlay(c, W, H, hud) {
    const u = H / 720;
    c.save();
    c.textAlign = 'right'; c.textBaseline = 'alphabetic';
    c.font = `600 ${Math.round(20 * u)}px Focal, system-ui, sans-serif`;
    c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 12 * u;
    c.fillStyle = 'rgba(255,255,255,.85)';
    c.fillText('LOW SUN', W - 22 * u, ownLinks ? H - 44 * u : H - 22 * u);
    if (ownLinks) { c.font = `500 ${Math.round(14 * u)}px Focal, system-ui, sans-serif`; c.fillStyle = 'rgba(255,255,255,.72)'; c.fillText(SITE, W - 22 * u, H - 24 * u); }      // (PORTALS: their rules, no address)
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
  async finish(blob, meta) {
    if (!blob.size) return;
    const item = { kind: 'clip', t: Date.now(), blob, mime: blob.type, thumb: meta.vignette, title: meta.title, pts: meta.pts, mode: meta.mode, dur: meta.dur, star: false };
    try { item.id = await this.store.addItem(item); await this.store.prune(); } catch (e) { console.warn('replay: ' + e); }
    this.instantReplay(item);
    if (this.onSaved) this.onSaved(item);
  }
  async addPhoto(blob, thumb) {
    const item = { kind: 'photo', t: Date.now(), blob, mime: blob.type, thumb, title: 'Photo', star: false };
    try { item.id = await this.store.addItem(item); } catch (e) { console.warn('photo: ' + e); }
    return item;
  }

  // ---------- instant replay ----------
  instantReplay(item) {
    if (!this.toast) return;
    clearTimeout(this.tToast);
    if (this.urlToast) URL.revokeObjectURL(this.urlToast);
    const url = this.urlToast = URL.createObjectURL(item.blob);
    this.toast.innerHTML = `<video muted playsinline loop autoplay src="${url}"></video><div class="rt-l"><span>Instant replay</span><b>${item.title || ''}</b></div>`;
    this.toast.querySelector('video').playbackRate = 0.75;
    this.toast.classList.add('on');
    this.toast.onclick = () => { this.toast.classList.remove('on'); this.ouvrir(item); };
    this.tToast = setTimeout(() => this.toast.classList.remove('on'), 11000);
  }

  // ---------- gallery ----------
  async gallery(el) {
    if (!el) return;
    let L = [];
    try { L = await this.store.everyone(); } catch { /* nothing */ }
    if (!this.ok && !L.length) { el.innerHTML = '<p class="gl-vide">Video recording is not supported in this browser.</p>'; return; }
    if (!L.length) { el.innerHTML = '<p class="gl-vide">No replays yet. Crash into something, or take a photo in photo mode.</p>'; return; }
    el.innerHTML = '<div class="gl-grid"></div>';
    const g = el.firstChild;
    for (const x of L) {
      const b = document.createElement('button'); b.className = 'gl-it';
      const d = new Date(x.t);
      b.innerHTML = `<img alt="" src="${x.thumb || ''}"><i>${x.kind === 'photo' ? 'Photo' : `${Math.round(x.dur || 0)}s`}</i>${x.star ? '<em>★</em>' : ''}<span><b></b><small></small></span>`;
      b.querySelector('b').textContent = x.kind === 'photo' ? 'Photo' : (x.title || 'Replay');
      b.querySelector('small').textContent = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      b.addEventListener('click', () => this.ouvrir(x, () => this.gallery(el)));
      g.appendChild(b);
    }
  }
  fileName(x) {
    const d = new Date(x.t), p = (n) => String(n).padStart(2, '0');
    const ext = x.kind === 'photo' ? (x.mime.includes('jpeg') ? 'jpg' : 'png') : (x.mime.includes('mp4') ? 'mp4' : 'webm');
    return `low-sun-${x.kind === 'photo' ? 'photo' : 'replay'}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
  }
  downloadIt(x) {
    const a = document.createElement('a'), url = URL.createObjectURL(x.blob);
    a.href = url; a.download = this.fileName(x); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async shareIt(x) {
    const f = new File([x.blob], this.fileName(x), { type: x.mime.split(';')[0] });
    const text = ownLinks ? tr('Low Sun, free in the browser: https://{0}/game/', SITE) : 'Low Sun';      // SHARE: the link goes with the file (apps that take only the file keep the address burnt into it)
    try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share(navigator.canShare({ files: [f], text }) ? { files: [f], title: 'Low Sun', text } : { files: [f], title: 'Low Sun' }); return ''; } } catch (e) { if (e && e.name === 'AbortError') return ''; }
    this.downloadIt(x); return 'Sharing isn’t available here, so it was downloaded instead.';
  }
  ouvrir(x, then) {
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
    v.classList.add('on'); this.isOpen = true; this.onOpen(true);
    v.onclick = async (e) => {
      if (e.target === v) return this.close(then);
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.r) { v.querySelector('video').playbackRate = +b.dataset.r; for (const o of v.querySelectorAll('[data-r]')) o.classList.toggle('on', o === b); return; }
      const a = b.dataset.a, msg = v.querySelector('.vw-msg');
      if (a === 'close') this.close(then);
      if (a === 'dl') this.downloadIt(x);
      if (a === 'share') msg.textContent = await this.shareIt(x);
      if (a === 'vert') { const vv = v.querySelector('video'); if (vv) vv.pause(); b.disabled = true; const v2 = await this.vertical(x, (k) => { msg.textContent = `Making vertical video… ${Math.round(k * 100)}%`; }); b.disabled = false; if (v2) { msg.textContent = ''; this.close(); this.ouvrir(v2, then); } else msg.textContent = 'Could not make the vertical version in this browser.'; }
      if (a === 'star') { x.star = !x.star; b.classList.toggle('on', x.star); b.textContent = x.star ? '★ Kept' : '☆ Keep'; msg.textContent = x.star ? 'Kept: this one won’t be cleared out with old replays.' : ''; try { await this.store.updateAll(x); } catch { /* nothing */ } }
      if (a === 'del') { if (b.dataset.onTop) { try { await this.store.deleteIt(x.id); } catch { /* nothing */ } this.close(then); } else { b.dataset.onTop = '1'; b.textContent = 'Delete for good?'; b.classList.add('vw-danger'); } }
    };
  }
  // VERTICAL: re-films the replay cropped to 9:16 (the middle of the image), with sound, in real time; the copy goes to the gallery
  vertical(x, progress) {
    return new Promise((ok) => {
      const v = document.createElement('video'), url = URL.createObjectURL(x.blob);
      v.src = url; v.playsInline = true; v.muted = false; v.volume = 0.0001;
      // in the page (invisible): a browser stops decoding a video that isn't in it
      v.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.01;pointer-events:none;z-index:-1';
      document.body.appendChild(v);
      const cleanUp = () => { v.remove(); URL.revokeObjectURL(url); };
      v.onerror = () => { cleanUp(); ok(null); };
      v.onloadedmetadata = async () => {
        const vw = v.videoWidth, vh = v.videoHeight;
        if (!vw || !vh) { cleanUp(); return ok(null); }
        const H = 1280, W = 720, c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { alpha: false });
        const flux = c.captureStream(30);
        try { const a = (v.captureStream || v.mozCaptureStream).call(v); for (const t of a.getAudioTracks()) flux.addTrack(t); } catch { /* no sound */ }
        let mr; try { mr = new MediaRecorder(flux, { mimeType: this.mime, videoBitsPerSecond: 5e6 }); } catch { cleanUp(); return ok(null); }
        const parts = []; mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
        // crop: the middle of the image, at full height; an already vertical source is simply scaled
        const sw = Math.min(vw, vh * W / H), sx = (vw - sw) / 2;
        let finished = false, thumb = null, tDraw = 0;
        const drawIt = () => {
          if (finished) return;
          tDraw = performance.now();
          g.drawImage(v, sx, 0, sw, vh, 0, 0, W, H);
          g.save(); g.textAlign = 'center'; g.font = '600 30px Focal, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.88)'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 16;
          g.fillText('LOW SUN', W / 2, H - 84);
          if (ownLinks) { g.font = '500 22px Focal, system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(tr('Play free:') + ' ' + SITE, W / 2, H - 50); }
          g.restore();
          if (!thumb && v.currentTime > Math.min(1, v.duration / 3)) { const t = document.createElement('canvas'); t.width = 180; t.height = 320; t.getContext('2d').drawImage(c, 0, 0, 180, 320); thumb = t.toDataURL('image/jpeg', 0.75); }
          if (isFinite(v.duration) && v.duration > 0) progress(Math.min(1, v.currentTime / v.duration));
        };
        const loopNode = () => { if (finished) return; drawIt(); (v.requestVideoFrameCallback ? v.requestVideoFrameCallback.bind(v) : requestAnimationFrame)(loopNode); };
        // safety net: if the frame callbacks stop, we still draw at 30 frames per second
        const streamAmt = setInterval(() => { if (!finished && performance.now() - tDraw > 60) drawIt(); }, 33);
        v.onended = () => { finished = true; clearInterval(streamAmt); try { mr.stop(); } catch { /* nothing */ } };
        mr.onstop = async () => {
          cleanUp();
          const blob = new Blob(parts, { type: this.mime.split(';')[0] });
          if (!blob.size) return ok(null);
          const item = { kind: 'clip', vertical: true, t: Date.now(), blob, mime: blob.type, thumb, title: (x.title || 'Replay') + ' · vertical', pts: x.pts, mode: x.mode, dur: x.dur, star: false };
          try { item.id = await this.store.addItem(item); } catch { /* nothing */ }
          ok(item);
        };
        mr.start(1000);
        try { await v.play(); } catch { finished = true; clearInterval(streamAmt); mr.stop(); return; }
        loopNode();
      };
    });
  }
  close(then) {
    const v = this.viewer; if (!v || !this.isOpen) return;
    v.classList.remove('on'); v.innerHTML = ''; this.isOpen = false;
    if (this.urlV) { URL.revokeObjectURL(this.urlV); this.urlV = null; }
    this.onOpen(false);
    if (then) then();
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
/* PHONE: at the top left, under the mode button. At the bottom left it was on the steering bar (and above it:
   it took the thumb, and a steering swipe opened the replay) */
html.touch-ui #rtoast { bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 46px); width: min(40vw, 190px); transform: translateY(-12px); }
html.touch-ui #rtoast.on { transform: none; }
html.touch-ui #rtoast .rt-l { padding: 14px 8px 5px; }
html.touch-ui #rtoast .rt-l b { font-size: 13px; }
@media (orientation: landscape) and (max-height: 520px) { html.touch-ui #rtoast { left: calc(max(14px, env(safe-area-inset-left)) + 62px); width: min(28vw, 180px); } }      /* to the right of the left edge's buttons */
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
