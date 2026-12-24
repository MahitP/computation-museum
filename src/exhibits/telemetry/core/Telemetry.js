import { FrameStats } from './FrameStats.js';

/**
 * The museum's own instrument panel, as a core.
 *
 * `record()` is called by the presenter once per frame with numbers it genuinely
 * measured — frame time from the loop, physics step cost from the loop's fixed
 * update, draw calls and triangles from `renderer.info`, sector counts from the
 * museum. This core never measures; it accumulates and reports.
 *
 * `step()` takes a reading: it appends the current statistics to the event log.
 * That is a real unit of work rather than a no-op bolted on to satisfy the
 * exhibit contract — a reading is what a visitor asks for when they want a
 * snapshot they can compare against a later one.
 *
 * Every field is something the presenter can actually obtain. Nothing here is a
 * placeholder for a number that would have to be guessed: if it cannot be
 * measured, it is not on the panel.
 */
export const FRAME_BUDGET_MS = 1000 / 60;
export const MAX_READINGS = 8;
/**
 * A frame is late when its interval passes 1.25 x the budget: 20.8 ms at 60 Hz. The
 * same tolerance core/AdaptiveQuality.js calls on time (ON_TIME_FACTOR), and for the
 * same reason: vsync-aligned intervals of an on-time frame scatter 16 to 17 ms around
 * the budget, and one that missed its vsync lands at 33.3. See FrameStats.
 */
export const LATE_FACTOR = 1.25;

export class Telemetry {
  constructor({ capacity = 120, budgetMs = FRAME_BUDGET_MS } = {}) {
    this.frame = new FrameStats({ capacity, budgetMs, lateMs: budgetMs * LATE_FACTOR });
    // Physics runs at a fixed 60 Hz inside the frame, so it is measured against
    // the same budget it has to fit within.
    this.physics = new FrameStats({ capacity, budgetMs });
    this._events = [];
    this._latest = null;
    this._samples = 0;
    this.reset();
  }

  reset() {
    this.frame.reset();
    this.physics.reset();
    this._events = [];
    this._samples = 0;
    this._latest = {
      drawCalls: 0, triangles: 0, programs: 0,
      sectorsVisible: 0, sectorsTotal: 0, activeSector: null,
    };
    return this.state;
  }

  /**
   * One frame's measurements. Unknown fields are ignored and missing ones keep
   * their previous value, so a presenter may report only what it has this frame.
   */
  record({
    frameMs, physicsMs, drawCalls, triangles, programs,
    sectorsVisible, sectorsTotal, activeSector,
  } = {}) {
    if (frameMs !== undefined) this.frame.push(frameMs);
    if (physicsMs !== undefined) this.physics.push(physicsMs);
    const l = this._latest;
    if (Number.isFinite(drawCalls)) l.drawCalls = drawCalls;
    if (Number.isFinite(triangles)) l.triangles = triangles;
    if (Number.isFinite(programs)) l.programs = programs;
    if (Number.isFinite(sectorsVisible)) l.sectorsVisible = sectorsVisible;
    if (Number.isFinite(sectorsTotal)) l.sectorsTotal = sectorsTotal;
    if (typeof activeSector === 'string') l.activeSector = activeSector;
    this._samples += 1;
    return this;
  }

  /** Takes a reading: a timestamped-by-sample-count snapshot, kept bounded. */
  step() {
    const reading = { type: 'reading', atSample: this._samples, ...this.snapshot() };
    this._events.push(reading);
    // Bounded on purpose. An exhibit a visitor can leave running for an hour must
    // not accumulate an hour of readings.
    if (this._events.length > MAX_READINGS) this._events.shift();
    return { done: false, events: [reading] };
  }

  /** The numbers, without the event wrapper. */
  snapshot() {
    return {
      frame: this.frame.stats,
      physics: this.physics.stats,
      render: { ...this._latest },
      samples: this._samples,
    };
  }

  get events() { return this._events.map((e) => ({ ...e })); }

  /**
   * Two sorts of the 120-sample windows (frame and physics), once each. `withinBudget`
   * used to read `this.frame.stats` three more times, and every `stats` read copies
   * and sorts the window: five sorts and five objects a read, twice a tick from the
   * presenter, so the panel was measuring its own overhead (audit-7).
   */
  get state() {
    const snap = this.snapshot();
    const f = snap.frame;
    return {
      ...snap,
      readings: this._events.length,
      // The headline a visitor reads first: is the museum inside its budget? Judged at
      // p95 against the late threshold, not the budget itself: frame times arrive as
      // vsync intervals, and an on-time 60 Hz frame measures 16.6 to 16.7 ms, or 17.
      withinBudget: f.count === 0 || f.p95 <= f.lateMs,
    };
  }
}
