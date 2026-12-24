// What every 3D scene shares: a camera that orbits a point, on the GPU (WGSL) and on the CPU (to tell
// what is under the pointer). Metres, y up. The camera is {yaw, pitch, near, far, picked, follow}:
// `far` is its distance when it looks at the whole scene and `near` when it follows somebody. `follow` may be
// anything from 0 to 1, on the way from one to the other.

/**
 * Axes, distance, focal length and where the target falls (both in pixels) for a picture of this size.
 * @param frame {focal, centre}, or nothing to have the scene in the middle; `centre` counts from the middle of the picture, y down
 */
export function orbit({ yaw, pitch, near, far, follow, frame }, width, height) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return {
    right: [cy, 0, -sy],
    up: [-sy * sp, cp, -cy * sp],
    ahead: [-sy * cp, -sp, -cy * cp],
    dist: far * (near / far) ** +follow,
    focal: frame?.focal ?? lens(width, height),
    centre: frame?.centre ?? [0, 0],
  };
}

const lens = (width, height) => Math.min(width * 1.15, height * 1.7);

/** The frame that puts the target in the middle of a part of the picture: {left, top, right, bottom} from its middle. */
export function within({ left, top, right, bottom }) {
  return { focal: lens(right - left, bottom - top), centre: [(left + right) / 2, (top + bottom) / 2] };
}

/** How far the camera moves by itself while it looks at the whole scene: it turns, rises and gets closer. */
export const SWAY = { yaw: 0.8, pitch: 0.12, far: 0.06 };
/** The same on a page with text: it turns as much, and hardly does the rest, which would take room from the scene. */
export const CALMER = { yaw: 0.8, pitch: 0.03, far: 0.02 };

const GAP = 6; // pixels, at least, between the scene and a text, or the end of the page

/**
 * The largest frame that fits a scene in a page with text at its left, wherever the camera sways: against the right
 * edge, and at the height that leaves it the most room.
 * What it takes goes all around the vertical axis, so the way the camera faces does not matter.
 * @param whole [radius, height] of the outermost points of what has to be on the page
 * @param rim the same of what no text may cover
 * @param page {left, top, right, bottom} of the part of the picture where it goes, from its middle
 * @param texts {top, right, bottom} of each one, also from the middle: from the left edge to there, nothing is drawn
 */
export function fit({ pitch, far }, target, whole, rim, page, texts) {
  const part = { left: page.left + GAP, top: page.top + GAP, right: page.right - GAP, bottom: page.bottom - GAP };
  const [edge, solid] = [[], []];
  for (const tilt of [pitch, pitch + CALMER.pitch]) for (const near of [far, far * (1 - CALMER.far)]) {
    const view = orbit({ yaw: 0, pitch: tilt, near, far: near, follow: 0, frame: { focal: 1, centre: [0, 0] } });
    const around = (into, points) => {
      for (let a = 0; a < 120; a++) for (const [r, y] of points) into.push(project(view, target, [r * Math.cos((a * Math.PI) / 60), y, r * Math.sin((a * Math.PI) / 60)]));
    };
    around(edge, whole);
    around(solid, rim);
  }
  const [xs, ys] = [0, 1].map((k) => edge.map((p) => p[k]));
  const [left, up, right, down] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // Where the target may go with this focal length, from the highest place to the lowest.
  const places = (focal) => {
    const [x, high, low] = [part.right - focal * right, part.top - focal * up, part.bottom - focal * down];
    const free = (y) => texts.every((t) => solid.every(([px, py]) => x + focal * px >= t.right + GAP || y + focal * py <= t.top - GAP || y + focal * py >= t.bottom + GAP));
    return Array.from({ length: 25 }, (_, k) => high + ((low - high) * k) / 24).filter(free).map((y) => [x, y]);
  };
  let [small, large] = [0, Math.min((part.right - part.left) / (right - left), (part.bottom - part.top) / (down - up))];
  for (let k = 0; k < 14; k++) {
    const focal = (small + large) / 2;
    if (places(focal).length) small = focal;
    else large = focal;
  }
  const all = places(small);
  return { focal: small, centre: all[all.length >> 1] };
}

/** A frame between two others. */
export const between = (a, b, k) => ({ focal: a.focal + (b.focal - a.focal) * k, centre: a.centre.map((v, i) => v + (b.centre[i] - v) * k) });

/** While following somebody, only one in `few` of the others is drawn, and none this close to the camera (as a share of its distance) or to who it follows. */
export const CLEAR = { camera: 1, followed: 0.9, few: 8 };

