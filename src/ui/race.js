// The race: your best drone against another one on the same circuit, and the challenge that arrives in a link.
// duel.js flies it whole before it starts; here it is watched at real speed. The training waits meanwhile, untouched.
import drone from '../envs/drone.js';
import { Renderer } from '../render/renderer.js';
import { orbit, project, within } from '../render/space.js';
import { $, el } from './dom.js';
import { CANDIDATES, CIRCUITS, ENOUGH, LAP, LIMIT, Tryout, better, fly, haste, judge, over } from './duel.js';
import { SECOND } from './front.js';
import { GENERATIONS, HOUSE } from './house.js';
import { local, t } from './i18n.js';
import { LinkError, readLink, writeLink } from './link.js';

export const RACE = '#race='; // the address of a challenge, before the text that link.js writes
const EVERY = 5; // generations between two tryouts
const COUNTDOWN = [3, 700]; // from this number, ms each
const AFTERWARDS = 30; // steps between the end of the race and its result
const STILL = 3 * SECOND; // with reduced motion, the moment of the lap that a challenge shows
const AWAY = [0, 1000, 0]; // where whoever is out waits, out of sight
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const [MINE, RIVAL] = [0, 1];
const seconds = (steps, digits = 2) => local((steps / SECOND).toFixed(digits));
const anySeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

