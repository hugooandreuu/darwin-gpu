import test from 'node:test';
import assert from 'node:assert/strict';
import { Controls, approach, curve, limit } from '../src/ui/controls.js';

function near(actual, expected, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} to be within ${eps} of ${expected}`);
}

function makeEvent(type, { target, ...props } = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), props);
  if (target) Object.defineProperty(event, 'target', { value: target });
  return event;
}

const onControl = { closest: () => ({}) }; // any target inside a button, a link or a field

function setup({ coarse = false, getGamepads } = {}) {
  const win = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 800 });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const captured = [];
  const area = Object.assign(new EventTarget(), { captured, setPointerCapture: (id) => captured.push(id) });
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.matchMedia = () => ({ matches: coarse });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads } });
  const said = [];
  const controls = new Controls(area, (by) => said.push(by));
  return { win, doc, area, said, controls, restore: () => controls.stop() };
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

  const full = env.controls.read(0.12); // held for longer than it takes: it stops at 1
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

  const onButton = makeEvent('keydown', { code: 'Space', target: onControl });
  env.win.dispatchEvent(onButton);
  assert.equal(onButton.defaultPrevented, false);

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
  const env = setup();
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
  env.win.dispatchEvent(makeEvent('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1, clientX: 10, clientY: 10, target: onControl }));
  assert.equal(env.controls.by, 'keys');

  env.restore();
});

test('touch floating stick tracks first finger, boosts with second, and ignores controls', () => {
  const env = setup();
  env.controls.start();

  // Ignored on interactive elements.
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 9, clientX: 100, clientY: 100, target: onControl }));
  assert.equal(env.controls.stick, null);
  assert.equal(env.controls.by, 'keys');
  assert.deepEqual(env.area.captured, []);

  // First finger creates floating stick.
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 300 }));
  assert.equal(env.controls.by, 'touch');
  assert.deepEqual(env.said, ['touch']);
  assert.deepEqual(env.area.captured, [1]);
  assert.deepEqual(env.controls.stick, { x: 200, y: 300, dx: 0, dy: 0 });

  // Inside 8% dead zone (<= 5.12 px).
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 204, clientY: 300 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });

  // Beyond reach right = full right, clamped stick dx = 64.
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 320, clientY: 300 }));
  assert.deepEqual(env.controls.stick, { x: 200, y: 300, dx: 64, dy: 0 });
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

  // Leaving the window lets go of everything, and the finger that was down no longer steers.
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 700, clientY: 500 }));
  window.dispatchEvent(makeEvent('blur'));
  assert.equal(env.controls.stick, null);
  env.area.dispatchEvent(makeEvent('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 320, clientY: 300 }));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });
  env.area.dispatchEvent(makeEvent('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 200, clientY: 300 }));

  // pointercancel releases stick back to zero.
  env.area.dispatchEvent(makeEvent('pointercancel', { pointerType: 'touch', pointerId: 1 }));
  assert.equal(env.controls.stick, null);
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });

  env.restore();
});

test('gamepad reads safely when missing or null, and only takes over when active', () => {
  const missing = setup();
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

test('a page that is not allowed to read gamepads flies without them', () => {
  const env = setup({ getGamepads: () => { throw new DOMException('denied', 'SecurityError'); } });
  env.controls.start();
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });
  env.restore();
});

test('the mouse lets go too when the window loses the focus', () => {
  const env = setup();
  env.controls.start();
  env.win.dispatchEvent(makeEvent('pointerdown', { pointerType: 'mouse', buttons: 1, clientX: 900, clientY: 100 }));
  assert.ok(env.controls.read(0.016).turn > 0);
  env.win.dispatchEvent(new Event('blur'));
  assert.deepEqual(env.controls.read(0.016), { turn: 0, climb: 0, push: 0 });
  env.win.dispatchEvent(makeEvent('pointermove', { pointerType: 'mouse', buttons: 0, clientX: 900, clientY: 400 }));
  assert.ok(env.controls.read(0.016).turn > 0, 'moving it again flies again');
  env.restore();
});
