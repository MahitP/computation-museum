import { AudioContext as ThreeAudioContext } from 'three';
import { Signal } from '../core/Signals.js';
import { targetGains, musicTrackFor, GAIN_TAU } from '../core/audio/Soundscape.js';
import { MusicPlayer } from './MusicPlayer.js';
import { rampTo, quietly } from './ramp.js';

/**
 * The HTML activation-triggering input events. Escape does not grant activation, and
 * neither does a touch's pointerdown; a mouse's pointerup arrives after the mousedown
 * that already did, so listening to it costs nothing and covers pen and touch.
 */
const GESTURES = Object.freeze(['keydown', 'mousedown', 'pointerup', 'touchend']);

/** The buses under master, as Soundscape.targetGains names them. */
const BUSES = Object.freeze(['music', 'ambience', 'effects', 'footsteps']);

/** Smaller target changes than this are not written to a bus. */
const TARGET_EPSILON = 1e-5;

/**
 * How long a suppressed context keeps running before it is suspended, in ms. Master
 * is ramped down with `GAIN_TAU.suppress` (0.015 s), which is under −60 dB after
 * 6.9τ = 0.10 s, so the suspension and the elements' pause land on silence rather
 * than cutting a waveform off mid-cycle.
 */
export const SUSPEND_AFTER_MS = 120;

/**
 * The output latency to ask for: `'interactive'`, the browser's default, said out loud.
 *
 * `'playback'` was the plan, on the reasoning that a music bed wants big glitch-proof
 * buffers. It does not need them here. Nothing on this graph runs script on the audio
 * thread (no worklet, no ScriptProcessor), so a busy main thread cannot starve it, and
 * the media elements decode on threads of their own. What a bigger buffer does cost is
 * delay, and the Music Box shares this context: it draws each strike at the moment its
 * note is due, so every millisecond of output latency is the sound arriving after the
 * picture. Measured in Chromium (2026-10-12, 48 kHz): base + output latency was 45 ms
 * for `'interactive'` and 77 ms for `'playback'` (93 ms on the museum's own context),
 * against the 60 ms that broadcast practice (EBU R37) allows sound to trail picture.
 */
export const LATENCY_HINT = 'interactive';

/**
 * The museum's one audio graph, and the only code that touches Web Audio for it.
 *
 *   destination ← master ← music ← two MusicPlayer channels
 *                        ← ambience           (nothing yet: room tone is still to come)
 *                        ← effects ← the Music Box's voice (through `port.effectsInput`)
 *                        ← footsteps          (nothing yet)
 *
 * ## No context before a real gesture
 *
 * The context is made inside the visitor's first trusted gesture, never at boot.
 * Chrome warns in the console about a context created without activation (and
 * three's `AudioListener` would make exactly such a context if left to itself), and
 * Safari only starts one, and only lets a media element play, from inside the
 * gesture's own call stack. So the bus listens in the capture phase on the document,
 * ignores events with `isTrusted === false` (an e2e `dispatchEvent` never unlocks
 * audio) and events the browser does not count as activation, and on the first one
 * that passes it builds the graph, hands the context to three
 * (`THREE.AudioContext.setContext`, so any later listener shares it), and runs one
 * music step so the first `play()` happens there and then.
 *
 * ## Gains follow state, every step
 *
 * `update(dt)` runs once per fixed step. It asks `Soundscape.targetGains` what each bus
 * should be heading for, given the input focus (world, exhibit, menu), the active
 * sector and the visitor's settings, and moves only the buses whose target changed.
 * The time constant says what kind of change it was: a mute is quick, an unmute
 * eases in, a dock or the menu ducks over half a second, a slider follows at once.
 * Polling rather than subscribing to focus and sector signals keeps one place where
 * the mix is decided, and costs one small object per step.
 *
 * ## Suppression
 *
 * A hidden tab, the size gate and the back/forward cache each suppress the bus by
 * name; any one is enough. Suppressed, master falls to silence, the elements pause
 * where they are and the context is suspended, so a backgrounded museum costs no
 * audio thread and resumes the same piece at the same place. Lifting the last one
 * resumes the context, ramps master back and lets the plan play again.
 */
