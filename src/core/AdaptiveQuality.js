import { FrameStats } from '../exhibits/telemetry/core/FrameStats.js';
import { TIERS } from './Quality.js';

/**
 * Runtime, frame-time-driven quality control.
 *
 * This replaces guessing. `pickTier` used to promote to `high` whenever
 * `maxTextureSize >= 16384 && cores >= 8 && deviceMemory >= 8`, which is true of
 * a laptop with integrated graphics and no dedicated GPU at all — the three
 * signals a browser will report say almost nothing about fill rate. The honest
 * answer is to start conservatively and let the measured frame time decide, which
 * is what this does.
 *
 * ## What it measures, and why not the frame interval alone
 *
 * The first version judged the p95 of rAF-to-rAF intervals against a 16.667 ms
 * budget. On a vsync-locked 60 Hz display an on-time frame *measures* 16.6–16.7
 * ms, so p95 sat on or above the budget every window: it scaled down every
 * second, demoted at 0.6, scaled down again, and ended at LOW @ 0.6 about nine
 * seconds after boot (audit-3, "critical"). Promotion needed p95 < 12.5 ms, which
 * a vsync-quantised interval can never produce, so it never came back. Most
 * visitors saw the worst image the museum can make.
 *
 * Each frame now arrives as two numbers, `record({ intervalMs, workMs })`:
 *
 *  - **intervalMs** is the vsync-aligned rAF timestamp delta. It is quantised to
 *    whole refresh periods, which makes it useless as a cost measure but exact as
 *    a *missed-frame* detector: an interval longer than 1.5 x the 60 Hz target is
 *    a frame the display did not get on time, whatever the cause (GPU stall,
 *    compile, GC). Drops are counted, not averaged.
 *  - **workMs** is the CPU time of the frame callback itself (simulation, scene
 *    traversal, command submission). It is continuous, so it says how close to
 *    the budget the frame is running, which intervals cannot.
 *
 * Demote when more than 5% of a window dropped, or when work p95 passes 92% of
 * the target. Promote only with zero drops and work p95 under 55%. The gap is
 * the hysteresis.
 *
 * GPU timer queries are deliberately not used: availability is spotty, and a GPU
 * that cannot keep up shows itself as dropped vsyncs anyway.
 *
 * ## The 30 Hz cap
 *
 * A browser or OS that throttles rAF to 30 Hz (battery saver, a backgrounded
 * iframe, some Safari low-power states) delivers every frame at 33.3 ms. From
 * intervals alone that is indistinguishable from a GPU that can only manage 30
 * fps. A refresh rate guessed from intervals would get this wrong in one of two
 * ways, so instead: a window with no on-time frame whose p10 sits within 8% of
 * 33.3 ms is judged against a 33.3 ms target and may hold or demote but **never
 * promotes** (`action: 'capped'`). A GPU-bound 30 fps therefore holds rather than
 * demotes; demoting every throttled laptop to LOW is the worse failure.
 *
 * Two kinds of steady 30 are not a cap, and are judged against 60 Hz as any
 * other window is:
 *
 *  - **One the controller made.** Promotion is judged on CPU work and missed
 *    frames, so it cannot see GPU cost, and HIGH is mostly GPU cost (pixel ratio
 *    2 rather than 1.25, GTAO, the 2048 shadow map). On an integrated GPU the
 *    first window after MEDIUM -> HIGH can land every frame at 33.3 ms. Read as
 *    a cap, that held at HIGH and 30 fps for the rest of the visit, though the
 *    window that earned the promotion ran at 60. So the first window after an
 *    upward change is its trial: capped there, the change is reverted (`action:
 *    'revert'`) and the next attempt doubles its wait, as after a demotion. Any
 *    upward change is earned by a window with no frame over 25 ms, so the trial
 *    always compares against a window that was not capped.
 *  - **One the work alone explains.** Work p95 over the 60 Hz demote threshold
 *    (92% of 16.7 ms) could not make 60 under any cap. Judged against 33.3 ms,
 *    work of 17-30 ms a frame never demoted.
 *
 * ## Warm-up and settling
 *
 * The first `warmupMs` (3 s) after boot are ignored: shader compiles, texture
 * uploads and font atlas work all land there and say nothing about steady state.
 * After every change it makes, and whenever the host calls `suppress()` (a
 * resize, a sector crossing, the menu closing, a context restore), it discards
 * `settleMs` (750 ms) of frames and both partial windows, because the frames
 * immediately after a render-target reallocation measure the reallocation. A
 * single interval over 250 ms (a hidden tab, a debugger pause) is discarded and
 * starts a settle of its own.
 *
 * ## Two levers, cheapest and most reversible first
 *
 *  1. **Resolution scale**, continuous between 1.0 and the tier's floor
 *     (`SCALE_FLOORS`). Fill rate is usually what runs out first, and dropping to
 *     0.85 is far less visible than losing shadows. HIGH's floor is 0.75, not
 *     0.6: below that a HIGH frame is softer than MEDIUM at full resolution, so
 *     HIGH gives up its GTAO and 2048 shadow map before it goes blurry.
 *  2. **Tier**, coarse. Only once scaling has bottomed out, because a tier change
 *     removes shadows or antialiasing outright and a visitor sees that.
 *
 * Demoting is fast and promoting is slow, deliberately asymmetric: a visitor
 * notices stutter immediately and notices slightly softer shadows never. One bad
 * window demotes; several consecutive good ones are needed to try going back up.
 *
 * Convergence is guaranteed rather than hoped for. Each time a tier is demoted,
 * the number of good windows required before attempting that promotion again
 * doubles, so a machine that sits exactly on the boundary settles instead of
 * ping-ponging forever. `state.tierChanges` counts them, and a test pins that the
 * count stays bounded under deliberately alternating load.
 *
 * ## Pinning
 *
 * A tier the visitor chose in the pause menu is `pin()`ned: measurement carries
 * on (so `state` still reports drops and work), but no decision changes anything
 * until `unpin()`. Before this the menu called `quality.setTier` directly, and
 * the controller's own index overwrote the choice on its next decision, about a
 * second later on a 60 Hz display.
 *
 * Pure: no clock, no renderer. Frame times arrive through `record()`.
 */
