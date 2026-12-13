# Putting Low Sun on game portals

Build the uploads (one ZIP per portal, in `dist/`, never published by the site):

```
python tools/build_portal.py
```

Each ZIP is the `game/` folder with `index.html` at its root, marked for its portal (`window.LOWSUN_PORTAL`). The world
leaderboard keeps working from any portal (the game calls `low-sun.berdal.dev`, which allows it) once the current code is
pushed. Rebuild the ZIPs after every change to the game.

What changes on a portal (src/portal.js):

| | CrazyGames | Poki | itch.io | Newgrounds |
|---|---|---|---|---|
| Portal SDK (loading, play/pause, ads) | yes | yes | no | no |
| Ad breaks (before a daily, challenge or retry run) | yes | yes | no | no |
| Game address on clips, share picture, "What's new" | hidden | hidden | shown | shown |
| Challenge links | portal's invite link | portal's share link | low-sun.berdal.dev | low-sun.berdal.dev |
| Offline copy, "Get the app" | off | off | off | off |
| Follows the portal's mute switch | yes | - | - | - |

## itch.io (start here: no review, minutes)

1. Create an account at itch.io, then Dashboard → Create new project.
2. Kind of project: **HTML**. Upload `dist/low-sun-itch.zip`, tick **This file will be played in the browser**.
3. Embed options: viewport 1280 × 720, tick **Mobile friendly** (landscape and portrait), **Fullscreen button**,
   and **Enable SharedArrayBuffer support** off (not needed).
4. Title, short description, the screenshots in `img/`, genre Racing, tags (driving, crash, physics, 3d, webgl).
5. Save as Draft, try it on the page, then set Visibility to Public.

## Newgrounds

1. newgrounds.com → account → Submit → Game.
2. Upload `dist/low-sun-newgrounds.zip` as an HTML5 game (index.html at the root), size 1280 × 720, allow full screen.
3. Newgrounds asks for an age rating: crashes without gore, "E" or "T" by their guide.

## CrazyGames

1. developer.crazygames.com → create an account → Submit a game.
2. Upload `dist/low-sun-crazygames.zip`. It already includes their SDK v3 (loading, gameplay start/stop, happy time,
   midgame ads, invite links, the mute setting).
3. Use their **QA tool / preview** to check the SDK events and an ad break before sending it for review.
4. Their limits: 50 MB initial download (ours: under 3 MB), 250 MB total (ours: about 50 MB).
5. Their rule: no links that send players to the game's site. The CrazyGames copy has none (see the table).

## Poki

1. developers.poki.com → submit the game for review (Poki chooses its games; it can take a while).
2. If accepted, upload `dist/low-sun-poki.zip` in Poki for Developers and test in their inspector.
3. Poki asks for under 8 MB before the game is playable: ours is under 3 MB.
4. Ads only show on poki.com; on any other site the ad break simply returns at once.

## YouTube Playables (later)

Needs their own SDK (`ytgame`) and a certification; not built yet. Their targets: under 15 MB initial download (ours fits),
playable within 5 seconds, relative paths only (ours are).
