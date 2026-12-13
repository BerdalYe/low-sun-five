// The player's car as a mesh: reads the GLB file (no library), buffers, drawing.
// The file comes from Blender: X = left side, Y = up, Z = forward. The game has +X to the right: we flip X and the triangle winding.
import { Program } from './glx.js';
import { CARMESH_VS, CARMESH_FS, CARMESH_DEPTH_FS } from './sh_carmesh.js';
import { fetchPacked } from './unpack.js';

const MATS = ['paint', 'chrome', 'glass', 'rubber', 'black', 'lens_red', 'lens_clear', 'lens_amber', 'reflector', 'leather',
  'interior_dark', 'wheel_metal', 'brake', 'under', 'wood', 'dial'];
const TRANSP = new Set(['glass', 'lens_clear']);
// Part groups: 0 the rest, 1 front bumper, 2 rear bumper, 3 and 4 left and right mirrors,
// 5 hood, 6 trunk, 7 and 8 left and right doors. The last four are cut out of the shell on load.
const GROUPES = [['front_bumper', 1], ['rear_bumper', 2], ['ext_mirror_L', 3], ['ext_mirror_R', 4], ['ext_handle_L', 7], ['ext_handle_R', 8]];
const NG = 9;
function groupInShell(cx, cy, cz, nx, ny) {
  if (ny > 0.45 && Math.abs(cx) < 0.79 && cy > 0.74 && cz > 1.00 && cz < 2.17) return 5;
  if (ny > 0.45 && Math.abs(cx) < 0.73 && cy > 0.83 && cz < -1.60 && cz > -2.22) return 6;
  if (Math.abs(nx) > 0.45 && Math.abs(cx) > 0.76 && cy > 0.27 && cy < 1.30 && cz > -0.42 && cz < 0.72) return cx < 0 ? 7 : 8;
  return 0;
}
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readGlb(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('invalid GLB file');
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jl)));
  const bin0 = 20 + jl + 8;
  const acc = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView], nc = NCOMP[a.type];
    const off = bin0 + (bv.byteOffset || 0) + (a.byteOffset || 0);
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array, 5122: Int16Array, 5120: Int8Array }[a.componentType];
    const stride = bv.byteStride || T.BYTES_PER_ELEMENT * nc;
    const out = new Float32Array(a.count * nc);
    const read = { 5126: 'getFloat32', 5125: 'getUint32', 5123: 'getUint16', 5121: 'getUint8', 5122: 'getInt16', 5120: 'getInt8' }[a.componentType];
    const norm = a.normalized ? { 5123: 1 / 65535, 5121: 1 / 255, 5122: 1 / 32767, 5120: 1 / 127 }[a.componentType] || 1 : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) out[k * nc + c] = dv[read](off + k * stride + c * T.BYTES_PER_ELEMENT, true) * norm;
    return { data: out, nc, count: a.count };
  };
  const local = (n) => {
    if (n.matrix) return n.matrix.slice();
    const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
    const [x, y, z, w] = q;
    return [
      (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
      t[0], t[1], t[2], 1];
  };
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let v = 0; for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = v; } return o; };
  const parent = {};
  json.nodes.forEach((n, i) => (n.children || []).forEach(c => { parent[c] = i; }));
  const monde = (i) => (i in parent ? mul(monde(parent[i]), local(json.nodes[i])) : local(json.nodes[i]));
  const pieces = [];
  json.nodes.forEach((n, i) => {
    if (n.mesh === undefined) return;
    const M = monde(i), prims = [];
    for (const pr of json.meshes[n.mesh].primitives) {
      if (pr.mode !== undefined && pr.mode !== 4) continue;
      const pos = acc(pr.attributes.POSITION), nrm = pr.attributes.NORMAL !== undefined ? acc(pr.attributes.NORMAL) : null;
      const col = pr.attributes.COLOR_0 !== undefined ? acc(pr.attributes.COLOR_0) : null;
      const idx = pr.indices !== undefined ? acc(pr.indices).data : Float32Array.from({ length: pos.count }, (_, k) => k);
      const mat = pr.material !== undefined ? json.materials[pr.material].name : 'paint';
      prims.push({ pos, nrm, col, idx, mat });
    }
    pieces.push({ name: n.name || '', M, prims });
  });
  return pieces;
}

