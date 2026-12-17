// Low Sun: game loop, rendering, controls.
import { Program, makeTexture, makeTarget, freeTarget, perspective, viewFromBasis, mul4, invert4, v3 } from './glx.js';
import { createGPUGL } from './gpu.js';
import { STRIP_VS, ROAD_FS, RIGHT_FS, LEFT_FS, OCEAN_VS, OCEAN_FS, SKY_VS, SKY_FS } from './sh_world.js';
import { BOX_VS, BOX_FS, PALM_VS, PALM_FS, PEOPLE_VS, PEOPLE_FS, CARD_VS, CARD_FS, BIRD_VS, BIRD_FS } from './sh_objects.js';
import { CAR_VS, CAR_FS } from './sh_car.js';
import { FS_VS, DOWN_FS, UP_FS, COMPOSITE_FS, FINAL_FS, TAA_FS, SSR_FS, AO_FS, LENSDROP_VS, LENSDROP_FS, NIGHT_FS, NL_ADD_FS } from './sh_post.js';
import { NightLights } from './nlights.js';
import { LensRain } from './lens.js';
import { World, CAR_PAINTS, mulberry32, JCT, ORIGINE } from './world.js';
import { boxMesh, cubeMesh, palmMesh } from './meshes.js';
import { Sound } from './audio.js';
// >>> MESH
import { CarMesh } from './carmesh.js';
import { TouchPad } from './tactile.js';
import { startApp } from './appli.js';
// <<< MESH
// >>> POINTS
import { Score } from './score.js';
// <<< POINTS
// >>> PEDESTRIANS
import { Pedestrians3d, PORTEE } from './pietons3d.js';
// <<< PEDESTRIANS
// >>> CRASH mode crash
import { Crash } from './crash.js';
// <<< CRASH
// >>> SMASH drive anywhere, smash everything
import { Smash } from './casse.js';
// <<< SMASH
// >>> GRAPHICS graphics settings
import { Settings, REFL } from './settings.js';
import { Menu } from './menu.js';
import { Daily } from './daily.js';
import { Replay } from './replay.js';
import { Photo } from './photo.js';
import { Dares } from './dares.js';
import { Heat, PAINT_POLICE, PAINT_POLICE2 } from './heat.js';
import { Tutorial } from './tuto.js';
import { tr } from './i18n.js';      // LANGUAGE (it loads the chosen language's table before the game builds its screens)
import { Challenge, sendChallenge, readChallenge } from './challenge.js';
import { Unlocks } from './unlocks.js';
import { eventOfWeek } from './events.js';
import { Title } from './title.js';
import { onPortal, portalLoaded, portalPlaying, portalHappy, portalBreak, portalAdOn, portalParam, startPortal, portalMuteWatch } from './portal.js';
import { Party } from './party.js';
import { Occupants } from './occupants.js';
import { DJ, TUTO } from './murphy.js';
import { hudEffective, layoutHud } from './hudplace.js';
import { detectSoftware, SlowGuard } from './lent.js';
import { Clock, Weather } from './ciel.js';
import { carPaint, stripe } from './garage.js';
// <<< GRAPHICS

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) && !Number.isNaN(parseFloat(Q.get(k))) ? parseFloat(Q.get(k)) : d);
const CAP = Q.has('cap');
const canvas = document.getElementById('c');
const hint = document.getElementById('hint');
const errBox = document.getElementById('err');
const fail = (msg) => { errBox.textContent = msg; errBox.style.display = 'block'; console.error(msg); };

const GL_OPTS = { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: CAP };
// GRAPHICS BACKEND: WebGPU when the browser has it (shaders compile in seconds instead of tens of seconds on Windows),
// WebGL 2 otherwise. The renderer is the same: gpu.js answers the WebGL calls with WebGPU. ?gpu=webgl forces WebGL.
let gl = null;
if (Q.get('gpu') !== 'webgl' && !CAP) {
  try { gl = await createGPUGL(canvas, { ...GL_OPTS, forceWebGPU: Q.get('gpu') === 'webgpu' }); } catch (e) { console.warn('WebGPU unavailable, using WebGL:', e); gl = null; }
}
const BACKEND = gl ? 'webgpu' : 'webgl';
if (!gl) gl = canvas.getContext('webgl2', GL_OPTS);
if (!gl) { fail('WebGL2 is not available on this device.'); throw new Error('no webgl2'); }

let LDR = Q.has('ldr') || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
const hdrFmt = () => (LDR
  ? { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }
  : { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT });
if (!LDR) { const t = makeTarget(gl, 4, 4, hdrFmt(), true); if (!t.ok) LDR = true; freeTarget(gl, t); }
const ldrFmt = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };

// --- world and data textures ---
const world = new World();
world.p.s = ORIGINE + num('s0', 40);      // TWO WAYS: far from the start, to be able to drive both ways
world.p.d = num('d0', 1.95);
world.cruise = num('cruise', 21);
world.p.v = world.cruise;
const sound = new Sound();
// >>> TIME OF DAY the time of day sets the lighting of all shaders (global program settings) and the sun's direction
const timeOfDay = new Clock(), weather = new Weather();
let ciel = timeOfDay.L;      // the current lighting: the time of day, then the weather (WEATHER)
function applySky() {
  const L = ciel = weather.applySettings(timeOfDay.L);
  world.sun[0] = L.sunDir[0]; world.sun[1] = L.sunDir[1]; world.sun[2] = L.sunDir[2];
  Program.global('uSunE', L.sunE[0], L.sunE[1], L.sunE[2]);
  Program.global('uGlowDir', L.glowDir[0], L.glowDir[1], L.glowDir[2]);
  Program.global('uSkyZen', ...L.zen); Program.global('uSkyHor', ...L.hor); Program.global('uHazeC', ...L.haze);
  Program.global('uAmbSky', ...L.ambS); Program.global('uAmbGrd', ...L.ambG);
  Program.global('uSkyK', L.glow, L.nuag, L.night, L.etoiles);
  Program.global('uWeather', L.weather[0], L.weather[1], L.weather[2], L.weather[3]);      // WEATHER: clouds, haze, wet road, rain
}
weather.onLightning = (farAway) => sound.thunder(farAway);      // WEATHER: the lightning, then the thunder (far: seconds before it arrives)
applySky();
// <<< TIME OF DAY
// >>> CRASH
const crash = new Crash({ gl, world, sound, Q });
// >>> POINTS
const score = new Score({ crash, hud: Q.get('hud') !== '0' });
// <<< POINTS
// >>> SOUNDS the sound knows the traffic (whoosh of passing cars); the onboard AI comments, with subtitles
sound.world = world;
sound.voiceEnabled = Q.get('voix') !== '0';
let resetsSeen = 0, reculVu = false;
const subBox = document.getElementById('sub');
let subTimer = 0;
sound.onSub = (captionText, lengthSec) => {
  if (!subBox || Q.get('hud') === '0' || (typeof cfg !== 'undefined' && !cfg.s.subs)) return;
  subBox.innerHTML = '<b>Murphy</b>'; subBox.appendChild(document.createTextNode(captionText));
  subBox.classList.add('on'); clearTimeout(subTimer); subTimer = setTimeout(() => subBox.classList.remove('on'), lengthSec * 1000);
};
score.onEvent = (e) => {
  if (typeof tuto !== 'undefined' && tuto.on && tuto.g && (e === '' || e === 'choc_leger' || e === 'choc_fort')) tuto.g.choc = true;      // FIRST ROUND: "hit a car" (the flag was never raised)
  if (e) sound.say(e, e !== 'choc_leger');
};
// >>> POINTS end of game: start again from zero elsewhere on the map (the fade to black hides the jump); leaderboard with L or by touching the score
score.onFinish = () => {
  const k = 1 + Math.floor(Math.random() * 14), ou = [-640, -330, 130, 470][Math.floor(Math.random() * 4)];
  world.p.s = ORIGINE + k * JCT + ou; world.p.d = Math.random() < 0.5 ? 1.95 : 5.45;
  world.p.yaw = 0; world.p.drift2 = 0; world.p.rLacet = 0; world.viewDir = 1;      // TWO WAYS: a new game sets off towards the end of the boulevard
  if (crash.pb) { crash.pb.s = world.p.s; crash.pb.d = world.p.d; }
  cam.d = world.p.d; cam.heading = world.road.at(world.p.s, {}).th;
};
{
  const sb = document.getElementById('score'), tb = document.getElementById('top');
  if (sb) sb.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); score.leaderboard(); });
  if (tb) tb.addEventListener('pointerdown', (e) => { if (e.target.closest('ol, .n, .per')) { e.stopPropagation(); return; } e.preventDefault(); e.stopPropagation(); score.leaderboard(false); });
  addEventListener('keydown', (e) => { if ((e.key === 'l' || e.key === 'L') && !e.repeat) score.leaderboard(); });
}
// <<< POINTS
// car radio: title shown for a few seconds, button or R key to change track
sound.radioOn = Q.get('radio') !== '0';
const radioBox = document.getElementById('radio'), radioBtn = document.getElementById('radiobtn');
let radioTimer = 0;
sound.onRadio = (title, station, dj) => {
  if (!radioBox || Q.get('hud') === '0') return;
  radioBox.innerHTML = '<span></span><b></b>'; radioBox.firstChild.textContent = station; radioBox.children[1].textContent = title;
  // RADIO: when changing station, the host says a word
  if (dj && DJ[dj]) { const em = document.createElement('em'); em.textContent = '“' + DJ[dj][Math.floor(Math.random() * DJ[dj].length)] + '”'; radioBox.appendChild(em); }
  radioBox.classList.add('on'); clearTimeout(radioTimer); radioTimer = setTimeout(() => radioBox.classList.remove('on'), dj ? 7500 : 5000);
};
// RADIO: change station (T key, long press on the button, Audio menu); the choice is kept in the settings
function stationSuivante() { sound.start(); sound.stationSuivante(); if (typeof cfg !== 'undefined') cfg.set('station', sound.station); }
if (radioBtn) {
  if (!sound.radioOn || Q.get('hud') === '0') radioBtn.style.display = 'none';
  let tLong = 0, longPress = false;
  radioBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); longPress = false; clearTimeout(tLong); tLong = setTimeout(() => { longPress = true; stationSuivante(); }, 550); });
  radioBtn.addEventListener('pointerup', (e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(tLong); if (!longPress) { sound.start(); sound.radioSuivant(); } });
  radioBtn.addEventListener('pointerleave', () => clearTimeout(tLong));
  radioBtn.setAttribute('aria-label', 'Next radio track (hold for next station)');
}
// <<< SOUNDS
// <<< CRASH
{
  const nd = new Uint8Array(256 * 256 * 4), r = mulberry32(12345);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.floor(r() * 256);
  world.noiseAmt = nd;      // WEATHER: the physics read the puddles from the same noise as the road
  var noiseTex = makeTexture(gl, 256, 256, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, wrap: gl.REPEAT, data: nd, mips: true });
  var palmTex = makeTexture(gl, 1024, 2, { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.NEAREST, data: world.palmTable });
}
// LOADING: the shaders compile in the background from here to Program.settle (the page doesn't freeze meanwhile)
Program.begin();
if (Q.get('coldgl')) Program.salt = `\nconst float LS_COLD_${Date.now()} = 0.0;\n`;
// >>> SMASH
const smash = new Smash({ gl, world, crash, score, sound, palmTex });
// <<< SMASH

// --- programs ---
const P = {};
try {
  P.road = new Program(gl, STRIP_VS, ROAD_FS, 'road');
  P.right = new Program(gl, STRIP_VS, RIGHT_FS, 'beach');
  P.left = new Program(gl, STRIP_VS, LEFT_FS, 'city');
  P.ocean = new Program(gl, OCEAN_VS, OCEAN_FS, 'sea');
  P.sky = new Program(gl, SKY_VS, SKY_FS, 'sky');
  P.box = new Program(gl, BOX_VS, BOX_FS, 'boxes');
  P.palm = new Program(gl, PALM_VS, PALM_FS, 'palm trees');
  P.people = new Program(gl, PEOPLE_VS, PEOPLE_FS, 'pedestrians');
  P.card = new Program(gl, CARD_VS, CARD_FS, 'shadows');
  P.bird = new Program(gl, BIRD_VS, BIRD_FS, 'gulls');
  P.car = new Program(gl, CAR_VS, CAR_FS, 'car');
  P.down = new Program(gl, FS_VS, DOWN_FS, 'bloom-downsample');
  P.up = new Program(gl, FS_VS, UP_FS, 'bloom-upsample');
  P.comp = new Program(gl, FS_VS, COMPOSITE_FS, 'composite');
  P.final = new Program(gl, FS_VS, FINAL_FS, 'final');
  P.taa = new Program(gl, FS_VS, TAA_FS, 'taa');      // TAA
  P.ssr = new Program(gl, FS_VS, SSR_FS, 'ssr');      // SSR: reflections in the wet road
  P.ao = new Program(gl, FS_VS, AO_FS, 'ao');      // AO: contact shadows
  P.lens = new Program(gl, LENSDROP_VS, LENSDROP_FS, 'lensDrops');      // LENS: the raindrops on the lens
  P.night = new Program(gl, FS_VS, NIGHT_FS, 'nightLights');      // NIGHT LIGHTS: the cars' lights on everything
  P.nlAdd = new Program(gl, FS_VS, NL_ADD_FS, 'nightLightsAdd');      // NIGHT LIGHTS: added to the scene
  // the traffic cars' shader (ray-traced) can take 20 s or more to compile the first time on some Windows drivers: the game doesn't wait
  // for it, the cars appear when it is ready, and Play on the title waits for it (see graphicsReady)
  await Program.settle(gl, () => { const l = document.querySelector('#title .tt-lt'); if (l) l.textContent = 'Preparing the graphics…'; }, [P.car], (e) => fail(String(e.message || e)));
} catch (e) { fail(String(e.message || e)); throw e; }

// --- geometry ---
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
// LENS: one quad per drop
let lensBuf;
const lensVao = mkVao(() => { staticBuf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])); attr(0, 2, 2 * F, 0); lensBuf = dynBuf(64); attr(1, 4, 8 * F, 0, 1); attr(2, 4, 8 * F, 4 * F, 1); });

// We redeclare each buffer instead of overwriting it: the GPU doesn't have to wait for the current frame.
const put = (buf, arr, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, n === undefined ? arr : arr.subarray(0, Math.max(n, 8)), gl.DYNAMIC_DRAW); };
function uploadWorld(what = 'tout') {
  if (what === 'tout') {
    for (const k of ['road', 'right', 'left']) put(strips[k].vb, strips[k].arr);
    put(inst.box.ib, world.boxes, world.nBoxes * 16);
    put(inst.palm.ib, world.palms, world.nPalms * 8);
  }
  put(inst.people.ib, world.people, world.nPeople * 8);
  put(inst.card.ib, world.cards, world.nCards * 8);
}

