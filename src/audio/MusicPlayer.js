import {
  CHANNELS, createMusicPlan, stepMusicPlan, stopAll,
} from '../core/audio/MusicPlan.js';
import { assetTrim, GAIN_TAU } from '../core/audio/Soundscape.js';
import { MUSIC, pickMusicFormat, musicUrl } from './manifest.js';
import { SILENT_WAV } from './silence.js';
import { rampTo, quietly } from './ramp.js';

/**
 * Failures in a row after which a channel stops trying. Three, so one bad piece in
 * the rotation is skipped (each failure counts as the piece ending, and the rotation
 * moves on after its gap) while a missing directory or a codec the browser lied about
 * stops after one pass rather than retrying every few seconds for the whole visit.
 */
export const MAX_FAILURES = 3;

/** Smaller gain changes than this are not written: a quantum of fade nobody can hear. */
const GAIN_EPSILON = 1e-4;

/**
 * The impure half of the music: two streaming media elements, and the plan that
 * decides what they do.
 *
 * Each channel of `MusicPlan` (`main`, the rotation, and `archive`) is one
 * `HTMLAudioElement` with `preload='none'`, fed through a `MediaElementAudioSourceNode`
 * into a gain of its own and on to the bus's music input. Streamed, never decoded
 * whole: `decodeAudioData` on a 254 s piece would hold 254 × 48,000 × 2 × 4 B ≈ 98 MB
 * of float PCM, and the element plays the same file from a few hundred kilobytes of
 * buffer. `preload='none'` is what keeps the page at zero audio bytes until the plan
 * first asks a channel to play.
 *
 * Each fixed step the bus calls `step()`: this hands the plan the time, the channel the
 * visitor's sector wants, whether anything is audible and which elements reached their
 * end, carries out the `load` / `play` / `pause` commands it returns, and writes its
 * channel weights to the gains. A weight is multiplied by the piece's trim
 * (`assetTrim` of its measured loudness, so about +20 dB for files at −20 LUFS) and the
 * music bus applies the level, so a weight of 1 lands the piece on `LEVEL.music`.
 */
export class MusicPlayer {
  /**
   * @param context the bus's AudioContext
   * @param destination the node every channel plays into (the music bus)
   * @param createElement makes one detached `<audio>`; injectable for tests
   */
  constructor({ context, destination, createElement }) {
    this.context = context;
    this.plan = createMusicPlan();
    this._weights = { main: 0, archive: 0 };
    this._disposed = false;

    /** Per channel: the element and its nodes, plus what the plan cannot know. */
    this.channels = {};
    for (const ch of CHANNELS) {
      const el = createElement();
      el.preload = 'none';
      el.loop = false;
      const source = context.createMediaElementSource(el);
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(destination);

      const c = {
        el, source, gain,
        trim: 0, target: 0,
        failures: 0, disabled: false, ended: false, failed: false,
        // `silent`: holding the blessing clip rather than music, so its end and its
        // errors mean nothing. `blocked`: the browser refused the last play().
        silent: false, blessed: false, blocked: false,
        listeners: [],
      };
      const listen = (type, fn) => {
        el.addEventListener?.(type, fn);
        c.listeners.push([type, fn]);
      };
      listen('ended', () => { if (!c.silent) c.ended = true; });
      // A piece that cannot be fetched or decoded is treated as one that ended: the
      // rotation moves on after its gap. Repeated failures give up on the channel.
      listen('error', () => {
        if (c.silent) return;
        c.failures += 1;
        c.ended = true;
        // Told to the plan apart from an end, so it loads the piece again rather than
        // asking the failed element to play (see stepMusicPlan's `failed`).
        c.failed = true;
        if (c.failures >= MAX_FAILURES) c.disabled = true;
      });
      // Consecutive failures, not lifetime ones: a flaky connection an hour apart
      // should not add up to giving up.
      listen('playing', () => { if (!c.silent) c.failures = 0; });
      this.channels[ch] = c;
    }

    const probe = this.channels.main.el;
    /** `'ogg'`, `'m4a'`, or null when this browser plays neither, which means no music. */
    this.format = pickMusicFormat((type) => probe.canPlayType?.(type) ?? '');
  }

  /**
   * One step of the plan, carried out. `want` is `musicTrackFor(sector)`; `audible` is
   * the bus's judgement that anything can be heard at all.
   */
  step(dt, { want = null, audible = false } = {}) {
    if (this._disposed) return;
    const ended = {};
    const failed = {};
    const disabled = {};
    for (const ch of CHANNELS) {
      const c = this.channels[ch];
      if (c.ended) { ended[ch] = true; c.ended = false; }
      if (c.failed) { failed[ch] = true; c.failed = false; }
      if (c.disabled || this.format === null) disabled[ch] = true;
    }

    const { plan, weights, commands } = stepMusicPlan(this.plan, {
      dt, want, audible, ended, failed, disabled,
    });
    this.plan = plan;
    this._weights = weights;
    for (const command of commands) this._run(command);
    this._applyWeights();
  }

