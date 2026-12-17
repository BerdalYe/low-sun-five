// Crash mode effects: sparks, glass shards, smoke and steam, 3D loose parts, tyre and fluid marks.
// Everything is computed, no images.
import { HEAD, COMMON } from './sh_common.js';

// Instanced particles. kind: 0 spark (stretched streak), 1 glass shard, 3 smoke, dust or steam.
// >>> EFFECTS added to them: 2 paint flake, 4 flame, 5 fluid drop, 6 impact flash, 7 ground shockwave, 8 glow cast on the scenery.
// Fourth attribute per instance (iExtra): seed, age (0 at birth, 1 at the end), fine kind, parameter (a smoke's heat, a flame's strength…).
// <<< EFFECTS
export const FX_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iPosSize;
layout(location=2) in vec4 iCol;
layout(location=3) in vec4 iVelKind;
// >>> EFFECTS
layout(location=4) in vec4 iExtra;
// <<< EFFECTS
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uCamR;
uniform vec3 uCamU;
// >>> EFFECTS
uniform vec3 uSunDir;
out vec2 vUV;             // smoke: pattern frame, which turns with the puff
flat out vec4 vCtr;       // centre and size
flat out vec4 vEx;        // iExtra
flat out vec4 vAux;       // smoke: sun direction in the puff's plane (xy), the same in the pattern frame (zw); glass: angle
// <<< EFFECTS
out vec2 vQ;
out vec4 vCol;
out float vKind;
out vec3 vPos;
void main(){
  vec3 c = iPosSize.xyz;
  float s = iPosSize.w, kind = iVelKind.w;
  vec3 wp;
  // >>> EFFECTS
  vec2 uv = aQ;
  vec4 aux = vec4(iVelKind.x, 0.0, 0.0, 0.0);
  bool full = false;
  if (kind < 0.5 || (kind > 3.5 && kind < 5.5)) {
    // a streak along an axis: spark and drop (centred), flame (anchored at its base, the axis goes to its tip)
    vec3 ax = iVelKind.xyz;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(dir, c - uCam);
    side /= max(length(side), 1e-5);
    if (kind < 0.5) s = max(s, 0.0007 * length(c - uCam));      // a spark stays at least two pixels wide, even far away
    if (kind > 3.5 && kind < 4.5 && iExtra.z > 1.5) {
      // EXHAUST a backfire's jet: seen from the side, a tongue; seen down its axis (from behind the car), a round burst at the
      // pipe's mouth (otherwise the tongue, end-on, would shrink to a dot)
      vec3 vd = normalize(c - uCam);
      float cd = dot(dir, vd), eo = smoothstep(0.45, 0.92, abs(cd));
      vec3 dp = dir - vd * cd;
      float lp = length(dp);
      vec3 d2 = lp > 1e-3 ? dp / lp : uCamU, s2 = normalize(cross(d2, vd));
      float W = mix(s, s * 1.6 + L * 0.19, eo), Lq = mix(L * lp, 2.0 * W, eo);
      wp = c - d2 * (W * eo) + d2 * ((aQ.y * 0.5 + 0.5) * Lq) + s2 * (aQ.x * W);
      aux.y = eo;
    }
    else if (kind > 3.5 && kind < 4.5) wp = c + dir * ((aQ.y * 0.5 + 0.5) * L) + side * (aQ.x * s);
    else wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  } else if (kind > 6.5 && kind < 7.5) {
    // flat on the ground
    wp = c + vec3(aQ.x * s, 0.0, aQ.y * s);
  } else if (kind > 7.5) {
    // glows: a single full-screen quad for all of them (the useful rectangle is clipped by the program, see drawFx)
    full = true;
    wp = c;
  } else {
    float a = iVelKind.x, ca = cos(a), sa = sin(a);
    vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
    if (kind > 2.5 && kind < 3.5) {
      // smoke: the quad stays upright (up = up of the image), it's its pattern that turns
      uv = q; q = aQ;
      vec2 l2 = vec2(dot(uSunDir, uCamR), dot(uSunDir, uCamU));
      aux = vec4(l2, l2.x * ca - l2.y * sa, l2.x * sa + l2.y * ca);
    }
    if (kind < 2.5) s *= iVelKind.y;          // a shard lying on the road fades out by shrinking
    wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
    if (kind < 2.5 && iExtra.w > 0.5) wp = c + vec3(q.x * s, 0.004, q.y * s);      // resting: flat on the road
  }
  vUV = uv;
  vCtr = vec4(c, s);
  vEx = iExtra;
  vAux = aux;
  // <<< EFFECTS
  vQ = aQ;
  vCol = iCol;
  vKind = kind;
  vPos = wp;
  // >>> EFFECTS
  gl_Position = full ? vec4(aQ, 0.0, 1.0) : uViewProj * vec4(wp, 1.0);
  // <<< EFFECTS
}
`;

export const FX_FS = HEAD + COMMON + `
in vec2 vQ;
in vec4 vCol;
in float vKind;
in vec3 vPos;
// >>> EFFECTS
in vec2 vUV;
flat in vec4 vCtr;
flat in vec4 vEx;
flat in vec4 vAux;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCamF;
uniform vec2 uTanFov;
uniform vec4 uLum[4];             // glows: centre and radius
uniform vec4 uLumC[4];            // how much each multiplies the colour of what it touches, up close; .w: 1 if it exists
// <<< EFFECTS
uniform highp sampler2D uDepth;   // scene depth, copied just before the smoke
uniform vec3 uSoft;               // 1 / width, 1 / height, 1 if the copy exists
// >>> CAMERAS
uniform vec3 uFum;                // smoke: opacity (1 when driving, less during a crash shot), distances where it starts to show and where it is full
// <<< CAMERAS
out vec4 o;
float zLin(float d){ return 0.4 * 26000.0 / (26000.0 - d * (26000.0 - 0.4)); }
// >>> EFFECTS
// A fire's colour by its heat: dark red, orange, yellow, then almost white at the core.
vec3 feu(float T){
  T = max(T, 0.0);
  float h = max(T - 0.7, 0.0);
  return vec3(1.0, 0.20, 0.02) * (T * 1.3) + vec3(1.0, 0.30, 0.04) * (T * T * T * 10.0) + vec3(0.9, 0.75, 0.35) * (h * h * 30.0);
}
// fade against the scene depth, over the given distance (m): 1 without a depth copy
float fadeAmt(float portee){
  if (uSoft.z < 0.5) return 1.0;
  return clamp((zLin(texture(uDepth, gl_FragCoord.xy * uSoft.xy).r) - zLin(gl_FragCoord.z)) / portee, 0.0, 1.0);
}
// <<< EFFECTS
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  // >>> EFFECTS
  if (vKind < 0.5) {
    if (vEx.z > 2.5) {
      // ember: a pulsing dot
      float r = length(vQ), a = 1.0 - smoothstep(0.0, 1.0, r);
      o = enc(vCol.rgb * a * a * vCol.a * (0.55 + 0.45 * sin(uTime * 21.0 + vEx.x * 40.0)), 0.0);
    } else {
      // spark: bright, almost white head, and a fading trail
      float t = vQ.y * 0.5 + 0.5, w = 1.0 - abs(vQ.x);
      float a = w * w * (0.10 + 0.90 * t * t) * (1.0 - smoothstep(0.82, 1.0, t));
      vec3 c = vCol.rgb + vec3(0.55, 0.50, 0.38) * vCol.r * smoothstep(0.55, 0.90, t) * w;
      o = enc(c * a * vCol.a, 0.0);
    }
  } else if (vKind < 2.5) {
    // glass shard (clear or tinted: light lenses) or paint flake: a small irregular polygon, different for each one
    float sd = vEx.x, m = -1.0, a0 = sd * 19.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i), an = a0 + fi * 2.094 + (fract(sd * (31.0 + fi * 17.0)) - 0.5) * 0.9;
      m = max(m, dot(vQ, vec2(cos(an), sin(an))) - (0.30 + 0.36 * fract(sd * (5.0 + fi * 23.0))));
    }
    if (m > 0.0 || dist < 0.8) discard;
    // its face: it spins in flight, it rests almost flat once on the ground
    float pose = vEx.w, rot = vAux.x, h2 = fract(sd * 71.3), h3 = fract(sd * 157.1);
    float b1 = rot + sd * 9.0, b2 = rot * 0.83 + sd * 40.0;
    vec3 n = pose > 0.5 ? normalize(vec3((h2 - 0.5) * 0.55, 1.0, (h3 - 0.5) * 0.55)) : normalize(vec3(sin(b1) * cos(b2), cos(b1), sin(b1) * sin(b2)));
    vec3 R = reflect(I, n);
    float spec = pow(max(dot(R, uSunDir), 0.0), pose > 0.5 ? 70.0 : 22.0);
    float ndl = abs(dot(n, uSunDir));
    vec3 c;
    if (vKind > 1.5) {
      // paint: matte on one side (primer), lacquered on the other
      c = vCol.rgb * (ambient(n) + SUN_E * ndl * 0.9) + SUN_E * spec * 0.5;
    } else if (vEx.z > 0.5) {
      // light lens: tinted plastic, which lights up against the light
      float tr = pow(max(dot(I, uSunDir), 0.0), 2.0);
      c = vCol.rgb * (ambient(n) * 1.5 + SUN_E * (0.30 + 0.6 * ndl + 1.1 * tr)) + SUN_E * spec * 5.0;
    } else {
      // glass: almost nothing, except when it reflects the sun or the sky towards the eye; on the ground, a scattering that sparkles when the camera moves
      float sc = smoothstep(0.90, 1.0, fract(sd * 17.0 + dot(I.xz, vec2(3.1, 2.3)) * 2.9 + (pose > 0.5 ? 0.0 : rot * 0.31)));
      float fr = pow(1.0 - abs(dot(I, n)), 3.0);
      c = vec3(0.10, 0.15, 0.14) * (ambient(n) + 0.25) + skyBase(vec3(R.x, abs(R.y), R.z)) * (0.06 + 0.5 * fr) + SUN_E * (spec * 11.0 + sc * 2.6 * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2));
    }
    o = enc(applyHaze(c, I, dist), 1.0);
  } else if (vKind < 3.5) {
    // smoke, steam, dust, fireball: a volume made of two noises sliding over each other (the swirls unroll),
    // lit on the sun side and dark on the other; a hot puff glows through its hollows before turning black
    float r = length(vQ);
    if (r > 1.0) discard;
    float seed = vEx.x, age = vEx.y, typ = vEx.z, heat = vEx.w;
    vec2 p1 = vUV * (typ > 0.5 && typ < 1.5 ? 1.75 : 1.25) + seed * vec2(37.0, 17.0);
    vec2 p2 = vQ * 2.9 - vUV * 0.8 + seed * vec2(11.0, 53.0) + vec2(0.0, -age * 1.5);
    float n2 = vnoise(p2);
    float n = vnoise(p1) * 0.66 + n2 * 0.34;
    float ero = mix(0.50, 1.05, age) + (typ > 0.5 ? 0.25 : 0.0);      // it breaks up as it ages; steam, dust and black smoke, right away
    // black smoke has body and a sharp edge; dust, rubber and steam are veils, thicker or thinner from place to place
    float isBlack = step(2.5, typ), e0 = mix(0.10, 0.44, isBlack);
    float dens = (1.0 - smoothstep(e0, 0.98, r + (n - 0.5) * ero)) * (1.0 - smoothstep(0.76, 1.0, r));      // (nothing goes past the disc: no cut edge)
    // >>> CAMERAS
    float a = dens * vCol.a * uFum.x * smoothstep(uFum.y, uFum.z, dist) * (uSoft.z > 0.5 ? 1.0 : smoothstep(0.02, 0.5, vPos.y));
    // <<< CAMERAS
    a *= mix(0.30 + 1.1 * n, 1.0, isBlack);
    // fade against the depth: no more sharp edge where the puff crosses a car body or the ground
    a = min(a * fadeAmt(0.55), 0.97);      // (never above 1: the blend inverted the colours behind — turquoise spots in thick smoke)
    if (a < 0.012) discard;
    // black smoke: the same density a little further towards the sun — if there is less, this point is in full light, otherwise it is in the puff's
    // shadow. Thin veils (dust, rubber, steam) make do with their relief: one noise read fewer per point.
    float sunK = 0.46 + 0.30 * dot(-I, uSunDir);
    if (isBlack > 0.5) {
      float nL = vnoise(p1 + vAux.zw * 0.34) * 0.66 + n2 * 0.34;
      float densL = 1.0 - smoothstep(e0, 0.98, length(vQ + vAux.xy * 0.26) + (nL - 0.5) * ero);
      sunK = sat(sunK + (dens - densL) * 2.0 + 0.30 * dot(vQ, vAux.xy));
    } else sunK = sat(sunK + (n - 0.5) * 1.0 + 0.50 * dot(vQ, vAux.xy));
    float back = pow(max(dot(I, uSunDir), 0.0), 3.0);
    vec3 amb = ambient(vec3(0.0, 1.0, 0.0)) * (0.52 + 0.40 * sat(0.5 + vQ.y * 0.5));
    // (a thin veil — dust, steam — lights up entirely against the light; black smoke only lets the sun through at its edges)
    vec3 lit = vCol.rgb * ((amb + SUN_E * (0.06 + 1.10 * sunK * sunK)) * (0.70 + 0.30 * n) + SUN_E * back * mix(0.9, (1.0 - dens) * 1.5, isBlack));
    lit = applyHaze(lit, I, dist);
    vec3 em = vec3(0.0);
    float aE = 0.0;
    if (heat > 0.02) {
      // (a finer noise on top: seen up close, a fireball keeps its grain)
      float nf = n * 0.72 + 0.28 * vnoise(vUV * 6.5 + seed * vec2(5.0, 3.0) + vec2(0.0, -age * 3.0));
      float T = min(heat * (0.06 + 1.62 * nf) * (1.0 - 0.3 * r * r), 1.12);
      em = feu(T) * smoothstep(0.10, 0.30, T);                      // only the still-hot hollows glow
      aE = sat(T * 1.7 - 0.3);
    }
    o = vec4((enc(lit, 1.0).rgb * (1.0 - aE) + enc(em, 1.0).rgb * min(1.0, a * 1.6)) * a, a);
  } else if (vKind < 4.5 && vEx.z > 1.5) {
    // EXHAUST a backfire: a jet of flame out of the pipe, blue at the root where the unburnt gas meets the air, a white-yellow
    // core, orange and torn at the end; it flickers fast and is gone in about a tenth of a second
    float seed = vEx.x, age = vEx.y, x = vQ.x, y = vQ.y * 0.5 + 0.5;
    float tt = uTime * 38.0 + seed * 31.0;
    float n1 = vnoise(vec2(x * 2.5 + seed * 9.0, y * 5.0 - tt));
    float n2 = vnoise(vec2(x * 7.0 - seed * 5.0, y * 13.0 - tt * 1.7));
    float wdt = (0.30 + 0.70 * smoothstep(0.0, 0.30, y)) * (1.0 - 0.80 * smoothstep(0.45, 1.0, y)) * (0.85 + 0.30 * n1);
    float cx = x + (n1 - 0.5) * 0.5 * y;
    float T = (1.0 - abs(cx) / max(wdt, 0.05)) * (1.15 - 0.75 * y) + (n1 * 0.6 + n2 * 0.4 - 0.5) * (0.6 + 1.2 * y);
    // (seen from behind: a burst, ragged at its edge, the blue in its middle)
    float eo = vAux.y, r = length(vQ);
    float nb = vnoise(vec2(atan(vQ.y, vQ.x + 1e-4) * 1.6 + seed * 5.0, r * 3.0 - tt * 0.7));
    float Tb = (1.0 - r) * 1.3 + (nb * 0.7 + n2 * 0.3 - 0.5) * 1.1 - 0.12;
    T = mix(T, Tb, eo);
    y = mix(y, r, eo);
    T *= vEx.w * smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.45, 1.0, age)) * smoothstep(0.7, 2.0, dist);
    if (T < 0.06) discard;
    vec3 col = feu(min(T, 1.1));
    float root = (1.0 - smoothstep(0.04, 0.28, y)) * smoothstep(0.05, 0.4, T);
    col = mix(col, vec3(0.25, 0.50, 1.8) * (0.6 + T), root * mix(0.75, 0.45, eo));
    o = vec4(enc(col, 1.0).rgb, sat(T * 1.4 - 0.1) * 0.85);
  } else if (vKind < 4.5) {
    // flame. Two kinds: the tongue, wide at the base, tapered and twisted by a rising noise; the body of the blaze, squat, holed, boiling.
    // White and yellow at the core, orange, dark red at the edge: never a flat fill.
    float seed = vEx.x, age = vEx.y, body2 = step(0.5, vEx.z);
    float x = vQ.x, y = vQ.y * 0.5 + 0.5;
    float t = uTime * 3.0 + seed * 31.0;
    // (the noise is at world scale, not flame scale: a big flame seen up close has as much detail as a small one)
    float xm = x * vCtr.w;
    float n1 = vnoise(vec2(xm * 4.2 + seed * 9.0, vPos.y * 2.3 - t));
    float n2 = vnoise(vec2(xm * 11.0 - seed * 5.0, vPos.y * 5.6 - t * 2.3)) * 0.7 + vnoise(vec2(xm * 27.0 + seed * 3.0, vPos.y * 13.0 - t * 4.0)) * 0.3;
    float cx = x + (n1 - 0.5) * mix(1.25, 0.7, body2) * y;
    float widthOf = mix(mix(0.92, 0.10, pow(y, 0.75)), mix(1.0, 0.42, y), body2);
    float T = (1.0 - abs(cx) / widthOf) * mix(0.95, 0.70, body2) + (n1 * 0.55 + n2 * 0.45 - 0.5) * mix(1.45, 2.1, body2) - y * mix(0.62, 0.40, body2);
    T *= vEx.w * smoothstep(0.0, 0.05, y) * (1.0 - body2 * smoothstep(0.70, 1.0, y)) * smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(0.50, 1.0, age)) * fadeAmt(0.16) * smoothstep(0.7, 2.2, dist);
    if (T < 0.08) discard;
    // (a flame partly hides those behind it: stacked, they don't turn into a flat yellow fill)
    o = vec4(enc(feu(min(T, 1.08)), 1.0).rgb, sat(T * 1.3 - 0.12) * 0.82);      // (more opaque: in the setting sun, flames at 0.62 looked washed out)
  } else if (vKind < 5.5) {
    // drop: a dark, glistening tear
    float r2 = dot(vQ, vQ);
    if (r2 > 1.0 || dist < 0.8) discard;
    float hl = 1.0 - smoothstep(0.0, 0.45, length(vQ - vec2(-0.30, 0.25)));
    o = enc(applyHaze(vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * 0.35) + skyBase(vec3(I.x, 0.5, I.z)) * 0.10 + SUN_E * hl * 1.6, I, dist), 1.0);
  } else if (vKind < 6.5) {
    // impact flash: a white core, a halo, a few spikes
    float r = length(vQ);
    if (r > 1.0) discard;
    float ang = atan(vQ.y, vQ.x), k = 1.0 - r;
    float ray = pow(abs(cos(ang * 2.5 + vEx.x * 6.283)), 26.0) + 0.6 * pow(abs(cos(ang * 3.5 - vEx.x * 21.0)), 40.0);
    float a = exp(-r * r * 26.0) * 1.6 + k * k * 0.10 + ray * k * k * exp(-r * 2.2) * 0.55;
    o = enc(vCol.rgb * a * vCol.a * fadeAmt(0.35), 0.0);
  } else if (vKind < 7.5) {
    // shockwave: a ring of raised dust running along the ground
    float r = length(vQ);
    if (r > 1.0) discard;
    float n = vnoise(vPos.xz * 0.9 + vEx.x * 20.0) * 0.6 + vnoise(vPos.xz * 2.7 - vEx.x * 9.0) * 0.4;
    float a = smoothstep(0.74, 0.93, r + (n - 0.5) * 0.16) * (1.0 - smoothstep(0.93, 1.0, r)) * vCol.a * (0.35 + 0.65 * n);
    if (a < 0.01) discard;
    vec3 c = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * 0.75);
    o = vec4(enc(applyHaze(c, I, dist), 1.0).rgb * a, a);
  } else {
    // glows of fires and flashes on what surrounds them, all in one pass: the scene point is found from its depth,
    // its face from its neighbours in the image
    vec2 uv = gl_FragCoord.xy * uSoft.xy;
    float zs = zLin(texture(uDepth, uv).r);
    vec2 nd = uv * 2.0 - 1.0;
    vec3 ray = uCamF + uCamR * (nd.x * uTanFov.x) + uCamU * (nd.y * uTanFov.y);
    vec3 W = uCam + ray * zs;
    vec3 nrm = normalize(cross(dFdx(W), dFdy(W)));
    float lz = fwidth(zs);
    if (dot(nrm, ray) > 0.0) nrm = -nrm;
    if (uSoft.z < 0.5 || zs > 600.0) discard;
    bool edgeLine = lz > 0.05 * zs;                                  // on an edge, the neighbours aren't on the same face: average lighting
    if (vKind > 8.5) {
      // WET the fires, flashes and light bars mirrored in the wet ground: a streak, narrow across, long towards the camera
      // (added, not multiplied: dark wet asphalt shows a bright reflection). The flames have no depth: the SSR can't find them.
      if (uLdr > 0.5 || uWeather.z < 0.05 || nrm.y < 0.85 || W.y > 0.4) discard;
      vec3 Rv = reflect(normalize(ray), vec3(0.0, 1.0, 0.0));
      vec3 sp = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        if (uLumC[i].w < 0.5) continue;
        vec3 Ld = uLum[i].xyz - W;
        float dl = length(Ld);
        vec3 dv = Rv - Ld / dl;
        float across = dot(dv, uCamR), along = length(dv - uCamR * across);
        sp += uLumC[i].rgb * exp(-across * across / 0.0012 - along * along / 0.06) / (1.0 + dl * 0.08);
      }
      sp *= uWeather.z * 0.35;
      if (sp.r + sp.g + sp.b < 0.004) discard;
      o = vec4(sp, 0.0);
      return;
    }
    vec3 g = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      if (uLumC[i].w < 0.5) continue;
      vec3 Lv = uLum[i].xyz - W;
      float d2 = dot(Lv, Lv), R2 = uLum[i].w * uLum[i].w;
      if (d2 > R2) continue;
      float att = 1.0 - d2 / R2;
      att = att * att / (1.0 + d2 * 0.30);
      g += uLumC[i].rgb * (att * (edgeLine ? 0.40 : 0.16 + 0.84 * max(dot(nrm, Lv * inversesqrt(d2 + 1e-4)), 0.0)));
    }
    if (g.r + g.g + g.b < 0.004) discard;
    // the glow multiplies what is already in the image ("destination colour" blending): black metal stays black, light metal blazes
    o = vec4(uLdr > 0.5 ? sqrt(1.0 + g) - 1.0 : g, 0.0);
  }
  // <<< EFFECTS
}
`;

// Loose parts: real boxes, oriented by a quaternion, lit face by face.
export const DEB_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 iPosH;     // centre, half side x
layout(location=3) in vec4 iQuat;     // x, y, z, w
layout(location=4) in vec4 iCol;      // colour, material (0 matte, 0.5 painted metal, 1 chrome, 2 wheel)
layout(location=5) in vec4 iH;        // half sides y, z; kind of part
// >>> EFFECTS iH.w: fine kind of a shard (1 bumper piece, 2 hubcap, 3 light lens); iCol.a: material 3 = a light's tinted plastic,
// 4 = charred part (iCol.r: ember still glowing, from 0 to 1)
flat out float vSub;
// <<< EFFECTS
uniform mat4 uViewProj;
out vec3 vN;
out vec3 vP;
out vec4 vC;
out vec3 vL;
out vec4 vNl;
vec3 rot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// >>> SHAPES the box becomes a real part. p: point of the cube [-1, 1]³; h: half sides; k: kind (0 shard, 2 hood, 3 trunk, 4 door,
// 5 bumper, 6 mirror); sub: fine kind (bumper: 0 front, 1 rear); m: material; g: seed. Returns the folded point, in metres.
float hs(float n){ return fract(sin(n * 127.1) * 43758.5453); }
vec3 bendIt(vec3 p, vec3 h, float k, float sub, float m, float g){
  vec3 q = p * h;
  float H = max(h.x, h.z);
  if (k < 0.5) {
    if (sub > 0.5 && sub < 1.5) {
      // bumper section: an arc, broken clean
      q.z += (p.x * p.x - 0.5) * h.x * 0.45 * (hs(g) > 0.5 ? 1.0 : -1.0);
      q.y += p.x * h.x * 0.15 * (hs(g + 1.0) - 0.5);
    } else if (m > 0.75 && m < 1.5) {
      // chrome trim strip: bent and twisted
      q.y += p.x * p.x * h.x * 0.30 * (hs(g) - 0.5) * 2.0;
      float tw = p.x * (hs(g + 3.0) - 0.5) * 1.6, c = cos(tw), s = sin(tw);
      q.yz = vec2(c * q.y - s * q.z, s * q.y + c * q.z);
    } else {
      // shard: torn outline (each direction goes in more or less: an irregular polygon), buckled metal
      float a = atan(p.z, p.x);
      float r = 0.60 + 0.22 * sin(a * 2.0 + g * 41.0) + 0.14 * sin(a * 3.0 + g * 93.0) + 0.06 * sin(a * 7.0 + g * 17.0);
      float edgeMask = max(abs(p.x), abs(p.z));
      q.xz *= mix(1.0, r, smoothstep(0.2, 1.0, edgeMask));
      if (m > 0.25) q.y += (sin(g * 13.0) * p.x * p.x - cos(g * 17.0) * p.z * p.z) * H * 0.35;      // painted metal: it twists
      else q *= 0.85 + 0.3 * hs(dot(floor(p * 1.99), vec3(3.1, 7.7, 1.3)) + g * 9.0);               // plastic: a broken, faceted block
    }
  } else if (k < 3.5) {
    // hood, trunk: domed, rounded corners, folded across and crumpled
    vec2 c = abs(p.xz), ex = max(c - 0.82, 0.0) / 0.18;
    q.xz *= 1.0 - 0.035 * dot(ex, ex) * step(0.82, min(c.x, c.y));
    q.y += (1.0 - p.x * p.x) * 0.045 + (1.0 - p.z * p.z) * 0.025;
    float ang = g * 6.2831, f = dot(p.xz, vec2(cos(ang), sin(ang))) - (hs(g) - 0.3) * 0.8;
    q.y += max(f, 0.0) * h.x * 0.30 * (hs(g + 2.0) > 0.35 ? 1.0 : -0.6);
    q.y += sin(p.x * 6.0 + g * 30.0) * sin(p.z * 4.5 + g * 11.0) * 0.035 * smoothstep(-0.2, 0.6, f);
    vec2 c1 = vec2(hs(g + 7.0), hs(g + 8.0)) * 1.6 - 0.8, c2 = vec2(hs(g + 9.0), hs(g + 10.0)) * 1.6 - 0.8;      // two dents, where it hit
    q.y -= exp(-dot(p.xz - c1, p.xz - c1) * 6.0) * 0.06 + exp(-dot(p.xz - c2, p.xz - c2) * 9.0) * 0.04;
  } else if (k < 4.5) {
    // door: curved, a dent where it was hit
    q.x += (1.0 - p.z * p.z) * 0.03 - p.y * p.y * 0.02;
    vec2 cc = vec2(hs(g) - 0.5, hs(g + 1.0) * 0.8 - 0.6) * 1.2;
    q.x -= exp(-dot(p.zy - cc, p.zy - cc) * 3.0) * 0.07;
    q.z += p.y * p.y * 0.03 * (hs(g + 4.0) - 0.5);
  } else if (k < 5.5) {
    // bumper: its ends curl towards the car, folded in a V where it took the hit
    float e = max(abs(p.x) - 0.62, 0.0) / 0.38, travelDir = sub > 0.5 ? 1.0 : -1.0;
    q.z += travelDir * e * e * 0.20;
    q.x *= 1.0 - e * e * 0.06;
    float cx = (hs(g) - 0.5) * 1.2;
    q.z += travelDir * exp(-pow((p.x - cx) * 3.2, 2.0)) * 0.12 * hs(g + 5.0);
    q.y += exp(-pow((p.x - cx) * 3.2, 2.0)) * 0.03 * (hs(g + 6.0) - 0.5);
  }
  return q;
}
// <<< SHAPES
void main(){
  vec3 h = vec3(iPosH.w, iH.x, iH.y);
  vL = aPos * h;
  // >>> SHAPES: the folded point, and its normal by finite differences along the face
  float k = iH.z, sub = floor(iH.w + 0.001), g = fract(iH.w) + 0.013, m = iCol.a;
  vec3 qL = vL, nL = aNrm;
  if (k < 0.5 || (k > 1.5 && k < 5.5)) {
    vec3 u = abs(aNrm.x) > 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), v = cross(aNrm, u);
    qL = bendIt(aPos, h, k, sub, m, g);
    vec3 a = bendIt(aPos + u * 0.04, h, k, sub, m, g) - qL, b = bendIt(aPos + v * 0.04, h, k, sub, m, g) - qL;
    vec3 nn = cross(a, b);
    nL = length(nn) > 1e-9 ? normalize(nn) * sign(dot(nn, aNrm * h.yzx * h.zxy) + 1e-9) : aNrm;
  }
  vec3 wp = iPosH.xyz + rot(iQuat, qL);
  vN = rot(iQuat, nL);
  // <<< SHAPES
  vNl = vec4(aNrm, iH.z);
  // >>> EFFECTS
  vSub = iH.w;
  // <<< EFFECTS
  vP = wp;
  vC = iCol;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const DEB_FS = HEAD + COMMON + `
