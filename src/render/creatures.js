// A dish seen from above. Food is a round mint grain, poison a violet cross; creatures are warm.
export default {
  layers: [
    { vertex: 'everywhere', fragment: 'dish' },
    { vertex: 'creature', fragment: 'body', everybody: true },
    { vertex: 'marker', fragment: 'ring' },
  ],
  positions: (lab) => lab.positions(),

  wgsl: `
const FOOD=vec3f(0.36,0.74,0.56); const POISON=vec3f(0.67,0.40,0.98);
fn eye()->vec2f{return select(view.centre,state[view.picked].pos,view.follow==1.0);}
// The world has no edges, so everybody is drawn at the copy nearest to the eye.
fn place(p:vec2f)->vec2f{return ((fract((p-eye())/f32(G)+0.5)-0.5)*f32(G))*view.scale;}

fn smell(p:vec2f)->vec2f{
  let newest=G*G-((view.step+1u)&1u)*G*G; let q=p-0.5; let f=fract(q);
  let near=mix(scent[newest+cell(q)],scent[newest+cell(q+vec2f(1,0))],f.x);
  let far=mix(scent[newest+cell(q+vec2f(0,1))],scent[newest+cell(q+vec2f(1,1))],f.x);
  return tanh(mix(near,far,f.y)*0.45);
}
@fragment fn dish(@builtin(position) at:vec4f)->@location(0) vec4f{
  let p=eye()+(at.xy-view.size/2.0)/view.scale;
  let what=grid[cell(p)]; let s=smell(p); let soft=1.0/view.scale;
  var c=vec3f(0.050,0.062,0.060)+s.x*FOOD*0.15+s.y*POISON*0.17;
  let d=fract(p)-0.5;
  let grain=1.0-smoothstep(0.0,soft,length(d)-max(0.30,0.75*soft));
  let cross=1.0-smoothstep(0.0,soft,max(min(abs(d.x-d.y),abs(d.x+d.y))-0.18,max(abs(d.x),abs(d.y))-0.40));
  if(what==1u){c=mix(c,FOOD,grain);}
  if(what==2u){c=mix(c,POISON,max(cross,step(0.45,soft)));}
  if(what==3u){c=select(vec3f(0.47,0.42,0.37),vec3f(0.70,0.63,0.55),grid[cell(p-vec2f(0,1))]!=3u);}
  return vec4f(c,1.0);
}

struct Creature { @builtin(position) at:vec4f, @location(0) uv:vec2f, @location(1) colour:vec3f, @location(2) soft:f32 };
@vertex fn creature(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Creature{
  let s=state[i]; let uv=corner(v);
  let half=vec2f(2.6,1.35)*max(view.scale,2.0); // stays visible from far away
  let ahead=vec2f(cos(s.dir),sin(s.dir));
  var o:Creature;
  o.at=clip(place(s.pos)+ahead*uv.x*half.x+vec2f(-ahead.y,ahead.x)*uv.y*half.y);
  o.uv=uv; o.soft=1.5/half.y;
  let skin=mix(vec3f(1.0,0.45,0.08),vec3f(1.0,0.73,0.36),s.hue);
  o.colour=mix(skin,select(POISON,vec3f(1.0,0.98,0.86),s.fed>0.0),min(abs(s.fed),1.0));
  return o;
}
@fragment fn body(c:Creature)->@location(0) vec4f{
  let t=(c.uv.x+1.0)/2.0; // 0 at the tail, 1 at the nose
  let width=1.9*t*sqrt(max(0.0,1.0-t))*1.05; let d=abs(c.uv.y);
  let inside=1.0-smoothstep(width-c.soft,width,d);
  let outline=(1.0-smoothstep(width,width+0.25,d))*step(0.08,t);
  return vec4f(c.colour*inside*(0.45+0.55*t),max(inside,outline*0.7));
}

struct Marker { @builtin(position) at:vec4f, @location(0) px:vec2f, @location(1) radius:f32 };
@vertex fn marker(@builtin(vertex_index) v:u32)->Marker{
  let radius=4.0*view.scale+8.0; let px=corner(v)*(radius+4.0);
  return Marker(clip(place(state[view.picked].pos)+px),px,radius);
}
@fragment fn ring(m:Marker)->@location(0) vec4f{
  return vec4f(1.0,0.96,0.88,1.0-smoothstep(0.8,2.0,abs(length(m.px)-m.radius)));
}`,
};
