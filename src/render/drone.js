// The circuit from a camera that you can turn. While training, everybody flies the same rings.
import { CLEAR, positions3D, spaceWGSL } from './space.js';

const TUBE = [40, 8]; // sides of a ring, around and across
const TARGET = [0, 2.6, 0]; // the middle of the circuit
// Length of an arm: in metres, and the least in CSS pixels, to be seen from afar.
const CROWD = [0.13, 2.2];
const CHOSEN = [0.28, 10];

export default {
  space: { yaw: 0.5, pitch: 0.42, near: 6, far: 33 },
  target: TARGET,
  reaches: { crowd: CROWD.map((v) => v * 1.5), chosen: CHOSEN.map((v) => v * 1.5) }, // to the tip of the propellers
  layers: [
    { vertex: 'everywhere', fragment: 'floor' },
    { vertex: 'shadow', fragment: 'blot', vertices: 6, everybody: true },
    { vertex: 'hoop', fragment: 'paint', vertices: TUBE[0] * TUBE[1] * 6 + 6, instances: 8, solid: true },
    { vertex: 'crowd', fragment: 'paint', vertices: 132, everybody: true, solid: true },
    { vertex: 'chosen', fragment: 'paint', vertices: 132, solid: true },
    { vertex: 'marker', fragment: 'halo' },
  ],
  positions: positions3D,

  wgsl: `
const TARGET=vec3f(${TARGET}); const NEXT=vec3f(0.36,0.80,0.60);
${spaceWGSL}
fn next_ring()->u32{return state[view.picked].ring%RINGS;}

@fragment fn floor(@builtin(position) at:vec4f)->@location(0) vec4f{
  let d=ray(at); let e=eye(); let t=select(1e4,-e.y/d.y,d.y<-1e-4);
  let p=(e+d*t).xz; let blur=max(fwidth(p),vec2f(1e-4));
  if(t>400.0){return vec4f(mix(HAZE,vec3f(0.035,0.044,0.046),smoothstep(0.0,0.45,d.y/length(d))),1.0);}
  // One line every two metres, thinning out before they become noise.
  let line=(1.0-smoothstep(vec2f(0.0),blur*1.2,abs(fract(p/2.0+0.5)-0.5)*2.0))*(1.0-smoothstep(vec2f(0.3),vec2f(1.2),blur));
  var c=vec3f(0.060,0.068,0.064)+0.060*max(line.x,line.y);
  let course=state[view.picked].course; let under=p-ring_at(course,next_ring()).xz;
  c+=NEXT*0.10*exp(-dot(under,under)*0.35);
  return vec4f(haze(c,t),1.0);
}

struct Blot { @builtin(position) at:vec4f, @location(0) uv:vec2f, @location(1) alpha:f32 };
@vertex fn shadow(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Blot{
  let p=state[i].pos; let uv=square(v)*2.0-1.0; let r=0.22+0.05*p.y;
  return Blot(project(vec3f(p.x+uv.x*r,0.0,p.z+uv.y*r)),uv,0.12/(1.0+0.25*p.y));
}
@fragment fn blot(b:Blot)->@location(0) vec4f{return vec4f(0.0,0.0,0.0,b.alpha*(1.0-smoothstep(0.2,1.0,length(b.uv))));}

struct Paint { @builtin(position) at:vec4f, @location(0) colour:vec3f, @location(1) normal:vec3f, @location(2) disc:vec3f, @location(3) depth:f32 };
@fragment fn paint(f:Paint)->@location(0) vec4f{
  // Propellers seen from close by: two blades and the circle they draw.
  let r=length(f.disc.xy); let blade=abs(sin(atan2(f.disc.y,f.disc.x)+f32(view.step)*0.9));
  if(f.disc.z>0.5&&r<0.90&&blade>0.30&&r>0.16){discard;}
  return vec4f(haze(lit(f.colour,normalize(f.normal)),f.depth),1.0);
}

@vertex fn hoop(@builtin(vertex_index) v:u32,@builtin(instance_index) k:u32)->Paint{
  let course=state[view.picked].course; let centre=ring_at(course,k); let axis=ring_axis(course,k);
  let side=vec3f(axis.z,0.0,-axis.x); let q=square(v);
  let ahead=(k+RINGS-next_ring())%RINGS; let colour=select(vec3f(1.15,1.05,0.90),NEXT*1.7,ahead==0u);
  if(v>=${TUBE[0] * TUBE[1] * 6}u){ // its post
    let p=vec3f(centre.x,q.y*(centre.y-HOLE),centre.z)+view.right*(q.x-0.5)*0.07;
    return Paint(project(p),colour*0.55,vec3f(0.0,1.0,0.0),vec3f(0.0),depth_of(p));
  }
  let cell=v/6u; let a=(f32(cell/${TUBE[1]}u)+q.x)*6.2831853/${TUBE[0]}.0; let b=(f32(cell%${TUBE[1]}u)+q.y)*6.2831853/${TUBE[1]}.0;
  let out=side*cos(a)+vec3f(0.0,sin(a),0.0); let normal=out*cos(b)+axis*sin(b);
  let p=centre+out*(HOLE+0.08)+normal*0.08;
  return Paint(project(p),colour,normal,vec3f(0.0),depth_of(p));
}

struct Part { p:vec3f, normal:vec3f, disc:vec2f, tone:f32 };
/// A quadcopter with arms of length 1: four propellers, two crossed bars and a body, longer towards its nose.
fn part(v:u32)->Part{
  if(v<72u){
    let r=v/18u; let c=v%3u; let a=f32((v%18u)/3u+c)*1.0471976; let rim=select(0.0,1.0,c>0u);
    let hub=(vec2f(f32(r&1u),f32(r>>1u))*2.0-1.0)*0.7071; let d=vec2f(cos(a),sin(a))*rim;
    return Part(vec3f(hub.x+d.x*0.5,0.16,hub.y+d.y*0.5),vec3f(0.0,1.0,0.0),d,0.85);
  }
  if(v<96u){
    let q=square(v)*2.0-1.0; let bar=vec3f(0.7071,0.0,select(-0.7071,0.7071,v<84u)); let flat_one=(v/6u)%2u==0u;
    let across=select(vec3f(0.0,0.07,0.0),vec3f(bar.z,0.0,-bar.x)*0.09,flat_one);
    return Part(bar*q.x+across*q.y+vec3f(0.0,0.06,0.0),select(vec3f(bar.z,0.0,-bar.x),vec3f(0.0,1.0,0.0),flat_one),vec2f(0.0),0.55);
  }
  let face=(v-96u)/6u; let q=square(v)*2.0-1.0; let s=f32(face&1u)*2.0-1.0; let axis=face/2u;
  var p=vec3f(q,s); var n=vec3f(0.0,0.0,s);
  if(axis==1u){p=vec3f(s,q);n=vec3f(s,0.0,0.0);} if(axis==2u){p=vec3f(q.x,s,q.y);n=vec3f(0.0,s,0.0);}
  return Part(p*vec3f(0.24,0.13,0.42),n,vec2f(0.0),select(0.85,1.5,face==1u));
}
fn build(i:u32,v:u32,size:f32,colour:vec3f,close:f32)->Paint{
  let s=state[i]; let m=part(v); let p=s.pos+turn(s.att,m.p)*size; let n=turn(s.att,m.normal);
  let facing=select(n,-n,dot(n,p-eye())>0.0); // thin parts have two sides
  return Paint(project(p),colour*m.tone,facing,vec3f(m.disc,close*f32(v<72u)),depth_of(p));
}
@vertex fn crowd(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Paint{
  let depth=depth_of(state[i].pos); var size=max(${CROWD[0]},${CROWD[1]}*view.scale*depth/view.focal);
  // Nobody stands between the camera and the drone that it follows.
  if(view.follow==1u&&(depth<view.dist*${CLEAR.camera}||distance(state[i].pos,target_point())<${CLEAR.followed})){size=0.0;}
  return build(i,v,size,mix(vec3f(1.0,0.42,0.10),vec3f(1.0,0.70,0.36),state[i].hue),f32(view.follow));
}
@vertex fn chosen(@builtin(vertex_index) v:u32)->Paint{
  let depth=depth_of(state[view.picked].pos);
  return build(view.picked,v,max(${CHOSEN[0]},${CHOSEN[1]}.0*view.scale*depth/view.focal),vec3f(1.35,1.27,1.15),1.0);
}

// Around the chosen one, always in sight.
struct Halo { @builtin(position) at:vec4f, @location(0) px:vec2f, @location(1) radius:f32 };
@vertex fn marker(@builtin(vertex_index) v:u32)->Halo{
  let p=project(state[view.picked].pos); let unit_px=view.size.y/900.0;
  let radius=max(0.5*view.focal/p.w,20.0*unit_px); let px=corner(v)*(radius+4.0);
  return Halo(vec4f(p.xy+px*2.0/view.size*p.w,p.z,p.w),px,radius);
}
@fragment fn halo(h:Halo)->@location(0) vec4f{
  let on=1.0-smoothstep(0.6,1.8,abs(length(h.px)-h.radius));
  return vec4f(1.0,0.96,0.88,on*select(0.75,0.0,view.follow==1u));
}`,
};
