# Graphics ideas

These are ideas for making Low Sun look better. Each one should go behind a setting, and should be judged in the game before the next one starts. Ideas marked WebGPU-only would be extras on WebGPU, while WebGL keeps today's look.

The game already has bloom, sun rays, depth of field, speed blur, film grain, ACES grading, cube-map reflections on the paint, a shadow map for the player's car, analytic shadows for the rest, wet roads with puddles, and street lights and headlights at night.

## The three biggest gains

1. **Temporal anti-aliasing (TAA)**: done (Dec 16, 2026). `TAA_FS` in sh_post.js, wired in main.js render(); the Anti-aliasing setting switches it, `?taa=0` turns it off to compare.
   - Thin things (palm fronds, wires, road markings) stop shimmering. The image looks stable and smooth, like a console game.
   - Later it can upscale from a lower resolution, which gives back frame rate for the other effects.
   - Hard part: moving cars need motion information, or they leave ghost trails.
2. **Screen-space reflections on wet roads and paint**
   - The cars, neon, buildings and headlights mirrored in puddles and on wet asphalt, instead of only the sky and glows.
   - This is the biggest change at night in the rain.
   - It costs a few ms a frame, so it belongs on High and above.
3. **Ambient occlusion (soft contact shadows)**
   - Darkens corners and contact points: under cars, wall bottoms, wheels, pedestrians on the pavement.
   - It grounds everything in the world. Cheaper and safer than the other two.

## Bigger projects for later

- **Real lights at night**: street lamps and headlights lighting other cars, buildings and pedestrians, not only the road. Clustered lighting with compute shaders (WebGPU-only).
- **Visible light**: headlight beams in rain and fog, and crash dust that the light shines through (volumetrics).
- **Rain on the screen**: drops on the camera lens, and splashes on the road.
- **GPU particles**: thousands of sparks, glass shards and debris pieces in crashes instead of hundreds (compute, WebGPU-only).
