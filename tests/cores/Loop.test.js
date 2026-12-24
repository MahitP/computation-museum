import { describe, it, expect, vi } from 'vitest';
import { Loop, FRAME_HISTORY } from '../../src/core/Loop.js';

describe('Loop', () => {
  it('exposes a fixed delta derived from hz', () => {
    expect(new Loop({ hz: 60 }).fixedDt).toBeCloseTo(1 / 60, 10);
    expect(new Loop({ hz: 120 }).fixedDt).toBeCloseTo(1 / 120, 10);
  });

  it('runs no fixed step until the accumulator reaches fixedDt', () => {
    const loop = new Loop({ hz: 60 });
    const fixed = vi.fn();
    loop.onFixed.on(fixed);
    expect(loop.advance(0.008)).toBe(0);
    expect(fixed).not.toHaveBeenCalled();
    expect(loop.advance(0.009)).toBe(1);
    expect(fixed).toHaveBeenCalledTimes(1);
  });

  it('runs exactly one fixed step for one nominal frame', () => {
    const loop = new Loop({ hz: 60 });
    expect(loop.advance(1 / 60)).toBe(1);
  });

  it('catches up with multiple steps after a long frame', () => {
    const loop = new Loop({ hz: 60 });
    expect(loop.advance(3.5 / 60)).toBe(3);
  });

  it('clamps a huge frame delta so a backgrounded tab cannot flood steps', () => {
    const loop = new Loop({ hz: 60, maxSubSteps: 5, maxFrameDt: 0.25 });
    const render = vi.fn();
    loop.onRender.on(render);
    loop.advance(30);
    expect(render).toHaveBeenCalledTimes(1);
    expect(render.mock.calls[0][0].dt).toBeCloseTo(0.25, 10);
  });

  it('clamps the frame delta so the step count itself reflects the cap, not the raw delta', () => {
    const loop = new Loop({ hz: 60, maxSubSteps: 1000, maxFrameDt: 0.25 });
    const steps = loop.advance(30);
    expect(steps).toBe(Math.floor(0.25 / loop.fixedDt));
  });

  it('drops accumulated debt when it saturates maxSubSteps, preventing a spiral', () => {
    const loop = new Loop({ hz: 60, maxSubSteps: 5, maxFrameDt: 0.25 });
    loop.advance(0.25);
    expect(loop.accumulator).toBe(0);
  });

  it('preserves a legitimate interpolation remainder when steps happen to saturate maxSubSteps exactly', () => {
    const loop = new Loop({ hz: 60, maxSubSteps: 5, maxFrameDt: 1 });
    const steps = loop.advance(5.5 / 60);
    expect(steps).toBe(5);
    expect(loop.alpha).toBeCloseTo(0.5, 6);
  });

  it('advances elapsed only by whole fixed steps', () => {
    const loop = new Loop({ hz: 60 });
    loop.advance(2.5 / 60);
    expect(loop.elapsed).toBeCloseTo(2 / 60, 10);
  });

  it('reports an interpolation alpha in [0,1) reflecting leftover time', () => {
    const loop = new Loop({ hz: 60 });
    loop.advance(1.5 / 60);
    expect(loop.alpha).toBeCloseTo(0.5, 6);
    expect(loop.alpha).toBeGreaterThanOrEqual(0);
    expect(loop.alpha).toBeLessThan(1);
  });

  it('emits onRender exactly once per advance regardless of step count', () => {
    const loop = new Loop({ hz: 60 });
    const render = vi.fn();
    loop.onRender.on(render);
    loop.advance(0.001);
    loop.advance(3 / 60);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('passes the fixed delta to onFixed and the raw delta to onRender', () => {
    const loop = new Loop({ hz: 60 });
    let fixedDt = null; let renderDt = null;
    loop.onFixed.on(({ dt }) => { fixedDt = dt; });
    loop.onRender.on(({ dt }) => { renderDt = dt; });
    loop.advance(1 / 30);
    expect(fixedDt).toBeCloseTo(1 / 60, 10);
    expect(renderDt).toBeCloseTo(1 / 30, 10);
  });

  it('increments the frame counter once per advance', () => {
    const loop = new Loop();
    loop.advance(0.016); loop.advance(0.016);
    expect(loop.frame).toBe(2);
  });

  it('ignores non-finite and negative deltas', () => {
    const loop = new Loop({ hz: 60 });
    expect(loop.advance(NaN)).toBe(0);
    expect(loop.advance(-1)).toBe(0);
    expect(loop.elapsed).toBe(0);
  });
});

describe('Loop — the frame clock a fixed step can read', () => {
  it('records the raw frame length, before the maxFrameDt clamp', () => {
    const loop = new Loop({ hz: 60 });
    loop.advance(0.040);
    expect(loop.lastFrameMs).toBeCloseTo(40, 9);
    // A 0.5 s hitch is simulated as 0.25 s, but it took 500 ms on screen.
    loop.advance(0.5);
    expect(loop.lastFrameMs).toBeCloseTo(500, 9);
  });

  it('counts the frame before its fixed steps run, so a step knows its frame', () => {
    const loop = new Loop({ hz: 60 });
    const seen = [];
    loop.onFixed.on(() => seen.push([loop.frame, loop.lastFrameMs]));
    loop.advance(1 / 30); // two steps in frame 1
    loop.advance(0.040); // two steps in frame 2 (33.3 ms banked, 6.7 ms left over)
    expect(seen.map(([f]) => f)).toEqual([1, 1, 2, 2]);
    expect(seen[0][1]).toBeCloseTo(1000 / 30, 9);
    expect(seen[3][1]).toBeCloseTo(40, 9);
  });

  it('keeps a frame that ran no fixed step, for the next step to read', () => {
    // 120 Hz: every other frame runs no step. The fixed-step reader must still see it.
    const loop = new Loop({ hz: 60 });
    const steps = [];
    for (let i = 0; i < 8; i += 1) steps.push(loop.advance(1 / 120));
    expect(steps.filter((n) => n === 0).length).toBeGreaterThan(0);
    for (let f = 1; f <= 8; f += 1) expect(loop.frameMsAt(f)).toBeCloseTo(1000 / 120, 9);
  });

  it(`remembers exactly the last ${FRAME_HISTORY} frames`, () => {
    const loop = new Loop({ hz: 60 });
    for (let i = 1; i <= FRAME_HISTORY + 4; i += 1) loop.advance(i / 1000);
    expect(loop.frameMsAt(loop.frame)).toBeCloseTo(FRAME_HISTORY + 4, 9);
    expect(loop.frameMsAt(loop.frame - FRAME_HISTORY + 1)).toBeCloseTo(5, 9);
    expect(loop.frameMsAt(loop.frame - FRAME_HISTORY)).toBeNaN();
    expect(loop.frameMsAt(loop.frame + 1)).toBeNaN();
    expect(loop.frameMsAt(0)).toBeNaN();
    expect(loop.frameMsAt(1.5)).toBeNaN();
  });

  it('a rejected delta is not a frame', () => {
    const loop = new Loop({ hz: 60 });
    loop.advance(0.02);
    loop.advance(NaN);
    loop.advance(0);
    expect(loop.frame).toBe(1);
    expect(loop.lastFrameMs).toBeCloseTo(20, 9);
  });
});
