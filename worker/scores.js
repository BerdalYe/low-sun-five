// Low Sun : classement mondial (Worker Cloudflare + base D1). Une ligne par joueur : son meilleur score.
//   GET  /api/scores?board=crash&pid=…           → { top: [{ n, s, c, t, moi? }, …] }   (100 meilleurs ; moi : la ligne de ce joueur)
//   POST /api/scores  { n, s, c, board, pid }    → { top, rang, moi }   (rang : place de cette partie si c'est son record, sinon null ;
//                                                                         moi : place actuelle du joueur, ou null hors du top)
// Un joueur, c'est l'identifiant aléatoire gardé par le jeu sur l'appareil (pid) ; sans lui, son pseudo. L'identifiant n'est jamais renvoyé.
// Classements : crash (par défaut, celui de toujours), nearmiss, daily-AAAA-MM-JJ (défi du jour, effacé après quatre jours).
// PÉRIODES crash et nearmiss ont aussi leur meilleur du jour, du mois et de l'année (heure UTC) : GET …&period=day|month|year.
// Chaque partie envoyée compte dans les quatre (toujours, année, mois, jour), une ligne par joueur dans chacun.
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

// PÉRIODES le classement d'une période en cours : crash@d2026-12-04, crash@m2026-12, crash@y2026
const periode = (b, p, now = Date.now()) => {
  const iso = new Date(now).toISOString();
  return p === 'day' ? `${b}@d${iso.slice(0, 10)}` : p === 'month' ? `${b}@m${iso.slice(0, 7)}` : p === 'year' ? `${b}@y${iso.slice(0, 4)}` : b;
};
const periodes = (b, now) => (b === 'crash' || b === 'nearmiss' ? ['day', 'month', 'year'].map((p) => periode(b, p, now)) : []);

// le joueur : « p:<identifiant de l'appareil> », ou « n:<pseudo en minuscules> » pour un ancien jeu sans identifiant
const quiDe = (pid, n) => (/^[A-Za-z0-9_-]{12,40}$/.test(pid || '') ? 'p:' + pid : 'n:' + String(n).toLowerCase());

// tables (une fois par instance) ; mise à niveau d'une ancienne base : colonne « qui », puis une seule ligne par joueur (la meilleure)
let pret = null;
function preparer(db) {
  return pret || (pret = (async () => {
    await db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, n TEXT NOT NULL, s INTEGER NOT NULL, c INTEGER NOT NULL, t INTEGER NOT NULL, qui TEXT)'),
      db.prepare('CREATE INDEX IF NOT EXISTS scores_board ON scores (board, s DESC, t ASC)'),
      db.prepare('CREATE TABLE IF NOT EXISTS rl (ip TEXT PRIMARY KEY, t INTEGER NOT NULL)'),
    ]);
    try { await db.prepare('ALTER TABLE scores ADD COLUMN qui TEXT').run(); } catch { /* déjà là */ }
    await db.batch([
      db.prepare("UPDATE scores SET qui = 'n:' || lower(n) WHERE qui IS NULL"),
      db.prepare('DELETE FROM scores WHERE id NOT IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY board, qui ORDER BY s DESC, t ASC) AS r FROM scores) WHERE r = 1)'),
      db.prepare('CREATE INDEX IF NOT EXISTS scores_qui ON scores (board, qui)'),
    ]);
  })().catch((e) => { pret = null; throw e; }));
}

const lireTop = async (db, b, qui) => ((await db.prepare('SELECT n, s, c, t, (qui = ?2) AS moi FROM scores WHERE board = ?1 ORDER BY s DESC, t ASC LIMIT ?3').bind(b, qui || '', TOP).all()).results || [])
  .map(({ moi, ...x }) => (moi ? { ...x, moi: 1 } : x));
const place = async (db, b, s, t) => (await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE board = ?1 AND (s > ?2 OR (s = ?2 AND t < ?3))').bind(b, s, t).first()).k + 1;

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'leaderboard storage is not configured' }, 503);
  const q = new URL(request.url).searchParams, b0 = classement(q.get('board')), per = q.get('period');
  if (!b0) return json({ error: 'unknown board' }, 400);
  const b = (b0 === 'crash' || b0 === 'nearmiss') && ['day', 'month', 'year'].includes(per) ? periode(b0, per) : b0;      // PÉRIODES
  const pid = q.get('pid'), qui = /^[A-Za-z0-9_-]{12,40}$/.test(pid || '') ? 'p:' + pid : '';
  try { await preparer(env.DB); return json({ top: await lireTop(env.DB, b, qui) }); } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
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
    const qui = quiDe(body.pid, n);
    const enregistrer = async (b) => {
      // un joueur qui vient de recevoir son identifiant reprend la ligne de son ancien pseudo
      if (qui.startsWith('p:')) await db.prepare('UPDATE scores SET qui = ?1 WHERE board = ?2 AND qui = ?3 AND NOT EXISTS (SELECT 1 FROM scores WHERE board = ?2 AND qui = ?1)').bind(qui, b, 'n:' + n.toLowerCase()).run();
      const avant = await db.prepare('SELECT id, s, t FROM scores WHERE board = ? AND qui = ? ORDER BY s DESC LIMIT 1').bind(b, qui).first();
      let rang = null, moi = null;
      if (avant && avant.s >= s) {
        // pas de record : sa ligne reste, avec son pseudo du moment
        await db.prepare('UPDATE scores SET n = ? WHERE id = ?').bind(n, avant.id).run();
        moi = await place(db, b, avant.s, avant.t);
      } else {
        // record : sa nouvelle ligne remplace l'ancienne ; on ne garde que les 100 meilleurs de ce classement
        await db.batch([
          db.prepare('DELETE FROM scores WHERE board = ? AND qui = ?').bind(b, qui),
          db.prepare('INSERT INTO scores (board, n, s, c, t, qui) VALUES (?, ?, ?, ?, ?, ?)').bind(b, n, s, c, now, qui),
          db.prepare('DELETE FROM scores WHERE board = ?1 AND id NOT IN (SELECT id FROM scores WHERE board = ?1 ORDER BY s DESC, t ASC LIMIT ?2)').bind(b, TOP),
        ]);
        const reste = await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE board = ? AND qui = ?').bind(b, qui).first();
        if (reste && reste.k) moi = rang = await place(db, b, s, now);
      }
      if (moi && moi > TOP) moi = null;
      return { rang, moi };
    };
    const { rang, moi } = await enregistrer(b);
    for (const bp of periodes(b, now)) await enregistrer(bp);      // PÉRIODES : la même partie compte pour le jour, le mois et l'année
    // ménage de temps en temps : vieux défis du jour, vieilles adresses
    if (Math.random() < 0.05) await db.batch([db.prepare("DELETE FROM scores WHERE board LIKE 'daily-%' AND t < ?").bind(now - 4 * JOUR), db.prepare('DELETE FROM rl WHERE t < ?').bind(now - 60000),
      db.prepare("DELETE FROM scores WHERE board LIKE '%@d%' AND t < ?").bind(now - 3 * JOUR), db.prepare("DELETE FROM scores WHERE board LIKE '%@m%' AND t < ?").bind(now - 70 * JOUR),
      db.prepare("DELETE FROM scores WHERE board LIKE '%@y%' AND t < ?").bind(now - 800 * JOUR)]);      // PÉRIODES : vieux jours, vieux mois, vieilles années
    return json({ top: await lireTop(db, b, qui), rang, moi });
  } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
}
