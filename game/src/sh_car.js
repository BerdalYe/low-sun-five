// Ray-traced car in its bounding box: an original fastback coupé.
import { HEAD, COMMON } from './sh_common.js';

export const CAR_VS = HEAD + `
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec3 uBoxC;
uniform vec3 uBoxH;
out vec3 vWorld;
void main(){
  vec3 l = uBoxC + aPos * uBoxH;
  vWorld = uCarPos + uCarRot * l;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
}
`;

// >>> DETAIL dressing tools shared by the ray-traced cars and the player's car (sh_carmesh.js imports them):
// anti-aliased lines and stripes, raised underbody, broken glass. Everything is computed at the hit point, nothing in the shape.
export const DETAIL_GLSL = `
float gPx = 0.002;        // size of a pixel on the hit surface (m): patterns finer than it fade out instead of shimmering
// thin line of half width w around d = 0, edge softened over a pixel
float streakMask(float d, float w){ return sat((w - abs(d)) / gPx + 0.5) * min(1.0, 2.0 * w / gPx); }
// sharp edge: 1 on the d > 0 side
float edgeMask(float d){ return sat(d / gPx + 0.5); }
// stripes of period 1 in x (pas: the period in metres, plein: the solid share), blended into their average when the pixel exceeds them
float stripesFn(float x, float full, float stepLen){
  float f = gPx / stepLen;
  return mix(sat((full * 0.5 - abs(fract(x) - 0.5)) / f + 0.5), full, sat(f * 2.2 - 0.5));
}
float sdR2(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float sdSeg2(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * sat(dot(pa, ba) / dot(ba, ba))); }
float roundH(float d, float r){ return sqrt(max(r * r - d * d, 0.0)); }

// Underbody: q = (x, z) in the car's frame. Returns the height (m) of what sticks out of the floor pan.
// mat: 0 floor pan, 1 chassis rails, crossmembers and suspension, 2 exhaust, 3 cast iron (sump, gearbox, axle), 4 bare steel (shaft, bars), 5 fuel tank.
float underbodyH(vec2 q, out float mat){
  float ax = abs(q.x), z = q.y, h, k, d;
  mat = 0.0;
  // pressed floor pan: ribs under the feet
  h = 0.0035 * (0.5 + 0.5 * cos(ax * 90.0)) * smoothstep(0.13, 0.18, ax) * smoothstep(0.47, 0.42, ax) * smoothstep(0.95, 0.80, abs(z + 0.05));
  // chassis rails, end to end
  k = 0.034 * smoothstep(0.052, 0.040, abs(ax - 0.52)) * smoothstep(2.20, 2.12, abs(z));
  if (k > h) { h = k; mat = 1.0; }
  // crossmembers
  d = min(min(abs(z - 0.60), abs(z + 0.50)), min(abs(z - 2.02), abs(z + 2.08)));
  k = 0.027 * smoothstep(0.046, 0.034, d) * step(ax, 0.52);
  if (k > h) { h = k; mat = 1.0; }
  // leaf springs of the rear axle
  k = 0.030 * smoothstep(0.034, 0.026, abs(ax - 0.635)) * step(abs(z + 1.42), 0.56);
  if (k > h) { h = k; mat = 1.0; }
  // front suspension wishbones
  d = min(sdSeg2(vec2(ax, z), vec2(0.52, 1.20), vec2(0.76, 1.40)), sdSeg2(vec2(ax, z), vec2(0.52, 1.60), vec2(0.76, 1.40)));
  k = 0.032 * smoothstep(0.034, 0.022, d);
  if (k > h) { h = k; mat = 1.0; }
  // fuel tank, between the rails, behind the axle: two straps hold it
  d = sdR2(vec2(q.x, z + 1.93), vec2(0.40, 0.21), 0.07);
  k = (0.050 + 0.004 * cos(q.x * 44.0)) * smoothstep(0.0, -0.035, d);
  if (k > h) { h = k; mat = abs(ax - 0.22) < 0.022 ? 1.0 : 5.0; }
  // oil sump, then clutch bell housing and gearbox tapering towards the back
  d = sdR2(vec2(q.x, z - 1.52), vec2(0.150, 0.27), 0.05);
  k = (0.078 + 0.004 * cos(z * 70.0)) * smoothstep(0.0, -0.030, d);
  if (k > h) { h = k; mat = 3.0; }
  float lb = mix(0.075, 0.170, smoothstep(0.55, 1.22, z));
  k = (0.058 + 0.004 * cos(z * 55.0)) * sqrt(sat(1.0 - 0.75 * ax * ax / (lb * lb))) * step(ax, lb) * step(abs(z - 0.895), 0.365);
  if (k > h) { h = k; mat = 3.0; }
  // propshaft and its universal joints
  if (z < 0.56 && z > -1.32) {
    float ra = 0.036 + 0.014 * (smoothstep(0.07, 0.04, abs(z - 0.47)) + smoothstep(0.07, 0.04, abs(z + 1.24)));
    k = (0.022 + roundH(q.x, ra)) * step(ax, ra);
    if (k > h) { h = k; mat = 4.0; }
  }
  // dual exhaust: pipes, H crossover, silencers, outlets spreading towards the rear corners
  float xe = 0.215 + 0.115 * smoothstep(0.45, -0.30, z) + 0.17 * smoothstep(-1.10, -2.00, z);
  if (z < 1.66 && z > -2.36) {
    k = (0.020 + roundH(ax - xe, 0.027)) * step(abs(ax - xe), 0.027);
    if (k > h) { h = k; mat = 2.0; }
  }
  k = (0.020 + roundH(z - 0.28, 0.022)) * step(abs(z - 0.28), 0.022) * step(ax, 0.24);
  if (k > h) { h = k; mat = 2.0; }
  d = length(vec2((ax - 0.33) / 0.105, (z + 0.66) / 0.33));
  k = (0.022 + 0.062 * sqrt(sat(1.0 - d * d))) * step(d, 1.0);
  if (k > h) { h = k; mat = 2.0; }
  // rear axle: axle tubes and differential
  k = (0.050 + roundH(z + 1.40, 0.046)) * step(abs(z + 1.40), 0.046) * step(ax, 0.77);
  if (k > h) { h = k; mat = 3.0; }
  d = length(vec2(q.x, z + 1.38));
  k = (0.050 + 0.85 * roundH(d, 0.135)) * step(d, 0.135);
  if (k > h) { h = k; mat = 3.0; }
  // steering rod and anti-roll bar, at the front
  d = min(abs(z - 1.68), abs(z - 2.12));
  k = (0.040 + roundH(d, 0.013)) * step(d, 0.013) * step(ax, 0.72);
  if (k > h) { h = k; mat = 4.0; }
  return h;
}
// Underbody colour, lit by its relief. rot: car frame; V: towards the eye; vis: sun visible; teinte: the paint.
vec3 underbody(vec2 q, mat3 rot, vec3 V, float vis, vec3 tintOf){
  float m0;
  float h = underbodyH(q, m0);
  // slope of the relief: screen derivatives of the height, brought into the floor plane (a single relief read per pixel)
  vec2 qx = dFdx(q), qy = dFdy(q);
  float hx = dFdx(h), hy = dFdy(h), det = qx.x * qy.y - qx.y * qy.x;
  vec2 g = clamp(vec2(hx * qy.y - hy * qx.y, hy * qx.x - hx * qy.x) / (abs(det) < 1e-9 ? 1e-9 : det), -2.2, 2.2);
  vec3 nW = normalize(rot * vec3(-g.x, -1.0, -g.y));
  float ndl = max(dot(nW, uSunDir), 0.0);
  float sale = vnoise(q * 7.0) * 0.6 + vnoise(q * 23.0 + 5.0) * 0.4;
  vec3 alb; float him;
  if (m0 < 0.5) { alb = mix(vec3(0.072, 0.068, 0.065), tintOf * 0.60 + 0.02, smoothstep(0.60, 0.86, abs(q.x)) * 0.75); him = 0.05; }      // paint overspray at the edges
  else if (m0 < 1.5) { alb = vec3(0.036, 0.036, 0.038); him = 0.35; }
  else if (m0 < 2.5) { alb = mix(vec3(0.270, 0.125, 0.050), vec3(0.36, 0.35, 0.33), smoothstep(0.35, 0.65, sale)); him = 0.25; }      // pipes rusted in patches
  else if (m0 < 3.5) { alb = vec3(0.290, 0.290, 0.300); him = 0.35; }
  else if (m0 < 4.5) { alb = vec3(0.340, 0.340, 0.350); him = 0.70; }
  else { alb = vec3(0.260, 0.265, 0.275); him = 0.45; }
  alb = mix(alb, vec3(0.20, 0.165, 0.13), (0.08 + 0.30 * sale * sale) * (1.0 - 0.5 * him));              // road dust
  alb *= 1.0 - 0.50 * smoothstep(0.52, 0.72, vnoise(q * 3.1 + 11.0)) * step(abs(q.x), 0.36);            // oil seeping under the mechanicals
  float hollow = mix(0.45, 1.0, sat(h / 0.045));                                                         // what sticks out catches more light than the background
  vec3 col = alb * (SUN_E * ndl * vis + ambient(nW) * hollow * 1.3);
  vec3 Rr = reflect(-V, nW);
  col += him * (SUN_E * pow(max(dot(Rr, uSunDir), 0.0), 36.0) * 0.5 * vis + ambient(Rr) * 0.10 * hollow);
  // from afar, the relief blends into its average tint
  return mix(col, vec3(0.085, 0.080, 0.076) * (SUN_E * max(dot(normalize(rot[1]), -uSunDir), 0.0) * vis + ambient(-rot[1])), sat(gPx / 0.03 - 0.6));
}

// Broken glass: a web around the impact point (radiating cracks that wander, rings broken from one sector to the next),
// whitened crushed glass around the impact and a jagged hole in its centre. u: position on the window (m).
// Returns the whiteness of the cracks; trou: 1 where the glass is gone.
float brokenGlass(vec2 u, float seedOf, out float hole){
  vec3 hz = hash32(vec2(seedOf * 57.3 + 1.7, seedOf * 13.1 + 4.2));
  vec2 d = u - (hz.xy - 0.5) * vec2(0.50, 0.14);
  float r = length(d) + 1e-4, a = atan(d.y, d.x + 1e-6);
  const float NA = 17.0;
  float aa = (a / 6.2832 + 0.5) * NA + 0.5 * sin(a * 3.0 + seedOf * 40.0);
  // radiating cracks: one in three runs to the window's edge, the others stop on the way
  float ib = floor(aa + 0.5), hb = hash11(mod(ib, NA) * 3.7 + seedOf * 91.0);
  float da = abs(aa - ib + 0.34 * (vnoise(vec2(r * 11.0, mod(ib, NA) * 7.31 + seedOf * 5.0)) - 0.5)) * r * 6.2832 / NA;
  float lon = hb > 0.62 ? 9.0 : 0.10 + 0.42 * hb;
  float w = streakMask(da, 0.0010 + 0.0012 * hb) * smoothstep(lon, lon * 0.8, r);
  // rings: arcs from one ray to the next, offset from one sector to the next, looser and looser further out
  float is = mod(floor(aa), NA);
  float rc = pow(r, 0.75) * 30.0 + hash11(is * 5.1 + seedOf * 31.0) * 3.0;
  float dr = abs(fract(rc) - 0.5) * pow(r, 0.25) / 22.5;
  w = max(w, streakMask(dr, 0.0009) * step(0.42, hash21(vec2(is, floor(rc)) + seedOf * 7.0)) * smoothstep(0.36, 0.20, r));
  // crushed glass around the impact, saw-toothed hole in the centre
  float rz = 0.050 + 0.045 * hz.z;
  float rt = rz * (0.30 + 0.60 * abs(fract(aa) - 0.5) + 0.55 * vnoise(vec2(a * 2.3, seedOf * 3.0))) * step(0.45, fract(seedOf * 23.7));      // not always holed
  hole = sat((rt - r) / gPx + 0.5);
  float stack = smoothstep(rz * 2.3, rz * 0.9, r);
  w = max(w, stack * (0.45 + 0.55 * vnoise(u * 310.0)));
  w = max(w, streakMask(r - rt, 0.0022));                               // glass edge at the rim of the hole
  return sat(w + 0.10 * exp(-r * r * 16.0));
}
// Tempered glass side window: it covers itself with a tight network of small cubes that whitens it, and falls out in whole sections.
float glassStack(vec2 u, float seedOf, out float hole){
  float bl = vnoise(u * 5.5 + seedOf * 37.0) * 0.62 + vnoise(u * 13.0 + seedOf * 11.0 + 5.0) * 0.26 + vnoise(u * 70.0 + 2.0) * 0.12;      // jagged edges
  hole = sat((bl - 0.50) / (4.0 * gPx) + 0.5);
  vec2 w = u + 0.012 * vec2(vnoise(u * 40.0 + 3.0), vnoise(u * 40.0 + 9.0));
  float des = max(stripesFn((w.x + 0.4 * w.y) / 0.011, 0.18, 0.011), stripesFn((w.y - 0.3 * w.x) / 0.012, 0.18, 0.012));
  return sat(max(0.26 + 0.42 * des + 0.26 * vnoise(u * 90.0), 0.95 - abs(bl - 0.50) / 0.03));
}
// scratches on metal that scraped (crash.js rayure()): per band, side × height, start and end in z, strength
uniform vec4 uScr[4];
float scratches(vec3 p){
  float r = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 S = uScr[i];
    if (S.w <= 0.0 || S.x * p.x <= 0.0 || abs(p.x) < 0.55) continue;
    float band = 1.0 - smoothstep(0.05 + 0.03 * vnoise(vec2(p.z * 3.0, float(i) * 7.0)), 0.13 + 0.05 * vnoise(vec2(p.z * 4.0, float(i) * 7.0 + 3.0)), abs(p.y - abs(S.x)));
    float zz = smoothstep(S.y - 0.14, S.y + 0.10, p.z) * (1.0 - smoothstep(S.z - 0.10, S.z + 0.14, p.z));
    r = max(r, band * zz * S.w);
  }
  return r;
}
// the scraped band: dulled lacquer and grey primer in patches, long scratches down to the metal in the scraping direction
vec3 scratchIt(vec3 col, vec3 p, vec3 lum, vec3 env){
  float k = scratches(p);
  if (k <= 0.0) return col;
  float kk = min(1.0, k * 1.6);
  // lacquer torn off in patches: the metal turns matte and dark (relative to the paint: it reads in sun and shade alike)
  float span = 0.70 + 0.30 * smoothstep(0.20, 0.45, vnoise(vec2(p.z * 2.2, p.y * 7.0)) * 0.65 + vnoise(vec2(p.z * 9.0, p.y * 26.0)) * 0.35);
  col = mix(col, col * 0.26 + vec3(0.02, 0.019, 0.018) * lum, kk * span);
  // long scratches down to the metal, which shine; a few dark grooves
  float fin = 1.0 - smoothstep(0.0015, 0.005, gPx);                // from afar, the fine lines blend into an average tint
  float r = smoothstep(0.52, 0.72, vnoise(vec2(p.z * 1.1 + p.y * 0.4, p.y * 240.0))) * smoothstep(0.15, 0.45, vnoise(vec2(p.z * 2.3 + 5.0, p.y * 17.0)));
  float sil = smoothstep(0.70, 0.85, vnoise(vec2(p.z * 0.8 - 3.0, p.y * 330.0)));
  r = mix(0.06, r, fin); sil = mix(0.08, sil, fin);
  col = mix(col, col * 1.6 + vec3(0.10, 0.10, 0.11) * lum + env * 0.30, r * kk * 0.85);
  return mix(col, col * 0.2, sil * kk * 0.7);
}
`;
// <<< DETAIL

