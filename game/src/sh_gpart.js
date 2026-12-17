// GPU PARTICLES (gpart.js): each particle is one texel in three float textures
//   P: position (world), time left (0 or less: free)
//   V: speed, ground hits
//   A: what it is, written once at its birth: ground height under it, lifetime, size, kind * 2 + heat (sparks: 0.5 to 1) or
//      its own random number (the others: 0 to 1)
//   B: tint (r, g, b), then spin (rad/s) or, for dust, opacity
// kinds: 0 spark, 1 thin bright spark, 2 heavy spark (it bounces several times and skids along the road),
//        3 glass shard, 4 light lens shard (tinted plastic), 5 paint flake, 6 grit (crumbs of asphalt, earth, concrete).
//        A shard bounces, slides, then lies on the road until it fades; a flake flutters down and stays where it lands.
//        7 dust: a fine grain cloud carried by the air, lit by the sun, settling slowly.
//        8 exhaust: a wisp of the gases leaving a tailpipe (B: grey, the car's wake x and z, opacity): the jet mixes with the
//          air within half a metre, rides the wake behind the car while it lasts, rises a little while hot, swirls, spreads.
//        9 water: a drop of spray thrown up by a tyre or a splash; it falls back into the water on the road and is gone.
//        10 ember: a speck of burning matter carried up a fire's hot column, swirling, cooling from orange to dark red.
//        11 smoke: a wisp of a crash's or a fire's smoke (B: grey, rise speed, spread speed, opacity); the heat lifts it, less
//           and less, the breeze takes it, it spreads and thins out.
import { HEAD, COMMON } from './sh_common.js';

// the full-screen pass over the state textures (one fragment per particle)
export const GP_FS_VS = HEAD + `
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const STEP = `
uniform highp sampler2D uP;
uniform highp sampler2D uV;
uniform highp sampler2D uA;
uniform vec4 uStep;        // dt, time, wind x, wind z (m/s)
out vec4 o;
float gh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

