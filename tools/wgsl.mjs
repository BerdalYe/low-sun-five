// WebGPU shader build: the game's GLSL (WebGL 2) is the one source; this turns every program into WGSL.
//   node tools/wgsl.mjs            -> game/src/wgsl_gen.js (WGSL text + the binding layout of each program)
// Steps: GLSL ES 3.00 -> Vulkan-style GLSL 450 (this file), then naga (cargo install naga-cli) -> WGSL.
// What the rewrite does, per program (vertex and fragment share one layout):
//   - every plain uniform goes into one std140 block at @binding(0): same names, so the shader bodies don't change;
//   - every sampler X becomes a texture X_t and a sampler X_s, and each use of X becomes sampler2D(X_t, X_s) (or its kind);
//   - varyings get locations (matched by name), the fragment output gets location 0;
//   - the vertex shader flips y and maps depth from [-1,1] to [0,1] (WebGPU's clip space), unless the program draws to the screen.
import { programs } from '../game/src/shader_list.js';
import { glslKey } from '../game/src/gpu.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SAMPLER = {
  sampler2D: { tex: 'texture2D', smp: 'sampler', ctor: 'sampler2D', kind: 'float' },
  sampler2DShadow: { tex: 'texture2D', smp: 'samplerShadow', ctor: 'sampler2DShadow', kind: 'depth' },
  samplerCube: { tex: 'textureCube', smp: 'sampler', ctor: 'samplerCube', kind: 'cube' },
  usampler2D: { tex: 'utexture2D', smp: 'sampler', ctor: 'usampler2D', kind: 'uint' },
};
// std140 size and alignment, in bytes
const STD = { float: [4, 4], int: [4, 4], uint: [4, 4], bool: [4, 4], vec2: [8, 8], ivec2: [8, 8], vec3: [12, 16], ivec3: [12, 16], vec4: [16, 16], ivec4: [16, 16], mat2: [32, 16], mat3: [48, 16], mat4: [64, 16] };

const noPrec = (s) => s.replace(/^\s*precision\s+\w+\s+\w+\s*;[^\n]*$/gm, '').replace(/\b(highp|mediump|lowp)\s+/g, '');

// pull the uniform declarations out of one stage; returns [body without them, list]
function takeUniforms(src) {
  const list = [];
  const body = src.replace(/^\s*uniform\s+(\w+)\s+([^;]+);[^\n]*$/gm, (_, type, names) => {
    for (let n of names.split(',')) {
      n = n.trim(); const m = n.match(/^(\w+)\s*(?:\[(\d+)\])?$/);
      if (!m) throw new Error('uniform not understood: ' + n);
      list.push({ type, name: m[1], count: m[2] ? +m[2] : 0 });
    }
    return '';
  });
  return [body, list];
}

function layoutBlock(uniforms) {
  let off = 0; const members = [];
  for (const u of uniforms) {
    const st = STD[u.type]; if (!st) throw new Error('uniform type ' + u.type);
    let [size, align] = st;
    if (u.count) { align = 16; size = Math.ceil(size / 16) * 16 * u.count; }      // std140 arrays: 16-byte stride
    off = Math.ceil(off / align) * align;
    members.push({ ...u, offset: off }); off += size;
  }
  return { members, size: Math.max(16, Math.ceil(off / 16) * 16) };
}

