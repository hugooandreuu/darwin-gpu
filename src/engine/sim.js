// A population living in one environment on the GPU. No learning here: see lab.js.
import { weightCount } from './net.js';
import { shapeFor, simWGSL, stateLayout, sensorLayout, mutateWGSL } from './codegen.js';

const SLOT = 256; // uniform offset alignment
const MAX_BATCH = 128; // steps per submit: keeps slow GPUs responsive

/** What a run is for. Each one has its own starts: every agent gets a different one to choose and in the exam, and all of them the same one in the others. */
export const PHASE = { train: 0, choose: 1, exam: 2, duel: 3 };

export class Sim {
  /** @param choice {population, hidden, sensors:[id], actions:[id]} */
  static async create(device, env, choice) {
    const sim = new Sim(device, env, choice);
    await sim.#compile();
    return sim;
  }

  constructor(device, env, choice) {
    this.device = device;
    this.env = env;
    this.choice = choice;
    this.n = choice.population;
    this.shape = shapeFor(env, choice);
    this.W = weightCount(this.shape);
    this.layout = stateLayout(env.state);
    this.step = 0;
    this.seed = 1;
    this.phase = PHASE.train;
    this.mask = 0;

    const U = GPUBufferUsage; // not at the top of the file: browsers without WebGPU do not have it
    const STORAGE = U.STORAGE | U.COPY_DST | U.COPY_SRC;
    const buf = (size, usage = STORAGE) => device.createBuffer({ size: Math.ceil(size / 4) * 4, usage });
    this.infoSize = this.n + sensorLayout(env).size + env.actions.length;
    this.buffers = {
      params: buf(SLOT * MAX_BATCH, U.UNIFORM | U.COPY_DST),
      state: buf(this.n * this.layout.stride),
      totals: buf(this.n * env.rewards.length * 4),
      info: buf(this.infoSize * 4),
      parents: buf(this.n * 4),
      mutate: buf(16, U.UNIFORM | U.COPY_DST),
    };
    this.brains = [buf(this.n * this.W * 4), buf(this.n * this.W * 4)];
    this.envBuffers = Object.fromEntries(env.buffers.map((b) => [b.name, buf(b.bytes(this.n))]));
    this.live = 0; // which of the two brain buffers is in use
  }

  get weights() {
    return this.brains[this.live];
  }

