// Low Sun: languages. The game is written in English; this puts the player's language on screen.
// It watches the page: every piece of text (and the aria-label / title / placeholder attributes) that matches an English
// entry of the language's table is replaced. Entries with {0}, {1}… are patterns, for text with a number or a name in it.
// Anything missing from a table simply stays in English. Text drawn on a canvas (share picture, replay label) calls tr().
// Tables: src/lang/<code>.js, one object { English: translation }; only the chosen language is downloaded.

export const LANGS = [['auto', 'Auto'], ['en', 'English'], ['es', 'Español'], ['pt', 'Português'], ['de', 'Deutsch'], ['fr', 'Français'], ['tr', 'Türkçe']];
const CODES = ['en', 'es', 'pt', 'de', 'fr', 'tr'];

// the setting (Settings → Comfort → Language), or else the browser's first language we have, or else English
function chooseLang() {
  let set = 'auto';
  try { set = (JSON.parse(localStorage.getItem('lowsun.reglages.v2') || '{}') || {}).lang || 'auto'; } catch { /* auto */ }
  const q = new URLSearchParams(location.search).get('lang');      // ?lang=de (tests)
  if (q && CODES.includes(q)) return q;
  if (CODES.includes(set)) return set;
  for (const l of navigator.languages || [navigator.language || 'en']) { const c = String(l).slice(0, 2).toLowerCase(); if (CODES.includes(c)) return c; }
  return 'en';
}
export const lang = chooseLang();

const exact = new Map(), patterns = [], every = new Map();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function build(T) {
  for (const [en, out] of Object.entries(T)) {
    if (!out || out === en) continue;
    every.set(en, out);
    if (/\{\d\}/.test(en)) patterns.push([new RegExp('^' + escRe(en).replace(/\\\{(\d)\\\}/g, '(.+?)') + '$'), out, (en.match(/\{\d\}/g) || []).map((m) => +m[1])]);
    else exact.set(en, out);
  }
}
function lookup(t) {
  const r = exact.get(t);
  if (r !== undefined) return r;
  // a line made of parts joined by " · " (the score's details, the help lines): each part on its own
  if (t.includes(' · ')) {
    const parts = t.split(' · '); let any = false;
    const out = parts.map((p) => { const x = p ? lookup1(p) : undefined; if (x !== undefined) { any = true; return x; } return p; });
    if (any) return out.join(' · ');
  }
  return lookup1(t);
}
function lookup1(t) {
  const r = exact.get(t);
  if (r !== undefined) return r;
  for (const [re, out, order] of patterns) {
    const m = re.exec(t);
    if (m) { const v = {}; order.forEach((n, i) => { v[n] = m[i + 1]; }); return out.replace(/\{(\d)\}/g, (_, n) => (v[n] !== undefined ? v[n] : '')); }
  }
  return undefined;
}

// for text the code draws itself: tr('Can you beat it?'), tr('LOW SUN DAILY #{0}', 12)
export function tr(en, ...vars) {
  const r = (lang === 'en' ? undefined : every.get(en)) ?? en;
  return r.replace(/\{(\d)\}/g, (_, n) => (vars[+n] !== undefined ? vars[+n] : ''));
}

// ---------- the page ----------
const SKIP = new Set(['SCRIPT', 'STYLE', 'CANVAS', 'VIDEO', 'svg', 'CODE', 'INPUT', 'TEXTAREA']);
const ATTRS = ['aria-label', 'title', 'placeholder'];
function swapText(node) {
  const s = node.data;
  if (!/[A-Za-z]{2}/.test(s)) return;
  const t = s.replace(/\s+/g, ' ').trim();
  const r = lookup(t);
  if (r === undefined || r === t) return;
  node.data = s.match(/^\s*/)[0] + r + s.match(/\s*$/)[0];
}
function swapAttrs(el) {
  for (const a of ATTRS) { const v = el.getAttribute && el.getAttribute(a); if (v) { const r = lookup(v.trim()); if (r !== undefined && r !== v) el.setAttribute(a, r); } }
}
function walk(root) {
  if (root.nodeType === 3) { if (!root.parentElement || !SKIP.has(root.parentElement.tagName)) swapText(root); return; }
  if (root.nodeType !== 1 || SKIP.has(root.tagName) || root.id === 'speedo' || root.id === 'fps') return;
  swapAttrs(root);
  for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
}

export async function startLang() {
  document.documentElement.lang = lang;
  if (lang === 'en') return;
  try { build((await import(`./lang/${lang}.js`)).default); } catch (e) { console.warn('language ' + lang + ': ' + e); return; }
  walk(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') { if (!m.target.parentElement || !SKIP.has(m.target.parentElement.tagName)) swapText(m.target); }
      else if (m.type === 'attributes') swapAttrs(m.target);
      else for (const n of m.addedNodes) walk(n);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
await startLang();
