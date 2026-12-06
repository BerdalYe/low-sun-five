// Voiture tracée au rayon dans sa boîte englobante : un coupé fastback original.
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

// >>> DÉTAIL outils d'habillage communs aux voitures tracées au rayon et à la voiture du joueur (sh_carmesh.js les importe) :
// traits et rayures anticrénelés, dessous de caisse en relief, verre brisé. Tout se calcule au point touché, rien dans la forme.
export const DETAIL_GLSL = `
float gPx = 0.002;        // taille d'un pixel sur la surface touchée (m) : les motifs plus fins que lui s'effacent au lieu de scintiller
// trait fin de demi-largeur w autour de d = 0, bord adouci sur un pixel
float trait(float d, float w){ return sat((w - abs(d)) / gPx + 0.5) * min(1.0, 2.0 * w / gPx); }
// bord net : 1 du côté d > 0
float bord(float d){ return sat(d / gPx + 0.5); }
// rayures de période 1 en x (pas : la période en mètres, plein : la part pleine), fondues en leur moyenne quand le pixel les dépasse
float raies(float x, float plein, float pas){
  float f = gPx / pas;
  return mix(sat((plein * 0.5 - abs(fract(x) - 0.5)) / f + 0.5), plein, sat(f * 2.2 - 0.5));
}
float sdR2(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float sdSeg2(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * sat(dot(pa, ba) / dot(ba, ba))); }
float rondH(float d, float r){ return sqrt(max(r * r - d * d, 0.0)); }

// Dessous de caisse : q = (x, z) dans le repère de la voiture. Rend la hauteur (m) de ce qui dépasse du plancher.
// mat : 0 plancher, 1 longerons, traverses et suspension, 2 échappement, 3 fonte (carter, boîte, pont), 4 acier nu (arbre, barres), 5 réservoir.
float dessousH(vec2 q, out float mat){
  float ax = abs(q.x), z = q.y, h, k, d;
  mat = 0.0;
  // tôle de plancher emboutie : nervures sous les pieds
  h = 0.0035 * (0.5 + 0.5 * cos(ax * 90.0)) * smoothstep(0.13, 0.18, ax) * smoothstep(0.47, 0.42, ax) * smoothstep(0.95, 0.80, abs(z + 0.05));
  // longerons, de bout en bout
  k = 0.034 * smoothstep(0.052, 0.040, abs(ax - 0.52)) * smoothstep(2.20, 2.12, abs(z));
  if (k > h) { h = k; mat = 1.0; }
  // traverses
  d = min(min(abs(z - 0.60), abs(z + 0.50)), min(abs(z - 2.02), abs(z + 2.08)));
  k = 0.027 * smoothstep(0.046, 0.034, d) * step(ax, 0.52);
  if (k > h) { h = k; mat = 1.0; }
  // lames de ressort du pont arrière
  k = 0.030 * smoothstep(0.034, 0.026, abs(ax - 0.635)) * step(abs(z + 1.42), 0.56);
  if (k > h) { h = k; mat = 1.0; }
  // triangles de la suspension avant
  d = min(sdSeg2(vec2(ax, z), vec2(0.52, 1.20), vec2(0.76, 1.40)), sdSeg2(vec2(ax, z), vec2(0.52, 1.60), vec2(0.76, 1.40)));
  k = 0.032 * smoothstep(0.034, 0.022, d);
  if (k > h) { h = k; mat = 1.0; }
  // réservoir, entre les longerons, derrière le pont : deux sangles le tiennent
  d = sdR2(vec2(q.x, z + 1.93), vec2(0.40, 0.21), 0.07);
  k = (0.050 + 0.004 * cos(q.x * 44.0)) * smoothstep(0.0, -0.035, d);
  if (k > h) { h = k; mat = abs(ax - 0.22) < 0.022 ? 1.0 : 5.0; }
  // carter d'huile, puis cloche d'embrayage et boîte de vitesses qui s'affine vers l'arrière
  d = sdR2(vec2(q.x, z - 1.52), vec2(0.150, 0.27), 0.05);
  k = (0.078 + 0.004 * cos(z * 70.0)) * smoothstep(0.0, -0.030, d);
  if (k > h) { h = k; mat = 3.0; }
  float lb = mix(0.075, 0.170, smoothstep(0.55, 1.22, z));
  k = (0.058 + 0.004 * cos(z * 55.0)) * sqrt(sat(1.0 - 0.75 * ax * ax / (lb * lb))) * step(ax, lb) * step(abs(z - 0.895), 0.365);
  if (k > h) { h = k; mat = 3.0; }
  // arbre de transmission et ses cardans
  if (z < 0.56 && z > -1.32) {
    float ra = 0.036 + 0.014 * (smoothstep(0.07, 0.04, abs(z - 0.47)) + smoothstep(0.07, 0.04, abs(z + 1.24)));
    k = (0.022 + rondH(q.x, ra)) * step(ax, ra);
    if (k > h) { h = k; mat = 4.0; }
  }
  // échappement double : tubes, traverse en H, silencieux, sorties qui s'écartent vers les angles arrière
  float xe = 0.215 + 0.115 * smoothstep(0.45, -0.30, z) + 0.17 * smoothstep(-1.10, -2.00, z);
  if (z < 1.66 && z > -2.36) {
    k = (0.020 + rondH(ax - xe, 0.027)) * step(abs(ax - xe), 0.027);
    if (k > h) { h = k; mat = 2.0; }
  }
  k = (0.020 + rondH(z - 0.28, 0.022)) * step(abs(z - 0.28), 0.022) * step(ax, 0.24);
  if (k > h) { h = k; mat = 2.0; }
  d = length(vec2((ax - 0.33) / 0.105, (z + 0.66) / 0.33));
  k = (0.022 + 0.062 * sqrt(sat(1.0 - d * d))) * step(d, 1.0);
  if (k > h) { h = k; mat = 2.0; }
  // pont arrière : trompettes et nez de pont
  k = (0.050 + rondH(z + 1.40, 0.046)) * step(abs(z + 1.40), 0.046) * step(ax, 0.77);
  if (k > h) { h = k; mat = 3.0; }
  d = length(vec2(q.x, z + 1.38));
  k = (0.050 + 0.85 * rondH(d, 0.135)) * step(d, 0.135);
  if (k > h) { h = k; mat = 3.0; }
  // barre de direction et barre antiroulis, à l'avant
  d = min(abs(z - 1.68), abs(z - 2.12));
  k = (0.040 + rondH(d, 0.013)) * step(d, 0.013) * step(ax, 0.72);
  if (k > h) { h = k; mat = 4.0; }
  return h;
}
// Couleur du dessous de caisse, éclairé par son relief. rot : repère de la voiture ; V : vers l'œil ; vis : soleil visible ; teinte : la peinture.
vec3 dessousCaisse(vec2 q, mat3 rot, vec3 V, float vis, vec3 teinte){
  float m0;
  float h = dessousH(q, m0);
  // pente du relief : les dérivées d'écran de la hauteur, ramenées dans le plan du plancher (une seule lecture du relief par pixel)
  vec2 qx = dFdx(q), qy = dFdy(q);
  float hx = dFdx(h), hy = dFdy(h), det = qx.x * qy.y - qx.y * qy.x;
  vec2 g = clamp(vec2(hx * qy.y - hy * qx.y, hy * qx.x - hx * qy.x) / (abs(det) < 1e-9 ? 1e-9 : det), -2.2, 2.2);
  vec3 nW = normalize(rot * vec3(-g.x, -1.0, -g.y));
  float ndl = max(dot(nW, uSunDir), 0.0);
  float sale = vnoise(q * 7.0) * 0.6 + vnoise(q * 23.0 + 5.0) * 0.4;
  vec3 alb; float lui;
  if (m0 < 0.5) { alb = mix(vec3(0.072, 0.068, 0.065), teinte * 0.60 + 0.02, smoothstep(0.60, 0.86, abs(q.x)) * 0.75); lui = 0.05; }      // brouillard de peinture sur les bords
  else if (m0 < 1.5) { alb = vec3(0.036, 0.036, 0.038); lui = 0.35; }
  else if (m0 < 2.5) { alb = mix(vec3(0.270, 0.125, 0.050), vec3(0.36, 0.35, 0.33), smoothstep(0.35, 0.65, sale)); lui = 0.25; }      // tubes rouillés par plaques
  else if (m0 < 3.5) { alb = vec3(0.290, 0.290, 0.300); lui = 0.35; }
  else if (m0 < 4.5) { alb = vec3(0.340, 0.340, 0.350); lui = 0.70; }
  else { alb = vec3(0.260, 0.265, 0.275); lui = 0.45; }
  alb = mix(alb, vec3(0.20, 0.165, 0.13), (0.08 + 0.30 * sale * sale) * (1.0 - 0.5 * lui));              // poussière de route
  alb *= 1.0 - 0.50 * smoothstep(0.52, 0.72, vnoise(q * 3.1 + 11.0)) * step(abs(q.x), 0.36);            // suintements d'huile sous la mécanique
  float creux = mix(0.45, 1.0, sat(h / 0.045));                                                         // ce qui dépasse prend plus de lumière que le fond
  vec3 col = alb * (SUN_E * ndl * vis + ambient(nW) * creux * 1.3);
  vec3 Rr = reflect(-V, nW);
  col += lui * (SUN_E * pow(max(dot(Rr, uSunDir), 0.0), 36.0) * 0.5 * vis + ambient(Rr) * 0.10 * creux);
  // de loin, le relief se fond dans sa teinte moyenne
  return mix(col, vec3(0.085, 0.080, 0.076) * (SUN_E * max(dot(normalize(rot[1]), -uSunDir), 0.0) * vis + ambient(-rot[1])), sat(gPx / 0.03 - 0.6));
}

// Verre brisé : une toile autour du point de choc (fêlures rayonnantes qui serpentent, anneaux interrompus d'un secteur à l'autre),
// du verre pilé blanchi autour de l'impact et un trou déchiqueté en son centre. u : position sur la vitre (m).
// Rend la blancheur des fêlures ; trou : 1 là où le verre est parti.
float verreBrise(vec2 u, float graine, out float trou){
  vec3 hz = hash32(vec2(graine * 57.3 + 1.7, graine * 13.1 + 4.2));
  vec2 d = u - (hz.xy - 0.5) * vec2(0.50, 0.14);
  float r = length(d) + 1e-4, a = atan(d.y, d.x + 1e-6);
  const float NA = 17.0;
  float aa = (a / 6.2832 + 0.5) * NA + 0.5 * sin(a * 3.0 + graine * 40.0);
  // fêlures rayonnantes : une sur trois file jusqu'au bord de la vitre, les autres s'arrêtent en route
  float ib = floor(aa + 0.5), hb = hash11(mod(ib, NA) * 3.7 + graine * 91.0);
  float da = abs(aa - ib + 0.34 * (vnoise(vec2(r * 11.0, mod(ib, NA) * 7.31 + graine * 5.0)) - 0.5)) * r * 6.2832 / NA;
  float lon = hb > 0.62 ? 9.0 : 0.10 + 0.42 * hb;
  float w = trait(da, 0.0010 + 0.0012 * hb) * smoothstep(lon, lon * 0.8, r);
  // anneaux : des arcs d'un rayon à l'autre, décalés d'un secteur au suivant, de plus en plus lâches en s'éloignant
  float is = mod(floor(aa), NA);
  float rc = pow(r, 0.75) * 30.0 + hash11(is * 5.1 + graine * 31.0) * 3.0;
  float dr = abs(fract(rc) - 0.5) * pow(r, 0.25) / 22.5;
  w = max(w, trait(dr, 0.0009) * step(0.42, hash21(vec2(is, floor(rc)) + graine * 7.0)) * smoothstep(0.36, 0.20, r));
  // verre pilé autour de l'impact, trou en dents de scie au centre
  float rz = 0.050 + 0.045 * hz.z;
  float rt = rz * (0.30 + 0.60 * abs(fract(aa) - 0.5) + 0.55 * vnoise(vec2(a * 2.3, graine * 3.0))) * step(0.45, fract(graine * 23.7));      // pas toujours percé
  trou = sat((rt - r) / gPx + 0.5);
  float pile = smoothstep(rz * 2.3, rz * 0.9, r);
  w = max(w, pile * (0.45 + 0.55 * vnoise(u * 310.0)));
  w = max(w, trait(r - rt, 0.0022));                               // tranche du verre au bord du trou
  return sat(w + 0.10 * exp(-r * r * 16.0));
}
// Vitre latérale en verre trempé : elle se couvre d'un réseau serré de petits dés qui la blanchit, et tombe par pans entiers.
float verrePile(vec2 u, float graine, out float trou){
  float bl = vnoise(u * 5.5 + graine * 37.0) * 0.62 + vnoise(u * 13.0 + graine * 11.0 + 5.0) * 0.26 + vnoise(u * 70.0 + 2.0) * 0.12;      // bords déchiquetés
  trou = sat((bl - 0.50) / (4.0 * gPx) + 0.5);
  vec2 w = u + 0.012 * vec2(vnoise(u * 40.0 + 3.0), vnoise(u * 40.0 + 9.0));
  float des = max(raies((w.x + 0.4 * w.y) / 0.011, 0.18, 0.011), raies((w.y - 0.3 * w.x) / 0.012, 0.18, 0.012));
  return sat(max(0.26 + 0.42 * des + 0.26 * vnoise(u * 90.0), 0.95 - abs(bl - 0.50) / 0.03));
}
// rayures de tôle qui a frotté (crash.js rayure()) : par bande, côté × hauteur, début et fin en z, force
uniform vec4 uScr[4];
float rayures(vec3 p){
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
// la bande frottée : vernis terni et apprêt gris par plages, longues rayures jusqu'au métal dans le sens du frottement
vec3 rayer(vec3 col, vec3 p, vec3 lum, vec3 env){
  float k = rayures(p);
  if (k <= 0.0) return col;
  float kk = min(1.0, k * 1.6);
  // le vernis arraché par plages : la tôle devient mate et sombre (relatif à la peinture : ça se lit au soleil comme à l'ombre)
  float plage = 0.70 + 0.30 * smoothstep(0.20, 0.45, vnoise(vec2(p.z * 2.2, p.y * 7.0)) * 0.65 + vnoise(vec2(p.z * 9.0, p.y * 26.0)) * 0.35);
  col = mix(col, col * 0.26 + vec3(0.02, 0.019, 0.018) * lum, kk * plage);
  // longues rayures jusqu'au métal, qui brillent ; quelques sillons sombres
  float fin = 1.0 - smoothstep(0.0015, 0.005, gPx);                // de loin, les traits fins se fondent en une teinte moyenne
  float r = smoothstep(0.52, 0.72, vnoise(vec2(p.z * 1.1 + p.y * 0.4, p.y * 240.0))) * smoothstep(0.15, 0.45, vnoise(vec2(p.z * 2.3 + 5.0, p.y * 17.0)));
  float sil = smoothstep(0.70, 0.85, vnoise(vec2(p.z * 0.8 - 3.0, p.y * 330.0)));
  r = mix(0.06, r, fin); sil = mix(0.08, sil, fin);
  col = mix(col, col * 1.6 + vec3(0.10, 0.10, 0.11) * lum + env * 0.30, r * kk * 0.85);
  return mix(col, col * 0.2, sil * kk * 0.7);
}
`;
// <<< DÉTAIL

