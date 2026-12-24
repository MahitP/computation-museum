import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import { Transport, QUANTUM } from '../../src/exhibits/musicBox/core/Transport.js';
import { Grid } from '../../src/exhibits/musicBox/core/Grid.js';
import { stubTroika, buildExhibit, keys } from './consoleHarness.js';

/**
 * The Music Box presenter on a fake audio bus whose clock the test moves by hand, so
 * the two clocks the exhibit is about (the frame loop's and the audio hardware's) can
 * be pulled apart on purpose: a stall is the audio clock running on while no tick
 * arrives, exactly what a tab switch or a long hitch does.
 */

class FakeParam {
  constructor(v) { this.value = v; }

  setValueAtTime() {}

  linearRampToValueAtTime() {}

  exponentialRampToValueAtTime() {}
}

class FakeNode {
  connect(n) { return n; }

  disconnect() {}
}

class FakeOsc extends FakeNode {
  constructor(ctx) {
    super();
    this.ctx = ctx;
    this.frequency = new FakeParam(440);
    this.startedAt = null;
    this.scheduledAt = null;
    this.stopped = false;
  }

  start(t) { this.startedAt = t; this.scheduledAt = this.ctx.currentTime; }

  stop(t) { if (t === 0) this.stopped = true; }
}

class FakeContext {
  constructor() { this.state = 'running'; this.currentTime = 50; this.oscillators = []; }

  createGain() { const g = new FakeNode(); g.gain = new FakeParam(1); return g; }

  createOscillator() { const o = new FakeOsc(this); this.oscillators.push(o); return o; }
}

function fakeBus() {
  const ctx = new FakeContext();
  const input = new FakeNode();
  return { ctx, port: { get context() { return ctx; }, get effectsInput() { return input; } } };
}

let MusicBoxExhibit;

beforeAll(async () => {
  stubTroika();
  ({ MusicBoxExhibit } = await import('../../src/exhibits/musicBox/presenter/MusicBoxExhibit.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

async function rig({ withBus = true } = {}) {
  const bus = withBus ? fakeBus() : null;
  const e = await buildExhibit(MusicBoxExhibit, { ctx: withBus ? { audio: bus.port } : {} });
  e.onEngage();
  return { e, ctx: bus?.ctx ?? null };
}

/** `n` frames of 1/60 s on both clocks, one docked tick each. */
function play(e, ctx, n) {
  for (let i = 0; i < n; i += 1) {
    if (ctx) ctx.currentTime += 1 / 60;
    e.tick(1 / 60, { docked: true });
  }
}

const press = (e, ...chars) => e.onIntent(keys(...chars));

describe('MusicBoxExhibit — on the museum\'s bus, following its clock', () => {
  it('attaches the voice to ctx.audio at build', async () => {
    const { e, ctx } = await rig();
    expect(e.voice._bus).not.toBeNull();
    press(e, 'p');
    expect(e.voice._ctx).toBe(ctx);
    expect(e.voice.running).toBe(true);
  });

  it('keeps scheduling notes after a 1 s stall, ahead of the audio clock', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 120);
    const before = ctx.oscillators.length;
    expect(before).toBeGreaterThan(0);
    // One second of audio time with no frame at all: a tab switch, a long hitch.
    ctx.currentTime += 1.0;
    play(e, ctx, 120);
    const after = ctx.oscillators.slice(before);
    // The seed pattern has 11 onsets per 2 s loop at 120 BPM; 2 s of play after the
    // stall commits about that many, all of them ahead of the clock when committed.
    expect(after.length).toBeGreaterThanOrEqual(9);
    for (const o of after) expect(o.startedAt).toBeGreaterThanOrEqual(o.scheduledAt);
    // And the core is tied to the audio clock again, not 1 s behind it.
    const behind = ctx.currentTime - e._audioAnchor - e.core.now;
    expect(Math.abs(behind)).toBeLessThan(2 * QUANTUM);
  });

  it('catches up a short stall in one tick rather than losing it', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 30);
    const at = e.core.now;
    ctx.currentTime += 0.3; // under the 0.5 s re-anchor threshold
    play(e, ctx, 1);
    expect(e.core.now - at).toBeCloseTo(0.3 + 1 / 60, 9);
  });

  it('falls back to the frame loop when there is no audio clock', async () => {
    const saved = globalThis.AudioContext;
    globalThis.AudioContext = undefined;
    try {
      const { e } = await rig({ withBus: false });
      press(e, 'p');
      expect(e.voice.available).toBe(false);
      play(e, null, 60);
      expect(e.core.now).toBeCloseTo(1.0, 9);
    } finally {
      globalThis.AudioContext = saved;
    }
  });

  it('[P] to stop silences what was queued; [P] again is heard at once', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 10);
    const queued = ctx.oscillators.filter((o) => o.startedAt > ctx.currentTime);
    expect(queued.length).toBeGreaterThan(0);
    press(e, 'p');
    for (const o of queued) expect(o.stopped).toBe(true);
    expect(e.voice._live.size).toBe(0);
    // Restart: the cancelled lookahead is committed again on the first tick, not lost.
    const before = ctx.oscillators.length;
    press(e, 'p');
    play(e, ctx, 1);
    expect(ctx.oscillators.length).toBeGreaterThan(before);
  });

  it('[/] while playing stops the queued notes and keeps the voice able to play', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 10);
    press(e, '/');
    expect(e.voice._live.size).toBe(0);
    expect(e.voice._master).not.toBeNull();
    // A new note on the cleared grid is heard.
    e.onIntent({ text: [], backspaces: 0, submitPressed: true }); // toggles step 0, track 0
    const before = ctx.oscillators.length;
    play(e, ctx, 150);
    expect(ctx.oscillators.length).toBeGreaterThan(before);
  });
});

