// The laboratory: evolves a population, picks a champion and tests it fairly.
import { PHASE, Sim } from './sim.js';
import { sensorLayout } from './codegen.js';
import { forward, toJSON, weightCount } from './net.js';
import { fitness, nextParents, rank } from './select.js';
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

export class Lab {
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
    this.sim.reset({ seed: this.options.seed });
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
    this.judged = { ...this.rewards };
    const fit = fitness(totals, terms, this.judged);
    const order = rank(fit);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const entry = {
      generation: this.generation,
      best: fit[order[0]],
      mean: mean(fit),
      metric: this.env.metric.of(this.#sum(totals), sim.n),
    };
    this.history.push(entry);
    sim.breed(nextParents(order, o, this.random), o.mutation, Math.floor(this.random() * 2 ** 32));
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
    const sim = await this.#testSim();
    if (this.destroyed) throw new Error('This laboratory no longer exists');
    sim.setWeights(weights);
    sim.mask = mask;
    sim.reset({ seed, phase });
    sim.run(this.env.episode);
    const totals = await sim.readTotals();
    if (this.destroyed) throw new Error('This laboratory no longer exists'); // they would be zeros
    return totals;
  }

  /** The best brain found so far. */
  async champion(rewards = { ...this.rewards }) {
    if (!this.top) throw new Error('Finish at least one generation first');
    const { sim, top } = this;
    return this.#choose(new Float32Array(await sim.read(sim.weights, 0, Math.min(FINALISTS, top) * sim.W * 4)), rewards);
  }

  /**
   * The best brain of the first generation: what choosing gets without evolving. Its finalists are picked with
   * the rewards that picked the champion's, so while nobody has evolved both are the same brain.
   * Those brains come back from their seed; what they collected does not depend on the rewards of that moment.
   */
  #bestOfFirst(rewards) {
    const { sim, top, founders, judged, options: o } = this;
    const { W } = sim;
    const brains = this.randomBrains(sim.n, o.seed);
    const order = rank(fitness(founders, this.terms, judged)).subarray(0, Math.min(FINALISTS, top));
    const finalists = new Float32Array(order.length * W);
    order.forEach((who, i) => finalists.set(brains.subarray(who * W, (who + 1) * W), i * W));
    return this.#choose(finalists, rewards);
  }

  /**
   * The best of a few finalists. One good score can be luck, or come from living
   * off the others, so each one plays again in a new world full of its own copies.
   */
  async #choose(brains, rewards) {
    const { W, n } = this.sim;
    const k = brains.length / W;
    const score = new Float32Array(k);
    for (let i = 0; i < k; i++) {
      const totals = await this.#trial(brains.subarray(i * W, (i + 1) * W), PHASE.choose, PICK_SEED);
      score[i] = fitness(totals, this.terms, rewards).reduce((a, b) => a + b, 0) / n;
    }
    const best = rank(score)[0];
    return brains.slice(best * W, (best + 1) * W);
  }

  /**
   * Scores a brain in worlds never used for training, against random ones and against the best of the
   * first generation, chosen like the champion: beating chance may take no learning, only thousands to choose from.
   * `without` lists sensors to switch off, to see how much the brain relies on them. `rewards` are the ones
   * the brain was chosen with.
   * @returns {{champion:number, random:number, first:number|null, without:Object<string,number>}} in the
   *   environment's metric. `first` is null before the first generation ends, or if it
   *   already descended from a given brain.
   */
  async evaluate(brain, { worlds = 3, without = [], rewards = { ...this.rewards } } = {}) {
    const { founders } = this;
    const run = async (weights, mask) => {
      let total = 0;
      for (let w = 0; w < worlds; w++)
        total += this.env.metric.of(this.#sum(await this.#trial(weights, PHASE.exam, EVAL_SEED + w, mask)), this.sim.n);
      return total / worlds;
    };
    const out = {
      champion: await run(brain),
      random: await run(this.randomBrains(this.sim.n, EVAL_SEED)),
      first: founders && (await run(await this.#bestOfFirst(rewards))),
      without: {},
    };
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
