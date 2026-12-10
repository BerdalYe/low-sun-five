# Deploying Low Sun

Live at **https://low-sun.berdal.dev** (the website) and **https://low-sun.berdal.dev/game/** (the game).

## Layout

- The website is at the repository root: `index.html`, `style.css`, `site.js`, `img/`, `voice/`, `focal.woff`.
- The game is in `game/`. Every path inside the game is relative, so it runs at `/game/` (and anywhere else).
- The old address, **low-sun-five.berdal.dev**, serves the same files. Its front page sends players to the new address with their saved data (best scores, settings, daily streak, nickname) in the link, once the new address answers. Replays saved in the browser stay behind: they can't travel in a link.
- Local testing with the same layout: `python tools/dev_server.py` (website at `http://localhost:5173/`, game at `/game/`). It reads the live leaderboards and never posts scores.

## New address (one-time)

In the Cloudflare dashboard: **Workers & Pages → low-sun-five → Settings → Domains & Routes → Add → Custom domain** → `low-sun.berdal.dev`. Keep `low-sun-five.berdal.dev` too: it's what sends old players over.

The game runs as a **Cloudflare Worker with static assets**, connected to the GitHub repo **BerdalYe/low-sun-five**. Cloudflare serves the game's files as they are; the Worker (`worker/index.js`) only answers `/api/scores`, the leaderboards (world top 100, Near Miss top 100, one per daily challenge), stored in the **D1** database `low-sun-scores` (`worker/scores.js`).

- `wrangler.toml`: the Worker's name, its code, the files to serve (this folder), and the D1 binding `DB`.
- `.assetsignore`: what must **not** be published (`.git`, the Worker code, config, these notes, local tools).

## Deploy an update

Push to `main`. Cloudflare rebuilds and publishes it in a minute or two (it runs `npx wrangler deploy`):

```powershell
git add -A
git commit -m "What changed"
git push
```

## One-time setup (already done; here for reference)

1. Cloudflare dashboard → **Workers & Pages → Create** → import the GitHub repo **BerdalYe/low-sun-five**. Name **low-sun-five**, deploy command `npx wrangler deploy` (the default), no build command.
2. The Worker → **Settings → Domains & Routes → Add → Custom domain** → `low-sun-five.berdal.dev`. This needs `berdal.dev` to be a domain in your Cloudflare account; Cloudflare then creates the DNS record itself.

To run it locally with a throwaway database: `npx wrangler dev`.

## Check it works

Open `https://low-sun-five.berdal.dev/api/scores`. It should show `{"top":[]}` at first, then real scores. If it says `leaderboard storage is not configured`, the `DB` binding is missing: check `wrangler.toml`, then the Worker's Settings → Bindings in the dashboard.

## Clear the leaderboards later

```powershell
npx wrangler d1 execute low-sun-scores --remote --command "DELETE FROM scores"
```

Add `WHERE board = 'nearmiss'` (or `'crash'`, or `'daily-2026-12-03'`) to clear just one board. You need Node.js and `npx wrangler login` once.

## What the API accepts

- `GET /api/scores?board=crash|nearmiss|daily-YYYY-MM-DD` returns `{ top: [{ n, s, c, t }] }`, best first, at most 100.
- `POST /api/scores` with `{ n, s, c, board }` returns `{ top, rang }`. `rang` is 1–100, or `null` if the score didn't make the top 100.
- Names are cleaned to 2–12 letters, digits, spaces, `_ . -`. Scores must be whole numbers from 1 to 2 billion. One post per 2 seconds per player address.
- Daily boards are only accepted for yesterday, today or tomorrow (time zones) and are deleted after four days.
- Like any browser game, scores come from the player's own device, so a determined cheater could fake one. The limits above stop casual abuse only.

On `localhost` the game never calls the API and shows the top 100 saved on the device.
