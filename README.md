# Low Sun

**A sunset boulevard, a classic coupé, and everything to smash.**

Cruise the coast at golden hour, weave through traffic for near misses, or plough into it and chain wrecks for points, with Murphy, your sarcastic in-car AI, commenting on every bad decision. It runs in the browser on a phone, a computer or with a gamepad. There's nothing to install.

### ▶ [Play it at low-sun.berdal.dev/game](https://low-sun.berdal.dev/game/)

![Low Sun: a black coupé flips over a pile-up on a pastel boulevard at sunset](game/apercu.jpg)

---

## Ways to play

| Mode | What you do |
|---|---|
| **Crash** | Smash into traffic and the scenery. Every extra car in a pile-up raises the multiplier, and cars you knock into others keep scoring for you. Barrel rolls and big air pay bonuses. Drive away from crashes your car survives; the run ends when it's wrecked or explodes. Too much damage brings the **police**: outrun them for a bonus or get busted. |
| **Near Miss** | Pass cars as close and as fast as you can. Razor-close and oncoming passes score more, and chained passes build a combo you lose the moment you touch anything. |
| **Cruise** | Just drive. No score, speed and lane assist, the radio on. Crash and Near Miss have no assists. |
| **Daily challenge** | The same road, start and traffic for everyone, every day. A timed run with a world top 100 for the day, a day streak, and a ghost of your best run to race. |
| **Party mode** | 2–4 players pass one device. Same road and traffic each turn, then a results screen and a rematch button. |

Along the way you'll get:
- **Murphy's dares:** timed challenges like "Wreck 4 cars in one pile-up" or "Get your car airborne".
- **Instant replays** of your best crashes, saved to a gallery and exportable as 9:16 videos for TikTok, Reels or Shorts.
- **Photo mode,** with a free camera, filters and cinema bars.
- **Three radio stations,** each with its own host.
- **World leaderboards** for all time, this year, this month and today, plus a daily-challenge board.
- **People in the cars:** drivers and passengers in traffic, your own driver, and occupants thrown out in big crashes.

## Controls

| | Keyboard | Touch | Gamepad |
|---|---|---|---|
| Drive | ↑ / W | One finger down | RT |
| Steer | ← → / A D | Tilt the phone, or swipe | Left stick |
| Brake (hold when stopped to reverse) | ↓ / S | Two fingers down | LT |
| Handbrake (steer to slide round) | Space | Two fingers down while steering hard | A / RB |
| Look behind (hold) | B | Eye button | LB |
| Crash mode / Near Miss (or pick a mode in the menu) | C / N | Menu | — |
| Photo mode | P | Camera button | — |
| Radio: next track / next station | R / T | Tap / hold the radio button | X |
| Top 100 | L | Tap the score | Y |
| Menu, settings, replays | Esc | ☰ button | — |

You can turn around and drive back toward the start of the boulevard: steer hard at low speed for a U-turn, or pull the handbrake and slide it round.

## How it's made

There's **no game engine** and **no dependencies**. Low Sun is plain JavaScript drawing directly with **WebGL 2**, with no build step. The browser loads `index.html`, which loads the modules in `src/`.

- **Renderer:** custom GLSL shaders for the road, beach, sea, sky, buildings and palms. Traffic cars are ray-traced shapes inside simple boxes, which is how there can be dozens of detailed cars cheaply. Your car is a real 3D model (`car/coupe.glb`) with a shadow map; traffic shadows are soft, ray-marched silhouettes, with a distance you can set in Graphics.
- **Post-processing:** each frame renders in high dynamic range, then gets bloom, speed blur, sun rays, depth of field during crashes, anti-aliasing, sharpening and grain. Reflections come from a live snapshot of the scene around your car, and resolution drops automatically when the frame rate does.
- **World:** one endless coastal boulevard generated from fixed seeds, so every stretch always looks the same. That's also what makes the daily challenge identical for everyone.
- **Physics:**
  - Driving is arcade but physical: real steering at every speed, grip that limits how hard you can turn, slides and drifts with the handbrake, and a 5-speed automatic gearbox with a torque curve.
  - Crashes hand the cars to a rigid-body simulation, with dents, flying parts, barrel rolls and slow motion.
  - Off-road there's sand, water, piers and breakable street furniture.
- **Sound:** Web Audio with real recordings. The engine is recorded loops pitched by the physics revs and gears, plus the radio, Murphy's voice lines and crash sounds.
- **Online:** a Cloudflare Worker serves the files and answers `/api/scores`. Scores live in a **D1** database, one row per player per board.

### Project layout

```
index.html            the page, HUD styles
src/main.js           game loop, rendering, camera, input, wiring
src/world.js          the boulevard, traffic, car physics, gearbox
src/crash*.js         crash physics, wrecks, crash camera
src/casse.js          off-road driving and breakable scenery
src/score.js          scoring, near misses, leaderboards
src/audio.js          engine, sounds, radio, Murphy
src/murphy.js         Murphy's lines (see MURPHY.md)
src/menu.js, settings.js, daily.js, party.js, dares.js, heat.js, tuto.js, replay.js, photo.js
src/sh_*.js           GLSL shaders
worker/               Cloudflare Worker: the leaderboard API
car/, persos/, sons/  3D models and sounds
```

## Run it locally

Any static file server works, for example:

```powershell
python -m http.server 8000
```

Then open http://localhost:8000. On `localhost` the leaderboards stay on your device. To run the real leaderboard API with a throwaway local database:

```powershell
npx wrangler dev
```

Debug options go in the URL. For example `?fps` shows the frame rate, `?mode=normal` starts in Cruise, and `?hud=0` hides the interface.

## Deploying

Pushing to `main` deploys automatically to Cloudflare. [DEPLOY.md](DEPLOY.md) covers the setup, the scores API and how to clear the leaderboards.

## What's new

Every update is listed in [CHANGELOG.md](CHANGELOG.md), and in the game under **Play → What's new**.

## Murphy

Murphy only says lines that have a recording. More lines are written but stay silent until someone records them: [MURPHY.md](MURPHY.md) lists every one with the file name to save it under. Add the file to `sons/voix/` and to `sons/sons.json`, and Murphy starts using it.

---

© 2026 Berdal Productions. All rights reserved.
