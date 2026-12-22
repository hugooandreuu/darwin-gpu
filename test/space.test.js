import test from 'node:test';
import assert from 'node:assert/strict';
import { orbit, project } from '../src/render/space.js';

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
