// Low Sun : boucle de jeu, rendu, commandes.
import { Program, makeTexture, makeTarget, freeTarget, perspective, viewFromBasis, mul4, v3 } from './glx.js';
import { STRIP_VS, ROAD_FS, RIGHT_FS, LEFT_FS, OCEAN_VS, OCEAN_FS, SKY_VS, SKY_FS } from './sh_world.js';
import { BOX_VS, BOX_FS, PALM_VS, PALM_FS, PEOPLE_VS, PEOPLE_FS, CARD_VS, CARD_FS, BIRD_VS, BIRD_FS } from './sh_objects.js';
import { CAR_VS, CAR_FS } from './sh_car.js';
import { FS_VS, DOWN_FS, UP_FS, COMPOSITE_FS, FINAL_FS } from './sh_post.js';
import { World, CAR_PAINTS, mulberry32, JCT, ORIGINE } from './world.js';
import { boxMesh, cubeMesh, palmMesh } from './meshes.js';
import { Sound } from './audio.js';
// >>> MAILLAGE
import { CarMesh } from './carmesh.js';
import { Tactile } from './tactile.js';
import { demarrerAppli } from './appli.js';
// <<< MAILLAGE
// >>> POINTS
import { Score } from './score.js';
// <<< POINTS
// >>> PIETONS
import { Pietons3d, PORTEE } from './pietons3d.js';
// <<< PIETONS
// >>> CRASH mode crash
import { Crash } from './crash.js';
// <<< CRASH
// >>> CASSE rouler partout, tout casser
import { Casse } from './casse.js';
// <<< CASSE
// >>> GRAPHISMES réglages graphiques
import { Settings, REFL } from './settings.js';
import { Menu } from './menu.js';
import { Daily } from './daily.js';
import { Replay } from './replay.js';
import { Photo } from './photo.js';
import { Dares } from './dares.js';
import { Heat, PAINT_POLICE, PAINT_POLICE2 } from './heat.js';
import { Tuto } from './tuto.js';
import { Party } from './party.js';
import { Occupants } from './occupants.js';
import { DJ, TUTO } from './murphy.js';
import { hudEffectif, placerHud } from './hudplace.js';
import { detecterLogiciel, Lenteur } from './lent.js';
import { Heure, Meteo } from './ciel.js';
// <<< GRAPHISMES

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) && !Number.isNaN(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : d);
const CAP = Q.has('cap');
const canvas = document.getElementById('c');
const hint = document.getElementById('hint');
const errBox = document.getElementById('err');
const fail = (msg) => { errBox.textContent = msg; errBox.style.display = 'block'; console.error(msg); };

const GL_OPTS = { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAP };
const gl = canvas.getContext('webgl2', GL_OPTS);
if (!gl) { fail('WebGL2 indisponible sur cet appareil.'); throw new Error('no webgl2'); }

let LDR = Q.has('ldr') || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
const hdrFmt = () => (LDR
  ? { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }
  : { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT });
if (!LDR) { const t = makeTarget(gl, 4, 4, hdrFmt(), true); if (!t.ok) LDR = true; freeTarget(gl, t); }
const ldrFmt = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };

// --- monde et textures de données ---
const world = new World();
world.p.s = ORIGINE + num('s0', 40);      // DEUX SENS : loin du début, pour pouvoir rouler dans les deux sens
world.p.d = num('d0', 1.95);
world.cruise = num('cruise', 21);
world.p.v = world.cruise;
const sound = new Sound();
// >>> HEURE l'heure du jour règle l'éclairage de tous les nuanceurs (réglages globaux des programmes) et la direction du soleil
const heure = new Heure(), meteo = new Meteo();
let ciel = heure.L;      // l'éclairage du moment : l'heure, puis le temps qu'il fait (MÉTÉO)
function poserCiel() {
  const L = ciel = meteo.appliquer(heure.L);
  world.sun[0] = L.sunDir[0]; world.sun[1] = L.sunDir[1]; world.sun[2] = L.sunDir[2];
  Program.global('uSunE', L.sunE[0], L.sunE[1], L.sunE[2]);
  Program.global('uGlowDir', L.glowDir[0], L.glowDir[1], L.glowDir[2]);
  Program.global('uSkyZen', ...L.zen); Program.global('uSkyHor', ...L.hor); Program.global('uHazeC', ...L.haze);
  Program.global('uAmbSky', ...L.ambS); Program.global('uAmbGrd', ...L.ambG);
  Program.global('uCielK', L.glow, L.nuag, L.nuit, L.etoiles);
  Program.global('uMeteo', L.meteo[0], L.meteo[1], L.meteo[2], L.meteo[3]);      // MÉTÉO : nuages, brume, route mouillée, pluie
}
meteo.onEclair = (loin) => sound.tonnerre(loin);      // MÉTÉO : l'éclair, puis le tonnerre (loin : secondes avant qu'il arrive)
poserCiel();
// <<< HEURE
// >>> CRASH
const crash = new Crash({ gl, world, sound, Q });
// >>> POINTS
const score = new Score({ crash, hud: Q.get('hud') !== '0' });
// <<< POINTS
// >>> SONS le son connaît la circulation (souffle des voitures croisées) ; l'IA de bord commente, avec sous-titres
sound.world = world;
sound.voixOn = Q.get('voix') !== '0';
let remisesVues = 0, reculVu = false;
const subBox = document.getElementById('sub');
let subTimer = 0;
sound.onSub = (texte, duree) => {
  if (!subBox || Q.get('hud') === '0' || (typeof cfg !== 'undefined' && !cfg.s.subs)) return;
  subBox.innerHTML = '<b>Murphy</b>'; subBox.appendChild(document.createTextNode(texte));
  subBox.classList.add('on'); clearTimeout(subTimer); subTimer = setTimeout(() => subBox.classList.remove('on'), duree * 1000);
};
score.onEvent = (e) => {
  if (typeof tuto !== 'undefined' && tuto.on && tuto.g && (e === '' || e === 'choc_leger' || e === 'choc_fort')) tuto.g.choc = true;      // PREMIER TOUR : « percute une voiture » (le drapeau n'était jamais levé)
  if (e) sound.say(e, e !== 'choc_leger');
};
// >>> POINTS fin de partie : on repart de zéro ailleurs sur la carte (le fondu au noir cache le saut) ; classement avec L ou en touchant le score
score.onFin = () => {
  const k = 1 + Math.floor(Math.random() * 14), ou = [-640, -330, 130, 470][Math.floor(Math.random() * 4)];
  world.p.s = ORIGINE + k * JCT + ou; world.p.d = Math.random() < 0.5 ? 1.95 : 5.45;
  world.p.yaw = 0; world.p.derive2 = 0; world.p.rLacet = 0; world.sensVue = 1;      // DEUX SENS : une nouvelle partie repart vers la fin du boulevard
  if (crash.pb) { crash.pb.s = world.p.s; crash.pb.d = world.p.d; }
  cam.d = world.p.d; cam.heading = world.road.at(world.p.s, {}).th;
};
{
  const sb = document.getElementById('score'), tb = document.getElementById('top');
  if (sb) sb.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); score.classement(); });
  if (tb) tb.addEventListener('pointerdown', (e) => { if (e.target.closest('ol, .n, .per')) { e.stopPropagation(); return; } e.preventDefault(); e.stopPropagation(); score.classement(false); });
  addEventListener('keydown', (e) => { if ((e.key === 'l' || e.key === 'L') && !e.repeat) score.classement(); });
}
// <<< POINTS
// radio de bord : titre affiché quelques secondes, bouton ou touche R pour changer de morceau
sound.radioOn = Q.get('radio') !== '0';
const radioBox = document.getElementById('radio'), radioBtn = document.getElementById('radiobtn');
let radioTimer = 0;
sound.onRadio = (titre, station, dj) => {
  if (!radioBox || Q.get('hud') === '0') return;
  radioBox.innerHTML = '<span></span><b></b>'; radioBox.firstChild.textContent = station; radioBox.children[1].textContent = titre;
  // RADIO : en changeant de station, l'animateur dit un mot
  if (dj && DJ[dj]) { const em = document.createElement('em'); em.textContent = '“' + DJ[dj][Math.floor(Math.random() * DJ[dj].length)] + '”'; radioBox.appendChild(em); }
  radioBox.classList.add('on'); clearTimeout(radioTimer); radioTimer = setTimeout(() => radioBox.classList.remove('on'), dj ? 7500 : 5000);
};
// RADIO : changer de station (touche T, appui long sur le bouton, menu Audio) ; le choix est gardé dans les réglages
function stationSuivante() { sound.start(); sound.stationSuivante(); if (typeof cfg !== 'undefined') cfg.set('station', sound.station); }
if (radioBtn) {
  if (!sound.radioOn || Q.get('hud') === '0') radioBtn.style.display = 'none';
  let tLong = 0, long = false;
  radioBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); long = false; clearTimeout(tLong); tLong = setTimeout(() => { long = true; stationSuivante(); }, 550); });
  radioBtn.addEventListener('pointerup', (e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(tLong); if (!long) { sound.start(); sound.radioSuivant(); } });
  radioBtn.addEventListener('pointerleave', () => clearTimeout(tLong));
  radioBtn.setAttribute('aria-label', 'Next radio track (hold for next station)');
}
// <<< SONS
// <<< CRASH
{
  const nd = new Uint8Array(256 * 256 * 4), r = mulberry32(12345);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.floor(r() * 256);
  var noiseTex = makeTexture(gl, 256, 256, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, data: nd, mips: true });
  var palmTex = makeTexture(gl, 1024, 2, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, data: world.palmTable });
}
// >>> CASSE
const casse = new Casse({ gl, world, crash, score, sound, palmTex });
// <<< CASSE

// --- programmes ---
const P = {};
try {
  P.road = new Program(gl, STRIP_VS, ROAD_FS, 'route');
  P.right = new Program(gl, STRIP_VS, RIGHT_FS, 'plage');
  P.left = new Program(gl, STRIP_VS, LEFT_FS, 'ville');
  P.ocean = new Program(gl, OCEAN_VS, OCEAN_FS, 'mer');
  P.sky = new Program(gl, SKY_VS, SKY_FS, 'ciel');
  P.box = new Program(gl, BOX_VS, BOX_FS, 'boites');
  P.palm = new Program(gl, PALM_VS, PALM_FS, 'palmiers');
  P.people = new Program(gl, PEOPLE_VS, PEOPLE_FS, 'passants');
  P.card = new Program(gl, CARD_VS, CARD_FS, 'ombres');
  P.bird = new Program(gl, BIRD_VS, BIRD_FS, 'mouettes');
  P.car = new Program(gl, CAR_VS, CAR_FS, 'voiture');
  P.down = new Program(gl, FS_VS, DOWN_FS, 'halo-reduction');
  P.up = new Program(gl, FS_VS, UP_FS, 'halo-agrandissement');
  P.comp = new Program(gl, FS_VS, COMPOSITE_FS, 'composition');
  P.final = new Program(gl, FS_VS, FINAL_FS, 'final');
} catch (e) { fail(String(e.message || e)); throw e; }

// --- géométrie ---
const F = Float32Array.BYTES_PER_ELEMENT;
const mkVao = (fn) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); fn(); gl.bindVertexArray(null); return v; };
const attr = (loc, size, stride, off, div = 0) => {
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
  gl.vertexAttribDivisor(loc, div);
};
const staticBuf = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
const dynBuf = (bytes) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW); return b; };

const strips = {};
for (const [name, arr, k] of [['road', world.roadV, 2], ['right', world.rightV, world.rightK], ['left', world.leftV, world.leftK]]) {
  const idx = World.stripIndices(world.ROWS, k);
  let vb;
  const va = mkVao(() => {
    vb = dynBuf(arr.byteLength);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, idx);
  });
  strips[name] = { va, vb, arr, n: idx.length };
}
const inst = {};
{
  const m = boxMesh();
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib = dynBuf(world.boxes.byteLength);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.box = { va, ib, n: m.idx.length };
  let ib2;
  const va2 = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib2 = dynBuf(900 * 16 * F);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.carbox = { va: va2, ib: ib2, n: m.idx.length };
  let ib3;
  const va3 = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 6 * F, 0); attr(1, 3, 6 * F, 3 * F);
    ib3 = dynBuf(900 * 16 * F);
    for (let i = 0; i < 4; i++) attr(2 + i, 4, 16 * F, i * 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.carboxAll = { va: va3, ib: ib3, n: m.idx.length };
}
{
  const m = palmMesh();
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, m.v);
    attr(0, 3, 9 * F, 0); attr(1, 3, 9 * F, 3 * F); attr(2, 2, 9 * F, 6 * F); attr(3, 1, 9 * F, 8 * F);
    ib = dynBuf(world.palms.byteLength);
    attr(4, 4, 8 * F, 0, 1); attr(5, 4, 8 * F, 4 * F, 1);
    staticBuf(gl.ELEMENT_ARRAY_BUFFER, m.idx);
  });
  inst.palm = { va, ib, n: m.idx.length };
}
{
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]));
    attr(0, 2, 2 * F, 0);
    ib = dynBuf(world.people.byteLength);
    attr(1, 4, 8 * F, 0, 1); attr(2, 4, 8 * F, 4 * F, 1);
  });
  inst.people = { va, ib };
}
{
  let ib;
  const va = mkVao(() => {
    staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]));
    attr(0, 2, 2 * F, 0);
    ib = dynBuf(world.cards.byteLength);
    attr(1, 4, 8 * F, 0, 1); attr(2, 4, 8 * F, 4 * F, 1);
  });
  inst.card = { va, ib };
}
const carMesh = cubeMesh();
const carVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, carMesh.v); attr(0, 3, 3 * F, 0); staticBuf(gl.ELEMENT_ARRAY_BUFFER, carMesh.idx); });
const birdVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])); attr(0, 2, 2 * F, 0); });
const oceanVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])); attr(0, 2, 2 * F, 0); });
const emptyVao = gl.createVertexArray();

