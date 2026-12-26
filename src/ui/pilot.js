// A person flying a drone. It is the drone of the challenge, in a world of its own on the graphics card: the same physics
// and the same four orders as any brain. The person says where to go, and an autopilot turns that into the orders that a
// brain would give, because nobody can keep a quadcopter level by hand at the first attempt. No interface here: see race.js.
import { PHASE, Sim } from '../engine/sim.js';
import { offsets } from '../engine/net.js';
import { LAP } from './duel.js';

export const TIME = 3000; // steps that a person has to complete the lap: twice as many as a drone
export const ROUND = { turn: 0.4, climb: 0, push: -1 }; // what it does by itself once the lap is over: a slow turn
export const WAIT = 25; // steps that a crash costs, besides going back to the last ring
export const DT = 0.02; // seconds of a step
export const G = 9.81;
export const DRAG = 0.35;
const RATES = [5, 3, 5]; // rad/s of a full order to pitch, yaw and roll
export const CRUISE = 4.2; // m/s with no order to go faster or slower
const SLOW = 1.2;
export const FAST = 8;
const TURN = 2.3; // rad/s
const CLIMB = 4; // m/s
const TILT = 1.12; // sideways for each unit upwards, at most: some 48 degrees
const FLOOR = 0.7; // metres: from here down, it is not allowed to sink

// ── The circuit ─────────────────────────────────────────────────────────────

export function hash(a) {
  let x = a >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}
const hash2 = (a, b) => hash(a ^ hash(b + 0x9e3779b9));
const unit = (h) => (h >>> 8) / 16777216;

/** The circuit that a duel flies with a seed, as start_seed in engine/codegen.js gives it. */
export const courseOf = (seed) => ((hash2(seed, hash2(0, 0)) >>> 2) | (PHASE.duel << 30)) >>> 0;

/** Where a drone goes back to after a crash: just past the last ring that it crossed. */
export const backAt = ({ at, axis }) => at.map((v, k) => v + axis[k] * 0.4);

/** The rings of a circuit, as in envs/drone.js: {at: centre, axis: direction in which it is crossed}. */
export function circuit(course) {
  const places = Array.from({ length: LAP }, (_, k) => {
    const r = hash2(course, k);
    const f = [1, 2, 3].map((n) => unit(hash(r + n)) - 0.5);
    const angle = (((k + 0.4 * f[0]) * 2 * Math.PI) / LAP) * (hash(course) & 1 ? 1 : -1);
    const far = 9.5 + 3.5 * f[1];
    return [far * Math.cos(angle), 3.6 + 3.6 * f[2], far * Math.sin(angle)];
  });
  return places.map((at, k) => {
    const [next, last] = [places[(k + 1) % LAP], places[(k + LAP - 1) % LAP]];
    const [x, z] = [next[0] - last[0], next[2] - last[2]];
    return { at, axis: [x / Math.hypot(x, z), 0, z / Math.hypot(x, z)] };
  });
}

// ── The autopilot ───────────────────────────────────────────────────────────

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unitOf = (a) => a.map((v) => v / Math.hypot(...a));
const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
/** A vector turned by a quaternion [x, y, z, w]. */
export function turned([x, y, z, w], v) {
  const t = cross([x, y, z], v).map((c) => 2 * c);
  const u = cross([x, y, z], t);
  return v.map((c, k) => c + w * t[k] + u[k]);
}
const ahead = (heading) => [Math.sin(heading), 0, Math.cos(heading)];
/** Where a drone faces, as an angle around the vertical. */
export const headingOf = (att) => {
  const [x, , z] = turned(att, [0, 0, 1]);
  return Math.atan2(x, z);
};

/**
 * The four orders, from -1 to 1, that take a drone where the person says.
 * @param state {pos, vel, att}; @param heading where it should face; @param wish {turn, climb, push}, from -1 to 1: right, up and faster
 */
export function autopilot({ pos, vel, att }, heading, { turn, climb, push }) {
  const speed = CRUISE + (push > 0 ? FAST - CRUISE : CRUISE - SLOW) * push;
  const go = ahead(heading).map((v) => v * speed);
  go[1] = Math.max(climb * CLIMB, (FLOOR - pos[1]) * 3);
  // The push that it needs, against the air and its own weight.
  const push3 = go.map((v, k) => 2.6 * (v - vel[k]) + DRAG * vel[k]);
  const lift = clamp(push3[1], -5, 9) + G;
  const most = Math.min(1, (TILT * lift) / (Math.hypot(push3[0], push3[2]) || 1));
  const force = [push3[0] * most, lift, push3[2] * most];
  // It can only push upwards from its own back, so it has to lean to where the push goes.
  const up = unitOf(force);
  const level = ahead(heading);
  const front = unitOf(level.map((v, k) => v - up[k] * dot(level, up)));
  const back = [-att[0], -att[1], -att[2], att[3]];
  const [mine, facing] = [turned(att, [0, 1, 0]), turned(att, [0, 0, 1])];
  const lean = turned(back, cross(mine, up));
  const spin = [9 * lean[0], 5 * dot(cross(facing, front), mine) - turn * TURN, 9 * lean[2]];
  const thrust = Math.hypot(...force) / (2 * G);
  return [clamp(2 * thrust - 1, -1, 1), ...spin.map((v, k) => clamp(v / RATES[k], -1, 1))];
}

