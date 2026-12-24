import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AudioBus, SUSPEND_AFTER_MS, LATENCY_HINT } from '../../src/audio/AudioBus.js';
import { AudioSettings, AUDIO_SETTINGS_KEY } from '../../src/audio/AudioSettings.js';
import { MAX_FAILURES } from '../../src/audio/MusicPlayer.js';
import { SILENT_WAV } from '../../src/audio/silence.js';
import { Signal } from '../../src/core/Signals.js';
import {
  GAIN_TAU, LEVEL, DUCK, dbToGain, assetTrim,
} from '../../src/core/audio/Soundscape.js';
import { MUSIC } from '../../src/audio/manifest.js';

/**
 * The museum's audio runtime against a fake Web Audio graph, a fake document and fake
 * media elements.
 *
 * What it must get right cannot be heard in a test run, and most of it is about
 * *when*: no context before a trusted gesture, the first play() inside that gesture
 * (Safari refuses it anywhere else), gains that follow focus and sector, and a hidden
 * tab that stops costing anything. Every fake records what was done to it, and
 * `doc.dispatching` names the event being dispatched while its handlers run, so "inside
 * the gesture" is something a test can assert.
 */

class FakeParam {
  constructor(value) { this.value = value; this.target = value; this.tau = null; this.calls = []; }

  cancelScheduledValues(t) { this.calls.push(['cancel', t]); }

  setValueAtTime(v, t) { this.calls.push(['set', v, t]); }

  setTargetAtTime(v, t, tau) { this.calls.push(['target', v, t, tau]); this.target = v; this.tau = tau; }
}

class FakeNode {
  constructor(ctx) { this.ctx = ctx; this.connections = []; this.disconnected = false; }

  connect(node) { this.connections.push(node); return node; }

  disconnect() { this.disconnected = true; this.connections = []; }
}

class FakeGain extends FakeNode {
  constructor(ctx) { super(ctx); this.gain = new FakeParam(1); }
}

class FakeContext {
  constructor(options) {
    if (FakeContext.rejectOptions && options !== undefined) throw new TypeError('no options here');
    FakeContext.made.push(this);
    this.options = options;
    this.state = FakeContext.initialState;
    this.currentTime = 0;
    this.destination = new FakeNode(this);
    this.gains = [];
    this.sources = [];
    this.calls = { resume: 0, suspend: 0, close: 0 };
    this._listeners = new Set();
  }

  createGain() { const g = new FakeGain(this); this.gains.push(g); return g; }

  createMediaElementSource(el) { const s = new FakeNode(this); s.mediaElement = el; this.sources.push(s); return s; }

  resume() { this.calls.resume += 1; this._set('running'); return Promise.resolve(); }

  suspend() { this.calls.suspend += 1; this._set('suspended'); return Promise.resolve(); }

  close() { this.calls.close += 1; this._set('closed'); return Promise.resolve(); }

  addEventListener(type, fn) { if (type === 'statechange') this._listeners.add(fn); }

  removeEventListener(type, fn) { this._listeners.delete(fn); }

  _set(state) {
    if (state === this.state) return;
    this.state = state;
    for (const fn of [...this._listeners]) fn();
  }
}
FakeContext.made = [];
FakeContext.initialState = 'running';
FakeContext.rejectOptions = false;

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => map.delete(k),
  };
}

function fakeAudioElement(doc) {
  const handlers = new Map();
  const el = {
    preload: 'auto',
    loop: true,
    src: '',
    paused: true,
    currentTime: 0,
    plays: [],
    playResult: null,
    canPlayType: (type) => (doc.codecs.some((c) => type.includes(c)) ? 'probably' : ''),
    play: vi.fn(() => {
      el.plays.push({ src: el.src, during: doc.dispatching });
      el.paused = false;
      return el.playResult ? el.playResult() : Promise.resolve();
    }),
    pause: vi.fn(() => { el.paused = true; }),
    load: vi.fn(),
    removeAttribute: vi.fn((k) => { if (k === 'src') el.src = ''; }),
    addEventListener: (type, fn) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
    },
    removeEventListener: (type, fn) => handlers.get(type)?.delete(fn),
    fire: (type) => { for (const fn of [...(handlers.get(type) ?? [])]) fn({ type }); },
    listenerCount: () => [...handlers.values()].reduce((n, s) => n + s.size, 0),
  };
  doc.elements.push(el);
  return el;
}