// On redéclare chaque tampon au lieu de l'écraser : le GPU n'a pas à attendre l'image en cours.
const put = (buf, arr, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, n === undefined ? arr : arr.subarray(0, Math.max(n, 8)), gl.DYNAMIC_DRAW); };
function uploadWorld(quoi = 'tout') {
  if (quoi === 'tout') {
    for (const k of ['road', 'right', 'left']) put(strips[k].vb, strips[k].arr);
    put(inst.box.ib, world.boxes, world.nBoxes * 16);
    put(inst.palm.ib, world.palms, world.nPalms * 8);
  }
  put(inst.people.ib, world.people, world.nPeople * 8);
  put(inst.card.ib, world.cards, world.nCards * 8);
}

// --- cibles de rendu et résolution ---
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const isTouch = Q.get('touch') === '1' || (Q.get('touch') !== '0' && matchMedia('(pointer: coarse)').matches);      // ?touch=1 / 0 : forcer l'interface tactile (essais)
if (isTouch) document.documentElement.classList.add('touch-ui');
// >>> GRAPHISMES préréglages, sauvegarde locale, panneau ; Auto (0) garde la résolution dynamique
const cfg = new Settings({ isTouch, Q });
demarrerAppli({ actif: !Q.has('cap') });      // APPLI : installable, jouable hors ligne
// TACTILE pavé de boutons (au choix du joueur) et plein écran
const tactile = new Tactile({ cfg, isTouch, visible: Q.get('hud') !== '0' && !Q.has('cap'), geste: () => gesture(),
  buzz: (ms) => { if (!cfg.s.haptics) return; try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ms); } catch (e) { /* rien */ } } });
let fixedScale = cfg.s.scale;
// LENT : sans carte graphique (rendu logiciel), on le dit et on passe au minimum ; trop lent, les graphismes descendent d'un cran (?soft=1 : essai)
const rendu = detecterLogiciel(gl, GL_OPTS);
const lenteur = new Lenteur({ cfg, logiciel: rendu.logiciel || Q.get('soft') === '1', nom: rendu.nom, actif: !CAP && Q.get('hud') !== '0',
  resPeutBaisser: () => fixedScale <= 0 && scaleIdx < SCALES.length - 1 });
// <<< GRAPHISMES
let scaleIdx = isTouch ? 2 : 1;
const T = { scene: null, ldr: null, down: [], up: [] };
let tirSuite = 0;      // DÉTAIL : compteur des tirages par voiture
const NB = 5;
function allocTargets() {
  freeTarget(gl, T.scene); freeTarget(gl, T.ldr);
  T.down.forEach(t => freeTarget(gl, t)); T.up.forEach(t => freeTarget(gl, t));
  const sc = fixedScale > 0 ? fixedScale : SCALES[scaleIdx];
  const w = Math.max(64, Math.round(canvas.width * sc / 2) * 2), h = Math.max(64, Math.round(canvas.height * sc / 2) * 2);
  T.scene = makeTarget(gl, w, h, hdrFmt(), 'tex');      // PROFONDEUR : la profondeur est lue par le flou de mise au point
  T.ldr = makeTarget(gl, w, h, ldrFmt);
  T.down = []; T.up = [];
  let bw = w, bh = h;
  for (let i = 0; i < NB; i++) {
    bw = Math.max(4, bw >> 1); bh = Math.max(4, bh >> 1);
    T.down.push(makeTarget(gl, bw, bh, hdrFmt()));
    T.up.push(makeTarget(gl, bw, bh, hdrFmt()));
  }
}
let hudVu = -1;
setInterval(() => placerHud(Math.max(hudVu, 0.5)), 200);      // HUD : les textes de passage s'écartent des commandes
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, num('dpr', 2));
  let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  const m = Math.max(w, h), cap = cfg.s.maxRes;      // GRAPHISMES : 1080p, 1440p ou 4K
  if (m > cap) { w = Math.round(w * cap / m); h = Math.round(h * cap / m); }
  w = Math.max(2, w); h = Math.max(2, h);
  const hv = hudEffectif(cfg.s.hud);      // HUD : plafonné sur un petit écran
  if (hv !== hudVu) { hudVu = hv; document.documentElement.style.setProperty('--hud', hv); }
  if (canvas.width !== w || canvas.height !== h || !T.scene) { canvas.width = w; canvas.height = h; allocTargets(); }
}

// --- commandes ---
const input = { steer: 0, gas: 0, brake: 0, hand: 0 };
crash.entree = input;      // ÉCHAPPEMENT : la fumée suit l'accélérateur
const keys = new Set();
const pointers = new Map();
const tilt = { on: false, raw: 0, asked: false, off: Q.get('tilt') === '0' };
let userActive = false, hintTimer = 0;
function onOrient(e) {
  if (e.beta == null || e.gamma == null) return;
  const b = e.beta * Math.PI / 180, g = e.gamma * Math.PI / 180;
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);
  const ang = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  const sx = ang === 90 ? -uy : (ang === 270 || ang === -90) ? uy : ang === 180 ? -ux : ux;
  tilt.raw = -sx;
  tilt.on = true;
}
function askTilt() {
  if (tilt.asked || tilt.off || typeof DeviceOrientationEvent === 'undefined') return;
  if (cfg.s.touchSteer === 'buttons' || cfg.s.touchSteer === 'swipe') return;      // TACTILE : ce joueur ne conduit pas à l'inclinaison
  tilt.asked = true;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') addEventListener('deviceorientation', onOrient); }).catch(() => { tilt.asked = false; });
  } else addEventListener('deviceorientation', onOrient);
}
function gesture() {
  demoInput();      // DÉMO
  sound.start();
  askTilt();
  if (!userActive) { userActive = true; hintTimer = 3.5; }
}
canvas.addEventListener('pointerdown', e => {
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  pointers.set(e.pointerId, { x0: e.clientX, x: e.clientX });
  gesture(); e.preventDefault();
});
canvas.addEventListener('pointermove', e => { const p = pointers.get(e.pointerId); if (p) p.x = e.clientX; });
const pUp = e => { pointers.delete(e.pointerId); };
canvas.addEventListener('pointerup', e => { pUp(e); askTilt(); });
canvas.addEventListener('pointercancel', pUp);
canvas.addEventListener('touchend', () => askTilt(), { passive: true });
canvas.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  if (e.key === 'm' || e.key === 'M') sound.setMuted(!sound.muted);
  if (e.key === 'r' || e.key === 'R') sound.radioSuivant();
  if ((e.key === 't' || e.key === 'T') && !e.repeat) stationSuivante();      // RADIO
  if (e.key === 'Enter' && !e.repeat && typeof resetVoiture === 'function' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') resetVoiture();      // REMISE
  // >>> MODES N : Near Miss ; P : mode photo
  if ((e.key === 'n' || e.key === 'N') && !e.repeat && typeof setMode === 'function') setMode(mode === 'nearmiss' ? 'cruise' : 'nearmiss');
  if ((e.key === 'p' || e.key === 'P') && !e.repeat && typeof photo !== 'undefined') photo.toggle(true);
  // <<< MODES
  gesture();
});
addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
// >>> RÉTRO regarder derrière soi : B au clavier, LB à la manette, le bouton œil (à tenir) sur écran tactile ; pas pendant un plan de crash
let retroTouche = false;
const retroBtn = document.createElement('button');
retroBtn.id = 'lookbtn'; retroBtn.setAttribute('aria-label', 'Look behind (hold)');
retroBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/><path d="M5 20l-2.5-2.5L5 15"/></svg>';
retroBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); retroTouche = true; retroBtn.setPointerCapture(e.pointerId); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) retroBtn.addEventListener(ev, () => { retroTouche = false; });
if (isTouch && Q.get('hud') !== '0' && !Q.has('cap')) document.body.appendChild(retroBtn);      // au clavier et à la manette, la touche suffit
function regardArriere() { return (keys.has('b') || retroTouche || pad.lb) && !(crash.playerDyn && cfg.crashCam) && !crash.fadePhase; }
// <<< RÉTRO
addEventListener('blur', () => { keys.clear(); pointers.clear(); tactile.relacher(); });

// >>> MANETTE Gamepad API (mapping standard) + stand fal (iframe de fal-booth-world)
const FRAMED = window.parent !== window;
if (FRAMED) document.documentElement.classList.add('framed');
const pad = { on: false, lb: false, steer: 0, gas: 0, brake: 0, hand: 0, prev: [], sw: false, hintSet: false };
let boothHidden = false;
const PAD_HINT = 'LS steer · RT gas · LT brake · A handbrake · LB look back · X radio · Y top 100 · L2+R2 switch screen';
function pollPad() {
  const list = navigator.getGamepads ? navigator.getGamepads() : [];
  let g = null;
  for (const x of list || []) if (x && x.connected !== false) { g = x; break; }
  if (!g) { pad.on = false; pad.steer = pad.gas = pad.brake = pad.hand = 0; return; }
  const b = (i) => (g.buttons[i] ? (typeof g.buttons[i] === 'object' ? g.buttons[i].value || (g.buttons[i].pressed ? 1 : 0) : g.buttons[i]) : 0);
  const pr = (i) => !!(g.buttons[i] && (g.buttons[i].pressed || b(i) > 0.5));
  const lt = b(6), rt = b(7);
  const sw = (lt > 0.5 && rt > 0.5) || pr(10) || pr(11);
  if (sw && !pad.sw && FRAMED) window.parent.postMessage({ type: 'booth:switch' }, '*');
  const was = pad.sw; pad.sw = sw;
  const edge = (i) => { const now = pr(i), w = !!pad.prev[i]; pad.prev[i] = now; return now && !w; };
  const eA = edge(0), eB = edge(1), eX = edge(2), eY = edge(3), eStart = edge(9), any = g.buttons.some((_, i) => pr(i) || b(i) > 0.2) || g.axes.some(a => Math.abs(a || 0) > 0.3);
  if (!pad.on) { pad.on = true; if (!pad.hintSet && hint) { pad.hintSet = true; hint.textContent = PAD_HINT; if (Q.get('hud') !== '0' && !CAP) hint.classList.add('on'); } }
  if (boothHidden) { pad.steer = pad.gas = pad.brake = pad.hand = 0; return; }
  if (sw || was) { pad.steer = pad.gas = pad.brake = pad.hand = 0; return; }     // changement d'écran : ni gaz ni frein
  if (any) gesture();
  if (eStart) newRace();      // Start / Menu : nouvelle course, à tout moment
  if (eX) { sound.start(); sound.radioSuivant(); }
  if (eY) score.classement();
  if (eB && typeof resetVoiture === 'function') resetVoiture();      // REMISE : B remet la voiture sur la route après un accident
  let ax = g.axes[0] || 0;
  ax = Math.abs(ax) < 0.15 ? 0 : Math.sign(ax) * (Math.abs(ax) - 0.15) / 0.85;
  if (pr(14)) ax -= 1;
  if (pr(15)) ax += 1;
  pad.steer = Math.max(-1, Math.min(1, ax));
  pad.gas = rt > 0.05 ? rt : 0;
  pad.brake = lt > 0.05 ? lt : 0;
  pad.hand = pr(0) || pr(5) ? 1 : 0;      // FREIN À MAIN : A ou RB
  pad.lb = pr(4);      // RÉTRO : LB tenu, on regarde derrière
  void eA;
}
addEventListener('message', (e) => {
  const m = e.data;
  if (!m || m.type !== 'booth:visible') return;
  boothHidden = !m.visible;
  if (boothHidden) { keys.clear(); pointers.clear(); tactile.relacher(); sound.suspend(); } else { sound.resume(); last = 0; demoVisible(); }
});
// <<< MANETTE

// >>> DÉMO quand personne ne joue : la voiture roule vite ~14 s, accélère à fond ~6 s, puis fonce dans la circulation pour un gros crash, puis on recommence.
// Ne poste jamais booth:activity (le shell du stand peut tourner) ; ne classe aucun score. ?demo=1 force, ?demo=0 coupe ; par défaut dans le stand.
const DEMO_OK = Q.get('demo') === '1' || (Q.get('demo') !== '0' && FRAMED);
const DEMO_DRIVE = 14, DEMO_RUSH = 20, DEMO_AFTER = FRAMED ? Infinity : 10,      // stand : le crash reste jusqu'au changement d'écran ; site seul : on boucle après 10 s
      DEMO_IDLE = 5;
