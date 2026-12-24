// Turns an environment plus the user's choices into one compute shader.
import { LARGEST, offsets, weightCount } from './net.js';

const TYPES = { f32: [4, 4], u32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] }; // [size, alignment] in bytes

/** Byte layout of the per-agent state, following WGSL alignment rules. */
export function stateLayout(fields) {
  let offset = 0;
  let align = 4;
  const at = {};
  for (const [name, type] of fields) {
    if (!TYPES[type]) throw new Error(`Unsupported state type: ${type}`);
    const [size, own] = TYPES[type];
    offset = Math.ceil(offset / own) * own;
    align = Math.max(align, own);
    at[name] = offset;
    offset += size;
  }
  return { at, stride: Math.ceil(offset / align) * align };
}

/** Start index of each sensor inside the full observation, and its total size. */
export function sensorLayout(env) {
  let n = 0;
  const at = {};
  for (const s of env.sensors) {
    at[s.id] = n;
    n += s.size;
  }
  return { at, size: n };
}

/** Network size for the chosen sensors and actions. */
export function shapeFor(env, { sensors, actions, hidden }) {
  const size = new Map(env.sensors.map((s) => [s.id, s.size]));
  return { inputs: sensors.reduce((n, id) => n + size.get(id), 0), hidden, outputs: actions.length };
}

/** Struct and helpers that both the simulation and the renderer need. */
export const commonWGSL = (env) => `
struct S { ${env.state.map(([n, t]) => `${n}:${t}`).join(', ')} };
struct P { step:u32, seed:u32, mask:u32, n:u32, probe:u32, phase:u32, pad0:u32, pad1:u32 };
fn hash(a:u32)->u32{var x=a;x^=x>>16u;x*=0x7feb352du;x^=x>>15u;x*=0x846ca68bu;x^=x>>16u;return x;}
fn hash2(a:u32,b:u32)->u32{return hash(a^(hash(b+0x9e3779b9u)));}
fn hash3(a:u32,b:u32,c:u32)->u32{return hash2(a,hash2(b,c));}
fn unit(h:u32)->f32{return f32(h>>8u)/16777216.0;}
${env.common ?? ''}`;

export function simWGSL(env, choice) {
  const shape = shapeFor(env, choice);
  const o = offsets(shape);
  const { inputs: I, hidden: H, outputs: O } = shape;
  const W = o.outBias + O;
  const layout = sensorLayout(env);
  const NS = layout.size;
  const NA = env.actions.length;
  const NR = env.rewards.length;

  // Only the chosen sensors reach the network; p.mask can blind them later, for ablations.
  const inputs = [];
  env.sensors.forEach((s, bit) => {
    if (!choice.sensors.includes(s.id)) return;
    for (let k = 0; k < s.size; k++)
      inputs.push(`inp[${inputs.length}]=select(obs[${layout.at[s.id] + k}],0.0,((p.mask>>${bit}u)&1u)==1u);`);
  });
  const outputs = choice.actions.map((id, j) => {
    const slot = env.actions.findIndex((a) => a.id === id);
    return `{var v=weights[b+${o.outBias + j}u];for(var k=0u;k<${H}u;k++){v+=weights[b+${o.out + j * H}u+k]*hid[k];}act[${slot}]=tanh(v);}`;
  });

  return `${commonWGSL(env)}
const NS=${NS}u; const NA=${NA}u; const NR=${NR}u;
alias Obs=array<f32,${NS}>; alias Act=array<f32,${NA}>; alias Rew=array<f32,${NR}>;
@group(0) @binding(0) var<uniform> p:P;
@group(0) @binding(1) var<storage,read_write> state:array<S>;
@group(0) @binding(2) var<storage,read> weights:array<f32>;
@group(0) @binding(3) var<storage,read_write> totals:array<f32>;
// [n] finished attempts per agent, then what look() reports: the observation and actions of agent p.probe
@group(0) @binding(4) var<storage,read_write> info:array<u32>;
${env.buffers.map((b, i) => `@group(1) @binding(${i}) var<storage,read_write> ${b.name}:${b.type};`).join('\n')}
${env.wgsl}
// The top two bits are the phase (see PHASE in sim.js), so no start can be repeated between training, choosing and the exam.
fn start_seed(i:u32,attempt:u32)->u32{return (hash3(p.seed,attempt,select(0u,i+1u,p.phase!=0u))>>2u)|(p.phase<<30u);}
fn think(i:u32,obs:Obs)->Act{
  var inp:array<f32,${I}>; ${inputs.join('')}
  let b=i*${W}u; var hid:array<f32,${H}>;
  for(var j=0u;j<${H}u;j++){var v=weights[b+${o.hiddenBias}u+j];for(var k=0u;k<${I}u;k++){v+=weights[b+j*${I}u+k]*inp[k];}hid[j]=tanh(v);}
  var act:Act; ${outputs.join('')}
  return act;
}
@compute @workgroup_size(64) fn init(@builtin(global_invocation_id) id:vec3u){
  let i=id.x; if(i>=p.n){return;}
  info[i]=0u; for(var k=0u;k<NR;k++){totals[i*NR+k]=0.0;}
  state[i]=env_init(i,start_seed(i,0u));
}
@compute @workgroup_size(64) fn act(@builtin(global_invocation_id) id:vec3u){
  let i=id.x; if(i>=p.n){return;}
  var s=state[i]; var rew:Rew;
  let done=env_step(i,&s,think(i,env_sense(i,s)),&rew);
  for(var k=0u;k<NR;k++){totals[i*NR+k]+=rew[k];}
  if(done){info[i]+=1u;s=env_init(i,start_seed(i,info[i]));}
  state[i]=s;
}
@compute @workgroup_size(1) fn look(){
  let i=p.probe; let obs=env_sense(i,state[i]); let act=think(i,obs);
  for(var k=0u;k<NS;k++){info[p.n+k]=bitcast<u32>(obs[k]);}
  for(var k=0u;k<NA;k++){info[p.n+NS+k]=bitcast<u32>(act[k]);}
}`;
}

