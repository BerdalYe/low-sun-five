// Effets du mode crash : étincelles, éclats de verre, fumée et vapeur, pièces détachées en volume, traces de pneus et de liquide.
// Tout est calculé, aucune image.
import { HEAD, COMMON } from './sh_common.js';

// Particules instanciées. kind : 0 étincelle (trait étiré), 1 éclat de verre, 3 fumée, poussière ou vapeur.
// >>> EFFETS s'y ajoutent : 2 écaille de peinture, 4 flamme, 5 goutte de liquide, 6 éclair du choc, 7 onde au sol, 8 lueur portée sur le décor.
// Quatrième attribut par instance (iExtra) : graine, âge (0 à la naissance, 1 à la fin), sorte fine, paramètre (chaleur d'une fumée, force d'une flamme…).
// <<< EFFETS
export const FX_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iPosSize;
layout(location=2) in vec4 iCol;
layout(location=3) in vec4 iVelKind;
// >>> EFFETS
layout(location=4) in vec4 iExtra;
// <<< EFFETS
uniform mat4 uViewProj;
uniform vec3 uCam;
uniform vec3 uCamR;
uniform vec3 uCamU;
// >>> EFFETS
uniform vec3 uSunDir;
out vec2 vUV;             // fumée : repère du motif, qui tourne avec la bouffée
flat out vec4 vCtr;       // centre et taille
flat out vec4 vEx;        // iExtra
flat out vec4 vAux;       // fumée : direction du soleil dans le plan de la bouffée (xy), la même dans le repère du motif (zw) ; verre : angle
// <<< EFFETS
out vec2 vQ;
out vec4 vCol;
out float vKind;
out vec3 vPos;
void main(){
  vec3 c = iPosSize.xyz;
  float s = iPosSize.w, kind = iVelKind.w;
  vec3 wp;
  // >>> EFFETS
  vec2 uv = aQ;
  vec4 aux = vec4(iVelKind.x, 0.0, 0.0, 0.0);
  bool plein = false;
  if (kind < 0.5 || (kind > 3.5 && kind < 5.5)) {
    // un trait le long d'un axe : étincelle et goutte (centrées), flamme (ancrée à sa base, l'axe va jusqu'à sa pointe)
    vec3 ax = iVelKind.xyz;
    float L = length(ax);
    vec3 dir = L > 1e-4 ? ax / L : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(dir, c - uCam);
    side /= max(length(side), 1e-5);
    if (kind < 0.5) s = max(s, 0.0007 * length(c - uCam));      // une étincelle garde au moins deux pixels de large, même loin
    if (kind > 3.5 && kind < 4.5) wp = c + dir * ((aQ.y * 0.5 + 0.5) * L) + side * (aQ.x * s);
    else wp = c + dir * (aQ.y * (L * 0.5 + s)) + side * (aQ.x * s);
  } else if (kind > 6.5 && kind < 7.5) {
    // à plat sur le sol
    wp = c + vec3(aQ.x * s, 0.0, aQ.y * s);
  } else if (kind > 7.5) {
    // lueurs : un seul carré plein écran pour toutes (le rectangle utile est découpé par le programme, voir drawFx)
    plein = true;
    wp = c;
  } else {
    float a = iVelKind.x, ca = cos(a), sa = sin(a);
    vec2 q = vec2(aQ.x * ca - aQ.y * sa, aQ.x * sa + aQ.y * ca);
    if (kind > 2.5 && kind < 3.5) {
      // fumée : le carré reste d'aplomb (haut = haut de l'image), c'est son motif qui tourne
      uv = q; q = aQ;
      vec2 l2 = vec2(dot(uSunDir, uCamR), dot(uSunDir, uCamU));
      aux = vec4(l2, l2.x * ca - l2.y * sa, l2.x * sa + l2.y * ca);
    }
    if (kind < 2.5) s *= iVelKind.y;          // un éclat posé sur la route s'efface en rétrécissant
    wp = c + uCamR * (q.x * s) + uCamU * (q.y * s);
    if (kind < 2.5 && iExtra.w > 0.5) wp = c + vec3(q.x * s, 0.004, q.y * s);      // posé : à plat sur la chaussée
  }
  vUV = uv;
  vCtr = vec4(c, s);
  vEx = iExtra;
  vAux = aux;
  // <<< EFFETS
  vQ = aQ;
  vCol = iCol;
  vKind = kind;
  vPos = wp;
  // >>> EFFETS
  gl_Position = plein ? vec4(aQ, 0.0, 1.0) : uViewProj * vec4(wp, 1.0);
  // <<< EFFETS
}
`;

export const FX_FS = HEAD + COMMON + `
in vec2 vQ;
in vec4 vCol;
in float vKind;
in vec3 vPos;
// >>> EFFETS
in vec2 vUV;
flat in vec4 vCtr;
flat in vec4 vEx;
flat in vec4 vAux;
uniform vec3 uCamR;
uniform vec3 uCamU;
uniform vec3 uCamF;
uniform vec2 uTanFov;
uniform vec4 uLum[4];             // lueurs : centre et rayon
uniform vec4 uLumC[4];            // de combien chacune multiplie la couleur de ce qu'elle touche, tout près ; .w : 1 si elle existe
// <<< EFFETS
uniform highp sampler2D uDepth;   // profondeur de la scène, copiée juste avant la fumée
uniform vec3 uSoft;               // 1 / largeur, 1 / hauteur, 1 si la copie existe
// >>> CAMÉRAS
uniform vec3 uFum;                // fumée : opacité (1 en conduite, moins pendant un plan de crash), distances où elle commence à se voir et où elle est pleine
// <<< CAMÉRAS
out vec4 o;
float zLin(float d){ return 0.4 * 26000.0 / (26000.0 - d * (26000.0 - 0.4)); }
// >>> EFFETS
// Couleur d'un feu selon sa chaleur : rouge sombre, orange, jaune, puis presque blanc au cœur.
vec3 feu(float T){
  T = max(T, 0.0);
  float h = max(T - 0.7, 0.0);
  return vec3(1.0, 0.20, 0.02) * (T * 1.3) + vec3(1.0, 0.30, 0.04) * (T * T * T * 10.0) + vec3(0.9, 0.75, 0.35) * (h * h * 30.0);
}
// fondu contre la profondeur de la scène, sur la distance donnée (m) : 1 sans copie de profondeur
float fondu(float portee){
  if (uSoft.z < 0.5) return 1.0;
  return clamp((zLin(texture(uDepth, gl_FragCoord.xy * uSoft.xy).r) - zLin(gl_FragCoord.z)) / portee, 0.0, 1.0);
}
// <<< EFFETS
void main(){
  vec3 toF = vPos - uCam;
  float dist = length(toF);
  vec3 I = toF / dist;
  // >>> EFFETS
  if (vKind < 0.5) {
    if (vEx.z > 2.5) {
      // braise : un point qui palpite
      float r = length(vQ), a = 1.0 - smoothstep(0.0, 1.0, r);
      o = enc(vCol.rgb * a * a * vCol.a * (0.55 + 0.45 * sin(uTime * 21.0 + vEx.x * 40.0)), 0.0);
    } else {
      // étincelle : tête vive, presque blanche, et traînée qui s'efface
      float t = vQ.y * 0.5 + 0.5, w = 1.0 - abs(vQ.x);
      float a = w * w * (0.10 + 0.90 * t * t) * (1.0 - smoothstep(0.82, 1.0, t));
      vec3 c = vCol.rgb + vec3(0.55, 0.50, 0.38) * vCol.r * smoothstep(0.55, 0.90, t) * w;
      o = enc(c * a * vCol.a, 0.0);
    }
  } else if (vKind < 2.5) {
    // éclat de verre (clair ou teinté : optiques des feux) ou écaille de peinture : un petit polygone irrégulier, différent pour chacun
    float sd = vEx.x, m = -1.0, a0 = sd * 19.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i), an = a0 + fi * 2.094 + (fract(sd * (31.0 + fi * 17.0)) - 0.5) * 0.9;
      m = max(m, dot(vQ, vec2(cos(an), sin(an))) - (0.30 + 0.36 * fract(sd * (5.0 + fi * 23.0))));
    }
    if (m > 0.0 || dist < 0.8) discard;
    // sa face : elle tournoie en vol, elle repose presque à plat une fois au sol
    float pose = vEx.w, rot = vAux.x, h2 = fract(sd * 71.3), h3 = fract(sd * 157.1);
    float b1 = rot + sd * 9.0, b2 = rot * 0.83 + sd * 40.0;
    vec3 n = pose > 0.5 ? normalize(vec3((h2 - 0.5) * 0.55, 1.0, (h3 - 0.5) * 0.55)) : normalize(vec3(sin(b1) * cos(b2), cos(b1), sin(b1) * sin(b2)));
    vec3 R = reflect(I, n);
    float spec = pow(max(dot(R, uSunDir), 0.0), pose > 0.5 ? 70.0 : 22.0);
    float ndl = abs(dot(n, uSunDir));
    vec3 c;
    if (vKind > 1.5) {
      // peinture : mate d'un côté (apprêt), vernie de l'autre
      c = vCol.rgb * (ambient(n) + SUN_E * ndl * 0.9) + SUN_E * spec * 0.5;
    } else if (vEx.z > 0.5) {
      // optique de feu : plastique teinté, qui s'allume à contre-jour
      float tr = pow(max(dot(I, uSunDir), 0.0), 2.0);
      c = vCol.rgb * (ambient(n) * 1.5 + SUN_E * (0.30 + 0.6 * ndl + 1.1 * tr)) + SUN_E * spec * 5.0;
    } else {
      // verre : presque rien, sauf quand il renvoie le soleil ou le ciel vers l'œil ; au sol, un semis qui scintille quand la caméra bouge
      float sc = smoothstep(0.90, 1.0, fract(sd * 17.0 + dot(I.xz, vec2(3.1, 2.3)) * 2.9 + (pose > 0.5 ? 0.0 : rot * 0.31)));
      float fr = pow(1.0 - abs(dot(I, n)), 3.0);
      c = vec3(0.10, 0.15, 0.14) * (ambient(n) + 0.25) + skyBase(vec3(R.x, abs(R.y), R.z)) * (0.06 + 0.5 * fr) + SUN_E * (spec * 11.0 + sc * 2.6 * max(dot(I, uSunDir) * 0.5 + 0.6, 0.2));
    }
    o = enc(applyHaze(c, I, dist), 1.0);
  } else if (vKind < 3.5) {
    // fumée, vapeur, poussière, boule de feu : un volume fait de deux bruits qui glissent l'un sur l'autre (les volutes se déroulent),
    // éclairé du côté du soleil et sombre de l'autre ; une bouffée chaude rougeoie par ses creux avant de noircir
    float r = length(vQ);
    if (r > 1.0) discard;
    float seed = vEx.x, age = vEx.y, typ = vEx.z, heat = vEx.w;
    vec2 p1 = vUV * (typ > 0.5 && typ < 1.5 ? 1.75 : 1.25) + seed * vec2(37.0, 17.0);
    vec2 p2 = vQ * 2.9 - vUV * 0.8 + seed * vec2(11.0, 53.0) + vec2(0.0, -age * 1.5);
    float n2 = vnoise(p2);
    float n = vnoise(p1) * 0.66 + n2 * 0.34;
    float ero = mix(0.50, 1.05, age) + (typ > 0.5 ? 0.25 : 0.0);      // elle se défait en vieillissant ; la vapeur, la poussière et la fumée noire, tout de suite
    // la fumée noire a du corps et un bord net ; la poussière, la gomme et la vapeur sont des voiles, plus ou moins épais d'un endroit à l'autre
    float noir = step(2.5, typ), e0 = mix(0.10, 0.44, noir);
    float dens = (1.0 - smoothstep(e0, 0.98, r + (n - 0.5) * ero)) * (1.0 - smoothstep(0.76, 1.0, r));      // (rien ne dépasse du disque : pas de bord coupé)
    // >>> CAMÉRAS
    float a = dens * vCol.a * uFum.x * smoothstep(uFum.y, uFum.z, dist) * (uSoft.z > 0.5 ? 1.0 : smoothstep(0.02, 0.5, vPos.y));
    // <<< CAMÉRAS
    a *= mix(0.30 + 1.1 * n, 1.0, noir);
    // fondu contre la profondeur : plus de bord net là où la bouffée traverse une carrosserie ou le sol
    a = min(a * fondu(0.55), 0.97);      // (jamais au-delà de 1 : le mélange inversait les couleurs de derrière — des taches turquoise dans la fumée épaisse)
    if (a < 0.012) discard;
    // fumée noire : la même densité un peu plus loin vers le soleil — s'il y en a moins, ce point est en pleine lumière, sinon il est à l'ombre
    // de la bouffée. Les voiles minces (poussière, gomme, vapeur) se contentent de leur relief : une lecture de bruit de moins par point.
    float sunK = 0.46 + 0.30 * dot(-I, uSunDir);
    if (noir > 0.5) {
      float nL = vnoise(p1 + vAux.zw * 0.34) * 0.66 + n2 * 0.34;
      float densL = 1.0 - smoothstep(e0, 0.98, length(vQ + vAux.xy * 0.26) + (nL - 0.5) * ero);
      sunK = sat(sunK + (dens - densL) * 2.0 + 0.30 * dot(vQ, vAux.xy));
    } else sunK = sat(sunK + (n - 0.5) * 1.0 + 0.50 * dot(vQ, vAux.xy));
    float back = pow(max(dot(I, uSunDir), 0.0), 3.0);
    vec3 amb = ambient(vec3(0.0, 1.0, 0.0)) * (0.52 + 0.40 * sat(0.5 + vQ.y * 0.5));
    // (un voile mince — poussière, vapeur — s'illumine tout entier à contre-jour ; la fumée noire ne laisse passer le soleil que par ses bords)
    vec3 lit = vCol.rgb * ((amb + SUN_E * (0.06 + 1.10 * sunK * sunK)) * (0.70 + 0.30 * n) + SUN_E * back * mix(0.9, (1.0 - dens) * 1.5, noir));
    lit = applyHaze(lit, I, dist);
    vec3 em = vec3(0.0);
    float aE = 0.0;
    if (heat > 0.02) {
      // (un bruit plus fin par-dessus : vue de près, une boule de feu garde son grain)
      float nf = n * 0.72 + 0.28 * vnoise(vUV * 6.5 + seed * vec2(5.0, 3.0) + vec2(0.0, -age * 3.0));
      float T = min(heat * (0.06 + 1.62 * nf) * (1.0 - 0.3 * r * r), 1.12);
      em = feu(T) * smoothstep(0.10, 0.30, T);                      // seuls les creux encore chauds rougeoient
      aE = sat(T * 1.7 - 0.3);
    }
    o = vec4((enc(lit, 1.0).rgb * (1.0 - aE) + enc(em, 1.0).rgb * min(1.0, a * 1.6)) * a, a);
  } else if (vKind < 4.5) {
    // flamme. Deux sortes : la langue, large à la base, effilée et tordue par un bruit qui monte ; le corps du brasier, trapu, troué, qui bouillonne.
    // Blanche et jaune au cœur, orange, rouge sombre au bord : jamais un aplat.
    float seed = vEx.x, age = vEx.y, corps = step(0.5, vEx.z);
    float x = vQ.x, y = vQ.y * 0.5 + 0.5;
    float t = uTime * 3.0 + seed * 31.0;
    // (le bruit est à l'échelle du monde, pas de la flamme : une grande flamme vue de près a autant de détail qu'une petite)
    float xm = x * vCtr.w;
    float n1 = vnoise(vec2(xm * 4.2 + seed * 9.0, vPos.y * 2.3 - t));
    float n2 = vnoise(vec2(xm * 11.0 - seed * 5.0, vPos.y * 5.6 - t * 2.3)) * 0.7 + vnoise(vec2(xm * 27.0 + seed * 3.0, vPos.y * 13.0 - t * 4.0)) * 0.3;
    float cx = x + (n1 - 0.5) * mix(1.25, 0.7, corps) * y;
    float larg = mix(mix(0.92, 0.10, pow(y, 0.75)), mix(1.0, 0.42, y), corps);
    float T = (1.0 - abs(cx) / larg) * mix(0.95, 0.70, corps) + (n1 * 0.55 + n2 * 0.45 - 0.5) * mix(1.45, 2.1, corps) - y * mix(0.62, 0.40, corps);
    T *= vEx.w * smoothstep(0.0, 0.05, y) * (1.0 - corps * smoothstep(0.70, 1.0, y)) * smoothstep(0.0, 0.18, age) * (1.0 - smoothstep(0.50, 1.0, age)) * fondu(0.16) * smoothstep(0.7, 2.2, dist);
    if (T < 0.08) discard;
    // (une flamme cache en partie celles qui sont derrière elle : empilées, elles ne virent pas à l'aplat jaune)
    o = vec4(enc(feu(min(T, 1.08)), 1.0).rgb, sat(T * 1.3 - 0.12) * 0.82);      // (plus couvrantes : au soleil couchant, les flammes à 0,62 se délavaient)
  } else if (vKind < 5.5) {
    // goutte : une larme sombre et luisante
    float r2 = dot(vQ, vQ);
    if (r2 > 1.0 || dist < 0.8) discard;
    float hl = 1.0 - smoothstep(0.0, 0.45, length(vQ - vec2(-0.30, 0.25)));
    o = enc(applyHaze(vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * 0.35) + skyBase(vec3(I.x, 0.5, I.z)) * 0.10 + SUN_E * hl * 1.6, I, dist), 1.0);
  } else if (vKind < 6.5) {
    // éclair du choc : un cœur blanc, un halo, quelques aigrettes
    float r = length(vQ);
    if (r > 1.0) discard;
    float ang = atan(vQ.y, vQ.x), k = 1.0 - r;
    float ray = pow(abs(cos(ang * 2.5 + vEx.x * 6.283)), 26.0) + 0.6 * pow(abs(cos(ang * 3.5 - vEx.x * 21.0)), 40.0);
    float a = exp(-r * r * 26.0) * 1.6 + k * k * 0.10 + ray * k * k * exp(-r * 2.2) * 0.55;
    o = enc(vCol.rgb * a * vCol.a * fondu(0.35), 0.0);
  } else if (vKind < 7.5) {
    // onde de choc : un anneau de poussière soulevée qui court sur le sol
    float r = length(vQ);
    if (r > 1.0) discard;
    float n = vnoise(vPos.xz * 0.9 + vEx.x * 20.0) * 0.6 + vnoise(vPos.xz * 2.7 - vEx.x * 9.0) * 0.4;
    float a = smoothstep(0.74, 0.93, r + (n - 0.5) * 0.16) * (1.0 - smoothstep(0.93, 1.0, r)) * vCol.a * (0.35 + 0.65 * n);
    if (a < 0.01) discard;
    vec3 c = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + SUN_E * 0.75);
    o = vec4(enc(applyHaze(c, I, dist), 1.0).rgb * a, a);
  } else {
    // lueurs des feux et des éclairs sur ce qui les entoure, toutes en une passe : le point de la scène est retrouvé par sa profondeur,
    // sa face par ses voisins à l'image
    vec2 uv = gl_FragCoord.xy * uSoft.xy;
    float zs = zLin(texture(uDepth, uv).r);
    vec2 nd = uv * 2.0 - 1.0;
    vec3 ray = uCamF + uCamR * (nd.x * uTanFov.x) + uCamU * (nd.y * uTanFov.y);
    vec3 W = uCam + ray * zs;
    vec3 nrm = normalize(cross(dFdx(W), dFdy(W)));
    float lz = fwidth(zs);
    if (dot(nrm, ray) > 0.0) nrm = -nrm;
    if (uSoft.z < 0.5 || zs > 600.0) discard;
    bool arete = lz > 0.05 * zs;                                  // sur une arête, les voisins ne sont pas sur la même face : éclairage moyen
    vec3 g = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      if (uLumC[i].w < 0.5) continue;
      vec3 Lv = uLum[i].xyz - W;
      float d2 = dot(Lv, Lv), R2 = uLum[i].w * uLum[i].w;
      if (d2 > R2) continue;
      float att = 1.0 - d2 / R2;
      att = att * att / (1.0 + d2 * 0.30);
      g += uLumC[i].rgb * (att * (arete ? 0.40 : 0.16 + 0.84 * max(dot(nrm, Lv * inversesqrt(d2 + 1e-4)), 0.0)));
    }
    if (g.r + g.g + g.b < 0.004) discard;
    // la lueur multiplie ce qui est déjà à l'image (mélange « couleur de destination ») : une tôle noire reste noire, une tôle claire s'embrase
    o = vec4(uLdr > 0.5 ? sqrt(1.0 + g) - 1.0 : g, 0.0);
  }
  // <<< EFFETS
}
`;

// Pièces détachées : de vraies boîtes, orientées par un quaternion, éclairées face par face.
export const DEB_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNrm;
layout(location=2) in vec4 iPosH;     // centre, demi-côté x
layout(location=3) in vec4 iQuat;     // x, y, z, w
layout(location=4) in vec4 iCol;      // couleur, matière (0 mat, 0,5 tôle peinte, 1 chrome, 2 roue)
layout(location=5) in vec4 iH;        // demi-côtés y, z ; sorte de pièce
// >>> EFFETS iH.w : sorte fine d'un éclat (1 morceau de pare-chocs, 2 enjoliveur, 3 optique de feu) ; iCol.a : matière 3 = plastique teinté d'un feu,
// 4 = pièce calcinée (iCol.r : braise qui rougeoie encore, de 0 à 1)
flat out float vSub;
// <<< EFFETS
uniform mat4 uViewProj;
out vec3 vN;
out vec3 vP;
out vec4 vC;
out vec3 vL;
out vec4 vNl;
vec3 rot(vec4 q, vec3 v){ return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// >>> FORMES la boîte devient une vraie pièce. p : point du cube [-1, 1]³ ; h : demi-côtés ; k : sorte (0 éclat, 2 capot, 3 coffre, 4 porte,
// 5 pare-chocs, 6 rétro) ; sub : sorte fine (pare-chocs : 0 avant, 1 arrière) ; m : matière ; g : graine. Renvoie le point plié, en mètres.
float hs(float n){ return fract(sin(n * 127.1) * 43758.5453); }
vec3 plier(vec3 p, vec3 h, float k, float sub, float m, float g){
  vec3 q = p * h;
  float H = max(h.x, h.z);
  if (k < 0.5) {
    if (sub > 0.5 && sub < 1.5) {
      // tronçon de pare-chocs : un arc, cassé net
      q.z += (p.x * p.x - 0.5) * h.x * 0.45 * (hs(g) > 0.5 ? 1.0 : -1.0);
      q.y += p.x * h.x * 0.15 * (hs(g + 1.0) - 0.5);
    } else if (m > 0.75 && m < 1.5) {
      // baguette chromée : tordue et vrillée
      q.y += p.x * p.x * h.x * 0.30 * (hs(g) - 0.5) * 2.0;
      float tw = p.x * (hs(g + 3.0) - 0.5) * 1.6, c = cos(tw), s = sin(tw);
      q.yz = vec2(c * q.y - s * q.z, s * q.y + c * q.z);
    } else {
      // éclat : contour déchiré (chaque direction rentre plus ou moins : un polygone irrégulier), tôle gondolée
      float a = atan(p.z, p.x);
      float r = 0.60 + 0.22 * sin(a * 2.0 + g * 41.0) + 0.14 * sin(a * 3.0 + g * 93.0) + 0.06 * sin(a * 7.0 + g * 17.0);
      float bord = max(abs(p.x), abs(p.z));
      q.xz *= mix(1.0, r, smoothstep(0.2, 1.0, bord));
      if (m > 0.25) q.y += (sin(g * 13.0) * p.x * p.x - cos(g * 17.0) * p.z * p.z) * H * 0.35;      // tôle peinte : elle se tord
      else q *= 0.85 + 0.3 * hs(dot(floor(p * 1.99), vec3(3.1, 7.7, 1.3)) + g * 9.0);               // plastique : un bloc cassé, facetté
    }
  } else if (k < 3.5) {
    // capot, coffre : bombés, coins arrondis, pliés en travers et froissés
    vec2 c = abs(p.xz), ex = max(c - 0.82, 0.0) / 0.18;
    q.xz *= 1.0 - 0.035 * dot(ex, ex) * step(0.82, min(c.x, c.y));
    q.y += (1.0 - p.x * p.x) * 0.045 + (1.0 - p.z * p.z) * 0.025;
    float ang = g * 6.2831, f = dot(p.xz, vec2(cos(ang), sin(ang))) - (hs(g) - 0.3) * 0.8;
    q.y += max(f, 0.0) * h.x * 0.30 * (hs(g + 2.0) > 0.35 ? 1.0 : -0.6);
    q.y += sin(p.x * 6.0 + g * 30.0) * sin(p.z * 4.5 + g * 11.0) * 0.035 * smoothstep(-0.2, 0.6, f);
    vec2 c1 = vec2(hs(g + 7.0), hs(g + 8.0)) * 1.6 - 0.8, c2 = vec2(hs(g + 9.0), hs(g + 10.0)) * 1.6 - 0.8;      // deux bosses, là où ça a tapé
    q.y -= exp(-dot(p.xz - c1, p.xz - c1) * 6.0) * 0.06 + exp(-dot(p.xz - c2, p.xz - c2) * 9.0) * 0.04;
  } else if (k < 4.5) {
    // portière : galbée, un enfoncement là où elle a été frappée
    q.x += (1.0 - p.z * p.z) * 0.03 - p.y * p.y * 0.02;
    vec2 cc = vec2(hs(g) - 0.5, hs(g + 1.0) * 0.8 - 0.6) * 1.2;
    q.x -= exp(-dot(p.zy - cc, p.zy - cc) * 3.0) * 0.07;
    q.z += p.y * p.y * 0.03 * (hs(g + 4.0) - 0.5);
  } else if (k < 5.5) {
    // pare-chocs : ses bouts s'enroulent vers la voiture, plié en V là où il a pris le coup
    float e = max(abs(p.x) - 0.62, 0.0) / 0.38, sens = sub > 0.5 ? 1.0 : -1.0;
    q.z += sens * e * e * 0.20;
    q.x *= 1.0 - e * e * 0.06;
    float cx = (hs(g) - 0.5) * 1.2;
    q.z += sens * exp(-pow((p.x - cx) * 3.2, 2.0)) * 0.12 * hs(g + 5.0);
    q.y += exp(-pow((p.x - cx) * 3.2, 2.0)) * 0.03 * (hs(g + 6.0) - 0.5);
  }
  return q;
}
// <<< FORMES
void main(){
  vec3 h = vec3(iPosH.w, iH.x, iH.y);
  vL = aPos * h;
  // >>> FORMES : le point plié, et sa normale par différences finies le long de la face
  float k = iH.z, sub = floor(iH.w + 0.001), g = fract(iH.w) + 0.013, m = iCol.a;
  vec3 qL = vL, nL = aNrm;
  if (k < 0.5 || (k > 1.5 && k < 5.5)) {
    vec3 u = abs(aNrm.x) > 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), v = cross(aNrm, u);
    qL = plier(aPos, h, k, sub, m, g);
    vec3 a = plier(aPos + u * 0.04, h, k, sub, m, g) - qL, b = plier(aPos + v * 0.04, h, k, sub, m, g) - qL;
    vec3 nn = cross(a, b);
    nL = length(nn) > 1e-9 ? normalize(nn) * sign(dot(nn, aNrm * h.yzx * h.zxy) + 1e-9) : aNrm;
  }
  vec3 wp = iPosH.xyz + rot(iQuat, qL);
  vN = rot(iQuat, nL);
  // <<< FORMES
  vNl = vec4(aNrm, iH.z);
  // >>> EFFETS
  vSub = iH.w;
  // <<< EFFETS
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
// >>> EFFETS
flat in float vSub;
// <<< EFFETS
float lineAA2(float x, float w){ float f = fwidth(x) + 1e-4; return 1.0 - smoothstep(w - f, w + f, abs(x)); }
out vec4 o;
void main(){
  float sub = floor(vSub + 0.001);      // FORMES : la partie décimale est la graine de forme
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
    // roue : pneu noir strié sur la bande de roulement, jante claire à cinq branches sur les flancs
    float r = length(vL.yz), th = atan(vL.z, vL.y);
    // >>> EFFETS enjoliveur : un disque chromé à cinq fentes, sans pneu
    if (sub > 1.5 && sub < 2.5) {
      float fente = smoothstep(0.35, 0.60, abs(sin(th * 2.5))) * smoothstep(0.050, 0.064, r) * (1.0 - smoothstep(0.132, 0.146, r));
      alb = mix(vec3(0.62, 0.63, 0.65), vec3(0.03), fente * 0.9 * step(0.5, abs(vNl.x)));
      alb *= 1.0 - 0.5 * smoothstep(0.158, 0.164, r) * (1.0 - smoothstep(0.168, 0.174, r));
      mat = 0.9;
    } else
    // <<< EFFETS
    if (abs(vNl.x) > 0.5) {
      float jante = 1.0 - smoothstep(0.200, 0.208, r);
      float branche = smoothstep(0.30, 0.55, abs(sin(th * 2.5))) * smoothstep(0.050, 0.065, r);
      alb = mix(vec3(0.022, 0.022, 0.024), mix(vec3(0.62, 0.63, 0.65), vec3(0.03), branche * (1.0 - smoothstep(0.15, 0.19, r)) * 0.85), jante);
      mat = jante > 0.5 ? 0.9 : 0.0;
    } else { alb = vec3(0.020, 0.020, 0.022) * (0.75 + 0.25 * step(0.5, fract(vL.x * 38.0 + sin(th * 12.0) * 0.25))); mat = 0.0; }
  } else if (vNl.w > 3.5 && vNl.w < 4.5) {
    // portière : la vitre a volé en éclats ; il en reste des dents le long du cadre. Le cadre et l'intérieur restent.
    vec2 w = vec2(vL.z, vL.y);
    float dCadre = min(min(w.y - 0.10, 0.39 - w.y), min(w.x + 0.48, 0.44 - w.x));
    if (dCadre > 0.0) {
      float dent = 0.012 + 0.05 * vnoise(vec2(atan(w.y - 0.25, w.x) * 5.0, fract(vSub) * 50.0));
      if (dCadre > dent) discard;
      alb = vec3(0.02, 0.03, 0.035); mat = 0.6;
    } else if (abs(vNl.x) > 0.5 && abs(vL.y) < 0.36) {
      alb *= 1.0 - 0.5 * lineAA2(vL.y + 0.02, 0.006);      // la ligne de caisse
    }
  }
  // FORMES : les tranches d'une tôle arrachée montrent le métal nu ; dessous d'un capot ou d'un coffre : apprêt gris et nervures
  if (mat > 0.25 && mat < 0.75) {
    bool tranche = (vNl.w > 1.5 && vNl.w < 3.5 && abs(vNl.y) < 0.5) || (vNl.w > 3.5 && vNl.w < 4.5 && abs(vNl.x) < 0.5) || (vNl.w < 0.5 && abs(vNl.y) < 0.5);
    if (tranche) { alb = vec3(0.34, 0.34, 0.35); mat = 0.9; }
    else if (vNl.w > 1.5 && vNl.w < 3.5 && vNl.y < -0.5) {
      // dessous : apprêt gris, un cadre et des renforts en croix
      vec2 hq = vNl.w < 2.5 ? vec2(0.74, 0.62) : vec2(0.70, 0.30), u = vL.xz / hq;
      float rib = max(max(lineAA2(abs(u.x) - 0.86, 0.05), lineAA2(abs(u.y) - 0.80, 0.06)), max(lineAA2(u.x - u.y, 0.05), lineAA2(u.x + u.y, 0.05)) * step(max(abs(u.x), abs(u.y)), 0.86));
      alb = vec3(0.10, 0.10, 0.095) * (0.85 + 0.6 * rib); mat = 0.0;
    }
    else if (vNl.w < 0.5 && vNl.y < -0.5) { alb = vec3(0.12, 0.115, 0.11); mat = 0.0; }
  }
  vec3 dif = alb * (ambient(n) + SUN_E * ndl);
  vec3 col;
  if (mat > 0.75) col = env * alb * 1.5 + SUN_E * spec * 6.0;                      // chrome
  else if (mat > 0.25) col = dif + env * (0.05 + 0.5 * fr) + SUN_E * spec * 1.2;   // tôle peinte, vernie
  else col = dif * (0.8 + 0.2 * vnoise(vL.xz * 40.0));                              // plastique mat, gomme
  // >>> EFFETS
  if (vC.a > 3.5) {
    // pièce calcinée : noire de suie, avec des braises qui rougeoient tant qu'elle brûle
    float g = vnoise(vL.xz * 70.0 + vL.y * 43.0 + uTime * 0.6), br = smoothstep(0.58, 0.85, g) * vC.r;
    col = vec3(0.016, 0.014, 0.013) * (ambient(n) + SUN_E * ndl) * (0.6 + 0.8 * g) + vec3(3.2, 0.62, 0.05) * br * br;
  } else if (vC.a > 2.5) {
    // optique de feu : plastique teinté, brillant, qui s'allume quand le soleil le traverse
    float tr = pow(max(dot(I, uSunDir), 0.0), 2.0);
    col = vC.rgb * (ambient(n) * 1.5 + SUN_E * (0.25 + 0.7 * ndl + 0.9 * tr)) + env * (0.04 + 0.4 * fr) + SUN_E * spec * 3.0;
  }
  // <<< EFFETS
  o = enc(applyHaze(col, I, dist), 1.0);
}
`;