const demo = { on: false, t: 0, phase: 'drive', hitT: 0, idle: 1e9, cleared: false };
const demoBox = document.createElement('div');
demoBox.id = 'demo'; demoBox.innerHTML = '<b>DEMO</b> · press any button to drive<small>© 2026 Berdal Productions</small>';
if (Q.get('hud') !== '0' && !CAP) document.body.appendChild(demoBox);
function demoStart() {
  if (!DEMO_OK || demo.on) return;
  if (crash.playerDyn || crash.fadePhase || crash.bodies.length) crash.clearAll();
  if (!crash.on) crash.setMode(true);
  demo.on = true; demo.t = 0; demo.phase = 'drive'; demo.cleared = false; demo.force = false; bot.t = 1; bot.lane = world.p.d > 3.7 ? 5.45 : 1.95;
  score.demo = true; demoBox.classList.add('on');
}
function demoScoreReset() { score.remettre(); }
function demoStop() {
  if (!demo.on) return;
  demo.on = false; demoBox.classList.remove('on');
  // reprise propre : plus d'épave, voiture sur la route, temps normal, vitesse raisonnable
  if (crash.playerDyn || crash.fadePhase || crash.bodies.length) crash.clearAll();
  crash.ts = 1; crash.slowHold = 0;
  world.p.v = Math.min(world.p.v, world.cruise);
  demoScoreReset(); score.demo = false;
  const f = document.getElementById('fin'); if (f) f.classList.remove('on');
  if (hint && Q.get('hud') !== '0' && !CAP) { hint.classList.add('on'); hintTimer = 3.5; }
}
// Nouvelle course (bouton Start/Menu de la manette) : voiture, score et circulation remis à neuf, ailleurs sur le boulevard
function newRace() {
  crash.clearAll(); crash.ts = 1; crash.slowHold = 0; crash.fade = 0; crash.fadePhase = 0;
  demoScoreReset(); score.demo = demo.on;
  const f = document.getElementById('fin'); if (f) f.classList.remove('on');
  if (score.onFin) score.onFin(0, 0);
  const p = world.p; p.v = world.cruise; p.yaw = 0; p.derive2 = 0; p.rLacet = 0; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0;
  if (crash.pb) { crash.pb.vs = p.v; crash.pb.vd = 0; }
}
function demoInput() { demo.idle = 0; demoStop(); }
['pointerdown', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, () => demoInput(), { passive: true, capture: true }));
function demoVisible() { if (demo.idle > 2) { demoStop(); demo.idle = DEMO_IDLE; demoStart(); } }
function demoFrame(dt) {
  if (!DEMO_OK) return;
  // un joueur qui regarde son propre crash ne touche à rien : on ne compte pas ce temps-là
  if (!demo.on && !crash.playerDyn && !crash.fadePhase) demo.idle += dt;
  if (!demo.on) { if (demo.idle >= DEMO_IDLE) demoStart(); return; }
  demo.t += dt;
  if (demo.phase === 'drive' && demo.t >= DEMO_DRIVE) demo.phase = 'rush';
  if (demo.phase === 'rush' && demo.t >= DEMO_RUSH) demo.phase = 'attack';
  if (demo.phase !== 'crash' && crash.playerDyn) { demo.phase = 'crash'; demo.hitT = demo.t; }
  if (demo.phase === 'attack' && demo.t > DEMO_RUSH + 4) { demo.phase = 'crash'; demo.hitT = demo.t; demo.force = true; crash.fadePhase = 1; }      // rien touché : on boucle quand même
  if (demo.phase === 'crash') {
    // le crash reste à l'écran ~10 s : la remise automatique du module de crash attend la fin de la démo
    if (demo.t - demo.hitT < DEMO_AFTER && crash.fadePhase === 1 && !demo.cleared && !demo.force) { crash.fadePhase = 0; crash.fade = 0; }
    if (demo.t - demo.hitT > DEMO_AFTER && !crash.fadePhase && !demo.cleared) crash.fadePhase = 1;
    // au noir : on enlève les épaves sans casser le fondu, puis on repart
    if (crash.fadePhase === 2 && !demo.cleared) { const f = crash.fade; crash.clearAll(); crash.fade = f; crash.fadePhase = 2; demo.cleared = true; demoScoreReset(); }
    if (demo.cleared && !crash.fadePhase) { demo.t = 0; demo.phase = 'drive'; demo.cleared = false; demo.force = false; bot.lane = world.p.d > 3.7 ? 5.45 : 1.95; bot.t = 1; }
  }
}
function demoDrive() {
  const p = world.p;
  if (demo.phase === 'crash') { input.steer = 0; input.gas = 0; input.brake = 0; return true; }
  if (demo.phase !== 'attack') return false;
  // à fond vers la voiture la plus proche devant, de préférence celle d'en face
  let T = null, best = 1e9;
  for (const c of world.traffic) { if (c.body) continue; const g = c.s - p.s; if (g < 8 || g > 170) continue; const k = c.dir < 0 ? g * 0.6 : g; if (k < best) { best = k; T = c; } }
  const to = T ? T.d : -1.95;
  input.steer = Math.max(-1, Math.min(1, (to - p.d) * 0.3 - p.yaw * 3.0));
  input.gas = 1; input.brake = 0;
  return true;
}
// <<< DÉMO

const BOT = Q.has('bot');
const bot = { lane: 1.95, t: 1, speed: num('speed', 0) };
function readInput(dt) {
  const p = world.p;
  if (window.__tilt !== undefined) { tilt.on = true; tilt.raw = window.__tilt; userActive = true; }
  if (window.__input) { input.steer = window.__input.steer || 0; input.gas = window.__input.gas || 0; input.brake = window.__input.brake || 0; input.hand = window.__input.hand || 0; input.rev = window.__input.rev !== false; return; }
  input.rev = false; input.hand = 0;      // RECUL : seul un joueur passe la marche arrière (jamais le pilote automatique ni la démo)
  if (demo.on && demoDrive()) return;      // DÉMO
  if (BOT || !userActive || demo.on) {
    bot.t -= dt;
    // le pilote automatique double les voitures plus lentes quand l'autre file est libre
    const devant = (lane) => { let g = 1e9; for (const c of world.traffic) if (c.dir > 0 && Math.abs(c.d - lane) < 1 && c.s > p.s - 7) g = Math.min(g, c.s - p.s); return g; };
    const autre = bot.lane < 3 ? 5.45 : 1.95;
    if (bot.t < 0 && devant(bot.lane) < 24 + p.v * 1.2 && devant(autre) > devant(bot.lane) + 28) { bot.lane = autre; bot.t = 2.5; }
    input.steer = Math.max(-1, Math.min(1, (bot.lane - p.d) * 0.22 - p.yaw * 3.2));
    const vb = demo.on ? 27 : bot.speed;
    input.gas = vb > 0 && p.v < vb ? 1 : 0;
    input.brake = 0;
    // DÉMO : pendant la balade, on garde ses distances (le crash, c'est pour la fin)
    if (demo.on) {
      // la montée : plein gaz, on se faufile dans la file la plus dégagée (même celle d'en face) pour garder le choc pour la fin
      const gapL = (lane) => { let g = 1e9; for (const c of world.traffic) if (!c.body && Math.abs(c.d - lane) < 1.4 && c.s > p.s - 4) g = Math.min(g, (c.s - p.s) * (c.dir > 0 ? 1 : 0.45)); return g; };
      let best = bot.lane; for (const l of [1.95, 5.45, -1.95]) if (gapL(l) > gapL(best) + 10) best = l;
      bot.lane = best;
      input.steer = Math.max(-1, Math.min(1, (bot.lane - p.d) * 0.26 - p.yaw * 3.2));
      // balade rapide (~180 km/h) en slalom, puis plein gaz les dernières secondes
      const gap = gapL(bot.lane);
      if (demo.phase === 'rush') { input.gas = 1; if (gap < 6 + p.v * 0.35) { input.gas = 0; input.brake = 0.8; } }      // freinage d'urgence seulement
      else { input.gas = p.v < 47 ? 1 : 0; if (gap < 14 + p.v * 0.7) { input.gas = 0; input.brake = 0.7; } }
    }
    return;
  }
  let st = 0;
  if (keys.has('ArrowLeft') || keys.has('a') || keys.has('q')) st -= 1;
  if (keys.has('ArrowRight') || keys.has('d')) st += 1;
  const modeT = tactile.mode(tilt.on);      // TACTILE : boutons, inclinaison ou glisser, au choix du joueur
  if (tactile.actif) st += tactile.steer * cfg.s.steer;
  else if (tilt.on && modeT === 'tilt') {
    let t = tilt.raw / (0.36 / cfg.s.tilt);      // RÉGLAGES : sensibilité de l'inclinaison
    t = Math.sign(t) * Math.max(0, Math.abs(t) - 0.06) / 0.94;
    st += Math.max(-1, Math.min(1, t));
  } else if (pointers.size) {
    const first = pointers.values().next().value;
    st += Math.max(-1, Math.min(1, (first.x - first.x0) / Math.max(60, canvas.clientWidth * 0.13)));
  }
  input.steer = Math.max(-1, Math.min(1, st));
  const kb = keys.has('ArrowDown') || keys.has('s');
  const kg = keys.has('ArrowUp') || keys.has('w') || keys.has('z');
  const doigts = tactile.actif ? 0 : pointers.size;      // TACTILE : avec les boutons, l'écran ne conduit plus
  input.brake = (kb || doigts >= 2 || tactile.brake) ? 1 : 0;
  // FREIN À MAIN : Espace ; au toucher, deux doigts posés en braquant fort et en roulant (le geste d'avant, qui faisait déjà le virage au frein à main)
  input.hand = (keys.has(' ') || tactile.hand) ? 1 : 0;
  if (doigts >= 2 && Math.abs(input.steer) > 0.5 && p.v > 5) { input.hand = 1; input.brake = 0; }
  input.gas = (!input.brake && (kg || doigts === 1 || tactile.gas)) ? 1 : 0;
  // >>> MANETTE
  if (pad.on) {
    input.steer = Math.max(-1, Math.min(1, input.steer + pad.steer));
    input.brake = Math.max(input.brake, pad.brake);
    input.hand = Math.max(input.hand, pad.hand);
    input.gas = input.brake ? 0 : Math.max(input.gas, pad.gas);
  }
  // <<< MANETTE
  input.steer = Math.max(-1.5, Math.min(1.5, input.steer * cfg.s.steer));      // RÉGLAGES : sensibilité du volant
  input.rev = true;
}

// --- caméra ---
const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
const cam = { heading: 0, d: world.p.d, pos: [0, 2.3, -7], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, shake: 0 };
const tA = {};
const ORBIT = Q.has('orbit') ? num('orbit', 0) * Math.PI / 180 : null;
function updateCamera(dt) {
  const p = world.p, a = world.road.at(p.s, tA);
  const ox = world.origin.x, oz = world.origin.z;
  // DEUX SENS : la caméra regarde dans le sens de marche (vers la fin du boulevard, ou vers le début après un demi-tour)
  const baseCam = Math.abs(p.yaw) > Math.PI / 2 ? (p.yaw > 0 ? Math.PI : -Math.PI) : 0, relCam = p.yaw - baseCam;
  const ecart = a.th + baseCam + relCam * 0.30 - cam.heading;
  cam.heading += Math.atan2(Math.sin(ecart), Math.cos(ecart)) * (1 - Math.exp(-dt * 3.5));
  /* >>> CASSE hors chaussée, la caméra tourne avec la voiture */ cam.heading += casse.capCamera(relCam) * (1 - Math.exp(-dt * 3.5)); /* <<< CASSE */
  cam.d += (p.d - cam.d) * (1 - Math.exp(-dt * 6.5));
  const k = Math.abs(p.v) / 72;
  cam.kick = (cam.kick || 0) + (Math.max(0, p.acc) / 17 - (cam.kick || 0)) * (1 - Math.exp(-dt * 3));
  const back = num('camb', 6.35) + k * 1.1 + cam.kick * 0.55, height = num('camh', 2.32), pitch = num('camp', 0.136);
  const fx = Math.sin(cam.heading), fz = Math.cos(cam.heading);
  const bx = a.x + Math.cos(a.th) * cam.d - ox, bz = a.z - Math.sin(a.th) * cam.d - oz;
  let pos = [bx - fx * back, height, bz - fz * back];
  let f = [fx * Math.cos(pitch), -Math.sin(pitch), fz * Math.cos(pitch)];
  if (ORBIT !== null) {
    const h = a.th + p.yaw + ORBIT + num('orbv', 0) * Math.PI / 180 * time, R = num('orbr', 6.5), H = num('orbh', 1.6);   // orbv : tour de la voiture, en degrés par seconde
    const od = p.d + num('orbd', 0);      // orbd : décale le centre de l'orbite sur le côté (pour regarder le trottoir ou la plage)
    const cx = a.x + Math.cos(a.th) * od - ox, cz = a.z - Math.sin(a.th) * od - oz;
    pos = [cx - Math.sin(h) * R, H, cz - Math.cos(h) * R];
    f = v3.norm([cx - pos[0], 0.7 - H, cz - pos[2]]);
  }
  // >>> RÉTRO tenir B (manette : LB, écran : le bouton œil) : la caméra passe devant la voiture et regarde derrière
  if (regardArriere() && ORBIT === null && !photo.on) {
    pos = [bx + fx * 5.0, height * 0.86, bz + fz * 5.0];
    f = [-fx * Math.cos(pitch * 0.7), -Math.sin(pitch * 0.7), -fz * Math.cos(pitch * 0.7)];
  }
  // <<< RÉTRO
  /* >>> CASSE la caméra suit la hauteur du sol (trottoir, plage) */ pos[1] += casse.camY; /* <<< CASSE */
  // >>> CRASH caméra de crash pendant le ralenti
  { const cc = cfg.crashCam ? crash.camera(pos, f) : null; if (cc) { pos = cc.pos; f = cc.f; } }      // RÉGLAGES : caméra de crash
  // <<< CRASH
  // léger tremblement avec la vitesse
  const sh = (0.010 * k * k + cam.shake) * cfg.shake;      // RÉGLAGES : tremblements
  cam.shake *= Math.exp(-dt * 6);
  pos[0] += Math.sin(time * 37.1) * sh; pos[1] += Math.sin(time * 51.7 + 1.3) * sh * 0.8;
  let r = v3.norm([f[2], 0, -f[0]]);
  let u = v3.cross(f, r);
  const roll = -p.steer * 0.010 * Math.min(1, k * 2);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r2 = [r[0] * cr + u[0] * sr, r[1] * cr + u[1] * sr, r[2] * cr + u[2] * sr];
  u = [u[0] * cr - r[0] * sr, u[1] * cr - r[1] * sr, u[2] * cr - r[2] * sr];
  r = r2;
  cam.pos = pos; cam.f = f; cam.r = r; cam.u = u;
  const aspect = canvas.width / canvas.height;
  let tanY = Math.tan(32.5 * Math.PI / 180) / Math.max(aspect, 16 / 9) * (aspect >= 16 / 9 ? aspect / (16 / 9) : 1);
  tanY = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
  if (aspect < 16 / 9) tanY = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
  tanY *= cfg.s.fov * (1 + 0.20 * k * k + 0.035 * (cam.kick || 0));
  // >>> CRASH
  if (cfg.crashCam) tanY *= crash.fovK;
  // <<< CRASH
  cam.tanY = tanY; cam.tanX = tanY * aspect;
  perspective(proj, 2 * Math.atan(tanY), aspect, 0.4, 26000);
  viewFromBasis(view, r, u, f, pos);
  mul4(vp, proj, view);
}
function project(x, y, z) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13], cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  return [cx / cw * 0.5 + 0.5, cy / cw * 0.5 + 0.5, cw];
}