/**
 * Breeds the next population. With `crossover`, a child takes each hidden neuron whole, with every weight in and out of
 * it, from one of two parents: those weights only make sense together, and mixing them one by one breaks what each
 * parent had learned.
 */
export function mutateWGSL(shape, crossover = false) {
  const { inputs: I, hidden: H } = shape;
  const o = offsets(shape);
  const W = weightCount(shape);
  return `
struct M { seed:u32, rate:f32, sigma:f32, n:u32 };
@group(0) @binding(0) var<uniform> m:M;
@group(0) @binding(1) var<storage,read> src:array<f32>;
@group(0) @binding(2) var<storage,read_write> dst:array<f32>;
@group(0) @binding(3) var<storage,read> parent:array<u32>;
fn hash(a:u32)->u32{var x=a;x^=x>>16u;x*=0x7feb352du;x^=x>>15u;x*=0x846ca68bu;x^=x>>16u;return x;}
fn unit(h:u32)->f32{return f32(h>>8u)/16777216.0;}
${crossover ? `// The hidden neuron that weight k belongs to. The biases of the outputs go together, as one more.
fn neuron(k:u32)->u32{
  if(k<${o.hiddenBias}u){return k/${I}u;}
  if(k<${o.out}u){return k-${o.hiddenBias}u;}
  if(k<${o.outBias}u){return (k-${o.out}u)%${H}u;}
  return ${H}u;
}
` : ''}@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x; if(i>=m.n){return;}
  let elite=(parent[i]>>31u)==1u; let j=(parent[i]&0x7fffffffu)*${W}u;
${crossover ? `  let pair=hash(i^hash(m.seed^0x1b873593u)); let other=(parent[hash(pair+1u)%m.n]&0x7fffffffu)*${W}u; // the parent of any other child
` : ''}  for(var k=0u;k<${W}u;k++){
${crossover ? `    let second=!elite&&(hash(pair^hash(neuron(k)+77u))&1u)==1u;
    var x=src[select(j,other,second)+k];` : '    var x=src[j+k];'} let r=hash((i*${W}u+k)^hash(m.seed));
    if(!elite && unit(r)<m.rate){
      let u1=max(unit(hash(r^0x51ed270bu)),1e-6); let u2=unit(hash(r^0x2545f491u));
      x+=m.sigma*sqrt(-2.0*log(u1))*cos(6.2831853*u2);
    }
    dst[i*${W}u+k]=clamp(x,-${LARGEST}.0,${LARGEST}.0);
  }
}`;
}
