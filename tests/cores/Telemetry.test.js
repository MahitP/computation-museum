import { describe, it, expect } from 'vitest';
import { FrameStats } from '../../src/exhibits/telemetry/core/FrameStats.js';
import {
  Telemetry, FRAME_BUDGET_MS, MAX_READINGS, LATE_FACTOR,
} from '../../src/exhibits/telemetry/core/Telemetry.js';

const pushAll = (stats, values) => { for (const v of values) stats.push(v); return stats; };

describe('FrameStats — a window, and what it means', () => {
  it('reports zeroes rather than NaN when empty', () => {
    const s = new FrameStats({ capacity: 10 }).stats;
    // A readout is not the place to discover that the mean of nothing is
    // undefined; NaN would render as "NaN ms" on a panel about trustworthiness.
    for (const key of ['mean', 'min', 'max', 'p50', 'p95', 'p99', 'overBudget', 'overBudgetFraction']) {
      expect(s[key], key).toBe(0);
    }
    expect(Number.isNaN(s.mean)).toBe(false);
    expect(s.headroomMs).toBe(s.budgetMs);
  });

  it('rejects a capacity that is not a positive integer', () => {
    for (const bad of [0, -5, 1.5, NaN]) {
      expect(() => new FrameStats({ capacity: bad })).toThrow();
    }
  });

  it('computes mean, min and max over the window', () => {
    const s = pushAll(new FrameStats({ capacity: 10 }), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).stats;
    expect(s.mean).toBeCloseTo(5.5, 10);
    expect(s.min).toBe(1);
    expect(s.max).toBe(10);
    expect(s.count).toBe(10);
  });

  it('uses nearest-rank percentiles, so every value it reports is a real sample', () => {
    // Linear interpolation would report a p95 that appears in no frame the museum
    // actually rendered, which is the wrong answer for this panel.
    const s = pushAll(new FrameStats({ capacity: 10 }), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(s.percentile(0.5)).toBe(5);
    expect(s.percentile(0.95)).toBe(10);
    expect(s.percentile(0.1)).toBe(1);
    expect(s.percentile(1)).toBe(10);
    expect(s.percentile(0)).toBe(1);
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    for (const q of [0, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99, 1]) {
      expect(values, `q=${q} is not a real sample`).toContain(s.percentile(q));
    }
  });

  it('keeps percentiles ordered', () => {
    const s = pushAll(new FrameStats({ capacity: 50 }), Array.from({ length: 50 }, (_, i) => (i * 7) % 23));
    const { p50, p95, p99, min, max } = s.stats;
    expect(min).toBeLessThanOrEqual(p50);
    expect(p50).toBeLessThanOrEqual(p95);
    expect(p95).toBeLessThanOrEqual(p99);
    expect(p99).toBeLessThanOrEqual(max);
  });

  it('makes a single sample its own every percentile', () => {
    const s = pushAll(new FrameStats({ capacity: 10 }), [12.5]).stats;
    expect(s.p50).toBe(12.5);
    expect(s.p95).toBe(12.5);
    expect(s.p99).toBe(12.5);
    expect(s.mean).toBe(12.5);
    expect(s.min).toBe(12.5);
    expect(s.max).toBe(12.5);
  });

  it('overwrites the oldest sample and never grows past capacity', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 100 });
    pushAll(s, [1, 2, 3, 4, 5, 6]);
    expect(s.count).toBe(4);
    expect(s.saturated).toBe(true);
    // 1 and 2 are gone.
    expect(s.stats.min).toBe(3);
    expect(s.stats.max).toBe(6);
    expect(s.stats.mean).toBeCloseTo(4.5, 10);
  });

  it('counts over-budget samples exactly, including as they leave the window', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 10 });
    pushAll(s, [20, 20, 5, 5]);
    expect(s.stats.overBudget).toBe(2);
    expect(s.stats.overBudgetFraction).toBeCloseTo(0.5, 10);
    // Push four in-budget samples: the two breaches must age out, not linger.
    pushAll(s, [1, 1, 1, 1]);
    expect(s.stats.overBudget).toBe(0);
    expect(s.stats.overBudgetFraction).toBe(0);
  });

  it('treats a sample exactly on budget as within it', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 10 });
    pushAll(s, [10, 10]);
    expect(s.stats.overBudget).toBe(0);
    s.push(10.0001);
    expect(s.stats.overBudget).toBe(1);
  });

  it('drops non-finite and negative samples rather than poisoning the window', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 10 });
    expect(s.push(5)).toBe(true);
    // A dropped frame can hand back NaN; one NaN would poison every statistic on
    // the panel for the life of the window.
    for (const bad of [NaN, Infinity, -Infinity, -1]) expect(s.push(bad)).toBe(false);
    expect(s.count).toBe(1);
    expect(Number.isNaN(s.stats.mean)).toBe(false);
    expect(s.stats.mean).toBe(5);
  });

  it('quotes headroom against p95, not the mean', () => {
    // Headroom from an average hides exactly the frames a visitor feels.
    const s = new FrameStats({ capacity: 10, budgetMs: 16 });
    pushAll(s, [8, 8, 8, 8, 8, 8, 8, 8, 8, 30]);
    expect(s.stats.mean).toBeLessThan(16);
    expect(s.stats.p95).toBe(30);
    expect(s.stats.headroomMs).toBe(16 - 30);
  });

  it('returns samples oldest-first, before and after the ring saturates', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 100 });
    pushAll(s, [1, 2, 3]);
    // Not yet saturated: still in arrival order from index 0.
    expect(Array.from(s.samples())).toEqual([1, 2, 3]);
    pushAll(s, [4, 5, 6]);
    // Saturated and wrapped twice: 1 and 2 are gone and the order still holds.
    // Getting this branch wrong rotates the strip and makes a settled frame time
    // look like a sawtooth.
    expect(Array.from(s.samples())).toEqual([3, 4, 5, 6]);
  });

  it('writes samples into a caller-supplied array to avoid per-frame allocation', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 100 });
    pushAll(s, [7, 8]);
    const out = new Array(4).fill(-1);
    const returned = s.samples(out);
    expect(returned).toBe(out);
    expect(out[0]).toBe(7);
    expect(out[1]).toBe(8);
  });

  it('returns an empty sample list for an empty window', () => {
    expect(Array.from(new FrameStats({ capacity: 4 }).samples())).toEqual([]);
  });

  it('reset empties the window and its breach count', () => {
    const s = new FrameStats({ capacity: 4, budgetMs: 10 });
    pushAll(s, [50, 50]);
    s.reset();
    expect(s.count).toBe(0);
    expect(s.stats.overBudget).toBe(0);
    expect(s.stats.mean).toBe(0);
  });
});

