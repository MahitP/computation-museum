import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import { Loop } from '../../src/core/Loop.js';
import { FRAME_BUDGET_MS } from '../../src/exhibits/telemetry/core/Telemetry.js';
import {
  stubTroika, buildExhibit, keys, ENTER, rowText, statusText,
} from './consoleHarness.js';

/**
 * Engine Telemetry built for real, driven by a real Loop the way main.js drives the
 * museum: `advance(frame seconds)` per display frame, the exhibit ticking from
 * `onFixed` with the fixed dt. The frame lengths are a fake clock, so the panel's
 * numbers can be checked exactly.
 */

let TelemetryExhibit;

beforeAll(async () => {
  stubTroika();
  ({ TelemetryExhibit } = await import('../../src/exhibits/telemetry/presenter/TelemetryExhibit.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

async function rig({ docked = true, withLoop = true } = {}) {
  const loop = new Loop({ hz: 60 });
  const e = await buildExhibit(TelemetryExhibit, {
    ctx: { instruments: withLoop ? { loop } : {} },
  });
  loop.onFixed.on(({ dt }) => e.tick(dt, { docked }));
  return { loop, e };
}

const run = (loop, framesMs) => { for (const ms of framesMs) loop.advance(ms / 1000); };
const repeat = (pattern, n) => Array.from({ length: n }, (_, i) => pattern[i % pattern.length]);

describe('TelemetryExhibit — frame time is the frame, not the fixed step', () => {
  it('records each frame once, at its own length, and sees the hitches', async () => {
    const { loop, e } = await rig();
    // Two missed vsyncs in every six frames. Every tick's dt is 1/60 s regardless.
    run(loop, repeat([16.7, 16.6, 40, 16.8, 16.7, 33.4], 120));
    const f = e.core.state.frame;
    expect(f.count).toBe(120);
    expect(f.max).toBeCloseTo(40, 9);
    expect(f.min).toBeCloseTo(16.6, 9);
    expect(f.overBudget).toBeGreaterThan(0);
    expect(f.late).toBe(40);
    expect(e.core.state.withinBudget).toBe(false);
    // Before the fix all 120 samples (more, from the extra steps) read 16.667.
    expect(f.p95).toBeGreaterThan(FRAME_BUDGET_MS * 2);
  });

  it('counts the frames that ran no fixed step at all (a 120 Hz display)', async () => {
    const { loop, e } = await rig();
    run(loop, repeat([1000 / 120], 120));
    const f = e.core.state.frame;
    expect(f.count).toBe(120);
    expect(f.mean).toBeCloseTo(1000 / 120, 9);
    // Some frames really did run no step, so a per-tick sample would have missed them.
    expect(loop.elapsed).toBeLessThan(120 / 60);
  });

  it('calls a healthy 60 Hz museum on time, though its intervals scatter round 16.667 ms', async () => {
    const { loop, e } = await rig();
    run(loop, repeat([16.6, 16.7, 16.8], 120));
    expect(e.core.state.withinBudget).toBe(true);
    // Through the 4 Hz refresh: the status the visitor reads.
    run(loop, repeat([16.6, 16.7, 16.8], 15));
    expect(statusText(e.readout)).toBe('ON TIME — NO FRAME OVER 20.8 ms');
  });

  it('quotes real spare time when the intervals have some', async () => {
    const { loop, e } = await rig();
    run(loop, repeat([1000 / 120], 140));
    expect(statusText(e.readout)).toBe('WITHIN BUDGET — 8.3 ms SPARE AT p95');
  });

  it('reads the late count off the window when it fails', async () => {
    const { loop, e } = await rig();
    run(loop, repeat([16.7, 16.6, 40, 16.8, 16.7, 33.4], 150));
    expect(statusText(e.readout)).toBe('OVER BUDGET — 40 OF 120 FRAMES LATE');
  });

  it('says "not reported" rather than inventing a frame time when there is no clock', async () => {
    const { loop, e } = await rig({ withLoop: false });
    run(loop, repeat([16.7], 30));
    expect(e.core.state.frame.count).toBe(0);
    expect(rowText(e.readout, 'frame')).toMatch(/not reported$/);
  });

  it('keeps sampling while nobody is docked', async () => {
    const { loop, e } = await rig({ docked: false });
    run(loop, repeat([20], 30));
    expect(e.core.state.frame.count).toBe(30);
  });
});

describe('TelemetryExhibit — the panel does not measure itself', () => {
  it('refreshes the readout at 4 Hz while docked, not every step', async () => {
    const { loop, e } = await rig();
    const refresh = vi.spyOn(e, '_refresh');
    run(loop, repeat([1000 / 60], 60));
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('does not refresh for an intent that carried no key', async () => {
    const { e } = await rig();
    const refresh = vi.spyOn(e, '_refresh');
    for (let i = 0; i < 10; i += 1) e.onIntent(keys());
    expect(refresh).not.toHaveBeenCalled();
    e.onIntent(keys('r'));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(statusText(e.readout)).toBe('WINDOW CLEARED');
  });

  it('takes a reading on [ENTER] from the real window', async () => {
    const { loop, e } = await rig();
    run(loop, repeat([16.7, 40], 20));
    e.onIntent(ENTER);
    expect(e.core.state.readings).toBe(1);
    expect(statusText(e.readout)).toBe('READING 1 — p95 40.0 ms');
    // It holds for two seconds through the 4 Hz refreshes, then the verdict returns
    // (by then 140 on-time frames have pushed the hitches out of the window).
    run(loop, repeat([1000 / 60], 100));
    expect(statusText(e.readout)).toBe('READING 1 — p95 40.0 ms');
    run(loop, repeat([1000 / 60], 40));
    expect(statusText(e.readout)).toBe('ON TIME — NO FRAME OVER 20.8 ms');
  });
});
