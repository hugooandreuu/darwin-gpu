import test from 'node:test';
import assert from 'node:assert/strict';
import { stateLayout } from '../src/engine/codegen.js';
import { rng } from '../src/engine/rng.js';
import drone from '../src/envs/drone.js';
import { LinkError } from '../src/ui/link.js';
import { lapFrom, layLap, readLap, writeLap } from '../src/ui/lap.js';

const layout = stateLayout(drone.state);
const words = layout.stride / 4;
const fails = (fn, code) => assert.throws(fn, (err) => err instanceof LinkError && err.code === code);
const refuses = (text, code) => fails(() => readLap(text), code);

const makeStates = (steps, count = 1) => new ArrayBuffer(steps * count * layout.stride);
const makeCrossed = (done = 750) => Array.from({ length: 8 }, (_, k) => Math.max(k + 1, Math.round(done * (k + 1) / 8)));
const turn = ([qx, qy, qz, qw], [vx, vy, vz]) => {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
};

function makeCircleLap({ seed = 0x12345678, name = 'Ana', done = 750, radius = 10, height = 4 } = {}) {
  const crossed = makeCrossed(done);
  const n = Math.ceil(done / 5) + 1;
  const points = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const a = (k / (n - 1)) * Math.PI * 2;
    points[k * 3] = Math.cos(a) * radius;
    points[k * 3 + 1] = height + Math.sin(a * 2) * 1.5;
    points[k * 3 + 2] = Math.sin(a) * radius;
  }
  return { seed, name, crossed, points };
}

function encodeVarint(value) {
  const out = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

const decode = (link) => Buffer.from(link.slice(5), 'base64url');
function sign(bytes) {
  const end = bytes.length - 4;
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(0, end)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  bytes.writeUInt32LE(~crc >>> 0, end);
  return 'lap1.' + bytes.toString('base64url');
}

function headerEnd(bytes) {
  let at = 6 + bytes.readUInt16LE(4);
  for (let k = 0; k < 8; k++) {
    while (bytes[at++] & 0x80) {}
  }
  return at;
}

test('round trip preserves seed, cleaned name, crossings and positions within 1.1 cm', () => {
  const name = '<Hugo> \u{1f469}\u200d\u{1f4bb} e\u0301';
  const lap = makeCircleLap({ seed: 0xffffffff, name: name + '\x00\n\u202e', done: 753 });
  const text = writeLap(lap);
  assert.match(text, /^lap1\.[A-Za-z0-9_-]+$/);
  const restored = readLap('#' + text);
  assert.equal(restored.seed, lap.seed);
  assert.equal(restored.name, name);
  assert.deepEqual(restored.crossed, lap.crossed);
  assert.equal(restored.points.length, lap.points.length);
  for (let i = 0; i < lap.points.length; i++) {
    assert.ok(Math.abs(restored.points[i] - lap.points[i]) <= 0.011, `axis error at ${i}: ${Math.abs(restored.points[i] - lap.points[i])}`);
  }
  // Quantised values survive a second round trip identically.
  const second = readLap(writeLap(restored));
  assert.deepEqual(second, restored);

  // Error does not drift across a long lap with fractional steps on every sample.
  const longDone = 3000;
  const longN = Math.ceil(longDone / 5) + 1;
  const drifting = new Float32Array(longN * 3);
  for (let k = 0; k < longN; k++) {
    drifting[k * 3] = Math.sin(k * 0.13) * 39.999;
    drifting[k * 3 + 1] = 20 + Math.cos(k * 0.09) * 19.999;
    drifting[k * 3 + 2] = Math.cos(k * 0.17) * 39.999;
  }
  const back = readLap(writeLap({ seed: 0, crossed: makeCrossed(longDone), points: drifting }));
  assert.equal(back.name, '');
  let maxErr = 0;
  for (let i = 0; i < drifting.length; i++) maxErr = Math.max(maxErr, Math.abs(back.points[i] - drifting[i]));
  assert.ok(maxErr <= 0.011, `max drift error: ${maxErr}`);
});

test('a 15 second lap fits in fewer than 900 characters', (t) => {
  // Fast circuit: radius 12 m with altitude changes (~6 m/s average, peaks faster).
  const lap = makeCircleLap({ name: 'Piloto 1', done: 750, radius: 12, height: 5 });
  const text = writeLap(lap);
  assert.ok(text.length < 900, `expected < 900 chars, got ${text.length}`);
  t.diagnostic(`15 s lap link length: ${text.length}`);

  // Also check a noisier, faster flight (~10 m/s with curvature).
  const noisy = new Float32Array(lap.points.length);
  for (let k = 0; k < noisy.length / 3; k++) {
    const a = (k / 150) * Math.PI * 2;
    noisy[k * 3] = Math.cos(a) * 14 + Math.sin(a * 3) * 4;
    noisy[k * 3 + 1] = 4 + Math.sin(a * 4) * 2.5;
    noisy[k * 3 + 2] = Math.sin(a) * 14 + Math.cos(a * 3) * 4;
  }
  const noisyText = writeLap({ ...lap, points: noisy });
  assert.ok(noisyText.length < 900, `expected noisy 15 s lap < 900 chars, got ${noisyText.length}`);
  t.diagnostic(`15 s fast noisy lap link length: ${noisyText.length}`);
});

test('lapFrom samples agent i every 5 steps up to cover the last crossing', () => {
  const count = 2;
  const crossed = [5, 10, 15, 20, 25, 30, 35, 38];
  const steps = 45;
  const states = makeStates(steps, count);
  const floats = new Float32Array(states);
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < count; i++) {
      const base = (s * count + i) * words + layout.at.pos / 4;
      floats[base] = s + i * 100;
      floats[base + 1] = 2 + s * 0.1;
      floats[base + 2] = -s + i * 50;
    }
  }
  const points = lapFrom(states, layout, count, 1, crossed);
  assert.equal(points.length, 9 * 3); // steps 0, 5, ..., 40 cover crossing 38
  for (let k = 0; k < 9; k++) {
    const s = k * 5;
    assert.equal(points[k * 3], s + 100);
    assert.ok(Math.abs(points[k * 3 + 1] - (2 + s * 0.1)) < 1e-6);
    assert.equal(points[k * 3 + 2], -s + 50);
  }
  fails(() => lapFrom(states, layout, count, 1, makeCrossed(steps)), 'damaged');
  fails(() => lapFrom(states, layout, count, 1, [1, 2, 3]), 'damaged');
});

