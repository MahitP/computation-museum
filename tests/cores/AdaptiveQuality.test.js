import { describe, it, expect } from 'vitest';
import {
  AdaptiveQuality, WINDOW_FRAMES, SCALE_FLOOR, SCALE_STEP,
  BASE_PROMOTE_WINDOWS, MAX_PROMOTE_WINDOWS, COOLDOWN_WINDOWS,
  SCALE_FLOORS, WARMUP_MS, SETTLE_MS, MAX_INTERVAL_MS, MIN_TARGET_MS, CAP30_MS,
} from '../../src/core/AdaptiveQuality.js';
import { TIERS } from '../../src/core/Quality.js';

const BUDGET = 1000 / 60;

/**
 * The controller with warm-up and settling switched off.
 *
 * Every test written against the single-number API goes through this. The
 * behaviour those tests pin (levers, ordering, backoff, ceiling, convergence) is
 * unchanged; what changed is that a real controller ignores its first three
 * seconds and the 750 ms after each change, which would otherwise swallow the
 * whole-window feeds these tests are built from.
 */
const legacy = (o = {}) => new AdaptiveQuality({ warmupMs: 0, settleMs: 0, ...o });

/** Feeds `windows` full windows of identical frame times, returning each decision. */
function feed(q, ms, windows) {
  const out = [];
  for (let w = 0; w < windows; w += 1) {
    for (let i = 0; i < WINDOW_FRAMES; i += 1) q.record(ms);
    out.push(q.step());
  }
  return out;
}

/**
 * Drives the controller the way main.js does: one sample per rAF, and `step()`
 * only when `record()` says a window is full. `sample(i)` returns frame i's
 * `{ intervalMs, workMs }`. Returns every decision taken.
 */
function drive(q, frames, sample) {
  const out = [];
  for (let i = 0; i < frames; i += 1) {
    if (q.record(sample(i))) out.push(q.step());
  }
  return out;
}

/** Frames needed to cover `seconds` of wall time at `ms` per frame. */
const framesFor = (seconds, ms) => Math.ceil((seconds * 1000) / ms);

