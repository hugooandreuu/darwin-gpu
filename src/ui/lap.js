// A recorded lap travels in one URL fragment, with no server-side state.
import { LAP } from './duel.js';
import { cleanName, CRC_BYTES, crc32, decoder, encode, encoder, LinkError, MAX_NAME_BYTES } from './link.js';

const PREFIX = 'lap1.';
const DT = 0.02; // seconds per simulation step
const EVERY = 5; // steps between stored positions
const MAX_STEP = 3000;
const MAX_POINTS = Math.ceil(MAX_STEP / EVERY) + 1;
const QUANT = 0.02; // 2 cm per unit, so rounding error stays within 1 cm
const MAX_XZ = 40;
const MAX_Y = 40;
const MAX_XZ_Q = Math.round(MAX_XZ / QUANT);
const MAX_Y_Q = Math.round(MAX_Y / QUANT);
const JUMP = 1.5; // metres between samples: a restart after a crash, not smooth flight
const G = 9.81;
const DRAG = 0.35;
const MIN_SPEED = 0.3; // m/s: below this, keep the previous heading
const ACC_SMOOTH = 0.2;
const HEADER_FIXED = 4 + 2 + 2; // seed + name length + point count
const FIRST_POINT = 6; // three int16 coordinates
const MIN_BYTES = HEADER_FIXED + LAP + FIRST_POINT + 3 + CRC_BYTES;
// Worst case: every crossing delta and zigzag position delta fits in two varint bytes.
const MAX_BYTES = HEADER_FIXED + MAX_NAME_BYTES + LAP * 2 + FIRST_POINT + (MAX_POINTS - 1) * 3 * 2 + CRC_BYTES;
const MAX_TEXT = PREFIX.length + Math.ceil(MAX_BYTES * 4 / 3);

const expectedPoints = (done) => Math.ceil(done / EVERY) + 1;

function checkCrossed(crossed) {
  if (!Array.isArray(crossed) || crossed.length !== LAP) throw new LinkError('damaged');
  let prev = 0;
  for (const step of crossed) {
    if (!Number.isInteger(step) || step <= prev || step > MAX_STEP) throw new LinkError('damaged');
    prev = step;
  }
}

function checkPoint(x, y, z) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new LinkError('damaged');
  if (Math.abs(x) > MAX_XZ || Math.abs(z) > MAX_XZ || y < 0 || y > MAX_Y) throw new LinkError('damaged');
}

function checkQuant(q, axis) {
  if (axis === 1 ? q < 0 || q > MAX_Y_Q : Math.abs(q) > MAX_XZ_Q) throw new LinkError('damaged');
}

