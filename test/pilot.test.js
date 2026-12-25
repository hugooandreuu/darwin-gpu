import test from 'node:test';
import assert from 'node:assert/strict';
import { autopilot, circuit, headingOf, steer, turned } from '../src/ui/pilot.js';

// The physics of envs/drone.js, step by step. The real one runs on the graphics card, and test/gpu flies it.
function fly(s, orders) {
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
const start = () => ({ pos: [0, 3, 0], vel: [0, 0, 0], att: [0.1, 0, -0.1, 0.99], spin: [0, 0, 0] });
const still = { turn: 0, climb: 0, push: 0 };
const go = (s, wish, steps, each = () => {}) => {
  let heading = headingOf(s.att);
  for (let k = 0; k < steps; k++) {
    heading = steer(heading, wish.turn);
    fly(s, autopilot(s, heading, wish));
    each(s);
  }
  return s;
};

test('with no orders it flies straight ahead, level and at the same height', () => {
  const s = go(start(), still, 250);
  assert.ok(Math.abs(s.pos[1] - 3) < 0.4, `height ${s.pos[1]}`);
  assert.ok(Math.abs(s.vel[2] - 4.2) < 0.5 && Math.abs(s.vel[0]) < 0.3, `velocity ${s.vel}`);
  assert.ok(turned(s.att, [0, 1, 0])[1] > 0.95);
});
test('right is right, up is up, and pushing is faster', () => {
  const right = go(start(), { ...still, turn: 0.5 }, 50);
  assert.ok(right.pos[0] < -0.5, `x is to the left: ${right.pos}`);
  assert.ok(go(start(), { ...still, climb: 1 }, 60).pos[1] > 5);
  assert.ok(go(start(), { ...still, push: 1 }, 150).vel[2] > 6.5);
  assert.ok(go(start(), { ...still, push: -1 }, 150).vel[2] < 1.6);
});
test('it never turns over or hits the floor, whatever it is told', () => {
  for (const turn of [-1, 1]) for (const climb of [-1, 1]) for (const push of [-1, 1])
    go(start(), { turn, climb, push }, 600, (s) => {
      assert.ok(turned(s.att, [0, 1, 0])[1] > 0.3, `upside down: ${turn} ${climb} ${push}`);
      assert.ok(s.pos[1] > 0.15, `floor: ${turn} ${climb} ${push}`);
    });
});
test('someone who only points at the next ring completes the lap', () => {
  const times = [];
  for (let course = 1; course <= 40; course++) {
    const rings = circuit(course);
    const { at, axis } = rings[0];
    const half = Math.atan2(axis[0], axis[2]) / 2;
    const s = { pos: at.map((v, k) => v - axis[k] * 5), vel: [0, 0, 0], att: [0, Math.sin(half), 0, Math.cos(half)], spin: [0, 0, 0] };
    let [k, heading, step] = [0, 2 * half, 0];
    for (; k < rings.length && step < 1500; step++) {
      const ring = rings[k];
      const to = ring.at.map((v, j) => v - s.pos[j]);
      const off = Math.atan2(to[0], to[2]) - heading;
      const away = Math.atan2(Math.sin(off), Math.cos(off));
      const clamp = (v) => Math.max(-1, Math.min(1, v));
      const wish = { turn: clamp(-away * 2), climb: clamp(to[1] * 0.6), push: 0 };
      heading = steer(heading, wish.turn);
      const before = -to.reduce((sum, v, j) => sum + v * ring.axis[j], 0);
      fly(s, autopilot(s, heading, wish));
      const now = s.pos.map((v, j) => v - ring.at[j]);
      const after = now.reduce((sum, v, j) => sum + v * ring.axis[j], 0);
      if (before < 0 && after >= 0) {
        if (Math.hypot(...now) > 1.1) break;
        k++;
      }
    }
    if (k === rings.length) times.push(step);
  }
  assert.ok(times.length >= 36, `${times.length} of 40 circuits`);
  console.log(`# ${times.length} of 40, ${(times.reduce((a, b) => a + b) / times.length / 50).toFixed(1)} s`);
});