export const CAR_FS = HEAD + COMMON + `
in vec3 vWorld;
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec3 uBoxC;
uniform vec3 uBoxH;
uniform vec4 uCarRoad;    // s, d, road heading, wheel angle
uniform vec4 uCarState;   // brake, steering, speed, 1 = player's car
uniform vec3 uPaint;
// LOADING: always 0 (never set). A loop that starts from it can't be unrolled: Direct3D's compiler (Chrome on Windows) otherwise copied
// the whole shape into each of the march's 64 steps, and the first compile of this shader took 47 s, freezing the page
uniform int uZero;
uniform vec3 uPaint2;
uniform float uStripes;
uniform vec3 uShape;
uniform highp samplerCube uEnv;
uniform float uEnvOn;
// >>> CRASH the car's damage, in its frame: dents, crumple zones, hanging or torn-off parts
uniform float uPolice;    // POLICE: 1 = police car (black and white livery, star on the doors)
uniform float uOcc3d;     // OCCUPANTS: 1 = the occupants are 3D characters (pietons3d), drawn before the car
uniform float uDmgOn;     // 0: intact car, nothing that follows is read
uniform vec4 uDents[12];  // dents: local position, depth (MAX_DENTS in crash.js)
uniform vec4 uDentR[3];   // their spread (1 / m²), four per vector
uniform float uDentN;     // groups of four in use (the others are empty: we don't read them)
uniform vec4 uGlass;      // each window (0 intact, 1 cracked, 2 gone): windscreen, rear window, left side, right side
uniform vec4 uOpenParts;      // unlatched doors (angle, rad) left, right; hood lifted (angle)
// The dents around p, four by four. k: factor on the spread. Returns the total hollow; pente: enough to shorten the step.
float dents(vec3 p, float k, out float slope, out float edgeLine) {
  float hollow = 0.0; slope = 0.0; edgeLine = 0.0;
  for (int j = 0; j < 3; j++) {
    if (float(j) >= uDentN) break;
    vec4 A = uDents[j * 4], B = uDents[j * 4 + 1], C = uDents[j * 4 + 2], D = uDents[j * 4 + 3];
    vec3 qa = p - A.xyz, qb = p - B.xyz, qc = p - C.xyz, qd = p - D.xyz;
    vec4 r = uDentR[j], dq = vec4(dot(qa, qa), dot(qb, qb), dot(qc, qc), dot(qd, qd)) * r * k, dw = vec4(A.w, B.w, C.w, D.w);
    vec4 e4 = exp(-dq * dq), edgeMask = e4 * (1.0 - e4);
    hollow += dot(dw, e4);
    slope += dot(dw * sqrt(r), 6.6 * edgeMask);
    edgeLine += dot(step(vec4(0.03), dw), edgeMask);
  }
  return hollow;
}
uniform vec4 uCrush;      // front, rear shortening; offset of the front, rear impact (-1 left … 1 right)
uniform vec4 uCrush2;     // sagging roof, buckled hood, buckled trunk
uniform vec4 uWheel;      // bent wheel: FL, FR, RL, RR
uniform vec4 uCrashC;     // rear bumper (0 in place, 0 to 1 hanging, 2 torn off), windows (1 cracked, 2 gone), broken tail lights (1 left, 2 right), front bumper
uniform vec4 uCrashD;     // hazard lights, hanging side of the front bumper, side of the rear one
uniform vec4 uParts;      // parts gone: hood, trunk, left door, right door
uniform vec4 uParts2;     // left mirror, right mirror
uniform vec4 uWheelOff;   // torn-off wheel: FL, FR, RL, RR
float gWz = 0.0, gShF = 0.0, gShR = 0.0, gStep = 1.0, gZo = 0.0, gYo = 0.0, gTrou = 0.0, gPiece = 0.0;
// <<< CRASH
float gEnvLod = 0.0;      // 0 fastback, 1 notchback saloon, 2 estate; extra height
out vec4 o;
// >>> DETAIL
${DETAIL_GLSL}
float gProfV = 0.0;       // OCCUPANTS: 1 on a window (the depth written there is pushed back, to let the 3D people show)
float gCarId = 0.0;       // the car's own random draw: upholstery, plate, hubcaps (paint and shape; plus uShape.z if the game gives each car a draw)
// Number plate: seven cells, random segment digits (no real text). u: position on the plate (m). Returns the ink.
const int SEG7[10] = int[10](63, 6, 91, 79, 102, 109, 125, 7, 127, 111);
float plateInk(vec2 u, float seedOf){
  float k = floor(u.x / 0.038 + 3.5);
  if (k < 0.0 || k > 6.0 || k == 3.0) return 0.0;
  vec2 c = vec2((fract(u.x / 0.038 + 3.5) - 0.5) * 0.038, u.y);
  int s = SEG7[int(hash21(vec2(k * 7.3 + 1.0, seedOf * 53.0)) * 9.99)];
  const float W = 0.0095, H = 0.019, E = 0.0030;
  float dh = abs(c.x) - W, dv = abs(abs(c.x) - W) - E, d = 1.0;
  if ((s & 1) != 0) d = min(d, max(dh, abs(c.y - H) - E));
  if ((s & 64) != 0) d = min(d, max(dh, abs(c.y) - E));
  if ((s & 8) != 0) d = min(d, max(dh, abs(c.y + H) - E));
  if ((s & (c.x > 0.0 ? 2 : 32)) != 0) d = min(d, max(dv, abs(c.y - H * 0.5) - H * 0.5));
  if ((s & (c.x > 0.0 ? 4 : 16)) != 0) d = min(d, max(dv, abs(c.y + H * 0.5) - H * 0.5));
  return sat(0.5 - d / gPx) * min(1.0, 2.5 * E / gPx);
}
// the whole plate: background, digits, pressed rim; three colour sets. u: position (m) from its centre.
vec3 plateColour(vec2 u, vec3 lum, vec3 env){
  float kp = fract(gCarId * 11.3);
  vec3 bottomPart = kp < 0.4 ? vec3(0.52, 0.50, 0.42) : (kp < 0.7 ? vec3(0.50, 0.37, 0.05) : vec3(0.045, 0.09, 0.20));
  vec3 encre = kp < 0.4 ? vec3(0.03, 0.07, 0.05) : (kp < 0.7 ? vec3(0.02, 0.02, 0.025) : vec3(0.55, 0.46, 0.12));
  float e = max(plateInk(u, gCarId), 0.8 * streakMask(sdR2(u, vec2(0.143, 0.036), 0.006), 0.0022));
  return mix(bottomPart, encre, e) * lum + env * 0.05;
}
// <<< DETAIL

float gMat;
float sdBox3(vec3 p, vec3 b, float r){
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
float smin(float a, float b, float k){
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
float smax(float a, float b, float k){ return -smin(-a, -b, k); }

float map(vec3 p){
  // >>> CRASH crumple zones: the front and rear shorten, the roof sags
  gWz = p.z; gStep = 1.0; gShF = 0.0; gShR = 0.0;
  if (uDmgOn > 0.5) {
    const float ZF = 1.10, LF = 1.32, ZR = -1.68, LR = 0.74;   // in front of the windscreen; behind the rear window and the rear wheels
    float cf = uCrush.x * clamp(1.0 + uCrush.z * p.x * 0.8, 0.30, 1.0), cr = uCrush.y * clamp(1.0 + uCrush.w * p.x * 0.8, 0.30, 1.0);
    gShF = uCrush.x * clamp(1.0 + uCrush.z * sign(p.x) * 0.66, 0.30, 1.0) * (1.40 - ZF) / LF;
    gShR = 0.0;
    if (p.z > ZF && cf > 0.0) { float k = LF / (LF - cf); p.z = ZF + (p.z - ZF) * k; gStep = 1.0 / (k * (1.0 + 1.4 * abs(uCrush.z) * uCrush.x)); }
    else if (p.z < ZR && cr > 0.0) { float k = LR / (LR - cr); p.z = ZR + (p.z - ZR) * k; gStep = 1.0 / (k * (1.0 + 1.4 * abs(uCrush.w) * uCrush.y)); }
    if (uCrush2.x > 0.0 && p.y > 0.86) { float k = 0.46 / (0.46 - uCrush2.x); p.y = 0.86 + (p.y - 0.86) * k; gStep = min(gStep, 1.0 / k); }
  }
  gZo = p.z; gYo = p.y;
  // <<< CRASH
  float ax = abs(p.x);
  float taper = 1.0 - (p.z > 0.0 ? 0.09 : 0.035) * smoothstep(1.05, 2.4, abs(p.z));
  float hip = 0.045 * exp(-pow((p.z + 1.30) / 0.60, 2.0)) * smoothstep(0.35, 0.75, p.y);
  // shoulder above the belt line, tucked-in sills, flared wings around the wheels, curved faces
  float shoulder = 0.030 * smoothstep(0.70, 0.80, p.y) + 0.035 * smoothstep(0.42, 0.26, p.y);
  float zfw = min(abs(p.z - 1.40), abs(p.z + 1.42));
  float flare = 0.030 * exp(-pow(zfw / 0.50, 2.0)) * smoothstep(0.82, 0.55, p.y);
  float sx = ax / (taper + hip + flare - shoulder);
  float body = sdBox3(vec3(sx, p.y - 0.555 + 0.020 * ax * ax - 0.014 * exp(-pow(ax / 0.30, 2.0)) - 0.017 * exp(-pow((ax - 0.74) / 0.13, 2.0)), p.z + 0.01), vec3(0.950, 0.335, 2.365 - 0.055 * ax * ax), 0.165);
  float cab = p.y - (1.292 + uShape.y - 0.13 * ax * ax);
  cab = smax(cab, ((p.y - 0.90) + 0.62 * (p.z - 1.13) + 0.10 * ax * ax) * 0.850, 0.10);
  float rs = uShape.x < 0.5 ? 0.215 : (uShape.x < 1.5 ? 0.62 : 1.7);
  float rp = uShape.x < 0.5 ? -0.32 : (uShape.x < 1.5 ? -1.00 : -1.98);
  float rcurve = uShape.x < 0.5 ? 0.022 * (p.z + 1.25) * (p.z + 1.25) - 0.02 : 0.0;
  cab = smax(cab, ((p.y - 1.30 - uShape.y) - rs * (p.z - rp) + 0.11 * ax * ax + rcurve) / sqrt(1.0 + rs * rs), 0.14);
  cab = smax(cab, ((ax - 0.820) + 0.34 * (p.y - 0.90)) * 0.9468, 0.09);
  cab = smax(cab, 0.82 - p.y, 0.02);
  cab = smax(cab, -(p.z + 2.33), 0.04);
  float d = smin(body, cab, 0.075);
  float lip = sdBox3(vec3(ax, p.y - 0.905 + 0.050 * ax * ax, p.z + 2.250 - 0.055 * ax * ax), vec3(0.84 * taper, 0.018, 0.070), 0.016);
  d = smin(d, lip, 0.085);
  float rec = sdBox3(vec3(ax, p.y - 0.70, p.z + 2.405), vec3(0.74, 0.118, 0.05), 0.03);
  d = smax(d, -rec, 0.012);
  // raised tail lights: domed lens in a chrome bezel
  vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
  float lrr = length(lc);
  float bez = length(vec2(lrr - 0.090, p.z + 2.368)) - 0.012;
  float lensD = (length(vec3(lc, (p.z + 2.352) * 2.4)) - 0.080) * 0.42;
  float zf = p.z - 1.40, zr = p.z + 1.42;
  // >>> CRASH the wheels move back as a block, without being crushed with the metal
  if (uDmgOn > 0.5) { zf = gWz - 1.40 + gShF; zr = gWz + 1.42 - gShR; }
  // <<< CRASH
  bool front = abs(zf) < abs(zr);
  float zw = front ? zf : zr;
  vec2 wc = vec2(p.y - 0.335, zw);
  float arch = max(length(wc) - 0.405, 0.50 - ax);
  d = smax(d, -arch, 0.03);
  gMat = 1.0;
  if (bez < d) { d = bez; gMat = 3.0; }
  if (lensD < d) { d = lensD; gMat = 5.0; }
  float bump = sdBox3(vec3(sx, p.y - 0.455, abs(p.z + 0.01) - 2.385), vec3(0.960, 0.048, 0.055), 0.04);
  // >>> CRASH bumper hanging on one side, then torn off
  if (uDmgOn > 0.5) {
    float hg = p.z < 0.0 ? uCrashC.x : uCrashC.w, sd = 0.5 + 0.5 * p.x * (p.z < 0.0 ? uCrashD.z : uCrashD.y) / 0.96;
    if (hg > 1.5) bump = 1e3;
    else if (hg > 0.0) bump = sdBox3(vec3(p.x, p.y - 0.455 + hg * 0.26 * sd, abs(p.z + 0.01) - 2.385 - hg * 0.05 * sd), vec3(0.960, 0.048, 0.055), 0.04) * 0.9;
  }
  // <<< CRASH
  if (bump < d) { d = bump; gMat = 3.0; }
  float st = front ? uCarState.y * 0.32 * sign(p.x) : 0.0;
  vec3 pw = vec3(ax - 0.830, wc.x, wc.y);
  float cs = cos(st), sn = sin(st);
  pw.xz = vec2(pw.x * cs - pw.z * sn, pw.x * sn + pw.z * cs);
  // >>> CRASH bent wheel: it steers crooked and leans over
  if (uDmgOn > 0.5) {
    float wb = front ? (p.x < 0.0 ? uWheel.x : uWheel.y) : (p.x < 0.0 ? uWheel.z : uWheel.w);
    if ((front ? (p.x < 0.0 ? uWheelOff.x : uWheelOff.y) : (p.x < 0.0 ? uWheelOff.z : uWheelOff.w)) > 0.5) pw.x += 40.0;     // torn-off wheel: only the wheel arch remains
    if (wb > 0.0) {
      float c1 = cos(wb * 0.42), s1 = sin(wb * 0.42), c2 = cos(wb * 0.30), s2 = sin(wb * 0.30);
      pw.xz = vec2(pw.x * c1 - pw.z * s1, pw.x * s1 + pw.z * c1);
      pw.xy = vec2(pw.x * c2 - pw.y * s2, pw.x * s2 + pw.y * c2);
    }
  }
  // <<< CRASH
  float rw = length(pw.yz);
  float wheel = length(max(vec2(rw - 0.285, abs(pw.x) - 0.075), 0.0)) - 0.05;
  wheel = smax(wheel, -max(rw - 0.205, 0.082 - pw.x), 0.012);
  wheel = min(wheel, max(rw - 0.052, abs(pw.x - 0.090) - 0.028));
  if (wheel < d) { d = wheel; gMat = 2.0; }
  float mir = (length(vec3(ax - 1.000, p.y - 1.005, p.z - 0.62) / vec3(0.052, 0.046, 0.080)) - 1.0) * 0.046;
  mir = min(mir, sdBox3(vec3(ax - 0.955, p.y - 0.985, p.z - 0.62), vec3(0.045, 0.011, 0.011), 0.008));
  // >>> CRASH torn-off mirror
  if (uDmgOn > 0.5 && (p.x < 0.0 ? uParts2.x : uParts2.y) > 0.5) mir = 1e3;
  // <<< CRASH
  if (mir < d) { d = mir; gMat = 3.0; }
  float scoop = sdBox3(vec3(ax - 0.985, p.y - 0.665, p.z + 0.87), vec3(0.045, 0.060, 0.160), 0.022);
  if (uShape.x < 0.5) d = smax(d, -scoop, 0.014);
  // >>> DETAIL saloons and estate: four doors, so a second handle (the same relief, folded in z: no cost); it follows the curve of the hip
  float handle = sdBox3(vec3(ax - 0.945 + 0.030 * smoothstep(0.70, 0.80, p.y) - 0.95 * hip, p.y - 0.812, uShape.x > 0.5 ? abs(p.z + 0.615) - 0.305 : p.z + 0.30), vec3(0.014, 0.011, 0.062), 0.009);
  // <<< DETAIL
  if (handle < d) { d = handle; gMat = 3.0; }
  float plateD = sdBox3(vec3(ax, p.y - 0.345, p.z + 2.372), vec3(0.165, 0.052, 0.007), 0.006);
  if (plateD < d) { d = plateD; gMat = 6.0; }
  float guard = sdBox3(vec3(ax - 0.40, p.y - 0.475, abs(p.z + 0.01) - 2.445), vec3(0.022, 0.062, 0.024), 0.018);
  // >>> CRASH
  if (uDmgOn > 0.5 && (p.z < 0.0 ? uCrashC.x : uCrashC.w) > 0.0) guard = 1e3;
  // <<< CRASH
  if (guard < d) { d = guard; gMat = 3.0; }
  float ex = max(length(vec2(ax - 0.50, p.y - 0.275)) - 0.036, abs(p.z + 2.33) - 0.075);
  if (ex < d) { d = ex; gMat = 4.0; }
  ex = 1e3;
  if (ex < d) { d = ex; gMat = 3.0; }
  // >>> CRASH dented metal, folds in the crumpled zones, buckling hood and trunk; openings left by the parts gone
  gTrou = 0.0; gPiece = 0.0;
  if (uDmgOn > 0.5 && (uParts.x + uParts.y + uParts.z + uParts.w > 0.5 || uOpenParts.x + uOpenParts.y + uOpenParts.z > 0.0)) {
    // hood gone: the bare engine bay, with the block at the bottom; trunk gone: the open boot; door gone: the gaping cabin
    float hole = 1e3;
    if (uParts.x > 0.5 || uOpenParts.z > 0.0) hole = sdBox3(vec3(p.x, p.y - 1.02, p.z - 1.66), vec3(0.70, 0.34, 0.50), 0.09);
    if (uParts.y > 0.5) hole = min(hole, sdBox3(vec3(p.x, p.y - 1.04, p.z + 2.02), vec3(0.66, 0.26, 0.26), 0.08));
    if ((p.x < 0.0 ? uParts.z + uOpenParts.x : uParts.w + uOpenParts.y) > 0.0) hole = min(hole, sdBox3(vec3(abs(p.x) - 1.02, p.y - 0.80, p.z + 0.02), vec3(0.30, 0.42, 0.52), 0.09));
    if (-hole > d) { d = -hole; gMat = 1.0; gTrou = 1.0; }
    if (uParts.x > 0.5 || uOpenParts.z > 0.0) {
      float blockSeg = min(sdBox3(vec3(p.x, p.y - 0.70, p.z - 1.62), vec3(0.30, 0.10, 0.28), 0.04), sdBox3(vec3(abs(p.x) - 0.47, p.y - 0.72, p.z - 1.50), vec3(0.07, 0.07, 0.16), 0.05));
      // >>> DETAIL bare engine: round air filter and two raised rocker covers (evaluated only when the hood is gone)
      blockSeg = min(blockSeg, max(length(vec2(p.x, p.z - 1.60)) - 0.165, abs(p.y - 0.835) - 0.034) - 0.008);
      blockSeg = min(blockSeg, sdBox3(vec3(abs(p.x) - 0.215, p.y - 0.812, p.z - 1.62), vec3(0.050, 0.030, 0.240), 0.022));
      // <<< DETAIL
      if (blockSeg < d) { d = blockSeg; gMat = 3.0; gTrou = 0.0; }
    }
    // unlatched doors and hood: the part, as a slab, pivots on its hinge (door: at the front; hood: at the base of the windscreen)
    float aP = p.x < 0.0 ? uOpenParts.x : uOpenParts.y;
    if (aP > 0.0) {
      float sd = sign(p.x), c = cos(aP), s = sin(aP);
      vec2 q = vec2(p.x - sd * 0.92, p.z - 0.70);
      vec2 f = vec2(q.x * c + q.y * s * sd, q.y * c - q.x * s * sd);          // the point in the closed door's frame
      float porte = sdBox3(vec3(f.x, p.y - 0.615, f.y + 0.56), vec3(0.028, 0.315, 0.56), 0.018);
      if (porte < d) { d = porte; gMat = 1.0; gTrou = 0.0; gPiece = sd; }
    }
    if (uOpenParts.z > 0.0) {
      float c = cos(uOpenParts.z), s = sin(uOpenParts.z);
      vec2 q = vec2(p.y - 0.86, p.z - 1.00);
      vec2 f = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
      float capot = sdBox3(vec3(p.x, f.x - 0.012, f.y - 0.585), vec3(0.76, 0.022, 0.585), 0.02);
      if (capot < d) { d = capot; gMat = 1.0; gTrou = 0.0; gPiece = 2.0; }
    }
  }
  // far from the metal, no need for the damage detail: we only subtract what the folds and the lifted hood can add,
  // BEFORE shortening the step (otherwise a false shell appears around the crumpled zones)
  if (uDmgOn > 0.5 && d > 0.18) d = (d - 0.07 * (uCrush2.y + uCrush2.z) - 0.035) * gStep;
  else if (uDmgOn > 0.5) {
    // a hollow in the metal: flat bottom, sharp edge (same law as the collision shape, so the bodies fit into each other)
    float slope, arD;
    float hollow = dents(p, 1.0, slope, arD);
    // sharp-edged folds: across the crumpled zones, faceted in the hollows. They are what break up the reflections.
    float zf2 = smoothstep(1.10, 1.36, p.z) * uCrush.x, zr2 = smoothstep(-1.68, -1.90, p.z) * uCrush.y * 1.6, fr = zf2 + zr2;
    // irregular folds: spacing and relief change from place to place, like crumpled metal and not a bellows
    float fold = abs(fract(p.z * 3.0 + 0.85 * sin(p.x * 2.3 + p.y * 3.7 + 1.3) + 0.45 * sin(p.z * 7.1 + p.x * 5.0)) - 0.5) * 2.0;
    float relief = 0.55 + 0.45 * abs(sin(p.x * 2.9 + p.z * 1.7 + p.y * 2.1));
    float fold3 = abs(fract((p.z + p.y * 0.9) * 2.1 + 0.4 * sin(p.x * 3.3)) - 0.5) * 2.0;
    float fold2 = abs(fract((p.x * 0.8 + p.y) * 2.3 + 0.31 * sin(p.z * 5.0)) - 0.5) * 2.0;
    d += hollow * (0.80 + 0.20 * fold2) + min(fr, 0.6) * (0.045 * relief * (fold - 0.5) + 0.022 * (fold3 - 0.5) + 0.012 * (fold2 - 0.5)) + min(hollow * 4.0, 1.0) * 0.016 * (fold - 0.5);
    float top = smoothstep(0.74, 0.86, p.y) * (1.0 - smoothstep(0.55, 0.95, abs(p.x)));
    d -= top * (uCrush2.y * 0.070 * exp(-pow((p.z - 1.55) / 0.26, 2.0)) + uCrush2.z * 0.060 * exp(-pow((p.z + 1.95) / 0.22, 2.0)));
    // step size reduced only where the metal is deformed, in proportion to its slope: elsewhere the distance stays exact
    d *= gStep / (1.0 + slope + 1.3 * hollow + 2.2 * fr + 0.4 * (uCrush2.y + uCrush2.z) * top);
  }
  // <<< CRASH
  return d * 0.9;
}
vec3 calcNormal(vec3 p){
  const vec2 e = vec2(0.0022, -0.0022);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

// What the body reflects: sky, ground, buildings on the left, palm trees on the right, scrolling with the road.
vec3 envCar(vec3 R){
  if (uEnvOn > 0.5) {
    vec3 e = textureLod(uEnv, R, gEnvLod).rgb;
    if (uLdr > 0.5) e = e * e * 16.0;
    return e;
  }
  float c = cos(uCarRoad.z), s = sin(uCarRoad.z);
  float Rl = R.x * c - R.z * s;
  float Rf = R.x * s + R.z * c;
  vec3 col;
  if (R.y > 0.0) {
    col = skyBase(R);
    vec2 uv = R.xz / (R.y + 0.16) * 2.3 + vec2(uTime * 0.0035, 3.7);
    float n = fbm2(uv) * 0.62 + vnoise(uv * 3.3 + 7.0) * 0.38;
    vec3 cc = mix(vec3(0.44, 0.40, 0.40), vec3(4.6, 3.9, 3.0), pow(max(dot(R, uSunDir), 0.0), 2.2));
    col = mix(col, cc, smoothstep(0.40, 0.62, n) * 0.85);
    // palm crowns sliding over the roof, the rear window and the wings
    if (Rl > 0.03) {
      float tC = 2.6 / Rl;
      float sC = uCarRoad.x + Rf * tC, hC = 0.8 + R.y * tC;
      float kc = floor(sC / 13.0 + 0.5);
      vec4 pc = palmInfo(kc, 0.0);
      vec2 c2 = vec2(sC - (kc * 13.0 + (pc.r - 0.5) * 4.0), hC - (9.5 + pc.g * 4.5) - 0.4);
      float fr = 0.45 + 0.55 * abs(sin(atan(c2.y, c2.x) * 5.5 + kc));
      float crownR = 1.0 - smoothstep(1.6 * fr, 3.5 * fr, length(c2));
      col = mix(col, vec3(0.055, 0.050, 0.030), crownR * 0.92 * smoothstep(0.03, 0.10, Rl));
    }
  } else {
    col = mix(vec3(0.040, 0.038, 0.036), vec3(0.34, 0.265, 0.20), smoothstep(0.25, 0.85, Rl));
    col = mix(col, hazeColor(R), smoothstep(-0.030, 0.0, R.y) * 0.55);
  }
  if (Rl < -0.04) {
    float tW = (21.0 + uCarRoad.y) / (-Rl);
    float sHit = uCarRoad.x + Rf * tW;
    float hHit = 0.8 + R.y * tW;
    float cell = floor(sHit / 26.0);
    float hB = 9.0 + 26.0 * hash11(cell * 1.7 + 3.0);
    float gap = smoothstep(0.40, 0.47, abs(fract(sHit / 26.0) - 0.5));
    if (hHit < hB && hHit > -1.0) {
      vec3 bc = 0.22 + 0.42 * hash32(vec2(cell, 7.0));
      bc = mix(bc, vec3(0.45), 0.35) * (0.60 + 0.30 * step(0.5, fract(hHit / 3.3)));
      col = mix(col, bc, 0.92 * (1.0 - gap * 0.7) * smoothstep(-0.04, -0.12, Rl));
    }
  } else if (Rl > 0.04) {
    float tW = max(9.4 - uCarRoad.y, 1.0) / Rl;
    float sHit = uCarRoad.x + Rf * tW;
    float hHit = 0.8 + R.y * tW;
    float k = floor(sHit / 13.0 + 0.5);
    vec4 pi = palmInfo(k, 0.0);
    float sk = k * 13.0 + (pi.r - 0.5) * 4.0;
    float Hp = 9.5 + pi.g * 4.5;
    float dx = abs(sHit - sk);
    float trunk = (1.0 - smoothstep(0.14, 0.42, dx)) * step(hHit, Hp) * step(0.0, hHit);
    float crown = 1.0 - smoothstep(1.1, 3.3, length(vec2(dx, hHit - Hp - 0.4)));
    col = mix(col, vec3(0.10, 0.085, 0.055), max(trunk, crown * 0.85));
  }
  return col;
}

vec3 interior(vec3 p, vec3 rd, vec3 rdW){
  vec3 dark = vec3(0.020, 0.020, 0.022);
  if (rd.z <= 0.02) return dark;
  // parcel shelf
  if (rd.y < -0.01) {
    float th = (0.925 - p.y) / rd.y;
    vec3 q = p + rd * th;
    if (th > 0.0 && q.z > -1.66 && q.z < -0.96 && abs(q.x) < 0.66) return vec3(0.060, 0.058, 0.055) * (0.7 + 0.5 * smoothstep(-1.66, -0.96, q.z));
  }
  // back of the rear bench
  float tb = (-0.96 - p.z) / rd.z;
  if (tb > 0.0) {
    vec3 q = p + rd * tb;
    if (q.y < 0.985 - 0.04 * smoothstep(0.3, 0.6, abs(q.x))) return vec3(0.17, 0.105, 0.060) * (0.22 + 0.50 * smoothstep(0.55, 0.985, q.y)) * (0.86 + 0.14 * step(0.5, fract(q.x * 6.0)));
  }
  // beyond: clear windscreen, front seats, headrests and driver in silhouette
  vec3 col = dark;
  float den = rd.y + 0.62 * rd.z;
  float tw = abs(den) > 1e-4 ? -((p.y - 0.90) + 0.62 * (p.z - 1.13)) / den : -1.0;
  vec3 qw = p + rd * tw;
  if (tw > 0.0 && abs(qw.x) < 0.62 && qw.y > 0.92 && qw.y < 1.28)
    col = hazeColor(rdW) * 0.20 + skyBase(normalize(rdW + vec3(0.0, 0.3, 0.0))) * 0.05;
  // steering wheel and top of the dashboard, in silhouette in front of the windscreen
  float tv = (0.46 - p.z) / rd.z;
  if (tv > 0.0) {
    vec3 qv = p + rd * tv;
    float wheelR = abs(length(vec2(qv.x + 0.36, (qv.y - 1.00) * 1.25)) - 0.165) - 0.017;
    float spoke = max(abs(qv.y - 1.00) - 0.014, abs(qv.x + 0.36) - 0.16);
    float dash = qv.y - (0.945 + 0.012 * cos(qv.x * 4.0));
    col = mix(vec3(0.014), col, smoothstep(-0.003, 0.010, min(min(wheelR, spoke), dash)));
  }
  float ts = (-0.05 - p.z) / rd.z;
  if (ts > 0.0) {
    vec3 ps = p + rd * ts;
    float axisSign = abs(ps.x);
    float seat = max(abs(axisSign - 0.36) - 0.22, ps.y - 1.03);
    float rest = max(abs(axisSign - 0.36) - 0.095, abs(ps.y - 1.11) - 0.085) - 0.015;
    float head = length(vec2(ps.x + 0.36, (ps.y - 1.135) * 0.9)) - 0.105;
    col = mix(vec3(0.17, 0.105, 0.060) * 0.42, col, smoothstep(-0.004, 0.014, min(seat, rest)));
    col = mix(vec3(0.018, 0.015, 0.013), col, smoothstep(-0.004, 0.014, head));
  }
  return col;
}

// >>> DETAIL 3D cabin behind the windows, readable from every angle: seats and headrests, bench, parcel shelf,
// dashboard, steering wheel, door trims, headliner; the ray that leaves through another window shows the scenery.
// (replaces interior(), which only drew the inside seen from behind.) p: point on the window, rd: ray, frame of the intact car.
vec3 upholstery(){
  float ks = fract(gCarId * 5.3);
  return ks < 0.30 ? vec3(0.30, 0.165, 0.075) : (ks < 0.55 ? vec3(0.050, 0.046, 0.044) : (ks < 0.80 ? vec3(0.24, 0.040, 0.030) : vec3(0.40, 0.35, 0.26)));
}
float tBox(vec3 o, vec3 iv, vec3 c, vec3 h, out vec3 nb){
  vec3 a = (c - o) * iv, b = abs(iv) * h, t0 = a - b, t1 = a + b;
  float tn = max(t0.x, max(t0.y, t0.z)), tf = min(t1.x, min(t1.y, t1.z));
  nb = step(vec3(tn), t0);
  return (tn < tf && tn > 0.0) ? tn : 1e9;
}
// >>> OCCUPANTS a sphere (head): distance along the ray, or 1e9
float tBall(vec3 o, vec3 r, vec3 c, float rad){
  vec3 oc = o - c; float b = dot(oc, r), cc = dot(oc, oc) - rad * rad, h = b * b - cc;
  if (h < 0.0) return 1e9;
  float t = -b - sqrt(h);
  return t > 0.0 ? t : 1e9;
}
// <<< OCCUPANTS
vec3 cabin(vec3 p, vec3 rd, vec3 rdW){
  float sy = uShape.y, four = step(0.5, uShape.x), brk = step(1.5, uShape.x);
  vec3 r = rd + step(abs(rd), vec3(1e-4)) * 2e-4, iv = 1.0 / r;
  vec3 o = p + r * 0.015;
  vec3 leather = upholstery(), trimColour = leather * 0.40 + 0.010;
  float tM = 1e9, what = 0.0, t;
  vec3 nb, nH = vec3(0.0, 1.0, 0.0), cuH = vec3(0.0);
  // reclined seat backs: we shear the ray (z slides with height); in this frame the cushions stay straight boxes
  vec3 oS = o + vec3(0.0, 0.0, 0.20 * (o.y - 0.70)), rS = r + vec3(0.0, 0.0, 0.20 * r.y);
  rS += step(abs(rS), vec3(1e-4)) * 2e-4;
  vec3 ivS = 1.0 / rS, cB = vec3(0.0), hB = vec3(1.0);                       // centre and half sizes of the cushion hit, to round it
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? -0.36 : 0.36;
    cB = vec3(sx, 0.86, -0.10); t = tBox(oS, ivS, cB, vec3(0.225, 0.235, 0.065), nb); if (t < tM) { tM = t; nH = nb; what = 1.0; cuH = cB; hB = vec3(0.225, 0.235, 0.065); }          // seat back
    cB = vec3(sx, 1.150, -0.105); t = tBox(oS, ivS, cB, vec3(0.105, 0.062, 0.042), nb); if (t < tM) { tM = t; nH = nb; what = 1.0; cuH = cB; hB = vec3(0.105, 0.062, 0.042); }      // headrests
  }
  cB = vec3(0.0, 0.84, -1.04); t = tBox(oS, ivS, cB, vec3(0.66, 0.215, 0.07), nb); if (t < tM) { tM = t; nH = nb; what = 1.0; cuH = cB; hB = vec3(0.66, 0.215, 0.07); }             // rear bench
  t = tBox(o, iv, vec3(0.0, 0.615 - 0.065 * brk, -1.72), vec3(0.70, 0.315 - 0.065 * brk, 0.60), nb); if (t < tM) { tM = t; nH = nb; what = 2.0; }   // parcel shelf; the estate's load floor
  t = tBox(o, iv, vec3(0.0, 0.795, 0.80), vec3(0.72, 0.150, 0.34), nb); if (t < tM) { tM = t; nH = nb; what = 3.0; }            // dashboard
  t = tBox(o, iv, vec3(-0.36, 1.00, 0.37), vec3(0.172, 0.172, 0.011), nb);                                                       // steering wheel: rim, hub, three spokes
  if (t < tM) {
    vec3 qv = o + r * t;
    float rv = length(qv.xy - vec2(-0.36, 1.00));
    if (nb.z < 0.5 || abs(rv - 0.156) < 0.016 || rv < 0.036 || (rv < 0.156 && (abs(qv.y - 1.00) < 0.014 || (abs(qv.x + 0.36) < 0.014 && qv.y < 1.00)))) { tM = t; nH = nb; what = 4.0; }
  }
  // >>> OCCUPANTS a driver in each moving car (not in parked cars: uShape.z zero), sometimes a passenger.
  // Seated against the seat back (same shear), head in front of the headrest, arms towards the wheel. Skin, hair and clothes drawn per car.
  vec3 nV = vec3(0.0); bool isTrue = false; float who = 0.0;
  if (uShape.z > 0.0005 && uOcc3d < 0.5) {
    for (int i = 0; i < 2; i++) {
      float sx = i == 0 ? -0.36 : 0.36;
      if (i == 1 && fract(gCarId * 13.7) > 0.38) break;                    // a passenger about one time in three
      float hs = 0.93 + 0.10 * fract(gCarId * (i == 0 ? 3.1 : 7.9));        // the person's size
      t = tBox(oS, ivS, vec3(sx, 0.72 + 0.19 * hs, 0.055), vec3(0.17, 0.19 * hs, 0.09), nb);           // torso
      if (t < tM) { tM = t; nH = nb; what = 7.0; who = float(i); isTrue = false; }
      t = tBox(o, iv, vec3(sx, 0.765, 0.25), vec3(0.165, 0.065, 0.19), nb);                            // thighs
      if (t < tM) { tM = t; nH = nb; what = 9.0; who = float(i); isTrue = false; }
      vec3 cT = vec3(sx, 0.72 + 0.43 * hs + uShape.y * 0.5, 0.040);
      t = tBall(oS, normalize(rS), cT, 0.090);                                                           // head
      if (t < 1e8) { t /= length(rS); if (t < tM) { tM = t; what = 6.0; who = float(i); isTrue = true; vec3 qh = oS + rS * t; nV = normalize(qh - cT); } }
      for (int j = 0; j < 2; j++) {                                                                         // arms: towards the wheel (driver), on the knees (passenger)
        float bx = sx + (j == 0 ? -0.155 : 0.155);
        t = i == 0 ? tBox(o, iv, vec3(mix(bx, sx + (j == 0 ? -0.12 : 0.12), 0.5), 0.99, 0.19), vec3(0.040, 0.042, 0.16), nb)
                   : tBox(o, iv, vec3(bx, 0.90, 0.12), vec3(0.040, 0.11, 0.08), nb);
        if (t < tM) { tM = t; nH = nb; what = 7.5; who = float(i); isTrue = false; }
      }
    }
  }
  // <<< OCCUPANTS
  if (r.y < 0.0) { t = (0.71 - o.y) * iv.y; if (t > 0.0 && t < tM) { tM = t; nH = vec3(0.0, 1.0, 0.0); what = 5.0; isTrue = false; } }           // seat cushions, carpet
  // where the ray exits: opposite side, roof, windscreen, rear window
  float rs = uShape.x < 0.5 ? 0.215 : (uShape.x < 1.5 ? 0.62 : 1.7), rp = uShape.x < 0.5 ? -0.32 : (uShape.x < 1.5 ? -1.00 : -1.98);
  float tS = (sign(r.x) * 0.755 - o.x) * iv.x;
  float tR = r.y > 0.0 ? (1.262 + sy - o.y) * iv.y : 1e9;
  float fW = (o.y - 0.90) + 0.62 * (o.z - 1.13), dW = r.y + 0.62 * r.z;
  float tW = dW > 1e-4 && fW < 0.0 ? -fW / dW : 1e9;
  float fL = (o.y - 1.30 - sy) - rs * (o.z - rp), dL = r.y - rs * r.z;
  float tL = dL > 1e-4 && fL < 0.0 ? -fL / dL : 1e9;
  if (tS <= 0.0) tS = 1e9;
  float tX = min(min(tS, tR), min(tW, tL));
  vec3 col;
  if (tM < tX) {
    vec3 q = o + r * tM;
    vec3 nFW = normalize(uCarRot * (isTrue ? nV : -sign(r) * nH));
    vec3 lumH = ambient(nFW) * 0.34 + SUN_E * max(dot(nFW, uSunDir), 0.0) * (0.11 - 0.08 * nH.y);
    lumH *= mix(0.35, 1.0, smoothstep(0.66, 1.10, q.y));                    // the bottom of the cabin stays in shadow
    if (what < 1.5) {
      // ribbed upholstery; the cushion rounds off: its sides turn and darken, its top corners fade
      vec3 lq = (oS + rS * tM - cuH) / hB;
      float rc = min(hB.x, hB.z) * 0.85;                                    // radius of the top corners
      vec2 corner = max(vec2(mix(abs(lq.x) * hB.x - hB.x, abs(lq.z) * hB.z - hB.z, nH.x), lq.y * hB.y - hB.y) + rc, 0.0);
      float camber = 1.0 - 0.45 * pow(mix(max(abs(lq.x), max(lq.y, 0.0)), abs(lq.z), max(nH.x, nH.y)), 3.0);
      col = leather * mix(1.0, 0.91 + 0.09 * stripesFn(q.x / 0.085, 0.80, 0.085), nH.z) * camber;
      col = mix(col, vec3(0.02), (1.0 - nH.y) * edgeMask(length(corner) - rc));
    }
    else if (what > 5.5) {
      // >>> OCCUPANTS skin, hair, top and trousers, unique to each person
      float k = fract(gCarId * (who < 0.5 ? 17.3 : 29.1));
      vec3 skinTone = k < 0.25 ? vec3(0.55, 0.36, 0.26) : (k < 0.5 ? vec3(0.36, 0.22, 0.14) : (k < 0.75 ? vec3(0.20, 0.12, 0.075) : vec3(0.62, 0.45, 0.34)));
      float kc = fract(k * 7.31 + 0.2);
      vec3 hair = kc < 0.4 ? vec3(0.025, 0.018, 0.012) : (kc < 0.7 ? vec3(0.12, 0.07, 0.035) : (kc < 0.85 ? vec3(0.40, 0.30, 0.16) : vec3(0.30, 0.29, 0.28)));
      float kv = fract(k * 3.77 + 0.6);
      vec3 haut = kv < 0.2 ? vec3(0.62, 0.62, 0.60) : (kv < 0.4 ? vec3(0.06, 0.08, 0.16) : (kv < 0.6 ? vec3(0.40, 0.06, 0.05) : (kv < 0.8 ? vec3(0.05, 0.05, 0.05) : vec3(0.10, 0.30, 0.34))));
      vec3 qT = oS + rS * tM;
      if (what < 6.5) col = (nV.y > 0.30 || nV.z < -0.35) ? hair : skinTone;      // the head: hair on top and at the back, face in front
      else if (what < 7.25) col = haut;
      else if (what < 8.0) col = qT.z > 0.30 ? skinTone : haut;                    // arms: sleeve, then the hand on the wheel
      else col = vec3(0.07, 0.08, 0.11);
      // <<< OCCUPANTS
    }
    else if (what < 2.5) col = trimColour * 0.8;
    else if (what < 3.5) {
      col = vec3(0.020, 0.019, 0.018);
      if (nH.z > 0.5) {
        // the dashboard's face: wood strip, two dials behind the wheel
        col = mix(col, vec3(0.20, 0.075, 0.026), step(abs(q.y - 0.885), 0.030));
        float rc = length(vec2(abs(q.x + 0.36) - 0.085, q.y - 0.885));
        col = mix(col, vec3(0.45, 0.44, 0.40), step(abs(rc - 0.046), 0.006));
        col = mix(col, vec3(0.012), step(rc, 0.040));
      }
    } else if (what < 4.5) col = vec3(0.016, 0.015, 0.015);
    else {
      float av = step(abs(abs(q.x) - 0.36), 0.225) * step(abs(q.z - 0.16), 0.26), ar = step(abs(q.x), 0.66) * step(abs(q.z + 0.74), 0.26);
      col = mix(trimColour * 0.5, leather, max(av, ar));
    }
    col *= lumH * (what > 5.5 ? 5.0 : 1.0);      // OCCUPANTS: a little more light on the people, so you can make them out behind the tinted glass
  } else {
    vec3 q = o + r * tX;
    bool isOpen = false;
    col = vec3(0.028, 0.026, 0.024);                                        // pillars, window openings
    if (tX == tS) {
      float zfb = rp + (q.y - 1.30 - sy) / rs, zws = 1.13 - (q.y - 0.90) / 0.62, zB = mix(-0.27, -0.40, four);
      isOpen = q.y > 0.955 && q.y < 1.225 + sy && q.z > zfb + 0.45 && q.z < zws - 0.165 && abs(q.z - zB) > 0.027 && (brk < 0.5 || abs(q.z + 1.10) > 0.036);
      if (q.y < 0.955) col = trimColour * (0.70 + 0.30 * step(abs(q.y - 0.85), 0.028));     // door trim and its armrest
    } else if (tX == tW) isOpen = abs(q.x) < 0.62 && q.y > 0.93;
    else if (tX == tL) isOpen = abs(q.x) < 0.60 && q.y > 0.96 && (uShape.x > 0.5 || (q.z > -1.66 && q.z < -0.50));
    else col = vec3(0.17, 0.16, 0.14);                                      // headliner
    col *= ambient(-rdW) * 0.55;
    if (isOpen) {
      // through the other window: the scenery, darkened by a second layer of tinted glass
      gEnvLod = 1.5;
      col = envCar(rdW);
      gEnvLod = 0.0;
      col = col / (1.0 + 0.45 * max(col.r, max(col.g, col.b))) * vec3(0.60, 0.70, 0.65);
    }
  }
  // from afar, the inside blends into an average dimness
  return mix(col, vec3(0.035, 0.035, 0.036), sat(gPx / 0.05 - 0.4));
}
// <<< DETAIL

float gMirror = 0.0;      // SSR: how much the lacquer mirrors here (for the screen-space reflections)
void main(){
  gLumLoc = streetLights(uCarRoad.xy, 1.0, vec3(0.0, 1.0, 0.0)) * 0.45;      // TIME OF DAY: the car passes under the streetlights
  vec3 rdW = normalize(vWorld - uCam);
  vec3 ro = (uCam - uCarPos) * uCarRot;
  vec3 rd = rdW * uCarRot;
  vec3 inv = 1.0 / rd;
  vec3 t0 = (uBoxC - uBoxH - ro) * inv, t1 = (uBoxC + uBoxH - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float tN = max(max(tn.x, tn.y), max(tn.z, 0.0));
  float tF = min(min(tf.x, tf.y), tf.z);
  if (tN >= tF) discard;
  // >>> DETAIL the ray only travels through the volumes that contain the car, not the whole box: the body over the full length,
  // the cabin above, the wheels below. Above the hood and the boot, under the floor between the wheels, no more grazing
  // march that leads nowhere. (damaged car: the body goes down to the ground, a bumper may hang)
  {
    float yB = uDmgOn > 0.5 ? uBoxC.y - uBoxH.y : 0.20;
    vec2 tA = vec2(1e9, -1e9), tB;
    vec3 c0, c1, cn, cf;
    c0 = (vec3(-uBoxH.x, yB, -uBoxH.z) + vec3(uBoxC.x, 0.0, uBoxC.z) - ro) * inv; c1 = (vec3(uBoxH.x, 1.07, uBoxH.z) + vec3(uBoxC.x, 0.0, uBoxC.z) - ro) * inv;
    cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
    if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
    c0 = (vec3(-0.90, 1.07, uShape.x > 1.5 ? -2.50 : -1.80) - ro) * inv; c1 = (vec3(0.90, uBoxC.y + uBoxH.y, 1.30) - ro) * inv;
    cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
    if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
    if (uDmgOn < 0.5) {
      c0 = (vec3(-uBoxH.x, uBoxC.y - uBoxH.y, 0.93) - ro) * inv; c1 = (vec3(uBoxH.x, 0.20, 1.87) - ro) * inv;
      cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
      if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
      c0 = (vec3(-uBoxH.x, uBoxC.y - uBoxH.y, -1.89) - ro) * inv; c1 = (vec3(uBoxH.x, 0.20, -0.95) - ro) * inv;
      cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
      if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
    }
    if (uDmgOn > 0.5 && uOpenParts.z > 0.0) {      // hood lifted: it sticks out above the body
      c0 = (vec3(-0.85, 0.70, 0.90) - ro) * inv; c1 = (vec3(0.85, 0.96 + 1.17 * sin(uOpenParts.z), 2.40) - ro) * inv;
      cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
      if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
    }
    if (tA.x >= tA.y) discard;
    tN = tA.x; tF = tA.y;
  }
  // <<< DETAIL
  float t = tN;
  bool hit = false;
  // >>> DETAIL the march keeps the distance read at the hit point: the shape isn't re-read afterwards (material and frames are already up to date),
  // and the normal makes do with three reads instead of four. These two saved evaluations pay for the dressing.
  float dHit = 0.0;
  // LOADING: ONE call of the shape for the whole pixel, in one loop that goes through its stages: the march, then the normal (3 reads),
  // the hollows (2), the car's shadow on itself (up to 14). Direct3D's compiler (Chrome on Windows) copies the shape into every place
  // it is called: with four calls the first compile of this shader took 36 to 47 s and froze the page. Same reads, same picture.
  vec3 p = ro, n = vec3(0.0), sl = uSunDir * uCarRot;
  float m = 0.0, mTrou = 0.0, mZo = 0.0, mYo = 0.0, mPiece = 0.0;
  float a1 = 0.0, a2 = 0.0, ts = 0.06, sh = 1.0;
  bool selfSh = false;
  int stage = 0, k = 0;
  for (int i = uZero; i < 64 + 3 + 2 + 14; i++) {
    vec3 q = stage == 0 ? ro + rd * t
           : stage == 1 ? p + vec3(k == 0 ? 0.0022 : 0.0, k == 1 ? 0.0022 : 0.0, k == 2 ? 0.0022 : 0.0)
           : stage == 2 ? p + n * (k == 0 ? 0.045 : 0.17)
           : p + n * 0.014 + sl * ts;
    float dd = map(q);
    if (stage == 0) {      // the march (64 steps at most)
      if (dd < 0.0012 * (1.0 + t * 0.03)) {
        // >>> CRASH what the shape knows about the hit point: inside an opening, position in the intact car
        hit = true; dHit = dd; p = q; m = gMat; mTrou = gTrou; mZo = gZo; mYo = gYo; mPiece = gPiece; stage = 1; k = 0;
      } else { t += dd; if (t > tF || i >= 63) break; }
    } else if (stage == 1) {      // >>> DETAIL normal by forward differences, from the distance already known
      if (k == 0) n.x = dd; else if (k == 1) n.y = dd; else n.z = dd;
      if (++k == 3) { n = normalize(n - dHit); stage = 2; k = 0; }
    } else if (stage == 2) {      // ambient occlusion: the shape itself blocks the sky in the hollows (two reads)
      if (k == 0) a1 = dd / 0.9; else a2 = dd / 0.9;
      if (++k == 2) { selfSh = uCarState.w > 0.5 && dot(uCarRot * n, uSunDir) > 0.0; if (!selfSh) break; stage = 3; k = 0; }
    } else {      // shadow the car casts on itself (spoiler, mirrors, roof), for the player's car
      float hh = dd / 0.9;
      sh = min(sh, 9.0 * hh / ts);
      ts += clamp(hh, 0.035, 0.28);
      if (sh < 0.02 || ts > 2.6 || ++k >= 14) break;
    }
  }
  if (!hit) discard;
  { vec3 fw = fwidth(p); gPx = 0.5 * (fw.x + fw.y + fw.z) + 1e-5; }
  gCarId = fract(dot(uPaint, vec3(12.9898, 78.233, 37.719)) * 43.758 + uShape.x * 0.37 + uShape.y * 3.1 + uShape.z * 0.618);
  // <<< DETAIL
  vec3 nW = normalize(uCarRot * n);
  vec3 wp = uCarPos + uCarRot * p;
  float ax = abs(p.x);
  float hero = uCarState.w;

  vec3 V = -rdW;
  float ndv = max(dot(nW, V), 0.0);
  vec3 R = reflect(rdW, nW);
  float F = 0.065 + 0.935 * pow(1.0 - ndv, 5.0);
  vec2 sunL = sunLocal(uCarRoad.z);
  float tEl = sunTanEl();
  float vis = 1.0 - palmShadow(vec2(uCarRoad.x + p.z, uCarRoad.y + p.x), p.y, sunL, tEl);
  float ndl = max(dot(nW, uSunDir), 0.0);
  float aoY = mix(0.35, 1.0, smoothstep(0.18, 0.80, p.y));
  // ambient occlusion: the shape itself blocks the sky in the hollows
  // >>> DETAIL two reads of the shape instead of three, coefficients retuned (same darkening in a right-angled hollow)
  float aoS = sat(1.0 - (max(0.045 - a1, 0.0) * 6.5 + max(0.17 - a2, 0.0) * 2.1));
  vec3 fwN = fwidth(n);      // curvature of the metal, to chip the lacquer off the edges of the folds
  // <<< DETAIL
  aoY *= mix(0.40, 1.0, aoS);
  // shadow the car casts on itself (spoiler, mirrors, roof), for the player's car
  if (selfSh) vis *= sat(sh);
  float sunSpec = pow(max(dot(R, uSunDir), 0.0), 900.0) * 55.0 + pow(max(dot(R, uSunDir), 0.0), 60.0) * 1.1;
  // >>> CRASH the material is read in the intact car's frame: grille, lights, stripes and windows follow the crumpled metal
  if (uDmgOn > 0.5 && (m < 1.5 || m > 2.5)) { p.z = mZo; p.y = mYo; }
  // <<< CRASH
  vec3 col;

  if (m < 1.5) {
    // body, windows, lights
    vec3 alb = uPaint;
    float up = smoothstep(0.30, 0.60, n.y);
    float st = smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * up * uStripes;
    st = max(st, smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * step(p.z, -2.20) * step(0.80, p.y) * uStripes);
    alb = mix(alb, uPaint2, st);
    float pin = max(1.0 - smoothstep(0.004, 0.009, abs(ax - 0.052)), 1.0 - smoothstep(0.004, 0.009, abs(ax - 0.385))) * up * uStripes;
    alb = mix(alb, uPaint2, pin * 0.9);
    // >>> POLICE black and white: white doors and roof, gold pinstripe, gold star on the front doors
    if (uPolice > 0.5) {
      float flanc = step(0.55, abs(n.x));
      float porte = flanc * (1.0 - smoothstep(0.93, 0.97, abs(p.z + 0.02))) * smoothstep(0.33, 0.36, p.y) * (1.0 - smoothstep(0.86, 0.89, p.y));
      float roofOf = smoothstep(1.06, 1.10, p.y) * up;
      alb = mix(uPaint, uPaint2, max(porte, roofOf));
      alb = mix(alb, vec3(0.62, 0.44, 0.10), flanc * (1.0 - smoothstep(0.008, 0.014, abs(p.y - 0.355))));
      vec2 qe = vec2(p.z - 0.52, p.y - 0.62);
      const vec2 k1 = vec2(0.809016994, -0.587785252), k2 = vec2(-0.809016994, -0.587785252);
      qe.x = abs(qe.x); qe -= 2.0 * max(dot(k1, qe), 0.0) * k1; qe -= 2.0 * max(dot(k2, qe), 0.0) * k2; qe.x = abs(qe.x); qe.y -= 0.10;
      vec2 ba = 0.42 * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
      float hS = clamp(dot(qe, ba) / dot(ba, ba), 0.0, 0.10), dS = length(qe - ba * hS) * sign(qe.y * ba.x - qe.x * ba.y);
      alb = mix(alb, vec3(0.80, 0.58, 0.14), flanc * (1.0 - smoothstep(-0.004, 0.004, dS)));
    }
    // <<< POLICE
    float dust = smoothstep(0.66, 0.26, p.y) * (0.45 + 0.55 * vnoise(vec2(p.z * 5.0, p.y * 9.0))) * 0.40 + smoothstep(-2.05, -2.36, p.z) * 0.10;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), dust * 0.55);
    // >>> DETAIL four doors for the saloons and the estate; road grime behind the wheels;
    // fake wood sides on some estates, vinyl roof on the big saloon
    float four = step(0.5, uShape.x), brk = step(1.5, uShape.x);
    float sty = uShape.x + step(0.05, uShape.y) * step(uShape.x, 1.5) * four * 2.0;      // 0 fastback, 1 saloon, 2 estate, 3 big saloon
    float zB = mix(-0.27, -0.40, four);                                                   // centre pillar
    float sideOffM = smoothstep(0.70, 0.90, abs(n.x));
    float zRoue = abs(p.z - 1.40) < abs(p.z + 1.42) ? p.z - 1.40 : p.z + 1.42;
    float rRoue = length(vec2(p.y - 0.335, zRoue));                                         // distance to the nearest wheel's axis
    float proj = smoothstep(0.64, 0.32, p.y) * smoothstep(0.05, -0.30, zRoue) * smoothstep(1.00, 0.50, -zRoue) * sideOffM;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), proj * 0.50 * (0.35 + 0.65 * vnoise(vec2(p.z * 8.0, p.y * 44.0))));
    float gleam = 1.0, bois = 0.0, vinyle = 0.0;
    float wsP = (p.y - 0.90) + 0.62 * (p.z - 1.13);                                         // behind the windscreen plane: negative
    if (brk > 0.5 && fract(gCarId * 3.7) > 0.35) {
      float dB = max(sdR2(vec2(p.z + 0.02, p.y - 0.625), vec2(2.13, 0.165), 0.05), 0.462 - rRoue);     // the panel goes around the wheel arches
      bois = edgeMask(-dB) * sideOffM;
      float vein = vnoise(vec2(p.z * 2.2 + 3.0 * vnoise(vec2(p.z * 0.9, p.y * 5.0)), p.y * 64.0)) * 0.65 + vnoise(vec2(p.z * 6.0, p.y * 150.0)) * 0.35;
      alb = mix(alb, mix(vec3(0.105, 0.045, 0.018), vec3(0.29, 0.155, 0.060), vein), bois);
      alb = mix(alb, vec3(0.50, 0.40, 0.24), streakMask(dB + 0.013, 0.011) * sideOffM);             // light trim around the panel
      gleam = 1.0 - 0.45 * bois;
    }
    if (sty > 2.5) {
      vinyle = edgeMask(p.y - 0.952) * edgeMask(-0.10 - wsP);
      float kv = fract(gCarId * 9.1);
      vec3 cv = uPaint.r + uPaint.g + uPaint.b > 0.36 ? (kv < 0.6 ? vec3(0.020, 0.019, 0.018) : vec3(0.060, 0.028, 0.018)) : (kv < 0.6 ? vec3(0.27, 0.24, 0.19) : vec3(0.020, 0.019, 0.018));      // dark on a light body, and the other way round
      cv *= 0.78 + 0.44 * vnoise(p.xz * 230.0 + p.y * 170.0);                               // grain
      cv *= 1.0 - 0.45 * streakMask(ax - 0.42, 0.004) * up;                                      // two seams along the roof
      alb = mix(alb, cv, vinyle);
      gleam = 1.0 - 0.93 * vinyle;
    }
    // <<< DETAIL
    // vitres
    float rsl = uShape.x < 0.5 ? 0.215 : (uShape.x < 1.5 ? 0.62 : 1.7);
    float rpv = uShape.x < 0.5 ? -0.32 : (uShape.x < 1.5 ? -1.00 : -1.98);
    float zfb = rpv + (p.y - 1.30 - uShape.y) / rsl;
    float zws = 1.13 - (p.y - 0.90) / 0.62;
    float rwin = smoothstep(-1.66, -1.62, p.z) * (1.0 - smoothstep(-0.52, -0.48, p.z)) * (1.0 - smoothstep(0.575, 0.605, ax)) * step(0.955, p.y) * smoothstep(0.5, 0.7, n.y);
    float wsh = smoothstep(0.50, 0.54, p.z) * (1.0 - smoothstep(1.04, 1.08, p.z)) * (1.0 - smoothstep(0.60, 0.63, ax)) * step(0.93, p.y) * smoothstep(0.2, 0.45, n.z);
    if (uShape.x > 0.5) {
      float rearP = (p.y - 1.30 - uShape.y) - rsl * (p.z - rpv);
      rwin = (1.0 - smoothstep(0.03, 0.06, abs(rearP))) * smoothstep(0.96, 0.99, p.y) * (1.0 - smoothstep(1.19 + uShape.y, 1.23 + uShape.y, p.y)) * (1.0 - smoothstep(0.60, 0.63, ax)) * step(p.z, rpv + 0.25);
    }
    float side = smoothstep(0.50, 0.62, abs(n.x)) * smoothstep(0.945, 0.965, p.y) * (1.0 - smoothstep(1.215 + uShape.y, 1.235 + uShape.y, p.y))
      * smoothstep(zfb + 0.42, zfb + 0.47, p.z) * (1.0 - smoothstep(zws - 0.19, zws - 0.14, p.z));
    // >>> DETAIL pillars: the centre one moves back on the four-doors, which also have a quarter light at the front; the estate's rear pillar
    side *= smoothstep(0.022, 0.032, abs(p.z - zB));
    side *= mix(1.0, smoothstep(0.004, 0.010, abs(p.z - 0.40)), four);
    side *= mix(1.0, smoothstep(0.030, 0.042, abs(p.z + 1.10)), brk);
    // <<< DETAIL
    float gl = max(rwin, max(wsh, side));
    float trim = smoothstep(0.03, 0.30, gl) * (1.0 - smoothstep(0.70, 0.97, gl));
    // rear panel: round lights, plate with no text
    float tp = step(p.z, -2.345) * (1.0 - smoothstep(0.730, 0.742, ax)) * (1.0 - smoothstep(0.110, 0.120, abs(p.y - 0.70)));
    float lr = min(length(vec2(ax - 0.600, p.y - 0.70)), length(vec2(ax - 0.385, p.y - 0.70)));
    float lamp = tp * (1.0 - smoothstep(0.076, 0.084, lr));
    float ring = tp * smoothstep(0.078, 0.084, lr) * (1.0 - smoothstep(0.094, 0.100, lr));
    float plate = tp * (1.0 - smoothstep(0.165, 0.175, ax)) * (1.0 - smoothstep(0.070, 0.078, abs(p.y - 0.70)));
    // front: grille and headlights
    float fp = step(2.30, p.z) * (1.0 - smoothstep(0.60, 0.62, ax)) * (1.0 - smoothstep(0.105, 0.115, abs(p.y - 0.63)));
    float hl = step(2.25, p.z) * (1.0 - smoothstep(0.085, 0.095, length(vec2(ax - 0.72, p.y - 0.64))));
    // door shut lines and sills
    // >>> DETAIL door shut lines: rounded-corner outline, from the sill to the belt line; two doors per side on the saloons and the estate
    float zP2 = mix(-0.46, -0.42, four);
    float dPorte = abs(sdR2(vec2(p.z - 0.5 * (0.70 + zP2), p.y - 0.80), vec2(0.5 * (0.70 - zP2), 0.485), 0.06));
    if (four > 0.5) dPorte = min(dPorte, abs(sdR2(vec2(p.z + 0.72, p.y - 0.80), vec2(0.30, 0.485), 0.06)));
    float seam = streakMask(dPorte, 0.0042) * smoothstep(0.6, 0.8, abs(n.x)) * step(p.y, 0.945);
    // <<< DETAIL
    float sill = 1.0 - smoothstep(0.27, 0.31, p.y);

    vec3 dif = alb * (SUN_E * ndl * vis + ambient(nW) * aoY) * (0.72 + 0.28 * ndv);
    gEnvLod = 1.0;
    vec3 env = envCar(R);
    env = env / (1.0 + 0.28 * max(env.r, max(env.g, env.b)));
    gEnvLod = 0.0;
    vec3 envN = envCar(R);
    envN = envN / (1.0 + 0.16 * max(envN.r, max(envN.g, envN.b)));
    // >>> DETAIL the lacquer doesn't shine on the vinyl, nor as much on the wood
    col = dif + (env * F * aoY * 1.15 + SUN_E * sunSpec * vis) * gleam;
    gMirror = F * aoY * gleam;
    // <<< DETAIL
    // metallic flakes in the lacquer, visible up close on the player's car
    vec3 fc = floor(p * 380.0);
    float fk = hash21(fc.xz + fc.y * 17.0);
    vec3 fn = normalize(nW + (hash32(fc.xz + fc.y * 5.0) - 0.5) * 0.55);
    float flake = step(0.955, fk) * pow(max(dot(fn, normalize(V + uSunDir)), 0.0), 26.0);
    // >>> DETAIL … and, much more subtle, on traffic cars filmed up close
    col += SUN_E * flake * 0.9 * vis * mix(0.12, 1.0, hero) * gleam * (1.0 - st) * (1.0 - smoothstep(0.0025, 0.0060, fwidth(p.x) + fwidth(p.z)));
    // <<< DETAIL
    col *= 1.0 - 0.75 * seam;
    col = mix(col, envN * 0.7, (1.0 - smoothstep(0.011, 0.016, length(vec2(p.x, p.z + 2.19)))) * up);
    col *= 1.0 - 0.80 * step(-1.03, p.z) * step(p.z, -0.71) * step(abs(p.y - 0.665), 0.062) * smoothstep(0.985, 0.955, ax) * step(0.9, ax) * (1.0 - step(0.5, uShape.x));
    // >>> DETAIL hood and boot: rounded-corner outlines (the estate has no boot, but a roof rack); cowl grille at the base of the windscreen
    float lidL = streakMask(abs(sdR2(vec2(p.x, p.z - 1.735), vec2(0.775, 0.545), 0.09)), 0.0045);
    float lidF = streakMask(abs(sdR2(vec2(p.x, p.z + 1.995), vec2(0.705, 0.275), 0.07)), 0.0045) * (1.0 - brk) * step(p.y, 0.945);
    col *= 1.0 - 0.66 * max(lidL, lidF) * up;
    col *= 1.0 - 0.60 * stripesFn((p.z - 1.085) / 0.017, 0.45, 0.017) * step(abs(p.z - 1.137), 0.044) * (1.0 - smoothstep(0.60, 0.64, ax)) * up * (1.0 - smoothstep(0.03, 0.20, gl));
    if (brk > 0.5 && p.y > 1.20) {
      // roof rack: two chrome rails, four crossbars, and their shadow on the roof
      float dRail = max(abs(ax - 0.555), abs(p.z + 1.40) - 0.66), dTrav = max(abs(abs(abs(p.z + 1.40) - 0.44) - 0.22), ax - 0.555);
      float gal = max(streakMask(dRail, 0.011), streakMask(dTrav, 0.008)) * up;
      col *= 1.0 - 0.45 * max(streakMask(dRail - 0.016, 0.010), streakMask(dTrav - 0.012, 0.008)) * up * (1.0 - gal);
      col = mix(col, envN * 0.72 + SUN_E * sunSpec * vis * 0.5, gal);
    }
    if (brk > 0.5 && p.z < -2.25 && n.z < -0.5) {
      // the estate's tailgate: its shut line and its handle
      col *= 1.0 - 0.66 * streakMask(abs(sdR2(vec2(p.x, p.y - 1.05), vec2(0.80, 0.50), 0.05)), 0.0045) * step(p.y, 0.95);
      col = mix(col, env * 0.7, edgeMask(-sdR2(vec2(p.x, p.y - 0.885), vec2(0.075, 0.012), 0.008)));
    }
    // <<< DETAIL
    float sideM = smoothstep(0.70, 0.90, abs(n.x));
    float crease = (1.0 - smoothstep(0.003, 0.011, abs(p.y - 0.775))) * sideM * step(abs(p.z), 2.1);
    col *= 1.0 - 0.35 * crease;
    float strip = (1.0 - smoothstep(0.012, 0.018, abs(p.y - 0.345))) * sideM * step(abs(p.z), 1.02);
    // >>> DETAIL handle plates (two per side on the four-doors), lock, side moulding with a black insert, vinyl edging
    float handle = (1.0 - smoothstep(0.055, 0.062, abs(four > 0.5 ? abs(p.z + 0.615) - 0.305 : p.z + 0.30))) * (1.0 - smoothstep(0.013, 0.018, abs(p.y - 0.815))) * sideM;
    float dSer = length(vec2(p.z + 0.215, p.y - 0.768));
    handle = max(handle, edgeMask(0.0105 - dSer) * sideM);
    float bag = streakMask(p.y - 0.585, 0.013) * sideM * step(abs(p.z + 0.02), 2.10) * smoothstep(0.445, 0.470, rRoue) * four * (1.0 - bois);
    bag = max(bag, vinyle * max(streakMask(p.y - 0.958, 0.005), streakMask(wsP + 0.106, 0.005)));
    col = mix(col, env * 0.7, max(strip, max(handle, bag)));
    col = mix(col, vec3(0.012), max(streakMask(p.y - 0.585, 0.0045) * bag * four, edgeMask(0.0030 - abs(p.z + 0.215)) * edgeMask(0.0070 - abs(p.y - 0.768)) * sideM * 0.9));
    // <<< DETAIL
    float vents = (1.0 - smoothstep(0.010, 0.016, abs(fract((p.z + 0.98) / 0.075) - 0.5) * 0.075)) * step(-0.98, p.z) * step(p.z, -0.755) * step(abs(p.y - 0.66), 0.055) * sideM;
    // >>> DETAIL the wing vents only exist on the fastback: on the four-doors, that's the rear door
    col *= 1.0 - 0.85 * vents * (1.0 - four);
    // <<< DETAIL
    float mkR = step(p.z, -2.06) * step(-2.19, p.z) * step(abs(p.y - 0.640), 0.020) * sideM;
    col = mix(col, vec3(0.16, 0.012, 0.010) * (ambient(nW) + SUN_E * 0.4), mkR);
    // >>> DETAIL side marker lights: ribbed glass in a chrome bezel; orange at the front, red at the rear
    {
      float dR = sdR2(vec2(p.z + 2.125, p.y - 0.640), vec2(0.065, 0.020), 0.008), dA = sdR2(vec2(p.z - 2.085, p.y - 0.640), vec2(0.060, 0.020), 0.008);
      float dM = min(dR, dA);
      vec3 cm = (dR < dA ? vec3(0.16, 0.012, 0.010) : vec3(0.50, 0.17, 0.012)) * (ambient(nW) + SUN_E * (0.25 + 0.5 * ndl * vis)) * (0.70 + 0.30 * stripesFn(p.z / 0.011, 0.5, 0.011));
      col = mix(col, cm + env * 0.06, edgeMask(-dM) * sideM);
      col = mix(col, env * 0.7, streakMask(dM - 0.004, 0.004) * sideM);
    }
    // <<< DETAIL
    col = mix(col, vec3(0.012) + env * 0.03, sill);
    col = mix(col, vec3(0.014) + env * 0.03, step(p.z, -2.22) * (1.0 - smoothstep(0.36, 0.40, p.y)));
    float zfa = p.z - 1.40, zra = p.z + 1.42;
    float inArch = step(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)), 0.430) * step(0.52, ax) * step(ax, 0.93);
    // >>> DETAIL wheel arch: dusty metal rather than a black hole (an upside-down car shows it to the sun)
    col = mix(col, vec3(0.030, 0.027, 0.024) * (ambient(nW) * 0.55 + SUN_E * ndl * vis * 0.5) * (0.6 + 0.8 * vnoise(vec2(p.z * 14.0, p.y * 14.0 + ax * 9.0))), inArch);
    // <<< DETAIL
    float lipA = (1.0 - smoothstep(0.004, 0.013, abs(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)) - 0.418))) * step(0.90, ax) * step(0.30, p.y);
    col = mix(col, envN * 0.75, lipA * 0.85);
    if (tp > 0.5) {
      col = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl + ambient(nW)) * (0.70 + 0.30 * mix(step(0.5, fract(p.x * 34.0)), 0.5, sat(fwidth(p.x * 34.0) * 1.3))) + env * 0.02;
      col = mix(col, env * 0.55, (1.0 - smoothstep(0.004, 0.008, abs(abs(p.y - 0.70) - 0.106))) * 0.9);
      vec3 lens = vec3(0.17, 0.009, 0.009) * (0.5 + 0.5 * smoothstep(0.084, 0.0, lr)) * (ambient(nW) + SUN_E * 0.3);
      lens *= 0.62 + 0.38 * mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
      lens += vec3(0.50, 0.03, 0.02) * (1.0 - smoothstep(0.0, 0.014, length(vec2(lr - 0.045, 0.0)))) * 0.10;
      lens += vec3(1.0, 0.07, 0.03) * (0.012 + 1.4 * uSkyK.z + 9.0 * uCarState.x) * (0.6 + 0.4 * smoothstep(0.084, 0.02, lr));
      float lcx = length(vec2(ax - 0.600, p.y - 0.70)) < length(vec2(ax - 0.385, p.y - 0.70)) ? 0.600 : 0.385;
      lens += vec3(1.0, 0.85, 0.75) * (1.0 - smoothstep(0.004, 0.016, length(vec2(ax - lcx - 0.024, p.y - 0.728)))) * 0.9;
      col = mix(col, lens + env * 0.10, lamp);
      col = mix(col, env * 0.55 + SUN_E * sunSpec * 0.4, ring);
      float cap = 1.0 - smoothstep(0.048, 0.054, length(vec2(p.x, p.y - 0.70)));
      plate *= 0.0;
      float rv = length(vec2(ax - 0.215, p.y - 0.70));
      col = mix(col, vec3(0.42, 0.42, 0.40) * (ambient(nW) + SUN_E * 0.3) * (0.7 + 0.3 * step(0.5, fract(rv * 60.0))) + env * 0.08, 1.0 - smoothstep(0.034, 0.039, rv));
      col = mix(col, env * 0.55, smoothstep(0.034, 0.039, rv) * (1.0 - smoothstep(0.044, 0.049, rv)));
      col = mix(col, env * 0.50 * (0.5 + 0.5 * smoothstep(0.050, 0.030, length(vec2(p.x, p.y - 0.70)))), cap);
      vec3 pl = vec3(0.52, 0.50, 0.40) * (SUN_E * ndl + ambient(nW));
      pl *= 1.0 - 0.55 * step(0.55, hash21(floor(vec2(p.x * 26.0, p.y * 14.0)))) * step(abs(p.y - 0.70), 0.042) * step(ax, 0.13);
      col = mix(col, pl, plate);
    }
    // >>> DETAIL front face, one design per body style: grille in its chrome surround (slats, honeycomb, vertical slats, two
    // half grilles), headlights with domed, ribbed glass over a silver bowl, ringed with chrome (round, double or rectangular),
    // indicators and plate under the bumper. (replaces the barred grille and the plain disc headlights)
    if (p.z > 2.10 && n.z > 0.25) {
      vec2 f2 = vec2(ax, p.y - 0.632);
      vec3 lumF = SUN_E * ndl * vis + ambient(nW) * aoY;
      gEnvLod = 2.0;
      vec3 chr = envCar(reflect(rdW, normalize(nW + vec3(0.0, 0.55, 0.0))));      // rounded-profile trim strips: they catch the sky, in a blurry reflection
      gEnvLod = 0.0;
      chr = mix(chr, vec3(dot(chr, vec3(0.30, 0.50, 0.20))), 0.45) * 0.70 + SUN_E * sunSpec * vis * 0.4;
      vec3 bottomPart = vec3(0.010, 0.010, 0.011) * lumF + env * 0.02;
      float gw = sty < 0.5 ? 0.800 : (sty < 1.5 ? 0.455 : (sty < 2.5 ? 0.500 : 0.560));
      float dG = sdR2(f2, vec2(gw, 0.104), 0.030);
      float bar, dL;
      vec2 lp;
      if (sty < 0.5) {
        bar = max(stripesFn(p.y / 0.026, 0.34, 0.026), edgeMask(0.011 - ax)) * edgeMask(0.592 - ax);        // the slats stop at the headlights, set in the opening
        lp = (f2 - vec2(0.690, 0.0)) / 0.080; dL = (length(lp) - 1.0) * 0.080;
      } else if (sty < 1.5) {
        bar = max(stripesFn(p.y / 0.030, 0.26, 0.030), stripesFn(ax / 0.030 + 0.5, 0.26, 0.030));
        lp = (f2 - vec2(ax < 0.655 ? 0.585 : 0.727, 0.0)) / 0.063; dL = (length(lp) - 1.0) * 0.063;
        float dP = sdR2(f2 - vec2(0.656, 0.0), vec2(0.158, 0.085), 0.030);          // mounting plate of the double headlights
        col = mix(col, vec3(0.055, 0.055, 0.058) * lumF + env * 0.05, edgeMask(-dP));
        col = mix(col, chr, streakMask(dP - 0.005, 0.006));
      } else if (sty < 2.5) {
        bar = max(stripesFn(ax / 0.024 + 0.5, 0.40, 0.024), streakMask(p.y - 0.632, 0.007));
        lp = (f2 - vec2(0.674, 0.0)) / vec2(0.110, 0.068); dL = sdR2(f2 - vec2(0.674, 0.0), vec2(0.110, 0.068), 0.018);
      } else {
        bar = stripesFn(p.y / 0.034, 0.42, 0.034);
        lp = (f2 - vec2(0.702, 0.0)) / 0.084; dL = (length(lp) - 1.0) * 0.084;
      }
      float within = edgeMask(-dG) * (sty > 2.5 ? edgeMask(ax - 0.060) : 1.0);                // the big saloon keeps a body-coloured nose between its two grilles
      col = mix(col, mix(bottomPart, chr, bar * 0.92), within);
      col = mix(col, chr, streakMask(dG - 0.007, 0.008) * (sty > 2.5 ? edgeMask(ax - 0.050) : 1.0));
      if (dL < 0.03) {
        float sg = p.x < 0.0 ? -1.0 : 1.0, rl = min(length(lp), 1.0);
        vec3 bulge = vec3(lp.x * sg, lp.y, 0.0);
        vec3 nG = normalize(uCarRot * normalize(n + bulge * 0.42));                 // the glass: domed, the sky's reflection slides over it
        vec3 nB = normalize(uCarRot * normalize(n - bulge * 0.95));                 // the reflector bowl: hollow, the image flips inside it
        vec3 RG = reflect(rdW, nG);
        float FG = 0.05 + 0.95 * pow(1.0 - max(dot(nG, V), 0.0), 5.0), sG = max(dot(RG, uSunDir), 0.0);
        vec3 bowl = envCar(reflect(rdW, nB));
        bowl = bowl / (1.0 + 0.35 * max(bowl.r, max(bowl.g, bowl.b)));
        float stries = (0.70 + 0.30 * stripesFn(lp.x * 5.0, 0.5, 0.016)) * (1.0 - 0.30 * streakMask((abs(lp.y) - 0.45) * 0.07, 0.0035));
        vec3 lampe = (bowl * 0.80 + vec3(0.60, 0.57, 0.50) * lumF * 0.22) * stries * mix(1.0, 0.50, smoothstep(0.50, 1.0, rl));
        lampe = mix(lampe, vec3(0.025) + bowl * 0.30, edgeMask((0.17 - length(lp)) * 0.07));               // bulb cover
        lampe += vec3(0.90, 0.85, 0.70) * 0.12 * (1.0 - rl);
        lampe += envCar(RG) * FG * 0.9 + SUN_E * (pow(sG, 500.0) * 30.0 + pow(sG, 40.0) * 0.6) * vis;
        lampe += vec3(1.0, 0.94, 0.80) * 6.0 * uSkyK.z * (1.0 - 0.5 * rl);      // TIME OF DAY: headlights on at night
        // >>> CRASH broken headlight: the glass has shattered (some remains in the bezel), the bowl is black
        if (uDmgOn > 0.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) {
          float ec = hash21(floor(lp * 7.0 + gCarId * 13.0 + sg * 3.0));
          lampe = vec3(0.016, 0.016, 0.017) * lumF * (0.6 + 0.8 * ec) + envCar(RG) * FG * 0.45 * step(0.62, ec) * smoothstep(0.55, 0.85, rl);
        }
        // <<< CRASH
        col = mix(col, lampe, edgeMask(-dL));
        col = mix(col, chr, streakMask(dL - 0.0065, 0.0065));
      }
      // orange indicators and plate, under the bumper
      float dC = sdR2(vec2(ax - 0.585, p.y - 0.350), vec2(0.085, 0.024), 0.010);
      col = mix(col, vec3(0.55, 0.19, 0.012) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.55 * (0.70 + 0.30 * stripesFn(ax / 0.012, 0.5, 0.012)) + env * 0.05, edgeMask(-dC));
      col = mix(col, chr, streakMask(dC - 0.004, 0.004));
      float dPl = sdR2(vec2(p.x, p.y - 0.347), vec2(0.152, 0.043), 0.008);
      if (dPl < 0.01) col = mix(col, plateColour(vec2(-p.x, p.y - 0.347), lumF, env), edgeMask(-dPl));
    }
    // <<< DETAIL
    // >>> DETAIL
    vec3 habV = vec3(0.0);        // the cabin seen through this window, kept for the broken glass
    // <<< DETAIL
    gProfV = smoothstep(0.5, 0.95, gl);
    if (gl > 0.01) {
      float Fg = 0.115 + 0.885 * pow(1.0 - ndv, 5.0);
      vec3 eg = envN * envN / (envN + vec3(0.75));
      // >>> DETAIL the cabin shows faintly behind the windows; tinted band at the top of the windscreen, wipers at rest, rear window demister
      habV = cabin(p, rd, rdW);
      vec3 tv = vec3(0.86, 0.96, 0.90) * mix(vec3(1.0), vec3(0.42, 0.70, 0.60), wsh * smoothstep(1.185 + uShape.y, 1.265 + uShape.y, p.y));
      vec3 g = habV * (1.0 - Fg) * tv + eg * Fg + SUN_E * sunSpec * vis * 0.6;
      if (wsh > 0.5) {
        vec2 qe = vec2(p.x < -0.04 ? p.x + 0.50 : p.x, p.z);
        float dBal = sdSeg2(qe, vec2(-0.02, 1.040), vec2(0.44, 0.975));
        float armPair = streakMask(sdSeg2(qe, vec2(-0.02, 1.085), vec2(0.21, 1.008)), 0.0040);
        g = mix(g, vec3(0.012) * (SUN_E * ndl * vis + ambient(nW)) + envN * 0.02, streakMask(dBal, 0.0095));      // the rubber blade
        g = mix(g, envN * 0.65 + SUN_E * sunSpec * vis * 0.4, max(armPair, streakMask(dBal, 0.0032)));               // the arm and the frame, chrome
      } else if (rwin > 0.5 && four > 0.5 && brk < 0.5) g *= 1.0 - 0.22 * stripesFn(p.y / 0.026, 0.14, 0.026) * step(ax, 0.50);
      // <<< DETAIL
      col = mix(col, g, smoothstep(0.5, 0.95, gl));
      col = mix(col, envN * 0.60, trim * 0.8);
    }
    // >>> CRASH crumpled and scratched metal, cracked or missing windows
    if (uDmgOn > 0.5) {
      float slopeS, edgeLineS;
      float dz = dents(p, 0.75, slopeS, edgeLineS);
      dz += 0.22 * (smoothstep(1.12, 1.5, p.z) * uCrush.x + smoothstep(-1.70, -1.95, p.z) * uCrush.y * 1.6);
      // where the metal has worked, the lacquer has chipped: dulled paint, a few scratches down to the metal. No applied pattern:
      // it's the folded shape that reads, through its broken reflections.
      float use = smoothstep(0.03, 0.20, dz) * (1.0 - smoothstep(0.5, 0.95, gl));
      vec3 lum = SUN_E * ndl * vis + ambient(nW);
      float grain = vnoise(vec2(p.x * 83.0 + p.y * 61.0, p.z * 79.0));
      float scratch = smoothstep(0.86, 0.97, vnoise(vec2((p.x + p.y * 0.7) * 140.0, p.z * 5.0 + p.y * 3.0)));
      col = mix(col, uPaint * lum * 0.9 + col * 0.25, use * 0.42);
      col = mix(col, vec3(0.40, 0.41, 0.43) * lum, use * scratch * 0.75);
      col *= 1.0 - 0.16 * use * grain;
      // >>> DETAIL crumpled metal keeps its colour: the lacquer chips off the edges of the folds (grey primer, then shiny bare metal),
      // and long scratches run in the direction of the impact
      {
        col = mix(col, uPaint * lum * 0.9 + col * 0.25, use * 0.30);            // an even duller lacquer: the folds no longer streak the body with reflections
        // where it flakes: the sharp edges (curvature of the metal, in 1/m), the crests of the folds in the crumpled zones, the rim of the hollows
        float edgeLine = smoothstep(12.0, 34.0, length(fwN) / gPx);
        float foldP = abs(fract(p.z * 3.0 + 0.85 * sin(p.x * 2.3 + p.y * 3.7 + 1.3) + 0.45 * sin(p.z * 7.1 + p.x * 5.0)) - 0.5) * 2.0;
        float frP = smoothstep(1.10, 1.36, p.z) * uCrush.x + smoothstep(-1.68, -1.90, p.z) * uCrush.y * 1.6;
        edgeLine = max(edgeLine, (1.0 - smoothstep(0.02, 0.17, min(foldP, 1.0 - foldP))) * sat(frP / 0.30));
        edgeLine = max(edgeLine, sat(5.0 * edgeLineS - 0.55)) * use;
        float flakeMat = smoothstep(0.30, 0.62, vnoise(vec2(p.x * 31.0 + p.y * 17.0, p.z * 29.0 - p.y * 11.0)) * 0.6 + vnoise(vec2(p.x * 97.0 - p.y * 61.0, p.z * 89.0 + p.y * 43.0)) * 0.4);
        col = mix(col, vec3(0.20, 0.19, 0.18) * lum, edgeLine * 0.65 * (0.35 + 0.65 * flakeMat));
        col = mix(col, vec3(0.40, 0.41, 0.43) * lum + env * 0.32, edgeLine * smoothstep(0.45, 0.85, flakeMat) * 0.80);
        float scratched = smoothstep(0.66, 0.80, vnoise(vec2(p.z * 2.4 + p.y * 1.2, p.y * 90.0 + ax * 55.0))) * smoothstep(0.30, 0.60, vnoise(vec2(p.z * 1.3 + 4.0, p.y * 2.1)));
        col = mix(col, mix(vec3(0.20, 0.19, 0.18), vec3(0.40, 0.41, 0.43), scratched) * lum + env * 0.18 * scratched, scratched * use * 0.65);
      }
      // <<< DETAIL
      // inside exposed by a part gone: dark raw metal, lit like the rest (not a black hole)
      // >>> DETAIL what a part gone reveals (instead of uniform raw metal): engine bay with body-coloured inner wings, radiator
      // and firewall; lined boot with its spare wheel; cutaway cabin. The underbody is handled further down, for all cars.
      if (mTrou > 0.5) {
        vec3 lumT = SUN_E * ndl * vis * 0.9 + ambient(nW) * 1.4;
        float sal = vnoise(vec2(p.x * 11.0 + p.y * 8.0, p.z * 11.0));
        vec3 ct = vec3(0.050, 0.052, 0.056) * (0.55 + 0.75 * sal);
        if (p.z > 1.05) {
          ct = mix(uPaint * 0.50 + 0.008, vec3(0.035, 0.033, 0.030), 0.25 + 0.50 * sal);                 // inner wings: matte paint, grime
          if (n.z < -0.5) {
            // radiator: core with fine fins, header tank, cap
            float dRd = sdR2(vec2(p.x, p.y - 0.800), vec2(0.40, 0.105), 0.015);
            ct = mix(ct, vec3(0.012) + vec3(0.085, 0.080, 0.070) * stripesFn(p.x / 0.009, 0.5, 0.009), edgeMask(-dRd));
            ct = mix(ct, vec3(0.030, 0.030, 0.032), edgeMask(-dRd) * edgeMask(p.y - 0.865));
            ct = mix(ct, vec3(0.30, 0.30, 0.31), edgeMask(0.022 - length(vec2(p.x + 0.20, p.y - 0.895))));
          } else if (n.z > 0.5) {
            // firewall: round brake servo, running wiring loom
            float rb = length(vec2(p.x + 0.36, p.y - 0.86));
            ct = vec3(0.034, 0.034, 0.037) * (0.7 + 0.5 * sal);
            ct = mix(ct, vec3(0.014), edgeMask(0.115 - rb));
            ct = mix(ct, vec3(0.22, 0.22, 0.23), streakMask(rb - 0.075, 0.004));
            ct = mix(ct, vec3(0.010), streakMask(p.y - 0.80 - 0.03 * sin(p.x * 9.0), 0.006) * step(-0.2, p.x));
          } else if (n.y > 0.5) ct = vec3(0.022, 0.021, 0.020) * (0.6 + 0.8 * sal);
        } else if (p.z < -1.6) {
          ct = vec3(0.045, 0.043, 0.040) * (0.70 + 0.60 * vnoise(p.xz * 110.0 + p.y * 60.0));           // boot carpet
          if (n.y > 0.5) {
            float rr = length(vec2(p.x - 0.14, p.z + 2.02));
            ct = mix(ct, vec3(0.016, 0.016, 0.017) * (0.75 + 0.25 * stripesFn(rr / 0.012, 0.5, 0.012)), edgeMask(0.245 - rr));       // spare wheel lying flat
            ct = mix(ct, vec3(0.17, 0.17, 0.18) * (0.6 + 0.4 * edgeMask(length(vec2(abs(p.x - 0.14) - 0.055, abs(p.z + 2.02) - 0.055)) - 0.018)), edgeMask(0.135 - rr));
          }
        } else {
          // door gone: the front seat in profile, the dashboard, the sill
          vec3 leather = upholstery();
          ct = leather * 0.16 + 0.006;
          if (abs(n.x) > 0.5) {
            float dSg = min(sdR2(vec2(p.z + 0.11 + (p.y - 0.86) * 0.20, p.y - 0.86), vec2(0.070, 0.250), 0.040), sdR2(vec2(p.z - 0.15, p.y - 0.600), vec2(0.270, 0.085), 0.050));
            dSg = min(dSg, sdR2(vec2(p.z + 0.170, p.y - 1.165), vec2(0.042, 0.062), 0.030));
            ct = mix(ct, leather * (0.85 + 0.15 * stripesFn((p.z + p.y) / 0.07, 0.8, 0.07)), edgeMask(-dSg));
            ct = mix(ct, vec3(0.020, 0.019, 0.018), edgeMask(p.z - 0.43) * edgeMask(0.945 - p.y));
            ct = mix(ct, vec3(0.014), streakMask(sdSeg2(vec2(p.z, p.y), vec2(0.30, 0.84), vec2(0.385, 1.15)), 0.013));
          } else if (n.y > 0.5) ct = mix(leather * 0.12 + 0.01, vec3(0.30, 0.30, 0.31), streakMask(ax - 0.90, 0.02));
        }
        col = ct * lumT;
      }
      // broken glass (replaces the regular tiling): web of cracks around an impact point, crushed glass, a hole that shows the cabin;
      // fallen side windows: some teeth remain in the seal
      bool lat = side >= max(rwin, wsh);
      float gv = lat ? (p.x < 0.0 ? uGlass.z : uGlass.w) : (wsh >= rwin ? uGlass.x : uGlass.y);       // each window has its own state
      bool sansPorte = lat && (p.x < 0.0 ? uParts.z + uOpenParts.x : uParts.w + uOpenParts.y) > 0.0 && p.z > zP2 - 0.03;
      if ((gv > 0.5 || sansPorte) && gl > 0.5) {
        vec3 lumV = ambient(nW) + SUN_E * (0.25 + ndl * vis);
        if (sansPorte) col = habV;       // the door is gone, or open, with its window
        else if (lat && gv > 1.5) {
          float kd = p.z * 34.0 + 2.0 * vnoise(vec2(p.z * 9.0, 3.0));
          float rest_of = min(min(p.y - 0.955, 1.225 + uShape.y - p.y), abs(p.z - zB) - 0.03) - (1.0 - 2.0 * abs(fract(kd) - 0.5)) * (0.004 + 0.075 * pow(hash11(floor(kd) + 7.0 * sign(p.x)), 3.0));
          col = mix(habV, vec3(0.80, 0.86, 0.84) * lumV * (0.30 + 0.45 * vnoise(p.zy * 300.0)), edgeMask(-rest_of) * 0.85);
        } else {
          vec2 uv = lat ? vec2(p.z - (p.z > zB ? 0.18 : -0.74), p.y - 1.09) : (wsh >= rwin ? vec2(p.x, (p.y - 1.10) * 1.9) : vec2(p.x, uShape.x < 0.5 ? p.z + 1.08 : (p.y - 1.10 - 0.5 * uShape.y) * 1.6));
          float holeV, grV = gCarId + (lat ? 0.37 + 0.11 * sign(p.x) + (p.z > zB ? 0.0 : 0.23) : (wsh >= rwin ? 0.0 : 0.71)) + fract(uDents[0].x * 3.1 + uDents[0].z * 1.7);
          float fel = lat ? glassStack(uv, grV, holeV) : brokenGlass(uv, grV, holeV);
          col = mix(col, vec3(0.80, 0.86, 0.84) * lumV * 0.62 + SUN_E * pow(max(dot(R, uSunDir), 0.0), 14.0) * 0.5 * vis, fel);
          col = mix(col, habV, holeV);
        }
      }
      // <<< DETAIL
    }
    // <<< CRASH
    // >>> CRASH scratched bands where the metal scraped; inner face of an open door, underside of a lifted hood
    if (uDmgOn > 0.5 && mTrou < 0.5 && mPiece == 0.0) col = scratchIt(col, p, SUN_E * ndl * vis + ambient(nW) * aoY, env);
    if (mPiece != 0.0) {
      float aO = mPiece > 1.5 ? uOpenParts.z : (mPiece < 0.0 ? uOpenParts.x : uOpenParts.y);
      vec3 outside = mPiece > 1.5 ? vec3(0.0, cos(aO), -sin(aO)) : vec3(mPiece * cos(aO), 0.0, sin(aO));
      if (dot(n, outside) < -0.3) col = vec3(0.032, 0.030, 0.028) * (SUN_E * ndl * vis + ambient(nW)) * (0.85 + 0.3 * vnoise(vec2(p.z * 5.0, p.y * 5.0))) * 0.8 + env * 0.03;
    }
    // <<< CRASH
    // >>> DETAIL raised underbody: exhaust line and silencers, propshaft, axle, chassis rails, sump, fuel tank
    if (n.y < -0.55 && p.y < 0.31 && mTrou < 0.5) col = underbody(p.xz, uCarRot, V, vis, uPaint);
    // <<< DETAIL
  } else if (m < 2.5) {
    // roue
    float zf = p.z - 1.40, zr = p.z + 1.42;
    // >>> CRASH same setback for drawing the rim
    if (uDmgOn > 0.5) { zf += gShF; zr -= gShR; }
    // <<< CRASH
    float zw = abs(zf) < abs(zr) ? zf : zr;
    vec2 q = vec2(p.y - 0.335, zw);
    float aoWheel = mix(0.30, 1.0, smoothstep(0.50, 0.20, p.y));
    float r = length(q);
    float ang = atan(q.x, q.y) + uCarRoad.w * sign(p.x);
    float a5 = abs(fract(ang * 0.79577) - 0.5) * 2.0;
    float spoke = 1.0 - smoothstep(0.26, 0.40, a5 * (0.55 + r * 2.6));
    spoke = mix(spoke, 0.42, sat(uCarState.z / 7.0));
    vec3 env = envCar(R);
    vec3 pulls = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl * vis + ambient(nW) * aoY) + env * 0.025 * F;
    pulls *= 1.0 + 0.5 * (1.0 - smoothstep(0.004, 0.009, abs(r - 0.262)));
    vec3 chrome = vec3(0.40, 0.40, 0.42) * (SUN_E * ndl * vis + ambient(nW)) * 0.75 + env * 0.45 + SUN_E * sunSpec * 0.5;
    float still = 1.0 - sat(uCarState.z / 6.0);
    vec3 disc = vec3(0.16, 0.155, 0.15) * (SUN_E * ndl * vis + ambient(nW)) * (0.75 + 0.25 * step(0.5, fract(r * 70.0))) * step(0.062, r) * step(r, 0.175) + vec3(0.010);
    vec3 rim = mix(disc, chrome, spoke);
    float nut = (1.0 - smoothstep(0.009, 0.013, length(vec2(r - 0.088, a5 * 0.628 * r)))) * still;
    rim = mix(rim, vec3(0.02), nut);
    rim = mix(rim, chrome, smoothstep(0.180, 0.188, r));
    rim = mix(chrome * 0.9, rim, smoothstep(0.050, 0.058, r));
    float tread = (1.0 - smoothstep(0.004, 0.010, abs(abs(ax - 0.830) - 0.045))) * smoothstep(0.315, 0.330, r);
    pulls *= 1.0 - 0.6 * tread;
    // >>> DETAIL one rim per body style (the fastback keeps its five spokes; saloon: body-coloured steel wheel, domed hubcap and
    // trim ring; estate: full finned hubcap; big saloon: wire spokes); detailed tyre sidewalls, tread blocks
    {
      float flou = sat(uCarState.z / 7.0);                       // the wheel turns: the angular patterns blur
      vec3 lumR = SUN_E * ndl * vis + ambient(nW);
      float flanc = smoothstep(0.55, 0.85, abs(n.x));
      float lap = 6.2832 * max(r, 0.02);                        // length of one turn at this radius
      float sty = uShape.x + step(0.05, uShape.y) * step(uShape.x, 1.5) * step(0.5, uShape.x) * 2.0;
      vec3 rdir = vec3(0.0, q / max(r, 1e-3));                   // radial direction, in the car's frame
      if (sty > 0.5 && sty < 1.5) {
        float ao2 = (fract(ang * 10.0 / 6.2832) - 0.5) * lap / 10.0;
        float hearing = mix(edgeMask(0.012 - length(vec2(r - 0.148, ao2 * 0.5))), 0.25, flou);
        rim = mix(mix(uPaint, vec3(0.03), 0.2) * lumR * 0.9 + env * 0.08 * F, vec3(0.004), hearing * 0.92);
        vec3 RE = reflect(rdW, normalize(uCarRot * normalize(n + rdir * (r / 0.105) * 0.9)));
        vec3 capPart = envCar(RE) * 0.85 + SUN_E * pow(max(dot(RE, uSunDir), 0.0), 200.0) * 12.0 * vis;
        rim = mix(rim, capPart, edgeMask(0.105 - r));
        rim = mix(rim, vec3(0.008), streakMask(r - 0.109, 0.0035));
        rim = mix(rim, chrome, edgeMask(r - 0.178));
      } else if (sty > 1.5 && sty < 2.5) {
        float ail = mix(stripesFn(ang * 30.0 / 6.2832, 0.5, lap / 30.0), 0.5, flou);
        rim = chrome * mix(1.0, 0.35 + 0.65 * ail, edgeMask(r - 0.070) * edgeMask(0.186 - r));
        rim = mix(rim, uPaint * lumR * 0.9 + env * 0.08 * F, edgeMask(0.052 - r));
        rim = mix(rim, vec3(0.008), max(streakMask(r - 0.066, 0.003), streakMask(r - 0.190, 0.003)));
      } else if (sty > 2.5) {
        float ka = ang * 26.0 / 6.2832;
        float wire = mix(max(stripesFn(ka + r * 21.0, 0.24, lap / 26.0), stripesFn(ka - r * 21.0, 0.24, lap / 26.0)), 0.40, flou);
        rim = mix(vec3(0.010) + env * 0.03, chrome, wire);
        vec3 RE = reflect(rdW, normalize(uCarRot * normalize(n + rdir * (r / 0.062) * 0.9)));
        rim = mix(rim, envCar(RE) * 0.85 + SUN_E * pow(max(dot(RE, uSunDir), 0.0), 200.0) * 12.0 * vis, edgeMask(0.062 - r));
        rim = mix(rim, chrome, edgeMask(r - 0.186));
      }
      float fl = flanc * smoothstep(0.214, 0.220, r);
      pulls *= 1.0 + 0.40 * streakMask(r - 0.233, 0.004) * fl - 0.30 * streakMask(r - 0.299, 0.0025) * fl;
      pulls *= 1.0 - 0.20 * stripesFn(r / 0.0055, 0.5, 0.0055) * smoothstep(0.302, 0.306, r) * step(r, 0.326) * fl;
      if (sty > 0.5) pulls = mix(pulls, vec3(0.40, 0.39, 0.35) * lumR, streakMask(r - 0.266, sty > 2.5 ? 0.011 : 0.0045) * fl);      // pinstripe or whitewall
      float pave = mix(stripesFn(ang * 44.0 / 6.2832 + step(ax, 0.830) * 0.5, 0.56, lap / 44.0), 0.56, flou);
      pulls *= 1.0 - 0.45 * (1.0 - pave) * (1.0 - flanc) * smoothstep(0.310, 0.325, r);
    }
    // <<< DETAIL
    col = mix(rim, pulls, smoothstep(0.208, 0.216, r));
    col *= mix(0.35, 1.0, smoothstep(0.84, 0.95, ax)) * mix(0.62, 1.0, aoWheel);
  } else if (m < 3.5) {
    vec3 env = envCar(R);
    col = env * 0.86 * aoY * mix(0.30, 1.0, smoothstep(0.430, 0.475, p.y)) + SUN_E * sunSpec * vis;
    float nl = min(abs(ax - 0.600), abs(ax - 0.385));
    col += vec3(0.30, 0.018, 0.012) * (1.0 - smoothstep(0.04, 0.22, nl)) * smoothstep(0.455, 0.50, p.y) * step(p.z, -2.0) * 0.22;
    // >>> DETAIL bumpers: rubber strip along the blade, padded overriders; mirrors: the glass in its housing; bare engine
    {
      vec3 lightsC = SUN_E * ndl * vis + ambient(nW) * aoY;
      bool hangs = uDmgOn > 0.5 && (p.z < 0.0 ? uCrashC.x : uCrashC.w) > 0.0;
      if (abs(p.z) > 2.30 && !hangs) {
        float rush = streakMask(p.y - 0.455, 0.0085) * step(0.70, abs(n.z)) * step(ax, 0.90);
        float bufferOf = edgeMask(0.013 - abs(ax - 0.40)) * step(2.455, abs(p.z + 0.01)) * step(abs(p.y - 0.475), 0.050);
        col = mix(col, vec3(0.014, 0.014, 0.015) * lightsC + env * 0.02, max(rush, bufferOf));
      }
      if (p.y > 0.93 && ax > 0.90 && abs(p.z - 0.62) < 0.11 && n.z < -0.45) {
        float dMi = (length(vec2((ax - 1.000) / 0.043, (p.y - 1.005) / 0.037)) - 1.0) * 0.037;
        col = mix(col, envCar(R) * 0.95 + SUN_E * sunSpec * vis, edgeMask(-dMi));
        col = mix(col, vec3(0.010), streakMask(dMi, 0.0028));
      }
      if (uDmgOn > 0.5 && uParts.x > 0.5 && p.z > 1.15 && p.z < 2.00 && ax < 0.60 && p.y > 0.55 && p.y < 0.90) {
        float rf = length(vec2(p.x, p.z - 1.60));
        vec3 tintM = fract(gCarId * 4.3) < 0.5 ? vec3(0.42, 0.085, 0.015) : vec3(0.020, 0.085, 0.24);      // engine painted orange or blue
        vec3 cm;
        if (p.y > 0.793 && rf < 0.185) {
          // air filter: grooved chrome lid, wing nut; pleated cartridge on the edge
          if (n.y > 0.6) cm = env * 0.80 * (1.0 - 0.55 * max(streakMask(rf - 0.128, 0.004), streakMask(rf - 0.050, 0.003))) * (1.0 - 0.8 * edgeMask(0.016 - rf)) + SUN_E * sunSpec * vis;
          else cm = vec3(0.50, 0.40, 0.24) * lightsC * (0.50 + 0.50 * stripesFn(atan(p.x, p.z - 1.60) * 64.0 / 6.2832, 0.5, 6.2832 * 0.165 / 64.0));
        } else if (abs(ax - 0.215) < 0.078 && p.y > 0.772) {
          // painted, ribbed, bolted rocker covers
          cm = tintM * lightsC * (0.78 + 0.22 * stripesFn(p.z / 0.045, 0.6, 0.045)) + env * 0.10 * F;
          cm = mix(cm, env * 0.6, edgeMask(0.009 - length(vec2(ax - 0.215, mod(p.z - 1.54, 0.16) - 0.08))) * step(0.5, n.y));
        } else if (ax > 0.385) {
          if (p.x < 0.0) {
            // battery: black case, grey lid, six caps, two terminals
            cm = vec3(0.016, 0.016, 0.017) * lightsC + env * 0.04 * F;
            if (n.y > 0.6) {
              cm = vec3(0.085, 0.085, 0.090) * lightsC;
              cm = mix(cm, vec3(0.42, 0.34, 0.08) * lightsC, edgeMask(0.011 - length(vec2(ax - 0.47, mod(p.z - 1.50 + 0.02, 0.04) - 0.02))) * step(abs(p.z - 1.50), 0.118));
              cm = mix(cm, vec3(0.30, 0.30, 0.31) * lightsC + env * 0.2, edgeMask(0.013 - length(vec2(ax - 0.425, abs(p.z - 1.50) - 0.125))));
            }
          } else cm = mix(vec3(0.05, 0.16, 0.26), vec3(0.42, 0.44, 0.40), smoothstep(0.715, 0.725, p.y)) * lightsC + env * 0.07 * F;      // washer fluid bottle, half full
        } else cm = mix(vec3(0.095, 0.095, 0.100), tintM * 0.75, step(p.y, 0.735)) * lightsC * (0.70 + 0.30 * stripesFn(p.z / 0.090, 0.6, 0.090)) + env * 0.04 * F;      // painted block, cast iron manifold
        col = cm;
      }
    }
    // <<< DETAIL
  } else if (m > 5.5) {
    vec3 env = envCar(R);
    vec2 pu = vec2(p.x, p.y - 0.345);
    float glyph = step(0.5, hash21(floor(vec2(pu.x * 22.0 + 40.0, pu.y * 12.0)))) * step(abs(pu.y), 0.030) * step(abs(pu.x), 0.130) * (1.0 - sat(fwidth(pu.x * 22.0) * 1.5));
    float edge = max(smoothstep(0.150, 0.158, abs(pu.x)), smoothstep(0.040, 0.046, abs(pu.y)));
    // >>> DETAIL plate: segment digits (random, no real text), pressed rim, chrome frame
    col = mix(plateColour(pu, SUN_E * ndl * vis + ambient(nW) * aoY, env), env * 0.6, max(edgeMask(abs(pu.x) - 0.152), edgeMask(abs(pu.y) - 0.042)));
    // <<< DETAIL
  } else if (m > 4.5) {
    vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
    float lr = length(lc);
    vec3 env = envCar(R);
    float rings = mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
    col = vec3(0.19, 0.010, 0.010) * (0.55 + 0.45 * rings) * (ambient(nW) + SUN_E * (0.25 + ndl * vis));
    col += vec3(1.0, 0.045, 0.02) * (0.015 + 0.9 * uSkyK.z + 5.5 * uCarState.x) * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
    // >>> DETAIL light glass: radiating ribs in the centre, reflector ring; on the inner light, a white reversing centre (orange on the estate)
    {
      float ray = stripesFn(atan(lc.y, lc.x + 1e-6) * 26.0 / 6.2832, 0.5, 6.2832 * max(lr, 0.008) / 26.0);
      float cata = stripesFn(lc.x / 0.0075, 0.55, 0.0075) * stripesFn(lc.y / 0.0075, 0.55, 0.0075);
      col *= mix(0.78 + 0.22 * ray, 0.70 + 0.75 * cata, smoothstep(0.050, 0.054, lr));
      if (abs(ax - 0.385) < abs(ax - 0.600)) {
        vec3 cc = (uShape.x > 1.5 ? vec3(0.55, 0.19, 0.012) : vec3(0.60, 0.58, 0.53)) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.50 * (0.75 + 0.25 * ray);
        col = mix(col, cc, edgeMask(0.030 - lr));
        col = mix(col, env * 0.6, streakMask(lr - 0.0335, 0.0035));
      }
    }
    // <<< DETAIL
    env = env / (1.0 + 0.3 * max(env.r, max(env.g, env.b)));
    col += env * (0.02 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.6;
    // >>> CRASH a wreck's hazard lights; broken tail light: lens off and shattered
    if (uDmgOn > 0.5) {
      if (uCrashD.x > 0.0 && abs(ax - 0.600) < abs(ax - 0.385)) col += vec3(1.0, 0.36, 0.02) * 7.0 * uCrashD.x * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
      if (mod(floor(uCrashC.z / (p.x < 0.0 ? 1.0 : 2.0)), 2.0) > 0.5) col = vec3(0.020, 0.012, 0.012) * (ambient(nW) + SUN_E * ndl) * (0.5 + 0.8 * hash21(floor(p.xy * 60.0)));
    }
    // <<< CRASH
  } else {
    float core = length(vec2(ax - 0.50, p.y - 0.275));
    col = mix(vec3(0.004), envCar(R) * 0.62, smoothstep(0.022, 0.028, core)) * (0.45 + 0.55 * aoY);
  }
  // >>> DETAIL the underside is only dark when facing the ground and close to it: a car on its roof or mid-flight shows its own lit up
  if (n.y < -0.6) col *= mix(0.12, 1.0, max(smoothstep(-0.55, 0.15, nW.y), smoothstep(0.35, 1.30, wp.y)));
  // <<< DETAIL

  vec4 cp = uViewProj * vec4(wp + rdW * (1.35 * gProfV * uOcc3d), 1.0);      // OCCUPANTS: behind the window, the person already drawn stays visible
  gl_FragDepth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
  // SSR: alpha 2 + weight on a traffic car's paint (1 elsewhere); the player's car keeps 0 (the speed blur's mask), minus its weight
  float mw = min(gMirror * 1.1, 0.9) * (1.0 - hazeAmt(length(wp - uCam)));
  o = enc(applyHaze(col, rdW, length(wp - uCam)), hero > 0.5 ? -mw : (mw > 0.004 ? 2.0 + mw : 1.0));
}
`;
