import { Grid } from './Grid.js';
import { eventsDue, stepDuration, clampBpm, DEFAULT_BPM, LOOKAHEAD } from './Scheduler.js';

/**
 * The Music Box's stepping core: two lanes advancing over simulated time.
 *
 *   AUDIO lane — schedules ahead, out to `now + LOOKAHEAD`. This is the
 *   "dedicated background thread" the source project describes.
 *   UI lane    — renders at `now`, and is allowed to be late.
 *
 * The gap between them is the lookahead window, and the exhibit exists to make
 * it visible. A visitor can stall the UI lane deliberately (`stallUi`) and watch
 * the audio lane keep its schedule intact — which is the reason the thread is
 * there at all. It is not for speed; it is so timing does not depend on how long
 * a frame took.
 *
 * Time is a parameter, never read from a clock: `step()` advances simulated time
 * by a fixed quantum, so the whole thing is deterministic and testable.
 *
 * ## Position, not seconds
 *
 * Which step is playing is a *position*, counted in steps, and a tempo change keeps
 * the position: each tempo is a segment `{ time, pos, bpm }` that takes over where
 * the one before left off. Deriving the step from absolute time instead,
 * `floor(t / stepDuration)`, made a tempo change move the playhead: at t = 10 s,
 * 120 -> 125 BPM jumped it from step 0 to step 3 (80.0 to 83.3 steps) in one key
 * press, and the drum and the lanes jumped with it (audit-7).
 *
 * A new tempo starts at `scheduledTo`, not at `now`: the notes between them were
 * committed at the old tempo a quarter-second ago and are already in the audio
 * hardware's queue. Starting it at `now` would re-place the uncommitted part of that
 * window at the new tempo, and slowing down would schedule some steps a second time.
 */

/** Simulated seconds per core step. Small enough to land inside a lookahead window. */
export const QUANTUM = 1 / 60;

/**
 * The most undrained events the transport keeps.
 *
 * `events` is the drain-on-read accumulator every core in this museum exposes, but the
 * presenter takes each step's events from `step()`'s return value and never reads the
 * getter, so the accumulator only ever grew: 5.5 events a second at 120 BPM with the
 * seed pattern (11 onsets per 2 s loop), plus one per stalled frame, for as long as the
 * page stayed open. 256 is 4.8 s of the busiest grid there can be (16 steps x 4 tracks at
 * the 200 BPM ceiling is 53.3 onsets a second), far more than any reader that drains it
 * needs, and the oldest entries go first, so what remains is always the most recent.
 */
export const MAX_EVENT_BACKLOG = 256;

/**
 * How many quanta the core should advance so its clock catches the audio clock.
 *
 * Notes go out at `anchor + event.time`, where `anchor` ties simulated time to the
 * AudioContext's clock. Fed by the frame loop alone, the core falls behind that clock on
 * every long frame: the loop clamps a frame to 0.25 s and runs at most 5 fixed steps
 * (83 ms), discarding the rest by design, while `currentTime` keeps running in wall
 * time. Once the gap passes LOOKAHEAD (0.25 s) every note lands in the past and is
 * dropped, so a tab switch, or long frames adding up past a quarter-second, used to
 * silence the exhibit for good while the drum kept striking. Driving the core from the
 * audio clock instead means it advances exactly as far as the audio has, and the notes
 * it commits stay ahead.
 *
 * - `behind` within ±`reanchorAfter`: advance `floor(behind / quantum)` quanta (0 when the
 *   core is ahead), capped at `maxQuanta`. The remainder is not lost; it is still
 *   `behind` on the next call. The 1e-9 keeps an exact multiple from losing a
 *   quantum to float dust: audio at 10.1 s against a core at 600 quanta is 0.1 s behind,
 *   which computes as 5.999999999999979 quanta.
 * - Further out either way: re-anchor instead. Catching up 2 s would commit 2 s of notes
 *   at once, all in the past; and a core well ahead of the clock (a context replaced and
 *   started again at 0, or one left suspended while the core was stepped by hand) has
 *   nothing to wait for that would arrive in time. The defaults agree with each other: 0.5 s is
 *   exactly 30 quanta of 1/60 s, so the cap binds only for a caller that widens
 *   `reanchorAfter`.
 * - Anything not a finite number: do nothing, since there is no clock to follow.
 */
export function audioClockQuanta({
  audioNow, anchor, simNow, quantum = QUANTUM, maxQuanta = 30, reanchorAfter = 0.5,
} = {}) {
  if (![audioNow, anchor, simNow].every(Number.isFinite)) return { quanta: 0, reanchor: false };
  const behind = audioNow - anchor - simNow;
  if (Math.abs(behind) > reanchorAfter) return { quanta: 0, reanchor: true };
  return {
    quanta: behind > 0 ? Math.min(maxQuanta, Math.floor(behind / quantum + 1e-9)) : 0,
    reanchor: false,
  };
}

export class Transport {
  constructor({ steps = 16, tracks = 4, bpm = DEFAULT_BPM } = {}) {
    this.grid = new Grid({ steps, tracks });
    this._bpm = clampBpm(bpm);
    this.reset();
  }

