// The sound of flying by hand, made on the spot: there are no audio files.
const LOUD = 0.35;
const NOTES = [0, 2, 4, 7, 9, 12, 14, 16]; // semitones, one for each ring: the lap climbs a scale
const pitch = (semitones) => 523.25 * 2 ** (semitones / 12);

export class Sound {
  /** @param muted whether it starts silent */
  constructor(muted) {
    this.muted = muted;
    // In a hidden page nothing moves, and the motor would stay on one note. Nor does it sound while someone is in another window.
    document.addEventListener('visibilitychange', () => this.#wake());
    for (const type of ['blur', 'focus']) window.addEventListener(type, () => ((this.away = type === 'blur'), this.#wake()));
  }

  /** Lets it sound only while it is wanted and someone is on the page. A browser may refuse, and then there is no sound. */
  #wake() {
    const { context } = this;
    (this.wanted && !this.away && !document.hidden ? context?.resume() : context?.suspend())?.catch(() => {});
  }

  /** Call it from a click or a key: before one, browsers allow no sound. */
  start() {
    this.wanted = true;
    if (this.context) return this.#wake();
    try {
      this.context = new AudioContext();
    } catch {
      return; // there is none, or not one more
    }
    const { context } = this;
    this.out = new GainNode(context, { gain: this.muted ? 0 : LOUD });
    this.out.connect(context.destination);
    this.motor = new GainNode(context, { gain: 0 });
    const filter = new BiquadFilterNode(context, { type: 'lowpass', frequency: 700 });
    this.rotors = [0, 9].map((detune) => new OscillatorNode(context, { type: 'sawtooth', frequency: 90, detune }));
    for (const rotor of this.rotors) rotor.connect(filter), rotor.start();
    filter.connect(this.motor).connect(this.out);
  }

  /** Nobody flies any more. */
  stop() {
    this.wanted = false;
    this.#wake();
  }

  mute(muted) {
    this.muted = muted;
    this.out?.gain.setTargetAtTime(muted ? 0 : LOUD, this.context.currentTime, 0.02);
  }

  /** The motor, by how fast the drone goes, in m/s. Null: no motor. */
  fly(speed) {
    if (!this.context) return;
    const now = this.context.currentTime;
    this.motor.gain.setTargetAtTime(speed === null ? 0 : 0.1 + 0.015 * speed, now, 0.08);
    if (speed !== null) for (const rotor of this.rotors) rotor.frequency.setTargetAtTime(80 + 16 * speed, now, 0.08);
  }

  #note(frequency, { type = 'triangle', after = 0, lasts = 0.35, loud = 0.5, to = frequency } = {}) {
    if (!this.context) return;
    const from = this.context.currentTime + after;
    const gain = new GainNode(this.context, { gain: 0 });
    gain.gain.setValueAtTime(loud, from);
    gain.gain.exponentialRampToValueAtTime(0.001, from + lasts);
    const note = new OscillatorNode(this.context, { type, frequency });
    note.frequency.setValueAtTime(frequency, from);
    note.frequency.exponentialRampToValueAtTime(to, from + lasts);
    note.connect(gain).connect(this.out);
    note.start(from);
    note.stop(from + lasts);
  }

  /** The countdown: the same note each time, and a higher one at zero. */
  count(left) {
    this.#note(pitch(left ? -12 : 0), { type: 'square', lasts: left ? 0.12 : 0.4, loud: 0.15 });
  }
  /** @param k which ring of the lap, from 0 */
  ring(k) {
    this.#note(pitch(NOTES[k]));
    this.#note(pitch(NOTES[k] + 12), { loud: 0.15 });
  }
  crash() {
    this.#note(180, { type: 'sawtooth', to: 40, lasts: 0.4 });
  }
  end(won) {
    (won ? [0, 4, 7, 12] : [0, -3, -7]).forEach((note, k) => this.#note(pitch(note), { after: 0.12 * k, lasts: 0.5 }));
  }
}