describe('AdaptiveQuality — measured, not guessed', () => {
  it('starts where it is told, and reports its levers', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.scale).toBe(1);
    expect(q.state.atFloor).toBe(false);
    expect(q.state.tierChanges).toBe(0);
  });

  it('never judges a partial window', () => {
    // Acting on a dozen frames would let one garbage-collection pause demote the
    // whole museum.
    const q = legacy();
    for (let i = 0; i < WINDOW_FRAMES - 1; i += 1) q.record(60);
    const r = q.step();
    expect(r.ready).toBe(false);
    expect(r.changed).toBe(false);
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.scale).toBe(1);
  });

  it('reduces resolution before touching the tier', () => {
    // Fill rate usually runs out first, and 0.9 scale is far less visible than
    // losing shadows outright.
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const first = feed(q, 40, 1)[0];
    expect(first.action).toBe('scaleDown');
    expect(first.scale).toBeCloseTo(1 - SCALE_STEP, 9);
    expect(q.tier).toBe(TIERS.HIGH);
  });

  it('walks resolution down to the floor and no further', () => {
    const q = legacy({ tier: TIERS.LOW, ceiling: TIERS.LOW });
    feed(q, 40, 20);
    expect(q.scale).toBeCloseTo(SCALE_FLOOR, 9);
    // At the bottom of both levers it says so rather than pretending to act.
    const r = feed(q, 40, 1)[0];
    expect(r.action).toBe('floor');
    expect(r.changed).toBe(false);
    expect(q.state.atFloor).toBe(true);
  });

  it('demotes the tier only once scaling has bottomed out', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const actions = feed(q, 40, 6).map((r) => r.action);
    const firstDemote = actions.indexOf('demote');
    expect(firstDemote).toBeGreaterThan(0);
    // Every action before the demotion was a scale reduction.
    expect(actions.slice(0, firstDemote).every((a) => a === 'scaleDown')).toBe(true);
    expect(q.tier).toBe(TIERS.MEDIUM);
  });

  it('restores full resolution when it demotes a tier', () => {
    // A cheaper tier may well afford full resolution; staying at the floor would
    // leave the museum soft for no reason.
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const results = feed(q, 40, 6);
    const demote = results.find((r) => r.action === 'demote');
    expect(demote.scale).toBe(1);
  });

  it('takes no cooldown going down, so stutter is not prolonged', () => {
    // With a cooldown on demotion, 1.0 -> 0.6 took twelve windows. It takes four.
    const q = legacy({ tier: TIERS.LOW, ceiling: TIERS.LOW });
    const actions = feed(q, 40, 4).map((r) => r.action);
    expect(actions).toEqual(['scaleDown', 'scaleDown', 'scaleDown', 'scaleDown']);
    expect(q.scale).toBeCloseTo(SCALE_FLOOR, 9);
  });

  it('holds inside the hysteresis band', () => {
    // 15 ms is under budget but not by much. Anything that acted here would
    // oscillate around the threshold forever.
    const q = legacy();
    const actions = feed(q, 15, 8).map((r) => r.action);
    expect(new Set(actions)).toEqual(new Set(['hold']));
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.scale).toBe(1);
  });

  it('requires several good windows before promoting anything', () => {
    const q = legacy();
    const actions = feed(q, 6, BASE_PROMOTE_WINDOWS).map((r) => r.action);
    expect(actions.slice(0, BASE_PROMOTE_WINDOWS - 1)).toEqual(
      new Array(BASE_PROMOTE_WINDOWS - 1).fill('earning'),
    );
    expect(actions[BASE_PROMOTE_WINDOWS - 1]).toBe('promote');
  });

  it('raises resolution before raising the tier', () => {
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    feed(q, 40, 4); // drive the scale down first
    expect(q.scale).toBeLessThan(1);
    const tierBefore = q.tier;
    const results = feed(q, 6, BASE_PROMOTE_WINDOWS + 1);
    const first = results.find((r) => r.changed);
    expect(first.action).toBe('scaleUp');
    expect(q.tier).toBe(tierBefore);
  });

  it('one bad window undoes the earned credit', () => {
    // Asymmetric on purpose: a visitor notices stutter immediately and softer
    // shadows never.
    //
    // Asserted on the credit itself rather than on the absence of a promotion. An
    // earlier version checked that no 'promote' followed a bad window and passed
    // even with the reset deleted — because the bad window had also lowered the
    // scale, so the next upward move was a 'scaleUp' and the assertion was
    // satisfied without testing anything.
    const q = legacy();
    feed(q, 6, BASE_PROMOTE_WINDOWS - 1);
    expect(q.state.goodWindows).toBe(BASE_PROMOTE_WINDOWS - 1);
    feed(q, 40, 1);
    expect(q.state.goodWindows).toBe(0);
  });

  it('respects the ceiling it was given', () => {
    const q = legacy({ tier: TIERS.LOW, ceiling: TIERS.LOW });
    const actions = feed(q, 4, BASE_PROMOTE_WINDOWS * 3).map((r) => r.action);
    expect(actions).not.toContain('promote');
    expect(actions).toContain('ceiling');
    expect(q.tier).toBe(TIERS.LOW);
  });

  it('clamps a starting tier above the ceiling', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.MEDIUM });
    expect(q.tier).toBe(TIERS.MEDIUM);
  });

  it('never demotes below the lowest tier', () => {
    const q = legacy({ tier: TIERS.LOW, ceiling: TIERS.HIGH });
    feed(q, 200, 30);
    expect(q.tier).toBe(TIERS.LOW);
    expect(q.state.atFloor).toBe(true);
  });

  it('leaves an upward change alone for a cooldown before judging again', () => {
    const q = legacy();
    const results = feed(q, 6, BASE_PROMOTE_WINDOWS + COOLDOWN_WINDOWS);
    const promoteAt = results.findIndex((r) => r.action === 'promote');
    expect(promoteAt).toBeGreaterThanOrEqual(0);
    for (let i = 1; i <= COOLDOWN_WINDOWS; i += 1) {
      expect(results[promoteAt + i].action, `window +${i}`).toBe('cooldown');
    }
  });

  it('converges under alternating load instead of oscillating forever', () => {
    // The property that matters most. A machine sitting exactly on the boundary
    // must settle, not ping-pong for the length of the visit.
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    for (let w = 0; w < 400; w += 1) {
      const ms = w % 2 === 0 ? 6 : 40;
      for (let i = 0; i < WINDOW_FRAMES; i += 1) q.record(ms);
      q.step();
    }
    expect(q.state.windows).toBe(400);
    // Bounded, and small: without the escalating requirement this runs into the
    // dozens.
    expect(q.state.tierChanges).toBeLessThanOrEqual(4);
  });

  it('makes each retry of a promotion harder than the last', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const before = q.state.promoteWindowsNeeded;
    feed(q, 40, 6); // force a demotion
    expect(q.state.tierChanges).toBe(1);
    expect(q.state.promoteWindowsNeeded).toBe(before * 2);
  });

  it('caps how hard a promotion can get', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    for (let i = 0; i < 40; i += 1) { feed(q, 40, 6); q._index = 2; }
    expect(q.state.promoteWindowsNeeded).toBeLessThanOrEqual(MAX_PROMOTE_WINDOWS);
  });

  it('settles at full quality on a machine that is comfortably fast', () => {
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    feed(q, 5, 40);
    expect(q.tier).toBe(TIERS.HIGH);
    expect(q.scale).toBe(1);
    expect(q.state.atCeiling).toBe(true);
  });

  it('settles at the floor on a machine that cannot keep up', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    feed(q, 90, 60);
    expect(q.tier).toBe(TIERS.LOW);
    expect(q.scale).toBeCloseTo(SCALE_FLOOR, 9);
    expect(q.state.atFloor).toBe(true);
  });

  it('is deterministic', () => {
    const run = () => {
      const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
      for (let w = 0; w < 40; w += 1) {
        const ms = [5, 40, 15, 8][w % 4];
        for (let i = 0; i < WINDOW_FRAMES; i += 1) q.record(ms);
        q.step();
      }
      return q.state;
    };
    expect(run()).toEqual(run());
  });

  it('produces cloneable state', () => {
    const q = legacy();
    feed(q, 20, 2);
    expect(() => structuredClone(q.state)).not.toThrow();
  });

  it('reset returns every lever to its start', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    feed(q, 90, 20);
    q.reset();
    expect(q.scale).toBe(1);
    expect(q.state.tierChanges).toBe(0);
    expect(q.state.promoteWindowsNeeded).toBe(BASE_PROMOTE_WINDOWS);
    expect(q.state.windows).toBe(0);
  });

  it('ignores a non-finite frame time rather than acting on it', () => {
    const q = legacy();
    for (let i = 0; i < WINDOW_FRAMES; i += 1) q.record(NaN);
    expect(q.step().ready).toBe(false);
    expect(q.scale).toBe(1);
  });

  it('uses the budget it is given, not a hardcoded 60 Hz', () => {
    // A 30 Hz budget must tolerate frame times a 60 Hz budget would demote for.
    const q = legacy({ budgetMs: 1000 / 30, tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const actions = feed(q, 25, 3).map((r) => r.action);
    expect(actions).not.toContain('scaleDown');
    expect(BUDGET).toBeLessThan(25);
  });
});

