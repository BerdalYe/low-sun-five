// The player's car as a real mesh (built in code in Blender, part by part). The rendering is still ours:
// one material per number, reflections taken from the environment cube, computed stripes, transparent windows.
import { HEAD, COMMON } from './sh_common.js';
// >>> DETAIL dressing tools shared with the ray-traced cars: raised underbody, broken glass
import { DETAIL_GLSL } from './sh_car.js';
// <<< DETAIL

// Material numbers, in carmesh.js order:
// 0 paint, 1 chrome, 2 glass, 3 rubber, 4 black, 5 lens_red, 6 lens_clear, 7 lens_amber, 8 reflector, 9 leather,
// 10 interior_dark, 11 wheel_metal, 12 brake, 13 under, 14 wood, 15 dial

export const CARMESH_VS = HEAD + `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aMg;      // material + 32 × group; baked ambient occlusion
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec4 uWheelSpin;      // wheel pivot, 1 if it's a wheel
uniform vec2 uSpin;      // rolling angle, steering angle
// damage, same uniforms as the ray-traced cars (set by crash.carUniforms)
uniform float uDmgOn;
uniform vec4 uDents[12];  // dents: local position, depth (MAX_DENTS in crash.js)
uniform vec4 uDentR[3];   // their spread (1 / m²), four per vector
uniform float uDentN;     // groups of four in use
uniform vec4 uOpenParts;      // unlatched doors (angle, rad) left, right; hood lifted (angle)
uniform vec4 uCrush;     // front, rear shortening; offset of the front, rear impact (-1 left … 1 right)
uniform vec4 uCrush2;    // sagging roof, buckled hood, buckled trunk
uniform vec4 uWheel;     // bent wheel: FL, FR, RL, RR
uniform vec4 uCrashC;    // rear bumper (0 in place, 0 to 1 hanging, 2 torn off), windows (1 cracked, 2 gone), broken tail lights, front bumper
uniform vec4 uCrashD;    // hazard lights, hanging side of the front bumper, side of the rear one
out float vDmg;
out float vOuvert;       // open part: -1 / 1 left / right door, 2 hood, 0 otherwise
out vec3 vDehors;        // open part: its outer face looks this way (car frame)
out vec3 vLocal;
out vec3 vNrm;
out vec3 vWorld;
out vec2 vMg;
void main(){
  vec3 p = aPos, n = aNrm;
  float grp = floor(aMg.x / 32.0 + 0.01);
  float dmg = 0.0;
  bool roue = uWheelSpin.w > 0.5, smash = uDmgOn > 0.5;
  if (roue) {
    float c = cos(uSpin.x), s = sin(uSpin.x);
    p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c);
    n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
    c = cos(uSpin.y); s = sin(uSpin.y);
    p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c);
    n.xz = vec2(n.x * c + n.z * s, -n.x * s + n.z * c);
    if (smash) {
      // bent wheel: it steers crooked and leans over; the front wheels move back with the crushed nose
      bool avant = uWheelSpin.z > 0.0;
      float cote = sign(uWheelSpin.x);
      float wb = avant ? (uWheelSpin.x < 0.0 ? uWheel.x : uWheel.y) : (uWheelSpin.x < 0.0 ? uWheel.z : uWheel.w);
      if (wb > 0.0) {
        float a1 = wb * 0.42 * cote, a2 = wb * 0.30 * cote;
        c = cos(a1); s = sin(a1);
        p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c); n.xz = vec2(n.x * c + n.z * s, -n.x * s + n.z * c);
        c = cos(a2); s = sin(a2);
        p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c); n.xy = vec2(n.x * c - n.y * s, n.x * s + n.y * c);
      }
      if (avant) p.z -= uCrush.x * clamp(1.0 + uCrush.z * cote * 0.66, 0.30, 1.0) * 0.24;
    }
    p += uWheelSpin.xyz;
  } else if (smash) {
    // crumple zones: the front and rear concertina shorter, the roof sags
    const float ZF = 1.10, LF = 1.25, ZR = -1.68, LR = 0.66;
    float cf = uCrush.x * clamp(1.0 + uCrush.z * p.x * 0.8, 0.30, 1.0), cr = uCrush.y * clamp(1.0 + uCrush.w * p.x * 0.8, 0.30, 1.0);
    float fold = sin(p.z * 19.0 + p.x * 3.0 + 2.2 * sin(p.x * 5.0 + p.y * 3.0) + 1.3 * sin(p.z * 6.3));
    if (p.z > ZF && cf > 0.0) {
      float t = (p.z - ZF) / LF;
      p.z = ZF + (p.z - ZF) * (LF - min(cf, LF * 0.62)) / LF;
      p.y += cf * 0.16 * t * (0.45 + 0.55 * fold) * smoothstep(0.60, 0.86, p.y);
      p.x += sign(p.x) * cf * 0.07 * t * (0.5 + 0.5 * sin(p.z * 17.0 + p.y * 9.0)) * smoothstep(0.55, 0.92, abs(p.x));
      n = normalize(n + vec3(0.0, 0.0, 1.0) * fold * cf * 1.4 * t);
      dmg += cf * 2.6 * smoothstep(0.0, 0.5, t);
    } else if (p.z < ZR && cr > 0.0) {
      float t = (ZR - p.z) / LR;
      p.z = ZR + (p.z - ZR) * (LR - min(cr, LR * 0.60)) / LR;
      p.y += cr * 0.14 * t * (0.45 + 0.55 * fold) * smoothstep(0.60, 0.86, p.y);
      n = normalize(n - vec3(0.0, 0.0, 1.0) * fold * cr * 1.6 * t);
      dmg += cr * 3.2 * smoothstep(0.0, 0.5, t);
    }
    if (uCrush2.x > 0.0 && p.y > 0.86) {
      float t = smoothstep(0.86, 1.25, p.y);
      p.y = 0.86 + (p.y - 0.86) * (0.46 - min(uCrush2.x, 0.30)) / 0.46;
      p.x += sign(p.x) * uCrush2.x * 0.10 * t * (0.5 + 0.5 * sin(p.z * 9.0));
      dmg += uCrush2.x * 3.0 * t;
    }
    // hood and trunk buckling
    float haut = smoothstep(0.74, 0.86, p.y) * (1.0 - smoothstep(0.55, 0.95, abs(p.x)));
    float hinge = haut * (uCrush2.y * 0.085 * exp(-pow((p.z - 1.55) / 0.26, 2.0)) + uCrush2.z * 0.065 * exp(-pow((p.z + 1.95) / 0.22, 2.0)));
    p.y += hinge; dmg += hinge * 6.0;
    // the dents: the metal moves back towards the core of the body, in irregular folds, and the normal follows
    for (int i = 0; i < 12; i++) {
      if (float(i) >= uDentN * 4.0) break;
      vec4 D = uDents[i];
      if (D.w <= 0.0) continue;
      float r1 = uDentR[i / 4][i % 4];
      vec3 q = p - D.xyz;
      float k = D.w * exp(-dot(q, q) * r1);
      if (k < 0.0004) continue;
      vec3 dir = normalize(D.y > 1.0 ? vec3(0.0, -1.0, 0.0) : vec3(-D.x, 0.10, -D.z * 0.35) + vec3(1e-4));
      vec3 g = k * (-2.0 * q * r1);
      n = normalize(n - g * dot(dir, n) / max(0.35, 1.0 + dot(dir, g)));
      p += dir * k * (0.72 + 0.28 * sin(dot(p, vec3(17.0, 23.0, 13.0)) + float(i) * 1.7) * sin(dot(p, vec3(-11.0, 7.0, 19.0)) + float(i)));
      dmg += k * 5.0;
    }
    // bumper hanging on one side before falling off
    if (grp > 0.5 && grp < 2.5) {
      float hg = grp < 1.5 ? uCrashC.w : uCrashC.x, sd = 0.5 + 0.5 * p.x * (grp < 1.5 ? uCrashD.y : uCrashD.z) / 0.96;
      if (hg > 0.0 && hg < 1.5) { p.y -= hg * 0.30 * sd; p.z += (grp < 1.5 ? 1.0 : -1.0) * hg * 0.06 * sd; }
    }
  }
  // unlatched doors and hood: the part pivots on its hinge (door: at the front; hood: at the base of the windscreen, the nose lifts)
  float openAmt = 0.0;
  vDehors = vec3(0.0, 1.0, 0.0);
  if (smash && grp > 4.5 && grp < 5.5 && uOpenParts.z > 0.0) {
    float c = cos(uOpenParts.z), s = sin(uOpenParts.z);
    vec2 q = vec2(p.y - 0.84, p.z - 1.00);
    p.y = 0.84 + q.x * c + q.y * s; p.z = 1.00 - q.x * s + q.y * c;
    n.yz = vec2(n.y * c + n.z * s, -n.y * s + n.z * c);
    openAmt = 2.0; vDehors = vec3(0.0, c, -s);
  } else if (smash && grp > 6.5 && grp < 8.5) {
    float sd = grp < 7.5 ? -1.0 : 1.0, a = grp < 7.5 ? uOpenParts.x : uOpenParts.y;
    if (a > 0.0) {
      float c = cos(a), s = sin(a);
      vec2 q = vec2(p.x - sd * 0.88, p.z - 0.72);
      p.x = sd * 0.88 + q.x * c - q.y * s * sd; p.z = 0.72 + q.y * c + q.x * s * sd;
      n.xz = vec2(n.x * c - n.z * s * sd, n.z * c + n.x * s * sd);
      openAmt = sd; vDehors = vec3(sd * c, 0.0, s);
    }
  }
  vOuvert = openAmt;
  vDmg = min(dmg, 1.0);
  vLocal = p;
  vNrm = n;
  vMg = aMg;
  vWorld = uCarPos + uCarRot * p;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
  // torn-off bumper: its triangles leave the picture
  if (uDmgOn > 0.5 && ((grp == 1.0 && uCrashC.w > 1.5) || (grp == 2.0 && uCrashC.x > 1.5))) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const CARMESH_FS = HEAD + COMMON + `