export class Race {
  /** @param current () => session; @param play () => sets the training going; @param changed () => what the front page says is another thing */
  constructor({ current, play, changed }) {
    Object.assign(this, { current, play, changed, on: false, phase: null, notice: null, asked: 0 });
    this.device = new Promise((ok) => (this.begin = (device, stage) => ((this.stage = stage), ok(device)))); // until there is one, a challenge only shows its text
    this.house = { ...readLink(HOUSE), house: true, seed: null };
    this.rival = this.house;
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

    $('race-go').onclick = () => this.start();
    $('race-train').onclick = () => (this.phase === 'challenge' && this.ready ? this.start() : (this.close(), this.play()));
    $('race-again').onclick = () => this.start(this.seed);
    $('race-other').onclick = () => this.start(anySeed());
    $('race-leave').onclick = $('race-back').onclick = () => this.close();
    $('race-invite').onclick = () => {
      $('race-form').hidden = false;
      this.show();
      $('race-name').focus();
    };
    $('race-form').onsubmit = (e) => (e.preventDefault(), this.#copy());
    $('race-share').hidden = !navigator.share;
    $('race-share').onclick = () => navigator.share({ title: 'Darwin GPU', text: t('raceShareText'), url: this.#link() }).catch(() => {}); // closing the menu is no error
    $('race-name').oninput = () => ($('race-copy').textContent = t('copy'));
    addEventListener('keydown', (e) => e.key === 'Escape' && this.on && this.close());
  }

  // ── Before the race ───────────────────────────────────────────────────────

  /** The best brain that the tryouts have found in the training on screen, or null. */
  get racer() {
    const of = this.current();
    return of?.racer?.epoch === of?.lab.epoch ? (of?.racer ?? null) : null;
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
      if (!this.racer || better(result, this.racer)) of.racer = result;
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
      this.rival = readLink(text);
    } catch (error) {
      if (!(error instanceof LinkError)) throw error;
      this.forget();
      this.notice = { unknownVersion: 'raceVersion', mismatch: 'raceMismatch' }[error.code] ?? 'raceDamaged';
      return this.changed();
    }
    this.notice = null;
    this.seed = this.rival.seed;
    this.#enter('challenge', [this.rival.brain, this.rival.brain]); // the same one twice, and only the second one is seen
  }

  /** The best drone of the training against the rival, both after going through a link. */
  start(seed = this.rival.seed ?? anySeed()) {
    const { lab } = this.current();
    this.seed = seed;
    this.notice = null;
    this.mine = readLink(writeLink(lab.export(this.racer.weights, { generations: this.racer.generation }), { seed })).brain;
    this.#enter('ready', [this.mine, this.rival.brain]);
  }

  async #enter(phase, brains) {
    const mine = ++this.asked;
    Object.assign(this, { on: true, phase, flight: null, at: 0, camera: null, said: null });
    document.body.classList.add('racing');
    $('stage').inert = true;
    $('race').hidden = false;
    $('race-form').hidden = true;
    $('race-invite').hidden = false;
    this.show();
    $(phase === 'challenge' ? 'race-title' : 'race-leave').focus({ preventScroll: true });
    const device = await this.device;
    const wanted = () => mine === this.asked; // nothing else was asked meanwhile
    const flight = wanted() && (await fly(device, drone, brains, this.seed, wanted));
    if (!flight || !wanted()) return;
    const size = flight.count * flight.layout.stride;
    if (!this.renderer) {
      const state = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      this.world = { env: drone, n: flight.count, buffers: { state }, envBuffers: {}, step: 0, seed: 0 };
      this.renderer = new Renderer(device, this.world);
    }
    this.flight = flight;
    // Until they move, the camera looks where the first second takes them.
    const [from, to] = [0, SECOND].map((step) => new Float32Array(flight.states, step * size + flight.layout.at.pos, 3));
    this.heading = Math.atan2(from[0] - to[0], from[2] - to[2]);
    this.finish = Math.max(...flight.runs.map(over));
    this.end = this.finish + AFTERWARDS;
    if (phase === 'ready') Object.assign(this, { phase: 'countdown', left: COUNTDOWN[0] * COUNTDOWN[1] });
    else if (calm.matches) this.at = Math.min(STILL, (flight.runs[RIVAL].gone ?? Infinity) - 1); // or just before it crashes
    this.show();
  }

  close() {
    this.asked++;
    if (!this.on) return;
    this.renderer?.destroy();
    this.world?.buffers.state.destroy();
    Object.assign(this, { on: false, phase: null, flight: null, renderer: null, world: null });
    document.body.classList.remove('racing');
    $('stage').inert = false;
    $('race').hidden = true;
    this.changed();
    $(this.ready ? 'race-go' : 'ride').focus({ preventScroll: true });
  }

  // ── The race ──────────────────────────────────────────────────────────────

  /** Moves the race on and draws it. */
  frame(elapsed) {
    if (!this.flight) return;
    if (this.phase === 'countdown') {
      this.left -= elapsed;
      if (this.left <= 0) this.phase = 'race';
    } else if (this.phase !== 'challenge' || !calm.matches) this.at = Math.min(this.at + (elapsed / 1000) * SECOND * haste(this.flight.runs, this.at), this.flight.last);
    if (this.phase === 'race' && this.at >= this.end) {
      this.phase = 'over';
      this.show();
      $('race-title').focus({ preventScroll: true });
    }
    if (this.phase === 'challenge' && this.at >= this.end + SECOND) this.at = 0;
    this.#draw(this.#pose(), elapsed / 1000);
    this.#tell();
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
        for (const [name, type] of drone.state) {
          if (!type.startsWith('vec')) continue;
          for (let k = layout.at[name] / 4, end = k + +type[3]; k < end; k++) now[i * words + k] = a[k] + (b[k] - a[k]) * (at - step);
        }
      }
      return [...now.subarray(place, place + 3)];
    });
    this.renderer.device.queue.writeBuffer(world.buffers.state, 0, now);
    Object.assign(world, { step, seed: this.asked });
    this.speeds = runs.map((_, i) => now.slice(i * words + layout.at.vel / 4, i * words + layout.at.vel / 4 + 3));
    return places;
  }

  /** The camera flies behind them and moves back until both fit; with reduced motion it stays where the whole circuit is seen. */
  #draw(places, passed) {
    const { stage, renderer } = this;
    const { space, target: middle } = renderer.scene;
    const { width, height } = stage.context.canvas;
    const there = places.filter(Boolean);
    const { ratio } = stage;
    const frame = within(this.#room());
    let wanted = this.camera && { ...this.camera, frame };
    if (calm.matches) wanted = { target: middle, far: space.far, yaw: space.yaw, frame };
    else if (there.length) {
      const target = [0, 1, 2].map((k) => there.reduce((sum, p) => sum + p[k], 0) / there.length);
      const apart = Math.max(...there.map((p) => Math.hypot(...p.map((v, k) => v - target[k]))));
      const [x, , z] = this.speeds[places[this.#leader()] ? this.#leader() : places.findIndex(Boolean)];
      const yaw = Math.hypot(x, z) > 1 ? Math.atan2(-x, -z) : (this.camera?.yaw ?? this.heading);
      wanted = { target, far: Math.min(6.5 + 3 * apart, space.far), yaw, frame };
    }
    const before = calm.matches ? null : this.camera;
    const ease = (time) => (before ? 1 - Math.exp(-passed / time) : 1);
    const mix = (a, b, k) => a + (b - a) * k;
    const from = before ?? wanted;
    const turn = Math.atan2(Math.sin(wanted.yaw - from.yaw), Math.cos(wanted.yaw - from.yaw));
    this.camera = {
      target: from.target.map((v, k) => mix(v, wanted.target[k], ease(0.25))),
      far: mix(from.far, wanted.far, ease(0.5)),
      yaw: from.yaw + turn * ease(1.1),
      frame: { focal: mix(from.frame.focal, frame.focal, ease(0.3)), centre: from.frame.centre.map((v, k) => mix(v, frame.centre[k], ease(0.3))) },
    };
    const { focal, centre } = this.camera.frame;
    const camera = { ...space, ...this.camera, follow: 0, picked: MINE, scale: ratio, rival: true, glide: false, frame: { focal: focal * ratio, centre: centre.map((v) => v * ratio) } };
    renderer.draw(stage.context, camera);
    const axes = orbit(camera, width, height);
    this.board.forEach(({ tag }, i) => {
      const spot = places[i] && project(axes, camera.target, places[i]);
      tag.hidden = !spot;
      if (!spot) return;
      const [x, y] = [spot[0] / ratio + innerWidth / 2, spot[1] / ratio + innerHeight / 2 + (i === MINE ? -34 : 34)];
      tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    });
  }

  /** The part of the page left for the race, from its middle: beside the text on a wide page, above it on a tall one. */
  #room() {
    const [w, h] = [innerWidth, innerHeight];
    const room = { left: -w / 2, top: -h / 2, right: w / 2, bottom: h / 2 };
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
    if (this.at >= this.finish) return judge(...this.flight.runs).winner;
    if (!this.#rings(MINE) && !this.#rings(RIVAL)) return null;
    const [a, b] = [MINE, RIVAL].map((i) => (this.#is(i, 'out') ? -1 : this.#rings(i)));
    if (a !== b) return a > b ? MINE : RIVAL;
    const at = [MINE, RIVAL].map((i) => this.flight.runs[i].crossed[a - 1] ?? 0);
    return at[RIVAL] < at[MINE] ? RIVAL : MINE;
  }

  // ── What it says ──────────────────────────────────────────────────────────

  #name(i) {
    return i === MINE ? t('raceMine') : this.rival.house ? t('raceHouseName') : this.rival.name || t('raceNobody');
  }

  /** What changes at every moment. */
  #tell() {
    const { runs } = this.flight;
    const write = (at, text) => at.textContent !== text && (at.textContent = text);
    const fast = haste(runs, this.at);
    write($('race-clock'), `${seconds(Math.min(this.at, this.finish), 1)} s${fast > 1 ? ` ×${fast}` : ''}`);
    $('race-count').hidden = this.phase !== 'countdown';
    write($('race-count'), String(Math.ceil(this.left / COUNTDOWN[1])));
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
    const events = [leader === null ? '' : t('raceAhead', { name: this.#name(leader) }), ...[MINE, RIVAL].map((i) => (this.#is(i, 'out') ? t('raceCrash', { name: this.#name(i) }) : ''))];
    const news = events.filter((e) => e && !this.said?.includes(e));
    this.said = events;
    if (news.length) $('race-status').textContent = news.join(' ');
  }

  /** The texts and which buttons there are. Also when the language changes. */
  show() {
    if (!this.on) return;
    const { phase, flight, rival } = this;
    const challenge = phase === 'challenge';
    const finished = phase === 'over';
    this.board.forEach(({ name, tag }, i) => (name.textContent = tag.lastChild.textContent = this.#name(i)));
    $('race-top').hidden = challenge;
    $('race-end').hidden = !challenge && !finished;
    $('race-leave').hidden = finished || challenge;
    for (const id of ['race-again', 'race-other', 'race-invite']) $(id).hidden = !finished;
    if (finished) $('race-invite').hidden = !$('race-form').hidden;
    $('race-back').hidden = !challenge;
    if (challenge) {
      $('race-title').textContent = rival.name ? t('raceChallenge', { name: rival.name }) : t('raceChallengeNobody');
      const run = flight?.runs[RIVAL];
      const has = !run ? '' : run.done ? t('raceItDoes', { s: seconds(run.done) }) : t(run.out ? 'raceItCrashes' : 'raceItIsLost', { r: run.rings });
      $('race-why').textContent = `${t('raceItsDrone')} ${has}`.trim();
      $('race-train').textContent = t(this.ready ? 'raceGo' : 'raceTrainYours');
    }
    if (finished) {
      const { winner, how, gap } = judge(...flight.runs);
      $('race-title').textContent = winner === null ? t('raceTie') : winner === MINE ? t('raceWon') : t(rival.house ? 'raceHouseWon' : rival.name ? 'raceRivalWon' : 'raceNobodyWon', { name: rival.name });
      $('race-why').textContent = this.#why(winner, how, gap);
      $('race-train').textContent = t('raceTrainMore');
    }
    // One main thing to do, and it goes first: to pass it on, or to train more after losing.
    const lost = finished && judge(...flight.runs).winner === RIVAL;
    const main = !$('race-form').hidden ? 'race-copy' : challenge || lost ? 'race-train' : 'race-invite';
    for (const id of ['race-train', 'race-invite', 'race-copy']) $(id).className = id === main ? 'main' : id === 'race-copy' ? '' : 'quiet';
    if (main !== 'race-copy' && $('race-actions').firstElementChild !== $(main)) $('race-actions').prepend($(main));
    if (this.flight) this.#tell();
  }

  #why(winner, how, gap) {
    const { runs } = this.flight;
    const [first, second] = winner === RIVAL ? [runs[RIVAL], runs[MINE]] : runs;
    const values = { gap: seconds(gap), a: seconds(first.done), b: seconds(second.done), r: first.rings, q: second.rings, limit: LIMIT / SECOND };
    const crashed = first.out && second.out;
    if (winner === null) return t(first.done ? 'raceTieTime' : crashed ? 'raceTieCrash' : 'raceTieLimit', values);
    if (how === 'faster') return t('raceFaster', values);
    if (how === 'only') return t(second.out ? 'raceOnlyCrash' : 'raceOnlyLimit', values);
    if (how === 'standing') return t('raceStanding', values);
    return t(crashed ? 'raceFurtherCrash' : 'raceFurtherLimit', values);
  }

  // ── The link ──────────────────────────────────────────────────────────────

  #link() {
    return `${location.origin}${location.pathname}${RACE}${writeLink(this.mine, { seed: this.seed, name: $('race-name').value.trim() })}`;
  }

  #copy() {
    const link = this.#link();
    navigator.clipboard.writeText(link).then(
      () => ($('race-copy').textContent = $('race-status').textContent = t('copied')),
      () => prompt(t('copy'), link), // some browsers inside other apps do not allow it
    );
  }
}