export const CAR_FS = HEAD + COMMON + `
in vec3 vWorld;
uniform mat4 uViewProj;
uniform vec3 uCarPos;
uniform mat3 uCarRot;
uniform vec3 uBoxC;
uniform vec3 uBoxH;
uniform vec4 uCarRoad;    // s, d, cap de la route, angle des roues
uniform vec4 uCarState;   // frein, braquage, vitesse, 1 = voiture du joueur
uniform vec3 uPaint;
uniform vec3 uPaint2;
uniform float uStripes;
uniform vec3 uShape;
uniform highp samplerCube uEnv;
uniform float uEnvOn;
// >>> CRASH dégâts de la voiture, dans son repère : enfoncements, zones de froissement, pièces qui pendent ou arrachées
uniform float uPolice;    // POLICE : 1 = voiture de police (livrée noir et blanc, étoile sur les portières)
uniform float uOcc3d;     // OCCUPANTS : 1 = les occupants sont des personnages en volume (pietons3d), dessinés avant la voiture
uniform float uDmgOn;     // 0 : voiture intacte, rien de ce qui suit n'est lu
uniform vec4 uDents[12];  // enfoncements : position locale, profondeur (MAX_DENTS dans crash.js)
uniform vec4 uDentR[3];   // leur étalement (1 / m²), quatre par vecteur
uniform float uDentN;     // groupes de quatre utilisés (les autres sont vides : on ne les lit pas)
uniform vec4 uGlass;      // chaque vitre (0 intacte, 1 étoilée, 2 tombée) : pare-brise, lunette, côté gauche, côté droit
uniform vec4 uOuvre;      // portes déverrouillées (angle, rad) gauche, droite ; capot levé (angle)
// Les enfoncements autour de p, quatre par quatre. k : facteur sur l'étalement. Renvoie le creux total ; pente : de quoi réduire le pas.
float dents(vec3 p, float k, out float pente, out float arete) {
  float creux = 0.0; pente = 0.0; arete = 0.0;
  for (int j = 0; j < 3; j++) {
    if (float(j) >= uDentN) break;
    vec4 A = uDents[j * 4], B = uDents[j * 4 + 1], C = uDents[j * 4 + 2], D = uDents[j * 4 + 3];
    vec3 qa = p - A.xyz, qb = p - B.xyz, qc = p - C.xyz, qd = p - D.xyz;
    vec4 r = uDentR[j], dq = vec4(dot(qa, qa), dot(qb, qb), dot(qc, qc), dot(qd, qd)) * r * k, dw = vec4(A.w, B.w, C.w, D.w);
    vec4 e4 = exp(-dq * dq), bord = e4 * (1.0 - e4);
    creux += dot(dw, e4);
    pente += dot(dw * sqrt(r), 6.6 * bord);
    arete += dot(step(vec4(0.03), dw), bord);
  }
  return creux;
}
uniform vec4 uCrush;      // raccourcissement avant, arrière ; décalage du choc avant, arrière (-1 gauche … 1 droite)
uniform vec4 uCrush2;     // pavillon affaissé, capot gondolé, coffre gondolé
uniform vec4 uWheel;      // roue pliée : AVG, AVD, ARG, ARD
uniform vec4 uCrashC;     // pare-chocs arrière (0 en place, 0 à 1 il pend, 2 arraché), vitres (1 étoilées, 2 tombées), feux arrière cassés (1 gauche, 2 droit), pare-chocs avant
uniform vec4 uCrashD;     // feux de détresse, côté du pare-chocs avant qui pend, côté de l'arrière
uniform vec4 uParts;      // pièces parties : capot, coffre, portière gauche, portière droite
uniform vec4 uParts2;     // rétroviseur gauche, rétroviseur droit
uniform vec4 uWheelOff;   // roue arrachée : AVG, AVD, ARG, ARD
float gWz = 0.0, gShF = 0.0, gShR = 0.0, gStep = 1.0, gZo = 0.0, gYo = 0.0, gTrou = 0.0, gPiece = 0.0;
// <<< CRASH
float gEnvLod = 0.0;      // 0 fastback, 1 berline à coffre, 2 break ; hauteur en plus
out vec4 o;
// >>> DÉTAIL
${DETAIL_GLSL}
float gProfV = 0.0;       // OCCUPANTS : 1 sur une vitre (la profondeur écrite y est repoussée, pour laisser voir les gens en volume)
float gCarId = 0.0;       // tirage propre à la voiture : sellerie, plaque, enjoliveurs (peinture et forme ; plus uShape.z si le jeu y met un tirage par voiture)
// Plaque d'immatriculation : sept cases, des chiffres à segments tirés au hasard (aucun texte réel). u : position sur la plaque (m). Rend l'encre.
const int SEG7[10] = int[10](63, 6, 91, 79, 102, 109, 125, 7, 127, 111);
float plaqueEncre(vec2 u, float graine){
  float k = floor(u.x / 0.038 + 3.5);
  if (k < 0.0 || k > 6.0 || k == 3.0) return 0.0;
  vec2 c = vec2((fract(u.x / 0.038 + 3.5) - 0.5) * 0.038, u.y);
  int s = SEG7[int(hash21(vec2(k * 7.3 + 1.0, graine * 53.0)) * 9.99)];
  const float W = 0.0095, H = 0.019, E = 0.0030;
  float dh = abs(c.x) - W, dv = abs(abs(c.x) - W) - E, d = 1.0;
  if ((s & 1) != 0) d = min(d, max(dh, abs(c.y - H) - E));
  if ((s & 64) != 0) d = min(d, max(dh, abs(c.y) - E));
  if ((s & 8) != 0) d = min(d, max(dh, abs(c.y + H) - E));
  if ((s & (c.x > 0.0 ? 2 : 32)) != 0) d = min(d, max(dv, abs(c.y - H * 0.5) - H * 0.5));
  if ((s & (c.x > 0.0 ? 4 : 16)) != 0) d = min(d, max(dv, abs(c.y + H * 0.5) - H * 0.5));
  return sat(0.5 - d / gPx) * min(1.0, 2.5 * E / gPx);
}
// la plaque entière : fond, chiffres, liseré embouti ; trois jeux de couleurs. u : position (m) depuis son centre.
vec3 plaqueCouleur(vec2 u, vec3 lum, vec3 env){
  float kp = fract(gCarId * 11.3);
  vec3 fond = kp < 0.4 ? vec3(0.52, 0.50, 0.42) : (kp < 0.7 ? vec3(0.50, 0.37, 0.05) : vec3(0.045, 0.09, 0.20));
  vec3 encre = kp < 0.4 ? vec3(0.03, 0.07, 0.05) : (kp < 0.7 ? vec3(0.02, 0.02, 0.025) : vec3(0.55, 0.46, 0.12));
  float e = max(plaqueEncre(u, gCarId), 0.8 * trait(sdR2(u, vec2(0.143, 0.036), 0.006), 0.0022));
  return mix(fond, encre, e) * lum + env * 0.05;
}
// <<< DÉTAIL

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
  // >>> CRASH zones de froissement : l'avant et l'arrière se raccourcissent, le pavillon s'affaisse
  gWz = p.z; gStep = 1.0; gShF = 0.0; gShR = 0.0;
  if (uDmgOn > 0.5) {
    const float ZF = 1.10, LF = 1.32, ZR = -1.68, LR = 0.74;   // devant le pare-brise ; derrière la lunette et les roues arrière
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
  // épaule au-dessus de la ceinture de caisse, bas de caisse rentré, ailes renflées autour des roues, faces galbées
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
  // feux arrière en relief : lentille bombée dans un cerclage chromé
  vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
  float lrr = length(lc);
  float bez = length(vec2(lrr - 0.090, p.z + 2.368)) - 0.012;
  float lensD = (length(vec3(lc, (p.z + 2.352) * 2.4)) - 0.080) * 0.42;
  float zf = p.z - 1.40, zr = p.z + 1.42;
  // >>> CRASH les roues reculent d'un bloc, sans s'écraser avec la tôle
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
  // >>> CRASH pare-chocs qui pend d'un côté, puis arraché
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
  // >>> CRASH roue pliée : elle braque de travers et se couche
  if (uDmgOn > 0.5) {
    float wb = front ? (p.x < 0.0 ? uWheel.x : uWheel.y) : (p.x < 0.0 ? uWheel.z : uWheel.w);
    if ((front ? (p.x < 0.0 ? uWheelOff.x : uWheelOff.y) : (p.x < 0.0 ? uWheelOff.z : uWheelOff.w)) > 0.5) pw.x += 40.0;     // roue arrachée : il ne reste que le passage de roue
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
  // >>> CRASH rétroviseur arraché
  if (uDmgOn > 0.5 && (p.x < 0.0 ? uParts2.x : uParts2.y) > 0.5) mir = 1e3;
  // <<< CRASH
  if (mir < d) { d = mir; gMat = 3.0; }
  float scoop = sdBox3(vec3(ax - 0.985, p.y - 0.665, p.z + 0.87), vec3(0.045, 0.060, 0.160), 0.022);
  if (uShape.x < 0.5) d = smax(d, -scoop, 0.014);
  // >>> DÉTAIL berlines et break : quatre portes, donc une seconde poignée (le même relief, replié en z : aucun coût) ; elle suit le galbe de la hanche
  float handle = sdBox3(vec3(ax - 0.945 + 0.030 * smoothstep(0.70, 0.80, p.y) - 0.95 * hip, p.y - 0.812, uShape.x > 0.5 ? abs(p.z + 0.615) - 0.305 : p.z + 0.30), vec3(0.014, 0.011, 0.062), 0.009);
  // <<< DÉTAIL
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
  // >>> CRASH tôle enfoncée, plis des zones froissées, capot et coffre qui gondolent ; ouvertures laissées par les pièces parties
  gTrou = 0.0; gPiece = 0.0;
  if (uDmgOn > 0.5 && (uParts.x + uParts.y + uParts.z + uParts.w > 0.5 || uOuvre.x + uOuvre.y + uOuvre.z > 0.0)) {
    // capot parti : la baie moteur à nu, avec le bloc au fond ; coffre parti : la malle ouverte ; portière partie : l'habitacle béant
    float trou = 1e3;
    if (uParts.x > 0.5 || uOuvre.z > 0.0) trou = sdBox3(vec3(p.x, p.y - 1.02, p.z - 1.66), vec3(0.70, 0.34, 0.50), 0.09);
    if (uParts.y > 0.5) trou = min(trou, sdBox3(vec3(p.x, p.y - 1.04, p.z + 2.02), vec3(0.66, 0.26, 0.26), 0.08));
    if ((p.x < 0.0 ? uParts.z + uOuvre.x : uParts.w + uOuvre.y) > 0.0) trou = min(trou, sdBox3(vec3(abs(p.x) - 1.02, p.y - 0.80, p.z + 0.02), vec3(0.30, 0.42, 0.52), 0.09));
    if (-trou > d) { d = -trou; gMat = 1.0; gTrou = 1.0; }
    if (uParts.x > 0.5 || uOuvre.z > 0.0) {
      float bloc = min(sdBox3(vec3(p.x, p.y - 0.70, p.z - 1.62), vec3(0.30, 0.10, 0.28), 0.04), sdBox3(vec3(abs(p.x) - 0.47, p.y - 0.72, p.z - 1.50), vec3(0.07, 0.07, 0.16), 0.05));
      // >>> DÉTAIL moteur à nu : filtre à air rond et deux cache-culbuteurs en relief (évalués seulement quand le capot est parti)
      bloc = min(bloc, max(length(vec2(p.x, p.z - 1.60)) - 0.165, abs(p.y - 0.835) - 0.034) - 0.008);
      bloc = min(bloc, sdBox3(vec3(abs(p.x) - 0.215, p.y - 0.812, p.z - 1.62), vec3(0.050, 0.030, 0.240), 0.022));
      // <<< DÉTAIL
      if (bloc < d) { d = bloc; gMat = 3.0; gTrou = 0.0; }
    }
    // portes et capot déverrouillés : la pièce, en dalle, pivote sur sa charnière (porte : à l'avant ; capot : au pied du pare-brise)
    float aP = p.x < 0.0 ? uOuvre.x : uOuvre.y;
    if (aP > 0.0) {
      float sd = sign(p.x), c = cos(aP), s = sin(aP);
      vec2 q = vec2(p.x - sd * 0.92, p.z - 0.70);
      vec2 f = vec2(q.x * c + q.y * s * sd, q.y * c - q.x * s * sd);          // le point dans le repère de la porte fermée
      float porte = sdBox3(vec3(f.x, p.y - 0.615, f.y + 0.56), vec3(0.028, 0.315, 0.56), 0.018);
      if (porte < d) { d = porte; gMat = 1.0; gTrou = 0.0; gPiece = sd; }
    }
    if (uOuvre.z > 0.0) {
      float c = cos(uOuvre.z), s = sin(uOuvre.z);
      vec2 q = vec2(p.y - 0.86, p.z - 1.00);
      vec2 f = vec2(q.x * c - q.y * s, q.x * s + q.y * c);
      float capot = sdBox3(vec3(p.x, f.x - 0.012, f.y - 0.585), vec3(0.76, 0.022, 0.585), 0.02);
      if (capot < d) { d = capot; gMat = 1.0; gTrou = 0.0; gPiece = 2.0; }
    }
  }
  // loin de la tôle, pas besoin du détail des dégâts : on retire seulement ce que les plis et le capot soulevé peuvent ajouter,
  // AVANT de réduire le pas (sinon une fausse coque apparaît autour des zones froissées)
  if (uDmgOn > 0.5 && d > 0.18) d = (d - 0.07 * (uCrush2.y + uCrush2.z) - 0.035) * gStep;
  else if (uDmgOn > 0.5) {
    // une cuvette de tôle : fond plat, bord franc (même loi que la forme de collision, pour que les caisses s'emboîtent)
    float pente, arD;
    float creux = dents(p, 1.0, pente, arD);
    // plis à arêtes vives : en travers des zones froissées, en facettes dans les cuvettes. Ce sont eux qui cassent les reflets.
    float zf2 = smoothstep(1.10, 1.36, p.z) * uCrush.x, zr2 = smoothstep(-1.68, -1.90, p.z) * uCrush.y * 1.6, fr = zf2 + zr2;
    // des plis irréguliers : espacement et relief changent d'un endroit à l'autre, comme de la tôle chiffonnée et non un soufflet
    float pli = abs(fract(p.z * 3.0 + 0.85 * sin(p.x * 2.3 + p.y * 3.7 + 1.3) + 0.45 * sin(p.z * 7.1 + p.x * 5.0)) - 0.5) * 2.0;
    float relief = 0.55 + 0.45 * abs(sin(p.x * 2.9 + p.z * 1.7 + p.y * 2.1));
    float pli3 = abs(fract((p.z + p.y * 0.9) * 2.1 + 0.4 * sin(p.x * 3.3)) - 0.5) * 2.0;
    float pli2 = abs(fract((p.x * 0.8 + p.y) * 2.3 + 0.31 * sin(p.z * 5.0)) - 0.5) * 2.0;
    d += creux * (0.80 + 0.20 * pli2) + min(fr, 0.6) * (0.045 * relief * (pli - 0.5) + 0.022 * (pli3 - 0.5) + 0.012 * (pli2 - 0.5)) + min(creux * 4.0, 1.0) * 0.016 * (pli - 0.5);
    float top = smoothstep(0.74, 0.86, p.y) * (1.0 - smoothstep(0.55, 0.95, abs(p.x)));
    d -= top * (uCrush2.y * 0.070 * exp(-pow((p.z - 1.55) / 0.26, 2.0)) + uCrush2.z * 0.060 * exp(-pow((p.z + 1.95) / 0.22, 2.0)));
    // pas de marche réduit seulement là où la tôle est déformée, à la mesure de sa pente : ailleurs la distance reste exacte
    d *= gStep / (1.0 + pente + 1.3 * creux + 2.2 * fr + 0.4 * (uCrush2.y + uCrush2.z) * top);
  }
  // <<< CRASH
  return d * 0.9;
}
vec3 calcNormal(vec3 p){
  const vec2 e = vec2(0.0022, -0.0022);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

// Ce que la carrosserie reflète : ciel, sol, immeubles à gauche, palmiers à droite, qui défilent avec la route.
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
    // couronnes de palmiers qui glissent sur le toit, la lunette et les ailes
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
  // plage arrière
  if (rd.y < -0.01) {
    float th = (0.925 - p.y) / rd.y;
    vec3 q = p + rd * th;
    if (th > 0.0 && q.z > -1.66 && q.z < -0.96 && abs(q.x) < 0.66) return vec3(0.060, 0.058, 0.055) * (0.7 + 0.5 * smoothstep(-1.66, -0.96, q.z));
  }
  // dossier de la banquette
  float tb = (-0.96 - p.z) / rd.z;
  if (tb > 0.0) {
    vec3 q = p + rd * tb;
    if (q.y < 0.985 - 0.04 * smoothstep(0.3, 0.6, abs(q.x))) return vec3(0.17, 0.105, 0.060) * (0.22 + 0.50 * smoothstep(0.55, 0.985, q.y)) * (0.86 + 0.14 * step(0.5, fract(q.x * 6.0)));
  }
  // au-delà : pare-brise clair, sièges avant, appuie-tête et conducteur en silhouette
  vec3 col = dark;
  float den = rd.y + 0.62 * rd.z;
  float tw = abs(den) > 1e-4 ? -((p.y - 0.90) + 0.62 * (p.z - 1.13)) / den : -1.0;
  vec3 qw = p + rd * tw;
  if (tw > 0.0 && abs(qw.x) < 0.62 && qw.y > 0.92 && qw.y < 1.28)
    col = hazeColor(rdW) * 0.20 + skyBase(normalize(rdW + vec3(0.0, 0.3, 0.0))) * 0.05;
  // volant et haut de planche de bord, en silhouette devant le pare-brise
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
    float axs = abs(ps.x);
    float seat = max(abs(axs - 0.36) - 0.22, ps.y - 1.03);
    float rest = max(abs(axs - 0.36) - 0.095, abs(ps.y - 1.11) - 0.085) - 0.015;
    float head = length(vec2(ps.x + 0.36, (ps.y - 1.135) * 0.9)) - 0.105;
    col = mix(vec3(0.17, 0.105, 0.060) * 0.42, col, smoothstep(-0.004, 0.014, min(seat, rest)));
    col = mix(vec3(0.018, 0.015, 0.013), col, smoothstep(-0.004, 0.014, head));
  }
  return col;
}

// >>> DÉTAIL habitacle en volume derrière les vitres, lisible sous tous les angles : sièges et appuie-tête, banquette, plage arrière,
// planche de bord, volant, garnitures de portes, ciel de toit ; le rayon qui ressort par une autre vitre montre le décor.
// (remplace interior(), qui ne dessinait l'intérieur que vu de l'arrière.) p : point sur la vitre, rd : rayon, repère de la voiture intacte.
vec3 sellerie(){
  float ks = fract(gCarId * 5.3);
  return ks < 0.30 ? vec3(0.30, 0.165, 0.075) : (ks < 0.55 ? vec3(0.050, 0.046, 0.044) : (ks < 0.80 ? vec3(0.24, 0.040, 0.030) : vec3(0.40, 0.35, 0.26)));
}
float tBoite(vec3 o, vec3 iv, vec3 c, vec3 h, out vec3 nb){
  vec3 a = (c - o) * iv, b = abs(iv) * h, t0 = a - b, t1 = a + b;
  float tn = max(t0.x, max(t0.y, t0.z)), tf = min(t1.x, min(t1.y, t1.z));
  nb = step(vec3(tn), t0);
  return (tn < tf && tn > 0.0) ? tn : 1e9;
}
// >>> OCCUPANTS une sphère (tête) : distance le long du rayon, ou 1e9
float tBoule(vec3 o, vec3 r, vec3 c, float rad){
  vec3 oc = o - c; float b = dot(oc, r), cc = dot(oc, oc) - rad * rad, h = b * b - cc;
  if (h < 0.0) return 1e9;
  float t = -b - sqrt(h);
  return t > 0.0 ? t : 1e9;
}
// <<< OCCUPANTS
vec3 habitacle(vec3 p, vec3 rd, vec3 rdW){
  float sy = uShape.y, quatre = step(0.5, uShape.x), brk = step(1.5, uShape.x);
  vec3 r = rd + step(abs(rd), vec3(1e-4)) * 2e-4, iv = 1.0 / r;
  vec3 o = p + r * 0.015;
  vec3 cuir = sellerie(), garn = cuir * 0.40 + 0.010;
  float tM = 1e9, quoi = 0.0, t;
  vec3 nb, nH = vec3(0.0, 1.0, 0.0), cuH = vec3(0.0);
  // dossiers inclinés : on cisaille le rayon (z glisse avec la hauteur) ; dans ce repère les coussins restent des boîtes droites
  vec3 oS = o + vec3(0.0, 0.0, 0.20 * (o.y - 0.70)), rS = r + vec3(0.0, 0.0, 0.20 * r.y);
  rS += step(abs(rS), vec3(1e-4)) * 2e-4;
  vec3 ivS = 1.0 / rS, cB = vec3(0.0), hB = vec3(1.0);                       // centre et demi-tailles du coussin touché, pour l'arrondir
  for (int i = 0; i < 2; i++) {
    float sx = i == 0 ? -0.36 : 0.36;
    cB = vec3(sx, 0.86, -0.10); t = tBoite(oS, ivS, cB, vec3(0.225, 0.235, 0.065), nb); if (t < tM) { tM = t; nH = nb; quoi = 1.0; cuH = cB; hB = vec3(0.225, 0.235, 0.065); }          // dossier
    cB = vec3(sx, 1.150, -0.105); t = tBoite(oS, ivS, cB, vec3(0.105, 0.062, 0.042), nb); if (t < tM) { tM = t; nH = nb; quoi = 1.0; cuH = cB; hB = vec3(0.105, 0.062, 0.042); }      // appuie-tête
  }
  cB = vec3(0.0, 0.84, -1.04); t = tBoite(oS, ivS, cB, vec3(0.66, 0.215, 0.07), nb); if (t < tM) { tM = t; nH = nb; quoi = 1.0; cuH = cB; hB = vec3(0.66, 0.215, 0.07); }             // banquette
  t = tBoite(o, iv, vec3(0.0, 0.615 - 0.065 * brk, -1.72), vec3(0.70, 0.315 - 0.065 * brk, 0.60), nb); if (t < tM) { tM = t; nH = nb; quoi = 2.0; }   // plage arrière ; plancher de chargement du break
  t = tBoite(o, iv, vec3(0.0, 0.795, 0.80), vec3(0.72, 0.150, 0.34), nb); if (t < tM) { tM = t; nH = nb; quoi = 3.0; }            // planche de bord
  t = tBoite(o, iv, vec3(-0.36, 1.00, 0.37), vec3(0.172, 0.172, 0.011), nb);                                                       // volant : jante, moyeu, trois branches
  if (t < tM) {
    vec3 qv = o + r * t;
    float rv = length(qv.xy - vec2(-0.36, 1.00));
    if (nb.z < 0.5 || abs(rv - 0.156) < 0.016 || rv < 0.036 || (rv < 0.156 && (abs(qv.y - 1.00) < 0.014 || (abs(qv.x + 0.36) < 0.014 && qv.y < 1.00)))) { tM = t; nH = nb; quoi = 4.0; }
  }
  // >>> OCCUPANTS un conducteur dans chaque voiture qui roule (pas dans les voitures garées : uShape.z nul), parfois un passager.
  // Assis contre le dossier (même cisaillement), tête devant l'appuie-tête, bras vers le volant. Teint, cheveux et vêtements tirés par voiture.
  vec3 nV = vec3(0.0); bool vrai = false; float qui = 0.0;
  if (uShape.z > 0.0005 && uOcc3d < 0.5) {
    for (int i = 0; i < 2; i++) {
      float sx = i == 0 ? -0.36 : 0.36;
      if (i == 1 && fract(gCarId * 13.7) > 0.38) break;                    // un passager une fois sur trois environ
      float hs = 0.93 + 0.10 * fract(gCarId * (i == 0 ? 3.1 : 7.9));        // taille de la personne
      t = tBoite(oS, ivS, vec3(sx, 0.72 + 0.19 * hs, 0.055), vec3(0.17, 0.19 * hs, 0.09), nb);           // buste
      if (t < tM) { tM = t; nH = nb; quoi = 7.0; qui = float(i); vrai = false; }
      t = tBoite(o, iv, vec3(sx, 0.765, 0.25), vec3(0.165, 0.065, 0.19), nb);                            // cuisses
      if (t < tM) { tM = t; nH = nb; quoi = 9.0; qui = float(i); vrai = false; }
      vec3 cT = vec3(sx, 0.72 + 0.43 * hs + uShape.y * 0.5, 0.040);
      t = tBoule(oS, normalize(rS), cT, 0.090);                                                           // tête
      if (t < 1e8) { t /= length(rS); if (t < tM) { tM = t; quoi = 6.0; qui = float(i); vrai = true; vec3 qh = oS + rS * t; nV = normalize(qh - cT); } }
      for (int j = 0; j < 2; j++) {                                                                         // bras : vers le volant (conducteur), sur les genoux (passager)
        float bx = sx + (j == 0 ? -0.155 : 0.155);
        t = i == 0 ? tBoite(o, iv, vec3(mix(bx, sx + (j == 0 ? -0.12 : 0.12), 0.5), 0.99, 0.19), vec3(0.040, 0.042, 0.16), nb)
                   : tBoite(o, iv, vec3(bx, 0.90, 0.12), vec3(0.040, 0.11, 0.08), nb);
        if (t < tM) { tM = t; nH = nb; quoi = 7.5; qui = float(i); vrai = false; }
      }
    }
  }
  // <<< OCCUPANTS
  if (r.y < 0.0) { t = (0.71 - o.y) * iv.y; if (t > 0.0 && t < tM) { tM = t; nH = vec3(0.0, 1.0, 0.0); quoi = 5.0; vrai = false; } }           // assises, moquette
  // par où le rayon ressort : flanc d'en face, pavillon, pare-brise, lunette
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
    vec3 nFW = normalize(uCarRot * (vrai ? nV : -sign(r) * nH));
    vec3 lumH = ambient(nFW) * 0.34 + SUN_E * max(dot(nFW, uSunDir), 0.0) * (0.11 - 0.08 * nH.y);
    lumH *= mix(0.35, 1.0, smoothstep(0.66, 1.10, q.y));                    // le bas de l'habitacle reste dans l'ombre
    if (quoi < 1.5) {
      // sellerie à côtes ; le coussin s'arrondit : ses flancs tournent et s'assombrissent, ses angles hauts s'effacent
      vec3 lq = (oS + rS * tM - cuH) / hB;
      float rc = min(hB.x, hB.z) * 0.85;                                    // rayon des angles hauts
      vec2 coin = max(vec2(mix(abs(lq.x) * hB.x - hB.x, abs(lq.z) * hB.z - hB.z, nH.x), lq.y * hB.y - hB.y) + rc, 0.0);
      float galbe = 1.0 - 0.45 * pow(mix(max(abs(lq.x), max(lq.y, 0.0)), abs(lq.z), max(nH.x, nH.y)), 3.0);
      col = cuir * mix(1.0, 0.91 + 0.09 * raies(q.x / 0.085, 0.80, 0.085), nH.z) * galbe;
      col = mix(col, vec3(0.02), (1.0 - nH.y) * bord(length(coin) - rc));
    }
    else if (quoi > 5.5) {
      // >>> OCCUPANTS teint, cheveux, haut et pantalon, propres à chaque personne
      float k = fract(gCarId * (qui < 0.5 ? 17.3 : 29.1));
      vec3 peau = k < 0.25 ? vec3(0.55, 0.36, 0.26) : (k < 0.5 ? vec3(0.36, 0.22, 0.14) : (k < 0.75 ? vec3(0.20, 0.12, 0.075) : vec3(0.62, 0.45, 0.34)));
      float kc = fract(k * 7.31 + 0.2);
      vec3 cheveux = kc < 0.4 ? vec3(0.025, 0.018, 0.012) : (kc < 0.7 ? vec3(0.12, 0.07, 0.035) : (kc < 0.85 ? vec3(0.40, 0.30, 0.16) : vec3(0.30, 0.29, 0.28)));
      float kv = fract(k * 3.77 + 0.6);
      vec3 haut = kv < 0.2 ? vec3(0.62, 0.62, 0.60) : (kv < 0.4 ? vec3(0.06, 0.08, 0.16) : (kv < 0.6 ? vec3(0.40, 0.06, 0.05) : (kv < 0.8 ? vec3(0.05, 0.05, 0.05) : vec3(0.10, 0.30, 0.34))));
      vec3 qT = oS + rS * tM;
      if (quoi < 6.5) col = (nV.y > 0.30 || nV.z < -0.35) ? cheveux : peau;      // la tête : cheveux sur le dessus et l'arrière, visage devant
      else if (quoi < 7.25) col = haut;
      else if (quoi < 8.0) col = qT.z > 0.30 ? peau : haut;                    // bras : manche, puis la main sur le volant
      else col = vec3(0.07, 0.08, 0.11);
      // <<< OCCUPANTS
    }
    else if (quoi < 2.5) col = garn * 0.8;
    else if (quoi < 3.5) {
      col = vec3(0.020, 0.019, 0.018);
      if (nH.z > 0.5) {
        // la face de la planche : bandeau de bois, deux cadrans derrière le volant
        col = mix(col, vec3(0.20, 0.075, 0.026), step(abs(q.y - 0.885), 0.030));
        float rc = length(vec2(abs(q.x + 0.36) - 0.085, q.y - 0.885));
        col = mix(col, vec3(0.45, 0.44, 0.40), step(abs(rc - 0.046), 0.006));
        col = mix(col, vec3(0.012), step(rc, 0.040));
      }
    } else if (quoi < 4.5) col = vec3(0.016, 0.015, 0.015);
    else {
      float av = step(abs(abs(q.x) - 0.36), 0.225) * step(abs(q.z - 0.16), 0.26), ar = step(abs(q.x), 0.66) * step(abs(q.z + 0.74), 0.26);
      col = mix(garn * 0.5, cuir, max(av, ar));
    }
    col *= lumH * (quoi > 5.5 ? 5.0 : 1.0);      // OCCUPANTS : un peu plus de lumière sur les gens, pour qu'on les devine derrière le verre teinté
  } else {
    vec3 q = o + r * tX;
    bool ouvert = false;
    col = vec3(0.028, 0.026, 0.024);                                        // montants, baies
    if (tX == tS) {
      float zfb = rp + (q.y - 1.30 - sy) / rs, zws = 1.13 - (q.y - 0.90) / 0.62, zB = mix(-0.27, -0.40, quatre);
      ouvert = q.y > 0.955 && q.y < 1.225 + sy && q.z > zfb + 0.45 && q.z < zws - 0.165 && abs(q.z - zB) > 0.027 && (brk < 0.5 || abs(q.z + 1.10) > 0.036);
      if (q.y < 0.955) col = garn * (0.70 + 0.30 * step(abs(q.y - 0.85), 0.028));     // garniture de porte et son accoudoir
    } else if (tX == tW) ouvert = abs(q.x) < 0.62 && q.y > 0.93;
    else if (tX == tL) ouvert = abs(q.x) < 0.60 && q.y > 0.96 && (uShape.x > 0.5 || (q.z > -1.66 && q.z < -0.50));
    else col = vec3(0.17, 0.16, 0.14);                                      // ciel de toit
    col *= ambient(-rdW) * 0.55;
    if (ouvert) {
      // à travers l'autre vitre : le décor, assombri par une seconde épaisseur de verre teinté
      gEnvLod = 1.5;
      col = envCar(rdW);
      gEnvLod = 0.0;
      col = col / (1.0 + 0.45 * max(col.r, max(col.g, col.b))) * vec3(0.60, 0.70, 0.65);
    }
  }
  // de loin, l'intérieur se fond dans une pénombre moyenne
  return mix(col, vec3(0.035, 0.035, 0.036), sat(gPx / 0.05 - 0.4));
}
// <<< DÉTAIL

void main(){
  gLumLoc = lampes(uCarRoad.xy, 1.0, vec3(0.0, 1.0, 0.0)) * 0.45;      // HEURE : la voiture passe sous les lampadaires
  vec3 rdW = normalize(vWorld - uCam);
  vec3 ro = (uCam - uCarPos) * uCarRot;
  vec3 rd = rdW * uCarRot;
  vec3 inv = 1.0 / rd;
  vec3 t0 = (uBoxC - uBoxH - ro) * inv, t1 = (uBoxC + uBoxH - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float tN = max(max(tn.x, tn.y), max(tn.z, 0.0));
  float tF = min(min(tf.x, tf.y), tf.z);
  if (tN >= tF) discard;
  // >>> DÉTAIL le rayon ne parcourt que les volumes qui contiennent la voiture, et non toute la boîte : la caisse sur toute la longueur,
  // l'habitacle au-dessus, les roues en dessous. Au-dessus du capot et de la malle, sous le plancher entre les roues, plus de marche
  // rasante qui n'aboutit à rien. (voiture abîmée : la caisse descend jusqu'au sol, un pare-chocs peut pendre)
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
    if (uDmgOn > 0.5 && uOuvre.z > 0.0) {      // capot levé : il dépasse au-dessus de la caisse
      c0 = (vec3(-0.85, 0.70, 0.90) - ro) * inv; c1 = (vec3(0.85, 0.96 + 1.17 * sin(uOuvre.z), 2.40) - ro) * inv;
      cn = min(c0, c1); cf = max(c0, c1); tB = vec2(max(max(cn.x, cn.y), max(cn.z, 0.0)), min(min(cf.x, cf.y), cf.z));
      if (tB.x < tB.y) tA = vec2(min(tA.x, tB.x), max(tA.y, tB.y));
    }
    if (tA.x >= tA.y) discard;
    tN = tA.x; tF = tA.y;
  }
  // <<< DÉTAIL
  float t = tN;
  bool hit = false;
  // >>> DÉTAIL la marche garde la distance lue au point touché : la forme n'est plus relue après coup (matière et repères sont déjà à jour),
  // et la normale se contente de trois lectures au lieu de quatre. Ces deux évaluations rendues paient l'habillage.
  float dHit = 0.0;
  for (int i = 0; i < 64; i++) {
    float dd = map(ro + rd * t);
    if (dd < 0.0012 * (1.0 + t * 0.03)) { hit = true; dHit = dd; break; }
    t += dd;
    if (t > tF) break;
  }
  if (!hit) discard;
  vec3 p = ro + rd * t;
  { vec3 fw = fwidth(p); gPx = 0.5 * (fw.x + fw.y + fw.z) + 1e-5; }
  gCarId = fract(dot(uPaint, vec3(12.9898, 78.233, 37.719)) * 43.758 + uShape.x * 0.37 + uShape.y * 3.1 + uShape.z * 0.618);
  // <<< DÉTAIL
  float m = gMat;
  // >>> CRASH ce que la forme sait du point touché : intérieur d'une ouverture, position dans la voiture intacte
  float mTrou = gTrou, mZo = gZo, mYo = gYo, mPiece = gPiece;
  // <<< CRASH
  // >>> DÉTAIL normale par différences avant, à partir de la distance déjà connue
  vec3 n = normalize(vec3(map(p + vec3(0.0022, 0.0, 0.0)), map(p + vec3(0.0, 0.0022, 0.0)), map(p + vec3(0.0, 0.0, 0.0022))) - dHit);
  // <<< DÉTAIL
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
  // occlusion ambiante : la forme elle-même bouche le ciel dans les creux
  // >>> DÉTAIL deux lectures de la forme au lieu de trois, coefficients recalés (même assombrissement dans un creux à angle droit)
  float a1 = map(p + n * 0.045) / 0.9, a2 = map(p + n * 0.17) / 0.9;
  float aoS = sat(1.0 - (max(0.045 - a1, 0.0) * 6.5 + max(0.17 - a2, 0.0) * 2.1));
  vec3 fwN = fwidth(n);      // courbure de la tôle, pour faire sauter le vernis sur les arêtes des plis
  // <<< DÉTAIL
  aoY *= mix(0.40, 1.0, aoS);
  // ombre que la voiture porte sur elle-même (becquet, rétroviseurs, pavillon), pour la voiture du joueur
  if (hero > 0.5 && ndl > 0.0) {
    vec3 sl = uSunDir * uCarRot;
    float ts = 0.06, sh = 1.0;
    for (int i = 0; i < 14; i++) {
      float hh = map(p + n * 0.014 + sl * ts) / 0.9;
      sh = min(sh, 9.0 * hh / ts);
      ts += clamp(hh, 0.035, 0.28);
      if (sh < 0.02 || ts > 2.6) break;
    }
    vis *= sat(sh);
  }
  float sunSpec = pow(max(dot(R, uSunDir), 0.0), 900.0) * 55.0 + pow(max(dot(R, uSunDir), 0.0), 60.0) * 1.1;
  // >>> CRASH la matière se lit dans le repère de la voiture intacte : calandre, feux, bandes et vitres suivent la tôle froissée
  if (uDmgOn > 0.5 && (m < 1.5 || m > 2.5)) { p.z = mZo; p.y = mYo; }
  // <<< CRASH
  vec3 col;

  if (m < 1.5) {
    // carrosserie, vitres, feux
    vec3 alb = uPaint;
    float up = smoothstep(0.30, 0.60, n.y);
    float st = smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * up * uStripes;
    st = max(st, smoothstep(0.075, 0.092, ax) * (1.0 - smoothstep(0.345, 0.362, ax)) * step(p.z, -2.20) * step(0.80, p.y) * uStripes);
    alb = mix(alb, uPaint2, st);
    float pin = max(1.0 - smoothstep(0.004, 0.009, abs(ax - 0.052)), 1.0 - smoothstep(0.004, 0.009, abs(ax - 0.385))) * up * uStripes;
    alb = mix(alb, uPaint2, pin * 0.9);
    // >>> POLICE noir et blanc : portières et pavillon blancs, filet doré, étoile dorée sur les portières avant
    if (uPolice > 0.5) {
      float flanc = step(0.55, abs(n.x));
      float porte = flanc * (1.0 - smoothstep(0.93, 0.97, abs(p.z + 0.02))) * smoothstep(0.33, 0.36, p.y) * (1.0 - smoothstep(0.86, 0.89, p.y));
      float toit = smoothstep(1.06, 1.10, p.y) * up;
      alb = mix(uPaint, uPaint2, max(porte, toit));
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
    // >>> DÉTAIL quatre portes pour les berlines et le break ; projections de la route derrière les roues ;
    // flancs en faux bois de certains breaks, pavillon en vinyle de la grande berline
    float quatre = step(0.5, uShape.x), brk = step(1.5, uShape.x);
    float sty = uShape.x + step(0.05, uShape.y) * step(uShape.x, 1.5) * quatre * 2.0;      // 0 fastback, 1 berline, 2 break, 3 grande berline
    float zB = mix(-0.27, -0.40, quatre);                                                   // montant central
    float coteM = smoothstep(0.70, 0.90, abs(n.x));
    float zRoue = abs(p.z - 1.40) < abs(p.z + 1.42) ? p.z - 1.40 : p.z + 1.42;
    float rRoue = length(vec2(p.y - 0.335, zRoue));                                         // distance à l'axe de la roue la plus proche
    float proj = smoothstep(0.64, 0.32, p.y) * smoothstep(0.05, -0.30, zRoue) * smoothstep(1.00, 0.50, -zRoue) * coteM;
    alb = mix(alb, vec3(0.19, 0.16, 0.125), proj * 0.50 * (0.35 + 0.65 * vnoise(vec2(p.z * 8.0, p.y * 44.0))));
    float lustre = 1.0, bois = 0.0, vinyle = 0.0;
    float wsP = (p.y - 0.90) + 0.62 * (p.z - 1.13);                                         // en arrière du plan du pare-brise : négatif
    if (brk > 0.5 && fract(gCarId * 3.7) > 0.35) {
      float dB = max(sdR2(vec2(p.z + 0.02, p.y - 0.625), vec2(2.13, 0.165), 0.05), 0.462 - rRoue);     // le panneau contourne les passages de roue
      bois = bord(-dB) * coteM;
      float veine = vnoise(vec2(p.z * 2.2 + 3.0 * vnoise(vec2(p.z * 0.9, p.y * 5.0)), p.y * 64.0)) * 0.65 + vnoise(vec2(p.z * 6.0, p.y * 150.0)) * 0.35;
      alb = mix(alb, mix(vec3(0.105, 0.045, 0.018), vec3(0.29, 0.155, 0.060), veine), bois);
      alb = mix(alb, vec3(0.50, 0.40, 0.24), trait(dB + 0.013, 0.011) * coteM);             // baguette claire autour du panneau
      lustre = 1.0 - 0.45 * bois;
    }
    if (sty > 2.5) {
      vinyle = bord(p.y - 0.952) * bord(-0.10 - wsP);
      float kv = fract(gCarId * 9.1);
      vec3 cv = uPaint.r + uPaint.g + uPaint.b > 0.36 ? (kv < 0.6 ? vec3(0.020, 0.019, 0.018) : vec3(0.060, 0.028, 0.018)) : (kv < 0.6 ? vec3(0.27, 0.24, 0.19) : vec3(0.020, 0.019, 0.018));      // sombre sur une caisse claire, et l'inverse
      cv *= 0.78 + 0.44 * vnoise(p.xz * 230.0 + p.y * 170.0);                               // grain
      cv *= 1.0 - 0.45 * trait(ax - 0.42, 0.004) * up;                                      // deux coutures le long du pavillon
      alb = mix(alb, cv, vinyle);
      lustre = 1.0 - 0.93 * vinyle;
    }
    // <<< DÉTAIL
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
    // >>> DÉTAIL montants : le central recule sur les quatre portes, qui ont aussi un déflecteur à l'avant ; montant de custode du break
    side *= smoothstep(0.022, 0.032, abs(p.z - zB));
    side *= mix(1.0, smoothstep(0.004, 0.010, abs(p.z - 0.40)), quatre);
    side *= mix(1.0, smoothstep(0.030, 0.042, abs(p.z + 1.10)), brk);
    // <<< DÉTAIL
    float gl = max(rwin, max(wsh, side));
    float trim = smoothstep(0.03, 0.30, gl) * (1.0 - smoothstep(0.70, 0.97, gl));
    // panneau arrière : feux ronds, plaque sans texte
    float tp = step(p.z, -2.345) * (1.0 - smoothstep(0.730, 0.742, ax)) * (1.0 - smoothstep(0.110, 0.120, abs(p.y - 0.70)));
    float lr = min(length(vec2(ax - 0.600, p.y - 0.70)), length(vec2(ax - 0.385, p.y - 0.70)));
    float lamp = tp * (1.0 - smoothstep(0.076, 0.084, lr));
    float ring = tp * smoothstep(0.078, 0.084, lr) * (1.0 - smoothstep(0.094, 0.100, lr));
    float plate = tp * (1.0 - smoothstep(0.165, 0.175, ax)) * (1.0 - smoothstep(0.070, 0.078, abs(p.y - 0.70)));
    // avant : calandre et phares
    float fp = step(2.30, p.z) * (1.0 - smoothstep(0.60, 0.62, ax)) * (1.0 - smoothstep(0.105, 0.115, abs(p.y - 0.63)));
    float hl = step(2.25, p.z) * (1.0 - smoothstep(0.085, 0.095, length(vec2(ax - 0.72, p.y - 0.64))));
    // joints de portes et bas de caisse
    // >>> DÉTAIL joints de portes : contour à coins ronds, du bas de caisse à la ceinture ; deux portes par côté sur les berlines et le break
    float zP2 = mix(-0.46, -0.42, quatre);
    float dPorte = abs(sdR2(vec2(p.z - 0.5 * (0.70 + zP2), p.y - 0.80), vec2(0.5 * (0.70 - zP2), 0.485), 0.06));
    if (quatre > 0.5) dPorte = min(dPorte, abs(sdR2(vec2(p.z + 0.72, p.y - 0.80), vec2(0.30, 0.485), 0.06)));
    float seam = trait(dPorte, 0.0042) * smoothstep(0.6, 0.8, abs(n.x)) * step(p.y, 0.945);
    // <<< DÉTAIL
    float sill = 1.0 - smoothstep(0.27, 0.31, p.y);

    vec3 dif = alb * (SUN_E * ndl * vis + ambient(nW) * aoY) * (0.72 + 0.28 * ndv);
    gEnvLod = 1.0;
    vec3 env = envCar(R);
    env = env / (1.0 + 0.28 * max(env.r, max(env.g, env.b)));
    gEnvLod = 0.0;
    vec3 envN = envCar(R);
    envN = envN / (1.0 + 0.16 * max(envN.r, max(envN.g, envN.b)));
    // >>> DÉTAIL le vernis ne brille ni sur le vinyle ni autant sur le bois
    col = dif + (env * F * aoY * 1.15 + SUN_E * sunSpec * vis) * lustre;
    // <<< DÉTAIL
    // paillettes du vernis, visibles de près sur la voiture du joueur
    vec3 fc = floor(p * 380.0);
    float fk = hash21(fc.xz + fc.y * 17.0);
    vec3 fn = normalize(nW + (hash32(fc.xz + fc.y * 5.0) - 0.5) * 0.55);
    float flake = step(0.955, fk) * pow(max(dot(fn, normalize(V + uSunDir)), 0.0), 26.0);
    // >>> DÉTAIL … et, bien plus discrètes, sur les voitures de la circulation filmées de près
    col += SUN_E * flake * 0.9 * vis * mix(0.12, 1.0, hero) * lustre * (1.0 - st) * (1.0 - smoothstep(0.0025, 0.0060, fwidth(p.x) + fwidth(p.z)));
    // <<< DÉTAIL
    col *= 1.0 - 0.75 * seam;
    col = mix(col, envN * 0.7, (1.0 - smoothstep(0.011, 0.016, length(vec2(p.x, p.z + 2.19)))) * up);
    col *= 1.0 - 0.80 * step(-1.03, p.z) * step(p.z, -0.71) * step(abs(p.y - 0.665), 0.062) * smoothstep(0.985, 0.955, ax) * step(0.9, ax) * (1.0 - step(0.5, uShape.x));
    // >>> DÉTAIL capot et malle : contours à coins ronds (le break n'a pas de malle, mais une galerie) ; grille d'auvent au pied du pare-brise
    float lidL = trait(abs(sdR2(vec2(p.x, p.z - 1.735), vec2(0.775, 0.545), 0.09)), 0.0045);
    float lidF = trait(abs(sdR2(vec2(p.x, p.z + 1.995), vec2(0.705, 0.275), 0.07)), 0.0045) * (1.0 - brk) * step(p.y, 0.945);
    col *= 1.0 - 0.66 * max(lidL, lidF) * up;
    col *= 1.0 - 0.60 * raies((p.z - 1.085) / 0.017, 0.45, 0.017) * step(abs(p.z - 1.137), 0.044) * (1.0 - smoothstep(0.60, 0.64, ax)) * up * (1.0 - smoothstep(0.03, 0.20, gl));
    if (brk > 0.5 && p.y > 1.20) {
      // galerie de toit : deux rails chromés, quatre traverses, et leur ombre sur le pavillon
      float dRail = max(abs(ax - 0.555), abs(p.z + 1.40) - 0.66), dTrav = max(abs(abs(abs(p.z + 1.40) - 0.44) - 0.22), ax - 0.555);
      float gal = max(trait(dRail, 0.011), trait(dTrav, 0.008)) * up;
      col *= 1.0 - 0.45 * max(trait(dRail - 0.016, 0.010), trait(dTrav - 0.012, 0.008)) * up * (1.0 - gal);
      col = mix(col, envN * 0.72 + SUN_E * sunSpec * vis * 0.5, gal);
    }
    if (brk > 0.5 && p.z < -2.25 && n.z < -0.5) {
      // hayon du break : son joint et sa poignée
      col *= 1.0 - 0.66 * trait(abs(sdR2(vec2(p.x, p.y - 1.05), vec2(0.80, 0.50), 0.05)), 0.0045) * step(p.y, 0.95);
      col = mix(col, env * 0.7, bord(-sdR2(vec2(p.x, p.y - 0.885), vec2(0.075, 0.012), 0.008)));
    }
    // <<< DÉTAIL
    float sideM = smoothstep(0.70, 0.90, abs(n.x));
    float crease = (1.0 - smoothstep(0.003, 0.011, abs(p.y - 0.775))) * sideM * step(abs(p.z), 2.1);
    col *= 1.0 - 0.35 * crease;
    float strip = (1.0 - smoothstep(0.012, 0.018, abs(p.y - 0.345))) * sideM * step(abs(p.z), 1.02);
    // >>> DÉTAIL platines de poignée (deux par côté sur les quatre portes), serrure, baguette de flanc à jonc noir, liseré du vinyle
    float handle = (1.0 - smoothstep(0.055, 0.062, abs(quatre > 0.5 ? abs(p.z + 0.615) - 0.305 : p.z + 0.30))) * (1.0 - smoothstep(0.013, 0.018, abs(p.y - 0.815))) * sideM;
    float dSer = length(vec2(p.z + 0.215, p.y - 0.768));
    handle = max(handle, bord(0.0105 - dSer) * sideM);
    float bag = trait(p.y - 0.585, 0.013) * sideM * step(abs(p.z + 0.02), 2.10) * smoothstep(0.445, 0.470, rRoue) * quatre * (1.0 - bois);
    bag = max(bag, vinyle * max(trait(p.y - 0.958, 0.005), trait(wsP + 0.106, 0.005)));
    col = mix(col, env * 0.7, max(strip, max(handle, bag)));
    col = mix(col, vec3(0.012), max(trait(p.y - 0.585, 0.0045) * bag * quatre, bord(0.0030 - abs(p.z + 0.215)) * bord(0.0070 - abs(p.y - 0.768)) * sideM * 0.9));
    // <<< DÉTAIL
    float vents = (1.0 - smoothstep(0.010, 0.016, abs(fract((p.z + 0.98) / 0.075) - 0.5) * 0.075)) * step(-0.98, p.z) * step(p.z, -0.755) * step(abs(p.y - 0.66), 0.055) * sideM;
    // >>> DÉTAIL les ouïes d'aile n'existent que sur le fastback : sur les quatre portes, c'est la porte arrière
    col *= 1.0 - 0.85 * vents * (1.0 - quatre);
    // <<< DÉTAIL
    float mkR = step(p.z, -2.06) * step(-2.19, p.z) * step(abs(p.y - 0.640), 0.020) * sideM;
    col = mix(col, vec3(0.16, 0.012, 0.010) * (ambient(nW) + SUN_E * 0.4), mkR);
    // >>> DÉTAIL feux de gabarit : verre strié dans un cerclage chromé ; orange à l'avant, rouge à l'arrière
    {
      float dR = sdR2(vec2(p.z + 2.125, p.y - 0.640), vec2(0.065, 0.020), 0.008), dA = sdR2(vec2(p.z - 2.085, p.y - 0.640), vec2(0.060, 0.020), 0.008);
      float dM = min(dR, dA);
      vec3 cm = (dR < dA ? vec3(0.16, 0.012, 0.010) : vec3(0.50, 0.17, 0.012)) * (ambient(nW) + SUN_E * (0.25 + 0.5 * ndl * vis)) * (0.70 + 0.30 * raies(p.z / 0.011, 0.5, 0.011));
      col = mix(col, cm + env * 0.06, bord(-dM) * sideM);
      col = mix(col, env * 0.7, trait(dM - 0.004, 0.004) * sideM);
    }
    // <<< DÉTAIL
    col = mix(col, vec3(0.012) + env * 0.03, sill);
    col = mix(col, vec3(0.014) + env * 0.03, step(p.z, -2.22) * (1.0 - smoothstep(0.36, 0.40, p.y)));
    float zfa = p.z - 1.40, zra = p.z + 1.42;
    float inArch = step(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)), 0.430) * step(0.52, ax) * step(ax, 0.93);
    // >>> DÉTAIL passage de roue : tôle poussiéreuse plutôt qu'un trou noir (une voiture retournée l'expose au soleil)
    col = mix(col, vec3(0.030, 0.027, 0.024) * (ambient(nW) * 0.55 + SUN_E * ndl * vis * 0.5) * (0.6 + 0.8 * vnoise(vec2(p.z * 14.0, p.y * 14.0 + ax * 9.0))), inArch);
    // <<< DÉTAIL
    float lipA = (1.0 - smoothstep(0.004, 0.013, abs(length(vec2(p.y - 0.335, abs(zfa) < abs(zra) ? zfa : zra)) - 0.418))) * step(0.90, ax) * step(0.30, p.y);
    col = mix(col, envN * 0.75, lipA * 0.85);
    if (tp > 0.5) {
      col = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl + ambient(nW)) * (0.70 + 0.30 * mix(step(0.5, fract(p.x * 34.0)), 0.5, sat(fwidth(p.x * 34.0) * 1.3))) + env * 0.02;
      col = mix(col, env * 0.55, (1.0 - smoothstep(0.004, 0.008, abs(abs(p.y - 0.70) - 0.106))) * 0.9);
      vec3 lens = vec3(0.17, 0.009, 0.009) * (0.5 + 0.5 * smoothstep(0.084, 0.0, lr)) * (ambient(nW) + SUN_E * 0.3);
      lens *= 0.62 + 0.38 * mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
      lens += vec3(0.50, 0.03, 0.02) * (1.0 - smoothstep(0.0, 0.014, length(vec2(lr - 0.045, 0.0)))) * 0.10;
      lens += vec3(1.0, 0.07, 0.03) * (0.012 + 1.4 * uCielK.z + 9.0 * uCarState.x) * (0.6 + 0.4 * smoothstep(0.084, 0.02, lr));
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
    // >>> DÉTAIL face avant, un dessin par carrosserie : calandre dans son entourage chromé (lames, nid d'abeilles, lames verticales, deux
    // demi-calandres), phares à glace bombée et striée sur bol argenté, cerclés de chrome (ronds, doubles ou rectangulaires),
    // clignotants et plaque sous le pare-chocs. (remplace la calandre en barres et les phares en disques unis)
    if (p.z > 2.10 && n.z > 0.25) {
      vec2 f2 = vec2(ax, p.y - 0.632);
      vec3 lumF = SUN_E * ndl * vis + ambient(nW) * aoY;
      gEnvLod = 2.0;
      vec3 chr = envCar(reflect(rdW, normalize(nW + vec3(0.0, 0.55, 0.0))));      // joncs au profil arrondi : ils prennent le ciel, en reflet flou
      gEnvLod = 0.0;
      chr = mix(chr, vec3(dot(chr, vec3(0.30, 0.50, 0.20))), 0.45) * 0.70 + SUN_E * sunSpec * vis * 0.4;
      vec3 fond = vec3(0.010, 0.010, 0.011) * lumF + env * 0.02;
      float gw = sty < 0.5 ? 0.800 : (sty < 1.5 ? 0.455 : (sty < 2.5 ? 0.500 : 0.560));
      float dG = sdR2(f2, vec2(gw, 0.104), 0.030);
      float bar, dL;
      vec2 lp;
      if (sty < 0.5) {
        bar = max(raies(p.y / 0.026, 0.34, 0.026), bord(0.011 - ax)) * bord(0.592 - ax);        // les lames s'arrêtent aux phares, logés dans l'ouverture
        lp = (f2 - vec2(0.690, 0.0)) / 0.080; dL = (length(lp) - 1.0) * 0.080;
      } else if (sty < 1.5) {
        bar = max(raies(p.y / 0.030, 0.26, 0.030), raies(ax / 0.030 + 0.5, 0.26, 0.030));
        lp = (f2 - vec2(ax < 0.655 ? 0.585 : 0.727, 0.0)) / 0.063; dL = (length(lp) - 1.0) * 0.063;
        float dP = sdR2(f2 - vec2(0.656, 0.0), vec2(0.158, 0.085), 0.030);          // platine des phares doubles
        col = mix(col, vec3(0.055, 0.055, 0.058) * lumF + env * 0.05, bord(-dP));
        col = mix(col, chr, trait(dP - 0.005, 0.006));
      } else if (sty < 2.5) {
        bar = max(raies(ax / 0.024 + 0.5, 0.40, 0.024), trait(p.y - 0.632, 0.007));
        lp = (f2 - vec2(0.674, 0.0)) / vec2(0.110, 0.068); dL = sdR2(f2 - vec2(0.674, 0.0), vec2(0.110, 0.068), 0.018);
      } else {
        bar = raies(p.y / 0.034, 0.42, 0.034);
        lp = (f2 - vec2(0.702, 0.0)) / 0.084; dL = (length(lp) - 1.0) * 0.084;
      }
      float dans = bord(-dG) * (sty > 2.5 ? bord(ax - 0.060) : 1.0);                // la grande berline garde un nez couleur caisse entre ses deux calandres
      col = mix(col, mix(fond, chr, bar * 0.92), dans);
      col = mix(col, chr, trait(dG - 0.007, 0.008) * (sty > 2.5 ? bord(ax - 0.050) : 1.0));
      if (dL < 0.03) {
        float sg = p.x < 0.0 ? -1.0 : 1.0, rl = min(length(lp), 1.0);
        vec3 bombe = vec3(lp.x * sg, lp.y, 0.0);
        vec3 nG = normalize(uCarRot * normalize(n + bombe * 0.42));                 // la glace : bombée, le reflet du ciel y glisse
        vec3 nB = normalize(uCarRot * normalize(n - bombe * 0.95));                 // le bol du réflecteur : creux, l'image s'y renverse
        vec3 RG = reflect(rdW, nG);
        float FG = 0.05 + 0.95 * pow(1.0 - max(dot(nG, V), 0.0), 5.0), sG = max(dot(RG, uSunDir), 0.0);
        vec3 bol = envCar(reflect(rdW, nB));
        bol = bol / (1.0 + 0.35 * max(bol.r, max(bol.g, bol.b)));
        float stries = (0.70 + 0.30 * raies(lp.x * 5.0, 0.5, 0.016)) * (1.0 - 0.30 * trait((abs(lp.y) - 0.45) * 0.07, 0.0035));
        vec3 lampe = (bol * 0.80 + vec3(0.60, 0.57, 0.50) * lumF * 0.22) * stries * mix(1.0, 0.50, smoothstep(0.50, 1.0, rl));
        lampe = mix(lampe, vec3(0.025) + bol * 0.30, bord((0.17 - length(lp)) * 0.07));               // cache de l'ampoule
        lampe += vec3(0.90, 0.85, 0.70) * 0.12 * (1.0 - rl);
        lampe += envCar(RG) * FG * 0.9 + SUN_E * (pow(sG, 500.0) * 30.0 + pow(sG, 40.0) * 0.6) * vis;
        lampe += vec3(1.0, 0.94, 0.80) * 6.0 * uCielK.z * (1.0 - 0.5 * rl);      // HEURE : phares allumés la nuit
        // >>> CRASH phare cassé : la glace a volé en éclats (il en reste dans le cerclage), le bol est noir
        if (uDmgOn > 0.5 && mod(floor(uCrashC.z / (p.x < 0.0 ? 4.0 : 8.0)), 2.0) > 0.5) {
          float ec = hash21(floor(lp * 7.0 + gCarId * 13.0 + sg * 3.0));
          lampe = vec3(0.016, 0.016, 0.017) * lumF * (0.6 + 0.8 * ec) + envCar(RG) * FG * 0.45 * step(0.62, ec) * smoothstep(0.55, 0.85, rl);
        }
        // <<< CRASH
        col = mix(col, lampe, bord(-dL));
        col = mix(col, chr, trait(dL - 0.0065, 0.0065));
      }
      // clignotants orange et plaque, sous le pare-chocs
      float dC = sdR2(vec2(ax - 0.585, p.y - 0.350), vec2(0.085, 0.024), 0.010);
      col = mix(col, vec3(0.55, 0.19, 0.012) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.55 * (0.70 + 0.30 * raies(ax / 0.012, 0.5, 0.012)) + env * 0.05, bord(-dC));
      col = mix(col, chr, trait(dC - 0.004, 0.004));
      float dPl = sdR2(vec2(p.x, p.y - 0.347), vec2(0.152, 0.043), 0.008);
      if (dPl < 0.01) col = mix(col, plaqueCouleur(vec2(-p.x, p.y - 0.347), lumF, env), bord(-dPl));
    }
    // <<< DÉTAIL
    // >>> DÉTAIL
    vec3 habV = vec3(0.0);        // l'habitacle vu par cette vitre, gardé pour le verre brisé
    // <<< DÉTAIL
    gProfV = smoothstep(0.5, 0.95, gl);
    if (gl > 0.01) {
      float Fg = 0.115 + 0.885 * pow(1.0 - ndv, 5.0);
      vec3 eg = envN * envN / (envN + vec3(0.75));
      // >>> DÉTAIL l'habitacle se devine derrière les vitres ; bandeau teinté en haut du pare-brise, essuie-glaces au repos, dégivrage de la lunette
      habV = habitacle(p, rd, rdW);
      vec3 tv = vec3(0.86, 0.96, 0.90) * mix(vec3(1.0), vec3(0.42, 0.70, 0.60), wsh * smoothstep(1.185 + uShape.y, 1.265 + uShape.y, p.y));
      vec3 g = habV * (1.0 - Fg) * tv + eg * Fg + SUN_E * sunSpec * vis * 0.6;
      if (wsh > 0.5) {
        vec2 qe = vec2(p.x < -0.04 ? p.x + 0.50 : p.x, p.z);
        float dBal = sdSeg2(qe, vec2(-0.02, 1.040), vec2(0.44, 0.975));
        float bras = trait(sdSeg2(qe, vec2(-0.02, 1.085), vec2(0.21, 1.008)), 0.0040);
        g = mix(g, vec3(0.012) * (SUN_E * ndl * vis + ambient(nW)) + envN * 0.02, trait(dBal, 0.0095));      // la lame de caoutchouc
        g = mix(g, envN * 0.65 + SUN_E * sunSpec * vis * 0.4, max(bras, trait(dBal, 0.0032)));               // le bras et l'armature, chromés
      } else if (rwin > 0.5 && quatre > 0.5 && brk < 0.5) g *= 1.0 - 0.22 * raies(p.y / 0.026, 0.14, 0.026) * step(ax, 0.50);
      // <<< DÉTAIL
      col = mix(col, g, smoothstep(0.5, 0.95, gl));
      col = mix(col, envN * 0.60, trim * 0.8);
    }
    // >>> CRASH tôle froissée et rayée, vitres étoilées ou tombées
    if (uDmgOn > 0.5) {
      float penteS, areteS;
      float dz = dents(p, 0.75, penteS, areteS);
      dz += 0.22 * (smoothstep(1.12, 1.5, p.z) * uCrush.x + smoothstep(-1.70, -1.95, p.z) * uCrush.y * 1.6);
      // là où la tôle a travaillé, le vernis a sauté : peinture ternie, quelques griffures jusqu'au métal. Pas de motif plaqué :
      // c'est la forme pliée qui se lit, par ses reflets cassés.
      float use = smoothstep(0.03, 0.20, dz) * (1.0 - smoothstep(0.5, 0.95, gl));
      vec3 lum = SUN_E * ndl * vis + ambient(nW);
      float grain = vnoise(vec2(p.x * 83.0 + p.y * 61.0, p.z * 79.0));
      float griffe = smoothstep(0.86, 0.97, vnoise(vec2((p.x + p.y * 0.7) * 140.0, p.z * 5.0 + p.y * 3.0)));
      col = mix(col, uPaint * lum * 0.9 + col * 0.25, use * 0.42);
      col = mix(col, vec3(0.40, 0.41, 0.43) * lum, use * griffe * 0.75);
      col *= 1.0 - 0.16 * use * grain;
      // >>> DÉTAIL la tôle froissée garde sa couleur : le vernis saute sur les arêtes des plis (apprêt gris, puis métal à nu qui brille),
      // et de longues rayures filent dans le sens du choc
      {
        col = mix(col, uPaint * lum * 0.9 + col * 0.25, use * 0.30);            // un vernis plus terne encore : les plis ne zèbrent plus la caisse de reflets
        // où ça s'écaille : les arêtes vives (courbure de la tôle, en 1/m), les crêtes des plis des zones froissées, le bord des cuvettes
        float arete = smoothstep(12.0, 34.0, length(fwN) / gPx);
        float pliP = abs(fract(p.z * 3.0 + 0.85 * sin(p.x * 2.3 + p.y * 3.7 + 1.3) + 0.45 * sin(p.z * 7.1 + p.x * 5.0)) - 0.5) * 2.0;
        float frP = smoothstep(1.10, 1.36, p.z) * uCrush.x + smoothstep(-1.68, -1.90, p.z) * uCrush.y * 1.6;
        arete = max(arete, (1.0 - smoothstep(0.02, 0.17, min(pliP, 1.0 - pliP))) * sat(frP / 0.30));
        arete = max(arete, sat(5.0 * areteS - 0.55)) * use;
        float ecaille = smoothstep(0.30, 0.62, vnoise(vec2(p.x * 31.0 + p.y * 17.0, p.z * 29.0 - p.y * 11.0)) * 0.6 + vnoise(vec2(p.x * 97.0 - p.y * 61.0, p.z * 89.0 + p.y * 43.0)) * 0.4);
        col = mix(col, vec3(0.20, 0.19, 0.18) * lum, arete * 0.65 * (0.35 + 0.65 * ecaille));
        col = mix(col, vec3(0.40, 0.41, 0.43) * lum + env * 0.32, arete * smoothstep(0.45, 0.85, ecaille) * 0.80);
        float raye = smoothstep(0.66, 0.80, vnoise(vec2(p.z * 2.4 + p.y * 1.2, p.y * 90.0 + ax * 55.0))) * smoothstep(0.30, 0.60, vnoise(vec2(p.z * 1.3 + 4.0, p.y * 2.1)));
        col = mix(col, mix(vec3(0.20, 0.19, 0.18), vec3(0.40, 0.41, 0.43), raye) * lum + env * 0.18 * raye, raye * use * 0.65);
      }
      // <<< DÉTAIL
      // intérieur mis à nu par une pièce partie : tôle brute sombre, éclairée comme le reste (pas un trou noir)
      // >>> DÉTAIL ce qu'une pièce partie laisse voir (au lieu d'une tôle brute uniforme) : baie moteur aux ailes couleur caisse, radiateur
      // et tablier ; malle garnie et sa roue de secours ; habitacle en coupe. Le dessous de caisse est traité plus bas, pour toutes les voitures.
      if (mTrou > 0.5) {
        vec3 lumT = SUN_E * ndl * vis * 0.9 + ambient(nW) * 1.4;
        float sal = vnoise(vec2(p.x * 11.0 + p.y * 8.0, p.z * 11.0));
        vec3 ct = vec3(0.050, 0.052, 0.056) * (0.55 + 0.75 * sal);
        if (p.z > 1.05) {
          ct = mix(uPaint * 0.50 + 0.008, vec3(0.035, 0.033, 0.030), 0.25 + 0.50 * sal);                 // ailes intérieures : peinture mate, cambouis
          if (n.z < -0.5) {
            // radiateur : faisceau à fines ailettes, boîte à eau, bouchon
            float dRd = sdR2(vec2(p.x, p.y - 0.800), vec2(0.40, 0.105), 0.015);
            ct = mix(ct, vec3(0.012) + vec3(0.085, 0.080, 0.070) * raies(p.x / 0.009, 0.5, 0.009), bord(-dRd));
            ct = mix(ct, vec3(0.030, 0.030, 0.032), bord(-dRd) * bord(p.y - 0.865));
            ct = mix(ct, vec3(0.30, 0.30, 0.31), bord(0.022 - length(vec2(p.x + 0.20, p.y - 0.895))));
          } else if (n.z > 0.5) {
            // tablier : servofrein rond, faisceau qui court
            float rb = length(vec2(p.x + 0.36, p.y - 0.86));
            ct = vec3(0.034, 0.034, 0.037) * (0.7 + 0.5 * sal);
            ct = mix(ct, vec3(0.014), bord(0.115 - rb));
            ct = mix(ct, vec3(0.22, 0.22, 0.23), trait(rb - 0.075, 0.004));
            ct = mix(ct, vec3(0.010), trait(p.y - 0.80 - 0.03 * sin(p.x * 9.0), 0.006) * step(-0.2, p.x));
          } else if (n.y > 0.5) ct = vec3(0.022, 0.021, 0.020) * (0.6 + 0.8 * sal);
        } else if (p.z < -1.6) {
          ct = vec3(0.045, 0.043, 0.040) * (0.70 + 0.60 * vnoise(p.xz * 110.0 + p.y * 60.0));           // moquette de malle
          if (n.y > 0.5) {
            float rr = length(vec2(p.x - 0.14, p.z + 2.02));
            ct = mix(ct, vec3(0.016, 0.016, 0.017) * (0.75 + 0.25 * raies(rr / 0.012, 0.5, 0.012)), bord(0.245 - rr));       // roue de secours à plat
            ct = mix(ct, vec3(0.17, 0.17, 0.18) * (0.6 + 0.4 * bord(length(vec2(abs(p.x - 0.14) - 0.055, abs(p.z + 2.02) - 0.055)) - 0.018)), bord(0.135 - rr));
          }
        } else {
          // portière partie : le siège avant de profil, la planche de bord, le seuil
          vec3 cuir = sellerie();
          ct = cuir * 0.16 + 0.006;
          if (abs(n.x) > 0.5) {
            float dSg = min(sdR2(vec2(p.z + 0.11 + (p.y - 0.86) * 0.20, p.y - 0.86), vec2(0.070, 0.250), 0.040), sdR2(vec2(p.z - 0.15, p.y - 0.600), vec2(0.270, 0.085), 0.050));
            dSg = min(dSg, sdR2(vec2(p.z + 0.170, p.y - 1.165), vec2(0.042, 0.062), 0.030));
            ct = mix(ct, cuir * (0.85 + 0.15 * raies((p.z + p.y) / 0.07, 0.8, 0.07)), bord(-dSg));
            ct = mix(ct, vec3(0.020, 0.019, 0.018), bord(p.z - 0.43) * bord(0.945 - p.y));
            ct = mix(ct, vec3(0.014), trait(sdSeg2(vec2(p.z, p.y), vec2(0.30, 0.84), vec2(0.385, 1.15)), 0.013));
          } else if (n.y > 0.5) ct = mix(cuir * 0.12 + 0.01, vec3(0.30, 0.30, 0.31), trait(ax - 0.90, 0.02));
        }
        col = ct * lumT;
      }
      // verre brisé (remplace le pavage régulier) : toile de fêlures autour d'un point de choc, verre pilé, trou qui laisse voir l'habitacle ;
      // vitres latérales tombées : il en reste des dents dans le joint
      bool lat = side >= max(rwin, wsh);
      float gv = lat ? (p.x < 0.0 ? uGlass.z : uGlass.w) : (wsh >= rwin ? uGlass.x : uGlass.y);       // chaque vitre a son état
      bool sansPorte = lat && (p.x < 0.0 ? uParts.z + uOuvre.x : uParts.w + uOuvre.y) > 0.0 && p.z > zP2 - 0.03;
      if ((gv > 0.5 || sansPorte) && gl > 0.5) {
        vec3 lumV = ambient(nW) + SUN_E * (0.25 + ndl * vis);
        if (sansPorte) col = habV;       // la porte est partie, ou ouverte, avec sa vitre
        else if (lat && gv > 1.5) {
          float kd = p.z * 34.0 + 2.0 * vnoise(vec2(p.z * 9.0, 3.0));
          float reste = min(min(p.y - 0.955, 1.225 + uShape.y - p.y), abs(p.z - zB) - 0.03) - (1.0 - 2.0 * abs(fract(kd) - 0.5)) * (0.004 + 0.075 * pow(hash11(floor(kd) + 7.0 * sign(p.x)), 3.0));
          col = mix(habV, vec3(0.80, 0.86, 0.84) * lumV * (0.30 + 0.45 * vnoise(p.zy * 300.0)), bord(-reste) * 0.85);
        } else {
          vec2 uv = lat ? vec2(p.z - (p.z > zB ? 0.18 : -0.74), p.y - 1.09) : (wsh >= rwin ? vec2(p.x, (p.y - 1.10) * 1.9) : vec2(p.x, uShape.x < 0.5 ? p.z + 1.08 : (p.y - 1.10 - 0.5 * uShape.y) * 1.6));
          float trouV, grV = gCarId + (lat ? 0.37 + 0.11 * sign(p.x) + (p.z > zB ? 0.0 : 0.23) : (wsh >= rwin ? 0.0 : 0.71)) + fract(uDents[0].x * 3.1 + uDents[0].z * 1.7);
          float fel = lat ? verrePile(uv, grV, trouV) : verreBrise(uv, grV, trouV);
          col = mix(col, vec3(0.80, 0.86, 0.84) * lumV * 0.62 + SUN_E * pow(max(dot(R, uSunDir), 0.0), 14.0) * 0.5 * vis, fel);
          col = mix(col, habV, trouV);
        }
      }
      // <<< DÉTAIL
    }
    // <<< CRASH
    // >>> CRASH bandes rayées là où la tôle a frotté ; face intérieure d'une porte ouverte, dessous d'un capot levé
    if (uDmgOn > 0.5 && mTrou < 0.5 && mPiece == 0.0) col = rayer(col, p, SUN_E * ndl * vis + ambient(nW) * aoY, env);
    if (mPiece != 0.0) {
      float aO = mPiece > 1.5 ? uOuvre.z : (mPiece < 0.0 ? uOuvre.x : uOuvre.y);
      vec3 dehors = mPiece > 1.5 ? vec3(0.0, cos(aO), -sin(aO)) : vec3(mPiece * cos(aO), 0.0, sin(aO));
      if (dot(n, dehors) < -0.3) col = vec3(0.032, 0.030, 0.028) * (SUN_E * ndl * vis + ambient(nW)) * (0.85 + 0.3 * vnoise(vec2(p.z * 5.0, p.y * 5.0))) * 0.8 + env * 0.03;
    }
    // <<< CRASH
    // >>> DÉTAIL dessous de caisse en relief : ligne d'échappement et silencieux, arbre de transmission, pont, longerons, carter, réservoir
    if (n.y < -0.55 && p.y < 0.31 && mTrou < 0.5) col = dessousCaisse(p.xz, uCarRot, V, vis, uPaint);
    // <<< DÉTAIL
  } else if (m < 2.5) {
    // roue
    float zf = p.z - 1.40, zr = p.z + 1.42;
    // >>> CRASH même recul pour le dessin de la jante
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
    vec3 tire = vec3(0.016, 0.016, 0.017) * (SUN_E * ndl * vis + ambient(nW) * aoY) + env * 0.025 * F;
    tire *= 1.0 + 0.5 * (1.0 - smoothstep(0.004, 0.009, abs(r - 0.262)));
    vec3 chrome = vec3(0.40, 0.40, 0.42) * (SUN_E * ndl * vis + ambient(nW)) * 0.75 + env * 0.45 + SUN_E * sunSpec * 0.5;
    float still = 1.0 - sat(uCarState.z / 6.0);
    vec3 disc = vec3(0.16, 0.155, 0.15) * (SUN_E * ndl * vis + ambient(nW)) * (0.75 + 0.25 * step(0.5, fract(r * 70.0))) * step(0.062, r) * step(r, 0.175) + vec3(0.010);
    vec3 rim = mix(disc, chrome, spoke);
    float nut = (1.0 - smoothstep(0.009, 0.013, length(vec2(r - 0.088, a5 * 0.628 * r)))) * still;
    rim = mix(rim, vec3(0.02), nut);
    rim = mix(rim, chrome, smoothstep(0.180, 0.188, r));
    rim = mix(chrome * 0.9, rim, smoothstep(0.050, 0.058, r));
    float tread = (1.0 - smoothstep(0.004, 0.010, abs(abs(ax - 0.830) - 0.045))) * smoothstep(0.315, 0.330, r);
    tire *= 1.0 - 0.6 * tread;
    // >>> DÉTAIL une jante par carrosserie (le fastback garde ses cinq branches ; berline : roue tôle couleur caisse, enjoliveur bombé et
    // cerclage ; break : enjoliveur plein à ailettes ; grande berline : rayons croisés) ; flancs de pneu travaillés, pavés de la bande de roulement
    {
      float flou = sat(uCarState.z / 7.0);                       // la roue tourne : les motifs en angle se fondent
      vec3 lumR = SUN_E * ndl * vis + ambient(nW);
      float flanc = smoothstep(0.55, 0.85, abs(n.x));
      float tour = 6.2832 * max(r, 0.02);                        // longueur d'un tour à ce rayon
      float sty = uShape.x + step(0.05, uShape.y) * step(uShape.x, 1.5) * step(0.5, uShape.x) * 2.0;
      vec3 rdir = vec3(0.0, q / max(r, 1e-3));                   // direction radiale, dans le repère de la voiture
      if (sty > 0.5 && sty < 1.5) {
        float ao2 = (fract(ang * 10.0 / 6.2832) - 0.5) * tour / 10.0;
        float ouie = mix(bord(0.012 - length(vec2(r - 0.148, ao2 * 0.5))), 0.25, flou);
        rim = mix(mix(uPaint, vec3(0.03), 0.2) * lumR * 0.9 + env * 0.08 * F, vec3(0.004), ouie * 0.92);
        vec3 RE = reflect(rdW, normalize(uCarRot * normalize(n + rdir * (r / 0.105) * 0.9)));
        vec3 calotte = envCar(RE) * 0.85 + SUN_E * pow(max(dot(RE, uSunDir), 0.0), 200.0) * 12.0 * vis;
        rim = mix(rim, calotte, bord(0.105 - r));
        rim = mix(rim, vec3(0.008), trait(r - 0.109, 0.0035));
        rim = mix(rim, chrome, bord(r - 0.178));
      } else if (sty > 1.5 && sty < 2.5) {
        float ail = mix(raies(ang * 30.0 / 6.2832, 0.5, tour / 30.0), 0.5, flou);
        rim = chrome * mix(1.0, 0.35 + 0.65 * ail, bord(r - 0.070) * bord(0.186 - r));
        rim = mix(rim, uPaint * lumR * 0.9 + env * 0.08 * F, bord(0.052 - r));
        rim = mix(rim, vec3(0.008), max(trait(r - 0.066, 0.003), trait(r - 0.190, 0.003)));
      } else if (sty > 2.5) {
        float ka = ang * 26.0 / 6.2832;
        float fil = mix(max(raies(ka + r * 21.0, 0.24, tour / 26.0), raies(ka - r * 21.0, 0.24, tour / 26.0)), 0.40, flou);
        rim = mix(vec3(0.010) + env * 0.03, chrome, fil);
        vec3 RE = reflect(rdW, normalize(uCarRot * normalize(n + rdir * (r / 0.062) * 0.9)));
        rim = mix(rim, envCar(RE) * 0.85 + SUN_E * pow(max(dot(RE, uSunDir), 0.0), 200.0) * 12.0 * vis, bord(0.062 - r));
        rim = mix(rim, chrome, bord(r - 0.186));
      }
      float fl = flanc * smoothstep(0.214, 0.220, r);
      tire *= 1.0 + 0.40 * trait(r - 0.233, 0.004) * fl - 0.30 * trait(r - 0.299, 0.0025) * fl;
      tire *= 1.0 - 0.20 * raies(r / 0.0055, 0.5, 0.0055) * smoothstep(0.302, 0.306, r) * step(r, 0.326) * fl;
      if (sty > 0.5) tire = mix(tire, vec3(0.40, 0.39, 0.35) * lumR, trait(r - 0.266, sty > 2.5 ? 0.011 : 0.0045) * fl);      // liseré ou flanc blanc
      float pave = mix(raies(ang * 44.0 / 6.2832 + step(ax, 0.830) * 0.5, 0.56, tour / 44.0), 0.56, flou);
      tire *= 1.0 - 0.45 * (1.0 - pave) * (1.0 - flanc) * smoothstep(0.310, 0.325, r);
    }
    // <<< DÉTAIL
    col = mix(rim, tire, smoothstep(0.208, 0.216, r));
    col *= mix(0.35, 1.0, smoothstep(0.84, 0.95, ax)) * mix(0.62, 1.0, aoWheel);
  } else if (m < 3.5) {
    vec3 env = envCar(R);
    col = env * 0.86 * aoY * mix(0.30, 1.0, smoothstep(0.430, 0.475, p.y)) + SUN_E * sunSpec * vis;
    float nl = min(abs(ax - 0.600), abs(ax - 0.385));
    col += vec3(0.30, 0.018, 0.012) * (1.0 - smoothstep(0.04, 0.22, nl)) * smoothstep(0.455, 0.50, p.y) * step(p.z, -2.0) * 0.22;
    // >>> DÉTAIL pare-chocs : jonc de caoutchouc le long de la lame, butoirs garnis ; rétroviseurs : le miroir dans sa coque ; moteur à nu
    {
      vec3 lumC = SUN_E * ndl * vis + ambient(nW) * aoY;
      bool pend = uDmgOn > 0.5 && (p.z < 0.0 ? uCrashC.x : uCrashC.w) > 0.0;
      if (abs(p.z) > 2.30 && !pend) {
        float jonc = trait(p.y - 0.455, 0.0085) * step(0.70, abs(n.z)) * step(ax, 0.90);
        float tampon = bord(0.013 - abs(ax - 0.40)) * step(2.455, abs(p.z + 0.01)) * step(abs(p.y - 0.475), 0.050);
        col = mix(col, vec3(0.014, 0.014, 0.015) * lumC + env * 0.02, max(jonc, tampon));
      }
      if (p.y > 0.93 && ax > 0.90 && abs(p.z - 0.62) < 0.11 && n.z < -0.45) {
        float dMi = (length(vec2((ax - 1.000) / 0.043, (p.y - 1.005) / 0.037)) - 1.0) * 0.037;
        col = mix(col, envCar(R) * 0.95 + SUN_E * sunSpec * vis, bord(-dMi));
        col = mix(col, vec3(0.010), trait(dMi, 0.0028));
      }
      if (uDmgOn > 0.5 && uParts.x > 0.5 && p.z > 1.15 && p.z < 2.00 && ax < 0.60 && p.y > 0.55 && p.y < 0.90) {
        float rf = length(vec2(p.x, p.z - 1.60));
        vec3 teinteM = fract(gCarId * 4.3) < 0.5 ? vec3(0.42, 0.085, 0.015) : vec3(0.020, 0.085, 0.24);      // moteur peint en orange ou en bleu
        vec3 cm;
        if (p.y > 0.793 && rf < 0.185) {
          // filtre à air : couvercle chromé à gorges, écrou papillon ; cartouche plissée sur la tranche
          if (n.y > 0.6) cm = env * 0.80 * (1.0 - 0.55 * max(trait(rf - 0.128, 0.004), trait(rf - 0.050, 0.003))) * (1.0 - 0.8 * bord(0.016 - rf)) + SUN_E * sunSpec * vis;
          else cm = vec3(0.50, 0.40, 0.24) * lumC * (0.50 + 0.50 * raies(atan(p.x, p.z - 1.60) * 64.0 / 6.2832, 0.5, 6.2832 * 0.165 / 64.0));
        } else if (abs(ax - 0.215) < 0.078 && p.y > 0.772) {
          // cache-culbuteurs peints, nervurés, boulonnés
          cm = teinteM * lumC * (0.78 + 0.22 * raies(p.z / 0.045, 0.6, 0.045)) + env * 0.10 * F;
          cm = mix(cm, env * 0.6, bord(0.009 - length(vec2(ax - 0.215, mod(p.z - 1.54, 0.16) - 0.08))) * step(0.5, n.y));
        } else if (ax > 0.385) {
          if (p.x < 0.0) {
            // batterie : bac noir, couvercle gris, six bouchons, deux bornes
            cm = vec3(0.016, 0.016, 0.017) * lumC + env * 0.04 * F;
            if (n.y > 0.6) {
              cm = vec3(0.085, 0.085, 0.090) * lumC;
              cm = mix(cm, vec3(0.42, 0.34, 0.08) * lumC, bord(0.011 - length(vec2(ax - 0.47, mod(p.z - 1.50 + 0.02, 0.04) - 0.02))) * step(abs(p.z - 1.50), 0.118));
              cm = mix(cm, vec3(0.30, 0.30, 0.31) * lumC + env * 0.2, bord(0.013 - length(vec2(ax - 0.425, abs(p.z - 1.50) - 0.125))));
            }
          } else cm = mix(vec3(0.05, 0.16, 0.26), vec3(0.42, 0.44, 0.40), smoothstep(0.715, 0.725, p.y)) * lumC + env * 0.07 * F;      // bocal de lave-glace, à moitié plein
        } else cm = mix(vec3(0.095, 0.095, 0.100), teinteM * 0.75, step(p.y, 0.735)) * lumC * (0.70 + 0.30 * raies(p.z / 0.090, 0.6, 0.090)) + env * 0.04 * F;      // bloc peint, collecteur en fonte
        col = cm;
      }
    }
    // <<< DÉTAIL
  } else if (m > 5.5) {
    vec3 env = envCar(R);
    vec2 pu = vec2(p.x, p.y - 0.345);
    float glyph = step(0.5, hash21(floor(vec2(pu.x * 22.0 + 40.0, pu.y * 12.0)))) * step(abs(pu.y), 0.030) * step(abs(pu.x), 0.130) * (1.0 - sat(fwidth(pu.x * 22.0) * 1.5));
    float edge = max(smoothstep(0.150, 0.158, abs(pu.x)), smoothstep(0.040, 0.046, abs(pu.y)));
    // >>> DÉTAIL plaque : chiffres à segments (tirés au hasard, aucun texte réel), liseré embouti, cadre chromé
    col = mix(plaqueCouleur(pu, SUN_E * ndl * vis + ambient(nW) * aoY, env), env * 0.6, max(bord(abs(pu.x) - 0.152), bord(abs(pu.y) - 0.042)));
    // <<< DÉTAIL
  } else if (m > 4.5) {
    vec2 lc = vec2(min(abs(ax - 0.385), abs(ax - 0.600)), p.y - 0.70);
    float lr = length(lc);
    vec3 env = envCar(R);
    float rings = mix(step(0.5, fract(lr * 46.0)), 0.5, sat(fwidth(lr * 46.0) * 1.3));
    col = vec3(0.19, 0.010, 0.010) * (0.55 + 0.45 * rings) * (ambient(nW) + SUN_E * (0.25 + ndl * vis));
    col += vec3(1.0, 0.045, 0.02) * (0.015 + 0.9 * uCielK.z + 5.5 * uCarState.x) * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
    // >>> DÉTAIL verre des feux : stries rayonnantes au centre, couronne de catadioptre ; au feu intérieur, un centre blanc de recul (orange sur le break)
    {
      float ray = raies(atan(lc.y, lc.x + 1e-6) * 26.0 / 6.2832, 0.5, 6.2832 * max(lr, 0.008) / 26.0);
      float cata = raies(lc.x / 0.0075, 0.55, 0.0075) * raies(lc.y / 0.0075, 0.55, 0.0075);
      col *= mix(0.78 + 0.22 * ray, 0.70 + 0.75 * cata, smoothstep(0.050, 0.054, lr));
      if (abs(ax - 0.385) < abs(ax - 0.600)) {
        vec3 cc = (uShape.x > 1.5 ? vec3(0.55, 0.19, 0.012) : vec3(0.60, 0.58, 0.53)) * (ambient(nW) + SUN_E * (0.25 + ndl * vis)) * 0.50 * (0.75 + 0.25 * ray);
        col = mix(col, cc, bord(0.030 - lr));
        col = mix(col, env * 0.6, trait(lr - 0.0335, 0.0035));
      }
    }
    // <<< DÉTAIL
    env = env / (1.0 + 0.3 * max(env.r, max(env.g, env.b)));
    col += env * (0.02 + 0.30 * pow(1.0 - ndv, 4.0)) + SUN_E * sunSpec * vis * 0.6;
    // >>> CRASH feux de détresse d'une épave ; feu arrière cassé : lentille éteinte et brisée
    if (uDmgOn > 0.5) {
      if (uCrashD.x > 0.0 && abs(ax - 0.600) < abs(ax - 0.385)) col += vec3(1.0, 0.36, 0.02) * 7.0 * uCrashD.x * (0.55 + 0.45 * smoothstep(0.08, 0.01, lr));
      if (mod(floor(uCrashC.z / (p.x < 0.0 ? 1.0 : 2.0)), 2.0) > 0.5) col = vec3(0.020, 0.012, 0.012) * (ambient(nW) + SUN_E * ndl) * (0.5 + 0.8 * hash21(floor(p.xy * 60.0)));
    }
    // <<< CRASH
  } else {
    float core = length(vec2(ax - 0.50, p.y - 0.275));
    col = mix(vec3(0.004), envCar(R) * 0.62, smoothstep(0.022, 0.028, core)) * (0.45 + 0.55 * aoY);
  }
  // >>> DÉTAIL le dessous n'est sombre que tourné vers le sol et près de lui : une voiture sur le toit ou en plein vol montre le sien éclairé
  if (n.y < -0.6) col *= mix(0.12, 1.0, max(smoothstep(-0.55, 0.15, nW.y), smoothstep(0.35, 1.30, wp.y)));
  // <<< DÉTAIL

  vec4 cp = uViewProj * vec4(wp + rdW * (1.35 * gProfV * uOcc3d), 1.0);      // OCCUPANTS : derrière la vitre, la personne déjà dessinée reste visible
  gl_FragDepth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
  o = enc(applyHaze(col, rdW, length(wp - uCam)), 1.0 - hero);
}
`;