// >>> MAILLAGE voiture du joueur en vrai maillage ; tant qu'il n'est pas chargé (ou avec ?mesh=0), la voiture tracée au rayon reste
const heroMesh = new CarMesh(gl);
if (Q.get('mesh') !== '0') heroMesh.load(Q.get('glb') || 'car/coupe.glb').then(() => { window.__mesh = heroMesh.tris; }).catch(e => console.warn(String(e)));
// >>> PIETONS passants en volume près de la caméra ; sans leurs fichiers (ou avec ?pietons=0), les silhouettes plates restent partout
const pietons = new Pietons3d(gl);
const occupants = new Occupants({ world, crash });      // OCCUPANTS
let pietonsCharges = false;      // GRAPHISMES : chargés seulement quand on les veut
const chargerPietons = () => { if (pietonsCharges || !cfg.s.peds) return; pietonsCharges = true; pietons.load().catch(e => console.warn(String(e))); };
chargerPietons();
// <<< PIETONS
const MESH_CULL = { front: gl.FRONT, back: gl.BACK }[Q.get('mcull')] || 0;
let heros = null;
const poseHero = { pos: [0, 0, 0], rot: new Float32Array(9) };
const piecesTmp = [];
function drawHeroMesh(c, pass) {
  const pr = heroMesh.prog, b = world.road.at(c.s, tA), ox = world.origin.x, oz = world.origin.z;
  setCommon(pr);
  pr.set('uEnv', 2); pr.set('uEnvOn', ENV.on ? 1 : 0);
  pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
  pr.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
  /* >>> CASSE la voiture suit le sol */ if (c.y) pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< CASSE */
  pr.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
  pr.set('uCarState', c.brake, c.steer, c.v, 1);
  pr.set('uPaint', c.paint); pr.set('uPaint2', c.paint2);
  pr.set('uShadowOn', heroMesh.shOk && cfg.s.shadows ? 1 : 0); pr.set('uShadowMat', heroMesh.shMat); pr.set('uShadow', 4);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  crash.carUniforms(pr, c);
  if (MESH_CULL) { gl.enable(gl.CULL_FACE); gl.cullFace(MESH_CULL); } else gl.disable(gl.CULL_FACE);
  const dm = crash.on && crash.pb ? crash.pb.dm : null;
  if (pass === 0) {
    heroMesh.drawOpaque(c, dm);
    // les pièces arrachées à la voiture du joueur : les vraies pièces du maillage, à la pose donnée par le module de crash
    crash.piecesJoueurAilleurs = true;
    if (crash.on && crash.pieces) for (const e of crash.pieces(piecesTmp)) if (e.joueur) { pr.set('uCarRoad', e.s, e.d, c.th, 0); heroMesh.drawPiece(e); }
  } else { gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE); heroMesh.drawGlass(dm); }
  gl.disable(gl.CULL_FACE);
}
// <<< MAILLAGE

function carMatrix(heading, roll, pitch, out) {
  const ch = Math.cos(heading), sh = Math.sin(heading), cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const axes = [[cr, sr, 0], [-sr, cr, 0], [0, 0, 1]];
  for (let i = 0; i < 3; i++) {
    const a = axes[i];
    const y = a[1] * cp + a[2] * sp, z = -a[1] * sp + a[2] * cp, x = a[0];
    out[i * 3] = x * ch + z * sh; out[i * 3 + 1] = y; out[i * 3 + 2] = -x * sh + z * ch;
  }
  return out;
}

// --- rendu ---
let time = 0;
const carsA = new Float32Array(96), carsB = new Float32Array(96), ombreTri = [];      // OMBRES : vingt-quatre voitures
const lumP = { best: 0 };      // POLICE : la rampe la plus proche, pour la lumière portée      // OMBRES : douze voitures portent une ombre
const carRot = new Float32Array(9);
const drawList = [];
const parked = [];
const MAXCARBOX = 900;      // GRAPHISMES : le nombre de voitures détaillées vient de cfg.s.cars
const carBoxes = new Float32Array(MAXCARBOX * 16), carBoxesAll = new Float32Array(MAXCARBOX * 16);
let nCarBox = 0, nCarBoxAll = 0;
const tB = {};
const CAB_OFF = [-0.45, -0.15, -0.55, -0.20], CAB_LEN = [2.5, 2.2, 3.1, 2.4], CAB_H = [0.42, 0.46, 0.60, 0.54];
const SHAPES = [[0, 0, 0], [1, 0.02, 0], [2, 0.17, 0], [1, 0.10, 0]];
const CULL = Q.get('cull') === 'back' ? gl.BACK : gl.FRONT;
const P_EXPOSURE = num('exp', 0.36), GRADE0 = [1, 1, 0, 1];
let photoFocus = 10;      // GRAPHISMES : halo, rayons et flou viennent de cfg.s ; PHOTO : distance de mise au point

const VIEW = { vp, pos: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, sunDisk: 1 };
function setCommon(pr) {
  const p = world.p;
  pr.use();
  pr.set('uViewProj', VIEW.vp); pr.set('uCam', VIEW.pos); pr.set('uSunDir', world.sun); pr.set('uTime', time);
  pr.set('uSpeed', Math.abs(p.v)); pr.set('uSBase', Math.floor(p.s / 256) * 256);      // ROUTE pr.set('uOriginXZ', ((world.origin.x % 1024) + 1024) % 1024, ((world.origin.z % 1024) + 1024) % 1024);
  pr.set('uCars', carsA); pr.set('uCarsB', carsB); pr.set('uLdr', LDR ? 1 : 0); pr.set('uOmbreLoin', cfg.s.shadowDist || 110); pr.set('uNbOmbres', Math.max(4, Math.min(24, cfg.s.cars || 18)));      // OMBRES
  pr.set('uNoise', 0); pr.set('uPalmTex', 1);
  pr.set('uCamR', VIEW.r); pr.set('uCamU', VIEW.u); pr.set('uCamF', VIEW.f); pr.set('uTanFov', VIEW.tanX, VIEW.tanY);
  pr.set('uBuildTime', world.builtT); pr.set('uHero', p.s, p.d, p.yaw, p.brake); pr.set('uSunDisk', VIEW.sunDisk * ciel.disk);      // HEURE : la nuit, c'est la lune
  pr.set('uFeux', feux);       // CARREFOUR
  /* >>> CASSE hauteur de la voiture (ombre hors chaussée), trous des façades */ casse.communs(pr); /* <<< CASSE */
  // >>> MAILLAGE ombre de la vraie silhouette sur la route (unité 4), sauf quand la voiture part en tonneau
  pr.set('uHeroSh', 4); pr.set('uHeroShMat', heroMesh.shMat); pr.set('uHeroShOn', heroMesh.ready && heroMesh.shOk && cfg.s.shadows && !crash.playerDyn ? 1 : 0);
  // <<< MAILLAGE
}

// Le décor, dessiné pour l'image du jeu (principal) ou pour une face du cube d'environnement.
function drawWorld(principal) {
  const p = world.p;
  for (const [k, pr] of [['road', P.road], ['right', P.right], ['left', P.left]]) {
    setCommon(pr);
    gl.bindVertexArray(strips[k].va);
    gl.drawElements(gl.TRIANGLES, strips[k].n, gl.UNSIGNED_SHORT, 0);
  }
  setCommon(P.box);
  gl.bindVertexArray(inst.box.va);
  gl.drawElementsInstanced(gl.TRIANGLES, inst.box.n, gl.UNSIGNED_SHORT, 0, world.nBoxes);
  const cb = principal ? inst.carbox : inst.carboxAll, ncb = principal ? nCarBox : nCarBoxAll;
  if (ncb > 0) {
    gl.bindVertexArray(cb.va);
    gl.drawElementsInstanced(gl.TRIANGLES, cb.n, gl.UNSIGNED_SHORT, 0, ncb);
  }
  if (principal || ENV.palms) {
    setCommon(P.palm);
    gl.bindVertexArray(inst.palm.va);
    gl.drawElementsInstanced(gl.TRIANGLES, inst.palm.n, gl.UNSIGNED_SHORT, 0, world.nPalms);
  }
  if (principal) {
    // >>> PIETONS
    if (cfg.s.peds) pietons.draw(setCommon);      // GRAPHISMES
    // <<< PIETONS
    setCommon(P.people);
    P.people.set('uVolume', pietons.pret && cfg.s.peds ? PORTEE : 0);       // PIETONS : les silhouettes proches laissent la place aux personnages en volume
    gl.bindVertexArray(inst.people.va);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, world.nPeople);
    setCommon(P.bird);
    P.bird.set('uHeading', world.road.at(p.s, tA).th);
    gl.bindVertexArray(birdVao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, 12);
  }
  setCommon(P.ocean);
  gl.bindVertexArray(oceanVao);
  gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
  gl.depthFunc(gl.LEQUAL);
  setCommon(P.sky);
  gl.bindVertexArray(emptyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.depthFunc(gl.LESS);
}

// Cube d'environnement : la scène vue depuis la voiture, pour de vraies réflexions sur la carrosserie.
const ENV = { on: false, size: 256, palms: true, half: false, rb: null, tex: null, fbs: [], tick: 0, pos: [0, 1, 0],
  faces: [
    { f: [1, 0, 0], r: [0, 0, -1], u: [0, -1, 0] }, { f: [-1, 0, 0], r: [0, 0, 1], u: [0, -1, 0] },
    { f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1] }, { f: [0, -1, 0], r: [1, 0, 0], u: [0, 0, -1] },
    { f: [0, 0, 1], r: [1, 0, 0], u: [0, -1, 0] }, { f: [0, 0, -1], r: [-1, 0, 0], u: [0, -1, 0] }],
  proj: new Float32Array(16), view: new Float32Array(16), vp: new Float32Array(16) };