// speeds: weight, air drag (light sparks slow down fast), bounces on the ground (a little random: the road is rough)
export const GP_VEL_FS = HEAD + STEP + `
uniform highp sampler2D uB;
void main(){
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uP, t, 0), V = texelFetch(uV, t, 0), A = texelFetch(uA, t, 0);
  if (P.w <= 0.0) { o = V; return; }
  float dt = uStep.x, kind = floor(A.w * 0.5);
  vec3 v = V.xyz;
  float hits = V.w, floorY = A.x + 0.012, sd = A.w - kind * 2.0;
  vec3 wind = vec3(uStep.z, 0.0, uStep.w);
  if (kind > 10.5) {
    // crash or fire smoke: the heat lifts it (B.y m/s, fading), it settles into the breeze, eddies curl it
    vec4 B = texelFetch(uB, t, 0);
    float T = uStep.y, age = A.y - P.w;
    vec3 air = wind + vec3(0.0, B.y * exp(-age * 0.35), 0.0);
    v += (air - v) * (1.0 - exp(-dt * 1.4));
    vec3 q = P.xyz * 0.8 + sd * 13.0;
    v += vec3(sin(q.z + T * 1.1 + sd * 20.0) + 0.5 * sin(q.y * 1.7 - T * 1.6), 0.5 * sin(q.x * 0.9 + T * 1.3 + sd * 7.0), cos(q.x * 1.2 + T * 0.9 + sd * 11.0) + 0.5 * cos(q.y * 1.5 + T * 1.7)) * dt * (0.8 + 0.5 * B.z);
    if (P.y + v.y * dt < floorY + 0.1 && v.y < 0.0) v.y = 0.0;
    o = vec4(v, hits);
    return;
  }
  if (kind > 9.5) {
    // an ember: the hot column lifts it (less and less as it leaves the fire), the breeze takes it, eddies spin it
    float T = uStep.y, age = A.y - P.w;
    vec3 air = wind + vec3(0.0, 3.2 * exp(-age * 0.6), 0.0);
    v += (air - v) * (1.0 - exp(-dt * 1.3));
    v.y -= 0.6 * dt;
    vec3 q = P.xyz * 1.9 + sd * 17.0;
    v += vec3(sin(q.z + T * 3.1), 0.5 * sin(q.x * 1.3 + T * 2.3), cos(q.x + T * 2.7)) * dt * 3.0;
    if (P.y + v.y * dt < floorY && v.y < 0.0) { v.y = 0.0; v.xz *= 0.8; }
    o = vec4(v, hits);
    return;
  }
  if (kind > 8.5) {
    // a drop of water: its weight, a little air drag; it ends where it meets the road
    v.y -= 9.81 * dt;
    v += (wind - v) * (1.0 - exp(-dt * 0.8));
    if (P.y + v.y * dt < floorY && v.y < 0.0) { v = vec3(0.0); hits = 1.0; }
    o = vec4(v, hits);
    return;
  }
  if (kind > 7.5) {
    // exhaust: the jet slows within half a metre; then the wisp goes with the air (the wind, and the wake the car drags behind
    // it, which runs out in about a second); hot, it rises a little; small eddies tear it apart
    vec4 B = texelFetch(uB, t, 0);
    float T = uStep.y, age = A.y - P.w;
    // (the car's body shelters the gas from the breeze for a moment: otherwise a side wind pushed it back under the car)
    vec3 wk = vec3(B.y, 0.0, B.z) * exp(-age * 1.2), air = wind * smoothstep(0.4, 1.4, age) + wk;
    v += (air - v) * (1.0 - exp(-dt * (age < 0.3 ? 3.2 : 2.2)));
    v.y += 1.6 * exp(-age * 2.2) * dt;
    // (eddies: some everywhere, many more in the churning wake right behind a moving car, which spreads the plume to the car's width)
    float e = (0.6 + min(age, 1.5)) * 1.8 + length(wk) * 0.55 * exp(-age * 1.5);
    vec3 q = P.xyz * 3.7 + sd * 13.0;
    v += vec3(sin(q.z + T * 2.3 + sd * 20.0) + 0.5 * sin(q.y * 2.3 - T * 3.1), 0.7 * sin(q.x * 0.9 + T * 2.9 + sd * 7.0), cos(q.x * 1.3 + T * 1.9 + sd * 11.0) + 0.5 * cos(q.y * 2.1 + T * 3.7)) * dt * e;
    if (P.y + v.y * dt < floorY && v.y < 0.0) v.y = 0.0;
    o = vec4(v, hits);
    return;
  }
  if (kind > 6.5) {
    // dust: it goes with the air almost at once, swirls, and settles at a few centimetres a second
    float T = uStep.y;
    v += (wind - v) * (1.0 - exp(-dt * 1.7));
    v += vec3(sin(P.z * 1.7 + T * 0.9 + sd * 20.0), 0.45 * sin(P.x * 1.3 + T * 1.1 + sd * 7.0), cos(P.x * 1.9 + T * 0.7 + sd * 11.0)) * dt * 0.9;
    v.y -= 0.10 * dt;
    if (P.y + v.y * dt < floorY && v.y < 0.0) v.y = 0.0;
    o = vec4(v, hits);
    return;
  }
  if (kind > 4.5 && kind < 5.5) {
    // a paint flake: light and flat, it falls at under two metres a second, flutters from side to side and drifts with the
    // wind; it lies where it lands
    if (hits > 200.0) { o = V; return; }
    v.y -= 9.81 * dt;
    v += (wind * 0.6 - v) * (1.0 - exp(-dt * 5.5));
    float ph = uStep.y * (6.0 + sd * 5.0) + sd * 40.0;
    v.xz += vec2(sin(ph), cos(ph * 0.77)) * dt * 9.0 * min(1.0, (P.y - floorY) * 2.0);
    if (P.y + v.y * dt < floorY && v.y < 0.0) { v = vec3(0.0); hits = 255.0; }
    o = vec4(v, hits);
    return;
  }
  if (kind > 2.5) {
    // a shard: falls, bounces low a few times, slides to a stop and stays
    if (hits > 200.0) { o = V; return; }
    v.y -= 9.81 * dt;
    v *= exp(-dt * 0.15);
    if (P.y + v.y * dt < floorY && v.y < 0.0) {
      if (v.y < -0.35 && hits < 5.0) { v.y = -v.y * 0.30; v.xz *= 0.72; hits += 1.0; }
      else {
        v.y = 0.0; v.xz *= exp(-dt * 5.0); hits = max(hits, 6.0);
        if (length(v.xz) < 0.25) { v = vec3(0.0); hits = 255.0; }
      }
    }
    o = vec4(v, hits);
    return;
  }
  v.y -= 9.81 * 0.75 * dt;
  v *= exp(-dt * (kind < 0.5 ? 0.55 : kind < 1.5 ? 1.3 : 0.22));
  if (P.y + v.y * dt < floorY && v.y < 0.0) {
    vec2 r = vec2(gh(vec2(t) + uStep.y), gh(vec2(t) * 1.37 + uStep.y * 3.1)) - 0.5;
    float h = length(v.xz);
    if (kind > 1.5) { v.y = -v.y * 0.52; v.xz = v.xz * 0.8 + r * h * 0.35; }       // a heavy one bounces high and skids on
    else { v.y = -v.y * 0.38; v.xz = v.xz * 0.72 + r * h * 0.5; }
    hits += 1.0;
  }
  o = vec4(v, hits);
}
`;

