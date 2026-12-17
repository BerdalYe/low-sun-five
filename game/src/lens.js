// LENS rain on the camera's lens, drop by drop. Every drop is followed from the moment it lands until it dries or leaves the
// picture, so none ever pops in or out:
// - a raindrop lands (more of them when driving into the rain), splashing now and then a few tiny droplets around it;
// - surface tension holds it where it is: it only moves once its weight, or the wind at speed, pulls harder than its grip;
//   big drops slide down in little jerks (the glass holds better in some places than others), the airflow at speed pushes
//   drops outwards from the middle of the lens, where the air meets it head-on;
// - a moving drop leaves beads behind it (it gets smaller doing so, and stops when too small), and swallows every drop it
//   touches: two drops that touch merge into one;
// - drops slowly dry out, faster in the wind, and shrink away.
// Units: the picture's height is 1, x runs from 0 to its aspect ratio, y from 0 (bottom) to 1 (top).

const N = 1600;                // most drops at once
const G = 1.0;                 // weight (per volume)
const PIN = 1.21e-4;           // grip, per contact length: drops wider than 0.011 slide down on their own
const WIND = 0.05;             // wind push (per area) at full speed
const K = 820;                 // how fast the extra pull turns into speed
const RMIN = 0.0011;           // smaller than that, it is gone (it fades out before)
const MARGIN = 0.09;           // gone once that far outside the picture

const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