// >>> GRAPHISMES le niveau de reflets choisit la taille du cube, le rythme des faces et les palmiers ; on rebâtit le cube à chaque changement
function initEnv() {
  if (ENV.tex) gl.deleteTexture(ENV.tex);
  if (ENV.rb) gl.deleteRenderbuffer(ENV.rb);
  ENV.fbs.forEach(fb => gl.deleteFramebuffer(fb));
  ENV.tex = null; ENV.rb = null; ENV.fbs = []; ENV.tick = 0;
  const lv = REFL[cfg.s.refl];
  ENV.on = !!lv;
  if (!lv) return;
  ENV.size = num('envsize', lv.size); ENV.half = lv.half; ENV.palms = lv.palms;
// <<< GRAPHISMES
  const f = hdrFmt(), t = gl.createTexture(), n = ENV.size;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
  for (let i = 0; i < 6; i++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, f.internal, n, n, 0, f.format, f.type, null);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const rb = ENV.rb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, n, n);
  let ok = true;
  for (let i = 0; i < 6; i++) {
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, t, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    ENV.fbs.push(fb);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  ENV.tex = t;
  if (!ok) { ENV.on = false; return; }
  perspective(ENV.proj, Math.PI / 2, 1, 0.3, 26000);
}
function renderEnv(cx, cz) {
  if (!ENV.on) return;
  ENV.tick++;
  const faces = ENV.half ? (ENV.tick % 2 ? [0, 1, 4] : [5, 2, 3]) : [0, 1, 2, 3, 4, 5];      // GRAPHISMES : moitié des faces par image en reflets bas
  ENV.pos = [cx, 1.05, cz];
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
  gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
  for (const i of (ENV.tick < 3 ? [0, 1, 2, 3, 4, 5] : faces)) {
    const B = ENV.faces[i];
    viewFromBasis(ENV.view, B.r, B.u, B.f, ENV.pos);
    mul4(ENV.vp, ENV.proj, ENV.view);
    VIEW.vp = ENV.vp; VIEW.pos = ENV.pos; VIEW.r = B.r; VIEW.u = B.u; VIEW.f = B.f; VIEW.tanX = 1; VIEW.tanY = 1; VIEW.sunDisk = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, ENV.fbs[i]);
    gl.viewport(0, 0, ENV.size, ENV.size);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    drawWorld(false);
  }
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, ENV.tex);
  gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
}

