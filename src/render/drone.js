// The circuit at dusk, from a camera that you can turn. While training, everybody flies the same rings.
// Each drone leaves a trail of light: ember red if it has crossed no ring, gold if it has crossed many, and
// white-hot just after crossing one. Whoever crashes bursts into red sparks. The chosen one's trail is longer.
import { CLEAR, EYE, aimWGSL, eyeWGSL, positions3D, spaceWGSL } from './space.js';

const TUBE = [40, 8]; // sides of a ring, around and across
const TARGET = [0, 2.2, 0]; // the middle of the circuit
// How far from the middle, and how high, any ring reaches; and the same of nearly everybody who flies.
const RIM = [[12.35, 5.4], [12.35, 1.8], [11.3, 6.5], [11.3, 0.7]];
const DRUM = [[14, 0], [14, 6.7]];
// Length of an arm: in metres, and the least in CSS pixels, to be seen from afar.
const CROWD = [0.13, 2.2];
const CHOSEN = [0.28, 10];
// Points of a trail (a power of two), and steps between two of them. The chosen one's is kept after all the others.
const TRAIL = { points: 16, every: 3 };
const COMET = { points: 128, every: 2 };
const AURA = 48; // sides of the light around a ring

export default {
  // `tilt` and `turn`: how much from above and from how far to one side the camera looks at who it follows, from behind.
  // The first ring is always towards +x, and from this yaw everybody sets off near the middle of the picture.
  space: { yaw: 0.9, pitch: 0.27, near: 7, far: 33, tilt: 0.26, turn: 0 },
  drum: DRUM,
  rim: RIM,
  target: TARGET,
  reaches: { crowd: CROWD.map((v) => v * 1.5), chosen: CHOSEN.map((v) => v * 1.5) }, // to the tip of the propellers
  light: true,
  layers: [
    { into: 'floor', vertex: 'pool', fragment: 'shine', vertices: 6, everybody: 1 },
    { into: 'floor', vertex: 'ring_pool', fragment: 'shine', vertices: 6, instances: 8 },
    { into: 'light', vertex: 'wake', fragment: 'shine', strip: 2 * TRAIL.points + 2, everybody: 2 }, // each one and its reflection
    { into: 'light', vertex: 'comet', fragment: 'shine', strip: 2 * COMET.points + 2, instances: 2 },
    { into: 'light', vertex: 'lamp', fragment: 'shine', vertices: 6, everybody: 1 },
    { into: 'light', vertex: 'spark', fragment: 'shine', vertices: 36, everybody: 1 },
    { into: 'light', vertex: 'aura', fragment: 'shine', strip: 2 * AURA + 2, instances: 16 },
    { vertex: 'everywhere', fragment: 'ground' },
    { vertex: 'hoop', fragment: 'paint', vertices: TUBE[0] * TUBE[1] * 6 + 6, instances: 8, solid: true },
    { vertex: 'crowd', fragment: 'paint', vertices: 132, everybody: 1, solid: true },
    { vertex: 'chosen', fragment: 'paint_first', vertices: 132, solid: true },
    { vertex: 'marker', fragment: 'halo' },
  ],
  positions: positions3D,

  memory: {
    buffers: [
      EYE,
      { name: 'marks', type: 'array<Mark>', size: (n) => n * 80 },
      { name: 'trail', type: 'array<vec4f>', size: (n) => (n * TRAIL.points + COMET.points) * 16 },
    ],
    types: `${eyeWGSL}
// Of each drone: where, when and how fast it last crashed, when it last appeared and crossed a ring, and how it was in the last picture.
struct Mark { hit:vec3f, hit_at:u32, fall:vec3f, born:u32, pos:vec3f, ring:u32, vel:vec3f, crossed:u32, course:u32 };
const STEP=0.02; // in seconds
const LONG_AGO=1000000u;`,
    wgsl: `
// A point of a trail is its place and its heat: rings crossed, plus how recent the last one was, or -1 where the trail is cut.
fn write(base:u32,points:u32,every:u32,s:S,m:Mark,anew:bool,jumped:bool){
  let q=view.step/every;
  for(var k=0u;k<points;k++){
    let age=view.step%every+k*every; let at=base+(q-k)%points;
    if(!anew&&age>=view.gap){
      if(jumped){trail[at].w=-1.0;}
      break;
    }
    var p=s.pos-s.vel*STEP*f32(age);
    if(!anew&&!jumped){p=mix(s.pos,m.pos,f32(age)/f32(view.gap));}
    let since=f32(min(view.step-age-m.crossed,999u)); // points from before crossing wrap around to a very long time
    let heat=f32(min(s.ring,30u))+0.95*exp(-since/11.0);
    trail[at]=vec4f(p.x,max(p.y,0.02),p.z,select(heat,-1.0,view.step-m.born<age+every));
  }
}
@compute @workgroup_size(64) fn remember(@builtin(global_invocation_id) id:vec3u){
  let i=id.x; let n=arrayLength(&state); if(i>=n){return;}
  let s=state[i]; var m=marks[i]; let t=f32(view.gap)*STEP;
  let anew=view.gap==0u||view.gap>24u; // too long ago to tell what happened: straight trails and no crashes
  let guess=m.pos+m.vel*t*0.5;
  let jumped=!anew&&(s.course!=m.course||s.ring<m.ring||distance(s.pos,m.pos+m.vel*t)>0.6+10.0*t*t);
  if(anew){m.hit_at=view.step-LONG_AGO;m.born=m.hit_at;m.crossed=m.hit_at;}
  if(jumped){
    if(s.course==m.course){m.hit=vec3f(guess.x,max(guess.y,0.04),guess.z);m.fall=m.vel;m.hit_at=view.step;} // or else the circuit has changed
    m.born=view.step; m.crossed=view.step-LONG_AGO;
  }else if(!anew&&s.ring>m.ring){m.crossed=view.step;}
  write(i*${TRAIL.points}u,${TRAIL.points}u,${TRAIL.every}u,s,m,anew,jumped);
  if(i==view.picked){
    // If the trail that is kept did not end where this one was, it is that of whoever was followed before: it is cut there.
    let base=n*${TRAIL.points}u; let last=trail[base+((view.step-view.gap)/${COMET.every}u)%${COMET.points}u].xyz;
    let other=!anew&&distance(last,m.pos)>1.0; var since=m; if(other){since.born=view.step;}
    write(base,${COMET.points}u,${COMET.every}u,s,since,anew,jumped||other);
  }
  m.pos=s.pos;m.vel=s.vel;m.ring=s.ring;m.course=s.course; marks[i]=m;
}
/// The next ring, or already the one after it while crossing it.
fn lookout(s:S)->vec3f{
  let next=ring_at(s.course,s.ring%RINGS); let after=ring_at(s.course,(s.ring+1u)%RINGS);
  return mix(after,next,smoothstep(0.0,5.0,distance(s.pos,next)));
}
${aimWGSL}`,
  },

  wgsl: `
const NEXT=vec3f(0.20,0.85,0.62); const DUSK=vec2f(-0.644,-0.765);
const NOWHERE=vec4f(0.0,0.0,-1.0,1.0); const FIELD=20.0; // half the side of the floor that is lit
${spaceWGSL}
fn next_ring()->u32{return state[view.picked].ring%RINGS;}
/// In a race, whoever flies against the chosen one: as large as it, and blue instead of orange.
fn versus(i:u32)->bool{return view.marked==2u&&i!=view.picked;}
fn tinted(i:u32,light:vec3f)->vec3f{return select(light,vec3f(0.30,0.72,1.30)*dot(light,vec3f(0.8)),versus(i));}
/// How much is seen of somebody other than the one being followed. Of the rest only a few stay, as company:
/// none between the camera and the chosen one, nor right next to it.
fn seen_of(i:u32)->f32{
  let p=state[i].pos; let there=select(0.0,1.0,i%${CLEAR.few}u==0u)*smoothstep(${CLEAR.camera},${CLEAR.camera}*1.25,depth_of(p)/cam.dist)
    *smoothstep(${CLEAR.followed},${CLEAR.followed}*1.6,distance(p,state[view.picked].pos));
  return mix(1.0,there,view.follow);
}
/// A ring already crossed that is left between the camera and the chosen one thins out until it is gone.
/// On the front page, at once: it would be left across the text. There, while the camera is still next to where they are
/// born, only the first one is lit: the others would be under the title.
fn passed(k:u32)->f32{
  let opening=select(1.0-smoothstep(0.3,2.5,distance(view.middle,vec3f(${TARGET}))),1.0,k==next_ring()||view.marked==2u);
  let gone=select(vec2f(0.86,1.0),vec2f(0.55,0.95),view.marked==1u);
  return opening*mix(1.0,smoothstep(gone.x,gone.y,depth_of(ring_at(state[view.picked].course,k))/cam.dist),view.follow);
}

// Light. All of it is drawn as soft spots and ribbons that add up.
struct Glow { @builtin(position) at:vec4f, @location(0) uv:vec2f, @location(1) light:vec3f };
@fragment fn shine(g:Glow)->@location(0) vec4f{let q=max(1.0-dot(g.uv,g.uv),0.0); return vec4f(g.light*q*q,0.0);}
const DARK=Glow(NOWHERE,vec2f(0.0),vec3f(0.0));

/// A ribbon that faces the camera. If it is too thin to be seen, it is drawn wider and dimmer; without light, it has no width.
fn ribbon(p:vec3f,along:vec3f,side:f32,width:f32,light:vec3f)->Glow{
  let d=depth_of(p); let w=max(width,1.1*min(view.scale,1.7)*d/view.focal);
  let across=cross(along,p-eye()); let l=length(across); let seen=clear(p,d);
  return Glow(project(p+across*(side*w*step(1e-3,seen)/max(l,1e-5))),vec2f(side,0.0),light*(width/w)*seen);
}
fn spot(p:vec3f,uv:vec2f,size:f32,light:vec3f)->Glow{
  let d=depth_of(p); let r=max(size,1.5*min(view.scale,1.7)*d/view.focal); let seen=clear(p,d);
  return Glow(project(p+(cam.right*uv.x+cam.up*uv.y)*(r*step(1e-3,seen))),uv,light*(size*size/(r*r))*seen);
}
/// Light fades with distance, and near the camera, where it would blind it.
fn clear(p:vec3f,depth:f32)->f32{
  let near=mix(1.5,view.dist*0.8,view.follow);
  return exp(-max(depth-8.0,0.0)*0.012)*smoothstep(near*0.5,near*1.3,depth)*mix(1.0,0.45,view.follow);
}
/// The floor is polished: it gives back a little of the light close to it.
fn mirrored(p:vec3f,second:bool)->vec4f{return select(vec4f(p,1.0),vec4f(p.x,-p.y,p.z,0.20*exp(-p.y*0.45)),second);}

/// From ember red to gold, the more rings crossed; the last one still burns in what was flown just after it.
fn heat(w:f32)->vec3f{
  let rings=floor(w); let fresh=(w-rings)/0.95;
  return mix(vec3f(1.0,0.20,0.035),vec3f(1.0,0.56,0.15),min(rings/5.0,1.0))*(0.55+0.09*min(rings,5.0))+vec3f(2.8,1.7,0.62)*fresh*fresh;
}
/// Point k of the trail of drone i, counting back from where it is now.
fn point(i:u32,base:u32,points:u32,every:u32,k:u32)->vec4f{
  let m=marks[i]; let q=view.step/every;
  if(k==0u){return vec4f(state[i].pos,select(f32(min(m.ring,30u))+0.95*exp(-f32(min(view.step-m.crossed,999u))/11.0),-1.0,view.step-m.born<every));}
  return trail[base+(q-k+1u)%points];
}
struct Bit { p:vec4f, along:vec3f, left:f32 }; // how much of its life it has left, from 1 to 0
fn bit(i:u32,base:u32,points:u32,every:u32,k:u32)->Bit{
  let p=point(i,base,points,every,k);
  let a=point(i,base,points,every,select(k-1u,0u,k==0u)); let b=point(i,base,points,every,min(k+1u,points));
  let age=select(f32(view.step%every+(k-1u)*every),0.0,k==0u);
  return Bit(p,a.xyz-b.xyz,1.0-age/f32(points*every));
}
@vertex fn wake(@builtin(vertex_index) v:u32,@builtin(instance_index) j:u32)->Glow{
  let n=arrayLength(&state); let i=j%n; let b=bit(i,i*${TRAIL.points}u,${TRAIL.points}u,${TRAIL.every}u,v/2u);
  // From on board their reflections are hardly seen, so they are left out. The chosen one has a trail of its own.
  let much=seen_of(i)*select(1.0,1.0-view.follow,j>=n);
  if(b.p.w<0.0||i==view.picked||much<0.01){return Glow(project(b.p.xyz),vec2f(0.0),vec3f(0.0));}
  let m=mirrored(b.p.xyz,j>=n); let flip=vec3f(1.0,select(1.0,-1.0,j>=n),1.0);
  return ribbon(m.xyz,b.along*flip,f32(v&1u)*2.0-1.0,0.035*select(1.0,2.0,versus(i)),tinted(i,heat(b.p.w))*(0.12*select(1.0,6.0,versus(i))*m.w*b.left*b.left*much));
}
@vertex fn comet(@builtin(vertex_index) v:u32,@builtin(instance_index) j:u32)->Glow{
  let b=bit(view.picked,arrayLength(&state)*${TRAIL.points}u,${COMET.points}u,${COMET.every}u,v/2u);
  // Right after choosing another one, what is kept is still the trail of the one before.
  let mine=distance(trail[arrayLength(&state)*${TRAIL.points}u+(view.step/${COMET.every}u)%${COMET.points}u].xyz,state[view.picked].pos)<1.0;
  let before=f32(view.step-marks[view.picked].born)<(1.0-b.left)*${COMET.points * COMET.every}.0; // of an attempt that has ended
  if(b.p.w<0.0||before||!mine){return Glow(project(b.p.xyz),vec2f(0.0),vec3f(0.0));}
  let m=mirrored(b.p.xyz,j==1u); let flip=vec3f(1.0,select(1.0,-1.0,j==1u),1.0);
  return ribbon(m.xyz,b.along*flip,f32(v&1u)*2.0-1.0,(0.02+0.07*b.left)*mix(1.0,0.5,view.follow),vec3f(1.5,1.05,0.55)*(m.w*b.left*mix(1.0,2.0,view.follow)));
}
@vertex fn lamp(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Glow{
  let m=marks[i]; let w=f32(min(m.ring,30u))+0.95*exp(-f32(min(view.step-m.crossed,999u))/11.0);
  let much=select(seen_of(i),1.0+2.5*view.follow,i==view.picked); if(much<0.01){return DARK;}
  return spot(state[i].pos,square(v)*2.0-1.0,0.10,tinted(i,heat(w))*0.30*much);
}
/// A crash: a flash and five sparks that fall.
@vertex fn spark(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Glow{
  let m=marks[i]; let age=f32(min(view.step-m.hit_at,999u))/34.0; if(age>=1.0){return DARK;}
  let q=square(v)*2.0-1.0; let left=1.0-age; let k=v/6u;
  if(k==5u){return spot(m.hit,q,0.20+0.25*age,vec3f(0.6,0.08,0.02)*left*left*left*left);}
  let r=hash3(i,m.hit_at,k); let turn_by=unit(r)*6.2831853; let up=unit(hash(r));
  let go=vec3f(cos(turn_by)*(2.6-up),1.2+2.6*up,sin(turn_by)*(2.6-up))+m.fall*vec3f(0.25,-0.15,0.25);
  let t=age*0.68; let at=t-select(0.0,0.07,q.x<0.0);
  let p=m.hit+go*max(at,0.0)-vec3f(0.0,4.9*at*at,0.0);
  return ribbon(vec3f(p.x,max(p.y,0.02),p.z),go-vec3f(0.0,9.8*t,0.0),q.y,0.022,vec3f(1.3,0.20,0.04)*left*left);
}
fn ring_light(k:u32)->vec3f{return select(vec3f(0.30,0.20,0.12),NEXT*1.1,k%RINGS==next_ring());}
@vertex fn aura(@builtin(vertex_index) v:u32,@builtin(instance_index) k:u32)->Glow{
  let course=state[view.picked].course; let axis=ring_axis(course,k); let side=vec3f(axis.z,0.0,-axis.x);
  let a=f32(v/2u)*6.2831853/${AURA}.0; let m=mirrored(ring_at(course,k)+(side*cos(a)+vec3f(0.0,sin(a),0.0))*(HOLE+0.08),k>=RINGS);
  return ribbon(m.xyz,vec3f(0.0,select(1.0,-1.0,k>=RINGS)*cos(a),0.0)-side*sin(a),f32(v&1u)*2.0-1.0,0.30,ring_light(k)*(m.w*passed(k%RINGS)));
}
/// The light that falls on the floor, seen from above.
fn puddle(v:u32,p:vec3f,size:f32,light:vec3f)->Glow{
  let uv=square(v)*2.0-1.0; return Glow(vec4f((p.xz+uv*size)/FIELD,0.0,1.0),uv,light);
}
@vertex fn pool(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Glow{
  let p=state[i].pos; return puddle(v,p,0.7+0.7*p.y,vec3f(1.0,0.32,0.07)*0.007/(1.0+0.25*p.y*p.y));
}
@vertex fn ring_pool(@builtin(vertex_index) v:u32,@builtin(instance_index) k:u32)->Glow{
  return puddle(v,ring_at(state[view.picked].course,k),3.0,ring_light(k)*(0.22*passed(k)));
}

fn sky(d:vec3f)->vec3f{
  let up=max(d.y/length(d),0.0); let west=max(dot(normalize(d.xz),DUSK),0.0);
  return mix(HAZE,vec3f(0.024,0.020,0.024),smoothstep(0.0,0.32,up))+vec3f(0.22,0.066,0.016)*pow(west,5.0)*(0.6*exp(-up*14.0)+0.4*exp(-up*4.0));
}
// Less than one level of noise, always the same, so that the dark gradients have no bands.
fn grain(at:vec2f)->f32{return (fract(52.9829189*fract(dot(floor(at),vec2f(0.06711056,0.00583715))))-0.5)/255.0;}
@fragment fn ground(@builtin(position) at:vec4f)->@location(0) vec4f{
  let d=ray(at); let e=eye(); let t=select(1e4,-e.y/d.y,d.y<-1e-4);
  let p=(e+d*t).xz; let blur=max(fwidth(p),vec2f(1e-4));
  let far_away=sky(vec3f(d.x,max(d.y,0.0),d.z));
  if(t>400.0){return vec4f(far_away+grain(at.xy),1.0);}
  // One line every two metres, thinning out before they become noise.
  let line=(1.0-smoothstep(vec2f(0.0),blur*1.2,abs(fract(p/2.0+0.5)-0.5)*2.0))*(1.0-smoothstep(vec2f(0.3),vec2f(1.2),blur));
  let light=textureSampleLevel(floor_map,smooth_one,vec2f(p.x,-p.y)/FIELD*0.5+0.5,0.0).rgb*step(max(abs(p.x),abs(p.y)),FIELD);
  let lines=max(line.x,line.y); let graze=pow(1.0-abs(d.y)/length(d),6.0);
  let c=vec3f(0.026,0.021,0.021)+0.035*lines+soft(light)*(0.42+0.9*lines)+far_away*graze*0.5;
  return vec4f(mix(far_away,c,exp(-max(t-14.0,0.0)*0.022))+grain(at.xy),1.0);
}

struct Paint { @builtin(position) at:vec4f, @location(0) colour:vec3f, @location(1) normal:vec3f, @location(2) disc:vec3f, @location(3) depth:f32 };
fn painted(f:Paint,alpha:f32)->vec4f{
  // Propellers seen from close by: two blades and the circle that they draw.
  let r=length(f.disc.xy); let a=f32(view.step)*0.9; let off=abs(f.disc.x*sin(a)-f.disc.y*cos(a));
  if(f.disc.z>0.5&&(r>0.866||(r<0.74&&off>0.10&&r>0.14))){discard;}
  return vec4f(haze(lit(f.colour,normalize(f.normal)),f.depth),alpha);
}
@fragment fn paint(f:Paint)->@location(0) vec4f{return painted(f,1.0);}
/// In front of the light, which would tint it like the rest. The sunset lights its edges.
@fragment fn paint_first(f:Paint)->@location(0) vec4f{
  let plain=painted(f,0.0); let n=normalize(f.normal); let to=normalize(ray(f.at));
  let edge=pow(1.0-abs(dot(n,to)),3.0)*max(0.35+dot(n,normalize(vec3f(DUSK.x,0.5,DUSK.y))),0.0);
  let solid=f.colour*(0.40+0.44*max(dot(n,SUN),0.0)+0.12*n.y)+vec3f(1.0,0.45,0.14)*edge;
  return vec4f(mix(plain.rgb,solid,view.follow),0.0);
}

/// As if it were closer, so that what is in front does not cover it.
fn closer(p:vec3f,times:f32)->vec4f{var at=project(p); at.z*=times; return at;}
@vertex fn hoop(@builtin(vertex_index) v:u32,@builtin(instance_index) k:u32)->Paint{
  let course=state[view.picked].course; let centre=ring_at(course,k); let axis=ring_axis(course,k);
  let side=vec3f(axis.z,0.0,-axis.x); let q=square(v);
  let ahead=(k+RINGS-next_ring())%RINGS; let colour=select(vec3f(1.15,1.05,0.90)*mix(1.0,0.55,view.follow),NEXT*1.7,ahead==0u);
  let thick=passed(k); if(thick<0.02){return Paint(NOWHERE,colour,colour,colour,0.0);}
  let first=select(1.0,mix(1.0,1.6,view.follow),ahead==0u); // on board, nobody cuts the ring to cross
  if(v>=${TUBE[0] * TUBE[1] * 6}u){ // its post
    let p=vec3f(centre.x,q.y*(centre.y-HOLE),centre.z)+cam.right*(q.x-0.5)*0.07*thick;
    return Paint(closer(p,first),colour*0.55,vec3f(0.0,1.0,0.0),vec3f(0.0),depth_of(p));
  }
  let cell=v/6u; let a=(f32(cell/${TUBE[1]}u)+q.x)*6.2831853/${TUBE[0]}.0; let b=(f32(cell%${TUBE[1]}u)+q.y)*6.2831853/${TUBE[1]}.0;
  let out=side*cos(a)+vec3f(0.0,sin(a),0.0); let normal=out*cos(b)+axis*sin(b);
  let p=centre+out*(HOLE+0.08)+normal*0.08*thick;
  return Paint(closer(p,first),colour,normal,vec3f(0.0),depth_of(p));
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
  size*=seen_of(i);
  if(versus(i)){return build(i,v,max(${CHOSEN[0]},${CHOSEN[1]}.0*view.scale*depth/view.focal),vec3f(0.34,0.78,1.40),1.0);}
  // Seen from inside the swarm, the others step back so that the chosen one stands out.
  let colour=mix(vec3f(1.0,0.42,0.10),vec3f(1.0,0.70,0.36),state[i].hue)*mix(1.0,0.42,view.follow);
  return build(i,v,size,colour,step(0.5,view.follow));
}
@vertex fn chosen(@builtin(vertex_index) v:u32)->Paint{
  let depth=depth_of(state[view.picked].pos);
  var one=build(view.picked,v,max(${CHOSEN[0]}*mix(1.0,1.2,view.follow),${CHOSEN[1]}.0*view.scale*depth/view.focal),select(vec3f(1.35,1.27,1.15),vec3f(1.45,0.52,0.10),view.marked==2u),1.0);
  one.at.z*=mix(1.0,2.6,view.follow);
  return one;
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
  return vec4f(1.0,0.96,0.88,on*0.75*f32(view.marked==1u)*(1.0-view.follow));
}`,
};
