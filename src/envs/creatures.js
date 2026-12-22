// Thousands of creatures share one world and compete for the same food.
const G = 512; // world side, in cells

export default {
  id: 'creatures',
  title: { en: 'Creatures', es: 'Criaturas' },
  blurb: {
    en: 'They share one world and compete for the same food. Nobody tells them how to find it.',
    es: 'Comparten un mundo y compiten por la misma comida. Nadie les dice cómo encontrarla.',
  },
  episode: 1800,
  bounds: [0, 0, G, G], // the world wraps around
  wraps: true,

  // `pos` is required in every environment and must come first.
  state: [['pos', 'vec2f'], ['dir', 'f32'], ['speed', 'f32'], ['hue', 'f32'], ['fed', 'f32']],

  sensors: [
    { id: 'smellFood', size: 3, label: { en: 'Smell food', es: 'Oler comida' }, hint: { en: 'Left, ahead and right', es: 'Izquierda, delante y derecha' } },
    { id: 'smellPoison', size: 3, label: { en: 'Smell poison', es: 'Oler veneno' }, hint: { en: 'Left, ahead and right', es: 'Izquierda, delante y derecha' } },
    { id: 'crowd', size: 1, label: { en: 'Notice others', es: 'Notar a otras' }, hint: { en: 'How many are right ahead', es: 'Cuántas hay justo delante' } },
    { id: 'wall', size: 1, label: { en: 'See walls', es: 'Ver muros' }, hint: { en: 'A wall is right ahead', es: 'Hay un muro justo delante' } },
    { id: 'noise', size: 1, label: { en: 'Whim', es: 'Capricho' }, hint: { en: 'A random number, for improvising', es: 'Un número al azar, para improvisar' } },
  ],
  actions: [
    { id: 'turn', label: { en: 'Turn', es: 'Girar' } },
    { id: 'go', label: { en: 'Change speed', es: 'Cambiar de velocidad' } },
  ],
  rewards: [
    { id: 'food', weight: 1, min: -2, max: 2, label: { en: 'Eating food', es: 'Comer' } },
    { id: 'poison', weight: -1, min: -2, max: 2, label: { en: 'Eating poison', es: 'Comer veneno' } },
    { id: 'effort', weight: 0, min: -2, max: 2, label: { en: 'Moving fast', es: 'Moverse rápido' } },
    { id: 'company', weight: 0, min: -2, max: 2, label: { en: 'Being near others', es: 'Estar cerca de otras' } },
  ],
  metric: {
    of: (sum, n) => sum.food / n,
    format: (v) => v.toFixed(1),
    margin: 5, // advantage over random brains that counts as having learned
    label: { en: 'meals per creature', es: 'comidas por criatura' },
  },
  paint: {
    buffer: 'grid',
    size: G,
    brushes: [
      { id: 'food', value: 1, label: { en: 'Food', es: 'Comida' } },
      { id: 'poison', value: 2, label: { en: 'Poison', es: 'Veneno' } },
      { id: 'wall', value: 3, label: { en: 'Wall', es: 'Muro' } },
      { id: 'erase', value: 0, label: { en: 'Erase', es: 'Borrar' } },
    ],
  },

  // `read` is the type to use when a renderer binds the buffer as read-only.
  buffers: [
    { name: 'grid', type: 'array<atomic<u32>>', read: 'array<u32>', bytes: () => G * G * 4 }, // 0 empty, 1 food, 2 poison, 3 wall
    { name: 'scent', type: 'array<vec2f>', read: 'array<vec2f>', bytes: () => G * G * 16 }, // x food, y poison; two copies, old and new
    { name: 'crowd', type: 'array<atomic<u32>>', read: 'array<u32>', bytes: () => G * G * 4 },
  ],
  world: [{ entry: 'field', dispatch: [G / 64, G] }, { entry: 'mark' }],

  common: `
const G=${G}u;
fn cell(p:vec2f)->u32{let q=vec2u(vec2i(floor(p))&vec2i(i32(G)-1));return q.y*G+q.x;}`,

  wgsl: `
// Food and poison sprout in patches that move around; smell spreads and fades.
@compute @workgroup_size(64) fn field(@builtin(global_invocation_id) id:vec3u){
  let i=id.y*G+id.x; let old=(p.step&1u)*G*G; let new_=G*G-old;
  atomicStore(&crowd[i],0u);
  var here=atomicLoad(&grid[i]);
  let patch_=(id.y/16u)*(G/16u)+id.x/16u;
  let kind=unit(hash3(patch_,(p.step+hash(patch_)%3000u)/3000u,hash(p.seed)));
  if(here==0u && kind<0.056 && unit(hash3(i,p.step,p.seed^77u))<0.04){
    here=select(2u,1u,kind<0.04); atomicStore(&grid[i],here);
  }
  if(here==3u){scent[new_+i]=vec2f(0);return;}
  let m=G-1u; let x=id.x; let y=id.y;
  let around=scent[old+y*G+((x+1u)&m)]+scent[old+y*G+((x+m)&m)]+scent[old+((y+1u)&m)*G+x]+scent[old+((y+m)&m)*G+x];
  scent[new_+i]=0.985*0.2*(around+scent[old+i])+0.1*vec2f(f32(here==1u),f32(here==2u));
}
@compute @workgroup_size(64) fn mark(@builtin(global_invocation_id) id:vec3u){
  if(id.x<p.n){atomicAdd(&crowd[cell(state[id.x].pos)],1u);}
}
fn env_init(i:u32,seed:u32)->S{
  let r=hash2(seed,i);
  return S(vec2f(unit(hash(r+1u)),unit(hash(r+2u)))*f32(G),unit(hash(r+3u))*6.2831853,0.0,unit(hash(r+4u)),0.0);
}
fn env_sense(i:u32,s:S)->Obs{
  var o:Obs; let now=G*G-(p.step&1u)*G*G;
  for(var k=0u;k<3u;k++){
    let d=s.dir+(f32(k)-1.0)*0.7; let smell=tanh(scent[now+cell(s.pos+5.0*vec2f(cos(d),sin(d)))]*1.5)*2.0;
    o[k]=smell.x; o[3u+k]=smell.y;
  }
  let ahead=cell(s.pos+2.0*vec2f(cos(s.dir),sin(s.dir)));
  o[6]=min(f32(atomicLoad(&crowd[ahead])),4.0);
  o[7]=f32(atomicLoad(&grid[ahead])==3u);
  o[8]=unit(hash3(i,p.step,p.seed))*2.0-1.0;
  return o;
}
fn env_step(i:u32,s:ptr<function,S>,a:Act,r:ptr<function,Rew>)->bool{
  let before=cell((*s).pos); let dir=(*s).dir+0.35*a[0]; let speed=0.25*(a[1]+1.0);
  let next=((*s).pos+speed*vec2f(cos(dir),sin(dir))+f32(G))%f32(G);
  let c=cell(next); let what=atomicLoad(&grid[c]);
  (*s).dir=dir%6.2831853; (*s).speed=speed; (*s).fed*=0.96;
  let free=what!=3u||atomicLoad(&grid[before])==3u; // who is already inside a wall can walk out
  if(free){(*s).pos=next;}
  if(what==1u||what==2u){
    if(atomicCompareExchangeWeak(&grid[c],what,0u).exchanged){(*r)[what-1u]=1.0; (*s).fed=select(-1.0,1.0,what==1u);}
  }
  (*r)[2]=select(0.0,speed,free)*0.02; (*r)[3]=min(f32(atomicLoad(&crowd[c]))-f32(c==before),3.0)*0.02; // not counting itself
  return false;
}`,
};