function harness({
  muted = false, sector = 'atrium', visibility = 'visible', codecs = ['opus', 'mp4a'], noAudio = false,
} = {}) {
  const handlers = new Map();
  const doc = {
    visibilityState: visibility,
    dispatching: null,
    elements: [],
    codecs,
    adds: [],
    removes: [],
    addEventListener(type, fn, options) {
      this.adds.push([type, options]);
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
    },
    removeEventListener(type, fn, options) {
      this.removes.push([type, options]);
      handlers.get(type)?.delete(fn);
    },
  };
  const fire = (type, event = {}) => {
    doc.dispatching = type;
    try {
      for (const fn of [...(handlers.get(type) ?? [])]) fn({ type, isTrusted: true, ...event });
    } finally { doc.dispatching = null; }
  };

  const activation = { isActive: true };
  const win = { navigator: { userActivation: activation } };
  if (!noAudio) win.AudioContext = FakeContext;

  const timers = [];
  const setTimer = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  const clearTimer = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const runTimers = () => { while (timers.length > 0) timers.shift().fn(); };

  const input = { focus: 'world', onMuteToggle: new Signal('test:mute') };
  const museum = { activeSectorId: sector };
  const storage = fakeStorage();
  const settings = new AudioSettings({ storage });
  if (muted) settings.setMuted(true);
  const three = { setContext: vi.fn() };

  const bus = new AudioBus({
    input, museum, settings, doc, win, three,
    createElement: () => fakeAudioElement(doc),
    setTimer, clearTimer,
  });

  /** Runs `seconds` of fixed steps, moving the fake audio clock along with them. */
  const steps = (seconds, dt = 1 / 60) => {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i += 1) {
      if (bus.context) bus.context.currentTime += dt;
      bus.update(dt);
    }
  };
  const unlock = () => fire('keydown', { code: 'KeyW' });
  const main = () => bus.music.channels.main.el;
  const archive = () => bus.music.channels.archive.el;
  const busGain = (name) => bus._buses[name].gain;

  return {
    bus, doc, win, fire, activation, input, museum, settings, storage, three, timers, runTimers,
    steps, unlock, main, archive, busGain,
  };
}

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
  FakeContext.made = [];
  FakeContext.initialState = 'running';
  FakeContext.rejectOptions = false;
});

