// What stays between visits, and only in this browser: the best laps flown by hand, the circuits won in a row, and whether there is sound.
import { LAP } from './duel.js';
import { TIME, hash } from './pilot.js';

const PLACE = 'darwin-gpu';
const KEPT = 200; // circuits
const DAY = 86400000; // ms

const isSeed = (seed) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
const isLap = (crossed) => Array.isArray(crossed) && crossed.length === LAP && crossed.every((step, k) => Number.isInteger(step) && step > (crossed[k - 1] ?? 0) && step <= TIME);

/** The circuit of today: the same one for everybody, and another one at midnight UTC. */
export const daily = (now = Date.now()) => hash(Math.floor(now / DAY));

export class Records {
  /** @param storage () => where it is kept, as localStorage. It may not be allowed: then all this lasts as long as the page. */
  constructor(storage = () => localStorage) {
    this.storage = storage;
    this.#read(null);
  }

  /** Takes what is kept now, which another tab may have changed. If there is nothing, it stays with `kept`. */
  #read(kept = this) {
    if (this.alone) return;
    try {
      kept = JSON.parse(this.storage().getItem(PLACE)) ?? kept;
    } catch {} // not allowed, or not ours
    if (kept === this) return;
    const laps = Array.isArray(kept?.laps) ? kept.laps.filter((lap) => Array.isArray(lap) && isSeed(lap[0]) && isLap(lap[1])).slice(-KEPT) : [];
    this.laps = new Map(laps); // circuit → step at which each ring was crossed in the best lap
    this.won = Array.isArray(kept?.won) ? [...new Set(kept.won.filter(isSeed))] : []; // circuits won since the last defeat
    this.muted = kept?.muted === true;
  }

  #keep() {
    try {
      this.storage().setItem(PLACE, JSON.stringify({ laps: [...this.laps].slice(-KEPT), won: this.won, muted: this.muted }));
    } catch {
      this.alone = true; // not allowed, or full: from now on, what counts is what this tab has
    }
  }

  /** Writes down a complete lap, if there is no better one on that circuit. */
  lap(seed, crossed) {
    this.#read();
    if (this.laps.get(seed)?.at(-1) <= crossed.at(-1)) return;
    this.laps.delete(seed); // so that it goes last, with the newest
    this.laps.set(seed, [...crossed]);
    this.#keep();
  }

  get streak() {
    return this.won.length;
  }

  /** The same circuit counts only once. */
  win(seed) {
    this.#read();
    if (!this.won.includes(seed)) this.won.push(seed);
    this.#keep();
  }
  lose() {
    this.#read();
    this.won = [];
    this.#keep();
  }

  mute(muted) {
    this.#read();
    this.muted = muted;
    this.#keep();
  }
}
