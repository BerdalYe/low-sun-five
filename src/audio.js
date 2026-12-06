// Son du jeu : de vrais bruitages (fichiers dans sons/), mixés et pilotés par la conduite, et la voix de l'IA de bord.
// Le moteur est fait de boucles à régime fixe, classées par leur hauteur mesurée (sons.json), fondues entre elles et
// accordées à la hauteur voulue ; une boucle de ralenti prend le relais à l'arrêt.
// Tout démarre au premier geste (règle des navigateurs). Sans fichiers, le jeu reste muet plutôt que de synthétiser.

import { LIGNES } from './murphy.js';
const MOTEURS = ['moteur_bas', 'moteur_moyen', 'moteur_haut'];
const HAUTEUR = { moteur_ralenti: 112, moteur_bas: 112, moteur_moyen: 84, moteur_haut: 243 };     // grave dominant de chaque boucle, en Hz (secours)
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// MURPHY : son rythme. Après une réplique : « ecart » s de silence avant le bavardage ordinaire, « force » s avant même un évènement
// marquant ; une même sorte de réplique se repose « repos » s ; et les évènements courants ne le font parler qu'une fois sur
// MURPHY_CHANCE (× « chance »). Les moments uniques (accueil, défi du jour, fantôme, record…) passent toujours.
// Trois rythmes au choix du joueur (réglage « Murphy talks » : quiet, normal, chatty) : silences, repos et chances, et attente du bavardage
// ordinaire (min, plage). La table MURPHY_CHANCE est celle du mode calme ; normal et bavard multiplient ces chances.
const RYTHMES = {
  quiet:  { ecart: 20, force: 6, repos: 40, chance: 1,   calme: [55, 35] },
  some:   { ecart: 15, force: 5, repos: 31, chance: 1.2, calme: [42, 28] },      // entre les deux
  normal: { ecart: 11, force: 4, repos: 24, chance: 1.5, calme: [32, 22] },
  chatty: { ecart: 5,  force: 2.5, repos: 12, chance: 3, calme: [18, 12] },
};
const MURPHY_CHANCE = { choc_leger: 0.3, choc_fort: 0.6, frole: 0.4, combo: 0.7, combo_perdu: 0.45, cascade: 0.6, remise: 0.5, recul: 0.5, frein: 0.5, tonneau: 0.8, carambolage: 0.85, vitesse: 0.8, calme: 1 };
const MURPHY_TOUJOURS = new Set(['debut', 'daily_debut', 'daily_fin', 'fantome', 'gagnant', 'fete', 'record']);
// La radio de bord : morceaux originaux, lus en flux.
// Dix morceaux gardés après écoute par un modèle audio : vrai funk et disco d'époque (les séries jugées « trop pop » par Lovis sont retirées).
// RADIO trois stations, rangées par genre d'après les titres : funk, disco, et un son plus calme
const STATIONS = [
  { id: 'funk', nom: 'Low Sun FM', pistes: [['radio_13', 'Tailpipe Funk'], ['radio_20', 'Squelch Avenue'], ['radio_21', 'Getaway Groove'], ['radio_18', 'One Take Jam']] },
  { id: 'disco', nom: 'Glitterball 98', pistes: [['radio_14', 'Twelve Inch Sunrise'], ['radio_22', 'Glitterball Express'], ['radio_17', 'Night Shift Boogie']] },
  { id: 'chill', nom: 'After Hours Radio', pistes: [['radio_15', 'Coast Highway'], ['radio_19', 'After Hours'], ['radio_6', 'Velvet Strings']] },
];
export const NOMS_STATIONS = STATIONS.map(x => x.nom);
const LOBBY = 'radio_6';      // PAUSE : musique du menu et du mode photo (Velvet Strings), adoucie

