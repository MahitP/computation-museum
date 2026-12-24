/**
 * Optional sound, and strictly optional.
 *
 * The exhibit teaches with the two lanes alone. A visitor with audio blocked,
 * muted, or unsupported loses nothing essential — which is why every call here
 * is wrapped and every failure is absorbed into a permanent `_failed` flag
 * rather than surfacing. An exhibit that throws out of the render loop because a
 * browser declined to make a noise would be a worse exhibit than a silent one.
 *
 * The scheduling is the honest part. Notes are committed with
 * `oscillator.start(when)` at an absolute `AudioContext` time in the future,
 * which is exactly what the lookahead window is for: the audio hardware has the
 * note long before it is due, so a late frame cannot delay it. This is the same
 * technique the lanes are drawing, running for real.
 *
 * ## Where the sound goes
 *
 * Attached to the museum's audio bus (`attach(ctx.audio)`, the port the bus hands
 * every exhibit), the voice borrows the bus's context and plays into its effects
 * input. Global mute, the Master and Effects sliders, the menu duck and hidden-tab
 * suspension then reach it, and the page runs one audio thread rather than two. It
 * must never resume, suspend or close that context, because the music plays on it
 * too: before the bus, releasing this exhibit suspended whatever context the voice
 * held, which on a shared one would have silenced the whole museum.
 *
 * Unattached (unit tests, or a museum built without a bus) it keeps its old
 * behaviour: a context of its own, made on the first engage, with a master at
 * 0.16 (−15.9 dB) straight to the speakers.
 *
 * ## Stopping means stopping
 *
 * Notes are committed up to LOOKAHEAD (0.25 s) ahead. Suspending a context only
 * freezes its clock, so the notes queued at release used to sound on the next
 * engage: ghost notes from a pattern that was no longer playing. Each oscillator is
 * now tracked from `schedule()` until it ends, and `stopAll()` stops every one and
 * disconnects the master, so a released, stopped or cleared exhibit is silent at
 * once. The next `resume()` builds a fresh master.
 */
const PITCH = [261.63, 329.63, 392.0, 523.25]; // C4 E4 G4 C5 — a plain major triad
const ATTACK = 0.004;
const DECAY = 0.22;

/**
 * The master's gain on the shared bus. Unity, because the effects bus already sets
 * the level: −18 dB at the default sliders, 2.1 dB under the standalone 0.16.
 */
const SHARED_GAIN = 1;

const noop = () => {};

/**
 * Swallows a rejected `resume()` / `suspend()` / `close()`.
 *
 * Those return Promises, and a try/catch around the call cannot see an asynchronous
 * rejection: a refused resume (NotAllowedError) or a close on a closed context
 * (InvalidStateError) surfaced as an "Uncaught (in promise)" console error. Older
 * WebKit returns nothing at all, hence the check.
 */
function quietly(result) {
  if (result && typeof result.catch === 'function') result.catch(noop);
}

export class Voice {
  constructor({ gain = 0.16 } = {}) {
    this._bus = null;
    this._ctx = null;
    this._ownsContext = false;
    this._destination = null;
    this._master = null;
    // Every oscillator scheduled and not yet ended, so stopAll can reach the ones
    // still waiting for their start time.
    this._live = new Set();
    this._failed = false;
    this._gain = gain;
  }

  /**
   * Routes the voice through the museum's audio bus, or back to a context of its own
   * with `null`. The bus is read lazily on every `resume()`, because the museum builds
   * its context only inside the visitor's first trusted gesture, after this exhibit
   * was built.
   *
   * Meant to be called once, from `build()`. Called again, it stops what is sounding
   * and lets go of the old route, closing the old context only if the voice made it.
   */
  attach(bus) {
    const next = bus ?? null;
    if (next === this._bus) return;
    this._release();
    this._bus = next;
    // A standalone failure (no AudioContext in this browser) says nothing about the bus.
    this._failed = false;
  }

  get available() { return Boolean(this._ctx) && !this._failed; }

  /** The audio clock, or null when there is no audio. Never throws. */
  get now() { return this._ctx ? this._ctx.currentTime : null; }

  /**
   * True while the audio clock is advancing: a context, no failure, and state
   * 'running'. A suspended context's clock is frozen, so a transport following it
   * would freeze too; the Music Box follows the frame loop instead until this is true.
   */
  get running() {
    if (!this.available) return false;
    try { return this._ctx.state === 'running'; } catch { return false; }
  }

