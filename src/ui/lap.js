// A recorded lap travels in one URL fragment, with no server-side state.
import { varint } from '../engine/onnx.js';
import { LAP } from './duel.js';
import { LinkError, MAX_NAME_BYTES, nameBytes, openLink, readName, sealLink } from './link.js';
import { backAt, circuit, courseOf, cross, dot, DRAG, DT, G, unitOf, WAIT } from './pilot.js';

const KIND = 'lap';
const EVERY = 5; // steps between stored positions
const MAX_STEP = 3000;
const MAX_POINTS = Math.ceil(MAX_STEP / EVERY) + 1;
const QUANT = 0.02; // 2 cm per unit, so rounding error stays within 1 cm
const MAX_Q = 2000; // units from the centre, and above the ground: 40 m
const JUMP = 1.1; // metres between samples: a restart after a crash, not smooth flight, which never goes over 0.95
const START = 1.5; // metres from the middle of the start, at most
const NEAR = 0.05; // metres: the same place, after rounding
const HOLE = 1.3; // metres from the centre of a ring at the step that crosses it: its hole, and what is lost between samples
const TURNED = 0.2; // metres that it may be going back by the sample after a ring, if it turns around as it crosses
const MIN_SPEED = 0.3; // m/s: below this, keep the previous heading
const ACC_SMOOTH = 0.2;
const HEADER_FIXED = 4 + 2 + 2; // seed + name length + point count
const FIRST_POINT = 6; // three int16 coordinates
// Worst case: every crossing delta and zigzag position delta fits in two varint bytes.
const MAX_BYTES = HEADER_FIXED + MAX_NAME_BYTES + LAP * 2 + FIRST_POINT + (MAX_POINTS - 1) * 3 * 2 + 4;

const expectedPoints = (done) => Math.ceil(done / EVERY) + 1;

function checkCrossed(crossed) {
  if (!Array.isArray(crossed) || crossed.length !== LAP) throw new LinkError('damaged');
  let prev = 0;
  for (const step of crossed) {
    if (!Number.isInteger(step) || step <= prev || step > MAX_STEP) throw new LinkError('damaged');
    prev = step;
  }
}

function checkQuant(q, axis) {
  if (!(q >= (axis === 1 ? 0 : -MAX_Q) && q <= MAX_Q)) throw new LinkError('damaged');
}

function readVarint(bytes, state, end) {
  let value = 0;
  let shift = 0;
  while (true) {
    if (state.at >= end || shift > 7) throw new LinkError('damaged');
    const byte = bytes[state.at++];
    value |= (byte & 0x7f) << shift;
    if (!(byte & 0x80)) {
      if (shift > 0 && byte === 0) throw new LinkError('damaged'); // reject overlong encoding
      return value;
    }
    shift += 7;
  }
}

const zigzagEncode = (n) => ((n << 1) ^ (n >> 31)) >>> 0;
const zigzagDecode = (u) => (u >>> 1) ^ -(u & 1);

/** Agent `i`'s position every 5 steps, from step 0 until the last crossing is covered. */
export function lapFrom(states, { stride, at }, count, i, crossed) {
  const points = new Float32Array(expectedPoints(crossed[LAP - 1]) * 3);
  for (let k = 0; k < points.length / 3; k++) {
    points.set(new Float32Array(states, (k * EVERY * count + i) * stride + at.pos, 3), k * 3);
  }
  return points;
}

/**
 * Writes a lap1 fragment without the leading #. After lap1. comes unpadded base64url.
 * Binary record: [uint32 seed, uint16 nameLen, name UTF-8, 8 crossing deltas (varint),
 * uint16 pointCount, first point (3x int16 in 2 cm), per-axis quantised deltas (zigzag varint),
 * CRC-32 of preceding bytes]. Integers are little-endian.
 */
export function writeLap({ seed, name = '', crossed, points }) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new LinkError('damaged');
  checkCrossed(crossed);
  const title = nameBytes(name);
  const count = expectedPoints(crossed[LAP - 1]);
  if (!(points instanceof Float32Array) || points.length !== count * 3) throw new LinkError('damaged');

  const quant = Array.from(points, (v) => Math.round(v / QUANT));
  quant.forEach((q, n) => checkQuant(q, n % 3));

  const steps = crossed.flatMap((step, k) => varint(step - (crossed[k - 1] ?? 0)));
  // Differencing quantised values keeps rounding error bounded instead of accumulating.
  const tail = quant.slice(3).flatMap((q, n) => varint(zigzagEncode(q - quant[n])));

  const end = HEADER_FIXED + title.length + steps.length + FIRST_POINT + tail.length;
  const bytes = new Uint8Array(end + 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, seed, true);
  view.setUint16(4, title.length, true);
  bytes.set(title, 6);
  let at = 6 + title.length;
  bytes.set(steps, at);
  at += steps.length;
  view.setUint16(at, count, true);
  at += 2;
  for (let a = 0; a < 3; a++) view.setInt16(at + a * 2, quant[a], true);
  bytes.set(tail, at + FIRST_POINT);
  return sealLink(KIND, bytes);
}