describe('AudioBus: no sound before a real gesture', () => {
  it('has no context after construction, and fetches nothing', () => {
    const h = harness();
    expect(h.bus.context).toBeNull();
    expect(h.bus.port.context).toBeNull();
    expect(h.bus.port.effectsInput).toBeNull();
    expect(h.bus.state).toMatchObject({ supported: true, unlocked: false, contextState: null });
    expect(FakeContext.made).toHaveLength(0);
    expect(h.doc.elements).toHaveLength(0);
  });

  it('listens for the activation events in the capture phase, so it hears them before anything else', () => {
    const h = harness();
    const captured = h.doc.adds.filter(([, o]) => o?.capture === true).map(([t]) => t);
    expect(captured.sort()).toEqual(['keydown', 'mousedown', 'pointerup', 'touchend']);
  });

  it('ignores a synthetic event, so an e2e dispatchEvent never unlocks audio', () => {
    const h = harness();
    h.fire('keydown', { code: 'KeyQ', isTrusted: false });
    expect(h.bus.context).toBeNull();
  });

  it('ignores a trusted event the browser does not count as activation (Escape, for one)', () => {
    const h = harness();
    h.activation.isActive = false;
    h.fire('keydown', { code: 'Escape' });
    expect(h.bus.context).toBeNull();
  });

  it('makes exactly one context on the first real gesture, and hands it to three', () => {
    const h = harness();
    h.unlock();
    h.fire('mousedown');
    h.fire('keydown', { code: 'KeyD' });
    expect(FakeContext.made).toHaveLength(1);
    const [ctx] = FakeContext.made;
    expect(h.bus.context).toBe(ctx);
    expect(ctx.options).toEqual({ latencyHint: LATENCY_HINT });
    expect(h.three.setContext).toHaveBeenCalledTimes(1);
    expect(h.three.setContext).toHaveBeenCalledWith(ctx);
  });

  it('builds master to the destination and four buses under it, all silent until told otherwise', () => {
    const h = harness({ muted: true });
    h.unlock();
    const ctx = h.bus.context;
    const master = h.bus._master;
    expect(master.connections).toEqual([ctx.destination]);
    for (const name of ['music', 'ambience', 'effects', 'footsteps']) {
      expect(h.bus._buses[name].connections, name).toEqual([master]);
      expect(h.busGain(name).target, name).toBe(0);
    }
    expect(h.bus.port.effectsInput).toBe(h.bus._buses.effects);
    expect(h.bus.port.ready).toBe(true);
  });

  it('falls back to a constructor with no options, as old WebKit has', () => {
    FakeContext.rejectOptions = true;
    const h = harness();
    h.unlock();
    expect(FakeContext.made).toHaveLength(1);
    expect(FakeContext.made[0].options).toBeUndefined();
  });

  it('resumes a context that starts suspended, inside the gesture, as Safari requires', () => {
    FakeContext.initialState = 'suspended';
    const h = harness();
    h.unlock();
    expect(h.bus.context.calls.resume).toBe(1);
    expect(h.bus.context.state).toBe('running');
  });

  it('does nothing at all where there is no Web Audio', () => {
    const h = harness({ noAudio: true });
    expect(h.bus.supported).toBe(false);
    h.unlock();
    expect(h.bus.context).toBeNull();
    expect(h.bus.state.unlocked).toBe(false);
  });
});

describe('AudioBus: the first piece', () => {
  it('starts Morning Hall from inside the unlocking gesture, streamed from under the base', () => {
    const h = harness();
    h.unlock();
    const el = h.main();
    expect(el.src).toMatch(/audio\/morning-hall\.ogg$/);
    expect(el.preload).toBe('none');
    expect(el.loop).toBe(false);
    expect(el.plays).toHaveLength(1);
    expect(el.plays[0].during).toBe('keydown');
    expect(h.bus.state.channels.main).toMatchObject({ track: 'morning-hall', playing: true });
    expect(h.bus.state.format).toBe('ogg');
  });

  it('falls back to AAC where the browser cannot play Opus', () => {
    const h = harness({ codecs: ['mp4a'] });
    h.unlock();
    expect(h.main().src).toMatch(/audio\/morning-hall\.m4a$/);
  });

  it('plays no music, and fetches nothing, where neither format plays', () => {
    const h = harness({ codecs: [] });
    h.unlock();
    h.steps(1);
    expect(h.bus.state.format).toBeNull();
    for (const el of h.doc.elements) expect(el.src).not.toMatch(/\.(ogg|m4a)$/);
  });

  it('blesses the Archive element in the same gesture, with silence and no request', () => {
    // Safari lets an element start audible playback later only if it played inside a
    // gesture once. The Archive's first play comes from the fixed step, much later.
    const h = harness();
    h.unlock();
    const el = h.archive();
    expect(el.src).toBe(SILENT_WAV);
    expect(el.plays).toHaveLength(1);
    expect(el.plays[0].during).toBe('keydown');
  });

  it('muted at load: the context is made, but no music is fetched', () => {
    const h = harness({ muted: true });
    h.unlock();
    h.steps(1);
    expect(h.bus.context).not.toBeNull();
    for (const el of h.doc.elements) {
      expect(el.src).not.toMatch(/\.(ogg|m4a)$/);
      expect(el.src).toBe(SILENT_WAV);
    }
  });

  it('lands the bed on its designed level: −26 dB on the bus, +20 dB of trim on the channel', () => {
    const h = harness();
    h.unlock();
    h.steps(8.5); // past the 8 s arrival fade
    expect(h.bus.state.gains.music).toBeCloseTo(dbToGain(LEVEL.music), 6);
    expect(h.busGain('music').target).toBeCloseTo(0.0501, 4);
    expect(h.bus.state.gains.effects).toBeCloseTo(0.1259, 4);
    const channel = h.bus.music.channels.main.gain.gain;
    expect(channel.target).toBeCloseTo(assetTrim(MUSIC['morning-hall'].lufs.ogg), 6);
    // Output loudness = file + trim + bus.
    const out = MUSIC['morning-hall'].lufs.ogg + 20 * Math.log10(channel.target * h.busGain('music').target);
    expect(out).toBeCloseTo(LEVEL.music, 6);
  });

  it('fades the bed in over 8 s rather than starting it at full', () => {
    const h = harness();
    h.unlock();
    h.steps(4);
    const half = h.bus.state.channels.main.weight;
    expect(half).toBeGreaterThan(0.6);
    expect(half).toBeLessThan(0.8); // sin(π/4) ≈ 0.707
    h.steps(4.1);
    expect(h.bus.state.channels.main.weight).toBe(1);
  });
});