in vec3 vLocal;
in vec3 vNrm;
in vec3 vWorld;
in vec2 vMg;
uniform mat3 uCarRot;
uniform vec4 uCarRoad;    // s, d, road heading, wheel angle
uniform vec4 uCarState;   // brake, steering, speed, 1 = player's car
uniform vec3 uPaint;
uniform vec3 uPaint2;
uniform float uNoStripes;      // GARAGE: 1 = plain body, without the two stripes
uniform highp samplerCube uEnv;
uniform float uEnvOn;
uniform float uPass;      // 0: opaque parts; 1: windows and glass, transparent
uniform vec4 uWheelSpin;
uniform float uDmgOn;
uniform vec4 uCrashC;
uniform vec4 uCrashD;
in float vDmg;
in float vOuvert;
in vec3 vDehors;
uniform vec4 uGlass;      // each window (0 intact, 1 cracked, 2 gone): windscreen, rear window, left side, right side
uniform highp sampler2DShadow uShadow;   // the car seen from the sun, in its own frame
uniform mat4 uShadowMat;
uniform float uShadowOn;
out vec4 o;
// >>> DETAIL
uniform vec4 uDents[12];  // the first dent only serves to vary the broken glass pattern from one crash to the next
${DETAIL_GLSL}
// <<< DETAIL

