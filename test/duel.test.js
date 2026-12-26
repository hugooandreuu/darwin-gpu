import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeFor, stateLayout } from '../src/engine/codegen.js';
import { forward, weightCount } from '../src/engine/net.js';
import { rng } from '../src/engine/rng.js';
import drone from '../src/envs/drone.js';
import { better, ENOUGH, follow, haste, judge, LAP, lapsOf, LIMIT, over, widen } from '../src/ui/duel.js';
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
  assert.deepEqual([run({ done: 700 }), run({ out: 30 }), run()].map((r) => over(r, LIMIT)), [700, 30, LIMIT]);
});

test('the race hurries for whoever comes far behind, and only until it gets there', () => {
  const runs = [run({ done: 700, rings: 8 }), run({ done: 1250, rings: 8 })];
  assert.deepEqual([0, 699, 1099, 1100, 1249, 1250, 1400].map((at) => haste(runs, at, LIMIT)), [1, 1, 1, 4, 4, 1, 1]);
  assert.equal(haste([run({ done: 700 }), run({ done: 900 })], 899, LIMIT), 1);
  assert.equal(haste([run({ out: 90 }), run()], 1400, LIMIT), 1); // nobody has arrived yet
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
  assert.deepEqual(follow(words.buffer, layout, 2, 0, LIMIT), { done: 40, out: 0, rings: 8, crossed: [5, 10, 15, 20, 25, 30, 35, 40] });
  assert.deepEqual(follow(words.buffer, layout, 2, 1, LIMIT), { done: 0, out: 33, rings: 3, crossed: [10, 20, 30], gone: 33 });
  assert.deepEqual(follow(words.buffer, layout, 2, 0, 39), { done: 0, out: 0, rings: 7, crossed: [5, 10, 15, 20, 25, 30, 35] }); // one step too late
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

test('the tryout sees a lap that ends between two looks, and only the first attempt counts', () => {
  const layout = stateLayout(drone.state);
  const [n, steps, from] = [4, 50, 700];
  const words = new Uint32Array((steps * n * layout.stride) / 4);
  const put = (k, i, course, ring) => ['course', 'ring'].forEach((field, f) => (words[((k * n + i) * layout.stride + layout.at[field]) / 4] = [course, ring][f]));
  for (let k = 0; k < steps; k++) {
    put(k, 0, k < 44 ? 10 : 99, k < 44 ? LAP : 0); // completes it in step 701 and crashes in step 745
    put(k, 1, k < 20 ? 11 : 98, k < 20 ? LAP - 1 : LAP); // crashes one ring before the end
    put(k, 2, 12, k < 30 ? LAP - 1 : LAP);
    put(k, 3, 13, LAP); // it had already completed it
  }
  const courses = [10, 11, 12, 13];
  const laps = Uint32Array.of(0, 0, 0, 650);
  lapsOf(words.buffer, layout, courses, from, laps);
  assert.deepEqual([...laps], [701, 0, 731, 650]);
  put(0, 1, 11, LAP); // not even if it sets off again on the first circuit
  lapsOf(words.buffer, layout, courses, from + steps, laps);
  assert.equal(laps[1], 0);
});

test('in the tryout, a drone that can race never gives its place to one that cannot', () => {
  const [can, cannot] = [{ share: ENOUGH, steps: 1050 }, { share: ENOUGH - 1 / 64, steps: 1000 }];
  assert.deepEqual([better(can, cannot), better(cannot, can)], [true, false]);
});
test('in the tryout, completing more laps counts more than doing them faster', () => {
  assert.ok(better({ share: 1, steps: 1100 }, { share: 0.8, steps: 900 }));
  assert.ok(better({ share: 0.9, steps: 700 }, { share: 0.9, steps: 1200 }));
});

test('the house drone is a brain that the page reads like any other challenge', () => {
  const { brain, name } = readLink(HOUSE);
  assert.equal(name, '');
  assert.equal(brain.weights.length, 244);
});
