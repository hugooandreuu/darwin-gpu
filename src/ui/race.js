// The race: your best drone against another one on the same circuit, and the challenge that arrives in a link.
// duel.js flies it whole before it starts; here it is watched at real speed. The training waits meanwhile, untouched.
// A person can also take the place of the first drone, with pilot.js: then that one is flown as it is watched.
import drone from '../envs/drone.js';
import { Renderer } from '../render/renderer.js';
import { between, orbit, project, within } from '../render/space.js';
import { Controls } from './controls.js';
import { $, calm, copy, el } from './dom.js';
import { CANDIDATES, CIRCUITS, ENOUGH, LAP, LIMIT, Tryout, better, fly, haste, judge, over } from './duel.js';
import { SECOND } from './front.js';
import { GENERATIONS, HOUSE } from './house.js';
import { local, t } from './i18n.js';
import { lapFrom, layLap, possible, readLap, writeLap } from './lap.js';
import { LinkError, readLink, writeLink } from './link.js';
import { CRUISE, FAST, Pilot, ROUND, TIME } from './pilot.js';
import { Records, daily } from './records.js';
import { Sound } from './sound.js';

export const RACE = '#race='; // the address of a challenge, before the text that link.js or lap.js writes
const EVERY = 5; // generations between two tryouts
const COUNTDOWN = [3, 700]; // from this number, ms each
const AFTERWARDS = 30; // steps between the end of the race and its result
const STILL = 3 * SECOND; // with reduced motion, the moment of the lap that a challenge shows
const AWAY = [0, 1000, 0]; // where whoever is out waits, out of sight
const CHASE = { far: 3.4, pitch: 0.2, above: 0.45 }; // the camera behind whoever flies by hand
const JUMP = 1; // metres in one step: whoever moves this much has been taken somewhere else
const TOUCHING = 0.5; // metres
const NEWS = 1.5 * SECOND; // how long a crash is told, and the time at a ring
const WIDER = 0.22; // how much the view opens at full speed
const HINTS = { keys: 'flyKeys', mouse: 'flyMouse', touch: 'flyTouch', pad: 'flyPad' };
const [MINE, RIVAL] = [0, 1];
/** The best brain of a session, unless its training has started over since. */
const racerOf = (of) => (of?.racer?.epoch === of?.lab.epoch ? (of?.racer ?? null) : null);
const seconds = (steps, digits = 2) => local((steps / SECOND).toFixed(digits));
const anySeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

