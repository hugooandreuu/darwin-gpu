// Every rocket has a pad of its own somewhere else. Drawing each one relative to its pad
// puts all the pads in the same place, so a skilled population visibly converges.
export default {
  layers: [
    { vertex: 'everywhere', fragment: 'sky' },
    { vertex: 'crowd', fragment: 'rocket', everybody: true },
    { vertex: 'chosen', fragment: 'rocket' },
  ],
  /** The whole flight always fits: this scene has no camera to move. */
  fit: (width, height) => ({ x: 0, y: 1.48, scale: Math.min(width / 3, height / 3.4) }),

  async positions(lab) {
    const { stride, at } = lab.sim.layout;
    const raw = new Float32Array(await lab.sim.read(lab.sim.buffers.state));
    const out = new Float32Array(lab.sim.n * 2);
    for (let i = 0; i < lab.sim.n; i++) {
      const field = (name, k = 0) => raw[(i * stride + at[name]) / 4 + k];
      out.set([field('pos') - field('pad'), field('pos', 1)], i * 2);
    }
    return out;
  },

  wgsl: `
@fragment fn sky(@builtin(position) at:vec4f)->@location(0) vec4f{
  let q=(at.xy-view.size/2.0)/view.scale; let p=vec2f(q.x,view.centre.y-q.y); let px=1.0/view.scale;
  let pad=abs(p.x)<0.12;
  if(p.y<0.0){
    if(pad&&p.y>-0.045){return vec4f(1.0,0.92,0.78,1.0);}
    if(p.y>-2.0*px){return vec4f(0.55,0.48,0.41,1.0);}
    return vec4f(0.20,0.17,0.145,1.0);
  }
  var c=mix(vec3f(0.085,0.095,0.095),vec3f(0.040,0.050,0.052),min(p.y/3.0,1.0));
  c+=0.035*f32(abs(fract(p.y*2.0+0.5)-0.5)<px); // one line every half unit of height
  c+=vec3f(1.0,0.6,0.25)*0.09*exp(-pow(p.x/0.12,2.0))*exp(-p.y*1.1);
  return vec4f(c,1.0);
}

struct Rocket { @builtin(position) at:vec4f, @location(0) uv:vec2f, @location(1) thrust:f32, @location(2) skin:vec4f };
fn build(i:u32,v:u32,size:f32,skin:vec4f)->Rocket{
  let s=state[i]; let uv=corner(v)*vec2f(1.0,2.2);
  let up=vec2f(-sin(s.tilt),-cos(s.tilt)); let right=vec2f(cos(s.tilt),-sin(s.tilt));
  let base=vec2f(s.pos.x-s.pad,view.centre.y-s.pos.y)*view.scale;
  return Rocket(clip(base+(right*uv.x+up*uv.y)*size),uv,s.thrust,skin);
}
@vertex fn crowd(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Rocket{
  return build(i,v,max(0.026*view.scale,4.0),vec4f(mix(vec3f(0.86,0.36,0.10),vec3f(0.93,0.62,0.34),state[i].hue),0.5));
}
@vertex fn chosen(@builtin(vertex_index) v:u32)->Rocket{
  return build(view.picked,v,max(0.062*view.scale,12.0),vec4f(1.0,0.96,0.88,1.0));
}
@fragment fn rocket(r:Rocket)->@location(0) vec4f{
  let x=abs(r.uv.x); let y=r.uv.y; let soft=fwidth(r.uv.x)*1.2;
  if(y<0.0){
    let reach=0.3+1.9*r.thrust; let width=0.34*(1.0+y/reach);
    let flame=(1.0-smoothstep(width-soft,width,x))*step(0.03,r.thrust);
    return vec4f(mix(vec3f(1.0,0.95,0.65),vec3f(1.0,0.42,0.05),min(-y/reach*1.4,1.0)),flame*min(1.0,r.skin.a*1.5));
  }
  let hull=select(0.42*sqrt(max(0.0,(2.1-y)/0.9)),0.42,y<1.2); let fins=0.42+max(0.0,0.6-y)*0.75;
  return vec4f(r.skin.rgb,(1.0-smoothstep(-soft,0.0,x-max(hull,fins*step(y,0.6))))*r.skin.a);
}`,
};