// --- render targets and resolution ---
const SCALES = [1, 0.85, 0.72, 0.6, 0.5];
const isTouch = Q.get('touch') === '1' || (Q.get('touch') !== '0' && matchMedia('(pointer: coarse)').matches);      // ?touch=1 / 0: force the touch interface (tests)
if (isTouch) document.documentElement.classList.add('touch-ui');
// >>> GRAPHICS presets, local save, panel; Auto (0) keeps the dynamic resolution
const cfg = new Settings({ isTouch, Q });
startApp({ active: !Q.has('cap') });      // APP: installable, playable offline
// TOUCH button pad (the player's choice) and fullscreen
const tactile = new TouchPad({ cfg, isTouch, visible: Q.get('hud') !== '0' && !Q.has('cap'), gestureCb: () => gesture(),
  buzz: (ms) => { if (!cfg.s.haptics) return; try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ms); } catch (e) { /* nothing */ } } });
let fixedScale = cfg.s.scale;
// SLOW: without a graphics card (software rendering), we say so and drop to minimum; too slow, the graphics drop one notch (?soft=1: test)
const renderer = detectSoftware(gl, GL_OPTS);
const slowGuard = new SlowGuard({ cfg, logiciel: renderer.logiciel || Q.get('soft') === '1', nameStr: renderer.nameStr, active: !CAP && Q.get('hud') !== '0',
  resCanDrop: () => fixedScale <= 0 && scaleIdx < SCALES.length - 1 });
// <<< GRAPHICS
let scaleIdx = isTouch ? 2 : 1;
const T = { scene: null, ldr: null, down: [], up: [], hist: [] };
// TAA: the frame's sub-pixel shift (Halton 2, 3: 8 positions), the previous camera (to find a point again), the history's side
const LENS = { wind: 0, t: 0, sim: new LensRain(), on: false };      // LENS: rain on the camera's lens, drop by drop
const TAA = { n: 0, i: 0, reset: true, vpJ: new Float32Array(16), prevVp: new Float32Array(16), inv: new Float32Array(16), M: new Float32Array(16), tmp: new Float32Array(16), ox: 0, oz: 0, pos: [0, 0, 0], f: [0, 0, 1] };
const SSR_INV = new Float32Array(16);
const NL = new NightLights();      // NIGHT LIGHTS
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
let drawCount = 0;      // DETAIL: per-car random draw counter
const NB = 5;
function allocTargets() {
  freeTarget(gl, T.scene); freeTarget(gl, T.ldr); freeTarget(gl, T.lens); (T.hist || []).forEach(t => freeTarget(gl, t)); if (T.ssr) freeTarget(gl, T.ssr); if (T.sceneColor) gl.deleteFramebuffer(T.sceneColor.fb);
  T.down.forEach(t => freeTarget(gl, t)); T.up.forEach(t => freeTarget(gl, t));
  const sc = fixedScale > 0 ? fixedScale : SCALES[scaleIdx];
  const w = Math.max(64, Math.round(canvas.width * sc / 2) * 2), h = Math.max(64, Math.round(canvas.height * sc / 2) * 2);
  // TAA UPSCALING: below full resolution, the scene is still drawn small, but the TAA rebuilds the picture at the screen's size
  // from its shifted frames (sharper than stretching it); everything after (bloom, grading) runs at that size
  T.up2 = !!cfg.s.aa && Q.get('taa') !== '0' && Q.get('taau') !== '0' && sc < 0.99;      // (taau=0: without, to compare)
  // (at most 1.7 times the scene's size: on the weakest settings, the passes after it mustn't cost more than the scene saves)
  const up = T.up2 ? Math.min(1 / sc, 1.7) : 1;
  const ow = T.up2 ? Math.max(64, Math.min(Math.round(canvas.width / 2) * 2, Math.round(w * up / 2) * 2)) : w, oh = T.up2 ? Math.max(64, Math.min(Math.round(canvas.height / 2) * 2, Math.round(h * up / 2) * 2)) : h;
  T.scene = makeTarget(gl, w, h, hdrFmt(), 'tex');      // DEPTH: the depth is read by the depth of field blur
  T.ldr = makeTarget(gl, ow, oh, ldrFmt);
  T.lens = makeTarget(gl, ow, oh, ldrFmt);      // LENS: the drops, read by the compositing
  T.hist = [makeTarget(gl, ow, oh, hdrFmt()), makeTarget(gl, ow, oh, hdrFmt())]; TAA.reset = true;      // TAA: the result, and the previous one
  // AO: the scene's colour alone (its depth is read meanwhile)
  T.sceneColor = { fb: gl.createFramebuffer() }; gl.bindFramebuffer(gl.FRAMEBUFFER, T.sceneColor.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, T.scene.tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  T.ssr = LDR ? null : makeTarget(gl, w, h, hdrFmt());      // SSR: the scene with its reflections (8 bits: no room for the road's weight)
  T.down = []; T.up = [];
  let bw = ow, bh = oh;
  for (let i = 0; i < NB; i++) {
    bw = Math.max(4, bw >> 1); bh = Math.max(4, bh >> 1);
    T.down.push(makeTarget(gl, bw, bh, hdrFmt()));
    T.up.push(makeTarget(gl, bw, bh, hdrFmt()));
  }
}
let hudVu = -1;
setInterval(() => layoutHud(Math.max(hudVu, 0.5)), 200);      // HUD: passing texts move away from the controls
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, num('dpr', 2));
  let w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  const m = Math.max(w, h), cap = cfg.s.maxRes;      // GRAPHICS: 1080p, 1440p or 4K
  if (m > cap) { w = Math.round(w * cap / m); h = Math.round(h * cap / m); }
  w = Math.max(2, w); h = Math.max(2, h);
  const hv = hudEffective(cfg.s.hud);      // HUD: capped on a small screen
  if (hv !== hudVu) { hudVu = hv; document.documentElement.style.setProperty('--hud', hv); }
  if (canvas.width !== w || canvas.height !== h || !T.scene) { canvas.width = w; canvas.height = h; allocTargets(); }
}

// --- commandes ---
const input = { steer: 0, gas: 0, brake: 0, hand: 0 };
crash.inputRef = input;      // EXHAUST: the smoke follows the throttle
const keys = new Set();
const pointers = new Map();
const tilt = { on: false, raw: 0, asked: false, off: Q.get('tilt') === '0' };
let userActive = false, hintTimer = 0;
let title = null;      // TITLE: the title screen (title.js), while it is up the game's input waits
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
  if (cfg.s.touchSteer === 'buttons' || cfg.s.touchSteer === 'swipe') return;      // TOUCH: this player doesn't steer by tilting
  tilt.asked = true;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') addEventListener('deviceorientation', onOrient); }).catch(() => { tilt.asked = false; });
  } else addEventListener('deviceorientation', onOrient);
}
function gesture() {
  if (title && title.on) return;      // TITLE: the first tap belongs to the title screen
  demoInput();      // DEMO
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
  if (title && title.on) { if (e.key !== 'Escape' && e.key !== 'Tab') { if (!e.repeat) title.key(e.key); if (e.key === ' ' || e.key.startsWith('Arrow')) e.preventDefault(); } return; }      // TITLE: Enter or Space plays
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
  if (e.key === 'm' || e.key === 'M') sound.setMuted(!sound.muted);
  if (e.key === 'r' || e.key === 'R') sound.radioSuivant();
  if ((e.key === 't' || e.key === 'T') && !e.repeat) stationSuivante();      // RADIO
  if (e.key === 'Enter' && !e.repeat && typeof resetVoiture === 'function' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') resetVoiture();      // RESET
  // >>> MODES N : Near Miss ; P : mode photo
  if ((e.key === 'n' || e.key === 'N') && !e.repeat && typeof setMode === 'function') setMode(mode === 'nearmiss' ? 'cruise' : 'nearmiss');
  if ((e.key === 'p' || e.key === 'P') && !e.repeat && typeof photo !== 'undefined') photo.toggle(true);
  // <<< MODES
  gesture();
});
addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
// >>> MIRROR looking behind: B on the keyboard, LB on the gamepad, the eye button (held) on a touch screen; not during a crash shot
let mirrorKey = false;
const mirrorBtn = document.createElement('button');
mirrorBtn.id = 'lookbtn'; mirrorBtn.setAttribute('aria-label', 'Look behind (hold)');
mirrorBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/><path d="M5 20l-2.5-2.5L5 15"/></svg>';
mirrorBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); mirrorKey = true; mirrorBtn.setPointerCapture(e.pointerId); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) mirrorBtn.addEventListener(ev, () => { mirrorKey = false; });
if (isTouch && Q.get('hud') !== '0' && !Q.has('cap')) document.body.appendChild(mirrorBtn);      // on keyboard and gamepad, the key is enough
function lookBack() { return (keys.has('b') || mirrorKey || pad.lb) && !(crash.playerDyn && cfg.crashCam) && !crash.fadePhase; }
// <<< MIRROR
addEventListener('blur', () => { keys.clear(); pointers.clear(); tactile.releaseAll(); });

// >>> GAMEPAD Gamepad API (standard mapping) + fal booth (iframe of fal-booth-world)
const FRAMED = window.parent !== window;
// BOOTH: the fal booth shows the game in a frame, with its bar at the top right and the demo running between players.
// A game portal (Poki, CrazyGames, itch.io…) also shows it in a frame, but there it is a normal game: lesson, no demo.
// The booth is recognised by ?booth=1, by the page around it, or as soon as it sends one of its booth: messages.
let BOOTH = FRAMED && (Q.get('booth') === '1' || /booth/i.test(document.referrer || ''));
if (BOOTH) document.documentElement.classList.add('framed');
function boothDetected() {
  if (BOOTH || !FRAMED) return;
  BOOTH = true; document.documentElement.classList.add('framed');
  DEMO_OK = Q.get('demo') !== '0'; DEMO_AFTER = Infinity;
}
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
  if (title && title.on && (eA || eStart)) { title.key('Enter'); return; }      // TITLE: A or Start plays
  if (!pad.on) { pad.on = true; if (!pad.hintSet && hint) { pad.hintSet = true; hint.textContent = PAD_HINT; if (Q.get('hud') !== '0' && !CAP) hint.classList.add('on'); } }
  if (boothHidden) { pad.steer = pad.gas = pad.brake = pad.hand = 0; return; }
  if (sw || was) { pad.steer = pad.gas = pad.brake = pad.hand = 0; return; }     // screen change: no throttle or brake
  if (any) gesture();
  if (eStart) newRace();      // Start / Menu: new race, at any time
  if (eX) { sound.start(); sound.radioSuivant(); }
  if (eY) score.leaderboard();
  if (eB && typeof resetVoiture === 'function') resetVoiture();      // RESET: B puts the car back on the road after a crash
  let ax = g.axes[0] || 0;
  ax = Math.abs(ax) < 0.15 ? 0 : Math.sign(ax) * (Math.abs(ax) - 0.15) / 0.85;
  if (pr(14)) ax -= 1;
  if (pr(15)) ax += 1;
  pad.steer = Math.max(-1, Math.min(1, ax));
  pad.gas = rt > 0.05 ? rt : 0;
  pad.brake = lt > 0.05 ? lt : 0;
  pad.hand = pr(0) || pr(5) ? 1 : 0;      // HANDBRAKE: A or RB
  pad.lb = pr(4);      // MIRROR: LB held, we look behind
  void eA;
}
addEventListener('message', (e) => {
  const m = e.data;
  if (m && typeof m.type === 'string' && m.type.startsWith('booth:') && e.source === window.parent) boothDetected();
  if (!m || m.type !== 'booth:visible') return;
  boothHidden = !m.visible;
  if (boothHidden) { keys.clear(); pointers.clear(); tactile.releaseAll(); sound.suspend(); } else { sound.resume(); last = 0; demoVisible(); }
});
// <<< GAMEPAD

// >>> DEMO when nobody is playing: the car drives fast ~14 s, accelerates flat out ~6 s, then charges into traffic for a big crash, then it starts again.
// Never posts booth:activity (the booth shell may be running); never ranks a score. ?demo=1 forces it, ?demo=0 turns it off; on by default in the booth.
let DEMO_OK = Q.get('demo') === '1' || (Q.get('demo') !== '0' && BOOTH);
let DEMO_AFTER = BOOTH ? Infinity : 10;      // booth: the crash stays until the screen changes; site only: we loop after 10 s
const DEMO_DRIVE = 14, DEMO_RUSH = 20, DEMO_IDLE = 5;
const demo = { on: false, t: 0, phase: 'drive', hitT: 0, idle: 1e9, cleared: false };
const demoBox = document.createElement('div');
demoBox.id = 'demo'; demoBox.innerHTML = '<b>DEMO</b> · press any button to drive<small>© 2026 Berdal Productions</small>';
if (Q.get('hud') !== '0' && !CAP) document.body.appendChild(demoBox);
function demoStart() {
  if ((!DEMO_OK && !(title && title.on && !title.starting)) || demo.on) return;
  if (crash.playerDyn || crash.fadePhase || crash.bodies.length) crash.clearAll();
  if (!crash.on) crash.setMode(true);
  demo.on = true; demo.t = 0; demo.phase = 'drive'; demo.cleared = false; demo.force = false; bot.t = 1; bot.lane = world.p.d > 3.7 ? 5.45 : 1.95;
  score.demo = true; demoBox.classList.add('on');
}
function demoScoreReset() { score.resetCar(); }
function demoStop() {
  if (!demo.on) return;
  demo.on = false; demoBox.classList.remove('on');
  // clean restart: no more wrecks, car on the road, normal time, reasonable speed
  if (crash.playerDyn || crash.fadePhase || crash.bodies.length) crash.clearAll();
  crash.ts = 1; crash.slowHold = 0;
  world.p.v = Math.min(world.p.v, world.cruise);
  demoScoreReset(); score.demo = false;
  const f = document.getElementById('fin'); if (f) f.classList.remove('on');
  if (hint && Q.get('hud') !== '0' && !CAP) { hint.classList.add('on'); hintTimer = 3.5; }
}
// New race (Start/Menu button on the gamepad): car, score and traffic reset, elsewhere on the boulevard
function newRace() {
  crash.clearAll(); crash.ts = 1; crash.slowHold = 0; crash.fade = 0; crash.fadePhase = 0;
  demoScoreReset(); score.demo = demo.on;
  const f = document.getElementById('fin'); if (f) f.classList.remove('on');
  if (score.onFinish) score.onFinish(0, 0);
  const p = world.p; p.v = world.cruise; p.yaw = 0; p.drift2 = 0; p.rLacet = 0; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0;
  if (crash.pb) { crash.pb.vs = p.v; crash.pb.vd = 0; }
}
function demoInput() { if (title && title.on) return; demo.idle = 0; demoStop(); }      // (TITLE: the demo drives behind the title screen)
['pointerdown', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, () => demoInput(), { passive: true, capture: true }));
function demoVisible() { if (demo.idle > 2) { demoStop(); demo.idle = DEMO_IDLE; demoStart(); } }
function demoFrame(dt) {
  if (!DEMO_OK && !(title && title.on && !title.starting)) return;
  // a player watching their own crash touches nothing: we don't count that time
  if (!demo.on && !crash.playerDyn && !crash.fadePhase) demo.idle += dt;
  if (!demo.on) { if (demo.idle >= DEMO_IDLE) demoStart(); return; }
  demo.t += dt;
  if (demo.phase === 'drive' && demo.t >= DEMO_DRIVE) demo.phase = 'rush';
  if (demo.phase === 'rush' && demo.t >= DEMO_RUSH) demo.phase = 'attack';
  if (demo.phase !== 'crash' && crash.playerDyn) { demo.phase = 'crash'; demo.hitT = demo.t; }
  if (demo.phase === 'attack' && demo.t > DEMO_RUSH + 4) { demo.phase = 'crash'; demo.hitT = demo.t; demo.force = true; crash.fadePhase = 1; }      // nothing touched: we loop anyway
  if (demo.phase === 'crash') {
    // the crash stays on screen ~10 s: the crash module's automatic reset waits for the end of the demo
    if (demo.t - demo.hitT < DEMO_AFTER && crash.fadePhase === 1 && !demo.cleared && !demo.force) { crash.fadePhase = 0; crash.fade = 0; }
    if (demo.t - demo.hitT > DEMO_AFTER && !crash.fadePhase && !demo.cleared) crash.fadePhase = 1;
    // on black: remove the wrecks without breaking the fade, then set off again
    if (crash.fadePhase === 2 && !demo.cleared) { const f = crash.fade; crash.clearAll(); crash.fade = f; crash.fadePhase = 2; demo.cleared = true; demoScoreReset(); }
    if (demo.cleared && !crash.fadePhase) { demo.t = 0; demo.phase = 'drive'; demo.cleared = false; demo.force = false; bot.lane = world.p.d > 3.7 ? 5.45 : 1.95; bot.t = 1; }
  }
}
function demoDrive() {
  const p = world.p;
  if (demo.phase === 'crash') { input.steer = 0; input.gas = 0; input.brake = 0; return true; }
  if (demo.phase !== 'attack') return false;
  // flat out towards the nearest car ahead, preferably an oncoming one
  let T = null, best = 1e9;
  for (const c of world.traffic) { if (c.body) continue; const g = c.s - p.s; if (g < 8 || g > 170) continue; const k = c.dir < 0 ? g * 0.6 : g; if (k < best) { best = k; T = c; } }
  const to = T ? T.d : -1.95;
  input.steer = Math.max(-1, Math.min(1, (to - p.d) * 0.3 - p.yaw * 3.0));
  input.gas = 1; input.brake = 0;
  return true;
}
// <<< DEMO