export class Race {
  /** @param current () => session; @param play () => sets the training going; @param changed () => what the front page says is another thing */
  constructor({ current, play, changed }) {
    Object.assign(this, { current, play, changed, on: false, phase: null, notice: null, asked: 0 });
    this.device = new Promise((ok) => (this.begin = (device, stage) => ((this.stage = stage), ok(device)))); // until there is one, a challenge only shows its text
    this.house = { ...readLink(HOUSE), house: true, seed: null };
    this.rival = this.foe = this.house; // the one to beat, and the one in the race on screen, which may be your own AI
    this.records = new Records();
    this.sound = new Sound(this.records.muted);
    this.records.changed = () => {
      this.sound.mute(this.records.muted); // from another tab
      this.show();
    };
    const sizes = new ResizeObserver(() => this.#fit());
    for (const id of ['race', 'race-end']) sizes.observe($(id));
    this.controls = new Controls($('race'), () => this.#hint());
    this.board = [MINE, RIVAL].map((i) => {
      const [name, state] = [el('span', { className: 'name' }), el('span', { className: 'state' })];
      const pips = Array.from({ length: LAP }, () => el('i'));
      const side = i === MINE ? 'mine' : 'rival';
      const row = el('li', { className: side }, el('b', { className: 'mark' }), name, el('span', { className: 'pips', 'aria-hidden': 'true' }, ...pips), state);
      const tag = el('p', { className: `tag ${side}`, 'aria-hidden': 'true' }, el('b', { className: 'mark' }), el('span'));
      return { row, name, state, pips, tag };
    });
    $('race-board').append(...this.board.map((b) => b.row));
    $('race').prepend(...this.board.map((b) => b.tag));

    $('fly-it').onclick = () => this.pilot();
    $('race-fly').onclick = () => this.pilot(this.seed, this.phase !== 'challenge' && !this.foe.own);
    $('race-go').onclick = () => this.start();
    $('race-train').onclick = () => (this.phase === 'challenge' && this.ready ? this.start() : (this.close(), this.play()));
    const again = (seed) => (this.flown ? this.pilot(seed, !!this.foe.own) : this.start(seed));
    $('race-again').onclick = () => again(this.seed);
    $('race-other').onclick = () => again(anySeed());
    $('race-sound').onclick = () => {
      this.#mute();
      $('race').focus({ preventScroll: true }); // the keys fly again
    };
    $('race-leave').onclick = $('race-back').onclick = () => this.close();
    $('race-invite').onclick = () => {
      $('race-form').hidden = false;
      this.show();
      $('race-name').focus();
    };
    $('race-form').onsubmit = (e) => (e.preventDefault(), this.#copy());
    $('race-share').hidden = !navigator.share;
    $('race-share').onclick = () => navigator.share({ title: 'Darwin GPU', text: this.flown ? t('flyShareText', { s: seconds(this.flight.runs[MINE].done) }) : t('raceShareText'), url: this.#link() }).catch(() => {}); // closing the menu is no error
    $('race-name').oninput = () => ($('race-copy').textContent = t('copy'));
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.on) this.close();
      if (!this.flown || !this.flight || !$('race-form').hidden || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      if (e.code === 'KeyR') again(this.seed);
      if (e.code === 'KeyM') this.#mute();
    });
  }

  // ── Before the race ───────────────────────────────────────────────────────

  /** The best brain that the tryouts have found in the training on screen, or null. */
  get racer() {
    return racerOf(this.current());
  }

  get ready() {
    return (this.racer?.share ?? 0) >= ENOUGH;
  }

  /** What is missing for the race, or who waits in it. */
  get note() {
    const { racer, rival } = this;
    const values = { need: Math.ceil(ENOUGH * CIRCUITS), all: CIRCUITS, laps: racer?.laps, name: rival.name, g: GENERATIONS };
    const who = rival.house ? '' : t(rival.name ? 'raceWaits' : 'raceWaitsNobody', values);
    if (this.ready) return `${t('raceReady', values)} ${who || t('raceHouse', values)}`;
    return `${who} ${t('raceNeeds', values)} ${racer ? t('raceSoFar', values) : ''}`.trim();
  }

  /** While the training goes on, tries its best brains every few generations. Call it once per frame. */
  async prepare() {
    const of = this.current();
    const { lab, loaded } = of;
    const { epoch, generation } = lab;
    if (this.tryout && (this.tryout.about.lab !== lab || this.tryout.about.epoch !== epoch)) this.#drop();
    if (this.tryout) {
      const { lab: _, ...result } = (await this.tryout.advance()) ?? {};
      if (!result.weights) return;
      this.#drop();
      const best = racerOf(of); // by now, another challenge may be on screen
      if (!best || better(result, best)) of.racer = result;
      return this.changed();
    }
    const last = of.tried?.epoch === epoch ? of.tried.generation : loaded ? -EVERY : 0;
    if (generation < last + EVERY) return;
    of.tried = { epoch, generation };
    const brains = new Float32Array(await lab.sim.read(lab.sim.weights, 0, CANDIDATES * lab.sim.W * 4)); // the best ones survive in the first places
    this.tryout = await Tryout.create(await this.device, drone, lab.options, brains, { lab, epoch, generation });
  }

  #drop() {
    this.tryout.destroy();
    this.tryout = null;
  }

  /** The challenge is no longer in the address: the drone to beat is the one of the house again. */
  forget() {
    this.rival = this.house;
    this.notice = null;
    this.close();
    this.changed();
  }

  /** Someone arrives with a challenge: its drone flies its circuit. A text that cannot be read is told, and nobody comes with it. */
  open(text) {
    try {
      this.rival = text.startsWith('lap') ? { ...readLap(text), lap: true } : readLink(text);
      if (this.rival.lap && !possible(this.rival)) throw new LinkError('damaged');
    } catch (error) {
      if (!(error instanceof LinkError)) throw error;
      this.forget();
      this.notice = { unknownVersion: 'raceVersion', mismatch: 'raceMismatch' }[error.message] ?? 'raceDamaged';
      return this.changed();
    }
    this.notice = null;
    this.seed = this.rival.seed;
    this.#enter('challenge', this.rival); // it goes in both places, and only the second one is seen
  }

  /** The best drone of the training, after going through a link. */
  #trained(seed) {
    return readLink(writeLink(this.current().lab.export(this.racer.weights, { generations: this.racer.generation }), { seed })).brain;
  }

  /** The best drone of the training against the rival, both after going through a link. */
  start(seed = this.rival.seed ?? anySeed()) {
    this.seed = seed;
    this.notice = null;
    this.mine = this.#trained(seed);
    this.#enter('ready', this.rival, { brain: this.mine });
  }

  /** You fly, against the rival or against the best drone of your training. With no other circuit asked for, on the one of today. */
  pilot(seed = this.rival.seed ?? daily(), own = false) {
    this.sound.start();
    if (!own && this.rival.lap) seed = this.rival.seed; // a lap by hand is only of its circuit
    // To try again there is nothing to fly beforehand: the other one is already recorded.
    const kept = this.flown && seed === this.seed && !!this.foe.own === own ? this.flight : null;
    this.seed = seed;
    this.notice = null;
    this.#enter('ready', kept ? this.foe : own ? { own, brain: this.#trained(seed) } : this.rival, { flown: true, kept });
  }

  async #enter(phase, foe, { brain = foe.brain ?? this.house.brain, flown = false, kept = null } = {}) {
    const mine = ++this.asked;
    this.#land();
    Object.assign(this, { on: true, phase, foe, flown, flight: null, at: 0, camera: null, said: null, told: [], speeds: [[0], [0]], heard: { count: COUNTDOWN[0] + 1, rings: 0, crashes: 0 }, split: null });
    document.body.classList.add('racing');
    document.body.classList.toggle('flying', flown);
    if (flown) this.controls.start();
    $('stage').inert = true;
    $('race').hidden = false;
    $('race-form').hidden = true;
    this.show();
    $(phase === 'challenge' ? 'race-title' : flown ? 'race' : 'race-leave').focus({ preventScroll: true });
    const device = await this.device;
    const wanted = () => mine === this.asked; // nothing else was asked meanwhile
    const limit = flown || foe.lap ? TIME : LIMIT; // a lap by hand has more time, and then so does whoever flies against it
    const flight = kept ?? (wanted() && (await fly(device, drone, [brain, foe.brain ?? brain], this.seed, limit, wanted)));
    if (!flight || !wanted()) return;
    if (!kept && foe.lap) flight.runs[RIVAL] = layLap(flight.states, flight.layout, flight.count, RIVAL, foe);
    const pilot = flown ? await Pilot.create(device, drone, flight, MINE, this.seed) : null;
    if (!wanted()) return pilot?.destroy();
    const size = flight.count * flight.layout.stride;
    if (!this.renderer) {
      const state = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      this.world = { env: drone, n: flight.count, buffers: { state }, envBuffers: {}, step: 0, seed: 0 };
      this.renderer = new Renderer(device, this.world);
    }
    Object.assign(this, { flight, flier: pilot });
    // Until they move, the camera looks where the first second takes them.
    const [from, to] = [0, SECOND].map((step) => new Float32Array(flight.states, step * size + flight.layout.at.pos, 3));
    this.heading = Math.atan2(from[0] - to[0], from[2] - to[2]);
    this.finish = pilot ? Infinity : Math.max(...this.#racing.map((run) => over(run, limit))); // whoever flies by hand has not flown yet
    this.end = this.finish + AFTERWARDS;
    if (phase === 'ready') Object.assign(this, { phase: 'countdown', left: COUNTDOWN[0] * COUNTDOWN[1] });
    else if (calm.matches) this.at = Math.min(STILL, (flight.runs[RIVAL].gone ?? Infinity) - 1); // or just before it crashes
    this.show();
  }

  /** Nobody flies by hand any more. */
  #land() {
    this.flier?.destroy();
    this.flier = null;
    this.controls.stop();
    this.sound.fly(null);
  }

