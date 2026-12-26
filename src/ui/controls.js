// Human pilot input: keyboard, mouse, touch stick, or gamepad.
const KEY_UP = 0.12; // seconds to reach full input
const KEY_DOWN = 0.08; // seconds to return to zero
const MOUSE_RADIUS = 0.35; // share of the smaller window side for full deflection
const MOUSE_DEAD = 0.06;
const MOUSE_WAKE = 12; // px the mouse must travel before taking control back
const TOUCH_REACH = 64; // CSS px from the stick centre to full deflection
const TOUCH_DEAD = 0.08;
const PAD_DEAD = 0.12;
const PAD_TRIGGER = 0.05; // ignores resting trigger noise when deciding takeover

const DIRECTIONS = {
  ArrowLeft: ['turn', -1],
  KeyA: ['turn', -1],
  ArrowRight: ['turn', 1],
  KeyD: ['turn', 1],
  ArrowUp: ['climb', 1],
  KeyW: ['climb', 1],
  ArrowDown: ['climb', -1],
  KeyS: ['climb', -1],
  Space: ['push', 1],
  ShiftLeft: ['push', -1],
  ShiftRight: ['push', -1],
};
const BLOCKED = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space']);

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const isInteractive = (target) =>
  Boolean(target?.closest?.('button, input, a, select, textarea, [contenteditable]'));

/** Applies a dead zone and softens response near the centre. */
export function curve(x, dead) {
  const magnitude = Math.min(1, Math.abs(x));
  if (magnitude <= dead) return 0;
  const scaled = (magnitude - dead) / (1 - dead);
  return Math.sign(x) * scaled ** 1.5;
}