  get bpm() { return this._bpm; }

  setBpm(bpm) {
    // Queued events are not discarded: they are committed, and a real transport plays
    // what it has committed. The new tempo takes over at the commit horizon, at the
    // position the old one reaches there.
    const next = clampBpm(bpm);
    if (next === this._bpm) return this.state;
    const at = this._scheduledTo;
    const last = this._tempo[this._tempo.length - 1];
    if (last.time === at) last.bpm = next; // a second change before anything was committed
    else this._tempo.push({ time: at, pos: this._posAt(at), bpm: next });
    this._bpm = next;
    return this.state;
  }

  toggle(step, track) { return this.grid.toggle(step, track); }

  resize(steps, tracks) { return this.grid.resize(steps, tracks); }

  clear() { this.grid.clear(); }

  /**
   * Makes the next `frames` UI updates late, without touching the audio lane.
   * `stallUi(0)` ends a stall at once and brings the UI lane back to `now`: a stall
   * set while the transport stood still never counted down, because only `step()`
   * counts it, so the panel read 'UI STALLED' indefinitely (audit-7).
   */
  stallUi(frames = 12) {
    this._uiStall = Math.max(0, Math.round(frames));
    if (this._uiStall === 0) this._uiTick = this._tick;
    return this.state;
  }

  /**
   * Ready to play from `now`: the commit horizon comes back to `now`, so the next
   * steps commit the lookahead afresh.
   *
   * A stopped transport keeps the quarter-second it had committed when it stopped, but
   * the presenter cancels those notes on stop, unheard. Restarted without this, the
   * first 0.25 s after [P] was silent and its comb never struck: the onsets were
   * already "committed" and would not be produced again. The cancelled onsets come off
   * `firedCount` here, since they are about to be committed, and counted, again. A
   * tempo change made while stopped, waiting at the old horizon, starts at `now`
   * instead.
   */
  cue() {
    const now = this._now;
    if (this._scheduledTo > now) {
      const steps = this.grid.steps;
      const first = Math.ceil(this._posAt(now) - 1e-9);
      const end = Math.ceil(this._posAt(this._scheduledTo) - 1e-9);
      let cancelled = 0;
      for (let k = first; k < end; k += 1) cancelled += this.grid.activeAt(((k % steps) + steps) % steps).length;
      this._firedCount = Math.max(0, this._firedCount - cancelled);
    }
    const segments = this._tempo;
    while (segments.length > 1 && segments[segments.length - 1].time > now) segments.pop();
    const last = segments[segments.length - 1];
    if (last.bpm !== this._bpm) {
      if (last.time === now) last.bpm = this._bpm;
      else segments.push({ time: now, pos: this._posAt(now), bpm: this._bpm });
    }
    this._scheduledTo = now;
    return this.state;
  }

  /**
   * Quanta from `now` to the first tick at or past the next step boundary: what [,]
   * advances by. It used to advance `round(stepDuration / QUANTUM)`, 8 quanta for a
   * 7.5-quantum step at 120 BPM, so each press went 1.067 steps and the playhead
   * slipped a whole step every 15 presses. Landing on the next boundary each time
   * cannot drift: at 120 BPM the presses alternate 8 and 7 quanta.
   */
  quantaToNextStep() {
    const next = Math.floor(this._posAt(this._now) + 1e-9) + 1;
    const ahead = this._timeAtPos(next) - this._now;
    return Math.max(1, Math.ceil(ahead / QUANTUM - 1e-9));
  }

  reset() {
    // Time is derived from an integer tick count, never accumulated by
    // repeated `+= QUANTUM`. Accumulating drifts: a window could begin at
    // 1.0000000000000002 while the previous ended at 0.9999999999999998,
    // straddling an event onset with float dust and silently dropping a note.
    // Multiplying an integer is exact enough that consecutive windows are
    // genuinely contiguous.
    this._tick = 0;
    this._uiTick = 0;
    this._scheduledTo = 0;
    this._uiStall = 0;
    // A count, not a list. Only its length was ever read (the readout's "N NOTES
    // FIRED"), and the list kept every onset since the last reset: 19,800 entries an
    // hour at 120 BPM with the seed pattern.
    this._firedCount = 0;
    this._events = [];
    this._tempo = [{ time: 0, pos: 0, bpm: this._bpm }];
    return this.state;
  }

  get _now() { return this._tick * QUANTUM; }

  get _uiTime() { return this._uiTick * QUANTUM; }

  /** The tempo segment in force at `time`. */
  _segmentAt(time) {
    const segments = this._tempo;
    for (let i = segments.length - 1; i > 0; i -= 1) if (time >= segments[i].time) return segments[i];
    return segments[0];
  }

  /**
   * Step position at `time`, in steps since the start. With one tempo since reset it is
   * `(t - 0) / dur + 0`, bit-for-bit the `t / dur` the step index always came from.
   */
  _posAt(time) {
    const g = this._segmentAt(time);
    return g.pos + (time - g.time) / stepDuration(g.bpm);
  }