export class Sound {
  constructor() {
    this.ctx = null; this.muted = false; this.pret = false;
    this.buf = {}; this.voix = {}; this.sacs = {};
    this.slow = 1; this.slowVu = 1; this.grind = 0; this.skid = 0; this.steam = 0; this.fire = 0;
    this.world = null; this.onSub = null; this.voixOn = true;
    this.rpm = 900; this.charge = 0; this.rapport = 0;
    this.actifs = [];
    this.voixLibre = 0; this.voixProchaine = 0; this.derniereVoix = 0; this.attente = 40; this.aParle = false; this.catProchaine = {};
    this.parFichier = {}; this.file = [];      // MURPHY : répliques enregistrées par nom de fichier ; répliques en attente (défis, didacticiel)
    // MURPHY : les nouvelles répliques (murphy.js) sont là d'emblée, en sous-titre seul tant que leur fichier n'est pas enregistré
    for (const cat of Object.keys(LIGNES)) this.voix[cat] = LIGNES[cat].map(l => ({ b: null, t: l.t, f: l.f }));
    this.tV200 = -1e9; this.vHaut = -1e9; this.vPrec = 0; this.tPet = 0; this.tCoup = {};
    this.lvl = { vol: 1, music: 1, sfx: 1, voice: 1, engine: 1 };      // RÉGLAGES : volumes du joueur
    this.rythme = RYTHMES.normal;      // MURPHY : son rythme (réglage murphy)
    this.radioOn = true; this.station = 0; this.radioI = Math.floor(Math.random() * 3);      // on commence par l'un des cinq mieux notés this.onRadio = null; this.voixFin = 0; this.radioRate = 1;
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
    // RÉGLAGES : bus des effets (monde, film, ambiance) et de la voix, réglables par le joueur
    this.sfxG = ctx.createGain(); this.sfxG.gain.value = this.lvl.sfx; this.sfxG.connect(this.master);
    this.voiceG = ctx.createGain(); this.voiceG.gain.value = this.lvl.voice;
    // PAUSE : tout le son du jeu passe par jeuG, qu'on coupe en pause ; la musique du menu passe à côté
    this.jeuG = ctx.createGain(); this.jeuG.connect(this.master);
    this.sfxG.disconnect(); this.sfxG.connect(this.jeuG); this.voiceG.connect(this.jeuG);
    // le monde (moteur, route, chocs) passe par un filtre qui s'étouffe au ralenti ; la voix et les effets de film restent nets
    this.monde = ctx.createGain(); this.mondeLP = ctx.createBiquadFilter(); this.mondeLP.type = 'lowpass'; this.mondeLP.frequency.value = 20000; this.mondeLP.Q.value = 0.5;
    this.monde.connect(this.mondeLP); this.mondeLP.connect(this.sfxG);
    this.film = ctx.createGain(); this.film.connect(this.sfxG);
    // la voix de l'ordinateur de bord : pleine et proche, à peine colorée par l'habitacle (Lovis la veut « vraiment super réaliste »)
    this.voixIn = ctx.createGain(); this.voixIn.gain.value = 1.25;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 3000; pk.Q.value = 0.8; pk.gain.value = 1.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 11000;
    this.voixIn.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(this.voiceG);
    this.charger().catch(e => console.warn('sons : ' + e));
    // radio de bord : un autoradio (pas d'extrêmes), lancé dans le geste lui-même, sinon les téléphones refusent
    if (this.radioOn) {
      const el = this.radioEl = new Audio();
      el.preload = 'auto'; el.crossOrigin = 'anonymous';
      el.preservesPitch = false; el.webkitPreservesPitch = false; el.mozPreservesPitch = false;      // au ralenti, le morceau descend comme une bande qui freine
      const src = ctx.createMediaElementSource(el);
      const rhp = ctx.createBiquadFilter(); rhp.type = 'highpass'; rhp.frequency.value = 60;
      this.radioLP = ctx.createBiquadFilter(); this.radioLP.type = 'lowpass'; this.radioLP.frequency.value = 14000; this.radioLP.Q.value = 0.5;
      this.radioG = ctx.createGain(); this.radioG.gain.value = 0;
      src.connect(rhp); rhp.connect(this.radioLP); this.radioLP.connect(this.radioG); this.radioG.connect(this.jeuG);
      el.addEventListener('ended', () => this.radioSuivant());
      this.radioJoue(this.radioI);
    }
    if (this.pauseKind) this.pause(this.pauseKind, true);      // premier geste fait pendant une pause (Échap)
  }

  // PAUSE : 'lobby' coupe le jeu et lance la musique du menu ; 'silence' coupe tout (visionneuse, compte à rebours) ; false reprend le jeu
  pause(kind, forcer = false) {
    if (kind === this.pauseKind && !forcer) return;
    this.pauseKind = kind;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.jeuG.gain.cancelScheduledValues(t);
    this.jeuG.gain.setTargetAtTime(kind ? 0 : 1, t, kind ? 0.05 : 0.3);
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
    const st = STATIONS[this.station], P = st.pistes;
    this.radioI = ((i % P.length) + P.length) % P.length;
    el.src = 'sons/radio/' + P[this.radioI][0] + '.mp3';
    el.playbackRate = this.radioRate = 1;
    if (!this.pauseKind) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
    if (this.onRadio) this.onRadio(P[this.radioI][1], st.nom, dj ? st.id : null);
  }
  radioSuivant() { if (this.radioEl && this.radioOn) this.radioJoue(this.radioI + 1); }
  // RADIO : changer de station (l'animateur dit un mot) ; i absent → la suivante
  stationSuivante(i) {
    this.station = i === undefined ? (this.station + 1) % STATIONS.length : ((i % STATIONS.length) + STATIONS.length) % STATIONS.length;
    if (this.radioEl && this.radioOn) this.radioJoue(Math.floor(Math.random() * STATIONS[this.station].pistes.length), true);
  }

