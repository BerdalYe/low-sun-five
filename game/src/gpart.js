// GPU PARTICLES: tens of thousands of sparks, moved by the graphics card. Every particle's state lives in float textures (one
// texel each, see sh_gpart.js); each frame the new ones are written into free texels, two full-screen passes move them all
// (weight, air drag, bounces on the road), and one quad per particle draws them, reading the textures. No compute shaders:
// the same code runs with WebGL2 and WebGPU.
import { Program, makeTarget, freeTarget } from './glx.js';
import { GP_FS_VS, GP_VEL_FS, GP_POS_FS, GP_SPAWN_VS, GP_SPAWN_FS, GP_DRAW_VS, GP_DRAW_FS, GP_SHARD_VS, GP_SHARD_FS, GP_DUST_VS, GP_DUST_FS, GP_SHIFT_FS, GP_COPY_FS } from './sh_gpart.js';

const W = 256, H = 128, CAP = W * H;      // 32768 particles
const NSP = 24576;                        // texels 0 to NSP for sparks and dust (short lives), the rest for what lies on the road
                                          // (shards, flakes, grit: a shower of sparks never takes their place)
const MAXQ = 6000;                        // new ones per frame
const QS = 17;                            // floats per new one: P (4), V (4), A (4), B (4), slot

export class GpuParticles {
  // returns null where it can't run (no float render targets)
  static create(gl) {
    try {
      if (!gl.getExtension('EXT_color_buffer_float')) return null;      // (float textures to draw into)
      const g = new GpuParticles(gl);
      return g.ok ? g : (g.free(), null);
    } catch (e) { console.warn('GPU particles off:', e); return null; }
  }
  constructor(gl) {
    this.gl = gl;
    const fmt = { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, filter: gl.NEAREST };
    this.P = [makeTarget(gl, W, H, fmt), makeTarget(gl, W, H, fmt)];
    this.V = [makeTarget(gl, W, H, fmt), makeTarget(gl, W, H, fmt)];
    this.A = makeTarget(gl, W, H, fmt); this.B = makeTarget(gl, W, H, fmt);
    this.ok = [...this.P, ...this.V, this.A, this.B].every((t) => t.ok);
    if (!this.ok) return;
    this.cur = 0;
    for (const t of [...this.P, ...this.V, this.A, this.B]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.pVel = new Program(gl, GP_FS_VS, GP_VEL_FS, 'gpuParticlesVel');
    this.pPos = new Program(gl, GP_FS_VS, GP_POS_FS, 'gpuParticlesPos');
    this.pSpawn = new Program(gl, GP_SPAWN_VS, GP_SPAWN_FS, 'gpuParticlesSpawn');
    this.pDraw = new Program(gl, GP_DRAW_VS, GP_DRAW_FS, 'gpuParticlesDraw');
    this.pShard = new Program(gl, GP_SHARD_VS, GP_SHARD_FS, 'gpuParticlesShards');
    this.pDust = new Program(gl, GP_DUST_VS, GP_DUST_FS, 'gpuParticlesDust');
    this.pShift = new Program(gl, GP_FS_VS, GP_SHIFT_FS, 'gpuParticlesShift');
    this.pCopy = new Program(gl, GP_FS_VS, GP_COPY_FS, 'gpuParticlesCopy');
    const quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    // new ones: one quad each, its state per instance
    this.q = new Float32Array(MAXQ * QS); this.nq = 0;
    this.spawnVao = gl.createVertexArray(); gl.bindVertexArray(this.spawnVao);
    let b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    this.qBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.qBuf); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(1 + i); gl.vertexAttribPointer(1 + i, i < 4 ? 4 : 1, gl.FLOAT, false, QS * 4, i * 16); gl.vertexAttribDivisor(1 + i, 1); }
    // drawing: one quad per texel, its index per instance
    this.drawVao = gl.createVertexArray(); gl.bindVertexArray(this.drawVao);
    b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    const idx = new Float32Array(CAP); for (let i = 0; i < CAP; i++) idx[i] = i;
    b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 4, 0); gl.vertexAttribDivisor(1, 1);
    this.emptyVao = gl.createVertexArray();
    gl.bindVertexArray(null);
    this.ring = 0; this.used = 0;          // sparks: next texel to fill, texels ever used
    this.ringS = 0; this.usedS = 0;        // shards (from NSP)
    this.t = 0; this.until = -1;           // simulated time, when the last living one dies
    this.pending = 0;                      // time to simulate at the next update (crash.js: slowed in slow motion)
    this.ox = 0; this.oz = 0;              // positions are kept around this point (float precision: the road runs for 100 km)
    this.wx = 0; this.wz = 0;              // the wind (m/s): dust and flakes drift with it
    this.nDust = 0;                        // dust grains sent since everything died (none: no dust pass)
  }
  free() {
    const gl = this.gl;
    for (const t of [...(this.P || []), ...(this.V || []), this.A, this.B]) freeTarget(gl, t);
  }
  get alive() { return this.t < this.until || this.nq > 0; }
  // everything gone at once (a new game, far from here)
  clear() {
    const gl = this.gl;
    for (const t of this.P) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.nq = 0; this.until = -1; this.used = 0; this.usedS = 0; this.nDust = 0;
  }
  put(slot, x, y, z, vx, vy, vz, life, gy, size, kw, r, g, b, spin) {
    if (!this.alive) { this.ox = Math.round(x); this.oz = Math.round(z); this.nDust = 0; }      // (all gone: start again around here)
    const o = this.nq++ * QS, q = this.q;
    // (the next update moves everything by the time already gone by this frame, new ones included: placed back by as
    // much, they are drawn where they were born — at speed, a frame is 40 cm: the exhaust started under the car)
    const back = Math.min(this.pending, 0.1);
    q[o] = x - vx * back - this.ox; q[o + 1] = Math.max(y - vy * back, gy + 0.02); q[o + 2] = z - vz * back - this.oz; q[o + 3] = life + back;
    q[o + 4] = vx; q[o + 5] = vy; q[o + 6] = vz; q[o + 7] = 0;
    q[o + 8] = gy; q[o + 9] = life; q[o + 10] = size; q[o + 11] = kw;
    q[o + 12] = r; q[o + 13] = g; q[o + 14] = b; q[o + 15] = spin;
    q[o + 16] = slot;
    this.until = Math.max(this.until, this.t + this.pending + life + 0.1);
  }
  // a spark: kind 0 ordinary, 1 thin and bright, 2 heavy; heat 0.5 to 1; gy: the ground's height under it
  spark(x, y, z, vx, vy, vz, life, size, kind, heat, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, life, gy, size, kind * 2 + Math.min(0.999, Math.max(0.5, heat)), 0, 0, 0, 0);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1);
  }
  // a shard: lens false for glass, true for a light's tinted plastic (r, g, b); it lies on the road for `life` seconds
  shard(x, y, z, vx, vy, vz, life, size, lens, r, g, b, spin, gy) { this.lying(lens ? 4 : 3, x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy); }
  // a flake of paint (r, g, b its colour): it flutters down and lies on the road
  flake(x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy) { this.lying(5, x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy); }
  // a crumb of asphalt, earth or concrete
  grit(x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy) { this.lying(6, x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy); }
  lying(kind, x, y, z, vx, vy, vz, life, size, r, g, b, spin, gy) {
    if (this.nq >= MAXQ) return;
    this.put(NSP + this.ringS, x, y, z, vx, vy, vz, life, gy, size, kind * 2 + Math.random() * 0.999, r, g, b, spin);
    this.ringS = (this.ringS + 1) % (CAP - NSP); this.usedS = Math.min(CAP - NSP, this.usedS + 1);
  }
  // a little puff of fine dust (r, g, b its colour, a its opacity), carried by the air; size: its radius at birth (it grows
  // three and a half times)
  dust(x, y, z, vx, vy, vz, life, size, r, g, b, a, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, life, gy, size, 14 + Math.random() * 0.999, r, g, b, a);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1); this.nDust++;
  }
  // a wisp of exhaust: grey (0 soot to 1 white vapour), (wx, wz) the car's wake (m/s), a its opacity
  exhaust(x, y, z, vx, vy, vz, life, size, grey, wx, wz, a, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, life, gy, size, 16 + Math.random() * 0.999, grey, wx, wz, a);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1); this.nDust++;
  }
  // a wisp of crash or fire smoke: grey, how fast the heat lifts it (m/s), how fast it spreads (m/s), opacity
  smoke(x, y, z, vx, vy, vz, life, size, grey, rise, grow, a, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, life, gy, size, 22 + Math.random() * 0.999, grey, rise, grow, a);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1); this.nDust++;
  }
  // an ember rising from a fire
  ember(x, y, z, vx, vy, vz, life, size, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, life, gy, size, 20 + Math.random() * 0.999, 0, 0, 0, 0);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1);
  }
  // a drop of water (spray, splashes): a its opacity
  water(x, y, z, vx, vy, vz, size, a, gy) {
    if (this.nq >= MAXQ) return;
    this.put(this.ring, x, y, z, vx, vy, vz, 1.2, gy, size, 18 + Math.random() * 0.999, 0, 0, 0, a);
    this.ring = (this.ring + 1) % NSP; this.used = Math.min(NSP, this.used + 1); this.nDust++;
  }
  // the exhaust keeps the system alive as long as one drives: when the car is far from the point positions are kept around,
  // everything is moved to a new one (float precision)
  rebase(x, z) {
    if (!this.alive || Math.abs(x - this.ox) + Math.abs(z - this.oz) < 400) return;
    const gl = this.gl, dx = Math.round(x) - this.ox, dz = Math.round(z) - this.oz, c = this.cur, n = 1 - c;
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    gl.viewport(0, 0, W, H);
    gl.bindVertexArray(this.emptyVao);
    this.pShift.use().set('uP', 0).set('uShift', dx, dz);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.P[n].fb);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.P[c].tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    // (the speeds go with them: the other speed texture is rewritten at the next step)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.V[n].fb);
    this.pCopy.use().set('uP', 0);
    gl.bindTexture(gl.TEXTURE_2D, this.V[c].tex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
    this.cur = n; this.ox += dx; this.oz += dz;
    // (new ones waiting to be written were placed around the old point)
    for (let i = 0; i < this.nq; i++) { this.q[i * QS] -= dx; this.q[i * QS + 2] -= dz; }
  }
  // before the frame is drawn: write the new ones, then move everything by the time gone by
  update() {
    const gl = this.gl;
    if (!this.alive) { this.pending = 0; return; }
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    gl.viewport(0, 0, W, H);
    const tex = (u, t) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); };
    if (this.nq) {
      gl.bindVertexArray(this.spawnVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.qBuf); gl.bufferData(gl.ARRAY_BUFFER, this.q.subarray(0, this.nq * QS), gl.DYNAMIC_DRAW);
      this.pSpawn.use();
      const c = this.cur;
      for (const [w, t] of [[0, this.P[c]], [1, this.V[c]], [2, this.A], [3, this.B]]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        this.pSpawn.set('uSize', W, H, w);
        gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.nq);
      }
      this.nq = 0;
    }
    gl.bindVertexArray(this.emptyVao);
    let left = Math.min(this.pending, 0.1);
    this.pending = 0;
    while (left > 1e-5) {
      const dt = Math.min(left, 1 / 60); left -= dt; this.t += dt;
      const c = this.cur, n = 1 - c;
      this.pVel.use().set('uP', 0).set('uV', 1).set('uA', 2).set('uB', 3).set('uStep', dt, this.t % 1000, this.wx, this.wz);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.V[n].fb);
      tex(0, this.P[c].tex); tex(1, this.V[c].tex); tex(2, this.A.tex); tex(3, this.B.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.pPos.use().set('uP', 0).set('uVn', 1).set('uA', 2).set('uStep', dt, this.t % 1000, this.wx, this.wz);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.P[n].fb);
      tex(0, this.P[c].tex); tex(1, this.V[n].tex); tex(2, this.A.tex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.cur = n;
    }
    tex(0, null); tex(1, null); tex(2, null); tex(3, null); gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
  }
  // the shards, opaque (depth written, no blending)
  drawShards(setCommon, ox, oz, hero) {
    if (!this.alive || !this.usedS) return;
    const gl = this.gl, c = this.cur;
    setCommon(this.pShard);
    this.pShard.set('uHeroW', hero[0], hero[1], hero[2], 0);
    this.pShard.set('uP', 8).set('uV', 9).set('uA', 10).set('uB', 11).set('uDraw', W, ox - this.ox, oz - this.oz, NSP);
    gl.disable(gl.CULL_FACE);
    const units = [[8, this.P[c]], [9, this.V[c]], [10, this.A], [11, this.B]];
    for (const [u, t] of units) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t.tex); }
    gl.bindVertexArray(this.drawVao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.usedS);
    for (const [u] of units) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.activeTexture(gl.TEXTURE0);
  }
  // the dust, into the scene (premultiplied blending set)
  drawDust(setCommon, ox, oz, hero) {
    if (!this.alive || !this.used || !this.nDust) return;
    const gl = this.gl, c = this.cur;
    setCommon(this.pDust);
    this.pDust.set('uHeroW', hero[0], hero[1], hero[2], 0);
    this.pDust.set('uP', 8).set('uV', 9).set('uA', 10).set('uB', 11).set('uDraw', W, ox - this.ox, oz - this.oz, 0);
    gl.disable(gl.CULL_FACE);
    const units = [[8, this.P[c]], [9, this.V[c]], [10, this.A], [11, this.B]];
    for (const [u, t] of units) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t.tex); }
    gl.bindVertexArray(this.drawVao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.used);
    for (const [u] of units) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.activeTexture(gl.TEXTURE0);
  }
  // the sparks, into the scene (its framebuffer bound, additive blending set): ox, oz the world's origin, streak: seconds of
  // travel shown
  draw(setCommon, ox, oz, streak) {
    if (!this.alive || !this.used) return;
    const gl = this.gl, c = this.cur;
    setCommon(this.pDraw);
    this.pDraw.set('uP', 8).set('uV', 9).set('uA', 10).set('uDraw', W, ox - this.ox, oz - this.oz, streak);
    gl.disable(gl.CULL_FACE);
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, this.P[c].tex);
    gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, this.V[c].tex);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, this.A.tex);
    gl.bindVertexArray(this.drawVao);
    gl.drawArraysInstanced(gl.TRIANGLE_FAN, 0, 4, this.used);
    for (const u of [8, 9, 10]) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.activeTexture(gl.TEXTURE0);
  }
}