/** Moves `value` toward `target` using `up` time away from zero and `down` back to it. */
export function approach(value, target, up, down, seconds) {
  if (!(seconds > 0)) return value;
  const towardZero = value !== 0 && (Math.sign(target) !== Math.sign(value) || Math.abs(target) < Math.abs(value));
  const step = seconds / (towardZero ? down : up);
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

/** Keeps an offset within a circle of radius `reach`. */
export function limit(dx, dy, reach) {
  const distance = Math.hypot(dx, dy);
  if (distance <= reach) return { dx, dy };
  const scale = reach / distance;
  return { dx: dx * scale, dy: dy * scale };
}

/** The first gamepad someone is touching, or null. */
function readPad() {
  let pads = [];
  try {
    pads = navigator.getGamepads?.() ?? [];
  } catch {} // the page is not allowed to read them
  for (const pad of pads) {
    if (!pad?.connected) continue;
    const turn = curve(pad.axes[0] ?? 0, PAD_DEAD);
    const climb = curve(-(pad.axes[1] ?? 0), PAD_DEAD);
    const left = pad.buttons[6]?.value ?? 0;
    const right = pad.buttons[7]?.value ?? 0;
    if (turn || climb || left > PAD_TRIGGER || right > PAD_TRIGGER) return { turn, climb, push: right - left };
  }
  return null;
}

export class Controls {
  #area;
  #say;
  #running = false;
  #listeners;
  #by;
  #keys = new Set();
  #keyState = { turn: 0, climb: 0, push: 0 };
  #mousePos = null;
  #mouseTravel = 0;
  #keyed = false; // after a key, the mouse has to be clicked to take over: moving it out of the way is not flying
  #mouseButtons = 0;
  #stickId = null;
  #boostIds = new Set();
  #padActive = false;

  constructor(area, say) {
    this.#area = area;
    this.#say = say;
    this.#by = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys';
    this.stick = null; // where the thumb landed and how far it has moved, in CSS px
  }

  get by() {
    return this.#by;
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    const on = (target, type, handle) => target.addEventListener(type, handle, { signal });
    on(window, 'keydown', (e) => this.#onKeyDown(e));
    on(window, 'keyup', (e) => this.#keys.delete(e.code));
    on(window, 'blur', () => this.release());
    on(document, 'visibilitychange', () => document.hidden && this.release());
    on(window, 'pointermove', (e) => this.#onMouseMove(e));
    on(window, 'pointerdown', (e) => this.#onMouseDown(e));
    on(window, 'pointerup', (e) => this.#onMouseUp(e));
    on(window, 'contextmenu', (e) => e.preventDefault());
    on(this.#area, 'pointerdown', (e) => this.#onTouchDown(e));
    on(this.#area, 'pointermove', (e) => this.#onTouchMove(e));
    on(this.#area, 'pointerup', (e) => this.#onTouchUp(e));
    on(this.#area, 'pointercancel', (e) => this.#onTouchUp(e));
  }

  stop() {
    if (!this.#running) return;
    this.#running = false;
    this.#listeners.abort();
    this.release();
    this.#keyed = false;
    this.#padActive = false;
  }

  read(seconds) {
    if (!this.#running) return { turn: 0, climb: 0, push: 0 };
    this.#updateKeys(seconds);
    const pad = readPad();
    if (pad && !this.#padActive) this.#setBy('pad');
    this.#padActive = Boolean(pad);

    if (this.#by === 'keys') return { ...this.#keyState };
    if (this.#by === 'mouse') return this.#readMouse();
    if (this.#by === 'touch') return this.#readTouch();
    return pad ?? { turn: 0, climb: 0, push: 0 };
  }

  #setBy(next) {
    if (next !== 'mouse') this.#mouseTravel = 0;
    if (next === this.#by) return;
    this.#by = next;
    this.#say(next);
  }

  /** Lets go of everything, until someone touches something again. */
  release() {
    this.#keys.clear();
    this.#keyState = { turn: 0, climb: 0, push: 0 };
    this.#mouseButtons = 0;
    this.#mousePos = null;
    this.#mouseTravel = 0;
    this.#stickId = null;
    this.#boostIds.clear();
    this.stick = null;
  }

  #onKeyDown(e) {
    if (e.ctrlKey || e.altKey || e.metaKey || isInteractive(e.target)) return;
    if (BLOCKED.has(e.code)) e.preventDefault();
    if (!DIRECTIONS[e.code]) return;
    const fresh = !e.repeat && !this.#keys.has(e.code);
    this.#keys.add(e.code);
    this.#keyed = true;
    if (fresh) this.#setBy('keys');
  }

  #updateKeys(seconds) {
    const target = { turn: 0, climb: 0, push: 0 };
    // Arrows and WASD share an axis, so holding both does not double the target.
    const held = new Set([...this.#keys].map((code) => DIRECTIONS[code].join()));
    for (const entry of held) {
      const [axis, sign] = entry.split(',');
      target[axis] += Number(sign);
    }
    for (const axis of ['turn', 'climb', 'push']) {
      this.#keyState[axis] = approach(this.#keyState[axis], target[axis], KEY_UP, KEY_DOWN, seconds);
    }
  }

  #onMouseMove(e) {
    if (e.pointerType !== 'mouse') return;
    this.#mouseButtons = e.buttons;
    const x = e.clientX;
    const y = e.clientY;
    // Skip the first reading so entering the window does not look like a jump from (0, 0).
    if (!this.#mousePos) {
      this.#mousePos = { x, y };
      return;
    }
    this.#mouseTravel += Math.hypot(x - this.#mousePos.x, y - this.#mousePos.y);
    this.#mousePos = { x, y };
    if (this.#by !== 'mouse' && !this.#keyed && this.#mouseTravel > MOUSE_WAKE) this.#setBy('mouse');
  }

  #onMouseDown(e) {
    if (e.pointerType !== 'mouse' || isInteractive(e.target)) return;
    this.#mouseButtons = e.buttons;
    this.#mousePos = { x: e.clientX, y: e.clientY };
    this.#keyed = false;
    this.#setBy('mouse');
  }

  #onMouseUp(e) {
    if (e.pointerType !== 'mouse') return;
    this.#mouseButtons = e.buttons;
  }

  #readMouse() {
    const push = (this.#mouseButtons & 1 ? 1 : 0) - (this.#mouseButtons & 2 ? 1 : 0);
    if (!this.#mousePos) return { turn: 0, climb: 0, push };
    const width = window.innerWidth;
    const height = window.innerHeight;
    const radius = MOUSE_RADIUS * Math.min(width, height);
    return {
      turn: curve((this.#mousePos.x - width / 2) / radius, MOUSE_DEAD),
      climb: curve(-(this.#mousePos.y - height / 2) / radius, MOUSE_DEAD),
      push,
    };
  }

  #onTouchDown(e) {
    if (e.pointerType !== 'touch' || isInteractive(e.target)) return;
    this.#area.setPointerCapture(e.pointerId);
    this.#setBy('touch');
    if (this.#stickId === null) {
      this.#stickId = e.pointerId;
      this.stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    } else if (e.pointerId !== this.#stickId) {
      this.#boostIds.add(e.pointerId);
    }
  }

  #onTouchMove(e) {
    if (e.pointerType !== 'touch' || e.pointerId !== this.#stickId) return;
    this.#setBy('touch');
    Object.assign(this.stick, limit(e.clientX - this.stick.x, e.clientY - this.stick.y, TOUCH_REACH));
  }

  #onTouchUp(e) {
    if (e.pointerId === this.#stickId) {
      this.#stickId = null;
      this.stick = null;
    } else {
      this.#boostIds.delete(e.pointerId);
    }
  }

  #readTouch() {
    const push = this.#boostIds.size > 0 ? 1 : 0;
    if (!this.stick) return { turn: 0, climb: 0, push };
    return {
      turn: curve(this.stick.dx / TOUCH_REACH, TOUCH_DEAD),
      climb: curve(-this.stick.dy / TOUCH_REACH, TOUCH_DEAD),
      push,
    };
  }
}