const feux = new Float32Array(12);
function gatherCars() {
  const p = world.p, a = world.road.at(p.s, tA);
  // >>> CARREFOUR état des feux des trois carrefours proches, pour le rendu
  { const j0 = Math.max(1, Math.round(p.s / JCT)); for (let i = 0; i < 3; i++) { const j = j0 - 1 + i, f = j >= 1 ? world.feu(j) : null; feux[i * 4] = j >= 1 ? j * JCT : -1e6; feux[i * 4 + 1] = f ? f.bd : 2; feux[i * 4 + 2] = f ? f.tr : 0; } }
  // <<< CARREFOUR
  drawList.length = 0;
  drawList.push({ s: p.s, d: p.d, heading: a.th + p.yaw, yawRel: p.yaw, roll: p.roll, pitch: -p.pitch, wheel: p.wheel, brake: p.brake, steer: p.steer, v: Math.abs(p.v), hero: 1, paint: [0.004, 0.165, 0.155], paint2: [0.80, 0.74, 0.60], stripes: 1, th: a.th, shape: SHAPES[0] });
  // >>> CRASH
  crash.decorateHero(drawList[0], a);
  // <<< CRASH
  /* >>> CASSE hauteur, tangage et roulis sur le terrain */ casse.decorer(drawList[0]); /* <<< CASSE */
  // FANTÔME : la meilleure manche du jour, en voiture bleu pâle, sans collision
  { const gp = typeof fantome !== 'undefined' ? fantome.pos() : null;
    if (gp) { const bg = world.road.at(gp.s, tB); drawList.push({ s: gp.s, d: gp.d, heading: bg.th + gp.yaw, yawRel: gp.yaw, roll: 0, pitch: 0, wheel: gp.s / 0.335, brake: 0, steer: 0, v: 20, hero: 0, paint: [0.30, 0.62, 0.78], paint2: [0.30, 0.62, 0.78], stripes: 0, th: bg.th, shape: [0, 0, 0.37] }); } }
  const autres = [];
  // DÉTAIL : un tirage par voiture (tir), pour que deux berlines de la même couleur n'aient ni la même plaque ni la même sellerie
  const sv = world.sensVue || 1, vu = (s) => (s - p.s) * sv > -280 && (s - p.s) * sv < 1480;      // DERRIÈRE : dessinées jusqu'à 280 m derrière (75 avant)      // DEUX SENS
  for (const c of world.traffic) if (vu(c.s)) autres.push({ s: c.s, d: c.d, dir: c.dir, yaw: c.yaw || 0, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, police: c.police, occ: c.occ3d, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
  for (const c of world.parkedNear(parked)) autres.push({ s: c.s, d: c.d, dir: -1, wheel: 0, v: 0, paint: c.paint, shape: c.shape });      // garées : pas de tirage, pour qu'elles ne changent pas de plaque en devenant des épaves
  // >>> CARREFOUR voitures qui traversent
  for (const c of world.cross) {
    if (c.body) autres.push({ s: c.body.s, d: c.body.d, dir: 1, wheel: c.body.wheel, v: 0, paint: c.paint, shape: c.shape, body: c.body, occ: c.occ3d, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
    else if (vu(c.s)) autres.push({ s: c.s, d: c.d, dir: 1, yaw: c.yaw, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, occ: c.occ3d, tir: c._tir || (c._tir = (++tirSuite * 0.6180339) % 1 + 0.001) });
  }
  // <<< CARREFOUR
  // >>> CRASH épaves : leur orientation, et les voitures garées qui ont été déplacées
  crash.collect(autres);
  // <<< CRASH
  // le détail va aux voitures là où regarde la caméra (25 m devant, ou derrière quand on regarde en arrière) ; la police d'abord, toujours
  // en détail (rampe lumineuse comprise), même loin derrière : c'est elle qu'on cherche des yeux
  const vise = p.s + (regardArriere() ? -25 : 25) * sv, cleTri = (c) => Math.abs(c.s - vise) - (c.police && Math.abs(c.s - p.s) < 300 ? 1e4 : 0);
  autres.sort((x, y) => cleTri(x) - cleTri(y));
  nCarBox = 0; nCarBoxAll = 0;
  const ox = world.origin.x, oz = world.origin.z;
  for (let i = 0; i < autres.length; i++) {
    const c = autres[i], b = world.road.at(c.s, tA);
    const cx = Math.cos(b.th), sn = Math.sin(b.th), col = c.police ? PAINT_POLICE : CAR_PAINTS[c.paint];
    const boite = (arr, n, ds, y, sx, sy, sz, style, r, g, bl) => {
      const k = n * 16, s2 = c.s + ds, b2 = ds ? world.road.at(s2, tB) : b;
      arr[k] = b2.x + Math.cos(b2.th) * c.d - ox; arr[k + 1] = y; arr[k + 2] = b2.z - Math.sin(b2.th) * c.d - oz; arr[k + 3] = b.th + (c.yaw || 0);
      arr[k + 4] = sx; arr[k + 5] = sy; arr[k + 6] = sz; arr[k + 7] = style;
      arr[k + 8] = r; arr[k + 9] = g; arr[k + 10] = bl; arr[k + 11] = 0.5;
      arr[k + 12] = s2; arr[k + 13] = c.d; arr[k + 14] = 0; arr[k + 15] = 0;
    };
    if (i < cfg.s.cars) {
      drawList.push({ s: c.s, d: c.d, heading: b.th + (c.dir < 0 ? Math.PI : 0) + (c.yaw || 0), yawRel: c.yaw || 0, roll: 0, pitch: 0, wheel: c.wheel, brake: 0, steer: 0, v: c.v, hero: 0, paint: col, paint2: c.police ? PAINT_POLICE2 : col, stripes: c.police ? 0 : 0, police: c.police ? 1 : 0, th: b.th, shape: [SHAPES[c.shape][0], SHAPES[c.shape][1], c.tir || 0], occ: c.occ });
      // >>> CRASH
      crash.decorate(drawList[drawList.length - 1], c, b);
      // <<< CRASH
    } else if (nCarBox < MAXCARBOX - 3) {
      boite(carBoxes, nCarBox++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxes, nCarBox++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxes, nCarBox++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
    // POLICE : une rampe sur le toit (socle sombre, verre rouge à gauche, bleu à droite) qui clignote en double éclat ; allumé, le verre
    // brille assez pour le halo, éteint il reste un verre teinté. Les éclats éclairent aussi la route et les voitures (crash.lumPolice).
    if (c.police && !c.body && nCarBox < MAXCARBOX - 4) {
      const fx = heat.feux(), ds = CAB_OFF[c.shape] * c.dir, b2 = world.road.at(c.s + ds, tB), toit = 0.84 + CAB_H[c.shape];
      const rampe = (dd, y, lx, hy, lz, style, r, g, bl) => {
        const k = nCarBox++ * 16, d2 = c.d + dd;
        carBoxes[k] = b2.x + Math.cos(b2.th) * d2 - ox; carBoxes[k + 1] = y; carBoxes[k + 2] = b2.z - Math.sin(b2.th) * d2 - oz; carBoxes[k + 3] = b2.th + (c.yaw || 0);
        carBoxes[k + 4] = lx; carBoxes[k + 5] = hy; carBoxes[k + 6] = lz; carBoxes[k + 7] = style;
        carBoxes[k + 8] = r; carBoxes[k + 9] = g; carBoxes[k + 10] = bl; carBoxes[k + 11] = 0.5;
        carBoxes[k + 12] = c.s + ds; carBoxes[k + 13] = d2; carBoxes[k + 14] = 0; carBoxes[k + 15] = 0;
      };
      const g = c.dir > 0 ? -1 : 1;      // le côté gauche de la voiture, sur la route
      rampe(0, toit, 0.30, 0.06, 1.30, 6, 0.015, 0.015, 0.018);
      rampe(g * 0.34, toit + 0.06, 0.26, 0.10, 0.56, 5, 0.06 + 3.4 * fx[0], 0.004 + 0.12 * fx[0], 0.004 + 0.06 * fx[0]);
      rampe(-g * 0.34, toit + 0.06, 0.26, 0.10, 0.56, 5, 0.004 + 0.10 * fx[1], 0.012 + 0.45 * fx[1], 0.07 + 3.8 * fx[1]);
      // la lumière portée : la voiture de police la plus proche (deux lampes au plus)
      const dist = Math.hypot(c.s - p.s, c.d - p.d);
      if (dist < 90 && (!lumP.best || dist < lumP.best)) { lumP.best = dist; lumP.s = c.s + ds; lumP.d = c.d; lumP.y = toit + 0.3; lumP.g = g; lumP.fx = fx; }
    }
    if (Math.abs(c.s - p.s) < 420 && nCarBoxAll < MAXCARBOX - 3) {
      boite(carBoxesAll, nCarBoxAll++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxesAll, nCarBoxAll++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxesAll, nCarBoxAll++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
  }
  // POLICE : ses éclats rouge et bleu éclairent ce qui l'entoure (passe d'éclairage des incendies, voir crash.drawFx)
  { const L = crash.lumPolice || (crash.lumPolice = []); L.length = 0;
    if (lumP.best) for (let q = 0; q < 2; q++) if (lumP.fx[q] > 0) {
      const a2 = world.road.at(lumP.s, tB), dd = lumP.d + (q ? -lumP.g : lumP.g) * 0.4;
      L.push({ x: a2.x + Math.cos(a2.th) * dd, y: lumP.y, z: a2.z - Math.sin(a2.th) * dd, r: 9, cr: q ? 0.25 : 3.2, cg: q ? 0.55 : 0.18, cb: q ? 3.6 : 0.10 });
    }
    lumP.best = 0; }
  // OMBRES la voiture du joueur, puis les vingt-trois voitures les plus proches d'elle (plus « les plus proches d'un point 25 m devant » :
  // les voitures qu'on longe ou qu'on dépasse perdaient leur ombre)
  // (toutes les voitures, garées comprises, et plus seulement celles dessinées en détail : au loin aussi, elles portent une ombre)
  ombreTri.length = 0;
  const loin2 = (cfg.s.shadowDist || 110) ** 2;
  for (const c of autres) { const d2 = (c.s - p.s) ** 2 + (c.d - p.d) ** 2; if (d2 < loin2) ombreTri.push([d2, c]); }
  ombreTri.sort((x, y) => x[0] - y[0]);
  const nOmb = Math.max(4, Math.min(24, cfg.s.cars || 18));      // OMBRES : autant que de voitures détaillées (Medium 14, High 18, au plus 24)
  for (let i = 0; i < 24; i++) {
    const h = i === 0, c = h ? drawList[0] : (ombreTri[i - 1] ? ombreTri[i - 1][1] : null);
    const f = c ? (h ? c.shape : SHAPES[c.shape] || SHAPES[0]) : SHAPES[0];
    const cc = i < nOmb ? c : null;
    carsA[i * 4] = cc ? c.s : 1e9; carsA[i * 4 + 1] = cc ? c.d : 0; carsA[i * 4 + 2] = 2.30; carsA[i * 4 + 3] = 0.92;
    carsB[i * 4] = 1.24 + (f[1] || 0); carsB[i * 4 + 1] = c ? (h ? c.yawRel : c.yaw || 0) : 0; carsB[i * 4 + 2] = 0.20; carsB[i * 4 + 3] = f[0] || 0;      // OMBRES : hauteur et carrosserie
  }
}

function fsPass(pr, target, w, h) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
  gl.viewport(0, 0, w, h);
  pr.use();
  pr.set('uLdr', LDR ? 1 : 0);
  return pr;
}
const tex = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); };

function render() {
  const S = T.scene, p = world.p;
  const ox = world.origin.x, oz = world.origin.z;
  gatherCars();
  tex(0, noiseTex); tex(1, palmTex);
  put(inst.carbox.ib, carBoxes, nCarBox * 16);
  put(inst.carboxAll.ib, carBoxesAll, nCarBoxAll * 16);
  // >>> MAILLAGE la voiture vue du soleil, pour ses ombres propres
  if (heroMesh.ready && cfg.s.shadows) {
    const c = drawList[0];
    // en plein tonneau, la voiture a une vraie orientation 3D : c'est elle qui donne le sens du soleil dans son repère
    const rot = c.dynPos && c.body ? crash.pose(c.body, poseHero).rot : carMatrix(c.heading, c.roll, c.pitch, carRot);
    heroMesh.renderShadow(c, world.sun, rot, (pr) => crash.carUniforms(pr, c), crash.on && crash.pb ? crash.pb.dm : null);
  }
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  // <<< MAILLAGE
  const h0 = world.road.at(p.s, tA);
  renderEnv(h0.x + Math.cos(h0.th) * p.d - ox, h0.z - Math.sin(h0.th) * p.d - oz);

  // >>> PIETONS
  occupants.max = Math.max(6, Math.min(40, cfg.s.cars || 18));      // OCCUPANTS : autant que de voitures détaillées (Medium 14, High 18, Extreme 40)
  occupants.frame(time, cam.pos, cfg.s.peds && pietons.pret);      // OCCUPANTS : les gens dans les voitures, posés avant d'être dessinés
  if (cfg.s.peds) pietons.update(world, time, cam.pos);      // GRAPHISMES
  // <<< PIETONS
  VIEW.vp = vp; VIEW.pos = cam.pos; VIEW.r = cam.r; VIEW.u = cam.u; VIEW.f = cam.f; VIEW.tanX = cam.tanX; VIEW.tanY = cam.tanY; VIEW.sunDisk = 1;
  gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb);
  gl.viewport(0, 0, S.w, S.h);
  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // voitures, tracées au rayon
  gl.enable(gl.CULL_FACE); gl.cullFace(CULL);
  setCommon(P.car);
  gl.bindVertexArray(carVao);
  P.car.set('uEnv', 2); P.car.set('uEnvOn', ENV.on ? 1 : 0);
  P.car.set('uBoxC', 0, 0.78, 0); P.car.set('uBoxH', 1.09, 0.80, 2.50);
  heros = null;
  for (const c of drawList) {
    // >>> MAILLAGE
    if (c.hero && heroMesh.ready) { heros = c; continue; }
    // <<< MAILLAGE
    const b = world.road.at(c.s, tA);
    P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
    P.car.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
    /* >>> CASSE */ if (c.y) P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< CASSE */
    P.car.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
    P.car.set('uCarState', c.brake, c.steer, c.v, c.hero);
    P.car.set('uPaint', c.paint); P.car.set('uPaint2', c.paint2); P.car.set('uStripes', c.stripes); P.car.set('uShape', c.shape);
    P.car.set('uOcc3d', c.occ && cfg.s.peds && pietons.pret ? 1 : 0);
    P.car.set('uPolice', c.police || 0);      // POLICE : livrée noir et blanc, étoile dorée      // OCCUPANTS : les gens en volume remplacent ceux dessinés au rayon
    // >>> CRASH position des épaves et dégâts
    crash.carUniforms(P.car, c);
    // <<< CRASH
    gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
  }
  gl.disable(gl.CULL_FACE);
  // >>> MAILLAGE
  if (heros) drawHeroMesh(heros, 0);
  // <<< MAILLAGE

  drawWorld(true);
  /* >>> CASSE morceaux, palmiers couchés, éclats */ casse.dessinerOpaque(setCommon, P.palm); /* <<< CASSE */
  // ombres portées des passants
  gl.depthMask(false);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  setCommon(P.card);
  gl.bindVertexArray(inst.card.va);
  gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, world.nCards);
  // >>> MAILLAGE vitres de la voiture, par-dessus le décor
  if (heros) drawHeroMesh(heros, 1);
  // <<< MAILLAGE
  gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
  /* >>> CASSE ornières, gerbes de sable et d'eau, étincelles */ casse.dessinerFx(setCommon); /* <<< CASSE */
  // >>> CRASH étincelles, verre, débris, fumée, traces de pneus
  crash.draw(setCommon);
  // <<< CRASH

  // halo lumineux
  gl.bindVertexArray(emptyVao);
  let src = S;
  const POST = cfg.s.post !== false;      // GRAPHISMES : sans passes d'après-rendu (minimum), le halo n'est pas calculé
  if (POST) for (let i = 0; i < NB; i++) {
    const d = T.down[i];
    fsPass(P.down, d, d.w, d.h).set('uTex', 0).set('uTexel', 0.5 / src.w, 0.5 / src.h).set('uFirst', i === 0 ? 1 : 0);
    tex(0, src.tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    src = d;
  }
  let low = T.down[NB - 1];
  if (POST) for (let i = NB - 2; i >= 0; i--) {
    const u = T.up[i];
    fsPass(P.up, u, u.w, u.h).set('uTex', 0).set('uTex2', 1).set('uTexel', 1 / low.w, 1 / low.h).set('uSpread', 0.92);
    tex(0, low.tex); tex(1, T.down[i].tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    low = u;
  }
  // composition et étalonnage
  const a = world.road.at(p.s + 420 * (world.sensVue || 1), tA);
  const vpt = project(a.x + Math.cos(a.th) * p.d - ox, 1.0, a.z - Math.sin(a.th) * p.d - oz);
  const sun = project(cam.pos[0] + world.sun[0] * 1000, cam.pos[1] + world.sun[1] * 1000, cam.pos[2] + world.sun[2] * 1000);
  const aspect = canvas.width / canvas.height;
  const pr = fsPass(P.comp, T.ldr, T.ldr.w, T.ldr.h);
  pr.set('uScene', 0).set('uBloom', 1).set('uVP', vpt[2] > 0 ? vpt[0] : 0.5, vpt[2] > 0 ? vpt[1] : 0.6);
  pr.set('uBlur', cfg.blur * Math.min(0.125, 0.105 * Math.pow(Math.abs(p.v) / 52, 1.1))).set('uSunUv', sun[0], sun[1], sun[2] > 0 ? ciel.jour : 0);      // HEURE : pas de reflets d'objectif ni de rayons la nuit
  pr.set('uAspect', aspect).set('uExposure', P_EXPOSURE * ciel.expo).set('uBloomK', 0.09 * cfg.s.bloom).set('uTime', time).set('uRays', 0.045 * cfg.s.rays * ciel.jour);
  // >>> CRASH fondu de remise sur la route, flou réduit pendant le ralenti
  pr.set('uExposure', P_EXPOSURE * ciel.expo * crash.expo).set('uBlur', cfg.blur * Math.min(0.125, 0.105 * Math.pow(Math.abs(p.v) / 52, 1.1)) * crash.blurK);
  if (photo.on) pr.set('uBlur', photo.v.vitesse * 0.125);      // PHOTO : flou de vitesse au choix
  if (!POST && !photo.on) pr.set('uBloomK', 0).set('uRays', 0).set('uBlur', 0);
  // <<< CRASH
  // >>> PROFONDEUR de champ pendant les plans de crash : la mise au point suit le sujet de la caméra. Ouverture d'un objectif de cinéma
  // (capteur de 24 mm, f/1,8) : les plans serrés en longue focale ont peu de profondeur, les plans larges restent nets.
  { const cc = crash.cam, on = cc.on && cfg.s.dof && cfg.crashCam;
    const zf = on ? Math.max(1.5, Math.hypot(cc.ps - cc.fs, cc.pd - cc.fd, cc.py - cc.fy)) : 10;
    pr.set('uDepth', 2).set('uDof', zf, on && POST ? num('dof', 1) * 0.024 / (4 * 1.8 * cam.tanY * cam.tanY) : 0, 0.017);
    if (photo.on) pr.set('uDof', photoFocus, photo.v.flou * 0.05 / (4 * 1.8 * cam.tanY * cam.tanY), 0.022);      // PHOTO : mise au point sur la voiture
    tex(2, S.depthTex); }
  // <<< PROFONDEUR
  tex(0, S.tex); tex(1, low.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const fp = fsPass(P.final, null, canvas.width, canvas.height);
  fp.set('uTex', 0).set('uTexel', 1 / T.ldr.w, 1 / T.ldr.h).set('uTime', time).set('uAspect', aspect);
  fp.set('uPluie', photo.on ? 0 : ciel.meteo[3]);      // MÉTÉO : les traits de pluie (pas en mode photo : on veut l'image nette)
  fp.set('uOpt', cfg.s.aa ? 1 : 0, POST ? cfg.s.sharpen : 0, cfg.s.chroma && POST ? 1 : 0, photo.on ? photo.v.grain : POST ? cfg.s.grain : 0).set('uVig', photo.on ? photo.v.vig : cfg.s.vignette ? 1 : 0);      // GRAPHISMES
  const gr = photo.on ? photo.grade : GRADE0;
  fp.set('uGrade', gr[0], gr[1], gr[2], gr[3]).set('uBars', photo.on && photo.v.bandes ? Math.min(0.13, Math.max(0.06, 0.5 - 0.5 * (canvas.width / canvas.height) / 2.39)) : 0);      // PHOTO
  tex(0, T.ldr.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
}

// --- boucle ---
function tick(dt) {
  resize();
  heure.frame(dt); meteo.frame(dt); poserCiel();
  crash.mouille = ciel.meteo[2]; crash.pluie = ciel.meteo[3]; sound.meteo = ciel.meteo;      // MÉTÉO : l'eau et ses bruits      // HEURE : en mode dynamique, le soleil avance ; MÉTÉO : le temps change, les éclairs
  // >>> CRASH ralenti : le temps du jeu ralentit, pas l'horloge
  const dtReel = dt; dt = crash.scaleDt(dt);
  // <<< CRASH
  demoFrame(dtReel);      // DÉMO
  readInput(dt);
  let left = dt;
  while (left > 1e-5) { const h = Math.min(left, 1 / 120); world.step(h, input); /* >>> CRASH */ crash.step(h, input); /* <<< CRASH */ /* >>> CASSE */ casse.step(h, input, time); /* <<< CASSE */ left -= h; }
  time += dt;
  // >>> CRASH
  crash.frame(dtReel, dt, cam);
  // >>> POINTS
  score.frame(dtReel);
  // <<< POINTS
  // >>> DÉFIS, POLICE, PREMIER TOUR, FANTÔME (seulement en partie libre : pas pendant un défi chronométré, la démo ou le premier tour)
  if (typeof dares !== 'undefined') {
    const libre = !daily.actif && !party.on && !demo.on && !tuto.on && ((userActive && !CAP) || window.__libre === true);      // __libre : essais en mode capture
    dares.frame(dtReel, mode, libre);
    heat.frame(dt, mode === 'crash' && libre);
    if (!tuto.fait && !tuto.on && userActive && HUD && !DEMO_OK && !daily.actif && !party.on && !CAP) tuto.demarrer();
    tuto.frame(dt, world.p, input);
    fantome.frame(dt);
    if (daily.actif && !party.on && daily.compte <= 0 && !daily.ditDebut) { daily.ditDebut = true; sound.say('daily_debut', true); }
    // RECUL : Murphy le remarque de temps en temps
    if (world.p.recule && !reculVu && Math.random() < 0.6) sound.say('recul');
    reculVu = !!world.p.recule;
  }
  // <<< DÉFIS
  // <<< CRASH
  // >>> CASSE effets par image ; ce qui vient de casser quitte les tampons du décor
  casse.frame(dtReel, dt, cam, time);
  { const q = casse.aEnvoyer(); if (q & 1) put(inst.box.ib, world.boxes, world.nBoxes * 16); if (q & 2) put(inst.palm.ib, world.palms, world.nPalms * 8); if (q & 4) put(inst.card.ib, world.cards, world.nCards * 8); }
  // <<< CASSE
  const quoi = world.needsBuild(time);
  if (quoi === 'tout') { world.build(time); uploadWorld('tout'); } else if (quoi) { world.buildPeople(time); uploadWorld('passants'); }
  updateCamera(dt);
  sound.update(dt, world.p, input.gas, input.brake);
  // >>> SONS répliques liées aux crashs
  if (crash.stats.remises !== remisesVues) { remisesVues = crash.stats.remises; sound.say('remise', true); }
  // <<< SONS
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) hint.classList.remove('on'); }
  majCompteur(dtReel);      // BOÎTE
  majRemise();       // REMISE
  render();
}

// résolution dynamique : on descend si la cadence chute, on retente de monter de temps en temps
const perf = { acc: 0, n: 0, cool: 4, retry: 8, slow: 0 };
function adapt(ms) {
  if (fixedScale > 0 || CAP) return;
  perf.acc += ms; perf.n++;
  if (perf.acc < 1000) return;
  const avg = perf.acc / perf.n;
  perf.acc = 0; perf.n = 0;
  perf.cool -= 1;
  perf.best = Math.min((perf.best || 16.7) * 1.01, avg);
  let target = perf.best < 10.5 ? 8.34 : 16.67;          // écran 120 Hz ou 60 Hz
  if (cfg.s.fpsMax > 0) target = Math.max(target, 1000 / cfg.s.fpsMax);      // (limite choisie : 30 i/s n'est pas « lent », la résolution ne doit pas baisser pour ça)
  if (avg > target * 1.17) perf.slow++; else perf.slow = 0;
  if (perf.slow >= 2 && scaleIdx < SCALES.length - 1) { scaleIdx++; allocTargets(); perf.slow = 0; perf.cool = perf.retry; perf.retry = Math.min(60, perf.retry * 2); }
  else if (avg < target * 1.045 && perf.cool <= 0 && scaleIdx > 0) { scaleIdx--; allocTargets(); perf.cool = 6; }
}

const fpsBox = document.getElementById('fps');      // GRAPHISMES : affiché selon cfg.s.fps
let last = 0, fAcc = 0, fN = 0, tProchaine = 0;
function loop(now) {
  requestAnimationFrame(loop);
  pollPad();   // MANETTE : lue même cachée, pour le changement d'écran du stand
  if (document.hidden || boothHidden) { last = now; return; }
  // GRAPHISMES limite d'images par seconde : on saute des rafraîchissements de l'écran. L'heure de la prochaine image avance d'un pas fixe,
  // pour tenir la moyenne même quand l'écran ne tombe pas juste (60 i/s sur un écran 144 Hz : une image tous les 2 ou 3 rafraîchissements)
  const cap = cfg.s.fpsMax || 0;
  if (cap > 0 && !CAP) {
    const pas = 1000 / cap;
    if (now < tProchaine - 1) return;
    tProchaine = Math.max(tProchaine + pas, now - pas * 0.5);
  }
  const ms = last ? now - last : 16.7;
  last = now;
  const dtR = Math.min(0.05, ms / 1000);
  // >>> PAUSE menu, mode photo, visionneuse, compte à rebours et bilan du défi : le jeu se fige, l'image reste vivante
  if (daily.frame(dtR, !enPause(), Math.min(0.25, ms / 1000))) score.finDePartie();
  const P = enPause();
  lenteur.frame(ms, !P, !(crash.cam && crash.cam.on) && crash.ts > 0.9);      // LENT (pas pendant un plan de crash au ralenti)
  if (P !== pauseVue) { pauseVue = P; document.documentElement.classList.toggle('paused', P); keys.clear(); pointers.clear(); tactile.relacher(); }
  sound.pause(!P ? false : (replay.ouvert || daily.compte > 0) ? 'silence' : 'lobby');      // PAUSE : musique du menu, ou silence (visionneuse, compte à rebours)
  if (P) {
    resize();
    if (photo.on) photoCamera();
    render();
    if (photo.on && photo.demande) photo.prendre();
    replay.frame(dtR, true, false, null);
    return;
  }
  // <<< PAUSE
  adapt(ms);
  tick(dtR);
  replay.frame(dtR, false, crash.playerDyn || crash.ts < 0.97 || !!(score.serie && !score.serie.nm), hudReplay());      // REPLAY
  if (fpsBox && cfg.s.fps) { fAcc += ms; fN++; if (fAcc > 500) { fpsBox.textContent = `${(1000 * fN / fAcc).toFixed(0)} fps · ${T.scene.w}×${T.scene.h}${LDR ? ' · 8-bit' : ''}`; fAcc = 0; fN = 0; } }
}

document.addEventListener('visibilitychange', () => { if (document.hidden) sound.suspend(); else { sound.resume(); last = 0; } });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); });
canvas.addEventListener('webglcontextrestored', () => location.reload());

const texteAide = () => isTouch
  ? (cfg.s.touchSteer === 'buttons' ? 'Steering pad bottom left · GAS and BRAKE bottom right · HB to slide'
    : cfg.s.touchSteer !== 'swipe' && window.isSecureContext && !tilt.off ? 'Tilt your phone to steer · one finger to accelerate · two to brake · more options in Settings' : 'One finger to accelerate · swipe to steer · two fingers to brake · more options in Settings')
  : 'Arrows drive · ↓ brake · Space handbrake · B look back · P photo · F fullscreen · Esc menu & modes';
hint.textContent = texteAide();
cfg.onChange(() => { hint.textContent = texteAide(); });      // TACTILE : l'aide suit le mode de direction choisi
if (Q.get('hud') !== '0' && !CAP && !DEMO_OK) hint.classList.add('on');
if (fpsBox) fpsBox.style.display = cfg.s.fps ? 'block' : 'none';

// >>> RÉGLAGES chaque réglage s'applique tout de suite (graphismes, son, commandes, confort)
const HUD = Q.get('hud') !== '0' && !CAP;
let reflVu = cfg.s.refl;
function appliquer(s) {
  if (num('scale', 0) <= 0 && fixedScale !== s.scale) { fixedScale = s.scale; perf.acc = 0; perf.n = 0; perf.slow = 0; perf.cool = 4; allocTargets(); }
  if (s.refl !== reflVu) { reflVu = s.refl; initEnv(); if (ENV.on) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, ENV.tex); } }
  chargerPietons();
  if (fpsBox) fpsBox.style.display = s.fps ? 'block' : 'none';
  sound.niveaux({ vol: s.vol, music: s.music, sfx: s.sfx, voice: s.voice, engine: s.engine });
  sound.voixOn = s.voiceOn;
  sound.setRythme(s.murphy);      // MURPHY : son rythme
  sound.onPet = (k) => crash.petarade(k);      // ÉCHAPPEMENT : la flamme de la pétarade, avec son bruit
  sound.onPop = (k) => crash.petarade(k * 0.8, false);      // MOTEUR : les plus forts claquements du crépitement crachent une petite flamme
  sound.onDemarre = () => crash.allumage();      // MOTEUR : au démarrage, l'échappement tousse
  if (s.station !== sound.station) { if (sound.radioEl) sound.stationSuivante(s.station); else sound.station = s.station; }      // RADIO
  crash.sansRalenti = !s.slowmo;
  if (s.heure !== heure.nom || s.cycle !== heure.dyn) { heure.regler(s.heure, s.cycle); poserCiel(); }      // HEURE
  meteo.regler(s.meteo, s.meteoDyn); poserCiel();      // MÉTÉO
  crash.leger = s.preset === 'minimum' || s.preset === 'lowest' || s.post === false;      // LÉGER : pièces simples, moins de fumée
  const html = document.documentElement;
  html.style.setProperty('--sub', s.subSize);      // (--hud : dans resize, la taille dépend de l'écran)
  html.classList.toggle('contrast', s.contrast);
  if (!s.subs && subBox) subBox.classList.remove('on');
  resize();
}
cfg.onChange(appliquer);
// <<< RÉGLAGES