/** Reads a lap fragment without its leading #, or throws LinkError. */
export function readLap(text) {
  const { bytes, view, end } = openLink(text, KIND, MAX_BYTES);
  if (end < HEADER_FIXED) throw new LinkError('damaged');
  const seed = view.getUint32(0, true);
  const nameLength = view.getUint16(4, true);
  if (6 + nameLength > end) throw new LinkError('damaged');
  const name = readName(bytes.subarray(6, 6 + nameLength));

  const state = { at: 6 + nameLength };
  const crossed = [];
  let prevStep = 0;
  for (let k = 0; k < LAP; k++) {
    const delta = readVarint(bytes, state, end);
    const step = prevStep + delta;
    if (delta < 1 || step > MAX_STEP) throw new LinkError('damaged');
    crossed.push(step);
    prevStep = step;
  }

  if (state.at + 2 + FIRST_POINT > end) throw new LinkError('damaged');
  const count = view.getUint16(state.at, true);
  state.at += 2;
  if (count !== expectedPoints(crossed[LAP - 1])) throw new LinkError('damaged');

  const q = [
    view.getInt16(state.at, true),
    view.getInt16(state.at + 2, true),
    view.getInt16(state.at + 4, true),
  ];
  state.at += FIRST_POINT;

  const points = new Float32Array(count * 3);
  for (let a = 0; a < 3; a++) {
    checkQuant(q[a], a);
    points[a] = q[a] * QUANT;
  }
  for (let k = 1; k < count; k++) {
    for (let a = 0; a < 3; a++) {
      q[a] += zigzagDecode(readVarint(bytes, state, end));
      checkQuant(q[a], a);
      points[k * 3 + a] = q[a] * QUANT;
    }
  }
  if (state.at !== end) throw new LinkError('damaged');
  return { seed, name, crossed, points };
}

/**
 * Whether a drone could have flown this lap: it starts where its circuit does, never needs more push than a drone has,
 * crosses each ring when it says, and after a crash it waits at the last one. A lap put together with care still passes:
 * only flying it again, order by order, would tell.
 */
export function possible({ seed, crossed, points }) {
  const rings = circuit(courseOf(seed));
  const point = (k) => points.subarray(Math.max(k, 0) * 3, Math.max(k, 0) * 3 + 3); // before the start, it is still
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const n = points.length / 3;
  const [{ at, axis }] = rings;
  if (apart(point(0), at.map((v, k) => v - 5 * axis[k])) > START) return false;

  // After which points it went back to the last ring, however near it was, and waited there.
  const back = Array.from({ length: n - 1 }, (_, k) => {
    const past = crossed.filter((step) => step <= k * EVERY).length;
    if (apart(point(k + 1), past ? backAt(rings[past - 1]) : point(0)) > NEAR) return false;
    for (let later = k + 2; later <= k + WAIT / EVERY && later < n; later++) if (apart(point(later), point(k + 1)) > NEAR) return false;
    return true;
  });
  for (let k = 0; k + 1 < n; k++) if (!back[k] && apart(point(k), point(k + 1)) > JUMP) return false;

  // What moves a drone is its weight, the air and the push from its back, which is at most twice its weight.
  for (const far of [1, 2]) {
    const time = far * EVERY * DT;
    const most = 2 * G + (2 * QUANT * Math.sqrt(3)) / time ** 2 + 3 * time + 0.1; // with the rounding of three points, and the air between them
    for (let k = 0; k + far < n; k++) {
      if (back.slice(Math.max(k - far, 0), k + far).includes(true)) continue;
      const [a, b, c] = [point(k - far), point(k), point(k + far)];
      const push = [0, G, 0].map((g, d) => (a[d] - 2 * b[d] + c[d]) / time ** 2 + g + (DRAG * (c[d] - a[d])) / (2 * time));
      if (!(Math.hypot(...push) <= most)) return false;
    }
  }
  return crossed.every((step, ring) => {
    const k = Math.ceil(step / EVERY) - 1;
    const [a, b] = [point(k), point(k + 1)];
    const off = rings[ring].at.map((v, c) => a[c] + (b[c] - a[c]) * (step / EVERY - k) - v);
    const forward = dot(b, rings[ring].axis) - dot(a, rings[ring].axis);
    return Math.abs(dot(off, rings[ring].axis)) < 0.3 && Math.hypot(...off) < HOLE && forward > -TURNED;
  });
}

