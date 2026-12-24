import test from 'node:test';
import assert from 'node:assert/strict';
import { shapeFor } from '../src/engine/codegen.js';
import { forward, fromJSON, LARGEST, toJSON, weightCount } from '../src/engine/net.js';
import { rng } from '../src/engine/rng.js';
import drone from '../src/envs/drone.js';
import { LinkError, readLink, writeLink } from '../src/ui/link.js';

const sensors = ['ring', 'after', 'velocity', 'level', 'spin'];
const actions = ['thrust', 'pitch', 'yaw', 'roll'];
const url = 'https://darwin-gpu.pages.dev/#';
const circuit = { seed: 0xffffffff };
const makeBrain = ({ hidden = 12, senses = sensors, acts = actions, value = () => 0 } = {}) => {
  const shape = shapeFor(drone, { sensors: senses, actions: acts, hidden });
  const weights = Float32Array.from({ length: weightCount(shape) }, (_, i) => value(i));
  return toJSON({ env: drone.id, shape, sensors: senses, actions: acts, weights });
};
const fails = (fn, code) => assert.throws(fn, (err) => err instanceof LinkError && err.code === code);
const refuses = (text, code) => fails(() => readLink(text), code);

test('a fragment restores the circuit, plain-text name and usable brain', () => {
  const brain = makeBrain({ value: (i) => (i - 122) / 8 });
  const name = '<Ana> \u{1f469}\u200d\u{1f4bb} e\u0301';
  const link = writeLink(brain, { ...circuit, name: name + '\x00\n\u0085\u061c\u202e\u2066' });
  const restored = readLink('#' + link);
  assert.deepEqual(restored, { brain, ...circuit, name });
  assert.deepEqual(Array.from(fromJSON(restored.brain).weights), brain.weights);
  assert.deepEqual(readLink(writeLink(brain, { seed: 0 })), { brain, seed: 0, name: '' });
  const emoji = '\u{1f469}\u200d\u{1f4bb}';
  assert.equal(readLink(writeLink(brain, { ...circuit, name: emoji.repeat(24) })).name, emoji.repeat(24));
  fails(() => writeLink(brain, { ...circuit, name: 'x'.repeat(25) }), 'damaged');
  fails(() => writeLink(brain, { ...circuit, name: 'a' + '\u0301'.repeat(384) }), 'damaged');
  for (const seed of [-1, 0x100000000, 1.5, '123', undefined]) {
    fails(() => writeLink(brain, { seed }), 'damaged');
  }
});

test('all offered sizes and sensor and action subsets retain the weight order', () => {
  const subset = (list, mask) => list.filter((_, i) => mask & (1 << i));
  for (const hidden of [4, 8, 12, 24, 64]) {
    for (let senses = 1; senses < 1 << sensors.length; senses++) {
      for (let acts = 1; acts < 1 << actions.length; acts++) {
        const brain = makeBrain({
          hidden, senses: subset(sensors, senses), acts: subset(actions, acts),
          value: (i) => (i % 2048 - 1024) / 128,
        });
        assert.deepEqual(readLink(writeLink(brain, circuit)).brain, brain);
      }
    }
  }
});

test('inserting a sensor keeps v1 identifiers, and a changed layout fails clearly', () => {
  const brain = makeBrain({ senses: ['after', 'spin'] });
  const link = writeLink(brain, circuit);
  const original = drone.sensors;
  const [ring, after, ...others] = original;
  try {
    drone.sensors = [{ id: 'new', size: 2 }, ...original];
    assert.deepEqual(readLink(link).brain, brain);
    assert.equal(writeLink(brain, circuit), link);
    drone.sensors = [ring, { ...after, size: 2 }, ...others];
    refuses(link, 'mismatch');
    drone.sensors = [...others, ring, after];
    refuses(link, 'mismatch');
  } finally {
    drone.sensors = original;
  }
});

test('the full default URL stays below 1000 characters and the largest record fits', (t) => {
  const random = rng(271828);
  const brain = makeBrain({ value: () => (random() * 2 - 1) * 10 });
  const link = writeLink(brain, circuit);
  const named = writeLink(brain, { ...circuit, name: 'x'.repeat(24) });
  assert.equal(brain.weights.length, 244);
  assert.match(link, /^dg1\.[A-Za-z0-9_-]+$/);
  assert.ok(url.length + named.length < 1000);
  const name = 'aa' + '\u0301'.repeat(383); // Two graphemes using the full 768-byte name allowance.
  const largest = makeBrain({ hidden: 64, value: () => LARGEST });
  const largestLink = writeLink(largest, { ...circuit, name });
  const largestMenuLink = writeLink(makeBrain({ hidden: 24, value: () => LARGEST }), { ...circuit, name });
  assert.deepEqual(readLink('#' + largestLink), { brain: largest, ...circuit, name });
  refuses(largestLink + 'A', 'damaged');
  t.diagnostic(`Full URLs (fragments): default ${url.length + link.length} (${link.length}), with 24 ASCII characters ${url.length + named.length} (${named.length}), largest preset ${url.length + largestMenuLink.length} (${largestMenuLink.length}), largest import ${url.length + largestLink.length} (${largestLink.length})`);
});