const BOT = Q.has('bot');
const bot = { lane: 1.95, t: 1, speed: num('speed', 0) };
function readInput(dt) {
  const p = world.p;
  if (window.__tilt !== undefined) { tilt.on = true; tilt.raw = window.__tilt; userActive = true; }
  if (window.__input) { input.steer = window.__input.steer || 0; input.gas = window.__input.gas || 0; input.brake = window.__input.brake || 0; input.hand = window.__input.hand || 0; input.rev = window.__input.rev !== false; return; }
  input.rev = false; input.hand = 0;      // REVERSE: only a player engages reverse (never the autopilot or the demo)
  if (demo.on && demoDrive()) return;      // DEMO
  if (BOT || !userActive || demo.on) {
    bot.t -= dt;
    // the autopilot overtakes slower cars when the other lane is free
    const aheadOf = (lane) => { let g = 1e9; for (const c of world.traffic) if (c.dir > 0 && Math.abs(c.d - lane) < 1 && c.s > p.s - 7) g = Math.min(g, c.s - p.s); return g; };
    const another = bot.lane < 3 ? 5.45 : 1.95;
    if (bot.t < 0 && aheadOf(bot.lane) < 24 + p.v * 1.2 && aheadOf(another) > aheadOf(bot.lane) + 28) { bot.lane = another; bot.t = 2.5; }
    input.steer = Math.max(-1, Math.min(1, (bot.lane - p.d) * 0.22 - p.yaw * 3.2));
    const vb = demo.on ? 27 : bot.speed;
    input.gas = vb > 0 && p.v < vb ? 1 : 0;
    input.brake = 0;
    // DEMO: during the cruise, keep your distance (the crash is for the end)
    if (demo.on) {
      // the build-up: full throttle, slip into the clearest lane (even the oncoming one) to save the impact for the end
      const gapL = (lane) => { let g = 1e9; for (const c of world.traffic) if (!c.body && Math.abs(c.d - lane) < 1.4 && c.s > p.s - 4) g = Math.min(g, (c.s - p.s) * (c.dir > 0 ? 1 : 0.45)); return g; };
      let best = bot.lane; for (const l of [1.95, 5.45, -1.95]) if (gapL(l) > gapL(best) + 10) best = l;
      bot.lane = best;
      input.steer = Math.max(-1, Math.min(1, (bot.lane - p.d) * 0.26 - p.yaw * 3.2));
      // fast cruise (~180 km/h) weaving, then full throttle for the last seconds
      const gap = gapL(bot.lane);
      if (demo.phase === 'rush') { input.gas = 1; if (gap < 6 + p.v * 0.35) { input.gas = 0; input.brake = 0.8; } }      // emergency braking only
      else { input.gas = p.v < 47 ? 1 : 0; if (gap < 14 + p.v * 0.7) { input.gas = 0; input.brake = 0.7; } }
    }
    return;
  }
  let st = 0;
  if (keys.has('ArrowLeft') || keys.has('a') || keys.has('q')) st -= 1;
  if (keys.has('ArrowRight') || keys.has('d')) st += 1;
  const modeT = tactile.mode(tilt.on);      // TOUCH: buttons, tilt or swipe, the player's choice
  if (tactile.active) st += tactile.steer * cfg.s.steer;
  else if (tilt.on && modeT === 'tilt') {
    let t = tilt.raw / (0.36 / cfg.s.tilt);      // SETTINGS: tilt sensitivity
    t = Math.sign(t) * Math.max(0, Math.abs(t) - 0.06) / 0.94;
    st += Math.max(-1, Math.min(1, t));
  } else if (pointers.size) {
    const first = pointers.values().next().value;
    st += Math.max(-1, Math.min(1, (first.x - first.x0) / Math.max(60, canvas.clientWidth * 0.13)));
  }
  input.steer = Math.max(-1, Math.min(1, st));
  const kb = keys.has('ArrowDown') || keys.has('s');
  const kg = keys.has('ArrowUp') || keys.has('w') || keys.has('z');
  const fingers = tactile.active ? 0 : pointers.size;      // TOUCH: with the buttons, the screen no longer steers
  input.brake = (kb || fingers >= 2 || tactile.brake) ? 1 : 0;
  // HANDBRAKE: Space; on touch, two fingers down while steering hard and moving (the old gesture, which already did the handbrake turn)
  input.hand = (keys.has(' ') || tactile.hand) ? 1 : 0;
  if (fingers >= 2 && Math.abs(input.steer) > 0.5 && p.v > 5) { input.hand = 1; input.brake = 0; }
  input.gas = (!input.brake && (kg || fingers === 1 || tactile.gas)) ? 1 : 0;
  // >>> GAMEPAD
  if (pad.on) {
    input.steer = Math.max(-1, Math.min(1, input.steer + pad.steer));
    input.brake = Math.max(input.brake, pad.brake);
    input.hand = Math.max(input.hand, pad.hand);
    input.gas = input.brake ? 0 : Math.max(input.gas, pad.gas);
  }
  // <<< GAMEPAD
  input.steer = Math.max(-1.5, Math.min(1.5, input.steer * cfg.s.steer));      // SETTINGS: steering sensitivity
  input.rev = true;
}

// --- camera ---
const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
const cam = { heading: 0, d: world.p.d, pos: [0, 2.3, -7], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, shake: 0 };
const tA = {};
const ORBIT = Q.has('orbit') ? num('orbit', 0) * Math.PI / 180 : null;
function updateCamera(dt) {
  const p = world.p, a = world.road.at(p.s, tA);
  const ox = world.origin.x, oz = world.origin.z;
  // TWO WAYS: the camera looks in the driving direction (towards the end of the boulevard, or towards the start after a U-turn)
  const baseCam = Math.abs(p.yaw) > Math.PI / 2 ? (p.yaw > 0 ? Math.PI : -Math.PI) : 0, relCam = p.yaw - baseCam;
  const gapAmt = a.th + baseCam + relCam * 0.30 - cam.heading;
  cam.heading += Math.atan2(Math.sin(gapAmt), Math.cos(gapAmt)) * (1 - Math.exp(-dt * 3.5));
  /* >>> SMASH off the road, the camera turns with the car */ cam.heading += smash.capCamera(relCam) * (1 - Math.exp(-dt * 3.5)); /* <<< SMASH */
  cam.d += (p.d - cam.d) * (1 - Math.exp(-dt * 6.5));
  const k = Math.abs(p.v) / 72;
  cam.kick = (cam.kick || 0) + (Math.max(0, p.acc) / 17 - (cam.kick || 0)) * (1 - Math.exp(-dt * 3));
  const back = num('camb', 6.35) + k * 1.1 + cam.kick * 0.55, height = num('camh', 2.32), pitch = num('camp', 0.136);
  const fx = Math.sin(cam.heading), fz = Math.cos(cam.heading);
  const bx = a.x + Math.cos(a.th) * cam.d - ox, bz = a.z - Math.sin(a.th) * cam.d - oz;
  let pos = [bx - fx * back, height, bz - fz * back];
  let f = [fx * Math.cos(pitch), -Math.sin(pitch), fz * Math.cos(pitch)];
  if (ORBIT !== null) {
    const h = a.th + p.yaw + ORBIT + num('orbv', 0) * Math.PI / 180 * time, R = num('orbr', 6.5), H = num('orbh', 1.6);   // orbv: the car's orbit, in degrees per second
    const od = p.d + num('orbd', 0);      // orbd: shifts the orbit's centre sideways (to look at the pavement or the beach)
    const cx = a.x + Math.cos(a.th) * od - ox, cz = a.z - Math.sin(a.th) * od - oz;
    pos = [cx - Math.sin(h) * R, H, cz - Math.cos(h) * R];
    f = v3.norm([cx - pos[0], 0.7 - H, cz - pos[2]]);
  }
  // >>> MIRROR hold B (gamepad: LB, screen: the eye button): the camera moves in front of the car and looks behind
  if (lookBack() && ORBIT === null && !photo.on) {
    pos = [bx + fx * 5.0, height * 0.86, bz + fz * 5.0];
    f = [-fx * Math.cos(pitch * 0.7), -Math.sin(pitch * 0.7), -fz * Math.cos(pitch * 0.7)];
  }
  // <<< MIRROR
  /* >>> SMASH the camera follows the ground height (pavement, beach) */ pos[1] += smash.camY; /* <<< SMASH */
  // >>> CRASH crash camera during slow motion
  { const cc = cfg.crashCam ? crash.camera(pos, f) : null; if (cc) { pos = cc.pos; f = cc.f; } }      // SETTINGS: crash camera
  // <<< CRASH
  // slight shake with speed
  const sh = (0.010 * k * k + cam.shake) * cfg.shake;      // SETTINGS: shakes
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

// >>> MESH the player's car as a real mesh; until it is loaded (or with ?mesh=0), the ray-traced car stays
const heroMesh = new CarMesh(gl);
const heroLoad = Q.get('mesh') === '0' ? Promise.resolve() : heroMesh.load(Q.get('glb') || 'car/coupe.glb');      // (TITLE: the menu waits for the car)
if (Q.get('mesh') !== '0') heroLoad.then(() => { window.__mesh = heroMesh.tris; }).catch(e => console.warn(String(e)));
// >>> PEDESTRIANS 3D pedestrians near the camera; without their files (or with ?pietons=0), the flat silhouettes stay everywhere
const pietons = new Pedestrians3d(gl);
const occupants = new Occupants({ world, crash });      // OCCUPANTS
let pedestriansLoaded = false, pedestriansDue = false;      // GRAPHICS: loaded only when wanted; LOADING: not before the game has started
const loadPedestrians = () => { if (pedestriansLoaded || !pedestriansDue || !cfg.s.peds) return; pedestriansLoaded = true; pietons.load().catch(e => console.warn(String(e))); };
// LOADING: the 3D pedestrians are not needed to start driving (the flat silhouettes stand in): they come once the car and the first
// frames are in, when the browser has a quiet moment, so the start of the game gets the whole connection
setTimeout(() => { pedestriansDue = true; window.requestIdleCallback ? requestIdleCallback(loadPedestrians, { timeout: 3000 }) : loadPedestrians(); }, 2000);
// <<< PEDESTRIANS
const MESH_CULL = { front: gl.FRONT, back: gl.BACK }[Q.get('mcull')] || 0;
let heroCar = null;
const heroPose = { pos: [0, 0, 0], rot: new Float32Array(9) };
const piecesTmp = [];
function drawHeroMesh(c, pass) {
  const pr = heroMesh.prog, b = world.road.at(c.s, tA), ox = world.origin.x, oz = world.origin.z;
  setCommon(pr);
  pr.set('uEnv', 2); pr.set('uEnvOn', ENV.on ? 1 : 0);
  pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
  pr.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
  /* >>> SMASH the car follows the ground */ if (c.y) pr.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< SMASH */
  pr.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
  pr.set('uCarState', c.brake, c.steer, c.v, 1);
  pr.set('uPaint', c.paint); pr.set('uPaint2', c.paint2); pr.set('uNoStripes', c.stripes ? 0 : 1);      // GARAGE
  pr.set('uShadowOn', heroMesh.shOk && cfg.s.shadows ? 1 : 0); pr.set('uShadowMat', heroMesh.shMat); pr.set('uShadow', 4);
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  crash.carUniforms(pr, c);
  if (MESH_CULL) { gl.enable(gl.CULL_FACE); gl.cullFace(MESH_CULL); } else gl.disable(gl.CULL_FACE);
  const dm = crash.on && crash.pb ? crash.pb.dm : null;
  if (pass === 0) {
    heroMesh.drawOpaque(c, dm);
    // the parts torn off the player's car: the real mesh parts, at the pose given by the crash module
    crash.playerPiecesElsewhere = true;
    if (crash.on && crash.pieces) for (const e of crash.pieces(piecesTmp)) if (e.joueur) { pr.set('uCarRoad', e.s, e.d, c.th, 0); heroMesh.drawPiece(e); }
  } else { gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE); heroMesh.drawGlass(dm); }
  gl.disable(gl.CULL_FACE);
}
// <<< MESH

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

