import test from 'node:test';
import assert from 'node:assert/strict';
import { autopilot, headingOf, steer, turned } from '../src/ui/pilot.js';
import { fly, pointing } from './flying.mjs';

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
  const laps = Array.from({ length: 40 }, (_, k) => pointing(k + 1)).filter(Boolean);
  assert.ok(laps.length >= 36, `${laps.length} of 40 circuits`);
});