test('forward stays close with ordinary weights and is exact with large weights', (t) => {
  const random = rng(314159);
  let samples = 0;
  const maxErrors = [];
  for (const scale of [0.3, 10, 15.9, LARGEST]) {
    let maxError = 0;
    for (const hidden of [4, 8, 12, 24, 64]) {
      for (let variant = 0; variant < 8; variant++) {
        const brain = makeBrain({
          hidden, value: (i) => scale === LARGEST && i === 0 ? LARGEST : (random() * 2 - 1) * scale,
        });
        const restored = fromJSON(readLink(writeLink(brain, circuit)).brain);
        const weights = fromJSON(brain).weights;
        if (scale === LARGEST) assert.deepEqual(restored.weights, weights);
        for (let sample = 0; sample < 256; sample++) {
          const input = Float32Array.from({ length: brain.shape.inputs }, () => random() * 4 - 2);
          const a = forward(brain.shape, weights, input).output;
          const b = forward(brain.shape, restored.weights, input).output;
          for (let i = 0; i < a.length; i++) maxError = Math.max(maxError, Math.abs(a[i] - b[i]));
          samples++;
        }
      }
    }
    assert.ok(maxError < 0.002, `max error at scale ${scale}: ${maxError}`);
    maxErrors.push(maxError);
  }
  t.diagnostic(`Max output error in ${samples} forwards by scale (0.3, 10, 15.9, ${LARGEST}): ${maxErrors.join(', ')}`);
});

const decode = (link) => Buffer.from(link.slice(4), 'base64url');
function sign(bytes) {
  const end = bytes.length - 4;
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(0, end)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  bytes.writeUInt32LE(~crc >>> 0, end);
  return 'dg1.' + bytes.toString('base64url');
}

test('bad links have a typed reason, even when their checksum is valid', () => {
  const brain = makeBrain({ hidden: 4, senses: ['ring'], acts: ['thrust'], value: () => LARGEST });
  const link = writeLink(brain, { ...circuit, name: 'X' });
  const changed = (change) => {
    const bytes = decode(link);
    change(bytes);
    return sign(bytes);
  };
  for (const text of ['', '#', '#about', null, 100, { toString() { throw new Error(); } }]) refuses(text, 'notChallenge');
  refuses('dg99.' + link.slice(4), 'unknownVersion');
  for (const text of ['dg1.', 'dg1.a', 'dg1.a\n', 'dg1.%%%=', link + '=', link.slice(0, -4), 'dg1.' + 'A'.repeat(1_000_000)])
    refuses(text, 'damaged');
  for (const [at, value] of [[0, 0x80], [0, 0xc1], [1, 0], [1, 32], [2, 0], [2, 16]])
    refuses(changed((bytes) => { bytes[at] = value; }), 'mismatch');
  for (const value of [NaN, Infinity, -Infinity, LARGEST + 1, -LARGEST - 1])
    refuses(changed((bytes) => bytes.writeFloatLE(value, 10)), 'damaged');
  refuses(changed((bytes) => bytes.writeUInt16LE(769, 3)), 'damaged');
  refuses(changed((bytes) => { bytes[9] = 0xff; }), 'damaged');
  assert.equal(readLink(changed((bytes) => { bytes[9] = 0x0a; })).name, '');
  const longName = Buffer.concat([decode(link).subarray(0, 9), Buffer.alloc(26, 'x'), decode(link).subarray(10)]);
  longName.writeUInt16LE(26, 3);
  refuses(sign(longName), 'damaged');
  const extraWeight = Buffer.concat([decode(link), Buffer.alloc(4)]);
  refuses(sign(extraWeight), 'damaged');
  const missingWeight = decode(link).subarray(0, -4);
  refuses(sign(missingWeight), 'damaged');
  const compact = decode(writeLink(makeBrain({ hidden: 4, senses: ['ring'], acts: ['thrust'] }), circuit));
  compact[compact.length - 5] |= 0x80; // The rounded-up weight field has two zero padding bits.
  refuses(sign(compact), 'damaged');

  for (const changes of [{ env: 'other' }, { sensors: ['typo'] }, { sensors: ['ring', 'ring'] }, { actions: ['yaw', 'pitch'] },
    { actions: [''] }, { shape: { ...brain.shape, hidden: 65 } }, { shape: { ...brain.shape, inputs: 2 } }]) {
    fails(() => writeLink({ ...brain, ...changes }, circuit), 'mismatch');
  }
  for (const weights of [[], new Array(brain.weights.length), ...[NaN, Infinity, LARGEST + 1, '1'].map((w) => [w, ...brain.weights.slice(1)])]) {
    fails(() => writeLink({ ...brain, weights }, circuit), 'damaged');
  }
});

test('changing any fragment character or supplying thousands of random strings fails safely', () => {
  const link = writeLink(makeBrain({ value: (i) => i / 128 }), circuit);
  for (let i = 0; i < link.length; i++) {
    const changed = link.slice(0, i) + (link[i] === 'A' ? 'B' : 'A') + link.slice(i + 1);
    assert.throws(() => readLink(changed), LinkError);
  }
  const random = rng(161803);
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
  const randomText = (size, pick) => Array.from({ length: size }, pick).join('');
  for (let i = 0; i < 5000; i++) {
    const size = Math.floor(random() * 1024);
    const text = i % 2 ? randomText(size, () => alphabet[Math.floor(random() * alphabet.length)])
      : randomText(size, () => String.fromCharCode(Math.floor(random() * 0x10000)));
    refuses('dg1.' + text, 'damaged');
  }
});