  async #compile() {
    const { device, env, buffers: b } = this;
    const C = GPUShaderStage.COMPUTE;
    const entry = (binding, type, extra) => ({ binding, visibility: C, buffer: { type, ...extra } });
    const main = device.createBindGroupLayout({
      entries: [
        entry(0, 'uniform', { hasDynamicOffset: true, minBindingSize: 32 }),
        entry(1, 'storage'),
        entry(2, 'read-only-storage'),
        entry(3, 'storage'),
        entry(4, 'storage'),
      ],
    });
    const world = device.createBindGroupLayout({ entries: env.buffers.map((_, i) => entry(i, 'storage')) });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [main, world] });
    const module = device.createShaderModule({ code: simWGSL(env, this.choice) });
    const make = (entryPoint, l = layout, m = module) =>
      device.createComputePipelineAsync({ layout: l, compute: { module: m, entryPoint } });

    const passes = env.world ?? [];
    const [init, act, look, ...rest] = await Promise.all([make('init'), make('act'), make('look'), ...passes.map((w) => make(w.entry))]);
    this.pipes = { init, act, look };
    this.world = passes.map((w, i) => ({ pipe: rest[i], size: w.dispatch ?? [Math.ceil(this.n / 64)] }));

    const res = (buffer, size) => ({ buffer, ...(size && { size }) });
    this.groups = this.brains.map((w) =>
      device.createBindGroup({
        layout: main,
        entries: [res(b.params, 32), res(b.state), res(w), res(b.totals), res(b.info)].map((resource, binding) => ({ binding, resource })),
      }),
    );
    this.worldGroup = device.createBindGroup({
      layout: world,
      entries: env.buffers.map((x, binding) => ({ binding, resource: { buffer: this.envBuffers[x.name] } })),
    });

    const mutLayout = device.createBindGroupLayout({
      entries: [entry(0, 'uniform'), entry(1, 'read-only-storage'), entry(2, 'storage'), entry(3, 'read-only-storage')],
    });
    this.pipes.mutate = await make(
      'main',
      device.createPipelineLayout({ bindGroupLayouts: [mutLayout] }),
      device.createShaderModule({ code: mutateWGSL(this.shape, env.crossover) }),
    );
    this.mutGroups = [0, 1].map((i) =>
      device.createBindGroup({
        layout: mutLayout,
        entries: [b.mutate, this.brains[i], this.brains[1 - i], b.parents].map((buffer, binding) => ({ binding, resource: { buffer } })),
      }),
    );
  }

  #params(count, step = this.step, probe = 0) {
    const data = new Uint32Array((SLOT / 4) * count);
    for (let k = 0; k < count; k++)
      data.set([step + k, this.seed, this.mask, this.n, probe, this.phase], (k * SLOT) / 4);
    this.device.queue.writeBuffer(this.buffers.params, 0, data);
  }

  /** Puts every agent at its start, with no rewards, and empties the world unless told to keep it. */
  reset({ seed = this.seed, phase = PHASE.train, keepWorld = false } = {}) {
    Object.assign(this, { seed: seed >>> 0, phase });
    if (!keepWorld) this.step = 0;
    this.#params(1);
    const enc = this.device.createCommandEncoder();
    if (!keepWorld) for (const b of Object.values(this.envBuffers)) enc.clearBuffer(b);
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipes.init);
    pass.setBindGroup(0, this.groups[this.live], [0]);
    pass.setBindGroup(1, this.worldGroup);
    pass.dispatchWorkgroups(Math.ceil(this.n / 64));
    pass.end();
    this.device.queue.submit([enc.finish()]);
  }

  /**
   * Queues `count` simulation steps. Returns at once: the GPU works on its own.
   * @param track buffer that keeps the state after each one of them, from the place number `place` on
   */
  run(count, track = null, place = 0) {
    const { state } = this.buffers;
    while (count > 0) {
      const k = Math.min(count, MAX_BATCH);
      this.#params(k);
      const enc = this.device.createCommandEncoder();
      let pass = null;
      for (let s = 0; s < k; s++) {
        if (!pass) {
          pass = enc.beginComputePass();
          pass.setBindGroup(1, this.worldGroup);
        }
        pass.setBindGroup(0, this.groups[this.live], [s * SLOT]);
        for (const w of this.world) {
          pass.setPipeline(w.pipe);
          pass.dispatchWorkgroups(...w.size);
        }
        pass.setPipeline(this.pipes.act);
        pass.dispatchWorkgroups(Math.ceil(this.n / 64));
        if (!track) continue;
        pass.end();
        pass = null;
        enc.copyBufferToBuffer(state, 0, track, place++ * state.size, state.size);
      }
      pass?.end();
      this.device.queue.submit([enc.finish()]);
      this.step += k;
      count -= k;
    }
  }

  /** What agent `i` senses and answers where it is now, without moving anybody: [observation, actions]. */
  async look(i) {
    this.#params(1, Math.max(0, this.step - 1), i); // the world as the last step left it
    const enc = this.device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipes.look);
    pass.setBindGroup(0, this.groups[this.live], [0]);
    pass.setBindGroup(1, this.worldGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
    this.device.queue.submit([enc.finish()]);
    return new Float32Array(await this.read(this.buffers.info, this.n * 4));
  }

  /** Replaces the population with the children described by `parents` (see select.js). */
  breed(parents, { rate, sigma }, seed) {
    const { device, buffers: b } = this;
    device.queue.writeBuffer(b.parents, 0, parents);
    const m = new ArrayBuffer(16);
    new Uint32Array(m).set([seed >>> 0, 0, 0, this.n]);
    new Float32Array(m).set([rate, sigma], 1);
    device.queue.writeBuffer(b.mutate, 0, m);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(this.pipes.mutate);
    pass.setBindGroup(0, this.mutGroups[this.live]);
    pass.dispatchWorkgroups(Math.ceil(this.n / 64));
    pass.end();
    device.queue.submit([enc.finish()]);
    this.live = 1 - this.live;
  }

  /** Accepts one brain (copied to everybody), a few (repeated in turn) or one each. */
  setWeights(w) {
    let all = w;
    if (w.length !== this.n * this.W) {
      all = new Float32Array(this.n * this.W);
      for (let i = 0; i < all.length; i++) all[i] = w[i % w.length];
    }
    this.device.queue.writeBuffer(this.weights, 0, all);
  }

  async read(buffer, offset = 0, size = buffer.size - offset) {
    const copy = this.device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(buffer, offset, copy, 0, size);
    this.device.queue.submit([enc.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const out = copy.getMappedRange().slice(0);
    copy.destroy();
    return out;
  }

  readTotals = async () => new Float32Array(await this.read(this.buffers.totals));
  readBrain = async (i) => new Float32Array(await this.read(this.weights, i * this.W * 4, this.W * 4));

  destroy() {
    for (const b of [...Object.values(this.buffers), ...this.brains, ...Object.values(this.envBuffers)]) b.destroy();
  }
}