export class CarMesh {
  constructor(gl) {
    this.gl = gl;
    this.ready = false;
    this.prog = new Program(gl, CARMESH_VS, CARMESH_FS, 'car-mesh');
    this.wheels = [];
    this.tris = 0;
    // shadow map: the car alone, seen from the sun, in its own frame
    this.shadowProg = new Program(gl, CARMESH_VS, CARMESH_DEPTH_FS, 'car-shadow');
    this.shN = 2048;      // SHADOWS: finer shadow map (1024 before)
    this.shTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.shTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.shN, this.shN);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.shFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shTex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    this.shOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    this.shMat = new Float32Array(16);
    this.id3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }

  // Renders the car seen from the sun. sun: sun direction in the world; rot: 3×3 car → world matrix (by columns).
  // poser(prog) lets the caller set its damage uniforms; the pose itself stays the identity.
  renderShadow(c, sun, rot, putDown, dm) {
    if (!this.shOk) return;
    const gl = this.gl, pr = this.shadowProg, M = this.shMat;
    const L = [rot[0] * sun[0] + rot[1] * sun[1] + rot[2] * sun[2], rot[3] * sun[0] + rot[4] * sun[1] + rot[5] * sun[2], rot[6] * sun[0] + rot[7] * sun[1] + rot[8] * sun[2]];
    const f = [-L[0], -L[1], -L[2]];
    let r = [f[2], 0, -f[0]];                                   // haut × avant
    const rl = Math.hypot(r[0], r[1], r[2]) || 1; r = [r[0] / rl, r[1] / rl, r[2] / rl];
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    const R = 2.95, cx = 0, cy = 0.66, cz = 0;
    const line = (v, k) => { M[k] = v[0] / R; M[4 + k] = v[1] / R; M[8 + k] = v[2] / R; M[12 + k] = -(cx * v[0] + cy * v[1] + cz * v[2]) / R; };
    line(r, 0); line(u, 1); line(f, 2);
    M[3] = 0; M[7] = 0; M[11] = 0; M[15] = 1;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shFb);
    gl.viewport(0, 0, this.shN, this.shN);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    pr.use();
    if (putDown) putDown(pr);
    pr.set('uViewProj', M); pr.set('uCarPos', 0, 0, 0); pr.set('uCarRot', this.id3);
    gl.bindVertexArray(this.va);
    pr.set('uWheelSpin', 0, 0, 0, 0); pr.set('uSpin', 0, 0);
    const P = this.goneList(dm), W = this._roues;
    for (let g = 0; g < NG; g++) if (!P[g] && this.opaque[g][1]) gl.drawElements(gl.TRIANGLES, this.opaque[g][1], gl.UNSIGNED_INT, this.opaque[g][0] * 4);
    for (const w of this.wheels) {
      if (W[w.rank]) continue;
      pr.set('uWheelSpin', w.piv[0], w.piv[1], w.piv[2], 1);
      pr.set('uSpin', c.wheel % (Math.PI * 2), w.front ? c.steer * 0.32 : 0);
      gl.drawElements(gl.TRIANGLES, w.count, gl.UNSIGNED_INT, w.start * 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  async load(url) {
    // LOADING: the packed copy (url + '.gz', a third of the size: tools/pack_models.py), the original if it is missing
    this.build(readGlb(await fetchPacked(url + '.gz', url)));
    this.ready = true;
    return this;
  }

  build(pieces) {
    const gl = this.gl;
    const V = [];                                   // 8 floats per vertex
    const batches = { opaque: Array.from({ length: NG }, () => []), verre: Array.from({ length: NG }, () => []), wheelSet: [] };
    let nv = 0;
    const unknowns = new Set();
    const dupes = new Map();                      // shell vertex copied into a group: (index × 16 + group) → index
    for (const pc of pieces) {
      const roue = /^wheel_/.test(pc.name), M = pc.M;
      const grp = (GROUPES.find(g => pc.name.startsWith(g[0])) || [0, 0])[1];
      const piv = roue ? [-M[12], M[13], M[14]] : null;
      const wOp = [], wVe = [];
      for (const pr of pc.prims) {
        let mi = MATS.indexOf(pr.mat.replace(/\.\d+$/, ''));
        if (mi < 0) { unknowns.add(pr.mat); mi = 4; }
        const base = nv, P = pr.pos.data, N = pr.nrm ? pr.nrm.data : null, C = pr.col;
        for (let k = 0; k < pr.pos.count; k++) {
          const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
          let px = M[0] * x + M[4] * y + M[8] * z, py = M[1] * x + M[5] * y + M[9] * z, pz = M[2] * x + M[6] * y + M[10] * z;
          if (!roue) { px += M[12]; py += M[13]; pz += M[14]; }
          let nx = 0, ny = 1, nz = 0;
          if (N) {
            const a = N[k * 3], b = N[k * 3 + 1], c = N[k * 3 + 2];
            nx = M[0] * a + M[4] * b + M[8] * c; ny = M[1] * a + M[5] * b + M[9] * c; nz = M[2] * a + M[6] * b + M[10] * c;
            const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
          }
          V.push(-px, py, pz, -nx, ny, nz, mi + 32 * grp, C ? C.data[k * C.nc] : 1);
          nv++;
        }
        const verre = TRANSP.has(pr.mat), shell = !roue && !grp && /^body_(shell|glass|trim)/.test(pc.name);
        for (let k = 0; k + 2 < pr.idx.length; k += 3) {
          const a = base + pr.idx[k], b = base + pr.idx[k + 2], c = base + pr.idx[k + 1];
          let g = grp;
          if (shell) {
            const cx = (V[a * 8] + V[b * 8] + V[c * 8]) / 3, cy = (V[a * 8 + 1] + V[b * 8 + 1] + V[c * 8 + 1]) / 3, cz = (V[a * 8 + 2] + V[b * 8 + 2] + V[c * 8 + 2]) / 3;
            g = groupInShell(cx, cy, cz, (V[a * 8 + 3] + V[b * 8 + 3] + V[c * 8 + 3]) / 3, (V[a * 8 + 4] + V[b * 8 + 4] + V[c * 8 + 4]) / 3);
            if (verre && g < 7) g = 0;                     // only the door windows follow their part
            // the triangle changes group: its vertices too (copied, once per group), so the shader knows which part it
            // is drawing (hood and doors swing on their hinge when their latch has given way)
            if (g) {
              const dup = (i) => {
                const key = i * 16 + g;
                let j = dupes.get(key);
                if (j === undefined) { j = nv++; dupes.set(key, j); for (let q = 0; q < 8; q++) V.push(V[i * 8 + q]); V[j * 8 + 6] = mi + 32 * g; }
                return j;
              };
              (verre ? batches.verre : batches.opaque)[g].push(dup(a), dup(b), dup(c));
              continue;
            }
          }
          (roue ? (verre ? wVe : wOp) : (verre ? batches.verre : batches.opaque)[g]).push(a, b, c);
        }
      }
      if (roue) batches.wheelSet.push({ name: pc.name, piv, idx: wOp.concat(wVe), front: piv[2] > 0 });
    }
    if (unknowns.size) console.warn('unknown materials in the car:', [...unknowns].join(', '));
    // >>> ENGINE BAY the model has nothing under the hood: when the hood came off (group 5), you saw a black hole with smoke coming out.
    // A simple bay, always there but hidden by the hood: floor, inner wings, firewall, engine block, chrome valve covers,
    // air filter, radiator, battery. Everything stays under the hood panel (y < 0.83; hood between z 1.00 and 2.17, |x| < 0.79).
    const boite = (cx, cy, cz, hx, hy, hz, mat) => {
      const mi = MATS.indexOf(mat), C = [cx, cy, cz], H = [hx, hy, hz];
      for (let a = 0; a < 3; a++) for (const sg of [1, -1]) {
        const b = (a + 1) % 3, c = (a + 2) % 3, base = nv, n = [0, 0, 0]; n[a] = sg;
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const q = [C[0], C[1], C[2]];
          q[a] += sg * H[a]; q[b] += su * H[b]; q[c] += sv * H[c];
          V.push(q[0], q[1], q[2], n[0], n[1], n[2], mi, 1);
          nv++;
        }
        // triangle winding: facing outwards (the opposite face turns the other way)
        if (sg > 0) batches.opaque[0].push(base, base + 1, base + 2, base, base + 2, base + 3);
        else batches.opaque[0].push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    };
    boite(0, 0.40, 1.58, 0.76, 0.015, 0.55, 'under');                 // bay floor
    boite(-0.76, 0.61, 1.58, 0.015, 0.21, 0.55, 'interior_dark');     // inner wings
    boite(0.76, 0.61, 1.58, 0.015, 0.21, 0.55, 'interior_dark');
    boite(0, 0.62, 1.03, 0.76, 0.22, 0.015, 'interior_dark');         // firewall
    boite(0, 0.60, 2.11, 0.62, 0.19, 0.03, 'black');                  // radiator
    boite(0, 0.58, 1.44, 0.26, 0.16, 0.36, 'wheel_metal');            // engine block
    boite(-0.17, 0.77, 1.44, 0.09, 0.03, 0.33, 'chrome');             // valve covers
    boite(0.17, 0.77, 1.44, 0.09, 0.03, 0.33, 'chrome');
    boite(0, 0.80, 1.40, 0.17, 0.025, 0.17, 'black');                 // air filter
    boite(0, 0.66, 1.90, 0.05, 0.05, 0.20, 'rubber');                 // hose to the radiator
    boite(0.52, 0.62, 1.78, 0.12, 0.10, 0.15, 'black');               // battery
    boite(-0.50, 0.66, 1.70, 0.10, 0.12, 0.10, 'wheel_metal');        // expansion tank
    // <<< ENGINE BAY
    const I = [];
    const tidy = (L) => L.map(l => { const r = [I.length, l.length]; for (const v of l) I.push(v); return r; });
    this.opaque = tidy(batches.opaque);
    // a wheel's slot in the damage: FL, FR, RL, RR
    this.wheels = batches.wheelSet.map(w => { const r = { name: w.name, piv: w.piv, front: w.front, rank: (w.front ? 0 : 2) + (w.piv[0] > 0 ? 1 : 0), start: I.length, count: w.idx.length }; for (const v of w.idx) I.push(v); return r; });
    this.verre = tidy(batches.verre);
    this.tris = I.length / 3;
    this.va = gl.createVertexArray();
    gl.bindVertexArray(this.va);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(I), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  // Which groups have left the car, from the crash module's damage (dm may be missing).
  goneList(dm) {
    const P = this._partis || (this._partis = new Uint8Array(NG)), W = this._roues || (this._roues = new Uint8Array(4));
    P.fill(0); W.fill(0);
    if (!dm) return P;
    const p = dm.parts;
    if (dm.bumpF >= 2) P[1] = 1;
    if (dm.bumpR >= 2) P[2] = 1;
    if (p) { P[3] = p.mirrors[0]; P[4] = p.mirrors[1]; P[5] = p.hood; P[6] = p.trunk; P[7] = p.doors[0]; P[8] = p.doors[1]; for (let i = 0; i < 4; i++) W[i] = p.wheels[i]; }
    return P;
  }

  // The pose uniforms (uCarPos, uCarRot, uCarRoad, uCarState, uPaint…) are set by the caller, as for the ray-traced car.
  drawOpaque(c, dm) {
    const gl = this.gl, pr = this.prog, P = this.goneList(dm), W = this._roues;
    gl.bindVertexArray(this.va);
    pr.set('uPass', 0); pr.set('uWheelSpin', 0, 0, 0, 0); pr.set('uSpin', 0, 0);
    for (let g = 0; g < NG; g++) if (!P[g] && this.opaque[g][1]) gl.drawElements(gl.TRIANGLES, this.opaque[g][1], gl.UNSIGNED_INT, this.opaque[g][0] * 4);
    for (const w of this.wheels) {
      if (W[w.rank]) continue;
      pr.set('uWheelSpin', w.piv[0], w.piv[1], w.piv[2], 1);
      pr.set('uSpin', c.wheel % (Math.PI * 2), w.front ? c.steer * 0.32 : 0);
      gl.drawElements(gl.TRIANGLES, w.count, gl.UNSIGNED_INT, w.start * 4);
    }
  }

  drawGlass(dm) {
    const gl = this.gl, pr = this.prog, P = this.goneList(dm);
    gl.bindVertexArray(this.va);
    pr.set('uPass', 1); pr.set('uWheelSpin', 0, 0, 0, 0); pr.set('uSpin', 0, 0);
    for (let g = 0; g < NG; g++) if (!P[g] && this.verre[g][1]) gl.drawElements(gl.TRIANGLES, this.verre[g][1], gl.UNSIGNED_INT, this.verre[g][0] * 4);
  }

  // A part detached from the player's car, at its pose (list from crash.pieces()): the real mesh part, not a box.
  // A vertex v is drawn at pos + rot · (v - centre): just set uCarRot = rot and uCarPos = pos - rot · centre.
  drawPiece(e) {
    const gl = this.gl, pr = this.prog, R = e.rot;
    let span = null, ctr = e.centreOf, roue = null;
    if (e.subKind === 'roue') { roue = this.wheels.find(w => w.rank === e.rank); if (!roue) return; ctr = roue.piv; span = [roue.start, roue.count]; }
    else {
      const g = { capot: 5, coffre: 6, porte: 7 + (e.rank ? 1 : 0), parechoc: 1 + (e.rank ? 1 : 0), retro: 3 + (e.rank ? 1 : 0) }[e.subKind];
      if (g === undefined || !this.opaque[g][1]) return;
      span = this.opaque[g];
    }
    pr.set('uCarRot', R);
    pr.set('uCarPos', e.pos[0] - (R[0] * ctr[0] + R[3] * ctr[1] + R[6] * ctr[2]), e.pos[1] - (R[1] * ctr[0] + R[4] * ctr[1] + R[7] * ctr[2]), e.pos[2] - (R[2] * ctr[0] + R[5] * ctr[1] + R[8] * ctr[2]));
    pr.set('uDmgOn', 0); pr.set('uShadowOn', 0); pr.set('uPass', 0); pr.set('uSpin', 0, 0);
    if (roue) pr.set('uWheelSpin', roue.piv[0], roue.piv[1], roue.piv[2], 1); else pr.set('uWheelSpin', 0, 0, 0, 0);
    gl.bindVertexArray(this.va);
    gl.drawElements(gl.TRIANGLES, span[1], gl.UNSIGNED_INT, span[0] * 4);
  }
}