describe('AudioBus: gains follow focus, settings and mute', () => {
  it('ducks the music 12 dB while docked, over the duck time constant', () => {
    const h = harness();
    h.unlock();
    h.steps(0.1);
    const world = h.busGain('music').target;
    h.input.focus = 'exhibit';
    h.steps(1 / 60);
    expect(h.busGain('music').target / world).toBeCloseTo(10 ** (DUCK.exhibit.music / 20), 6);
    expect(h.busGain('music').tau).toBe(GAIN_TAU.duck);
  });

  it('ducks it only 6 dB in the menu, where the Music slider has to be judged by ear', () => {
    const h = harness();
    h.unlock();
    h.steps(0.1);
    const world = h.busGain('music').target;
    h.input.focus = 'menu';
    h.steps(1 / 60);
    expect(20 * Math.log10(h.busGain('music').target / world)).toBeCloseTo(-6, 6);
    expect(h.busGain('effects').target).toBe(0);
  });

  it('follows a slider at once, with the squared taper', () => {
    const h = harness();
    h.unlock();
    h.steps(0.1);
    const full = h.busGain('music').target;
    h.bus.setVolume('music', 0.4);
    expect(h.busGain('music').target).toBeCloseTo(full * 0.25, 6);
    expect(h.busGain('music').tau).toBe(GAIN_TAU.slider);
  });

  it('M (the input signal) mutes, quickly, and remembers it', () => {
    const h = harness();
    h.unlock();
    h.steps(0.1);
    h.input.onMuteToggle.emit({ source: 'key' });
    expect(h.settings.muted).toBe(true);
    expect(JSON.parse(h.storage.map.get(AUDIO_SETTINGS_KEY))).toMatchObject({ v: 1, muted: true });
    expect(h.busGain('music').target).toBe(0);
    expect(h.busGain('music').tau).toBe(GAIN_TAU.mute);
    // And pauses the element once the gain has had time to reach silence.
    h.steps(0.3);
    expect(h.main().paused).toBe(true);
  });

  it('an unmute eases back in, and starts a piece from inside that key press', () => {
    const h = harness({ muted: true });
    h.unlock();
    h.steps(0.1);
    // The M keydown: the bus's capture listener runs first, then Input emits.
    h.doc.dispatching = 'keydown';
    h.input.onMuteToggle.emit({ source: 'key' });
    h.doc.dispatching = null;
    expect(h.settings.muted).toBe(false);
    expect(h.busGain('music').tau).toBe(GAIN_TAU.unmute);
    expect(h.main().src).toMatch(/audio\/morning-hall\.ogg$/);
    expect(h.main().plays.at(-1).during).toBe('keydown');
  });

  it('emits onChange for settings, and not on every gesture', () => {
    const h = harness();
    const seen = vi.fn();
    h.bus.onChange.on(seen);
    h.unlock();
    expect(seen).toHaveBeenCalledTimes(1); // the unlock
    h.fire('keydown', { code: 'KeyW' });
    h.fire('mousedown');
    expect(seen).toHaveBeenCalledTimes(1);
    h.bus.toggleMute();
    expect(seen).toHaveBeenCalledTimes(2);
    expect(seen.mock.calls[1][0]).toMatchObject({ muted: true, unlocked: true });
  });
});