describe('Telemetry — the museum measured by itself', () => {
  const sample = (over = {}) => ({
    frameMs: 12, physicsMs: 1.4, drawCalls: 42, triangles: 90000,
    programs: 6, sectorsVisible: 2, sectorsTotal: 8, activeSector: 'atrium', ...over,
  });

  it('exposes the exhibit contract', () => {
    const t = new Telemetry();
    expect(typeof t.reset).toBe('function');
    expect(typeof t.step).toBe('function');
    expect(t.state).toBeTypeOf('object');
    expect(Array.isArray(t.events)).toBe(true);
  });

  it('produces cloneable state and events', () => {
    const t = new Telemetry();
    t.record(sample());
    t.step();
    expect(() => structuredClone(t.state)).not.toThrow();
    expect(() => structuredClone(t.events)).not.toThrow();
  });

  it('separates frame and physics windows', () => {
    const t = new Telemetry({ capacity: 10 });
    t.record({ frameMs: 12, physicsMs: 1 });
    t.record({ frameMs: 14, physicsMs: 2 });
    expect(t.state.frame.mean).toBeCloseTo(13, 10);
    expect(t.state.physics.mean).toBeCloseTo(1.5, 10);
  });

  it('keeps the last known render counts when a frame omits them', () => {
    const t = new Telemetry();
    t.record(sample());
    t.record({ frameMs: 11 }); // timings only
    expect(t.state.render.drawCalls).toBe(42);
    expect(t.state.render.activeSector).toBe('atrium');
  });

  it('ignores non-numeric render counts rather than displaying rubbish', () => {
    const t = new Telemetry();
    t.record(sample());
    t.record({ drawCalls: NaN, triangles: undefined, activeSector: 7 });
    expect(t.state.render.drawCalls).toBe(42);
    expect(t.state.render.triangles).toBe(90000);
    expect(t.state.render.activeSector).toBe('atrium');
  });

  it('takes a reading as a real unit of work', () => {
    const t = new Telemetry();
    for (let i = 0; i < 5; i += 1) t.record(sample());
    const { done, events } = t.step();
    expect(done).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('reading');
    expect(events[0].atSample).toBe(5);
    expect(events[0].frame.count).toBe(5);
  });

  it('bounds the readings it keeps', () => {
    const t = new Telemetry();
    t.record(sample());
    for (let i = 0; i < MAX_READINGS + 6; i += 1) t.step();
    // An exhibit a visitor can leave running must not accumulate an hour of them.
    expect(t.events).toHaveLength(MAX_READINGS);
    expect(t.state.readings).toBe(MAX_READINGS);
  });

  it('reports within-budget from p95, and flags a breach', () => {
    const t = new Telemetry({ capacity: 10, budgetMs: FRAME_BUDGET_MS });
    for (let i = 0; i < 10; i += 1) t.record({ frameMs: 12 });
    expect(t.state.withinBudget).toBe(true);
    const bad = new Telemetry({ capacity: 10, budgetMs: FRAME_BUDGET_MS });
    for (let i = 0; i < 10; i += 1) bad.record({ frameMs: 30 });
    expect(bad.state.withinBudget).toBe(false);
  });

  it('calls a stuttering museum over budget even when the mean looks healthy', () => {
    // The case that separates a p95 verdict from a mean one, and the only case
    // that matters: mostly-fast frames with an occasional hitch. A panel reading
    // the mean would call this fine, which is exactly the frames a visitor feels.
    const t = new Telemetry({ capacity: 10, budgetMs: FRAME_BUDGET_MS });
    for (let i = 0; i < 9; i += 1) t.record({ frameMs: 8 });
    t.record({ frameMs: 40 });
    expect(t.state.frame.mean).toBeLessThan(FRAME_BUDGET_MS);
    expect(t.state.frame.p95).toBeGreaterThan(FRAME_BUDGET_MS);
    expect(t.state.withinBudget).toBe(false);
  });

  it('sorts each window once per state read, not five times', () => {
    const t = new Telemetry({ capacity: 120 });
    for (let i = 0; i < 120; i += 1) t.record({ frameMs: 10 + (i % 7), physicsMs: 1 });
    let sorts = 0;
    for (const w of [t.frame, t.physics]) {
      const sorted = w._sorted.bind(w);
      w._sorted = () => { sorts += 1; return sorted(); };
    }
    const s = t.state;
    // One sort for the frame window and one for physics; withinBudget reuses the first.
    expect(sorts).toBe(2);
    expect(s.withinBudget).toBe(true);
  });

  it('calls on-time vsync intervals within budget, though half sit just over 16.667 ms', () => {
    // Chrome's rAF timestamps on a healthy 60 Hz display: 16.6, 16.7 and 16.8 ms.
    const t = new Telemetry({ capacity: 120 });
    for (let i = 0; i < 120; i += 1) t.record({ frameMs: [16.6, 16.7, 16.8][i % 3] });
    const f = t.state.frame;
    expect(f.overBudget).toBe(80);
    expect(f.late).toBe(0);
    expect(t.state.withinBudget).toBe(true);
  });

  it('counts a missed vsync as late, and calls a window of them over budget', () => {
    const t = new Telemetry({ capacity: 20 });
    expect(t.frame.lateMs).toBeCloseTo(FRAME_BUDGET_MS * LATE_FACTOR, 12);
    for (let i = 0; i < 20; i += 1) t.record({ frameMs: i % 4 === 0 ? 33.3 : 16.7 });
    expect(t.state.frame.late).toBe(5);
    expect(t.state.withinBudget).toBe(false);
  });

  it('forgets a late frame as it leaves the window', () => {
    const t = new Telemetry({ capacity: 4 });
    t.record({ frameMs: 50 });
    for (let i = 0; i < 4; i += 1) t.record({ frameMs: 16.7 });
    expect(t.state.frame.late).toBe(0);
  });

  it('calls an empty panel within budget rather than failing', () => {
    expect(new Telemetry().state.withinBudget).toBe(true);
  });

  it('uses the 60 Hz frame budget by default', () => {
    expect(FRAME_BUDGET_MS).toBeCloseTo(16.666, 2);
    expect(new Telemetry().state.frame.budgetMs).toBeCloseTo(16.666, 2);
  });

  it('reset clears both windows and the readings', () => {
    const t = new Telemetry();
    t.record(sample());
    t.step();
    t.reset();
    expect(t.state.frame.count).toBe(0);
    expect(t.state.readings).toBe(0);
    expect(t.state.render.drawCalls).toBe(0);
    expect(t.state.samples).toBe(0);
  });
});