export class AudioBus {
  constructor({
    input, museum, settings,
    doc = globalThis.document, win = globalThis.window,
    three = ThreeAudioContext,
    createElement = () => doc.createElement('audio'),
    setTimer = (fn, ms) => win.setTimeout(fn, ms),
    clearTimer = (id) => win.clearTimeout(id),
  }) {
    this.input = input;
    this.museum = museum;
    this.settings = settings;
    this.doc = doc;
    this.win = win;
    this._three = three;
    this._createElement = createElement;
    this._setTimer = setTimer;
    this._clearTimer = clearTimer;

    this.supported = Boolean(win?.AudioContext || win?.webkitAudioContext);
    this.onChange = new Signal('audio:change');

    this._ctx = null;
    this._master = null;
    this._buses = null;
    this._music = null;
    this._failed = false;
    this._disposed = false;
    this._suppressed = new Set();
    this._suspendTimer = null;
    this._lastTargets = {};
    this._lastMuted = undefined;
    this._lastFocus = undefined;

    // Bound once, so the same function can be removed again.
    this._onGesture = this._onGesture.bind(this);
    this._onVisibility = () => this.setSuppressed('hidden', this.doc.visibilityState === 'hidden');
    this._onStateChange = () => this.onChange.emit(this.state);

    for (const type of GESTURES) doc?.addEventListener?.(type, this._onGesture, { capture: true });
    doc?.addEventListener?.('visibilitychange', this._onVisibility);
    if (doc?.visibilityState === 'hidden') this._suppressed.add('hidden');

    this._unsubscribe = [
      input?.onMuteToggle?.on(() => this.toggleMute()),
      settings.onChange.on(() => {
        this._applyGains();
        // Inside the gesture when the change came from M or the corner button, which
        // is what lets an unmute start a piece in Safari.
        this._stepMusic(0);
        this.onChange.emit(this.state);
      }),
    ].filter(Boolean);

    const bus = this;
    /**
     * What exhibits get, as `ctx.audio`: the context and where to plug in, read live
     * because neither exists until the first gesture. Deliberately narrow, as
     * `ctx.instruments` is: an exhibit can play into the effects bus, and cannot mute,
     * suspend or close anything.
     */
    this.port = Object.freeze({
      get context() { return bus._ctx; },
      get effectsInput() { return bus._buses?.effects ?? null; },
      get ready() { return bus._ctx?.state === 'running'; },
    });
  }

  _onGesture(e) {
    if (this._disposed || !this.supported || this._failed) return;
    if (e?.isTrusted === false) return;
    if (this.win?.navigator?.userActivation?.isActive === false) return;

    const built = !this._ctx;
    if (built && !this._build()) return;
    // Not only 'suspended': iOS reports 'interrupted' after a call or an alarm, and a
    // gesture is the one moment a resume is sure to be allowed.
    if (this._ctx.state !== 'running' && this._suppressed.size === 0) quietly(this._ctx.resume());

    this._music?.retryBlocked();
    this._applyGains();
    this._stepMusic(0); // the first play(), inside the gesture
    this._music?.bless(); // after the step: an element that just played needs no blessing
    if (built) this.onChange.emit(this.state);
  }