export const WINDOW_FRAMES = 60;
/** The lowest scale on any tier (LOW and MEDIUM). Kept for callers of the old single floor. */
export const SCALE_FLOOR = 0.6;
export const SCALE_STEP = 0.1;
export const BASE_PROMOTE_WINDOWS = 4;
export const MAX_PROMOTE_WINDOWS = 64;
/**
 * Windows to leave alone after an *upward* change.
 *
 * Downward changes take no cooldown at all, and the asymmetry is the point. A
 * cooldown exists to avoid judging a change before it has taken effect — but the
 * renderer applies a new scale on the very next frame, and the settle after every
 * change already discards the reallocation frames, so the following window is
 * measuring the new regime. Waiting after a demotion only prolongs the stutter:
 * with two cooldown windows, descending 1.0 -> 0.6 took twelve windows, about
 * twelve seconds of visible judder on weak hardware. It now takes four. Going
 * back up stays cautious, because being wrong upward is what a visitor sees.
 */
export const COOLDOWN_WINDOWS = 2;

/** The fixed target. 60 Hz, never a refresh rate guessed from intervals. */
export const MIN_TARGET_MS = 1000 / 60;
/** The target a 30 Hz-capped window is judged against instead. */
export const CAP30_MS = 1000 / 30;
/**
 * Per-tier resolution floor. HIGH stops at 0.75 and demotes, dropping GTAO and
 * the 2048 shadow map, rather than rendering a frame softer than MEDIUM's.
 */
export const SCALE_FLOORS = Object.freeze({ low: 0.6, medium: 0.6, high: 0.75 });
/** An interval longer than this multiple of the target is a dropped frame. */
export const DROP_FACTOR = 1.5;
/**
 * An interval at or under this multiple of the 60 Hz target arrived on time.
 * 1.25 x 16.667 = 20.8 ms: wide enough for timestamp jitter (Safari's integer
 * 16/17 ms, a 59.94 Hz panel), narrow enough that 33.3 ms never counts.
 */
