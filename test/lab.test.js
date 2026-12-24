// The comparison that decides whether an AI has learned, with a GPU that answers what each test says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../src/engine/lab.js';
import { ELITE } from '../src/engine/select.js';
import { PHASE, Sim } from '../src/engine/sim.js';
import { weightCount } from '../src/engine/net.js';
import { verdict } from '../src/ui/verdict.js';
import creatures from '../src/envs/creatures.js';

const N = 64;
const shape = { inputs: 9, hidden: 4, outputs: 2 };
const W = weightCount(shape);
const RANDOM = -1; // a crowd of different brains, not copies of one
const at = (brains, i) => brains.slice(i * W, (i + 1) * W);

/**
 * A laboratory after its first generation, where every reward is one number per brain.
 * @param meals (phase, i) => what brain `i` of the first generation eats: in training, or alone with its copies
 * @param born (parent) => the brain of the first generation that a child of `parent` really copies
 * @returns {{lab:Lab, brains:Float32Array, chosen:number[]}} `chosen` lists who played to be the best
 */
async function trained(t, meals, rewards, env = creatures, born = (parent) => parent) {
  const chosen = [];
  let brains; // the first generation
  t.mock.method(Sim, 'create', async () => ({
    n: N, W, shape, step: 0,
    setWeights(weights) { this.now = weights; brains ??= weights; },
    reset({ phase = PHASE.train }) { this.phase = phase; },
    run() {},
    breed(parents) { this.parents = parents; },
    async read(_, from, bytes) {
      return Float32Array.from({ length: bytes / 4 }, (_, k) => brains[born(this.parents[Math.floor(k / W)] & ~ELITE) * W + (k % W)]).buffer;
    },
    async readTotals() {
      const alone = this.now.length === W ? Array.from({ length: N }, (_, i) => i).find((i) => at(brains, i).every((w, k) => w === this.now[k])) : RANDOM;
      if (this.phase === PHASE.choose) chosen.push(alone);
      const totals = new Float32Array(N * creatures.rewards.length);
      for (let i = 0; i < N; i++) {
        const got = this.phase === PHASE.train ? meals(PHASE.train, i) : { food: alone === RANDOM ? 17 : meals(this.phase, alone).food };
        creatures.rewards.forEach(({ id }, k) => (totals[i * creatures.rewards.length + k] = got[id] ?? 0));
      }
      return totals;
    },
  }));
  const lab = await Lab.create(null, env, { population: N, hidden: shape.hidden, rewards });
  await lab.tick(1e9);
  return { lab, brains, chosen };
}

// Brain 40 eats little in training, but is the only one that this person rewards. It loses the choice and wins the exam.
const upset = (phase, i) => {
  if (phase === PHASE.train) return { food: i === 40 ? 1 : 70 - i, effort: i === 40 ? 10 : 0 };
  if (i === 40) return { food: phase === PHASE.choose ? 60 : 66 };
  return { food: i ? 30 : phase === PHASE.choose ? 61 : 59 };
};
const onlyEffort = { food: 0, poison: 0, effort: 1 };

test('a brain that nobody evolved has not learned, whoever wins the choice', async (t) => {
  const { lab, brains } = await trained(t, upset, onlyEffort);
  const brain = await lab.champion();
  assert.deepEqual(brain, at(brains, 40));
  const scores = await lab.evaluate(brain);
  assert.deepEqual([scores.champion, scores.random, scores.first], [66, 17, 66]);
  assert.equal(verdict(scores, creatures.metric.margin).learned, false);
});

test('nor has one that came whole from its second parent', async (t) => {
  // Everybody seems to descend from brain 0 and is a copy of 40.
  const meals = (phase, i) => (phase === PHASE.train ? { food: 70 - i } : { food: i === 40 ? 66 : 30 });
  const { lab, brains } = await trained(t, meals, {}, { ...creatures, crossover: true }, () => 40);
  const brain = await lab.champion();
  assert.deepEqual(brain, at(brains, 40));
  const scores = await lab.evaluate(brain);
  assert.equal(scores.first, 66);
  assert.equal(verdict(scores, creatures.metric.margin).learned, false);
});

test('without knowing its ancestor, nobody says that a brain has learned', async (t) => {
  const { lab, brains } = await trained(t, upset, onlyEffort);
  const scores = await lab.evaluate(at(brains, 40));
  assert.equal(scores.first, null);
  assert.equal(verdict(scores, creatures.metric.margin).learned, false);
  const brain = await lab.champion();
  lab.startFrom(brain);
  await lab.tick(1e9);
  const child = await lab.champion();
  lab.restart();
  await lab.tick(1e9);
  assert.equal((await lab.evaluate(child)).first, null, 'nor if its ancestor came from a file');
});

test('the rewards do not choose who the champion is compared with', async (t) => {
  const seen = [];
  for (const rewards of [{}, onlyEffort, { food: 0, poison: 0, effort: 0 }, { food: -1 }]) {
    const { lab, chosen } = await trained(t, upset, rewards);
    const brain = await lab.champion();
    chosen.length = 0;
    await lab.evaluate(brain);
    seen.push([...chosen]);
    t.mock.restoreAll();
  }
  assert.ok(seen[0].length >= 16);
  for (const others of seen) assert.deepEqual(others, seen[0]);
});
