// The front page: the drone race on the whole screen, telling by itself how it goes.
// It shows the same training as the laboratory, in turns: a while at real speed, then many generations in a time-lapse that says it is one.
import { $ } from './dom.js';
import { count, local, t } from './i18n.js';

export const SECOND = 50; // steps: each one moves the drones 0.02 s
const FIRST_LOOK = 4 * SECOND; // of generation 0, where all they do is crash; of the others, until they change circuit
const STILL = 3 * SECOND; // with reduced motion, the picture that waits shows them this far into generation 0
const SPREAD = 0.8 * SECOND; // they all set off from one point: the first picture waits until they are seen to be many
const FIRST_RIDE = 10 * SECOND; // aboard in generation 0; in the others, until it ends
const LAPSE = 30; // generations in each time-lapse
const LAPSE_LIMIT = 12000; // ms: on a slow graphics card it covers fewer generations, but never takes longer
const MOMENT = 7 * SECOND; // the time-lapse shows this moment of every generation, so what changes is how far they get
const NEWS = 3 * SECOND; // how long a crash is told
const TELLING = 2 * SECOND; // before this, hardly anybody has had time to reach a ring, and there is nothing to compare
const SLOTS = 60; // generations that fit in the strip before it starts to shrink
const EDGE = 10; // px that the scene leaves around it
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export class Front {
  /** @param current () => session; @param playing () => whether the world moves; @param play () => sets it going; @param run (steps) => runs them while paused; @param race the one of race.js */
  constructor({ current, playing, play, run, race }) {
    Object.assign(this, { current, playing, run, race, on: false, target: null, rooms: null });
    this.firsts = new WeakMap(); // laboratory → {epoch, counts}: how many had crossed a ring at each second of its generation 0
    $('ride').onclick = () => (this.playing() ? this.#ride() : play());
    new ResizeObserver(() => this.on && this.current() && (this.#measure(), this.#strip())).observe($('strip'));
  }

  /** True during a time-lapse. */
  get lapse() {
    return this.on && this.target !== null;
  }

  /** ms that each generation of the time-lapse takes, at least: under six pictures per second, so that it never flashes. */
  get pace() {
    return calm.matches ? 600 : 180;
  }

  /** Steps since the generation began: the simulation's own count never goes back. */
  get time() {
    const { lab, env } = this.current();
    return lab.sim.step % env.episode;
  }

  /** Steps since everybody last set off together, which in some challenges they do several times in a generation. */
  get age() {
    const { lab, env } = this.current();
    return this.time % (env.episode / lab.heats);
  }

  /** Whether the time-lapse has reached the moment that it shows. */
  get moment() {
    return this.time === MOMENT;
  }

  /** Shows what is there. Call it on arriving and whenever the laboratory is another one. */
  async enter() {
    this.on = true;
    this.#look();
    this.show();
    const { lab } = this.current();
    if (lab.sim.step) return this.#count(); // it may be paused, and then nobody else would count
    await this.run(this.playing() ? SPREAD : STILL);
    if (this.on && lab === this.current().lab) this.#look();
  }

  leave() {
    this.on = false;
    this.target = this.rooms = null;
  }

  /** How many of these steps can run before there is something to count or to show. */
  limit(steps) {
    if (!this.on) return steps;
    const every = this.target === null || !this.current().lab.generation ? SECOND : MOMENT;
    return Math.min(steps, every - (this.time % every));
  }

  /** After every step on the front page: counts, tells and changes from real speed to time-lapse and back. */
  async after(ended) {
    const { lab, camera } = this.current();
    if (ended) {
      if (this.target === null) this.#fastForward();
      else if (lab.generation >= this.target || performance.now() - this.since > LAPSE_LIMIT) this.#look();
      return this.show();
    }
    if (!this.age) this.rings = this.crash = null; // off again on another circuit: nobody has crashed
    if (this.time % SECOND === 0 && (this.target === null || !lab.generation)) await this.#count();
    if (this.target !== null) return;
    const seen = this.time - this.from;
    const first = !lab.generation;
    if (camera.follow ? first && seen >= FIRST_RIDE : seen >= FIRST_LOOK && (first || !this.age)) this.#fastForward();
  }

  /** Someone has chosen a drone by hand: it is the one to stay with. */
  chosen() {
    this.byHand = true;
    this.crash = null;
    this.show();
  }

  /** The texts and the strip. */
  show() {
    if (!this.on) return;
    const playing = this.playing();
    if (!this.current()) {
      $('ride').textContent = t(playing ? 'ride' : 'fly');
      $('front-what').textContent = t('loading');
      return;
    }
    const { camera, lab, loaded } = this.current();
    const { ready, note, notice, rival } = this.race;
    $('front-notice').hidden = !notice;
    $('front-notice').textContent = notice ? t(notice) : '';
    $('race-note').textContent = note;
    $('race-go').hidden = !ready;
    $('race-go').className = ready ? 'main' : '';
    $('ride').className = ready ? 'quiet' : 'main';
    $('front').classList.toggle('aboard', camera.follow);
    const aboard = camera.follow && !this.lapse;
    const values = { g: count(lab.generation), n: count(lab.sim.n) };
    $('ride').textContent = t(!playing ? 'fly' : camera.follow ? 'getOff' : 'ride');
    $('front-play').textContent = t('pause');
    $('front-play').hidden = !playing;
    $('front-when').textContent = !playing ? t('whenPaused', values) : t(this.lapse ? 'whenLapse' : aboard ? 'whenAboard' : 'whenReal', { ...values, i: count(camera.picked + 1) });
    $('front-what').textContent = this.#what(aboard, values, loaded, lab);
    $('strip-key').textContent = t(aboard ? 'aboardKey' : 'stripKey');
    this.#measure();
    this.#strip();
    // Out loud, only what changes the story: neither every generation of a time-lapse nor every second.
    const turn = `${playing} ${this.lapse || lab.generation} ${aboard && camera.picked} ${document.documentElement.lang} ${this.age >= MOMENT && !this.lapse} ${ready && [rival.house, rival.name]}`;
    if (turn === this.said) return;
    this.said = turn;
    $('front-status').textContent = `${$('front-when').textContent}. ${$('front-what').textContent}${ready ? ` ${note}` : ''}`;
  }

  #what(aboard, values, loaded, lab) {
    if (this.lapse) return t('whatLapse');
    if (aboard) {
      const rings = this.rings?.[this.current().camera.picked] ?? 0;
      const has = t(rings === 0 ? (this.age < this.time ? 'aboardAgain' : 'aboardNone') : rings === 1 ? 'aboardOne' : 'aboardMany', { r: count(rings) });
      return this.crash ? `${t(this.crash.jumped ? 'aboardLost' : 'aboardCrashed')} ${has}` : has;
    }
    if (!lab.generation) return t(loaded ? 'whatLoaded' : 'whatFirst', values);
    if (!this.crossed || this.age < TELLING) return t('whatStart', values);
    const first = this.#firsts(lab)[this.second];
    const now = t(this.crossed === 1 ? 'whatNowOne' : 'whatNow', { ...values, c: count(this.crossed) });
    return first === undefined ? now : `${now} ${t('whatThen', { c: count(first) })}`;
  }

  /** Real speed, from where the generation is now. */
  #look() {
    const { camera } = this.current();
    this.target = null;
    this.from = this.time;
    this.rings = null;
    this.crossed = 0;
    this.crash = null;
    // Whoever is aboard goes on with the best one of the generation before, which survives in the first place.
    if (camera.follow && !this.time) Object.assign(camera, { picked: 0 }), (this.byHand = false);
  }

  #fastForward() {
    this.target = this.current().lab.generation + LAPSE;
    this.since = performance.now();
    this.show();
  }

  /** What was counted in the generation 0 of this training: starting over brings another one. */
  #firsts(lab) {
    if (this.firsts.get(lab)?.epoch !== lab.epoch) this.firsts.set(lab, { epoch: lab.epoch, counts: [] });
    return this.firsts.get(lab).counts;
  }

  /** Reads from the graphics card how many rings each drone has crossed without crashing. */
  async #count() {
    const { lab, camera } = this.current();
    const { layout, buffers, n } = lab.sim;
    const { epoch } = lab;
    const second = this.time / SECOND; // since the generation began: each circuit is compared with the same one of generation 0
    const state = new Uint32Array(await lab.sim.read(buffers.state));
    if (!this.on || lab !== this.current().lab || epoch !== lab.epoch) return; // it was left or started over meanwhile
    const before = this.rings;
    const rings = Uint32Array.from({ length: n }, (_, i) => state[(i * layout.stride + layout.at.ring) / 4]);
    this.rings = rings;
    this.crossed = rings.reduce((sum, r) => sum + (r > 0), 0);
    this.second = second;
    if (!lab.generation && Number.isInteger(second)) this.#firsts(lab)[second] ??= this.crossed;
    if (camera.follow && !this.lapse) {
      const mine = rings[camera.picked];
      const crashed = mine < (before?.[camera.picked] ?? 0);
      const best = this.#best();
      if (crashed) this.crash = { at: this.time, jumped: !this.byHand };
      else if (this.crash && this.time - this.crash.at >= NEWS) this.crash = null;
      if (!this.byHand && (crashed || (!mine && rings[best] > 1))) camera.picked = best;
    }
    this.show();
  }

  /** The one that has crossed the most rings and is still flying. */
  #best() {
    return this.rings.reduce((best, r, i, all) => (r > all[best] ? i : best), 0);
  }

  #ride() {
    const { camera } = this.current();
    camera.follow = !camera.follow;
    if (camera.follow) {
      this.byHand = false;
      this.crash = null;
      camera.picked = this.rings ? this.#best() : 0;
    }
    this.show();
  }

  /** Finds out where the texts are, for the scene to go around them. */
  #measure() {
    const [w, h] = [document.documentElement.clientWidth, innerHeight];
    const inside = (id) => { // these boxes are wider than what they hold
      const range = document.createRange();
      range.selectNodeContents($(id));
      return range;
    };
    const [title, story, actions, key, head] = [inside('front-title'), $('story'), inside('front-actions'), $('strip-key'), document.querySelector('header')].map((of) => {
      const { top, right, bottom } = of.getBoundingClientRect();
      return { top: top + scrollY - h / 2 - EDGE / 2, right: right - w / 2 + EDGE, bottom: bottom + scrollY - h / 2 + EDGE / 2 };
    });
    const part = { left: EDGE - w / 2, top: head.bottom, right: w / 2 - EDGE };
    const texts = [title, { ...actions, top: story.top, right: Math.max(story.right, actions.right) }];
    // On board there is no title: above the story or beside it, whichever has more room.
    const rooms = { far: { ...part, bottom: key.top }, texts, near: [{ ...part, bottom: story.top }, { ...part, left: texts[1].right, bottom: key.top }] };
    if (JSON.stringify(rooms) !== JSON.stringify(this.rooms)) this.rooms = rooms;
  }

  /** One mark per generation: the higher, the more rings in a row. */
  #strip() {
    const canvas = $('strip');
    const unit = Math.min(devicePixelRatio, 2);
    const [width, height] = [Math.round(canvas.clientWidth * unit), Math.round(canvas.clientHeight * unit)];
    if (!width) return;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const { lab, env } = this.current();
    const values = lab.history.map((h) => h.metric);
    const slots = Math.max(SLOTS, values.length + 1);
    const slot = width / slots;
    const mark = Math.max(1, slot > 3 * unit ? slot - 2 * unit : slot * 0.7);
    const top = values.reduce((a, b) => Math.max(a, b), 1);
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, width, height);
    for (let g = 0; g < slots; g++) {
      const now = g === values.length;
      context.fillStyle = now ? '#f6eadb' : g < values.length ? '#ff7a1f' : '#4d3f34';
      const tall = Math.max(3 * unit, g < values.length ? (values[g] / top) * height : now ? 8 * unit : 0);
      context.fillRect(g * slot, height - tall, mark, tall);
    }
    const say = (v) => local(env.metric.format(v));
    canvas.setAttribute('aria-label', values.length ? t('stripLive', { first: say(values[0]), now: say(values.at(-1)), g: count(values.length) }) : t('strip'));
  }
}
