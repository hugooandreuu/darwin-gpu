// Two brains on the same circuit, and the tryout that says whether a brain is ready for it. No interface here: see race.js.
import { PHASE, Sim } from '../engine/sim.js';
import { offsets, weightCount } from '../engine/net.js';
import { shapeFor } from '../engine/codegen.js';

export const LAP = 8; // rings: one lap, always the same for everybody
export const LIMIT = 1500; // steps to complete it; nearly every drone that gets there needs between 650 and 1300
const AFTER = 120; // steps recorded after the limit, for the picture not to stop dead at the finish
const CHUNK = 135; // steps sent to the graphics card in one go

const everything = (env, hidden) => ({ hidden, sensors: env.sensors.map((s) => s.id), actions: env.actions.map((a) => a.id) });

/**
 * The same brain with a place for every sense, every action and `hidden` neurons, so that brains with different
 * ones can fly together. What it did not have weighs zero, so it answers exactly the same.
 */
export function widen({ shape, sensors, actions, weights }, env, hidden) {
  const wide = shapeFor(env, everything(env, hidden));
  const [from, to] = [offsets(shape), offsets(wide)];
  const out = new Float32Array(weightCount(wide));
  const inputs = env.sensors.flatMap((s) => Array(s.size).fill(sensors.includes(s.id))).flatMap((has, k) => (has ? [k] : []));
  const outputs = env.actions.flatMap((a, k) => (actions.includes(a.id) ? [k] : []));
  for (let j = 0; j < shape.hidden; j++) {
    inputs.forEach((place, k) => (out[j * wide.inputs + place] = weights[j * shape.inputs + k]));
    out[to.hiddenBias + j] = weights[from.hiddenBias + j];
    outputs.forEach((place, k) => (out[to.out + place * hidden + j] = weights[from.out + k * shape.hidden + j]));
  }
  outputs.forEach((place, k) => (out[to.outBias + place] = weights[from.outBias + k]));
  return out;
}

/**
 * Who wins. Each run is {done, out, rings}: the step at which it completed the lap or crashed, 0 if it did not, and the rings crossed.
 * Completing the lap beats anything else, and whoever crashes is out. If nobody is left, the one that got further wins.
 * @returns {winner: 0, 1 or null if they tie, how: 'faster' | 'only' | 'standing' | 'further', gap: steps between both if they completed it}
 */
export function judge(a, b) {
  const beats = (x, y) => (x === y ? null : x > y ? 0 : 1);
  if (a.done && b.done) return { winner: beats(b.done, a.done), how: 'faster', gap: Math.abs(a.done - b.done) };
  if (a.done || b.done) return { winner: a.done ? 0 : 1, how: 'only', gap: 0 };
  if (!a.out !== !b.out) return { winner: a.out ? 1 : 0, how: 'standing', gap: 0 };
  return { winner: beats(a.rings, b.rings), how: 'further', gap: 0 };
}

/** The step at which a run is over. */
export const over = ({ done, out }) => done || out || LIMIT;

/**
 * Flies some brains at once, all of them from the same start on the circuit of `seed`, and keeps every step.
 * They do not touch each other. It has a world of its own: nothing of what is being trained takes part in it.
 * @returns {layout, count, last, states, runs: [{done, out, rings, crossed}]}, where `crossed` is the step of each ring
 */