// Shadow the car casts on itself: the roof on the trunk, the spoiler, the mirrors, the cabin.
float selfShadow(vec3 p, vec3 n){
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc = uShadowMat * vec4(p + n * 0.016, 1.0);
  vec3 q = sc.xyz * 0.5 + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
  float t = 1.5 / 1024.0, z = min(q.z - 0.0016, 1.0);      // (min 1: as WebGL's 24-bit depth does; WebGPU's float depth doesn't clamp)
  float s = texture(uShadow, vec3(q.xy, z)) * 2.0;
  s += texture(uShadow, vec3(q.xy + vec2(t, t), z)) + texture(uShadow, vec3(q.xy + vec2(-t, t), z));
  s += texture(uShadow, vec3(q.xy + vec2(t, -t), z)) + texture(uShadow, vec3(q.xy + vec2(-t, -t), z));
  return s / 6.0;
}

vec3 envAt(vec3 R, float lod){
  if (uEnvOn > 0.5) {
    vec3 e = textureLod(uEnv, R, lod).rgb;
    if (uLdr > 0.5) e = e * e * 16.0;
    return e;
  }
  vec3 groundH = mix(vec3(0.045, 0.040, 0.036), hazeColor(R), smoothstep(-0.05, 0.0, R.y) * 0.6);
  return R.y > 0.0 ? skyBase(R) : groundH;
}
vec3 gentle(vec3 e, float k){ return e / (1.0 + k * max(e.r, max(e.g, e.b))); }