  close() {
    this.asked++;
    if (!this.on) return;
    const back = !this.flown && this.phase !== 'challenge' && this.ready ? 'race-go' : 'fly-it';
    this.#land();
    this.sound.stop();
    this.renderer?.destroy();
    this.world?.buffers.state.destroy();
    Object.assign(this, { on: false, phase: null, flown: false, flight: null, renderer: null, world: null });
    document.body.classList.remove('racing', 'flying');
    $('stage').inert = false;
    $('race').hidden = true;
    this.changed();
    $(back).focus({ preventScroll: true });
  }

  // ── The race ──────────────────────────────────────────────────────────────

  /** Moves the race on and draws it. */
  async frame(elapsed) {
    if (!this.flight) return;
    const { asked, flier: pilot } = this;
    const wish = this.controls.read(elapsed / 1000);
    if (this.phase === 'countdown') {
      this.left -= elapsed;
      if (this.left <= 0) this.phase = 'race';
    } else if (this.phase !== 'challenge' || !calm.matches) this.at = Math.min(this.at + (elapsed / 1000) * SECOND * this.#haste(), this.flight.last);
    if (pilot && this.phase !== 'countdown') {
      await pilot.advance(Math.floor(this.at) + 1, pilot.over ? ROUND : wish);
      if (asked !== this.asked) return; // it was left, or started again, meanwhile
      this.at = Math.min(this.at, pilot.step);
      if (pilot.over && this.finish === Infinity) {
        this.finish = pilot.run.done || TIME;
        this.end = this.finish + AFTERWARDS;
      }
    }
    if (this.phase === 'race' && this.at >= this.end) {
      this.phase = 'over';
      this.controls.stop();
      document.body.classList.remove('flying');
      this.#mark();
      this.show();
      $('race-title').focus({ preventScroll: true });
    }
    if (this.phase === 'challenge' && this.at >= this.end + SECOND) this.at = 0;
    this.#draw(this.#pose(), elapsed / 1000);
    if (this.flier) this.#hear();
    this.#tell();
  }

  /** Whose laps count: in a challenge, only the one that is shown. */
  get #racing() {
    return this.phase === 'challenge' ? [this.flight.runs[RIVAL]] : this.flight.runs;
  }