test('bad lap links throw typed LinkError even with a valid checksum', () => {
  const lap = makeCircleLap({ done: 40, name: 'X' });
  const link = writeLap(lap);
  const changed = (change) => {
    const bytes = decode(link);
    change(bytes);
    return sign(bytes);
  };

  for (const text of ['', '#', '#about', 'dg1.AAAA', null, 42, { toString() { throw new Error(); } }]) {
    refuses(text, 'notChallenge');
  }
  refuses('lap2.' + link.slice(5), 'unknownVersion');
  refuses('lap99.' + link.slice(5), 'unknownVersion');
  refuses('lap.' + link.slice(5), 'notChallenge');

  for (const text of ['lap1.', 'lap1.a', 'lap1.a\n', 'lap1.%%%=', link + '=', link.slice(0, -3), 'lap1.' + 'A'.repeat(10_000)]) {
    refuses(text, 'damaged');
  }
  // Flip non-zero padding bit in base64url when length is not a multiple of 4.
  const padded = link.length % 4 !== 0 ? link.slice(0, -1) + (link.at(-1) === 'A' ? 'B' : 'A') : link + 'A';
  refuses(padded, 'damaged');

  // Bad name length and invalid UTF-8.
  refuses(changed((b) => b.writeUInt16LE(769, 4)), 'damaged');
  refuses(changed((b) => { b[6] = 0xff; }), 'damaged');
  assert.equal(readLap(changed((b) => { b[6] = 0x0a; })).name, '');

  // Bad crossings: duplicate (delta = 0), over-limit (> 3000), overlong varint.
  refuses(changed((b) => { b[7] = 0; }), 'damaged');
  refuses(changed((b) => {
    const over = encodeVarint(3001);
    b[7] = over[0];
    b[8] = over[1];
  }), 'damaged');
  {
    const b = decode(link);
    const out = Buffer.concat([b.subarray(0, 7), Buffer.from([0x80, 0x00]), b.subarray(8)]);
    refuses(sign(out), 'damaged');
  }
  // 3-byte varint in crossings.
  {
    const b = decode(link);
    const out = Buffer.concat([b.subarray(0, 7), Buffer.from([0x80, 0x80, 0x01]), b.subarray(8)]);
    refuses(sign(out), 'damaged');
  }

  // Wrong point count (too few / too many).
  refuses(changed((b) => {
    const at = headerEnd(b);
    b.writeUInt16LE(b.readUInt16LE(at) - 1, at);
  }), 'damaged');
  refuses(changed((b) => {
    const at = headerEnd(b);
    b.writeUInt16LE(b.readUInt16LE(at) + 1, at);
  }), 'damaged');

  // First point out of bounds (x > 40, x < -40, y < 0, y > 40, z > 40).
  for (const [offset, val] of [[0, 2001], [0, -2001], [2, -1], [2, 2001], [4, 2001]]) {
    refuses(changed((b) => {
      const at = headerEnd(b) + 2 + offset;
      b.writeInt16LE(val, at);
    }), 'damaged');
  }

  // Delta pushing a subsequent point out of bounds.
  {
    const b = decode(link);
    const at = headerEnd(b) + 2;
    b.writeInt16LE(2000, at); // x = 40 m
    // First delta for x is positive (+2) -> 2001 -> out of bounds.
    const raw = Buffer.concat([b.subarray(0, at + 6), Buffer.from([4]), b.subarray(at + 7)]);
    refuses(sign(raw), 'damaged');
  }

  // Trailing byte before CRC.
  {
    const b = decode(link);
    const extra = Buffer.concat([b.subarray(0, -4), Buffer.from([0]), b.subarray(-4)]);
    refuses(sign(extra), 'damaged');
  }
  // Truncated delta (varint with continuation bit set right before CRC).
  {
    const b = decode(link);
    b[b.length - 5] = 0x80;
    refuses(sign(b), 'damaged');
  }
  // Overlong varint in delta.
  {
    const b = decode(link);
    const at = headerEnd(b) + 2 + 6;
    const out = Buffer.concat([b.subarray(0, at), Buffer.from([0x80, 0x00]), b.subarray(at + 1)]);
    refuses(sign(out), 'damaged');
  }
  // Single-character flips.
  for (let i = 0; i < link.length; i++) {
    const flipped = link.slice(0, i) + (link[i] === 'A' ? 'B' : 'A') + link.slice(i + 1);
    assert.throws(() => readLap(flipped), LinkError);
  }
  // Random junk.
  const random = rng(987654);
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
  for (let i = 0; i < 1000; i++) {
    const size = Math.floor(random() * 400);
    const payload = Array.from({ length: size }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
    refuses('lap1.' + payload, 'damaged');
  }

  // writeLap validation.
  for (const seed of [-1, 0x100000000, 1.5, '1']) fails(() => writeLap({ ...lap, seed }), 'damaged');
  fails(() => writeLap({ ...lap, name: 'x'.repeat(25) }), 'damaged');
  fails(() => writeLap({ ...lap, crossed: [1, 2, 3, 4, 5, 6, 7, 7] }), 'damaged');
  fails(() => writeLap({ ...lap, crossed: makeCrossed(3001) }), 'damaged');
  fails(() => writeLap({ ...lap, points: lap.points.subarray(0, -3) }), 'damaged');
  const badY = new Float32Array(lap.points);
  badY[1] = -0.5;
  fails(() => writeLap({ ...lap, points: badY }), 'damaged');
  const badX = new Float32Array(lap.points);
  badX[0] = 40.5;
  fails(() => writeLap({ ...lap, points: badX }), 'damaged');
  const nanP = new Float32Array(lap.points);
  nanP[2] = NaN;
  fails(() => writeLap({ ...lap, points: nanP }), 'damaged');
});

test('layLap passes through points, outputs unit quaternions, ring counts, course/hue and repeats after gone', () => {
  const done = 43;
  const lap = makeCircleLap({ done, radius: 8, height: 4 });
  const count = 2;
  const steps = 60;
  const states = makeStates(steps, count);
  const floats = new Float32Array(states);
  const uints = new Uint32Array(states);

  // Set course and hue for agent 1 at step 0; leave agent 0 with sentinel values.
  uints[words + layout.at.course / 4] = 424242;
  floats[words + layout.at.hue / 4] = 0.75;
  uints[layout.at.course / 4] = 99;

  const run = layLap(states, layout, count, 1, lap);
  const n = lap.points.length / 3; // 10 points -> steps 0..45
  assert.deepEqual(run, { done, out: 0, rings: 8, crossed: lap.crossed, gone: 46 });

  for (let k = 0; k < n; k++) {
    const s = k * 5;
    const base = (s * count + 1) * words + layout.at.pos / 4;
    assert.ok(Math.abs(floats[base] - lap.points[k * 3]) < 1e-5);
    assert.ok(Math.abs(floats[base + 1] - lap.points[k * 3 + 1]) < 1e-5);
    assert.ok(Math.abs(floats[base + 2] - lap.points[k * 3 + 2]) < 1e-5);
  }

  for (let s = 0; s < steps; s++) {
    const base = (s * count + 1) * words;
    const q = [
      floats[base + layout.at.att / 4],
      floats[base + layout.at.att / 4 + 1],
      floats[base + layout.at.att / 4 + 2],
      floats[base + layout.at.att / 4 + 3],
    ];
    assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-5, `non-unit quaternion at step ${s}`);
    const expectedRings = lap.crossed.filter((c) => c <= Math.min(s, 45)).length;
    assert.equal(uints[base + layout.at.ring / 4], expectedRings);
    assert.equal(uints[base + layout.at.course / 4], 424242);
    assert.equal(floats[base + layout.at.hue / 4], 0.75);
    assert.equal(floats[base + layout.at.thrust / 4], 0.5);
    assert.equal(floats[base + layout.at.spin / 4], 0);
    assert.equal(floats[base + layout.at.spin / 4 + 1], 0);
    assert.equal(floats[base + layout.at.spin / 4 + 2], 0);
  }

  // From gone on, state repeats step gone - 1 verbatim.
  const lastBase = (45 * count + 1) * words;
  for (let s = 46; s < steps; s++) {
    const base = (s * count + 1) * words;
    assert.deepEqual(uints.subarray(base, base + words), uints.subarray(lastBase, lastBase + words));
  }
  // Agent 0 untouched.
  assert.equal(uints[layout.at.course / 4], 99);

  // When states stops inside the lap, gone is undefined.
  const shortRun = layLap(makeStates(46, 1), layout, 1, 0, lap);
  assert.equal(shortRun.gone, undefined);
});

