// What the front page counts and says, with a graphics card that answers what each test wants and a page with nothing in it.
import test from 'node:test';
import assert from 'node:assert/strict';

const elements = {};
const box = () => ({
  classList: { toggle() {} }, clientWidth: 0, clientHeight: 0, setAttribute() {}, selectNodeContents() {},
  getBoundingClientRect: () => ({ top: 0, right: 0, bottom: 0 }),
});
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false }),
  ResizeObserver: class { observe() {} },
  innerHeight: 900,
  scrollY: 0,
  devicePixelRatio: 1,
  document: { getElementById: (id) => (elements[id] ??= box()), querySelector: box, createRange: box, documentElement: { clientWidth: 1440 } },
});
const { Front } = await import('../src/ui/front.js');
const { setLanguage } = await import('../src/ui/i18n.js');
setLanguage('en');

const EPISODE = 1200; // two circuits of twelve seconds
const said = () => elements['front-what'].textContent;

/** A front page on a laboratory of four drones, which have crossed `rings()`. */
function page(rings, playing = true) {
  const sim = { step: 0, n: 4, layout: { stride: 4, at: { ring: 0 } }, buffers: {}, read: async () => Uint32Array.from(rings()).buffer };
  const lab = { sim, epoch: 1, generation: 0, heats: 2, history: [] };
  const session = { lab, env: { episode: EPISODE }, camera: { follow: false, picked: 0 } };
  const front = new Front({ current: () => session, playing: () => playing, play() {}, run: async (steps) => (sim.step += steps), race: { ready: false, note: '', notice: null } });
  return { front, lab, session };
}

test('each circuit is compared with the same one of generation 0', async () => {
  let rings = [0, 0, 0, 0];
  const { front, lab } = page(() => rings);
  await front.enter();
  for (let step = 50; step < EPISODE; step += 50) {
    lab.sim.step = step;
    rings = step < EPISODE / 2 ? [1, 0, 0, 0] : [1, 1, 1, 0];
    await front.after(null);
  }
  lab.generation = 30;
  rings = [2, 2, 2, 2];
  for (const [step, then] of [[100, 1], [EPISODE / 2 + 100, 3]]) {
    lab.sim.step = 30 * EPISODE + step;
    await front.enter();
    assert.equal(said(), `4 of 4 have flown through a ring and are still flying. In generation 0 it was ${then}.`);
  }
  lab.sim.step = 30 * EPISODE + 50; // too soon to compare anything
  await front.enter();
  assert.equal(said(), '4 drones set off, offspring of the best ones before them.');
  lab.sim.step += 50;
  lab.epoch++; // started over: that generation 0 is gone
  await front.enter();
  assert.equal(said(), '4 of 4 have flown through a ring and are still flying.');
});

test('coming back while paused, the drone being followed keeps its rings', async () => {
  const { front, lab, session } = page(() => [0, 0, 3, 0], false);
  Object.assign(lab, { generation: 12 });
  Object.assign(session.camera, { follow: true, picked: 2 });
  lab.sim.step = 12 * EPISODE + 431;
  await front.enter();
  assert.equal(said(), 'It has flown through 3 rings in a row.');
});