export const ON_TIME_FACTOR = 1.25;
/** More than this fraction of a window dropped means too slow: 3 frames in 60. */
export const DEMOTE_DROP_FRACTION = 0.05;
/** Work p95 above this fraction of the target means too slow. */
export const DEMOTE_WORK_RATIO = 0.92;
/** Work p95 below this fraction of the target (with zero drops) means room to spare. */
export const PROMOTE_WORK_RATIO = 0.55;
/** Frames ignored after boot. */
export const WARMUP_MS = 3000;
/** Frames ignored after any change or `suppress()`. */
export const SETTLE_MS = 750;
/** A longer interval is not a frame, it is an absence (hidden tab, debugger). */
export const MAX_INTERVAL_MS = 250;

/** How close p10 must sit to 33.3 ms, as a fraction of it, to call a window capped. */
const CAP_TOLERANCE = 0.08;

const ORDER = [TIERS.LOW, TIERS.MEDIUM, TIERS.HIGH];

export class AdaptiveQuality {
  constructor({
    budgetMs = MIN_TARGET_MS,
    tier = TIERS.MEDIUM,
    ceiling = TIERS.HIGH,
    warmupMs = WARMUP_MS,
    settleMs = SETTLE_MS,
  } = {}) {
    this.budgetMs = budgetMs;
    this._ceilingIndex = Math.max(0, ORDER.indexOf(ceiling));
    this._index = Math.min(this._ceilingIndex, Math.max(0, ORDER.indexOf(tier)));
    this._intervals = new FrameStats({ capacity: WINDOW_FRAMES, budgetMs });
    this._work = new FrameStats({ capacity: WINDOW_FRAMES, budgetMs });
    // Scratch for counting drops: FrameStats hands samples back into it, so a
    // window evaluation allocates nothing per frame.
    this._scratch = new Float64Array(WINDOW_FRAMES);
    this._scale = 1;
    this._goodWindows = 0;
    this._cooldown = 0;
    this._promoteWindowsNeeded = BASE_PROMOTE_WINDOWS;
    this._tierChanges = 0;
    this._windows = 0;
    /**
     * `{ index, scale }` before an upward change its first window has not yet
     * judged, or null (see "The 30 Hz cap").
     */
    this._trial = null;

    this._settleMsDefault = Math.max(0, settleMs);
    this._settleLeft = Math.max(0, warmupMs);
    this._pinned = null;
    this._capped = false;
    this._lastDrops = 0;
    this._lastWorkP95 = 0;
    this._lastTargetMs = budgetMs;

    /**
     * The most recent sample offered to `record()`, for instrumentation (the
     * perf snippet in the spec reads it every frame). One object, mutated in
     * place, so a per-frame read allocates nothing: copy the fields to keep them.
     * Null until the first valid sample.
     */
    this.lastSample = null;
    this._sample = { intervalMs: 0, workMs: 0 };
  }

  get tier() { return ORDER[this._index]; }
  get scale() { return this._scale; }
  /** The pinned tier, or null when the controller is choosing. */
  get pinned() { return this._pinned; }

  /**
   * Adds one frame. Returns true when a full window is ready to evaluate.
   *
   * Takes `{ intervalMs, workMs }`. A bare number is accepted as both, which is
   * what the original single-number API meant and what the older tests feed.
   */
  record(sample) {
    let intervalMs;
    let workMs;
    if (typeof sample === 'number') {
      intervalMs = sample;
      workMs = sample;
    } else {
      intervalMs = sample?.intervalMs;
      workMs = sample?.workMs;
    }
    if (!(intervalMs > 0) || !Number.isFinite(intervalMs)) return false;

    this._sample.intervalMs = intervalMs;
    this._sample.workMs = workMs;
    this.lastSample = this._sample;

    if (intervalMs > MAX_INTERVAL_MS) {
      this.suppress(this._settleMsDefault);
      return false;
    }
    // Boot warm-up and every settle drain the same counter, in elapsed time
    // rather than frames, so a slow machine is not judged on more of its
    // reallocation frames than a fast one.
    if (this._settleLeft > 0) {
      this._settleLeft -= intervalMs;
      return false;
    }

    this._intervals.push(intervalMs);
    this._work.push(Number.isFinite(workMs) ? Math.max(0, workMs) : intervalMs);
    return this._work.count >= WINDOW_FRAMES;
  }

