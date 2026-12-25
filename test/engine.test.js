import test from 'node:test';
import assert from 'node:assert/strict';
import { forward, fromJSON, offsets, toJSON, weightCount } from '../src/engine/net.js';
import { ELITE, fitness, nextParents, rank } from '../src/engine/select.js';
import { sensorLayout, shapeFor, simWGSL, stateLayout } from '../src/engine/codegen.js';
import { rng } from '../src/engine/rng.js';
import { environments } from '../src/envs/index.js';

test('forward computes tanh(W2·tanh(W1·x+b1)+b2)', () => {
  const shape = { inputs: 2, hidden: 1, outputs: 1 };
  assert.equal(weightCount(shape), 5);
  const { output } = forward(shape, [0.5, -1, 0.25, 2, 0.1], [1, 0.5]);
  assert.ok(Math.abs(output[0] - Math.tanh(2 * Math.tanh(0.25) + 0.1)) < 1e-6);
});

test('weight blocks fill the brain exactly', () => {
  const shape = { inputs: 7, hidden: 5, outputs: 3 };
  assert.equal(offsets(shape).outBias + shape.outputs, weightCount(shape));
});

test('a brain survives JSON, and broken files are rejected', () => {
  const shape = { inputs: 1, hidden: 1, outputs: 1 };
  const file = toJSON({ env: 'x', shape, sensors: ['s'], actions: ['a'], weights: new Float32Array([1, 2, 3, 4]) });
  assert.deepEqual([...fromJSON(JSON.parse(JSON.stringify(file))).weights], [1, 2, 3, 4]);
  for (const [bad, reason] of [
    [null, /darwin-gpu brain file/],
    [{}, /darwin-gpu brain file/],
    [{ ...file, format: 'other' }, /darwin-gpu brain file/],
    [{ ...file, env: 1 }, /invalid shape/],
    [{ ...file, shape: { ...shape, hidden: 0 } }, /invalid shape/],
    [{ ...file, shape: { ...shape, hidden: 257 }, weights: new Array(weightCount({ inputs: 1, hidden: 257, outputs: 1 })).fill(0) }, /invalid shape/],
    [{ ...file, sensors: 'smell' }, /sensors or actions/],
    [{ ...file, weights: [1] }, /wrong number of weights/],
    [{ ...file, weights: [1, 2, 3, null] }, /not numbers or are too large/],
    [{ ...file, weights: [1, 2, 3, 1e39] }, /not numbers or are too large/],
    [{ ...file, weights: [1, 2, 3, -3.3e38] }, /not numbers or are too large/],
    [{ ...file, weights: [1, 2, 3, '4'] }, /not numbers or are too large/],
  ])
    assert.throws(() => fromJSON(bad), reason);
});

test('fitness weighs each term, and broken scores go last', () => {
  const fit = fitness(new Float32Array([1, 2, 3, 4, NaN, 0]), ['a', 'b'], { a: 1, b: -1 });
  assert.deepEqual([...fit], [-1, -1, -Infinity]);
  assert.deepEqual([...rank(new Float32Array([1, 5, -Infinity, 5]))], [1, 3, 0, 2]);
});

test('elites are kept untouched and everyone else descends from the best', () => {
  const ranking = Uint32Array.from({ length: 100 }, (_, i) => 99 - i);
  const next = nextParents(ranking, { elite: 0.02, parents: 0.1 }, rng(1));
  assert.equal(next.length, 100);
  assert.deepEqual([...next.slice(0, 2)], [(99 | ELITE) >>> 0, (98 | ELITE) >>> 0]);
  assert.ok(next.slice(2).every((p) => p >= 90 && p < 100));
});

test('the generator repeats itself from the same seed', () => {
  const [a, b] = [rng(7), rng(7)];
  assert.deepEqual([a(), a(), a.gauss()], [b(), b(), b.gauss()]);
  assert.notEqual(rng(8)(), rng(7)());
});

test('state layout follows WGSL alignment', () => {
  assert.deepEqual(stateLayout([['pos', 'vec2f'], ['a', 'f32'], ['b', 'vec2f']]), { at: { pos: 0, a: 8, b: 16 }, stride: 24 });
  assert.deepEqual(stateLayout([['pos', 'vec3f'], ['a', 'f32'], ['b', 'vec3f'], ['c', 'vec4f'], ['d', 'u32']]), { at: { pos: 0, a: 12, b: 16, c: 32, d: 48 }, stride: 64 });
});

test('a drone gains next to nothing by crossing a ring or two, crashing and starting again', () => {
  const { metric, rewards } = environments.find((e) => e.id === 'drone');
  const [n, lives] = [100, 20];
  assert.equal(metric.of({ rings: n * lives, failed: n * (lives - 1) }, n), 1, 'one ring per attempt, however many attempts');
  const weight = Object.fromEntries(rewards.map((r) => [r.id, r.weight]));
  // Two rings, the approach to three (some 8 m each) and a crash are worth much less than flying through one more.
  assert.ok(2 * weight.rings + 3 * weight.progress + weight.failed < weight.rings / 2);
});

for (const env of environments) {
  test(`${env.id} fulfils the environment contract`, () => {
    assert.ok(Number.isInteger(env.episode / (env.heats ?? 1)), 'every heat lasts the same');
    for (const list of [env.sensors, env.actions, env.rewards]) {
      assert.ok(list.length);
      assert.equal(new Set(list.map((x) => x.id)).size, list.length);
      for (const x of list) assert.ok(x.label.en && x.label.es, `${x.id} needs both languages`);
    }
    assert.equal(env.state[0][0], 'pos');
    assert.match(env.state[0][1], /^vec[23]f$/);
    const choice = { sensors: [env.sensors[0].id], actions: [env.actions[0].id], hidden: 4 };
    assert.equal(shapeFor(env, choice).inputs, env.sensors[0].size);
    assert.equal(sensorLayout(env).size, env.sensors.reduce((n, s) => n + s.size, 0));
    assert.doesNotMatch(simWGSL(env, choice), /undefined|NaN/);
  });
}
