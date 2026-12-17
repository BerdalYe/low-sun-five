// Ground (road, promenade, beach, city side), sea and sky.
import { HEAD, COMMON } from './sh_common.js';

export const STRIP_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aSDT;
uniform mat4 uViewProj;
uniform float uSBase;      // ROAD: a nearby frame, in steps of 256 m (the fine grain repeats every 256 m: changing it doesn't show)
out vec3 vPos;
out vec3 vSDT;
out float vSl;
void main(){
  vPos = aPos;
  vSDT = aSDT;
  vSl = aSDT.x - uSBase;      // s is ~100,000 m: in float, the fine grain lost its precision there (blocky, shimmering)
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const OCEAN = `
vec3 oceanShade(vec3 P, vec3 I, float shallow, float foam){
  vec2 wp = P.xz + uOriginXZ;
  float t = uTime;
  vec2 g1 = ntex(wp * 1.0 + vec2(t * 0.6, t * 0.25)).rg - 0.5;
  vec2 g2 = ntex(wp * 2.75 + vec2(-t * 0.5, t * 0.7)).gb - 0.5;
  vec2 g3 = ntex(wp * 0.25 + vec2(t * 0.11, -t * 0.07)).br - 0.5;
  vec2 g = g1 * 0.9 + g2 * 0.6 + g3 * 1.4;
  vec3 N = normalize(vec3(g.x * 0.5, 1.0, g.y * 0.5));
  float ndv = max(dot(N, -I), 0.02);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(I, N);
  R.y = abs(R.y) + 0.02;
  R = normalize(R);
  vec3 refl = skyBase(R);
  vec3 body = mix(vec3(0.20, 0.33, 0.30), vec3(0.035, 0.105, 0.125), sat(shallow));
  vec3 col = mix(body, refl, F);
  float caz = max(dot(normalize(R.xz), normalize(uSunDir.xz)), 0.0);
  float sparkle = ntex(wp * 6.0 + vec2(t * 1.3, -t * 0.9)).a;
  float path = pow(caz, 260.0) * 7.0 + pow(caz, 36.0) * 1.3;
  path += pow(caz, 24.0) * smoothstep(0.80, 0.97, sparkle) * 9.0;
  col += SUN_E * path * (0.25 + 0.75 * F);
  col = mix(col, vec3(1.25, 1.2, 1.12), foam);
  return col;
}
`;

export const ROAD_FS = HEAD + COMMON + `
in vec3 vPos;
in vec3 vSDT;
in float vSl;
out vec4 o;      // (uHero is declared in COMMON)
float lineAA(float x, float hw, float fw){ return 1.0 - smoothstep(hw - fw, hw + fw, abs(x)); }
float rectAA(vec2 p, vec2 h, vec2 fw){ vec2 a = 1.0 - smoothstep(h - fw, h + fw, abs(p)); return a.x * a.y; }
void main(){
  float s = vSDT.x, d = vSDT.y;
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  vec3 V = -I;
  vec2 sunL = sunLocal(vSDT.z);
  float tEl = sunTanEl();
  float fwd = max(fwidth(d), 1e-4), fws = max(fwidth(s), 1e-4);

  // (the grain is no longer stretched with speed: the stretch started from the beginning of the boulevard, 100 km away, and the slightest speed change
  // made the whole grain scroll under the car)
  float patches = fbm(vec2(d * 0.22, s * 0.05));
  float grain = vnoise(vec2(d * 11.0, vSl * 11.0));
  float grain2 = vnoise(vec2(d * 37.0 + 5.0, vSl * 37.0));
  vec3 alb = vec3(0.052, 0.049, 0.046) * (0.78 + 0.44 * patches) * (0.86 + 0.28 * grain);
  float lane = abs(d);
  float lc = mod(lane - 0.2, 3.65);
  float track = exp(-pow((abs(lc - 1.82) - 0.82) / 0.32, 2.0));
  alb *= 1.0 + 0.25 * track;
  float gloss = sat(0.50 + 0.35 * track - 0.3 * (grain2 - 0.5));
  float seam = 1.0 - smoothstep(0.010, 0.028 + fwd, abs(vnoise(vec2(d * 0.33 + 3.0, s * 0.11)) - 0.5));
  alb *= 1.0 - 0.45 * seam;
  alb *= 1.0 - 0.20 * exp(-pow((lc - 1.82) / 0.35, 2.0)) * smoothstep(0.3, 0.7, vnoise(vec2(d * 0.2, s * 0.03)));

  float sgn = d < 0.0 ? 7.0 : 0.0;
  vec3 pr = hash32(vec2(floor(lane / 3.65) + sgn, floor(s / 11.0)));
  vec2 pq = vec2(mod(lane, 3.65), mod(s, 11.0)) - vec2(0.9 + pr.y * 1.9, 2.5 + pr.z * 6.0);
  float repair = step(0.84, pr.x) * rectAA(pq, vec2(0.5 + pr.z * 0.8, 1.2 + pr.y * 2.4), vec2(fwd, fws)) * step(lane, 7.1);
  alb = mix(alb, alb * 0.62 + vec3(0.003), repair * 0.9);
  gloss = mix(gloss, gloss * 0.65, repair);
  float crack = (1.0 - smoothstep(0.0, 0.010 + fwd * 0.6, abs(vnoise(vec2(d * 0.9 + 7.0, s * 0.5)) - 0.5))) * smoothstep(0.50, 0.68, vnoise(vec2(d * 0.11, s * 0.07)));
  alb *= 1.0 - 0.5 * crack;
  vec3 kr = hash32(vec2(floor(lane / 3.65) + sgn, floor(s / 37.0) + 11.0));
  float ks = fract(s / 37.0);
  float kx = mod(lane, 3.65) - (1.3 + kr.y) - (ks - 0.5) * (kr.z - 0.5) * 1.6;
  float skid = step(0.70, kr.x) * (lineAA(kx - 0.72, 0.10, fwd) + lineAA(kx + 0.72, 0.10, fwd)) * smoothstep(0.15, 0.40, ks) * (1.0 - smoothstep(0.55, 0.90, ks)) * step(lane, 7.0);
  alb *= 1.0 - 0.42 * skid * (0.6 + 0.4 * grain);
  float mk = floor((s + 13.0) / 53.0);
  float ms = mod(s + 13.0, 53.0) - 26.5;
  float md = mix(1.6, 5.9, hash11(mk)) * (hash11(mk + 0.5) > 0.5 ? 1.0 : -1.0);
  float mr = length(vec2(d - md, ms));
  float fwr = max(fwd, fws);
  float cover = 1.0 - smoothstep(0.36 - fwr, 0.36 + fwr, mr);
  float grid = step(0.5, fract((d - md) * 7.0)) * step(0.5, fract(ms * 7.0)) * (1.0 - sat(fwr * 8.0));
  alb = mix(alb, vec3(0.030, 0.029, 0.028) * (0.8 + 0.5 * grid), cover);
  alb = mix(alb, vec3(0.055), cover * smoothstep(0.30 - fwr, 0.30 + fwr, mr));
  gloss = mix(gloss, 0.85, cover);
  // concrete gutter along the kerbs, with its grates
  float gut = smoothstep(7.16 - fwd, 7.16 + fwd, lane);
  vec3 gcol = vec3(0.19, 0.18, 0.165) * (0.82 + 0.36 * grain) * (1.0 - 0.3 * lineAA(mod(s, 3.0) - 1.5, 0.012, fws));
  float grate = rectAA(vec2(lane - 7.38, mod(s, 40.0) - 20.0), vec2(0.16, 0.34), vec2(fwd, fws));
  gcol = mix(gcol, vec3(0.02) + 0.05 * step(0.5, fract(vSl * 13.0)) * (1.0 - sat(fws * 10.0)), grate);
  alb = mix(alb, gcol, gut);

  // road markings
  float wear = 0.50 + 0.50 * smoothstep(0.22, 0.7, vnoise(vec2(d * 3.0, s * 0.9)));
  float fwm = fwd * 0.8;
  float yel = max(lineAA(d - 0.17, 0.06, fwm), lineAA(d + 0.17, 0.06, fwm));
  float ph = mod(s, 12.0);
  float dash = smoothstep(0.0, fws, ph) * (1.0 - smoothstep(3.0, 3.0 + fws, ph));
  dash = mix(dash, 0.25, sat(fws / 8.0));
  float wht = lineAA(lane - 3.65, 0.065, fwm) * dash;
  float edge = lineAA(lane - 6.95, 0.07, fwm) * 0.95;
  float cs = mod(s + 240.0, 480.0) - 240.0;
  float zb = (1.0 - smoothstep(1.9, 1.9 + fws, abs(cs))) * (1.0 - smoothstep(7.0, 7.1, lane));
  zb *= 1.0 - smoothstep(0.25 - fwd / 1.2, 0.25 + fwd / 1.2, abs(fract(d / 1.2) - 0.5));
  zb *= 1.0 - sat(fwd / 0.9) * 0.6;
  alb = mix(alb, vec3(0.50, 0.33, 0.045), yel * wear * 0.92);
  alb = mix(alb, vec3(0.50, 0.49, 0.46), max(max(wht, edge), zb * 0.9) * wear);
  float paint = max(yel, max(wht, max(edge, zb)));
  gloss = mix(gloss, 0.75, paint * 0.6);
  // WEATHER wet road: darker and shinier, with puddles reflecting the sky and the lights
  float wet = uWeather.z;
  float puddleAmt = smoothstep(0.62, 0.74, vnoise(vec2(d * 0.35 + 9.0, s * 0.12))) * smoothstep(0.3, 0.8, wet) * (1.0 - paint * 0.7);      // (absolute s: vSl offset by 256 m made the puddles jump; world.flaque() reads the same noise)
  alb *= 1.0 - 0.42 * wet - 0.25 * puddleAmt;
  gloss = mix(gloss, 0.97, max(wet * 0.85, puddleAmt));

  // ombres
  float shP = palmShadow(vec2(s, d), 0.0, sunL, tEl);
  float shC = carShadows(vec2(s, d), 0.0, sunL, tEl);
  float vis = (1.0 - shP) * (1.0 - shC);
  float ao = 1.0 - 0.88 * carContact(vec2(s, d));

  vec3 N = normalize(vec3((grain - 0.5) * 0.09 * (1.0 - 0.9 * puddleAmt), 1.0, (grain2 - 0.5) * 0.09 * (1.0 - 0.9 * puddleAmt)));      // (a puddle is smooth)
  // RAIN rings where the drops land (clear in the puddles, broken by the grain on wet asphalt) and their splashes
  vec3 hit = vec3(0.0);
  float fwSD = max(fwidth(s), fwidth(d));      // (outside the branch: WebGPU wants derivatives in uniform control flow)
  if (uWeather.w > 0.05 && wet > 0.1 && dist < 60.0) {
    hit = rainHits(vec2(d, s), uWeather.w, fwSD);
    hit.xy *= mix(0.3, 1.0, puddleAmt) * wet;
    hit.z *= wet;
    N = normalize(N + vec3(hit.x, 0.0, hit.y));
  }
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 col = alb * (SUN_E * ndl * vis + ambient(N) * ao * (1.0 - 0.38 * shC));
  col += alb * (streetLights(vec2(s, d), 0.0, N) + headlights(vec2(s, d), 0.0)) * (0.6 + 0.4 * ao);      // TIME OF DAY: streetlights and headlights, at night

  // grazing reflection: the sun and sky ahead, the dark buildings on the city side
  float ndv = max(dot(N, V), 0.0);
  float Fr = (0.015 + 0.25 * pow(1.0 - ndv, 3.0)) * gloss + wet * (0.03 + 0.5 * pow(1.0 - ndv, 5.0)) + puddleAmt * 0.35;      // (WEATHER: when wet, it reflects)
  vec3 R = reflect(I, N);
  R.y = abs(R.y);
  float c = cos(vSDT.z), sn = sin(vSDT.z);
  float Rl = R.x * c - R.z * sn;
  float bl = smoothstep(0.10, -0.30, Rl) * smoothstep(0.50, 0.08, R.y);
  vec3 env = mix(skyBase(R), vec3(0.20, 0.17, 0.155), bl);
  float nearSun = pow(max(dot(R, uSunDir), 0.0), 5.0);
  env *= 1.0 - max(shP, shC) * (0.40 + 0.58 * nearSun);
  col = mix(col, env, Fr * ao);
  vec3 Hh = normalize(V + uSunDir);
  float nh = max(dot(N, Hh), 0.0);
  float speck = step(0.90, ntex(vec2(d, vSl) * 41.0).b);
  col += SUN_E * (pow(nh, 90.0) * 1.3 + pow(nh, 22.0) * 0.26) * gloss * vis * (0.25 + 0.75 * pow(1.0 - ndv, 2.0)) * (1.0 + 0.7 * speck);

  col += streetLightGlints(vec2(s, d), N, I, max(wet, puddleAmt), vSDT.z);      // WEATHER: the long reflection of the streetlights on the wet road
  col += hit.z * (env * 0.8 + streetLights(vec2(s, d), 0.0, vec3(0.0, 1.0, 0.0)) * 0.5 + vec3(0.015)) * 0.7;      // RAIN: each splash catches the light
  // brake lights on the asphalt
  vec2 hp = vec2(d - uHero.y, s - (uHero.x - 3.6));
  col += vec3(0.9, 0.04, 0.02) * uHero.w * exp(-dot(hp * vec2(0.55, 0.42), hp * vec2(0.55, 0.42))) * 0.05;

  // SSR: how much this spot mirrors, for the screen-space reflections (post pass): alpha above 1 = 1 + the weight
  // (1 elsewhere: the speed blur's mask is unchanged; read clamped to 1 everywhere else)
  // (RAIN: where the rings ripple the water, the flat mirror gives way to this shader's own rippled reflection)
  o = enc(applyHaze(col, I, dist), 1.0 + min(Fr * ao, 0.95) * (1.0 - hazeAmt(dist)) * (1.0 - min(length(hit.xy) * 9.0, 0.85)));
}
`;

const PAVE_RAIN = `
// RAIN on the pavements too: rings spread where the drops land and tiny splashes jump (the road's, see rainHits), wherever
// the paving is flat and wet. Returns the light they catch (sky, street lamps); .w: how much they break the mirror.
vec4 paveRain(float s, float d, float y, float flt, float fw, float dist){
  if (uWeather.w < 0.05 || uWeather.z < 0.1 || flt < 0.01 || dist > 50.0) return vec4(0.0);
  vec3 h = rainHits(vec2(d, s), uWeather.w, fw);
  float k = uWeather.z * flt;
  vec3 sky = skyBase(vec3(0.0, 0.55, 0.83));
  vec3 lamp = streetLights(vec2(s, d), y, vec3(0.0, 1.0, 0.0));
  return vec4((sky * 0.9 + lamp * 0.15) * length(h.xy) * 1.8 * k + (sky * 0.6 + lamp * 0.5 + vec3(0.015)) * h.z * 1.8 * k, min(length(h.xy) * 9.0, 0.85) * k);
}
`;
export const RIGHT_FS = HEAD + COMMON + OCEAN + PAVE_RAIN + `
in vec3 vPos;
in vec3 vSDT;
out vec4 o;
void main(){
  float s = vSDT.x, d = vSDT.y;
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  vec3 V = -I;
  vec3 Ng = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(Ng, V) < 0.0) Ng = -Ng;
  vec2 sunL = sunLocal(vSDT.z);
  float tEl = sunTanEl();
  float cosEl = length(uSunDir.xz);
  float fwd = max(fwidth(d), 1e-4), fws = max(fwidth(s), 1e-4);
  vec3 col;
  float mirror = 0.0, grassM = 0.0;      // SSR: how much the wet pavement mirrors (not the grass, not the kerb's side)
  if (d < 19.25) {
    vec3 alb;
    float y = max(vPos.y, 0.0);
    if (d < 7.97) {
      alb = vec3(0.30, 0.285, 0.27) * (0.8 + 0.4 * vnoise(vec2(s * 2.0, d * 9.0 + vPos.y * 30.0)));
      alb *= mix(0.55, 1.0, smoothstep(0.02, 0.12, vPos.y));
    } else {
      vec2 uv = vec2(d - 7.95, s) / 2.8;
      vec2 cell = floor(uv), f = fract(uv);
      float tone = texture(uNoise, (cell + 0.5) / 256.0).g;
      float jx = smoothstep(0.0, 0.006 + fwd / 2.8, min(f.x, 1.0 - f.x));
      float jy = smoothstep(0.0, 0.006 + fws / 2.8, min(f.y, 1.0 - f.y));
      float joint = (1.0 - min(jx, jy)) * (1.0 - sat(max(fwd, fws) / 0.9));
      alb = vec3(0.50, 0.405, 0.355) * (0.93 + 0.12 * tone) * (0.88 + 0.24 * fbm2(vec2(d * 0.6, s * 0.25)));
      alb *= 1.0 - 0.22 * joint;
      float far = sat(max(fwd, fws) * 1.6);
      float edgeMask = max(1.0 - smoothstep(8.56 - fwd, 8.56 + fwd, d), smoothstep(18.16 - fwd, 18.16 + fwd, d));
      alb = mix(alb, vec3(0.37, 0.235, 0.185) * (0.9 + 0.2 * tone), edgeMask * 0.85);
      float mb = smoothstep(11.5 - fwd, 11.5 + fwd, d) * (1.0 - smoothstep(14.5 - fwd, 14.5 + fwd, d));
      float wave = sin(s * 1.05 + sin(d * 1.9) * 1.7);
      float wm = smoothstep(-0.12 - fws * 2.0, 0.12 + fws * 2.0, wave);
      alb = mix(alb, mix(vec3(0.60, 0.55, 0.49), vec3(0.33, 0.215, 0.175), wm) * (0.9 + 0.2 * tone), mb * 0.55 * (1.0 - far));
      alb *= 1.0 - 0.16 * smoothstep(0.62, 0.80, vnoise(vec2(d, s) * 0.9)) - 0.25 * step(0.992, ntex(vec2(d, s) * 9.0).a) * (1.0 - far);
      // sea edge of the promenade
      alb = mix(alb, vec3(0.34, 0.31, 0.28), smoothstep(18.75, 18.85, d));
      // planters of the two rows of palm trees
      float kA = floor(s / 13.0 + 0.5);
      float sA = kA * 13.0 + (palmInfo(kA, 0.0).r - 0.5) * 4.0;
      vec2 qa = abs(vec2(d - 9.4, s - sA)) - vec2(0.80, 0.80);
      float da = max(qa.x, qa.y);
      float kB = floor(s / 21.0 + 0.5);
      float sB = kB * 21.0 + (palmInfo(kB, 1.0).r - 0.5) * 6.0;
      vec2 qb = abs(vec2(d - 17.2, s - sB)) - vec2(1.25, 2.6);
      float db = max(qb.x, qb.y);
      // JUNCTION: no planter where the palm tree was removed
      if (sA > 480.0 && abs(mod(sA + 480.0, 960.0) - 480.0) < 12.0) da = 9.0;
      if (sB > 480.0 && abs(mod(sB + 480.0, 960.0) - 480.0) < 12.0) db = 9.0;
      // >>> SMASH felled palm tree: its planter goes with it
      if (palmInfo(kA, 0.0).a == 0.0) da = 9.0;
      if (palmInfo(kB, 1.0).a == 0.0) db = 9.0;
      // <<< SMASH
      float dp = min(da, db);
      float fwp = max(fwd, fws);
      vec3 grass = vec3(0.075, 0.10, 0.030) * (0.6 + 0.9 * vnoise(vec2(d, s) * 6.0));
      alb = mix(alb, vec3(0.36, 0.33, 0.30), 1.0 - smoothstep(0.12, 0.12 + fwp, dp));
      alb = mix(alb, grass, 1.0 - smoothstep(0.0, fwp, dp));
      grassM = 1.0 - smoothstep(0.0, fwp, dp);
    }
    // >>> JUNCTION the street crosses the promenade to the pier: asphalt, centre line, pedestrian crossing
    {
      float cj = mod(s + 480.0, 960.0) - 480.0;
      float laneOf = (1.0 - smoothstep(5.15, 5.45, abs(cj))) * step(480.0, s);
      if (laneOf > 0.0) {
        vec3 asph = vec3(0.052, 0.049, 0.046) * (0.80 + 0.40 * vnoise(vec2(s * 1.7, d * 1.7))) * (0.86 + 0.28 * ntex(vec2(s, d) * 2.5).r);
        float med = (1.0 - smoothstep(0.05, 0.05 + fws, abs(cj))) * step(0.5, fract(d / 6.0)) * step(9.0, d);
        float zeb = step(12.2, d) * step(d, 15.0) * (1.0 - smoothstep(0.26 - fws, 0.26 + fws, abs(fract(cj / 1.1) - 0.5))) * (1.0 - smoothstep(4.6, 4.8, abs(cj)));
        asph = mix(asph, vec3(0.50, 0.49, 0.46), max(med * 0.85, zeb * 0.8));
        alb = mix(alb, asph, laneOf);
      }
    }
    // <<< JUNCTION
    float vis = 1.0 - palmShadow(vec2(s, d), y, sunL, tEl);
    float visH = 1.0 - heroShadow(vec2(s, d), vPos.y, sunL, tEl);    // SMASH: the player's car shadow on the promenade
    float ndl = max(dot(Ng, uSunDir), 0.0);
    alb *= 1.0 - 0.3 * uWeather.z * (1.0 - grassM);      // WEATHER: wet promenade
    col = alb * (SUN_E * ndl * vis * visH + ambient(Ng) * (0.55 + 0.45 * visH));
    mirror = uWeather.z * smoothstep(0.85, 0.97, Ng.y) * (1.0 - grassM) * (0.025 + 0.38 * pow(1.0 - max(dot(Ng, V), 0.0), 5.0));
    vec4 pr = paveRain(s, d, y, smoothstep(0.85, 0.97, Ng.y) * (1.0 - grassM), max(fwd, fws), dist);      // RAIN
    col += pr.rgb; mirror *= 1.0 - pr.w;
    vec3 Hh = normalize(V + uSunDir);
    col += SUN_E * pow(max(dot(Ng, Hh), 0.0), 60.0) * 0.10 * vis * step(7.97, d);
  } else {
    // beach then water
    float shore = 73.0 + 2.6 * sin(s * 0.021) + 1.6 * sin(s * 0.057 + 1.3);
    float wl = shore + 1.6 * sin(uTime * 0.6 + s * 0.035) + 0.6 * sin(uTime * 1.1 + s * 0.11);
    vec2 su = vec2(d, s);
    float b1 = fbm(su * 0.9), b3 = vnoise(su * 17.0);
    vec3 sand = vec3(0.50, 0.425, 0.355) * (0.86 + 0.20 * b1) * (0.93 + 0.12 * b3);
    float e = 0.14;
    float hx = fbm2((su + vec2(e, 0.0)) * 1.4) - fbm2((su - vec2(e, 0.0)) * 1.4);
    float hz = fbm2((su + vec2(0.0, e)) * 1.4) - fbm2((su - vec2(0.0, e)) * 1.4);
    float amp = 1.7 / (1.0 + dist * 0.03);
    vec3 N = normalize(vec3(-hx * amp, 1.0, -hz * amp));
    vec3 sl = vec3(sunL.x * cosEl, uSunDir.y, sunL.y * cosEl);
    float ndl = max(dot(N, sl), 0.0);
    float wet = smoothstep(shore - 7.5, shore - 1.0, d);
    sand = mix(sand, sand * 0.45, wet);
    float visH = 1.0 - heroShadow(vec2(s, d), vPos.y, sunL, tEl);    // SMASH: the player's car shadow on the sand
    col = sand * (SUN_E * ndl * 1.1 * visH + ambient(vec3(0.0, 1.0, 0.0)) * (0.6 + 0.4 * visH));
    // wet sand: mirror of the sky
    float ndv = max(V.y, 0.0);
    vec3 R = reflect(I, vec3(0.0, 1.0, 0.0));
    R.y = abs(R.y);
    col = mix(col, skyBase(R), wet * (0.06 + 0.6 * pow(1.0 - ndv, 4.0)));
    // eau
    float wd = d - wl;
    if (wd > -0.6) {
      float n = vnoise(vec2(s * 0.35, d * 0.9 - uTime * 0.25));
      float foam = (1.0 - smoothstep(0.0, 1.3, abs(wd - 0.35))) * (0.45 + 0.55 * n);
      float br = sin(wd * 0.42 - uTime * 0.85 + n * 2.4);
      foam = max(foam, smoothstep(0.93, 0.99, br) * (1.0 - smoothstep(3.0, 34.0, wd)) * 0.8 * step(2.0, wd));
      foam *= 1.0 - sat(fwd * 0.5) * 0.5;
      vec3 w = oceanShade(vPos, I, sat(wd * 0.045), sat(foam));
      w = mix(col, w, sat(0.35 + wd * 0.12));
      col = mix(col, w, smoothstep(-0.6, 0.35, wd));
    }
  }
  o = enc(applyHaze(col, I, dist), 1.0 + min(mirror, 0.95) * (1.0 - hazeAmt(dist)));
}
`;

export const LEFT_FS = HEAD + COMMON + PAVE_RAIN + `
in vec3 vPos;
in vec3 vSDT;
out vec4 o;
void main(){
  float s = vSDT.x, d = vSDT.y;
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  vec3 V = -I;
  vec3 Ng = normalize(cross(dFdx(vPos), dFdy(vPos)));
  if (dot(Ng, V) < 0.0) Ng = -Ng;
  vec2 sunL = sunLocal(vSDT.z);
  float tEl = sunTanEl();
  float fwd = max(fwidth(d), 1e-4), fws = max(fwidth(s), 1e-4);
  float cs = abs(mod(s + 240.0, 480.0) - 240.0);
  float street = 1.0 - smoothstep(6.6, 7.0, cs);
  float a = -d;
  vec3 alb;
  if (a < 7.97) {
    alb = vec3(0.30, 0.285, 0.27) * (0.8 + 0.4 * vnoise(vec2(s * 2.0, d * 9.0 + vPos.y * 30.0)));
    alb *= mix(0.55, 1.0, smoothstep(0.02, 0.12, vPos.y));
  } else if (a < 12.6) {
    vec2 uv = vec2(a - 7.95, s) / 1.55;
    vec2 cell = floor(uv), f = fract(uv);
    float tone = texture(uNoise, (cell + 0.5) / 256.0).b;
    float jx = smoothstep(0.0, 0.014 + fwd / 1.55, min(f.x, 1.0 - f.x));
    float jy = smoothstep(0.0, 0.014 + fws / 1.55, min(f.y, 1.0 - f.y));
    float joint = (1.0 - min(jx, jy)) * (1.0 - sat(max(fwd, fws) / 0.9));
    alb = vec3(0.44, 0.36, 0.33) * (0.86 + 0.22 * tone) * (0.84 + 0.32 * fbm2(vec2(d * 0.6, s * 0.25)));
    alb *= 1.0 - 0.38 * joint;
  } else if (a < 14.3) {
    alb = vec3(0.07, 0.095, 0.03) * (0.6 + 0.9 * vnoise(vec2(d, s) * 5.0));
  } else {
    float parkingLot = vnoise(vec2(s * 0.035, d * 0.035));
    alb = mix(vec3(0.085, 0.082, 0.08), vec3(0.20, 0.185, 0.17), smoothstep(0.35, 0.65, parkingLot));
    alb *= 0.8 + 0.4 * vnoise(vec2(d, s) * 0.8);
  }
  vec3 asph = vec3(0.040, 0.038, 0.037) * (0.75 + 0.5 * fbm2(vec2(d * 0.3, s * 0.3)));
  alb = mix(alb, asph, street);
  float vis = 1.0 - palmShadow(vec2(s, d), max(vPos.y, 0.0), sunL, tEl);
  float visH = 1.0 - heroShadow(vec2(s, d), vPos.y, sunL, tEl);      // SMASH: the player's car shadow on the pavement
  float ndl = max(dot(Ng, uSunDir), 0.0);
  alb *= 1.0 - 0.35 * uWeather.z;      // WEATHER: wet pavement
  vec3 col = alb * (SUN_E * ndl * vis * visH + ambient(Ng) * (0.55 + 0.45 * visH));
  col += alb * (streetLights(vec2(s, d), vPos.y, Ng) + headlights(vec2(s, d), vPos.y));      // TIME OF DAY
  // SSR: the wet pavement mirrors a little (not the grass strip, not the kerb's side)
  float grassL = step(12.6, a) * step(a, 14.3) * (1.0 - street);
  float mirror = uWeather.z * smoothstep(0.85, 0.97, Ng.y) * (1.0 - grassL) * (0.025 + 0.38 * pow(1.0 - max(dot(Ng, V), 0.0), 5.0));
  vec4 pr = paveRain(s, d, vPos.y, smoothstep(0.85, 0.97, Ng.y) * (1.0 - grassL), max(fwd, fws), dist);      // RAIN
  col += pr.rgb; mirror *= 1.0 - pr.w;
  o = enc(applyHaze(col, I, dist), 1.0 + min(mirror, 0.95) * (1.0 - hazeAmt(dist)));
}
`;

export const OCEAN_VS = HEAD + `
layout(location=0) in vec2 aPos;
uniform mat4 uViewProj;
uniform vec3 uCam;
out vec3 vPos;
void main(){
  vPos = vec3(uCam.x + aPos.x * 26000.0, -1.9, uCam.z + aPos.y * 26000.0);
  gl_Position = uViewProj * vec4(vPos, 1.0);
}
`;

export const OCEAN_FS = HEAD + COMMON + OCEAN + `
in vec3 vPos;
out vec4 o;
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  vec3 col = oceanShade(vPos, I, 1.0, 0.0);
  o = enc(applyHaze(col, I, min(dist, 2600.0)), 1.0);
}
`;

export const SKY_VS = HEAD + `
out vec2 vNdc;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vNdc = p * 2.0 - 1.0;
  gl_Position = vec4(vNdc, 1.0, 1.0);
}
`;

export const SKY_FS = HEAD + COMMON + `
in vec2 vNdc;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCamF;
uniform vec2 uTanFov;
out vec4 o;
void main(){
  vec3 d = normalize(uCamF + uCamR * vNdc.x * uTanFov.x + uCamU * vNdc.y * uTanFov.y);
  vec3 col = d.y > 0.0 ? skyFull(d) : hazeColor(d);
  o = enc(col, 1.0);
}
`;
