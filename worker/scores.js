// Low Sun: world leaderboard (Cloudflare Worker + D1 database). One row per player: their best score.
//   GET  /api/scores?board=crash&pid=…           → { top: [{ n, s, c, t, moi? }, …] }   (100 best; moi: this player's row)
//   POST /api/scores  { n, s, c, board, pid }    → { top, rang, moi }   (rang: rank of this game if it is their record, otherwise null;
//                                                                         moi: the player's current rank, or null outside the top)
// A player is the random id the game keeps on the device (pid); without it, their nickname. The id is never sent back.
// Leaderboards: crash (default, the all-time one), nearmiss, daily-YYYY-MM-DD (daily challenge, deleted after four days).
// PERIODS crash and nearmiss also have their best of the day, the month and the year (UTC): GET …&period=day|month|year.
// Each game sent counts in all four (all time, year, month, day), one row per player in each.
// Binding: a D1 database named DB (wrangler.toml, or Settings → Bindings of the Pages project). The tables create themselves; the leaderboards start from zero.

const TOP = 100, DAY = 86400000;
// PORTALS: the game also runs on other sites (game portals), which call these leaderboards from their own address.
// Anyone may read and send (no cookie, no login: nothing to protect beyond the checks below).
export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });

// CHECKS: what a real game can score. Real crash runs: up to ~75,000 points per wrecked car (2.4 million with 76 cars);
// near misses score far less. The limits leave a wide margin above that; past them the score is refused, not trimmed.
const LIMITS = { crash: { perCar: 400000, base: 400000, max: 60e6, cars: 3000 }, nearmiss: { perCar: 60000, base: 60000, max: 12e6, cars: 3000 } };
function plausible(b, s, c) {
  const L = b.startsWith('nearmiss') ? LIMITS.nearmiss : LIMITS.crash;      // (a daily board can be either mode: crash limits, the looser)
  return c <= L.cars && s <= L.max && s <= L.base + c * L.perCar;
}

// name of the requested leaderboard; a daily challenge is only accepted for yesterday, today or tomorrow (time zones)
function boardName(b) {
  if (!b || b === 'crash') return 'crash';
  if (b === 'nearmiss') return 'nearmiss';
  const m = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(b);
  if (m) {
    const t = Date.parse(m[1] + 'T00:00:00Z');
    if (Number.isFinite(t) && Math.abs(t + DAY / 2 - Date.now()) < 2 * DAY) return b;
  }
  return null;
}

// PERIODS the leaderboard of a current period: crash@d2026-12-04, crash@m2026-12, crash@y2026
const periodBoard = (b, p, now = Date.now()) => {
  const iso = new Date(now).toISOString();
  return p === 'day' ? `${b}@d${iso.slice(0, 10)}` : p === 'month' ? `${b}@m${iso.slice(0, 7)}` : p === 'year' ? `${b}@y${iso.slice(0, 4)}` : b;
};
const periodBoards = (b, now) => (b === 'crash' || b === 'nearmiss' ? ['day', 'month', 'year'].map((p) => periodBoard(b, p, now)) : []);

// the player: "p:<device id>", or "n:<lowercase nickname>" for an old game without an id
const whoOf = (pid, n) => (/^[A-Za-z0-9_-]{12,40}$/.test(pid || '') ? 'p:' + pid : 'n:' + String(n).toLowerCase());

// tables (once per instance); upgrading an old database: column "qui", then a single row per player (the best)
let ready = null;
function prepareDb(db) {
  return ready || (ready = (async () => {
    await db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS scores (id INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, n TEXT NOT NULL, s INTEGER NOT NULL, c INTEGER NOT NULL, t INTEGER NOT NULL, qui TEXT)'),
      db.prepare('CREATE INDEX IF NOT EXISTS scores_board ON scores (board, s DESC, t ASC)'),
      db.prepare('CREATE TABLE IF NOT EXISTS rl (ip TEXT PRIMARY KEY, t INTEGER NOT NULL)'),
    ]);
    try { await db.prepare('ALTER TABLE scores ADD COLUMN qui TEXT').run(); } catch { /* already there */ }
    await db.batch([
      db.prepare("UPDATE scores SET qui = 'n:' || lower(n) WHERE qui IS NULL"),
      db.prepare('DELETE FROM scores WHERE id NOT IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY board, qui ORDER BY s DESC, t ASC) AS r FROM scores) WHERE r = 1)'),
      db.prepare('CREATE INDEX IF NOT EXISTS scores_qui ON scores (board, qui)'),
    ]);
  })().catch((e) => { ready = null; throw e; }));
}

const readTop = async (db, b, who) => ((await db.prepare('SELECT n, s, c, t, (qui = ?2) AS moi FROM scores WHERE board = ?1 ORDER BY s DESC, t ASC LIMIT ?3').bind(b, who || '', TOP).all()).results || [])
  .map(({ moi: mine, ...x }) => (mine ? { ...x, moi: 1 } : x));      // (moi: the SQL column and the API field)