describe('AdaptiveQuality — vsync-quantised intervals plus measured work', () => {
  // Twenty windows at 60 Hz: 1200 frames, 20 s. Long enough to cover the 3 s
  // warm-up, four earning windows, a promotion, its settle and its cooldown.
  const TWENTY_WINDOWS = 20 * WINDOW_FRAMES;

  /** The regression this redesign exists for, on the display it hit. */
  const settlesHighWith = (intervalAt) => {
    const q = new AdaptiveQuality({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    const actions = drive(q, TWENTY_WINDOWS, (i) => ({ intervalMs: intervalAt(i), workMs: 4 }))
      .map((d) => d.action);
    return { q, actions };
  };

  it('a vsync-locked 60 Hz display with light work ends at high, full resolution', () => {
    // The old controller took the p95 of these intervals, found 16.7 > 16.667,
    // and walked every 60 Hz visitor down to LOW at 0.6 within about 9 s.
    const { q, actions } = settlesHighWith((i) => (i % 2 === 0 ? 16.6 : 16.7));
    expect(q.tier).toBe(TIERS.HIGH);
    expect(q.scale).toBe(1);
    expect(actions).not.toContain('scaleDown');
    expect(actions).toContain('promote');
    expect(q.state.lastDrops).toBe(0);
    expect(q.state.capped).toBe(false);
  });

  it('a 59.94 Hz panel behaves the same', () => {
    const { q, actions } = settlesHighWith(() => 16.683);
    expect(q.tier).toBe(TIERS.HIGH);
    expect(q.scale).toBe(1);
    expect(actions).not.toContain('scaleDown');
  });

  it('Safari\'s integer 16 / 17 ms timestamps behave the same', () => {
    // Safari coarsens rAF timestamps to whole milliseconds, so a steady 60 Hz
    // arrives as alternating 16 and 17.
    const { q, actions } = settlesHighWith((i) => (i % 2 === 0 ? 16 : 17));
    expect(q.tier).toBe(TIERS.HIGH);
    expect(q.scale).toBe(1);
    expect(actions).not.toContain('scaleDown');
  });

  /** One window at 60 Hz with `bad` frames at 33.3 ms, light work throughout. */
  const windowWithDrops = (bad) => {
    const q = legacy({ tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, (i) => ({ intervalMs: i < bad ? 33.3 : 16.7, workMs: 4 }));
    return d;
  };

  it('one missed vsync in sixty holds rather than demoting', () => {
    // A single GC pause or compile is not a slow machine.
    const d = windowWithDrops(1);
    expect(d.action).toBe('hold');
    expect(d.changed).toBe(false);
    expect(d.drops).toBe(1);
  });

  it('four missed vsyncs in sixty scale down', () => {
    // 4 > 5% of 60: a visitor sees that much stutter.
    const d = windowWithDrops(4);
    expect(d.action).toBe('scaleDown');
    expect(d.drops).toBe(4);
  });

  it('half the frames missing vsync scales down', () => {
    expect(windowWithDrops(WINDOW_FRAMES / 2).action).toBe('scaleDown');
  });

  it('every frame at 33.3 ms with light work is a 30 Hz cap: it neither promotes nor demotes', () => {
    // Throttled rAF (battery saver, low-power mode). Intervals alone cannot tell
    // this from a GPU managing exactly 30 fps, so it holds.
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    const decisions = drive(q, 12 * WINDOW_FRAMES, () => ({ intervalMs: 33.3, workMs: 4 }));
    expect(decisions).toHaveLength(12);
    expect(new Set(decisions.map((d) => d.action))).toEqual(new Set(['capped']));
    expect(decisions.every((d) => d.targetMs === CAP30_MS && d.drops === 0)).toBe(true);
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.scale).toBe(1);
    expect(q.state.capped).toBe(true);
    expect(q.state.goodWindows).toBe(0);
  });

  it('a steady 33.3 ms that the work alone explains is not a cap: it scales down', () => {
    // Work over 92% of 16.7 ms could not make 60 under any cap. Judged against
    // 33.3 ms, 17-30 ms of work held at 30 fps for good; 32 ms scaled down only
    // because it was also too slow for 30.
    for (const workMs of [20, 32]) {
      const q = legacy({ tier: TIERS.MEDIUM });
      const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 33.3, workMs }));
      expect(d.capped, `work ${workMs} ms`).toBe(false);
      expect(d.targetMs, `work ${workMs} ms`).toBeCloseTo(MIN_TARGET_MS, 9);
      expect(d.action, `work ${workMs} ms`).toBe('scaleDown');
    }
  });

  /**
   * A machine on time at 60 Hz with `fast` frames whose GPU cannot afford
   * `slow`: there every rAF lands at 33.3 ms, with the CPU work barely changed.
   * `slow(q)` says whether the controller's current levers are the dear ones.
   */
  const gpuBound = (q, frames, slow) => {
    const levels = [];
    const decisions = drive(q, frames, (i) => {
      const jitter = ((i * 7) % 11) / 10 - 0.5; // +-0.5 ms, deterministic
      const dear = slow(q);
      levels.push(dear);
      return dear
        ? { intervalMs: CAP30_MS + jitter, workMs: 7 + (i % 3) * 0.5 }
        : { intervalMs: BUDGET + jitter, workMs: 6 + (i % 3) * 0.5 };
    });
    return { decisions, dearShare: levels.filter(Boolean).length / levels.length };
  };

  it('a promotion that turns 60 into a steady 30 is reverted, not taken for a cap', () => {
    // MEDIUM -> HIGH on an integrated GPU: 2.56x the pixels on a DPR-2 screen,
    // GTAO and the 2048 shadow map, none of which the CPU work shows. It used to
    // read the 33.3 ms that followed as an OS cap and hold at HIGH and 30 fps
    // for the rest of the visit.
    const q = new AdaptiveQuality({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    const { decisions, dearShare } = gpuBound(q, framesFor(600, BUDGET), (c) => c.tier === TIERS.HIGH);
    const actions = decisions.map((d) => d.action);

    const promoteAt = actions.indexOf('promote');
    expect(promoteAt).toBeGreaterThan(0);
    expect(actions[promoteAt + 1]).toBe('revert');
    expect(decisions[promoteAt + 1].tier).toBe(TIERS.MEDIUM);
    expect(decisions[promoteAt + 1].scale).toBe(1);
    // Every later attempt fails the same way and waits twice as long first.
    for (let i = 0; i < actions.length; i += 1) {
      if (actions[i] === 'promote' && i + 1 < actions.length) expect(actions[i + 1], `window ${i + 1}`).toBe('revert');
    }
    expect(actions).not.toContain('capped');
    expect(q.state.promoteWindowsNeeded).toBe(MAX_PROMOTE_WINDOWS);
    // Ten minutes, nearly all of them at MEDIUM and 60.
    expect(dearShare).toBeLessThan(0.05);
  });

  it('a resolution step that turns 60 into a steady 30 is reverted the same way', () => {
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.MEDIUM });
    feed(q, 40, 1); // one slow window: MEDIUM @ 0.9
    expect(q.scale).toBeCloseTo(0.9, 9);
    const { decisions } = gpuBound(q, 40 * WINDOW_FRAMES, (c) => c.scale > 0.9 + 1e-9);
    const actions = decisions.map((d) => d.action);
    const upAt = actions.indexOf('scaleUp');
    expect(upAt).toBeGreaterThanOrEqual(0);
    expect(actions[upAt + 1]).toBe('revert');
    expect(decisions[upAt + 1].scale).toBeCloseTo(0.9, 9);
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.state.promoteWindowsNeeded).toBeGreaterThan(BASE_PROMOTE_WINDOWS);
  });

  it('a cap that arrives on its own, not after a change, still holds', () => {
    // Work between the two ratios: on time at 60, nothing earned, nothing
    // changed. Then battery saver throttles rAF to 30.
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    const decisions = drive(q, 10 * WINDOW_FRAMES, (i) => (i < 4 * WINDOW_FRAMES
      ? { intervalMs: BUDGET, workMs: 12 }
      : { intervalMs: CAP30_MS, workMs: 12 }));
    expect(decisions.slice(0, 4).map((d) => d.action)).toEqual(['hold', 'hold', 'hold', 'hold']);
    expect(new Set(decisions.slice(4).map((d) => d.action))).toEqual(new Set(['capped']));
    expect(q.tier).toBe(TIERS.MEDIUM);
  });

  it('every frame at 50 ms is not a cap, it is a slow machine: it scales down', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 50, workMs: 4 }));
    expect(d.capped).toBe(false);
    expect(d.targetMs).toBeCloseTo(MIN_TARGET_MS, 9);
    expect(d.action).toBe('scaleDown');
  });

  it('demotes on work alone when intervals are on time but the frame runs hot', () => {
    // Work p95 at 95% of the budget: no dropped frame yet, but no headroom either.
    const q = legacy({ tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 16.7, workMs: 0.95 * MIN_TARGET_MS }));
    expect(d.drops).toBe(0);
    expect(d.action).toBe('scaleDown');
  });

  it('does not promote with zero drops while work sits between the two ratios', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    const decisions = drive(q, 8 * WINDOW_FRAMES, () => ({ intervalMs: 16.7, workMs: 12 }));
    expect(new Set(decisions.map((d) => d.action))).toEqual(new Set(['hold']));
  });
});

