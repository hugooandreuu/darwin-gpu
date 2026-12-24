import test from 'node:test';
import assert from 'node:assert/strict';
import { CALMER, fit, orbit, pickAt, project } from '../src/render/space.js';
import drone from '../src/render/drone.js';

const near = (a, b) => a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-9, `${a} is not ${b}`));

test('the camera looks at its target, with y up and x to the right', () => {
  const target = [1, 2, 3];
  const view = orbit({ yaw: 0, pitch: 0, near: 5, far: 10, follow: false }, 1000, 1000);
  near(project(view, target, target), [0, 0, 10]);
  near(project(view, target, [2, 2, 3]), [view.focal / 10, 0, 10]);
  near(project(view, target, [1, 3, 3]), [0, -view.focal / 10, 10]);
  assert.equal(project(view, target, [1, 2, 14]), null, 'behind the camera');
});

test('turning the camera keeps its axes square and its target centred', () => {
  for (const yaw of [-2, 0.5, 4]) for (const pitch of [0.03, 0.8, 1.5]) {
    const view = orbit({ yaw, pitch, near: 5, far: 10, follow: true }, 800, 500);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    near([dot(view.right, view.up), dot(view.up, view.ahead), dot(view.ahead, view.right)], [0, 0, 0]);
    near([dot(view.right, view.right), dot(view.up, view.up), dot(view.ahead, view.ahead)], [1, 1, 1]);
    assert.equal(view.dist, 5);
    near(project(view, [3, 1, 2], [3, 1, 2]), [0, 0, 5]);
  }
});

test('a tap picks the one in front of those it touches, and only then the nearest', () => {
  const target = [0, 0, 0];
  const pick = (points, pointer, { picked = -1, follow = false, reach = 40 } = {}) =>
    pickAt(orbit({ yaw: 0, pitch: 0, near: 6, far: 10, follow }, 1000, 1000), target, (i) => points[i], points.length, pointer, { reach, picked, follow, reaches: { crowd: [0.2, 3], chosen: [0.4, 15] } });
  const [front, back] = [[0.1, 0, 5], [0, 0, 0]]; // the one behind has its centre right under the pointer
  assert.equal(pick([back, front], [0, 0]), 1);
  assert.equal(pick([front, back], [0, 0]), 0);
  assert.equal(pick([[0.5, 0, 0], [0.6, 0, 5]], [30, 0]), 0, 'touching nobody, the nearest on screen');
  assert.equal(pick([[3, 0, 0]], [0, 0]), null, 'out of reach');
  assert.equal(pick([[3, 0, 0]], [0, 0], { reach: Infinity }), 0);
  assert.equal(pick([[0, 0, 4], [0, 0, 0], [0, 0, -3]], [0, 0], { picked: 1, follow: true }), 1, 'one that is not drawn hides nobody');
  assert.equal(pick([[0, 0, 0], [0.35, 0, -3]], [55, 0], { picked: 0, follow: true }), 0, 'the chosen one is drawn larger');
});

test('on the front page the circuit stays clear of the texts and of the edges, wherever the camera sways', () => {
  // [width, height, how much the header, the title and the lines at the bottom take], as measured on the page.
  const pages = [
    [1440, 900, 72, { top: 84, right: 666, bottom: 268 }, { top: 624, right: 560, bottom: 800 }],
    [1024, 700, 72, { top: 84, right: 560, bottom: 240 }, { top: 430, right: 560, bottom: 600 }],
    [390, 844, 60, { top: 70, right: 300, bottom: 236 }, { top: 545, right: 390, bottom: 770 }],
  ];
  const { space, target, drum, rim } = drone;
  for (const [w, h, header, ...boxes] of pages) {
    const part = { left: 16 - w / 2, top: header - h / 2, right: w / 2 - 16, bottom: h - 70 - h / 2 };
    const texts = boxes.map((b) => ({ top: b.top - h / 2, right: b.right - w / 2, bottom: b.bottom - h / 2 }));
    const frame = fit(space, target, h > w ? drum : rim, rim, part, texts);
    assert.ok(frame.focal > 0.45 * w, `${w}x${h}: and it is not tiny (${frame.focal})`);
    for (let k = 0; k < 400; k++) {
      const [side, rise] = [(k % 20) / 19, Math.floor(k / 20) / 19];
      const view = orbit({ yaw: space.yaw + CALMER.yaw * side, pitch: space.pitch + CALMER.pitch * rise, near: space.near, far: space.far * (1 - CALMER.far * side), follow: 0, frame }, w, h);
      // The outermost points that a ring can reach, all around: up to 11.25 m from the middle and 5.4 m high, and 1.1 m of radius.
      for (let a = 0; a < 24; a++) for (const [r, y] of [[12.35, 5.4], [12.35, 1.8], [11.3, 6.5], [11.3, 0.7]]) {
        const [x, down] = project(view, target, [r * Math.cos((a * Math.PI) / 12), y, r * Math.sin((a * Math.PI) / 12)]);
        assert.ok(x > part.left && x < part.right && down > part.top && down < part.bottom, `${w}x${h}: a ring leaves the page at ${x}, ${down}`);
        assert.ok(texts.every((t) => x > t.right || down < t.top || down > t.bottom), `${w}x${h}: a ring is under the text at ${x}, ${down}`);
      }
    }
  }
});
