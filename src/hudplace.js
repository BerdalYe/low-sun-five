// Low Sun : rien ne se recouvre dans le HUD, quelle que soit sa taille et l'orientation du téléphone.
// - La taille choisie est plafonnée sur un petit écran (sinon pédales, compteur et textes n'y tiennent pas).
// - Les textes de passage (sous-titres, radio, aide) s'écartent de ce qui est fixe (commandes, compteur, score) et l'un de l'autre :
//   on mesure leur place d'origine, on les décale (propriété « translate », qui s'ajoute à leur transform) juste assez.

export function hudEffectif(choisi) {
  const W = innerWidth, H = innerHeight;
  const plafond = Math.max(0.75, Math.min(W / 335, H / 300));
  return Math.min(choisi, plafond);
}

const visible = (e) => {
  if (!e) return false;
  const s = getComputedStyle(e);
  if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const croise = (a, b, m) => a.left < b.right + m && a.right > b.left - m && a.top < b.bottom + m && a.bottom > b.top - m;

// el s'écarte vers le haut (sens -1) ou le bas (+1) jusqu'à ne plus toucher aucun obstacle, sans monter plus haut que « plafond ».
// S'il n'y a pas de place : les sous-titres restent où ils sont, la radio et l'aide s'effacent le temps qu'il y en ait.
function ecarter(el, obstacles, sens, zoom, plafond, sinon) {
  if (!el) return;
  if (!el.classList.contains('on')) return;      // (en train de s'effacer : il garde sa place)
  const r = el.getBoundingClientRect(), dy0 = el._dy || 0;
  const base = { left: r.left, right: r.right, top: r.top - dy0, bottom: r.bottom - dy0 };
  const obs = obstacles.filter((o) => o !== el && visible(o)).map((o) => o.getBoundingClientRect());
  const M = 6;
  if (!sens) sens = (base.top + base.bottom) / 2 > innerHeight / 2 ? -1 : 1;      // 0 : vers le milieu de l'écran
  let dy = 0, ok = false;
  for (let passe = 0; passe < 8; passe++) {
    const c = { left: base.left, right: base.right, top: base.top + dy, bottom: base.bottom + dy };
    if (c.top < plafond || c.bottom > innerHeight - 4) break;
    const o = obs.find((b) => croise(c, b, M));
    if (!o) { ok = true; break; }
    dy = sens < 0 ? o.top - M - base.bottom : o.bottom + M - base.top;
  }
  if (!ok) dy = 0;
  dy = Math.round(dy);
  if (dy !== dy0) { el._dy = dy; el.style.translate = dy ? `0 ${dy / zoom}px` : ''; }
  if (sinon === 'effacer') el.style.opacity = ok ? '' : '0';
}

// POLICE : l'encart des étoiles est en haut à droite, là où le compteur monte sur un téléphone (mode Boutons).
// On l'essaie à sa place, puis sous le compteur, puis à sa gauche ; la première place libre gagne.
function placerPolice(el, obstacles, zoom) {
  if (!el) return;
  if (!el.classList.contains('on')) { el._wMax = 0; el._hMax = 0; return; }
  const r = el.getBoundingClientRect(), dx0 = el._dx || 0, dy0 = el._dy || 0;
  // sa plus grande taille depuis qu'il est affiché : le texte change de longueur, la place choisie ne doit pas sauter pour autant
  el._wMax = Math.max(el._wMax || 0, r.width); el._hMax = Math.max(el._hMax || 0, r.height);
  const base = { left: r.right - dx0 - el._wMax, right: r.right - dx0, top: r.top - dy0, bottom: r.top - dy0 + el._hMax };
  const obs = obstacles.filter((o) => o !== el && visible(o)).map((o) => o.getBoundingClientRect());
  const sp = document.getElementById('speedo'), M = 6;
  const essais = [[0, 0]];
  if (visible(sp)) { const q = sp.getBoundingClientRect(); essais.push([0, q.bottom + M - base.top], [q.left - M - base.right, 0]); }
  const libre = ([dx, dy]) => { const c = { left: base.left + dx, right: base.right + dx, top: base.top + dy, bottom: base.bottom + dy };
    return c.left >= 4 && c.bottom <= innerHeight - 4 && !obs.some((b) => croise(c, b, M)); };
  const [dx, dy] = (essais.find(libre) || essais[essais.length - 1]).map(Math.round);
  if (dx !== dx0 || dy !== dy0) { el._dx = dx; el._dy = dy; el.style.translate = dx || dy ? `${dx / zoom}px ${dy / zoom}px` : ''; }
}

export function placerHud(hud) {
  const $ = (s) => document.querySelector(s);
  const fixes = [$('#pave .pv-dir'), $('#pave .pv-ped'), $('#speedo'), $('#resetbtn.on'), $('#score'), $('#radiobtn'), $('#menubtn'), $('#crashbtn'), $('#lookbtn'),
    ...document.querySelectorAll('.hudchip, .hudbtn')].filter(Boolean);
  const sub = $('#sub'), radio = $('#radio'), hint = $('#hint'), tuto = $('#tuto'), score = $('#score');
  // le haut de l'écran (score, boutons) : on ne monte pas plus haut
  const plafond = Math.max(4, ...[score, $('#menubtn'), $('#radiobtn')].filter(visible).map((e) => e.getBoundingClientRect().bottom + 4));
  // les sous-titres d'abord (ils comptent le plus), puis la radio qui évite aussi les sous-titres, puis l'aide (vers le milieu de l'écran)
  const heat = $('#heat');
  placerPolice(heat, fixes, hud);
  if (heat) fixes.push(heat);
  // REPLAY : la vignette du replay instantané, en haut à gauche sur un téléphone, descend sous ce qui est déjà là (défi du jour, images/s)
  const rt = $('#rtoast');
  if (rt && document.documentElement.classList.contains('touch-ui')) { ecarter(rt, [...fixes, $('#fps')].filter(Boolean), 1, 1, 0, 'rester'); fixes.push(rt); }
  ecarter(sub, fixes, -1, 1, plafond, 'rester');
  ecarter(radio, [...fixes, sub, tuto].filter(Boolean), -1, hud, plafond, 'effacer');
  ecarter(hint, [...fixes, sub, radio].filter(Boolean), 0, hud, plafond, 'effacer');
}