// >>> MODES Cruise (sans crash), Crash, Near Miss ; le bouton et la touche C du module de crash passent par ici
const NOMS = { cruise: 'Cruise', crash: 'Crash', nearmiss: 'Near Miss' };
let mode = crash.on ? 'crash' : 'cruise', dansSetMode = false, modeLibre = mode;
const setModeCrash = crash.setMode.bind(crash);
crash.setMode = (on) => {
  setModeCrash(on);
  if (dansSetMode) return;
  if (daily.actif) quitDaily();
  mode = on ? 'crash' : 'cruise'; modeLibre = mode; score.mode = 'crash'; score.remettre(); daily.majChip(NOMS[mode]);
};
function setMode(m, pourDefi) {
  if (!pourDefi && daily.actif) quitDaily();
  const avant = mode;
  mode = m; if (!pourDefi) modeLibre = m;
  score.mode = m === 'nearmiss' ? 'nearmiss' : 'crash';
  dansSetMode = true; crash.setMode(m !== 'cruise'); dansSetMode = false;
  if (avant !== m || pourDefi) { score.remettre(); const f = document.getElementById('fin'); if (f) f.classList.remove('on'); }
  daily.majChip(NOMS[m]);
}
// <<< MODES

// >>> DÉFI DU JOUR même graine, même départ, même circulation pour tout le monde ; chrono, compte à rebours, bilan
const daily = new Daily({ visible: HUD });
// une manche chronométrée sur une route tirée d'une graine : le défi du jour, ou une manche de la soirée entre amis (cfg)
function startRun(cfg, finir) {
  const j = daily.demarrer(cfg); daily.ditDebut = false;
  setMode(j.mode, true);
  crash.clearAll(); crash.ts = 1; crash.slowHold = 0; crash.fade = 0; crash.fadePhase = 0;
  world.trng = mulberry32(j.graine); world.xrng = mulberry32((j.graine ^ 0x9e3779b9) >>> 0);
  world.traffic.length = 0; world.cross.length = 0; world.tFeu = 0;
  const p = world.p;
  p.s = ORIGINE + j.depart.k * JCT + j.depart.ou; p.d = j.depart.voie; p.v = world.cruise; p.yaw = 0; p.derive2 = 0; p.rLacet = 0; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0; p.acc = 0;
  if (crash.pb) { crash.pb.s = p.s; crash.pb.d = p.d; crash.pb.vs = p.v; crash.pb.vd = 0; }
  cam.d = p.d; cam.heading = world.road.at(p.s, tA).th;
  score.remettre(); score.daily = true;
  score.onDaily = (pts, P) => finir(pts, P, j);
  userActive = true; if (demo.on) demoStop();
  if (hint) { hint.classList.remove('on'); hintTimer = 0; }
  tick(0);      // le monde se reconstruit au départ et la caméra s'y place avant le compte à rebours (le jeu est figé pendant)
  return j;
}
function startDaily() {
  if (party.on) party.fermer();
  const j = startRun(null, (pts, P) => {
    fantome.fin(pts);
    daily.montrerResultat(pts, P, { retry: startDaily, done: () => setMode(modeLibre), top: () => score.classement(true, daily.boardDuJour()) });
    // classement mondial du jour (sur le site en ligne seulement)
    if (pts > 0) score.envoyer(pts, j.mode === 'nearmiss' ? P.nm : P.autos, 'daily-' + j.cle).then((r) => daily.rangMonde(r));
  });
  fantome.debut(j);
}
function quitDaily() { daily.quitter(); score.daily = null; score.remettre(); daily.majChip(NOMS[mode]); fantome.actif = false; if (party.on) party.fermer(); }
// >>> FANTÔME la meilleure manche du jour sur cet appareil, rejouée à côté du joueur (positions toutes les 0,1 s)
const fantome = {
  actif: false, best: null, rec: [], t: 0, cle: '', devant: undefined, passe: false,
  debut(j) {
    this.cle = 'lowsun.ghost2.' + j.cle;      // ghost2 : positions depuis le nouveau départ (ORIGINE) this.rec = []; this.t = 0; this.actif = true; this.passe = false; this.devant = undefined;
    try { this.best = JSON.parse(localStorage.getItem(this.cle) || 'null'); } catch { this.best = null; }
  },
  frame(dt) {
    if (!this.actif || !daily.actif || daily.compte > 0) return;
    this.t += dt;
    const p = world.p, L = this.rec;
    if (!L.length || this.t - L[L.length - 1][0] >= 0.1) L.push([Math.round(this.t * 100) / 100, Math.round(p.s * 100) / 100, Math.round(p.d * 100) / 100, Math.round(p.yaw * 1000) / 1000]);
    const g = this.pos();
    if (g) { const devant = p.s > g.s + 2; if (this.devant === false && devant && !this.passe) { this.passe = true; sound.say('fantome', true); } this.devant = devant; }
  },
  pos() {
    const B = this.best; if (!this.actif || !B || !daily.actif || daily.compte > 0) return null;
    const R = B.r; if (!R || R.length < 2 || this.t > R[R.length - 1][0]) return null;
    let lo = 0, hi = R.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m][0] <= this.t) lo = m; else hi = m; }
    const a = R[lo], b = R[hi], k = Math.max(0, Math.min(1, (this.t - a[0]) / Math.max(1e-3, b[0] - a[0])));
    return { s: a[1] + (b[1] - a[1]) * k, d: a[2] + (b[2] - a[2]) * k, yaw: a[3] + (b[3] - a[3]) * k };
  },
  fin(pts) {
    this.actif = false;
    if (!(pts > 0) || (this.best && this.best.pts >= pts)) return;
    try {
      localStorage.setItem(this.cle, JSON.stringify({ pts: Math.round(pts), r: this.rec }));
      for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('lowsun.ghost') && k !== this.cle) localStorage.removeItem(k); }      // un seul fantôme gardé : celui du jour
    } catch { /* rien */ }
  },
};
// <<< FANTÔME
// <<< DÉFI DU JOUR