/** Where a point falls, in pixels from the centre of the picture with y down, and its depth, or null if it is behind the camera. */
export function project({ right, up, ahead, dist, focal, centre }, target, point) {
  const d = point.map((v, k) => v - target[k]);
  const dot = (axis) => axis[0] * d[0] + axis[1] * d[1] + axis[2] * d[2];
  const depth = dot(ahead) + dist;
  return depth > 0.1 ? [centre[0] + (dot(right) * focal) / depth, centre[1] - (dot(up) * focal) / depth, depth] : null;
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
    if (follow && i !== picked && (i % CLEAR.few || depth < axes.dist * CLEAR.camera || Math.hypot(...point.map((v, k) => v - target[k])) < CLEAR.followed)) continue;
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

/**
 * The camera as it is in this picture: a buffer that `aimWGSL` writes and everything else reads. It is worked out on
 * the GPU because only there is it known where everybody is now.
 */
export const EYE = { name: 'cam', type: 'Eye', size: () => 96 };
export const eyeWGSL = `
struct Eye { right:vec3f, heading:f32, up:vec3f, swing:f32, ahead:vec3f, on:f32, focus:vec3f, dist:f32, at:vec3f, spare:f32, speed:vec3f, spare2:f32 };`;

/** The camera of the last picture: its axes and the point that it looked at. */
export async function eyeOf(lab, buffer) {
  const v = new Float32Array(await lab.sim.read(buffer));
  const three = (k) => [...v.subarray(k, k + 3)];
  return { right: three(0), up: three(4), ahead: three(8), target: three(12), dist: v[15] };
}

/**
 * Following somebody, the camera stays behind them, facing where they are going. When it changes to another one, or
 * the one it follows starts again somewhere else, it glides there like a weight on a spring, and the faster it goes
 * the further it stands back, so that there is always something to see on the way.
 * Needs STEP (seconds per step) and lookout(s:S)->vec3f: the point that somebody is heading for.
 */
export const aimWGSL = `
const TURN=6.2831853;
fn turned(a:f32)->f32{return a-TURN*round(a/TURN);}
@compute @workgroup_size(1) fn aim(){
  var c=cam; let s=state[view.picked]; let way=lookout(s)-s.pos; let want=atan2(-way.x,-way.z); let dt=view.dt;
  if(view.follow<=0.0||c.on==0.0){c.at=s.pos;c.speed=vec3f(0.0);c.heading=want;c.swing=0.0;}
  else{
    // It moves along with them, and the spring only takes in what is left.
    let gap=c.at-(s.pos-s.vel*STEP*f32(view.gap)); let k=exp(-5.0*dt); let t=(c.speed+5.0*gap)*dt;
    c.at=s.pos+(gap+t)*k; c.speed=(c.speed-5.0*t)*k;
    let off=turned(c.heading-want); let kt=exp(-3.0*dt); let tt=(c.swing+3.0*off)*dt;
    c.heading=want+(off+tt)*kt; c.swing=(c.swing-3.0*tt)*kt;
  }
  c.on=f32(view.follow>0.0);
  let yaw=view.yaw+turned(c.heading+view.turn-view.yaw)*view.follow;
  let cy=cos(yaw); let sy=sin(yaw); let cp=cos(view.pitch); let sp=sin(view.pitch);
  c.right=vec3f(cy,0.0,-sy); c.up=vec3f(-sy*sp,cp,-cy*sp); c.ahead=vec3f(-sy*cp,-sp,-cy*cp);
  c.focus=mix(view.middle,c.at,view.follow); c.dist=view.dist+0.4*length(c.speed)*view.follow; cam=c;
}`;

export const spaceWGSL = `
const HAZE=vec3f(0.058,0.038,0.032); const SUN=vec3f(0.36,0.86,0.36);
fn eye()->vec3f{return cam.focus-cam.ahead*cam.dist;}
fn depth_of(p:vec3f)->f32{return dot(p-eye(),cam.ahead);}
// Reversed depth: 1 at 10 cm from the camera and 0 at infinity.
fn project(p:vec3f)->vec4f{
  let q=p-eye(); let w=dot(q,cam.ahead);
  return vec4f((vec2f(dot(q,cam.right),dot(q,cam.up))*view.focal+vec2f(view.centre.x,-view.centre.y)*w)*2.0/view.size,0.1,w);
}
/// Direction of the ray through a pixel; one unit of it is one metre of depth.
fn ray(at:vec4f)->vec3f{let q=(at.xy-view.size/2.0-view.centre)/view.focal; return cam.ahead+cam.right*q.x-cam.up*q.y;}
fn haze(c:vec3f,depth:f32)->vec3f{return mix(HAZE,c,exp(-max(depth-8.0,0.0)*0.014));}
fn lit(c:vec3f,normal:vec3f)->vec3f{return c*(0.42+0.40*max(dot(normal,SUN),0.0)+0.18*normal.y);}
/// The two triangles of a square, as corners from 0 to 1.
fn square(v:u32)->vec2f{return vec2f(f32((0x32u>>(v%6u))&1u),f32((0x2cu>>(v%6u))&1u));}`;
