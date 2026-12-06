// Voiture du joueur en vrai maillage (construit en code dans Blender, pièce par pièce). Le rendu reste le nôtre :
// une matière par numéro, reflets pris dans le cube d'environnement, bandes calculées, vitres en transparence.
import { HEAD, COMMON } from './sh_common.js';
// >>> DÉTAIL outils d'habillage partagés avec les voitures tracées au rayon : dessous de caisse en relief, verre brisé
import { DETAIL_GLSL } from './sh_car.js';
// <<< DÉTAIL

// Numéros de matière, dans l'ordre de carmesh.js :
// 0 paint, 1 chrome, 2 glass, 3 rubber, 4 black, 5 lens_red, 6 lens_clear, 7 lens_amber, 8 reflector, 9 leather,
// 10 interior_dark, 11 wheel_metal, 12 brake, 13 under, 14 wood, 15 dial

export const CARMESH_VS = HEAD + `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
layout(location = 2) in vec2 aMg;      // matière + 32 × groupe ; occlusion ambiante cuite
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec4 uRoue;      // pivot de la roue, 1 si c'est une roue
uniform vec2 uSpin;      // angle de roulement, angle de braquage
// dégâts, mêmes uniformes que les voitures tracées au rayon (posés par crash.carUniforms)
uniform float uDmgOn;
uniform vec4 uDents[12];  // enfoncements : position locale, profondeur (MAX_DENTS dans crash.js)
uniform vec4 uDentR[3];   // leur étalement (1 / m²), quatre par vecteur
uniform float uDentN;     // groupes de quatre utilisés
uniform vec4 uOuvre;      // portes déverrouillées (angle, rad) gauche, droite ; capot levé (angle)
uniform vec4 uCrush;     // raccourcissement avant, arrière ; décalage du choc avant, arrière (-1 gauche … 1 droite)
uniform vec4 uCrush2;    // pavillon affaissé, capot gondolé, coffre gondolé
uniform vec4 uWheel;     // roue pliée : AVG, AVD, ARG, ARD
uniform vec4 uCrashC;    // pare-chocs arrière (0 en place, 0 à 1 il pend, 2 arraché), vitres (1 étoilées, 2 tombées), feux arrière cassés, pare-chocs avant
uniform vec4 uCrashD;    // feux de détresse, côté du pare-chocs avant qui pend, côté de l'arrière
out float vDmg;
out float vOuvert;       // pièce ouverte : -1 / 1 porte gauche / droite, 2 capot, 0 sinon
out vec3 vDehors;        // pièce ouverte : sa face extérieure regarde par là (repère de la voiture)
out vec3 vLocal;
out vec3 vNrm;
out vec3 vWorld;
out vec2 vMg;
void main(){
  vec3 p = aPos, n = aNrm;
  float grp = floor(aMg.x / 32.0 + 0.01);
  float dmg = 0.0;
  bool roue = uRoue.w > 0.5, casse = uDmgOn > 0.5;
  if (roue) {
    float c = cos(uSpin.x), s = sin(uSpin.x);
    p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c);
    n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
    c = cos(uSpin.y); s = sin(uSpin.y);
    p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c);
    n.xz = vec2(n.x * c + n.z * s, -n.x * s + n.z * c);
    if (casse) {
      // roue pliée : elle braque de travers et se couche ; les roues avant reculent avec le nez écrasé
      bool avant = uRoue.z > 0.0;
      float cote = sign(uRoue.x);
      float wb = avant ? (uRoue.x < 0.0 ? uWheel.x : uWheel.y) : (uRoue.x < 0.0 ? uWheel.z : uWheel.w);
      if (wb > 0.0) {
        float a1 = wb * 0.42 * cote, a2 = wb * 0.30 * cote;
        c = cos(a1); s = sin(a1);
        p.xz = vec2(p.x * c + p.z * s, -p.x * s + p.z * c); n.xz = vec2(n.x * c + n.z * s, -n.x * s + n.z * c);
        c = cos(a2); s = sin(a2);
        p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c); n.xy = vec2(n.x * c - n.y * s, n.x * s + n.y * c);
      }
      if (avant) p.z -= uCrush.x * clamp(1.0 + uCrush.z * cote * 0.66, 0.30, 1.0) * 0.24;
    }
    p += uRoue.xyz;
  } else if (casse) {
    // zones de froissement : l'avant et l'arrière se raccourcissent en accordéon, le pavillon s'affaisse
    const float ZF = 1.10, LF = 1.25, ZR = -1.68, LR = 0.66;
    float cf = uCrush.x * clamp(1.0 + uCrush.z * p.x * 0.8, 0.30, 1.0), cr = uCrush.y * clamp(1.0 + uCrush.w * p.x * 0.8, 0.30, 1.0);
    float pli = sin(p.z * 19.0 + p.x * 3.0 + 2.2 * sin(p.x * 5.0 + p.y * 3.0) + 1.3 * sin(p.z * 6.3));
    if (p.z > ZF && cf > 0.0) {
      float t = (p.z - ZF) / LF;
      p.z = ZF + (p.z - ZF) * (LF - min(cf, LF * 0.62)) / LF;
      p.y += cf * 0.16 * t * (0.45 + 0.55 * pli) * smoothstep(0.60, 0.86, p.y);
      p.x += sign(p.x) * cf * 0.07 * t * (0.5 + 0.5 * sin(p.z * 17.0 + p.y * 9.0)) * smoothstep(0.55, 0.92, abs(p.x));
      n = normalize(n + vec3(0.0, 0.0, 1.0) * pli * cf * 1.4 * t);
      dmg += cf * 2.6 * smoothstep(0.0, 0.5, t);
    } else if (p.z < ZR && cr > 0.0) {
      float t = (ZR - p.z) / LR;
      p.z = ZR + (p.z - ZR) * (LR - min(cr, LR * 0.60)) / LR;
      p.y += cr * 0.14 * t * (0.45 + 0.55 * pli) * smoothstep(0.60, 0.86, p.y);
      n = normalize(n - vec3(0.0, 0.0, 1.0) * pli * cr * 1.6 * t);
      dmg += cr * 3.2 * smoothstep(0.0, 0.5, t);
    }
    if (uCrush2.x > 0.0 && p.y > 0.86) {
      float t = smoothstep(0.86, 1.25, p.y);
      p.y = 0.86 + (p.y - 0.86) * (0.46 - min(uCrush2.x, 0.30)) / 0.46;
      p.x += sign(p.x) * uCrush2.x * 0.10 * t * (0.5 + 0.5 * sin(p.z * 9.0));
      dmg += uCrush2.x * 3.0 * t;
    }
    // capot et coffre qui gondolent
    float haut = smoothstep(0.74, 0.86, p.y) * (1.0 - smoothstep(0.55, 0.95, abs(p.x)));
    float gond = haut * (uCrush2.y * 0.085 * exp(-pow((p.z - 1.55) / 0.26, 2.0)) + uCrush2.z * 0.065 * exp(-pow((p.z + 1.95) / 0.22, 2.0)));
    p.y += gond; dmg += gond * 6.0;
    // les enfoncements : la tôle recule vers le cœur de la caisse, en plis irréguliers, et la normale suit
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
    // pare-chocs qui pend d'un côté avant de tomber
    if (grp > 0.5 && grp < 2.5) {
      float hg = grp < 1.5 ? uCrashC.w : uCrashC.x, sd = 0.5 + 0.5 * p.x * (grp < 1.5 ? uCrashD.y : uCrashD.z) / 0.96;
      if (hg > 0.0 && hg < 1.5) { p.y -= hg * 0.30 * sd; p.z += (grp < 1.5 ? 1.0 : -1.0) * hg * 0.06 * sd; }
    }
  }
  // portes et capot déverrouillés : la pièce pivote sur sa charnière (porte : à l'avant ; capot : au pied du pare-brise, le nez se lève)
  float ouv = 0.0;
  vDehors = vec3(0.0, 1.0, 0.0);
  if (casse && grp > 4.5 && grp < 5.5 && uOuvre.z > 0.0) {
    float c = cos(uOuvre.z), s = sin(uOuvre.z);
    vec2 q = vec2(p.y - 0.84, p.z - 1.00);
    p.y = 0.84 + q.x * c + q.y * s; p.z = 1.00 - q.x * s + q.y * c;
    n.yz = vec2(n.y * c + n.z * s, -n.y * s + n.z * c);
    ouv = 2.0; vDehors = vec3(0.0, c, -s);
  } else if (casse && grp > 6.5 && grp < 8.5) {
    float sd = grp < 7.5 ? -1.0 : 1.0, a = grp < 7.5 ? uOuvre.x : uOuvre.y;
    if (a > 0.0) {
      float c = cos(a), s = sin(a);
      vec2 q = vec2(p.x - sd * 0.88, p.z - 0.72);
      p.x = sd * 0.88 + q.x * c - q.y * s * sd; p.z = 0.72 + q.y * c + q.x * s * sd;
      n.xz = vec2(n.x * c - n.z * s * sd, n.z * c + n.x * s * sd);
      ouv = sd; vDehors = vec3(sd * c, 0.0, s);
    }
  }
  vOuvert = ouv;
  vDmg = min(dmg, 1.0);
  vLocal = p;
  vNrm = n;
  vMg = aMg;
  vWorld = uCarPos + uCarRot * p;
  gl_Position = uViewProj * vec4(vWorld, 1.0);
  // pare-chocs arraché : ses triangles sortent de l'image
  if (uDmgOn > 0.5 && ((grp == 1.0 && uCrashC.w > 1.5) || (grp == 2.0 && uCrashC.x > 1.5))) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const CARMESH_FS = HEAD + COMMON + `
