import { describe, it, expect } from 'vitest';
import { Grid, MIN_STEPS, MAX_STEPS } from '../../src/exhibits/musicBox/core/Grid.js';
import { eventsDue, stepDuration, clampBpm, LOOKAHEAD, MIN_BPM, MAX_BPM } from '../../src/exhibits/musicBox/core/Scheduler.js';
import {
  Transport, QUANTUM, MAX_EVENT_BACKLOG, audioClockQuanta,
} from '../../src/exhibits/musicBox/core/Transport.js';

describe('Grid — a dynamically resizable 2D array', () => {
  it('starts empty at the requested dimensions', () => {
    const g = new Grid({ steps: 8, tracks: 3 });
    expect(g.steps).toBe(8);
    expect(g.tracks).toBe(3);
    expect(g.cells.flat().every((v) => v === 0)).toBe(true);
  });

  it('toggles exactly the addressed cell', () => {
    const g = new Grid({ steps: 4, tracks: 2 });
    g.toggle(2, 1);
    expect(g.isOn(2, 1)).toBe(true);
    expect(g.cells.flat().filter(Boolean)).toHaveLength(1);
    g.toggle(2, 1);
    expect(g.isOn(2, 1)).toBe(false);
  });

  it('growing preserves every existing cell', () => {
    const g = new Grid({ steps: 4, tracks: 2 });
    g.toggle(0, 0); g.toggle(3, 1);
    g.resize(8, 4);
    // The naive implementation reallocates and loses the pattern — which is
    // exactly what "dynamically resizable" must not mean.
    expect(g.isOn(0, 0)).toBe(true);
    expect(g.isOn(3, 1)).toBe(true);
    expect(g.steps).toBe(8);
    expect(g.tracks).toBe(4);
  });

  it('shrinking preserves what still fits and drops only what does not', () => {
    const g = new Grid({ steps: 8, tracks: 4 });
    g.toggle(1, 0); g.toggle(7, 3);
    g.resize(4, 2);
    expect(g.isOn(1, 0)).toBe(true);
    expect(g.cells.flat().filter(Boolean)).toHaveLength(1);
  });

  it('resizing to the same dimensions changes nothing', () => {
    const g = new Grid({ steps: 6, tracks: 2 });
    g.toggle(4, 1);
    const before = g.cells;
    g.resize(6, 2);
    expect(g.cells).toEqual(before);
  });

  it('clamps dimensions to its declared range', () => {
    const g = new Grid({ steps: 1000, tracks: 1000 });
    expect(g.steps).toBe(MAX_STEPS);
    g.resize(0, 0);
    expect(g.steps).toBe(MIN_STEPS);
  });

  it('ignores out-of-bounds addresses rather than throwing', () => {
    const g = new Grid({ steps: 4, tracks: 2 });
    expect(g.toggle(99, 0)).toBe(false);
    expect(g.isOn(-1, 0)).toBe(false);
  });

  it('reports the active tracks at a step', () => {
    const g = new Grid({ steps: 4, tracks: 3 });
    g.toggle(2, 0); g.toggle(2, 2);
    expect(g.activeAt(2)).toEqual([0, 2]);
    expect(g.activeAt(1)).toEqual([]);
  });

  it('hands out copies, so callers cannot mutate internal state', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.cells[0][0] = 1;
    expect(g.isOn(0, 0)).toBe(false);
  });
});