function writeVarint(out, value) {
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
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

/** Samples agent `i`'s position every 5 steps from step 0 to cover the last crossing. */
export function lapFrom(states, layout, count, i, crossed) {
  checkCrossed(crossed);
  const { stride, at } = layout;
  const steps = states.byteLength / (count * stride);
  const done = crossed[LAP - 1];
  if (!Number.isInteger(steps) || done >= steps) throw new LinkError('damaged');
  const n = expectedPoints(done);
  const points = new Float32Array(n * 3);
  const last = steps - 1;
  for (let k = 0; k < n; k++) {
    const s = Math.min(k * EVERY, last);
    const pos = new Float32Array(states, (s * count + i) * stride + at.pos, 3);
    points.set(pos, k * 3);
  }
  return points;
}

/**
 * Writes a lap1 fragment without the leading #. After lap1. comes unpadded base64url.
 * Binary record: [uint32 seed, uint16 nameLen, name UTF-8, 8 crossing deltas (varint),
 * uint16 pointCount, first point (3x int16 in 2 cm), per-axis quantised deltas (zigzag varint),
 * CRC-32 of preceding bytes]. Integers are little-endian.
 */
export function writeLap({ seed, name = '', crossed, points } = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new LinkError('damaged');
  checkCrossed(crossed);
  const nameBytes = encoder.encode(cleanName(name));
  if (nameBytes.length > MAX_NAME_BYTES) throw new LinkError('damaged');
  const count = expectedPoints(crossed[LAP - 1]);
  if (!(points instanceof Float32Array) || points.length !== count * 3) throw new LinkError('damaged');

  const quant = new Int16Array(points.length);
  for (let k = 0; k < count; k++) {
    const x = points[k * 3];
    const y = points[k * 3 + 1];
    const z = points[k * 3 + 2];
    checkPoint(x, y, z);
    quant[k * 3] = Math.round(x / QUANT);
    quant[k * 3 + 1] = Math.round(y / QUANT);
    quant[k * 3 + 2] = Math.round(z / QUANT);
  }

  const out = [];
  let prevStep = 0;
  for (const step of crossed) {
    writeVarint(out, step - prevStep);
    prevStep = step;
  }
  const deltas = [];
  for (let k = 1; k < count; k++) {
    for (let a = 0; a < 3; a++) {
      // Differencing quantised values keeps rounding error bounded instead of accumulating.
      deltas.push(quant[k * 3 + a] - quant[(k - 1) * 3 + a]);
    }
  }
  const tail = [];
  for (const dq of deltas) writeVarint(tail, zigzagEncode(dq));

  const end = 4 + 2 + nameBytes.length + out.length + 2 + FIRST_POINT + tail.length;
  const bytes = new Uint8Array(end + CRC_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, seed, true);
  view.setUint16(4, nameBytes.length, true);
  let at = 6;
  bytes.set(nameBytes, at);
  at += nameBytes.length;
  bytes.set(out, at);
  at += out.length;
  view.setUint16(at, count, true);
  at += 2;
  for (let a = 0; a < 3; a++) {
    view.setInt16(at + a * 2, quant[a], true);
  }
  at += FIRST_POINT;
  bytes.set(tail, at);
  view.setUint32(end, crc32(bytes.subarray(0, end)), true);
  return PREFIX + encode(bytes);
}

/** Reads a lap fragment with or without the leading #, or throws LinkError. */
export function readLap(text) {
  if (typeof text !== 'string') throw new LinkError('notChallenge');
  const hash = text.startsWith('#') ? 1 : 0;
  if (!text.startsWith('lap', hash)) throw new LinkError('notChallenge');
  if (text.length > MAX_TEXT + hash) throw new LinkError('damaged');
  const fragment = text.slice(hash);
  if (!fragment.startsWith(PREFIX)) throw new LinkError(/^lap\d+\./.test(fragment) ? 'unknownVersion' : 'notChallenge');
  const payload = fragment.slice(PREFIX.length);
  if (!payload || /[^\w-]/.test(payload) || payload.length % 4 === 1) throw new LinkError('damaged');
  const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (bytes.length < MIN_BYTES || encode(bytes) !== payload) throw new LinkError('damaged');

  const view = new DataView(bytes.buffer);
  const end = bytes.length - CRC_BYTES;
  if (view.getUint32(end, true) !== crc32(bytes.subarray(0, end))) throw new LinkError('damaged');

  const seed = view.getUint32(0, true);
  const nameLength = view.getUint16(4, true);
  if (nameLength > MAX_NAME_BYTES || 6 + nameLength > end) throw new LinkError('damaged');
  let rawName;
  try {
    rawName = decoder.decode(bytes.subarray(6, 6 + nameLength));
  } catch {
    throw new LinkError('damaged');
  }
  const name = cleanName(rawName);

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

function quatFromBasis(m00, m10, m20, m01, m11, m21, m02, m12, m22) {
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
  const len = Math.hypot(x, y, z, w);
  return [x / len, y / len, z / len, w / len];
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
 * Writes `lap` into a recorded flight as agent `i`, reconstructing smooth motion and attitude.
 * Returns a run summary matching `follow()` plus `gone` when the recording outlasts the lap.
 */
export function layLap(states, layout, count, i, lap) {
  const { stride, at } = layout;
  const words = stride / 4;
  const steps = states.byteLength / (count * stride);
  const floats = new Float32Array(states);
  const uints = new Uint32Array(states);
  const { crossed, points } = lap;
  const n = points.length / 3;
  const lastSampleStep = (n - 1) * EVERY;
  const gone = lastSampleStep + 1 < steps ? lastSampleStep + 1 : undefined;
  const active = gone ?? steps;

  const posOff = at.pos / 4;
  const velOff = at.vel / 4;
  const attOff = at.att / 4;
  const spinOff = at.spin / 4;
  const thrustOff = at.thrust / 4;
  const ringOff = at.ring / 4;
  const courseOff = at.course / 4;
  const hueOff = at.hue / 4;

  const course = uints[i * words + courseOff];
  const hue = floats[i * words + hueOff];

  const jumps = new Uint8Array(Math.max(0, n - 1));
  for (let k = 0; k < n - 1; k++) {
    jumps[k] = Math.hypot(
      points[(k + 1) * 3] - points[k * 3],
      points[(k + 1) * 3 + 1] - points[k * 3 + 1],
      points[(k + 1) * 3 + 2] - points[k * 3 + 2],
    ) > JUMP ? 1 : 0;
  }

  let accX = 0;
  let accY = 0;
  let accZ = 0;
  let prevVx = 0;
  let prevVy = 0;
  let prevVz = 0;
  let prevJumped = true;
  let headX = 0;
  let headZ = 1;
  let prevQ = [0, 0, 0, 1];
  let rings = 0;

  for (let s = 0; s < active; s++) {
    const base = (s * count + i) * words;
    let px, py, pz, vx, vy, vz;
    let jumped = false;

    if (n < 2) {
      px = points[0];
      py = points[1];
      pz = points[2];
      vx = vy = vz = 0;
    } else {
      const k = Math.min(Math.floor(s / EVERY), n - 2);
      const t = (s - k * EVERY) / EVERY;
      if (jumps[k]) {
        const pick = t < 0.5 ? k : k + 1;
        px = points[pick * 3];
        py = points[pick * 3 + 1];
        pz = points[pick * 3 + 2];
        vx = vy = vz = 0;
        jumped = true;
      } else {
        const p1x = points[k * 3];
        const p1y = points[k * 3 + 1];
        const p1z = points[k * 3 + 2];
        const p2x = points[(k + 1) * 3];
        const p2y = points[(k + 1) * 3 + 1];
        const p2z = points[(k + 1) * 3 + 2];
        // Reflect at ends and next to jumps so a restart never bends neighbouring segments.
        const noPrev = k === 0 || jumps[k - 1];
        const noNext = k === n - 2 || jumps[k + 1];
        const p0x = noPrev ? 2 * p1x - p2x : points[(k - 1) * 3];
        const p0y = noPrev ? 2 * p1y - p2y : points[(k - 1) * 3 + 1];
        const p0z = noPrev ? 2 * p1z - p2z : points[(k - 1) * 3 + 2];
        const p3x = noNext ? 2 * p2x - p1x : points[(k + 2) * 3];
        const p3y = noNext ? 2 * p2y - p1y : points[(k + 2) * 3 + 1];
        const p3z = noNext ? 2 * p2z - p1z : points[(k + 2) * 3 + 2];
        [px, vx] = catmullRom(p0x, p1x, p2x, p3x, t);
        [py, vy] = catmullRom(p0y, p1y, p2y, p3y, t);
        [pz, vz] = catmullRom(p0z, p1z, p2z, p3z, t);
      }
    }

    if (jumped || prevJumped) {
      accX = accY = accZ = 0;
    } else {
      accX += ((vx - prevVx) / DT - accX) * ACC_SMOOTH;
      accY += ((vy - prevVy) / DT - accY) * ACC_SMOOTH;
      accZ += ((vz - prevVz) / DT - accZ) * ACC_SMOOTH;
    }
    prevVx = vx;
    prevVy = vy;
    prevVz = vz;
    prevJumped = jumped;

    let uyX = accX + DRAG * vx;
    let uyY = accY + DRAG * vy + G;
    let uyZ = accZ + DRAG * vz;
    const uyLen = Math.hypot(uyX, uyY, uyZ);
    if (uyLen < 1e-4) {
      uyX = 0;
      uyY = 1;
      uyZ = 0;
    } else {
      uyX /= uyLen;
      uyY /= uyLen;
      uyZ /= uyLen;
    }

    const hSpeed = Math.hypot(vx, vz);
    if (hSpeed >= MIN_SPEED) {
      headX = vx / hSpeed;
      headZ = vz / hSpeed;
    }
    const dot = headX * uyX + headZ * uyZ;
    let uzX = headX - dot * uyX;
    let uzY = -dot * uyY;
    let uzZ = headZ - dot * uyZ;
    let uzLen = Math.hypot(uzX, uzY, uzZ);
    if (uzLen < 1e-4) {
      // Fallback when up lies nearly along the horizontal heading.
      const fx = Math.abs(uyX) < 0.9 ? 1 : 0;
      const fz = fx ? 0 : 1;
      const fd = fx * uyX + fz * uyZ;
      uzX = fx - fd * uyX;
      uzY = -fd * uyY;
      uzZ = fz - fd * uyZ;
      uzLen = Math.hypot(uzX, uzY, uzZ);
    }
    uzX /= uzLen;
    uzY /= uzLen;
    uzZ /= uzLen;

    // Body axes: x left (y cross z), y up, z ahead.
    const uxX = uyY * uzZ - uyZ * uzY;
    const uxY = uyZ * uzX - uyX * uzZ;
    const uxZ = uyX * uzY - uyY * uzX;
    const q = quatFromBasis(uxX, uxY, uxZ, uyX, uyY, uyZ, uzX, uzY, uzZ);
    if (q[0] * prevQ[0] + q[1] * prevQ[1] + q[2] * prevQ[2] + q[3] * prevQ[3] < 0) {
      q[0] = -q[0];
      q[1] = -q[1];
      q[2] = -q[2];
      q[3] = -q[3];
    }
    prevQ = q;

    while (rings < crossed.length && crossed[rings] <= s) rings++;

    floats[base + posOff] = px;
    floats[base + posOff + 1] = py;
    floats[base + posOff + 2] = pz;
    floats[base + velOff] = vx;
    floats[base + velOff + 1] = vy;
    floats[base + velOff + 2] = vz;
    floats[base + attOff] = q[0];
    floats[base + attOff + 1] = q[1];
    floats[base + attOff + 2] = q[2];
    floats[base + attOff + 3] = q[3];
    floats[base + spinOff] = 0;
    floats[base + spinOff + 1] = 0;
    floats[base + spinOff + 2] = 0;
    floats[base + thrustOff] = 0.5;
    floats[base + hueOff] = hue;
    uints[base + ringOff] = rings;
    uints[base + courseOff] = course;
  }

  if (gone !== undefined) {
    const lastBase = ((gone - 1) * count + i) * words;
    for (let s = gone; s < steps; s++) {
      const base = (s * count + i) * words;
      uints.copyWithin(base, lastBase, lastBase + words);
    }
  }

  return { done: crossed[LAP - 1], out: 0, rings: LAP, crossed: crossed.slice(), gone };
}
