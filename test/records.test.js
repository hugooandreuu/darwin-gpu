import test from 'node:test';
import assert from 'node:assert/strict';
import { Records, daily } from '../src/ui/records.js';

const memory = () => {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
};
const lap = (last) => [10, 20, 30, 40, 50, 60, 70, last];

test('The best lap of each circuit stays between visits, and a slower one does not replace it', () => {
  const storage = memory();
  const records = new Records(() => storage);
  records.lap(7, lap(800));
  records.lap(7, lap(900));
  records.lap(8, lap(500));
  assert.deepEqual([...new Records(() => storage).laps], [[7, lap(800)], [8, lap(500)]]);
  records.lap(7, lap(700));
  assert.deepEqual(new Records(() => storage).laps.get(7), lap(700));
});

test('Only the newest circuits are kept', () => {
  const storage = memory();
  const records = new Records(() => storage);
  for (let seed = 0; seed < 250; seed++) records.lap(seed, lap(800));
  const { laps } = new Records(() => storage);
  assert.equal(laps.size, 200);
  assert.ok(laps.has(249) && !laps.has(0));
});

test('The streak counts each circuit once, and a defeat ends it', () => {
  const storage = memory();
  const records = new Records(() => storage);
  records.win(1);
  records.win(1);
  records.win(2);
  assert.equal(new Records(() => storage).streak, 2);
  records.lose();
  assert.equal(new Records(() => storage).streak, 0);
});

test('Without storage, or with something else written in it, it starts empty and goes on', () => {
  const forbidden = () => {
    throw new DOMException('no', 'SecurityError');
  };
  for (const text of ['{', 'null', '3', '{"laps":[1,[2],[3,"x"]],"won":4}']) {
    const storage = memory();
    storage.setItem('darwin-gpu', text);
    const records = new Records(() => storage);
    assert.deepEqual([records.laps.size, records.streak, records.muted], [0, 0, false], text);
  }
  const records = new Records(forbidden);
  records.lap(1, lap(800));
  records.win(1);
  records.mute(true);
  assert.deepEqual([records.laps.size, records.streak, records.muted], [1, 1, true]);
});

test('What does not come from a lap is left out, and the rest stays', () => {
  const storage = memory();
  const good = lap(800);
  const laps = [[1, good], [-1, good], ['2', good], [3, good.slice(1)], [4, [...good].reverse()], [5, lap(3001)], [6, []]];
  storage.setItem('darwin-gpu', JSON.stringify({ laps, won: [7, 7, 'x', null, 1.5, 8] }));
  const records = new Records(() => storage);
  assert.deepEqual([...records.laps], [[1, good]]);
  assert.deepEqual(records.won, [7, 8]);
});

test('The circuit of the day is the same all day long, in UTC, and another one the next day', () => {
  const day = Date.UTC(2026, 11, 25);
  assert.equal(daily(day), daily(day + 86399999));
  assert.notEqual(daily(day), daily(day + 86400000));
});

test('Two tabs add to each other instead of erasing what the other one kept', () => {
  const storage = memory();
  const [one, other] = [new Records(() => storage), new Records(() => storage)];
  one.lap(7, lap(700));
  one.win(7);
  other.lap(7, lap(800));
  other.lap(8, lap(800));
  other.win(8);
  other.mute(true);
  const kept = new Records(() => storage);
  assert.deepEqual([...kept.laps], [[7, lap(700)], [8, lap(800)]]);
  assert.deepEqual([kept.streak, kept.muted], [2, true]);
  one.lose();
  assert.equal(new Records(() => storage).streak, 0);
});

test('When the storage is full, nothing of this visit is lost to what it had before', () => {
  const storage = memory();
  new Records(() => storage).lap(7, lap(900));
  const records = new Records(() => ({ ...storage, setItem() { throw new Error('full'); } }));
  records.lap(7, lap(700));
  records.win(7);
  records.lap(8, lap(800));
  assert.deepEqual([...records.laps], [[7, lap(700)], [8, lap(800)]]);
  assert.equal(records.streak, 1);
});
