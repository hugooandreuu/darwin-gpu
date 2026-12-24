// A quadcopter in 3D: fly through a circuit of rings, in order. Lengths in metres, times in seconds.
// Like a real racing drone, the brain asks for thrust and turning speeds, and has to stay upright by itself.
const EPISODE = 1200;
const HEATS = 2; // circuits per generation: with a single one, the best are often just those it suited

export default {
  id: 'drone',
  title: { en: 'Racing drone', es: 'Dron de carreras' },
  blurb: {
    en: 'Every drone has to stay in the air and fly through the rings in order. Every generation flies two new circuits.',
    es: 'Cada dron tiene que mantenerse en el aire y cruzar los aros en orden. Cada generación vuela dos circuitos nuevos.',
  },
  episode: EPISODE,
  heats: HEATS,
  crossover: true, // children of two parents: with one, half of the seeds are still not flying a lap after 60 generations

  // `att` is the attitude as a quaternion and `ring` counts the rings crossed in this attempt.
  state: [['pos', 'vec3f'], ['ring', 'u32'], ['vel', 'vec3f'], ['course', 'u32'], ['att', 'vec4f'], ['spin', 'vec3f'], ['hue', 'f32'], ['thrust', 'f32']],

  // Everything is measured from the drone: x to its left, y above it, z ahead.
  sensors: [
    { id: 'ring', size: 3, label: { en: 'Next ring', es: 'Próximo aro' }, hint: { en: 'Left, above and ahead', es: 'Izquierda, arriba y delante' } },
    { id: 'after', size: 3, label: { en: 'The ring after that', es: 'El que viene después' }, hint: { en: 'Left, above and ahead', es: 'Izquierda, arriba y delante' } },
    { id: 'velocity', size: 3, label: { en: 'Velocity', es: 'Velocidad' }, hint: { en: 'Left, up and forward', es: 'Izquierda, arriba y delante' } },
    { id: 'level', size: 3, label: { en: 'Which way is up', es: 'Dónde está el cielo' }, hint: { en: 'Left, above and ahead', es: 'Izquierda, arriba y delante' } },
    { id: 'spin', size: 3, label: { en: 'Spin', es: 'Giro' }, hint: { en: 'Pitch, yaw and roll', es: 'Cabeceo, guiñada y alabeo' } },
  ],
  actions: [
    { id: 'thrust', label: { en: 'Thrust', es: 'Empuje' } },
    { id: 'pitch', label: { en: 'Pitch', es: 'Cabeceo' } },
    { id: 'yaw', label: { en: 'Yaw', es: 'Guiñada' } },
    { id: 'roll', label: { en: 'Roll', es: 'Alabeo' } },
  ],
  rewards: [
    { id: 'rings', weight: 10, min: 0, max: 20, label: { en: 'Crossing a ring', es: 'Cruzar un aro' } },
    { id: 'progress', weight: 4, min: 0, max: 10, label: { en: 'Getting closer to the next one', es: 'Acercarse al siguiente' } },
    { id: 'failed', weight: -30, min: -40, max: 0, label: { en: 'Crashing or missing a ring', es: 'Estrellarse o saltarse un aro' } },
    // Without it, scraping the edge pays as much as the middle, and they learn to go fast and miss.
    // The first ring is free: the start is random, and it is there that they learn that rings are worth crossing.
    { id: 'wide', weight: -20, min: -40, max: 0, label: { en: 'Crossing far from the middle', es: 'Cruzar lejos del centro' } },
    { id: 'jerky', weight: 0, min: -5, max: 5, label: { en: 'Turning sharply', es: 'Girar con brusquedad' } },
  ],
  metric: {
    // Per attempt, not per drone: with rings per drone, crashing just past the first ring to start again looks like flying.
    of: (sum, starts) => sum.rings / (starts + sum.failed),
    format: (v) => v.toFixed(1),
    margin: 2, // advantage over random brains that counts as having learned
    label: { en: 'rings in a row', es: 'aros seguidos' },
  },

  buffers: [],
  common: `
const RINGS=8u; const HOLE=1.1; // rings in a circuit, and their radius
fn turn(q:vec4f,v:vec3f)->vec3f{let t=2.0*cross(q.xyz,v);return v+q.w*t+cross(q.xyz,t);}
fn ring_at(course:u32,k:u32)->vec3f{
  let r=hash2(course,k%RINGS); let f=vec3f(unit(hash(r+1u)),unit(hash(r+2u)),unit(hash(r+3u)))-0.5;
  let angle=(f32(k%RINGS)+0.4*f.x)*6.2831853/f32(RINGS)*select(-1.0,1.0,(hash(course)&1u)==1u);
  let far=9.5+3.5*f.y;
  return vec3f(far*cos(angle),3.6+3.6*f.z,far*sin(angle));
}
// The direction in which a ring is crossed: level, and halfway between the one before and the one after.
fn ring_axis(course:u32,k:u32)->vec3f{
  let d=ring_at(course,k+1u)-ring_at(course,k+RINGS-1u); return normalize(vec3f(d.x,0.0,d.z));
}`,
  wgsl: `
const DT=0.02; const G=9.81; const HEAT=${EPISODE / HEATS}u; // steps on each circuit while training
fn env_init(i:u32,seed:u32)->S{
  let r=hash(seed); let f=vec4f(unit(hash(r+1u)),unit(hash(r+2u)),unit(hash(r+3u)),unit(hash(r+4u)))*2.0-1.0;
  // The whole population shares a circuit while training, and each one gets its own in the exam.
  let course=select(hash2(p.seed,((p.step+1u)%${EPISODE}u)/HEAT)>>2u,seed,p.phase!=0u);
  let axis=ring_axis(course,0u); let half=0.5*(atan2(axis.x,axis.z)+0.5*f.w);
  let att=normalize(vec4f(0.15*f.x,sin(half),0.15*f.y,cos(half)));
  return S(ring_at(course,0u)-axis*5.0+f.xyz*vec3f(0.8,0.6,0.8),0u,vec3f(0.0),course,att,vec3f(0.0),unit(hash(i)),0.5);
}
fn env_sense(i:u32,s:S)->Obs{
  let back=vec4f(-s.att.xyz,s.att.w); // from the world to the drone's own axes
  let a=turn(back,ring_at(s.course,s.ring)-s.pos)/6.0; let b=turn(back,ring_at(s.course,s.ring+1u)-s.pos)/12.0;
  let v=turn(back,s.vel)/6.0; let up=turn(back,vec3f(0.0,1.0,0.0)); let w=s.spin/4.0;
  return Obs(a.x,a.y,a.z,b.x,b.y,b.z,v.x,v.y,v.z,up.x,up.y,up.z,w.x,w.y,w.z);
}
fn env_step(i:u32,s:ptr<function,S>,a:Act,r:ptr<function,Rew>)->bool{
  var q=*s; let ring=ring_at(q.course,q.ring); let before=q.pos-ring;
  q.thrust=0.5*(a[0]+1.0); // half of it holds the drone in the air
  q.spin+=(vec3f(a[1],a[2],a[3])*vec3f(5.0,3.0,5.0)-q.spin)*0.25; // motors take a moment to obey
  let h=0.5*DT*q.spin;
  q.att=normalize(vec4f(q.att.w*h+q.att.xyz+cross(q.att.xyz,h),q.att.w-dot(q.att.xyz,h)));
  q.vel+=(turn(q.att,vec3f(0.0,2.0*G*q.thrust,0.0))-vec3f(0.0,G,0.0)-0.35*q.vel)*DT;
  q.pos+=q.vel*DT;
  let to=q.pos-ring; let axis=ring_axis(q.course,q.ring); let d0=dot(before,axis); let d1=dot(to,axis);
  (*r)[1]=(length(before)-length(to))/8.0; (*r)[4]=length(q.spin)*0.001;
  var missed=false;
  if(d0<0.0&&d1>=0.0){
    let off=length(mix(before,to,d0/(d0-d1)))/HOLE;
    if(off<1.0){(*r)[0]=1.0;(*r)[3]=select(0.0,off,q.ring>0u);q.ring+=1u;}else{missed=true;}
  }
  *s=q;
  let failed=missed||q.pos.y<0.1||length(to)>15.0;
  (*r)[2]=f32(failed);
  // Everybody starts again together on the next circuit. It is not a crash, so it does not count as one.
  return failed||(p.phase==0u&&(p.step+1u)%HEAT==0u);
}`,
};
