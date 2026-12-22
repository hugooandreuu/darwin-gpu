// Draws a population straight from the simulation's own GPU buffers: nothing travels to the CPU.
import { commonWGSL } from '../engine/codegen.js';
import creatures from './creatures.js';
import lander from './lander.js';

export const scenes = { creatures, lander };

const viewWGSL = `
struct View { size:vec2f, centre:vec2f, scale:f32, picked:u32, follow:u32, step:u32 };
@group(0) @binding(0) var<uniform> view:View;
@group(0) @binding(1) var<storage,read> state:array<S>;
// Pixels, measured from the centre of the picture with y down, to clip space.
fn clip(px:vec2f)->vec4f{return vec4f(px.x*2.0/view.size.x,-px.y*2.0/view.size.y,0.0,1.0);}
fn corner(v:u32)->vec2f{return vec2f(f32(v&1u),f32(v>>1u))*2.0-1.0;}
@vertex fn everywhere(@builtin(vertex_index) v:u32)->@builtin(position) vec4f{return vec4f(corner(v),0.0,1.0);}`;

const blend = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
};

export class Renderer {
  constructor(device, sim) {
    const { env } = sim;
    Object.assign(this, { device, sim, scene: scenes[env.id] });
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.view = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    const buffers = [this.view, sim.buffers.state, ...env.buffers.map((b) => sim.envBuffers[b.name])];
    const layout = device.createBindGroupLayout({
      entries: buffers.map((_, binding) => ({
        binding,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: binding ? 'read-only-storage' : 'uniform' },
      })),
    });
    this.group = device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) });

    const module = device.createShaderModule({
      code: [
        commonWGSL(env),
        viewWGSL,
        ...env.buffers.map((b, i) => `@group(0) @binding(${i + 2}) var<storage,read> ${b.name}:${b.read};`),
        this.scene.wgsl,
      ].join('\n'),
    });
    this.layers = this.scene.layers.map(({ vertex, fragment, everybody }) => ({
      instances: everybody ? sim.n : 1,
      pipeline: device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: vertex },
        fragment: { module, entryPoint: fragment, targets: [{ format: this.format, blend }] },
        primitive: { topology: 'triangle-strip' },
      }),
    }));
  }

  /** @param camera {x, y, scale, picked, follow}, with `scale` in pixels of this canvas per world unit */
  draw(context, { x, y, scale, picked, follow }) {
    const { width, height } = context.canvas;
    const data = new ArrayBuffer(32);
    new Float32Array(data).set([width, height, x, y, scale]);
    new Uint32Array(data).set([picked, +follow, this.sim.step], 5);
    this.device.queue.writeBuffer(this.view, 0, data);

    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setBindGroup(0, this.group);
    for (const { pipeline, instances } of this.layers) {
      pass.setPipeline(pipeline);
      pass.draw(4, instances);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  destroy() {
    this.view.destroy();
  }
}