// >>> REPLAY ET PHOTO
const replay = new Replay({ canvas, sound, cfg, isTouch, visible: HUD });
const photo = new Photo({ canvas, visible: HUD });
photo.onShot = (blob, thumb) => replay.ajouterPhoto(blob, thumb).then(() => 'Saved to your gallery: Menu → Replays');
function hudReplay() {
  const S = score.serie; if (!S) return null;
  return { pts: S.pts, mult: score.mult, info: S.nm ? (S.n > 1 ? `${S.n} near misses` : '') : (S.autos.size > 1 ? `${S.autos.size} cars` : '') };
}
// caméra du mode photo : orbite autour de la voiture du joueur, là où elle est (même en plein tonneau)
const tP = {};
function photoCamera() {
  const c = drawList[0]; if (!c) return;
  const b = world.road.at(c.s, tP), y = c.y || 0;
  const cible = { x: b.x + Math.cos(b.th) * c.d - world.origin.x, y: y + 0.72, z: b.z - Math.sin(b.th) * c.d - world.origin.z, heading: c.heading, sol: c.dynPos ? 0 : y };
  const v = photo.camera(cible);
  photoFocus = v.focus;
  const f = v.f;
  let r = v3.norm([f[2], 0, -f[0]]), u = v3.cross(f, r);
  const cr = Math.cos(v.roll), sr = Math.sin(v.roll);
  const r2 = [r[0] * cr + u[0] * sr, r[1] * cr + u[1] * sr, r[2] * cr + u[2] * sr];
  u = [u[0] * cr - r[0] * sr, u[1] * cr - r[1] * sr, u[2] * cr - r[2] * sr]; r = r2;
  cam.pos = v.pos; cam.f = f; cam.r = r; cam.u = u;
  const aspect = canvas.width / canvas.height;
  let tanY = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
  if (aspect < 16 / 9) tanY = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
  tanY *= v.zoom;
  cam.tanY = tanY; cam.tanX = tanY * aspect;
  perspective(proj, 2 * Math.atan(tanY), aspect, 0.3, 26000);
  viewFromBasis(view, r, u, f, v.pos);
  mul4(vp, proj, view);
}
// vibration du téléphone et de la manette sur les chocs du joueur ; un gros choc ouvre un replay
function vibrer(sev) {
  if (!cfg.s.haptics) return;
  const k = Math.min(1, sev / 25);
  try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(Math.round(18 + 90 * k)); } catch (e) { /* rien */ }
  try { for (const g of navigator.getGamepads ? navigator.getGamepads() : []) if (g && g.vibrationActuator && g.vibrationActuator.playEffect) g.vibrationActuator.playEffect('dual-rumble', { duration: Math.round(110 + 220 * k), strongMagnitude: k, weakMagnitude: Math.min(1, k * 1.4) }).catch(() => {}); } catch (e) { /* rien */ }
}
{
  const f = crash.onImpact;
  crash.onImpact = (A, B, sev, proche) => {
    f(A, B, sev, proche);
    if (A !== crash.pb && B !== crash.pb) return;
    dares.choc(sev, true); heat.choc(A, B);      // DÉFIS, POLICE
    if (sev >= 3) vibrer(sev);
    if (sev >= 6 && mode !== 'cruise' && !demo.on) replay.marquer(NOMS[mode]);
  };
}
// <<< REPLAY ET PHOTO

// >>> DÉFIS, POLICE, PREMIER TOUR, SOIRÉE
const dares = new Dares({ score, crash, casse, sound, visible: HUD });
const heat = new Heat({ world, crash, score, sound, visible: HUD });
const tuto = new Tuto({ isTouch, visible: HUD });
const party = new Party({ visible: HUD });
score.onFrole = (pres, n, enFace, v) => { dares.frole(pres, n, enFace, v); if (n === 10 || n === 20) sound.say('combo', true); };
score.onPerdu = () => sound.say('combo_perdu', true);
score.onBank = (S) => { heat.serie(S); if (tuto.on) tuto.g.encaisse = true; };
// CASCADE : un vrai saut (plus d'une demi-seconde en l'air) rapporte des points selon sa durée et la vitesse
casse.onAtterrir = (tAir, vAir) => {
  if (!crash.on || demo.on || crash.playerDyn) return;
  const pts = Math.round(tAir * 2400 * Math.max(0.6, Math.min(2, Math.abs(vAir) / 28)) / 50) * 50;
  score.cascade(pts, `Big air · ${tAir.toFixed(1)} s`); dares.saut();
  if (tAir > 0.8) sound.say('cascade', true);
};
tuto.onEtape = (e, ligne) => { if (e.crash && mode !== 'crash') setMode('crash'); sound.dire(ligne, true); };
party.run = (cfg, fin) => startRun(cfg, (pts, P) => fin(pts, P));
party.finSoiree = () => { daily.quitter(); score.daily = null; setMode(modeLibre); };
// <<< DÉFIS

// >>> REMISE après un accident (ou coincé), un bouton remet la voiture sur la route tout de suite (fondu de 0,3 s),
// au lieu d'attendre qu'elle s'arrête : utile surtout pendant le défi du jour, où le chrono tourne. Entrée, toucher, ou B à la manette.
const remiseBtn = HUD ? document.createElement('button') : null;
if (remiseBtn) {
  remiseBtn.id = 'resetbtn'; remiseBtn.innerHTML = '<span>↺</span> Reset car <kbd>' + (isTouch ? 'tap' : 'Enter') + '</kbd>';
  remiseBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); resetVoiture(); });
  document.body.appendChild(remiseBtn);
}
let tCoince = 0, tAccident = 0;      // en temps réel (le ralenti du crash ne doit pas retarder le bouton)
function peutRemettre() { return crash.on && !crash.fadePhase && !demo.on && ((crash.playerDyn && tAccident > 0.4) || tCoince > 1.2); }
function resetVoiture() {
  if (!peutRemettre() || (typeof enPause === 'function' && enPause())) return;
  crash.slowHold = 0; crash.ts = 1; crash.fadePhase = 1;      // le module de crash fait le fondu et remet la voiture (dans le sens où l'on roulait)
}
function majRemise() {
  const p = world.p;
  tAccident = crash.playerDyn ? tAccident + 1 / 60 : 0;
  // coincé : presque à l'arrêt contre un mur, sur le flanc, ou enlisé, sans en sortir
  tCoince = crash.on && !crash.playerDyn && Math.abs(p.v) < 1.2 && (casse.coince > 0.3 || casse.enlise > 0.5 || (casse.tBloc < 0.3)) ? tCoince + 1 / 60 : Math.max(0, tCoince - 1 / 30);
  if (!remiseBtn) return;
  const on = peutRemettre();
  if (remiseBtn.classList.contains('on') !== on) { remiseBtn.classList.toggle('on', on); document.documentElement.classList.toggle('remise', on); }
}
// <<< REMISE

// >>> BOÎTE compteur en bas à droite : vitesse, rapport (R en marche arrière), régime
const compteur = HUD ? document.createElement('div') : null;
// un cadran : l'arc du compte-tours (zone rouge au bout, graduations tous les 1000 tr/min), la vitesse au centre, le rapport en bas
const ARC = 'M24.6 95.4 A50 50 0 1 1 95.4 95.4';
if (compteur) {
  compteur.id = 'speedo';
  let gr = '';
  // le cadran va de 0 à 7 000 tr/min : une graduation chiffrée tous les 1 000, une petite tous les 500, la zone rouge de 6 000 à 7 000
  for (let i = 0; i <= 14; i++) {
    const a = (135 + i * 270 / 14) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), grand = i % 2 === 0, r = i >= 12 ? ' class="r"' : '';
    gr += `<line x1="${(60 + c * (grand ? 41.5 : 43)).toFixed(1)}" y1="${(60 + s * (grand ? 41.5 : 43)).toFixed(1)}" x2="${(60 + c * 45).toFixed(1)}" y2="${(60 + s * 45).toFixed(1)}"${r}/>`;
    if (grand) gr += `<text x="${(60 + c * 37).toFixed(1)}" y="${(60 + s * 37).toFixed(1)}"${r}>${i / 2}</text>`;
  }
  compteur.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="sp-fond" cx="60" cy="60" r="57"/><path class="sp-piste" d="${ARC}" pathLength="100"/><path class="sp-zone" d="${ARC}" pathLength="100"/><path class="sp-tr" d="${ARC}" pathLength="100"/><g class="sp-gr">${gr}</g></svg>` +
    '<div class="sp-mil"><span class="sp-v">0</span><small>km/h</small></div><b class="sp-g">1</b>';
  document.body.appendChild(compteur);
}
const cpt = compteur ? { v: compteur.querySelector('.sp-v'), g: compteur.querySelector('.sp-g'), r: compteur.querySelector('.sp-tr'), vu: '', rpm: 900 } : null;
const RPM_MAX = 7000;
function majCompteur(dt = 1 / 60) {
  if (!compteur) return;
  const on = cfg.s.speedo && !demo.on && !crash.playerDyn;
  if (compteur.classList.contains('on') !== on) compteur.classList.toggle('on', on);
  if (!on) return;
  const p = world.p, kmh = String(Math.round(Math.abs(p.v) * 3.6)), g = p.gear === 0 ? 'R' : String(p.gear || 1);
  if (cpt.v.textContent !== kmh) cpt.v.textContent = kmh;
  if (cpt.g.textContent !== g) cpt.g.textContent = g;
  // le régime qu'on entend (même calcul que le son du moteur) : il monte à vide quand on accélère à l'arrêt, plonge au passage d'un rapport,
  // et suit la boîte sinon. L'aiguille est donc juste sur les chiffres du cadran (0 à 7 000), ralenti à 900 compris.
  const gas = input.gas || 0, cible = Math.min(RPM_MAX, Math.abs(p.v) < 0.8 ? 880 + gas * 2600 : (p.rpm || 900) + gas * 120);
  cpt.rpm += (cible - cpt.rpm) * (1 - Math.exp(-dt * (cible < cpt.rpm ? (p.shiftT > 0 ? 16 : 7) : 11)));
  const k = Math.max(0, Math.min(1, cpt.rpm / RPM_MAX));
  cpt.r.style.strokeDasharray = `${(k * 100).toFixed(1)} 100`; compteur.classList.toggle('rouge', cpt.rpm > 6000);
  compteur.classList.toggle('shift', p.shiftT > 0);
}
// <<< BOÎTE

// >>> MENU de pause : modes, défi du jour, galerie, réglages
const menu = new Menu({ cfg, visible: HUD, host: {
  mode: () => (daily.actif ? '' : mode),
  setMode: (m) => setMode(m),
  dailyInfo: () => daily.info(),
  startDaily, quitDaily: () => { quitDaily(); setMode(modeLibre); },
  shareDaily: () => daily.partager(),
  dailyTop: () => score.classement(true, daily.boardDuJour()),
  photo: () => photo.toggle(true),
  top: () => score.classement(true),
  party: () => party.ouvrir(),
  lecon: () => { if (daily.actif) quitDaily(); setMode('crash'); tuto.demarrer(); },
  galerie: (el) => replay.galerie(el),
  bloque: () => photo.on || replay.ouvert,
  escape: () => {
    if (replay.ouvert) { replay.fermer(); return true; }
    if (photo.on) { photo.toggle(false); return true; }
    if (party.ouvert && !party.on) { party.fermer(); return true; }
    return daily.resultat || daily.compte > 0 || party.ouvert;
  },
} });
const enPause = () => menu.open || photo.on || replay.ouvert || daily.compte > 0 || daily.resultat || party.ouvert;
menu.onOpen = (on) => { if (on && tuto.on) tuto.g.menu = true; };
let pauseVue = false;
if (daily.chip) daily.chip.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); menu.toggle(true, 'play'); });
daily.majChip(NOMS[mode]);
appliquer(cfg.s);
// <<< MENU
resize();
initEnv();
world.build(0);
uploadWorld();
cam.heading = world.road.at(world.p.s, tA).th;
window.game = { world, cam, gl, T, get time() { return time; }, input };
window.game.lent = lenteur; window.game.rendu = rendu; window.game.heure = heure; window.game.meteo = meteo; window.game.poserCiel = poserCiel; Object.defineProperty(window.game, 'ciel', { get: () => ciel });      // LENT (essais)
// >>> CRASH
window.game.crash = crash;
window.game.score = score;
window.game.sound = sound;
window.game.pietons = pietons;
// <<< CRASH
window.game.casse = casse;       // CASSE
window.game.cfg = cfg; window.game.env = ENV; window.game.menu = menu; window.game.daily = daily; window.game.replay = replay; window.game.photo = photo; window.game.setMode = (m) => setMode(m); window.game.dares = dares; window.game.heat = heat; window.game.tuto = tuto; window.game.party = party; window.game.fantome = fantome; window.game.startDaily = startDaily;       // RÉGLAGES, MODES
window.game.demo = demo; window.game.newRace = newRace;         // DÉMO
if (CAP) {
  window.__frame = (ms) => { tick(ms / 1000); };
  window.__shot = (q = 0.92) => canvas.toDataURL('image/jpeg', q);
  window.__ready = true;
} else requestAnimationFrame(loop);

// --- STAND : signale l'activité au shell du stand (pour qu'il ne change pas d'écran pendant qu'on joue) ---
if (FRAMED) {
  let lastAct = 0; const act = () => { const n = performance.now(); if (n - lastAct > 1000) { lastAct = n; window.parent.postMessage({ type: 'booth:activity' }, '*'); } };
  ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, act, { passive: true }));
  setInterval(() => { try { for (const g of navigator.getGamepads?.() || []) if (g && (g.buttons.some(b => b.pressed || b.value > 0.2) || g.axes.some(a => Math.abs(a) > 0.25))) { act(); break; } } catch (e) {} }, 250);
}
