<p align="center">
  <img src="game/icons/favicon.svg" width="96" height="96" alt="Low Sun icon: a low sun on the horizon, a palm and the road">
</p>

<h1 align="center">Low Sun</h1>

<p align="center"><b>A sunset boulevard, a classic coupé, and everything to smash.</b></p>

<p align="center">
  <a href="https://low-sun.berdal.dev/game/"><b>▶ Play free in your browser</b></a>
  &nbsp;·&nbsp;
  <a href="https://low-sun.berdal.dev">Website</a>
  &nbsp;·&nbsp;
  <a href="CHANGELOG.md">What's new</a>
</p>

![The coupé driving into the low sun down a palm-lined boulevard](.github/banner.jpg)

Cruise the coast at golden hour, weave through traffic for near misses, or plough into it and chain wrecks for points, with Murphy, your sarcastic in-car AI, commenting on every bad decision. It runs in the browser on a phone, a computer or with a gamepad. There's nothing to install.

| | |
|---|---|
| ![A pile-up on the boulevard in the low sun, a wheel rolling free](img/pileup-960.webp) | ![A wrecked coupé burning outside a café at dusk](img/burning-960.webp) |
| ![Rain at sunset: the road dark and glossy, puddles mirroring the sun](img/weather-rain-960.webp) | ![The coupé in red with black stripes, from the front](img/car-red-960.webp) |

## Ways to play

| Mode | What you do |
|---|---|
| **Crash** | Smash into traffic and the scenery. Every extra car in a pile-up raises the multiplier, and cars you knock into others keep scoring for you. Barrel rolls and big air pay bonuses. Drive away from crashes your car survives; the run ends when it's wrecked or explodes. Too much damage brings the **police**: outrun them for a bonus or get busted. |
| **Near Miss** | Pass cars as close and as fast as you can. Razor-close and oncoming passes score more, and chained passes build a combo you lose the moment you touch anything. |
| **Cruise** | Just drive. No score, speed and lane assist, the radio on. |
| **Daily challenge** | The same road, start and traffic for everyone, every day. A timed run with a world top 100 for the day, a day streak, and a ghost of your best run to race. |
| **Party mode** | 2–4 players pass one device. Same road and traffic each turn, then a results screen and a rematch button. |

Along the way:

- **Time of day and weather:** dawn to night, clear to storm, or let both change by themselves. Rain makes the road slippery and puddles make the car skate.
- **The garage:** paint colour, stripe colour, stripes on or off.
- **Murphy's dares:** timed challenges like "Wreck 4 cars in one pile-up" or "Get your car airborne".
- **Instant replays** of your best crashes, saved to a gallery and exportable as 9:16 videos for TikTok, Reels or Shorts.
- **Photo mode,** with a free camera, filters and cinema bars.
- **Three radio stations,** each with its own host.
- **World leaderboards** for all time, this year, this month and today, plus a daily-challenge board.
- **People in the cars:** drivers and passengers in traffic, your own driver, and occupants thrown out in big crashes.

## Controls

| | Keyboard | Touch | Gamepad |
|---|---|---|---|
| Drive | ↑ / W | Pedal, or one finger down | RT |
| Steer | ← → / A D | Tilt, steering bar, or swipe | Left stick |
| Brake (hold when stopped to reverse) | ↓ / S | Brake pedal | LT |
| Handbrake (steer to slide round) | Space | Handbrake button | A / RB |
| Look behind (hold) | B | Eye button | LB |
| Crash mode / Near Miss | C / N | Menu | — |
| Photo mode | P | Camera button | — |
| Radio: next track / next station | R / T | Tap / hold the radio button | X |
| Top 100 | L | Tap the score | Y |
| Menu, settings, replays | Esc | ☰ button | — |

You can turn around and drive back toward the start of the boulevard: steer hard at low speed for a U-turn, or pull the handbrake and slide it round.

## How it's made

There's **no game engine**, **no dependencies** and **no build step**. Low Sun is plain JavaScript drawing directly with **WebGL 2**.

- **Renderer:** custom GLSL shaders for the road, beach, sea, sky, buildings and palms. Traffic cars are ray-traced shapes inside simple boxes, which is how there can be dozens of detailed cars cheaply. Your car is a real 3D model with a shadow map; traffic shadows are soft, ray-marched silhouettes.
- **Lighting:** seven hand-tuned times of day blend into each other, with weather layered on top: clouds soften the sun, rain wets the road, street lamps and headlights take over at night.
- **Post-processing:** each frame renders in high dynamic range, then gets bloom, speed blur, sun rays, depth of field during crashes, anti-aliasing, sharpening and grain. Reflections on the paint come from a live snapshot of the scene around the car, and the resolution adapts to keep the frame rate.
- **World:** one endless coastal boulevard generated from fixed seeds, so every stretch always looks the same. That's also what makes the daily challenge identical for everyone.
- **Physics:**
  - Driving is arcade but physical: real steering at every speed, grip that limits how hard you can turn, slides and drifts with the handbrake, and a 5-speed automatic gearbox with a torque curve.
  - Crashes hand the cars to a rigid-body simulation, with dents, flying parts, barrel rolls and slow motion.
  - Off-road there's sand, water, piers and breakable street furniture.
- **Sound:** Web Audio with real recordings. The engine is recorded loops pitched by the revs and gears, plus the radio, Murphy's voice lines and crash sounds.
- **Online:** a Cloudflare Worker serves the files and answers the leaderboard API. Scores live in a **D1** database, one row per player per board.

### Project layout

```
index.html, style.css, site.js   the website (low-sun.berdal.dev)
img/, voice/                     the website's screenshots and Murphy clips
game/                            the game (low-sun.berdal.dev/game/)
  index.html                     the page and HUD styles
  src/main.js                    game loop, rendering, camera, input, wiring
  src/world.js                   the boulevard, traffic, car physics, gearbox
  src/crash*.js                  crash physics, wrecks, crash camera
  src/casse.js                   off-road driving and breakable scenery
  src/ciel.js                    time of day and weather
  src/score.js                   scoring, near misses, leaderboards
  src/audio.js                   engine, sounds, radio, Murphy
  src/murphy.js                  Murphy's lines (see MURPHY.md)
  src/sh_*.js                    GLSL shaders
  car/, persos/, sons/           3D models, characters and sounds
worker/                          Cloudflare Worker: the leaderboard API
tools/dev_server.py              local server with the live layout
```

## Run it locally

```powershell
python tools/dev_server.py
```

Then open http://localhost:5173 for the website and http://localhost:5173/game/ for the game. The local server reads the real leaderboards but never posts scores. Any static file server works too; the leaderboards then stay on your device.

Debug options go in the game's URL. For example `?fps` shows the frame rate, `?mode=normal` starts in Cruise, `?demo=1` lets the car drive itself, and `?hud=0` hides the interface.

## Deploying

Pushing to `main` deploys automatically to Cloudflare. [DEPLOY.md](DEPLOY.md) covers the setup, the addresses, the scores API and how to clear the leaderboards.

## Murphy

Murphy only says lines that have a recording. More lines are written but stay silent until someone records them: [MURPHY.md](MURPHY.md) lists every one with the file name to save it under. Add the file to `game/sons/voix/` and to `game/sons/sons.json`, and Murphy starts using it.

---

© 2026 Berdal Productions. All rights reserved.