in vec3 vN;
in vec3 vP;
in vec4 vC;
in vec3 vL;
in vec4 vNl;
// >>> EFFECTS
flat in float vSub;
// <<< EFFECTS
float lineAA2(float x, float w){ float f = fwidth(x) + 1e-4; return 1.0 - smoothstep(w - f, w + f, abs(x)); }
out vec4 o;
void main(){
  float sub = floor(vSub + 0.001);      // SHAPES: the decimal part is the shape seed
  vec3 n = normalize(vN);
  vec3 toF = vP - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 R = reflect(I, n);
  vec3 env = R.y > 0.0 ? skyBase(R) : vec3(0.10, 0.085, 0.07);
  float fr = pow(1.0 - max(dot(-I, n), 0.0), 5.0);
  float spec = pow(max(dot(R, uSunDir), 0.0), 60.0);
  vec3 alb = vC.rgb;
  float mat = vC.a;
  if (mat > 1.5) {
    // wheel: black tyre with grooves on the tread, light five-spoke rim on the sides
    float r = length(vL.yz), th = atan(vL.z, vL.y);
    // >>> EFFECTS hubcap: a chrome disc with five slots, no tyre
    if (sub > 1.5 && sub < 2.5) {
      float slotMask = smoothstep(0.35, 0.60, abs(sin(th * 2.5))) * smoothstep(0.050, 0.064, r) * (1.0 - smoothstep(0.132, 0.146, r));
      alb = mix(vec3(0.62, 0.63, 0.65), vec3(0.03), slotMask * 0.9 * step(0.5, abs(vNl.x)));
      alb *= 1.0 - 0.5 * smoothstep(0.158, 0.164, r) * (1.0 - smoothstep(0.168, 0.174, r));
      mat = 0.9;
    } else
    // <<< EFFECTS
    if (abs(vNl.x) > 0.5) {
      float rimMask = 1.0 - smoothstep(0.200, 0.208, r);
      float spokeMask = smoothstep(0.30, 0.55, abs(sin(th * 2.5))) * smoothstep(0.050, 0.065, r);
      alb = mix(vec3(0.022, 0.022, 0.024), mix(vec3(0.62, 0.63, 0.65), vec3(0.03), spokeMask * (1.0 - smoothstep(0.15, 0.19, r)) * 0.85), rimMask);
      mat = rimMask > 0.5 ? 0.9 : 0.0;
    } else { alb = vec3(0.020, 0.020, 0.022) * (0.75 + 0.25 * step(0.5, fract(vL.x * 38.0 + sin(th * 12.0) * 0.25))); mat = 0.0; }
  } else if (vNl.w > 3.5 && vNl.w < 4.5) {
    // door: the window has shattered; some teeth remain along the frame. The frame and the inside stay.
    vec2 w = vec2(vL.z, vL.y);
    float dCadre = min(min(w.y - 0.10, 0.39 - w.y), min(w.x + 0.48, 0.44 - w.x));
    if (dCadre > 0.0) {
      float dent = 0.012 + 0.05 * vnoise(vec2(atan(w.y - 0.25, w.x) * 5.0, fract(vSub) * 50.0));
      if (dCadre > dent) discard;
      alb = vec3(0.02, 0.03, 0.035); mat = 0.6;
    } else if (abs(vNl.x) > 0.5 && abs(vL.y) < 0.36) {
      alb *= 1.0 - 0.5 * lineAA2(vL.y + 0.02, 0.006);      // the belt line
    }
  }
  // SHAPES: the edges of torn-off metal show bare metal; underside of a hood or trunk: grey primer and ribs
  if (mat > 0.25 && mat < 0.75) {
    bool cutEdge = (vNl.w > 1.5 && vNl.w < 3.5 && abs(vNl.y) < 0.5) || (vNl.w > 3.5 && vNl.w < 4.5 && abs(vNl.x) < 0.5) || (vNl.w < 0.5 && abs(vNl.y) < 0.5);
    if (cutEdge) { alb = vec3(0.34, 0.34, 0.35); mat = 0.9; }
    else if (vNl.w > 1.5 && vNl.w < 3.5 && vNl.y < -0.5) {
      // underside: grey primer, a frame and cross bracing
      vec2 hq = vNl.w < 2.5 ? vec2(0.74, 0.62) : vec2(0.70, 0.30), u = vL.xz / hq;
      float rib = max(max(lineAA2(abs(u.x) - 0.86, 0.05), lineAA2(abs(u.y) - 0.80, 0.06)), max(lineAA2(u.x - u.y, 0.05), lineAA2(u.x + u.y, 0.05)) * step(max(abs(u.x), abs(u.y)), 0.86));
      alb = vec3(0.10, 0.10, 0.095) * (0.85 + 0.6 * rib); mat = 0.0;
    }
    else if (vNl.w < 0.5 && vNl.y < -0.5) { alb = vec3(0.12, 0.115, 0.11); mat = 0.0; }
  }
  vec3 dif = alb * (ambient(n) + SUN_E * ndl);
  vec3 col;
  if (mat > 0.75) col = env * alb * 1.5 + SUN_E * spec * 6.0;                      // chrome
  else if (mat > 0.25) col = dif + env * (0.05 + 0.5 * fr) + SUN_E * spec * 1.2;   // painted, lacquered metal
  else col = dif * (0.8 + 0.2 * vnoise(vL.xz * 40.0));                              // matte plastic, rubber
  // >>> EFFECTS
  if (vC.a > 3.5) {
    // charred part: black with soot, with embers glowing while it burns
    float g = vnoise(vL.xz * 70.0 + vL.y * 43.0 + uTime * 0.6), br = smoothstep(0.58, 0.85, g) * vC.r;
    col = vec3(0.016, 0.014, 0.013) * (ambient(n) + SUN_E * ndl) * (0.6 + 0.8 * g) + vec3(3.2, 0.62, 0.05) * br * br;
  } else if (vC.a > 2.5) {
    // light lens: tinted, shiny plastic, which lights up when the sun shines through it
    float tr = pow(max(dot(I, uSunDir), 0.0), 2.0);
    col = vC.rgb * (ambient(n) * 1.5 + SUN_E * (0.25 + 0.7 * ndl + 0.9 * tr)) + env * (0.04 + 0.4 * fr) + SUN_E * spec * 3.0;
  }
  // <<< EFFECTS
  o = enc(applyHaze(col, I, dist), 1.0);
}
`;

// On the asphalt: tyre marks (0), fluid trickle (1), puddle (2).
// >>> EFFECTS added to them: an explosion's burn mark (3), splash (4). Fluids glisten: they reflect the sky and the setting sun.
// <<< EFFECTS
export const SKID_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iSeg;
layout(location=2) in vec4 iPar;
uniform mat4 uViewProj;
out vec2 vQ;
out vec2 vA;
out vec2 vW;
// >>> EFFECTS
out float vY;
// <<< EFFECTS
void main(){
  vec2 a = iSeg.xy, b = iSeg.zw;
  vec2 d = b - a;
  float L = max(length(d), 1e-4);
  vec2 t = d / L, n = vec2(-t.y, t.x);
  float cap = iPar.w > 1.5 ? 0.0 : 0.06;
  vec2 p = mix(a, b, aQ.y * 0.5 + 0.5) + t * (aQ.y * cap) + n * (aQ.x * iPar.x * 0.5);
  vQ = aQ;
  vA = vec2(iPar.y, iPar.w);
  vW = p;
  // >>> EFFECTS
  vY = iPar.z;
  // <<< EFFECTS
  gl_Position = uViewProj * vec4(p.x, iPar.z, p.y, 1.0);
}
`;