  /** Builds the graph. Returns false, for good, when this browser will not make a context. */
  _build() {
    const Ctor = this.win.AudioContext || this.win.webkitAudioContext;
    let ctx;
    try {
      ctx = new Ctor({ latencyHint: LATENCY_HINT });
    } catch {
      // Old WebKit's constructor takes no options.
      try { ctx = new Ctor(); } catch { this._failed = true; return false; }
    }
    this._ctx = ctx;
    try { this._three?.setContext?.(ctx); } catch { /* three is optional here */ }

    const master = ctx.createGain();
    master.gain.value = this._suppressed.size > 0 ? 0 : 1;
    master.connect(ctx.destination);
    this._master = master;
    this._buses = {};
    for (const name of BUSES) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(master);
      this._buses[name] = g;
    }
    try {
      this._music = new MusicPlayer({
        context: ctx, destination: this._buses.music, createElement: this._createElement,
      });
    } catch {
      // No media element source (very old engines): effects still work, music does not.
      this._music = null;
    }
    ctx.addEventListener?.('statechange', this._onStateChange);
    // Built behind a suppression (the gate went up before the first gesture, and the
    // visitor then clicked or pressed a key on the notice): the context starts
    // suspended, as setSuppressed leaves one, rather than running an audio thread
    // behind the notice for as long as it stays up. setSuppressed had no context to
    // suspend then. At once, not after a fade: master starts at 0 and nothing plays.
    // Lifting the last reason resumes it, as for any suppression.
    if (this._suppressed.size > 0) quietly(ctx.suspend());
    return true;
  }

  /** Once per fixed step. Nothing happens before the first gesture. */
  update(dt) {
    if (!this._ctx || this._disposed) return;
    this._applyGains();
    this._stepMusic(dt);
  }

  _applyGains() {
    if (!this._ctx || !this._buses) return;
    const muted = this.settings.muted;
    const focus = this.input?.focus ?? 'world';
    const targets = targetGains({
      focus,
      sector: this.museum?.activeSectorId ?? null,
      muted,
      volumes: this.settings.volumes,
    });
    let tau = GAIN_TAU.slider;
    if (muted !== this._lastMuted) tau = muted ? GAIN_TAU.mute : GAIN_TAU.unmute;
    else if (focus !== this._lastFocus) tau = GAIN_TAU.duck;
    this._lastMuted = muted;
    this._lastFocus = focus;

    const now = this._ctx.currentTime;
    for (const name of BUSES) {
      const g = targets[name];
      const last = this._lastTargets[name];
      if (last !== undefined && Math.abs(g - last) <= TARGET_EPSILON && !(g === 0 && last !== 0)) continue;
      this._lastTargets[name] = g;
      rampTo(this._buses[name].gain, g, now, tau);
    }
  }

  /**
   * Whether anything can be heard: a context, nothing suppressing it, not muted, and
   * both Master and Music above zero. Not whether the context is running yet: in the
   * unlocking gesture Safari's context is still resuming, and the first `play()` has
   * to happen in that same call.
   */
  get audible() {
    if (!this._ctx || this._suppressed.size > 0 || this.settings.muted) return false;
    const v = this.settings.volumes;
    return v.master > 0 && v.music > 0;
  }

  _stepMusic(dt) {
    if (!this._ctx) return;
    this._music?.step(dt, {
      want: musicTrackFor(this.museum?.activeSectorId ?? null),
      audible: this.audible,
    });
  }

  toggleMute() { this.setMuted(!this.settings.muted); }

  /** Mutes or unmutes, and remembers it. */
  setMuted(muted) {
    this.settings.setMuted(muted);
    this.settings.save();
  }

  /** One slider, 0..1. Not saved here: the pause menu saves when a drag is finished. */
  setVolume(bus, value) { this.settings.setVolume(bus, value); }

  /**
   * Suppresses (or lifts one reason for suppressing) all sound: `'hidden'` (the bus's
   * own visibility listener), `'gate'` and `'bfcache'` (main.js's lifecycle).
   */
  setSuppressed(reason, on) {
    if (this._disposed) return;
    if (on) {
      if (this._suppressed.has(reason)) return;
      this._suppressed.add(reason);
    } else if (!this._suppressed.delete(reason)) {
      return;
    }

    if (this._ctx) {
      const now = this._ctx.currentTime;
      if (on) {
        rampTo(this._master.gain, 0, now, GAIN_TAU.suppress);
        this._cancelSuspend();
        if (reason === 'bfcache') {
          // The page is being frozen now; there is no time to fade.
          this._music?.pauseAll();
          quietly(this._ctx.suspend());
        } else {
          this._suspendTimer = this._setTimer(() => {
            this._suspendTimer = null;
            if (this._disposed || this._suppressed.size === 0 || !this._ctx) return;
            this._music?.pauseAll();
            quietly(this._ctx.suspend());
          }, SUSPEND_AFTER_MS);
        }
      } else if (this._suppressed.size === 0) {
        this._cancelSuspend();
        quietly(this._ctx.resume());
        rampTo(this._master.gain, 1, now, GAIN_TAU.unmute);
        this._stepMusic(0);
      }
    }
    this.onChange.emit(this.state);
  }

  _cancelSuspend() {
    if (this._suspendTimer === null) return;
    this._clearTimer(this._suspendTimer);
    this._suspendTimer = null;
  }

  get context() { return this._ctx; }

  /** The player, for verification in the running app (`__museum.audio.music`). */
  get music() { return this._music; }

  /** Everything worth knowing, as plain data. */
  get state() {
    return {
      supported: this.supported,
      unlocked: Boolean(this._ctx),
      contextState: this._ctx?.state ?? null,
      muted: this.settings.muted,
      volumes: this.settings.volumes,
      focus: this.input?.focus ?? null,
      sector: this.museum?.activeSectorId ?? null,
      format: this._music?.format ?? null,
      suppressed: [...this._suppressed],
      gains: { ...this._lastTargets },
      channels: this._music?.state.channels ?? null,
    };
  }

  /**
   * At page teardown, after the museum, so the Music Box's voice has already let go
   * of the effects bus. Closes the context; nothing here can be used afterwards.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const type of GESTURES) this.doc?.removeEventListener?.(type, this._onGesture, { capture: true });
    this.doc?.removeEventListener?.('visibilitychange', this._onVisibility);
    for (const off of this._unsubscribe) off();
    this._unsubscribe.length = 0;
    this._cancelSuspend();
    this._music?.dispose();
    this._music = null;
    if (this._ctx) {
      this._ctx.removeEventListener?.('statechange', this._onStateChange);
      try { quietly(this._ctx.close()); } catch { /* already closed */ }
    }
    this._ctx = null;
    this._buses = null;
    this._master = null;
    this.onChange.clear();
  }
}