  /**
   * Gets the voice ready to schedule. Called from the engage handler and from [P].
   *
   * Shared: takes the bus's context and effects input, or returns false while the bus
   * has none yet (no trusted gesture so far, or no Web Audio in this browser). It never
   * resumes the shared context; the bus does that inside a gesture.
   *
   * Standalone: creates or resumes its own context. The engage handler runs inside the
   * fixed step rather than the key press, so this leans on Chrome's sticky activation,
   * and a refusal is absorbed rather than surfaced.
   */
  resume() {
    if (this._failed) return false;
    try {
      return this._bus ? this._resumeShared() : this._resumeStandalone();
    } catch { this._failed = true; return false; }
  }

  _resumeShared() {
    const ctx = this._bus.context ?? null;
    const input = this._bus.effectsInput ?? null;
    if (!ctx || !input) return false;
    if (ctx !== this._ctx || input !== this._destination) {
      // A new route (the bus built or replaced its graph): nothing scheduled against
      // the old clock means anything on the new one.
      this.stopAll();
      this._ctx = ctx;
      this._destination = input;
    }
    this._ensureMaster(SHARED_GAIN);
    return true;
  }

  _resumeStandalone() {
    if (!this._ctx) {
      const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctor) { this._failed = true; return false; }
      this._ctx = new Ctor();
      this._ownsContext = true;
      this._destination = this._ctx.destination;
    }
    this._ensureMaster(this._gain);
    // Not only 'suspended': iOS also has 'interrupted', after a call or an alarm.
    if (this._ctx.state !== 'running') quietly(this._ctx.resume());
    return true;
  }

  _ensureMaster(gain) {
    if (this._master) return;
    const master = this._ctx.createGain();
    master.gain.value = gain;
    master.connect(this._destination);
    this._master = master;
  }

  /**
   * Silences everything at once: stops every live oscillator, including the ones
   * still waiting for their start time, and disconnects the master. Safe to call at
   * any time and any number of times.
   */
  stopAll() {
    for (const osc of this._live) {
      // `stop(0)` after `stop(when)` is allowed by the spec, but older WebKit throws
      // on a second stop. The master's disconnect below silences those anyway.
      try { osc.stop(0); } catch { /* already stopped */ }
    }
    this._live.clear();
    if (this._master) {
      try { this._master.disconnect(); } catch { /* already disconnected */ }
      this._master = null;
    }
  }

  /**
   * On release. Stops everything, and suspends the context only when the voice owns
   * it: a shared context carries the music as well.
   */
  suspend() {
    this.stopAll();
    if (!this._ownsContext || !this._ctx) return;
    try { if (this._ctx.state === 'running') quietly(this._ctx.suspend()); } catch { /* silent */ }
  }

  /**
   * Commits one note at an absolute context time. Returns false, without failing,
   * when there is nowhere to send it (no master since the last stop), when the clock
   * is not running (a suspended context's clock is frozen, so a time on it means
   * nothing yet), or when `when` is in the past or not a number at all.
   */
  schedule(when, track) {
    if (!this.available || !this._master) return false;
    try {
      const ctx = this._ctx;
      if (ctx.state !== 'running') return false;
      // Written as a negation so a NaN `when` is dropped here, rather than throwing
      // from setValueAtTime and switching the voice off for good.
      if (!(when >= ctx.currentTime)) return false;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = PITCH[track % PITCH.length];
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(1, when + ATTACK);
      env.gain.exponentialRampToValueAtTime(0.001, when + DECAY);
      osc.connect(env);
      env.connect(this._master);
      osc.onended = () => {
        this._live.delete(osc);
        try { osc.disconnect(); env.disconnect(); } catch { /* silent */ }
      };
      osc.start(when);
      osc.stop(when + DECAY + 0.02);
      this._live.add(osc);
      return true;
    } catch { this._failed = true; return false; }
  }

  dispose() {
    this._release();
    this._bus = null;
  }

  /** Stops everything and lets go of the context, closing it only if the voice made it. */
  _release() {
    this.stopAll();
    if (this._ownsContext && this._ctx) {
      try { quietly(this._ctx.close()); } catch { /* silent */ }
    }
    this._ctx = null;
    this._destination = null;
    this._ownsContext = false;
  }
}