/** The heading after a step of turning. */
export const steer = (heading, turn) => heading - turn * TURN * DT;

// ── The flight ──────────────────────────────────────────────────────────────

/** Answers the same whatever it senses: that way a person takes the place of a brain, and the world does not notice. */
const MIND = { hidden: 1, sensors: ['ring'], actions: ['thrust', 'pitch', 'yaw', 'roll'] };

export class Pilot {
  /** @param flight what duel.js recorded, with the person in the place `i`, which this rewrites; @param seed of the circuit */
  static async create(device, env, flight, i, seed) {
    const sim = await Sim.create(device, env, { population: 1, ...MIND });
    sim.reset({ seed, phase: PHASE.duel });
    const start = await sim.read(sim.buffers.state);
    return Object.assign(new Pilot(), { sim, start, flight, i }).#begin();
  }

  #begin() {
    const { at } = this.flight.layout;
    this.at = at;
    this.course = new Uint32Array(this.start)[at.course / 4];
    this.rings = circuit(this.course);
    this.run = this.flight.runs[this.i] = { done: 0, out: 0, rings: 0, crossed: [], crashes: 0 };
    this.step = 0;
    this.waits = 0;
    this.#keep(this.start);
    this.heading = headingOf(this.state.att);
    return this;
  }

  /** Where it is now, and it stays in the recording. */
  #keep(raw) {
    const { at, step, i, flight } = this;
    new Uint8Array(flight.states).set(new Uint8Array(raw), (step * flight.count + i) * flight.layout.stride);
    this.raw = raw;
    const get = (name, size) => [...new Float32Array(raw, at[name], size)];
    this.state = { pos: get('pos', 3), vel: get('vel', 3), att: get('att', 4) };
  }

  /** Whether the lap is over: completed, or out of time. */
  get over() {
    return this.run.done > 0 || this.step >= TIME;
  }

  /** Flies until the step `until`, doing as the person says. */
  async advance(until, wish) {
    this.busy = true;
    try {
      await this.#fly(until, wish);
    } finally {
      this.busy = false;
      if (this.ended) this.sim.destroy();
    }
  }

  async #fly(until, wish) {
    const { sim, run } = this;
    for (const last = Math.min(until, this.flight.last); this.step < last && !this.ended; ) {
      if (this.waits) {
        this.waits--;
        this.step++;
        this.#keep(this.raw);
        continue;
      }
      this.heading = steer(this.heading, wish.turn);
      const weights = new Float32Array(sim.W);
      weights.set(autopilot(this.state, this.heading, wish).map((v) => Math.atanh(clamp(v, -0.9999, 0.9999))), offsets(sim.shape).outBias);
      sim.setWeights(weights);
      sim.run(1);
      const raw = await sim.read(sim.buffers.state);
      if (this.ended) return;
      this.step++;
      const whole = new Uint32Array(raw);
      if (whole[this.at.course / 4] !== this.course) this.#again();
      else {
        this.#keep(raw);
        if (this.step > TIME && !run.done) continue; // too late: it goes on for the picture, but no ring counts
        for (const rings = Math.min(whole[this.at.ring / 4], LAP); run.rings < rings; run.rings++) run.crossed.push(this.step);
        if (run.rings === LAP) run.done ||= this.step;
      }
    }
  }

  /** After a crash, or after missing a ring, it goes back to the last one that it crossed. */
  #again() {
    const { run, rings, at } = this;
    if (this.over) return (this.waits = Infinity), this.#keep(this.raw); // the lap is over: it stays where it was
    const raw = this.start.slice(0);
    run.crashes++;
    this.fell = this.step;
    if (run.rings) {
      const [{ at: from, axis }, { at: to }] = [rings[run.rings - 1], rings[run.rings]];
      const place = backAt({ at: from, axis });
      const half = Math.atan2(to[0] - place[0], to[2] - place[2]) / 2;
      const floats = new Float32Array(raw);
      floats.set(place, at.pos / 4);
      floats.set([0, Math.sin(half), 0, Math.cos(half)], at.att / 4);
      new Uint32Array(raw)[at.ring / 4] = run.rings;
    }
    this.sim.device.queue.writeBuffer(this.sim.buffers.state, 0, raw);
    this.waits = WAIT;
    this.#keep(raw);
    this.heading = headingOf(this.state.att);
  }

  /** If it is in the middle of a step, once it ends. */
  destroy() {
    this.ended = true;
    if (!this.busy) this.sim.destroy();
  }
}