in vec3 vLocal;
in vec3 vNrm;
in vec3 vWorld;
in vec2 vMg;
uniform mat3 uCarRot;
uniform vec4 uCarRoad;    // s, d, cap de la route, angle des roues
uniform vec4 uCarState;   // frein, braquage, vitesse, 1 = voiture du joueur
uniform vec3 uPaint;
uniform vec3 uPaint2;
uniform highp samplerCube uEnv;
uniform float uEnvOn;
uniform float uPass;      // 0 : pièces opaques ; 1 : vitres et verres, en transparence
uniform vec4 uRoue;
uniform float uDmgOn;
uniform vec4 uCrashC;
uniform vec4 uCrashD;
in float vDmg;
in float vOuvert;
in vec3 vDehors;
uniform vec4 uGlass;      // chaque vitre (0 intacte, 1 étoilée, 2 tombée) : pare-brise, lunette, côté gauche, côté droit
uniform highp sampler2DShadow uShadow;   // la voiture vue du soleil, dans son propre repère
uniform mat4 uShadowMat;
uniform float uShadowOn;
out vec4 o;
// >>> DÉTAIL
uniform vec4 uDents[12];  // le premier enfoncement sert seulement à varier le dessin du verre brisé d'un accident à l'autre
${DETAIL_GLSL}
// <<< DÉTAIL

