// Smash everything: 3D object pieces, particles (sand, water, dust, shards, leaves, sparks), ruts in the sand.
// Everything is computed, no images.
import { HEAD, COMMON } from './sh_common.js';

// Pieces: boxes oriented by a quaternion in the road's frame (x along the road, y up, z towards the sea),
// with the material of the scenery box they come from (same style number as sh_objects.js).
export const MORCEAU_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 iPosTh;    // centre, road heading
layout(location=3) in vec4 iQuat;     // x, y, z, w
layout(location=4) in vec4 iHalf;     // half sides, style
layout(location=5) in vec4 iCol;      // colour, seed
layout(location=6) in vec4 iRoad2;    // distance and offset of the centre, scale (fade-out), 0
uniform mat4 uViewProj;
out vec3 vN;
out vec3 vP;
out vec3 vL;
out vec2 vSD;
flat out vec4 vC;
flat out vec4 vH;
flat out float vTh;
// >>> TREES
flat out vec4 vQuat;                  // to trace the coconuts' ball in the piece's frame
// <<< TREES
vec3 rot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main(){
  float th = iPosTh.w;
  vec3 fw = vec3(sin(th), 0.0, cos(th)), rt = vec3(cos(th), 0.0, -sin(th));
  vec3 l = aPos * iHalf.xyz * iRoad2.z;
  if (iHalf.w > 8.5 && iHalf.w < 9.5) l.xz *= 0.5 - aPos.y * 0.5;      // parasol canvas, straw roof: a point
  vL = l;
  vec3 r = rot(iQuat, l), n = rot(iQuat, aNrm);
  vec3 wp = iPosTh.xyz + fw * r.x + vec3(0.0, r.y, 0.0) + rt * r.z;
  vN = fw * n.x + vec3(0.0, n.y, 0.0) + rt * n.z;
  vP = wp;
  vSD = iRoad2.xy + r.xz;
  vC = iCol;
  vH = iHalf;
  vTh = th;
  /* >>> TREES */ vQuat = iQuat; /* <<< TREES */
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const MORCEAU_FS = HEAD + COMMON + `
in vec3 vN;
in vec3 vP;
in vec3 vL;
in vec2 vSD;
flat in vec4 vC;
flat in vec4 vH;
flat in float vTh;
// >>> TREES
flat in vec4 vQuat;
vec3 rotq(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// <<< TREES
out vec4 o;
void main(){
  vec3 n = normalize(vN);
  vec3 toF = vP - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  if (dot(n, I) > 0.0) n = -n;
  // a piece grazing the camera fades out instead of blocking the view
  if (dist < 3.2 && hash21(gl_FragCoord.xy) > (dist - 1.7) / 1.5) discard;
  int style = int(vH.w + 0.5);
  vec3 base = vC.rgb, alb = base;
  float seed = vC.a, spec = 0.0;
  // the largest face serves as the frame for the patterns
  vec2 uv = vH.x >= vH.z ? (vH.y >= vH.z ? vL.xy : vL.xz) : (vH.y >= vH.x ? vL.zy : vL.xz);
  if (style == 7) {
    float n1 = vnoise(uv * 7.0 + seed * 31.0), n2 = vnoise(uv * 23.0 + seed * 11.0);
    alb = vec3(0.040, 0.078, 0.024) * (0.45 + 1.1 * n1) * (0.7 + 0.6 * n2);
  } else if (style == 8) {
    float st = abs(fract(vL.x / 0.62 + seed) - 0.5) * 2.0;
    alb = mix(base, vec3(0.80, 0.78, 0.74), smoothstep(0.42, 0.58, st));
  } else if (style == 9) {
    alb = mix(base, vec3(0.80, 0.78, 0.74), step(0.0, vL.x * vL.z) * 0.9);
    // >>> TREES parasol canvas: open underneath, scalloped hem, ribs, folds, tears, and the sun shining through
    if (vL.y <= -vH.y * 0.999) discard;
    float hy = (vL.y + vH.y) / max(2.0 * vH.y, 0.01);                      // 0 at the hem, 1 at the point
    float lap = abs(vL.x) > abs(vL.z) ? vL.z / max(abs(vL.x), 0.01) : vL.x / max(abs(vL.z), 0.01);      // −1 to 1 along a panel
    if (hy < 0.085 * (0.45 + 0.55 * abs(sin(lap * 4.7)))) discard;
    float holed = vnoise(vec2(lap * 2.3 + seed * 37.0, hy * 3.1 + seed * 11.0) + floor(seed * 9.0) * 7.0);
    if (holed > 0.80 && hy < 0.8) discard;                                 // tears
    float whale = 1.0 - smoothstep(0.0, 0.05, abs(abs(lap) - 0.5)) * smoothstep(0.0, 0.05, 1.0 - abs(lap));
    alb *= (0.90 + 0.14 * vnoise(vec2(lap * 5.0, hy * 16.0) + seed * 5.0)) * (1.0 - 0.30 * whale) * (1.0 - 0.25 * smoothstep(0.74, 0.80, holed));
    spec = -1.0;                                                           // mark: canvas lit through from behind, further down
    // <<< TREES
  } else if (style == 10) {
    float per = max(0.13, fwidth(uv.x) * 5.0);
    float bar = 1.0 - smoothstep(0.10, 0.15, abs(fract(uv.x / per) - 0.5));
    float edgeMask = step(max(vH.y, min(vH.x, vH.z)) - 0.07, abs(uv.y));
    if (max(bar, edgeMask) < 0.5) discard;
  } else if (style == 5) {
    alb = vec3(0.10, 0.10, 0.11) + base * 0.12;        // a broken lamp no longer glows
    spec = 0.6;
  } else if (style == 12) {
    alb = base * (0.75 + 0.35 * vnoise(uv * vec2(3.0, 26.0) + seed * 9.0));          // palm wood, plank: grain
    // >>> TREES planks and bark with shattered ends: uneven splinters, the light bare wood where it broke
    {
      float hl = max(vH.x, max(vH.y, vH.z)), hm = min(vH.x, min(vH.y, vH.z)), tl;
      vec2 tc;
      if (vH.x >= vH.y && vH.x >= vH.z) { tl = vL.x; tc = vL.yz; } else if (vH.y >= vH.z) { tl = vL.y; tc = vL.xz; } else { tl = vL.z; tc = vL.xy; }
      float e = hl - abs(tl);
      float amp = min(0.30 * hl, hm < 0.07 ? 0.20 : 0.07);
      float kx = tc.x * 37.0 + tc.y * 61.0 + seed * 13.0 + step(0.0, tl) * 5.3;
      float dn = amp * (0.25 + 0.75 * hash11(floor(kx) + seed * 7.0)) * (1.0 - abs(2.0 * fract(kx) - 1.0));
      if (hm < 0.07 && e < dn) discard;                       // a thin plank gets cut out; a thick piece keeps its end, laid bare
      alb = mix(alb, vec3(0.62, 0.49, 0.30) * (0.8 + 0.4 * vnoise(tc * 90.0 + seed * 3.0)), (1.0 - smoothstep(0.0, 0.035, e - dn)) * 0.85);
    }
    // <<< TREES
  } else if (style == 13) {
    alb = base; spec = 1.0;                                                           // painted, lacquered metal
  // >>> TREES coconuts: a ball traced inside the box, fibrous, with its three eyes
  } else if (style == 15) {
    vec3 fw = vec3(sin(vTh), 0.0, cos(vTh)), rt = vec3(cos(vTh), 0.0, -sin(vTh));
    vec4 qc = vec4(-vQuat.xyz, vQuat.w);
    vec3 dl = rotq(qc, vec3(dot(I, fw), I.y, dot(I, rt)));
    float rr = vH.x, bq = dot(vL, dl), hq = bq * bq - dot(vL, vL) + rr * rr;
    if (hq < 0.0) discard;
    vec3 nl = (vL + dl * (-bq - sqrt(hq))) / rr;
    vec3 nr = rotq(vQuat, nl);
    n = normalize(fw * nr.x + vec3(0.0, nr.y, 0.0) + rt * nr.z);
    float fib = vnoise(vec2(atan(nl.z, nl.x) * 5.0, nl.y * 2.0) + seed * 31.0);
    float yeux = smoothstep(0.90, 0.96, nl.y) * smoothstep(0.35, 0.15, min(length(nl.xz - vec2(0.20, 0.0)), min(length(nl.xz - vec2(-0.10, 0.17)), length(nl.xz - vec2(-0.10, -0.17)))) * 2.5);
    alb = base * (0.70 + 0.55 * fib) * (1.0 - 0.6 * yeux);
    spec = 0.12;
  // <<< TREES
  } else {
    alb = base * (0.86 + 0.24 * vnoise(uv * 2.5 + seed * 17.0));
  }
  float ndl = max(dot(n, uSunDir), 0.0);
  float vis = 1.0;
  if (ndl > 0.0 && vSD.y < 17.0) vis = 1.0 - palmShadow(vSD, max(vP.y, 0.0), sunLocal(vTh), sunTanEl());
  vec3 col = alb * (SUN_E * ndl * vis + ambient(n) * mix(0.72, 1.0, smoothstep(0.0, 0.6, vP.y + 1.3)));
  /* >>> TREES the canvas lets the sun through */ if (spec < 0.0) col += alb * SUN_E * max(dot(-n, uSunDir), 0.0) * 0.55 * vis; /* <<< TREES */
  if (spec > 0.0) {
    vec3 R = reflect(I, n);
    float fr = pow(1.0 - max(dot(-I, n), 0.0), 5.0);
    col += (R.y > 0.0 ? skyBase(R) : vec3(0.10, 0.085, 0.07)) * (0.04 + 0.4 * fr) * spec + SUN_E * pow(max(dot(R, uSunDir), 0.0), 50.0) * 0.9 * spec * vis;
  }
  o = enc(applyHaze(col, I, dist), 1.0);
}
`;

// Instanced particles. kind: 0 puff (sand, dust, spray), 1 streak stretched by speed (grains, drops),
// 2 spark (additive streak), 3 spinning opaque shard (glass, leaf, chip, pebble).
export const GRAIN_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iPosSize2;
layout(location=2) in vec4 iCol;
layout(location=3) in vec4 iVar;      // streaks: speed; puffs and shards: rotation, ground, seed
layout(location=4) in vec4 iKind;     // kind, brightness, 0, 0
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uCamR;
uniform vec3 uCamU;
out vec2 vQ;
out vec4 vCol;
out vec3 vPos;
flat out vec4 vVar;
flat out vec3 vKind;                  // TREES: kind, brightness, glint of sun on the glass
void main(){
  vec3 c = iPosSize2.xyz;
  float s = iPosSize2.w, kind = iKind.x;
  vec3 wp;
  float ecl = 0.0;                    // TREES
  if (kind > 0.5 && kind < 2.5) {
    vec3 ax = iVar.xyz;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(dir, c - uCam);
    side /= max(length(side), 1e-5);
    wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  } else {
    float a = iVar.x, ca = cos(a), sa = sin(a);
    // >>> TREES glass: when the shard reflects the sun towards the eye, it lights up as a star (the quad grows to carry its rays)
    if (kind > 2.5 && iKind.y > 0.5) {
      vec3 vd = normalize(c - uCam);
      ecl = smoothstep(0.84, 0.97, fract(iVar.z * 17.0 + dot(vd.xz, vec2(3.1, 2.3)) * 1.7 + a * 0.6));
      s *= 1.0 + 3.0 * ecl;
    }
    // <<< TREES
    vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
    wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
  }
  vQ = aQ;
  vCol = iCol;
  vPos = wp;
  vVar = iVar;
  vKind = vec3(iKind.xy, ecl);        // TREES
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const GRAIN_FS = HEAD + COMMON + `
in vec2 vQ;
in vec4 vCol;
in vec3 vPos;
flat in vec4 vVar;
flat in vec3 vKind;                   // TREES: kind, brightness, glint of sun on the glass
out vec4 o;
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  float kind = vKind.x;
  float back = pow(max(dot(I, uSunDir), 0.0), 3.0);
  if (kind < 0.5) {
    // puff: an irregular cloud, faded near the ground and right next to the camera
    float r = length(vQ);
    float n = vnoise(vQ * 2.3 + vVar.z * 31.0 + vec2(uTime * 0.2, 0.0));
    float g = vnoise(vQ * 9.0 + vVar.z * 17.0);
    float a = (1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.6)) * vCol.a * smoothstep(0.9, 3.2, dist) * smoothstep(-0.05, 0.30, vPos.y - vVar.y);
    a *= 0.75 + 0.5 * g;
    // >>> TREES more substantial sprays: a fine grain in the cloud, the top caught by the sun, the bottom in its shadow
    a *= 0.72 + 0.56 * vnoise(vQ * 31.0 + vVar.z * 53.0);
    if (a < 0.012) discard;
    vec3 lit = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) * 0.9 + SUN_E * (0.30 + back * (0.85 + 0.25 * vKind.y))) * (0.80 + 0.34 * smoothstep(-0.7, 0.8, vQ.y + (n - 0.5) * 0.8));
    // <<< TREES
    o = vec4(enc(applyHaze(lit, I, dist), 1.0).rgb, a);
  } else if (kind < 1.5) {
    float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y) * vCol.a;
    if (a < 0.02) discard;
    vec3 lit = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * (0.35 + (0.8 + 0.7 * vKind.y) * back));
    o = vec4(enc(applyHaze(lit, I, dist), 1.0).rgb, min(1.0, a * 1.6));
  } else if (kind < 2.5) {
    float a = (1.0 - abs(vQ.x)) * (1.0 - vQ.y * vQ.y);
    o = enc(vCol.rgb * a * a * vCol.a, 0.0);
  } else {
    // >>> TREES sparkling glass: a tinted shard with a light edge, and a brief star when it reflects the sun towards the eye
    float kq = 1.0 + 3.0 * vKind.z;
    vec2 qe = vQ * kq;
    // shapes: angular shard (pebbles), triangular shard (glass), thin splinter (0.25), leaflet (0.4)
    float body2 = vKind.y > 0.5 ? step(abs(qe.x) * (1.3 + vVar.z) + qe.y * (0.25 + 0.6 * fract(vVar.z * 7.0)), 0.55) * step(-0.9, qe.y)
      : vKind.y < 0.1 ? step(abs(qe.x) * (1.0 + 0.7 * fract(vVar.z * 5.0)) + abs(qe.y) * (1.0 + 0.7 * fract(vVar.z * 3.0)) + qe.x * qe.y * 0.9, 1.0) : vKind.y < 0.3 ? step(abs(qe.x) * 4.5 + abs(qe.y), 1.0) : step(abs(qe.x) * 2.4 + qe.y * qe.y, 1.0);
    float armPair = vKind.z * step(abs(vQ.x * vQ.y) * kq, 0.010) * (1.0 - max(abs(vQ.x), abs(vQ.y)));
    if ((body2 < 0.5 && armPair < 0.04) || dist < 0.8) discard;
    vec3 c;
    if (vKind.y > 0.5) {
      vec3 verre = mix(vec3(0.08, 0.13, 0.13), vec3(0.30, 0.42, 0.41), smoothstep(-0.9, 0.9, qe.y + qe.x * 0.6)) + vec3(0.25, 0.30, 0.29) * step(0.42, abs(qe.x) * (1.3 + vVar.z) + qe.y * (0.25 + 0.6 * fract(vVar.z * 7.0)));
      c = verre * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * 0.35) + vec3(5.5, 5.6, 5.2) * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2) * max(body2 * vKind.z, armPair * 1.6);
    // <<< TREES
    } else {
      float f = 0.55 + 0.45 * abs(sin(vVar.x * 1.3 + vVar.z * 9.0));         // one face to the sun, the other not
      c = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * (0.15 + 0.55 * f + 0.3 * back));
    }
    o = enc(applyHaze(c, I, dist), 1.0);
  }
}
`;

// Tyre ruts in the sand: ribbons laid on the slope.
export const ORNIERE_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iA;        // x, y, z of the start, width
layout(location=2) in vec4 iB;        // x, y, z of the end, strength
uniform mat4 uViewProj;
out vec2 vQ;
out float vA;
out vec2 vW;
void main(){
  vec3 a = iA.xyz, b = iB.xyz;
  vec2 d = b.xz - a.xz;
  float L = max(length(d), 1e-4);
  vec2 t = d / L, n = vec2(-t.y, t.x);
  vec3 p = mix(a, b, aQ.y * 0.5 + 0.5);
  p.xz += t * (aQ.y * 0.05) + n * (aQ.x * iA.w * 0.5);
  vQ = aQ;
  vA = iB.w;
  vW = p.xz;
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const ORNIERE_FS = HEAD + COMMON + `
in vec2 vQ;
in float vA;
in vec2 vW;
out vec4 o;
void main(){
  float g = 0.7 + 0.3 * vnoise((vW + uOriginXZ) * 9.0);
  // a dark hollow, two light ridges of pushed sand on the edges
  float hollow = (1.0 - smoothstep(0.35, 0.75, abs(vQ.x))) * g;
  float edgeMask = smoothstep(0.55, 0.80, abs(vQ.x)) * (1.0 - smoothstep(0.85, 1.0, abs(vQ.x)));
  float a = max(hollow * 0.62, edgeMask * 0.30) * vA;
  if (a < 0.01) discard;
  vec3 c = mix(vec3(0.050, 0.040, 0.031), vec3(0.36, 0.31, 0.26), step(hollow * 0.62, edgeMask * 0.30));
  o = vec4(enc(c, 1.0).rgb, a);
}
`;

// >>> TREES
// Ground shadows of felled palm trees: ribbons laid on the ground (the trunk, the stump) and the lobed spot of the crown.
// They multiply what is already drawn, and only where a standing palm tree isn't already casting shade.
export const OMBRE_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iA;        // start (x, y, z), half width
layout(location=2) in vec4 iB;        // end (x, y, z), half width
layout(location=3) in vec4 iC;        // strength at the start, strength at the end, shape (0 ribbon, 1 spot), seed
layout(location=4) in vec4 iD;        // distance and offset of the start, road heading, 0
layout(location=5) in vec4 iE;        // spot: portion covered by this section (from −1 to 1), 0, 0
uniform mat4 uViewProj;
out vec2 vQ;
out float vF;
out vec3 vSD;                         // distance, offset, height
flat out vec3 vM;                     // shape, seed, road heading
void main(){
  float t = aQ.y * 0.5 + 0.5;
  vec2 d = iB.xz - iA.xz;
  vec2 dir = d / max(length(d), 1e-4), nr = vec2(-dir.y, dir.x);
  vec3 p = mix(iA.xyz, iB.xyz, t);
  p.xz += nr * (aQ.x * mix(iA.w, iB.w, t));
  vec2 r = p.xz - iA.xz;
  float th = iD.z;
  vSD = vec3(iD.x + r.x * sin(th) + r.y * cos(th), iD.y + r.x * cos(th) - r.y * sin(th), p.y);
  vQ = vec2(aQ.x, mix(iE.x, iE.y, t));
  vF = mix(iC.x, iC.y, t);
  vM = vec3(iC.z, iC.w, th);
  gl_Position = uViewProj * vec4(p, 1.0);
}
`;

export const OMBRE_FS = HEAD + COMMON + `
in vec2 vQ;
in float vF;
in vec3 vSD;
flat in vec3 vM;
out vec4 o;
void main(){
  float a;
  if (vM.x > 0.5) {
    float r = length(vQ), ang = atan(vQ.y, vQ.x);
    float fr = 0.72 + 0.28 * sin(ang * 9.0 + vM.y * 40.0);
    a = (1.0 - smoothstep(0.42 * fr, 1.0 * fr, r)) * vF;
  } else a = (1.0 - smoothstep(0.30, 1.0, abs(vQ.x))) * vF;
  if (a < 0.004) discard;
  if (vSD.y < 17.2) a *= 1.0 - palmShadow(vSD.xy, max(vSD.z, 0.0), sunLocal(vM.z), sunTanEl());
  // the sun is hidden, the sky light remains
  vec3 m = mix(vec3(1.0), vec3(0.40, 0.48, 0.63), a);
  if (uLdr > 0.5) m = sqrt(m);
  o = vec4(m, 1.0);
}
`;
// <<< TREES
