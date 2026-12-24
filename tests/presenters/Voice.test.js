import { describe, it, expect, vi, afterEach } from 'vitest';
import { Voice } from '../../src/exhibits/musicBox/presenter/Voice.js';

/**
 * The Music Box's voice, against a fake Web Audio graph.
 *
 * What matters here cannot be heard in a test run and is easy to get wrong without
 * noticing: on the shared bus the voice must never resume, suspend or close the
 * context (the music plays on it too), stopping must silence notes already queued,
 * and a browser refusing to make a sound must never become an error. Each fake node
 * records what was done to it, so those rules are asserted as calls.
 */
class FakeParam {
  constructor(value) { this.value = value; this.calls = []; }

  setValueAtTime(v, t) { this.calls.push(['set', v, t]); }

  linearRampToValueAtTime(v, t) { this.calls.push(['linear', v, t]); }

  exponentialRampToValueAtTime(v, t) { this.calls.push(['exponential', v, t]); }
}

class FakeNode {
  constructor(ctx) { this.ctx = ctx; this.connections = []; this.disconnected = false; }

  connect(node) { this.connections.push(node); return node; }

  disconnect() { this.disconnected = true; this.connections = []; }
}

class FakeGain extends FakeNode {
  constructor(ctx) { super(ctx); this.gain = new FakeParam(1); }
}

class FakeOscillator extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.startedAt = null;
    this.stops = [];
    this.onended = null;
  }

  start(t) { this.startedAt = t; }

  stop(t) { this.stops.push(t); }

  /** What the browser does when the oscillator's stop time arrives. */
  end() { this.onended?.(); }
}

class FakeContext {
  constructor({ state = 'running', currentTime = 10 } = {}) {
    this.state = state;
    this.currentTime = currentTime;
    this.destination = new FakeNode(this);
    this.calls = { resume: 0, suspend: 0, close: 0 };
    this.gains = [];
    this.oscillators = [];
  }

  createGain() { const g = new FakeGain(this); this.gains.push(g); return g; }

  createOscillator() { const o = new FakeOscillator(this); this.oscillators.push(o); return o; }

  resume() { this.calls.resume += 1; return Promise.resolve(); }

  suspend() { this.calls.suspend += 1; return Promise.resolve(); }

  close() { this.calls.close += 1; return Promise.resolve(); }
}

/**
 * The shape AudioBus hands exhibits as `ctx.audio`: live getters, because the bus has
 * no context until the visitor's first trusted gesture.
 */
function fakeBus(ctx = new FakeContext()) {
  const state = { ctx, input: ctx ? new FakeGain(ctx) : null };
  return {
    state,
    get context() { return state.ctx; },
    get effectsInput() { return state.input; },
    get ready() { return state.ctx?.state === 'running'; },
  };
}

/** A standalone context that refuses everything, the way a browser declining audio does. */
class RefusingContext extends FakeContext {
  constructor() { super({ state: 'suspended' }); RefusingContext.made.push(this); }

