// Low Sun: update notes, shown in the menu (Play tab, "What's new"). Newest first.
// On each update: add an entry at the top (unique id, readable date, title, points) and copy it into CHANGELOG.md.
// The menu flags something new (badge on the menu button) until the player has opened the latest note.

export const UPDATES = [
  {
    id: '2026-12-17d', date: 'Dec 17, 2026', title: 'Real lights at night',
    items: [
      'Real lights at night: the headlights and tail lights of every car now light whatever they reach, not just the road. Other cars, buildings, palm trees and people show up in your beams, the paint gleams as you close in, oncoming cars light the road in front of them, and your tail lights cast a red glow on the road behind you. On Reflections Medium and up.',
      'Light you can see: in the rain and the fog, the headlight beams and the cones of light under the street lamps now show in the air. On Reflections High and up.',
      'Fire smoke: burning cars and crashes now send up their smoke in soft, curling wisps that drift with the wind, instead of a few big round puffs. Embers glow at night and hardly show by day.',
      'Rain on the pavements: drops now make rings and tiny splashes on the pavements and the promenade too, not only on the road.',
      'Fixed: the reflections of the street lamps on the wet road now run straight towards you, as on a real wet road, instead of bending into arcs on bends and at junctions. Headlight beams no longer draw curved bands of light on the road, and a wrecked car no longer floods the screen with light.',
    ],
  },
  {
    id: '2026-12-17c', date: 'Dec 17, 2026', title: 'Sparks, glass, smoke and flames',
    items: [
      'Showers of sparks: scraping metal, side swipes and crashes now throw up to seven times more sparks, worked out by the graphics card. They fly off white-hot, cool to deep orange as they go, and the heavy ones bounce and skid along the road before they die out. On the lowest graphics settings all of this stays as before.',
      'Glass everywhere: a window that breaks now throws five times more pieces, most of them the little cubes tempered glass shatters into, and broken lights scatter three times more red and orange plastic. They spin and glint in the air, bounce, slide, and lie on the road glittering in the sun for about twenty seconds.',
      'Paint, grit and dust: flakes of paint now flutter down three times as thick and stay on the road, impacts and hard landings kick up crumbs of asphalt that bounce and settle, kerbs crumble, wheels off the road throw earth, and a fine dust drifts away on the breeze, glowing when the sun is behind it.',
      'Real exhaust smoke: the round grey blobs behind the car are gone. The exhaust now breathes out hundreds of fine wisps that leave the pipes, curl and spread into a thin plume, pale at idle, thicker when you floor it, dark and sooty on a cold start or a hard launch. At speed the smoke now comes out of the pipes themselves instead of appearing under the car.',
      'Exhaust flames: lift off at high revs or shift flat out and the pipes spit short bursts of flame, orange with a blue root, followed by a puff of soot and now and then a spark or two. They show whether the sound is on or off, and the orange fireballs some backfires used to make are gone.',
      'Spray, embers and tyre smoke: on a wet road the mist behind the wheels and the cars around you is far finer and thicker, the rooster tails are real drops that arc up and fall back, and raindrops throw tiny crowns of water around the car. Burning cars send up streams of embers that glow and fade, and a slide or a launch now rolls out a big cloud of tyre smoke.',
      'At night, dust, smoke and spray light up in your headlights and under the street lamps, and broken glass on the road glitters in the beams.',
    ],
  },
  {
    id: '2026-12-17b', date: 'Dec 17, 2026', title: 'Rain on the lens, spray and splashes',
    items: [
      'Rain on the camera, drop by drop: every drop that lands is followed until it dries or leaves the picture, so none pop in or out. Small ones cling where they land, clear as water, each showing the street upside down. Drops that touch run together, and once one gets heavy enough it slides down in little jerks, swallowing the drops in its way and leaving a row of beads behind. At speed the air pushes the drops outwards from the middle of the lens and blows most of them off. Settings, Graphics, Raindrops on the lens turns it off.',
      'Rain hitting the road: rings spread across the puddles and tiny splashes jump off the wet tarmac, near and far.',
      'Real spray: your tyres throw a rooster tail of droplets and a thicker mist on a wet road, and the cars around you spray too, so you drive into their veil when you follow them.',
      'Fixed: with WebGPU, the shadow of your car could stretch into a huge dark patch behind it.',
    ],
  },
  {
    id: '2026-12-17a', date: 'Dec 17, 2026', title: 'Wet roads that mirror the street, contact shadows',
    items: [
      'At night and in the rain, the wet road now mirrors the street: lit windows, neon signs, headlights, tail lights and the cars themselves, instead of only the sky. The wet promenade and pavements shine too, and a burning wreck throws a long orange streak across the wet tarmac. It comes with Reflections on High and above, the default on computers. On a dry road it stays a faint sheen.',
      'Car paint now mirrors what is around it as well: the car beside you, the lights of the street, the wrecks of a pile-up.',
      'Contact shadows: soft shading where things meet, under the cars, around the wheels, along kerbs and at the foot of walls, so nothing looks like it floats. On from High; you can switch it in Settings, Graphics.',
      'Sharper picture when the game renders below your screen\'s resolution, as it does with the automatic resolution and on Low: anti-aliasing now rebuilds a full-size image from several frames instead of stretching a small one.',
    ],
  },
  {
    id: '2026-12-16a', date: 'Dec 16, 2026', title: 'WebGPU, smoother edges, no more exhaust pops',
    items: [
      'The game now draws with WebGPU in browsers that have it. On Windows the first start is much faster: the car graphics are ready in seconds instead of up to half a minute. Other browsers keep using WebGL, and if WebGPU ever fails on a device, the game switches back to WebGL by itself.',
      'Smoother edges: anti-aliasing now blends each frame with the last few, so car outlines, window frames, palm fronds and road lines no longer shimmer or show stair steps, even while driving. It is the same Anti-aliasing switch in Settings.',
      'The exhaust backfire and crackle sounds are gone: they never sounded right. The flames still show.',
    ],
  },
  {
    id: '2026-12-15c', date: 'Dec 15, 2026', title: 'A quieter Murphy',
    items: [
      'Murphy talks less: he no longer comments on nearly every crash, and says at most three lines a minute. Want more or less? Settings, Audio, Murphy talks: Quiet, Some, Normal or Chatty.',
      'Exhaust pops are sharper still: a short, clear snap.',
    ],
  },
  {
    id: '2026-12-15b', date: 'Dec 15, 2026', title: 'Quicker steering, crisper exhaust',
    items: [
      'Steering is a little more eager: the wheels follow your input faster and turn a bit further at speed. Tight turns at low speed are unchanged.',
      'Exhaust flames and pops sound sharper and quieter: a crisp crack instead of a big boom.',
    ],
  },
  {
    id: '2026-12-15a', date: 'Dec 15, 2026', title: 'A title screen and a new garage',
    items: [
      'A title screen: the game opens on a picture of the coast while it loads, then Play, the three modes (point at one to read what it is), the daily challenge, Garage, Party mode, Replays and Settings.',
      'A loading screen after Play, with a tip, while the sounds load.',
      'Back to the title screen any time: Esc, then Title screen at the bottom of the menu.',
      'No more freeze on the first start after an update: on some Windows PCs the cars\' graphics took up to 47 seconds to prepare and the page stopped responding. They now take about half as long, in the background, and the title screen comes up in a few seconds.',
      'The menu is a panel down the side, in the same style as the title, with the game in view beside it. Opened from the title it says Back, not Paused.',
      'Garage: the camera circles your car while you pick, round colour swatches in tidy rows, and the chosen colour is named. Drag beside the menu to turn the car.',
    ],
  },
  {
    id: '2026-12-13b', date: 'Dec 13, 2026', title: 'Drive on after a crash',
    items: [
      'Wet roads at night look real: each streetlight leaves a long, soft streak instead of a bright golden smear.',
      'You can still drive after a crash: as long as the car is on its wheels, steer, accelerate and brake to save it. A wrecked car still won\'t answer.',
      'Palm trees take damage: a knock too slow to fell one shakes loose a few fronds and leaves it leaning, a little more with each hit.',
      'Menus: the garage has its own tab, and the game draws far less behind an open menu, so phones stay cooler and menus scroll smoothly.',
    ],
  },
  {
    id: '2026-12-13a', date: 'Dec 13, 2026', title: 'A faster start, and challenge your friends',
    items: [
      'Challenge a friend: after the daily challenge, send a link. Your friend drives the same road in the same traffic, any day, to beat your score, then can send theirs back.',
      'Sharing your daily result now comes with a picture of your score, without giving the road away.',
      'Replays carry the game\'s address, so whoever sees your crash knows where to play.',
      'Low Sun now speaks Spanish, Brazilian Portuguese, German, French and Turkish: menus, settings, the driving lesson and results. It follows your device\'s language; change it in Settings → Comfort → Language. Murphy still speaks English.',
      'Left-handed buttons: on phones with the Buttons controls, put the pedals on the left (Settings → Controls).',
      'Cars to earn: score 100,000 in one Crash run for the Saloon, play the daily challenge 3 days in a row for the Estate, and score 1,000,000 for the Family saloon. Pick yours in Garage → Body.',
      'A theme every week: the daily challenge runs in fog, at night, in a storm, at dawn or in the golden hour, the same for everyone. This week: night.',
      'Fairer leaderboards: impossible scores are now refused.',
      'A faster start: the game now downloads about a third as much before you can drive. The car model is packed smaller, and the people on the pavements arrive a moment later.',
      'Fixed: on sites that show the game in a frame, it no longer starts as a demo, and the driving lesson runs.',
      'Shares and results now use words instead of emoji.',
    ],
  },
  {
    id: '2026-12-11a', date: 'Dec 11, 2026', title: 'A new home, and a smoother game',
    items: [
      'Low Sun has a new home: low-sun.berdal.dev, with the game at low-sun.berdal.dev/game. The old address sends you there, and your best scores, settings and daily streak come along.',
      'Smoother on the same graphics settings: the live reflections on your car cost about 40% less GPU time, with no visible difference.',
      'Tougher in traffic: your car can now take a firm bump or a side swipe from another car (up to about 25 km/h head-on or from behind, 32 km/h from the side) without losing control. You shove the other car aside, often sending it into a spin, and drive on.',
      'Your car no longer freezes when you crash: the wheels keep turning with the car as it slides, spin on in the air when it rolls, and run down when it stops.',
      'Doors and hood that come loose in a crash keep moving when you drive on: they swing when you brake or corner, and the wind pushes an open door shut at speed.',
      'A better driving lesson: each step shows your progress, the instructions match the controls you use (tilt, swipe, buttons or keyboard), and it ends with a short "you’re ready" card.',
      'Cleaner screen on phones and tablets: the lesson sits at the top, away from your thumbs, the pedals and the speedometer, and nothing else is shown on top of it.',
    ],
  },
  {
    id: '2026-12-10a', date: 'Dec 10, 2026', title: 'Slippery rain, garage, and the ghost is back',
    items: [
      'Slippery rain: wet roads have less grip, so you need to brake earlier and the car slides sooner. Puddles are worse still: drive through one and the car skates for a moment, exactly where you see the water.',
      'Garage on the Play tab: pick your car’s paint colour and stripe colour, or turn the stripes off.',
      'Time of day and weather are now on the Play tab too, with their dynamic switches, so you can change the mood without opening Settings.',
      'Fixed: the daily challenge ghost (your best run of the day, driving beside you) never appeared. It’s back.',
      'Behind the scenes: the game’s code has been translated into English.',
    ],
  },
  {
    id: '2026-12-07a', date: 'Dec 7, 2026', title: 'Frame rate limit',
    items: [
      'Frame rate limit in Settings → Graphics: cap the game at 30, 60, 90, 120 or 144 frames per second for steadier motion, a cooler device and longer battery life. Off follows your screen, as before.',
    ],
  },
  {
    id: '2026-12-06a', date: 'Dec 6, 2026', title: 'Weather and better lighting',
    items: [
      'Weather: pick Clear, Cloudy, Overcast, Rain, Fog or Storm in Settings → Graphics, or turn on Dynamic weather and it changes by itself every few minutes.',
      'Clouds roll in and soften the light: under an overcast sky the sun fades, shadows go soft and the colours turn grey. Fog swallows the street a few dozen metres ahead.',
      'Rain falls in front of the camera, splashes on the road and hisses under the tyres. The road soaks up over a minute, turns dark and glossy with puddles that mirror the sky, and dries slowly after the rain stops.',
      'Wet roads reflect the lights: street lamps leave long golden streaks on the asphalt at night.',
      'Your tyres throw up a spray of water on a wet road, more the faster you go.',
      'Storms bring lightning flashes and thunder that rumbles in later the farther away the strike is.',
      'Better lighting: cars light up as they pass under street lamps, and headlights and lamps come on in rain and fog, not only at night.',
    ],
  },
  {
    id: '2026-12-05g', date: 'Dec 5, 2026', title: 'Time of day, real exhaust and engine sounds',
    items: [
      'Time of day: choose Dawn, Morning, Noon, Afternoon, Sunset, Dusk or Night in Settings → Graphics. Sun, sky, shadows, haze and colours all change; Sunset is the original look.',
      'Dynamic time: the sun moves on from the time you picked, a full day and night in 20 minutes.',
      'Nights have stars and moonlight, street lamps throw orange pools of light, about half the windows are lit, and every car turns on its headlights and taillights; your headlights light the road ahead.',
      'Exhaust behaves like the real thing: the smoke forms just behind the pipes, rises and hangs in the air as the car pulls away, swelling and fading. Still clearly visible: a thick cloud at launch, and two smoky trails while you accelerate, even at top speed (the smoke gets caught in the car’s wake behind the bumper, like the real thing).',
      'Dark smoke is thickest when you stab the throttle (darkest at low revs) and at gear shifts, and stays smoky while you accelerate. Easing off clears it to a light grey; a cold engine puffs white vapour.',
      'Every backfire flame now has its bang: louder backfire sound with a sharp crack on top, and the engine ducks for a split second so you hear it.',
      'Engine start: the starter cranks and the engine catches with a rev flare and a cough of smoke the first time you play.',
      'Lift off the throttle at high revs and the exhaust crackles and pops for a second, with little flames on the loudest pops.',
      'A mechanical clunk on every gear change, and the rev limiter stutters when you hold it flat out at top speed.',
      'Floor it from a standstill and the rear tyres spin for a moment: tyre smoke, black marks and a squeal.',
      'Traffic sounds alive: you hear the engines of nearby cars, panned to their side, and they puff a little exhaust, more when they pull away from a stop.',
      'New Engine volume slider in Settings → Audio (up to 150%) for the engine, exhaust pops and backfires.',
      'Min and Lowest graphics now use simple shapes for flying car parts and less smoke, so old computers stay smooth.',
      'Graphics no longer drop by themselves during a big crash: the game must be slow for ten seconds outside slow-motion shots, and it never goes below Low on its own (it suggests Lowest or Min instead).',
    ],
  },
  {
    id: '2026-12-05f', date: 'Dec 5, 2026', title: 'Smooth road, real car parts, better exhaust',
    items: [
      'Fixed the road texture racing under the car when you change speed, even at 1 km/h. The fine asphalt grain is also sharper and no longer blocky.',
      'Parts torn off traffic cars look real: hoods and trunks fold and crumple with primer and braces underneath, doors bow and lose their window glass, bumpers bend around at the ends, and small debris are torn, curled shards with bare metal at the edges.',
      'Loose parts have real physics: hoods, doors, bumpers and debris land on their corners, tumble, rock and settle by themselves, hoods and doors glide and flutter as they fall, and paint flakes drift.',
      'Loose parts collide with each other, and can come to rest on the roof or hood of a stopped or parked car.',
      'Dents are smaller and shallower: a hard scrape no longer carves away half the side of a car.',
      'Exhaust smoke and backfire flames now come exactly out of the tailpipes, even when the car squats, dives, leans in turns or is in the air.',
      'Dark exhaust smoke: floor it from a standstill and the car disappears into a thick cloud, then trails two dark plumes while you keep the throttle down. Each gear shift puffs out more. Ease off and it clears to a light grey.',
      'Backfires light up the bumper and the road, big ones crackle on with a few smaller pops, and the main flame is longer.',
      'Cold start: for the first minute the exhaust puffs thicker white vapour, which clears as the engine warms up.',
    ],
  },
  {
    id: '2026-12-05e', date: 'Dec 5, 2026', title: 'Runs on old laptops, cleaner phone HUD, accurate rev counter',
    items: [
      'Old laptops: if your browser is drawing the game without the graphics card, Low Sun now tells you and shows how to turn hardware acceleration back on in your browser.',
      'New Min graphics preset for very weak computers: tiny resolution, no glow or blur, two detailed cars. It switches on by itself when there’s no graphics card in use.',
      'If the game runs under 20 fps, graphics drop one step at a time until it’s smooth (unless you picked a preset yourself).',
      'New Post effects switch in Settings → Graphics: bloom, sun rays and motion blur off for a big speed boost.',
      'Phone HUD fixed at every HUD size: the steering pad no longer runs into BRAKE, the radio title stays clear of the pad, and the speedometer, subtitles and hints never overlap.',
      'On small screens the HUD size is limited so everything still fits.',
      'Murphy has a new Some setting, between Quiet and Normal.',
      'The rev counter is accurate now: numbered 0 to 7 (×1000 rpm) with the red zone from 6000, and the needle follows the engine you hear, including revving at a standstill and the dip when the gearbox shifts.',
      'The instant replay card no longer sits on the steering pad on phones (tapping it while steering opened the replay): it now pops up at the top left.',
      'The police WANTED box no longer covers the speedometer on phones: it moves below it, or beside it when the phone is sideways.',
    ],
  },
  {
    id: '2026-12-05d', date: 'Dec 5, 2026', title: 'Install the app, real fire and a better phone layout',
    items: [
      'Install Low Sun as an app: Play → Get the app. It gets its own icon, opens fullscreen and plays offline once loaded.',
      'Choose how often Murphy talks: Settings → Audio → Murphy talks (Quiet, Normal, Chatty). Normal is chattier than before.',
      'Phone layout reworked, upright and sideways: smaller speedometer, hints at the top, nothing under your thumbs in Buttons mode.',
      'The menu fits sideways phones: title and tabs on one line, much more room for content.',
      'Murphy’s subtitles use the full width on phones instead of a narrow column.',
      'Burning cars look real: bigger, brighter flames, fireballs rolling out of the fire, and a black smoke column that climbs above the palms.',
      'Backfires now shoot flames out of both exhaust pipes, and the exhaust smoke shows at launch and full throttle.',
      'Fixed teal blotches that could appear in thick smoke.',
      'New app icon, rendered from the game itself.',
    ],
  },
  {
    id: '2026-12-05c', date: 'Dec 5, 2026', title: 'Phone controls and fullscreen',
    items: [
      'Choose how to steer on a phone or tablet in Settings → Controls: Tilt, Buttons, Swipe, or Auto.',
      'Buttons mode: a steering pad for your left thumb, and GAS, BRAKE and handbrake for your right.',
      'Fullscreen button at the top left (F on a keyboard), plus a "Fullscreen on start" setting.',
      'Replays keep recording when you go fullscreen or turn your phone.',
    ],
  },
  {
    id: '2026-12-05b', date: 'Dec 5, 2026', title: 'Wrecks, manners and a calmer Murphy',
    items: [
      'Cars dent where they are hit, and dents keep building through a pile-up (up to 12 per car).',
      'Windows break one at a time: a side hit takes that side, a front hit cracks the windshield.',
      'Headlights shatter and go dark in front hits.',
      'Doors spring open in side hits and swing as the car spins; only the hardest hits tear them off.',
      'Hoods pop up, flap in the wind and can fly off at speed.',
      'Grinding along walls or other cars leaves scrape marks down to bare metal.',
      'Traffic no longer drives through other cars, at the lights or around police: they brake, and in Crash mode they crash.',
      'Handbrake fixed at high speed: no more spinning in circles or getting flung sideways.',
      'Murphy talks less often, so his lines land better.',
    ],
  },
  {
    id: '2026-12-05a', date: 'Dec 5, 2026', title: 'Murphy finds his voice',
    items: [
      'Every Murphy line is voiced, with over 200 new, ruder lines so he rarely repeats himself.',
      'Graphics settings menu cleaned up.',
      'The engine stays in place when the hood flies off.',
    ],
  },
  {
    id: '2026-12-04', date: 'Dec 4, 2026', title: 'Real driving and a living city',
    items: [
      'Drive both ways down the boulevard, with a five-speed gearbox and a speedometer.',
      'Real steering, handbrake slides, exhaust smoke and more explosions.',
      'People in cars, who drive off after a crash; fairer police with better lights; look-back camera.',
      'Leaderboards for the day, month and year; chain scoring; better shadows.',
    ],
  },
  {
    id: '2026-12-03', date: 'Dec 3, 2026', title: 'Low Sun launches',
    items: [
      'Cruise, Crash and Near Miss modes on a sunset coastal boulevard.',
      'Daily challenge, Party mode, Photo mode, replays and the Top 100.',
    ],
  },
];
