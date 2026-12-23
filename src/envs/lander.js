// Each rocket plays alone: reach the pad, upright and slowly. Everybody gets the same starts.
export default {
  id: 'lander',
  title: { en: 'Rocket landing', es: 'Aterrizar un cohete' },
  blurb: {
    en: 'Every rocket flies alone and has to touch down on the pad, slowly and upright.',
    es: 'Cada cohete vuela solo y tiene que posarse en la plataforma, despacio y recto.',
  },
  episode: 1200,
  bounds: [-1, 0, 1, 3],
  wraps: false,

  state: [['pos', 'vec2f'], ['vel', 'vec2f'], ['tilt', 'f32'], ['spin', 'f32'], ['pad', 'f32'], ['thrust', 'f32'], ['age', 'f32'], ['hue', 'f32']],

  sensors: [
    { id: 'offset', size: 2, label: { en: 'Where the pad is', es: 'Dónde está la plataforma' }, hint: { en: 'Sideways distance and height', es: 'Distancia lateral y altura' } },
    { id: 'velocity', size: 2, label: { en: 'Velocity', es: 'Velocidad' }, hint: { en: 'Sideways and vertical', es: 'Lateral y vertical' } },
    { id: 'tilt', size: 1, label: { en: 'Tilt', es: 'Inclinación' }, hint: { en: 'How far from upright', es: 'Cuánto se aparta de la vertical' } },
    { id: 'spin', size: 1, label: { en: 'Spin', es: 'Giro' }, hint: { en: 'How fast it is turning', es: 'A qué ritmo gira' } },
  ],
  actions: [
    { id: 'thrust', label: { en: 'Main engine', es: 'Motor principal' } },
    { id: 'steer', label: { en: 'Side thrusters', es: 'Propulsores laterales' } },
  ],
  rewards: [
    { id: 'landed', weight: 10, min: 0, max: 20, label: { en: 'Landing well', es: 'Aterrizar bien' } },
    { id: 'failed', weight: -2, min: -10, max: 0, label: { en: 'Crashing or getting lost', es: 'Estrellarse o perderse' } },
    { id: 'near', weight: 2, min: -5, max: 5, label: { en: 'Ending near the pad', es: 'Acabar cerca de la plataforma' } },
    { id: 'soft', weight: 2, min: -5, max: 5, label: { en: 'Touching down slowly', es: 'Tocar suelo despacio' } },
    { id: 'fuel', weight: 0, min: -5, max: 5, label: { en: 'Burning fuel', es: 'Gastar combustible' } },
  ],
  metric: {
    of: (sum) => sum.landed / Math.max(1, sum.landed + sum.failed),
    format: (v) => `${(v * 100).toFixed(0)}%`,
    margin: 0.1, // advantage over random brains that counts as having learned
    label: { en: 'good landings', es: 'aterrizajes buenos' },
  },

  buffers: [],
  wgsl: `
const LIMIT=400.0; // steps per attempt
fn env_init(i:u32,seed:u32)->S{
  let r=hash(seed); let f=vec4f(unit(hash(r+1u)),unit(hash(r+2u)),unit(hash(r+3u)),unit(hash(r+4u)))*2.0-1.0;
  return S(vec2f(f.x*0.8,2.5+f.y*0.3),vec2f(f.z*0.006,0.0),f.w*0.4,0.0,(unit(hash(r+5u))*2.0-1.0)*0.7,0.0,0.0,unit(hash(i)));
}
fn env_sense(i:u32,s:S)->Obs{
  return Obs(s.pos.x-s.pad,s.pos.y,s.vel.x*50.0,s.vel.y*50.0,s.tilt,s.spin*20.0);
}
fn env_step(i:u32,s:ptr<function,S>,a:Act,r:ptr<function,Rew>)->bool{
  var q=*s; q.thrust=0.5*(a[0]+1.0); q.age+=1.0;
  q.spin=q.spin*0.98+0.002*a[1]; q.tilt+=q.spin; q.tilt=atan2(sin(q.tilt),cos(q.tilt));
  q.vel+=vec2f(-sin(q.tilt),cos(q.tilt))*0.001*q.thrust-vec2f(0.0,0.0004);
  q.pos+=q.vel; *s=q;
  (*r)[4]=q.thrust*0.01;
  let lost=abs(q.pos.x)>1.5||q.pos.y>3.5||q.age>LIMIT; let down=q.pos.y<=0.0;
  if(!lost&&!down){return false;}
  let off=abs(q.pos.x-q.pad); let v=length(q.vel);
  let good=down&&!lost&&off<0.12&&v<0.012&&abs(q.tilt)<0.3;
  (*r)[select(1,0,good)]=1.0; (*r)[2]=exp(-3.0*off);
  if(down){(*r)[3]=exp(-60.0*v);}
  return true;
}`,
};
