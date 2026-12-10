// Low Sun: nothing overlaps in the HUD, whatever its size and the phone's orientation.
// - The chosen size is capped on a small screen (otherwise pedals, speedometer and texts don't fit).
// - Passing texts (subtitles, radio, hints) move away from what is fixed (controls, speedometer, score) and from each other:
//   we measure their original place, we shift them (the "translate" property, which adds to their transform) just enough.

export function hudEffective(chosen) {
  const W = innerWidth, H = innerHeight;
  const ceiling = Math.max(0.75, Math.min(W / 335, H / 300));
  return Math.min(chosen, ceiling);
}

const visible = (e) => {
  if (!e) return false;
  const s = getComputedStyle(e);
  if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const overlaps = (a, b, m) => a.left < b.right + m && a.right > b.left - m && a.top < b.bottom + m && a.bottom > b.top - m;

// el moves up (direction -1) or down (+1) until it no longer touches any obstacle, without going higher than "plafond".
// If there is no room: subtitles stay where they are, the radio and hints fade out until there is.
function moveAside(el, obstacles, travelDir, zoom, ceiling, otherwise) {
  if (!el) return;
  if (!el.classList.contains('on')) return;      // (fading out: it keeps its place)
  const r = el.getBoundingClientRect(), dy0 = el._dy || 0;
  const base = { left: r.left, right: r.right, top: r.top - dy0, bottom: r.bottom - dy0 };
  const obs = obstacles.filter((o) => o !== el && visible(o)).map((o) => o.getBoundingClientRect());
  const M = 6;
  if (!travelDir) travelDir = (base.top + base.bottom) / 2 > innerHeight / 2 ? -1 : 1;      // 0: towards the middle of the screen
  let dy = 0, ok = false;
  for (let passes = 0; passes < 8; passes++) {
    const c = { left: base.left, right: base.right, top: base.top + dy, bottom: base.bottom + dy };
    if (c.top < ceiling || c.bottom > innerHeight - 4) break;
    const o = obs.find((b) => overlaps(c, b, M));
    if (!o) { ok = true; break; }
    dy = travelDir < 0 ? o.top - M - base.bottom : o.bottom + M - base.top;
  }
  if (!ok) dy = 0;
  dy = Math.round(dy);
  if (dy !== dy0) { el._dy = dy; el.style.translate = dy ? `0 ${dy / zoom}px` : ''; }
  if (otherwise === 'effacer') el.style.opacity = ok ? '' : '0';
}

// POLICE: the stars box is at the top right, where the speedometer goes up on a phone (Buttons mode).
// We try it in its place, then under the speedometer, then to its left; the first free place wins.
function placeHeat(el, obstacles, zoom) {
  if (!el) return;
  if (!el.classList.contains('on')) { el._wMax = 0; el._hMax = 0; return; }
  const r = el.getBoundingClientRect(), dx0 = el._dx || 0, dy0 = el._dy || 0;
  // its biggest size since it was shown: the text changes length, the chosen place must not jump because of it
  el._wMax = Math.max(el._wMax || 0, r.width); el._hMax = Math.max(el._hMax || 0, r.height);
  const base = { left: r.right - dx0 - el._wMax, right: r.right - dx0, top: r.top - dy0, bottom: r.top - dy0 + el._hMax };
  const obs = obstacles.filter((o) => o !== el && visible(o)).map((o) => o.getBoundingClientRect());
  const sp = document.getElementById('speedo'), M = 6;
  const attempts = [[0, 0]];
  if (visible(sp)) { const q = sp.getBoundingClientRect(); attempts.push([0, q.bottom + M - base.top], [q.left - M - base.right, 0]); }
  const freePlay = ([dx, dy]) => { const c = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy };
    return c.left >= 4 && c.bottom <= innerHeight - 4 && !obs.some((b) => overlaps(c, b, M)); };
  const [dx, dy] = (attempts.find(freePlay) || attempts[attempts.length - 1]).map(Math.round);
  if (dx !== dx0 || dy !== dy0) { el._dx = dx; el._dy = dy; el.style.translate = dx || dy ? `${dx / zoom}px ${dy / zoom}px` : ''; }
}

export function layoutHud(hud) {
  const $ = (s) => document.querySelector(s);
  const fixedOnes = [$('#pave .pv-dir'), $('#pave .pv-ped'), $('#speedo'), $('#resetbtn.on'), $('#score'), $('#radiobtn'), $('#menubtn'), $('#crashbtn'), $('#lookbtn'),
    ...document.querySelectorAll('.hudchip, .hudbtn')].filter(Boolean);
  const sub = $('#sub'), radio = $('#radio'), hint = $('#hint'), tuto = $('#tuto'), score = $('#score');
  // the top of the screen (score, buttons): we don't go higher
  const ceiling = Math.max(4, ...[score, $('#menubtn'), $('#radiobtn')].filter(visible).map((e) => e.getBoundingClientRect().bottom + 4));
  // subtitles first (they matter most), then the radio which also avoids the subtitles, then the hints (towards the middle of the screen)
  const heat = $('#heat');
  placeHeat(heat, fixedOnes, hud);
  if (heat) fixedOnes.push(heat);
  // REPLAY: the instant replay thumbnail, top left on a phone, goes down below what is already there (daily challenge, fps)
  const rt = $('#rtoast');
  if (rt && document.documentElement.classList.contains('touch-ui')) { moveAside(rt, [...fixedOnes, $('#fps')].filter(Boolean), 1, 1, 0, 'rester'); fixedOnes.push(rt); }
  moveAside(sub, fixedOnes, -1, 1, ceiling, 'rester');
  moveAside(radio, [...fixedOnes, sub, tuto].filter(Boolean), -1, hud, ceiling, 'effacer');
  moveAside(hint, [...fixedOnes, sub, radio].filter(Boolean), 0, hud, ceiling, 'effacer');
}
