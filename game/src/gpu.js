// WebGPU backend: the part of WebGL 2 the game uses, carried out with WebGPU.
// The game keeps one renderer, written against WebGL; on WebGPU it talks to this object instead of a WebGL context.
// The shaders come from tools/wgsl.mjs (GLSL -> WGSL with naga, game/src/wgsl_gen.js), found by a key of their GLSL text.
// Why: Chrome on Windows compiles WebGPU shaders with DXC, far faster than WebGL's FXC (the car: 3 s instead of 17 to 47 s).
// How it keeps WebGL's behaviour:
//   - render targets hold their rows the GL way up (the vertex shaders flip y), so the shaders read them unchanged;
//     the screen is a texture too, flipped onto the canvas at the end of each frame;
//   - commands are recorded in one encoder and submitted at the end of the task (a microtask), or sooner when the game
//     rewrites a buffer or texture the pending commands still use (WebGL's ordering);
//   - pipelines (shader + vertex layout + blending + depth + targets) are made on first use and kept.

// a key for one program's GLSL text (the same here and in tools/wgsl.mjs)
export function glslKey(vs, fs) {
  const s = vs + '\0' + fs;
  let h1 = 0x811c9dc5, h2 = 7;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (Math.imul(h2, 31) + c) | 0; }
  return (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36) + '.' + s.length.toString(36);
}
const OFF_KEY = 'lowsun.webgpu.failed';
const COLD = /\nconst float LS_COLD_\d+ = 0\.0;\n$/;      // (the ?coldgl=1 test's addition: not part of the key)

// The WebGPU context, or null (no WebGPU, no adapter, or a shader without its WGSL): then the game uses WebGL.
// Nothing touches the canvas before every check has passed, so WebGL can still take it.
export async function createGPUGL(canvas, opts = {}) {
  if (!navigator.gpu || typeof WebGL2RenderingContext === 'undefined') return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: opts.powerPreference || 'high-performance' });
  if (!adapter) return null;
  const [{ WGSL }, { programs }] = await Promise.all([import('./wgsl_gen.js'), import('./shader_list.js')]);
  const missing = (await programs()).filter(([, vs, fs]) => !WGSL[glslKey(vs, fs)]).map((p) => p[0]);
  if (missing.length) { console.warn('WebGPU: shaders without WGSL (run node tools/wgsl.mjs):', missing.join(', ')); return null; }
  // SAFETY: WebGPU failed here before with these same shaders (an error, a lost device): WebGL, until the shaders change
  const build = glslKey(Object.keys(WGSL).sort().join(','), '');
  let off = null; try { off = localStorage.getItem(OFF_KEY); } catch { /* private mode */ }
  if (off === build && !opts.forceWebGPU) { console.info('WebGPU failed before on this device: using WebGL'); return null; }
  const features = ['float32-filterable', 'float32-blendable'].filter((f) => adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredFeatures: features });
  // every shader through this browser's compiler first: one refused, and the game stays on WebGL
  const mods = new Map();
  const infos = await Promise.all(Object.values(WGSL).flatMap((w) => [w.vs, w.fs].map((code) => { const m = device.createShaderModule({ code }); mods.set(code, m); return m.getCompilationInfo(); })));
  const bad = infos.flatMap((i) => i.messages.filter((x) => x.type === 'error'));
  if (bad.length) { console.warn('WebGPU: shader refused, using WebGL:', bad[0].message); device.destroy(); return null; }
  const ctx = canvas.getContext('webgpu');
  if (!ctx) { device.destroy(); return null; }
  const g = new GPUGL(canvas, adapter, device, ctx, WGSL, new Set(features), opts);
  g.mods = mods; g.build = build;
  return g;
}

const TU = () => GPUTextureUsage, BU = () => GPUBufferUsage;
let nextId = 1;

class Tex {
  constructor() { this.id = nextId++; this.target = 0; this.gpu = null; this.fmt = ''; this.w = 0; this.h = 0; this.layers = 1; this.mips = 1; this.serial = 0; this.views = null; this.p = { min: 0x2702, mag: 0x2601, ws: 0x2901, wt: 0x2901, cmode: 0, cfunc: 0x0203 }; }
  view(desc, key) { let v = this.views.get(key); if (!v) { v = this.gpu.createView(desc); v.__id = nextId++; this.views.set(key, v); } return v; }
  sampleView() { return this.view({ dimension: this.layers === 6 ? 'cube' : '2d' }, 's'); }
  attachView(level, layer) { return this.view({ dimension: '2d', baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }, 'a' + level + '.' + layer); }
}
class Buf { constructor() { this.id = nextId++; this.gpu = null; this.size = 0; this.serial = 0; } }
class VAO { constructor() { this.attrs = []; this.elem = null; } }
class FB { constructor() { this.id = nextId++; this.color = null; this.depth = null; this.noColor = false; this.pending = null; } }

const FMT_BYTES = { rgba8unorm: 4, rgba16float: 8, rgba32float: 16, rgba16uint: 8, depth32float: 4 };