  _run({ type, channel, track }) {
    const c = this.channels[channel];
    if (!c) return;
    if (type === 'load') {
      if (!Object.hasOwn(MUSIC, track) || this.format === null) { c.disabled = true; return; }
      c.silent = false;
      c.trim = assetTrim(MUSIC[track].lufs[this.format]);
      c.el.src = musicUrl(track, this.format);
    } else if (type === 'play') {
      c.blocked = false;
      try {
        c.el.play()?.catch?.((err) => {
          // Refused for want of a gesture. Not retried from the fixed step, which
          // would be refused again sixty times a second; the next gesture retries it.
          if (err?.name === 'NotAllowedError') c.blocked = true;
        });
      } catch { /* an element that throws from play() is one that cannot play */ }
    } else if (type === 'pause') {
      try { c.el.pause(); } catch { /* already gone */ }
    }
  }

  _applyWeights() {
    const now = this.context.currentTime;
    for (const ch of CHANNELS) {
      const c = this.channels[ch];
      const weight = this._weights[ch] ?? 0;
      const target = weight * c.trim;
      if (target === c.target) continue;
      // A fade's last steps move the weight by less than the epsilon, so the resting
      // values (silent, and full) are always written; otherwise the bed would settle
      // a few millionths short of its level, or a hair above silence.
      const resting = weight === 0 || weight === 1;
      if (!resting && Math.abs(target - c.target) <= GAIN_EPSILON) continue;
      c.target = target;
      rampTo(c.gain.gain, target, now, GAIN_TAU.channel);
    }
  }

  /**
   * Called from inside every trusted gesture, after that gesture's own `step(0)`.
   *
   * Blesses each element once (see silence.js): one that the plan just loaded and
   * played inside this gesture is blessed by that play() already, and one with nothing
   * to play yet gets the silent clip. Then any channel whose last play() the browser
   * refused is marked not playing, so the plan asks again, now inside a gesture.
   */
  bless() {
    if (this._disposed) return;
    for (const ch of CHANNELS) {
      const c = this.channels[ch];
      if (c.blessed) continue;
      c.blessed = true;
      if (this.plan.channels[ch].loaded !== null) continue;
      c.silent = true;
      c.el.src = SILENT_WAV;
      try {
        const p = c.el.play();
        p?.then?.(() => { if (c.silent) c.el.pause(); }, () => {});
      } catch { /* blessing is best-effort */ }
    }
  }

  /** Re-arms channels whose play() was refused, so the next step plays them. Returns whether any were. */
  retryBlocked() {
    let any = false;
    for (const ch of CHANNELS) {
      const c = this.channels[ch];
      if (!c.blocked) continue;
      c.blocked = false;
      if (!this.plan.channels[ch].playing) continue;
      any = true;
      this.plan = {
        ...this.plan,
        channels: { ...this.plan.channels, [ch]: { ...this.plan.channels[ch], playing: false } },
      };
    }
    return any;
  }

  /**
   * Stops both elements at once, keeping what they hold and where they are, so the
   * next play resumes the piece instead of restarting it. For a hidden page, where
   * there is no fixed step to fade out on.
   */
  pauseAll() {
    for (const ch of CHANNELS) {
      try { this.channels[ch].el.pause(); } catch { /* already gone */ }
    }
    this.plan = stopAll(this.plan);
  }

  /** A snapshot for `AudioBus.state` and for verification in the running app. */
  get state() {
    const channels = {};
    for (const ch of CHANNELS) {
      const p = this.plan.channels[ch];
      const c = this.channels[ch];
      channels[ch] = {
        track: p.track,
        loaded: p.loaded,
        playing: p.playing,
        weight: this._weights[ch] ?? 0,
        gap: p.gap,
        paused: c.el.paused,
        currentTime: c.el.currentTime,
        failures: c.failures,
        disabled: c.disabled,
      };
    }
    return { format: this.format, channels };
  }

  /**
   * Stops both elements and lets go of their files. `removeAttribute('src')` plus
   * `load()` is the documented way to make an element drop its network connection and
   * buffered media; pausing alone keeps both. Listeners go first, so the emptying does
   * not count as a failure.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const ch of CHANNELS) {
      const c = this.channels[ch];
      for (const [type, fn] of c.listeners) c.el.removeEventListener?.(type, fn);
      c.listeners.length = 0;
      try { c.el.pause(); } catch { /* already gone */ }
      try { c.el.removeAttribute('src'); quietly(c.el.load()); } catch { /* already gone */ }
      try { c.source.disconnect(); } catch { /* already disconnected */ }
      try { c.gain.disconnect(); } catch { /* already disconnected */ }
    }
    this.plan = stopAll(this.plan);
  }
}