function quatFromBasis([m00, m10, m20], [m01, m11, m21], [m02, m12, m22]) {
  const trace = m00 + m11 + m22;
  let x, y, z, w;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return unitOf([x, y, z, w]);
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const pos = 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
  const dPos = 0.5 * (
    (-p0 + p2) +
    2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * t +
    3 * (-p0 + 3 * p1 - 3 * p2 + p3) * t2
  );
  return [pos, dPos / (EVERY * DT)];
}

/**
 * Writes `lap` into a recorded flight as agent `i`, reconstructing smooth motion and attitude. From the step `gone` on
 * there is no lap left, and the recording keeps what it had. Returns a run like those of `follow()`.
 */
export function layLap(states, { stride, at }, count, i, { crossed, points }) {
  const words = stride / 4;
  const floats = new Float32Array(states);
  const uints = new Uint32Array(states);
  const n = points.length / 3;
  const gone = (n - 1) * EVERY + 1;
  const course = uints[i * words + at.course / 4];
  const hue = floats[i * words + at.hue / 4];

  const point = (k) => points.subarray(k * 3, k * 3 + 3);
  const beyond = (a, b) => [0, 1, 2].map((c) => 2 * a[c] - b[c]);
  // Whether the drone went back to a ring between a point and the next one. The ends count as such.
  const jumps = (k) => k < 0 || k > n - 2 || Math.hypot(...[0, 1, 2].map((c) => point(k + 1)[c] - point(k)[c])) > JUMP;

  let acc = [0, 0, 0];
  let before = null; // the velocity one step ago, unless it has just jumped
  let head = [0, 0, 1];
  let last = [0, 0, 0, 1];
  let rings = 0;

  for (let s = 0; s < gone; s++) {
    const k = Math.min(Math.floor(s / EVERY), n - 2);
    const t = (s - k * EVERY) / EVERY;
    const [a, b] = [point(k), point(k + 1)];
    const jumped = jumps(k);
    let pos = t < 0.5 ? a : b;
    let vel = [0, 0, 0];
    if (!jumped) {
      // Reflect at the ends and next to jumps, so a restart never bends the segments beside it.
      const p0 = jumps(k - 1) ? beyond(a, b) : point(k - 1);
      const p3 = jumps(k + 1) ? beyond(b, a) : point(k + 2);
      const curve = [0, 1, 2].map((c) => catmullRom(p0[c], a[c], b[c], p3[c], t));
      pos = curve.map(([p]) => p);
      vel = curve.map(([, v]) => v);
    }
    acc = jumped || !before ? [0, 0, 0] : acc.map((v, c) => v + ((vel[c] - before[c]) / DT - v) * ACC_SMOOTH);
    before = jumped ? null : vel;

    // It pushes from its back against its weight and the air, and it looks where it goes.
    const up = unitOf([acc[0] + DRAG * vel[0], acc[1] + DRAG * vel[1] + G, acc[2] + DRAG * vel[2]]);
    if (Math.hypot(vel[0], vel[2]) >= MIN_SPEED) head = unitOf([vel[0], 0, vel[2]]);
    const level = (v) => v.map((c, axis) => c - dot(v, up) * up[axis]);
    let front = level(head);
    if (Math.hypot(...front) < 1e-4) front = level(Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
    front = unitOf(front);
    let att = quatFromBasis(cross(up, front), up, front);
    if (att.reduce((sum, v, c) => sum + v * last[c], 0) < 0) att = att.map((v) => -v);
    last = att;
    while (crossed[rings] <= s) rings++;

    const base = (s * count + i) * words;
    const put = (field, ...values) => floats.set(values, base + at[field] / 4);
    put('pos', ...pos);
    put('vel', ...vel);
    put('att', ...att);
    put('spin', 0, 0, 0);
    put('thrust', 0.5);
    put('hue', hue);
    uints[base + at.ring / 4] = rings;
    uints[base + at.course / 4] = course;
  }
  return { done: crossed[LAP - 1], out: 0, rings: LAP, crossed, gone };
}