export class LensRain {
  constructor() {
    const f = () => new Float32Array(N);
    this.x = f(); this.y = f(); this.r = f(); this.rv = f(); this.vx = f(); this.vy = f(); this.dx = f(); this.dy = f();
    this.ox = f(); this.oy = f(); this.st = f(); this.seed = f(); this.trail = f(); this.mov = new Uint8Array(N);
    this.n = 0; this.acc = 0;
    this.buf = new Float32Array(N * 8);
    this.gw = 0; this.gh = 0; this.head = null; this.next = new Int32Array(N);
  }
  clear() { this.n = 0; this.acc = 0; }
  add(x, y, r, rv) {
    if (this.n >= N) return -1;
    const i = this.n++;
    this.x[i] = x; this.y[i] = y; this.r[i] = r; this.rv[i] = rv; this.vx[i] = 0; this.vy[i] = 0; this.dx[i] = 0; this.dy[i] = -1;
    this.ox[i] = 0; this.oy[i] = 0; this.st[i] = 0; this.seed[i] = Math.random(); this.trail[i] = 0; this.mov[i] = 0;
    return i;
  }
  // rain: 0 to 1; speed: m/s; wind: 0 to 1 (out of the airflow, as in crash shots: 0); A: the picture's aspect ratio
  step(dt, rain, speed, wind, A) {
    dt = Math.min(dt, 0.05);
    if (dt <= 0) return;
    // >>> landing: drops hit more often driving into the rain
    if (rain > 0.01) {
      this.acc += dt * rain * (26 + 1.8 * Math.min(Math.abs(speed), 45));
      while (this.acc >= 1) {
        this.acc -= 1;
        const u = Math.random(), r = 0.0022 + 0.0078 * Math.pow(u, 2.4);
        const x = -0.02 + Math.random() * (A + 0.04), y = -0.02 + Math.random() * 1.04;
        if (this.add(x, y, r, r * 0.35) < 0) break;
        if (Math.random() < 0.3) for (let k = 1 + (Math.random() * 3 | 0); k > 0; k--) {      // the splash
          const a = Math.random() * 6.2832, d = r * (1.6 + 1.6 * Math.random()), rs = r * (0.22 + 0.2 * Math.random());
          if (rs > RMIN * 1.3) this.add(x + Math.cos(a) * d, y + Math.sin(a) * d, rs, rs * 0.4);
        }
      }
    } else this.acc = 0;
    // <<<
    const wf = wind * wind;      // (the air's push grows with the square of the speed)
    const sx = A * 0.5, sy = 0.66;      // where the air meets the lens head-on: it flows outwards from there (flatter up and down)
    const dry = 1.0e-6 * (rain > 0.05 ? 0.25 : 1.0) * (1 + 6 * wf);
    const n0 = this.n;
    for (let i = 0; i < n0; i++) {
      let r = this.r[i];
      // drying: the drop's area shrinks steadily
      const r2 = r * r - dry * dt;
      r = r2 > 0 ? Math.sqrt(r2) : 0; this.r[i] = r;
      if (r < RMIN) { this.r[i] = 0; continue; }
      const x = this.x[i], y = this.y[i];
      // forces on it: its weight (volume) down, the wind (its front area) outwards from the middle
      let fx = 0, fy = -G * r * r * r;
      if (wf > 0.001) {
        const px = x - sx, py = (y - sy) * 0.6, l = Math.hypot(px, py) || 1e-6, f = Math.min(1, l / 0.3);
        const w = WIND * wf * r * r * f;
        fx += w * px / l; fy += w * py / l;
      }
      const F = Math.hypot(fx, fy), Fm = F / r;
      // grip: patchy (the drop catches and lets go as it goes), and weaker once it is moving
      const grip = PIN * (0.65 + 0.7 * hash(Math.floor(x / 0.0065), Math.floor(y / 0.0065)));
      const mov = this.mov[i] ? Fm > 0.6 * grip : Fm > grip;
      this.mov[i] = mov ? 1 : 0;
      let tx = 0, ty = 0;
      if (mov) {
        let sp = Math.min(2.5, K * (Fm - 0.6 * grip));
        // its path wanders a little (more when it only runs down under its weight)
        const share = Math.min(1, G * r * r * r / F);
        const a = (0.3 * Math.sin(y * 52 + this.seed[i] * 6.3) + 0.18 * Math.sin(y * 131 + this.seed[i] * 17)) * share;
        const ux = fx / F, uy = fy / F, c = Math.cos(a), s = Math.sin(a);
        tx = (ux * c - uy * s) * sp; ty = (ux * s + uy * c) * sp;
      }
      const k = Math.min(1, dt * (mov ? 9 : 22));
      this.vx[i] += (tx - this.vx[i]) * k; this.vy[i] += (ty - this.vy[i]) * k;
      const vx = this.vx[i], vy = this.vy[i], v = Math.hypot(vx, vy);
      this.x[i] = x + vx * dt; this.y[i] = y + vy * dt;
      // its shape: round and sagging when still, a head and a tail when it runs (turning smoothly between the two)
      if (v > 0.004) { const kd = Math.min(1, dt * 14); this.dx[i] += (vx / v - this.dx[i]) * kd; this.dy[i] += (vy / v - this.dy[i]) * kd; }
      else { const kd = Math.min(1, dt * 2.5); this.dx[i] += (0 - this.dx[i]) * kd; this.dy[i] += (-1 - this.dy[i]) * kd; }
      const dl = Math.hypot(this.dx[i], this.dy[i]) || 1; this.dx[i] /= dl; this.dy[i] /= dl;
      this.st[i] += (Math.min(1, v / 0.12) - this.st[i]) * Math.min(1, dt * 10);
      // beads left behind
      if (v > 0.004 && r > 0.0042) {
        this.trail[i] += v * dt;
        if (this.trail[i] > 1.7 * r) {
          this.trail[i] = 0;
          if (Math.random() < 0.6) {
            const rb = r * (0.2 + 0.16 * Math.random()), back = r * 1.45 + rb, j = (Math.random() - 0.5) * 0.5 * r;
            const bx = this.x[i] - this.dx[i] * back - this.dy[i] * j, by = this.y[i] - this.dy[i] * back + this.dx[i] * j;
            if (this.add(bx, by, rb, rb) >= 0) this.r[i] = r = Math.cbrt(r * r * r - rb * rb * rb);
          }
        }
      }
      // growing to its size (landing, merging), sliding back into place after merging
      this.rv[i] += (r - this.rv[i]) * Math.min(1, dt * 30);
      const ko = Math.exp(-dt * 20); this.ox[i] *= ko; this.oy[i] *= ko;
      if (this.x[i] < -MARGIN || this.x[i] > A + MARGIN || this.y[i] < -MARGIN || this.y[i] > 1 + MARGIN) this.r[i] = 0;
    }
    this.merge(A);
    // the gone ones out
    let m = 0;
    for (let i = 0; i < this.n; i++) if (this.r[i] > 0) { if (m !== i) this.move(i, m); m++; }
    this.n = m;
  }
  move(i, m) {
    for (const a of [this.x, this.y, this.r, this.rv, this.vx, this.vy, this.dx, this.dy, this.ox, this.oy, this.st, this.seed, this.trail, this.mov]) a[m] = a[i];
  }
  // drops that touch run together: the bigger one takes the other's water (its middle moves to their common centre)
  merge(A) {
    const C = 0.05, gw = Math.ceil((A + 2 * MARGIN) / C) + 1, gh = Math.ceil((1 + 2 * MARGIN) / C) + 1;
    if (gw * gh !== (this.head ? this.head.length : 0)) this.head = new Int32Array(gw * gh);
    const head = this.head, next = this.next;
    head.fill(-1);
    const cell = (x, y) => Math.min(gw - 1, Math.max(0, Math.floor((x + MARGIN) / C))) + gw * Math.min(gh - 1, Math.max(0, Math.floor((y + MARGIN) / C)));
    for (let i = 0; i < this.n; i++) { if (this.r[i] <= 0) continue; const c = cell(this.x[i], this.y[i]); next[i] = head[c]; head[c] = i; }
    for (let i = 0; i < this.n; i++) {
      if (this.r[i] <= 0) continue;
      const cx = Math.min(gw - 1, Math.max(0, Math.floor((this.x[i] + MARGIN) / C))), cy = Math.min(gh - 1, Math.max(0, Math.floor((this.y[i] + MARGIN) / C)));
      for (let yy = Math.max(0, cy - 1); yy <= Math.min(gh - 1, cy + 1); yy++) for (let xx = Math.max(0, cx - 1); xx <= Math.min(gw - 1, cx + 1); xx++) {
        for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) {
          if (j === i || this.r[j] <= 0 || this.r[i] <= 0) continue;
          const ri = this.r[i], rj = this.r[j], ddx = this.x[j] - this.x[i], ddy = this.y[j] - this.y[i];
          const lim = 0.82 * (ri + rj);
          if (ddx * ddx + ddy * ddy > lim * lim) continue;
          const [a, b] = ri >= rj ? [i, j] : [j, i];
          const va = this.r[a] ** 3, vb = this.r[b] ** 3, t = vb / (va + vb);
          const nx = this.x[a] + (this.x[b] - this.x[a]) * t, ny = this.y[a] + (this.y[b] - this.y[a]) * t;
          this.ox[a] += this.x[a] - nx; this.oy[a] += this.y[a] - ny;
          this.x[a] = nx; this.y[a] = ny;
          this.vx[a] += (this.vx[b] - this.vx[a]) * t; this.vy[a] += (this.vy[b] - this.vy[a]) * t;
          this.r[a] = Math.min(0.03, Math.cbrt(va + vb));
          this.r[b] = 0;
        }
      }
    }
  }
  // per drop, for the shader: x, y, size, stretch; direction it runs, opacity, its own random number
  fill() {
    const B = this.buf;
    for (let i = 0; i < this.n; i++) {
      const o = i * 8, rv = this.rv[i];
      B[o] = this.x[i] + this.ox[i]; B[o + 1] = this.y[i] + this.oy[i]; B[o + 2] = rv; B[o + 3] = this.st[i];
      B[o + 4] = this.dx[i]; B[o + 5] = this.dy[i]; B[o + 6] = Math.min(1, Math.max(0, (rv - RMIN) / 0.0009)); B[o + 7] = this.seed[i];
    }
    return B.subarray(0, this.n * 8);
  }
}
