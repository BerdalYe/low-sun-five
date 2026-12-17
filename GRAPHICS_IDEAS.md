# Graphics ideas

These are ideas for making Low Sun look better. Each one should go behind a setting, and should be judged in the game before the next one starts. Ideas marked WebGPU-only would be extras on WebGPU, while WebGL keeps today's look.

The game already has bloom, sun rays, depth of field, speed blur, film grain, ACES grading, cube-map reflections on the paint, a shadow map for the player's car, analytic shadows for the rest, wet roads with puddles, and street lights and headlights at night.

## The three biggest gains

1. **Temporal anti-aliasing (TAA)**: done (Dec 16, 2026). `TAA_FS` in sh_post.js, wired in main.js render(); the Anti-aliasing setting switches it, `?taa=0` turns it off to compare.
   - Thin things (palm fronds, wires, road markings) stop shimmering. The image looks stable and smooth, like a console game.
   - Upscaling: done (Dec 17, 2026). Below full resolution (auto resolution, Low, Medium), the scene is still drawn small but the TAA rebuilds it at the screen's size (at most 1.7 times); `?taau=0` turns that off to compare.
   - Hard part: moving cars need motion information, or they leave ghost trails.
2. **Screen-space reflections on wet roads and paint**: done (Dec 17, 2026). `SSR_FS` in sh_post.js. The scene alpha carries a mirror weight: 1 + w for the road and wet pavements (flat), 2 + w for traffic paint, minus w for the player's and mesh cars (normals from depth). Flames have no depth, so the effects pass adds their streak on wet ground itself (crash.js, kind 9). On with Reflections High and above, not on 8-bit (LDR); `?ssr=0` turns it off.
   - The cars, neon, buildings and headlights mirrored in puddles and on wet asphalt, instead of only the sky and glows.
   - This is the biggest change at night in the rain.
   - It costs a few ms a frame, so it belongs on High and above.
3. **Ambient occlusion (soft contact shadows)**: done (Dec 17, 2026). `AO_FS` in sh_post.js, drawn over the scene before the see-through things; the Contact shadows setting (on from High), `?ao=0` to compare.
   - Darkens corners and contact points: under cars, wall bottoms, wheels, pedestrians on the pavement.
   - It grounds everything in the world. Cheaper and safer than the other two.

## Bigger projects for later

- **Real lights at night**: done (Dec 17, 2026), on WebGL and WebGPU alike, without compute shaders. `nlights.js` gathers up to 24 lights a frame (the player's headlights and tail lights, those of the nearest moving cars, the nearest street lamps for the beams); `NIGHT_FS` in sh_post.js finds each pixel's point and face from the depth and its colour from the picture (divided by the night's ambient light; car paint and the road are told apart by the scene's alpha) and adds the light, then `NL_ADD_FS` adds it to the scene. Reflections Medium and up; `?nl=0`, or `game.crash.nl.off = true` in the console, to compare. Could add: the street lamps in the same pass instead of in each shader, and shadows for the headlights.
- **Visible light**: done (Dec 17, 2026). The same pass marches the view ray through each light's reach (8 samples, jittered for the TAA): headlight beams and street lamp cones in the rain and fog. Reflections High and up; `?beam=0` to compare. Crash dust and smoke are lit by the lights as particles (sh_gpart.js `nightLight`).
- **Rain on the screen**: done (Dec 17, 2026). Lens drops in the composite pass (`lensDrops` in sh_post.js, the Raindrops on the lens setting, `?lens=0`); rings and splash flecks on the road (`rainHits` in sh_common.js); rooster-tail droplets, traffic spray and splash crowns in crash.js `rainEffects`. Spray lit by headlights at night: done (GPU particles). Ripples on the pavements and the promenade: done (`paveRain` in sh_world.js).
- **GPU particles**: thousands of sparks, glass shards and debris pieces in crashes instead of hundreds. Step 1 DONE (gpart.js, sh_gpart.js): the state lives in float textures, moved by full-screen passes, so it runs on WebGL2 and WebGPU alike without compute shaders; sparks go through it (seven per spark asked for), and glass and light-lens shards (five and three per piece; they lie on the road about twenty seconds, in their own texels). Paint flakes (fluttering), grit (asphalt, earth, kerb concrete) and fine dust carried by the wind are on it too. Exhaust smoke (fine wisps riding the wake), rain spray, rooster tails and splash crowns (water drops), embers from burning cars and tyre smoke are on it too, and dust, smoke and shards are lit by the headlights and street lamps at night. Crash and fire smoke (steam and black smoke, not the glowing fireballs) also break up into GPU wisps (kind 11), the CPU puff kept lighter for the body.