export async function fly(device, env, brains, seed) {
  const hidden = Math.max(...brains.map((b) => b.shape.hidden));
  const count = brains.length;
  const sim = await Sim.create(device, env, { population: count, ...everything(env, hidden) });
  const size = count * sim.layout.stride;
  const last = LIMIT + AFTER;
  const track = device.createBuffer({ size: size * (last + 1), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  try {
    const keep = (step) => {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(sim.buffers.state, 0, track, step * size, size);
      device.queue.submit([encoder.finish()]);
    };
    sim.setWeights(Float32Array.from(brains.flatMap((b) => [...widen(b, env, hidden)])));
    sim.reset({ seed, phase: PHASE.duel });
    keep(0);
    for (let step = 1; step <= last; step++) {
      sim.run(1);
      keep(step);
      if (step % CHUNK === 0) await device.queue.onSubmittedWorkDone();
    }
    const states = await sim.read(track);
    return { layout: sim.layout, count, last, states, runs: brains.map((_, i) => follow(states, sim.layout, count, i)) };
  } finally {
    sim.destroy();
    track.destroy();
  }
}

/** What one of them did. A crash shows as another circuit: whoever crashes sets off again somewhere else. */
export function follow(states, { stride, at }, count, i) {
  const whole = new Uint32Array(states);
  const steps = whole.length / ((count * stride) / 4);
  const get = (step, field) => whole[((step * count + i) * stride + at[field]) / 4];
  const run = { done: 0, out: 0, rings: 0, crossed: [] };
  for (let step = 1; step < steps; step++) {
    if (get(step, 'course') !== get(0, 'course')) {
      if (!run.done && step <= LIMIT) run.out = step;
      run.gone = step; // from here on, what the track holds is another attempt
      break;
    }
    if (run.done || step > LIMIT) continue;
    for (const rings = get(step, 'ring'); run.rings < rings; run.rings++) run.crossed.push(step);
    if (run.rings >= LAP) run.done = step;
  }
  return run;
}

export const CANDIDATES = 8; // of the best ones of a generation
export const CIRCUITS = 64; // that each of them flies, all different
export const ENOUGH = 0.75; // share of them that it has to complete to race
const LOOK = 50; // steps between two looks at the tryout

/**
 * Tries the best brains of a laboratory on circuits that they have not seen, a few steps at a time and in a world of
 * its own, while the training goes on. It only reads from it.
 */
export class Tryout {
  /** @param brains the candidates' weights, one after another; @param about whatever has to come back with the result */
  static async create(device, env, options, brains, about) {
    const sim = await Sim.create(device, env, { ...options, population: CANDIDATES * CIRCUITS });
    sim.setWeights(brains);
    sim.reset({ seed: SEED, phase: PHASE.exam });
    return Object.assign(new Tryout(), { sim, brains, about, laps: new Uint32Array(sim.n) });
  }

  /** Flies a little more. Resolves to null until it ends, and then to the best: {weights, share, laps, steps, ...about}. */
  async advance() {
    const { sim, laps } = this;
    const { stride, at } = sim.layout;
    sim.run(LOOK);
    const [state, attempts] = await Promise.all([sim.read(sim.buffers.state), sim.read(sim.buffers.info, 0, sim.n * 4)]);
    const [whole, crashed] = [new Uint32Array(state), new Uint32Array(attempts)];
    for (let i = 0; i < sim.n; i++) if (!laps[i] && !crashed[i] && whole[(i * stride + at.ring) / 4] >= LAP) laps[i] = sim.step;
    return sim.step < LIMIT ? null : this.#best();
  }

  #best() {
    const { sim, laps, brains, about } = this;
    const tried = Array.from({ length: CANDIDATES }, (_, k) => {
      const mine = laps.filter((steps, i) => i % CANDIDATES === k && steps);
      return { k, laps: mine.length, share: mine.length / CIRCUITS, steps: mine.reduce((a, b) => a + b, 0) / mine.length || LIMIT };
    });
    const { k, ...best } = tried.reduce((a, b) => (better(b, a) ? b : a));
    return { weights: brains.slice(k * sim.W, (k + 1) * sim.W), ...best, ...about };
  }

  destroy() {
    this.sim.destroy();
  }
}
const SEED = 0x50000000; // of the circuits of the tryout: always the same ones, so that two results can be compared

/** Whether a result of the tryout is better than another one: what it takes per circuit, with a lap not completed counting as twice the limit. */
export function better(a, b) {
  const cost = ({ share, steps }) => share * steps + (1 - share) * 2 * LIMIT;
  return cost(a) < cost(b);
}