  async charger() {
    const ctx = this.ctx;
    const r = await fetch('sons/sons.json');
    if (!r.ok) throw new Error('liste des sons introuvable');
    const M = this.manifeste = await r.json();
    const lire = async (f) => { const a = await (await fetch('sons/' + f + '?v=' + (M.version || 1))).arrayBuffer(); return await new Promise((ok, ko) => ctx.decodeAudioData(a, ok, ko)); };
    const noms = [...M.boucles, ...M.coups];
    await Promise.all(noms.map(async (n) => { try { const b = await lire(n + '.mp3'); this.buf[n] = M.boucles.includes(n) ? this.boucle(b) : b; } catch (e) { console.warn('son manquant : ' + n); } }));
    this.demarrer();
    this.pret = true; this.tPret = ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7 * this.lvl.vol, ctx.currentTime, 0.6);
    // les répliques ensuite, sans retarder le reste
    for (const cat of Object.keys(M.voix)) {
      if (!this.voix[cat]) this.voix[cat] = [];
      for (const l of M.voix[cat]) lire(l.f).then(b => {
        this.parFichier[l.f] = b;
        // une nouvelle réplique enfin enregistrée remplace sa version en sous-titre
        const txt = this.voix[cat].find(x => !x.b && x.f === l.f);
        if (txt) txt.b = b; else this.voix[cat].push({ b, t: l.t, f: l.f });
      }).catch(() => {});
    }
  }

  // Rend un son parfaitement bouclable : la fin est fondue dans le début (les fichiers compressés ont toujours un petit blanc aux extrémités).
  boucle(b, xf = 0.32, rogne = 0.045) {
    const sr = b.sampleRate, a = Math.round(rogne * sr), X = Math.round(Math.min(xf, b.duration * 0.25) * sr), M = b.length - 2 * a, L = M - X;
    if (L < sr * 0.5) return b;
    const out = this.ctx.createBuffer(b.numberOfChannels, L, sr);
    for (let c = 0; c < b.numberOfChannels; c++) {
      const s = b.getChannelData(c), d = out.getChannelData(c);
      for (let i = 0; i < L; i++) d[i] = s[a + i];
      for (let i = 0; i < X; i++) { const t = i / X; d[i] = s[a + i] * Math.sqrt(t) + s[a + L + i] * Math.sqrt(1 - t); }
    }
    return out;
  }

  demarrer() {
    const ctx = this.ctx, M = this.manifeste;
    const piste = (nom, sortie) => {
      if (!this.buf[nom]) return null;
      const s = ctx.createBufferSource(); s.buffer = this.buf[nom]; s.loop = true;
      const g = ctx.createGain(); g.gain.value = 0;
      s.connect(g); g.connect(sortie); s.start(0, Math.random() * s.buffer.duration);
      return { s, g };
    };
    this.motLP = ctx.createBiquadFilter(); this.motLP.type = 'lowpass'; this.motLP.frequency.value = 2500; this.motLP.Q.value = 0.6;
    this.motG = ctx.createGain(); this.motG.gain.value = 0.62;
    // RÉGLAGES : le bus du moteur (boucles, pétarades, crépitement, boîte, démarreur), réglable à part dans Audio → Engine
    this.motBus = ctx.createGain(); this.motBus.gain.value = this.lvl.engine; this.motBus.connect(this.monde);
    this.motLP.connect(this.motG); this.motG.connect(this.motBus);
    // hauteur réelle de chaque boucle : le générateur ne respecte pas un régime demandé, on se fie à la mesure
    this.moteurs = MOTEURS.map(n => ({ n, p: piste(n, this.motLP), f: (M.f0 && M.f0[n]) || HAUTEUR[n] })).filter(m => m.p).sort((x, y) => x.f - y.f);
    this.ralenti = piste('moteur_ralenti', this.motLP);
    this.vent = piste('vent_route', this.monde);
    this.amb = piste('ambiance', this.sfxG);
    this.criss = piste('crissement', this.monde);
    this.racle = piste('raclement', this.monde);
    this.vap = piste('vapeur', this.monde);
    this.feu = piste('feu', this.monde);
    // TRAFIC : le moteur des deux voitures les plus proches, chacune à sa place (gauche, droite), étouffé avec la distance
    this.autres = ['moteur_bas', 'moteur_moyen'].map((n) => {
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

  // Un bruitage ponctuel. sortie : 'monde' (ralentit et s'étouffe avec le jeu) ou 'film'.
  play(nom, { gain = 1, rate = 1, pan = 0, sortie = 'monde', dans = 0 } = {}) {
    const ctx = this.ctx, b = this.buf[nom];
    if (!ctx || !b || ctx.state !== 'running') return null;
    const s = ctx.createBufferSource(); s.buffer = b;
    const monde = sortie === 'monde' || sortie === 'moteur';
    s.playbackRate.value = rate * (monde ? this.q() : 1);
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(g);
    let fin = g;
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); fin = p; }
    fin.connect(sortie === 'moteur' && this.motBus ? this.motBus : monde ? this.monde : this.film);
    s.start(ctx.currentTime + dans);
    if (monde) { const a = { s, rate }; this.actifs.push(a); s.onended = () => { const i = this.actifs.indexOf(a); if (i >= 0) this.actifs.splice(i, 1); }; }
    return s;
  }
  q() { return 0.42 + 0.58 * this.slowVu; }
  un(base, n) { return `${base}_${1 + Math.floor(Math.random() * n)}`; }

  // Événements du module de crash : 'choc' (k de 0 à 1), 'frotte', 'tonneau'.
  event(kind, k = 0.5, pan = 0) {
    if (!this.pret) return;
    const t = this.ctx.currentTime, r = 0.92 + Math.random() * 0.16;
    const libre = (cle, ecart) => { if (t - (this.tCoup[cle] || -9) < ecart) return false; this.tCoup[cle] = t; return true; };
    // EXPLOSION : une voiture qui explose (k : force de 0 à 1). Le grondement reste net même au ralenti.
    if (kind === 'explosion') { if (libre('explosion', 0.5)) { this.play(this.un('explosion', 2), { gain: 0.7 + 0.5 * k, rate: 0.94 + Math.random() * 0.12, pan, sortie: 'film' }); this.play('debris', { gain: 0.5 * k, rate: 0.85, dans: 0.55 }); } return; }
    if (kind === 'frotte') { if (libre('frotte', 0.22)) this.play('choc_leger_2', { gain: 0.35 + 0.4 * k, rate: r, pan }); return; }
    if (kind === 'tonneau') { if (libre('tonneau', 0.18)) this.play(this.un('tonneau', 2), { gain: 0.5 + 0.5 * k, rate: r, pan }); return; }
    if (k >= 0.62) {
      if (!libre('fort', 0.30)) return;
      this.play(this.un('choc_fort', 3), { gain: 0.75 + 0.35 * k, rate: r, pan });
      this.play(this.un('verre', 2), { gain: 0.5 * k, rate: r, pan, dans: 0.06 + Math.random() * 0.1 });
      this.play('debris', { gain: 0.45 * k, rate: r, dans: 0.35 });
    } else if (k >= 0.30) {
      if (!libre('moyen', 0.16)) return;
      this.play(this.un('choc_moyen', 2), { gain: 0.55 + 0.6 * k, rate: r, pan });
      if (k > 0.45 && Math.random() < 0.6) this.play(this.un('verre', 2), { gain: 0.35 * k, rate: r, pan, dans: 0.05 });
    } else if (libre('leger', 0.12)) this.play(this.un('choc_leger', 2), { gain: 0.4 + 1.2 * k, rate: r, pan });
  }

  // Une réplique de l'IA de bord. force : passe devant le délai de bavardage (jamais par-dessus une autre réplique), mais attend tout de même
  // quelques secondes après la précédente. Chaque sorte de réplique a son temps de repos, et les évènements courants ne la font parler
  // qu'une fois sur deux ou trois : Murphy commente, il ne récite pas.
  say(cat, force = false) {
    const ctx = this.ctx;
    if (!this.pret || !this.voixOn || !ctx || ctx.state !== 'running') return false;
    // MURPHY : seulement les répliques enregistrées (les répliques écrites sans voix ne sont plus affichées en sous-titre seul) ;
    // une réplique qu'on enregistre plus tard (sons.json → voix) entre d'elle-même dans le tirage
    const L = (this.voix[cat] || []).filter(l => l.b);
    if (!L.length) return false;
    const t = ctx.currentTime;
    if (t < this.voixLibre || (!force && t < this.voixProchaine)) return false;
    if (!this.aParle && cat !== 'debut') return false;            // le mot d'accueil d'abord
    const rare = MURPHY_TOUJOURS.has(cat);
    if (!rare) {
      if (t < this.voixLibre + this.rythme.force) return false;           // même pressé, il souffle entre deux répliques
      if (t < (this.catProchaine[cat] || 0)) return false;                 // il vient déjà de le dire
      const ch = MURPHY_CHANCE[cat];
      if (ch !== undefined && Math.random() > ch * this.rythme.chance) { this.catProchaine[cat] = t + 4; return false; }   // pas cette fois (et pas de nouveau tirage avant 4 s)
    }
    let sac = this.sacs[cat];
    if (!sac || !sac.length || sac.n !== L.length) { sac = this.sacs[cat] = L.map((_, i) => i).sort(() => Math.random() - 0.5); sac.n = L.length; }
    const l = L[sac.pop() % L.length];
    this.play('carillon', { gain: 0.35, sortie: 'film' });
    const s = ctx.createBufferSource(); s.buffer = l.b; s.connect(this.voixIn); s.start(t + 0.42);
    const dur = l.b.duration;
    this.voixFin = t + 0.42 + dur;
    this.voixLibre = t + 0.42 + dur + 2.2; this.voixProchaine = this.voixLibre + this.rythme.ecart; this.derniereVoix = this.voixLibre;
    if (!rare) this.catProchaine[cat] = this.voixLibre + this.rythme.repos;
    // le monde se fait discret pendant qu'elle parle
    this.monde.gain.cancelScheduledValues(t);
    this.monde.gain.setTargetAtTime(0.5, t + 0.2, 0.12);
    this.monde.gain.setTargetAtTime(1, t + 0.42 + dur, 0.35);
    if (this.onSub) setTimeout(() => this.onSub(l.t, dur + 0.5), 380);
    return true;
  }

  // MURPHY : une réplique sans enregistrement : carillon et sous-titre, le temps de la lire
  texte(txt, t = this.ctx.currentTime) {
    const dur = Math.min(8, Math.max(2.2, txt.split(/\s+/).length / 2.6 + 0.6));
    this.play('carillon', { gain: 0.35, sortie: 'film' });
    this.voixFin = t + 0.3 + dur;
    this.voixLibre = t + 0.3 + dur + 1.6; this.voixProchaine = this.voixLibre + this.rythme.ecart; this.derniereVoix = this.voixLibre;
    if (this.onSub) setTimeout(() => this.onSub(txt, dur + 0.4), 300);
    return true;
  }
  // MURPHY : une réplique précise (texte libre, ou { t, f } dite à voix haute si son fichier existe), mise en file si Murphy parle déjà
  dire(ligne, prio = false) {
    if (!this.voixOn) return;
    const l = { ...(typeof ligne === 'string' ? { t: ligne } : ligne), prio, quand: performance.now() };
    if (prio) this.file.unshift(l);
    else if (this.file.some(x => !x.prio)) return;            // une réplique ordinaire en attente suffit
    else this.file.push(l);
    if (this.file.length > 2) this.file.length = 2;
    this.aParle = true;
  }
  direFile() {
    const ctx = this.ctx;
    if (!this.file.length || !ctx || ctx.state !== 'running' || this.pauseKind) return;
    const t = ctx.currentTime;
    if (t < this.voixFin + 0.4) return;
    // une réplique ordinaire laisse respirer après la précédente, et se perd si elle a trop attendu (elle ne colle plus à ce qui se passe)
    if (!this.file[0].prio) {
      if (performance.now() - this.file[0].quand > 12000) { this.file.shift(); return; }
      if (t < this.voixLibre + this.rythme.force) return;
    }
    const l = this.file.shift(), b = l.f && this.parFichier[l.f];
    if (!b) return;      // MURPHY : pas d'enregistrement, rien (plus de sous-titre seul)
    this.play('carillon', { gain: 0.35, sortie: 'film' });
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(this.voixIn); s.start(t + 0.42);
    this.voixFin = t + 0.42 + b.duration; this.voixLibre = this.voixFin + 2.2; this.voixProchaine = this.voixLibre + this.rythme.ecart; this.derniereVoix = this.voixLibre;
    this.monde.gain.cancelScheduledValues(t); this.monde.gain.setTargetAtTime(0.5, t + 0.2, 0.12); this.monde.gain.setTargetAtTime(1, this.voixFin, 0.35);
    if (this.onSub) setTimeout(() => this.onSub(l.t, b.duration + 0.5), 380);
  }

  // >>> MOTEUR bruitages synthétisés (pas de fichier) : claquements d'échappement, coup de boîte, démarreur
  bruitBuf() {
    if (!this._nb) { const c = this.ctx, b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this._nb = b; }
    return this._nb;
  }
  // un souffle filtré qui claque et s'éteint (f : sa couleur, Hz ; dur : s)
  souffle(t, f, Q, gain, dur, rate = 1) {
    const c = this.ctx, n = c.createBufferSource(); n.buffer = this.bruitBuf(); n.playbackRate.value = rate;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = Q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(bp); bp.connect(g); g.connect(this.motBus || this.monde); n.start(t, Math.random() * 0.7); n.stop(t + dur + 0.05);
  }
  // un coup sourd : une sinusoïde qui tombe
  coup(t, f0, f1, gain, dur) {
    const c = this.ctx, o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.motBus || this.monde); o.start(t); o.stop(t + dur + 0.02);
  }
  // un claquement d'échappement (le crépitement quand on lâche les gaz, les petites flammes) ; k : de 0,1 (léger) à 1
  pop(k = 0.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime, q = this.q();
    this.souffle(t, (300 + Math.random() * 550) * q, 0.9, 1.5 * k, 0.05 + 0.08 * k, (0.7 + Math.random() * 0.6) * q);
    this.souffle(t, (2200 + Math.random() * 1500) * q, 1.4, 0.35 * k, 0.018, q);      // l'attaque sèche
    this.coup(t, (90 + Math.random() * 45) * q, 42 * q, 1.2 * k, 0.08 + 0.03 * k);
  }
  // une pétarade franche (chaque fois qu'une flamme sort des tuyaux) : l'enregistrement, un claquement sec par-dessus, et le moteur qui
  // s'efface un instant pour qu'on l'entende (sinon, pied au plancher, il la couvrait : on voyait la flamme sans l'entendre)
  bang(k = 1, dans = 0) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    this.play('petarade', { gain: 1.6 * Math.min(1.2, k), rate: (k < 0.6 ? 1.25 + Math.random() * 0.35 : 0.92 + Math.random() * 0.16), dans, sortie: 'moteur' });
    const go = () => {
      this.pop(Math.min(1, 0.55 + 0.5 * k));
      if (this.motG && !this.rupteurVu) { const t = c.currentTime; this.motG.gain.cancelScheduledValues(t); this.motG.gain.setValueAtTime(0.2, t); this.motG.gain.setTargetAtTime(0.62, t + 0.12, 0.1); }
    };
    if (dans > 0) setTimeout(go, dans * 1000); else go();
  }
  // la boîte qui passe un rapport : un claquement sec et métallique, un coup dans la transmission
  clunk(k = 0.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime, q = this.q();
    this.souffle(t, 1900 * q, 3.5, 0.16 * k, 0.025, q);
    this.coup(t, 70 * q, 38 * q, 0.6 * k, 0.07);
  }
  // le démarreur : un bourdon grinçant haché par les compressions, pendant dur secondes
  demarreur(dur) {
    const c = this.ctx, t = c.currentTime + 0.05;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(95, t); o.frequency.linearRampToValueAtTime(140, t + dur);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 2;
    const g = c.createGain(); g.gain.value = 0;
    const lfo = c.createOscillator(); lfo.type = 'triangle'; lfo.frequency.setValueAtTime(7, t); lfo.frequency.linearRampToValueAtTime(11, t + dur);
    const lg = c.createGain(); lg.gain.value = 0.07; lfo.connect(lg); lg.connect(g.gain);
    const env = c.createGain(); env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + 0.04); env.gain.setValueAtTime(1, t + dur - 0.06); env.gain.linearRampToValueAtTime(0, t + dur);
    g.gain.setValueAtTime(0.09, t);
    o.connect(lp); lp.connect(g); g.connect(env); env.connect(this.motBus || this.monde);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
    for (let i = 0; i < dur * 9; i++) this.souffle(t + i / 9 + Math.random() * 0.02, 2600, 1.2, 0.025, 0.05);      // le cliquetis du pignon
  }
  // <<< MOTEUR
  // >>> MÉTÉO la pluie (un souffle filtré en boucle, plus un grondement sourd), le chuintement des pneus sur route mouillée, le tonnerre
  pluieSons() {
    if (this._pluie || !this.ctx || !this.monde) return this._pluie;
    const c = this.ctx, boucle = (type, f, Q) => {
      const n = c.createBufferSource(); n.buffer = this.bruitBuf(); n.loop = true; n.playbackRate.value = 0.5 + Math.random() * 0.1;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = Q;
      const g = c.createGain(); g.gain.value = 0; n.connect(fl); fl.connect(g); g.connect(this.monde); n.start(0, Math.random());
      return g;
    };
    this._pluie = { haut: boucle('bandpass', 3200, 0.35), bas: boucle('lowpass', 520, 0.5), pneus: boucle('highpass', 2600, 0.7) };
    return this._pluie;
  }
  // loin : secondes entre l'éclair et le tonnerre (proche : un claquement sec, puis le grondement ; loin : un roulement sourd)
  tonnerre(loin = 1.5) {
    const c = this.ctx;
    if (!c || c.state !== 'running' || !this.monde) return;
    const t = c.currentTime + loin, proche = loin < 1.2, force = Math.min(1, 1.6 / (0.6 + loin));
    const n = c.createBufferSource(); n.buffer = this.bruitBuf(); n.loop = true; n.playbackRate.value = 0.35;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(proche ? 1800 : 500, t); lp.frequency.exponentialRampToValueAtTime(70, t + 3.2);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * force, t + (proche ? 0.04 : 0.35));
    g.gain.setTargetAtTime(0.35 * force, t + 0.5, 0.4); g.gain.setTargetAtTime(0.0001, t + 1.6, 0.9);
    n.connect(lp); lp.connect(g); g.connect(this.monde); n.start(t, Math.random()); n.stop(t + 6);
    if (proche) this.souffle(t, 2400, 0.6, 0.5 * force, 0.18);
  }
  // <<< MÉTÉO
  update(dt, p, gas, brake = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.direFile();      // MURPHY
    if (!this.pret) return;
    const t = ctx.currentTime, v = Math.abs(p.v);      // RECUL : le moteur tourne pareil en marche arrière
    // --- ralenti : tout le monde sonore descend et s'étouffe, avec un effet de film à l'entrée et à la sortie
    const sl = this.slow === undefined ? 1 : this.slow;
    if (sl < 0.6 && this.slowVu >= 0.6) this.play('ralenti_entree', { gain: 0.8, sortie: 'film' });
    if (sl > 0.8 && this.slowVu <= 0.8) this.play('ralenti_sortie', { gain: 0.45, sortie: 'film' });
    this.slowVu = sl;
    const q = this.q();
    this.mondeLP.frequency.setTargetAtTime(sl < 0.98 ? 500 + 9000 * sl * sl : 20000, t, 0.08);
    for (const a of this.actifs) a.s.playbackRate.setTargetAtTime(a.rate * q, t, 0.05);
    // --- radio : discrète sous la voix, étouffée et ralentie pendant le ralenti
    if (this.radioEl) {
      this.radioG.gain.setTargetAtTime(this.radioOn ? this.lvl.music * 0.86 * (t < this.voixFin ? 0.30 : 1) * (0.7 + 0.3 * sl) : 0, t, 0.18);
      this.radioLP.frequency.setTargetAtTime(sl < 0.98 ? 700 + 9000 * sl * sl : 14000, t, 0.1);
      const rr = Math.round((0.55 + 0.45 * sl) * 50) / 50;
      if (rr !== this.radioRate) { this.radioRate = rr; try { this.radioEl.playbackRate = rr; } catch (e) { /* rien */ } }
    }
    // --- moteur : régime tiré de la vitesse et du rapport
    // MOTEUR la première fois qu'on joue : le démarreur tourne, puis le moteur prend en montant dans les tours, et l'échappement tousse
    if (this.tPrise === undefined) { this.tPrise = t + 0.95; this.demarreur(0.9); }
    const marche = t < this.tPrise ? 0 : 1;
    if (marche && !this.pris) { this.pris = true; this.pop(0.7); setTimeout(() => this.pop(0.35), 90); if (this.onDemarre) this.onDemarre(); }
    const blip = this.pris ? 2300 * Math.exp(-Math.max(0, t - this.tPrise) / 0.28) : 0;
    // BOÎTE : régime et rapport viennent de la boîte de vitesses (world.js) ; à l'arrêt, l'accélérateur fait chanter le moteur à vide
    const enPassage = p.shiftT > 0;
    let cible;
    if (p.rpm !== undefined) cible = v < 0.8 ? 880 + gas * 2600 + blip : p.rpm + gas * 120 + blip;
    else { const gears = [0, 17, 31, 47, 76]; let gi = 0; while (gi < 3 && v > gears[gi + 1]) gi++; const fr = clamp((v - gears[gi]) / (gears[gi + 1] - gears[gi]), 0, 1); cible = v < 0.8 ? 880 + gas * 900 : (gi === 0 ? 1100 : 2300) + fr * (gi === 0 ? 5200 : 4000) + gas * 250; }
    // au passage d'un rapport, le régime tombe vite (embrayage), puis remonte avec la voiture
    this.rpm += (cible - this.rpm) * (1 - Math.exp(-dt * (cible < this.rpm ? (enPassage ? 16 : 7) : 11)));
    const frac = clamp((this.rpm - 900) / 6100, 0, 1);
    const chargeCible = brake > 0 ? 0 : (gas > 0 && !enPassage ? 1 : (v > 2 ? 0.34 : 0.12));
    const avant = this.charge;
    this.charge += (chargeCible - this.charge) * (1 - Math.exp(-dt * (enPassage ? 22 : 9)));
    if (p.passage !== this.passageVu) {
      const monte = this.passageVu !== undefined && (p.gear || 0) > (this.rapport || 0);
      this.passageVu = p.passage;
      if (this.rapport !== undefined) { this.motG.gain.cancelScheduledValues(t); this.motG.gain.setValueAtTime(0.30, t); this.motG.gain.setTargetAtTime(0.62, t + 0.13, 0.09); this.clunk(0.35 + 0.4 * this.charge); }      // MOTEUR : le coup de boîte
      // un claquement d'échappement de temps en temps sur une montée de rapport à fond
      if (monte && gas > 0.5 && this.rpm > 5600 && t - this.tPet > 1.6 && Math.random() < 0.4) { this.tPet = t; this.bang(0.8); if (this.onPet) this.onPet(0.7); }      // ÉCHAPPEMENT : la flamme suit le son
    }
    this.rapport = p.gear || 0;
    // pétarade quand on lâche les gaz à haut régime
    if (avant > 0.8 && chargeCible < 0.5 && this.rpm > 4200 && t - this.tPet > 4 && Math.random() < 0.6) { this.tPet = t; this.bang(1, 0.12); if (this.onPet) setTimeout(() => this.onPet(1), 120); }
    // MOTEUR crépitement : en lâchant les gaz dans les tours, l'échappement glougloute et claque une seconde (le mélange brûle dans les tuyaux)
    if (avant > 0.75 && chargeCible < 0.5 && this.rpm > 3000 && v > 3) this.burble = 0.4 + 0.7 * frac;
    if (this.burble > 0 && !(gas > 0.3)) {
      this.burble -= dt; this.tPop = (this.tPop || 0) - dt;
      if (this.tPop <= 0) {
        this.tPop = 0.045 + Math.random() * 0.14;
        const k = (0.10 + Math.random() * 0.32) * clamp(this.burble * 1.8, 0.35, 1);
        if (this.onPop && k > 0.28 && Math.random() < 0.45) { this.bang(k * 1.3); this.onPop(k); }      // ÉCHAPPEMENT : une petite flamme sur les plus forts, avec sa vraie pétarade
        else this.pop(k);
      }
    } else if (gas > 0.3) this.burble = 0;
    // MOTEUR rupteur : collé à 7 000 tr/min pied au plancher, l'allumage coupe et reprend en saccades
    const rupteur = gas > 0.5 && (p.rpm || 0) > 6930 && !enPassage;
    if (rupteur) { this.motG.gain.setTargetAtTime((t * 14) % 1 < 0.5 ? 0.26 : 0.62, t, 0.008); if (Math.random() < dt * 4) this.pop(0.18); }
    else if (this.rupteurVu) this.motG.gain.setTargetAtTime(0.62, t, 0.03);
    this.rupteurVu = rupteur;
    // hauteur voulue : elle monte avec le régime, d'environ 95 Hz au ralenti à 420 Hz en haut du compte-tours
    const cible2 = 95 * Math.pow(clamp(this.rpm, 600, 7000) / 900, 0.765);
    const E = this.moteurs, lr = Math.log(cible2);
    const wR = this.ralenti ? clamp(1 - v / 5, 0, 1) * (1 - 0.75 * this.charge) : 0;
    if (this.ralenti) { this.ralenti.g.gain.setTargetAtTime(wR * 0.9 * marche, t, 0.08); this.ralenti.s.playbackRate.setTargetAtTime(clamp(0.94 + (this.rpm - 880) / 2600, 0.9, 1.45) * q, t, 0.05); }
    for (let i = 0; i < E.length; i++) {
      const l0 = Math.log(E[i].f), bas = i > 0 ? Math.log(E[i - 1].f) : -1e9, haut = i < E.length - 1 ? Math.log(E[i + 1].f) : 1e9;
      let w = lr <= l0 ? (i === 0 ? 1 : clamp((lr - bas) / (l0 - bas), 0, 1)) : (i === E.length - 1 ? 1 : clamp((haut - lr) / (haut - l0), 0, 1));
      w = Math.sqrt(w) * (1 - 0.85 * wR);
      E[i].p.g.gain.setTargetAtTime(w * (0.42 + 0.58 * this.charge) * marche, t, marche ? 0.05 : 0.01);      // (moteur éteint pendant le démarreur)
      E[i].p.s.playbackRate.setTargetAtTime(clamp(cible2 / E[i].f, 0.55, 1.95) * q, t, 0.045);
    }
    this.motLP.frequency.setTargetAtTime(1100 + this.charge * 9500 + frac * 2500, t, 0.07);
    // --- route, vent, bord de mer
    const k = Math.min(1, v / 72);
    if (this.vent) { this.vent.g.gain.setTargetAtTime(Math.pow(k, 1.5) * 0.46, t, 0.2); this.vent.s.playbackRate.setTargetAtTime((0.75 + 0.5 * k) * q, t, 0.2); }
    if (this.amb) this.amb.g.gain.setTargetAtTime(0.40 * (1 - 0.62 * k), t, 0.5);
    const glisse = Math.max(clamp((p.scrape || 0) * 0.07, 0, 0.3), brake > 0.5 && v > 12 ? 0.32 * Math.min(1, v / 30) : 0, this.skid || 0, (p.glisse || 0) * 0.55, (this.patine || 0) * 0.5);      // (DÉPART : le patinage crisse)      // CONDUITE : les pneus crissent en glissade
    if (this.criss) { this.criss.g.gain.setTargetAtTime(glisse, t, 0.06); this.criss.s.playbackRate.setTargetAtTime((0.9 + 0.25 * k) * q, t, 0.1); }
    if (this.racle) { this.racle.g.gain.setTargetAtTime(clamp(this.grind || 0, 0, 1) * 0.8, t, 0.06); this.racle.s.playbackRate.setTargetAtTime(q, t, 0.1); }
    if (this.vap) this.vap.g.gain.setTargetAtTime(clamp(this.steam || 0, 0, 1) * 0.5, t, 0.3);
    if (this.feu) { this.feu.g.gain.setTargetAtTime(clamp(this.fire || 0, 0, 1) * 0.7, t, 0.25); this.feu.s.playbackRate.setTargetAtTime(q, t, 0.1); }      // FEU : une épave qui brûle (niveau posé par le module de crash)
    // --- les autres voitures qu'on croise ou qu'on double : un souffle qui passe du bon côté
    const W = this.world;
    let frole = false;
    if (W && W.traffic) for (const c of W.traffic) {
      const ds = c.s - p.s, d0 = c._ds;
      c._ds = ds;
      if (d0 === undefined || (d0 > 0) === (ds > 0) || Math.abs(ds) > 12 || c.body) continue;
      const dd = c.d - p.d, dv = Math.abs(p.v * Math.cos(p.yaw - (p.derive2 || 0)) - c.cur * c.dir);      // DEUX SENS
      if (Math.abs(dd) > 6 || dv < 9) continue;
      this.play(this.un('passage', 2), { gain: clamp(dv / 70, 0.15, 0.8) * clamp(1.4 - Math.abs(dd) / 5, 0.3, 1), rate: clamp(0.8 + dv / 90, 0.8, 1.5), pan: clamp(dd / 3, -1, 1) });
      if (Math.abs(dd) < 2.35 && dv > 16) frole = true;
    }
    // --- TRAFIC : on entend le moteur des voitures proches (plus fort quand elles roulent vite ou repartent)
    if (this.autres && W && W.traffic) {
      const pr = this._proches || (this._proches = []);
      pr.length = 0;
      for (const c of W.traffic) { if (c.body || c.s < -1e8) continue; const ds = c.s - p.s, dd = c.d - p.d, r = Math.hypot(ds, dd); if (r < 30) pr.push({ r, c, dd }); }
      pr.sort((a, b) => a.r - b.r);
      this.autres.forEach((A, k) => {
        const e = pr[k];
        if (!e) { A.g.gain.setTargetAtTime(0, t, 0.25); return; }
        const cur = e.c.cur || 0, prox = Math.pow(clamp(1 - e.r / 30, 0, 1), 2);
        A.g.gain.setTargetAtTime(0.32 * prox * (0.35 + 0.65 * clamp(cur / 22, 0, 1)), t, 0.15);
        A.s.playbackRate.setTargetAtTime(clamp(0.55 + cur / 45, 0.5, 1.25) * q, t, 0.2);
        A.lp.frequency.setTargetAtTime(500 + 2600 * prox, t, 0.2);
        if (A.pn) A.pn.pan.setTargetAtTime(clamp(e.dd / (e.r + 1) * 1.4, -1, 1), t, 0.15);
      });
    }
    // --- MÉTÉO : la pluie, et les pneus qui chuintent sur la route mouillée
    const M = this.meteo;
    if (M && (M[3] > 0.02 || M[2] > 0.05 || this._pluie)) {
      const R = this.pluieSons();
      if (R) {
        R.haut.gain.setTargetAtTime(M[3] * 0.22, t, 0.6); R.bas.gain.setTargetAtTime(M[3] * 0.16, t, 0.6);
        R.pneus.gain.setTargetAtTime(M[2] * Math.min(1, v / 25) * 0.16, t, 0.15);
      }
    }
    // --- les conducteurs bloqués derrière un accident s'impatientent
    if (W && W.traffic && t - (this.tKlaxon || 0) > 2.5) for (const c of W.traffic) {
      if (c.body || c.cur > 1.2 || c.v < 5 || Math.abs(c.s - p.s) > 45) continue;
      if (Math.random() < 0.012) { this.tKlaxon = t; this.play(this.un('klaxon', 2), { gain: clamp(0.5 - Math.abs(c.s - p.s) / 110, 0.12, 0.5), rate: 0.92 + Math.random() * 0.2, pan: clamp((c.d - p.d) / 4, -1, 1) }); break; }
    }
    // --- l'IA de bord
    if (this.voixOn) {
      if (!this.aParle && t - this.tPret > 2.4) this.aParle = this.say('debut', true) || t - this.tPret > 8;
      if (frole && this.slowVu > 0.95) this.say('frole');
      if (v > 55.5 && this.vPrec <= 55.5 && t - this.tV200 > 45) { if (this.say('vitesse')) this.tV200 = t; }
      if (v > 28) this.vHaut = t;
      if (v < 1.5 && brake > 0.5 && t - this.vHaut < 3.5) { this.vHaut = -1e9; this.say('frein'); }
      if (v > 8 && this.slowVu > 0.95 && t - this.derniereVoix > this.attente) { if (this.say('calme')) this.attente = this.rythme.calme[0] + Math.random() * this.rythme.calme[1]; }
    }
    this.vPrec = v;
  }

  setRythme(k) { this.rythme = RYTHMES[k] || RYTHMES.normal; }      // MURPHY : quiet, normal, chatty
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7 * this.lvl.vol, this.ctx.currentTime, 0.1);
  }
  // RÉGLAGES : volumes (0 à 1) du joueur
  niveaux(l) {
    Object.assign(this.lvl, l);
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfxG.gain.setTargetAtTime(this.lvl.sfx, t, 0.05);
    this.voiceG.gain.setTargetAtTime(this.lvl.voice, t, 0.05);
    if (this.motBus) this.motBus.gain.setTargetAtTime(this.lvl.engine, t, 0.05);
    if (this.lobbyG && this.pauseKind === 'lobby') this.lobbyG.gain.setTargetAtTime(0.5 * this.lvl.music, t, 0.1);
    if (this.pret && !this.muted) this.master.gain.setTargetAtTime(0.7 * this.lvl.vol, t, 0.05);
  }
  // REPLAY : le mixage final en flux, pour l'enregistrer avec l'image
  flux() {
    if (!this.ctx || !this.ctx.createMediaStreamDestination) return null;
    if (!this.dest) { this.dest = this.ctx.createMediaStreamDestination(); this.comp.connect(this.dest); }
    return this.dest.stream;
  }
  suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend(); if (this.radioEl) this.radioEl.pause(); if (this.lobbyEl) this.lobbyEl.pause(); }
  resume() {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) this.ctx.resume();
    const el = this.pauseKind === 'lobby' ? this.lobbyEl : this.pauseKind ? null : (this.radioOn ? this.radioEl : null);      // PAUSE : la bonne musique reprend
    if (el) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
  }
}
