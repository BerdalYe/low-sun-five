// Morceaux GLSL partagés : bruit, ciel, brume, ombres analytiques, sortie.
// Unités de lumière : le ciel loin du soleil vaut environ 1. L'étalonnage final est dans sh_post.js.

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const COMMON = `
uniform sampler2D uNoise;     // 256x256 aléatoire, répété, avec mipmaps
uniform sampler2D uPalmTex;   // 1024x2 : décalage, hauteur, inclinaison, variante de chaque palmier
uniform vec3 uSunDir;
uniform vec3 uCam;
uniform float uTime;
uniform float uSpeed;
uniform vec2 uOriginXZ;       // origine du rendu modulo 1024, pour des motifs stables
uniform vec4 uCars[24];       // s, d, demi-longueur, demi-largeur (0 : voiture du joueur, puis les vingt-trois plus proches d'elle)
uniform vec4 uCarsB[24];      // hauteur, lacet relatif, garde au sol, 0
uniform float uLdr;
uniform float uSunDisk;

const float PI = 3.14159265;
const vec3 SUN_E = vec3(1.95, 1.36, 0.88);

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 hash32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }

vec4 ntex(vec2 p){ return texture(uNoise, p / 256.0); }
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
vec3 skyBase(vec3 d){
  float mu = max(dot(d, uSunDir), 0.0);
  float y = max(d.y, 0.0);
  vec3 zen = vec3(0.36, 0.47, 0.68);
  vec3 hor = vec3(0.70, 0.66, 0.63);
  vec3 c = mix(hor, zen, 1.0 - exp(-y * 2.2));
  c += vec3(2.3, 1.85, 1.25) * pow(mu, 8.0) + vec3(8.5, 6.6, 4.3) * pow(mu, 40.0) + vec3(26.0, 21.0, 15.0) * pow(mu, 300.0);
  return c;
}
float cloudField(vec2 uv){
  float n = fbm(uv) * 0.68 + fbm2(uv * 3.3 + 7.0) * 0.32;
  return n;
}
vec3 skyFull(vec3 d){
  vec3 c = skyBase(d);
  float mu = max(dot(d, uSunDir), 0.0);
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.20) * 0.75 + vec2(uTime * 0.003, 3.7);
    vec2 wv = vec2(fbm2(uv * 0.7), fbm2(uv * 0.7 + 9.0)) - 0.5;
    vec2 q = uv * 1.3 + wv * 1.4;
    float n = fbm(q) + (fbm(uv * 5.5 + wv * 3.0) - 0.5) * 0.24;
    float cov = smoothstep(0.47, 0.585, n) * smoothstep(0.0, 0.07, d.y);
    float dens = smoothstep(0.50, 0.80, n);
    float nl = fbm(q + normalize(uSunDir.xz) * 0.11);
    float lit = sat(0.5 + (n - nl) * 5.0);
    vec3 bright = vec3(1.08, 1.00, 0.93) + vec3(3.0, 2.4, 1.7) * pow(mu, 5.0) + vec3(8.0, 6.4, 4.6) * pow(mu, 30.0);
    vec3 dark = vec3(0.33, 0.32, 0.37) + vec3(0.8, 0.62, 0.45) * pow(mu, 6.0);
    c = mix(c, mix(dark, bright, lit * (1.0 - dens * 0.55)), cov * 0.95);
  }
  c += vec3(90.0, 80.0, 62.0) * smoothstep(0.99990, 0.99997, dot(d, uSunDir)) * uSunDisk;
  return c;
}

// --- brume ---
vec3 hazeColor(vec3 v){
  float mu = max(dot(v, uSunDir), 0.0);
  return vec3(0.56, 0.55, 0.57) + vec3(0.85, 0.66, 0.42) * pow(mu, 8.0) + vec3(2.5, 1.95, 1.3) * pow(mu, 40.0);
}
vec3 applyHaze(vec3 col, vec3 toFrag, float dist){
  float f = 1.0 - exp(-dist * 0.00105);
  f = min(f, 0.965);
  return mix(col, hazeColor(toFrag), f);
}

// --- lumière diffuse commune ---
vec3 ambient(vec3 n){
  vec3 skyA = vec3(0.35, 0.37, 0.43);
  vec3 grdA = vec3(0.30, 0.25, 0.21);
  return mix(grdA, skyA, n.y * 0.5 + 0.5);
}

// --- ombres des palmiers, calculées dans le repère de la route ---
// sd : abscisse le long de la route et écart latéral. y : hauteur du point.
// sunL : direction horizontale du soleil dans le repère local (x vers la mer, y vers l'avant).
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
  float run = lat * inv;                       // distance horizontale jusqu'au pied
  float sp = sd.x + lat * sunL.y * inv;        // abscisse du palmier qui projette ici
  float hgt = run * tanEl + y;                 // hauteur de ce qui projette
  float k0 = floor(sp / SP);
  float sh = 0.0;
  for (int j = 0; j < 2; j++) {
    float kk = k0 + float(j);
    vec4 pi = palmInfo(kk, row);
    float sk = kk * SP + (pi.r - 0.5) * JT;
    if (pi.a == 0.0) continue;                                                   // CASSE : palmier abattu, plus d'ombre
    if (sk > 480.0 && abs(mod(sk + 480.0, 960.0) - 480.0) < 12.0) continue;      // CARREFOUR : pas de palmier dans le passage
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

// --- ombres des véhicules : rayon vers le soleil contre la boîte de chaque véhicule ---
// >>> MAILLAGE la voiture du joueur porte sa vraie silhouette (carte d'ombre rendue depuis le soleil)
uniform highp sampler2DShadow uHeroSh;
uniform mat4 uHeroShMat;
uniform float uHeroShOn;
// <<< MAILLAGE
// OMBRES la voiture du joueur : carte d'ombre 2048, neuf prises (une pénombre fine près de la voiture, plus large loin d'elle)
float heroPCF(vec3 q){
  float z = q.z - 0.0016, t = (0.8 + 3.0 * clamp((q.z - 0.55) * 1.6, 0.0, 1.0)) / 2048.0, l = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) l += texture(uHeroSh, vec3(q.xy + vec2(float(i), float(j)) * t, z)) * ((i == 0 && j == 0) ? 2.0 : (i == 0 || j == 0) ? 1.0 : 0.6);
  return l / 8.4;
}
uniform float uOmbreLoin;
uniform float uNbOmbres;      // OMBRES : combien de voitures portent une ombre (selon les graphismes)     // OMBRES : jusqu'où les voitures portent une ombre (réglage « Shadow distance », m)
// OMBRES la silhouette d'une voiture de la circulation (repère de la voiture, sol à y = 0) : caisse levée au-dessus du sol, quatre roues,
// pavillon selon la carrosserie (forme : 0 coupé, 1 berline, 2 break ; sy : hauteur de pavillon en plus)
float sdBoiteR(vec3 p, vec3 b, float r){ vec3 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r; }
float sdAutoOmbre(vec3 p, float forme, float sy){
  float caisse = sdBoiteR(p - vec3(0.0, 0.58, 0.0), vec3(0.90, 0.26, 2.28), 0.12);
  float cz = forme < 0.5 ? -0.25 : (forme < 1.5 ? -0.15 : -0.45), cl = forme < 0.5 ? 1.00 : (forme < 1.5 ? 1.15 : 1.45);
  float pav = sdBoiteR(p - vec3(0.0, 1.03 + sy * 0.5, cz), vec3(0.72, 0.21 + sy * 0.5, cl), 0.17);
  float roues = sdBoiteR(vec3(abs(p.x) - 0.80, p.y - 0.33, abs(p.z) - 1.38), vec3(0.11, 0.32, 0.32), 0.12);
  return min(min(caisse, pav), roues);
}
float carShadows(vec2 sd, float y, vec2 sunL, float tanEl){
  vec3 rd = normalize(vec3(sunL.x, tanEl, sunL.y));
  float sh = 0.0;
  float Lo = min(1.45 / max(rd.y / max(length(rd.xz), 1e-3), 0.05), 16.0);      // longueur de l'ombre au sol
  for (int i = 0; i < 24; i++) {
    if (float(i) >= uNbOmbres) break;
    vec4 c = uCars[i];
    vec4 cb = uCarsB[i];
    vec3 ro = vec3(sd.y - c.y, y, sd.x - c.x);
    if (length(ro.xz) > uOmbreLoin + 6.0) continue;      // OMBRES : réglable (60 m avant, fixe)
    float cy = cos(cb.y), sy = sin(cb.y);
    vec3 rl = vec3(ro.x * cy - ro.z * sy, ro.y, ro.x * sy + ro.z * cy);
    vec3 dl = vec3(rd.x * cy - rd.z * sy, rd.y, rd.x * sy + rd.z * cy);
    // >>> MAILLAGE
    if (i == 0 && uHeroShOn > 0.5) {
      vec4 sc = uHeroShMat * vec4(rl, 1.0);
      vec3 q = sc.xyz * 0.5 + 0.5;
      if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
        sh = max(sh, 1.0 - heroPCF(q));
      }
      continue;
    }
    // <<< MAILLAGE
    // OMBRES ombre douce : on remonte le rayon vers le soleil jusqu'au-dessus du pavillon, au plus près de la silhouette arrondie ;
    // la pénombre s'élargit avec la distance (plus de boîte à bords francs)
    if (length(rl.xz) > Lo + 3.2 || rl.y > 1.4) continue;
    // marche vers le soleil à pas adaptés (petits près de la tôle : les roues, fines, ne passent pas entre deux pas)
    float tMax = (1.55 - rl.y) / max(dl.y, 0.02), res = 1.0, t = 0.02;
    for (int k = 0; k < 28; k++) {
      float h = sdAutoOmbre(rl + dl * t, cb.w, cb.x - 1.24);
      res = min(res, h / (0.015 + 0.05 * t));
      if (res < -0.3 || t > tMax) break;
      t += clamp(h, 0.03, 0.45);
    }
    float fondu = 1.0 - smoothstep(uOmbreLoin * 0.8, uOmbreLoin, length(ro.xz));      // pas de coupure franche au bout de la distance
    sh = max(sh, (1.0 - smoothstep(0.0, 1.0, res)) * fondu);
  }
  return sh;
}
// >>> CASSE hors de la chaussée (promenade, plage, trottoir), seule la voiture du joueur porte une ombre : même calcul, pour elle seule.
// uCasse : hauteur de la voiture du joueur, 1 si elle est hors chaussée, 0, 0. y : hauteur du point éclairé.
uniform vec4 uCasse;
float heroShadow(vec2 sd, float y, vec2 sunL, float tanEl){
  vec4 c = uCars[0];
  vec4 cb = uCarsB[0];
  vec3 ro = vec3(sd.y - c.y, y - uCasse.x, sd.x - c.x);
  if (uCasse.y < 0.5 || abs(ro.z) > 16.0 || abs(ro.x) > 12.0) return 0.0;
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
  // assombrissement de contact sous la caisse
  vec2 q2 = abs(rl.xz) - vec2(c.w - 0.25, c.z - 0.25);
  float dd = length(max(q2, 0.0)) + min(max(q2.x, q2.y), 0.0);
  float ao = (1.0 - smoothstep(-0.30, 1.05, dd)) * (1.0 - smoothstep(0.0, 0.6, abs(ro.y)));
  return max(sh, ao * 0.9);
}
// <<< CASSE
// Assombrissement de contact sous les véhicules.
float carContact(vec2 sd){
  float ao = 0.0;
  for (int i = 0; i < 24; i++) {
    if (float(i) >= uNbOmbres) break;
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