describe('AudioBus: the Archive and the rotation', () => {
  it('crosses to First Drafts in the Archive and pauses the main piece where it is', () => {
    const h = harness();
    h.unlock();
    h.steps(8.1); // the arrival fade is over
    h.main().currentTime = 42;
    h.museum.activeSectorId = 'archive';
    h.steps(4.3);
    const { channels } = h.bus.state;
    expect(channels.archive).toMatchObject({ track: 'first-drafts', weight: 1, playing: true });
    expect(h.archive().src).toMatch(/audio\/first-drafts\.ogg$/);
    expect(channels.main.playing).toBe(false);
    expect(h.main().paused).toBe(true);
    expect(h.bus.music.channels.archive.gain.gain.target)
      .toBeCloseTo(assetTrim(MUSIC['first-drafts'].lufs.ogg), 6);

    // Back out: main resumes the same piece from where it stopped, with no reload.
    const loads = h.main().plays.length;
    h.museum.activeSectorId = 'atrium';
    h.steps(0.1);
    expect(h.main().plays.length).toBe(loads + 1);
    expect(h.main().src).toMatch(/morning-hall\.ogg$/);
    expect(h.main().currentTime).toBe(42);
  });

  it('moves on to Long Gallery after the 6 s gap when Morning Hall ends', () => {
    const h = harness();
    h.unlock();
    h.steps(1);
    h.main().fire('ended');
    h.steps(5.9);
    expect(h.main().src).toMatch(/morning-hall\.ogg$/);
    h.steps(0.2);
    expect(h.main().src).toMatch(/long-gallery\.ogg$/);
    expect(h.bus.state.channels.main).toMatchObject({ track: 'long-gallery', playing: true });
  });

  it('ignores the end of the blessing clip, which is not a piece', () => {
    const h = harness();
    h.unlock();
    h.archive().fire('ended');
    h.steps(1);
    expect(h.bus.state.channels.archive.gap).toBe(0);
  });

  it('treats a file that fails as one that ended, and gives up on a channel after three in a row', () => {
    const h = harness();
    h.unlock();
    h.steps(0.1);
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      h.main().fire('error');
      h.steps(6.2); // each failure costs the gap, then the next piece is tried
    }
    expect(h.bus.music.channels.main.disabled).toBe(true);
    const tries = h.main().plays.length;
    h.steps(30);
    expect(h.main().plays.length).toBe(tries);
  });
});