describe('AdaptiveQuality — warm-up, settling and suppression', () => {
  it('ignores the first three seconds after boot by default', () => {
    // Shader compiles, uploads and the font atlas all land here. 40 ms frames
    // would scale down at once if they counted.
    const q = new AdaptiveQuality({ tier: TIERS.MEDIUM });
    const warm = framesFor(WARMUP_MS / 1000, 40);
    expect(drive(q, warm, () => ({ intervalMs: 40, workMs: 40 }))).toEqual([]);
    expect(q.state.framesInWindow).toBe(0);
    expect(q.scale).toBe(1);

    // The next full window is judged.
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 40, workMs: 40 }));
    expect(d.action).toBe('scaleDown');
  });

  it('suppress(1000) swallows the next second of frames and the partial window', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    drive(q, 30, () => ({ intervalMs: 16.7, workMs: 4 }));
    expect(q.state.framesInWindow).toBe(30);

    q.suppress(1000);
    expect(q.state.framesInWindow).toBe(0);
    expect(q.state.settleMs).toBe(1000);
    drive(q, framesFor(1, 40), () => ({ intervalMs: 40, workMs: 40 }));
    expect(q.state.framesInWindow).toBe(0);
    expect(q.state.settleMs).toBe(0);

    drive(q, 1, () => ({ intervalMs: 40, workMs: 40 }));
    expect(q.state.framesInWindow).toBe(1);
  });

  it('never shortens a settle already running', () => {
    const q = new AdaptiveQuality({});
    q.suppress(1000);
    expect(q.state.settleMs).toBe(WARMUP_MS);
  });

  it('discards an interval over 250 ms and settles after it', () => {
    // A hidden tab or a debugger pause is an absence, not a frame.
    const q = new AdaptiveQuality({ warmupMs: 0 });
    drive(q, 30, () => ({ intervalMs: 16.7, workMs: 4 }));
    expect(q.record({ intervalMs: MAX_INTERVAL_MS + 50, workMs: 2 })).toBe(false);
    expect(q.state.framesInWindow).toBe(0);
    expect(q.state.settleMs).toBe(SETTLE_MS);
    expect(q.lastSample.intervalMs).toBe(MAX_INTERVAL_MS + 50);

    drive(q, framesFor(SETTLE_MS / 1000, 16.7), () => ({ intervalMs: 16.7, workMs: 4 }));
    expect(q.state.framesInWindow).toBe(0);
    drive(q, 1, () => ({ intervalMs: 16.7, workMs: 4 }));
    expect(q.state.framesInWindow).toBe(1);
  });

  it('settles after every change it makes, so the reallocation frames are not evidence', () => {
    const q = new AdaptiveQuality({ warmupMs: 0, tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 40, workMs: 40 }));
    expect(d.changed).toBe(true);
    expect(q.state.settleMs).toBe(SETTLE_MS);
  });

  it('does not settle after a decision that changed nothing', () => {
    const q = new AdaptiveQuality({ warmupMs: 0, tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 16.7, workMs: 12 }));
    expect(d.action).toBe('hold');
    expect(q.state.settleMs).toBe(0);
  });

  it('accepts a bare number as both interval and work, and records the last sample', () => {
    const q = legacy();
    expect(q.lastSample).toBeNull();
    q.record(12);
    expect(q.lastSample).toEqual({ intervalMs: 12, workMs: 12 });
    q.record({ intervalMs: 16.7, workMs: 3 });
    expect(q.lastSample).toEqual({ intervalMs: 16.7, workMs: 3 });
  });

  it('falls back to the interval when the work figure is unusable', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    const [d] = drive(q, WINDOW_FRAMES, () => ({ intervalMs: 16.7, workMs: NaN }));
    expect(d.workP95).toBeCloseTo(16.7, 9);
  });
});

