# Deploying Low Sun

The game is a static site on **Cloudflare Pages**. The leaderboards (world top 100, Near Miss top 100, one per daily challenge) run in one Pages Function, `functions/api/scores.js`, which stores scores in a **D1** database. All boards start empty.

`wrangler.toml` tells Cloudflare the project name, that the site is this folder, and which D1 database to bind as `DB`.

## Deploy an update

```powershell
npx wrangler pages deploy . --project-name low-sun
```

You need Node.js. Log in once with `npx wrangler login`. Dragging the folder into the Cloudflare dashboard does **not** run the `functions/` folder, so use this command.

## Check it works

Open `https://<your-site>.pages.dev/api/scores`. It should show `{"top":[]}` at first, then real scores. If it says `leaderboard storage is not configured`, the `DB` binding is missing: check `wrangler.toml`, or Cloudflare dashboard → Workers & Pages → low-sun → Settings → Bindings.

## Clear the leaderboards later

```powershell
npx wrangler d1 execute low-sun-scores --remote --command "DELETE FROM scores"
```

Add `WHERE board = 'nearmiss'` (or `'crash'`, or `'daily-2026-12-03'`) to clear just one board.

## What the API accepts

- `GET /api/scores?board=crash|nearmiss|daily-YYYY-MM-DD` returns `{ top: [{ n, s, c, t }] }`, best first, at most 100.
- `POST /api/scores` with `{ n, s, c, board }` returns `{ top, rang }`. `rang` is 1–100, or `null` if the score didn't make the top 100.
- Names are cleaned to 2–12 letters, digits, spaces, `_ . -`. Scores must be whole numbers from 1 to 2 billion. One post per 2 seconds per player address.
- Daily boards are only accepted for yesterday, today or tomorrow (time zones) and are deleted after four days.
- Like any browser game, scores come from the player's own device, so a determined cheater could fake one. The limits above stop casual abuse only.

On `localhost` the game never calls the API and shows the top 100 saved on the device.