  #haste() {
    return this.flown ? 1 : haste(this.#racing, this.at, this.flight.limit);
  }

  /** Puts both drones where they are now, between two steps, and says where that is: null for whoever is out. */
  #pose() {
    const { flight, at, world } = this;
    const { layout, count: n, states, last, runs } = flight;
    const step = Math.floor(at);
    const words = layout.stride / 4;
    const read = (Kind, s, i) => new Kind(states, (s * n + i) * layout.stride, words);
    const now = new Float32Array(n * words);
    const whole = new Uint32Array(now.buffer);
    const out = (i, s) => s >= (runs[i].gone ?? Infinity) || (this.phase === 'challenge' && i === MINE);
    const places = runs.map((_, i) => {
      whole.set(read(Uint32Array, step, i), i * words);
      const get = (name) => i * words + layout.at[name] / 4;
      const place = get('pos');
      if (out(i, step)) {
        now.set(AWAY, place);
        whole[get('course')] = read(Uint32Array, 0, i)[layout.at.course / 4];
        // The next ring that is lit is the one of your drone. Without it, that of the other one.
        const from = [MINE, RIVAL].find((k) => !out(k, step));
        whole[get('ring')] = from === undefined ? runs[i].rings : read(Uint32Array, step, from)[layout.at.ring / 4];
        return null;
      }
      if (step < last && !out(i, step + 1)) {
        const [a, b] = [step, step + 1].map((s) => read(Float32Array, s, i));
        const moved = [0, 1, 2].map((k) => b[layout.at.pos / 4 + k] - a[layout.at.pos / 4 + k]);
        const jumped = Math.hypot(...moved) > JUMP; // back to its last ring: there is nothing between
        for (const [name, type] of drone.state) {
          if (!type.startsWith('vec')) continue;
          for (let k = layout.at[name] / 4, end = k + +type[3]; k < end; k++) now[i * words + k] = a[k] + (b[k] - a[k]) * (jumped ? 0 : at - step);
        }
      }
      return [...now.subarray(place, place + 3)];
    });
    // Whoever flies by hand does not see the other one while it is on top, as at the start: it would cover the drone that they fly.
    if (this.flown && this.phase !== 'over' && places[MINE] && places[RIVAL] && Math.hypot(...places[MINE].map((v, k) => v - places[RIVAL][k])) < TOUCHING) {
      now.set(AWAY, RIVAL * words + layout.at.pos / 4);
      places[RIVAL] = null;
    }
    this.renderer.device.queue.writeBuffer(world.buffers.state, 0, now);
    Object.assign(world, { step, seed: this.asked });
    this.speeds = runs.map((_, i) => now.slice(i * words + layout.at.vel / 4, i * words + layout.at.vel / 4 + 3));
    return places;
  }

  /**
   * The camera flies behind them and moves back until both fit; with reduced motion it stays where the whole circuit is seen.
   * Whoever flies by hand has it right behind, also then, because otherwise there is no way to fly.
   */
  #draw(places, passed) {
    const { stage, renderer } = this;
    const { space, target: middle } = renderer.scene;
    const { width, height } = stage.context.canvas;
    const there = places.filter(Boolean);
    const { ratio } = stage;
    const frame = within(this.#room());
    const { pitch } = space;
    const chased = this.flier && this.phase !== 'over' && places[MINE];
    let wanted = this.camera && { ...this.camera, frame };
    if (chased) wanted = { target: [chased[0], chased[1] + CHASE.above, chased[2]], far: CHASE.far, pitch: CHASE.pitch, yaw: this.flier.heading + Math.PI, frame: { ...frame, focal: frame.focal * (1 - this.#wider) } };
    else if (calm.matches) wanted = { target: middle, far: space.far, pitch, yaw: space.yaw, frame };
    else if (there.length) {
      const target = [0, 1, 2].map((k) => there.reduce((sum, p) => sum + p[k], 0) / there.length);
      const apart = Math.max(...there.map((p) => Math.hypot(...p.map((v, k) => v - target[k]))));
      const [x, , z] = this.speeds[places[this.#leader()] ? this.#leader() : places.findIndex(Boolean)];
      const yaw = Math.hypot(x, z) > 1 ? Math.atan2(-x, -z) : (this.camera?.yaw ?? this.heading);
      wanted = { target, far: Math.min(6.5 + 3 * apart, space.far), pitch, yaw, frame };
    }
    const cut = chased && this.camera && Math.hypot(...wanted.target.map((v, k) => v - this.camera.target[k])) > 3 * JUMP;
    const before = calm.matches || cut ? null : this.camera;
    const ease = (time) => (before ? 1 - Math.exp(-passed / time) : 1);
    const mix = (a, b, k) => a + (b - a) * k;
    const from = before ?? wanted;
    const turn = Math.atan2(Math.sin(wanted.yaw - from.yaw), Math.cos(wanted.yaw - from.yaw));
    this.camera = {
      target: from.target.map((v, k) => mix(v, wanted.target[k], ease(chased ? 0.07 : 0.25))),
      far: mix(from.far, wanted.far, ease(0.5)),
      pitch: mix(from.pitch, wanted.pitch, ease(0.5)),
      yaw: from.yaw + turn * ease(chased ? 0.18 : 1.1),
      frame: between(from.frame, wanted.frame, ease(0.3)),
    };
    const { focal, centre } = this.camera.frame;
    const camera = { ...space, ...this.camera, follow: 0, picked: MINE, scale: ratio, rival: true, glide: false, frame: { focal: focal * ratio, centre: centre.map((v) => v * ratio) } };
    renderer.draw(stage.context, camera);
    const axes = orbit(camera, width, height);
    this.board.forEach(({ tag }, i) => {
      const spot = places[i] && project(axes, camera.target, places[i]);
      tag.hidden = !spot || (chased && i === MINE);
      if (tag.hidden) return;
      const [x, y] = [spot[0] / ratio + innerWidth / 2, spot[1] / ratio + innerHeight / 2 + (i === MINE ? -34 : 34)];
      tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    });
    this.#guide(chased && axes, camera.target, [width, height]);
  }

  /** For whoever flies by hand: an arrow towards the next ring while it is out of sight, and the stick under the finger. */
  #guide(axes, target, [width, height]) {
    const [arrow, stick] = [$('race-arrow'), $('race-stick')];
    const pushed = axes && this.controls.stick;
    stick.hidden = !pushed;
    if (pushed) {
      stick.style.transform = `translate(${pushed.x}px, ${pushed.y}px) translate(-50%, -50%)`;
      stick.firstElementChild.style.transform = `translate(${pushed.dx}px, ${pushed.dy}px)`;
    }
    const ring = axes && this.flier.rings[this.flier.run.rings];
    const spot = ring && project(axes, target, ring.at);
    arrow.hidden = !ring || (spot && Math.abs(spot[0]) < width * 0.46 && Math.abs(spot[1]) < height * 0.44);
    if (arrow.hidden) return;
    const away = ring.at.map((v, k) => v - target[k]);
    const along = (axis) => axis[0] * away[0] + axis[1] * away[1] + axis[2] * away[2];
    // Behind, all that matters is to which side to turn.
    const angle = spot ? Math.atan2(-along(axes.up), along(axes.right)) : along(axes.right) < 0 ? Math.PI : 0;
    const reach = Math.min(innerWidth, innerHeight) * 0.36;
    arrow.style.transform = `translate(${innerWidth / 2 + Math.cos(angle) * reach}px, ${innerHeight / 2 + Math.sin(angle) * reach}px) translate(-50%, -50%) rotate(${angle}rad)`;
  }

  /** The part of the page left for the race, from its middle: beside the text on a wide page, above it on a tall one. */
  #room() {
    const [w, h] = [innerWidth, innerHeight];
    const room = { left: -w / 2, top: -h / 2, right: w / 2, bottom: h / 2 };
    if (this.flown && this.phase !== 'over') return room; // the mouse steers from the middle of the page
    if (!$('race-board').hidden) room.top = $('race-top').getBoundingClientRect().bottom - h / 2;
    if ($('race-end').hidden) return room;
    const box = $('race-end').getBoundingClientRect();
    if (w > h) room.left = box.right - w / 2;
    else room.bottom = box.top - h / 2;
    return room;
  }

  /** How many rings one of them has crossed by now. */
  #rings(i) {
    return this.flight.runs[i].crossed.filter((step) => step <= this.at).length;
  }
  #is(i, what) {
    const step = this.flight.runs[i][what];
    return step > 0 && step <= this.at;
  }

  /** Who is ahead now: the one with more rings, or the first to cross the last one. Once both are done, whoever wins. Null if nobody. */
  #leader() {
    if (this.phase === 'challenge') return RIVAL;
    if (this.at >= this.finish) return this.#result().winner;
    if (!this.#rings(MINE) && !this.#rings(RIVAL)) return null;
    const [a, b] = [MINE, RIVAL].map((i) => (!this.flown && this.#is(i, 'out') ? -1 : this.#rings(i)));
    if (a !== b) return a > b ? MINE : RIVAL;
    const at = [MINE, RIVAL].map((i) => this.flight.runs[i].crossed[a - 1]);
    return at[RIVAL] < at[MINE] ? RIVAL : MINE;
  }

  /** Who wins. Someone who flies by hand goes on after a crash, so against them it is no loss for the other one either: rings count. */
  #result() {
    const [a, b] = this.flight.runs;
    return this.flown ? judge(a, { ...b, out: 0 }) : judge(a, b);
  }

  /** Keeps the best lap by hand on this circuit and the circuits won in a row, and what this lap has to do with them. */
  #mark() {
    if (!this.flown) return;
    const { records, seed, foe } = this;
    const { done, crossed } = this.flight.runs[MINE];
    const best = records.laps.get(seed)?.at(-1);
    if (best && done && done < best) this.told.push(['flyRecord', { steps: best - done }]);
    else if (best && done !== best) this.told.push(['flyBest', { steps: best }]);
    if (done) records.lap(seed, crossed);
    const { winner } = this.#result();
    this.sound.end(winner === MINE);
    if (!foe.house) return; // the streak is against the house, which is the same for everybody
    const before = records.streak;
    if (winner === MINE) records.win(seed);
    if (winner === RIVAL) records.lose();
    if (records.streak > Math.max(before, 1)) this.told.push(['flyStreak', { n: records.streak }]);
    if (records.streak < before) this.told.push(['flyStreakOver', { n: before }]);
  }

  #mute() {
    this.records.mute(!this.records.muted);
    this.sound.mute(this.records.muted);
    this.show();
  }

  /** How fast your drone goes, in m/s. */
  get #speed() {
    return Math.hypot(...this.speeds[MINE]);
  }

  /** How much the view opens: from cruise speed on, more the faster it goes. */
  get #wider() {
    return calm.matches ? 0 : WIDER * Math.min(Math.max((this.#speed - CRUISE) / (FAST - CRUISE), 0), 1);
  }

  /** What sounds while you fly, and the time that you gain or lose at each ring. */
  #hear() {
    const { heard, sound, phase } = this;
    const { crashes, crossed } = this.flight.runs[MINE];
    const now = { count: phase === 'countdown' ? Math.ceil(this.left / COUNTDOWN[1]) : 0, rings: this.#rings(MINE), crashes };
    this.heard = now;
    sound.fly(phase === 'race' ? this.#speed : null);
    if (now.count < heard.count) sound.count(now.count);
    if (now.crashes > heard.crashes) sound.crash();
    if (now.rings <= heard.rings) return;
    const k = now.rings - 1;
    sound.ring(k);
    const against = [this.flight.runs[RIVAL].crossed, this.records.laps.get(this.seed)].map((other) => other?.[k] && crossed[k] - other[k]);
    this.split = { until: this.at + NEWS, against };
  }

  // ── What it says ──────────────────────────────────────────────────────────

  #name(i) {
    if (i === MINE) return t(this.flown ? 'flyYou' : 'raceMine');
    return this.foe.own ? t('flyOwn') : this.foe.house ? t('raceHouseName') : this.foe.name || t('raceNobody');
  }

  /** How to fly, until the first ring; and after a crash, where one goes on from. */
  #hint() {
    const { flier: pilot, phase, controls } = this;
    const back = pilot && pilot.step - pilot.fell < NEWS;
    const shown = this.flown && phase !== 'over' && (back || !pilot?.run.rings);
    $('race-hint').hidden = !shown;
    const text = back ? t(pilot.run.rings ? 'flyBack' : 'flyBackStart') : t(HINTS[controls.by]);
    if (shown && $('race-hint').textContent !== text) $('race-hint').textContent = text;
  }

  /** What changes at every moment. */
  #tell() {
    const { runs } = this.flight;
    const write = (at, text) => at.textContent !== text && (at.textContent = text);
    const fast = this.#haste();
    write($('race-clock'), `${seconds(Math.min(this.at, this.finish), 1)} s${fast > 1 ? ` ×${fast}` : ''}`);
    $('race-count').hidden = this.phase !== 'countdown';
    write($('race-count'), String(Math.ceil(this.left / COUNTDOWN[1])));
    this.#hint();
    $('race-speed').hidden = !this.flier || this.phase === 'over';
    if (!$('race-speed').hidden) write($('race-speed'), `${Math.round(this.#speed * 3.6)} km/h`);
    $('race-split').hidden = this.phase !== 'race' || !(this.split?.until > this.at);
    if (!$('race-split').hidden)
      [...$('race-split').children].forEach((row, i) => {
        const gap = this.split.against[i];
        row.hidden = gap === undefined;
        if (row.hidden) return;
        row.className = gap > 0 ? 'rival' : 'mine'; // of the colour of whoever is ahead
        write(row.firstElementChild, `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${seconds(Math.abs(gap))}`);
        write(row.lastElementChild, i ? t('flyYourBest') : this.#name(RIVAL));
      });
    if (this.phase === 'challenge') return;
    const leader = this.#leader();
    this.board.forEach(({ row, state, pips }, i) => {
      const rings = this.#rings(i);
      row.classList.toggle('ahead', leader === i);
      row.classList.toggle('out', this.#is(i, 'out'));
      pips.forEach((pip, k) => pip.classList.toggle('on', k < rings));
      write(state, this.#is(i, 'done') ? `${seconds(runs[i].done)} s` : this.#is(i, 'out') ? t('raceOut', { r: rings }) : t('raceRings', { r: rings, all: LAP }));
    });
    // Out loud, only what changes the race.
    if (this.phase !== 'race') return;
    const events = [leader === null ? '' : t('raceAhead', { name: leader === MINE ? t('raceMine') : this.#name(leader) }), $('race-hint').hidden ? '' : $('race-hint').textContent, ...[MINE, RIVAL].map((i) => (this.#is(i, 'out') ? t('raceCrash', { name: this.#name(i) }) : ''))];
    const news = events.filter((e) => e && !this.said?.includes(e));
    this.said = events;
    if (news.length) $('race-status').textContent = news.join(' ');
  }

  /** The texts and which buttons there are. Also when the language changes. */
  show() {
    if (!this.on) return;
    const { phase, flight, foe, flown } = this;
    const challenge = phase === 'challenge';
    const finished = phase === 'over';
    const { winner, how, gap } = finished ? this.#result() : {};
    this.board.forEach(({ name, tag }, i) => (name.textContent = tag.lastChild.textContent = this.#name(i)));
    $('race-top').hidden = challenge;
    $('race-end').hidden = !challenge && !finished;
    $('race-leave').hidden = finished || challenge;
    $('race-sound').hidden = !flown || finished;
    $('race-sound').textContent = t(this.records.muted ? 'soundOn' : 'soundOff');
    const { streak } = this.records;
    $('race-about').textContent = !flown ? '' : [this.seed === daily() && t('flyDay'), foe.house && streak > 0 && t('flyStreakNow', { n: streak })].filter(Boolean).join(' ');
    $('race-about').hidden = !$('race-about').textContent;
    $('race-other').textContent = t(flown && winner === MINE ? 'flyNext' : 'raceOther');
    $('race-again').hidden = !finished;
    $('race-other').hidden = !finished || !!foe.lap; // a lap by hand is only of its circuit
    $('race-invite').hidden = !finished || !$('race-form').hidden || (flown && !flight.runs[MINE].done); // without a lap, there is nothing to send
    $('race-back').hidden = !challenge && !flown;
    $('race-train').hidden = flown;
    $('race-fly').hidden = !challenge && flown && !foe.own && !this.ready;
    $('race-fly').textContent = challenge ? t('flyIt') : foe.own ? t(this.rival.house ? 'flyAgainstHouse' : this.rival.name ? 'flyAgainst' : 'flyAgainstNobody', { name: this.rival.name }) : t('flyAgainstOwn');
    $('race-carries').textContent = t(flown ? 'flyCarries' : 'raceMayDiffer');
    if (!challenge && !finished) $('race-title').textContent = t(flown ? 'flyIt' : 'raceGo'); // not on screen, but it names all this
    if (challenge) {
      $('race-title').textContent = foe.name ? t('raceChallenge', { name: foe.name }) : t('raceChallengeNobody');
      const run = flight?.runs[RIVAL];
      const has = !run ? '' : run.done ? t('raceItDoes', { s: seconds(run.done) }) : t(run.out ? 'raceItCrashes' : 'raceItIsLost', { r: run.rings, limit: flight.limit / SECOND });
      $('race-why').textContent = `${t(foe.lap ? 'flyTheirLap' : 'raceItsDrone')} ${has}`.trim();
      $('race-train').textContent = t(this.ready ? 'raceGo' : 'raceTrainYours');
    }
    if (finished) {
      const other = foe.own ? 'flyOwnWon' : foe.house ? 'raceHouseWon' : foe.name ? 'raceRivalWon' : 'raceNobodyWon';
      $('race-title').textContent = winner === null ? t('raceTie') : winner === MINE ? t(flown ? 'flyWon' : 'raceWon') : t(other, { name: foe.name });
      $('race-why').textContent = this.#why(winner, how, gap);
      $('race-train').textContent = t('raceTrainMore');
    }
    // One main thing to do, and it goes first: to fly, the next circuit after winning, to pass it on, or to try again or train more after losing.
    const lost = winner === RIVAL;
    const main = !$('race-form').hidden ? 'race-copy' : challenge ? 'race-fly' : flown ? (winner !== MINE ? 'race-again' : foe.lap ? 'race-invite' : 'race-other') : lost ? 'race-train' : 'race-invite';
    for (const id of ['race-fly', 'race-again', 'race-other', 'race-train', 'race-invite', 'race-copy']) $(id).className = id === main ? 'main' : id === 'race-copy' ? '' : 'quiet';
    if (main !== 'race-copy' && $('race-actions').firstElementChild !== $(main)) $('race-actions').prepend($(main));
    if (this.flight) this.#tell();
    this.#fit();
  }

  /** If at the end there is no room for everything, the scoreboard goes: the title and the line below say who won, and both times. */
  #fit() {
    $('race').classList.remove('tight');
    if ($('race-end').hidden) return;
    const above = $('race-top').hidden ? document.querySelector('header') : $('race-top');
    const [top, end] = [above, $('race-title')].map((e) => e.getBoundingClientRect());
    $('race').classList.toggle('tight', end.top < top.bottom + 8);
  }

  #why(winner, how, gap) {
    const { runs } = this.flight;
    const [first, second] = winner === RIVAL ? [runs[RIVAL], runs[MINE]] : runs;
    const values = { gap: seconds(gap), a: seconds(first.done), b: seconds(second.done), r: first.rings, q: second.rings, limit: this.flight.limit / SECOND };
    if (this.flown) {
      const { crashes } = runs[MINE];
      const text = winner === null ? (first.done ? 'raceTieTime' : 'flyTie') : how === 'faster' ? 'raceFaster' : how === 'only' ? (winner === MINE ? 'flyOnlyYou' : 'flyOnlyThem') : 'flyFurther';
      return [t(text, values), crashes ? t('flyCrashes', { n: crashes }) : '', ...this.told.map(([key, { steps, n }]) => t(key, { s: seconds(steps), n }))].filter(Boolean).join(' ');
    }
    const crashed = first.out && second.out;
    if (winner === null) return t(first.done ? 'raceTieTime' : crashed ? 'raceTieCrash' : 'raceTieLimit', values);
    if (how === 'faster') return t('raceFaster', values);
    if (how === 'only') return t(second.out ? 'raceOnlyCrash' : 'raceOnlyLimit', values);
    if (how === 'standing') return t('raceStanding', values);
    return t(crashed ? 'raceFurtherCrash' : 'raceFurtherLimit', values);
  }

  // ── The link ──────────────────────────────────────────────────────────────

  #link() {
    const about = { seed: this.seed, name: $('race-name').value.trim() };
    const { states, layout, count, runs } = this.flight;
    const { crossed } = runs[MINE];
    const carried = this.flown ? writeLap({ ...about, crossed, points: lapFrom(states, layout, count, MINE, crossed) }) : writeLink(this.mine, about);
    return `${location.origin}${location.pathname}${RACE}${carried}`;
  }

  #copy() {
    copy(this.#link(), () => ($('race-copy').textContent = $('race-status').textContent = t('copied')));
  }
}
