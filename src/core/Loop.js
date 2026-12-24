import { Signal } from './Signals.js';

/**
 * How many recent frame times the loop remembers (see `frameMsAt`). Exhibits tick
 * inside the fixed step, and a frame that ran no fixed step at all is invisible to
 * them: on a 120 Hz display every other frame runs none (8.33 ms against a 16.67 ms
 * step), on 144 Hz seven frames in twelve. Sixteen frames between two fixed steps
 * would take a display faster than 960 Hz, so a reader that asks once per step
 * never misses one.
 */
export const FRAME_HISTORY = 16;

/**
 * Fixed-timestep accumulator.
 *
 * Simulation advances in discrete `fixedDt` steps so physics and locomotion are
 * frame-rate independent and reproducible. Rendering happens once per frame and
 * receives `alpha`, the fraction of a step left over, for interpolation.
 *
 * Two safeguards matter. `maxFrameDt` clamps the delta so restoring a
 * backgrounded tab cannot request thousands of steps. `maxSubSteps` caps the
 * catch-up burst, and on saturation the remaining debt is discarded rather than
 * carried — carrying it makes a slow frame cause an even slower next frame.
 *
 * ## The frame clock
 *
 * `frame` counts display frames and `lastFrameMs` is the latest one's real length,
 * the raw delta before any clamp. Both are set before the fixed steps run, so a
 * step can tell which frame it belongs to. Engine Telemetry is the reader: it used
 * to record each tick's `dt`, which is `fixedDt` by construction, so every sample
 * was 16.67 ms, p50 and p95 read 16.7 forever, and a real 40 ms frame showed up as
 * two or three more 16.67 ms samples (audit-7). The clamped `dt` is the
 * simulation's business; how long the frame actually took is the panel's.
 */
export class Loop {
  constructor({ hz = 60, maxSubSteps = 5, maxFrameDt = 0.25 } = {}) {
    this.hz = hz;
    this.fixedDt = 1 / hz;
    this.maxSubSteps = maxSubSteps;
    this.maxFrameDt = maxFrameDt;

    this.accumulator = 0;
    this.elapsed = 0;
    this.alpha = 0;
    this.frame = 0;
    /** The latest frame's raw length in milliseconds, unclamped. 0 before the first. */
    this.lastFrameMs = 0;
    this._frameMs = new Float64Array(FRAME_HISTORY);

    this.onFixed = new Signal('loop:fixed');
    this.onRender = new Signal('loop:render');
  }

  /**
   * The raw length of display frame `frame` (1 is the first), or NaN once it is
   * more than FRAME_HISTORY frames old, or not yet run.
   */
  frameMsAt(frame) {
    if (!Number.isInteger(frame) || frame < 1 || frame > this.frame) return Number.NaN;
    if (frame <= this.frame - FRAME_HISTORY) return Number.NaN;
    return this._frameMs[frame % FRAME_HISTORY];
  }

  /** Advance by a raw wall-clock delta in seconds. Returns fixed steps run. */
  advance(rawDt) {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return 0;

    // Counted before the steps, not after: a step must know which frame it is in.
    // Nothing reads `frame` between here and the render emit below, which saw the
    // same value when this was incremented after the steps.
    this.frame += 1;
    this.lastFrameMs = rawDt * 1000;
    this._frameMs[this.frame % FRAME_HISTORY] = this.lastFrameMs;

    const dt = Math.min(rawDt, this.maxFrameDt);
    this.accumulator += dt;

    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
      this.onFixed.emit({ dt: this.fixedDt, elapsed: this.elapsed });
      this.elapsed += this.fixedDt;
      this.accumulator -= this.fixedDt;
      steps += 1;
    }

    if (steps === this.maxSubSteps && this.accumulator >= this.fixedDt) this.accumulator = 0;

    this.alpha = this.accumulator / this.fixedDt;
    this.onRender.emit({ dt, alpha: this.alpha, elapsed: this.elapsed });

    return steps;
  }
}
