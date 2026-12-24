/**
 * Lookahead scheduling, as a pure function of time.
 *
 * Cores in this museum may not read a clock, and here that constraint is a gift
 * rather than an obstacle: `eventsDue(from, to)` is exactly the query a real
 * audio thread makes. It asks "what falls in this window", not "what time is
 * it" — which is why a dedicated audio thread can stay ahead of the renderer at
 * all. The thread in the source project is not there for speed; it is there so
 * timing does not depend on how long a frame took.
 *
 * The window is half-open, `[from, to)`, so an event sitting exactly on a
 * boundary fires in exactly one window and never twice.
 */

export const DEFAULT_BPM = 96;
export const MIN_BPM = 40;
export const MAX_BPM = 200;
/** Seconds the audio lane stays ahead of the playhead. */
export const LOOKAHEAD = 0.25;

/** Seconds per sixteenth-note step at `bpm`. */
export function stepDuration(bpm) {
  if (!Number.isFinite(bpm) || bpm <= 0) throw new Error('stepDuration: bpm must be positive');
  return 60 / bpm / 4;
}

export function clampBpm(bpm) {
  return Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(bpm)));
}

/**
 * Every grid event whose onset falls in `[from, to)`.
 *
 * `grid` supplies the pattern; the sequence loops every `grid.steps` steps, so a
 * window spanning the loop point yields the wrapped steps too — losing those is
 * the classic seam bug.
 *
 * `origin` is where the current tempo took over: step position `origin.pos` falls at
 * time `origin.time`, and step `i` at `origin.time + (i - origin.pos) * dur`. Left
 * out, it is step 0 at time 0, which is the whole story only while the tempo never
 * changes. Without it a tempo change kept absolute time and re-derived the step from
 * it: at t = 10 s, 120 -> 125 BPM moved the playhead from step 0 to step 3 (80.0 to
 * 83.3 steps) in one key press.
 *
 * The index range is one wider than the window on each side, and the time test alone
 * decides membership. Deciding at the edges with a 1e-9 fudge on the index instead
 * could drop an onset outright: a window ending 1e-16 s past an onset excluded it by
 * index, and the next window, starting at that same end, excluded it by time. Here the
 * same expression computes an onset's time in both windows and the windows share their
 * boundary exactly, so every onset lands in exactly one of them.
 */
export function eventsDue({
  grid, bpm, from, to, origin = null,
}) {
  if (to < from) throw new Error('eventsDue: `to` must be >= `from`');
  const dur = stepDuration(bpm);
  const t0 = origin ? origin.time : 0;
  const p0 = origin ? origin.pos : 0;
  const out = [];

  const firstIndex = Math.ceil(p0 + (from - t0) / dur) - 1;
  const lastIndex = Math.floor(p0 + (to - t0) / dur) + 1;

  for (let i = firstIndex; i <= lastIndex; i += 1) {
    // `(i - 0) * dur + 0` is bit-for-bit `i * dur`, so without an origin the onsets are
    // exactly the ones this function has always produced.
    const time = t0 + (i - p0) * dur;
    if (time < from || time >= to) continue;
    const step = ((i % grid.steps) + grid.steps) % grid.steps;
    for (const track of grid.activeAt(step)) {
      out.push({ time, step, track, index: i });
    }
  }
  return out;
}