// positions and time left: a spark dies soon after its last bounce
export const GP_POS_FS = HEAD + STEP + `
uniform highp sampler2D uVn;      // the new speeds
void main(){
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 P = texelFetch(uP, t, 0), V = texelFetch(uVn, t, 0), A = texelFetch(uA, t, 0);
  if (P.w <= 0.0) { o = P; return; }
  float dt = uStep.x, kind = floor(A.w * 0.5);
  vec3 p = P.xyz + V.xyz * dt;
  p.y = max(p.y, A.x + 0.012);
  float life = P.w - dt;
  if (kind < 2.5 && V.w > (kind > 1.5 ? 4.0 : 1.0)) life = min(life, 0.08);
  if (kind > 8.5 && V.w > 0.5) life = 0.0;      // (water back into the water)
  o = vec4(p, life);
}
`;

// new particles: a quad over their texel writes their state (one of the three textures, uWhich)
export const GP_SPAWN_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iP;
layout(location=2) in vec4 iV;
layout(location=3) in vec4 iA;
layout(location=4) in vec4 iB;
layout(location=5) in float iSlot;
uniform vec3 uSize;       // texture width, height, which texture (0 P, 1 V, 2 A, 3 B)
flat out vec4 vD;
void main(){
  float y = floor(iSlot / uSize.x), x = iSlot - y * uSize.x;
  vec2 c = (vec2(x, y) + 0.5 + aQ * 0.45) / uSize.xy;
  vD = uSize.z < 0.5 ? iP : uSize.z < 1.5 ? iV : uSize.z < 2.5 ? iA : iB;
  gl_Position = vec4(c * 2.0 - 1.0, 0.0, 1.0);
}
`;
export const GP_SPAWN_FS = HEAD + `
flat in vec4 vD;
out vec4 o;
void main(){ o = vD; }
`;

// drawing: one quad per particle, read from the textures; a spark is a streak along its speed, white-hot at its head,
// cooling from yellow to deep orange as it flies
export const GP_DRAW_VS = HEAD + `
uniform vec4 uSkyK;      // (z: night: by day an ember hardly shows)
layout(location=0) in vec2 aQ;
layout(location=1) in float iIdx;
uniform highp sampler2D uP;
uniform highp sampler2D uV;
uniform highp sampler2D uA;
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec4 uDraw;      // texture width, offset x, offset z, streak length (s)
out vec2 vQ;
flat out vec4 vC;
void main(){
  float y = floor(iIdx / uDraw.x), x = iIdx - y * uDraw.x;
  ivec2 t = ivec2(int(x), int(y));
  vec4 P = texelFetch(uP, t, 0), V = texelFetch(uV, t, 0), A = texelFetch(uA, t, 0);
  vQ = aQ;
  bool ember = A.w >= 20.0;
  if (P.w <= 0.0 || (A.w >= 5.0 && !ember)) { vC = vec4(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }      // (free, or not a spark)
  vec3 c = P.xyz - vec3(uDraw.y, 0.0, uDraw.z);
  float kind = floor(A.w * 0.5), hot = A.w - kind * 2.0, lf = clamp(P.w / A.y, 0.0, 1.0);
  vec3 ax = V.xyz * uDraw.w * (ember ? 0.5 : 1.0);
  float L = length(ax);
  vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
  vec3 side = cross(dir, c - uCam);
  side /= max(length(side), 1e-5);
  float s = max(A.z, 0.0007 * length(c - uCam));      // (at least two pixels wide, even far away)
  vec3 wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  vec3 col = kind < 0.5 ? vec3(16.0 * hot, 7.5 * hot * hot, 1.6 * hot * hot * hot)
           : kind < 1.5 ? vec3(21.0 * hot, 14.0 * hot * hot, 6.0 * hot * hot * hot)
           : vec3(15.0 * hot, 5.5 * hot * hot, 0.9 * hot * hot * hot);
  col *= vec3(1.0, mix(0.45, 1.0, lf), mix(0.15, 1.0, lf));      // cooling
  if (ember) {
    // an ember glows and flickers as the air reaches it, orange, then dark red, then out
    float fl = 0.65 + 0.35 * sin(P.w * (19.0 + hot * 13.0) + iIdx);
    col = vec3(2.0, 0.5 * lf + 0.1, 0.03 * lf) * (0.35 + 0.65 * hot) * fl * (0.3 + 0.7 * lf) * mix(0.1, 1.0, uSkyK.z);      // (not enough for the bloom to make balls of them)
  }
  vC = vec4(col, min(1.0, lf * 3.0));
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;
export const GP_DRAW_FS = HEAD + `
uniform float uLdr;
in vec2 vQ;
flat in vec4 vC;
out vec4 o;
void main(){
  float t = vQ.y * 0.5 + 0.5, w = 1.0 - abs(vQ.x);
  float a = w * w * (0.10 + 0.90 * t * t) * (1.0 - smoothstep(0.82, 1.0, t));
  vec3 c = vC.rgb + vec3(0.55, 0.50, 0.38) * vC.r * smoothstep(0.55, 0.90, t) * w;
  c = clamp(c * a * vC.a, 0.0, 250.0);
  if (uLdr > 0.5) c = sqrt(min(c * 0.0625, 1.0));
  o = vec4(c, 0.0);
}
`;

// shards: a small irregular polygon, different for each one, spinning in flight, lying almost flat on the road once still
// (fading out by shrinking at the end). Glass shows almost nothing but the sun and the sky it reflects; on the ground the
// pieces sparkle as the camera moves. Lens shards are tinted plastic that glows against the light.
export const GP_SHARD_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in float iIdx;
uniform highp sampler2D uP;
uniform highp sampler2D uV;
uniform highp sampler2D uA;
uniform highp sampler2D uB;
uniform mat4 uViewProj;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCam;
uniform vec4 uDraw;      // texture width, offset x, offset z, first texel
out vec2 vQ;
out vec3 vPos;
flat out vec4 vS;        // own random number, lying (1) or flying, its turn, kind (3 to 6)
flat out vec3 vTint;
void main(){
  float id = iIdx + uDraw.w, y = floor(id / uDraw.x), x = id - y * uDraw.x;      // (the shards have their own texels, from uDraw.w)
  ivec2 t = ivec2(int(x), int(y));
  vec4 P = texelFetch(uP, t, 0), V = texelFetch(uV, t, 0), A = texelFetch(uA, t, 0), B = texelFetch(uB, t, 0);
  vQ = aQ;
  vS = vec4(0.0); vTint = vec3(0.0); vPos = vec3(0.0);
  if (P.w <= 0.0 || A.w < 6.0 || A.w >= 14.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }      // (free, a spark, or dust)
  float kind = floor(A.w * 0.5), sd = A.w - kind * 2.0, rest = V.w > 200.0 ? 1.0 : 0.0;
  float rot = sd * 6.283 + B.w * (A.y - P.w);
  vec3 c = P.xyz - vec3(uDraw.y, 0.0, uDraw.z);
  // (never smaller than about two pixels: far away, a piece is still a point of light, not nothing)
  // (glass and lenses, which catch the light: about two pixels; flakes and grit, matte: a bit less)
  float mn = kind < 4.5 ? 0.0010 : 0.0007;
  float s = max(A.z, mn * length(c - uCam)) * (rest > 0.5 ? min(1.0, P.w) : 1.0);
  float ca = cos(rot), sa = sin(rot);
  vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
  vec3 wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
  if (rest > 0.5) {
    // lying flat: seen from a low camera a piece is almost edge-on, thinner than a pixel; it is drawn at least two pixels
    // deep (longer along the line of sight: on the screen it stays a dot)
    vec3 toC = c - uCam;
    float d = length(toC), sinE = max(abs(toC.y) / d, 0.02), f = rest > 0.5 ? min(1.0, P.w) : 1.0;
    vec3 fw = normalize(vec3(toC.x, 0.0, toC.z) + vec3(1e-5, 0.0, 0.0)), rt = vec3(-fw.z, 0.0, fw.x);
    float sa = max(A.z, mn * d) * f, sb = max(A.z, mn * d / sinE) * f;
    wp = c + rt * (q.x * sa) + fw * (q.y * sb) + vec3(0.0, 0.004, 0.0);
  }
  vS = vec4(sd, rest, rot, kind);
  vTint = B.rgb;
  vPos = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;
// NIGHT the streetlamps and the player's headlights on a particle (the road taken as straight around the car: the
// lights only reach a few tens of metres). n: its normal, world frame.
const NIGHT = `
uniform vec4 uHeroW;      // the player's car in the scene's frame: x, z, the road's heading there
vec3 nightLight(vec3 wp, vec3 n){
  if (uSkyK.z < 0.01) return vec3(0.0);
  vec2 o = wp.xz - uHeroW.xy;
  float sn = sin(uHeroW.z), cs = cos(uHeroW.z);
  vec2 sd = uHero.xy + vec2(o.x * sn + o.y * cs, o.x * cs - o.y * sn);
  vec3 nl = vec3(n.x * cs - n.z * sn, n.y, n.x * sn + n.z * cs);      // (local frame: x = d, y = up, z = s)
  return streetLights(sd, wp.y, nl) + headlights(sd, wp.y);
}
`;
export const GP_SHARD_FS = HEAD + COMMON + NIGHT + `
in vec2 vQ;
in vec3 vPos;
flat in vec4 vS;
flat in vec3 vTint;
out vec4 o;
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float sd = vS.x, m = -1.0, a0 = sd * 19.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i), an = a0 + fi * 2.094 + (fract(sd * (31.0 + fi * 17.0)) - 0.5) * 0.9;
    m = max(m, dot(vQ, vec2(cos(an), sin(an))) - (0.30 + 0.36 * fract(sd * (5.0 + fi * 23.0))));
  }
  if (m > 0.0 || dist < 0.8) discard;
  float pose = vS.y, rot = vS.z, h2 = fract(sd * 71.3), h3 = fract(sd * 157.1);
  float b1 = rot + sd * 9.0, b2 = rot * 0.83 + sd * 40.0;
  vec3 n = pose > 0.5 ? normalize(vec3((h2 - 0.5) * 0.55, 1.0, (h3 - 0.5) * 0.55)) : normalize(vec3(sin(b1) * cos(b2), cos(b1), sin(b1) * sin(b2)));
  vec3 R = reflect(I, n);
  float spec = pow(max(dot(R, uSunDir), 0.0), pose > 0.5 ? 70.0 : 22.0);
  float ndl = abs(dot(n, uSunDir));
  vec3 c;
  vec3 nlt = nightLight(vPos, n);
  if (vS.w > 5.5) {
    // grit: rough and matte
    c = vTint * (ambient(n) * 1.1 + SUN_E * ndl * 0.75 + nlt);
  } else if (vS.w > 4.5) {
    // a paint flake: the car's colour, glossy on one side
    c = vTint * (ambient(n) * 1.2 + SUN_E * ndl * 0.85 + nlt) + SUN_E * spec * 0.9;
  } else if (vS.w > 3.5) {
    float tr = pow(max(dot(I, uSunDir), 0.0), 2.0);
    c = vTint * (ambient(n) * 1.5 + SUN_E * (0.30 + 0.6 * ndl + 1.1 * tr) + nlt * 1.5) + SUN_E * spec * 5.0;
  } else {
    float sc = smoothstep(0.90, 1.0, fract(sd * 17.0 + dot(I.xz, vec2(3.1, 2.3)) * 2.9 + (pose > 0.5 ? 0.0 : rot * 0.31)));
    float fr = pow(1.0 - abs(dot(I, n)), 3.0);
    c = vec3(0.10, 0.15, 0.14) * (ambient(n) + 0.25) + skyBase(vec3(R.x, abs(R.y), R.z)) * (0.06 + 0.5 * fr) + SUN_E * (spec * 11.0 + sc * 2.6 * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2));
    c += nlt * (0.15 + sc * 6.0);      // NIGHT: glass on the road glitters in the headlights and under the lamps
  }
  o = enc(applyHaze(c, I, dist), 1.0);
}
`;

// dust and exhaust: soft little puffs, too many to sort (each one faint): lit by the sun, bright against it (light scattered
// forward), growing as they spread, fading out; premultiplied. A wisp of exhaust is drawn stretched along its motion.
export const GP_DUST_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in float iIdx;
uniform highp sampler2D uP;
uniform highp sampler2D uV;
uniform highp sampler2D uA;
uniform highp sampler2D uB;
uniform mat4 uViewProj;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCam;
uniform vec4 uDraw;      // texture width, offset x, offset z, 0
out vec2 vQ;
out vec3 vPos;
flat out vec4 vC;        // tint, opacity
flat out float vK;       // 1: exhaust
void main(){
  float y = floor(iIdx / uDraw.x), x = iIdx - y * uDraw.x;
  ivec2 t = ivec2(int(x), int(y));
  vec4 P = texelFetch(uP, t, 0), A = texelFetch(uA, t, 0), B = texelFetch(uB, t, 0);
  vQ = aQ; vPos = vec3(0.0); vC = vec4(0.0); vK = 0.0;
  if (P.w <= 0.0 || A.w < 14.0 || (A.w >= 20.0 && A.w < 22.0)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }      // (free, or not dust, exhaust, water or smoke)
  float lf = clamp(P.w / A.y, 0.0, 1.0), age = A.y - P.w;
  vec3 c = P.xyz - vec3(uDraw.y, 0.0, uDraw.z);
  vec3 wp;
  if (A.w >= 22.0) {
    // crash or fire smoke: it spreads at its own pace, thickens a moment, then thins out
    float s = A.z + B.z * age;
    wp = c + uCamR * (aQ.x * s) + uCamU * (aQ.y * s);
    vC = vec4(vec3(B.x), B.w * smoothstep(0.0, 0.35, age) * pow(lf, 1.2));
    vK = 1.0;
  } else if (A.w >= 18.0) {
    // a drop of water: a short streak along its fall (the motion within a frame)
    float s = A.z;
    vec3 ax = texelFetch(uV, t, 0).xyz * 0.018;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : uCamU, side = cross(dir, c - uCam);
    float sl = length(side);
    s = max(s, 0.0006 * length(c - uCam));
    wp = sl > 1e-4 ? c + dir * (aQ.y * (s + L * 0.5)) + side / sl * (aQ.x * s) : c + uCamR * (aQ.x * s) + uCamU * (aQ.y * s);
    vC = vec4(0.80, 0.84, 0.88, B.w * min(1.0, lf * 6.0));
    vK = 2.0;
  } else if (A.w >= 16.0) {
    // exhaust: from the pipe's width to a broad veil, thinning out as it spreads
    float s = A.z * (1.0 + 7.0 * sqrt(1.0 - lf));
    vec3 ax = texelFetch(uV, t, 0).xyz * 0.012;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : uCamU, side = cross(dir, c - uCam);
    float sl = length(side);
    if (L > 0.3 * s && sl > 1e-4) wp = c + dir * (aQ.y * (s + L * 0.5)) + side / sl * (aQ.x * s);
    else wp = c + uCamR * (aQ.x * s) + uCamU * (aQ.y * s);
    vC = vec4(vec3(B.x) * vec3(1.0, 0.985, 0.96), B.w * smoothstep(0.0, 0.05, age) * pow(lf, 1.4));
    vK = 1.0;
  } else {
    float s = A.z * (1.0 + 2.6 * (1.0 - lf));
    wp = c + uCamR * (aQ.x * s) + uCamU * (aQ.y * s);
    vC = vec4(B.rgb, B.w * min(1.0, lf * 2.5) * min(1.0, (1.0 - lf) * 14.0));
  }
  vPos = wp;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;
export const GP_DUST_FS = HEAD + COMMON + NIGHT + `
in vec2 vQ;
in vec3 vPos;
flat in vec4 vC;
flat in float vK;
out vec4 o;
void main(){
  float r2 = dot(vQ, vQ);
  if (r2 > 1.0) discard;
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float a = (1.0 - r2) * (1.0 - r2) * vC.a * (vK > 0.5 && vK < 1.5 ? smoothstep(0.9, 2.6, dist) : smoothstep(0.4, 1.4, dist));
  if (a < 0.002) discard;
  float fwd = pow(max(dot(I, uSunDir), 0.0), 6.0);
  // NIGHT: a veil of dust, spray or smoke shows in the headlights and under the lamps (light scattered towards the eye)
  vec3 c = vC.rgb * (ambient(vec3(0.0, 1.0, 0.0)) * 0.9 + SUN_E * (0.30 + 1.6 * fwd) + nightLight(vPos, vec3(0.0, 1.0, 0.0)) * 1.4);
  if (vK > 1.5) c += SUN_E * 0.5 * pow(max(dot(I, uSunDir), 0.0), 12.0) + skyBase(vec3(I.x, 0.4, I.z)) * 0.10;      // (water: the sky in it, the sun through it)
  c = applyHaze(c, I, dist);
  o = enc(c * a, a);
}
`;

// moving everything around a new point (see gpart.js rebase()), and a plain copy
export const GP_SHIFT_FS = HEAD + `
uniform highp sampler2D uP;
uniform vec2 uShift;
out vec4 o;
void main(){ vec4 P = texelFetch(uP, ivec2(gl_FragCoord.xy), 0); o = vec4(P.x - uShift.x, P.y, P.z - uShift.y, P.w); }
`;
export const GP_COPY_FS = HEAD + `
uniform highp sampler2D uP;
out vec4 o;
void main(){ o = texelFetch(uP, ivec2(gl_FragCoord.xy), 0); }
`;
