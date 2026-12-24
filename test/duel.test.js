import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeFor, stateLayout } from '../src/engine/codegen.js';
import { forward, weightCount } from '../src/engine/net.js';
import { rng } from '../src/engine/rng.js';
import drone from '../src/envs/drone.js';
import { better, follow, judge, LAP, LIMIT, over, widen } from '../src/ui/duel.js';
import { HOUSE } from '../src/ui/house.js';
import { readLink } from '../src/ui/link.js';

const run = (more) => ({ done: 0, out: 0, rings: 0, ...more });
const bothWays = (a, b, { winner, ...rest }) => {
  assert.deepEqual(judge(a, b), { winner, ...rest });
  assert.deepEqual(judge(b, a), { winner: winner === null ? null : 1 - winner, ...rest });
};

test('the first to complete the lap wins, by the steps between both', () => {
  bothWays(run({ done: 700, rings: 8 }), run({ done: 812, rings: 8 }), { winner: 0, how: 'faster', gap: 112 });
});
test('whoever completes the lap beats whoever crashes or runs out of time', () => {
  bothWays(run({ done: 1400, rings: 8 }), run({ out: 600, rings: 7 }), { winner: 0, how: 'only', gap: 0 });
  bothWays(run({ done: 1400, rings: 8 }), run({ rings: 7 }), { winner: 0, how: 'only', gap: 0 });
});
test('whoever crashes is out, even if it had got further', () => {
  bothWays(run({ rings: 2 }), run({ out: 900, rings: 7 }), { winner: 0, how: 'standing', gap: 0 });
});
test('if both crash, or both run out of time, the one that got further wins', () => {
  bothWays(run({ out: 300, rings: 3 }), run({ out: 900, rings: 2 }), { winner: 0, how: 'further', gap: 0 });
  bothWays(run({ rings: 6 }), run({ rings: 5 }), { winner: 0, how: 'further', gap: 0 });
});
test('there are ties', () => {
  bothWays(run({ done: 700, rings: 8 }), run({ done: 700, rings: 8 }), { winner: null, how: 'faster', gap: 0 });
  bothWays(run({ out: 300, rings: 3 }), run({ out: 900, rings: 3 }), { winner: null, how: 'further', gap: 0 });
});
test('a run is over at the finish, at the crash or when time runs out', () => {
  assert.deepEqual([run({ done: 700 }), run({ out: 30 }), run()].map(over), [700, 30, LIMIT]);
});

test('what each one did is read from the track, and a crash ends it', () => {
  const layout = stateLayout(drone.state);
  const steps = 60;
  const words = new Uint32Array((steps * 2 * layout.stride) / 4);
  const put = (step, i, field, v) => (words[((step * 2 + i) * layout.stride + layout.at[field]) / 4] = v);
  for (let s = 0; s < steps; s++) {
    put(s, 0, 'course', 7), put(s, 0, 'ring', Math.min(Math.floor(s / 5), LAP + 1));
    put(s, 1, 'course', s < 33 ? 7 : 99), put(s, 1, 'ring', s < 33 ? Math.floor(s / 10) : 0);
  }
  assert.deepEqual(follow(words.buffer, layout, 2, 0), { done: 40, out: 0, rings: 8, crossed: [5, 10, 15, 20, 25, 30, 35, 40] });
  assert.deepEqual(follow(words.buffer, layout, 2, 1), { done: 0, out: 33, rings: 3, crossed: [10, 20, 30], gone: 33 });
});

test('a brain with fewer senses, actions and neurons answers the same once it is widened', () => {
  const [sensors, actions] = [['ring', 'level'], ['thrust', 'roll']];
  const shape = shapeFor(drone, { sensors, actions, hidden: 5 });
  const next = rng(3).gauss;
  const weights = Float32Array.from({ length: weightCount(shape) }, next);
  const all = { sensors: drone.sensors.map((s) => s.id), actions: drone.actions.map((a) => a.id), hidden: 9 };
  const wide = shapeFor(drone, all);
  const values = drone.sensors.map((s) => Array.from({ length: s.size }, next));
  const narrow = forward(shape, weights, Float32Array.from(drone.sensors.flatMap((s, i) => (sensors.includes(s.id) ? values[i] : []))));
  const out = forward(wide, widen({ shape, sensors, actions, weights }, drone, 9), Float32Array.from(values.flat()));
  const [a, b] = [narrow, out].map((r) => [...r.output]);
  assert.deepEqual(b, all.actions.map((id) => (actions.includes(id) ? a[actions.indexOf(id)] : 0)));
});

test('in the tryout, completing more laps counts more than doing them faster', () => {
  assert.ok(better({ share: 0.9, steps: 1200 }, { share: 0.5, steps: 700 }));
  assert.ok(better({ share: 0.9, steps: 700 }, { share: 0.9, steps: 1200 }));
});

test('the house drone is a brain that the page reads like any other challenge', () => {
  const { brain, name } = readLink(HOUSE);
  assert.equal(name, '');
  assert.equal(brain.weights.length, 244);
});
