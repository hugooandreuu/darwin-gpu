import test from 'node:test';
import assert from 'node:assert/strict';
import { Records, daily } from '../src/ui/records.js';

const memory = () => {
  const kept = new Map();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
};

/** Tabs on the same storage. A tab hears what the others write only when told to, as it happens with two at once. */
function tabs(count) {
  const kept = memory();
  const [heard, all] = [[], []];
  const before = globalThis.addEventListener;
  for (let me = 0; me < count; me++) {
    globalThis.addEventListener = (_, listener) => (heard[me] = listener);
    all.push(new Records(() => ({ ...kept, setItem: (key, value) => (kept.getItem(key) !== value && waiting.push([me, key, value]), kept.setItem(key, value)) })));
  }
  globalThis.addEventListener = before;
  const waiting = [];
  const listen = (closed) => {
    for (let turns = 0; waiting.length; turns++) {
      assert.ok(turns < 1000, 'they never agree');
      const [from, key, newValue] = waiting.shift();
      heard.forEach((listener, me) => me !== from && me !== closed && listener({ key, newValue }));
    }
  };
  return { all, kept, listen };
}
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
  const laps = [[1, good, 5], [-1, good, 5], ['2', good, 5], [3, good.slice(1), 5], [4, [...good].reverse(), 5], [5, lap(3001), 5], [6, [], 5], [9, good], [10, good, 'x']];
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

test('Two tabs that write at the same moment end up with everything, whoever wrote last', () => {
  for (const last of [0, 1]) {
    const { all, kept, listen } = tabs(2);
    // Both read before the other one writes: what the first one wrote is erased.
    for (let seed = 1; seed <= 90; seed++) for (const me of [last ^ 1, last]) {
      const text = kept.getItem('darwin-gpu');
      all[me].lap(seed * 2 + me, lap(800));
      all[me].win(seed * 2 + me);
      if (me !== last && text) kept.setItem('darwin-gpu', text);
    }
    listen();
    const after = new Records(() => kept);
    assert.deepEqual([after.laps.size, after.streak], [180, 180]);
    for (const tab of all) assert.deepEqual([[...tab.laps], tab.won], [[...after.laps], after.won]);
  }
});

test('Two tabs agree on the best lap, on the newest circuits and on a defeat', () => {
  const { all: [one, other], listen } = tabs(2);
  one.lap(7, lap(800));
  one.win(7);
  other.lap(7, lap(700));
  listen();
  other.lose();
  listen();
  one.win(8);
  listen();
  for (let seed = 100; seed < 300; seed++) (seed % 2 ? one : other).lap(seed, lap(800));
  one.mute(true);
  listen();
  assert.deepEqual([one.laps.size, one.laps.has(7), one.won, other.won, other.muted], [200, false, [8], [8], true]);
  assert.deepEqual([...one.laps], [...other.laps]);
});

test('What a tab wrote is not lost if it closes just when another one writes over it', () => {
  const { all: [one, other], kept, listen } = tabs(2);
  const before = kept.getItem('darwin-gpu') ?? '';
  one.lap(7, lap(800));
  one.win(7);
  kept.setItem('darwin-gpu', before); // the other one had read before that
  other.lap(8, lap(700));
  listen(0);
  assert.deepEqual([[...other.laps.keys()].sort(), other.won], [[7, 8], [7]]);
  const later = new Records(() => kept);
  assert.deepEqual([[...later.laps.keys()].sort(), later.won], [[7, 8], [7]]);
});

test('A tab tells when another one changes something', () => {
  const { all: [one, other], listen } = tabs(2);
  let told = 0;
  other.changed = () => told++;
  one.mute(true);
  listen();
  assert.deepEqual([told, other.muted], [1, true]);
});

test('Two tabs also agree when nothing says which one goes first, or when the largest numbers were kept', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { all: [one, other], kept, listen } = tabs(2);
  other.lap(7, [11, 20, 30, 40, 50, 60, 70, 800]);
  const theirs = kept.getItem('darwin-gpu');
  kept.setItem('darwin-gpu', '');
  one.lap(7, lap(800));
  kept.setItem('darwin-gpu', theirs);
  listen();
  assert.deepEqual([one.laps.get(7), other.laps.get(7)], [lap(800), lap(800)]);

  const most = Number.MAX_SAFE_INTEGER;
  kept.setItem('darwin-gpu', JSON.stringify({ laps: [[8, lap(800), most]], won: [8], lost: most }));
  one.lap(9, lap(800));
  one.lose();
  listen();
  other.lap(10, lap(800));
  listen();
  assert.deepEqual([[...one.laps], one.won, one.lost], [[...other.laps], other.won, most]);
  assert.ok(new Records(() => kept).laps.has(9));
});