// Sur l'asphalte : traces de pneus (0), filet de liquide (1), flaque (2).
// >>> EFFETS s'y ajoutent : brûlure d'une explosion (3), éclaboussure (4). Les liquides luisent : ils renvoient le ciel et le soleil couchant.
// <<< EFFETS
export const SKID_VS = HEAD + `
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 iSeg;
layout(location=2) in vec4 iPar;
uniform mat4 uViewProj;
out vec2 vQ;
out vec2 vA;
out vec2 vW;
// >>> EFFETS
out float vY;
// <<< EFFETS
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
  // >>> EFFETS
  vY = iPar.z;
  // <<< EFFETS
  gl_Position = uViewProj * vec4(p.x, iPar.z, p.y, 1.0);
}
`;

export const SKID_FS = HEAD + COMMON + `
in vec2 vQ;
in vec2 vA;
in vec2 vW;
// >>> EFFETS
in float vY;
// <<< EFFETS
out vec4 o;
void main(){
  float a;
  vec3 c = vec3(0.0);
  if (vA.y < 0.5) {
    // gomme : deux bandes plus sombres sur les bords du pneu, grain irrégulier
    float g = 0.75 + 0.25 * vnoise(vW * 22.0);
    a = (1.0 - smoothstep(0.55, 1.0, abs(vQ.x))) * (0.72 + 0.28 * smoothstep(0.25, 0.7, abs(vQ.x))) * g * vA.x;
  } else if (vA.y < 1.5) {
    // un filet irrégulier, qui s'interrompt et s'élargit par endroits
    a = (1.0 - smoothstep(0.30, 1.0, abs(vQ.x) + (vnoise(vW * 7.0) - 0.5) * 0.9)) * vA.x * smoothstep(0.30, 0.55, vnoise(vW * 1.9 + 3.7));
    c = vec3(0.012, 0.016, 0.014);
  // >>> EFFETS
  } else if (vA.y > 3.5) {
    // éclaboussure : une tache déchiquetée, avec ses gouttelettes autour
    float an = atan(vQ.y, vQ.x), r = length(vQ);
    float bord = 0.42 + 0.30 * vnoise(vec2(an * 2.2, vW.x * 3.0 + vW.y * 5.0)) + 0.18 * vnoise(vW * 23.0);
    float gout = smoothstep(0.80, 0.90, vnoise(vW * 31.0)) * (1.0 - smoothstep(0.75, 1.0, r));
    a = max(1.0 - smoothstep(bord - 0.10, bord, r), gout) * vA.x;
    c = vec3(0.012, 0.016, 0.014);
  } else if (vA.y > 2.5) {
    // brûlure : suie en étoile, plus dense au centre, striée vers l'extérieur
    float an = atan(vQ.y, vQ.x), r = length(vQ);
    float stries = vnoise(vec2(an * 5.0, r * 1.5 + vW.x * 0.2)) * 0.6 + vnoise(vW * 2.3) * 0.4;
    a = (1.0 - smoothstep(0.12, 0.98, r + (stries - 0.5) * 0.75)) * vA.x * (0.75 + 0.25 * vnoise(vW * 14.0));
    c = vec3(0.004, 0.004, 0.004);
  // <<< EFFETS
  } else {
    float r = length(vQ) + (vnoise(vW * 5.0) - 0.5) * 0.35;
    a = (1.0 - smoothstep(0.55, 0.95, r)) * vA.x;
    c = vec3(0.012, 0.016, 0.014);
  }
  if (a < 0.01) discard;
  // >>> EFFETS un liquide renvoie le ciel, de plus en plus en vue rasante, et le soleil quand on le regarde à contre-jour
  if (vA.y > 0.5 && (vA.y < 2.5 || vA.y > 3.5)) {
    vec3 I = normalize(vec3(vW.x, vY, vW.y) - uCam);
    vec3 R = vec3(I.x, abs(I.y) + 0.02, I.z);
    float fr = 0.10 + 0.90 * pow(1.0 - abs(I.y), 3.0);                // (un sol mouillé luit bien avant l'incidence rasante)
    float onde = 0.75 + 0.5 * vnoise(vW * 9.0);
    c += min(skyBase(normalize(R)), vec3(3.5)) * fr * onde * 0.6;
    a = min(1.0, a * (1.5 + 2.2 * fr));
  }
  // <<< EFFETS
  o = vec4(enc(c, 1.0).rgb, a);
}
`;
