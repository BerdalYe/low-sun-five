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

// load and decode one hour before it is ever shown: decoding a 1600 px picture mid-animation was the stutter on load
const load = (i) => {
  const img = layers[i];
  if (img.ready) return img.ready;
  if (!img.getAttribute('src')) img.src = `img/tod-${img.dataset.tod}-${size}.webp`;
  img.ready = (img.decode ? img.decode() : new Promise((ok) => { img.onload = ok; })).catch(() => {});
  return img.ready;
};
// the other hours come in one at a time, when the browser is idle
const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
let all = false;
const loadAll = () => {
  if (all) return; all = true;
  const rest = [0, 1, 5, 6].filter((i) => !layers[i].ready);
  const next = () => { const i = rest.shift(); if (i !== undefined) idle(() => load(i).then(next)); };
  next();
};

// the lower hour is fully shown, the next one fades in over it
function show(v) {
  const base = Math.min(5, Math.floor(v)), f = v - base;
  layers.forEach((img, i) => { img.style.opacity = i === base ? 1 : i === base + 1 ? f : (v >= 6 && i === 6 ? 1 : 0); });
  const near = Math.round(v);
  out.textContent = NAMES[near]; slider.setAttribute('aria-valuetext', NAMES[near]);
  hours.forEach((li, i) => li.classList.toggle('on', i === near));
}

let anim = 0;
const need = (v) => { const i = Math.min(5, Math.floor(v)); load(i); load(i + 1); };      // dragged ahead of the idle loading: fetch these two now
slider.addEventListener('input', () => { cancelAnimationFrame(anim); need(+slider.value); show(+slider.value); loadAll(); });
slider.addEventListener('keydown', (e) => {      // arrow keys step a whole hour
  const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
  if (d === undefined) return;
  e.preventDefault(); cancelAnimationFrame(anim);
  slider.value = Math.max(0, Math.min(6, Math.round(+slider.value) + d)); need(+slider.value); show(+slider.value); loadAll();
});

// one orchestrated moment: the sun sinks from noon to sunset as the page opens
(async () => {
  await load(2); show(2);
  await Promise.all([load(3), load(4)]);
  if (calm) { slider.value = 4; show(4); loadAll(); return; }
  const from = 2, to = 4, dur = 2600;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  let t0 = 0;
  const step = (t) => {
    if (!t0) t0 = t;      // the clock starts on the first frame (starting it earlier made the sun jump ahead)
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

// ---------- world top 5, live from the game's leaderboard (hidden if it can't be reached) ----------
const topBox = document.querySelector('.top');
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const showTop = () => fetch('api/scores?board=crash').then((r) => (r.ok ? r.json() : null)).then((j) => {
  const L = j && Array.isArray(j.top) ? j.top.slice(0, 5) : [];
  if (!L.length) return;
  const ol = topBox.querySelector('.top-list');
  for (const x of L) {
    const li = document.createElement('li'), n = document.createElement('span'), s = document.createElement('b');
    n.textContent = x.n; s.textContent = `${fmt(x.s)} pts`;
    li.append(n, s); ol.append(li);
  }
  topBox.hidden = false;
}).catch(() => {});
new IntersectionObserver((es, o) => { if (es[0].isIntersecting) { o.disconnect(); showTop(); } }, { rootMargin: '600px' }).observe(document.querySelector('.modes'));

// ---------- what's new: the game's own latest update note ----------
const news = document.querySelector('.news');
new IntersectionObserver((es, o) => {
  if (!es[0].isIntersecting) return; o.disconnect();
  import('./game/src/notes.js').then(({ UPDATES }) => {
    const u = UPDATES && UPDATES[0]; if (!u) return;
    news.querySelector('.news-date').textContent = u.date;
    news.querySelector('.news-title').textContent = u.title;
    const ul = news.querySelector('.news-items');
    for (const t of u.items.slice(0, 4)) { const li = document.createElement('li'); li.textContent = t; ul.append(li); }
    news.hidden = false;
  }).catch(() => {});
}, { rootMargin: '800px' }).observe(document.querySelector('.anywhere'));