// Ombre que la voiture porte sur elle-même : le pavillon sur le coffre, le becquet, les rétroviseurs, l'habitacle.
float ombrePropre(vec3 p, vec3 n){
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc = uShadowMat * vec4(p + n * 0.016, 1.0);
  vec3 q = sc.xyz * 0.5 + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
  float t = 1.5 / 1024.0, z = q.z - 0.0016;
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
  vec3 sol = mix(vec3(0.045, 0.040, 0.036), hazeColor(R), smoothstep(-0.05, 0.0, R.y) * 0.6);
  return R.y > 0.0 ? skyBase(R) : sol;
}
vec3 doux(vec3 e, float k){ return e / (1.0 + k * max(e.r, max(e.g, e.b))); }

void main(){
  gLumLoc = lampes(uCarRoad.xy, 1.0, vec3(0.0, 1.0, 0.0)) * 0.45;      // HEURE : la voiture passe sous les lampadaires
  vec3 p = vLocal;
  // >>> DÉTAIL taille d'un pixel sur la surface, pour l'anticrénelage des motifs
  { vec3 fw = fwidth(vLocal); gPx = 0.5 * (fw.x + fw.y + fw.z) + 1e-5; }
  // <<< DÉTAIL
  float m = floor(mod(vMg.x + 0.5, 32.0));      // (arrondi avant le modulo : 224 interpolé en 223,9999 restait de la peinture)
  float ao = vMg.y;
  vec3 n = normalize(vNrm);
  // tôle froissée : dans les zones touchées, la surface prend des facettes vives (la normale vient de la forme déformée)
  if (vDmg > 0.03) {
    vec3 nf = normalize(cross(dFdx(vLocal), dFdy(vLocal)));
    if (dot(nf, n) < 0.0) nf = -nf;
    n = normalize(mix(n, nf, smoothstep(0.06, 0.60, vDmg) * 0.38));      // TÔLE : des facettes discrètes ; à 0,85 chaque triangle du maillage ressortait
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
  // >>> DÉTAIL même calcul, mais les deux ombres sont gardées à part : le dessous de caisse s'en sert sans l'occlusion cuite (elle le noircit)
  float visD = vis * (uShadowOn > 0.5 ? ombrePropre(p, n) : 1.0);
  vis = uShadowOn > 0.5 ? visD * smoothstep(0.02, 0.22, ao) : vis * smoothstep(0.10, 0.50, ao);   // ombre propre ; sans elle, le soleil n'entre pas dans les creux
  // <<< DÉTAIL
  float ndl = max(dot(nW, uSunDir), 0.0);
  float rs = max(dot(R, uSunDir), 0.0);
  float sunSpec = pow(rs, 900.0) * 55.0 + pow(rs, 60.0) * 1.1;
  vec3 sun = SUN_E * ndl * vis;
  vec3 amb = ambient(nW) * ao;
  float aoR = mix(0.30, 1.0, ao);
  vec3 col;
  float alpha = 0.0;

  if (m < 0.5) {
    // peinture vernie : deux bandes crème, paillettes, poussière en bas de caisse
    float up = smoothstep(0.28, 0.55, n.y);
    float st = smoothstep(0.070, 0.082, ax) * (1.0 - smoothstep(0.298, 0.310, ax)) * up;
    float pin = max(1.0 - smoothstep(0.003, 0.007, abs(ax - 0.048)), 1.0 - smoothstep(0.003, 0.007, abs(ax - 0.332))) * up;
    vec3 alb = mix(uPaint, uPaint2, max(st, pin * 0.9));
    float dust = smoothstep(0.62, 0.24, p.y) * (0.45 + 0.55 * vnoise(vec2(p.z * 5.0, p.y * 9.0))) * 0.40;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), dust * 0.55);
    float F = 0.055 + 0.945 * pow(1.0 - ndv, 5.0);
    vec3 dif = alb * (sun + amb) * (0.72 + 0.28 * ndv);
    vec3 e1 = doux(envAt(R, 1.0), 0.28);
    col = dif + e1 * F * aoR * 1.15 + SUN_E * sunSpec * vis;
    vec3 fc = floor(p * 380.0);
    float fk = hash21(fc.xz + fc.y * 17.0);
    vec3 fn = normalize(nW + (hash32(fc.xz + fc.y * 5.0) - 0.5) * 0.55);
    float flake = step(0.955, fk) * pow(max(dot(fn, normalize(V + uSunDir)), 0.0), 26.0);
    col += SUN_E * flake * 0.9 * vis * (1.0 - st) * (1.0 - smoothstep(0.0025, 0.0060, fwidth(p.x) + fwidth(p.z)));
    // TÔLE abîmée (les plaques sombres en mosaïque faisaient un camouflage en pixels) : le vernis se ternit par larges plages douces,
    // de fines rayures allongées mettent l'apprêt à nu, quelques éclats de métal au plus fort du choc
    float dg = smoothstep(0.08, 0.60, vDmg);
    float plage = vnoise(vec2(p.z * 2.3 + p.y * 1.1, p.x * 2.1 - p.y * 1.7)) * 0.6 + vnoise(vec2(p.z * 5.1 - p.y * 2.0, p.x * 4.7 + p.y * 3.1) + 9.0) * 0.4;
    float terne = dg * (0.40 + 0.60 * smoothstep(0.30, 0.70, plage));
    vec3 mat = alb * (sun + amb) * 0.80 + doux(envAt(R, 4.0), 0.5) * 0.05 * aoR;        // peinture sans vernis : plus de reflet net
    col = mix(col, mat, terne * 0.85);
    vec3 nu = vec3(0.30, 0.30, 0.31) * (sun + amb) + envAt(R, 3.0) * 0.16 * aoR;
    float ry = vnoise(vec2(p.z * 3.5 + p.y * 6.0, p.y * 70.0 + p.x * 45.0)) * 0.7 + vnoise(vec2(p.z * 9.0, p.y * 120.0 - p.x * 80.0) + 3.0) * 0.3;
    col = mix(col, nu, smoothstep(0.71, 0.81, ry) * dg * 0.55);
    float eclat = smoothstep(0.80, 0.90, vnoise(vec2(p.z * 47.0 + p.y * 21.0, p.x * 43.0 - p.y * 29.0))) * smoothstep(0.45, 0.85, vDmg);
    col = mix(col, nu * 1.25, eclat * 0.8);
    // >>> CRASH bandes rayées là où la tôle a frotté ; dessous du capot levé, intérieur d'une porte ouverte
    if (uDmgOn > 0.5) col = rayer(col, p, sun + amb, envAt(R, 2.0) * aoR);
    // pièce ouverte vue de son côté intérieur (le côté de la tôle d'où l'on regarde, la pièce étant plane) : garniture sombre
    if (vOuvert != 0.0 && dot(V * uCarRot, vDehors) < 0.0) col = vec3(0.032, 0.030, 0.028) * (sun + amb) * (0.85 + 0.3 * vnoise(vec2(p.z * 5.0, p.y * 5.0))) * 0.8 + envAt(R, 3.0) * 0.03 * aoR;
    // <<< CRASH
  } else if (m < 1.5) {
    // chrome
    col = envAt(R, 0.0) * 0.86 * aoR + SUN_E * sunSpec * vis;
  } else if (m < 2.5 || (m > 5.5 && m < 6.5)) {
    // vitres teintées et verres de phare : reflet ajouté, ce qui est derrière assombri
    float Fg = 0.085 + 0.915 * pow(1.0 - ndv, 5.0);
    vec3 e0 = envAt(R, 0.0);
    e0 = e0 * e0 / (e0 + vec3(0.75));
    col = e0 * Fg + SUN_E * sunSpec * vis * 0.6;
    alpha = (1.0 - Fg) * (m < 2.5 ? 0.60 : 0.90);
    bool latV = abs(n.x) > 0.55 || (vOuvert != 0.0 && abs(vOuvert) < 1.5);                 // une porte ouverte garde sa vitre de côté
    float gv = latV ? (p.x < 0.0 ? uGlass.z : uGlass.w) : (p.z > 0.0 ? uGlass.x : uGlass.y);   // chaque vitre a son état
    if (m < 2.5 && uDmgOn > 0.5 && gv > 1.5 && latV) { col = vec3(0.0); alpha = 1.0; }      // vitres latérales tombées
    else if (m < 2.5 && uDmgOn > 0.5 && gv > 0.5) {
      // vitre étoilée
      // >>> DÉTAIL (remplace le pavage régulier) une toile de fêlures autour d'un point de choc, du verre pilé, un trou par où l'on voit vraiment à travers
      bool lat = latV;
      vec2 uv = lat ? vec2(p.z - (p.z > -0.30 ? 0.15 : -0.75), p.y - 1.06) : (p.z > 0.0 ? vec2(p.x, (p.y - 1.06) * 1.9) : vec2(p.x, p.z + 1.20));
      float trouV, grV = 0.31 + (lat ? 0.37 + 0.11 * sign(p.x) : (p.z > 0.0 ? 0.0 : 0.71)) + fract(uDents[0].x * 3.1 + uDents[0].z * 1.7);
      float crack = (lat ? verrePile(uv, grV, trouV) : verreBrise(uv, grV, trouV)) * (1.0 - trouV);
      col = mix(col, vec3(0.80, 0.86, 0.84) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.62 + SUN_E * pow(rs, 14.0) * 0.5 * vis, crack) * (1.0 - trouV);
      alpha = mix(alpha * (1.0 - crack), 1.0, trouV);
      // <<< DÉTAIL
    }
    // phare cassé : la glace a volé en éclats, il en reste quelques-uns dans le cerclage
    if (m > 5.5 && uDmgOn > 0.5 && p.z > 1.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) {
      float ec = hash21(floor(p.xy * 70.0));
      col = vec3(0.02) * (ambient(nW) + SUN_E * ndl * vis) + e0 * Fg * step(0.72, ec);
      alpha = step(0.72, ec) * 0.9;
    }
  } else if (m < 3.5) {
    // gomme
    float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    col = vec3(0.017, 0.017, 0.018) * (sun + amb) + envAt(R, 4.0) * 0.05 * F * aoR;
  } else if (m < 4.5) {
    // plastique et peinture noirs
    float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    col = vec3(0.013, 0.013, 0.014) * (sun + amb) + doux(envAt(R, 3.0), 0.3) * 0.30 * F * aoR + SUN_E * sunSpec * vis * 0.05;
  } else if (m < 5.5) {
    // verre rouge des feux arrière : s'allume au freinage
    col = vec3(0.19, 0.010, 0.010) * (ambient(nW) + SUN_E * (0.25 + ndl * vis));
    float feu = step(p.z, -2.10) * step(ax, 0.75);
    col += vec3(1.0, 0.045, 0.02) * (0.015 + 0.9 * uCielK.z + 5.5 * uCarState.x) * feu;
    col += doux(envAt(R, 0.0), 0.3) * (0.02 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.6;
    if (feu > 0.5 && uDmgOn > 0.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 1.0 : 2.0)), 2.0) > 0.5)
      col = vec3(0.020, 0.012, 0.012) * (ambient(nW) + SUN_E * ndl) * (0.5 + 0.8 * hash21(floor(p.xy * 60.0)));
  } else if (m < 7.5) {
    // verre ambré
    col = vec3(0.55, 0.19, 0.012) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.55 + doux(envAt(R, 0.0), 0.3) * (0.03 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.5;
  } else if (m < 8.5) {
    // bol de réflecteur ; phare cassé : noirci, éteint
    col = envAt(R, 2.0) * 0.72 * aoR + vec3(0.90, 0.84, 0.70) * 0.22 + SUN_E * sunSpec * vis * 0.3;
    if (p.z > 1.5) col += vec3(1.0, 0.94, 0.80) * 6.0 * uCielK.z;      // HEURE : phares allumés la nuit
    if (uDmgOn > 0.5 && p.z > 1.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) col = vec3(0.012) * (sun + amb) + envAt(R, 3.0) * 0.06 * aoR;
  } else if (m < 9.5) {
    // cuir fauve
    col = vec3(0.30, 0.165, 0.075) * (sun + amb) + envAt(R, 4.0) * 0.045 * pow(1.0 - ndv, 3.0) * aoR;
  } else if (m < 10.5) {
    col = vec3(0.028, 0.026, 0.025) * (sun + amb);
  } else if (m < 11.5) {
    // alliage des jantes
    col = vec3(0.34, 0.34, 0.35) * (sun + amb) * 0.55 + doux(envAt(R, 2.0), 0.2) * 0.55 * aoR + SUN_E * sunSpec * vis * 0.45;
  } else if (m < 12.5) {
    col = vec3(0.15, 0.145, 0.14) * (sun + amb) + envAt(R, 3.0) * 0.10 * aoR;
  } else if (m < 13.5) {
    col = vec3(0.010, 0.010, 0.010) * (sun + amb);
    // >>> DÉTAIL le dessous n'est plus une dalle noire : ligne d'échappement et silencieux, arbre de transmission, pont, longerons, carter,
    // réservoir, dessinés en relief sur le plancher ; passages de roue en tôle poussiéreuse. Sur le toit ou en plein vol, il est éclairé.
    if (uRoue.w < 0.5) {
      if (n.y < -0.5 && p.y < 0.33) col = dessousCaisse(p.xz, uCarRot, V, visD, uPaint);
      else col = vec3(0.034, 0.031, 0.028) * (0.6 + 0.8 * vnoise(vec2(p.z * 14.0, p.y * 14.0 + p.x * 9.0))) * (SUN_E * ndl * visD + ambient(nW) * mix(0.35, 1.0, ao));
      col *= mix(0.14, 1.0, max(smoothstep(-0.55, 0.15, nW.y), smoothstep(0.35, 1.30, vWorld.y)));       // sombre seulement tourné vers le sol et près de lui
    }
    // <<< DÉTAIL
  } else if (m < 14.5) {
    // bois verni
    float F = 0.05 + 0.95 * pow(1.0 - ndv, 5.0);
    col = vec3(0.20, 0.075, 0.026) * (sun + amb) + envAt(R, 1.0) * F * 0.5 * aoR;
  } else {
    col = vec3(0.62, 0.60, 0.52) * (sun + amb) * 0.7;
  }
  // roue qui tourne vite : les branches se fondent
  if (uRoue.w > 0.5 && m > 0.5 && (m < 1.5 || m > 10.5) && m < 12.5) {
    vec3 moyen = vec3(0.105, 0.105, 0.110) * (ambient(nW) + SUN_E * ndl * vis) + envAt(R, 4.0) * 0.22;
    col = mix(col, moyen, sat((uCarState.z - 6.0) / 24.0) * 0.62);
  }
  vec3 fin = applyHaze(col, rdW, length(vWorld - uCam));
  if (uPass > 0.5) o = vec4(enc(fin, 0.0).rgb, alpha);
  else o = enc(fin, 0.0);
}
`;

export const CARMESH_DEPTH_FS = HEAD + `
void main(){}
`;
