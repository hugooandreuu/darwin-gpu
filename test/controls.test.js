import test from 'node:test';
import assert from 'node:assert/strict';
import { Controls, approach, curve, limit } from '../src/ui/controls.js';

function near(actual, expected, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be within ${eps} of ${expected}`);
}

class FakeWindow extends EventTarget {
  constructor(width = 1000, height = 800) {
    super();
    this.innerWidth = width;
    this.innerHeight = height;
  }
}

class FakeDocument extends EventTarget {
  constructor() {
    super();
    this.hidden = false;
    this.visibilityState = 'visible';
  }
}

class FakeArea extends EventTarget {
  constructor() {
    super();
    this.captured = [];
  }
  setPointerCapture(id) {
    this.captured.push(id);
  }
}

function makeEvent(type, { target, ...props } = {}) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, props);
  if (target !== undefined) Object.defineProperty(event, 'target', { value: target });
  return event;
}

function setup({ coarse = false, width = 1000, height = 800, getGamepads } = {}) {
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    matchMedia: globalThis.matchMedia,
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  };
  const win = new FakeWindow(width, height);
  const doc = new FakeDocument();
  const area = new FakeArea();
  const said = [];
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.matchMedia = (query) => ({ matches: coarse && query === '(pointer: coarse)' });
  if (getGamepads !== undefined) {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: getGamepads === null ? {} : { getGamepads },
    });
  }
  const controls = new Controls(area, (by) => said.push(by));
  const restore = () => {
    controls.stop();
    if (prev.window === undefined) delete globalThis.window;
    else globalThis.window = prev.window;
    if (prev.document === undefined) delete globalThis.document;
    else globalThis.document = prev.document;
    if (prev.matchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = prev.matchMedia;
    if (prev.navigator) Object.defineProperty(globalThis, 'navigator', prev.navigator);
    else delete globalThis.navigator;
  };
  return { win, doc, area, said, controls, restore };
}

test('curve applies dead zone, clamps, and softens the middle', () => {
  assert.equal(curve(0, 0.1), 0);
  assert.equal(curve(0.1, 0.1), 0);
  assert.equal(curve(-0.09, 0.1), 0);
  assert.equal(curve(1, 0.06), 1);
  assert.equal(curve(-1, 0.06), -1);
  assert.equal(curve(2, 0.06), 1);
  assert.equal(curve(-2, 0.06), -1);
  const half = curve(0.55, 0.1);
  near(half, 0.5 ** 1.5);
  near(curve(-0.55, 0.1), -(0.5 ** 1.5));
});

test('approach ramps up and returns to zero at different speeds', () => {
  near(approach(0, 1, 0.12, 0.08, 0.06), 0.5);
  near(approach(0, -1, 0.12, 0.08, 0.06), -0.5);
  near(approach(1, 0, 0.12, 0.08, 0.04), 0.5);
  near(approach(-1, 0, 0.12, 0.08, 0.04), -0.5);
  assert.equal(approach(0, 1, 0.12, 0.08, 1), 1);
  assert.equal(approach(0.5, 0, 0.12, 0.08, 1), 0);
  assert.equal(approach(0.4, 0.9, 0.12, 0.08, 0), 0.4);
  near(approach(0.8, 0.2, 0.12, 0.08, 0.02), 0.55);
});

test('limit keeps offsets inside the stick circle', () => {
  assert.deepEqual(limit(10, 20, 64), { dx: 10, dy: 20 });
  const capped = limit(100, 0, 64);
  assert.deepEqual(capped, { dx: 64, dy: 0 });
  const diagonal = limit(64, 64, 64);
  near(Math.hypot(diagonal.dx, diagonal.dy), 64);
});

test('initial device follows pointer coarseness and start/stop are idempotent', () => {
  const fine = setup({ coarse: false });
  assert.equal(fine.controls.by, 'keys');
  fine.restore();

  const coarse = setup({ coarse: true });
  assert.equal(coarse.controls.by, 'touch');
  coarse.restore();

  const env = setup();
  env.controls.stop(); // safe before start
  env.controls.start();
  env.controls.start();
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowRight' }));
  near(env.controls.read(0.12).turn, 1);
  env.controls.stop();
  env.controls.stop();
  assert.deepEqual(env.controls.read(0.1), { turn: 0, climb: 0, push: 0 });
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowLeft' }));
  assert.deepEqual(env.controls.read(0.12), { turn: 0, climb: 0, push: 0 });
  env.controls.start();
  assert.deepEqual(env.controls.read(0.12), { turn: 0, climb: 0, push: 0 }); // forgotten after stop
  env.restore();
});

test('keyboard handles arrows, WASD, Space, Shift, smoothing, and release events', () => {
  const env = setup();
  env.controls.start();

  env.win.dispatchEvent(makeEvent('keydown', { code: 'KeyD' }));
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowRight' })); // same axis, no double speed
  env.win.dispatchEvent(makeEvent('keydown', { code: 'KeyW' }));
  env.win.dispatchEvent(makeEvent('keydown', { code: 'Space' }));
  const mid = env.controls.read(0.06);
  near(mid.turn, 0.5);
  near(mid.climb, 0.5);
  near(mid.push, 0.5);

  const full = env.controls.read(0.06);
  assert.deepEqual(full, { turn: 1, climb: 1, push: 1 });

  env.win.dispatchEvent(makeEvent('keyup', { code: 'KeyD' }));
  env.win.dispatchEvent(makeEvent('keyup', { code: 'ArrowRight' }));
  env.win.dispatchEvent(makeEvent('keyup', { code: 'KeyW' }));
  env.win.dispatchEvent(makeEvent('keyup', { code: 'Space' }));
  const back = env.controls.read(0.04);
  near(back.turn, 0.5);
  near(back.climb, 0.5);
  near(back.push, 0.5);
  assert.deepEqual(env.controls.read(0.04), { turn: 0, climb: 0, push: 0 });

  env.win.dispatchEvent(makeEvent('keydown', { code: 'ShiftLeft' }));
  env.win.dispatchEvent(makeEvent('keydown', { code: 'KeyA' }));
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowDown' }));
  assert.deepEqual(env.controls.read(0.12), { turn: -1, climb: -1, push: -1 });

  // blur clears held keys immediately
  env.win.dispatchEvent(makeEvent('blur'));
  assert.deepEqual(env.controls.read(0.01), { turn: 0, climb: 0, push: 0 });

  // visibilitychange to hidden clears held keys too
  env.win.dispatchEvent(makeEvent('keydown', { code: 'Space' }));
  assert.equal(env.controls.read(0.12).push, 1);
  env.doc.hidden = true;
  env.doc.dispatchEvent(makeEvent('visibilitychange'));
  assert.equal(env.controls.read(0.01).push, 0);

  env.restore();
});

test('preventDefault skips interactive targets and modifier chords', () => {
  const env = setup();
  env.controls.start();

  const plain = makeEvent('keydown', { code: 'Space' });
  env.win.dispatchEvent(plain);
  assert.equal(plain.defaultPrevented, true);

  const arrow = makeEvent('keydown', { code: 'ArrowUp' });
  env.win.dispatchEvent(arrow);
  assert.equal(arrow.defaultPrevented, true);

  const onButton = makeEvent('keydown', { code: 'Space', target: { tagName: 'BUTTON' } });
  env.win.dispatchEvent(onButton);
  assert.equal(onButton.defaultPrevented, false);

  const onInput = makeEvent('keydown', { code: 'ArrowLeft', target: { tagName: 'INPUT' } });
  env.win.dispatchEvent(onInput);
  assert.equal(onInput.defaultPrevented, false);

  const onLink = makeEvent('keydown', { code: 'Space', target: { tagName: 'A' } });
  env.win.dispatchEvent(onLink);
  assert.equal(onLink.defaultPrevented, false);

  const withCtrl = makeEvent('keydown', { code: 'ArrowRight', ctrlKey: true });
  env.win.dispatchEvent(withCtrl);
  assert.equal(withCtrl.defaultPrevented, false);

  const withMeta = makeEvent('keydown', { code: 'Space', metaKey: true });
  env.win.dispatchEvent(withMeta);
  assert.equal(withMeta.defaultPrevented, false);

  const withAlt = makeEvent('keydown', { code: 'ArrowDown', altKey: true });
  env.win.dispatchEvent(withAlt);
  assert.equal(withAlt.defaultPrevented, false);

  const menu = makeEvent('contextmenu');
  env.win.dispatchEvent(menu);
  assert.equal(menu.defaultPrevented, true);

  env.restore();
});

test('mouse steers relative to centre, resists small jitter after keys, and handles buttons', () => {
  const env = setup({ width: 1000, height: 800 });
  env.controls.start();

  // First move only anchors position.
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 500, clientY: 400, buttons: 0 }));
  assert.equal(env.controls.by, 'keys');

  // 12 px or less does not take control from keyboard.
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 512, clientY: 400, buttons: 0 }));
  assert.equal(env.controls.by, 'keys');

  // Moving past 12 px in total hands control to the mouse.
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 513, clientY: 400, buttons: 0 }));
  assert.equal(env.controls.by, 'mouse');
  assert.deepEqual(env.said, ['mouse']);
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 }); // inside 6% dead zone

  // Smaller side is 800, 35% of 800 = 280 px for full deflection.
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 780, clientY: 120, buttons: 1 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 1, climb: 1, push: 1 });

  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 500, clientY: 400, buttons: 2 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: -1 });

  // A key press takes over immediately and resets mouse travel.
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowLeft' }));
  assert.equal(env.controls.by, 'keys');
  assert.deepEqual(env.said, ['mouse', 'keys']);
  // Whoever flies with the keys may push the mouse away: only a click takes over.
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', clientX: 900, clientY: 100, buttons: 0 }));
  assert.equal(env.controls.by, 'keys');
  env.win.dispatchEvent(makeEvent('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 513, clientY: 400 }));
  assert.equal(env.controls.by, 'mouse');
  assert.deepEqual(env.said, ['mouse', 'keys', 'mouse']);

  // Clicking a button does not steal control or push.
  env.win.dispatchEvent(makeEvent('keydown', { code: 'Space' }));
  env.win.dispatchEvent(makeEvent('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 10, clientY: 10, target: { tagName: 'BUTTON' } }));
  assert.equal(env.controls.by, 'keys');

  env.restore();
});

test('touch floating stick tracks first finger, boosts with second, and ignores controls', () => {
  const env = setup();
  env.controls.start();

  // Ignored on interactive elements.
  for (const tagName of ['BUTTON', 'A', 'INPUT']) {
    env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 9, clientX: 100, clientY: 100, target: { tagName } }));
  }
  assert.equal(env.controls.stick, null);
  assert.equal(env.controls.by, 'keys');
  assert.deepEqual(env.area.captured, []);

  // First finger creates floating stick.
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 300 }));
  assert.equal(env.controls.by, 'touch');
  assert.deepEqual(env.said, ['touch']);
  assert.deepEqual(env.area.captured, [1]);
  assert.deepEqual(env.controls.stick, { x: 200, y: 300, dx: 0, dy: 0, reach: 64 });

  // Inside 8% dead zone (<= 5.12 px).
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 204, clientY: 300 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });

  // Beyond reach right = full right, clamped stick dx = 64.
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 320, clientY: 300 }));
  assert.deepEqual(env.controls.stick, { x: 200, y: 300, dx: 64, dy: 0, reach: 64 });
  assert.deepEqual(env.controls.read(0.016), { turn: 1, climb: 0, push: 0 });

  // Second finger boosts push +1 without moving the stick.
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 700, clientY: 500 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 1, climb: 0, push: 1 });

  // Drag straight up.
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 200 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 1, push: 1 });

  // Second finger up stops boost.
  env.area.dispatchEvent(makeEvent('pointerup', { pointerType: 'touch', pointerId: 2 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 1, push: 0 });

  // pointercancel releases stick back to zero.
  env.area.dispatchEvent(makeEvent('pointercancel', { pointerType: 'touch', pointerId: 1 }));
  assert.equal(env.controls.stick, null);
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });

  env.restore();
});

test('gamepad reads safely when missing or null, and only takes over when active', () => {
  const missing = setup({ getGamepads: null });
  missing.controls.start();
  assert.deepEqual(missing.controls.read(0.016), { turn: 0, climb: 0, push: 0 });
  assert.equal(missing.controls.by, 'keys');
  missing.restore();

  let pads = [null, { connected: true, axes: [0.08, -0.05], buttons: Array.from({ length: 8 }, () => ({ value: 0, pressed: false })) }];
  const env = setup({ getGamepads: () => pads });
  env.controls.start();
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });
  assert.equal(env.controls.by, 'keys'); // inside dead zone

  // Moving stick past dead zone and pressing right trigger takes over.
  const buttons = Array.from({ length: 8 }, () => ({ value: 0, pressed: false }));
  buttons[7] = { value: 0.75, pressed: true };
  pads = [null, { connected: true, axes: [1, -1], buttons }];
  assert.deepEqual(env.controls.read(0.016), { turn: 1, climb: 1, push: 0.75 });
  assert.equal(env.controls.by, 'pad');
  assert.deepEqual(env.said, ['pad']);

  // Left trigger brakes.
  buttons[6] = { value: 1, pressed: true };
  buttons[7] = { value: 0.25, pressed: true };
  assert.deepEqual(env.controls.read(0.016), { turn: 1, climb: 1, push: -0.75 });

  // A key press takes over even if the pad is still held slightly off centre.
  env.win.dispatchEvent(makeEvent('keydown', { code: 'ArrowLeft' }));
  assert.equal(env.controls.by, 'keys');
  assert.equal(env.controls.read(0.12).turn, -1);

  env.restore();
});
