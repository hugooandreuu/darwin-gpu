// What stays between visits, and only in this browser: the best laps flown by hand, the circuits won in a row, and whether there is sound.
import { LAP } from './duel.js';
import { TIME, hash } from './pilot.js';

const PLACE = 'darwin-gpu';
const QUIET = 'darwin-gpu-muted';
const KEPT = 200; // circuits
const DAY = 86400000; // ms

const isSeed = (seed) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
const isLap = (crossed) => Array.isArray(crossed) && crossed.length === LAP && crossed.every((step, k) => Number.isInteger(step) && step > (crossed[k - 1] ?? 0) && step <= TIME);
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

const after = (n) => Math.min(n + 1, Number.MAX_SAFE_INTEGER); // something else may have written the largest one

/** The circuit of today: the same one for everybody, and another one at midnight UTC. */
export const daily = (now = Date.now()) => hash(Math.floor(now / DAY));

/**
 * Several tabs may write at once, and the last one to write wins. So each tab adds what is kept to what it has, in a way
 * that gives the same in any order, and writes again when another tab leaves out something of its own.
 * What a tab wrote reaches the others with the notice, so it is not lost if it closes just when another one writes over it.
 */
export class Records {
  /** @param storage () => where it is kept, as localStorage. It may not be allowed: then all this lasts as long as the page. */
  constructor(storage = () => localStorage) {
    this.storage = storage;
    this.laps = new Map(); // circuit → step at which each ring was crossed in the best lap
    this.when = new Map(); // circuit → when that lap was flown
    this.won = []; // circuits won since the last defeat
    this.lost = 0; // defeats: whoever knows of more of them has the streak that counts
    this.muted = false;
    this.#add();
    this.#listen();
    globalThis.addEventListener?.('storage', ({ key, newValue }) => {
      if (this.alone) return;
      if (key === PLACE) this.#add(newValue);
      if (key === PLACE && this.#add() !== this.#text()) this.#keep();
      if (key === QUIET) this.#listen();
      if (key === PLACE || key === QUIET) this.changed?.();
    });
  }

  #get(place) {
    try {
      return this.storage().getItem(place);
    } catch {
      return null; // not allowed
    }
  }

  #set(place, text) {
    if (this.alone) return;
    try {
      this.storage().setItem(place, text);
    } catch {
      this.alone = true; // not allowed, or full: from now on, what counts is what this tab has
    }
  }

  #listen() {
    this.muted = this.#get(QUIET) === 'true';
  }

  /** Adds what is kept, or what another tab wrote, to what this tab has, and returns that text. */
  #add(text = this.alone ? null : this.#get(PLACE)) {
    let kept = null;
    try {
      kept = JSON.parse(text);
    } catch {} // not ours
    for (const [seed, crossed, when] of Array.isArray(kept?.laps) ? kept.laps.filter(Array.isArray) : []) if (isSeed(seed) && isLap(crossed) && isCount(when)) this.#best(seed, crossed, when);
    this.#newest();
    const lost = isCount(kept?.lost) ? kept.lost : 0;
    const won = Array.isArray(kept?.won) ? kept.won.filter(isSeed) : [];
    if (lost >= this.lost) this.won = [...new Set(lost > this.lost ? won : [...this.won, ...won])].sort((a, b) => a - b);
    this.lost = Math.max(lost, this.lost);
    return text;
  }

  /** Of two laps of a circuit, the fastest stays. If both take the same, the first one that was flown, and then any, but the same one in every tab. */
  #best(seed, crossed, when) {
    const mine = this.laps.get(seed);
    const less = mine ? crossed.at(-1) - mine.at(-1) || when - this.when.get(seed) || crossed.reduce((less, step, k) => less || step - mine[k], 0) : -1;
    if (less >= 0) return;
    this.laps.set(seed, [...crossed]);
    this.when.set(seed, when);
  }

  /** Only the newest circuits stay, and the last one goes last. */
  #newest() {
    const { laps, when } = this;
    const seeds = [...laps.keys()].sort((a, b) => when.get(a) - when.get(b) || a - b).slice(-KEPT);
    this.laps = new Map(seeds.map((seed) => [seed, laps.get(seed)]));
    this.when = new Map(seeds.map((seed) => [seed, when.get(seed)]));
  }

  #text() {
    return JSON.stringify({ laps: [...this.laps].map(([seed, crossed]) => [seed, crossed, this.when.get(seed)]), won: this.won, lost: this.lost });
  }
  #keep() {
    this.#set(PLACE, this.#text());
  }

  /** Writes down a complete lap, if there is no better one on that circuit. */
  lap(seed, crossed) {
    this.#add();
    this.#best(seed, crossed, Math.max(Date.now(), ...[...this.when.values()].map(after)));
    this.#newest();
    this.#keep();
  }

  get streak() {
    return this.won.length;
  }

  /** The same circuit counts only once. */
  win(seed) {
    this.#add();
    if (!this.won.includes(seed)) this.won.push(seed);
    this.won.sort((a, b) => a - b);
    this.#keep();
  }
  lose() {
    this.#add();
    this.won = [];
    this.lost = after(this.lost);
    this.#keep();
  }

  mute(muted) {
    this.muted = muted;
    this.#set(QUIET, String(muted));
  }
}