// --- rendering ---
let time = 0;
const carsA = new Float32Array(96), carsB = new Float32Array(96), shadowTri = [];      // SHADOWS: twenty-four cars
const lumP = { best: 0 };      // POLICE: the nearest light bar, for cast light      // SHADOWS: twelve cars cast a shadow
const carRot = new Float32Array(9);
const drawList = [];
const parked = [];
const MAXCARBOX = 900;      // GRAPHICS: the number of detailed cars comes from cfg.s.cars
const carBoxes = new Float32Array(MAXCARBOX * 16), carBoxesAll = new Float32Array(MAXCARBOX * 16);
let nCarBox = 0, nCarBoxAll = 0;
const tB = {};
const CAB_OFF = [-0.45, -0.15, -0.55, -0.20], CAB_LEN = [2.5, 2.2, 3.1, 2.4], CAB_H = [0.42, 0.46, 0.60, 0.54];
const SHAPES = [[0, 0, 0], [1, 0.02, 0], [2, 0.17, 0], [1, 0.10, 0]];
// UNLOCKS: the body the player drives (unlocks.js); only the fastback has the detailed 3D model, the others are drawn like the traffic
const unlocks = new Unlocks();
const bodyNow = () => unlocks.body(cfg.s.carBody);
const heroUsesMesh = () => heroMesh.ready && bodyNow().shape === 0;
const CULL = Q.get('cull') === 'back' ? gl.BACK : gl.FRONT;
const P_EXPOSURE = num('exp', 0.36), GRADE0 = [1, 1, 0, 1];
let photoFocus = 10;      // GRAPHICS: bloom, rays and blur come from cfg.s; PHOTO: focus distance

const VIEW = { vp, pos: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1], tanX: 1, tanY: 1, sunDisk: 1 };
function setCommon(pr) {
  const p = world.p;
  pr.use();
  pr.set('uViewProj', VIEW.vp); pr.set('uCam', VIEW.pos); pr.set('uSunDir', world.sun); pr.set('uTime', time);
  pr.set('uSpeed', Math.abs(p.v)); pr.set('uSBase', Math.floor(p.s / 256) * 256);      // ROAD pr.set('uOriginXZ', ((world.origin.x % 1024) + 1024) % 1024, ((world.origin.z % 1024) + 1024) % 1024);
  pr.set('uCars', carsA); pr.set('uCarsB', carsB); pr.set('uLdr', LDR ? 1 : 0); pr.set('uShadowFar', cfg.s.shadowDist || 110); pr.set('uShadowCount', Math.max(4, Math.min(24, cfg.s.cars || 18)));      // OMBRES
  pr.set('uNoise', 0); pr.set('uPalmTex', 1);
  pr.set('uCamR', VIEW.r); pr.set('uCamU', VIEW.u); pr.set('uCamF', VIEW.f); pr.set('uTanFov', VIEW.tanX, VIEW.tanY);
  pr.set('uBuildTime', world.builtT); pr.set('uHero', p.s, p.d, p.yaw, p.brake); pr.set('uSunDisk', VIEW.sunDisk * ciel.disk);      // TIME OF DAY: at night, it's the moon
  pr.set('uTrafficLights', trafficLights);       // JUNCTION
  /* >>> SMASH car height (shadow off the road), facade holes */ smash.shared(pr); /* <<< SMASH */
  // >>> MESH shadow of the real silhouette on the road (unit 4), except when the car is rolling
  pr.set('uHeroSh', 4); pr.set('uHeroShMat', heroMesh.shMat); pr.set('uHeroShOn', heroUsesMesh() && heroMesh.shOk && cfg.s.shadows && !crash.playerDyn ? 1 : 0);
  // <<< MESH
}

