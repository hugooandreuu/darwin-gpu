import test from 'node:test';
import assert from 'node:assert/strict';
import { stateLayout } from '../src/engine/codegen.js';
import { rng } from '../src/engine/rng.js';
import drone from '../src/envs/drone.js';
import { LinkError } from '../src/ui/link.js';
import { circuit, courseOf, turned } from '../src/ui/pilot.js';
import { alphabet, changesOfOneCharacter, decode, fails, LONG_NAME, sign as signed } from './links.mjs';
import { lapFrom, layLap, possible, readLap, writeLap } from '../src/ui/lap.js';
import { pointing } from './flying.mjs';

// It crosses its first ring at the step 96 and turns around at once.
const TURNS_BACK = 'lap1.LAAAAAAAYIYFSnx4aVptEgHUAWoA2f4ABAIABAgCAhAGAhgGABwIACAKACQIASQKACYIACYGAigAACYFAiYLACQTAiAZABodAhQhAA4hAgYjAAMhBAsdChUbEhkZFhsZGh0XHh0XIB8XIiEXJB8XJCEXJiEVJiMXJiEXKCEVJiMXKCEXJiEVKCMXKCEXKCMVKCHCBMcFwgUAAAAAAAAAAAAAAAAABAABDAYDFAoHGBQJGhgLHh4NICANIiINIiINJiQPJCYPJiQNJiYPJiYPKCYPKCgPJiYPKCYPKCYPKCgPKCaKAqkFhQUAAAAAAAAAAAAAAAAAAAAABgIBDgQFFA4HGBQJHBoLHh4NICANIiINJCQPJCQNJiQPJiYPJiYPJiYPKCYPJiYPKCgPKCYPKCYPKCgPKCaOArEFjQUAAAAAAAAAAAAAAAAAAAAACAIBEAYFFBAJGhYJHBoNHh4LIiANIiQPJCINJCQPJiYPJiYPJiYNJiYPKCYPJiYPKCgPKCYPKCYPKCgPKCaQArkFlQUAAAAAAAAAAAAAAAAAAAAACgIDEgoFFhAJGhYLHBwLHh4NHiANGiINGiQNFCIPECYNDCQPCCYPBCYPAiYPASgPASYPAygPBSYPBSYPAygPBSYPASgRAiYRBCYXBiIZCB4dCBgfCBQjBhAlBgwlBAgnBAQnAgEnAgMlAgclAAsjABEfAxUfBRUhAxchBRMjBRElBQsnBQsnAwcnAwcnAQUpAQMpAAMpAAMnAAEpAAEpAgApAAApAgApAAApAgApAgIpAAIpAAIpAQInBQIpCQAnDQMnEQkjFw0fGREbHRcTHxsNHR8FHSECGyMIFSUKESMQDSMQByMUAyEWACMWAh8aBCEaBh0cBh8cBhseCB0gCBkiDhciEhkeEhkcEhsaEB8WDh8UDiMSCCMSCCMOBCcOBCUMACcKACcMAScIAykKAScIAykGASkGAycGASkEAikEDCsEEikIGCcMHCUSHB8WGh0cGBkeFBUgEhEkDA8mCAkmBgcoAgUoAQAqAQIoAwQoAwgoBQwkCxAkDxIiExQkGRYiGxYiHxggHxoiIRgiHxoiGxoiFxwiERogDRoiCRogBRogARogABwiAhogBhogBBwgCBp72Xb0';

const layout = stateLayout(drone.state);
const words = layout.stride / 4;
const sign = (bytes) => signed('lap1.', bytes);
const refuses = (text, code) => fails(() => readLap(text), code);

const makeStates = (steps, count = 1) => new ArrayBuffer(steps * count * layout.stride);
const makeCrossed = (done = 750) => Array.from({ length: 8 }, (_, k) => Math.max(k + 1, Math.round(done * (k + 1) / 8)));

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

/** The bytes of a lap put together by hand, valid unless told otherwise, so that a test can break one rule and no other. */
function record({ steps = [1, 1, 1, 1, 1, 1, 1, 1], count = 3, first = [0, 0, 0], deltas = Array(6).fill(0) } = {}) {
  const head = Buffer.alloc(6);
  const middle = Buffer.alloc(8);
  [count, ...first].forEach((v, k) => middle.writeInt16LE(v, k * 2));
  return sign(Buffer.concat([head, Buffer.from(steps), middle, Buffer.from(deltas), Buffer.alloc(4)]));
}

