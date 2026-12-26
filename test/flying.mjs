// A person flying a lap, without a graphics card.
import { autopilot, backAt, circuit, courseOf, steer, turned, WAIT } from '../src/ui/pilot.js';

// The physics of envs/drone.js, step by step. The real one runs on the graphics card, and test/gpu flies it.
export function fly(s, orders) {
  const [DT, G] = [0.02, 9.81];
  const rates = orders.slice(1).map((v, k) => v * [5, 3, 5][k]);
  s.spin = s.spin.map((v, k) => v + (rates[k] - v) * 0.25);
  const h = s.spin.map((v) => 0.5 * DT * v);
  const [x, y, z, w] = s.att;
  const q = [w * h[0] + x + y * h[2] - z * h[1], w * h[1] + y + z * h[0] - x * h[2], w * h[2] + z + x * h[1] - y * h[0], w - x * h[0] - y * h[1] - z * h[2]];
  s.att = q.map((v) => v / Math.hypot(...q));
  const push = turned(s.att, [0, G * (orders[0] + 1), 0]);
  s.vel = s.vel.map((v, k) => v + (push[k] - (k === 1 ? G : 0) - 0.35 * v) * DT);
  s.pos = s.pos.map((v, k) => v + s.vel[k] * DT);
}

/**
 * Whoever only points at the next ring, on the circuit of a seed. At the step `falls` it crashes, and goes back to the last ring.
 * @param whim (step) => what it wishes instead, now and then: {turn, climb, push}
 * @returns {seed, crossed, points} as in lap.js, or null if it misses a ring
 */
export function pointing(seed, { push = 0, falls = -1, whim = () => ({}) } = {}) {
  const rings = circuit(courseOf(seed));
  const clamp = (v) => Math.max(-1, Math.min(1, v));
  const at = (pos, half) => ({ pos, vel: [0, 0, 0], att: [0, Math.sin(half), 0, Math.cos(half)], spin: [0, 0, 0] });
  let heading = Math.atan2(rings[0].axis[0], rings[0].axis[2]);
  const start = rings[0].at.map((v, k) => v - rings[0].axis[k] * 5);
  let s = at(start, heading / 2);
  const [path, crossed] = [[s.pos], []];
  while (crossed.length < rings.length || (path.length - 1) % 5) {
    if (path.length > 2000) return null;
    const ring = rings[crossed.length] ?? rings.at(-1); // after the last one it flies on until the next sample
    if (path.length === falls) {
      const place = crossed.length ? backAt(rings[crossed.length - 1]) : start;
      heading = Math.atan2(ring.at[0] - place[0], ring.at[2] - place[2]);
      s = at(place, heading / 2);
      for (let k = 0; k <= WAIT; k++) path.push(place);
      continue;
    }
    const to = ring.at.map((v, k) => v - s.pos[k]);
    const off = Math.atan2(to[0], to[2]) - heading;
    const wish = { turn: clamp(-2 * Math.atan2(Math.sin(off), Math.cos(off))), climb: clamp(to[1] * 0.6), push, ...whim(path.length - 1) };
    heading = steer(heading, wish.turn);
    fly(s, autopilot(s, heading, wish));
    path.push(s.pos);
    const now = s.pos.map((v, k) => v - ring.at[k]);
    const past = (from) => from.reduce((sum, v, k) => sum + v * ring.axis[k], 0);
    if (crossed.length < rings.length && past(to) > 0 && past(now) >= 0) {
      if (Math.hypot(...now) > 1.1) return null;
      crossed.push(path.length - 1);
    }
  }
  return { seed, crossed, points: new Float32Array(path.filter((_, k) => k % 5 === 0).flat()) };
}