// The scenery, drawn for the game image (main) or for a face of the environment cube.
function drawWorld(mainOne) {
  const p = world.p;
  for (const [k, pr] of [['road', P.road], ['right', P.right], ['left', P.left]]) {
    setCommon(pr);
    gl.bindVertexArray(strips[k].va);
    gl.drawElements(gl.TRIANGLES, strips[k].n, gl.UNSIGNED_SHORT, 0);
  }
  setCommon(P.box);
  gl.bindVertexArray(inst.box.va);
  gl.drawElementsInstanced(gl.TRIANGLES, inst.box.n, gl.UNSIGNED_SHORT, 0, world.nBoxes);
  const cb = mainOne ? inst.carbox : inst.carboxAll, ncb = mainOne ? nCarBox : nCarBoxAll;
  if (ncb > 0) {
    gl.bindVertexArray(cb.va);
    gl.drawElementsInstanced(gl.TRIANGLES, cb.n, gl.UNSIGNED_SHORT, 0, ncb);
  }
  if (mainOne || ENV.palms) {
    setCommon(P.palm);
    gl.bindVertexArray(inst.palm.va);
    gl.drawElementsInstanced(gl.TRIANGLES, inst.palm.n, gl.UNSIGNED_SHORT, 0, world.nPalms);
  }
  if (mainOne) {
    // >>> PEDESTRIANS
    if (cfg.s.peds) pietons.draw(setCommon);      // GRAPHICS
    // <<< PEDESTRIANS
    setCommon(P.people);
    P.people.set('uVolume', pietons.pret && cfg.s.peds ? PORTEE : 0);       // PEDESTRIANS: the nearby silhouettes make way for the 3D characters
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

// Environment cube: the scene seen from the car, for real reflections on the body.
const ENV = { on: false, size: 256, palms: true, half: false, rb: null, tex: null, fbs: [], tick: 0, pos: [0, 1, 0],
  faces: [
    { f: [1, 0, 0], r: [0, 0, -1], u: [0, -1, 0] }, { f: [-1, 0, 0], r: [0, 0, 1], u: [0, -1, 0] },
    { f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1] }, { f: [0, -1, 0], r: [1, 0, 0], u: [0, 0, -1] },
    { f: [0, 0, 1], r: [1, 0, 0], u: [0, -1, 0] }, { f: [0, 0, -1], r: [-1, 0, 0], u: [0, -1, 0] }],
  proj: new Float32Array(16), view: new Float32Array(16), vp: new Float32Array(16) };
// >>> GRAPHICS the reflection level picks the cube size, the face update rate and the palm trees; the cube is rebuilt on every change
function initEnv() {
  if (ENV.tex) gl.deleteTexture(ENV.tex);
  if (ENV.rb) gl.deleteRenderbuffer(ENV.rb);
  ENV.fbs.forEach(fb => gl.deleteFramebuffer(fb));
  ENV.tex = null; ENV.rb = null; ENV.fbs = []; ENV.tick = 0;
  const lv = REFL[cfg.s.refl];
  ENV.on = !!lv;
  if (!lv) return;
  ENV.size = num('envsize', lv.size); ENV.half = lv.half; ENV.palms = lv.palms;
// <<< GRAPHICS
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
  const faces = ENV.half ? (ENV.tick % 2 ? [0, 1, 4] : [5, 2, 3]) : [0, 1, 2, 3, 4, 5];      // GRAPHICS: half the faces per frame at low reflections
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

const trafficLights = new Float32Array(12);
function gatherCars() {
  const p = world.p, a = world.road.at(p.s, tA);
  // >>> JUNCTION state of the lights of the three nearest junctions, for rendering
  { const j0 = Math.max(1, Math.round(p.s / JCT)); for (let i = 0; i < 3; i++) { const j = j0 - 1 + i, f = j >= 1 ? world.feu(j) : null; trafficLights[i * 4] = j >= 1 ? j * JCT : -1e6; trafficLights[i * 4 + 1] = f ? f.bd : 2; trafficLights[i * 4 + 2] = f ? f.tr : 0; } }
  // <<< JUNCTION
  drawList.length = 0;
  drawList.push({ s: p.s, d: p.d, heading: a.th + p.yaw, yawRel: p.yaw, roll: p.roll, pitch: -p.pitch, wheel: p.wheel, brake: p.brake, steer: p.steer, v: Math.abs(p.v), hero: 1, paint: carPaint(cfg.s.carPaint), paint2: stripe(cfg.s.stripeColor), stripes: cfg.s.stripesOn ? 1 : 0, th: a.th, shape: SHAPES[bodyNow().shape] });      // GARAGE, UNLOCKS
  // >>> CRASH
  crash.decorateHero(drawList[0], a);
  // <<< CRASH
  /* >>> SMASH height, pitch and roll on the terrain */ smash.decorateIt(drawList[0]); /* <<< SMASH */
  // GHOST: the day's best run, as a pale blue car, without collisions
  { const gp = typeof fantome !== 'undefined' ? fantome.pos() : null;
    if (gp) { const bg = world.road.at(gp.s, tB); drawList.push({ s: gp.s, d: gp.d, heading: bg.th + gp.yaw, yawRel: gp.yaw, roll: 0, pitch: 0, wheel: gp.s / 0.335, brake: 0, steer: 0, v: 20, hero: 0, paint: [0.30, 0.62, 0.78], paint2: [0.30, 0.62, 0.78], stripes: 0, th: bg.th, shape: [0, 0, 0.37] }); } }
  const others = [];
  // DETAIL: one random draw per car (tir), so two saloons of the same colour have neither the same plate nor the same upholstery
  const sv = world.viewDir || 1, vu = (s) => (s - p.s) * sv > -280 && (s - p.s) * sv < 1480;      // BEHIND: drawn up to 280 m behind (75 before)      // TWO WAYS
  for (const c of world.traffic) if (vu(c.s)) others.push({ s: c.s, d: c.d, dir: c.dir, yaw: c.yaw || 0, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, police: c.police, occ: c.occ3d, drawCall: c._tir || (c._tir = (++drawCount * 0.6180339) % 1 + 0.001) });
  for (const c of world.parkedNear(parked)) others.push({ s: c.s, d: c.d, dir: -1, wheel: 0, v: 0, paint: c.paint, shape: c.shape });      // parked: no random draw, so they don't change plates when they become wrecks
  // >>> JUNCTION crossing cars
  for (const c of world.cross) {
    if (c.body) others.push({ s: c.body.s, d: c.body.d, dir: 1, wheel: c.body.wheel, v: 0, paint: c.paint, shape: c.shape, body: c.body, occ: c.occ3d, drawCall: c._tir || (c._tir = (++drawCount * 0.6180339) % 1 + 0.001) });
    else if (vu(c.s)) others.push({ s: c.s, d: c.d, dir: 1, yaw: c.yaw, wheel: c.wheel, v: c.cur, paint: c.paint, shape: c.shape, occ: c.occ3d, drawCall: c._tir || (c._tir = (++drawCount * 0.6180339) % 1 + 0.001) });
  }
  // <<< JUNCTION
  // >>> CRASH wrecks: their orientation, and the parked cars that were moved
  crash.collect(others);
  // <<< CRASH
  // detail goes to the cars where the camera looks (25 m ahead, or behind when looking back); the police first, always
  // in detail (light bar included), even far behind: that's what you search for with your eyes
  const aims = p.s + (lookBack() ? -25 : 25) * sv, sortKey = (c) => Math.abs(c.s - aims) - (c.police && Math.abs(c.s - p.s) < 300 ? 1e4 : 0);
  others.sort((x, y) => sortKey(x) - sortKey(y));
  nCarBox = 0; nCarBoxAll = 0;
  const ox = world.origin.x, oz = world.origin.z;
  for (let i = 0; i < others.length; i++) {
    const c = others[i], b = world.road.at(c.s, tA);
    const cx = Math.cos(b.th), sn = Math.sin(b.th), col = c.police ? PAINT_POLICE : CAR_PAINTS[c.paint];
    const boite = (arr, n, ds, y, sx, sy, sz, style, r, g, bl) => {
      const k = n * 16, s2 = c.s + ds, b2 = ds ? world.road.at(s2, tB) : b;
      arr[k] = b2.x + Math.cos(b2.th) * c.d - ox; arr[k + 1] = y; arr[k + 2] = b2.z - Math.sin(b2.th) * c.d - oz; arr[k + 3] = b.th + (c.yaw || 0);
      arr[k + 4] = sx; arr[k + 5] = sy; arr[k + 6] = sz; arr[k + 7] = style;
      arr[k + 8] = r; arr[k + 9] = g; arr[k + 10] = bl; arr[k + 11] = 0.5;
      arr[k + 12] = s2; arr[k + 13] = c.d; arr[k + 14] = 0; arr[k + 15] = 0;
    };
    if (i < cfg.s.cars) {
      drawList.push({ s: c.s, d: c.d, heading: b.th + (c.dir < 0 ? Math.PI : 0) + (c.yaw || 0), yawRel: c.yaw || 0, roll: 0, pitch: 0, wheel: c.wheel, brake: 0, steer: 0, v: c.v, hero: 0, paint: col, paint2: c.police ? PAINT_POLICE2 : col, stripes: c.police ? 0 : 0, police: c.police ? 1 : 0, th: b.th, shape: [SHAPES[c.shape][0], SHAPES[c.shape][1], c.drawCall || 0], occ: c.occ });
      // >>> CRASH
      crash.decorate(drawList[drawList.length - 1], c, b);
      // <<< CRASH
    } else if (nCarBox < MAXCARBOX - 3) {
      boite(carBoxes, nCarBox++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxes, nCarBox++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxes, nCarBox++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
    // POLICE: a light bar on the roof (dark base, red glass on the left, blue on the right) that flashes in double bursts; when lit, the glass
    // shines enough for the bloom, when off it stays tinted glass. The flashes also light the road and the cars (crash.lumPolice).
    if (c.police && !c.body && nCarBox < MAXCARBOX - 4) {
      const fx = heat.trafficLights(), ds = CAB_OFF[c.shape] * c.dir, b2 = world.road.at(c.s + ds, tB), roofOf = 0.84 + CAB_H[c.shape];
      const ramp = (dd, y, lx, hy, lz, style, r, g, bl) => {
        const k = nCarBox++ * 16, d2 = c.d + dd;
        carBoxes[k] = b2.x + Math.cos(b2.th) * d2 - ox; carBoxes[k + 1] = y; carBoxes[k + 2] = b2.z - Math.sin(b2.th) * d2 - oz; carBoxes[k + 3] = b2.th + (c.yaw || 0);
        carBoxes[k + 4] = lx; carBoxes[k + 5] = hy; carBoxes[k + 6] = lz; carBoxes[k + 7] = style;
        carBoxes[k + 8] = r; carBoxes[k + 9] = g; carBoxes[k + 10] = bl; carBoxes[k + 11] = 0.5;
        carBoxes[k + 12] = c.s + ds; carBoxes[k + 13] = d2; carBoxes[k + 14] = 0; carBoxes[k + 15] = 0;
      };
      const g = c.dir > 0 ? -1 : 1;      // the car's left side, on the road
      ramp(0, roofOf, 0.30, 0.06, 1.30, 6, 0.015, 0.015, 0.018);
      ramp(g * 0.34, roofOf + 0.06, 0.26, 0.10, 0.56, 5, 0.06 + 3.4 * fx[0], 0.004 + 0.12 * fx[0], 0.004 + 0.06 * fx[0]);
      ramp(-g * 0.34, roofOf + 0.06, 0.26, 0.10, 0.56, 5, 0.004 + 0.10 * fx[1], 0.012 + 0.45 * fx[1], 0.07 + 3.8 * fx[1]);
      // the cast light: the nearest police car (two lamps at most)
      const dist = Math.hypot(c.s - p.s, c.d - p.d);
      if (dist < 90 && (!lumP.best || dist < lumP.best)) { lumP.best = dist; lumP.s = c.s + ds; lumP.d = c.d; lumP.y = roofOf + 0.3; lumP.g = g; lumP.fx = fx; }
    }
    if (Math.abs(c.s - p.s) < 420 && nCarBoxAll < MAXCARBOX - 3) {
      boite(carBoxesAll, nCarBoxAll++, 0, 0, 3.9, 0.26, 1.76, 6, 0.012, 0.012, 0.012);
      boite(carBoxesAll, nCarBoxAll++, 0, 0.24, 4.6, 0.60, 1.84, 6, col[0], col[1], col[2]);
      boite(carBoxesAll, nCarBoxAll++, CAB_OFF[c.shape] * c.dir, 0.84, CAB_LEN[c.shape], CAB_H[c.shape], 1.54, 11, col[0], col[1], col[2]);
    }
  }
  // POLICE: its red and blue flashes light what surrounds it (the fires' lighting pass, see crash.drawFx)
  { const L = crash.policeLights || (crash.policeLights = []); L.length = 0;
    if (lumP.best) for (let q = 0; q < 2; q++) if (lumP.fx[q] > 0) {
      const a2 = world.road.at(lumP.s, tB), dd = lumP.d + (q ? -lumP.g : lumP.g) * 0.4;
      L.push({ x: a2.x + Math.cos(a2.th) * dd, y: lumP.y, z: a2.z - Math.sin(a2.th) * dd, r: 9, cr: q ? 0.25 : 3.2, cg: q ? 0.55 : 0.18, cb: q ? 3.6 : 0.10 });
    }
    lumP.best = 0; }
  // SHADOWS the player's car, then the twenty-three cars nearest to it (plus "the nearest to a point 25 m ahead":
  // the cars you drive alongside or overtake were losing their shadow)
  // (all cars, parked ones included, and no longer only those drawn in detail: far away too, they cast a shadow)
  shadowTri.length = 0;
  const far2 = (cfg.s.shadowDist || 110) ** 2;
  for (const c of others) { const d2 = (c.s - p.s) ** 2 + (c.d - p.d) ** 2; if (d2 < far2) shadowTri.push([d2, c]); }
  shadowTri.sort((x, y) => x[0] - y[0]);
  const nShadows = Math.max(4, Math.min(24, cfg.s.cars || 18));      // SHADOWS: as many as detailed cars (Medium 14, High 18, at most 24)
  for (let i = 0; i < 24; i++) {
    const h = i === 0, c = h ? drawList[0] : (shadowTri[i - 1] ? shadowTri[i - 1][1] : null);
    const f = c ? (h ? c.shape : SHAPES[c.shape] || SHAPES[0]) : SHAPES[0];
    const cc = i < nShadows ? c : null;
    carsA[i * 4] = cc ? c.s : 1e9; carsA[i * 4 + 1] = cc ? c.d : 0; carsA[i * 4 + 2] = 2.30; carsA[i * 4 + 3] = 0.92;
    carsB[i * 4] = 1.24 + (f[1] || 0); carsB[i * 4 + 1] = c ? (h ? c.yawRel : c.yaw || 0) : 0; carsB[i * 4 + 2] = 0.20; carsB[i * 4 + 3] = f[0] || 0;      // SHADOWS: height and body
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
  if (crash.gp && crash.gpOn(true)) crash.gp.update();      // GPU PARTICLES: moved before the scene is drawn
  gatherCars();
  tex(0, noiseTex); tex(1, palmTex);
  put(inst.carbox.ib, carBoxes, nCarBox * 16);
  put(inst.carboxAll.ib, carBoxesAll, nCarBoxAll * 16);
  // >>> MESH the car seen from the sun, for its own shadows
  if (heroUsesMesh() && cfg.s.shadows) {
    const c = drawList[0];
    // mid-roll, the car has a real 3D orientation: it gives the sun's direction in its frame
    const rot = c.dynPos && c.body ? crash.pose(c.body, heroPose).rot : carMatrix(c.heading, c.roll, c.pitch, carRot);
    heroMesh.renderShadow(c, world.sun, rot, (pr) => crash.carUniforms(pr, c), crash.on && crash.pb ? crash.pb.dm : null);
  }
  gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, heroMesh.shTex);
  // <<< MESH
  const h0 = world.road.at(p.s, tA);
  renderEnv(h0.x + Math.cos(h0.th) * p.d - ox, h0.z - Math.sin(h0.th) * p.d - oz);

  // >>> PEDESTRIANS
  occupants.max = Math.max(6, Math.min(40, cfg.s.cars || 18));      // OCCUPANTS: as many as detailed cars (Medium 14, High 18, Extreme 40)
  occupants.frame(time, cam.pos, cfg.s.peds && pietons.pret);      // OCCUPANTS: the people in the cars, placed before being drawn
  if (cfg.s.peds) pietons.update(world, time, cam.pos);      // GRAPHICS
  // <<< PEDESTRIANS
  // >>> TAA this frame's shift, a fraction of a pixel: x += jx·w in clip space
  const taaOn = !!cfg.s.aa && Q.get('taa') !== '0' && !!P.taa.ok;
  let vpScene = vp;
  if (taaOn) {
    TAA.n = (TAA.n % 8) + 1;
    const jx = (halton(TAA.n, 2) - 0.5) * 2 / S.w, jy = (halton(TAA.n, 3) - 0.5) * 2 / S.h, J = TAA.vpJ;
    TAA.jx = jx * 0.5; TAA.jy = jy * 0.5;      // (in uv: what the picture moves by)
    for (let c = 0; c < 4; c++) { J[c * 4] = vp[c * 4] + jx * vp[c * 4 + 3]; J[c * 4 + 1] = vp[c * 4 + 1] + jy * vp[c * 4 + 3]; J[c * 4 + 2] = vp[c * 4 + 2]; J[c * 4 + 3] = vp[c * 4 + 3]; }
    vpScene = J;
  }
  // <<< TAA
  VIEW.vp = vpScene; VIEW.pos = cam.pos; VIEW.r = cam.r; VIEW.u = cam.u; VIEW.f = cam.f; VIEW.tanX = cam.tanX; VIEW.tanY = cam.tanY; VIEW.sunDisk = 1;
  gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb);
  gl.viewport(0, 0, S.w, S.h);
  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // cars, ray-traced
  gl.enable(gl.CULL_FACE); gl.cullFace(CULL);
  const carOk = !!P.car.ok;      // LOADING: the cars' shader may still be compiling (first visit after an update)
  if (carOk) {
    setCommon(P.car);
    gl.bindVertexArray(carVao);
    P.car.set('uEnv', 2); P.car.set('uEnvOn', ENV.on ? 1 : 0);
    P.car.set('uBoxC', 0, 0.78, 0); P.car.set('uBoxH', 1.09, 0.80, 2.50);
  }
  heroCar = null;
  for (const c of drawList) {
    // >>> MESH
    if (c.hero && heroUsesMesh()) { heroCar = c; continue; }
    // <<< MESH
    if (!carOk) continue;
    const b = world.road.at(c.s, tA);
    P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, 0, b.z - Math.sin(b.th) * c.d - oz);
    P.car.set('uCarRot', carMatrix(c.heading, c.roll, c.pitch, carRot));
    /* >>> SMASH */ if (c.y) P.car.set('uCarPos', b.x + Math.cos(b.th) * c.d - ox, c.y, b.z - Math.sin(b.th) * c.d - oz); /* <<< SMASH */
    P.car.set('uCarRoad', c.s, c.d, c.th, c.wheel % (Math.PI * 2));
    P.car.set('uCarState', c.brake, c.steer, c.v, c.hero);
    P.car.set('uPaint', c.paint); P.car.set('uPaint2', c.paint2); P.car.set('uStripes', c.stripes); P.car.set('uShape', c.shape);
    P.car.set('uOcc3d', c.occ && cfg.s.peds && pietons.pret ? 1 : 0);
    P.car.set('uPolice', c.police || 0);      // POLICE: black and white livery, gold star      // OCCUPANTS: the 3D people replace those drawn by ray tracing
    // >>> CRASH wreck positions and damage
    crash.carUniforms(P.car, c);
    // <<< CRASH
    gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
  }
  gl.disable(gl.CULL_FACE);
  // >>> MESH
  if (heroCar) drawHeroMesh(heroCar, 0);
  // <<< MESH

  drawWorld(true);
  /* >>> SMASH pieces, fallen palm trees, shards */ smash.drawSolid(setCommon, P.palm); /* <<< SMASH */
  invert4(SSR_INV, vpScene);
  // >>> AO contact shadows, multiplied into what is drawn so far (the smoke, sparks and flames come after: untouched)
  if (cfg.s.ao && P.ao.ok && Q.get('ao') !== '0') {
    gl.bindVertexArray(emptyVao);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE);
    fsPass(P.ao, T.sceneColor, S.w, S.h).set('uDepth', 0).set('uVPm', vpScene).set('uInvVP', SSR_INV).set('uTexel', 1 / S.w, 1 / S.h).set('uFrame', taaOn ? TAA.n : 0);
    tex(0, S.depthTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    tex(0, null);      // (the scene goes on into this depth: it can't stay bound for reading)
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb); gl.viewport(0, 0, S.w, S.h);
  }
  // <<< AO
  // >>> NIGHT LIGHTS the cars' headlights and tail lights on everything they reach (Reflections Medium and up), and the
  // beams of the headlights and street lamps in the rain and fog (High and up); ?nl=0 turns both off to compare
  crash.nl = NL;      // (game.crash.nl.off = true: off, to compare)
  if (ciel.night > 0.01 && cfg.s.refl >= 1 && T.ssr && Q.get('nl') !== '0' && P.night.ok && P.nlAdd.ok && !NL.off) {
    NL.gather(world, crash, drawList, ciel.night, world.origin, cam.pos);
    if (NL.n) {
      gl.bindVertexArray(emptyVao);
      gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND);
      const A = ciel.ambS, G = ciel.ambG, W = ciel.weather, beams = cfg.s.refl >= 3 && Q.get('beam') !== '0';
      // (the light each pixel gets, worked out from the scene's colour and depth into the reflections' target, free until then)
      fsPass(P.night, T.ssr, S.w, S.h).set('uDepth', 0).set('uScene', 1).set('uInvVP', SSR_INV).set('uTexel', 1 / S.w, 1 / S.h)
        .set('uNL0', NL.p0).set('uNL1', NL.p1).set('uNL2', NL.p2).set('uNLn', NL.n).set('uFrame', taaOn ? TAA.n : 0)
        .set('uAmb', (A[0] + G[0]) * 0.5, (A[1] + G[1]) * 0.5, (A[2] + G[2]) * 0.5).set('uCamW', cam.pos[0], cam.pos[1], cam.pos[2])
        .set('uDens', beams ? 0.0003 + 0.0018 * W[3] + 0.0022 * W[1] : 0);
      tex(0, S.depthTex); tex(1, S.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      tex(0, null); tex(1, null);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      fsPass(P.nlAdd, T.sceneColor, S.w, S.h).set('uAdd', 0);
      tex(0, T.ssr.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      tex(0, null);
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb); gl.viewport(0, 0, S.w, S.h);
    }
  }
  // <<< NIGHT LIGHTS
  // pedestrians' cast shadows
  gl.depthMask(false);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  setCommon(P.card);
  gl.bindVertexArray(inst.card.va);
  gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, world.nCards);
  // >>> MESH the car's windows, on top of the scenery
  if (heroCar) drawHeroMesh(heroCar, 1);
  // <<< MESH
  gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
  /* >>> SMASH ruts, sand and water sprays, sparks */ smash.drawEffects(setCommon); /* <<< SMASH */
  // >>> CRASH sparks, glass, debris, smoke, tyre marks
  crash.draw(setCommon);
  // <<< CRASH

  gl.bindVertexArray(emptyVao);
  // >>> TAA blended with the previous frames; bloom, blur and grading then work on the smooth image
  let SC = S;
  // >>> SSR the wet road mirrors what is on the screen (Reflections: High and above)
  if (T.ssr && cfg.s.refl >= 3 && Q.get('ssr') !== '0' && P.ssr.ok) {
    fsPass(P.ssr, T.ssr, T.ssr.w, T.ssr.h).set('uScene', 0).set('uDepth', 1).set('uVPm', vpScene).set('uInvVP', SSR_INV)
      .set('uCamW', cam.pos[0], cam.pos[1], cam.pos[2]).set('uTexel', 1 / S.w, 1 / S.h).set('uFrame', taaOn ? TAA.n : 0);
    tex(0, S.tex); tex(1, S.depthTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    SC = T.ssr;
  }
  // <<< SSR
  if (taaOn) {
    const prevT = T.hist[TAA.i], outT = T.hist[1 - TAA.i];
    // clip now -> world (here) -> world (the previous origin) -> clip before
    const dx = world.origin.x - TAA.ox, dz = world.origin.z - TAA.oz;
    const moved = Math.hypot(cam.pos[0] + dx - TAA.pos[0], cam.pos[1] - TAA.pos[1], cam.pos[2] + dz - TAA.pos[2]);
    const turned = cam.f[0] * TAA.f[0] + cam.f[1] * TAA.f[1] + cam.f[2] * TAA.f[2];
    const cut = TAA.reset || moved > 6 || turned < 0.94 || !invert4(TAA.inv, vp);      // (a camera cut: no past to use)
    const tr = TAA.tmp; tr.fill(0); tr[0] = tr[5] = tr[10] = tr[15] = 1; tr[12] = dx; tr[14] = dz;
    mul4(TAA.M, tr, TAA.inv); mul4(TAA.M, TAA.prevVp, TAA.M);
    fsPass(P.taa, outT, outT.w, outT.h).set('uCur', 0).set('uHist', 1).set('uDepth', 2).set('uReproj', TAA.M).set('uTexel', 1 / S.w, 1 / S.h).set('uHistOn', cut ? 0 : 1)
      .set('uOutTexel', 1 / outT.w, 1 / outT.h).set('uJit', TAA.jx, TAA.jy, outT.w > S.w ? 1 : 0)
      .set('uFollow', (crash.cam.on && cfg.crashCam) || photo.on || garSaved ? 0 : 1);      // (crash shots, photo, garage: the camera no longer follows the car)
    tex(0, SC.tex); tex(1, prevT.tex); tex(2, S.depthTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    TAA.i = 1 - TAA.i; TAA.reset = false; SC = outT;
  } else TAA.reset = true;
  TAA.prevVp.set(vp); TAA.ox = world.origin.x; TAA.oz = world.origin.z; TAA.pos = cam.pos.slice(); TAA.f = cam.f.slice();
  // <<< TAA
  // bloom
  let src = SC;
  const POST = cfg.s.post !== false;      // GRAPHICS: without post-processing passes (minimum), the bloom isn't computed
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
  // compositing and grading
  const a = world.road.at(p.s + 420 * (world.viewDir || 1), tA);
  const vpt = project(a.x + Math.cos(a.th) * p.d - ox, 1.0, a.z - Math.sin(a.th) * p.d - oz);
  const sun = project(cam.pos[0] + world.sun[0] * 1000, cam.pos[1] + world.sun[1] * 1000, cam.pos[2] + world.sun[2] * 1000);
  const aspect = canvas.width / canvas.height;
  // >>> LENS rain on the lens, drop by drop (lens.js): they land, cling, run down, merge, get blown outwards at speed, dry.
  // Not drawn in photo mode or the garage (a clean picture); in crash shots the camera is out of the car's wind.
  { const ldt = Math.min(0.1, Math.max(0, time - LENS.t)); LENS.t = time;
    const sim = LENS.sim, allow = cfg.s.lensDrops !== false && Q.get('lens') !== '0';
    if (!allow) sim.clear();
    const windT = crash.cam.on && cfg.crashCam ? 0 : Math.min(1.2, Math.abs(p.v) / 31);
    LENS.wind += (windT - LENS.wind) * Math.min(1, ldt * 1.5);
    if (allow) sim.step(ldt, ciel.weather[3], p.v, LENS.wind, aspect);
    LENS.on = sim.n > 0 && !photo.on && !garSaved;
    if (LENS.on) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.lens.fb); gl.viewport(0, 0, T.lens.w, T.lens.h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      P.lens.use().set('uAspect', aspect);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(lensVao); put(lensBuf, sim.fill());
      gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, sim.n);
      gl.disable(gl.BLEND); gl.bindVertexArray(emptyVao);
    } }
  // <<< LENS
  const pr = fsPass(P.comp, T.ldr, T.ldr.w, T.ldr.h);
  { const z = ciel.L ? ciel.L.zen : null, sky = z ? 0.3 * z[0] + 0.55 * z[1] + 0.15 * z[2] : 0.3;      // LENS
    pr.set('uLens', LENS.on ? 1 : 0, 0, sky, 0).set('uLensTex', 3); tex(3, T.lens.tex); }
  pr.set('uScene', 0).set('uBloom', 1).set('uVP', vpt[2] > 0 ? vpt[0] : 0.5, vpt[2] > 0 ? vpt[1] : 0.6);
  pr.set('uBlur', cfg.blur * Math.min(0.125, 0.105 * Math.pow(Math.abs(p.v) / 52, 1.1))).set('uSunUv', sun[0], sun[1], sun[2] > 0 ? ciel.daylight : 0);      // TIME OF DAY: no lens flares or sun rays at night
  pr.set('uAspect', aspect).set('uExposure', P_EXPOSURE * ciel.expo).set('uBloomK', 0.09 * cfg.s.bloom).set('uTime', time).set('uRays', 0.045 * cfg.s.rays * ciel.daylight);
  // >>> CRASH reset fade, reduced blur during slow motion
  pr.set('uExposure', P_EXPOSURE * ciel.expo * crash.expo).set('uBlur', cfg.blur * Math.min(0.125, 0.105 * Math.pow(Math.abs(p.v) / 52, 1.1)) * crash.blurK);
  if (photo.on) pr.set('uBlur', photo.v.vitesse * 0.125);      // PHOTO: optional speed blur
  if (garSaved) pr.set('uBlur', 0);      // GARAGE: a sharp car
  if (!POST && !photo.on) pr.set('uBloomK', 0).set('uRays', 0).set('uBlur', 0);
  // <<< CRASH
  // >>> DEPTH of field during crash shots: the focus follows the camera's subject. Aperture of a cinema lens
  // (24 mm sensor, f/1.8): tight long-lens shots have little depth, wide shots stay sharp.
  { const cc = crash.cam, on = cc.on && cfg.s.dof && cfg.crashCam;
    const zf = on ? Math.max(1.5, Math.hypot(cc.ps - cc.fs, cc.pd - cc.fd, cc.py - cc.fy)) : 10;
    pr.set('uDepth', 2).set('uDof', zf, on && POST ? num('dof', 1) * 0.024 / (4 * 1.8 * cam.tanY * cam.tanY) : 0, 0.017);
    if (photo.on) pr.set('uDof', photoFocus, photo.v.flou * 0.05 / (4 * 1.8 * cam.tanY * cam.tanY), 0.022);      // PHOTO: focus on the car
    tex(2, S.depthTex); }
  // <<< DEPTH
  tex(0, SC.tex); tex(1, low.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const fp = fsPass(P.final, null, canvas.width, canvas.height);
  fp.set('uTex', 0).set('uTexel', 1 / T.ldr.w, 1 / T.ldr.h).set('uTime', time).set('uAspect', aspect);
  fp.set('uRain', photo.on ? 0 : ciel.weather[3]);      // WEATHER: the rain streaks (not in photo mode: we want a clean image)
  fp.set('uOpt', cfg.s.aa && !taaOn ? 1 : 0, POST ? cfg.s.sharpen : 0, cfg.s.chroma && POST ? 1 : 0, photo.on ? photo.v.grain : POST ? cfg.s.grain : 0).set('uVig', photo.on ? photo.v.vig : cfg.s.vignette ? 1 : 0);      // GRAPHICS
  const gr = photo.on ? photo.grade : GRADE0;
  fp.set('uGrade', gr[0], gr[1], gr[2], gr[3]).set('uBars', photo.on && photo.v.cinemaBars ? Math.min(0.13, Math.max(0.06, 0.5 - 0.5 * (canvas.width / canvas.height) / 2.39)) : 0);      // PHOTO
  tex(0, T.ldr.tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
}

// --- loop ---
function tick(dt) {
  resize();
  timeOfDay.frame(dt); weather.frame(dt); applySky();
  crash.wetness = ciel.weather[2]; crash.rain = ciel.weather[3]; sound.weather = ciel.weather; world.wetness = ciel.weather[2];      // WEATHER: the water and its sounds      // TIME OF DAY: in dynamic mode, the sun moves; WEATHER: the weather changes, the lightning
  // >>> CRASH slow motion: game time slows down, not the clock
  const dtReel = dt; dt = crash.scaleDt(dt);
  // <<< CRASH
  demoFrame(dtReel);      // DEMO
  readInput(dt);
  let left = dt;
  while (left > 1e-5) { const h = Math.min(left, 1 / 120); world.step(h, input); /* >>> CRASH */ crash.step(h, input); /* <<< CRASH */ /* >>> SMASH */ smash.step(h, input, time); /* <<< SMASH */ left -= h; }
  time += dt;
  // >>> CRASH
  crash.frame(dtReel, dt, cam);
  // >>> POINTS
  score.frame(dtReel);
  // <<< POINTS
  // >>> DARES, POLICE, FIRST ROUND, GHOST (only in free play: not during a timed challenge, the demo or the first round)
  if (typeof dares !== 'undefined') {
    const freePlay = !daily.active && !party.on && !demo.on && !tuto.on && ((userActive && !CAP) || window.__libre === true);      // __libre: tests in capture mode
    dares.frame(dtReel, mode, freePlay);
    heat.frame(dt, mode === 'crash' && freePlay);
    if (!tuto.doneFlag && !tuto.on && userActive && HUD && !DEMO_OK && !daily.active && !party.on && !CAP && !challenge.busy) tuto.startIt();      // (CHALLENGE: a friend's challenge first; the lesson stays in the menu)
    tuto.frame(dt, world.p, input);
    fantome.frame(dt);
    if (daily.active && !party.on && daily.countdown <= 0 && !daily.saidStart) { daily.saidStart = true; sound.say('daily_debut', true); }
    // REVERSE: Murphy notices it now and then
    if (world.p.reversing && !reculVu && Math.random() < 0.6) sound.say('recul');
    reculVu = !!world.p.reversing;
  }
  // <<< DARES
  // <<< CRASH
  // >>> SMASH per-frame effects; what just broke leaves the scenery buffers
  smash.frame(dtReel, dt, cam, time);
  { const q = smash.aEnvoyer(); if (q & 1) put(inst.box.ib, world.boxes, world.nBoxes * 16); if (q & 2) put(inst.palm.ib, world.palms, world.nPalms * 8); if (q & 4) put(inst.card.ib, world.cards, world.nCards * 8); }
  // <<< SMASH
  const what = world.needsBuild(time);
  if (what === 'tout') { world.build(time); uploadWorld('tout'); } else if (what) { world.buildPeople(time); uploadWorld('passants'); }
  updateCamera(dt);
  sound.update(dt, world.p, input.gas, input.brake);
  // >>> SOUNDS crash-related lines
  if (crash.stats.resets !== resetsSeen) { resetsSeen = crash.stats.resets; sound.say('remise', true); }
  // <<< SOUNDS
  if (hintTimer > 0) { hintTimer -= dt; if (hintTimer <= 0) hint.classList.remove('on'); }
  updateSpeedo(dtReel);      // GEARBOX
  updateReset();       // RESET
  render();
}

// dynamic resolution: drop if the frame rate falls, try to go back up now and then
const perf = { acc: 0, n: 0, cool: 4, retry: 8, slow: 0 };
function adapt(ms) {
  if (fixedScale > 0 || CAP) return;
  perf.acc += ms; perf.n++;
  if (perf.acc < 1000) return;
  const avg = perf.acc / perf.n;
  perf.acc = 0; perf.n = 0;
  perf.cool -= 1;
  perf.best = Math.min((perf.best || 16.7) * 1.01, avg);
  let target = perf.best < 10.5 ? 8.34 : 16.67;          // 120 Hz or 60 Hz screen
  if (cfg.s.fpsMax > 0) target = Math.max(target, 1000 / cfg.s.fpsMax);      // (chosen limit: 30 fps is not "slow", the resolution must not drop because of it)
  if (avg > target * 1.17) perf.slow++; else perf.slow = 0;
  if (perf.slow >= 2 && scaleIdx < SCALES.length - 1) { scaleIdx++; allocTargets(); perf.slow = 0; perf.cool = perf.retry; perf.retry = Math.min(60, perf.retry * 2); }
  else if (avg < target * 1.045 && perf.cool <= 0 && scaleIdx > 0) { scaleIdx--; allocTargets(); perf.cool = 6; }
}

const fpsBox = document.getElementById('fps');      // GRAPHICS: shown according to cfg.s.fps
let last = 0, fAcc = 0, fN = 0, tNextFrame = 0, firstFrame = false, onFirstFrame = null;
function loop(now) {
  requestAnimationFrame(loop);
  pollPad();   // GAMEPAD: read even when hidden, for the booth's screen change
  if (document.hidden || boothHidden) { last = now; return; }
  // GRAPHICS frame rate limit: we skip screen refreshes. The time of the next frame advances by a fixed step,
  // to hold the average even when the screen doesn't divide evenly (60 fps on a 144 Hz screen: one frame every 2 or 3 refreshes)
  const cap = cfg.s.fpsMax || 0;
  if (cap > 0 && !CAP) {
    const stepLen = 1000 / cap;
    if (now < tNextFrame - 1) return;
    tNextFrame = Math.max(tNextFrame + stepLen, now - stepLen * 0.5);
  }
  const ms = last ? now - last : 16.7;
  last = now;
  const dtR = Math.min(0.05, ms / 1000);
  // >>> PAUSE menu, photo mode, viewer, countdown and challenge summary: the game freezes, the image stays alive
  if (daily.frame(dtR, !paused(), Math.min(0.25, ms / 1000))) score.gameOver();
  const P = paused();
  slowGuard.frame(ms, !P, !(crash.cam && crash.cam.on) && crash.ts > 0.9);      // SLOW (not during a slow-motion crash shot)
  if (P !== pauseVue) { pauseVue = P; document.documentElement.classList.toggle('paused', P); keys.clear(); pointers.clear(); tactile.releaseAll(); }
  sound.pause(!P ? false : (replay.isOpen || daily.countdown > 0 || portalAdOn()) ? 'silence' : 'lobby');
  portalPlaying(!P && userActive && !demo.on);      // PORTALS: play is going on, or not      // PAUSE: menu music, or silence (viewer, countdown)
  // GARAGE: the camera circles the car, drawn every frame; checked out here so that closing the menu (Esc) gives the HUD back
  const gar = P && menu.open && menu.tab === 'garage' && !photo.on;
  if (!gar && garSaved) garageRestore();
  if (gar !== garView) { garView = gar; document.documentElement.classList.toggle('garage', gar); }      // (the HUD steps aside)
  if (P) {
    resize();
    if (photo.on) photoCamera();
    if (gar) garageCamera(dtR);
    // PERFORMANCE: under the menu the picture hardly moves: redrawn a few times a second, and at once when a setting changes
    // (time, weather, paint… are previewed live), so the GPU rests and the menu scrolls smoothly on a phone
    if (!menu.open || gar || pausedDirty || (pausedN++ % 6) === 0) { render(); pausedDirty = false; }
    if (gl.isWebGPU && ((photo.on && photo.askFor) || replay.active)) gl.presentNow();      // (WebGPU: the canvas gets the frame now, before it is copied)
    if (photo.on && photo.askFor) photo.take();
    replay.frame(dtR, true, false, null);
    return;
  }
  // <<< PAUSE
  adapt(ms);
  tick(dtR);
  if (!firstFrame) { firstFrame = true; if (onFirstFrame) onFirstFrame(); }      // TITLE
  if (gl.isWebGPU && replay.active) gl.presentNow();
  replay.frame(dtR, false, crash.playerDyn || crash.ts < 0.97 || !!(score.seriesOf && !score.seriesOf.nm), hudReplay());      // REPLAY
  if (fpsBox && cfg.s.fps) { fAcc += ms; fN++; if (fAcc > 500) { fpsBox.textContent = `${(1000 * fN / fAcc).toFixed(0)} fps · ${T.scene.w}×${T.scene.h}${T.ldr.w > T.scene.w ? ` → ${T.ldr.w}×${T.ldr.h}` : ''}${LDR ? ' · 8-bit' : ''}`; fAcc = 0; fN = 0; } }
}

document.addEventListener('visibilitychange', () => { if (document.hidden) sound.suspend(); else { sound.resume(); last = 0; } });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); });
canvas.addEventListener('webglcontextrestored', () => location.reload());

