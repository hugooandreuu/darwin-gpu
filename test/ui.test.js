import test from 'node:test';
import assert from 'node:assert/strict';
import { verdict } from '../src/ui/verdict.js';
import { readBrain } from '../src/ui/files.js';
import { toJSON, weightCount } from '../src/engine/net.js';

test('the verdict tells learning from luck', () => {
  assert.equal(verdict({ champion: 40, random: 5, without: { a: 4, b: 39 } }).needs, 'a');
  assert.equal(verdict({ champion: 40, random: 5, without: { a: 39, b: 48 } }).hinders, 'b');
  assert.equal(verdict({ champion: 5.2, random: 5, without: {} }).level, 'same');
  assert.equal(verdict({ champion: 1, random: 5, without: {} }).level, 'worse');
  assert.equal(verdict({ champion: 0, random: 0, without: { a: 0 } }).level, 'same');
});

test('a tiny advantage is not called learning', () => {
  assert.equal(verdict({ champion: 0.03, random: 0, without: {} }, 0.1).level, 'slight');
  assert.equal(verdict({ champion: 20, random: 17, without: {} }, 5).level, 'slight');
  assert.equal(verdict({ champion: 0.12, random: 0, without: { a: 0.1 } }, 0.1).needs, null);
});

test('beating chance is not called learning unless it also beats the best of the first generation', () => {
  const learned = (first) => verdict({ champion: 70, random: 17, first, without: {} }, 5).learned;
  assert.deepEqual([learned(60), learned(66), learned(75), learned(null)], [true, false, false, false]);
  assert.equal(verdict({ champion: 70, random: 17, first: 66, without: {} }, 5).level, 'better');
  assert.equal(verdict({ champion: 0, random: 0, first: 0, without: {} }).learned, false);
  assert.equal(verdict({ champion: 1, random: 17, first: 0, without: {} }).learned, false, 'worse than chance');
});

test('"no sense is essential" is only said when it is true', () => {
  assert.equal(verdict({ champion: 40, random: 5, without: { a: 39, b: 41 } }).steady, true);
  assert.deepEqual(verdict({ champion: 6, random: 0, without: { a: 3.6, b: 6 } }, 5), { level: 'better', learned: false, needs: null, hinders: null, steady: false });
  assert.equal(verdict({ champion: 40, random: 5, without: { a: 39, b: 48 } }).steady, false);
});

const shape = { inputs: 2, hidden: 4, outputs: 1 };
const file = (changes) =>
  JSON.stringify({ ...toJSON({ env: 'creatures', shape, sensors: ['crowd', 'wall'], actions: ['turn'], weights: new Float32Array(weightCount(shape)) }), ...changes });
const fails = (text, key) => assert.throws(() => readBrain(text), { message: key });

test('a saved brain can be read back', () => {
  const { env, options, weights } = readBrain(file({ meta: { rewards: { food: 99, poison: '<b>', other: 1 } } }));
  assert.equal(env.id, 'creatures');
  assert.deepEqual(options, { sensors: ['crowd', 'wall'], actions: ['turn'], hidden: 4, rewards: { food: 2 } });
  assert.equal(weights.length, weightCount(shape));
});

test('files that do not fit are refused with their reason', () => {
  fails('not json', 'fileBroken');
  fails('null', 'fileBroken');
  fails(file({ weights: [1] }), 'fileBroken');
  fails(file({ env: 'chess' }), 'fileOther');
  fails(file({ sensors: ['wall', 'crowd'] }), 'fileMismatch'); // the order gives weights their meaning
  fails(file({ sensors: ['crowd', 'smellFood'] }), 'fileMismatch');
  fails(file({ sensors: ['crowd', 'crowd'] }), 'fileMismatch');
  fails(file({ actions: ['fly'] }), 'fileMismatch');
  fails(file({ actions: [''] }), 'fileMismatch');
});
