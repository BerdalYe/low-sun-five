// Low Sun website: drag the sun across the hero, hear Murphy's lines, try the paint colours.

const small = matchMedia('(max-width: 960px)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const size = small ? 960 : 1600;

// ---------- the hero: the same spot at seven times of day ----------
const NAMES = ['Dawn', 'Morning', 'Noon', 'Afternoon', 'Sunset', 'Dusk', 'Night'];
const layers = [...document.querySelectorAll('.hero-scene img')];
const slider = document.getElementById('sun');
const out = document.getElementById('sun-out');
const hours = [...document.querySelectorAll('.hours li')];

// each label sits under the sun's centre at that hour (the thumb is 34 px wide)
hours.forEach((li, i) => { li.style.left = `calc(17px + (100% - 34px) * ${i / 6})`; });

const load = (i) => new Promise((ok) => {
  const img = layers[i];
  if (img.dataset.ready) return ok();
  img.onload = () => { img.dataset.ready = '1'; ok(); };
  img.onerror = ok;
  img.src = `img/tod-${img.dataset.tod}-${size}.webp`;
});

// the lower hour is fully shown, the next one fades in over it
function show(v) {
  const base = Math.min(5, Math.floor(v)), f = v - base;
  layers.forEach((img, i) => { img.style.opacity = i === base ? 1 : i === base + 1 ? f : (v >= 6 && i === 6 ? 1 : 0); });
  const near = Math.round(v);
  out.textContent = NAMES[near];
  hours.forEach((li, i) => li.classList.toggle('on', i === near));
}

let anim = 0;
slider.addEventListener('input', () => { cancelAnimationFrame(anim); show(+slider.value); loadAll(); });
slider.addEventListener('keydown', (e) => {      // arrow keys step a whole hour
  const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
  if (d === undefined) return;
  e.preventDefault(); cancelAnimationFrame(anim);
  slider.value = Math.max(0, Math.min(6, Math.round(+slider.value) + d)); show(+slider.value); loadAll();
});
let all = false;
const loadAll = () => { if (!all) { all = true; layers.forEach((_, i) => load(i)); } };

// one orchestrated moment: the sun sinks from noon to sunset as the page opens
(async () => {
  await load(2); show(2);
  await Promise.all([load(3), load(4)]);
  if (calm) { slider.value = 4; show(4); loadAll(); return; }
  const t0 = performance.now(), from = 2, to = 4, dur = 2600;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), v = from + (to - from) * ease(k);
    slider.value = v; show(v);
    if (k < 1) anim = requestAnimationFrame(step); else loadAll();
  };
  setTimeout(() => { anim = requestAnimationFrame(step); }, 500);
})();

// ---------- the top bar turns solid once the hero has scrolled away ----------
const bar = document.querySelector('.bar');
new IntersectionObserver(([e]) => bar.classList.toggle('solid', !e.isIntersecting), { rootMargin: '-80px 0px 0px 0px' })
  .observe(document.querySelector('.hero-copy'));

// ---------- Murphy: tap a line to hear the recording from the game ----------
const voice = new Audio();
let playing = null;
const stopVoice = () => { if (playing) playing.setAttribute('aria-pressed', 'false'); playing = null; };
voice.addEventListener('ended', stopVoice);
for (const b of document.querySelectorAll('[data-voice]')) {
  b.setAttribute('aria-pressed', 'false');
  b.addEventListener('click', () => {
    const same = playing === b;
    voice.pause(); stopVoice();
    if (same) return;
    voice.src = b.dataset.voice; voice.currentTime = 0;
    voice.play().then(() => { playing = b; b.setAttribute('aria-pressed', 'true'); }, stopVoice);
  });
}

// ---------- garage: swap the coupé's paint ----------
const car = document.getElementById('car');
const swatchName = document.querySelector('.swatch-name');
const swatches = [...document.querySelectorAll('[data-car]')];
const pre = new Set();
const preload = (k) => { if (pre.has(k)) return; pre.add(k); new Image().src = `img/car-${k}-${size}.webp`; };
function pick(b) {
  const k = b.dataset.car;
  swatches.forEach((s) => { s.setAttribute('aria-checked', s === b ? 'true' : 'false'); s.tabIndex = s === b ? 0 : -1; });
  swatchName.textContent = b.getAttribute('aria-label');
  car.classList.add('swap');
  const next = new Image();
  next.onload = () => {
    car.srcset = `img/car-${k}-960.webp 960w, img/car-${k}-1600.webp 1600w`;
    car.src = `img/car-${k}-1600.webp`;
    car.alt = `The coupé in ${b.getAttribute('aria-label').toLowerCase()}, driving towards the camera`;
    car.classList.remove('swap');
  };
  next.src = `img/car-${k}-${size}.webp`;
}
swatches.forEach((b, i) => {
  b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1;
  b.addEventListener('click', () => pick(b));
  b.addEventListener('pointerenter', () => preload(b.dataset.car));
  b.addEventListener('focus', () => preload(b.dataset.car));
  b.addEventListener('keydown', (e) => {      // arrow keys move through the radio group
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (d === undefined) return;
    e.preventDefault();
    const n = swatches[(i + d + swatches.length) % swatches.length];
    n.focus(); pick(n);
  });
});