describe('Scheduler — lookahead as a pure function of time', () => {
  it('derives step duration from tempo', () => {
    expect(stepDuration(120)).toBeCloseTo(0.125, 10);
    expect(stepDuration(60)).toBeCloseTo(0.25, 10);
  });

  it('rejects a non-positive tempo', () => {
    expect(() => stepDuration(0)).toThrow();
    expect(() => stepDuration(-5)).toThrow();
  });

  it('clamps tempo to its declared range', () => {
    expect(clampBpm(1)).toBe(MIN_BPM);
    expect(clampBpm(9999)).toBe(MAX_BPM);
  });

  it('rejects an inverted window', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    expect(() => eventsDue({ grid: g, bpm: 120, from: 1, to: 0 })).toThrow();
  });

  it('is half-open, so a boundary event fires in exactly one window', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.toggle(0, 0);
    const dur = stepDuration(120);
    // t = 0 belongs to [0, dur) and must NOT also belong to [-dur, 0).
    expect(eventsDue({ grid: g, bpm: 120, from: 0, to: dur })).toHaveLength(1);
    expect(eventsDue({ grid: g, bpm: 120, from: -dur, to: 0 })).toHaveLength(0);
  });

  it('excludes an event exactly on the window end', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.toggle(1, 0);
    const dur = stepDuration(120);
    expect(eventsDue({ grid: g, bpm: 120, from: 0, to: dur })).toHaveLength(0);
    expect(eventsDue({ grid: g, bpm: 120, from: dur, to: dur * 2 })).toHaveLength(1);
  });

  it('wraps across the loop point without losing an event', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.toggle(0, 0);
    const dur = stepDuration(120);
    // Step index 4 is step 0 again, one loop later. Dropping it is the classic
    // seam bug.
    const found = eventsDue({ grid: g, bpm: 120, from: dur * 3.5, to: dur * 4.5 });
    expect(found).toHaveLength(1);
    expect(found[0].index).toBe(4);
    expect(found[0].step).toBe(0);
  });

  it('reports one event per active track on a shared step', () => {
    const g = new Grid({ steps: 4, tracks: 3 });
    g.toggle(0, 0); g.toggle(0, 2);
    expect(eventsDue({ grid: g, bpm: 120, from: 0, to: 0.01 })).toHaveLength(2);
  });

  it('returns nothing for an empty grid', () => {
    const g = new Grid({ steps: 8, tracks: 2 });
    expect(eventsDue({ grid: g, bpm: 120, from: 0, to: 10 })).toHaveLength(0);
  });
});

describe('Transport — two lanes, and why the audio thread exists', () => {
  const patterned = () => {
    const t = new Transport({ steps: 8, tracks: 2, bpm: 120 });
    t.toggle(0, 0); t.toggle(4, 1);
    return t;
  };

  it('exposes the exhibit contract', () => {
    const t = new Transport();
    expect(typeof t.reset).toBe('function');
    expect(typeof t.step).toBe('function');
    expect(t.state).toBeTypeOf('object');
    expect(Array.isArray(t.events)).toBe(true);
  });

  it('produces a structurally cloneable state and event stream', () => {
    const t = patterned();
    t.step();
    expect(() => structuredClone(t.state)).not.toThrow();
    expect(() => structuredClone(t.events)).not.toThrow();
  });

  it('returns only the events produced by that step', () => {
    const t = patterned();
    const first = t.step().events;
    const second = t.step().events;
    // An earlier version returned a slice of the undrained accumulator, which
    // re-reported the same event on every subsequent call.
    expect(second).not.toEqual(first.concat(second));
    for (const e of second) expect(first).not.toContain(e);
  });

  it('keeps the audio lane exactly LOOKAHEAD ahead of now', () => {
    const t = patterned();
    t.run(40);
    expect(t.state.lookaheadLead).toBeCloseTo(LOOKAHEAD, 9);
  });

  it('fires every onset exactly once, with no duplicates and no drops', () => {
    const t = patterned();
    const onsets = [];
    for (let i = 0; i < 130; i += 1) {
      for (const e of t.step().events) if (e.type === 'scheduled') onsets.push(e.time.toFixed(6));
    }
    // Accumulating time by repeated += drifted enough to straddle an onset with
    // float dust and silently drop it; ticks are counted as integers instead.
    expect(new Set(onsets).size).toBe(onsets.length);
    expect(onsets.length).toBeGreaterThan(3);
  });

  it('fires the wrapped onset at the loop point', () => {
    const t = patterned();
    const onsets = new Set();
    for (let i = 0; i < 130; i += 1) {
      for (const e of t.step().events) if (e.type === 'scheduled') onsets.add(Number(e.time.toFixed(4)));
    }
    expect(onsets.has(1)).toBe(true); // step 0 again, one 8-step loop later
  });

  it('a late renderer does NOT disturb the audio lane — the whole point', () => {
    const t = patterned();
    t.run(40);
    const before = t.state.firedCount;
    t.stallUi(20);
    t.run(20);
    const s = t.state;
    expect(s.uiLag).toBeGreaterThan(0);            // the renderer fell behind
    expect(s.lookaheadLead).toBeCloseTo(LOOKAHEAD, 9); // the schedule did not
    expect(s.firedCount).toBeGreaterThan(before);  // and events kept firing
  });

  it('holds the drum on the UI lane, so a stall is visible', () => {
    const t = patterned();
    t.run(30);
    const heldStep = t.state.uiStep;
    t.stallUi(15);
    t.run(15);
    expect(t.state.uiStep).toBe(heldStep);
    expect(t.state.audioStep).not.toBe(heldStep);
  });

  it('reports uiStalled while stalled and not after', () => {
    const t = patterned();
    t.stallUi(3);
    t.step();
    expect(t.state.uiStalled).toBe(true);
    t.run(5);
    expect(t.state.uiStalled).toBe(false);
  });

  it('a tempo change alters step duration without losing queued events', () => {
    const t = patterned();
    t.run(20);
    const before = t.state.firedCount;
    t.setBpm(160);
    expect(t.state.stepDuration).toBeCloseTo(stepDuration(160), 10);
    t.run(20);
    expect(t.state.firedCount).toBeGreaterThanOrEqual(before);
  });

  it('reset returns both lanes to zero', () => {
    const t = patterned();
    t.run(50);
    t.reset();
    const s = t.state;
    expect(s.now).toBe(0);
    expect(s.uiTime).toBe(0);
    expect(s.firedCount).toBe(0);
  });

  it('is deterministic: same pattern and tempo, same onsets', () => {
    const onsets = (tr) => {
      const out = [];
      for (let i = 0; i < 90; i += 1) {
        for (const e of tr.step().events) if (e.type === 'scheduled') out.push(`${e.time.toFixed(6)}:${e.track}`);
      }
      return out;
    };
    expect(onsets(patterned())).toEqual(onsets(patterned()));
  });

  it('advances simulated time by exactly one quantum per step', () => {
    const t = patterned();
    t.step();
    expect(t.state.now).toBeCloseTo(QUANTUM, 12);
  });
});

