// NIGHT LIGHTS the lights that light the world at night, gathered each frame for two screen passes (sh_post.js NIGHT_FS
// and BEAM_FS): the player's headlights and tail lights, those of the nearest cars on the road, and the nearest
// street lamps (these only for the beams: the lamps already light everything in the shaders themselves).
// Each light: position (scene frame) and reach; direction and the cosine of its cone's edge (0 0 0 -2: a point light);
// colour (intensity included) and flags (1: lights what it touches, 2: a visible beam in rain and fog, 4: not on the
// road, which already has the player's headlights).
export const NL_MAX = 24;

export class NightLights {
  constructor() {
    this.p0 = new Float32Array(NL_MAX * 4);
    this.p1 = new Float32Array(NL_MAX * 4);
    this.p2 = new Float32Array(NL_MAX * 4);
    this.n = 0;
    this._b = {}; this._c = [];
  }
  add(x, y, z, r, dx, dy, dz, cosE, cr, cg, cb, fl) {
    if (this.n >= NL_MAX) return;
    const o = this.n++ * 4;
    this.p0[o] = x; this.p0[o + 1] = y; this.p0[o + 2] = z; this.p0[o + 3] = r;
    this.p1[o] = dx; this.p1[o + 1] = dy; this.p1[o + 2] = dz; this.p1[o + 3] = cosE;
    this.p2[o] = cr; this.p2[o + 1] = cg; this.p2[o + 2] = cb; this.p2[o + 3] = fl;
  }
  // a car's lights. at: its road point (x, z, th), heading: its heading in the world, y: the ground, k: how bright (0 to 1),
  // brake: braking (the tail lights brighten), hero: the player's (its headlights leave the road to the road's shader)
  car(ox, oz, x, z, heading, y, k, brake, hero) {
    const fx = Math.sin(heading), fz = Math.cos(heading), rx = fz, rz = -fx;
    const dy = -0.045;      // (aimed a little down: the beams reach the road some twenty metres ahead)
    const n = Math.hypot(fx, dy, fz);
    for (const lx of [-0.62, 0.62]) {
      this.add(x + fx * 2.25 + rx * lx - ox, y + 0.68, z + fz * 2.25 + rz * lx - oz, 70, fx / n, dy / n, fz / n, 0.93,
        620 * k, 560 * k, 450 * k, hero ? 7 : 3);
    }
    const t = 1 + brake * 2.5;
    this.add(x - fx * 2.45 - ox, y + 0.75, z - fz * 2.45 - oz, 6, 0, 0, 0, -2, 0.8 * t * k, 0.03 * t * k, 0.02 * t * k, 1);
  }
  gather(world, crash, drawList, night, origin, camPos) {
    this.n = 0;
    if (night < 0.01) return;
    const ox = origin.x, oz = origin.z, p = world.p, b = this._b;
    // the player's car (not once it is a wreck: tumbling, its lamps would be placed upright and aimed level, at the camera)
    const h = drawList[0];
    if (h && Number.isFinite(h.s) && !(crash && crash.playerDyn)) {
      const a = world.road.at(h.s, b), x = a.x + Math.cos(a.th) * h.d, z = a.z - Math.sin(a.th) * h.d;
      const g = crash && crash.gAt ? crash.gAt(h.s, h.d) : 0;
      this.car(ox, oz, x, z, h.heading, g, night, h.brake || 0, true);
    }
    // the nearest moving cars (to the camera: those whose light you see)
    const c = this._c; c.length = 0;
    const cs = p.s;
    for (const t of world.traffic) {
      if (t.body || !(t.cur > 0.5) || Math.abs(t.s - cs) > 110) continue;
      c.push(t);
    }
    if (world.cross) for (const t of world.cross) if (!t.body && t.cur > 0.5 && Math.abs(t.s - cs) < 110) c.push(t);
    c.sort((u, v) => Math.abs(u.s - cs) + Math.abs(u.d - p.d) - Math.abs(v.s - cs) - Math.abs(v.d - p.d));
    for (let i = 0; i < c.length && this.n + 3 <= NL_MAX - 4; i++) {
      const t = c[i], a = world.road.at(t.s, b), x = a.x + Math.cos(a.th) * t.d, z = a.z - Math.sin(a.th) * t.d;
      const g = crash && crash.gAt ? crash.gAt(t.s, t.d) : 0;
      this.car(ox, oz, x, z, a.th + (t.dir < 0 ? Math.PI : 0) + (t.yaw || 0), g, night * 0.85, 0, false);
    }
    // the street lamps ahead of the camera and around it: their cones, seen in rain and fog (every 40 m on the city side,
    // not at the junctions; see streetLights in sh_common.js)
    const k0 = Math.round((cs - 6) / 40), sv = world.viewDir || 1;
    for (let j = -1; j <= 3 && this.n < NL_MAX; j++) {
      const sk = (k0 + j * sv) * 40 + 6;
      if (Math.abs(((sk - 6 + 240) % 480 + 480) % 480 - 240) < 12) continue;
      const a = world.road.at(sk, b), x = a.x + Math.cos(a.th) * -6.55, z = a.z - Math.sin(a.th) * -6.55;
      this.add(x - ox, 7.35, z - oz, 14, 0, -1, 0, 0.5, 320 * night, 198 * night, 96 * night, 2);
    }
  }
}
