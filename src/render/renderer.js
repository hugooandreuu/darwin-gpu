// Draws a population straight from the simulation's own GPU buffers: nothing travels to the CPU.
import { commonWGSL } from '../engine/codegen.js';
import creatures from './creatures.js';
import drone from './drone.js';
import { Glow, LIGHT, adding, floorWGSL } from './glow.js';
import lander from './lander.js';
import { EYE, orbit } from './space.js';

export const scenes = { creatures, lander, drone };
const SAMPLES = 4; // per pixel, in 3D scenes

const viewWGSL = `
struct View { size:vec2f, centre:vec2f, scale:f32, picked:u32, follow:f32, step:u32,
  yaw:f32, pitch:f32, dist:f32, focal:f32, turn:f32, dt:f32, gap:u32, marked:u32, middle:vec3f }; // from the second line on, only in 3D scenes
@group(0) @binding(0) var<uniform> view:View;
@group(0) @binding(1) var<storage,read> state:array<S>;
// Pixels, measured from the centre of the picture with y down, to clip space.
fn clip(px:vec2f)->vec4f{return vec4f(px.x*2.0/view.size.x,-px.y*2.0/view.size.y,0.0,1.0);}
fn corner(v:u32)->vec2f{return vec2f(f32(v&1u),f32(v>>1u))*2.0-1.0;}
@vertex fn everywhere(@builtin(vertex_index) v:u32)->@builtin(position) vec4f{return vec4f(corner(v),0.0,1.0);}`;

const over = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
};