describe('Transport — bounded for a visitor who leaves it playing', () => {
  const patterned = () => {
    const t = new Transport({ steps: 8, tracks: 2, bpm: 120 });
    t.toggle(0, 0); t.toggle(4, 1);
    return t;
  };

  it('keeps no more than MAX_EVENT_BACKLOG undrained events, however long it runs', () => {
    // The presenter reads each step's events from step() and never drains the getter,
    // so the accumulator grew for as long as the page was open. 100,000 steps is
    // 27.8 minutes of play.
    const t = patterned();
    t.run(100000);
    const backlog = t.events;
    expect(MAX_EVENT_BACKLOG).toBe(256);
    expect(backlog.length).toBeLessThanOrEqual(MAX_EVENT_BACKLOG);
    expect(backlog).toHaveLength(MAX_EVENT_BACKLOG);
  });

  it('drops the oldest events, so what remains is the most recent', () => {
    const t = patterned();
    let last = null;
    for (let i = 0; i < 5000; i += 1) {
      for (const e of t.step().events) last = e;
    }
    const backlog = t.events;
    expect(backlog.at(-1)).toEqual(last);
    const times = backlog.filter((e) => e.type === 'scheduled').map((e) => e.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('counts fired notes exactly, without keeping a list of them', () => {
    const t = patterned();
    let onsets = 0;
    for (let i = 0; i < 100000; i += 1) {
      for (const e of t.step().events) if (e.type === 'scheduled') onsets += 1;
    }
    expect(t._fired).toBeUndefined();
    expect(t.state.firedCount).toBe(onsets);
    // One onset per lane per 1 s loop, out to the horizon of 1666.67 s + LOOKAHEAD:
    // 1667 on each of the two tracks.
    expect(onsets).toBe(3334);
  });

  it('still counts from zero after a reset', () => {
    const t = patterned();
    t.run(600);
    expect(t.state.firedCount).toBeGreaterThan(0);
    t.reset();
    expect(t.state.firedCount).toBe(0);
    t.run(60);
    // 1 s of play commits out to 1.25 s: the onsets at 0, 0.5 and 1.0.
    expect(t.state.firedCount).toBe(3);
  });
});

describe('audioClockQuanta — the core follows the audio clock, not the frame loop', () => {
  const at = (behind) => audioClockQuanta({ audioNow: 100 + behind, anchor: 90, simNow: 10 });

  it('advances the quanta the audio clock has already covered', () => {
    expect(at(0.1)).toEqual({ quanta: 6, reanchor: false });
    expect(at(QUANTUM * 0.99)).toEqual({ quanta: 0, reanchor: false });
    expect(at(0)).toEqual({ quanta: 0, reanchor: false });
  });

  it('does not lose a quantum to float dust on an exact multiple', () => {
    // 10.1 - 0 - 600 * (1/60) is 0.09999999999999964, which is 5.999999999999979 quanta.
    expect(audioClockQuanta({ audioNow: 10.1, anchor: 0, simNow: 600 * QUANTUM }).quanta).toBe(6);
  });

  it('waits, rather than rewinding, while the core is ahead', () => {
    expect(at(-0.1)).toEqual({ quanta: 0, reanchor: false });
    expect(at(-0.49)).toEqual({ quanta: 0, reanchor: false });
  });

  it('re-anchors instead of catching up when the clocks are far apart either way', () => {
    // 2 s behind: catching up would commit 2 s of notes at once, all in the past.
    expect(at(2)).toEqual({ quanta: 0, reanchor: true });
    expect(at(0.6)).toEqual({ quanta: 0, reanchor: true });
    expect(at(-0.6)).toEqual({ quanta: 0, reanchor: true });
  });

  it('never asks for more than 30 quanta', () => {
    expect(at(0.49)).toEqual({ quanta: 29, reanchor: false });
    expect(at(0.49).quanta).toBeLessThanOrEqual(30);
    expect(at(0.5)).toEqual({ quanta: 30, reanchor: false });
    // The default cap and the default re-anchor threshold agree (0.5 s is 30 quanta), so
    // the cap only binds for a caller that widens the threshold.
    expect(audioClockQuanta({
      audioNow: 101.5, anchor: 90, simNow: 10, reanchorAfter: 2,
    })).toEqual({ quanta: 30, reanchor: false });
    expect(audioClockQuanta({
      audioNow: 101.5, anchor: 90, simNow: 10, reanchorAfter: 2, maxQuanta: 12,
    }).quanta).toBe(12);
  });

  it('does nothing without a clock to follow', () => {
    for (const bad of [
      { audioNow: NaN, anchor: 0, simNow: 0 },
      { audioNow: null, anchor: 0, simNow: 0 },
      { audioNow: 1, anchor: undefined, simNow: 0 },
      { audioNow: 1, anchor: 0, simNow: Infinity },
      {},
    ]) {
      expect(audioClockQuanta(bad), JSON.stringify(bad)).toEqual({ quanta: 0, reanchor: false });
    }
    expect(audioClockQuanta()).toEqual({ quanta: 0, reanchor: false });
  });
});

describe('Grid — a version a reader can compare instead of copying the cells', () => {
  it('changes on every toggle, clear and real resize, and not otherwise', () => {
    const g = new Grid({ steps: 8, tracks: 2 });
    const v0 = g.version;
    g.toggle(1, 1);
    expect(g.version).not.toBe(v0);
    const v1 = g.version;
    void g.cells;
    g.isOn(1, 1);
    g.resize(8, 2);
    expect(g.version).toBe(v1);
    g.clear();
    expect(g.version).not.toBe(v1);
    const v2 = g.version;
    g.resize(12, 2);
    expect(g.version).not.toBe(v2);
  });
});

describe('Scheduler — windows against a tempo origin', () => {
  it('places onsets from the origin, so a fractional position keeps its phase', () => {
    const g = new Grid({ steps: 16, tracks: 1 });
    for (let s = 0; s < 16; s += 1) g.toggle(s, 0);
    // 125 BPM taking over at t = 10 s, 80.5 steps in: step 81 is half a step later.
    const dur = stepDuration(125);
    const found = eventsDue({ grid: g, bpm: 125, from: 10, to: 10 + dur, origin: { time: 10, pos: 80.5 } });
    expect(found).toHaveLength(1);
    expect(found[0].index).toBe(81);
    expect(found[0].step).toBe(81 % 16);
    expect(found[0].time).toBeCloseTo(10 + dur / 2, 12);
  });

  it('without an origin, produces exactly the onsets it always did', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.toggle(0, 0); g.toggle(3, 0);
    const a = eventsDue({ grid: g, bpm: 97, from: 0.31, to: 4.7 });
    const b = eventsDue({ grid: g, bpm: 97, from: 0.31, to: 4.7, origin: { time: 0, pos: 0 } });
    expect(b).toEqual(a);
    for (const e of a) expect(e.time).toBe(e.index * stepDuration(97));
  });

  it('gives an onset to exactly one of two windows that share a boundary next to it', () => {
    const g = new Grid({ steps: 4, tracks: 1 });
    g.toggle(1, 0);
    const dur = stepDuration(120);
    const origin = { time: 0.1, pos: 0.3 };
    const onset = origin.time + (1 - origin.pos) * dur;
    for (const edge of [onset - 1e-16, onset, onset + 1e-16, onset + 1e-12]) {
      // Both windows end well short of the next onset of step 1, at index 5.
      const n = eventsDue({ grid: g, bpm: 120, from: 0, to: edge, origin }).length
        + eventsDue({ grid: g, bpm: 120, from: edge, to: onset + dur, origin }).length;
      expect(n).toBe(1);
    }
  });
});

describe('Transport — a tempo change keeps the playhead', () => {
  const everyStep = (steps = 16) => {
    const t = new Transport({ steps, tracks: 1, bpm: 120 });
    for (let s = 0; s < steps; s += 1) t.toggle(s, 0);
    return t;
  };
  /** Every onset index produced while running `n` quanta. */
  const indices = (t, n) => {
    const out = [];
    for (let i = 0; i < n; i += 1) for (const e of t.step().events) if (e.type === 'scheduled') out.push(e);
    return out;
  };

  it('does not move the playhead when the tempo changes (it jumped 3 steps at t = 10 s)', () => {
    const t = everyStep();
    t.run(600); // t = 10 s: 80 steps at 120 BPM, step 0
    expect(t.audioStep).toBe(0);
    expect(t.uiStep).toBe(0);
    t.setBpm(125);
    expect(t.audioStep).toBe(0);
    expect(t.uiStep).toBe(0);
    // Continuous: one quantum later the playhead has moved a fraction of a step at most.
    const before = t.audioPhase;
    t.step();
    expect(t.audioPhase - before).toBeGreaterThan(0);
    expect(t.audioPhase - before).toBeLessThan(1 / 16);
  });

  it('schedules every step exactly once across a slow-down and a speed-up', () => {
    const t = everyStep();
    const got = indices(t, 300);
    t.setBpm(60);
    got.push(...indices(t, 300));
    t.setBpm(200);
    got.push(...indices(t, 300));
    const seq = got.map((e) => e.index);
    for (let i = 1; i < seq.length; i += 1) expect(seq[i]).toBe(seq[i - 1] + 1);
    for (let i = 1; i < got.length; i += 1) expect(got[i].time).toBeGreaterThan(got[i - 1].time);
    expect(t.firedCount).toBe(got.length);
  });

  it('gives the new tempo to the steps after the commit horizon, not to those already committed', () => {
    const t = everyStep();
    const early = indices(t, 120); // 2 s at 120 BPM, committed to 2.25 s
    const horizon = t.scheduledTo;
    t.setBpm(60);
    const late = indices(t, 120);
    expect(early.at(-1).time).toBeLessThan(horizon);
    expect(late[0].time).toBeGreaterThanOrEqual(horizon);
    // The first two onsets after the horizon are a 60 BPM step apart.
    expect(late[1].time - late[0].time).toBeCloseTo(stepDuration(60), 12);
  });

  it('keeps the tempo map short: segments both lanes have passed are dropped', () => {
    const t = everyStep();
    for (let i = 0; i < 20; i += 1) { t.setBpm(100 + i); t.run(30); }
    expect(t._tempo.length).toBeLessThanOrEqual(2);
  });
});

describe('Transport — stepping and stalling while stopped', () => {
  it('steps exactly one step per [,] press, with no drift', () => {
    const t = new Transport({ steps: 16, tracks: 1, bpm: 120 });
    for (let press = 1; press <= 48; press += 1) {
      t.run(t.quantaToNextStep());
      expect(t.audioStep).toBe(press % 16);
      // At or just past the boundary, never a quantum beyond it.
      const behind = t.now - press * t.stepDuration;
      expect(behind).toBeGreaterThan(-1e-9);
      expect(behind).toBeLessThan(QUANTUM);
    }
  });

  it('alternates 8 and 7 quanta for the 7.5-quantum step at 120 BPM', () => {
    const t = new Transport({ bpm: 120 });
    const sizes = [];
    for (let i = 0; i < 6; i += 1) { const q = t.quantaToNextStep(); sizes.push(q); t.run(q); }
    expect(sizes).toEqual([8, 7, 8, 7, 8, 7]);
  });

  it('stallUi(0) ends a stall and brings the UI lane back to now', () => {
    const t = new Transport({ bpm: 120 });
    t.run(10);
    t.stallUi(30);
    t.run(5);
    expect(t.uiStalled).toBe(true);
    expect(t.uiLag).toBeGreaterThan(0);
    t.stallUi(0);
    expect(t.uiStalled).toBe(false);
    expect(t.uiLag).toBe(0);
  });

  it('cue() re-commits the lookahead a stop cancelled, without counting it twice', () => {
    const t = new Transport({ steps: 8, tracks: 1, bpm: 120 });
    for (let s = 0; s < 8; s += 1) t.toggle(s, 0);
    t.run(60); // committed to 1.25 s: onsets 0..9
    expect(t.firedCount).toBe(10);
    t.cue();
    expect(t.scheduledTo).toBe(t.now);
    expect(t.firedCount).toBe(8); // onsets 8 and 9 (1.0 s, 1.125 s) came off
    const { events } = t.step();
    // The first step after the cue commits them again, the onset at `now` included,
    // plus index 10, which the horizon (now 1.267 s) has just reached.
    expect(events.filter((e) => e.type === 'scheduled').map((e) => e.index)).toEqual([8, 9, 10]);
    // Eleven distinct onsets, 0..10, each counted once.
    expect(t.firedCount).toBe(11);
  });

  it('a tempo set while stopped starts at now once cued', () => {
    const t = new Transport({ steps: 8, tracks: 1, bpm: 120 });
    t.run(60);
    const step = t.audioStep;
    t.setBpm(60);
    t.cue();
    expect(t.audioStep).toBe(step);
    t.toggle(0, 0);
    const out = [];
    for (let i = 0; i < 240; i += 1) out.push(...t.step().events.filter((e) => e.type === 'scheduled'));
    for (let i = 1; i < out.length; i += 1) {
      expect(out[i].time - out[i - 1].time).toBeCloseTo(8 * stepDuration(60), 9);
    }
  });

  it('scalar reads agree with state', () => {
    const t = new Transport({ steps: 16, tracks: 4, bpm: 133 });
    t.toggle(3, 2);
    t.run(77);
    t.stallUi(4);
    t.run(2);
    const s = t.state;
    for (const key of ['now', 'uiTime', 'scheduledTo', 'stepDuration', 'steps', 'uiStep',
      'audioStep', 'uiStalled', 'firedCount', 'lookaheadLead', 'uiLag']) {
      expect(t[key]).toBe(s[key]);
    }
    expect(t.uiPhase).toBeCloseTo((s.uiTime % (s.stepDuration * 16)) / (s.stepDuration * 16), 12);
    expect(t.committedSpan).toBeCloseTo(s.lookaheadLead / (s.stepDuration * 16), 12);
  });
});
