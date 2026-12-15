// Game sound: real sound effects (files in sons/), mixed and driven by the driving, and the voice of the onboard AI.
// The engine is made of fixed-rpm loops, sorted by their measured pitch (sons.json), crossfaded and
// tuned to the wanted pitch; an idle loop takes over when stopped.
// Everything starts on the first gesture (browser rule). Without files, the game stays silent rather than synthesising.

import { LIGNES } from './murphy.js';
const MOTEURS = ['moteur_bas', 'moteur_moyen', 'moteur_haut'];
const HAUTEUR = { moteur_ralenti: 112, moteur_bas: 112, moteur_moyen: 84, moteur_haut: 243 };     // dominant low pitch of each loop, in Hz (fallback)
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// MURPHY: his pacing. After a line: "ecart" s of silence before ordinary chatter, "force" s before even a notable
// event; the same kind of line rests "repos" s; and common events only make him talk once in
// MURPHY_CHANCE (× "chance"). One-off moments (welcome, daily challenge, ghost, record…) always get through.
// Three pacings for the player to pick (setting "Murphy talks": quiet, normal, chatty): silences, rests and chances, and the wait before
// ordinary chatter (min, range). The MURPHY_CHANCE table is the quiet mode's; normal and chatty multiply those chances.
// MURPHY's pacing. perMin: at most that many lines in any minute (the welcome and the big moments aside). He used to
// talk after almost every crash (a "forced" line only waited 4 s after the last one): now Normal is about what Some was,
// and Chatty about what Normal was.
const RYTHMES = {
  quiet:  { gapAmt: 40, force: 20, restTime: 90, odds: 0.6, calme: [150, 90], perMin: 1 },
  some:   { gapAmt: 25, force: 12, restTime: 60, odds: 0.8, calme: [100, 60], perMin: 2 },      // in between
  normal: { gapAmt: 18, force: 9,  restTime: 45, odds: 1,   calme: [70, 45],  perMin: 3 },
  chatty: { gapAmt: 10, force: 4,  restTime: 24, odds: 1.5, calme: [32, 22],  perMin: 5 },
};
const MURPHY_CHANCE = { choc_leger: 0.15, choc_fort: 0.4, frole: 0.25, combo: 0.6, combo_perdu: 0.3, cascade: 0.5, remise: 0.35, recul: 0.4, frein: 0.35, tonneau: 0.6, carambolage: 0.65, vitesse: 0.6, calme: 1 };
const MURPHY_TOUJOURS = new Set(['debut', 'daily_debut', 'daily_fin', 'fantome', 'gagnant', 'fete', 'record']);
// The car radio: original tracks, streamed.
// Ten tracks kept after listening by an audio model: real period funk and disco (the series Lovis judged "too pop" are removed).
// RADIO three stations, sorted by genre from the titles: funk, disco, and a calmer sound
const STATIONS = [
  { id: 'funk', nameStr: 'Low Sun FM', tracks: [['radio_13', 'Tailpipe Funk'], ['radio_20', 'Squelch Avenue'], ['radio_21', 'Getaway Groove'], ['radio_18', 'One Take Jam']] },
  { id: 'disco', nameStr: 'Glitterball 98', tracks: [['radio_14', 'Twelve Inch Sunrise'], ['radio_22', 'Glitterball Express'], ['radio_17', 'Night Shift Boogie']] },
  { id: 'chill', nameStr: 'After Hours Radio', tracks: [['radio_15', 'Coast Highway'], ['radio_19', 'After Hours'], ['radio_6', 'Velvet Strings']] },
];
export const NOMS_STATIONS = STATIONS.map(x => x.nameStr);
const LOBBY = 'radio_6';      // PAUSE: music for the menu and photo mode (Velvet Strings), softened

