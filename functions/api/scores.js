// Low Sun : classement mondial pour Cloudflare Pages (Pages Function + base D1). Même contrat que api/scores.js (version Vercel) :
//   GET  /api/scores?board=crash            → { top: [{ n, s, c, t }, …] }   (100 meilleurs, du premier au centième)
//   POST /api/scores  { n, s, c, board }    → { top, rang }                (rang : 1 à 100, ou null hors du top)
// Classements : crash (par défaut, celui de toujours), nearmiss, daily-AAAA-MM-JJ (défi du jour, effacé après quatre jours).
// Liaison : une base D1 nommée DB (wrangler.toml, ou Settings → Bindings du projet Pages). Les tables se créent seules ; les classements partent de zéro.

const TOP = 100, JOUR = 86400000;
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// nom du classement demandé ; un défi du jour n'est accepté que pour hier, aujourd'hui ou demain (fuseaux horaires)
function classement(b) {
  if (!b || b === 'crash') return 'crash';
  if (b === 'nearmiss') return 'nearmiss';
  const m = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(b);
  if (m) {
    const t = Date.parse(m[1] + 'T00:00:00Z');
    if (Number.isFinite(t) && Math.abs(t + JOUR / 2 - Date.now()) < 2 * JOUR) return b;
  }
  return null;
}

// tables (une fois par instance)
let pret = null;
function preparer(db) {
  return pret || (pret = (async () => {
    await db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, n TEXT NOT NULL, s INTEGER NOT NULL, c INTEGER NOT NULL, t INTEGER NOT NULL)'),
      db.prepare('CREATE INDEX IF NOT EXISTS scores_board ON scores (board, s DESC, t ASC)'),
      db.prepare('CREATE TABLE IF NOT EXISTS rl (ip TEXT PRIMARY KEY, t INTEGER NOT NULL)'),
    ]);
  })().catch((e) => { pret = null; throw e; }));
}

const lireTop = async (db, b) => (await db.prepare('SELECT n, s, c, t FROM scores WHERE board = ? ORDER BY s DESC, t ASC LIMIT ?').bind(b, TOP).all()).results || [];

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'leaderboard storage is not configured' }, 503);
  const b = classement(new URL(request.url).searchParams.get('board'));
  if (!b) return json({ error: 'unknown board' }, 400);
  try { await preparer(env.DB); return json({ top: await lireTop(env.DB, b) }); } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
}

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  if (!db) return json({ error: 'leaderboard storage is not configured' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const b = classement(body && body.board);
  if (!b) return json({ error: 'unknown board' }, 400);
  // ce que le jeu envoie, nettoyé : pseudo de 2 à 12 caractères simples, score entier positif, nombre de voitures (ou de frôlements)
  let n = String((body && body.n) || '').replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 12);
  if (n.length < 2) n = 'DRIVER';
  const s = Math.round(Number(body && body.s)), c = Math.max(0, Math.min(100000, Math.round(Number(body && body.c) || 0)));
  if (!Number.isFinite(s) || s <= 0 || s > 2e9) return json({ error: 'bad score' }, 400);
  const ip = request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'inconnu', now = Date.now();
  try {
    await preparer(db);
    // pas plus d'une partie toutes les deux secondes par adresse (la ligne n'est mise à jour que si deux secondes ont passé)
    const ok = await db.prepare('INSERT INTO rl (ip, t) VALUES (?, ?) ON CONFLICT (ip) DO UPDATE SET t = excluded.t WHERE excluded.t - rl.t >= 2000 RETURNING t').bind(ip, now).first();
    if (!ok) return json({ error: 'too many requests' }, 429);
    const [ins] = await db.batch([
      db.prepare('INSERT INTO scores (board, n, s, c, t) VALUES (?, ?, ?, ?, ?) RETURNING id').bind(b, n, s, c, now),
      // on ne garde que les 100 meilleurs de ce classement
      db.prepare('DELETE FROM scores WHERE board = ?1 AND id NOT IN (SELECT id FROM scores WHERE board = ?1 ORDER BY s DESC, t ASC LIMIT ?2)').bind(b, TOP),
    ]);
    const id = ins.results && ins.results[0] && ins.results[0].id;
    const reste = await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE id = ?').bind(id).first();
    let rang = null;
    if (reste && reste.k) rang = ((await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE board = ?1 AND (s > ?2 OR (s = ?2 AND t < ?3))').bind(b, s, now).first()).k) + 1;
    // ménage de temps en temps : vieux défis du jour, vieilles adresses
    if (Math.random() < 0.05) await db.batch([db.prepare("DELETE FROM scores WHERE board LIKE 'daily-%' AND t < ?").bind(now - 4 * JOUR), db.prepare('DELETE FROM rl WHERE t < ?').bind(now - 60000)]);
    return json({ top: await lireTop(db, b), rang });
  } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
}