function convert(name, vs, fs, opts) {
  vs = noPrec(vs); fs = noPrec(fs);
  const strip = (s) => s.replace(/^\s*#version[^\n]*\n/, '');
  vs = strip(vs); fs = strip(fs);
  let [vsB, vu] = takeUniforms(vs), [fsB, fu] = takeUniforms(fs);
  // one shared list: order of first appearance, the vertex stage first
  const seen = new Map();
  for (const u of [...vu, ...fu]) {
    const o = seen.get(u.name);
    if (o) { if (o.type !== u.type || o.count !== u.count) throw new Error(`${name}: ${u.name} differs between stages`); }
    else seen.set(u.name, u);
  }
  const all = [...seen.values()];
  const plain = all.filter((u) => !SAMPLER[u.type]), samplers = all.filter((u) => SAMPLER[u.type]);
  const block = layoutBlock(plain);
  let bind = 1; const textures = [];
  for (const s of samplers) { textures.push({ name: s.name, ...SAMPLER[s.type], tBinding: bind, sBinding: bind + 1 }); bind += 2; }
  const decl = (usedIn) => {
    let d = '#version 450\n';
    if (plain.length) d += 'layout(std140, set = 0, binding = 0) uniform U_ {\n' + plain.map((u) => `  ${u.type} ${u.name}${u.count ? `[${u.count}]` : ''};\n`).join('') + '};\n';
    for (const t of textures) if (new RegExp(`\\b${t.name}\\b`).test(usedIn))
      d += `layout(set = 0, binding = ${t.tBinding}) uniform ${t.tex} ${t.name}_t;\nlayout(set = 0, binding = ${t.sBinding}) uniform ${t.smp} ${t.name}_s;\n`;
    return d;
  };
  const useSamplers = (s) => { for (const t of textures) s = s.replace(new RegExp(`\\b${t.name}\\b`, 'g'), `${t.ctor}(${t.name}_t, ${t.name}_s)`); return s; };
  // varyings
  const VARY = /^(\s*)((?:flat|smooth|centroid|noperspective)\s+)*(in|out)\s+(\w+)\s+(\w+)\s*(\[\d+\])?\s*;/gm;
  const loc = new Map(); let next = 0;
  vsB = vsB.replace(VARY, (all, ind, q, io, type, n, arr) => {
    if (io === 'in') return /layout\s*\(/.test(all) ? all : `${ind}layout(location = ${next++}) ${all.trim()}`;      // (attributes without a location: rare)
    if (!loc.has(n)) loc.set(n, loc.size);
    return `${ind}layout(location = ${loc.get(n)}) ${(q || '')}out ${type} ${n}${arr || ''};`;
  });
  vsB = vsB.replace(/(^|\n)(\s*)layout\s*\(\s*location\s*=\s*\d+\s*\)\s*layout/g, '$1$2layout');
  fsB = fsB.replace(VARY, (all, ind, q, io, type, n, arr) => {
    if (io === 'out') return `${ind}layout(location = 0) out ${type} ${n}${arr || ''};`;
    if (!loc.has(n)) throw new Error(`${name}: fragment input ${n} has no vertex output`);
    return `${ind}layout(location = ${loc.get(n)}) ${(q || '')}in ${type} ${n}${arr || ''};`;
  });
  vsB = vsB.replace(/\bgl_VertexID\b/g, 'gl_VertexIndex').replace(/\bgl_InstanceID\b/g, 'gl_InstanceIndex');
  // WebGPU clip space: y flipped (render targets then hold rows the GL way up), depth 0..1
  vsB = vsB.replace(/\bvoid\s+main\s*\(\s*\)/, 'void main_gl()') +
    `\nvoid main() { main_gl(); gl_Position.y = -gl_Position.y; gl_Position.z = 0.5 * (gl_Position.z + gl_Position.w); }\n`;
  const vsOut = decl(vsB) + useSamplers(vsB), fsOut = decl(fsB) + useSamplers(fsB);
  return { vs: vsOut, fs: fsOut, layout: { uniforms: block.members, size: block.size, textures: textures.map(({ name, kind, tBinding, sBinding }) => ({ name, kind, tBinding, sBinding })) } };
}

const dir = mkdtempSync(join(tmpdir(), 'wgsl-'));
function naga(src, stage, base) {
  const inp = join(dir, base + '.glsl'), out = join(dir, base + '.wgsl');
  writeFileSync(inp, src);
  try { execFileSync('naga', ['--input-kind', 'glsl', '--shader-stage', stage, inp, out], { stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { const msg = String(e.stderr || e.message).replace(/\x1b\[[0-9;]*m/g, ''); throw new Error(`${base}: ${msg.slice(0, 1500)}`); }
  // (texture sampling inside branches: WGSL refuses implicit derivatives in non-uniform control flow; GLSL allowed it)
  return 'diagnostic(off, derivative_uniformity);\n' + readFileSync(out, 'utf8');
}

const only = process.argv[2];
// every `new Program(...)` of the game must be in game/src/shader_list.js (or WebGPU would miss its shaders)
const { readdirSync } = await import('node:fs');
const srcDir = new URL('../game/src/', import.meta.url);
const nNew = readdirSync(srcDir).filter((f) => f.endsWith('.js') && f !== 'shader_list.js').reduce((n, f) => n + (readFileSync(new URL(f, srcDir), 'utf8').match(/new Program\(/g) || []).length, 0);
const list = await programs();
if (nNew - 0 !== list.length) { console.log(`FAIL the game makes ${nNew} programs, shader_list.js lists ${list.length}`); process.exit(1); }
const res = {}; let bad = 0;
for (const [name, vs, fs] of list) {
  if (only && name !== only) continue;
  try {
    const c = convert(name, vs, fs);
    if (process.env.DUMP) { writeFileSync(join(process.env.DUMP, name + '.vert.glsl'), c.vs); writeFileSync(join(process.env.DUMP, name + '.frag.glsl'), c.fs); }
    res[glslKey(vs, fs)] = { name, vs: naga(c.vs, 'vert', name + '.vert'), fs: naga(c.fs, 'frag', name + '.frag'), layout: c.layout };
    console.log('ok  ', name);
  } catch (e) { bad++; console.log('FAIL', String(e.message).split('\n').slice(0, 14).join('\n')); }
}
if (!only && !bad) {
  writeFileSync(new URL('../game/src/wgsl_gen.js', import.meta.url), '// Generated by tools/wgsl.mjs from the GLSL shaders: do not edit by hand.\nexport const WGSL = ' + JSON.stringify(res) + ';\n');
  console.log('wrote game/src/wgsl_gen.js');
}
if (bad) { console.log(bad + ' failed'); process.exitCode = 1; }
