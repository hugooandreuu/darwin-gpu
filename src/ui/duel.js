// Two brains on the same circuit, and the tryout that says whether a brain is ready for it. No interface here: see race.js.
import { PHASE, Sim } from '../engine/sim.js';
import { offsets, weightCount } from '../engine/net.js';
import { shapeFor } from '../engine/codegen.js';

export const LAP = 8; // rings: one lap, always the same for everybody
export const LIMIT = 1500; // steps to complete it; nearly every drone that gets there needs between 650 and 1300
const AFTER = 120; // steps recorded after the limit, for the picture not to stop dead at the finish
const CHUNK = 135; // steps sent to the graphics card in one go
const PATIENCE = 400; // steps, at real speed, for the second one to arrive once somebody has completed the lap
const HURRY = 4; // times faster that whoever is left flies after that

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

/** How many times faster than real the race goes at one step: nobody has to wait long for whoever comes far behind, and it still gets where the result says. */
export function haste(runs, at) {
  const first = Math.min(...runs.map((run) => run.done || Infinity));
  return at >= first + PATIENCE && at < Math.max(...runs.map(over)) ? HURRY : 1;
}

/**
 * Flies some brains at once, all of them from the same start on the circuit of `seed`, and keeps every step.
 * They do not touch each other. It has a world of its own: nothing of what is being trained takes part in it.
 * @param wanted () => whether somebody still waits for it. If not, it stops halfway and resolves to null.
 * @returns {layout, count, last, states, runs: [{done, out, rings, crossed}]}, where `crossed` is the step of each ring
 */
export async function fly(device, env, brains, seed, wanted = () => true) {
  const hidden = Math.max(...brains.map((b) => b.shape.hidden));
  const count = brains.length;
  const sim = await Sim.create(device, env, { population: count, ...everything(env, hidden) });
  const last = LIMIT + AFTER;
  const track = device.createBuffer({ size: sim.buffers.state.size * (last + 1), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  try {
    sim.setWeights(Float32Array.from(brains.flatMap((b) => [...widen(b, env, hidden)])));
    sim.reset({ seed, phase: PHASE.duel });
    const start = device.createCommandEncoder();
    start.copyBufferToBuffer(sim.buffers.state, 0, track, 0, sim.buffers.state.size);
    device.queue.submit([start.finish()]);
    while (sim.step < last) {
      sim.run(Math.min(CHUNK, last - sim.step), track, sim.step + 1);
      if (!wanted()) return null;
      await device.queue.onSubmittedWorkDone();
    }
    const states = await sim.read(track);
    return { layout: sim.layout, count, last, states, runs: brains.map((_, i) => follow(states, sim.layout, count, i)) };
  } finally {
    sim.destroy();
    track.destroy();
  }
}

/** Makes room in a recording for a longer race. Whoever was in it leaves when what was recorded ends. */
export function stretch(flight, last) {
  const states = new ArrayBuffer((flight.states.byteLength / (flight.last + 1)) * (last + 1));
  new Uint8Array(states).set(new Uint8Array(flight.states));
  return { ...flight, states, last, runs: flight.runs.map((run) => ({ ...run, gone: run.gone ?? flight.last + 1 })) };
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
const LOOK = 25; // steps of the tryout per frame: what they take on the graphics card has to fit in it, next to the training

/**
 * Notes in `laps` the step at which each one completes its lap, if it has not crashed before. A crash shows as another circuit.
 * @param states every one of the steps after `from`, one after another; @param courses the circuit that each one set off on
 */
export function lapsOf(states, { stride, at }, courses, from, laps) {
  const whole = new Uint32Array(states);
  const words = stride / 4;
  const n = laps.length;
  for (let k = 0; k * n * words < whole.length; k++)
    for (let i = 0; i < n; i++) {
      const place = (k * n + i) * words;
      if (whole[place + at.course / 4] !== courses[i]) courses[i] = null; // out for good, wherever it sets off again
      else if (!laps[i] && whole[place + at.ring / 4] >= LAP) laps[i] = from + k + 1;
    }
}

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
    const track = device.createBuffer({ size: sim.buffers.state.size * LOOK, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    const start = new Uint32Array(await sim.read(sim.buffers.state));
    const { stride, at } = sim.layout;
    const courses = Array.from({ length: sim.n }, (_, i) => start[(i * stride + at.course) / 4]);
    return Object.assign(new Tryout(), { sim, track, courses, brains, about, laps: new Uint32Array(sim.n) });
  }

  /** Flies a little more. Resolves to null until it ends, and then to the best: {weights, share, laps, steps, ...about}. */
  async advance() {
    const { sim, track } = this;
    const from = sim.step;
    sim.run(LOOK, track);
    lapsOf(await sim.read(track), sim.layout, this.courses, from, this.laps);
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
    this.track.destroy();
  }
}
const SEED = 0x50000000; // of the circuits of the tryout: always the same ones, so that two results can be compared

/**
 * Whether a result of the tryout is better than another one. Whoever can race goes before whoever cannot; then, what it
 * takes per circuit, with a lap not completed counting as twice the limit.
 */
export function better(a, b) {
  const [can, could] = [a, b].map(({ share }) => share >= ENOUGH);
  if (can !== could) return can;
  const cost = ({ share, steps }) => share * steps + (1 - share) * 2 * LIMIT;
  return cost(a) < cost(b);
}