const helpTextEl = () => isTouch
  ? (cfg.s.touchSteer === 'buttons' ? (cfg.s.padLeft ? 'Steering pad bottom right · GAS and BRAKE bottom left · HB to slide' : 'Steering pad bottom left · GAS and BRAKE bottom right · HB to slide')
    : cfg.s.touchSteer !== 'swipe' && window.isSecureContext && !tilt.off ? 'Tilt your phone to steer · one finger to accelerate · two to brake · more options in Settings' : 'One finger to accelerate · swipe to steer · two fingers to brake · more options in Settings')
  : 'Arrows drive · ↓ brake · Space handbrake · B look back · P photo · F fullscreen · Esc menu & modes';
hint.textContent = helpTextEl();
cfg.onChange(() => { hint.textContent = helpTextEl(); });      // TOUCH: the hint follows the chosen steering mode
if (Q.get('hud') !== '0' && !CAP && !DEMO_OK) hint.classList.add('on');
if (fpsBox) fpsBox.style.display = cfg.s.fps ? 'block' : 'none';

// >>> SETTINGS each setting applies right away (graphics, sound, controls, comfort)
const HUD = Q.get('hud') !== '0' && !CAP;
// TITLE: a title screen on the game's own start; not in the booth (its demo is the attraction), not in tests, not with ?title=0
const TITLE_ON = HUD && !DEMO_OK && Q.get('title') !== '0';
if (!TITLE_ON) document.getElementById('title')?.remove();
let reflSeen = cfg.s.refl, aaSeen = !!cfg.s.aa;
function applySettings(s) {
  if (crash.pb && !crash.playerDyn) crash.pb.shape = bodyNow().shape;      // UNLOCKS: the body also sets the crash physics (size, crumple points)
  if (num('scale', 0) <= 0 && fixedScale !== s.scale) { fixedScale = s.scale; perf.acc = 0; perf.n = 0; perf.slow = 0; perf.cool = 4; allocTargets(); }
  else if (T.scene && !!s.aa !== aaSeen) allocTargets();      // TAA UPSCALING: with or without it, the picture's size after the scene changes
  aaSeen = !!s.aa;
  if (s.refl !== reflSeen) { reflSeen = s.refl; initEnv(); if (ENV.on) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_CUBE_MAP, ENV.tex); } }
  loadPedestrians();
  if (fpsBox) fpsBox.style.display = s.fps ? 'block' : 'none';
  sound.levels({ vol: s.vol, music: s.music, sfx: s.sfx, voice: s.voice, engine: s.engine });
  sound.voiceEnabled = s.voiceOn;
  sound.setRythme(s.murphy);      // MURPHY: his pacing
  // EXHAUST: the backfire flames are worked out by crash.js (backfires()), not by the engine sound: they show with the sound off too
  sound.onStart = () => crash.ignition();      // ENGINE: at start-up, the exhaust coughs
  if (s.station !== sound.station) { if (sound.radioEl) sound.stationSuivante(s.station); else sound.station = s.station; }      // RADIO
  crash.sansRalenti = !s.slowmo;
  crash.playerPaint = carPaint(s.carPaint);      // GARAGE: the metal shards of the player's car have its colour
  if (s.timeOfDay !== timeOfDay.nameStr || s.timeCycle !== timeOfDay.dyn) { timeOfDay.set_up(s.timeOfDay, s.timeCycle); applySky(); }      // TIME OF DAY
  weather.set_up(s.weather, s.weatherCycle); applySky();      // WEATHER
  crash.leger = s.preset === 'minimum' || s.preset === 'lowest' || s.post === false;      // LIGHT: simple parts, less smoke
  const html = document.documentElement;
  html.style.setProperty('--sub', s.subSize);      // (--hud: in resize, the size depends on the screen)
  html.classList.toggle('contrast', s.contrast);
  if (!s.subs && subBox) subBox.classList.remove('on');
  resize();
}
cfg.onChange(applySettings);
{ const langSet = cfg.s.lang; cfg.onChange((s) => { if (s.lang !== langSet) { cfg.save(); location.reload(); } }); }      // LANGUAGE: a new language, a fresh start
// <<< SETTINGS

