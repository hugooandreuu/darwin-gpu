// What every 3D scene shares: a camera that orbits a point, on the GPU (WGSL) and on the CPU (to tell
// what is under the pointer). Metres, y up. The camera is {yaw, pitch, near, far, picked, follow}:
// `far` is its distance when it looks at the whole scene and `near` when it follows somebody.

/** Axes, distance and focal length (in pixels) for a picture of this size. */
export function orbit({ yaw, pitch, near, far, follow }, width, height) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return {
    right: [cy, 0, -sy],
    up: [-sy * sp, cp, -cy * sp],
    ahead: [-sy * cp, -sp, -cy * cp],
    dist: follow ? near : far,
    focal: Math.min(width * 1.15, height * 1.7),
  };
}

/** While following somebody, those this close to the camera (as a share of its distance) or to them are not drawn. */
export const CLEAR = { camera: 0.7, followed: 0.5 };

/** Where a point falls, in pixels from the centre of the picture with y down, and its depth, or null if it is behind the camera. */
export function project({ right, up, ahead, dist, focal }, target, point) {
  const d = point.map((v, k) => v - target[k]);
  const dot = (axis) => axis[0] * d[0] + axis[1] * d[1] + axis[2] * d[2];
  const depth = dot(ahead) + dist;
  return depth > 0.1 ? [(dot(right) * focal) / depth, (-dot(up) * focal) / depth, depth] : null;
}

/**
 * Who is under the pointer: of those it touches, the one in front, which hides the rest; if it touches nobody,
 * the nearest on screen within `reach` pixels. Null if there is none.
 * @param at function from agent to its position
 * @param reaches how far an agent of the crowd and the chosen one are drawn from there: [metres, least pixels] each
 * @param follow true if the camera follows the agent `picked`: then those that are not drawn do not count
 */
export function pickAt(axes, target, at, count, [x, y], { reach, reaches, picked, follow }) {
  let best = null, least = reach;
  for (let i = 0; i < count; i++) {
    const point = at(i);
    const spot = project(axes, target, point);
    if (!spot) continue;
    const [sx, sy, depth] = spot;
    if (follow && i !== picked && (depth < axes.dist * CLEAR.camera || Math.hypot(...point.map((v, k) => v - target[k])) < CLEAR.followed)) continue;
    const away = Math.hypot(sx - x, sy - y);
    const [metres, pixels] = i === picked ? reaches.chosen : reaches.crowd;
    const touched = away <= Math.max(pixels, (metres * axes.focal) / depth);
    const score = touched ? -1 / depth : away; // below zero, so that it always beats those not touched
    if (score < least) [best, least] = [i, score];
  }
  return best;
}

/** Position of everybody: a function from agent to [x, y, z]. */
export async function positions3D(lab) {
  const { stride, at } = lab.sim.layout;
  const raw = new Float32Array(await lab.sim.read(lab.sim.buffers.state));
  return (i) => [...raw.subarray((i * stride + at.pos) / 4, (i * stride + at.pos) / 4 + 3)];
}

/** Needs a constant TARGET: the point to look at when nobody is being followed. */
export const spaceWGSL = `
const HAZE=vec3f(0.085,0.085,0.078); const SUN=vec3f(0.36,0.86,0.36);
fn target_point()->vec3f{return select(TARGET,state[view.picked].pos,view.follow==1u);}
fn eye()->vec3f{return target_point()-view.ahead*view.dist;}
fn depth_of(p:vec3f)->f32{return dot(p-eye(),view.ahead);}
// Reversed depth: 1 at 10 cm from the camera and 0 at infinity.
fn project(p:vec3f)->vec4f{
  let q=p-eye(); return vec4f(vec2f(dot(q,view.right),dot(q,view.up))*2.0*view.focal/view.size,0.1,dot(q,view.ahead));
}
/// Direction of the ray through a pixel; one unit of it is one metre of depth.
fn ray(at:vec4f)->vec3f{let q=(at.xy-view.size/2.0)/view.focal; return view.ahead+view.right*q.x-view.up*q.y;}
fn haze(c:vec3f,depth:f32)->vec3f{return mix(HAZE,c,exp(-max(depth-8.0,0.0)*0.014));}
fn lit(c:vec3f,normal:vec3f)->vec3f{return c*(0.42+0.40*max(dot(normal,SUN),0.0)+0.18*normal.y);}
/// The two triangles of a square, as corners from 0 to 1.
fn square(v:u32)->vec2f{return vec2f(f32((0x32u>>(v%6u))&1u),f32((0x2cu>>(v%6u))&1u));}`;
