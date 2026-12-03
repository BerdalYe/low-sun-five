# Deploying Low Sun

Live at **https://low-sun-five.berdal.dev**.

The game is a static site on **Cloudflare Pages**, connected to the GitHub repo **BerdalYe/low-sun-five**. The leaderboards (world top 100, Near Miss top 100, one per daily challenge) run in one Pages Function, `functions/api/scores.js`, which stores scores in the **D1** database `low-sun-scores`.

`wrangler.toml` tells Cloudflare the project name, that the site is this folder (no build step), and which D1 database to bind as `DB`.

## Deploy an update

Push to `main`. Cloudflare builds and publishes it in a minute or two:

```powershell
git add -A
git commit -m "What changed"
git push
```

Pushes to other branches get their own preview address, so you can test before merging.

## One-time setup (already done once; here for reference)

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** → allow access to **BerdalYe/low-sun-five**.
2. Project name **low-sun-five**, production branch **main**, framework preset **None**, build command **empty**. Save and Deploy.
3. In the project → **Custom domains → Set up a custom domain** → `low-sun-five.berdal.dev`. If `berdal.dev` is on Cloudflare, the DNS record is created for you. Otherwise add a `CNAME` record `low-sun-five` → `low-sun-five.pages.dev` at your DNS provider.

## Check it works

Open `https://low-sun-five.berdal.dev/api/scores`. It should show `{"top":[]}` at first, then real scores. If it says `leaderboard storage is not configured`, the `DB` binding is missing: check `wrangler.toml`, or the project's Settings → Bindings.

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
