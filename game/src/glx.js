// Small WebGL2 tools: programs, render targets, matrices.

function compile(gl, type, src, name, later) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!later) check(gl, sh, type, src, name);
  return sh;
}
function check(gl, sh, type, src, name) {
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || '';
    const lines = src.split('\n');
    const m = /ERROR: \d+:(\d+)/.exec(log);
    let ctx = '';
    if (m) {
      const n = +m[1];
      ctx = lines.slice(Math.max(0, n - 4), n + 2).map((l, i) => (Math.max(0, n - 4) + i + 1) + ': ' + l).join('\n');
    }
    throw new Error(`Shader ${name} ${type === gl.VERTEX_SHADER ? 'VS' : 'FS'}\n${log}\n${ctx}`);
  }
}

export class Program {
  static globals = {};
  static gver = 1;
  static global(k, a, b, c, d) { Program.globals[k] = [a, b, c, d]; Program.gver++; }
  // LOADING: between Program.begin() and Program.settle(), programs compile in the background (KHR_parallel_shader_compile):
  // the page stays alive instead of freezing for seconds while the graphics driver works (Chrome on Windows, the first time)
  static batch = null;
  static salt = '';      // (test: ?coldgl=1 makes every shader new to the driver's cache, as on a first visit)
  static begin() { Program.batch = []; }
  // later: programs not waited for (they finish in the background; p.ok says when they can draw, onLateError if they fail)
  static async settle(gl, onWait, later = [], onLateError = null) {
    const ext = gl.getExtension('KHR_parallel_shader_compile');
    const all = Program.batch || []; Program.batch = null;
    const list = ext ? all.filter((p) => !later.includes(p)) : all;
    if (ext) for (const p of all) if (later.includes(p)) {
      const poll = () => {
        if (!gl.getProgramParameter(p.p, ext.COMPLETION_STATUS_KHR)) return setTimeout(poll, 100);
        try { p.finish(); } catch (e) { if (onLateError) onLateError(e); else throw e; }
      };
      setTimeout(poll, 100);
    }
    if (ext) {
      gl.flush();
      let waited = false;
      const t0 = performance.now(); Program.times = {};
      if (Program.salt) for (const p of all) if (later.includes(p)) { const w = () => gl.getProgramParameter(p.p, ext.COMPLETION_STATUS_KHR) ? (window.__lateMs = Math.round(performance.now() - t0)) : setTimeout(w, 50); w(); }      // (how long each one took: window.__shaderTimes, for the ?coldgl=1 test)
      while (list.some((p) => { const ok = gl.getProgramParameter(p.p, ext.COMPLETION_STATUS_KHR); if (ok && !(p.name in Program.times)) Program.times[p.name] = Math.round(performance.now() - t0); return !ok; })) {
        if (!waited && onWait) { waited = true; onWait(); }
        await new Promise((r) => setTimeout(r, 30));
      }
    }
    for (const p of list) p.finish();
    if (Program.salt) window.__shaderTimes = Program.times;
  }
  constructor(gl, vs, fs, name) {
    this.gl = gl;
    this.name = name;
    const later = !!Program.batch;
    const p = gl.createProgram();
    if (Program.salt) { vs += Program.salt; fs += Program.salt; }
    const v = compile(gl, gl.VERTEX_SHADER, vs, name, later), f = compile(gl, gl.FRAGMENT_SHADER, fs, name, later);
    gl.attachShader(p, v); gl.attachShader(p, f);
    gl.linkProgram(p);
    this.p = p;
    this.u = {};
    if (later) { this.src = [v, vs, f, fs]; Program.batch.push(this); } else this.finish();
  }
  finish() {
    const gl = this.gl, p = this.p;
    if (this.src) { const [v, vs, f, fs] = this.src; this.src = null; check(gl, v, gl.VERTEX_SHADER, vs, this.name); check(gl, f, gl.FRAGMENT_SHADER, fs, this.name); }
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Link ${this.name}: ${gl.getProgramInfoLog(p)}`);
    this.ok = true;
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      const base = info.name.replace(/\[0\]$/, '');
      this.u[base] = { loc: gl.getUniformLocation(p, info.name), type: info.type, size: info.size };
    }
  }
  // TIME OF DAY: settings shared by all shaders (the time of day's lighting). Set once per program on each change.
  use() {
    this.gl.useProgram(this.p);
    if (this.gver !== Program.gver) { this.gver = Program.gver; for (const k in Program.globals) if (this.u[k]) { const v = Program.globals[k]; this.set(k, v[0], v[1], v[2], v[3]); } }
    return this;
  }
  has(name) { return !!this.u[name]; }
  set(name, a, b, c, d) {
    const u = this.u[name];
    if (!u) return this;
    const gl = this.gl;
    const arr = a !== null && typeof a === 'object';
    switch (u.type) {
      case gl.FLOAT: arr ? gl.uniform1fv(u.loc, a) : gl.uniform1f(u.loc, a); break;
      case gl.FLOAT_VEC2: arr ? gl.uniform2fv(u.loc, a) : gl.uniform2f(u.loc, a, b); break;
      case gl.FLOAT_VEC3: arr ? gl.uniform3fv(u.loc, a) : gl.uniform3f(u.loc, a, b, c); break;
      case gl.FLOAT_VEC4: arr ? gl.uniform4fv(u.loc, a) : gl.uniform4f(u.loc, a, b, c, d); break;
      case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, a); break;
      case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, a); break;
      default: gl.uniform1i(u.loc, a);
    }
    return this;
  }
}

export function makeTexture(gl, w, h, { internal, format, type, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, data = null, mips = false }) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}

// Colour render target, with an optional depth buffer.
export function makeTarget(gl, w, h, fmt, depth = false) {
  const tex = makeTexture(gl, w, h, fmt);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  let rb = null, depthTex = null;
  if (depth === 'tex') {
    // DEPTH: depth in a texture, for the depth of field blur
    depthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  } else if (depth) {
    rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
  }
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex, fb, rb, depthTex, w, h, ok };
}

export function freeTarget(gl, t) {
  if (!t) return;
  gl.deleteTexture(t.tex);
  gl.deleteFramebuffer(t.fb);
  if (t.rb) gl.deleteRenderbuffer(t.rb);
  if (t.depthTex) gl.deleteTexture(t.depthTex);
}

// --- 4×4 matrices in columns ---
export function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect; out[5] = f; out[10] = (far + near) * nf; out[11] = -1; out[14] = 2 * far * near * nf;
  return out;
}

// View from an orthonormal basis (right, up, forward) and a position.
export function viewFromBasis(out, r, u, f, p) {
  out[0] = r[0]; out[4] = r[1]; out[8] = r[2];   out[12] = -(r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
  out[1] = u[0]; out[5] = u[1]; out[9] = u[2];   out[13] = -(u[0] * p[0] + u[1] * p[1] + u[2] * p[2]);
  out[2] = -f[0]; out[6] = -f[1]; out[10] = -f[2]; out[14] = (f[0] * p[0] + f[1] * p[1] + f[2] * p[2]);
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
  return out;
}

export function mul4(out, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export const v3 = {
  norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; },
  dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
};