describe('AdaptiveQuality — pinning a visitor\'s choice', () => {
  it('a pinned tier survives frames that would otherwise demote it', () => {
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    expect(q.pin(TIERS.HIGH)).toBe(true);
    const actions = feed(q, 90, 10).map((r) => r.action);
    expect(new Set(actions)).toEqual(new Set(['pinned']));
    expect(q.tier).toBe(TIERS.HIGH);
    expect(q.scale).toBe(1);
    expect(q.state.pinned).toBe(TIERS.HIGH);
    // Measurement carries on, so the state still says how the frames looked.
    expect(q.state.lastDrops).toBe(WINDOW_FRAMES);
  });

  it('after unpin it demotes again', () => {
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.HIGH });
    q.pin(TIERS.HIGH);
    feed(q, 90, 3);
    q.unpin();
    expect(q.pinned).toBeNull();
    const actions = feed(q, 90, 6).map((r) => r.action);
    expect(actions[0]).toBe('scaleDown');
    expect(actions).toContain('demote');
    expect(q.tier).toBe(TIERS.MEDIUM);
  });

  it('unpin settles first, with the default settle', () => {
    const q = new AdaptiveQuality({ warmupMs: 0 });
    q.pin(TIERS.LOW);
    q.unpin();
    expect(q.state.settleMs).toBe(SETTLE_MS);
  });

  it('a pin ignores the ceiling, and unpinning returns to it', () => {
    // An explicit choice beats a guess about thermal headroom; Auto goes back to
    // the guess.
    const q = legacy({ tier: TIERS.LOW, ceiling: TIERS.LOW });
    q.pin(TIERS.HIGH);
    expect(q.tier).toBe(TIERS.HIGH);
    q.unpin();
    expect(q.tier).toBe(TIERS.LOW);
  });

  it('pin resets the scale and the earned credit', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    feed(q, 40, 2);
    expect(q.scale).toBeLessThan(1);
    q.pin(TIERS.MEDIUM);
    expect(q.scale).toBe(1);
    expect(q.state.goodWindows).toBe(0);
    expect(q.state.framesInWindow).toBe(0);
  });

  it('refuses a tier that does not exist', () => {
    const q = legacy({ tier: TIERS.MEDIUM });
    expect(q.pin('ultra')).toBe(false);
    expect(q.pinned).toBeNull();
    expect(q.tier).toBe(TIERS.MEDIUM);
  });
});