describe('MusicBoxExhibit — the transport keys', () => {
  it('a held [P] toggles play once, not at the key-repeat rate', async () => {
    const { e } = await rig();
    // One press and its auto-repeats in one fixed step, then more repeats after.
    // (An odd count of repeats would land on 'playing' by luck, so each is one.)
    e.onIntent({ text: ['p', 'p'], textRepeats: [false, true], backspaces: 0 });
    expect(e._playing).toBe(true);
    e.onIntent({ text: ['p'], textRepeats: [true], backspaces: 0 });
    expect(e._playing).toBe(true);
    // A fresh press still stops it, and an intent without textRepeats is all presses.
    e.onIntent({ text: ['p'], textRepeats: [false], backspaces: 0 });
    expect(e._playing).toBe(false);
    e.onIntent({ text: ['p'], backspaces: 0 });
    expect(e._playing).toBe(true);
  });

  it('[K] while stopped does nothing (it used to stall the UI indefinitely)', async () => {
    const { e, ctx } = await rig();
    press(e, 'k');
    play(e, ctx, 60);
    expect(e.core.uiStalled).toBe(false);
  });

  it('a stall set while playing ends when the box stops', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 5);
    press(e, 'k');
    play(e, ctx, 5);
    expect(e.core.uiStalled).toBe(true);
    press(e, 'p');
    expect(e.core.uiStalled).toBe(false);
    expect(e.core.uiLag).toBe(0);
  });

  it('[,] steps exactly one step a press, and sounds the step it lands on', async () => {
    const { e, ctx } = await rig();
    for (let n = 1; n <= 20; n += 1) {
      const before = ctx.oscillators.length;
      press(e, ',');
      expect(e.core.audioStep).toBe(n % 16);
      expect(e.core.uiStep).toBe(n % 16);
      const tracks = [0, 1, 2, 3].filter((t) => e.core.grid.isOn(n % 16, t));
      const sounded = ctx.oscillators.slice(before);
      expect(sounded.length).toBe(tracks.length);
      for (const o of sounded) expect(o.startedAt).toBe(ctx.currentTime);
    }
  });

  it('a tempo change while playing does not turn the drum', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 600);
    const phase = e.core.uiPhase;
    press(e, '=');
    expect(e.core.bpm).toBe(125);
    expect(e.core.uiPhase).toBe(phase);
    expect(e.drum._rotor.rotation.x).toBeCloseTo(-phase * Math.PI * 2, 12);
  });
});

describe('MusicBoxExhibit — a docked step allocates next to nothing', () => {
  it('never reads the copying `state` getter, and copies the cells only when they change', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    const state = vi.spyOn(Transport.prototype, 'state', 'get');
    const cells = vi.spyOn(Grid.prototype, 'cells', 'get');
    play(e, ctx, 120);
    expect(state).not.toHaveBeenCalled();
    expect(cells).not.toHaveBeenCalled();
    e.onIntent({ text: [], backspaces: 0, submitPressed: true });
    expect(cells).toHaveBeenCalledTimes(1);
    state.mockRestore();
    cells.mockRestore();
  });

  it('re-hands a readout line to troika only when its number changes', async () => {
    const { e, ctx } = await rig();
    press(e, 'p');
    play(e, ctx, 30);
    const setValue = vi.spyOn(e.readout, 'setValue');
    const setStatus = vi.spyOn(e.readout, 'setStatus');
    play(e, ctx, 60);
    // Tempo, lead and lag hold still while playing; the status moves with the step,
    // 8 steps a second at 120 BPM.
    expect(setValue).not.toHaveBeenCalled();
    expect(setStatus.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(setStatus.mock.calls.length).toBeLessThanOrEqual(9);
  });
});