export class GPUGL {
  constructor(canvas, adapter, device, ctx, WGSL, features, opts) {
    const C = WebGL2RenderingContext;
    for (const k of Object.keys(C)) if (/^[A-Z][A-Z0-9_]*$/.test(k)) this[k] = C[k];
    this.isWebGPU = true;
    this.canvas = canvas; this.adapter = adapter; this.device = device; this.ctx = ctx; this.WGSL = WGSL; this.features = features; this.opts = opts;
    this.canvasFmt = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format: this.canvasFmt, alphaMode: 'opaque' });
    const info = adapter.info || {};
    this.rendererName = `WebGPU (${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ')})${info.isFallbackAdapter ? ' software' : ''}`;
    let nErr = 0;
    this.t0 = performance.now();
    device.addEventListener('uncapturederror', (e) => { if (nErr++ < 20) console.error('WebGPU:', e.error.message); this.failed(); });
    device.lost.then((i) => { if (i.reason !== 'destroyed') { console.error('WebGPU device lost:', i.message); this.failed(true); } });
    // state, as WebGL has it
    this.units = Array.from({ length: 16 }, () => ({ t2d: null, cube: null }));
    this.unit = 0; this.arrayBuf = null; this.defVao = new VAO(); this.vao = this.defVao; this.prog = null; this.rb = null;
    this.defFb = new FB(); this.defFb.color = { tex: new Tex(), level: 0, layer: 0 }; this.defFb.isDefault = true;
    this.fb = this.defFb; this.readFb = this.defFb;
    this.st = { blend: false, bf: [1, 0, 1, 0], depthTest: false, depthFunc: C.LESS, depthMask: true, cull: false, cullFace: C.BACK, poly: false, polyF: 0, polyU: 0, scissor: false, sbox: [0, 0, 0, 0], vp: [0, 0, canvas.width, canvas.height], clear: [0, 0, 0, 0] };
    this.unpackAlign = 4;
    // recording
    this.enc = null; this.pass = null; this.passFb = null; this.serial = 1; this.frameQueued = false; this.trash = []; this.pool = new Map(); this.pendingFbs = new Set(); this.screenDirty = false;
    this.arenaSize = 1 << 20; this.arena = device.createBuffer({ size: this.arenaSize, usage: BU().UNIFORM | BU().COPY_DST }); this.arenaCpu = new Uint8Array(this.arenaSize); this.arenaOff = 0; this.arenaGen = 1;
    this.samplers = new Map(); this.bgls = new Map();
    this.makeDummies(); this.makeUtilPipelines();
    this.ext = {
      EXT_color_buffer_float: {}, EXT_color_buffer_half_float: {}, EXT_float_blend: {},
      KHR_parallel_shader_compile: { COMPLETION_STATUS_KHR: 0x91B1 },
      WEBGL_debug_renderer_info: { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 },
      WEBGL_lose_context: { loseContext: () => {}, restoreContext: () => {} },
    };
  }
  // SAFETY: something went wrong on WebGPU: the next start uses WebGL; in the first seconds (or with the device gone), restart now
  failed(lost = false) {
    if (this.opts.forceWebGPU) return;
    try { localStorage.setItem(OFF_KEY, this.build); } catch { /* private mode */ }
    if (!this.reloading && (lost || performance.now() - this.t0 < 20000)) { this.reloading = true; location.reload(); }
  }
  get drawingBufferWidth() { return this.canvas.width; }
  get drawingBufferHeight() { return this.canvas.height; }
  getExtension(n) { return this.ext[n] || null; }
  getSupportedExtensions() { return Object.keys(this.ext); }
  getContextAttributes() { return { ...this.opts }; }
  isContextLost() { return false; }
  getError() { return this.NO_ERROR; }
  flush() {}
  finish() { this.submit(); }
  pixelStorei(p, v) { if (p === this.UNPACK_ALIGNMENT) this.unpackAlign = v; }
  getParameter(p) {
    switch (p) {
      case this.VIEWPORT: return new Int32Array(this.st.vp);
      case this.FRAMEBUFFER_BINDING: case this.DRAW_FRAMEBUFFER_BINDING: return this.fb === this.defFb ? null : this.fb;
      case this.RENDERER: case 0x9246: return this.rendererName;
      case this.VENDOR: case 0x9245: return (this.adapter.info && this.adapter.info.vendor) || 'WebGPU';
      case this.VERSION: return 'WebGL 2.0 (on WebGPU)';
      case this.MAX_TEXTURE_SIZE: return this.device.limits.maxTextureDimension2D;
      default: return null;
    }
  }

  // ---------- recording, submitting, presenting ----------
  encoder() {
    if (!this.enc) { this.enc = this.device.createCommandEncoder(); }
    if (!this.frameQueued) { this.frameQueued = true; queueMicrotask(() => this.endTask()); }
    return this.enc;
  }
  endPass() { if (this.pass) { this.pass.end(); this.pass = null; this.passFb = null; } }
  runPendingClears() { for (const fb of this.pendingFbs) if (fb.pending) { this.beginPass(fb); this.endPass(); } this.pendingFbs.clear(); }
  submit() {
    if (!this.enc) return;
    this.endPass(); this.runPendingClears();
    if (this.arenaOff) this.device.queue.writeBuffer(this.arena, 0, this.arenaCpu, 0, this.arenaOff);
    this.device.queue.submit([this.enc.finish()]);
    this.enc = null; this.arenaOff = 0; this.serial++;
    for (const b of this.trash) { if (b.destroyLater) b.destroy(); else this.release(b); }
    this.trash.length = 0;
  }
  // the frame onto the canvas now (to copy the canvas in the same task: photos, replays)
  presentNow() { this.endTask(); }
  endTask() {
    this.frameQueued = false;
    if (this.screenDirty) {
      this.screenDirty = false;
      const enc = this.encoder(); this.endPass(); this.runPendingClears();
      const back = this.defFb.color.tex;
      if (back.gpu) {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', clearValue: [0, 0, 0, 1], storeOp: 'store' }] });
        pass.setPipeline(this.util.present);
        pass.setBindGroup(0, this.device.createBindGroup({ layout: this.util.present.getBindGroupLayout(0), entries: [{ binding: 0, resource: back.sampleView() }] }));
        pass.draw(3); pass.end();
      }
    }
    this.submit();
    this.frameQueued = false;
  }
  // GPU buffers: reused once the commands using them are submitted
  getBuffer(size, usage) {
    const k = size + '|' + usage, l = this.pool.get(k);
    if (l && l.length) return l.pop();
    const b = this.device.createBuffer({ size, usage }); b.__k = k; return b;
  }
  release(b) { let l = this.pool.get(b.__k); if (!l) this.pool.set(b.__k, (l = [])); if (l.length < 8) l.push(b); else b.destroy(); }
  retire(b, used) { if (!b) return; if (used) this.trash.push(b); else this.release(b); }
  retireTex(t, used) { if (!t) return; if (used) { t.destroyLater = true; this.trash.push(t); } else t.destroy(); }

  // ---------- state ----------
  enable(c) { this.cap(c, true); }
  disable(c) { this.cap(c, false); }
  cap(c, on) {
    const s = this.st;
    if (c === this.BLEND) s.blend = on; else if (c === this.DEPTH_TEST) s.depthTest = on; else if (c === this.CULL_FACE) s.cull = on;
    else if (c === this.POLYGON_OFFSET_FILL) s.poly = on; else if (c === this.SCISSOR_TEST) s.scissor = on;
  }
  blendFunc(a, b) { this.st.bf = [a, b, a, b]; }
  blendFuncSeparate(a, b, c, d) { this.st.bf = [a, b, c, d]; }
  blendEquation() {}
  depthFunc(f) { this.st.depthFunc = f; }
  depthMask(m) { this.st.depthMask = !!m; }
  cullFace(m) { this.st.cullFace = m; }
  frontFace() {}
  colorMask() {}
  polygonOffset(f, u) { this.st.polyF = f; this.st.polyU = u; }
  scissor(x, y, w, h) { this.st.sbox = [x, y, w, h]; }
  viewport(x, y, w, h) { this.st.vp = [x, y, w, h]; }
  clearColor(r, g, b, a) { this.st.clear = [r, g, b, a]; }
  clearDepth() {}
  clear(mask) {
    const fb = this.fb;
    if (this.pass && this.passFb === fb) this.endPass();
    const p = fb.pending || (fb.pending = {});
    if (mask & this.COLOR_BUFFER_BIT) p.color = this.st.clear.slice();
    if ((mask & this.DEPTH_BUFFER_BIT) && this.st.depthMask) p.depth = true;
    this.pendingFbs.add(fb); this.encoder();
  }

  // ---------- buffers ----------
  createBuffer() { return new Buf(); }
  deleteBuffer(b) { if (b && b.gpu) { this.retire(b.gpu, b.serial === this.serial); b.gpu = null; } }
  bindBuffer(t, b) { if (t === this.ARRAY_BUFFER) this.arrayBuf = b; else if (t === this.ELEMENT_ARRAY_BUFFER) this.vao.elem = b; }
  boundBuf(t) { return t === this.ARRAY_BUFFER ? this.arrayBuf : this.vao.elem; }
  bufferData(t, src, usage) {
    const b = this.boundBuf(t); if (!b) return;
    const size = typeof src === 'number' ? src : src.byteLength;
    const need = Math.max(256, Math.ceil(size / 256) * 256);
    // WebGL's "orphaning": new contents while the pending commands still read the old ones -> another GPU buffer
    if (!b.gpu || b.gpu.size !== need || b.serial === this.serial) {
      this.retire(b.gpu, b.serial === this.serial);
      b.gpu = this.getBuffer(need, BU().VERTEX | BU().INDEX | BU().COPY_DST | BU().COPY_SRC);
      b.serial = 0;
    }
    b.size = size;
    if (typeof src !== 'number') this.write(b.gpu, 0, src);
  }
  bufferSubData(t, off, src, srcOff = 0, len) {
    const b = this.boundBuf(t); if (!b || !b.gpu) return;
    if (b.serial === this.serial) this.submit();
    let view = ArrayBuffer.isView(src) ? src : new Uint8Array(src);
    if (srcOff || len !== undefined) { const el = view.BYTES_PER_ELEMENT || 1; view = new Uint8Array(view.buffer, view.byteOffset + srcOff * el, (len !== undefined ? len : view.length - srcOff) * el); }
    this.write(b.gpu, off, view);
  }
  write(gpu, off, src) {
    let u8 = ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src);
    if (u8.byteLength % 4) { const p = new Uint8Array(Math.ceil(u8.byteLength / 4) * 4); p.set(u8); u8 = p; }
    const n = Math.min(u8.byteLength, gpu.size - off);
    if (n > 0) this.device.queue.writeBuffer(gpu, off, u8, 0, n);
  }

  // ---------- vertex arrays ----------
  createVertexArray() { return new VAO(); }
  deleteVertexArray() {}
  bindVertexArray(v) { this.vao = v || this.defVao; }
  attr(i) { return this.vao.attrs[i] || (this.vao.attrs[i] = { on: false, buf: null, size: 4, type: this.FLOAT, norm: false, stride: 0, offset: 0, div: 0 }); }
  enableVertexAttribArray(i) { this.attr(i).on = true; }
  disableVertexAttribArray(i) { this.attr(i).on = false; }
  vertexAttribPointer(i, size, type, norm, stride, offset) { Object.assign(this.attr(i), { buf: this.arrayBuf, size, type, norm, stride, offset }); }
  vertexAttribDivisor(i, d) { this.attr(i).div = d; }

  // ---------- textures ----------
  createTexture() { return new Tex(); }
  deleteTexture(t) { if (t && t.gpu) { this.retireTex(t.gpu, t.serial === this.serial); t.gpu = null; } }
  activeTexture(u) { this.unit = u - this.TEXTURE0; }
  bindTexture(target, t) { const u = this.units[this.unit]; if (target === this.TEXTURE_CUBE_MAP) u.cube = t; else u.t2d = t; if (t && !t.target) t.target = target; }
  bound(target) { const u = this.units[this.unit]; return target === this.TEXTURE_CUBE_MAP ? u.cube : u.t2d; }
  texParameteri(target, p, v) {
    const t = this.bound(target); if (!t) return;
    if (p === this.TEXTURE_MIN_FILTER) t.p.min = v; else if (p === this.TEXTURE_MAG_FILTER) t.p.mag = v;
    else if (p === this.TEXTURE_WRAP_S) t.p.ws = v; else if (p === this.TEXTURE_WRAP_T) t.p.wt = v;
    else if (p === this.TEXTURE_COMPARE_MODE) t.p.cmode = v; else if (p === this.TEXTURE_COMPARE_FUNC) t.p.cfunc = v;
  }
  fmtOf(internal, format, type) {
    switch (internal) {
      case this.RGBA8: return 'rgba8unorm';
      case this.RGBA16F: return 'rgba16float';
      case this.RGBA32F: return 'rgba32float';
      case this.RGB16UI: case this.RGBA16UI: return 'rgba16uint';
      case this.DEPTH_COMPONENT24: case this.DEPTH_COMPONENT32F: case this.DEPTH_COMPONENT16: return 'depth32float';
      case this.RGBA: return type === this.FLOAT ? 'rgba32float' : type === this.HALF_FLOAT ? 'rgba16float' : 'rgba8unorm';
    }
    throw new Error('WebGPU: texture format ' + internal + ' not supported');
  }
  alloc(t, fmt, w, h, layers, mips) {
    if (t.gpu && t.fmt === fmt && t.w === w && t.h === h && t.layers === layers && t.mips >= mips) return;
    if (this.pass && this.passUses(t)) this.endPass();
    this.retireTex(t.gpu, t.serial === this.serial);
    t.gpu = this.device.createTexture({ size: [w, h, layers], format: fmt, mipLevelCount: mips, usage: TU().TEXTURE_BINDING | TU().COPY_DST | TU().COPY_SRC | TU().RENDER_ATTACHMENT });
    t.fmt = fmt; t.w = w; t.h = h; t.layers = layers; t.mips = mips; t.views = new Map(); t.serial = 0;
  }
  passUses(t) { const f = this.passFb; return !!f && ((f.color && f.color.tex === t) || (f.depth && f.depth.tex === t)); }
  texStorage2D(target, levels, internal, w, h) { const t = this.bound(target); if (t) this.alloc(t, this.fmtOf(internal), w, h, target === this.TEXTURE_CUBE_MAP ? 6 : 1, levels); }
  texImage2D(target, level, internal, a, b, c, d, e, f) {
    const cube = target !== this.TEXTURE_2D, t = this.bound(cube ? this.TEXTURE_CUBE_MAP : this.TEXTURE_2D);
    if (!t || level) return;
    const layer = cube ? target - this.TEXTURE_CUBE_MAP_POSITIVE_X : 0;
    if (f === undefined && d === undefined) {      // (target, level, internal, format, type, image)
      const src = c, w = src.naturalWidth || src.videoWidth || src.width, h = src.naturalHeight || src.videoHeight || src.height;
      this.alloc(t, this.fmtOf(internal, a, b), w, h, cube ? 6 : 1, 1);
      if (t.serial === this.serial) this.submit();
      this.device.queue.copyExternalImageToTexture({ source: src }, { texture: t.gpu, origin: [0, 0, layer] }, [w, h]);
      return;
    }
    const w = a, h = b, format = d, type = e, data = f;
    const fmt = this.fmtOf(internal, format, type);
    if (cube) { if (!t.gpu || t.w !== w || t.fmt !== fmt) this.alloc(t, fmt, w, h, 6, 1); } else this.alloc(t, fmt, w, h, 1, 1);
    if (data) this.upload(t, 0, 0, w, h, layer, internal, data);
  }
  texSubImage2D(target, level, x, y, w, h, format, type, data) {
    const cube = target !== this.TEXTURE_2D, t = this.bound(cube ? this.TEXTURE_CUBE_MAP : this.TEXTURE_2D);
    if (!t || !t.gpu || level) return;
    this.upload(t, x, y, w, h, cube ? target - this.TEXTURE_CUBE_MAP_POSITIVE_X : 0, 0, data);
  }
  upload(t, x, y, w, h, layer, internal, data) {
    if (t.serial === this.serial) this.submit();      // (the pending commands read the old contents)
    let src = data;
    if (internal === this.RGB16UI || (t.fmt === 'rgba16uint' && data.length === w * h * 3)) {      // no 3-channel textures in WebGPU: pad to 4
      const o = new Uint16Array(w * h * 4); for (let i = 0, n = w * h; i < n; i++) { o[i * 4] = data[i * 3]; o[i * 4 + 1] = data[i * 3 + 1]; o[i * 4 + 2] = data[i * 3 + 2]; }
      src = o;
    }
    const bpr = w * FMT_BYTES[t.fmt];
    this.device.queue.writeTexture({ texture: t.gpu, origin: [x, y, layer] }, src, { bytesPerRow: bpr, rowsPerImage: h }, [w, h, 1]);
  }
  generateMipmap(target) {
    const t = this.bound(target); if (!t || !t.gpu) return;
    const full = 1 + Math.floor(Math.log2(Math.max(t.w, t.h)));
    if (full <= 1) return;
    const enc = this.encoder(); this.endPass();
    if (t.mips < full) {      // reallocate with a full chain, keeping level 0
      const old = t.gpu, used = t.serial === this.serial;
      t.gpu = this.device.createTexture({ size: [t.w, t.h, t.layers], format: t.fmt, mipLevelCount: full, usage: TU().TEXTURE_BINDING | TU().COPY_DST | TU().COPY_SRC | TU().RENDER_ATTACHMENT });
      enc.copyTextureToTexture({ texture: old }, { texture: t.gpu }, [t.w, t.h, t.layers]);
      this.trash.push(Object.assign(old, { destroyLater: true })); void used;
      t.mips = full; t.views = new Map();
    }
    const pipe = this.util.mip[t.fmt]; if (!pipe) return;
    for (let layer = 0; layer < t.layers; layer++) for (let l = 1; l < t.mips; l++) {
      const src = t.view({ dimension: '2d', baseMipLevel: l - 1, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 }, 'm' + (l - 1) + '.' + layer);
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: t.attachView(l, layer), loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store' }] });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.util.linear }] }));
      pass.draw(3); pass.end();
    }
    t.serial = this.serial;
  }

  // ---------- framebuffers ----------
  createFramebuffer() { return new FB(); }
  deleteFramebuffer(f) { if (f && this.passFb === f) this.endPass(); if (f) this.pendingFbs.delete(f); }
  bindFramebuffer(t, f) {
    f = f || this.defFb;
    if (t === this.READ_FRAMEBUFFER) this.readFb = f; else if (t === this.DRAW_FRAMEBUFFER) this.fb = f; else { this.fb = f; this.readFb = f; }
  }
  framebufferTexture2D(t, att, texTarget, tex, level) {
    const fb = t === this.READ_FRAMEBUFFER ? this.readFb : this.fb;
    if (this.passFb === fb) this.endPass();
    const a = tex ? { tex, level, layer: texTarget === this.TEXTURE_2D ? 0 : texTarget - this.TEXTURE_CUBE_MAP_POSITIVE_X } : null;
    if (att === this.DEPTH_ATTACHMENT) fb.depth = a; else fb.color = a;
  }
  createRenderbuffer() { return { tex: new Tex() }; }
  deleteRenderbuffer(r) { if (r) this.deleteTexture(r.tex); }
  bindRenderbuffer(t, r) { this.rb = r; }
  renderbufferStorage(t, internal, w, h) { if (this.rb) this.alloc(this.rb.tex, this.fmtOf(internal), w, h, 1, 1); }
  framebufferRenderbuffer(t, att, rt, r) {
    const fb = t === this.READ_FRAMEBUFFER ? this.readFb : this.fb;
    if (this.passFb === fb) this.endPass();
    const a = r ? { tex: r.tex, level: 0, layer: 0 } : null;
    if (att === this.DEPTH_ATTACHMENT) fb.depth = a; else fb.color = a;
  }
  checkFramebufferStatus() { const f = this.fb; return (f.color && f.color.tex.gpu) || (f.depth && f.depth.tex.gpu) || f === this.defFb ? this.FRAMEBUFFER_COMPLETE : this.FRAMEBUFFER_INCOMPLETE_ATTACHMENT; }
  drawBuffers(list) { this.fb.noColor = list.length === 1 && list[0] === this.NONE; }
  readBuffer() {}
  blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask) {
    const src = this.readFb, dst = this.fb;
    if (!(mask & this.DEPTH_BUFFER_BIT) || !src.depth || !dst.depth) return;      // (the game only copies depth, same size)
    const enc = this.encoder(); this.endPass();
    if (src.pending) { this.beginPass(src); this.endPass(); }
    if (dst.pending) dst.pending.depth = false;
    const a = src.depth.tex, b = dst.depth.tex, w = Math.min(a.w, b.w, sx1 - sx0), h = Math.min(a.h, b.h, sy1 - sy0);
    enc.copyTextureToTexture({ texture: a.gpu }, { texture: b.gpu }, [w, h, 1]);
    a.serial = b.serial = this.serial;
  }

  // ---------- passes ----------
  beginPass(fb) {
    const enc = this.encoder();
    this.endPass();
    if (fb === this.defFb) {      // the screen: a texture the size of the canvas
      const t = fb.color.tex, w = Math.max(1, this.canvas.width), h = Math.max(1, this.canvas.height);
      if (t.w !== w || t.h !== h) this.alloc(t, 'rgba8unorm', w, h, 1, 1);
      this.screenDirty = true;
    }
    const p = fb.pending; fb.pending = null; this.pendingFbs.delete(fb);
    const col = fb.color && !fb.noColor && fb.color.tex.gpu ? fb.color : null, dep = fb.depth && fb.depth.tex.gpu ? fb.depth : null;
    const desc = { colorAttachments: [] };
    if (col) { desc.colorAttachments.push({ view: col.tex.attachView(col.level, col.layer), loadOp: p && p.color ? 'clear' : 'load', clearValue: p && p.color ? p.color : undefined, storeOp: 'store' }); col.tex.serial = this.serial; }
    if (dep) { desc.depthStencilAttachment = { view: dep.tex.attachView(dep.level, dep.layer), depthLoadOp: p && p.depth ? 'clear' : 'load', depthClearValue: 1, depthStoreOp: 'store' }; dep.tex.serial = this.serial; }
    if (!col && !dep) return null;
    this.pass = enc.beginRenderPass(desc); this.passFb = fb;
    this.passFmt = { color: col ? col.tex.fmt : '', depth: dep ? dep.tex.fmt : '', w: (col || dep).tex.w >> (col || dep).level, h: (col || dep).tex.h >> (col || dep).level };
    this.cur = { pipe: null, bg: null, bgOff: -1, vb: [], ib: null, vp: '', sc: '' };
    return this.pass;
  }

  // ---------- programs ----------
  createShader(type) { return { type, src: '' }; }
  shaderSource(s, src) { s.src = src; }
  compileShader() {}
  deleteShader() {}
  getShaderParameter() { return true; }
  getShaderInfoLog() { return ''; }
  createProgram() { return { id: nextId++, sh: [] }; }
  deleteProgram() {}
  attachShader(p, s) { p.sh.push(s); }
  getProgramInfoLog(p) { return p.err || ''; }
  linkProgram(p) {
    let vs = (p.sh.find((s) => s.type === this.VERTEX_SHADER) || {}).src || '', fs = (p.sh.find((s) => s.type === this.FRAGMENT_SHADER) || {}).src || '';
    const cold = COLD.test(vs);
    vs = vs.replace(COLD, ''); fs = fs.replace(COLD, '');
    const w = this.WGSL[glslKey(vs, fs)];
    if (!w) { p.err = 'no WGSL for this program (run node tools/wgsl.mjs)'; return; }
    const d = this.device;
    p.w = w; p.L = w.layout;
    // (?coldgl=1: a new entry point name, so no cache in the browser or the driver knows these shaders: a first visit)
    p.entry = cold ? 'main_cold' + Math.random().toString(36).slice(2) : 'main';
    const ep = (code) => (cold ? code.replace(/(@(?:vertex|fragment)\s*fn )main\(/, `$1${p.entry}(`) : code);
    const mod = (code) => (!cold && this.mods && this.mods.get(code)) || d.createShaderModule({ code: ep(code) });      // (made and checked at the start)
    p.vsMod = mod(w.vs); p.fsMod = mod(w.fs);
    p.data = new ArrayBuffer(Math.max(16, p.L.size)); p.f32 = new Float32Array(p.data); p.i32 = new Int32Array(p.data); p.u8 = new Uint8Array(p.data);
    p.units = {}; p.pipes = new Map(); p.bgs = new Map();
    // vertex inputs, from the entry point
    const sig = (w.vs.match(/@vertex\s*fn main\(([\s\S]*?)\)\s*->/) || [])[1] || '';
    p.vin = [...sig.matchAll(/@location\((\d+)\)\s*\w+:\s*(?:vec(\d)<(\w+)>|(\w+))/g)].map((m) => ({ loc: +m[1], n: m[2] ? +m[2] : 1, ty: m[3] || m[4] }));
    p.hasFragOut = /@location\(0\)/.test((w.fs.match(/struct FragmentOutput[\s\S]*?\}/) || [''])[0]);
    // uniforms, as WebGL lists them
    const GT = { float: this.FLOAT, vec2: this.FLOAT_VEC2, vec3: this.FLOAT_VEC3, vec4: this.FLOAT_VEC4, mat3: this.FLOAT_MAT3, mat4: this.FLOAT_MAT4, int: this.INT, ivec2: this.INT_VEC2, uint: this.UNSIGNED_INT, bool: this.BOOL };
    p.active = []; p.locs = {};
    for (const u of p.L.uniforms) { p.active.push({ name: u.count ? u.name + '[0]' : u.name, type: GT[u.type], size: u.count || 1 }); p.locs[u.name] = { p, off: u.offset, type: u.type, count: u.count }; }
    const ST = { float: this.SAMPLER_2D, depth: this.SAMPLER_2D_SHADOW, cube: this.SAMPLER_CUBE, uint: this.UNSIGNED_INT_SAMPLER_2D };
    for (const t of p.L.textures) { p.active.push({ name: t.name, type: ST[t.kind], size: 1 }); p.locs[t.name] = { p, sampler: t.name }; }
    // compile now, in the background (the real pipeline, made on first draw, then finds the shaders compiled)
    p.ready = false;
    const buffers = p.vin.length ? [{ arrayStride: 16 * p.vin.length, attributes: p.vin.map((v, i) => ({ shaderLocation: v.loc, offset: 16 * i, format: this.vfmtOf(v) })) }] : [];
    const warmSig = p.L.textures.map((t) => (t.kind === 'depth' ? 'd' : t.kind === 'cube' ? 'c' : t.kind === 'uint' ? 'u' : 'f')).join('');
    d.createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [this.bgl(p, warmSig)] }),
      vertex: { module: p.vsMod, entryPoint: p.entry, buffers },
      fragment: { module: p.fsMod, entryPoint: p.entry, targets: p.hasFragOut ? [{ format: 'rgba16float' }] : [] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      primitive: { topology: 'triangle-list' },
    }).then(() => { p.ready = true; }, (e) => { p.ready = true; p.err = String(e.message || e); this.failed(); });
  }
  vfmtOf(v) { const t = v.ty === 'i32' ? 'sint32' : v.ty === 'u32' ? 'uint32' : 'float32'; return v.n > 1 ? t + 'x' + v.n : t; }
  getProgramParameter(p, n) {
    if (n === this.LINK_STATUS) return !p.err;
    if (n === this.ACTIVE_UNIFORMS) return p.active ? p.active.length : 0;
    if (n === 0x91B1) return p.ready || !!p.err;      // COMPLETION_STATUS_KHR
    return null;
  }
  getActiveUniform(p, i) { return p.active[i]; }
  getUniformLocation(p, name) { return (p.locs && p.locs[name.replace(/\[0\]$/, '')]) || null; }
  useProgram(p) { this.prog = p; }
  uniform1f(l, x) { if (l) l.p.f32[l.off >> 2] = x; }
  uniform2f(l, x, y) { if (l) { const f = l.p.f32, o = l.off >> 2; f[o] = x; f[o + 1] = y; } }
  uniform3f(l, x, y, z) { if (l) { const f = l.p.f32, o = l.off >> 2; f[o] = x; f[o + 1] = y; f[o + 2] = z; } }
  uniform4f(l, x, y, z, w) { if (l) { const f = l.p.f32, o = l.off >> 2; f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = w; } }
  uniformNfv(l, a, n) {
    if (!l) return;
    const f = l.p.f32, o = l.off >> 2;
    if (!l.count) { for (let i = 0; i < n; i++) f[o + i] = a[i]; return; }
    const cnt = Math.min(l.count, Math.floor(a.length / n));      // arrays: a 16-byte stride (std140)
    if (n === 4) f.set(cnt * 4 === a.length ? a : a.subarray ? a.subarray(0, cnt * 4) : a.slice(0, cnt * 4), o);
    else for (let e = 0; e < cnt; e++) for (let i = 0; i < n; i++) f[o + e * 4 + i] = a[e * n + i];
  }
  uniform1fv(l, a) { this.uniformNfv(l, a, 1); }
  uniform2fv(l, a) { this.uniformNfv(l, a, 2); }
  uniform3fv(l, a) { this.uniformNfv(l, a, 3); }
  uniform4fv(l, a) { this.uniformNfv(l, a, 4); }
  uniformMatrix3fv(l, tr, m) { if (!l) return; const f = l.p.f32, o = l.off >> 2; for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) f[o + c * 4 + r] = m[c * 3 + r]; }
  uniformMatrix4fv(l, tr, m) { if (l) l.p.f32.set(m.length === 16 ? m : Array.from(m).slice(0, 16), l.off >> 2); }
  uniform1i(l, v) { if (!l) return; if (l.sampler) l.p.units[l.sampler] = v; else l.p.i32[l.off >> 2] = v; }
  uniform1ui(l, v) { this.uniform1i(l, v); }

  // ---------- drawing ----------
  drawArrays(mode, first, count) { this.draw(mode, first, count, 1, null); }
  drawArraysInstanced(mode, first, count, n) { this.draw(mode, first, count, n, null); }
  drawElements(mode, count, type, off) { this.draw(mode, 0, count, 1, { type, off }); }
  drawElementsInstanced(mode, count, type, off, n) { this.draw(mode, 0, count, n, { type, off }); }
  draw(mode, first, count, inst, idx) {
    const p = this.prog;
    if (!count || !inst || !p || !p.L || p.err) return;
    if (this.arenaOff + p.data.byteLength + 256 > this.arenaSize) this.submit();
    let pass = this.pass && this.passFb === this.fb ? this.pass : this.beginPass(this.fb);
    if (!pass) return;
    const pf = this.passFmt;
    // vertex buffers: the attributes grouped by buffer, stride and step
    const groups = [];
    let vkey = '';
    for (const v of p.vin) {
      const a = this.vao.attrs[v.loc];
      if (!a || !a.on || !a.buf || !a.buf.gpu) { groups.push({ buf: this.dummyVB, stride: 0, step: 'vertex', base: 0, attrs: [{ shaderLocation: v.loc, offset: 0, format: this.vfmtOf(v) }] }); vkey += `z${v.loc};`; continue; }
      const [format, bytes] = this.attrFormat(a, v);
      const stride = a.stride || bytes, step = a.div ? 'instance' : 'vertex';
      let g = groups.find((g) => g.buf === a.buf.gpu && g.stride === stride && g.step === step && a.offset >= g.base && a.offset - g.base + bytes <= stride);
      if (!g) { g = { buf: a.buf.gpu, stride, step, base: a.offset, attrs: [] }; groups.push(g); }
      g.attrs.push({ shaderLocation: v.loc, offset: a.offset - g.base, format });
      a.buf.serial = this.serial;
    }
    for (const g of groups) vkey += `${g.stride}${g.step[0]}:${g.attrs.map((x) => x.shaderLocation + '@' + x.offset + x.format).join(',')};`;
    if (groups.length > 8) { console.warn('WebGPU: more than 8 vertex buffers'); return; }
    // topology; fans become indexed triangles
    let topo = 'triangle-list', fan = false;
    if (mode === this.TRIANGLE_STRIP) topo = 'triangle-strip'; else if (mode === this.TRIANGLE_FAN) fan = true; else if (mode === this.LINES) topo = 'line-list'; else if (mode === this.POINTS) topo = 'point-list'; else if (mode === this.LINE_STRIP) topo = 'line-strip';
    let ifmt = '';
    if (idx) { ifmt = idx.type === this.UNSIGNED_INT ? 'uint32' : 'uint16'; if (idx.type === this.UNSIGNED_BYTE) { console.warn('WebGPU: byte indices'); return; } }
    if (fan) ifmt = 'uint16';
    // textures: what each sampler reads, and how
    const texs = [];
    let sig = '';
    for (const t of p.L.textures) {
      const u = this.units[p.units[t.name] || 0], tex = t.kind === 'cube' ? u.cube : u.t2d;
      let g = tex && tex.gpu ? tex : null, st;
      if (t.kind === 'depth') { if (g && g.fmt !== 'depth32float') g = null; st = 'd'; }
      else if (t.kind === 'uint') { if (g && g.fmt !== 'rgba16uint') g = null; st = 'u'; }
      else if (t.kind === 'cube') { if (g && g.layers !== 6) g = null; st = 'c'; }
      else { if (g && (g.layers !== 1 || g.fmt === 'rgba16uint')) g = null; st = g && (g.fmt === 'depth32float' || (g.fmt === 'rgba32float' && !this.features.has('float32-filterable'))) ? 'n' : 'f'; }
      if (g && this.passUses(g)) g = null;      // (a texture can't be read while drawn into)
      texs.push({ t, tex: g, st });
      sig += st;
    }
    // pipeline
    const s = this.st, depthOn = !!pf.depth;
    const blendOn = s.blend && pf.color && pf.color !== 'rgba16uint' && (pf.color !== 'rgba32float' || this.features.has('float32-blendable'));
    const pkey = `${vkey}|${topo}${ifmt && topo === 'triangle-strip' ? ifmt : ''}|${blendOn ? s.bf.join(',') : '-'}|${depthOn ? `${s.depthTest ? s.depthFunc : 'a'}${s.depthTest && s.depthMask ? 'w' : ''}${s.poly ? s.polyF + '/' + s.polyU : ''}` : '-'}|${s.cull ? s.cullFace : '-'}|${pf.color}|${pf.depth}|${sig}`;
    let pipe = p.pipes.get(pkey);
    if (!pipe) {
      const BF = { [this.ZERO]: 'zero', [this.ONE]: 'one', [this.SRC_ALPHA]: 'src-alpha', [this.ONE_MINUS_SRC_ALPHA]: 'one-minus-src-alpha', [this.DST_COLOR]: 'dst', [this.ONE_MINUS_DST_COLOR]: 'one-minus-dst', [this.SRC_COLOR]: 'src', [this.ONE_MINUS_SRC_COLOR]: 'one-minus-src', [this.DST_ALPHA]: 'dst-alpha', [this.ONE_MINUS_DST_ALPHA]: 'one-minus-dst-alpha' };
      const CMP = { [this.NEVER]: 'never', [this.LESS]: 'less', [this.EQUAL]: 'equal', [this.LEQUAL]: 'less-equal', [this.GREATER]: 'greater', [this.NOTEQUAL]: 'not-equal', [this.GEQUAL]: 'greater-equal', [this.ALWAYS]: 'always' };
      const desc = {
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bgl(p, sig)] }),
        vertex: { module: p.vsMod, entryPoint: p.entry, buffers: groups.map((g) => ({ arrayStride: g.stride, stepMode: g.step, attributes: g.attrs })) },
        fragment: { module: p.fsMod, entryPoint: p.entry, targets: pf.color ? [{ format: pf.color, blend: blendOn ? { color: { srcFactor: BF[s.bf[0]], dstFactor: BF[s.bf[1]], operation: 'add' }, alpha: { srcFactor: BF[s.bf[2]], dstFactor: BF[s.bf[3]], operation: 'add' } } : undefined, writeMask: p.hasFragOut ? GPUColorWrite.ALL : 0 }] : [] },
        primitive: { topology: topo, stripIndexFormat: topo === 'triangle-strip' && ifmt ? ifmt : undefined, cullMode: s.cull ? (s.cullFace === this.FRONT ? 'front' : 'back') : 'none', frontFace: 'cw' },      // (cw: y is flipped)
      };
      if (depthOn) desc.depthStencil = { format: pf.depth, depthWriteEnabled: s.depthTest && s.depthMask, depthCompare: s.depthTest ? CMP[s.depthFunc] : 'always', depthBias: s.poly ? Math.round(s.polyU) : 0, depthBiasSlopeScale: s.poly ? s.polyF : 0 };
      pipe = this.device.createRenderPipeline(desc);
      p.pipes.set(pkey, pipe);
    }
    // uniforms into the frame's arena; the bind group points at it with an offset
    const off = this.arenaOff;
    this.arenaCpu.set(p.u8, off); this.arenaOff = Math.ceil((off + p.data.byteLength) / 256) * 256;
    let bkey = `${this.arenaGen}|${sig}`;
    for (const x of texs) { if (x.tex) { x.view = x.tex.sampleView(); x.smp = this.sampler(x.tex, x.st); x.tex.serial = this.serial; } else { x.view = this.dummy[x.st]; x.smp = x.st === 'd' ? this.util.cmp : this.util.nearest; } bkey += '|' + x.view.__id + ':' + x.smp.__id; }
    let bg = p.bgs.get(bkey);
    if (!bg) {
      const entries = [];
      if (p.L.uniforms.length) entries.push({ binding: 0, resource: { buffer: this.arena, offset: 0, size: Math.max(16, p.L.size) } });
      for (const x of texs) entries.push({ binding: x.t.tBinding, resource: x.view }, { binding: x.t.sBinding, resource: x.smp });
      bg = this.device.createBindGroup({ layout: this.bgl(p, sig), entries });
      if (p.bgs.size > 200) p.bgs.clear();
      p.bgs.set(bkey, bg);
    }
    const c = this.cur;
    if (c.pipe !== pipe) { pass.setPipeline(pipe); c.pipe = pipe; }
    if (p.L.uniforms.length) pass.setBindGroup(0, bg, [off]); else if (c.bg !== bg) pass.setBindGroup(0, bg);
    c.bg = bg;
    groups.forEach((g, i) => { const k = g.buf.__vid || (g.buf.__vid = nextId++); if (c.vb[i] !== k + ':' + g.base) { pass.setVertexBuffer(i, g.buf, g.base); c.vb[i] = k + ':' + g.base; } });
    const vp = s.vp, W = pf.w, H = pf.h;
    const vx = Math.max(0, Math.min(vp[0], W)), vy = Math.max(0, Math.min(vp[1], H)), vw = Math.max(0, Math.min(vp[2], W - vx)), vh = Math.max(0, Math.min(vp[3], H - vy));
    if (!vw || !vh) return;
    const vps = vx + ',' + vy + ',' + vw + ',' + vh;
    if (c.vp !== vps) { pass.setViewport(vx, vy, vw, vh, 0, 1); c.vp = vps; }
    let sx = 0, sy = 0, sw = W, sh = H;
    if (s.scissor) { sx = Math.max(0, Math.min(s.sbox[0], W)); sy = Math.max(0, Math.min(s.sbox[1], H)); sw = Math.max(0, Math.min(s.sbox[2], W - sx)); sh = Math.max(0, Math.min(s.sbox[3], H - sy)); }
    if (!sw || !sh) return;
    const scs = sx + ',' + sy + ',' + sw + ',' + sh;
    if (c.sc !== scs) { pass.setScissorRect(sx, sy, sw, sh); c.sc = scs; }
    if (fan) { pass.setIndexBuffer(this.fanIB, 'uint16'); c.ib = null; pass.drawIndexed(3 * (count - 2), inst, 0, first, 0); return; }
    if (idx) {
      const e = this.vao.elem; if (!e || !e.gpu) return;
      e.serial = this.serial;
      if (c.ib !== e.gpu || c.ibf !== ifmt) { pass.setIndexBuffer(e.gpu, ifmt); c.ib = e.gpu; c.ibf = ifmt; }
      pass.drawIndexed(count, inst, idx.off / (ifmt === 'uint32' ? 4 : 2), 0, 0);
    } else pass.draw(count, inst, first, 0);
  }
  attrFormat(a, v) {
    const n = a.size;
    switch (a.type) {
      case this.FLOAT: return [n > 1 ? 'float32x' + n : 'float32', 4 * n];
      case this.HALF_FLOAT: return [n > 2 ? 'float16x4' : 'float16x2', n > 2 ? 8 : 4];
      case this.UNSIGNED_BYTE: return [a.norm ? (n > 2 ? 'unorm8x4' : 'unorm8x2') : (n > 2 ? 'uint8x4' : 'uint8x2'), n > 2 ? 4 : 2];
      case this.BYTE: return [a.norm ? (n > 2 ? 'snorm8x4' : 'snorm8x2') : (n > 2 ? 'sint8x4' : 'sint8x2'), n > 2 ? 4 : 2];
      case this.UNSIGNED_SHORT: return [a.norm ? (n > 2 ? 'unorm16x4' : 'unorm16x2') : (n > 2 ? 'uint16x4' : 'uint16x2'), n > 2 ? 8 : 4];
      case this.SHORT: return [a.norm ? (n > 2 ? 'snorm16x4' : 'snorm16x2') : (n > 2 ? 'sint16x4' : 'sint16x2'), n > 2 ? 8 : 4];
    }
    return [this.vfmtOf(v), 16];
  }
  // one bind group layout per program and kind of textures bound
  bgl(p, sig) {
    const k = p.id + '|' + sig;
    let l = this.bgls.get(k);
    if (l) return l;
    const V = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, entries = [];
    if (p.L.uniforms.length) entries.push({ binding: 0, visibility: V, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: Math.max(16, p.L.size) } });
    p.L.textures.forEach((t, i) => {
      const s = sig[i];
      const sampleType = s === 'd' ? 'depth' : s === 'u' ? 'uint' : s === 'n' ? 'unfilterable-float' : 'float';
      entries.push({ binding: t.tBinding, visibility: V, texture: { sampleType, viewDimension: s === 'c' ? 'cube' : '2d' } });
      entries.push({ binding: t.sBinding, visibility: V, sampler: { type: s === 'd' ? 'comparison' : s === 'u' || s === 'n' ? 'non-filtering' : 'filtering' } });
    });
    l = this.device.createBindGroupLayout({ entries });
    this.bgls.set(k, l);
    return l;
  }
  sampler(tex, st) {
    const q = tex.p, nf = st === 'u' || st === 'n';
    const lin = (f) => f === this.LINEAR || f === this.LINEAR_MIPMAP_LINEAR || f === this.LINEAR_MIPMAP_NEAREST;
    const mip = q.min === this.LINEAR_MIPMAP_LINEAR || q.min === this.NEAREST_MIPMAP_LINEAR || q.min === this.LINEAR_MIPMAP_NEAREST || q.min === this.NEAREST_MIPMAP_NEAREST;
    const W = (w) => (w === this.REPEAT ? 'repeat' : w === this.MIRRORED_REPEAT ? 'mirror-repeat' : 'clamp-to-edge');
    const CMP = { [this.LESS]: 'less', [this.LEQUAL]: 'less-equal', [this.GREATER]: 'greater', [this.GEQUAL]: 'greater-equal', [this.ALWAYS]: 'always', [this.NEVER]: 'never', [this.EQUAL]: 'equal', [this.NOTEQUAL]: 'not-equal' };
    const d = {
      magFilter: !nf && lin(q.mag) ? 'linear' : 'nearest', minFilter: !nf && lin(q.min) ? 'linear' : 'nearest',
      mipmapFilter: !nf && mip && (q.min === this.LINEAR_MIPMAP_LINEAR || q.min === this.NEAREST_MIPMAP_LINEAR) ? 'linear' : 'nearest',
      lodMaxClamp: mip ? 32 : 0, addressModeU: W(q.ws), addressModeV: W(q.wt),
    };
    if (st === 'd') d.compare = CMP[q.cfunc] || 'less-equal';
    const k = JSON.stringify(d);
    let s = this.samplers.get(k);
    if (!s) { s = this.device.createSampler(d); s.__id = nextId++; this.samplers.set(k, s); }
    return s;
  }

  // ---------- helpers made once ----------
  makeDummies() {
    const d = this.device, mk = (format, layers, dimension) => {
      const t = d.createTexture({ size: [1, 1, layers], format, usage: TU().TEXTURE_BINDING | TU().COPY_DST });
      const v = t.createView({ dimension }); v.__id = nextId++; return v;
    };
    this.dummy = { f: mk('rgba8unorm', 1, '2d'), n: mk('rgba32float', 1, '2d'), c: mk('rgba8unorm', 6, 'cube'), u: mk('rgba16uint', 1, '2d'), d: mk('depth32float', 1, '2d') };
    this.dummyVB = d.createBuffer({ size: 64, usage: BU().VERTEX });
    const fan = new Uint16Array(3 * 1024); for (let i = 0; i < 1024; i++) { fan[i * 3] = 0; fan[i * 3 + 1] = i + 1; fan[i * 3 + 2] = i + 2; }
    this.fanIB = d.createBuffer({ size: fan.byteLength, usage: BU().INDEX | BU().COPY_DST }); d.queue.writeBuffer(this.fanIB, 0, fan);
  }
  makeUtilPipelines() {
    const d = this.device;
    const FULL = 'struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f };\n@vertex fn vs(@builtin(vertex_index) i: u32) -> O { let x = f32((i << 1u) & 2u); let y = f32(i & 2u); var o: O; o.p = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0); o.uv = vec2f(x, y); return o; }\n';
    // the screen texture onto the canvas, upside down (its rows are the GL way up)
    const present = d.createShaderModule({ code: FULL + '@group(0) @binding(0) var t: texture_2d<f32>;\n@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { let s = textureDimensions(t); return vec4f(textureLoad(t, vec2u(u32(p.x), s.y - 1u - u32(p.y)), 0).rgb, 1.0); }' });
    const mip = d.createShaderModule({ code: FULL + '@group(0) @binding(0) var t: texture_2d<f32>;\n@group(0) @binding(1) var s: sampler;\n@fragment fn fs(i: O) -> @location(0) vec4f { return textureSampleLevel(t, s, i.uv, 0.0); }' });
    const mkp = (m, format) => d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
    this.util = {
      present: mkp(present, this.canvasFmt),
      mip: { rgba8unorm: mkp(mip, 'rgba8unorm'), rgba16float: mkp(mip, 'rgba16float') },
      linear: d.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
      nearest: Object.assign(d.createSampler({}), { __id: nextId++ }),
      cmp: Object.assign(d.createSampler({ compare: 'less-equal' }), { __id: nextId++ }),
    };
  }
}