describe('AudioBus: a failed Archive piece', () => {
  /** The element's src assignments, as the browser would see them: each one is a load. */
  const countLoads = (el) => {
    const loads = [];
    let src = el.src;
    Object.defineProperty(el, 'src', {
      get: () => src,
      set: (v) => { src = v; loads.push(v); },
      configurable: true,
    });
    return loads;
  };

  it('is fetched again after its gap, and given up on after three failures in a row', () => {
    const h = harness();
    h.unlock();
    h.steps(8.1);
    h.museum.activeSectorId = 'archive';
    const loads = countLoads(h.archive());
    h.steps(4.3);
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatch(/first-drafts\.ogg$/);

    // A fetch that fails: the element would now refuse play() until it is given a src.
    h.archive().fire('error');
    h.steps(4.2);
    expect(loads).toHaveLength(2);
    expect(loads[1]).toMatch(/first-drafts\.ogg$/);
    expect(h.bus.state.channels.archive).toMatchObject({ playing: true, failures: 1, disabled: false });

    for (let i = 1; i < MAX_FAILURES; i += 1) {
      h.archive().fire('error');
      h.steps(4.2);
    }
    expect(h.bus.music.channels.archive.disabled).toBe(true);
    const tries = loads.length;
    h.steps(30);
    expect(loads).toHaveLength(tries);
  });

  it('a piece that ended normally replays from the element it is in, with no fetch', () => {
    const h = harness();
    h.unlock();
    h.steps(8.1);
    h.museum.activeSectorId = 'archive';
    const loads = countLoads(h.archive());
    h.steps(4.3);
    h.archive().fire('ended');
    h.steps(4.2);
    expect(loads).toHaveLength(1);
    expect(h.bus.state.channels.archive.playing).toBe(true);
  });
});

describe('AudioBus: suppression', () => {
  it('a hidden tab silences master, then pauses the elements and suspends; visible resumes them', () => {
    const h = harness();
    h.unlock();
    h.steps(1);
    const ctx = h.bus.context;

    h.doc.visibilityState = 'hidden';
    h.fire('visibilitychange');
    expect(h.bus._master.gain.target).toBe(0);
    expect(h.bus._master.gain.tau).toBe(GAIN_TAU.suppress);
    expect(ctx.calls.suspend).toBe(0); // not yet: the gain is still on its way down
    expect(h.timers.map((t) => t.ms)).toEqual([SUSPEND_AFTER_MS]);
    h.runTimers();
    expect(ctx.calls.suspend).toBe(1);
    expect(h.main().paused).toBe(true);
    expect(h.bus.state.suppressed).toEqual(['hidden']);

    const plays = h.main().plays.length;
    h.doc.visibilityState = 'visible';
    h.fire('visibilitychange');
    expect(ctx.calls.resume).toBe(1);
    expect(h.bus._master.gain.target).toBe(1);
    expect(h.main().plays.length).toBe(plays + 1);
    expect(h.main().src).toMatch(/morning-hall\.ogg$/); // the same piece, not a reload
    expect(h.bus.state.suppressed).toEqual([]);
  });

  it('a tab back before the suspension lands cancels it', () => {
    const h = harness();
    h.unlock();
    h.doc.visibilityState = 'hidden';
    h.fire('visibilitychange');
    h.doc.visibilityState = 'visible';
    h.fire('visibilitychange');
    expect(h.timers).toHaveLength(0); // cancelled, not merely ignored when it fires
    h.runTimers();
    expect(h.bus.context.calls.suspend).toBe(0);
  });

  it('a second reason arriving before the suspension replaces the pending timer instead of adding one', () => {
    const h = harness();
    h.unlock();
    h.doc.visibilityState = 'hidden';
    h.fire('visibilitychange');
    h.bus.setSuppressed('gate', true);
    expect(h.timers).toHaveLength(1);
    h.runTimers();
    expect(h.bus.context.calls.suspend).toBe(1);
  });

  it('the back/forward cache suspends at once, because the page freezes now', () => {
    const h = harness();
    h.unlock();
    h.bus.setSuppressed('bfcache', true);
    expect(h.bus.context.calls.suspend).toBe(1);
    expect(h.main().paused).toBe(true);
    expect(h.timers).toHaveLength(0);
  });

  it('overlapping reasons: only lifting the last one resumes', () => {
    const h = harness();
    h.unlock();
    h.bus.setSuppressed('gate', true);
    h.bus.setSuppressed('bfcache', true);
    h.bus.setSuppressed('gate', false);
    expect(h.bus.context.calls.resume).toBe(0);
    expect(h.bus.audible).toBe(false);
    h.bus.setSuppressed('bfcache', false);
    expect(h.bus.context.calls.resume).toBe(1);
    expect(h.bus.audible).toBe(true);
  });

  it('a gesture while suppressed does not resume the context behind the notice', () => {
    const h = harness();
    h.unlock();
    h.bus.setSuppressed('gate', true);
    h.runTimers();
    h.fire('keydown', { code: 'KeyW' });
    expect(h.bus.context.calls.resume).toBe(0);
  });

  it('a context first built behind the notice starts suspended, and lifting the gate resumes it', () => {
    // The gate went up before any gesture, so setSuppressed had no context to suspend,
    // and the gesture that then builds one is on the notice: it ran indefinitely.
    const h = harness();
    h.bus.setSuppressed('gate', true);
    h.unlock();
    h.runTimers();
    expect(h.bus.context.state).toBe('suspended');
    expect(h.bus.context.calls.suspend).toBe(1);
    expect(h.bus.context.calls.resume).toBe(0);
    expect(h.bus.audible).toBe(false);
    h.fire('keydown', { code: 'KeyW' }); // more gestures behind the notice change nothing
    expect(h.bus.context.state).toBe('suspended');
    h.bus.setSuppressed('gate', false);
    expect(h.bus.context.state).toBe('running');
    expect(h.bus.audible).toBe(true);
  });

  it('a page that boots hidden starts suppressed', () => {
    const h = harness({ visibility: 'hidden' });
    expect(h.bus.state.suppressed).toEqual(['hidden']);
  });

  it('reports context state changes, so a listener sees suspended then running', () => {
    const h = harness();
    h.unlock();
    const log = [];
    h.bus.onChange.on((s) => log.push([s.contextState, s.suppressed]));
    h.doc.visibilityState = 'hidden';
    h.fire('visibilitychange');
    h.runTimers();
    h.doc.visibilityState = 'visible';
    h.fire('visibilitychange');
    expect(log).toContainEqual(['suspended', ['hidden']]);
    expect(log.at(-1)).toEqual(['running', []]);
  });
});