  resume() { this.calls.resume += 1; return Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' })); }

  suspend() { this.calls.suspend += 1; return Promise.reject(Object.assign(new Error('refused'), { name: 'InvalidStateError' })); }

  close() { this.calls.close += 1; return Promise.reject(Object.assign(new Error('refused'), { name: 'InvalidStateError' })); }
}
RefusingContext.made = [];

afterEach(() => {
  vi.unstubAllGlobals();
  RefusingContext.made = [];
});

describe('Voice on the shared bus', () => {
  it('never resumes, suspends or closes the shared context, through a whole visit', () => {
    // The music plays on this context too. Suspending it on release would silence the
    // museum; closing it on dispose would end sound for the rest of the visit.
    const ctx = new FakeContext();
    const bus = fakeBus(ctx);
    const voice = new Voice();
    voice.attach(bus);

    expect(voice.resume()).toBe(true);
    expect(voice.schedule(10.1, 0)).toBe(true);
    voice.suspend();
    expect(voice.resume()).toBe(true);
    voice.stopAll();
    voice.dispose();

    expect(ctx.calls).toEqual({ resume: 0, suspend: 0, close: 0 });
  });

  it('never makes a context of its own while attached', () => {
    const Ctor = vi.fn(() => new FakeContext());
    vi.stubGlobal('AudioContext', Ctor);
    const voice = new Voice();
    voice.attach(fakeBus());
    voice.resume();
    expect(Ctor).not.toHaveBeenCalled();
  });

  it('plays into the effects input at unity, so the effects bus sets the level', () => {
    const ctx = new FakeContext();
    const bus = fakeBus(ctx);
    const voice = new Voice();
    voice.attach(bus);
    voice.resume();
    expect(voice._ctx).toBe(ctx);
    expect(voice._master.connections).toEqual([bus.effectsInput]);
    expect(voice._master.gain.value).toBe(1);
    expect(voice.now).toBe(10);
  });

  it('waits for the bus to have a context, then uses it', () => {
    // Exhibits are built at boot; the bus builds its context inside the visitor's first
    // trusted gesture. The voice reads the bus on every resume, not once at attach.
    const bus = fakeBus(null);
    const voice = new Voice();
    voice.attach(bus);
    expect(voice.resume()).toBe(false);
    expect(voice.available).toBe(false);
    expect(voice.now).toBe(null);
    expect(voice.schedule(1, 0)).toBe(false);

    const ctx = new FakeContext();
    bus.state.ctx = ctx;
    bus.state.input = new FakeGain(ctx);
    expect(voice.resume()).toBe(true);
    expect(voice.available).toBe(true);
    expect(voice.schedule(10.1, 0)).toBe(true);
  });

  it('stopAll stops every live oscillator, disconnects the master, and the next resume builds a new one', () => {
    const ctx = new FakeContext();
    const bus = fakeBus(ctx);
    const voice = new Voice();
    voice.attach(bus);
    voice.resume();
    const first = voice._master;
    // One note sounding soon and one still a quarter-second off: both were committed
    // inside the lookahead window, and both must go.
    expect(voice.schedule(10.05, 0)).toBe(true);
    expect(voice.schedule(10.25, 1)).toBe(true);
    expect(voice._live.size).toBe(2);

    voice.stopAll();

    for (const osc of ctx.oscillators) expect(osc.stops.at(-1), 'stopped now').toBe(0);
    expect(voice._live.size).toBe(0);
    expect(first.disconnected).toBe(true);
    expect(voice._master).toBe(null);
    // Nothing reaches the speakers until the next resume rebuilds the route.
    expect(voice.schedule(10.3, 0)).toBe(false);

    expect(voice.resume()).toBe(true);
    expect(voice._master).not.toBe(first);
    expect(voice._master.connections).toEqual([bus.effectsInput]);
    expect(voice.schedule(10.3, 0)).toBe(true);
  });

  it('kills the ghost notes a release used to leave queued', () => {
    // Before: release suspended the context, which only froze the clock, and the
    // queued notes sounded on the next engage.
    const ctx = new FakeContext();
    const voice = new Voice();
    voice.attach(fakeBus(ctx));
    voice.resume();
    voice.schedule(10.2, 2);
    const queued = voice._master;
    voice.suspend();
    expect(ctx.oscillators[0].stops.at(-1)).toBe(0);
    expect(queued.disconnected).toBe(true);
  });

  it('tracks each oscillator until it ends, and no longer', () => {
    const ctx = new FakeContext();
    const voice = new Voice();
    voice.attach(fakeBus(ctx));
    voice.resume();
    voice.schedule(10.1, 0);
    voice.schedule(10.2, 1);
    ctx.oscillators[0].end();
    expect([...voice._live]).toEqual([ctx.oscillators[1]]);
    expect(ctx.oscillators[0].disconnected).toBe(true);
    ctx.oscillators[1].end();
    expect(voice._live.size).toBe(0);
  });

  it('schedules nothing while the context is suspended, and recovers once it runs', () => {
    // A suspended context's clock is frozen, so a time on it means nothing yet: the
    // bus suspends it for a hidden tab, and notes committed then would all land at once.
    const ctx = new FakeContext({ state: 'suspended' });
    const voice = new Voice();
    voice.attach(fakeBus(ctx));
    expect(voice.resume()).toBe(true);
    expect(voice.schedule(10.1, 0)).toBe(false);
    expect(ctx.oscillators).toHaveLength(0);
    expect(voice.available).toBe(true);

    ctx.state = 'running';
    expect(voice.schedule(10.1, 0)).toBe(true);
  });

  it('drops a note in the past or at no time at all, without switching itself off', () => {
    const ctx = new FakeContext();
    const voice = new Voice();
    voice.attach(fakeBus(ctx));
    voice.resume();
    for (const when of [9.99, NaN, undefined, -Infinity]) {
      expect(voice.schedule(when, 0), String(when)).toBe(false);
    }
    expect(voice.available).toBe(true);
    expect(voice.schedule(10.5, 3)).toBe(true);
    expect(ctx.oscillators.at(-1).frequency.value).toBeCloseTo(523.25, 2);
  });

  it('follows the bus to a new context, leaving nothing on the old one', () => {
    const old = new FakeContext();
    const bus = fakeBus(old);
    const voice = new Voice();
    voice.attach(bus);
    voice.resume();
    voice.schedule(10.1, 0);
    const oldMaster = voice._master;

    const next = new FakeContext({ currentTime: 0.5 });
    bus.state.ctx = next;
    bus.state.input = new FakeGain(next);
    voice.resume();
    expect(oldMaster.disconnected).toBe(true);
    expect(old.oscillators[0].stops.at(-1)).toBe(0);
    expect(voice._ctx).toBe(next);
    expect(voice._master.connections).toEqual([bus.state.input]);
    expect(old.calls.close).toBe(0);
  });
});

describe('Voice standalone (no bus)', () => {
  it('keeps the old behaviour: its own context, a master at 0.16 to the speakers', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const voice = new Voice();
    expect(voice.resume()).toBe(true);
    expect(voice._master.gain.value).toBe(0.16);
    expect(voice._master.connections).toEqual([voice._ctx.destination]);
    expect(voice.schedule(10.1, 0)).toBe(true);
  });

  it('suspends and closes the context it made, and only that one', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const voice = new Voice();
    voice.resume();
    const ctx = voice._ctx;
    voice.suspend();
    expect(ctx.calls.suspend).toBe(1);
    voice.dispose();
    expect(ctx.calls.close).toBe(1);
    expect(voice._ctx).toBe(null);
  });

