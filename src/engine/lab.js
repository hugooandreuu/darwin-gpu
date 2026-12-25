// The laboratory: evolves a population, picks a champion and tests it fairly.
import { PHASE, Sim } from './sim.js';
import { sensorLayout } from './codegen.js';
import { forward, toJSON, weightCount } from './net.js';
import { ELITE, fitness, nextParents, rank } from './select.js';
import { rng } from './rng.js';

export const DEFAULTS = {
  population: 8192,
  hidden: 12,
  seed: 1,
  mutation: { rate: 0.1, sigma: 0.3 },
  elite: 0.01,
  parents: 0.1,
};

// Different seeds for choosing and for the exam. PHASE also keeps every single start apart.
const PICK_SEED = 0x70000000;
const EVAL_SEED = 0x60000000;
const FINALISTS = 16;

/** Which of the `n` brains that `at` returns is the most like this one. An untouched copy is its own original. */
function closest(brain, n, at) {
  let [best, least] = [0, Infinity];
  for (let i = 0; i < n; i++) {
    const gap = at(i).reduce((sum, w, k) => sum + (w - brain[k]) ** 2, 0);
    if (gap < least) [best, least] = [i, gap];
  }
  return best;
}

export class Lab {
  #ancestors = new WeakMap(); // champion → the brain of the first generation it descends from
  #bests = new WeakMap(); // what a first generation collected → the search for its best brain, which takes up to 32 trials to find

  /**
   * @param options overrides of DEFAULTS, plus `sensors` and `actions` (ids) and
   *   `rewards` ({termId: weight}). Anything missing uses the environment's defaults.
   */
  static async create(device, env, options = {}) {
    const o = { ...DEFAULTS, ...options, mutation: { ...DEFAULTS.mutation, ...options.mutation } };
    const on = (list) => list.filter((x) => x.on !== false).map((x) => x.id);
    // Keep the environment's order: it decides which weight belongs to which input.
    const chosen = (all, ids) => all.filter((x) => ids.includes(x.id)).map((x) => x.id);
    o.sensors = chosen(env.sensors, o.sensors ?? on(env.sensors));
    o.actions = chosen(env.actions, o.actions ?? on(env.actions));
    if (!o.sensors.length || !o.actions.length) throw new Error('Pick at least one sensor and one action');
    const lab = new Lab();
    Object.assign(lab, { device, env, options: o, terms: env.rewards.map((r) => r.id) });
    lab.rewards = { ...Object.fromEntries(env.rewards.map((r) => [r.id, r.weight])), ...o.rewards };
    lab.sim = await Sim.create(device, env, o);
    lab.shape = lab.sim.shape;
    lab.restart();
    return lab;
  }

  randomBrains(count, seed) {
    const g = rng(seed).gauss;
    return Float32Array.from({ length: count * weightCount(this.shape) }, g);
  }

  /** Back to generation zero with random brains. */
  restart() {
    this.random = rng(this.options.seed);
    this.sim.setWeights(this.randomBrains(this.sim.n, this.options.seed));
    this.#begin();
    this.untaught = true;
  }

  /** Back to generation zero, with everybody descending from the given brain. */
  startFrom(brain) {
    if (brain.length !== this.sim.W) throw new Error('That brain does not fit this experiment');
    this.random = rng(this.options.seed);
    this.sim.setWeights(brain);
    this.sim.breed(nextParents(new Uint32Array(this.sim.n), this.options, this.random), this.options.mutation, this.options.seed);
    this.#begin();
  }

