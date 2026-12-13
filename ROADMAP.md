# Roadmap: reaching more players

The plan for growing Low Sun's audience, written on Dec 13, 2026 from the game as it is, its live download size and web research
(game portals, sharing, translations, compression). Effort: S small, M medium, L large. Tick items off as they land.

## Where the game stands

- Strong: looks, crash spectacle, daily challenge with a world leaderboard, replays saved as video, party rounds, gamepad, installable app.
- First load measured on the live site: 8.5 MB, almost all of it two 3D models (car 4.0 MB, pedestrians 3.95 MB). Code 0.4 MB; sounds load on the first tap.
- Inside another site's frame (how game portals show games) the game starts in demo mode and the driving lesson never runs.
- The daily challenge share text contains emojis.
- No player statistics: no idea where players come from, which devices they use or when they leave.

## What the research says

- Poki: initial download under 8 MB, must work on phones and tablets, 50/50 ad revenue on the players it brings, picks games itself.
  https://sdk.poki.com/new-requirements
- CrazyGames: up to 50 MB initial download; ad revenue only through their SDK. https://docs.crazygames.com/requirements/technical/
- YouTube Playables: under 15 MB recommended, playable within 5 seconds, relative paths only.
  https://developers.google.com/youtube/gaming/playables/certification/requirements_stability
- Driving games are a niche on the web (puzzle and casual games lead), so the crash spectacle must do the selling.
- Clips that spread are short and explain themselves without context (physics accidents); post regularly. Wordle spread through
  one puzzle a day plus a result you can share without spoiling it.
- Translations: Poki suggests French, Italian, German, Spanish first, then Brazilian Portuguese, Russian, Turkish.
  https://developers.poki.com/guide/localization
- meshopt compression shrinks 3D models a lot and unpacks fast. WebGL2 runs in about 98% of browsers, but about 8% of reports
  come with a performance warning: weak phones need a lighter setting. https://web3dsurvey.com/webgl2

## 1. Quick fixes, so more people can start

- [x] 1.1 Shrink the car and pedestrian models; pedestrians load after driving starts. Target under 4 MB to start. (M)
  Done Dec 13: lossless packing (tools/pack_models.py, src/unpack.js): car 4.1 MB -> 1.5 MB, pedestrians 3.5 MB -> 2.2 MB,
  loaded ~2 s after the start. Originals kept for browsers without DecompressionStream.
- [x] 1.2 Demo mode only where it is asked for, so the lesson runs inside portals. (S)
  Done Dec 13: the booth is recognised by ?booth=1, a referrer containing "booth", or its first booth: message.
  Test page: tools/frame-test.html (?src=..., ?boothmsg=1).
- [x] 1.3 A lighter graphics setting chosen automatically on slow devices. (M)
  Already there (src/lent.js): drops one preset at a time under ~18 fps (down to Low; down to Min without a graphics card),
  then suggests Lowest or Min. Lowest and Min already exist below Low.
- [x] 1.4 Free, cookie-free player statistics (Cloudflare Web Analytics). (S)
  Done Dec 13: it was already on for the berdal.dev zone but skipped visitors from the EEA, UK and Switzerland (Norway included);
  now set to count everyone. Cloudflare injects the script itself (no code in the repo). Dashboard: Analytics & Logs > Web Analytics.
- [x] 1.5 No emojis in the share text. (S)
  Done Dec 13: share text, results, menu streak, party podium and the iPhone install tip use words.

## 2. Make it easy to share

- [ ] 2.1 Vertical 9:16 replay clips for TikTok and YouTube Shorts, with the game's address in the corner. (M)
- [ ] 2.2 "Beat my crash" links: the same road and traffic, with the sender's score as the target. (M)
- [ ] 2.3 A daily result image to share, showing the score without spoiling the road. (S)

## 3. Let more people understand it

- [ ] 3.1 Menus, lesson and subtitles in Spanish, Brazilian Portuguese, German, French and Turkish; Murphy keeps the English voice. (L)
- [ ] 3.2 Left-handed touch layout: pedals and steering pad swap sides. (S)

## 4. Get onto the portals

- [ ] 4.1 itch.io and Newgrounds first: no SDK, quick, early feedback. (S)
- [ ] 4.2 CrazyGames build with their SDK. (M)
- [ ] 4.3 Poki, once 1.1 is done (under 8 MB); apply and wait for review. (M)
- [ ] 4.4 YouTube Playables, once the game is playable within 5 seconds. (M)
- [ ] 4.5 Tougher leaderboard checks before traffic grows: reject impossible scores. (M)

## 5. Keep players coming back

- [ ] 5.1 Unlocks: new car body shapes earned through points and daily streaks. (L)
- [ ] 5.2 Weekly events (fog week, police-chase week). (M)
