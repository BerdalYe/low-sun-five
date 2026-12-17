// Post-production: bloom, speed blur, lens flares, grading matched to the video, grain.
import { HEAD } from './sh_common.js';

export const FS_VS = HEAD + `
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const CODEC = `
uniform float uLdr;
vec3 dec(vec3 c){ return uLdr > 0.5 ? c * c * 16.0 : c; }
vec3 encB(vec3 c){ return uLdr > 0.5 ? sqrt(min(c * 0.0625, 1.0)) : c; }
`;

// Downsample. On the first pass, keeps only the bright lights.
export const DOWN_FS = HEAD + CODEC + `
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uFirst;
out vec4 o;
void main(){
  vec3 a = dec(texture(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb);
  vec3 b = dec(texture(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb);
  vec3 c = dec(texture(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb);
  vec3 d = dec(texture(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb);
  vec3 s;
  if (uFirst > 0.5) {
    // weighted average: avoids flickering white dots
    float wa = 1.0 / (1.0 + max(a.r, max(a.g, a.b))), wb = 1.0 / (1.0 + max(b.r, max(b.g, b.b)));
    float wc = 1.0 / (1.0 + max(c.r, max(c.g, c.b))), wd = 1.0 / (1.0 + max(d.r, max(d.g, d.b)));
    s = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
    float l = max(s.r, max(s.g, s.b));
    s *= smoothstep(1.3, 4.0, l);
    s = min(s, vec3(48.0));
  } else {
    s = (a + b + c + d) * 0.25;
  }
  o = vec4(encB(s), 1.0);
}
`;

// TAA (temporal anti-aliasing): each frame is drawn shifted by a fraction of a pixel (a different shift every frame),
// and blended with the previous result, found again where it was on the screen. Over a few frames each pixel sums
// many positions: edges smooth, and thin things (fronds, wires, road lines) stop shimmering.
// - Where it was: this frame's depth, through the camera's movement (uReproj). The player's car (alpha 0, the speed
//   blur's mask) follows the camera while driving: it stays in place.
// - What can't be found again (a car passing the other way, smoke, something uncovered) is clipped to the colours around
//   the pixel in this frame: the past can't leave a trail. Blended in a tonemapped space: a bright pixel doesn't flicker.
// AO (ambient occlusion, "contact shadows"): where things meet, less of the sky's light gets in: under the cars, around
// the wheels, at the foot of walls and kerbs, under people's feet. From each pixel's position and normal (both rebuilt from
// the depth), 8 points are tried in the half-sphere above the surface: those that end up behind something drawn are in
// the shade. Multiplied into the scene (blending) after the solid things and before the smoke and the sparks.
// Noisy per pixel, rotated each frame: the TAA smooths it (without TAA, a fixed 4 × 4 pattern).
export const AO_FS = HEAD + `
in vec2 vUv;
uniform sampler2D uDepth;
uniform mat4 uVPm;
uniform mat4 uInvVP;
uniform vec2 uTexel;
uniform float uFrame;
uniform float uLdr;
out vec4 o;
float zL(float d){ return 20800.0 / (26000.4 - (d * 2.0 - 1.0) * 25999.6); }
float depthAt(vec2 uv){ return texelFetch(uDepth, ivec2(clamp(uv / uTexel, vec2(0.0), 1.0 / uTexel - 1.0)), 0).r; }
vec3 posAt(vec2 uv, float d){ vec4 p = uInvVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float d0 = depthAt(vUv);
  if (d0 >= 0.999999) { o = vec4(1.0); return; }
  vec3 P = posAt(vUv, d0);
  float z0 = zL(d0);
  if (z0 > 90.0) { o = vec4(1.0); return; }
  // the normal: from the neighbours on the side where the depth jumps least (no halo at the edges)
  vec2 dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
  float dR = depthAt(vUv + dx), dL = depthAt(vUv - dx), dU = depthAt(vUv + dy), dD = depthAt(vUv - dy);
  vec3 px = abs(dR - d0) < abs(dL - d0) ? posAt(vUv + dx, dR) - P : P - posAt(vUv - dx, dL);
  vec3 py = abs(dU - d0) < abs(dD - d0) ? posAt(vUv + dy, dU) - P : P - posAt(vUv - dy, dD);
  vec3 N = normalize(cross(px, py));
  if (dot(N, P - posAt(vUv, 0.0)) > 0.0) N = -N;      // (faces the camera)
  vec3 T = normalize(abs(N.y) < 0.9 ? cross(N, vec3(0.0, 1.0, 0.0)) : cross(N, vec3(1.0, 0.0, 0.0)));
  vec3 B = cross(N, T);
  vec2 q = gl_FragCoord.xy;
  float rot = 6.2831853 * (uFrame > 0.5 ? ign(q + uFrame * vec2(47.0, 17.0)) : ign(mod(q, 4.0)));
  float jit = uFrame > 0.5 ? ign(q + uFrame * vec2(23.0, 61.0) + 7.0) : 0.5;
  const float RAD = 1.0;
  float occ = 0.0;
  for (int i = 0; i < 8; i++) {
    float f = (float(i) + jit) / 8.0;
    float a = rot + float(i) * 2.39996323;      // (golden angle)
    float r = sqrt(f);
    vec3 dir = T * (cos(a) * r) + B * (sin(a) * r) + N * sqrt(max(1.0 - f, 0.0));
    vec3 S = P + N * 0.03 + dir * RAD * mix(0.2, 1.0, f);
    vec4 c = uVPm * vec4(S, 1.0);
    if (c.w < 0.4) continue;
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
    float zs = zL(depthAt(uv));
    float dz = c.w - zs;
    occ += step(0.02, dz) * smoothstep(0.0, 1.0, RAD / max(dz, 1e-3) * 0.6);      // (a wall far behind doesn't count)
  }
  float ao = pow(1.0 - occ / 8.0, 1.6);
  ao = mix(ao, 1.0, smoothstep(45.0, 90.0, z0));
  if (uLdr > 0.5) ao = sqrt(ao);
  o = vec4(vec3(ao), 1.0);
}
`;

// SSR (screen-space reflections): the wet road mirrors what is on the screen (cars, their lights, neon, buildings, palms),
// not only the painted sky. The road gives its mirror weight in alpha (above 1). From each such pixel, a ray goes up
// along the reflection, in growing steps, until it passes just behind something drawn: that colour is mirrored.
// What the screen doesn't hold (off the edges, the sky, too far) fades back to the road's own reflection.
// Rough when dry (a blurred sheen, smoothed by the TAA), sharp in puddles and when soaked.
// >>> NIGHT LIGHTS the headlights and tail lights of the cars light everything they reach: the other cars, the buildings,
// the pedestrians, the palm trees (the road already has the player's headlights in its own shader). The point is found
// from the depth, its face from its neighbours; the light multiplies what is in the picture, divided by the night's
// ambient light: what the surface's colour is ("destination colour" blending).
const NL_COMMON = `
uniform sampler2D uDepth;
uniform mat4 uInvVP;
uniform vec2 uTexel;
uniform vec4 uNL0[24];      // position (scene frame), reach
uniform vec4 uNL1[24];      // direction, cosine of the cone's edge (-2: a point light)
uniform vec4 uNL2[24];      // colour, flags (1 lights, 2 beam, 4 not on the road)
uniform float uNLn;
uniform vec4 uSkyK;
uniform vec4 uWeather;
uniform float uFrame;
float depthAt(vec2 uv){ return texelFetch(uDepth, ivec2(clamp(uv / uTexel, vec2(0.0), 1.0 / uTexel - 1.0)), 0).r; }
vec3 posAt(vec2 uv, float d){ vec4 p = uInvVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
// a light's irradiance at X (without the face's angle): its cone, its fall-off over distance, zero beyond its reach
vec3 nlAt(int i, vec3 X, out vec3 l){
  vec3 L = uNL0[i].xyz - X;
  float d2 = dot(L, L), R = uNL0[i].w;
  l = L * inversesqrt(d2 + 1e-6);
  if (d2 > R * R) return vec3(0.0);
  float cosE = uNL1[i].w;
  float cone = cosE < -1.5 ? 1.0 : smoothstep(cosE, mix(cosE, 1.0, 0.55), dot(-l, uNL1[i].xyz));
  float w = 1.0 - d2 / (R * R);
  return uNL2[i].rgb * cone * w * w / (d2 + R * R * 0.03);
}
`;
export const NIGHT_FS = HEAD + NL_COMMON + `
in vec2 vUv;
uniform sampler2D uScene;   // the scene so far: colour, and in alpha what kind of surface (see SSR_FS)
uniform vec3 uAmb;          // the night's ambient light (what the colour of a matte surface was multiplied by)
uniform vec3 uCamW;
uniform float uDens;        // the beams: how much the air scatters (0: no beams)
out vec4 o;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float d0 = depthAt(vUv);
  vec3 add = vec3(0.0);
  vec3 C0 = posAt(vUv, 0.0);
  if (d0 < 0.999999) {
    vec3 P = posAt(vUv, d0);
    vec2 dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    float dR = depthAt(vUv + dx), dL = depthAt(vUv - dx), dU = depthAt(vUv + dy), dD = depthAt(vUv - dy);
    vec3 px = abs(dR - d0) < abs(dL - d0) ? posAt(vUv + dx, dR) - P : P - posAt(vUv - dx, dL);
    vec3 py = abs(dU - d0) < abs(dD - d0) ? posAt(vUv + dy, dU) - P : P - posAt(vUv - dy, dD);
    vec3 N = normalize(cross(px, py));
    if (dot(N, P - C0) > 0.0) N = -N;
    vec4 sc = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0);
    // the surface's colour: a matte one is the picture divided by the ambient light (at most 0.9: a lit window isn't a
    // white wall); a car's paint shines with reflections, taken at a quarter; the road and the pavements, asphalt
    bool road = sc.a > 1.002 && sc.a <= 2.0, car = sc.a > 2.0 || sc.a < 0.0;
    vec3 alb = road ? vec3(0.075) : min(sc.rgb / max(uAmb, vec3(0.004)) * (car ? 0.25 : 1.0), vec3(car ? 0.6 : 0.9));
    vec3 V = normalize(C0 - P);
    vec3 E = vec3(0.0), Sp = vec3(0.0);
    for (int i = 0; i < 24; i++) {
      if (float(i) >= uNLn) break;
      float fl = uNL2[i].w;
      if (mod(fl, 2.0) < 0.5 || (fl > 3.5 && road)) continue;
      vec3 l;
      vec3 e = nlAt(i, P + N * 0.05, l) * max(dot(N, l), 0.0);
      E += e;
      if (car) Sp += e * pow(max(dot(N, normalize(l + V)), 0.0), 80.0) * 0.5;      // (and their light gleams on the paint)
    }
    add = (alb * E + Sp) * 0.35;
  }
  if (uDens > 0.0) {
    // the beams: along the view ray, inside each light's reach, a few samples
    vec3 P = posAt(vUv, min(d0, 0.99999));
    vec3 rd = P - uCamW;
    float tMax = length(rd);
    rd /= tMax;
    tMax = min(tMax, 120.0);
    float jit = ign(gl_FragCoord.xy + uFrame * vec2(47.0, 17.0));
    vec3 S = vec3(0.0);
    for (int i = 0; i < 24; i++) {
      if (float(i) >= uNLn) break;
      if (mod(floor(uNL2[i].w * 0.5), 2.0) < 0.5) continue;
      vec3 oc = uCamW - uNL0[i].xyz;
      float R = uNL0[i].w, b = dot(oc, rd), c = dot(oc, oc) - R * R, h = b * b - c;
      if (h <= 0.0) continue;
      h = sqrt(h);
      float t0 = max(-b - h, 0.0), t1 = min(-b + h, tMax);
      if (t1 <= t0) continue;
      float dt = (t1 - t0) / 8.0;
      vec3 acc = vec3(0.0);
      for (int k = 0; k < 8; k++) {
        vec3 X = uCamW + rd * (t0 + (float(k) + jit) * dt);
        vec3 l;
        vec3 e = nlAt(i, X, l);
        float cs = dot(l, rd);      // (the air scatters light mostly onwards: brighter looking into the beam)
        // (not in the last metre above the ground: there the lit road already shows the light, and a beam skimming the
        // asphalt would draw the curved edge of its cone on it, like two bent reflections)
        acc += e * (0.4 + 0.3 * pow(max(cs, 0.0), 6.0) + 0.15 * cs) * smoothstep(0.3, 1.3, X.y);
      }
      S += acc * dt;
    }
    add += S * uDens;
  }
  o = vec4(min(add * uSkyK.z, vec3(1.2)), 0.0);      // (never enough to wash out the picture)
}
`;
// the light worked out above, added to the scene
export const NL_ADD_FS = HEAD + `
uniform sampler2D uAdd;
out vec4 o;
void main(){ o = vec4(texelFetch(uAdd, ivec2(gl_FragCoord.xy), 0).rgb, 0.0); }
`;
// <<< NIGHT LIGHTS
export const SSR_FS = HEAD + CODEC + `
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uDepth;
uniform mat4 uVPm;       // this frame's camera (with the TAA shift)
uniform mat4 uInvVP;
uniform vec3 uCamW;
uniform vec2 uTexel;
uniform float uFrame;    // changes the rough jitter each frame (the TAA averages it); fixed without TAA
out vec4 o;
float zL(float d){ return 20800.0 / (26000.4 - (d * 2.0 - 1.0) * 25999.6); }
float depthAt(vec2 uv){ return texelFetch(uDepth, ivec2(clamp(uv / uTexel, vec2(0.0), 1.0 / uTexel - 1.0)), 0).r; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 posAt(vec2 uv, float d){ vec4 p = uInvVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
void main(){
  vec4 c0 = texture(uScene, vUv);
  // what the alpha says: 1 world, 1..2 road and pavement (flat), 2..3 a traffic car's paint, 0..-1 the player's car's paint
  // (0 and negative: the player's car, out of the speed blur)
  float a0 = c0.a, mask = clamp(a0, 0.0, 1.0);
  bool paint = a0 > 2.0 || a0 < 0.0;
  float w = a0 > 2.0 ? a0 - 2.0 : (a0 < 0.0 ? -a0 : a0 - 1.0);
  if (w < 0.015) { o = vec4(c0.rgb, mask); return; }      // (a dry road mirrors next to nothing: no ray)
  float d0 = depthAt(vUv);
  vec3 P = posAt(vUv, d0);
  vec3 I = normalize(P - uCamW);
  float dist = length(P - uCamW);
  vec2 px = gl_FragCoord.xy + uFrame * vec2(47.0, 17.0);
  float n1 = ign(px), n2 = ign(px + vec2(13.0, 71.0)), n3 = ign(px + vec2(37.0, 5.0));
  vec3 N = vec3(0.0, 1.0, 0.0), R;
  if (paint) {
    // the lacquer: its normal from the depth around (the side where it jumps least: no halo at the outline)
    vec2 dx = vec2(uTexel.x, 0.0), dy = vec2(0.0, uTexel.y);
    float dR = depthAt(vUv + dx), dL = depthAt(vUv - dx), dU = depthAt(vUv + dy), dD = depthAt(vUv - dy);
    vec3 ex = abs(dR - d0) < abs(dL - d0) ? posAt(vUv + dx, dR) - P : P - posAt(vUv - dx, dL);
    vec3 ey = abs(dU - d0) < abs(dD - d0) ? posAt(vUv + dy, dU) - P : P - posAt(vUv - dy, dD);
    N = normalize(cross(ex, ey));
    if (dot(N, I) > 0.0) N = -N;
    R = reflect(I, N);
    if (dot(R, N) < 0.05) { o = vec4(c0.rgb, mask); return; }
  } else {
    float rough = mix(0.09, 0.012, smoothstep(0.06, 0.40, w));
    float a = 6.2831853 * n1, r = rough * sqrt(n2);
    N = normalize(vec3(cos(a) * r, 1.0, sin(a) * r));
    R = reflect(I, N);
    R.y = abs(R.y) + 0.002;
  }
  float st = max(0.12, dist * 0.006), t = st * (0.5 + n3) + (paint ? 0.12 : 0.0), tPrev = t - st;      // (paint: start clear of its own curve)
  vec2 hit = vec2(-1.0);
  for (int i = 0; i < 36; i++) {
    vec3 Q = P + R * t;
    vec4 c = uVPm * vec4(Q, 1.0);
    if (c.w < 0.4) break;
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
    float ds = depthAt(uv);
    float dz = c.w - zL(ds);
    if (ds < 0.999999 && dz > 0.0 && dz < max(0.35, st * 1.6) + c.w * 0.012) {
      // passed just behind a surface: back up between the last two steps
      float lo = tPrev, hi = t;
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (lo + hi);
        vec4 cm = uVPm * vec4(P + R * m, 1.0);
        vec2 um = cm.xy / cm.w * 0.5 + 0.5;
        if (cm.w - zL(depthAt(um)) > 0.0) hi = m; else lo = m;
      }
      vec4 ch = uVPm * vec4(P + R * hi, 1.0);
      hit = ch.xy / ch.w * 0.5 + 0.5;
      break;
    }
    tPrev = t;
    st *= 1.2;
    t += st;
  }
  vec3 col = dec(c0.rgb);
  if (hit.x >= 0.0) {
    vec2 e = min(hit, 1.0 - hit);
    float conf = smoothstep(0.0, 0.07, e.x) * smoothstep(0.0, 0.10, e.y);      // the screen's edges
    conf *= 1.0 - smoothstep(60.0, 220.0, t);      // far away: the steps get coarse
    vec4 h = textureLod(uScene, hit, 0.0);
    vec3 hc = min(dec(h.rgb), vec3(40.0));      // (a lamp's core: no firefly)
    col = mix(col, hc, w * conf);
  }
  o = vec4(encB(col), mask);
}
`;

export const TAA_FS = HEAD + CODEC + `
in vec2 vUv;
uniform sampler2D uCur;      // this frame (shifted)
uniform sampler2D uHist;     // the previous result
uniform sampler2D uDepth;    // this frame's depth
uniform mat4 uReproj;        // this frame's clip space -> the previous one's (the world origin's moves included)
uniform vec2 uTexel;         // one pixel of this frame
uniform vec2 uOutTexel;      // one pixel of the result (smaller when upscaling: the scene is drawn at a lower resolution)
uniform vec3 uJit;           // this frame's shift, in uv; z: 1 when upscaling
uniform float uHistOn;       // 0: a camera cut, everything starts again
uniform float uFollow;       // 1: the camera follows the player's car (driving); 0: crash shots, photo, garage
out vec4 o;
vec3 toY(vec3 c){ return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
vec3 fromY(vec3 y){ return vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z); }
vec3 tm(vec3 c){ return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 itm(vec3 c){ return c / max(1e-4, 1.0 - max(c.r, max(c.g, c.b))); }
vec3 cur9(vec2 uv){ return toY(tm(max(dec(texture(uCur, uv).rgb), vec3(0.0)))); }
// the history, sharp: Catmull-Rom in 5 bilinear taps (plain bilinear would blur a little more every frame)
vec3 hist(vec2 uv){
  vec2 sz = 1.0 / uOutTexel, p = uv * sz, tc = floor(p - 0.5) + 0.5, f = p - tc;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (tc - 1.0) * uOutTexel, t3 = (tc + 2.0) * uOutTexel, t12 = (tc + w2 / w12) * uOutTexel;
  float a = w12.x * w0.y, b = w0.x * w12.y, c = w12.x * w12.y, d = w3.x * w12.y, e = w12.x * w3.y;
  vec3 r = dec(texture(uHist, vec2(t12.x, t0.y)).rgb) * a + dec(texture(uHist, vec2(t0.x, t12.y)).rgb) * b + dec(texture(uHist, t12).rgb) * c
         + dec(texture(uHist, vec2(t3.x, t12.y)).rgb) * d + dec(texture(uHist, vec2(t12.x, t3.y)).rgb) * e;
  return max(r / (a + b + c + d + e), vec3(0.0));
}
vec3 clipBox(vec3 h, vec3 lo, vec3 hi){
  vec3 c = 0.5 * (hi + lo), e = 0.5 * (hi - lo) + 1e-4, v = h - c, a = abs(v / e);
  float m = max(a.x, max(a.y, a.z));
  return m > 1.0 ? c + v / m : h;
}
void main(){
  vec4 c0 = texture(uCur, vUv);
  vec3 cur = toY(tm(max(dec(c0.rgb), vec3(0.0))));
  // the colours around (mean and spread), and the nearest depth (an edge moves with what is in front)
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  float dMin = 1.0; vec2 dOff = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 of = vec2(float(x), float(y)) * uTexel;
    vec3 s = (x == 0 && y == 0) ? cur : cur9(vUv + of);
    m1 += s; m2 += s * s;
    float d = texture(uDepth, vUv + of).r;
    if (d < dMin) { dMin = d; dOff = of; }
  }
  m1 /= 9.0;
  vec3 sig = sqrt(max(m2 / 9.0 - m1 * m1, vec3(0.0)));
  vec4 pc = uReproj * vec4((vUv + dOff) * 2.0 - 1.0, dMin * 2.0 - 1.0, 1.0);
  vec2 prev = pc.w > 0.0 ? pc.xy / pc.w * 0.5 + 0.5 - dOff : vec2(-1.0);
  prev = mix(vUv, prev, max(clamp(c0.a, 0.0, 1.0), 1.0 - uFollow));
  vec3 res = cur;
  if (uHistOn > 0.5 && prev.x > 0.0 && prev.y > 0.0 && prev.x < 1.0 && prev.y < 1.0) {
    vec3 h = clipBox(toY(tm(hist(prev))), m1 - 1.25 * sig, m1 + 1.25 * sig);
    // more of the past when still (smoother), less when the picture moves fast (sharper)
    float px = length((vUv - prev) / uOutTexel);
    float fb = mix(0.92, 0.82, clamp(px / 20.0, 0.0, 1.0));
    float k = 1.0 - fb;
    if (uJit.z > 0.5) {
      // UPSCALING: this frame's nearest real sample, unfiltered; it counts as much as it is close to this pixel
      // (over the 8 shifts of the cycle, every pixel of the result gets samples right on it)
      vec2 sz = 1.0 / uTexel, ip = floor((vUv + uJit.xy) * sz);
      vec2 d = (vUv - ((ip + 0.5) * uTexel - uJit.xy)) * sz;
      cur = toY(tm(max(dec(texelFetch(uCur, ivec2(clamp(ip, vec2(0.0), sz - 1.0)), 0).rgb), vec3(0.0))));
      float scl = uTexel.x / uOutTexel.x;
      k *= min(2.2 * exp(-dot(d, d) * scl * scl * 2.2), 1.0 / max(k, 1e-3));
      k = clamp(k, 0.0, 1.0);
    }
    res = mix(h, cur, k);
  }
  res = clamp(itm(fromY(res)), vec3(0.0), vec3(250.0));
  o = vec4(encB(res), c0.a);
}
`;

// Tent upsample, added to the current level.
export const UP_FS = HEAD + CODEC + `
in vec2 vUv;
uniform sampler2D uTex;     // smaller level, already accumulated
uniform sampler2D uTex2;    // current level
uniform vec2 uTexel;
uniform float uSpread;
out vec4 o;
void main(){
  vec2 t = uTexel;
  vec3 s = dec(texture(uTex, vUv).rgb) * 4.0;
  s += dec(texture(uTex, vUv + vec2(t.x, 0.0)).rgb) * 2.0 + dec(texture(uTex, vUv - vec2(t.x, 0.0)).rgb) * 2.0;
  s += dec(texture(uTex, vUv + vec2(0.0, t.y)).rgb) * 2.0 + dec(texture(uTex, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += dec(texture(uTex, vUv + t).rgb) + dec(texture(uTex, vUv - t).rgb);
  s += dec(texture(uTex, vUv + vec2(t.x, -t.y)).rgb) + dec(texture(uTex, vUv + vec2(-t.x, t.y)).rgb);
  s /= 16.0;
  vec3 cur = dec(texture(uTex2, vUv).rgb);
  o = vec4(encB(cur + s * uSpread), 1.0);
}
`;

export const COMPOSITE_FS = HEAD + CODEC + `
in vec2 vUv;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uVP;          // vanishing point, in uv
uniform float uBlur;
uniform vec3 uSunUv;       // sun position in uv, visibility
uniform float uAspect;
uniform float uExposure;
uniform float uBloomK;
uniform float uRays;
uniform float uTime;
// >>> DEPTH of field for crash shots
uniform highp sampler2D uDepth;
uniform vec3 uDof;         // focus distance (m), aperture (0: everything sharp), maximum blur radius (in image height)
float zLin(vec2 uv){ float d = texture(uDepth, uv).r * 2.0 - 1.0; return 20800.0 / (26000.4 - d * 25999.6); }
float cocOf(float z){ return min(uDof.z, uDof.y * abs(z - uDof.x) / (z * uDof.x)); }
// <<< DEPTH
// >>> LENS rain on the camera's lens (lens.js follows every drop; LENSDROP_FS draws them into uLensTex). Each drop is a
// little lens itself: it shows a blurred, upside-down picture of what is behind it, with a dark rim and a glint on top.
uniform vec4 uLens;        // 1 when there are drops to show, 0, brightness of the sky, 0
uniform sampler2D uLensTex;      // where each point sits on its drop (rg, times how much it covers it) and how much it covers (a)
vec3 lensDrops(vec2 uv){
  vec4 L = textureLod(uLensTex, uv, 0.0);
  return L.a > 0.003 ? vec3(clamp(L.rg / L.a, 0.0, 1.0) * 2.0 - 1.0, min(L.a, 1.0)) : vec3(0.0);
}
// <<< LENS
out vec4 o;

vec3 aces(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main(){
  vec2 uv = vUv;
  // >>> LENS a drop on the lens bends what is behind it: everything below is read through it
  vec3 drop = uLens.x > 0.5 ? lensDrops(vUv) : vec3(0.0);
  if (drop.z > 0.0) uv = clamp(vUv - vec2(drop.x / uAspect, drop.y) * 0.05 * drop.z, vec2(0.001), vec2(0.999));
  // <<< LENS
  vec4 c0 = texture(uScene, uv);
  vec3 col = dec(c0.rgb);
  vec2 dir = uv - uVP;
  float amt = uBlur * clamp(c0.a, 0.0, 1.0) * smoothstep(0.06, 0.60, length(dir * vec2(uAspect, 1.0)));
  if (amt > 0.0006) {
    vec3 acc = col;
    float ws = 1.0;
    for (int i = 1; i <= 6; i++) {
      float f = float(i) / 6.0;
      vec4 s = texture(uScene, uv - dir * amt * f);
      float w = clamp(s.a, 0.0, 1.0) * (1.0 - 0.10 * float(i));
      acc += dec(s.rgb) * w;
      ws += w;
    }
    col = acc / ws;
  }
  // >>> DEPTH of field: like a long lens wide open, the subject is sharp, the background and the foreground melt
  if (uDof.y > 0.0) {
    float z = zLin(uv), c = cocOf(z);
    if (c > 0.0011) {
      vec3 acc = col;
      float ws = 1.0, a0 = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      for (int i = 1; i <= 12; i++) {
        float r = sqrt(float(i) / 12.0) * c, an = float(i) * 2.39996 + a0;
        vec2 q = uv + vec2(cos(an) / uAspect, sin(an)) * r;
        float zs = zLin(q);
        float w = zs >= z - 0.15 ? 1.0 : clamp(cocOf(zs) / max(r, 1e-4), 0.0, 1.0);      // what is in front and sharp doesn't bleed onto the background
        acc += dec(texture(uScene, q).rgb) * w; ws += w;
      }
      col = acc / ws;
    }
  }
  // <<< DEPTH
  if (uBloomK > 0.0) col += dec(texture(uBloom, uv).rgb) * uBloomK;      // (off: we read nothing, and compute no rays)

  // sun rays between the palm trees
  vec2 toSun = uSunUv.xy - uv;
  vec3 rays = vec3(0.0);
  float wr = 1.0;
  if (uRays > 0.0) { wr = 0.0; for (int i = 1; i <= 10; i++) {
    float f = float(i) / 10.0;
    float w = 1.0 - f * 0.65;
    rays += min(dec(texture(uBloom, uv + toSun * f * 0.92).rgb), vec3(2.5)) * w;
    wr += w;
  } }
  col += rays / wr * uRays * uSunUv.z * smoothstep(1.1, 0.10, length(toSun * vec2(uAspect, 1.0)));

  // veiling glare and lens flares from the sun
  vec2 sd = (uv - uSunUv.xy) * vec2(uAspect, 1.0);
  float sr = length(sd);
  col += vec3(1.0, 0.86, 0.66) * uSunUv.z * (0.085 * exp(-sr * 2.0) + 0.26 * exp(-sr * 6.5));
  vec2 gd = vec2(0.5) - uSunUv.xy;
  vec2 g1 = (uv - (uSunUv.xy + gd * 1.52)) * vec2(uAspect, 1.0);
  vec2 g2 = (uv - (uSunUv.xy + gd * 1.86)) * vec2(uAspect, 1.0);
  vec2 g3 = (uv - (uSunUv.xy + gd * 2.25)) * vec2(uAspect, 1.0);
  col += vec3(0.35, 0.55, 0.25) * uSunUv.z * 0.060 * (1.0 - smoothstep(0.010, 0.016, length(g1)));
  col += vec3(0.55, 0.40, 0.20) * uSunUv.z * 0.035 * (1.0 - smoothstep(0.022, 0.034, length(g2)));
  col += vec3(0.25, 0.35, 0.55) * uSunUv.z * 0.022 * (1.0 - smoothstep(0.045, 0.070, length(g3)));

  // >>> LENS the drop's look: the picture in it slightly blurred, a dark rim (light bends away at the edge), a glint of the sky on top
  if (drop.z > 0.0) {
    vec2 bl = vec2(0.0035 / uAspect, 0.0035);
    vec3 bc = dec(texture(uScene, uv + bl).rgb) + dec(texture(uScene, uv - bl).rgb) + dec(texture(uScene, uv + vec2(bl.x, -bl.y)).rgb) + dec(texture(uScene, uv - vec2(bl.x, -bl.y)).rgb);
    // clear water: the picture in it stays sharp (only a touch of softening), a thin rim, a little brighter (it gathers light),
    // a bright edge at the bottom where that light comes out, and a small sharp glint of the sky on top
    col = mix(col, (col + bc) * 0.2, drop.z * 0.22);
    float l = length(drop.xy);
    col *= 1.0 + 0.14 * drop.z * (1.0 - l * l);
    col *= 1.0 - 0.24 * smoothstep(0.80, 1.0, l) * drop.z;
    col += col * 0.45 * smoothstep(0.55, 0.92, l) * (1.0 - smoothstep(0.92, 1.0, l)) * smoothstep(0.1, -0.7, drop.y) * drop.z;
    vec3 N = normalize(vec3(drop.xy * 1.4, sqrt(max(1.0 - l * l, 0.0)) + 0.1));
    float gl = pow(max(dot(N, normalize(vec3(-0.30, 0.70, 0.65))), 0.0), 110.0);
    col += vec3(gl * drop.z * (0.15 + 1.4 * uLens.z));
  }
  // <<< LENS
  // grading: exposure, warm balance, film curve, lifted blacks
  col *= uExposure;
  col *= vec3(1.20, 1.0, 0.76);
  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, 1.17);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.30);
  col *= mix(vec3(1.0), vec3(1.035, 1.0, 0.925), smoothstep(0.45, 1.0, l));
  col = col * 0.957 + vec3(0.040, 0.040, 0.042);
  o = vec4(col, dot(col, vec3(0.299, 0.587, 0.114)));
}
`;

export const FINAL_FS = HEAD + `
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uTime;
uniform float uAspect;
uniform vec4 uOpt;         // GRAPHICS: anti-aliasing (0/1), sharpness, chromatic aberration (0/1), grain
uniform float uVig;        // GRAPHICS: vignette (0/1, more in photo mode)
uniform vec4 uGrade;       // PHOTO: saturation, contrast, warmth, brightness (1, 1, 0, 1: nothing)
uniform float uBars;       // PHOTO: height of each cinema bar (fraction of the image)
uniform float uRain;      // WEATHER: rain strength (0 to 1)
out vec4 o;
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sat1(float x){ return clamp(x, 0.0, 1.0); }
float hash1(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
// WEATHER rain in front of the lens: two layers of thin streaks falling at a slant, denser and slower in the distance
float rainStreaks(vec2 uv){
  float s = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k), sc = mix(70.0, 150.0, fk);
    vec2 q = vec2(uv.x * uAspect + uv.y * 0.16, uv.y);
    float cl = floor(q.x * sc), r = hash1(cl + fk * 41.0);
    if (r < mix(0.45, 0.3, fk)) continue;                      // not one drop per column
    float y = fract(q.y * mix(0.9, 1.4, fk) + uTime * mix(2.4, 1.7, fk) * (0.8 + 0.4 * r) + r * 17.0);
    float streakMask = smoothstep(mix(0.13, 0.08, fk), 0.0, y) * smoothstep(0.0, 0.006, y);
    float x = abs(fract(q.x * sc) - 0.5);
    s += streakMask * smoothstep(mix(0.10, 0.14, fk), 0.0, x) * mix(1.0, 0.55, fk);
  }
  return s;
}
void main(){
  vec2 uv = vUv;
  vec2 px = uTexel;
  float lM = texture(uTex, uv).a;
  float lNW = texture(uTex, uv + vec2(-1.0, -1.0) * px).a;
  float lNE = texture(uTex, uv + vec2(1.0, -1.0) * px).a;
  float lSW = texture(uTex, uv + vec2(-1.0, 1.0) * px).a;
  float lSE = texture(uTex, uv + vec2(1.0, 1.0) * px).a;
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  vec3 col = texture(uTex, uv).rgb;
  if (uOpt.x > 0.5) {
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + red);
  dir = clamp(dir * rcp, -8.0, 8.0) * px;
  vec3 rgbA = 0.5 * (texture(uTex, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(uTex, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture(uTex, uv - dir * 0.5).rgb + texture(uTex, uv + dir * 0.5).rgb);
  float lB = dot(rgbB, vec3(0.299, 0.587, 0.114));
  col = (lB < lMin || lB > lMax) ? rgbA : rgbB;
  }

  float lC = dot(col, vec3(0.299, 0.587, 0.114));
  col *= clamp(1.0 + (lC - (lNW + lNE + lSW + lSE) * 0.25) * 1.15 * uOpt.y / max(lC, 0.06), 0.72, 1.40);

  // slight chromatic aberration towards the edges
  vec2 c = uv - 0.5;
  float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0));
  if (uOpt.z > 0.5) {
    float ca = 0.0022 * r2;
    col.r = mix(col.r, texture(uTex, uv + c * ca).r, 0.85);
    col.b = mix(col.b, texture(uTex, uv - c * ca).b, 0.85);
  }

  if (uRain > 0.01) { float pt = rainStreaks(uv) * uRain; col = mix(col, col * 1.5 + vec3(0.035, 0.038, 0.042), sat1(pt * 0.55)); }      // WEATHER
  float gL = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(gL), col, uGrade.x);
  col = max((col - 0.5) * uGrade.y + 0.5, 0.0);
  col *= vec3(1.0 + 0.10 * uGrade.z, 1.0 + 0.02 * uGrade.z, 1.0 - 0.12 * uGrade.z) * uGrade.w;
  col *= 1.0 - 0.15 * uVig * smoothstep(0.30, 1.25, r2);
  float g = hash21(gl_FragCoord.xy + fract(uTime * 7.13) * vec2(113.0, 57.0)) - 0.5;
  col += g * 0.030 * uOpt.w * (1.0 - 0.5 * lM);
  if (abs(uv.y - 0.5) > 0.5 - uBars) col = vec3(0.0);
  o = vec4(col, 1.0);
}
`;

// >>> LENS one drop on the lens (lens.js): a round drop that sags a little when still, a round head with a short soft tail
// when it runs. Written as where each point sits on the drop (for the bending of the light) times how much it covers it.
export const LENSDROP_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iA;      // x, y (picture height 1), size, stretch (0 still, 1 running)
layout(location=2) in vec4 iB;      // the way it runs (x, y), opacity, its own random number
uniform float uAspect;
out vec2 vL;                        // across, along (forwards negative, backwards positive), in sizes
flat out vec4 vD;                   // stretch, opacity, random
void main(){
  vec2 dir = iB.xy, pr = vec2(-dir.y, dir.x);
  float a = aQ.x * 1.3, b = aQ.y < 0.0 ? -1.3 : 1.3 + 1.6 * iA.w;
  vec2 p = iA.xy + (pr * a - dir * b) * iA.z;
  vL = vec2(a, b);
  vD = vec4(iA.w, iB.z, iB.w, 0.0);
  gl_Position = vec4(p.x / uAspect * 2.0 - 1.0, p.y * 2.0 - 1.0, 0.0, 1.0);
}
`;
export const LENSDROP_FS = HEAD + `
in vec2 vL;
flat in vec4 vD;
out vec4 o;
void main(){
  float st = vD.x;
  vec2 d = vL;
  float L = mix(1.0, 2.4, st);
  float ry = clamp(d.y / L, 0.0, 1.0) * st * step(0.0, d.y);
  // still: fuller at the bottom (its front, as it hangs down), flatter on top, its edge a little uneven; running: round in
  // front, narrowing behind
  float th = atan(d.y, d.x);
  float wob = 1.0 + (0.05 * sin(3.0 * th + vD.z * 6.283) + 0.03 * sin(5.0 * th + vD.z * 17.0)) * (1.0 - st);
  vec2 n = d.y <= 0.0 ? vec2(d.x, d.y * mix(0.86, 1.06, st)) : vec2(d.x / (1.0 - 0.55 * ry), d.y / mix(1.06, L, st));
  n /= wob;
  float l = length(n), fw = fwidth(l);
  float cov = (1.0 - smoothstep(1.0 - max(0.14, 1.5 * fw), 1.0, l)) * (1.0 - 0.45 * ry) * vD.y;
  vec2 e = clamp(n * mix(1.0, 0.35, ry), -1.0, 1.0) * 0.5 + 0.5;      // (the thin tail bends the light less)
  o = vec4(e * cov, 0.0, cov);
}
`;
// <<< LENS