void main(){
  gLumLoc = streetLights(uCarRoad.xy, 1.0, vec3(0.0, 1.0, 0.0)) * 0.45;      // TIME OF DAY: the car passes under the streetlights
  vec3 p = vLocal;
  // >>> DETAIL size of a pixel on the surface, for anti-aliasing the patterns
  { vec3 fw = fwidth(vLocal); gPx = 0.5 * (fw.x + fw.y + fw.z) + 1e-5; }
  // <<< DETAIL
  float m = floor(mod(vMg.x + 0.5, 32.0));      // (rounded before the modulo: 224 interpolated as 223.9999 stayed paint)
  float ao = vMg.y;
  vec3 n = normalize(vNrm);
  // crumpled metal: in the hit zones, the surface takes sharp facets (the normal comes from the deformed shape)
  if (vDmg > 0.03) {
    vec3 nf = normalize(cross(dFdx(vLocal), dFdy(vLocal)));
    if (dot(nf, n) < 0.0) nf = -nf;
    n = normalize(mix(n, nf, smoothstep(0.06, 0.60, vDmg) * 0.38));      // METAL: subtle facets; at 0.85 every mesh triangle stood out
  }
  vec3 nW = normalize(uCarRot * n);
  vec3 rdW = normalize(vWorld - uCam);
  vec3 V = -rdW;
  if (dot(nW, V) < 0.0) { nW = -nW; n = -n; }
  float ndv = max(dot(nW, V), 0.0);
  vec3 R = reflect(rdW, nW);
  float ax = abs(p.x);
  vec2 sunL = sunLocal(uCarRoad.z);
  float tEl = sunTanEl();
  float vis = 1.0 - palmShadow(vec2(uCarRoad.x + p.z, uCarRoad.y + p.x), p.y, sunL, tEl);
  // >>> DETAIL same computation, but both shadows are kept apart: the underbody uses them without the baked occlusion (it blackens it)
  float visD = vis * (uShadowOn > 0.5 ? selfShadow(p, n) : 1.0);
  vis = uShadowOn > 0.5 ? visD * smoothstep(0.02, 0.22, ao) : vis * smoothstep(0.10, 0.50, ao);   // self shadow; without it, the sun doesn't get into the hollows
  // <<< DETAIL
  float ndl = max(dot(nW, uSunDir), 0.0);
  float rs = max(dot(R, uSunDir), 0.0);
  float sunSpec = pow(rs, 900.0) * 55.0 + pow(rs, 60.0) * 1.1;
  vec3 sun = SUN_E * ndl * vis;
  vec3 amb = ambient(nW) * ao;
  float aoR = mix(0.30, 1.0, ao);
  vec3 col;
  float alpha = 0.0;
  float mirror = 0.0;      // SSR: how much the lacquer mirrors here

  if (m < 0.5) {
    // lacquered paint: two cream stripes, metallic flakes, dust along the sills
    float up = smoothstep(0.28, 0.55, n.y);
    float st = smoothstep(0.070, 0.082, ax) * (1.0 - smoothstep(0.298, 0.310, ax)) * up;
    float pin = max(1.0 - smoothstep(0.003, 0.007, abs(ax - 0.048)), 1.0 - smoothstep(0.003, 0.007, abs(ax - 0.332))) * up;
    vec3 alb = mix(uPaint, uPaint2, max(st, pin * 0.9) * (1.0 - uNoStripes));
    float dust = smoothstep(0.62, 0.24, p.y) * (0.45 + 0.55 * vnoise(vec2(p.z * 5.0, p.y * 9.0))) * 0.40;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), dust * 0.55);
    float F = 0.055 + 0.945 * pow(1.0 - ndv, 5.0);
    vec3 dif = alb * (sun + amb) * (0.72 + 0.28 * ndv);
    vec3 e1 = gentle(envAt(R, 1.0), 0.28);
    col = dif + e1 * F * aoR * 1.15 + SUN_E * sunSpec * vis;
    vec3 fc = floor(p * 380.0);
    float fk = hash21(fc.xz + fc.y * 17.0);
    vec3 fn = normalize(nW + (hash32(fc.xz + fc.y * 5.0) - 0.5) * 0.55);
    float flake = step(0.955, fk) * pow(max(dot(fn, normalize(V + uSunDir)), 0.0), 26.0);
    col += SUN_E * flake * 0.9 * vis * (1.0 - st) * (1.0 - smoothstep(0.0025, 0.0060, fwidth(p.x) + fwidth(p.z)));
    // damaged METAL (the dark patchwork plates made a pixel camouflage): the lacquer dulls in wide soft patches,
    // thin elongated scratches expose the primer, a few metal chips at the heart of the impact
    float dg = smoothstep(0.08, 0.60, vDmg);
    float span = vnoise(vec2(p.z * 2.3 + p.y * 1.1, p.x * 2.1 - p.y * 1.7)) * 0.6 + vnoise(vec2(p.z * 5.1 - p.y * 2.0, p.x * 4.7 + p.y * 3.1) + 9.0) * 0.4;
    float dull = dg * (0.40 + 0.60 * smoothstep(0.30, 0.70, span));
    mirror = F * aoR * (1.0 - dull);
    vec3 mat = alb * (sun + amb) * 0.80 + gentle(envAt(R, 4.0), 0.5) * 0.05 * aoR;        // paint without lacquer: no more sharp reflection
    col = mix(col, mat, dull * 0.85);
    vec3 nu = vec3(0.30, 0.30, 0.31) * (sun + amb) + envAt(R, 3.0) * 0.16 * aoR;
    float ry = vnoise(vec2(p.z * 3.5 + p.y * 6.0, p.y * 70.0 + p.x * 45.0)) * 0.7 + vnoise(vec2(p.z * 9.0, p.y * 120.0 - p.x * 80.0) + 3.0) * 0.3;
    col = mix(col, nu, smoothstep(0.71, 0.81, ry) * dg * 0.55);
    float eclat = smoothstep(0.80, 0.90, vnoise(vec2(p.z * 47.0 + p.y * 21.0, p.x * 43.0 - p.y * 29.0))) * smoothstep(0.45, 0.85, vDmg);
    col = mix(col, nu * 1.25, eclat * 0.8);
    // >>> CRASH scratched bands where the metal scraped; underside of the lifted hood, inside of an open door
    if (uDmgOn > 0.5) col = scratchIt(col, p, sun + amb, envAt(R, 2.0) * aoR);
    // open part seen from its inner side (the side of the panel you look from, the part being flat): dark trim
    if (vOuvert != 0.0 && dot(V * uCarRot, vDehors) < 0.0) col = vec3(0.032, 0.030, 0.028) * (sun + amb) * (0.85 + 0.3 * vnoise(vec2(p.z * 5.0, p.y * 5.0))) * 0.8 + envAt(R, 3.0) * 0.03 * aoR;
    // <<< CRASH
  } else if (m < 1.5) {
    // chrome
    col = envAt(R, 0.0) * 0.86 * aoR + SUN_E * sunSpec * vis;
  } else if (m < 2.5 || (m > 5.5 && m < 6.5)) {
    // tinted windows and headlight glass: added reflection, what is behind darkened
    float Fg = 0.085 + 0.915 * pow(1.0 - ndv, 5.0);
    vec3 e0 = envAt(R, 0.0);
    e0 = e0 * e0 / (e0 + vec3(0.75));
    col = e0 * Fg + SUN_E * sunSpec * vis * 0.6;
    alpha = (1.0 - Fg) * (m < 2.5 ? 0.60 : 0.90);
    bool latV = abs(n.x) > 0.55 || (vOuvert != 0.0 && abs(vOuvert) < 1.5);                 // an open door keeps its side window
    float gv = latV ? (p.x < 0.0 ? uGlass.z : uGlass.w) : (p.z > 0.0 ? uGlass.x : uGlass.y);   // each window has its own state
    if (m < 2.5 && uDmgOn > 0.5 && gv > 1.5 && latV) { col = vec3(0.0); alpha = 1.0; }      // fallen side windows
    else if (m < 2.5 && uDmgOn > 0.5 && gv > 0.5) {
      // cracked window
      // >>> DETAIL (replaces the regular tiling) a web of cracks around an impact point, crushed glass, a hole you really see through
      bool lat = latV;
      vec2 uv = lat ? vec2(p.z - (p.z > -0.30 ? 0.15 : -0.75), p.y - 1.06) : (p.z > 0.0 ? vec2(p.x, (p.y - 1.06) * 1.9) : vec2(p.x, p.z + 1.20));
      float holeV, grV = 0.31 + (lat ? 0.37 + 0.11 * sign(p.x) : (p.z > 0.0 ? 0.0 : 0.71)) + fract(uDents[0].x * 3.1 + uDents[0].z * 1.7);
      float crack = (lat ? glassStack(uv, grV, holeV) : brokenGlass(uv, grV, holeV)) * (1.0 - holeV);
      col = mix(col, vec3(0.80, 0.86, 0.84) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.62 + SUN_E * pow(rs, 14.0) * 0.5 * vis, crack) * (1.0 - holeV);
      alpha = mix(alpha * (1.0 - crack), 1.0, holeV);
      // <<< DETAIL
    }
    // broken headlight: the glass has shattered, a few pieces remain in the bezel
    if (m > 5.5 && uDmgOn > 0.5 && p.z > 1.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) {
      float ec = hash21(floor(p.xy * 70.0));
      col = vec3(0.02) * (ambient(nW) + SUN_E * ndl * vis) + e0 * Fg * step(0.72, ec);
      alpha = step(0.72, ec) * 0.9;
    }
  } else if (m < 3.5) {
    // rubber
    float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    col = vec3(0.017, 0.017, 0.018) * (sun + amb) + envAt(R, 4.0) * 0.05 * F * aoR;
  } else if (m < 4.5) {
    // black plastic and paint
    float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    col = vec3(0.013, 0.013, 0.014) * (sun + amb) + gentle(envAt(R, 3.0), 0.3) * 0.30 * F * aoR + SUN_E * sunSpec * vis * 0.05;
  } else if (m < 5.5) {
    // red tail light glass: lights up under braking
    col = vec3(0.19, 0.010, 0.010) * (ambient(nW) + SUN_E * (0.25 + ndl * vis));
    float feu = step(p.z, -2.10) * step(ax, 0.75);
    col += vec3(1.0, 0.045, 0.02) * (0.015 + 0.9 * uSkyK.z + 5.5 * uCarState.x) * feu;
    col += gentle(envAt(R, 0.0), 0.3) * (0.02 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.6;
    if (feu > 0.5 && uDmgOn > 0.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 1.0 : 2.0)), 2.0) > 0.5)
      col = vec3(0.020, 0.012, 0.012) * (ambient(nW) + SUN_E * ndl) * (0.5 + 0.8 * hash21(floor(p.xy * 60.0)));
  } else if (m < 7.5) {
    // amber glass
    col = vec3(0.55, 0.19, 0.012) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.55 + gentle(envAt(R, 0.0), 0.3) * (0.03 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.5;
  } else if (m < 8.5) {
    // reflector bowl; broken headlight: blackened, off
    col = envAt(R, 2.0) * 0.72 * aoR + vec3(0.90, 0.84, 0.70) * 0.22 + SUN_E * sunSpec * vis * 0.3;
    if (p.z > 1.5) col += vec3(1.0, 0.94, 0.80) * 6.0 * uSkyK.z;      // TIME OF DAY: headlights on at night
    if (uDmgOn > 0.5 && p.z > 1.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) col = vec3(0.012) * (sun + amb) + envAt(R, 3.0) * 0.06 * aoR;
  } else if (m < 9.5) {
    // tan leather
    col = vec3(0.30, 0.165, 0.075) * (sun + amb) + envAt(R, 4.0) * 0.045 * pow(1.0 - ndv, 3.0) * aoR;
  } else if (m < 10.5) {
    col = vec3(0.028, 0.026, 0.025) * (sun + amb);
  } else if (m < 11.5) {
    // alloy of the rims
    col = vec3(0.34, 0.34, 0.35) * (sun + amb) * 0.55 + gentle(envAt(R, 2.0), 0.2) * 0.55 * aoR + SUN_E * sunSpec * vis * 0.45;
  } else if (m < 12.5) {
    col = vec3(0.15, 0.145, 0.14) * (sun + amb) + envAt(R, 3.0) * 0.10 * aoR;
  } else if (m < 13.5) {
    col = vec3(0.010, 0.010, 0.010) * (sun + amb);
    // >>> DETAIL the underside is no longer a black slab: exhaust line and silencers, propshaft, axle, chassis rails, sump,
    // fuel tank, drawn in relief on the floor pan; wheel arches in dusty metal. On its roof or mid-flight, it is lit.
    if (uWheelSpin.w < 0.5) {
      if (n.y < -0.5 && p.y < 0.33) col = underbody(p.xz, uCarRot, V, visD, uPaint);
      else col = vec3(0.034, 0.031, 0.028) * (0.6 + 0.8 * vnoise(vec2(p.z * 14.0, p.y * 14.0 + p.x * 9.0))) * (SUN_E * ndl * visD + ambient(nW) * mix(0.35, 1.0, ao));
      col *= mix(0.14, 1.0, max(smoothstep(-0.55, 0.15, nW.y), smoothstep(0.35, 1.30, vWorld.y)));       // dark only when facing the ground and close to it
    }
    // <<< DETAIL
  } else if (m < 14.5) {
    // lacquered wood
    float F = 0.05 + 0.95 * pow(1.0 - ndv, 5.0);
    col = vec3(0.20, 0.075, 0.026) * (sun + amb) + envAt(R, 1.0) * F * 0.5 * aoR;
  } else {
    col = vec3(0.62, 0.60, 0.52) * (sun + amb) * 0.7;
  }
  // wheel spinning fast: the spokes blur
  if (uWheelSpin.w > 0.5 && m > 0.5 && (m < 1.5 || m > 10.5) && m < 12.5) {
    vec3 moyen = vec3(0.105, 0.105, 0.110) * (ambient(nW) + SUN_E * ndl * vis) + envAt(R, 4.0) * 0.22;
    col = mix(col, moyen, sat((uCarState.z - 6.0) / 24.0) * 0.62);
  }
  vec3 fin = applyHaze(col, rdW, length(vWorld - uCam));
  if (uPass > 0.5) o = vec4(enc(fin, 0.0).rgb, alpha);
  else o = enc(fin, -min(mirror * 1.1, 0.9) * (1.0 - hazeAmt(length(vWorld - uCam))));      // SSR: 0 (the speed blur's mask) minus the paint's mirror weight
}
`;

export const CARMESH_DEPTH_FS = HEAD + `
void main(){}
`;