  #begin() {
    this.epoch = (this.epoch ?? 0) + 1; // tells a generation that was still closing to give up
    this.generation = 0;
    this.history = [];
    this.top = null;
    this.untaught = false; // true if the first generation is made of random brains
    this.founders = null; // what each of them collected
    this.roots = Uint32Array.from({ length: this.sim.n }, (_, i) => i); // which of them everybody descends from, by the first parent
    this.sim.reset({ seed: this.options.seed });
  }

  /** Times that everybody starts afresh in a generation, as the metric has to know. A trial always has a single one. */
  get heats() {
    return this.env.heats ?? 1;
  }

  /** Progress of the current generation, 0 to 1. */
  get progress() {
    return (this.sim.step % this.env.episode) / this.env.episode;
  }

  /**
   * Advances up to `steps`, never past the end of the generation.
   * Resolves to the new history entry when a generation ends, or to null.
   * Does nothing while the previous generation is still closing.
   */
  async tick(steps) {
    if (this.closing === this.epoch) return null;
    const left = this.env.episode - (this.sim.step % this.env.episode);
    this.sim.run(Math.min(steps, left));
    return steps >= left ? this.#evolve() : null;
  }

  async #evolve() {
    const { sim, terms, options: o, epoch } = this;
    this.closing = epoch;
    const totals = await sim.readTotals();
    if (epoch !== this.epoch) return null; // restarted meanwhile
    const fit = fitness(totals, terms, this.rewards);
    const order = rank(fit);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const entry = {
      generation: this.generation,
      best: fit[order[0]],
      mean: mean(fit),
      metric: this.env.metric.of(this.#sum(totals), sim.n * this.heats),
    };
    this.history.push(entry);
    const { roots } = this;
    const parents = nextParents(order, o, this.random);
    sim.breed(parents, o.mutation, Math.floor(this.random() * 2 ** 32));
    this.roots = parents.map((p) => roots[p & ~ELITE]);
    // Elites sit untouched in the first slots, best first.
    this.top = Math.max(1, Math.round(sim.n * o.elite));
    this.generation++;
    if (this.generation === 1 && this.untaught) this.founders = totals;
    // Everybody starts afresh: a brain must not inherit the luck of whoever had its slot.
    // The world stays, with its food and whatever the user has painted.
    sim.reset({ seed: o.seed + this.generation, keepWorld: true });
    this.closing = 0;
    return entry;
  }

  #sum(totals) {
    const out = Object.fromEntries(this.terms.map((t) => [t, 0]));
    totals.forEach((v, i) => (out[this.terms[i % this.terms.length]] += v));
    return out;
  }

  /** A second world, same size, so testing never disturbs the one being trained. */
  #testSim() {
    return (this.tester ??= Sim.create(this.device, this.env, this.options));
  }

  async #trial(weights, phase, seed, mask = 0) {
    this.#mustExist();
    const sim = await this.#testSim();
    this.#mustExist();
    sim.setWeights(weights);
    sim.mask = mask;
    sim.reset({ seed, phase });
    sim.run(this.env.episode);
    const totals = await sim.readTotals();
    this.#mustExist(); // or they would be zeros
    return totals;
  }

  #mustExist() {
    if (this.destroyed) throw new Error('This laboratory no longer exists');
  }

  /** The best brain found so far. */
  async champion(rewards = { ...this.rewards }) {
    if (!this.top) throw new Error('Finish at least one generation first');
    const { sim, top, roots, untaught } = this;
    const brains = new Float32Array(await sim.read(sim.weights, 0, Math.min(FINALISTS, top) * sim.W * 4));
    const best = await this.#choose(brains, (totals) => fitness(totals, this.terms, rewards).reduce((a, b) => a + b, 0) / sim.n);
    const brain = brains.slice(best * sim.W, (best + 1) * sim.W);
    if (untaught) this.#ancestors.set(brain, roots[best]);
    return brain;
  }

  /**
   * Which brain of the first generation is the best at what the metric counts: how far choosing gets without evolving.
   * It ignores the rewards of the person, which can move at any time: a badly chosen one would make any brain
   * look as if it had learned. The usual rewards also propose finalists, because the metric alone may tie.
   * @param founders what each brain of the first generation collected
   * @param at (i) => its brain
   */
  async #bestOfFirst(founders, at) {
    const { terms, env } = this;
    const { n } = this.sim;
    const usual = Object.fromEntries(env.rewards.map((r) => [r.id, r.weight]));
    const scores = Float32Array.from({ length: n }, (_, i) => env.metric.of(this.#sum(founders.subarray(i * terms.length, (i + 1) * terms.length)), this.heats));
    const finalists = [...new Set([scores, fitness(founders, terms, usual)].flatMap((s) => [...rank(s).subarray(0, FINALISTS)]))];
    return finalists[await this.#choose(Float32Array.from(finalists.flatMap((i) => [...at(i)])), (totals) => env.metric.of(this.#sum(totals), n))];
  }

  /**
   * Which of a few finalists is the best. One good score can be luck, or come from living
   * off the others, so each one plays again in a new world full of its own copies.
   * `value` turns what they all collected into their score.
   */
  async #choose(brains, value) {
    const { W } = this.sim;
    const k = brains.length / W;
    const score = new Float32Array(k);
    for (let i = 0; i < k; i++) {
      score[i] = value(await this.#trial(brains.subarray(i * W, (i + 1) * W), PHASE.choose, PICK_SEED));
    }
    return rank(score)[0];
  }

  /**
   * Scores a brain in worlds never used for training, against random ones and against the best of the
   * first generation: beating chance may take no learning, only thousands to choose from.
   * The brain it descends from takes the same exam, and counts as that best one if it does better:
   * whoever adds nothing to its own ancestor has not learned. If it had two parents, so does the one it resembles the most.
   * `without` lists sensors to switch off, to see how much the brain relies on them.
   * @param brain as `champion` returned it: a copy has no known ancestor
   * @returns {{champion:number, random:number, first:number|null, without:Object<string,number>}} in the
   *   environment's metric. `first` is null when there is no fair comparison: the ancestor of the
   *   brain is not known, or the first generation already descended from a given one.
   */
  async evaluate(brain, { worlds = 3, without = [] } = {}) {
    const { founders } = this; // a restart in the middle forgets them
    const run = async (weights, mask) => {
      let total = 0;
      for (let w = 0; w < worlds; w++)
        total += this.env.metric.of(this.#sum(await this.#trial(weights, PHASE.exam, EVAL_SEED + w, mask)), this.sim.n);
      return total / worlds;
    };
    const ancestor = this.#ancestors.get(brain);
    const out = { champion: await run(brain), random: await run(this.randomBrains(this.sim.n, EVAL_SEED)), first: null, without: {} };
    if (founders && ancestor !== undefined) {
      const { n, W } = this.sim;
      const brains = this.randomBrains(n, this.options.seed); // they come back from their seed
      const at = (i) => brains.subarray(i * W, (i + 1) * W);
      // An untouched brain keeps its score: where the GPU decides who eats first, a second exam could differ.
      const exam = (i) => (at(i).every((w, k) => w === brain[k]) ? out.champion : run(at(i)));
      // The promise is kept, so exams at the same time share one search. If it fails, the next exam tries again.
      if (!this.#bests.has(founders)) {
        const search = this.#bestOfFirst(founders, at);
        this.#bests.set(founders, search);
        search.catch(() => this.#bests.delete(founders));
      }
      const best = await this.#bests.get(founders);
      out.first = await exam(best);
      // With two parents, `roots` only follows one of them, and a child may take after the other.
      const kin = new Set([ancestor, this.env.crossover ? closest(brain, n, at) : ancestor]);
      kin.delete(best);
      for (const i of kin) out.first = Math.max(out.first, await exam(i));
    }
    for (const id of without) out.without[id] = await run(brain, 1 << this.env.sensors.findIndex((s) => s.id === id));
    return out;
  }

  /** What agent `i` is sensing, thinking and doing right now. */
  async inspect(i) {
    const { sim, env } = this;
    const { at, size } = sensorLayout(env);
    const [data, weights] = await Promise.all([sim.look(i), sim.readBrain(i)]);
    const input = Float32Array.from(
      env.sensors.filter((s) => this.options.sensors.includes(s.id)).flatMap((s) => [...data.slice(at[s.id], at[s.id] + s.size)]),
    );
    const slots = this.options.actions.map((id) => env.actions.findIndex((a) => a.id === id));
    return { weights, input, ...forward(this.shape, weights, input), gpuOutput: slots.map((s) => data[size + s]) };
  }

  /** Positions of everybody: Float32Array of x,y pairs. Useful to click on one. */
  async positions() {
    const { stride, at } = this.sim.layout;
    const raw = new Float32Array(await this.sim.read(this.sim.buffers.state));
    const out = new Float32Array(this.sim.n * 2);
    for (let i = 0; i < this.sim.n; i++) out.set(raw.subarray((i * stride + at.pos) / 4, (i * stride + at.pos) / 4 + 2), i * 2);
    return out;
  }

  /** Paints a disc of the world with one of `env.paint.brushes`. Coordinates in world units. */
  paint(x, y, radius, value) {
    const { buffer, size } = this.env.paint;
    for (let dy = -radius; dy <= radius; dy++) {
      const half = Math.floor(Math.sqrt(radius * radius - dy * dy));
      const row = ((Math.floor(y) + dy) % size + size) % size;
      const from = Math.max(0, Math.floor(x) - half);
      const to = Math.min(size - 1, Math.floor(x) + half);
      if (to >= from)
        this.device.queue.writeBuffer(this.sim.envBuffers[buffer], (row * size + from) * 4, new Uint32Array(to - from + 1).fill(value));
    }
  }

  export(brain, meta = {}) {
    const { sensors, actions } = this.options;
    return toJSON({ env: this.env.id, shape: this.shape, sensors, actions, weights: brain, meta: { rewards: this.rewards, generations: this.generation, ...meta } });
  }

  destroy() {
    this.destroyed = true;
    this.sim.destroy();
    this.tester?.then((sim) => sim.destroy());
  }
}