test('round trip preserves seed, cleaned name, crossings and positions within 1.1 cm', () => {
  const name = '<Hugo> \u{1f469}\u200d\u{1f4bb} e\u0301';
  const lap = makeCircleLap({ seed: 0xffffffff, name: name + '\x00\n\u202e', done: 753 });
  const text = writeLap(lap);
  assert.match(text, /^lap1\.[A-Za-z0-9_-]+$/);
  const restored = readLap(text);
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

test('a 15 second lap fits in fewer than 900 characters', () => {
  // Fast circuit: radius 12 m with altitude changes (~6 m/s average, peaks faster).
  const lap = makeCircleLap({ name: 'Piloto 1', done: 750, radius: 12, height: 5 });
  const text = writeLap(lap);
  assert.ok(text.length < 900, `expected < 900 chars, got ${text.length}`);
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
});

test('bad lap links throw typed LinkError even with a valid checksum', () => {
  const lap = makeCircleLap({ done: 40, name: 'X' });
  const link = writeLap(lap);
  const changed = (change) => {
    const bytes = decode(link);
    change(bytes);
    return sign(bytes);
  };

  for (const text of ['', '#about', 'dg1.AAAA']) {
    refuses(text, 'notChallenge');
  }
  refuses('lap2.' + link.slice(5), 'unknownVersion');
  refuses('lap99.' + link.slice(5), 'unknownVersion');
  refuses('lap.' + link.slice(5), 'notChallenge');

  for (const text of ['lap1.', 'lap1.a', 'lap1.a\n', 'lap1.%%%=', link + '=', link.slice(0, -3), 'lap1.' + 'A'.repeat(10_000)]) {
    refuses(text, 'damaged');
  }
  // The same bytes written another way: the last character carries padding bits, which have to be zero.
  const padded = record({ deltas: [0, 0, 0, 0, 0, 0] });
  assert.notEqual(padded.slice(5).length % 4, 0);
  const twin = padded.slice(0, -1) + alphabet[alphabet.indexOf(padded.at(-1)) + 1];
  assert.deepEqual(decode(twin), decode(padded));
  refuses(twin, 'damaged');

  // Bad name length and invalid UTF-8.
  const named = (name) => {
    const b = Buffer.concat([decode(link).subarray(0, 6), Buffer.from(name), decode(link).subarray(7)]);
    b.writeUInt16LE(Buffer.byteLength(name), 4);
    return sign(b);
  };
  assert.equal(readLap(named('Ana')).name, 'Ana');
  refuses(named(LONG_NAME), 'damaged');
  refuses(changed((b) => { b[6] = 0xff; }), 'damaged');
  assert.equal(readLap(changed((b) => { b[6] = 0x0a; })).name, '');

  // Crossings: two at once, one past the limit, and numbers written with more bytes than they need.
  assert.deepEqual(readLap(record()).crossed, [1, 2, 3, 4, 5, 6, 7, 8]);
  refuses(record({ steps: [1, 0, 1, 1, 1, 1, 1, 2] }), 'damaged');
  const long = (last) => record({ steps: [1, 1, 1, 1, 1, 1, 1, last & 0x7f | 0x80, last >> 7], count: 601, deltas: Array(1800).fill(0) });
  assert.equal(readLap(long(2993)).crossed[7], 3000);
  refuses(record({ steps: [1, 1, 1, 1, 1, 1, 1, 0xb2, 0x17], count: 602, deltas: Array(1803).fill(0) }), 'damaged'); // 3001
  refuses(record({ steps: [0x81, 0, 1, 1, 1, 1, 1, 1, 1] }), 'damaged');
  refuses(record({ steps: [1, 1, 1, 1, 1, 1, 1, 0x80, 0x80, 0x80, 0x80, 0x80, 1], deltas: Array(9).fill(0), count: 4 }), 'damaged'); // 1 << 35 is 8 in 32 bits

  // Points: one fewer and one more than the crossings ask for.
  refuses(record({ count: 2, deltas: [0, 0, 0] }), 'damaged');
  refuses(record({ count: 4, deltas: Array(9).fill(0) }), 'damaged');

  // Out of bounds at the first point and back inside at the second, and the other way round. A delta of 1 is written 2, and -1 is 1.
  for (const [axis, edge, out] of [[0, 2000, 1], [0, -2000, -1], [1, 0, -1], [1, 2000, 1], [2, 2000, 1], [2, -2000, -1]]) {
    const at = (value) => [0, 0, 0].with(axis, value);
    const [away, back] = out > 0 ? [2, 1] : [1, 2];
    assert.ok(readLap(record({ first: at(edge) })));
    refuses(record({ first: at(edge + out), deltas: [...at(back), 0, 0, 0] }), 'damaged');
    refuses(record({ first: at(edge), deltas: [...at(away), ...at(back)] }), 'damaged');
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
  // Single-character flips.
  for (const changed of changesOfOneCharacter(link)) assert.throws(() => readLap(changed), LinkError);
  // Random junk.
  const random = rng(987654);
  for (let i = 0; i < 1000; i++) {
    const size = Math.floor(random() * 400);
    const payload = Array.from({ length: size }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
    refuses('lap1.' + payload, 'damaged');
  }

  // writeLap validation.
  for (const seed of [-1, 0x100000000, 1.5, '1']) fails(() => writeLap({ ...lap, seed }), 'damaged');
  fails(() => writeLap({ ...lap, name: 'x'.repeat(25) }), 'damaged');
  fails(() => writeLap({ ...lap, crossed: [1, 2, 3, 4, 5, 6, 40, 40] }), 'damaged');
  fails(() => writeLap({ ...lap, crossed: makeCrossed(3001), points: new Float32Array(602 * 3) }), 'damaged');
  fails(() => writeLap({ ...lap, points: new Float32Array([...lap.points, 0, 1, 0]) }), 'damaged');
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

test('layLap passes through points, outputs unit quaternions, ring counts, course/hue, and leaves the rest alone', () => {
  const done = 43;
  const lap = makeCircleLap({ done, radius: 8, height: 4 });
  const count = 2;
  const steps = 60;
  const states = makeStates(steps, count);
  const floats = new Float32Array(states);
  const uints = new Uint32Array(states);

  // Set course and hue for agent 1 at step 0.
  uints[words + layout.at.course / 4] = 424242;
  floats[words + layout.at.hue / 4] = 0.75;
  const sentinel = 99;
  for (let s = 0; s < steps; s++) uints.fill(sentinel, s * count * words, (s * count + 1) * words);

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

  for (let s = 0; s < run.gone; s++) {
    const base = (s * count + 1) * words;
    const q = [
      floats[base + layout.at.att / 4],
      floats[base + layout.at.att / 4 + 1],
      floats[base + layout.at.att / 4 + 2],
      floats[base + layout.at.att / 4 + 3],
    ];
    assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-5, `non-unit quaternion at step ${s}`);
    const expectedRings = lap.crossed.filter((c) => c <= s).length;
    assert.equal(uints[base + layout.at.ring / 4], expectedRings);
    assert.equal(uints[base + layout.at.course / 4], 424242);
    assert.equal(floats[base + layout.at.hue / 4], 0.75);
    assert.equal(floats[base + layout.at.thrust / 4], 0.5);
    assert.equal(floats[base + layout.at.spin / 4], 0);
    assert.equal(floats[base + layout.at.spin / 4 + 1], 0);
    assert.equal(floats[base + layout.at.spin / 4 + 2], 0);
  }

  // The other agent, and what was there once the lap is over, stay as they were.
  for (let s = 0; s < steps; s++) assert.ok(uints.subarray(s * count * words, (s * count + 1) * words).every((v) => v === sentinel));
  for (let s = run.gone; s < steps; s++) assert.ok(uints.subarray((s * count + 1) * words, (s + 1) * count * words).every((v) => v === 0));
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
    const up = turned(q, [0, 1, 0]);
    const ahead = turned(q, [0, 0, 1]);
    assert.ok(up[1] > 0.95, `up.y too low at step ${s}: ${up[1]}`);
    assert.ok(up[2] > 0.1, `not leaning into the air at step ${s}: ${up[2]}`);
    assert.ok(ahead[2] > 0.95, `ahead.z too low at step ${s}: ${ahead[2]}`);
    assert.ok(Math.abs(floats[base + layout.at.vel / 4 + 2] - 5) < 1e-4);
  }
});

test('a lap that was flown is possible, also with a crash, and still is after travelling in a link', () => {
  let [flown, crashed] = [0, 0];
  for (let seed = 1; seed <= 15; seed++) for (const push of [-0.4, 0, 0.5]) for (const falls of [-1, 40, 41, 42, 43, 44, 200, 333]) {
    const lap = pointing(seed, { push, falls });
    if (!lap) continue;
    // Nobody can fall right after a ring: they are all more than half a metre above the ground.
    if (lap.crossed.some((step) => step < falls && step > falls - 5)) continue;
    flown++;
    crashed += falls > 0;
    assert.ok(possible(readLap(writeLap(lap))), `seed ${seed}, push ${push}, falls at ${falls}`);
  }
  assert.ok(flown > 200 && crashed > 150, `${flown} laps, ${crashed} with a crash`);
});

test('a lap flown by someone who changes their mind all the time is possible', () => {
  let state = 5;
  const random = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 2 ** 32;
  let flown = 0;
  for (let seed = 1; seed <= 300; seed++) {
    let [wish, next] = [{}, 0];
    const whim = (step) => {
      if (step >= next) [wish, next] = [random() < 0.1 ? { turn: Math.round(random() * 2 - 1), climb: Math.round(random() * 2 - 1), push: Math.round(random() * 2 - 1) } : {}, step + 5 + Math.floor(random() * 30)];
      return wish;
    };
    const lap = pointing(seed, { push: random() * 2 - 1, whim });
    if (!lap) continue;
    flown++;
    assert.ok(possible(readLap(writeLap(lap))), `seed ${seed}`);
  }
  assert.ok(flown > 50, `${flown} laps`);
});

test('a lap flown in the browser that turns back just after crossing a ring is possible', () => {
  const lap = readLap(TURNS_BACK);
  const { axis } = circuit(courseOf(lap.seed))[0];
  const along = (k) => axis.reduce((sum, v, c) => sum + v * lap.points[k * 3 + c], 0);
  const after = Math.ceil(lap.crossed[0] / 5);
  assert.ok(along(after) < along(after - 1), 'by the next sample it is already going back');
  assert.ok(possible(lap));
});

test('a lap that no drone could have flown is not possible', () => {
  const lap = pointing(7);
  const { points, crossed } = lap;
  assert.ok(possible(lap));
  const changed = (change) => { const copy = points.slice(); change(copy); return copy; };
  const still = { seed: 7, crossed: [1, 2, 3, 4, 5, 6, 7, 8], points: new Float32Array(9) };
  const wrong = {
    'it never moves': still,
    'it never moves from the start': { ...still, points: Float32Array.from({ length: 9 }, (_, k) => points[k % 3]) },
    'another circuit': { ...lap, seed: 8 },
    'rings crossed before getting there': { ...lap, crossed: crossed.map((step) => step - 20) },
    'one ring is missed': { ...lap, points: changed((p) => { for (let k = Math.floor(crossed[3] / 5) - 3; k < crossed[3] / 5 + 3; k++) p[k * 3 + 1] += 3; }) },
    'it goes too fast': { seed: 7, crossed: crossed.map((step) => Math.ceil(step / 10) * 5), points: points.filter((_, k) => Math.floor(k / 3) % 2 === 0) },
    'it jumps ahead': { ...lap, points: changed((p) => p.copyWithin(60, 90)) },
  };
  // In straight lines from ring to ring, at a speed that a drone does reach, but at once.
  const rings = circuit(courseOf(7));
  const stops = [Array.from(points.subarray(0, 3)), ...rings.map(({ at }) => at)];
  const line = [stops[0]];
  const when = [];
  for (let k = 0; k < rings.length; k++) {
    const [a, b] = [stops[k], stops[k + 1]];
    const parts = Math.ceil(Math.hypot(...b.map((v, c) => v - a[c])) / 0.86);
    for (let part = 1; part <= parts; part++) line.push(a.map((v, c) => v + ((b[c] - v) * part) / parts));
    when.push((line.length - 1) * 5);
  }
  wrong['straight lines'] = { seed: 7, crossed: when, points: new Float32Array(line.flat()) };
  for (const [why, bad] of Object.entries(wrong)) assert.ok(!possible(bad), why);
  assert.ok(possible(readLap(writeLap(pointing(7, { falls: 200 })))));
  const hurried = pointing(7, { falls: 200 });
  const at = Math.ceil(200 / 5) * 3;
  assert.ok(!possible({ ...hurried, points: Float32Array.from([...hurried.points.subarray(0, at + 3), ...hurried.points.subarray(at + 15)]) , crossed: hurried.crossed.map((step) => (step > 200 ? step - 20 : step)) }), 'after a crash it does not wait');
});