// >>> MODES Cruise (no crashes), Crash, Near Miss; the crash module's button and C key go through here
const NOMS = { cruise: 'Cruise', crash: 'Crash', nearmiss: 'Near Miss' };
let mode = crash.on ? 'crash' : 'cruise', inSetMode = false, modeLibre = mode;
const setModeCrash = crash.setMode.bind(crash);
crash.setMode = (on) => {
  setModeCrash(on);
  if (inSetMode) return;
  if (daily.active) quitDaily();
  mode = on ? 'crash' : 'cruise'; modeLibre = mode; score.mode = 'crash'; score.resetCar(); daily.updateChip(NOMS[mode]);
};
function setMode(m, forDare) {
  if (!forDare && daily.active) quitDaily();
  const avant = mode;
  mode = m; if (!forDare) modeLibre = m;
  score.mode = m === 'nearmiss' ? 'nearmiss' : 'crash';
  inSetMode = true; crash.setMode(m !== 'cruise'); inSetMode = false;
  if (avant !== m || forDare) { score.resetCar(); const f = document.getElementById('fin'); if (f) f.classList.remove('on'); }
  daily.updateChip(NOMS[m]);
}
// <<< MODES

// >>> DAILY CHALLENGE same seed, same start, same traffic for everyone; timer, countdown, summary
const daily = new Daily({ visible: HUD });
// a timed round on a road drawn from a seed: the daily challenge, or a round of the party with friends (cfg)
function startRun(cfg, finish) {
  const j = daily.startIt(cfg); daily.saidStart = false;
  setMode(j.mode, true);
  crash.clearAll(); crash.ts = 1; crash.slowHold = 0; crash.fade = 0; crash.fadePhase = 0;
  world.trng = mulberry32(j.seedOf); world.xrng = mulberry32((j.seedOf ^ 0x9e3779b9) >>> 0);
  world.traffic.length = 0; world.cross.length = 0; world.tFeu = 0;
  const p = world.p;
  p.s = ORIGINE + j.launch.k * JCT + j.launch.ou; p.d = j.launch.laneOf; p.v = world.cruise; p.yaw = 0; p.drift2 = 0; p.rLacet = 0; p.steer = 0; p.roll = 0; p.pitch = 0; p.brake = 0; p.acc = 0;
  if (crash.pb) { crash.pb.s = p.s; crash.pb.d = p.d; crash.pb.vs = p.v; crash.pb.vd = 0; }
  cam.d = p.d; cam.heading = world.road.at(p.s, tA).th;
  score.resetCar(); score.daily = true;
  score.onDaily = (pts, P) => finish(pts, P, j);
  userActive = true; if (demo.on) demoStop();
  if (hint) { hint.classList.remove('on'); hintTimer = 0; }
  tick(0);      // the world is rebuilt at the start and the camera is placed there before the countdown (the game is frozen meanwhile)
  return j;
}
// EVENTS: the week's theme sets the daily challenge's time and weather; the player's own come back after the run
function eventConditions(on) {
  const ev = eventOfWeek(), s = cfg.s;
  timeOfDay.set_up(on && ev.time ? ev.time : s.timeOfDay, on && ev.time ? false : s.timeCycle);
  weather.set_up(on && ev.weather ? ev.weather : s.weather, on && ev.weather ? false : s.weatherCycle);
  applySky();
}
function startDaily() {
  if (party.on) party.close();
  const j = startRun(null, (pts, P) => {
    eventConditions(false);
    fantome.fin(pts);
    setTimeout(checkUnlocks, 800);      // UNLOCKS: the streak may have grown
    daily.showResult(pts, P, { retry: () => withBreak(startDaily), done: () => setMode(modeLibre), top: () => score.leaderboard(true, daily.boardOfDay()), vs: () => sendChallenge(j, pts, score.nameStr) });
    // the day's world leaderboard (on the online site only)
    if (pts > 0) score.send(pts, j.mode === 'nearmiss' ? P.nm : P.carList, 'daily-' + j.storeKey).then((r) => daily.worldRank(r));
  });
  fantome.debut(j);
  eventConditions(true);
}
// >>> CHALLENGE a link opened with ?vs=…: the sender's run (same road, traffic, mode and length), their score to beat
const challenge = new Challenge({ daily, Q, myName: () => score.nameStr });
function startChallenge(run) {
  if (party.on) party.close();
  fantome.active = false;      // (the daily ghost drives another road)
  startRun(run, (pts, P) => challenge.result(pts, P, (r) => withBreak(() => startChallenge(r)), () => { score.daily = null; setMode(modeLibre); }));
}
// PORTALS: an ad break before another run (nothing happens without a portal)
function withBreak(fn) { portalBreak(() => sound.suspend(), () => sound.resume()).then(fn); }
if (challenge.pending && HUD && !(title && title.on) && !TITLE_ON) setTimeout(() => challenge.intro(startChallenge, () => {}), 700);
// PORTALS: a challenge can also come through the portal's own sharing link (read once its SDK is ready)
if (onPortal && HUD && !challenge.pending) startPortal().then(() => {
  const c = readChallenge(new URLSearchParams({ vs: portalParam('vs') || '', by: portalParam('by') || '' }));
  if (c && !challenge.busy) { challenge.pending = c; if (!(title && title.on)) challenge.intro(startChallenge, () => {}); }
});
// <<< CHALLENGE
function quitDaily() { eventConditions(false); daily.quit(); score.daily = null; score.resetCar(); daily.updateChip(NOMS[mode]); fantome.active = false; if (party.on) party.close(); }
// >>> GHOST the day's best run on this device, replayed next to the player (positions every 0.1 s)
const fantome = {
  active: false, best: null, rec: [], t: 0, storeKey: '', aheadOf: undefined, passes: false,
  debut(j) {
    this.storeKey = 'lowsun.ghost2.' + j.storeKey;      // ghost2: positions from the new start (ORIGINE)
    this.rec = []; this.t = 0; this.active = true; this.passes = false; this.aheadOf = undefined;      // (this line had slipped into the comment above: the ghost never started)
    try { this.best = JSON.parse(localStorage.getItem(this.storeKey) || 'null'); } catch { this.best = null; }
  },
  frame(dt) {
    if (!this.active || !daily.active || daily.countdown > 0) return;
    this.t += dt;
    const p = world.p, L = this.rec;
    if (!L.length || this.t - L[L.length - 1][0] >= 0.1) L.push([Math.round(this.t * 100) / 100, Math.round(p.s * 100) / 100, Math.round(p.d * 100) / 100, Math.round(p.yaw * 1000) / 1000]);
    const g = this.pos();
    if (g) { const aheadOf = p.s > g.s + 2; if (this.aheadOf === false && aheadOf && !this.passes) { this.passes = true; sound.say('fantome', true); } this.aheadOf = aheadOf; }
  },
  pos() {
    const B = this.best; if (!this.active || !B || !daily.active || daily.countdown > 0) return null;
    const R = B.r; if (!R || R.length < 2 || this.t > R[R.length - 1][0]) return null;
    let lo = 0, hi = R.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (R[m][0] <= this.t) lo = m; else hi = m; }
    const a = R[lo], b = R[hi], k = Math.max(0, Math.min(1, (this.t - a[0]) / Math.max(1e-3, b[0] - a[0])));
    return { s: a[1] + (b[1] - a[1]) * k, d: a[2] + (b[2] - a[2]) * k, yaw: a[3] + (b[3] - a[3]) * k };
  },
  fin(pts) {
    this.active = false;
    if (!(pts > 0) || (this.best && this.best.pts >= pts)) return;
    try {
      localStorage.setItem(this.storeKey, JSON.stringify({ pts: Math.round(pts), r: this.rec }));
      for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k && k.startsWith('lowsun.ghost') && k !== this.storeKey) localStorage.removeItem(k); }      // only one ghost kept: the day's
    } catch { /* nothing */ }
  },
};
// <<< GHOST
// <<< DAILY CHALLENGE

// >>> REPLAY AND PHOTO
const replay = new Replay({ canvas, sound, cfg, isTouch, visible: HUD });
const photo = new Photo({ canvas, visible: HUD });
photo.onShot = (blob, thumb) => replay.addPhoto(blob, thumb).then(() => 'Saved to your gallery: Menu → Replays');
function hudReplay() {
  const S = score.seriesOf; if (!S) return null;
  return { pts: S.pts, mult: score.mult, info: S.nm ? (S.n > 1 ? `${S.n} near misses` : '') : (S.carList.size > 1 ? `${S.carList.size} cars` : '') };
}
// photo mode camera: orbits the player's car, wherever it is (even mid-roll)
const tP = {};
// GARAGE: a slow turn around the player's car, the car framed in the part of the screen the panel leaves free
let garYaw = 0.7, garSaved = null, garView = false;
function garageCamera(dt) {
  const c = drawList[0]; if (!c) return;
  if (!garSaved) garSaved = { pos: cam.pos, f: cam.f, r: cam.r, u: cam.u, tanX: cam.tanX, tanY: cam.tanY, proj: proj.slice(), view: view.slice(), vp: vp.slice() };
  garYaw += dt * 0.28;
  const b = world.road.at(c.s, tP), y = c.y || 0;
  const t = [b.x + Math.cos(b.th) * c.d - world.origin.x, y + 0.55, b.z - Math.sin(b.th) * c.d - world.origin.z];
  const h = c.heading + Math.PI + garYaw, el = 0.2;
  // where the panel is: beside it (wide screen) or under it (phone held upright); the car goes in the middle of what is left
  const W = innerWidth, H = innerHeight, card = document.querySelector('#menu .mn-card')?.getBoundingClientRect();
  let ox = 0, oy = 0;
  if (card) { if (card.width < W * 0.85) ox = Math.min(0.6, card.right / W); else if (card.height < H * 0.9) oy = Math.min(0.6, card.height / H); }
  const aspect = canvas.width / canvas.height;
  let tanY = Math.tan(32.5 * Math.PI / 180) * 9 / 16;
  if (aspect < 16 / 9) tanY = Math.min(Math.tan(37 * Math.PI / 180), Math.tan(32.5 * Math.PI / 180) / aspect);
  if (oy) tanY *= 0.8;
  // far enough back that the whole car (about 6.5 m with room around it) fits in the free part
  const free = ox ? 1 - ox : 1, freeH = oy ? 1 - oy : 1;
  const R = Math.max(6.5, Math.min(18, Math.max(6.5 / (2 * tanY * aspect * free), 4.2 / (2 * tanY * freeH))));
  const pos = [t[0] + Math.sin(h) * Math.cos(el) * R, Math.max(t[1] + Math.sin(el) * R, (c.dynPos ? 0 : y) + 0.3), t[2] + Math.cos(h) * Math.cos(el) * R];
  const f0 = v3.norm([t[0] - pos[0], t[1] - pos[1], t[2] - pos[2]]);
  const r0 = v3.norm([f0[2], 0, -f0[0]]), u0 = v3.cross(f0, r0);
  const k = R * tanY, aim = [t[0] - r0[0] * ox * k * aspect - u0[0] * oy * k, t[1] - r0[1] * ox * k * aspect - u0[1] * oy * k, t[2] - r0[2] * ox * k * aspect - u0[2] * oy * k];
  const f = v3.norm([aim[0] - pos[0], aim[1] - pos[1], aim[2] - pos[2]]);
  const r = v3.norm([f[2], 0, -f[0]]), u = v3.cross(f, r);
  cam.pos = pos; cam.f = f; cam.r = r; cam.u = u; cam.tanY = tanY; cam.tanX = tanY * aspect;
  perspective(proj, 2 * Math.atan(tanY), aspect, 0.3, 26000);
  viewFromBasis(view, r, u, f, pos);
  mul4(vp, proj, view);
}
function garageRestore() {
  const g = garSaved; garSaved = null;
  cam.pos = g.pos; cam.f = g.f; cam.r = g.r; cam.u = g.u; cam.tanX = g.tanX; cam.tanY = g.tanY;
  proj.set(g.proj); view.set(g.view); vp.set(g.vp); pausedDirty = true;
}
function photoCamera() {
  const c = drawList[0]; if (!c) return;
  const b = world.road.at(c.s, tP), y = c.y || 0;
  const targetVal = { x: b.x + Math.cos(b.th) * c.d - world.origin.x, y: y + 0.72, z: b.z - Math.sin(b.th) * c.d - world.origin.z, heading: c.heading, groundH: c.dynPos ? 0 : y };
  const v = photo.camera(targetVal);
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
// phone and gamepad vibration on the player's impacts; a big impact opens a replay
function buzzIt(sev) {
  if (!cfg.s.haptics) return;
  const k = Math.min(1, sev / 25);
  try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(Math.round(18 + 90 * k)); } catch (e) { /* nothing */ }
  try { for (const g of navigator.getGamepads ? navigator.getGamepads() : []) if (g && g.vibrationActuator && g.vibrationActuator.playEffect) g.vibrationActuator.playEffect('dual-rumble', { duration: Math.round(110 + 220 * k), strongMagnitude: k, weakMagnitude: Math.min(1, k * 1.4) }).catch(() => {}); } catch (e) { /* nothing */ }
}
{
  const f = crash.onImpact;
  crash.onImpact = (A, B, sev, close_by) => {
    f(A, B, sev, close_by);
    if (A !== crash.pb && B !== crash.pb) return;
    dares.choc(sev, true); heat.choc(A, B);      // DARES, POLICE
    if (sev >= 3) buzzIt(sev);
    if (sev >= 6 && mode !== 'cruise' && !demo.on) replay.mark(NOMS[mode]);
    if (sev >= 20 && mode === 'crash' && !demo.on) portalHappy();      // PORTALS: a huge hit
  };
}
// <<< REPLAY AND PHOTO

