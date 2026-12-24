// Light for the 3D scenes. What glows is added up in a picture of its own, with no upper limit, that also
// spreads around the brightest spots; both are then laid over the picture of the scene. Another small one, seen
// from above, holds the light that falls on the floor.
export const LIGHT = 'rgba16float';
const MAP = 128; // side of the picture of the floor
const LEVELS = 5; // each one half the size of the one before
const LIMIT = 2.5e6; // pixels: from here on, light is drawn at half the size

// How much of the picture light takes over, from 0 to 1. Each colour on its own would end up white wherever there is
// a lot of light; scaling the three together keeps the colour, and a little of the first lets the brightest spots whiten.
const softWGSL = `
fn soft(light:vec3f)->vec3f{
  let most=max(max(light.r,light.g),max(light.b,1e-4)); return mix(light*((1.0-exp(-most))/most),1.0-exp(-light),0.3);
}`;

/** For the layers of the picture; those that glow cannot use it. */
export const floorWGSL = `${softWGSL}
@group(1) @binding(0) var smooth_one:sampler;
@group(1) @binding(1) var floor_map:texture_2d<f32>;`;

const spreadWGSL = `
@group(0) @binding(0) var smooth_one:sampler;
@group(0) @binding(1) var source:texture_2d<f32>;
struct V { @builtin(position) at:vec4f, @location(0) uv:vec2f };
@vertex fn all(@builtin(vertex_index) v:u32)->V{
  let uv=vec2f(f32((v<<1u)&2u),f32(v&2u)); return V(vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,0.0,1.0),uv);
}
fn tap(uv:vec2f)->vec3f{return textureSampleLevel(source,smooth_one,uv,0.0).rgb;}
@fragment fn shrink(f:V)->@location(0) vec4f{
  let d=1.0/vec2f(textureDimensions(source));
  return vec4f((tap(f.uv+d)+tap(f.uv-d)+tap(f.uv+vec2f(d.x,-d.y))+tap(f.uv+vec2f(-d.x,d.y)))/4.0,1.0);
}
@fragment fn widen(f:V)->@location(0) vec4f{
  let d=1.0/vec2f(textureDimensions(source)); let x=vec2f(d.x,0.0); let y=vec2f(0.0,d.y);
  return vec4f((tap(f.uv)*4.0+(tap(f.uv+x)+tap(f.uv-x)+tap(f.uv+y)+tap(f.uv-y))*2.0+tap(f.uv+d)+tap(f.uv-d)+tap(f.uv+x-y)+tap(f.uv-x+y))/16.0,1.0);
}`;

// Done here and not by blending: on a picture with several samples per pixel, the same one twice could differ.
const layWGSL = `${softWGSL}
@group(0) @binding(2) var sharp_light:texture_2d<f32>;
@group(0) @binding(3) var spread_light:texture_2d<f32>;
// Never reaches white at once: the more light, the closer. What was painted with alpha 0 stays in front of it.
@fragment fn lay(f:V)->@location(0) vec4f{
  let light=textureSampleLevel(sharp_light,smooth_one,f.uv,0.0).rgb+textureSampleLevel(spread_light,smooth_one,f.uv,0.0).rgb*0.16;
  let picture=textureLoad(source,vec2i(f.at.xy),0);
  return vec4f(mix(picture.rgb,vec3f(1.0),soft(light)*picture.a),1.0);
}`;

const add = { srcFactor: 'one', dstFactor: 'one' };
export const adding = { color: add, alpha: add };

export class Glow {
  constructor(device, format) {
    Object.assign(this, { device, format });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.floor = this.#texture(MAP, MAP);
    const visibility = GPUShaderStage.FRAGMENT;
    const inputs = (count) =>
      device.createBindGroupLayout({ entries: [{ binding: 0, visibility, sampler: {} }, ...Array.from({ length: count }, (_, k) => ({ binding: k + 1, visibility, texture: {} }))] });
    this.layout = inputs(1);
    this.three = inputs(3);
    this.group = this.#group(this.layout, [this.floor]); // for the layers of the picture
    const pipeline = (inputs, code, entryPoint, target) => {
      const module = device.createShaderModule({ code });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [inputs] });
      return device.createRenderPipeline({ layout, vertex: { module, entryPoint: 'all' }, fragment: { module, entryPoint, targets: [target] } });
    };
    this.shrink = pipeline(this.layout, spreadWGSL, 'shrink', { format: LIGHT });
    this.widen = pipeline(this.layout, spreadWGSL, 'widen', { format: LIGHT, blend: adding });
    this.over = pipeline(this.three, spreadWGSL + layWGSL, 'lay', { format });
  }

  #texture(width, height, format = LIGHT) {
    return this.device.createTexture({ size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  }

  #group(layout, textures) {
    const entries = textures.map((t, k) => ({ binding: k + 1, resource: t.createView() }));
    return this.device.createBindGroup({ layout, entries: [{ binding: 0, resource: this.sampler }, ...entries] });
  }

  /** What a canvas of this size needs. */
  target(width, height) {
    const half = width * height > LIMIT ? 2 : 1;
    const side = (length, k) => Math.max(1, Math.round(length / half / 2 ** k));
    const levels = Array.from({ length: LEVELS + 1 }, (_, k) => this.#texture(side(width, k), side(height, k)));
    const picture = this.#texture(width, height, this.format);
    return { picture, levels, groups: levels.map((t) => this.#group(this.layout, [t])), all: this.#group(this.three, [picture, levels[0], levels[1]]) };
  }

  release({ picture, levels }) {
    for (const texture of [picture, ...levels]) texture.destroy();
  }

  /** Spreads the light of a target around it. */
  spread(encoder, { levels, groups }) {
    for (let k = 1; k <= LEVELS; k++) this.#pass(encoder, this.shrink, groups[k - 1], levels[k], 'clear');
    for (let k = LEVELS; k > 1; k--) this.#pass(encoder, this.widen, groups[k], levels[k - 1], 'load');
  }

  /** The picture of a target with its light over it, to the screen. */
  lay(encoder, { all }, screen) {
    this.#pass(encoder, this.over, all, screen, 'clear');
  }

  #pass(encoder, pipeline, group, to, loadOp) {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: to.createView(), loadOp, storeOp: 'store' }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }

  destroy() {
    this.floor.destroy();
  }
}
