import test from 'node:test';
import assert from 'node:assert/strict';
import { orbit, pickAt, project } from '../src/render/space.js';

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