  /**
   * Ignore the next `ms` of frames and drop both partial windows.
   *
   * Never shortens a settle already running, so a sector crossing during the
   * boot warm-up does not cut the warm-up to a second.
   */
  suppress(ms = this._settleMsDefault) {
    const settle = Number.isFinite(ms) ? Math.max(0, ms) : this._settleMsDefault;
    this._settleLeft = Math.max(this._settleLeft, settle);
    this._intervals.reset();
    this._work.reset();
  }

  /**
   * Hold a tier the visitor chose. Ignores the ceiling: an explicit choice beats
   * a guess about thermal headroom, which is all the mobile ceiling is.
   */
  pin(tier) {
    const index = ORDER.indexOf(tier);
    if (index < 0) return false;
    this._pinned = tier;
    this._index = index;
    this._scale = 1;
    this._goodWindows = 0;
    this._cooldown = 0;
    this._trial = null;
    this._intervals.reset();
    this._work.reset();
    return true;
  }

  /**
   * Hand the choice back to measurement.
   *
   * Starts from the pinned tier, clamped to the ceiling: a phone pinned to HIGH
   * and set back to Auto returns to the ceiling it would never have left on its
   * own. Credit and backoff start fresh, and a settle runs first, because the
   * frames right after a menu choice measure the choice being applied.
   */
  unpin() {
    this._pinned = null;
    this._index = Math.min(this._index, this._ceilingIndex);
    this._goodWindows = 0;
    this._promoteWindowsNeeded = BASE_PROMOTE_WINDOWS;
    this._cooldown = 0;
    this._trial = null;
    this.suppress();
    return this.state;
  }

  /**
   * Evaluates the current window if it is full, and returns what changed.
   *
   * A partial window is never judged: acting on twelve frames would let a single
   * garbage-collection pause demote the whole museum.
   */
  step() {
    if (this._work.count < WINDOW_FRAMES) {
      return {
        ready: false, changed: false, action: 'waiting', tier: this.tier, scale: this._scale,
      };
    }

    const n = this._intervals.count;
    const intervals = this._intervals.samples(this._scratch);
    const onTimeLimit = ON_TIME_FACTOR * MIN_TARGET_MS;
    let onTime = 0;
    for (let i = 0; i < n; i += 1) if (intervals[i] <= onTimeLimit) onTime += 1;
    const p10 = this._intervals.percentile(0.1);
    const workP95 = this._work.percentile(0.95);
    const capped = onTime === 0
      && Math.abs(p10 - CAP30_MS) / CAP30_MS < CAP_TOLERANCE
      && workP95 <= DEMOTE_WORK_RATIO * MIN_TARGET_MS
      && this.budgetMs <= MIN_TARGET_MS + 1e-9;
    const target = capped ? CAP30_MS : this.budgetMs;
    const dropLimit = DROP_FACTOR * target;
    let drops = 0;
    for (let i = 0; i < n; i += 1) if (intervals[i] > dropLimit) drops += 1;

    this._capped = capped;
    this._lastDrops = drops;
    this._lastWorkP95 = workP95;
    this._lastTargetMs = target;
    this._intervals.reset();
    this._work.reset();
    this._windows += 1;

    if (this._pinned) return this._decision('pinned', false);

    // An upward change's first window is its trial, cooldown or not: a steady 30
    // straight after a window at 60 is a cap this change made, and every window
    // the cooldown waited out would be two more seconds of it.
    const trial = this._trial;
    this._trial = null;
    if (trial && capped) return this._revert(trial);

    if (this._cooldown > 0) {
      this._cooldown -= 1;
      return this._decision('cooldown', false);
    }

    if (drops > DEMOTE_DROP_FRACTION * WINDOW_FRAMES || workP95 > DEMOTE_WORK_RATIO * target) {
      return this._slower();
    }
    if (capped) {
      // Throttled to 30 Hz: holding is all it can honestly do. Credit is not
      // earned here, so leaving the cap does not cash in a promotion for it.
      this._goodWindows = 0;
      return this._decision('capped', false);
    }
    if (drops === 0 && workP95 < PROMOTE_WORK_RATIO * target) return this._maybeFaster();

    // Between the two thresholds: leave it alone. The gap between the demote and
    // promote ratios is the hysteresis, and a machine landing here is exactly
    // where it should be.
    this._goodWindows = 0;
    return this._decision('hold', false);
  }