describe('AdaptiveQuality — per-tier resolution floors', () => {
  it('HIGH never scales below 0.75 before demoting', () => {
    const q = legacy({ tier: TIERS.HIGH, ceiling: TIERS.HIGH });
    const results = feed(q, 40, 10);
    const demoteAt = results.findIndex((r) => r.action === 'demote');
    expect(demoteAt).toBeGreaterThan(0);
    const highScales = results.slice(0, demoteAt).map((r) => r.scale);
    expect(Math.min(...highScales)).toBeCloseTo(SCALE_FLOORS.high, 9);
    expect(highScales.every((s) => s >= SCALE_FLOORS.high - 1e-9)).toBe(true);
  });

  it('MEDIUM and LOW go down to 0.6', () => {
    expect(SCALE_FLOORS.medium).toBe(SCALE_FLOOR);
    expect(SCALE_FLOORS.low).toBe(SCALE_FLOOR);
    const q = legacy({ tier: TIERS.MEDIUM, ceiling: TIERS.MEDIUM });
    feed(q, 40, 4);
    expect(q.tier).toBe(TIERS.MEDIUM);
    expect(q.scale).toBeCloseTo(SCALE_FLOORS.medium, 9);
  });
});

describe('AdaptiveQuality — state', () => {
  it('state survives structuredClone with every new field', () => {
    const q = new AdaptiveQuality({ warmupMs: 0 });
    q.pin(TIERS.HIGH);
    drive(q, 2 * WINDOW_FRAMES, () => ({ intervalMs: 33.3, workMs: 4 }));
    const clone = structuredClone(q.state);
    expect(clone).toEqual(q.state);
    for (const key of ['pinned', 'capped', 'lastDrops', 'lastWorkP95', 'lastTargetMs', 'settleMs']) {
      expect(clone, key).toHaveProperty(key);
    }
    expect(clone.pinned).toBe(TIERS.HIGH);
  });
});