export class Renderer {
  constructor(device, sim) {
    const { env } = sim;
    Object.assign(this, { device, sim, scene: scenes[env.id] });
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.view = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    // What a scene remembers from one picture to the next, like the trail that somebody leaves. The simulation knows nothing about it.
    const { memory, space, light } = this.scene;
    this.memory = (memory?.buffers ?? []).map(({ name, type, size }) => ({ name, type, buffer: device.createBuffer({ size: size(sim.n), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }) }));
    const buffers = [this.view, sim.buffers.state, ...env.buffers.map((b) => sim.envBuffers[b.name]), ...this.memory.map((m) => m.buffer)];
    const own = buffers.length - this.memory.length; // the first binding of the memory
    const bind = (visibility, access) => {
      const layout = device.createBindGroupLayout({
        entries: buffers.map((_, binding) => ({
          binding,
          visibility,
          buffer: { type: !binding ? 'uniform' : binding < own ? 'read-only-storage' : access },
        })),
      });
      return { layout, group: device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) }) };
    };
    const shader = (access, ...code) =>
      device.createShaderModule({
        code: [
          commonWGSL(env),
          viewWGSL,
          ...env.buffers.map((b, i) => `@group(0) @binding(${i + 2}) var<storage,read> ${b.name}:${b.read};`),
          memory?.types ?? '',
          ...this.memory.map((m, i) => `@group(0) @binding(${own + i}) var<storage,${access}> ${m.name}:${m.type};`),
          ...code,
        ].join('\n'),
      });

    if (memory) {
      const { layout, group } = bind(GPUShaderStage.COMPUTE, 'storage');
      const module = shader('read_write', memory.wgsl);
      const pipeline = (entryPoint) => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint } });
      this.compute = { group, remember: pipeline('remember'), aim: pipeline('aim') };
    }

    const { layout, group } = bind(GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, 'read-only-storage');
    this.group = group;
    if (light) this.glow = new Glow(device, this.format);
    const module = shader('read', light ? floorWGSL : '', this.scene.wgsl);
    // Each layer goes to the picture, or to one of the two that hold light: `light` and `floor`.
    const layers = this.scene.layers.map(({ into = 'picture', vertex, fragment, everybody, instances = 1, vertices, strip = 4, solid = false }) => ({
      into,
      vertices: vertices ?? strip,
      instances: everybody ? sim.n * everybody : instances,
      pipeline: device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: into === 'picture' && light ? [layout, this.glow.layout] : [layout] }),
        vertex: { module, entryPoint: vertex },
        fragment: { module, entryPoint: fragment, targets: [into === 'picture' ? { format: this.format, blend: solid ? undefined : over } : { format: LIGHT, blend: adding }] },
        primitive: { topology: vertices ? 'triangle-list' : 'triangle-strip' },
        ...(space && into === 'picture' && {
          multisample: { count: SAMPLES },
          depthStencil: { format: 'depth32float', depthWriteEnabled: solid, depthCompare: solid ? 'greater' : 'always' },
        }),
      }),
    }));
    this.layers = Object.fromEntries(['floor', 'light', 'picture'].map((into) => [into, layers.filter((layer) => layer.into === into)]));
    this.targets = new Map(); // canvas context → the textures that a 3D scene needs to draw on it
  }

  /** Where to draw on this canvas. 3D scenes have depth and smooth edges. */
  #attachments(context) {
    const screen = context.getCurrentTexture();
    const ends = { loadOp: 'clear', storeOp: 'store' };
    if (!this.scene.space) return { colorAttachments: [{ view: screen.createView(), ...ends }] };
    let target = this.targets.get(context);
    if (target?.colour.width !== screen.width || target.colour.height !== screen.height) {
      this.#release(target);
      const texture = (format) => this.device.createTexture({ size: [screen.width, screen.height], format, sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      target = { colour: texture(this.format), depth: texture('depth32float'), light: this.glow?.target(screen.width, screen.height) };
      this.targets.set(context, target);
    }
    return {
      colorAttachments: [{ view: target.colour.createView(), resolveTarget: (target.light?.picture ?? screen).createView(), ...ends, storeOp: 'discard' }],
      depthStencilAttachment: { view: target.depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    };
  }

  #release(target) {
    target?.colour.destroy();
    target?.depth.destroy();
    if (target?.light) this.glow.release(target.light);
  }

  /** Where a 3D scene keeps its camera. */
  get eye() {
    return this.memory.find((m) => m.name === EYE.name)?.buffer;
  }

  /** Steps since the last picture, or 0 if what is remembered has nothing to do with this world. Null if it is the same moment. */
  #gap() {
    const { step, seed } = this.sim;
    const { seen } = this;
    this.seen = { step, seed };
    if (!seen || step < seen.step || (step === seen.step && seed !== seen.seed)) return 0;
    return step - seen.step || null;
  }

  #paint(encoder, attachments, layers, extra) {
    const pass = encoder.beginRenderPass(attachments);
    pass.setBindGroup(0, this.group);
    if (extra) pass.setBindGroup(1, extra);
    for (const { pipeline, vertices, instances } of layers) {
      pass.setPipeline(pipeline);
      pass.draw(vertices, instances);
    }
    pass.end();
  }

  /**
   * @param camera {x, y, scale, picked, follow}, with `scale` in pixels of this canvas per world unit.
   * In 3D scenes, the one described in space.js, with `scale` in pixels of this canvas per CSS pixel, `turn` for how far
   * from right behind who it follows, `target` for what it looks at if that is not the middle of the scene, `marked` to draw a
   * circle around the chosen one, `rival` if the others race against it, and `glide` false to never glide.
   */
  draw(context, camera) {
    const { width, height } = context.canvas;
    const { x = 0, y = 0, scale = 1, picked, follow } = camera;
    const data = new ArrayBuffer(80);
    const floats = new Float32Array(data);
    floats.set([width, height, x, y, scale]);
    const whole = new Uint32Array(data);
    whole[5] = picked;
    floats[6] = +follow;
    whole[7] = this.sim.step;
    const gap = this.compute ? this.#gap() : null;
    if (this.scene.space) {
      const { dist, focal, centre } = orbit(camera, width, height);
      const now = performance.now();
      const passed = camera.glide === false ? 100 : Math.min((now - (this.aimed ?? now)) / 1000, 0.1);
      this.aimed = now;
      floats.set(centre, 2);
      floats.set([camera.yaw, camera.pitch, dist, focal, camera.turn, passed], 8);
      whole.set([gap ?? 0, camera.rival ? 2 : +camera.marked], 14);
      floats.set(camera.target ?? this.scene.target, 16);
    }
    this.device.queue.writeBuffer(this.view, 0, data);

    const encoder = this.device.createCommandEncoder();
    if (this.compute) {
      const pass = encoder.beginComputePass();
      pass.setBindGroup(0, this.compute.group);
      if (gap !== null) {
        pass.setPipeline(this.compute.remember);
        pass.dispatchWorkgroups(Math.ceil(this.sim.n / 64));
      }
      pass.setPipeline(this.compute.aim);
      pass.dispatchWorkgroups(1);
      pass.end();
    }
    const picture = this.#attachments(context);
    const light = this.targets.get(context)?.light;
    if (light) {
      const onto = (texture) => ({ colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store' }] });
      this.#paint(encoder, onto(this.glow.floor), this.layers.floor);
      this.#paint(encoder, onto(light.levels[0]), this.layers.light);
      this.glow.spread(encoder, light);
    }
    this.#paint(encoder, picture, this.layers.picture, this.glow?.group);
    if (light) this.glow.lay(encoder, light, context.getCurrentTexture());
    this.device.queue.submit([encoder.finish()]);
  }

  destroy() {
    this.view.destroy();
    for (const { buffer } of this.memory) buffer.destroy();
    this.glow?.destroy();
    for (const target of this.targets.values()) this.#release(target);
  }
}
