// Low Sun: cars to earn. The fastback is everyone's from the start; the other bodies (the same shapes as the traffic's,
// drawn by the ray-traced car shader) unlock by playing. What has been earned stays earned (kept on the device), even if
// a streak is lost or a record falls off the local top 100.

export const BODIES = [
  { id: 'fastback', shape: 0, nameStr: 'Fastback', need: null, hint: '' },
  { id: 'saloon', shape: 1, nameStr: 'Saloon', need: { crash: 100000 }, hint: 'Score 100,000 in one Crash run' },
  { id: 'estate', shape: 2, nameStr: 'Estate', need: { streak: 3 }, hint: 'Play the daily challenge 3 days in a row' },
  { id: 'family', shape: 3, nameStr: 'Family saloon', need: { crash: 1000000 }, hint: 'Score 1,000,000 in one Crash run' },
];
const KEY = 'lowsun.unlocks';

export class Unlocks {
  constructor() {
    try { this.got = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { this.got = new Set(); }
    this.got.add('fastback');
  }
  has(id) { return this.got.has(id); }
  // progress so far: { crash: best Crash run on this device, streak: daily challenge days in a row }; returns what it newly unlocked
  check(progress) {
    const fresh = [];
    for (const b of BODIES) {
      if (!b.need || this.got.has(b.id)) continue;
      const ok = (!b.need.crash || (progress.crash || 0) >= b.need.crash) && (!b.need.streak || (progress.streak || 0) >= b.need.streak);
      if (ok) { this.got.add(b.id); fresh.push(b); }
    }
    if (fresh.length) { try { localStorage.setItem(KEY, JSON.stringify([...this.got])); } catch { /* nothing */ } }
    return fresh;
  }
  // the body to drive: the chosen one if it is earned, otherwise the fastback
  body(id) { const b = BODIES.find((x) => x.id === id); return b && this.got.has(b.id) ? b : BODIES[0]; }
}
