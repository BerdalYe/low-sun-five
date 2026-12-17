// Shared GLSL pieces: noise, sky, haze, analytic shadows, output.
// Light units: the sky away from the sun is about 1. The final grading is in sh_post.js.

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const COMMON = `
uniform sampler2D uNoise;     // 256x256 random, repeating, with mipmaps
uniform sampler2D uPalmTex;   // 1024x2: offset, height, tilt, variant of each palm tree
uniform vec3 uSunDir;
uniform vec3 uCam;
uniform float uTime;
uniform float uSpeed;
uniform vec2 uOriginXZ;       // render origin modulo 1024, for stable patterns
uniform vec4 uCars[24];       // s, d, half length, half width (0: the player's car, then the twenty-three nearest to it)
uniform vec4 uCarsB[24];      // height, relative yaw, ground clearance, 0
uniform float uLdr;
uniform float uSunDisk;

const float PI = 3.14159265;
// >>> TIME OF DAY the lighting comes from the time of day (ciel.js); the original values are those of golden hour
uniform vec3 uSunE;        // the main light: the sun, or the moon at night
uniform vec3 uGlowDir;     // the sun itself, even when set: the sky's glow stays in place
uniform vec3 uSkyZen, uSkyHor, uHazeC, uAmbSky, uAmbGrd;
uniform vec4 uSkyK;       // sun halo, clouds, night (lamps, windows, headlights), stars
uniform vec4 uWeather;       // WEATHER: cloud cover, haze, wet road, rain
#define SUN_E uSunE
// <<< TIME OF DAY

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }

vec4 ntex(vec2 p){ return texture(uNoise, p / 256.0); }
// >>> RAIN where the drops hit the ground (p in metres): rings that spread and fade (x, y: the slope they give the water),
// and the tiny splash of each impact (z). Two offset grids of impacts, one every 0.4 m, each cell with its own beat.
// fw: metres per pixel here (beyond about 2 cm a pixel the rings blur out, the splashes stay as flecks).
vec3 rainHits(vec2 p, float rain, float fw){
  vec3 r = vec3(0.0);
  float far = 1.0 - smoothstep(0.012, 0.03, fw);
  for (int k = 0; k < 2; k++) {
    vec2 q = p / 0.4 + float(k) * vec2(0.5, 0.37);
    vec2 id = floor(q), f = fract(q);
    float h = hash21(id + float(k) * 17.3), per = mix(0.55, 1.1, hash11(h * 91.0));
    float tt = uTime / per + h, a = fract(tt) * per;
    float hh = hash21(id * 1.31 + floor(tt) * 7.7 + float(k));
    if (hh > rain * 1.15) continue;                      // (light rain: fewer of them)
    vec2 c = 0.5 + (vec2(hash11(hh * 13.0), hash11(hh * 29.0)) - 0.5) * 0.3;
    vec2 dv = (f - c) * 0.4;
    float rr = length(dv), R = a * 0.30;
    float env = exp(-pow((rr - R) / 0.028, 2.0)) * (1.0 - a / per) * (1.0 - a / per) * far;
    r.xy += dv / max(rr, 1e-3) * cos((rr - R) * 140.0) * env * 0.35;
    r.z += exp(-rr * rr / mix(0.00025, 0.001, 1.0 - far)) * (1.0 - smoothstep(0.0, 0.07, a));
  }
  return r;
}
// <<< RAIN
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (i + f + 0.5) / 256.0).r;
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }
  return s / 0.9375;
}
float fbm2(vec2 p){ return (vnoise(p) * 0.66 + vnoise(p * 2.07 + vec2(11.0, 5.0)) * 0.34); }

float sat(float x){ return clamp(x, 0.0, 1.0); }

// --- ciel ---
vec3 hazeColor(vec3 v);
vec3 skyBase(vec3 d){
  float mu = max(dot(d, uGlowDir), 0.0);
  float y = max(d.y, 0.0);
  vec3 c = mix(uSkyHor, uSkyZen, 1.0 - exp(-y * 2.2));
  c += (vec3(2.3, 1.85, 1.25) * pow(mu, 8.0) + vec3(8.5, 6.6, 4.3) * pow(mu, 40.0) + vec3(26.0, 21.0, 15.0) * pow(mu, 300.0) * step(0.0, uGlowDir.y)) * uSkyK.x;
  return c;
}
float cloudField(vec2 uv){
  float n = fbm(uv) * 0.68 + fbm2(uv * 3.3 + 7.0) * 0.32;
  return n;
}
vec3 skyFull(vec3 d){
  vec3 c = skyBase(d);
  float mu = max(dot(d, uGlowDir), 0.0);
  // TIME OF DAY at night: stars (a grid on the sphere, one star per cell, twinkling a little)
  if (uSkyK.w > 0.01 && d.y > 0.02) {
    vec3 q = d * 160.0, cq = floor(q), f = fract(q) - 0.5;
    float h = hash21(cq.xy + cq.z * 17.31), st = step(0.965, h) * (1.0 - smoothstep(0.04, 0.16, length(f + (hash32(cq.xz) - 0.5) * 0.5)));
    c += vec3(0.9, 0.95, 1.1) * st * (0.25 + 0.75 * fract(h * 91.7)) * uSkyK.w * smoothstep(0.02, 0.25, d.y) * (0.8 + 0.2 * sin(uTime * 3.0 + h * 50.0)) * 0.6;
  }
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.20) * 0.75 + vec2(uTime * 0.003, 3.7);
    vec2 wv = vec2(fbm2(uv * 0.7), fbm2(uv * 0.7 + 9.0)) - 0.5;
    vec2 q = uv * 1.3 + wv * 1.4;
    float n = fbm(q) + (fbm(uv * 5.5 + wv * 3.0) - 0.5) * 0.24;
    float cov = smoothstep(0.47 - 0.33 * uWeather.x, 0.585 - 0.24 * uWeather.x, n) * smoothstep(0.0, 0.07, d.y);      // (WEATHER: the sky clouds over)
    float dens = smoothstep(0.50, 0.80, n);
    float nl = fbm(q + normalize(uSunDir.xz) * 0.11);
    float lit = sat(0.5 + (n - nl) * 5.0);
    vec3 bright = (vec3(1.08, 1.00, 0.93) * uSkyK.y + (vec3(3.0, 2.4, 1.7) * pow(mu, 5.0) + vec3(8.0, 6.4, 4.6) * pow(mu, 30.0)) * uSkyK.x);
    vec3 dark = vec3(0.33, 0.32, 0.37) * uSkyK.y * (1.0 - 0.45 * uWeather.w) + vec3(0.8, 0.62, 0.45) * pow(mu, 6.0) * uSkyK.x;      // (rain clouds: darker)
    c = mix(c, mix(dark, bright, lit * (1.0 - dens * 0.55)), cov * 0.95);
  }
  c += vec3(90.0, 80.0, 62.0) * smoothstep(0.99990, 0.99997, dot(d, uSunDir)) * uSunDisk;      // (at night, uSunDir is the moon)
  c = mix(c, hazeColor(d), uWeather.y * (0.92 - 0.45 * smoothstep(0.0, 0.6, d.y)));      // WEATHER: in the fog, the sky gets lost in the haze
  return c;
}

// --- brume ---
vec3 hazeColor(vec3 v){
  float mu = max(dot(v, uGlowDir), 0.0);
  return uHazeC + (vec3(0.85, 0.66, 0.42) * pow(mu, 8.0) + vec3(2.5, 1.95, 1.3) * pow(mu, 40.0)) * uSkyK.x;
}
float hazeAmt(float dist){
  float f = 1.0 - exp(-dist * 0.00105 * (1.0 + 34.0 * pow(uWeather.y, 1.5)));      // WEATHER: the fog blocks the view at a few tens of metres
  return min(f, mix(0.965, 0.998, uWeather.y));
}
vec3 applyHaze(vec3 col, vec3 toFrag, float dist){
  return mix(col, hazeColor(toFrag), hazeAmt(dist));
}

// --- shared ambient light ---
vec3 gLumLoc = vec3(0.0);      // TIME OF DAY: local light added to the ambient light (a car shader puts the nearby streetlights there)
vec3 ambient(vec3 n){
  return mix(uAmbGrd, uAmbSky, n.y * 0.5 + 0.5) + gLumLoc;
}
// >>> TIME OF DAY at night: the streetlights on the city side (every 40 m, head at d = -6.55, 7.4 m high; not at junctions) light
// in a cone downwards, sodium orange. sd: (s, d) of the point, y: its height, n: its normal. Returns the light received.
vec3 streetLights(vec2 sd, float y, vec3 n){
  if (uSkyK.z < 0.01) return vec3(0.0);
  vec3 e = vec3(0.0);
  float k0 = floor((sd.x - 6.0) / 40.0 + 0.5);
  for (int j = -1; j <= 1; j++) {
    float sk = (k0 + float(j)) * 40.0 + 6.0;
    float cs = abs(mod(sk - 6.0 + 240.0, 480.0) - 240.0);
    if (cs < 12.0) continue;
    vec3 L = vec3(-6.55 - sd.y, 7.35 - y, sk - sd.x);      // (local frame: x = d, y = up, z = s)
    float d2 = dot(L, L), dd = sqrt(d2);
    vec3 l = L / dd;
    float cone = smoothstep(0.50, 0.93, l.y);              // the light falls: a pool under each lamp, not the whole street
    e += vec3(1.0, 0.62, 0.30) * 320.0 * cone * cone * max(dot(n, l), 0.0) / (d2 + 4.0);
  }
  return e * uSkyK.z;
}
// streetlight reflections on a shiny surface (the road; when wet, a long streak of light towards each lamp). I: view ray,
// th: the road's heading there (the lamp's direction is worked out along and across the road, the view in the world: it
// must be turned into the world's frame, or each spot sees the lamp somewhere else and the streaks bend into arcs).
vec3 streetLightGlints(vec2 sd, vec3 n, vec3 I, float shiny, float th){
  if (uSkyK.z < 0.01 || shiny < 0.01) return vec3(0.0);
  vec3 e = vec3(0.0);
  // REFLECTIONS (realism): a wet road mirrors each lamp as a long, narrow, soft streak, a good deal dimmer than the lamp.
  // The glint is taken on a smoothed normal (the road's grain only ripples it a little: no blocky glitter), at a
  // moderate brightness, and it fades with distance along the road.
  vec3 ns = normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.35));
  float k0 = floor((sd.x - 6.0) / 40.0 + 0.5), dur = mix(40.0, 1400.0, shiny);
  float c = cos(th), sn = sin(th);
  for (int j = -1; j <= 3; j++) {
    float sk = (k0 + float(j)) * 40.0 + 6.0;
    if (abs(mod(sk - 6.0 + 240.0, 480.0) - 240.0) < 12.0) continue;
    vec3 lo = vec3(-6.55 - sd.y, 7.35, sk - sd.x);      // (along and across the road)
    vec3 l = normalize(vec3(lo.x * c + lo.z * sn, lo.y, lo.z * c - lo.x * sn));
    vec3 h = normalize(l - I);
    float fade = 1.0 / (1.0 + abs(sk - sd.x) * 0.012);
    e += vec3(1.0, 0.66, 0.36) * pow(max(dot(ns, h), 0.0), dur) * (0.35 + 1.4 * shiny) * fade;
  }
  return e * uSkyK.z;
}
// the player's car headlights on what is in front of it (uHero: s, d, yaw, brake)
uniform vec4 uHero;
vec3 headlights(vec2 sd, float y){
  if (uSkyK.z < 0.01) return vec3(0.0);
  vec2 f = vec2(cos(uHero.z), sin(uHero.z)), r = vec2(-f.y, f.x);
  vec2 v = sd - (uHero.xy + f * 2.35);
  float av = dot(v, f), lat = dot(v, r);
  if (av < 0.0) return vec3(0.0);
  float widthOf = 0.9 + av * 0.24;                            // the beam widens
  float edgeMask = exp(-pow(lat / widthOf, 2.0) * 2.0) + 0.5 * exp(-pow((lat - 0.62) / (0.5 + av * 0.12), 2.0)) + 0.5 * exp(-pow((lat + 0.62) / (0.5 + av * 0.12), 2.0));
  float farAway = 1.0 / (1.0 + pow(av / 22.0, 2.0)) * smoothstep(0.0, 1.5, av) * (1.0 - smoothstep(0.6, 1.8, y));
  return vec3(1.0, 0.93, 0.78) * 2.4 * edgeMask * farAway * uSkyK.z;
}
// <<< TIME OF DAY

// --- palm tree shadows, computed in the road's frame ---
// sd: distance along the road and side offset. y: height of the point.
// sunL: horizontal direction of the sun in the local frame (x towards the sea, y forward).
vec4 palmInfo(float k, float row){ return texelFetch(uPalmTex, ivec2(int(mod(k, 1024.0)), int(row)), 0); }
float palmRowShadow(vec2 sd, float y, vec2 sunL, float tanEl, float row){
  float DP = row < 0.5 ? 9.4 : 17.2;
  float SP = row < 0.5 ? 13.0 : 21.0;
  float JT = row < 0.5 ? 4.0 : 6.0;
  float H0 = row < 0.5 ? 9.5 : 12.0;
  float HV = row < 0.5 ? 4.5 : 5.0;
  float lat = DP - sd.y;
  if (lat <= 0.05 || sunL.x < 0.06) return 0.0;
  float inv = 1.0 / sunL.x;
  float run = lat * inv;                       // horizontal distance to the foot
  float sp = sd.x + lat * sunL.y * inv;        // distance of the palm tree casting here
  float hgt = run * tanEl + y;                 // height of what casts
  float k0 = floor(sp / SP);
  float sh = 0.0;
  for (int j = 0; j < 2; j++) {
    float kk = k0 + float(j);
    vec4 pi = palmInfo(kk, row);
    float sk = kk * SP + (pi.r - 0.5) * JT;
    if (pi.a == 0.0) continue;                                                   // SMASH: felled palm tree, no more shadow
    if (sk > 480.0 && abs(mod(sk + 480.0, 960.0) - 480.0) < 12.0) continue;      // JUNCTION: no palm tree in the crossing
    float H = H0 + pi.g * HV;
    float dperp = abs(sp - sk) * sunL.x;
    float pen = run * 0.0093 + 0.03;
    float tr = (1.0 - smoothstep(max(0.13 - pen * 0.5, 0.0), 0.13 + pen * 0.5, dperp)) * min(1.0, 0.30 / pen) * step(hgt, H + 0.5);
    vec2 cc = vec2(dperp, hgt - H - 0.4);
    float ang = atan(cc.y, cc.x + 0.0001);
    float fr = 0.66 + 0.34 * sin(ang * 9.0 + kk * 3.1);
    float rr = length(cc / vec2(3.3, 2.5));
    float cr = (1.0 - smoothstep(0.50 * fr, 1.02 * fr, rr)) * 0.86;
    sh = max(sh, max(tr * 0.92, cr));
  }
  return sh;
}
float palmShadow(vec2 sd, float y, vec2 sunL, float tanEl){
  return max(palmRowShadow(sd, y, sunL, tanEl, 0.0), palmRowShadow(sd, y, sunL, tanEl, 1.0));
}

// --- vehicle shadows: ray towards the sun against each vehicle's box ---
// >>> MESH the player's car casts its real silhouette (shadow map rendered from the sun)
uniform highp sampler2DShadow uHeroSh;
uniform mat4 uHeroShMat;
uniform float uHeroShOn;
// <<< MESH
// SHADOWS the player's car: 2048 shadow map, nine taps (a fine penumbra near the car, wider far from it)
float heroPCF(vec3 q){
  // (min 1: WebGL's 24-bit depth clamps the reference to 1, WebGPU's float depth does not; beyond the map's far end everything
  // counted as in shadow there: a huge dark patch behind the car)
  float z = min(q.z - 0.0016, 1.0), t = (0.8 + 3.0 * clamp((q.z - 0.55) * 1.6, 0.0, 1.0)) / 2048.0, l = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) l += texture(uHeroSh, vec3(q.xy + vec2(float(i), float(j)) * t, z)) * ((i == 0 && j == 0) ? 2.0 : (i == 0 || j == 0) ? 1.0 : 0.6);
  return l / 8.4;
}
uniform float uShadowFar;
uniform float uShadowCount;      // SHADOWS: how many cars cast a shadow (depending on the graphics)     // SHADOWS: how far cars cast a shadow ("Shadow distance" setting, m)
// SHADOWS the silhouette of a traffic car (car frame, ground at y = 0): body raised above the ground, four wheels,
// roof by body style (forme: 0 coupé, 1 saloon, 2 estate; sy: extra roof height)
float sdBoiteR(vec3 p, vec3 b, float r){ vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float sdAutoOmbre(vec3 p, float shapeOf, float sy){
  float carBody = sdBoiteR(p - vec3(0.0, 0.58, 0.0), vec3(0.90, 0.26, 2.28), 0.12);
  float cz = shapeOf < 0.5 ? -0.25 : (shapeOf < 1.5 ? -0.15 : -0.45), cl = shapeOf < 0.5 ? 1.00 : (shapeOf < 1.5 ? 1.15 : 1.45);
  float pav = sdBoiteR(p - vec3(0.0, 1.03 + sy * 0.5, cz), vec3(0.72, 0.21 + sy * 0.5, cl), 0.17);
  float wheelSet = sdBoiteR(vec3(abs(p.x) - 0.80, p.y - 0.33, abs(p.z) - 1.38), vec3(0.11, 0.32, 0.32), 0.12);
  return min(min(carBody, pav), wheelSet);
}
float carShadows(vec2 sd, float y, vec2 sunL, float tanEl){
  vec3 rd = normalize(vec3(sunL.x, tanEl, sunL.y));
  float sh = 0.0;
  float Lo = min(1.45 / max(rd.y / max(length(rd.xz), 1e-3), 0.05), 16.0);      // length of the shadow on the ground
  for (int i = 0; i < 24; i++) {
    if (float(i) >= uShadowCount) break;
    vec4 c = uCars[i];
    vec4 cb = uCarsB[i];
    vec3 ro = vec3(sd.y - c.y, y, sd.x - c.x);
    if (length(ro.xz) > uShadowFar + 6.0) continue;      // SHADOWS: adjustable (60 m before, fixed)
    float cy = cos(cb.y), sy = sin(cb.y);
    vec3 rl = vec3(ro.x * cy - ro.z * sy, ro.y, ro.x * sy + ro.z * cy);
    vec3 dl = vec3(rd.x * cy - rd.z * sy, rd.y, rd.x * sy + rd.z * cy);
    // >>> MESH
    if (i == 0 && uHeroShOn > 0.5) {
      vec4 sc = uHeroShMat * vec4(rl, 1.0);
      vec3 q = sc.xyz * 0.5 + 0.5;
      if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
        sh = max(sh, 1.0 - heroPCF(q));
      }
      continue;
    }
    // <<< MESH
    // SHADOWS soft shadow: we march the ray towards the sun up above the roof, as close as possible to the rounded silhouette;
    // the penumbra widens with distance (no more hard-edged box)
    if (length(rl.xz) > Lo + 3.2 || rl.y > 1.4) continue;
    // march towards the sun with adaptive steps (small near the metal: the thin wheels don't slip between two steps)
    float tMax = (1.55 - rl.y) / max(dl.y, 0.02), res = 1.0, t = 0.02;
    for (int k = 0; k < 28; k++) {
      float h = sdAutoOmbre(rl + dl * t, cb.w, cb.x - 1.24);
      res = min(res, h / (0.015 + 0.05 * t));
      if (res < -0.3 || t > tMax) break;
      t += clamp(h, 0.03, 0.45);
    }
    float fadeAmt = 1.0 - smoothstep(uShadowFar * 0.8, uShadowFar, length(ro.xz));      // no hard cut-off at the end of the distance
    sh = max(sh, (1.0 - smoothstep(0.0, 1.0, res)) * fadeAmt);
  }
  return sh;
}
// >>> SMASH off the road (promenade, beach, pavement), only the player's car casts a shadow: same computation, for it alone.
// uCasse: the player's car height, 1 if it is off the road, 0, 0. y: height of the lit point.
uniform vec4 uSmashed;
float heroShadow(vec2 sd, float y, vec2 sunL, float tanEl){
  vec4 c = uCars[0];
  vec4 cb = uCarsB[0];
  vec3 ro = vec3(sd.y - c.y, y - uSmashed.x, sd.x - c.x);
  if (uSmashed.y < 0.5 || abs(ro.z) > 16.0 || abs(ro.x) > 12.0) return 0.0;
  vec3 rd = normalize(vec3(sunL.x, tanEl, sunL.y));
  float cy = cos(cb.y), sy = sin(cb.y);
  vec3 rl = vec3(ro.x * cy - ro.z * sy, ro.y, ro.x * sy + ro.z * cy);
  vec3 dl = vec3(rd.x * cy - rd.z * sy, rd.y, rd.x * sy + rd.z * cy);
  float sh = 0.0;
  if (uHeroShOn > 0.5) {
    vec4 sc = uHeroShMat * vec4(rl, 1.0);
    vec3 q = sc.xyz * 0.5 + 0.5;
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      sh = 1.0 - heroPCF(q);
    }
  } else {
    vec3 bmin = vec3(-c.w, cb.z, -c.z), bmax = vec3(c.w, cb.x, c.z);
    vec3 t0 = (bmin - rl) / dl, t1 = (bmax - rl) / dl;
    vec3 tn = min(t0, t1), tf = max(t0, t1);
    float tN = max(max(tn.x, tn.y), tn.z), tF = min(min(tf.x, tf.y), tf.z);
    sh = smoothstep(0.0, 0.5, tF - max(tN, 0.0));
  }
  // contact darkening under the body
  vec2 q2 = abs(rl.xz) - vec2(c.w - 0.25, c.z - 0.25);
  float dd = length(max(q2, 0.0)) + min(max(q2.x, q2.y), 0.0);
  float ao = (1.0 - smoothstep(-0.30, 1.05, dd)) * (1.0 - smoothstep(0.0, 0.6, abs(ro.y)));
  return max(sh, ao * 0.9);
}
// <<< SMASH
// Contact darkening under the vehicles.
float carContact(vec2 sd){
  float ao = 0.0;
  for (int i = 0; i < 24; i++) {
    if (float(i) >= uShadowCount) break;
    vec4 c = uCars[i];
    vec4 cb = uCarsB[i];
    vec2 r = vec2(sd.y - c.y, sd.x - c.x);
    if (abs(r.y) > 12.0) continue;
    float cy = cos(cb.y), sy = sin(cb.y);
    vec2 l = vec2(r.x * cy - r.y * sy, r.x * sy + r.y * cy);
    vec2 q = abs(l) - vec2(c.w - 0.25, c.z - 0.25);
    float dd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    ao = max(ao, 1.0 - smoothstep(-0.30, 1.05, dd));
  }
  return ao;
}

vec2 sunLocal(float th){
  vec2 sh = normalize(uSunDir.xz);
  float c = cos(th), s = sin(th);
  return vec2(sh.x * c - sh.y * s, sh.x * s + sh.y * c);
}
float sunTanEl(){ return uSunDir.y / length(uSunDir.xz); }

vec4 enc(vec3 c, float a){
  c = clamp(c, 0.0, 250.0);
  if (uLdr > 0.5) c = sqrt(min(c * 0.0625, 1.0));
  return vec4(c, a);
}
`;