  it('absorbs a refused resume, suspend and close without an unhandled rejection', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      vi.stubGlobal('AudioContext', RefusingContext);
      const voice = new Voice();
      expect(voice.resume()).toBe(true);
      const [ctx] = RefusingContext.made;
      expect(ctx.calls.resume).toBe(1);
      ctx.state = 'running';
      voice.suspend();
      voice.dispose();
      expect(ctx.calls).toEqual({ resume: 1, suspend: 1, close: 1 });
      // Unhandled rejections are reported after the microtask queue drains.
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('stays silent and harmless where there is no Web Audio at all', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const voice = new Voice();
    expect(voice.resume()).toBe(false);
    expect(voice.available).toBe(false);
    expect(voice.schedule(1, 0)).toBe(false);
    expect(() => { voice.stopAll(); voice.suspend(); voice.dispose(); }).not.toThrow();
  });

  it('absorbs a context constructor that throws', () => {
    vi.stubGlobal('AudioContext', function Refuses() { throw new Error('no audio device'); });
    const voice = new Voice();
    expect(voice.resume()).toBe(false);
    expect(voice.available).toBe(false);
  });

  it('closes its own context when it is attached to a bus, and plays on the bus from then on', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    const voice = new Voice();
    voice.resume();
    const own = voice._ctx;
    const shared = new FakeContext();
    voice.attach(fakeBus(shared));
    expect(own.calls.close).toBe(1);
    expect(voice.resume()).toBe(true);
    expect(voice._ctx).toBe(shared);
  });

  it('gives a bus a fresh chance after failing on its own', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const voice = new Voice();
    expect(voice.resume()).toBe(false);
    voice.attach(fakeBus());
    expect(voice.resume()).toBe(true);
  });
});