export class Sound {
  constructor() {
    this.ctx = null; this.muted = false; this.pret = false;
    this.buf = {}; this.voix = {}; this.bags = {};
    this.slow = 1; this.slowVu = 1; this.grind = 0; this.skid = 0; this.steam = 0; this.fire = 0;
    this.world = null; this.onSub = null; this.voiceEnabled = true;
    this.rpm = 900; this.engineLoad = 0; this.lastGear = 0;
    this.playingSounds = [];
    this.voiceFree = 0; this.nextVoice = 0; this.lastVoice = 0; this.waitTime = 40; this.aParle = false; this.nextCategory = {};
    this.perFile = {}; this.file = [];      // MURPHY: recorded lines by file name; queued lines (challenges, tutorial)
    // MURPHY: new lines (murphy.js) are there from the start, as subtitles only until their file is recorded
    for (const cat of Object.keys(LIGNES)) this.voix[cat] = LIGNES[cat].map(l => ({ b: null, t: l.t, f: l.f }));
    this.tV200 = -1e9; this.vHaut = -1e9; this.vPrec = 0; this.tBackfire = 0; this.tHitMap = {};
    this.lvl = { vol: 1, music: 1, sfx: 1, voice: 1, engine: 1 };      // SETTINGS: the player's volumes
    this.rhythm = RYTHMES.normal;      // MURPHY: his pacing (murphy setting)
    this.radioOn = true; this.station = 0; this.radioI = Math.floor(Math.random() * 3);      // start with one of the five best-rated
    this.onRadio = null; this.voiceEnd = 0; this.radioRate = 1;
  }

  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.22;
    this.master = ctx.createGain(); this.master.gain.value = 0;
    this.master.connect(comp); comp.connect(ctx.destination); this.comp = comp;
    // SETTINGS: buses for effects (world, film, ambience) and voice, adjustable by the player
    this.sfxG = ctx.createGain(); this.sfxG.gain.value = this.lvl.sfx; this.sfxG.connect(this.master);
    this.voiceG = ctx.createGain(); this.voiceG.gain.value = this.lvl.voice;
    // PAUSE: all game sound goes through jeuG, which is muted on pause; the menu music goes around it
    this.gameGain = ctx.createGain(); this.gameGain.connect(this.master);
    this.sfxG.disconnect(); this.sfxG.connect(this.gameGain); this.voiceG.connect(this.gameGain);
    // the world (engine, road, crashes) goes through a filter that muffles in slow motion; the voice and film effects stay clear
    this.monde = ctx.createGain(); this.worldLP = ctx.createBiquadFilter(); this.worldLP.type = 'lowpass'; this.worldLP.frequency.value = 20000; this.worldLP.Q.value = 0.5;
    this.monde.connect(this.worldLP); this.worldLP.connect(this.sfxG);
    this.film = ctx.createGain(); this.film.connect(this.sfxG);
    // the voice of the onboard computer: full and close, barely coloured by the cabin (Lovis wants it "really super realistic")
    this.voiceIn = ctx.createGain(); this.voiceIn.gain.value = 1.25;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 3000; pk.Q.value = 0.8; pk.gain.value = 1.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 11000;
    this.voiceIn.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(this.voiceG);
    this.loadAll().catch(e => console.warn('sounds: ' + e));
    // car radio: a car stereo (no extremes), started inside the gesture itself, otherwise phones refuse
    if (this.radioOn) {
      const el = this.radioEl = new Audio();
      el.preload = 'auto'; el.crossOrigin = 'anonymous';
      el.preservesPitch = false; el.webkitPreservesPitch = false; el.mozPreservesPitch = false;      // in slow motion, the track slows down like a braking tape
      const src = ctx.createMediaElementSource(el);
      const rhp = ctx.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 60;
      this.radioLP = ctx.createBiquadFilter(); this.radioLP.type = 'lowpass'; this.radioLP.frequency.value = 14000; this.radioLP.Q.value = 0.5;
      this.radioG = ctx.createGain(); this.radioG.gain.value = 0;
      src.connect(rhp); rhp.connect(this.radioLP); this.radioLP.connect(this.radioG); this.radioG.connect(this.gameGain);
      el.addEventListener('ended', () => this.radioSuivant());
      this.radioJoue(this.radioI);
    }
    if (this.pauseKind) this.pause(this.pauseKind, true);      // first gesture made during a pause (Esc)
  }

  // PAUSE: 'lobby' mutes the game and starts the menu music; 'silence' mutes everything (viewer, countdown); false resumes the game
  pause(kind, forcer = false) {
    if (kind === this.pauseKind && !forcer) return;
    this.pauseKind = kind;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.gameGain.gain.cancelScheduledValues(t);
    this.gameGain.gain.setTargetAtTime(kind ? 0 : 1, t, kind ? 0.05 : 0.3);
    if (this.radioEl) { if (kind) this.radioEl.pause(); else if (this.radioOn) { const p = this.radioEl.play(); if (p && p.catch) p.catch(() => {}); } }
    this.lobby(kind === 'lobby');
  }
  lobby(on) {
    const ctx = this.ctx;
    if (on && !this.lobbyEl) {
      const el = this.lobbyEl = new Audio('sons/radio/' + LOBBY + '.mp3');
      el.loop = true; el.preload = 'auto'; el.crossOrigin = 'anonymous';
      const src = ctx.createMediaElementSource(el);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3800; lp.Q.value = 0.4;
      this.lobbyG = ctx.createGain(); this.lobbyG.gain.value = 0;
      src.connect(lp); lp.connect(this.lobbyG); this.lobbyG.connect(this.master);
    }
    if (!this.lobbyEl) return;
    const t = ctx.currentTime;
    clearTimeout(this.tLobby);
    this.lobbyG.gain.cancelScheduledValues(t);
    if (on) { this.lobbyG.gain.setTargetAtTime(0.5 * this.lvl.music, t, 0.5); const p = this.lobbyEl.play(); if (p && p.catch) p.catch(() => {}); }
    else { this.lobbyG.gain.setTargetAtTime(0, t, 0.12); this.tLobby = setTimeout(() => { if (this.pauseKind !== 'lobby') this.lobbyEl.pause(); }, 800); }
  }

  radioJoue(i, dj = false) {
    const el = this.radioEl;
    if (!el) return;
    const st = STATIONS[this.station], P = st.tracks;
    this.radioI = ((i % P.length) + P.length) % P.length;
    el.src = 'sons/radio/' + P[this.radioI][0] + '.mp3';
    el.playbackRate = this.radioRate = 1;
    if (!this.pauseKind) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
    if (this.onRadio) this.onRadio(P[this.radioI][1], st.nameStr, dj ? st.id : null);
  }
  radioSuivant() { if (this.radioEl && this.radioOn) this.radioJoue(this.radioI + 1); }
  // RADIO: change station (the host says a word); no i → the next one
  stationSuivante(i) {
    this.station = i === undefined ? (this.station + 1) % STATIONS.length : ((i % STATIONS.length) + STATIONS.length) % STATIONS.length;
    if (this.radioEl && this.radioOn) this.radioJoue(Math.floor(Math.random() * STATIONS[this.station].tracks.length), true);
  }

  async loadAll() {
    const ctx = this.ctx;
    const r = await fetch('sons/sons.json');
    if (!r.ok) { this.loadFail = true; throw new Error('sound list not found'); }
    const M = this.manifest = await r.json();
    const read = async (f) => { const a = await (await fetch('sons/' + f + '?v=' + (M.version || 1))).arrayBuffer(); return await new Promise((ok, ko) => ctx.decodeAudioData(a, ok, ko)); };
    const names = [...M.boucles, ...M.coups];
    this.loadN = names.length; this.loadDone = 0;      // TITLE: the loading screen's bar
    await Promise.all(names.map(async (n) => { try { const b = await read(n + '.mp3'); this.buf[n] = M.boucles.includes(n) ? this.loopNode(b) : b; } catch (e) { console.warn('missing sound: ' + n); } this.loadDone++; }));
    this.startIt();
    this.pret = true; this.tReady = ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7 * this.lvl.vol, ctx.currentTime, 0.6);
    // then the lines, without delaying the rest
    for (const cat of Object.keys(M.voix)) {
      if (!this.voix[cat]) this.voix[cat] = [];
      for (const l of M.voix[cat]) read(l.f).then(b => {
        this.perFile[l.f] = b;
        // a new line, finally recorded, replaces its subtitle-only version
        const txt = this.voix[cat].find(x => !x.b && x.f === l.f);
        if (txt) txt.b = b; else this.voix[cat].push({ b, t: l.t, f: l.f });
      }).catch(() => {});
    }
  }

  // Makes a sound loop perfectly: the end is crossfaded into the start (compressed files always have a little silence at the ends).
  loopNode(b, xf = 0.32, trim2 = 0.045) {
    const sr = b.sampleRate, a = Math.round(trim2 * sr), X = Math.round(Math.min(xf, b.duration * 0.25) * sr), M = b.length - 2 * a, L = M - X;
    if (L < sr * 0.5) return b;
    const out = this.ctx.createBuffer(b.numberOfChannels, L, sr);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const s = b.getChannelData(c), d = out.getChannelData(c);
      for (let i = 0; i < L; i++) d[i] = s[a + i];
      for (let i = 0; i < X; i++) { const t = i / X; d[i] = s[a + i] * Math.sqrt(t) + s[a + L + i] * Math.sqrt(1 - t); }
    }
    return out;
  }

  startIt() {
    const ctx = this.ctx, M = this.manifest;
    const trackNode = (nameStr, output) => {
      if (!this.buf[nameStr]) return null;
      const s = ctx.createBufferSource(); s.buffer = this.buf[nameStr]; s.loop = true;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(g); g.connect(output); s.start(0, Math.random() * s.buffer.duration);
      return { s, g };
    };
    this.engineLP = ctx.createBiquadFilter(); this.engineLP.type = 'lowpass'; this.engineLP.frequency.value = 2500; this.engineLP.Q.value = 0.6;
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0.62;
    // SETTINGS: the engine bus (loops, backfires, crackle, gearbox, starter), adjustable on its own in Audio → Engine
    this.engineBus = ctx.createGain(); this.engineBus.gain.value = this.lvl.engine; this.engineBus.connect(this.monde);
    this.engineLP.connect(this.engineGain); this.engineGain.connect(this.engineBus);
    // real pitch of each loop: the generator does not respect a requested rpm, so we trust the measurement
    this.engines = MOTEURS.map(n => ({ n, p: trackNode(n, this.engineLP), f: (M.f0 && M.f0[n]) || HAUTEUR[n] })).filter(m => m.p).sort((x, y) => x.f - y.f);
    this.slowMo = trackNode('moteur_ralenti', this.engineLP);
    this.vent = trackNode('vent_route', this.monde);
    this.amb = trackNode('ambiance', this.sfxG);
    this.criss = trackNode('crissement', this.monde);
    this.scrapeTrack = trackNode('raclement', this.monde);
    this.vap = trackNode('vapeur', this.monde);
    this.feu = trackNode('feu', this.monde);
    // TRAFFIC: the engines of the two nearest cars, each in its place (left, right), muffled with distance
    this.others = ['moteur_bas', 'moteur_moyen'].map((n) => {
      if (!this.buf[n]) return null;
      const s = ctx.createBufferSource(); s.buffer = this.buf[n]; s.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
      const g = ctx.createGain(); g.gain.value = 0;
      const pn = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      s.connect(lp); lp.connect(g); if (pn) { g.connect(pn); pn.connect(this.monde); } else g.connect(this.monde);
      s.start(0, Math.random() * s.buffer.duration);
      return { s, g, lp, pn };
    }).filter(Boolean);
  }

  // A one-shot sound effect. output: 'monde' (slows down and muffles with the game) or 'film'.
  play(nameStr, { gain = 1, rate = 1, pan = 0, output = 'monde', within = 0 } = {}) {
    const ctx = this.ctx, b = this.buf[nameStr];
    if (!ctx || !b || ctx.state !== 'running') return null;
    const s = ctx.createBufferSource(); s.buffer = b;
    const monde = output === 'monde' || output === 'moteur';
    s.playbackRate.value = rate * (monde ? this.q() : 1);
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(g);
    let fin = g;
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); fin = p; }
    fin.connect(output === 'moteur' && this.engineBus ? this.engineBus : monde ? this.monde : this.film);
    s.start(ctx.currentTime + within);
    if (monde) { const a = { s, rate }; this.playingSounds.push(a); s.onended = () => { const i = this.playingSounds.indexOf(a); if (i >= 0) this.playingSounds.splice(i, 1); }; }
    return s;
  }
  q() { return 0.42 + 0.58 * this.slowVu; }
  un(base, n) { return `${base}_${1 + Math.floor(Math.random() * n)}`; }

  // Events from the crash module: 'choc' (k from 0 to 1), 'frotte', 'tonneau'.
  event(kind, k = 0.5, pan = 0) {
    if (!this.pret) return;
    const t = this.ctx.currentTime, r = 0.92 + Math.random() * 0.16;
    const freePlay = (storeKey, gapAmt) => { if (t - (this.tHitMap[storeKey] || -9) < gapAmt) return false; this.tHitMap[storeKey] = t; return true; };
    // EXPLOSION: a car exploding (k: strength from 0 to 1). The rumble stays clear even in slow motion.
    if (kind === 'explosion') { if (freePlay('explosion', 0.5)) { this.play(this.un('explosion', 2), { gain: 0.7 + 0.5 * k, rate: 0.94 + Math.random() * 0.12, pan, output: 'film' }); this.play('debris', { gain: 0.5 * k, rate: 0.85, within: 0.55 }); } return; }
    if (kind === 'frotte') { if (freePlay('frotte', 0.22)) this.play('choc_leger_2', { gain: 0.35 + 0.4 * k, rate: r, pan }); return; }
    if (kind === 'tonneau') { if (freePlay('tonneau', 0.18)) this.play(this.un('tonneau', 2), { gain: 0.5 + 0.5 * k, rate: r, pan }); return; }
    if (k >= 0.62) {
      if (!freePlay('fort', 0.30)) return;
      this.play(this.un('choc_fort', 3), { gain: 0.75 + 0.35 * k, rate: r, pan });
      this.play(this.un('verre', 2), { gain: 0.5 * k, rate: r, pan, within: 0.06 + Math.random() * 0.1 });
      this.play('debris', { gain: 0.45 * k, rate: r, within: 0.35 });
    } else if (k >= 0.30) {
      if (!freePlay('moyen', 0.16)) return;
      this.play(this.un('choc_moyen', 2), { gain: 0.55 + 0.6 * k, rate: r, pan });
      if (k > 0.45 && Math.random() < 0.6) this.play(this.un('verre', 2), { gain: 0.35 * k, rate: r, pan, within: 0.05 });
    } else if (freePlay('leger', 0.12)) this.play(this.un('choc_leger', 2), { gain: 0.4 + 1.2 * k, rate: r, pan });
  }

  // A line from the onboard AI. force: jumps ahead of the chatter delay (never over another line), but still waits
  // a few seconds after the previous one. Each kind of line has its rest time, and common events only make him talk
  // once in two or three: Murphy comments, he doesn't recite.
  say(cat, force = false) {
    const ctx = this.ctx;
    if (!this.pret || !this.voiceEnabled || !ctx || ctx.state !== 'running') return false;
    // MURPHY: only recorded lines (lines written without a voice are no longer shown as subtitles only);
    // a line recorded later (sons.json → voix) joins the draw by itself
    const L = (this.voix[cat] || []).filter(l => l.b);
    if (!L.length) return false;
    const t = ctx.currentTime;
    if (t < this.voiceFree || (!force && t < this.nextVoice)) return false;
    if (!this.aParle && cat !== 'debut') return false;            // the welcome line first
    const isRare = MURPHY_TOUJOURS.has(cat);
    if (!isRare) {
      if (t < this.voiceFree + this.rhythm.force) return false;           // even in a hurry, he breathes between two lines
      if (t < (this.nextCategory[cat] || 0)) return false;                 // he just said it
      this.saidAt = (this.saidAt || []).filter((x) => t - x < 60);
      if (this.saidAt.length >= (this.rhythm.perMin || 3)) return false;      // enough for this minute
      const ch = MURPHY_CHANCE[cat];
      if (ch !== undefined && Math.random() > ch * this.rhythm.odds) { this.nextCategory[cat] = t + 4; return false; }   // not this time (and no new draw for 4 s)
    }
    let bagOf = this.bags[cat];
    if (!bagOf || !bagOf.length || bagOf.n !== L.length) { bagOf = this.bags[cat] = L.map((_, i) => i).sort(() => Math.random() - 0.5); bagOf.n = L.length; }
    const l = L[bagOf.pop() % L.length];
    this.play('carillon', { gain: 0.35, output: 'film' });
    const s = ctx.createBufferSource(); s.buffer = l.b; s.connect(this.voiceIn); s.start(t + 0.42);
    const dur = l.b.duration;
    this.voiceEnd = t + 0.42 + dur;
    this.voiceFree = t + 0.42 + dur + 2.2; this.nextVoice = this.voiceFree + this.rhythm.gapAmt; this.lastVoice = this.voiceFree;
    if (!isRare) { this.nextCategory[cat] = this.voiceFree + this.rhythm.restTime; (this.saidAt = this.saidAt || []).push(t); }
    // the world goes quiet while it speaks
    this.monde.gain.cancelScheduledValues(t);
    this.monde.gain.setTargetAtTime(0.5, t + 0.2, 0.12);
    this.monde.gain.setTargetAtTime(1, t + 0.42 + dur, 0.35);
    if (this.onSub) setTimeout(() => this.onSub(l.t, dur + 0.5), 380);
    return true;
  }

  // MURPHY: a line without a recording: chime and subtitle, long enough to read it
  captionText(txt, t = this.ctx.currentTime) {
    const dur = Math.min(8, Math.max(2.2, txt.split(/\s+/).length / 2.6 + 0.6));
    this.play('carillon', { gain: 0.35, output: 'film' });
    this.voiceEnd = t + 0.3 + dur;
    this.voiceFree = t + 0.3 + dur + 1.6; this.nextVoice = this.voiceFree + this.rhythm.gapAmt; this.lastVoice = this.voiceFree;
    if (this.onSub) setTimeout(() => this.onSub(txt, dur + 0.4), 300);
    return true;
  }
  // MURPHY: a specific line (free text, or { t, f } spoken aloud if its file exists), queued if Murphy is already talking
  speak(line, prio = false) {
    if (!this.voiceEnabled) return;
    const l = { ...(typeof line === 'string' ? { t: line } : line), prio, when: performance.now() };
    if (prio) this.file.unshift(l);
    else if (this.file.some(x => !x.prio)) return;            // one ordinary line waiting is enough
    else this.file.push(l);
    if (this.file.length > 2) this.file.length = 2;
    this.aParle = true;
  }
  speakQueue() {
    const ctx = this.ctx;
    if (!this.file.length || !ctx || ctx.state !== 'running' || this.pauseKind) return;
    const t = ctx.currentTime;
    if (t < this.voiceEnd + 0.4) return;
    // an ordinary line leaves a breath after the previous one, and is dropped if it waited too long (it no longer fits what is happening)
    if (!this.file[0].prio) {
      if (performance.now() - this.file[0].when > 12000) { this.file.shift(); return; }
      if (t < this.voiceFree + this.rhythm.force) return;
    }
    const l = this.file.shift(), b = l.f && this.perFile[l.f];
    if (!b) return;      // MURPHY: no recording, nothing (no more subtitle-only)
    this.play('carillon', { gain: 0.35, output: 'film' });
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(this.voiceIn); s.start(t + 0.42);
    this.voiceEnd = t + 0.42 + b.duration; this.voiceFree = this.voiceEnd + 2.2; this.nextVoice = this.voiceFree + this.rhythm.gapAmt; this.lastVoice = this.voiceFree;
    this.monde.gain.cancelScheduledValues(t); this.monde.gain.setTargetAtTime(0.5, t + 0.2, 0.12); this.monde.gain.setTargetAtTime(1, this.voiceEnd, 0.35);
    if (this.onSub) setTimeout(() => this.onSub(l.t, b.duration + 0.5), 380);
  }

  // >>> ENGINE synthesised sound effects (no file): exhaust pops, gear shift thunk, starter
  noiseBuffer() {
    if (!this._nb) { const c = this.ctx, b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this._nb = b; }
    return this._nb;
  }
  // a filtered noise burst that cracks and dies away (f: its colour, Hz; dur: s)
  hiss(t, f, Q, gain, dur, rate = 1) {
    const c = this.ctx, n = c.createBufferSource(); n.buffer = this.noiseBuffer(); n.playbackRate.value = rate;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = Q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(bp); bp.connect(g); g.connect(this.engineBus || this.monde); n.start(t, Math.random() * 0.7); n.stop(t + dur + 0.05);
  }
  // a dull thud: a falling sine wave
  hitInfo(t, f0, f1, gain, dur) {
    const c = this.ctx, o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.engineBus || this.monde); o.start(t); o.stop(t + dur + 0.02);
  }
  // an exhaust pop (the crackle when lifting off, the little flames); k: from 0.1 (light) to 1
  pop(k = 0.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime, q = this.q();
    // short and sharp: a snap more than a boom (the body was lower, louder and longer before)
    this.hiss(t, (1000 + Math.random() * 800) * q, 1.3, 0.62 * k, 0.022 + 0.028 * k, (0.9 + Math.random() * 0.5) * q);
    this.hiss(t, (3800 + Math.random() * 2000) * q, 1.8, 0.48 * k, 0.009, q);      // the sharp attack: a tick
    this.hitInfo(t, (150 + Math.random() * 50) * q, 80 * q, 0.22 * k, 0.03);
  }
  // a proper backfire (each time a flame leaves the pipes): the recording, a sharp crack on top, and the engine
  // ducking for a moment so it can be heard (otherwise, flat out, it covered it: you saw the flame without hearing it)
  bang(k = 1, within = 0) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    this.play('petarade', { gain: 0.68 * Math.min(1.2, k), rate: (k < 0.6 ? 1.65 + Math.random() * 0.3 : 1.4 + Math.random() * 0.15), within, output: 'moteur' });      // (quiet and pitched up: a short snap, not a boom)
    const go = () => {
      this.pop(Math.min(1, 0.45 + 0.4 * k));
      if (this.engineGain && !this.limiterSeen) { const t = c.currentTime; this.engineGain.gain.cancelScheduledValues(t); this.engineGain.gain.setValueAtTime(0.5, t); this.engineGain.gain.setTargetAtTime(0.62, t + 0.04, 0.05); }      // (a short dip so the crack is heard)
    };
    if (within > 0) setTimeout(go, within * 1000); else go();
  }
  // the gearbox changing gear: a sharp metallic clack, a knock through the drivetrain
  clunk(k = 0.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime, q = this.q();
    this.hiss(t, 1900 * q, 3.5, 0.16 * k, 0.025, q);
    this.hitInfo(t, 70 * q, 38 * q, 0.6 * k, 0.07);
  }
  // the starter: a grinding drone chopped by the compressions, for dur seconds
  starter(dur) {
    const c = this.ctx, t = c.currentTime + 0.05;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(95, t); o.frequency.linearRampToValueAtTime(140, t + dur);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 2;
    const g = c.createGain(); g.gain.value = 0;
    const lfo = c.createOscillator(); lfo.type = 'triangle'; lfo.frequency.setValueAtTime(7, t); lfo.frequency.linearRampToValueAtTime(11, t + dur);
    const lg = c.createGain(); lg.gain.value = 0.07; lfo.connect(lg); lg.connect(g.gain);
    const env = c.createGain(); env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + 0.04); env.gain.setValueAtTime(1, t + dur - 0.06); env.gain.linearRampToValueAtTime(0, t + dur);
    g.gain.setValueAtTime(0.09, t);
    o.connect(lp); lp.connect(g); g.connect(env); env.connect(this.engineBus || this.monde);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
    for (let i = 0; i < dur * 9; i++) this.hiss(t + i / 9 + Math.random() * 0.02, 2600, 1.2, 0.025, 0.05);      // the pinion's clatter
  }
  // <<< ENGINE
  // >>> WEATHER the rain (a looped filtered noise, plus a low rumble), tyres hissing on a wet road, thunder
  rainSounds() {
    if (this._pluie || !this.ctx || !this.monde) return this._pluie;
    const c = this.ctx, loopNode = (type, f, Q) => {
      const n = c.createBufferSource(); n.buffer = this.noiseBuffer(); n.loop = true; n.playbackRate.value = 0.5 + Math.random() * 0.1;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = Q;
      const g = c.createGain(); g.gain.value = 0; n.connect(fl); fl.connect(g); g.connect(this.monde); n.start(0, Math.random());
      return g;
    };
    this._pluie = { haut: loopNode('bandpass', 3200, 0.35), lowPart: loopNode('lowpass', 520, 0.5), tyres: loopNode('highpass', 2600, 0.7) };
    return this._pluie;
  }
  // far: seconds between the lightning and the thunder (close: a sharp crack, then the rumble; far: a dull roll)
  thunder(farAway = 1.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime + farAway, close_by = farAway < 1.2, force = Math.min(1, 1.6 / (0.6 + farAway));
    const n = c.createBufferSource(); n.buffer = this.noiseBuffer(); n.loop = true; n.playbackRate.value = 0.35;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(close_by ? 1800 : 500, t); lp.frequency.exponentialRampToValueAtTime(70, t + 3.2);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * force, t + (close_by ? 0.04 : 0.35));
    g.gain.setTargetAtTime(0.35 * force, t + 0.5, 0.4); g.gain.setTargetAtTime(0.0001, t + 1.6, 0.9);
    n.connect(lp); lp.connect(g); g.connect(this.monde); n.start(t, Math.random()); n.stop(t + 6);
    if (close_by) this.hiss(t, 2400, 0.6, 0.5 * force, 0.18);
  }
  // <<< WEATHER
  update(dt, p, gas, brake = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.speakQueue();      // MURPHY
    if (!this.pret) return;
    const t = ctx.currentTime, v = Math.abs(p.v);      // REVERSE: the engine sounds the same in reverse
    // --- slow motion: the whole sound world drops and muffles, with a film effect on the way in and out
    const sl = this.slow === undefined ? 1 : this.slow;
    if (sl < 0.6 && this.slowVu >= 0.6) this.play('ralenti_entree', { gain: 0.8, output: 'film' });
    if (sl > 0.8 && this.slowVu <= 0.8) this.play('ralenti_sortie', { gain: 0.45, output: 'film' });
    this.slowVu = sl;
    const q = this.q();
    this.worldLP.frequency.setTargetAtTime(sl < 0.98 ? 500 + 9000 * sl * sl : 20000, t, 0.08);
    for (const a of this.playingSounds) a.s.playbackRate.setTargetAtTime(a.rate * q, t, 0.05);
    // --- radio: discreet under the voice, muffled and slowed during slow motion
    if (this.radioEl) {
      this.radioG.gain.setTargetAtTime(this.radioOn ? this.lvl.music * 0.86 * (t < this.voiceEnd ? 0.30 : 1) * (0.7 + 0.3 * sl) : 0, t, 0.18);
      this.radioLP.frequency.setTargetAtTime(sl < 0.98 ? 700 + 9000 * sl * sl : 14000, t, 0.1);
      const rr = Math.round((0.55 + 0.45 * sl) * 50) / 50;
      if (rr !== this.radioRate) { this.radioRate = rr; try { this.radioEl.playbackRate = rr; } catch (e) { /* nothing */ } }
    }
    // --- engine: rpm derived from speed and gear
    // ENGINE the first time you play: the starter turns, then the engine catches and revs up, and the exhaust coughs
    if (this.tCatch === undefined) { this.tCatch = t + 0.95; this.starter(0.9); }
    const running = t < this.tCatch ? 0 : 1;
    if (running && !this.caught) { this.caught = true; this.pop(0.7); setTimeout(() => this.pop(0.35), 90); if (this.onStart) this.onStart(); }
    const blip = this.caught ? 2300 * Math.exp(-Math.max(0, t - this.tCatch) / 0.28) : 0;
    // GEARBOX: rpm and gear come from the gearbox (world.js); when stopped, the throttle revs the engine freely
    const shifting = p.shiftT > 0;
    let targetVal;
    if (p.rpm !== undefined) targetVal = v < 0.8 ? 880 + gas * 2600 + blip : p.rpm + gas * 120 + blip;
    else { const gears = [0, 17, 31, 47, 76]; let gi = 0; while (gi < 3 && v > gears[gi + 1]) gi++; const fr = clamp((v - gears[gi]) / (gears[gi + 1] - gears[gi]), 0, 1); targetVal = v < 0.8 ? 880 + gas * 900 : (gi === 0 ? 1100 : 2300) + fr * (gi === 0 ? 5200 : 4000) + gas * 250; }
    // on a gear change, the rpm drops fast (clutch), then climbs back with the car
    this.rpm += (targetVal - this.rpm) * (1 - Math.exp(-dt * (targetVal < this.rpm ? (shifting ? 16 : 7) : 11)));
    const frac = clamp((this.rpm - 900) / 6100, 0, 1);
    const loadTarget = brake > 0 ? 0 : (gas > 0 && !shifting ? 1 : (v > 2 ? 0.34 : 0.12));
    const avant = this.engineLoad;
    this.engineLoad += (loadTarget - this.engineLoad) * (1 - Math.exp(-dt * (shifting ? 22 : 9)));
    if (p.passage !== this.shiftSeen) {
      const goesUp = this.shiftSeen !== undefined && (p.gear || 0) > (this.lastGear || 0);
      this.shiftSeen = p.passage;
      if (this.lastGear !== undefined) { this.engineGain.gain.cancelScheduledValues(t); this.engineGain.gain.setValueAtTime(0.30, t); this.engineGain.gain.setTargetAtTime(0.62, t + 0.13, 0.09); this.clunk(0.35 + 0.4 * this.engineLoad); }      // ENGINE: the gear shift thunk
      // an exhaust pop now and then on a flat-out upshift
      if (goesUp && gas > 0.5 && this.rpm > 5600 && t - this.tBackfire > 1.6 && Math.random() < 0.4) { this.tBackfire = t; this.bang(0.8); if (this.onBackfire) this.onBackfire(0.7); }      // EXHAUST: the flame follows the sound
    }
    this.lastGear = p.gear || 0;
    // backfire when lifting off at high rpm
    if (avant > 0.8 && loadTarget < 0.5 && this.rpm > 4200 && t - this.tBackfire > 4 && Math.random() < 0.6) { this.tBackfire = t; this.bang(1, 0.12); if (this.onBackfire) setTimeout(() => this.onBackfire(1), 120); }
    // ENGINE crackle: lifting off high in the revs, the exhaust burbles and pops for a second (the mixture burns in the pipes)
    if (avant > 0.75 && loadTarget < 0.5 && this.rpm > 3000 && v > 3) this.burble = 0.4 + 0.7 * frac;
    if (this.burble > 0 && !(gas > 0.3)) {
      this.burble -= dt; this.tPop = (this.tPop || 0) - dt;
      if (this.tPop <= 0) {
        this.tPop = 0.045 + Math.random() * 0.14;
        const k = (0.10 + Math.random() * 0.32) * clamp(this.burble * 1.8, 0.35, 1);
        if (this.onPop && k > 0.28 && Math.random() < 0.45) { this.bang(k * 1.3); this.onPop(k); }      // EXHAUST: a small flame on the strongest ones, with its real backfire
        else this.pop(k);
      }
    } else if (gas > 0.3) this.burble = 0;
    // ENGINE rev limiter: stuck at 7,000 rpm flat out, the ignition cuts and catches in stutters
    const limiter = gas > 0.5 && (p.rpm || 0) > 6930 && !shifting;
    if (limiter) { this.engineGain.gain.setTargetAtTime((t * 14) % 1 < 0.5 ? 0.26 : 0.62, t, 0.008); if (Math.random() < dt * 4) this.pop(0.18); }
    else if (this.limiterSeen) this.engineGain.gain.setTargetAtTime(0.62, t, 0.03);
    this.limiterSeen = limiter;
    // wanted pitch: it rises with rpm, from about 95 Hz at idle to 420 Hz at the top of the rev counter
    const target2 = 95 * Math.pow(clamp(this.rpm, 600, 7000) / 900, 0.765);
    const E = this.engines, lr = Math.log(target2);
    const wR = this.slowMo ? clamp(1 - v / 5, 0, 1) * (1 - 0.75 * this.engineLoad) : 0;
    if (this.slowMo) { this.slowMo.g.gain.setTargetAtTime(wR * 0.9 * running, t, 0.08); this.slowMo.s.playbackRate.setTargetAtTime(clamp(0.94 + (this.rpm - 880) / 2600, 0.9, 1.45) * q, t, 0.05); }
    for (let i = 0; i < E.length; i++) {
      const l0 = Math.log(E[i].f), lowPart = i > 0 ? Math.log(E[i - 1].f) : -1e9, haut = i < E.length - 1 ? Math.log(E[i + 1].f) : 1e9;
      let w = lr <= l0 ? (i === 0 ? 1 : clamp((lr - lowPart) / (l0 - lowPart), 0, 1)) : (i === E.length - 1 ? 1 : clamp((haut - lr) / (haut - l0), 0, 1));
      w = Math.sqrt(w) * (1 - 0.85 * wR);
      E[i].p.g.gain.setTargetAtTime(w * (0.42 + 0.58 * this.engineLoad) * running, t, running ? 0.05 : 0.01);      // (engine off while the starter runs)
      E[i].p.s.playbackRate.setTargetAtTime(clamp(target2 / E[i].f, 0.55, 1.95) * q, t, 0.045);
    }
    this.engineLP.frequency.setTargetAtTime(1100 + this.engineLoad * 9500 + frac * 2500, t, 0.07);
    // --- road, wind, seaside
    const k = Math.min(1, v / 72);
    if (this.vent) { this.vent.g.gain.setTargetAtTime(Math.pow(k, 1.5) * 0.46, t, 0.2); this.vent.s.playbackRate.setTargetAtTime((0.75 + 0.5 * k) * q, t, 0.2); }
    if (this.amb) this.amb.g.gain.setTargetAtTime(0.40 * (1 - 0.62 * k), t, 0.5);
    const handbrakeSlide = Math.max(clamp((p.scrape || 0) * 0.07, 0, 0.3), brake > 0.5 && v > 12 ? 0.32 * Math.min(1, v / 30) : 0, this.skid || 0, (p.handbrakeSlide || 0) * 0.55, (this.spin || 0) * 0.5);      // (LAUNCH: the wheelspin squeals)      // DRIVING: the tyres squeal when sliding
    if (this.criss) { this.criss.g.gain.setTargetAtTime(handbrakeSlide, t, 0.06); this.criss.s.playbackRate.setTargetAtTime((0.9 + 0.25 * k) * q, t, 0.1); }
    if (this.scrapeTrack) { this.scrapeTrack.g.gain.setTargetAtTime(clamp(this.grind || 0, 0, 1) * 0.8, t, 0.06); this.scrapeTrack.s.playbackRate.setTargetAtTime(q, t, 0.1); }
    if (this.vap) this.vap.g.gain.setTargetAtTime(clamp(this.steam || 0, 0, 1) * 0.5, t, 0.3);
    if (this.feu) { this.feu.g.gain.setTargetAtTime(clamp(this.fire || 0, 0, 1) * 0.7, t, 0.25); this.feu.s.playbackRate.setTargetAtTime(q, t, 0.1); }      // FIRE: a burning wreck (level set by the crash module)
    // --- the other cars you pass or meet: a whoosh that goes by on the right side
    const W = this.world;
    let frole = false;
    if (W && W.traffic) for (const c of W.traffic) {
      const ds = c.s - p.s, d0 = c._ds;
      c._ds = ds;
      if (d0 === undefined || (d0 > 0) === (ds > 0) || Math.abs(ds) > 12 || c.body) continue;
      const dd = c.d - p.d, dv = Math.abs(p.v * Math.cos(p.yaw - (p.drift2 || 0)) - c.cur * c.dir);      // TWO WAYS
      if (Math.abs(dd) > 6 || dv < 9) continue;
      this.play(this.un('passage', 2), { gain: clamp(dv / 70, 0.15, 0.8) * clamp(1.4 - Math.abs(dd) / 5, 0.3, 1), rate: clamp(0.8 + dv / 90, 0.8, 1.5), pan: clamp(dd / 3, -1, 1) });
      if (Math.abs(dd) < 2.35 && dv > 16) frole = true;
    }
    // --- TRAFFIC: you hear the engines of nearby cars (louder when they drive fast or pull away)
    if (this.others && W && W.traffic) {
      const pr = this._proches || (this._proches = []);
      pr.length = 0;
      for (const c of W.traffic) { if (c.body || c.s < -1e8) continue; const ds = c.s - p.s, dd = c.d - p.d, r = Math.hypot(ds, dd); if (r < 30) pr.push({ r, c, dd }); }
      pr.sort((a, b) => a.r - b.r);
      this.others.forEach((A, k) => {
        const e = pr[k];
        if (!e) { A.g.gain.setTargetAtTime(0, t, 0.25); return; }
        const cur = e.c.cur || 0, prox = Math.pow(clamp(1 - e.r / 30, 0, 1), 2);
        A.g.gain.setTargetAtTime(0.32 * prox * (0.35 + 0.65 * clamp(cur / 22, 0, 1)), t, 0.15);
        A.s.playbackRate.setTargetAtTime(clamp(0.55 + cur / 45, 0.5, 1.25) * q, t, 0.2);
        A.lp.frequency.setTargetAtTime(500 + 2600 * prox, t, 0.2);
        if (A.pn) A.pn.pan.setTargetAtTime(clamp(e.dd / (e.r + 1) * 1.4, -1, 1), t, 0.15);
      });
    }
    // --- WEATHER: the rain, and the tyres hissing on the wet road
    const M = this.weather;
    if (M && (M[3] > 0.02 || M[2] > 0.05 || this._pluie)) {
      const R = this.rainSounds();
      if (R) {
        R.haut.gain.setTargetAtTime(M[3] * 0.22, t, 0.6); R.lowPart.gain.setTargetAtTime(M[3] * 0.16, t, 0.6);
        R.tyres.gain.setTargetAtTime(M[2] * Math.min(1, v / 25) * 0.16, t, 0.15);
      }
    }
    // --- drivers stuck behind a crash get impatient
    if (W && W.traffic && t - (this.tKlaxon || 0) > 2.5) for (const c of W.traffic) {
      if (c.body || c.cur > 1.2 || c.v < 5 || Math.abs(c.s - p.s) > 45) continue;
      if (Math.random() < 0.012) { this.tKlaxon = t; this.play(this.un('klaxon', 2), { gain: clamp(0.5 - Math.abs(c.s - p.s) / 110, 0.12, 0.5), rate: 0.92 + Math.random() * 0.2, pan: clamp((c.d - p.d) / 4, -1, 1) }); break; }
    }
    // --- the onboard AI
    if (this.voiceEnabled) {
      if (!this.aParle && t - this.tReady > 2.4) this.aParle = this.say('debut', true) || t - this.tReady > 8;
      if (frole && this.slowVu > 0.95) this.say('frole');
      if (v > 55.5 && this.vPrec <= 55.5 && t - this.tV200 > 45) { if (this.say('vitesse')) this.tV200 = t; }
      if (v > 28) this.vHaut = t;
      if (v < 1.5 && brake > 0.5 && t - this.vHaut < 3.5) { this.vHaut = -1e9; this.say('frein'); }
      if (v > 8 && this.slowVu > 0.95 && t - this.lastVoice > this.waitTime) { if (this.say('calme')) this.waitTime = this.rhythm.calme[0] + Math.random() * this.rhythm.calme[1]; }
    }
    this.vPrec = v;
  }

  setRythme(k) { this.rhythm = RYTHMES[k] || RYTHMES.normal; }      // MURPHY : quiet, normal, chatty
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7 * this.lvl.vol, this.ctx.currentTime, 0.1);
  }
  // SETTINGS: the player's volumes (0 to 1)
  levels(l) {
    Object.assign(this.lvl, l);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfxG.gain.setTargetAtTime(this.lvl.sfx, t, 0.05);
    this.voiceG.gain.setTargetAtTime(this.lvl.voice, t, 0.05);
    if (this.engineBus) this.engineBus.gain.setTargetAtTime(this.lvl.engine, t, 0.05);
    if (this.lobbyG && this.pauseKind === 'lobby') this.lobbyG.gain.setTargetAtTime(0.5 * this.lvl.music, t, 0.1);
    if (this.pret && !this.muted) this.master.gain.setTargetAtTime(0.7 * this.lvl.vol, t, 0.05);
  }
  // REPLAY: the final mix as a stream, to record it with the picture
  flux() {
    if (!this.ctx || !this.ctx.createMediaStreamDestination) return null;
    if (!this.dest) { this.dest = this.ctx.createMediaStreamDestination(); this.comp.connect(this.dest); }
    return this.dest.stream;
  }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); if (this.radioEl) this.radioEl.pause(); if (this.lobbyEl) this.lobbyEl.pause(); }
  resume() {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) this.ctx.resume();
    const el = this.pauseKind === 'lobby' ? this.lobbyEl : this.pauseKind ? null : (this.radioOn ? this.radioEl : null);      // PAUSE: the right music comes back
    if (el) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
  }
}