  /** The inverse: when position `pos` is reached. */
  _timeAtPos(pos) {
    const segments = this._tempo;
    let g = segments[0];
    for (let i = segments.length - 1; i > 0; i -= 1) if (pos >= segments[i].pos) { g = segments[i]; break; }
    return g.time + (pos - g.pos) * stepDuration(g.bpm);
  }

  /** Drops segments nothing can ask about any more: both lanes are past their end. */
  _pruneTempo() {
    const segments = this._tempo;
    const oldest = Math.min(this._uiTime, this._now);
    while (segments.length > 1 && segments[1].time <= oldest) segments.shift();
  }

  // --- Scalar reads -----------------------------------------------------------
  // The presenter's per-tick reads. `state` builds an object and copies the 4 x 16 grid
  // (five arrays), and the Music Box read it twice a docked step for a few numbers.

  get now() { return this._now; }

  get uiTime() { return this._uiTime; }

  get scheduledTo() { return this._scheduledTo; }

  get stepDuration() { return stepDuration(this._bpm); }

  get steps() { return this.grid.steps; }

  get uiStep() { return this._stepAt(this._uiTime); }

  get audioStep() { return this._stepAt(this._now); }

  get uiStalled() { return this._uiStall > 0; }

  get firedCount() { return this._firedCount; }

  get lookaheadLead() { return this._scheduledTo - this._now; }

  get uiLag() { return this._now - this._uiTime; }

  /** Changes whenever the pattern does (Grid.version). */
  get version() { return this.grid.version; }

  /** Fraction of the loop the UI lane has reached, in [0, 1): the drum's turn. */
  get uiPhase() { return this._phaseAt(this._uiTime); }

  /** Fraction of the loop the audio lane has reached, in [0, 1). */
  get audioPhase() { return this._phaseAt(this._now); }

  /** The committed window, `now` to `scheduledTo`, as a fraction of the loop. */
  get committedSpan() {
    return (this._posAt(this._scheduledTo) - this._posAt(this._now)) / this.grid.steps;
  }

  _phaseAt(time) {
    const loops = this._posAt(time) / this.grid.steps;
    return loops - Math.floor(loops);
  }

  get state() {
    return {
      now: this._now,
      uiTime: this._uiTime,
      scheduledTo: this._scheduledTo,
      lookahead: LOOKAHEAD,
      bpm: this._bpm,
      stepDuration: stepDuration(this._bpm),
      steps: this.grid.steps,
      tracks: this.grid.tracks,
      cells: this.grid.cells,
      // Which step the drum is showing, from the UI lane — deliberately the
      // late lane, so a stalled frame visibly holds the drum while audio runs on.
      uiStep: this._stepAt(this._uiTime),
      audioStep: this._stepAt(this._now),
      uiStalled: this._uiStall > 0,
      firedCount: this._firedCount,
      // Two separate measurements, deliberately not one. `lookaheadLead` is how
      // far past *now* the audio lane has committed — it should hold steady at
      // LOOKAHEAD whatever the renderer does, and that steadiness is the
      // exhibit's claim. `uiLag` is how far the UI lane has fallen behind. An
      // earlier version reported only their sum, which made a healthy lookahead
      // and a stalled renderer indistinguishable.
      lookaheadLead: this._scheduledTo - this._now,
      uiLag: this._now - this._uiTime,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  _stepAt(time) {
    // The 1e-9 keeps a boundary reached exactly from reading as the step before it:
    // 18 quanta are 0.3 s, which at 150 BPM computes as 2.9999999999999996 steps.
    const i = Math.floor(this._posAt(time) + 1e-9);
    return ((i % this.grid.steps) + this.grid.steps) % this.grid.steps;
  }

  /**
   * One quantum of simulated time. The audio lane always schedules out to
   * `now + LOOKAHEAD`; the UI lane advances only when it is not stalled.
   */
  step() {
    this._tick += 1;

    const horizon = this._now + LOOKAHEAD;
    // The window lies wholly inside the newest segment: segments only ever start at
    // the commit horizon, and the window starts there.
    const origin = this._tempo[this._tempo.length - 1];
    const due = eventsDue({
      grid: this.grid, bpm: this._bpm, from: this._scheduledTo, to: horizon, origin,
    });
    // Only this step's events, built here and returned directly. Slicing the
    // undrained accumulator re-reported stale entries on every call.
    const produced = due.map((e) => ({ type: 'scheduled', ...e }));
    this._firedCount += due.length;
    this._scheduledTo = horizon;

    if (this._uiStall > 0) {
      this._uiStall -= 1;
      produced.push({ type: 'uiLate', at: this._now });
    } else {
      this._uiTick = this._tick;
    }
    this._pruneTempo();

    this._events.push(...produced);
    if (this._events.length > MAX_EVENT_BACKLOG) {
      this._events.splice(0, this._events.length - MAX_EVENT_BACKLOG);
    }
    // Never "done": a transport loops. The presenter stops it, not the core.
    return { done: false, events: produced };
  }

  /** Advances `n` quanta. Capped by the caller, since a transport has no end. */
  run(n = 60) {
    for (let i = 0; i < n; i += 1) this.step();
    return this.state;
  }
}
