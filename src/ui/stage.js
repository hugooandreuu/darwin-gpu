// The world on screen: camera, pointer, touch and keyboard.
import { $, calm, choice, press } from './dom.js';
import { CALMER, SWAY, between, eyeOf, fit, orbit, pickAt, within } from '../render/space.js';
import { pick, t } from './i18n.js';

const LOOK = 'look';
const BRUSH = 6; // radius in world units
const REACH = 40; // how far from a drone a tap still picks it, in CSS pixels
const canvas = $('view');
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const wrap = (v, size) => ((v % size) + size) % size;
const REST = 8000; // ms without anybody touching the camera until it moves on its own
const BOARDING = 900; // ms to get from the view of everybody to right behind one of them, or back
// They are all born in one point. On the front page the camera waits there, this many metres away, and backs off as they
// scatter, in this many steps.
const BIRTH = { near: 6.5, steps: 66 };
const tall = () => canvas.clientHeight > canvas.clientWidth * 1.3;
const smooth = (k) => k * k * (3 - 2 * k);

export class Stage {
  /**
   * @param current () => session; @param onPick (agent) => void; @param onLeave () => void, when nobody is followed any more; @param onPause () => void
   * @param rooms () => where the scene may be, in CSS pixels from the middle of the picture, or null if there is no text on it:
   * {far, texts, near}, the part for the whole scene, the texts in it to go around, and the parts to choose from for following somebody
   */
  constructor({ current, onPick, onLeave, onPause, rooms }) {
    Object.assign(this, { current, onPick, onLeave, onPause, rooms, tool: LOOK, held: -REST, drawn: 0, step: 0, aboard: 0 });
    this.context = canvas.getContext('webgpu');
    new ResizeObserver(() => this.#resize()).observe(canvas);

    canvas.addEventListener('pointerdown', (e) => this.#down(e));
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    canvas.addEventListener('pointerup', (e) => this.#up(e));
    canvas.addEventListener('pointercancel', () => (this.drag = null));
    canvas.addEventListener('wheel', (e) => this.#wheel(e), { passive: false });
    canvas.addEventListener('keydown', (e) => this.#key(e));
    $('zoom-in').onclick = () => this.zoom(1.4);
    $('zoom-out').onclick = () => this.zoom(1 / 1.4);
  }

  get scene() {
    return this.current().renderer.scene;
  }

  /** A camera for a new session; `birth` is where the first one appears, in 3D scenes. */
  static camera(env, scene, birth) {
    if (scene.space) {
      const pitch = scene.space.pitch + (tall() ? 0.22 : 0); // from higher up, the circuit fills more of a tall screen
      return { ...scene.space, pitch, framed: { pitch, far: scene.space.far }, birth, drift: calm.matches ? 0 : 1.2, picked: 0, follow: false };
    }
    const [x0, y0, x1, y1] = env.bounds;
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: canvas.clientWidth < 600 ? 2.4 : 3.2, picked: 0, follow: false };
  }

  /** The session's camera for a canvas of this size; `ratio` is how many of its pixels make a CSS pixel, and `rooms` where the scene may be. */
  view(width, height, ratio, rooms = null) {
    const { camera, env, renderer } = this.current();
    if (renderer.scene.space) {
      const now = { ...camera, ...this.#drifted(camera, rooms ? CALMER : SWAY) };
      if (rooms) Object.assign(now, this.#opening(now));
      const follow = smooth(this.aboard);
      return { ...now, pitch: now.pitch + (now.tilt - now.pitch) * follow, scale: ratio, follow, frame: rooms && this.#frame(rooms, follow, ratio), marked: !rooms, glide: !calm.matches };
    }
    const base = { ...camera, scale: camera.scale * ratio, follow: camera.follow && !this.hurry };
    if (renderer.scene.fit) return { ...base, ...renderer.scene.fit(width, height) };
    // Never show more than one copy of a world that wraps around.
    return { ...base, scale: Math.max(base.scale, Math.max(width, height) / (env.bounds[2] - env.bounds[0])) };
  }

  /** On the front page, the first second goes from right in front of where they are born to the whole scene. */
  #opening({ birth, far }) {
    const { lab, renderer } = this.current();
    const left = calm.matches ? 0 : smooth(Math.max(0, 1 - lab.sim.step / BIRTH.steps));
    return left && { far: far * (BIRTH.near / far) ** left, target: renderer.scene.target.map((v, k) => v + (birth[k] - v) * left) };
  }

  /** Where the scene goes on a page that also has text: whole and as large as it fits. It stays there however the camera is moved by hand. */
  #frame(rooms, follow, ratio) {
    const { camera, renderer } = this.current();
    if (this.fitted?.rooms !== rooms || this.fitted.framed !== camera.framed) {
      const { scene } = renderer;
      const place = (texts) => fit(camera.framed, scene.target, tall() ? scene.drum : scene.rim, scene.rim, rooms.far, texts); // a wide page is filled to its edge
      let far = place(rooms.texts);
      // On a phone this short nothing would be seen between the texts: the circuit goes behind the title.
      if (far.focal < 0.5 * (rooms.far.right - rooms.far.left)) far = place(rooms.texts.slice(1));
      const near = rooms.near.map(within).reduce((best, one) => (one.focal > best.focal ? one : best));
      this.fitted = { rooms, framed: camera.framed, far, near };
    }
    const { focal, centre } = between(this.fitted.far, this.fitted.near, follow);
    return { focal: focal * ratio, centre: centre.map((v) => v * ratio) };
  }

  /** Redraws the buttons that depend on the challenge and the language. */
  controls() {
    const { env } = this.current();
    const brushes = env.paint?.brushes ?? [];
    if (!brushes.some((b) => b.id === this.tool)) this.tool = LOOK;
    $('tools').hidden = !brushes.length;
    $('zoom').hidden = !!this.scene.fit;
    const options = [{ value: LOOK, label: t('look') }, ...brushes.map((b) => ({ value: b.id, label: pick(b.label) }))];
    choice($('tools'), options, this.tool, (tool) => this.#use(tool));
    this.#use(this.tool);
    canvas.setAttribute('aria-label', t(this.scene.space ? 'canvasSpace' : this.scene.fit ? 'canvasFit' : 'canvas'));
  }

  /** A 3D camera that nobody touches sways around where it was left; `drift` is how far along it is, and 0 is at rest. */
  #drifted({ yaw, pitch, near, far, turn, tilt, drift }, sway) {
    const [side, rise] = [(1 - Math.cos(drift)) / 2, (1 - Math.cos(drift * 0.62)) / 2];
    return {
      ...{ yaw: yaw + sway.yaw * side, pitch: Math.min(1.5, pitch + sway.pitch * rise), far: far * (1 - sway.far * side) },
      ...{ turn: turn + 0.25 * side, tilt: Math.min(1.5, tilt + 0.06 * rise), near: near * (1 - 0.1 * rise) }, // behind somebody
    };
  }

  /** Whoever touches the camera takes it from where it is, without a jump. */
  #hold() {
    const { camera } = this.current();
    this.held = performance.now();
    if (camera.drift) Object.assign(camera, this.#drifted(camera, this.rooms() ? CALMER : SWAY), { drift: 0 });
  }

  /** Gets on board or off little by little; at once in a time-lapse, on arriving, or with reduced motion. */
  #board(passed) {
    const { camera } = this.current();
    const goal = +(camera.follow && !this.hurry);
    const most = this.hurry || calm.matches || this.boarded !== camera ? 1 : passed / BOARDING;
    this.aboard += clamp(goal - this.aboard, -most, most);
    this.boarded = camera;
  }

  #sway() {
    const { camera, lab } = this.current();
    const now = performance.now();
    this.#board(now - this.drawn);
    const moving = lab.sim.step !== this.step; // paused, the picture is still
    if (this.scene.space && moving && !calm.matches && !this.drag && now - this.held > REST) camera.drift += Math.min(now - this.drawn, 100) * 0.00014;
    [this.drawn, this.step] = [now, lab.sim.step];
  }

  draw() {
    this.#sway();
    this.current().renderer.draw(this.context, this.view(canvas.width, canvas.height, this.ratio, this.rooms()));
  }

  zoom(factor) {
    const { camera } = this.current();
    if (this.scene.space) {
      this.#hold();
      if (camera.follow && !this.hurry) camera.near = clamp(camera.near / factor, 2, 40);
      else camera.far = clamp(camera.far / factor, 8, 60);
      return;
    }
    // Start from what is on screen, which may be closer than the camera asks for.
    const shown = this.view(canvas.width, canvas.height, this.ratio).scale / this.ratio;
    camera.scale = clamp(shown * factor, 1, 24);
  }

  #use(tool) {
    this.tool = tool;
    press($('tools'), tool);
    canvas.dataset.tool = tool === LOOK ? LOOK : 'brush';
    if (tool !== LOOK) this.#stopFollowing();
  }

  #resize() {
    this.ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * this.ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * this.ratio));
  }

  /** World coordinates of a pointer event or of the centre of the screen. */
  #toWorld(e) {
    const box = canvas.getBoundingClientRect();
    const { x, y, scale } = this.view(canvas.width, canvas.height, this.ratio);
    const dx = ((e ? e.clientX - box.left : box.width / 2) - box.width / 2) * (this.ratio / scale);
    const dy = ((e ? e.clientY - box.top : box.height / 2) - box.height / 2) * (this.ratio / scale);
    return [x + dx, this.current().env.wraps ? y + dy : y - dy];
  }

  /** Leaves the camera where the followed agent is now. */
  async #stopFollowing() {
    const { camera, lab, renderer } = this.current();
    if (!camera.follow) return;
    const all = this.hurry ? null : await renderer.scene.positions(lab);
    if (!camera.follow) return; // an earlier call got here first, and the view may have moved since
    if (all) [camera.x, camera.y] = all.subarray(camera.picked * 2);
    camera.follow = false;
  }

  #down(e) {
    if (e.button) return;
    canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, moved: false };
    this.#hold();
    if (this.tool !== LOOK) this.#paint(this.#toWorld(e));
  }

  #move(e) {
    const { drag } = this;
    if (!drag) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    if (this.tool !== LOOK) return this.#paint(this.#toWorld(e), this.#toWorld({ clientX: drag.x, clientY: drag.y }), Object.assign(drag, { x: e.clientX, y: e.clientY }));
    Object.assign(drag, { x: e.clientX, y: e.clientY });
    this.#pan(-dx, -dy);
  }

  #up(e) {
    if (this.drag && !this.drag.moved && this.tool === LOOK) this.#pickNear(e);
    this.drag = null;
  }

  #pan(dx, dy) {
    if (this.scene.fit) return;
    const { camera, env } = this.current();
    if (this.scene.space) {
      this.#hold();
      // Following somebody, it moves around them and keeps that angle when they turn.
      const [round, over] = camera.follow && !this.hurry ? ['turn', 'tilt'] : ['yaw', 'pitch'];
      camera[round] += dx * 0.006;
      camera[over] = clamp(camera[over] - dy * 0.005, 0.03, 1.5);
      return;
    }
    if (camera.follow) return void this.#stopFollowing();
    const scale = this.view(canvas.width, canvas.height, this.ratio).scale / this.ratio;
    camera.x = wrap(camera.x + dx / scale, env.bounds[2]);
    camera.y = wrap(camera.y + dy / scale, env.bounds[3]);
  }

  #paint([x, y], from = [x, y]) {
    const { env, lab } = this.current();
    const { size, brushes } = env.paint;
    const { value } = brushes.find((b) => b.id === this.tool);
    const steps = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (BRUSH / 2)));
    for (let k = 1; k <= steps; k++) {
      const px = wrap(from[0] + ((x - from[0]) * k) / steps, size);
      const py = wrap(from[1] + ((y - from[1]) * k) / steps, size);
      // Lab.paint stops at the left and right edges, so paint the other side too.
      for (const shift of [0, -size, size]) if (px + shift > -BRUSH && px + shift < size + BRUSH) lab.paint(px + shift, py, BRUSH, value);
    }
  }

  async #pickNear(e) {
    const session = this.current();
    const { camera, lab, env, renderer } = session;
    if (renderer.scene.space) return this.#pickInSpace(session, e);
    const all = await renderer.scene.positions(lab);
    // While following, the camera is wherever the agent is.
    if (camera.follow && !this.hurry) [camera.x, camera.y] = all.subarray(camera.picked * 2);
    const [x, y] = this.#toWorld(e);
    const size = env.wraps ? env.bounds[2] : Infinity;
    const gap = (d) => Math.min(Math.abs(d) % size, size - (Math.abs(d) % size));
    let best = 0, near = Infinity;
    for (let i = 0; i < all.length / 2; i++) {
      const d = Math.hypot(gap(all[i * 2] - x), gap(all[i * 2 + 1] - y));
      if (d < near) [best, near] = [i, d];
    }
    this.#choose(session, best);
  }

  /** Follows the drone under the pointer. Where there is none, goes back to the whole scene. */
  async #pickInSpace(session, e) {
    const { camera, lab, renderer } = session;
    const leave = () => ((camera.follow = false), this.onLeave());
    if (!e && camera.follow) return leave();
    const box = canvas.getBoundingClientRect();
    const pointer = e ? [e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2] : [0, 0];
    const view = this.view(box.width, box.height, 1, this.rooms());
    const [at, { target, ...axes }] = await Promise.all([renderer.scene.positions(lab), eyeOf(lab, renderer.eye)]);
    const best = pickAt({ ...orbit(view, box.width, box.height), ...axes }, target, at, lab.sim.n, pointer, {
      reach: e ? REACH : Infinity,
      reaches: renderer.scene.reaches,
      picked: camera.picked,
      follow: view.follow > 0.5,
    });
    if (best !== null) this.#choose(session, best);
    else if (camera.follow) leave();
  }

  #choose({ camera, renderer }, agent) {
    camera.picked = agent;
    camera.follow = !renderer.scene.fit;
    this.onPick(agent);
  }

  #wheel(e) {
    if (this.scene.fit) return;
    e.preventDefault();
    this.zoom(Math.exp(-e.deltaY * 0.0015));
  }

  #key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // the browser's own shortcuts
    const session = this.current();
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrow && this.scene.fit) {
      const n = session.lab.sim.n;
      this.#choose(session, (session.camera.picked + arrow[0] - arrow[1] + n) % n);
    } else if (arrow) this.#pan(arrow[0] * 40, arrow[1] * 40);
    else if (e.key === '+') this.zoom(1.2);
    else if (e.key === '-') this.zoom(1 / 1.2);
    else if (e.key === ' ') this.onPause();
    else if (e.key === 'Enter') this.tool === LOOK ? this.#pickNear() : this.#paint(this.#toWorld());
    else return;
    e.preventDefault();
  }
}
