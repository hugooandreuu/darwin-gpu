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
const INTERACTIVE = new Set(['BUTTON', 'INPUT', 'A', 'SELECT', 'TEXTAREA']);

const clamp = (value, low = -1, high = 1) => Math.min(high, Math.max(low, value));

/** Applies a dead zone and softens response near the centre. */
export function curve(x, dead = 0, power = 1.5) {
  const magnitude = Math.min(1, Math.abs(x));
  if (magnitude <= dead) return 0;
  const scaled = (magnitude - dead) / (1 - dead);
  return Math.sign(x) * scaled ** power;
}

/** Moves `value` toward `target` using `up` time away from zero and `down` back to it. */
export function approach(value, target, up, down, seconds) {
  if (!(seconds > 0) || value === target) return value;
  const towardZero = value !== 0 && (Math.sign(target) !== Math.sign(value) || Math.abs(target) < Math.abs(value));
  const time = towardZero ? down : up;
  const step = time > 0 ? seconds / time : Infinity;
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

/** Keeps an offset within a circle of radius `reach`. */
export function limit(dx, dy, reach) {
  const distance = Math.hypot(dx, dy);
  if (distance <= reach || distance === 0) return { dx, dy };
  const scale = reach / distance;
  return { dx: dx * scale, dy: dy * scale };
}

function isInteractive(target) {
  if (!target) return false;
  if (typeof target.closest === 'function') {
    return Boolean(target.closest('button, input, a, select, textarea, [contenteditable]'));
  }
  return INTERACTIVE.has(target.tagName?.toUpperCase?.());
}

function triggerValue(button) {
  if (!button) return 0;
  const raw = typeof button.value === 'number' ? button.value : button.pressed ? 1 : 0;
  return clamp(raw, 0, 1);
}

function readPad() {
  const list = globalThis.navigator?.getGamepads?.();
  if (!list) return null;
  let idle = null;
  for (const pad of list) {
    if (!pad || pad.connected === false) continue;
    const turn = curve(pad.axes?.[0] ?? 0, PAD_DEAD);
    const climb = curve(-(pad.axes?.[1] ?? 0), PAD_DEAD);
    const right = triggerValue(pad.buttons?.[7]);
    const left = triggerValue(pad.buttons?.[6]);
    const active = turn !== 0 || climb !== 0 || right > PAD_TRIGGER || left > PAD_TRIGGER;
    if (active) return { turn, climb, push: clamp(right - left, -1, 1), active: true };
    if (!idle) idle = { turn: 0, climb: 0, push: 0, active: false };
  }
  return idle;
}

export class Controls {
  #area;
  #say;
  #win = null;
  #doc = null;
  #running = false;
  #by;
  #keys = new Set();
  #keyState = { turn: 0, climb: 0, push: 0 };
  #mousePos = null;
  #mouseTravel = 0;
  #keyed = false; // after a key, the mouse has to be clicked to take over: moving it out of the way is not flying
  #mouseButtons = 0;
  #stickId = null;
  #stickOrigin = null;
  #stickDelta = { dx: 0, dy: 0 };
  #boostIds = new Set();
  #padActive = false;
  #bound;

  constructor(area, say = () => {}) {
    this.#area = area;
    this.#say = say;
    this.#by = globalThis.matchMedia?.('(pointer: coarse)')?.matches ? 'touch' : 'keys';
    this.stick = null;
    this.#bound = {
      keydown: (e) => this.#onKeyDown(e),
      keyup: (e) => this.#keys.delete(e.code),
      blur: () => this.#releaseAll(),
      visibilitychange: () => {
        if (this.#doc?.hidden || this.#doc?.visibilityState === 'hidden') this.#releaseKeys();
      },
      pointermove: (e) => this.#onMouseMove(e),
      pointerdown: (e) => this.#onMouseDown(e),
      pointerup: (e) => this.#onMouseUp(e),
      contextmenu: (e) => e.preventDefault?.(),
      touchdown: (e) => this.#onTouchDown(e),
      touchmove: (e) => this.#onTouchMove(e),
      touchup: (e) => this.#onTouchUp(e),
    };
  }

  get by() {
    return this.#by;
  }

  start() {
    if (this.#running) return;
    this.#running = true;
    this.#win = globalThis.window ?? null;
    this.#doc = globalThis.document ?? null;
    if (this.#win) {
      this.#win.addEventListener('keydown', this.#bound.keydown);
      this.#win.addEventListener('keyup', this.#bound.keyup);
      this.#win.addEventListener('blur', this.#bound.blur);
      this.#win.addEventListener('pointermove', this.#bound.pointermove);
      this.#win.addEventListener('pointerdown', this.#bound.pointerdown);
      this.#win.addEventListener('pointerup', this.#bound.pointerup);
      this.#win.addEventListener('contextmenu', this.#bound.contextmenu);
    }
    this.#doc?.addEventListener('visibilitychange', this.#bound.visibilitychange);
    if (this.#area) {
      this.#area.addEventListener('pointerdown', this.#bound.touchdown);
      this.#area.addEventListener('pointermove', this.#bound.touchmove);
      this.#area.addEventListener('pointerup', this.#bound.touchup);
      this.#area.addEventListener('pointercancel', this.#bound.touchup);
    }
  }

  stop() {
    if (!this.#running) return;
    this.#running = false;
    if (this.#win) {
      this.#win.removeEventListener('keydown', this.#bound.keydown);
      this.#win.removeEventListener('keyup', this.#bound.keyup);
      this.#win.removeEventListener('blur', this.#bound.blur);
      this.#win.removeEventListener('pointermove', this.#bound.pointermove);
      this.#win.removeEventListener('pointerdown', this.#bound.pointerdown);
      this.#win.removeEventListener('pointerup', this.#bound.pointerup);
      this.#win.removeEventListener('contextmenu', this.#bound.contextmenu);
    }
    this.#doc?.removeEventListener('visibilitychange', this.#bound.visibilitychange);
    if (this.#area) {
      this.#area.removeEventListener('pointerdown', this.#bound.touchdown);
      this.#area.removeEventListener('pointermove', this.#bound.touchmove);
      this.#area.removeEventListener('pointerup', this.#bound.touchup);
      this.#area.removeEventListener('pointercancel', this.#bound.touchup);
    }
    this.#win = null;
    this.#doc = null;
    this.#releaseAll();
    this.#mousePos = null;
    this.#mouseTravel = 0;
    this.#keyed = false;
    this.#stickId = null;
    this.#stickOrigin = null;
    this.#stickDelta = { dx: 0, dy: 0 };
    this.#boostIds.clear();
    this.stick = null;
    this.#padActive = false;
  }

  read(seconds = 0) {
    if (!this.#running) return { turn: 0, climb: 0, push: 0 };
    this.#updateKeys(seconds);
    const pad = readPad();
    const active = Boolean(pad?.active);
    if (active && !this.#padActive) this.#setBy('pad');
    this.#padActive = active;

    if (this.#by === 'keys') return { ...this.#keyState };
    if (this.#by === 'mouse') return this.#readMouse();
    if (this.#by === 'touch') return this.#readTouch();
    return pad ? { turn: pad.turn, climb: pad.climb, push: pad.push } : { turn: 0, climb: 0, push: 0 };
  }

  #setBy(next) {
    if (next !== 'mouse') this.#mouseTravel = 0;
    if (next === this.#by) return;
    this.#by = next;
    this.#say(next);
  }

  #releaseKeys() {
    this.#keys.clear();
    this.#keyState = { turn: 0, climb: 0, push: 0 };
  }

  #releaseAll() {
    this.#releaseKeys();
    this.#mouseButtons = 0;
  }

  #onKeyDown(e) {
    if (e.ctrlKey || e.altKey || e.metaKey || isInteractive(e.target)) return;
    if (BLOCKED.has(e.code)) e.preventDefault?.();
    if (!DIRECTIONS[e.code]) return;
    const fresh = !e.repeat && !this.#keys.has(e.code);
    this.#keys.add(e.code);
    this.#keyed = true;
    if (fresh) this.#setBy('keys');
  }

  #updateKeys(seconds) {
    const target = { turn: 0, climb: 0, push: 0 };
    const seen = { turn: new Set(), climb: new Set(), push: new Set() };
    for (const code of this.#keys) {
      const entry = DIRECTIONS[code];
      if (!entry) continue;
      const [axis, sign] = entry;
      // Arrows and WASD share an axis so holding both does not double the target.
      if (seen[axis].has(sign)) continue;
      seen[axis].add(sign);
      target[axis] += sign;
    }
    for (const axis of ['turn', 'climb', 'push']) {
      this.#keyState[axis] = approach(this.#keyState[axis], target[axis], KEY_UP, KEY_DOWN, seconds);
    }
  }

  #onMouseMove(e) {
    if (e.pointerType !== 'mouse') return;
    if (typeof e.buttons === 'number') this.#mouseButtons = e.buttons;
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
    if (typeof e.buttons === 'number') this.#mouseButtons = e.buttons;
    else if (e.button === 0) this.#mouseButtons |= 1;
    else if (e.button === 2) this.#mouseButtons |= 2;
    this.#mousePos = { x: e.clientX, y: e.clientY };
    this.#keyed = false;
    this.#setBy('mouse');
  }

  #onMouseUp(e) {
    if (e.pointerType !== 'mouse') return;
    if (typeof e.buttons === 'number') this.#mouseButtons = e.buttons;
    else if (e.button === 0) this.#mouseButtons &= ~1;
    else if (e.button === 2) this.#mouseButtons &= ~2;
  }

  #readMouse() {
    const push = (this.#mouseButtons & 1 ? 1 : 0) - (this.#mouseButtons & 2 ? 1 : 0);
    if (!this.#mousePos) return { turn: 0, climb: 0, push };
    const width = this.#win?.innerWidth || 1;
    const height = this.#win?.innerHeight || 1;
    const radius = Math.max(1, MOUSE_RADIUS * Math.min(width, height));
    return {
      turn: curve((this.#mousePos.x - width / 2) / radius, MOUSE_DEAD),
      climb: curve(-(this.#mousePos.y - height / 2) / radius, MOUSE_DEAD),
      push,
    };
  }

  #onTouchDown(e) {
    if (e.pointerType !== 'touch' || isInteractive(e.target)) return;
    try {
      this.#area.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic or already-released pointers cannot always be captured.
    }
    this.#setBy('touch');
    if (this.#stickId === null) {
      this.#stickId = e.pointerId;
      this.#stickOrigin = { x: e.clientX, y: e.clientY };
      this.#stickDelta = { dx: 0, dy: 0 };
      this.stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0, reach: TOUCH_REACH };
    } else if (e.pointerId !== this.#stickId) {
      this.#boostIds.add(e.pointerId);
    }
  }

  #onTouchMove(e) {
    if (e.pointerType !== 'touch' || e.pointerId !== this.#stickId) return;
    this.#setBy('touch');
    const { dx, dy } = limit(e.clientX - this.#stickOrigin.x, e.clientY - this.#stickOrigin.y, TOUCH_REACH);
    this.#stickDelta = { dx, dy };
    this.stick = { x: this.#stickOrigin.x, y: this.#stickOrigin.y, dx, dy, reach: TOUCH_REACH };
  }

  #onTouchUp(e) {
    if (e.pointerId === this.#stickId) {
      this.#stickId = null;
      this.#stickOrigin = null;
      this.#stickDelta = { dx: 0, dy: 0 };
      this.stick = null;
    } else {
      this.#boostIds.delete(e.pointerId);
    }
  }

  #readTouch() {
    const push = this.#boostIds.size > 0 ? 1 : 0;
    if (this.#stickId === null) return { turn: 0, climb: 0, push };
    return {
      turn: curve(this.#stickDelta.dx / TOUCH_REACH, TOUCH_DEAD),
      climb: curve(-this.#stickDelta.dy / TOUCH_REACH, TOUCH_DEAD),
      push,
    };
  }
}