describe('AudioBus: a refused play()', () => {
  it('is not retried from the fixed step, and is retried inside the next gesture', async () => {
    const h = harness();
    h.unlock();
    const el = h.main();
    // The browser refuses this element (as a strict autoplay policy would).
    el.playResult = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    h.bus.toggleMute();
    h.steps(0.5); // paused once silent
    el.playResult = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    h.bus.toggleMute(); // not a gesture: refused
    await flush();
    const refused = el.plays.length;
    h.steps(2);
    expect(el.plays.length).toBe(refused); // not sixty refusals a second

    el.playResult = null;
    h.fire('mousedown');
    expect(el.plays.length).toBe(refused + 1);
    expect(el.plays.at(-1).during).toBe('mousedown');
  });
});

describe('AudioBus: teardown', () => {
  it('dispose closes the context, empties the elements and unbinds everything', () => {
    const h = harness();
    h.unlock();
    const ctx = h.bus.context;
    const els = [...h.doc.elements];
    h.bus.dispose();
    expect(ctx.calls.close).toBe(1);
    for (const el of els) {
      expect(el.pause).toHaveBeenCalled();
      expect(el.removeAttribute).toHaveBeenCalledWith('src');
      expect(el.load).toHaveBeenCalled();
      expect(el.listenerCount()).toBe(0);
    }
    const removed = h.doc.removes.filter(([, o]) => o?.capture === true).map(([t]) => t);
    expect(removed.sort()).toEqual(['keydown', 'mousedown', 'pointerup', 'touchend']);
    expect(h.bus.context).toBeNull();

    h.unlock();
    h.input.onMuteToggle.emit({});
    expect(FakeContext.made).toHaveLength(1);
    expect(h.settings.muted).toBe(false);
  });
});