export const SKID_FS = HEAD + COMMON + `
in vec2 vQ;
in vec2 vA;
in vec2 vW;
// >>> EFFECTS
in float vY;
// <<< EFFECTS
out vec4 o;
void main(){
  float a;
  vec3 c = vec3(0.0);
  if (vA.y < 0.5) {
    // rubber: two darker bands at the tyre's edges, irregular grain
    float g = 0.75 + 0.25 * vnoise(vW * 22.0);
    a = (1.0 - smoothstep(0.55, 1.0, abs(vQ.x))) * (0.72 + 0.28 * smoothstep(0.25, 0.7, abs(vQ.x))) * g * vA.x;
  } else if (vA.y < 1.5) {
    // an irregular trickle, which breaks off and widens in places
    a = (1.0 - smoothstep(0.30, 1.0, abs(vQ.x) + (vnoise(vW * 7.0) - 0.5) * 0.9)) * vA.x * smoothstep(0.30, 0.55, vnoise(vW * 1.9 + 3.7));
    c = vec3(0.012, 0.016, 0.014);
  // >>> EFFECTS
  } else if (vA.y > 3.5) {
    // splash: a jagged stain, with its droplets around
    float an = atan(vQ.y, vQ.x), r = length(vQ);
    float edgeMask = 0.42 + 0.30 * vnoise(vec2(an * 2.2, vW.x * 3.0 + vW.y * 5.0)) + 0.18 * vnoise(vW * 23.0);
    float taste = smoothstep(0.80, 0.90, vnoise(vW * 31.0)) * (1.0 - smoothstep(0.75, 1.0, r));
    a = max(1.0 - smoothstep(edgeMask - 0.10, edgeMask, r), taste) * vA.x;
    c = vec3(0.012, 0.016, 0.014);
  } else if (vA.y > 2.5) {
    // burn mark: soot in a star, denser at the centre, streaked outwards
    float an = atan(vQ.y, vQ.x), r = length(vQ);
    float stries = vnoise(vec2(an * 5.0, r * 1.5 + vW.x * 0.2)) * 0.6 + vnoise(vW * 2.3) * 0.4;
    a = (1.0 - smoothstep(0.12, 0.98, r + (stries - 0.5) * 0.75)) * vA.x * (0.75 + 0.25 * vnoise(vW * 14.0));
    c = vec3(0.004, 0.004, 0.004);
  // <<< EFFECTS
  } else {
    float r = length(vQ) + (vnoise(vW * 5.0) - 0.5) * 0.35;
    a = (1.0 - smoothstep(0.55, 0.95, r)) * vA.x;
    c = vec3(0.012, 0.016, 0.014);
  }
  if (a < 0.01) discard;
  // >>> EFFECTS a fluid reflects the sky, more and more at grazing angles, and the sun when seen against the light
  if (vA.y > 0.5 && (vA.y < 2.5 || vA.y > 3.5)) {
    vec3 I = normalize(vec3(vW.x, vY, vW.y) - uCam);
    vec3 R = vec3(I.x, abs(I.y) + 0.02, I.z);
    float fr = 0.10 + 0.90 * pow(1.0 - abs(I.y), 3.0);                // (wet ground glistens well before grazing incidence)
    float onde = 0.75 + 0.5 * vnoise(vW * 9.0);
    c += min(skyBase(normalize(R)), vec3(3.5)) * fr * onde * 0.6;
    a = min(1.0, a * (1.5 + 2.2 * fr));
  }
  // <<< EFFECTS
  o = vec4(enc(c, 1.0).rgb, a);
}
`;