  _decision(action, changed) {
    // A change re-sizes render targets or swaps the post chain, and the frames
    // that pay for that must not be the evidence for the next decision.
    if (changed) this.suppress();
    return {
      ready: true,
      changed,
      action,
      tier: this.tier,
      scale: this._scale,
      drops: this._lastDrops,
      workP95: this._lastWorkP95,
      targetMs: this._lastTargetMs,
      capped: this._capped,
    };
  }

  _slower() {
    this._goodWindows = 0;
    const floor = SCALE_FLOORS[this.tier];

    if (this._scale > floor + 1e-9) {
      this._scale = Math.max(floor, Math.round((this._scale - SCALE_STEP) * 100) / 100);
      return this._decision('scaleDown', true);
    }

    if (this._index > 0) {
      this._index -= 1;
      this._tierChanges += 1;
      // Full resolution again: a cheaper tier may well afford it, and staying at
      // the floor would leave the museum soft for no reason.
      this._scale = 1;
      // Each demotion makes the next attempt at this promotion harder, which is
      // what makes the controller settle rather than oscillate.
      this._promoteWindowsNeeded = Math.min(
        MAX_PROMOTE_WINDOWS, this._promoteWindowsNeeded * 2,
      );
      return this._decision('demote', true);
    }

    // Already at the floor of both levers. Reporting it is the honest thing to do
    // — the telemetry panel can say so rather than implying more is available.
    return this._decision('floor', false);
  }

  _maybeFaster() {
    this._goodWindows += 1;
    if (this._goodWindows < this._promoteWindowsNeeded) return this._decision('earning', false);
    this._goodWindows = 0;

    if (this._scale < 1 - 1e-9) {
      this._trial = { index: this._index, scale: this._scale };
      this._scale = Math.min(1, Math.round((this._scale + SCALE_STEP) * 100) / 100);
      this._cooldown = COOLDOWN_WINDOWS;
      return this._decision('scaleUp', true);
    }

    if (this._index < this._ceilingIndex) {
      this._trial = { index: this._index, scale: this._scale };
      this._index += 1;
      this._tierChanges += 1;
      this._cooldown = COOLDOWN_WINDOWS;
      return this._decision('promote', true);
    }

    return this._decision('ceiling', false);
  }

  /**
   * Undo an upward change that capped the display at 30 Hz, and make the next
   * attempt at it wait twice as long, as a demotion does, so a machine whose
   * GPU cannot afford the step settles below it instead of retrying every few
   * seconds.
   */
  _revert({ index, scale }) {
    this._goodWindows = 0;
    this._cooldown = 0;
    if (index !== this._index) this._tierChanges += 1;
    this._index = index;
    this._scale = scale;
    this._promoteWindowsNeeded = Math.min(MAX_PROMOTE_WINDOWS, this._promoteWindowsNeeded * 2);
    return this._decision('revert', true);
  }

  /**
   * Returns every lever to its start. A pin is the visitor's choice, not a lever,
   * so it survives; so does a settle already running.
   */
  reset() {
    this._intervals.reset();
    this._work.reset();
    this._scale = 1;
    this._goodWindows = 0;
    this._cooldown = 0;
    this._trial = null;
    this._promoteWindowsNeeded = BASE_PROMOTE_WINDOWS;
    this._tierChanges = 0;
    this._windows = 0;
    return this.state;
  }

  get state() {
    return {
      tier: this.tier,
      scale: this._scale,
      ceiling: ORDER[this._ceilingIndex],
      budgetMs: this.budgetMs,
      atFloor: this._index === 0 && this._scale <= SCALE_FLOORS[ORDER[0]] + 1e-9,
      atCeiling: this._index === this._ceilingIndex && this._scale >= 1 - 1e-9,
      windows: this._windows,
      goodWindows: this._goodWindows,
      tierChanges: this._tierChanges,
      promoteWindowsNeeded: this._promoteWindowsNeeded,
      framesInWindow: this._work.count,
      pinned: this._pinned,
      capped: this._capped,
      lastDrops: this._lastDrops,
      lastWorkP95: this._lastWorkP95,
      lastTargetMs: this._lastTargetMs,
      /** Settle (or warm-up) still to drain, in ms. */
      settleMs: Math.max(0, this._settleLeft),
    };
  }
}