const rankOf = async (db, b, s, t) => (await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE board = ?1 AND (s > ?2 OR (s = ?2 AND t < ?3))').bind(b, s, t).first()).k + 1;

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: 'leaderboard storage is not configured' }, 503);
  const q = new URL(request.url).searchParams, b0 = boardName(q.get('board')), per = q.get('period');
  if (!b0) return json({ error: 'unknown board' }, 400);
  const b = (b0 === 'crash' || b0 === 'nearmiss') && ['day', 'month', 'year'].includes(per) ? periodBoard(b0, per) : b0;      // PERIODS
  const pid = q.get('pid'), who = /^[A-Za-z0-9_-]{12,40}$/.test(pid || '') ? 'p:' + pid : '';
  try { await prepareDb(env.DB); return json({ top: await readTop(env.DB, b, who) }); } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
}

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  if (!db) return json({ error: 'leaderboard storage is not configured' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const b = boardName(body && body.board);
  if (!b) return json({ error: 'unknown board' }, 400);
  // what the game sends, cleaned: nickname of 2 to 12 simple characters, positive whole score, number of cars (or near misses)
  let n = String((body && body.n) || '').replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 12);
  if (n.length < 2) n = 'DRIVER';
  const s = Math.round(Number(body && body.s)), c = Math.max(0, Math.min(100000, Math.round(Number(body && body.c) || 0)));
  if (!Number.isFinite(s) || s <= 0 || s > 2e9) return json({ error: 'bad score' }, 400);
  if (!plausible(b, s, c)) return json({ error: 'implausible score' }, 400);      // CHECKS
  const ip = request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'inconnu', now = Date.now();
  try {
    await prepareDb(db);
    // no more than one game every two seconds per address (the row is only updated if two seconds have passed)
    const ok = await db.prepare('INSERT INTO rl (ip, t) VALUES (?, ?) ON CONFLICT (ip) DO UPDATE SET t = excluded.t WHERE excluded.t - rl.t >= 2000 RETURNING t').bind(ip, now).first();
    if (!ok) return json({ error: 'too many requests' }, 429);
    const who = whoOf(body.pid, n);
    const record = async (b) => {
      // a player who has just received their id takes over the row of their old nickname
      if (who.startsWith('p:')) await db.prepare('UPDATE scores SET qui = ?1 WHERE board = ?2 AND qui = ?3 AND NOT EXISTS (SELECT 1 FROM scores WHERE board = ?2 AND qui = ?1)').bind(who, b, 'n:' + n.toLowerCase()).run();
      const previous = await db.prepare('SELECT id, s, t FROM scores WHERE board = ? AND qui = ? ORDER BY s DESC LIMIT 1').bind(b, who).first();
      let rank = null, mine = null;
      if (previous && previous.s >= s) {
        // no record: their row stays, with their current nickname
        await db.prepare('UPDATE scores SET n = ? WHERE id = ?').bind(n, previous.id).run();
        mine = await rankOf(db, b, previous.s, previous.t);
      } else {
        // record: their new row replaces the old one; we only keep the 100 best of this leaderboard
        await db.batch([
          db.prepare('DELETE FROM scores WHERE board = ? AND qui = ?').bind(b, who),
          db.prepare('INSERT INTO scores (board, n, s, c, t, qui) VALUES (?, ?, ?, ?, ?, ?)').bind(b, n, s, c, now, who),
          db.prepare('DELETE FROM scores WHERE board = ?1 AND id NOT IN (SELECT id FROM scores WHERE board = ?1 ORDER BY s DESC, t ASC LIMIT ?2)').bind(b, TOP),
        ]);
        const remaining = await db.prepare('SELECT COUNT(*) AS k FROM scores WHERE board = ? AND qui = ?').bind(b, who).first();
        if (remaining && remaining.k) mine = rank = await rankOf(db, b, s, now);
      }
      if (mine && mine > TOP) mine = null;
      return { rank, mine };
    };
    const { rank, mine } = await record(b);
    for (const bp of periodBoards(b, now)) await record(bp);      // PERIODS: the same game counts for the day, the month and the year
    // housekeeping now and then: old daily challenges, old addresses
    if (Math.random() < 0.05) await db.batch([db.prepare("DELETE FROM scores WHERE board LIKE 'daily-%' AND t < ?").bind(now - 4 * DAY), db.prepare('DELETE FROM rl WHERE t < ?').bind(now - 60000),
      db.prepare("DELETE FROM scores WHERE board LIKE '%@d%' AND t < ?").bind(now - 3 * DAY), db.prepare("DELETE FROM scores WHERE board LIKE '%@m%' AND t < ?").bind(now - 70 * DAY),
      db.prepare("DELETE FROM scores WHERE board LIKE '%@y%' AND t < ?").bind(now - 800 * DAY)]);      // PERIODS: old days, old months, old years
    return json({ top: await readTop(db, b, who), rang: rank, moi: mine });
  } catch (e) { console.error(e); return json({ error: 'storage error' }, 502); }
}