test('layLap handles crash jumps without curving across them and keeps velocity zero', () => {
  const crossed = makeCrossed(25);
  // 6 points: 0->1->2 moves gently, 2->3 jumps 10 m, 3->4->5 moves gently.
  const points = new Float32Array([
    0, 3, 0,
    0, 3, 0.5,
    0, 3, 1.0,
    10, 3, 0,
    10, 3, 0.5,
    10, 3, 1.0,
  ]);
  const states = makeStates(26, 1);
  const floats = new Float32Array(states);
  layLap(states, layout, 1, 0, { seed: 1, name: '', crossed, points });

  // During jump segment (steps 10..14): hold point 2 until halfway (t < 0.5 -> steps 10, 11, 12), then jump to point 3 (13, 14).
  for (const s of [10, 11, 12, 13, 14]) {
    const base = s * words;
    const expectedX = s < 13 ? 0 : 10;
    assert.equal(floats[base + layout.at.pos / 4], expectedX);
    assert.equal(floats[base + layout.at.vel / 4], 0);
    assert.equal(floats[base + layout.at.vel / 4 + 1], 0);
    assert.equal(floats[base + layout.at.vel / 4 + 2], 0);
  }
  // Segment before jump stays near x = 0 instead of curving toward x = 10.
  for (let s = 0; s < 10; s++) {
    assert.ok(Math.abs(floats[s * words + layout.at.pos / 4]) < 1e-5);
  }
  // Segment after jump stays near x = 10 instead of pulling from x = 0.
  for (let s = 15; s <= 25; s++) {
    assert.ok(Math.abs(floats[s * words + layout.at.pos / 4] - 10) < 1e-5);
  }
});

test('layLap keeps up axis pointing up and forward aligned during straight level flight', () => {
  const crossed = makeCrossed(25);
  const n = Math.ceil(25 / 5) + 1;
  const points = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    points[k * 3] = 0;
    points[k * 3 + 1] = 4;
    points[k * 3 + 2] = k * 0.5; // 5 m/s straight along +Z
  }
  const states = makeStates(26, 1);
  const floats = new Float32Array(states);
  layLap(states, layout, 1, 0, { seed: 1, name: '', crossed, points });

  for (let s = 0; s <= 25; s++) {
    const base = s * words;
    const q = [
      floats[base + layout.at.att / 4],
      floats[base + layout.at.att / 4 + 1],
      floats[base + layout.at.att / 4 + 2],
      floats[base + layout.at.att / 4 + 3],
    ];
    const up = turn(q, [0, 1, 0]);
    const ahead = turn(q, [0, 0, 1]);
    assert.ok(up[1] > 0.95, `up.y too low at step ${s}: ${up[1]}`);
    assert.ok(ahead[2] > 0.95, `ahead.z too low at step ${s}: ${ahead[2]}`);
    assert.ok(Math.abs(floats[base + layout.at.vel / 4 + 2] - 5) < 1e-4);
  }
});