// >>> DARES, POLICE, FIRST ROUND, PARTY
const dares = new Dares({ score, crash, smash, sound, visible: HUD });
const heat = new Heat({ world, crash, score, sound, visible: HUD });
const tuto = new Tutorial({ isTouch, visible: HUD,      // the lesson's texts follow the chosen controls
  controls: () => (!isTouch ? 'keys' : cfg.s.touchSteer === 'buttons' ? 'buttons' : cfg.s.touchSteer !== 'swipe' && window.isSecureContext && !tilt.off ? 'tilt' : 'swipe') });
const party = new Party({ visible: HUD });
score.onNearMiss = (nearTo, n, faceOn, v) => { dares.frole(nearTo, n, faceOn, v); if (n === 10 || n === 20) sound.say('combo', true); };
score.onLost = () => sound.say('combo_perdu', true);
score.onBank = (S) => { heat.seriesOf(S); if (tuto.on) tuto.g.absorbed = true; setTimeout(checkUnlocks, 1500); };
// UNLOCKS: what the player has done so far (best Crash run on this device, daily streak) opens new bodies in the garage
function checkUnlocks() {
  const best = Math.max(0, ...(score.tops.crash || []).map((x) => x.s || 0));
  for (const b of unlocks.check({ crash: best, streak: daily.seriesOf() })) slowGuard.avis(`${tr('New car in the garage:')} <b>${tr(b.nameStr)}</b>. ${tr('Menu → Garage')}`);
}
setTimeout(checkUnlocks, 2500);
// STUNT: a real jump (more than half a second in the air) earns points by its duration and speed
smash.onLand = (tAir, vAir) => {
  if (!crash.on || demo.on || crash.playerDyn) return;
  const pts = Math.round(tAir * 2400 * Math.max(0.6, Math.min(2, Math.abs(vAir) / 28)) / 50) * 50;
  score.cascade(pts, `Big air · ${tAir.toFixed(1)} s`); dares.jump();
  if (tAir > 0.8) sound.say('cascade', true);
};
tuto.onStep = (e, line) => { if (e.crash && mode !== 'crash') setMode('crash'); sound.speak(line, true); };
party.run = (cfg, fin) => startRun(cfg, (pts, P) => fin(pts, P));
party.nightEnd = () => { daily.quit(); score.daily = null; setMode(modeLibre); };
// <<< DARES

// >>> RESET after a crash (or when stuck), a button puts the car back on the road right away (0.3 s fade),
// instead of waiting for it to stop: useful mostly during the daily challenge, where the timer is running. Enter, touch, or B on the gamepad.
const resetBtn = HUD ? document.createElement('button') : null;
if (resetBtn) {
  resetBtn.id = 'resetbtn'; resetBtn.innerHTML = '<span>↺</span> Reset car <kbd>' + (isTouch ? 'tap' : 'Enter') + '</kbd>';
  resetBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); resetVoiture(); });
  document.body.appendChild(resetBtn);
}
let tStuck = 0, tAccident = 0;      // in real time (the crash slow motion must not delay the button)
function canReset() { return crash.on && !crash.fadePhase && !demo.on && ((crash.playerDyn && tAccident > 0.4) || tStuck > 1.2); }
function resetVoiture() {
  if (!canReset() || (typeof paused === 'function' && paused())) return;
  crash.slowHold = 0; crash.ts = 1; crash.fadePhase = 1;      // the crash module does the fade and resets the car (facing the way we were driving)
}
function updateReset() {
  const p = world.p;
  tAccident = crash.playerDyn ? tAccident + 1 / 60 : 0;
  // stuck: nearly stopped against a wall, on its side, or bogged down, without getting out
  tStuck = crash.on && !crash.playerDyn && Math.abs(p.v) < 1.2 && (smash.stuck > 0.3 || smash.boggedDown > 0.5 || (smash.tBloc < 0.3)) ? tStuck + 1 / 60 : Math.max(0, tStuck - 1 / 30);
  if (!resetBtn) return;
  const on = canReset();
  if (resetBtn.classList.contains('on') !== on) { resetBtn.classList.toggle('on', on); document.documentElement.classList.toggle('remise', on); }
}
// <<< RESET

// >>> GEARBOX gauge at the bottom right: speed, gear (R in reverse), rpm
const speedoEl = HUD ? document.createElement('div') : null;
// a dial: the rev counter's arc (red zone at the end, ticks every 1000 rpm), the speed in the centre, the gear at the bottom
const ARC = 'M24.6 95.4 A50 50 0 1 1 95.4 95.4';
if (speedoEl) {
  speedoEl.id = 'speedo';
  let gr = '';
  // the dial goes from 0 to 7,000 rpm: a numbered tick every 1,000, a small one every 500, the red zone from 6,000 to 7,000
  for (let i = 0; i <= 14; i++) {
    const a = (135 + i * 270 / 14) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), big = i % 2 === 0, r = i >= 12 ? ' class="r"' : '';
    gr += `<line x1="${(60 + c * (big ? 41.5 : 43)).toFixed(1)}" y1="${(60 + s * (big ? 41.5 : 43)).toFixed(1)}" x2="${(60 + c * 45).toFixed(1)}" y2="${(60 + s * 45).toFixed(1)}"${r}/>`;
    if (big) gr += `<text x="${(60 + c * 37).toFixed(1)}" y="${(60 + s * 37).toFixed(1)}"${r}>${i / 2}</text>`;
  }
  speedoEl.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="sp-fond" cx="60" cy="60" r="57"/><path class="sp-piste" d="${ARC}" pathLength="100"/><path class="sp-zone" d="${ARC}" pathLength="100"/><path class="sp-tr" d="${ARC}" pathLength="100"/><g class="sp-gr">${gr}</g></svg>` +
    '<div class="sp-mil"><span class="sp-v">0</span><small>km/h</small></div><b class="sp-g">1</b>';
  document.body.appendChild(speedoEl);
}
const cpt = speedoEl ? { v: speedoEl.querySelector('.sp-v'), g: speedoEl.querySelector('.sp-g'), r: speedoEl.querySelector('.sp-tr'), vu: '', rpm: 900 } : null;
const RPM_MAX = 7000;
function updateSpeedo(dt = 1 / 60) {
  if (!speedoEl) return;
  const on = cfg.s.speedo && !demo.on && !crash.playerDyn;
  if (speedoEl.classList.contains('on') !== on) speedoEl.classList.toggle('on', on);
  if (!on) return;
  const p = world.p, kmh = String(Math.round(Math.abs(p.v) * 3.6)), g = p.gear === 0 ? 'R' : String(p.gear || 1);
  if (cpt.v.textContent !== kmh) cpt.v.textContent = kmh;
  if (cpt.g.textContent !== g) cpt.g.textContent = g;
  // the rpm you hear (same computation as the engine sound): it revs freely when accelerating at a standstill, dips on a gear change,
  // and follows the gearbox otherwise. So the needle is right on the dial's numbers (0 to 7,000), idle at 900 included.
  const gas = input.gas || 0, targetVal = Math.min(RPM_MAX, Math.abs(p.v) < 0.8 ? 880 + gas * 2600 : (p.rpm || 900) + gas * 120);
  cpt.rpm += (targetVal - cpt.rpm) * (1 - Math.exp(-dt * (targetVal < cpt.rpm ? (p.shiftT > 0 ? 16 : 7) : 11)));
  const k = Math.max(0, Math.min(1, cpt.rpm / RPM_MAX));
  cpt.r.style.strokeDasharray = `${(k * 100).toFixed(1)} 100`; speedoEl.classList.toggle('rouge', cpt.rpm > 6000);
  speedoEl.classList.toggle('shift', p.shiftT > 0);
}
// <<< GEARBOX

// >>> pause MENU: modes, daily challenge, gallery, settings
const menu = new Menu({ cfg, visible: HUD, host: {
  mode: () => (daily.active ? '' : mode),
  setMode: (m) => setMode(m),
  dailyInfo: () => daily.info(),
  startDaily: () => withBreak(startDaily), quitDaily: () => { quitDaily(); setMode(modeLibre); },      // (PORTALS: an ad break first)
  shareDaily: () => daily.shareIt(),
  unlocks,      // UNLOCKS: the garage shows what is earned
  dailyTop: () => score.leaderboard(true, daily.boardOfDay()),
  photo: () => photo.toggle(true),
  top: () => score.leaderboard(true),
  party: () => party.ouvrir(),
  lecon: () => { if (daily.active) quitDaily(); setMode('crash'); tuto.startIt(); },
  gallery: (el) => replay.gallery(el),
  blocked: () => photo.on || replay.isOpen,
  titleOn: () => !!(title && title.on),
  toTitle: () => { if (title) title.reopen(); },      // TITLE: "Title screen" in the pause menu
  hasTitle: () => !!title,      // TITLE: the menu opened from the title screen says Back
  garageSpin: (dx) => { garYaw += dx * 0.012; },      // GARAGE: a drag turns the car
  escape: () => {
    if (replay.isOpen) { replay.close(); return true; }
    if (photo.on) { photo.toggle(false); return true; }
    if (party.isOpen && !party.on) { party.close(); return true; }
    return daily.resultInfo || daily.countdown > 0 || party.isOpen;
  },
} });
const paused = () => menu.open || photo.on || replay.isOpen || daily.countdown > 0 || daily.resultInfo || party.isOpen || portalAdOn();      // (PORTALS: an ad break)
menu.onOpen = (on) => { if (on && tuto.on) tuto.g.menu = true; };
let pauseVue = false, pausedN = 0, pausedDirty = true;
cfg.onChange(() => { pausedDirty = true; });      // PERFORMANCE: a setting changed under the menu: redraw now
if (daily.chip) daily.chip.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); menu.toggle(true, 'play'); });
daily.updateChip(NOMS[mode]);
applySettings(cfg.s);
// <<< MENU
resize();
initEnv();
world.build(0);
uploadWorld();
cam.heading = world.road.at(world.p.s, tA).th;
window.game = { backend: BACKEND, world, cam, gl, T, get time() { return time; }, input, LENS };
window.game.lent = slowGuard; window.game.renderer = renderer; window.game.timeOfDay = timeOfDay; window.game.weather = weather; window.game.applySky = applySky; Object.defineProperty(window.game, 'ciel', { get: () => ciel });      // SLOW (tests)
// >>> CRASH
window.game.crash = crash;
window.game.score = score;
window.game.sound = sound;
window.game.pietons = pietons;
// <<< CRASH
window.game.smash = smash;       // SMASH
window.game.cfg = cfg; window.game.env = ENV; window.game.menu = menu; window.game.daily = daily; window.game.replay = replay; window.game.photo = photo; window.game.setMode = (m) => setMode(m); window.game.dares = dares; window.game.heat = heat; window.game.tuto = tuto; window.game.party = party; window.game.fantome = fantome; window.game.startDaily = startDaily;       // SETTINGS, MODES
window.game.demo = demo; window.game.newRace = newRace;         // DEMO
if (CAP) {
  window.__frame = (ms) => { tick(ms / 1000); };
  window.__shot = (q = 0.92) => canvas.toDataURL('image/jpeg', q);
  window.__ready = true;
} else requestAnimationFrame(loop);
// >>> TITLE the title screen: the menu once the world is drawn and the car is in, then Play → sound → the game
if (TITLE_ON) {
  const modeAtStart = modeLibre;
  title = new Title({ isTouch, host: {
    mode: () => modeAtStart,
    dailyInfo: () => daily.info(),
    challenge: () => (challenge.pending ? { name: challenge.pending.name, text: `${challenge.pending.mode === 'nearmiss' ? 'Near Miss' : 'Crash'} · ${challenge.pending.lengthSec} s · ${challenge.pending.pts.toLocaleString('en-US')}` } : null),
    openMenu: (tab) => menu.toggle(true, tab),
    begin: () => { demo.idle = -1e9; demoStop(); sound.start(); askTilt(); },      // (the demo doesn't come back during the loading screen)      // (in the click itself: the browser lets the sound start)
    graphicsReady: () => !!P.car.ok,      // LOADING: the cars' shader
    soundProgress: () => ({ done: sound.loadDone || 0, total: sound.loadN || 0, ready: !!sound.pret, failed: !sound.ctx || !!sound.loadFail }),
    back: () => {      // TITLE: back from the pause menu: the run ends, the demo car drives behind the menu again
      if (daily.active) quitDaily();
      if (party.isOpen) party.close?.();
      userActive = false; demo.idle = DEMO_IDLE; demoStart();
    },
    go: (what, chosen) => {
      demoStop(); demo.idle = 0; userActive = true; hintTimer = 3.5;
      if (what === 'daily') { withBreak(startDaily); return; }
      setMode(chosen || modeAtStart);
      if (what === 'party') { party.ouvrir(); return; }
      if (challenge.pending) challenge.intro(startChallenge, () => {});
    },
  } });
  title.setProgress(0.45, 'Building the boulevard…');
  const firstDrawn = new Promise((ok) => { if (firstFrame) ok(); else onFirstFrame = ok; });
  firstDrawn.then(() => { title.setProgress(0.7, 'Starting the engine…'); demo.idle = DEMO_IDLE; });      // the demo car drives behind the menu
  Promise.all([firstDrawn, Promise.race([heroLoad.catch(() => {}), new Promise((ok) => setTimeout(ok, 8000))])]).then(() => title.showMenu());
}
// <<< TITLE
// PORTALS: the game is loaded once its first frames are drawn
if (onPortal) requestAnimationFrame(() => requestAnimationFrame(() => portalLoaded()));
if (onPortal) portalMuteWatch((m) => sound.setMuted(m));      // PORTALS: the portal's mute switch

// --- BOOTH: reports activity to the booth shell (so it doesn't change screen while someone is playing) ---
if (FRAMED) {
  let lastAct = 0; const act = () => { const n = performance.now(); if (n - lastAct > 1000) { lastAct = n; window.parent.postMessage({ type: 'booth:activity' }, '*'); } };
  ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'].forEach(ev => addEventListener(ev, act, { passive: true }));
  setInterval(() => { try { for (const g of navigator.getGamepads?.() || []) if (g && (g.buttons.some(b => b.pressed || b.value > 0.2) || g.axes.some(a => Math.abs(a) > 0.25))) { act(); break; } } catch (e) {} }, 250);
}
