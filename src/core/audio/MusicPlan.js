import { crossfade } from './Soundscape.js';

/**
 * Which piece plays on which channel, at what weight, as a pure reducer.
 *
 * Two channels, each one media element in the impure player: `main`, the rotation that
 * runs through every wing, and `archive`, the one room with a piece of its own (the
 * 2026-10-10 decision, recorded in Soundscape). Once per fixed step the player hands
 * this the elapsed time, the channel the visitor's sector wants, whether anything is
 * audible and which elements reached their end; it gets back the next plan, a weight per
 * channel and a short list of `load` / `play` / `pause` commands to carry out.
 *
 * Why a reducer rather than scheduled automation. A crossfade written as AudioParam
 * ramps cannot be reversed halfway without `cancelAndHoldAtTime`, which Firefox lacks,
 * and a visitor who steps into the Archive doorway and straight back out reverses one
 * every time. Here a fade is just `{ from, to, elapsed, duration }`, the weights come
 * from Soundscape's equal-power `crossfade`, and the player writes them through
 * `setTargetAtTime` with `GAIN_TAU.channel`, so a reversal is a new target and nothing
 * else. It also leaves every rule below assertable in Node, without a browser or ears.
 */

/** The main bed. About five and a half minutes (323 s plus gaps) before it repeats. */
export const MAIN_ROTATION = Object.freeze(['morning-hall', 'long-gallery', 'after-closing']);

/** The Archive's own piece, 94 s long, so it loops on itself rather than rotating. */
export const ARCHIVE_PIECE = 'first-drafts';

export const CHANNELS = Object.freeze(['main', 'archive']);

/**
 * Silence between one piece ending and the next starting, per channel. A breath, so the
 * rotation reads as a sequence of pieces rather than as one endless track; shorter in the
 * Archive, whose single 94 s piece would otherwise spend a larger share of a visit in
 * silence.
 */
export const GAP_SECONDS = Object.freeze({ main: 6, archive: 4 });

/**
 * `unlock`: the first music a visitor hears fades in over 8 s, so the first key press
 * does not set off a soundtrack. `sector`: crossing into or out of the Archive takes 4 s,
 * about 7 m at the 1.8 m/s walk, so the change completes a few steps inside the room.
 */
export const FADE_SECONDS = Object.freeze({ unlock: 8, sector: 4 });

/**
 * How long a channel stays silent before its element is paused.
 *
 * A paused element costs nothing, while a playing one at gain zero still streams and
 * decodes, so silent channels are paused rather than left running. Not at once, though:
 * the gain is still on its way down. Every time constant that ends in silence reaches
 * −60 dB inside this window (mute 0.03 s → 0.21 s at 6.9τ; channel and slider 0.02 s →
 * 0.14 s; suppress 0.015 s → 0.10 s), so the pause lands on silence and never clicks.
 */
export const PAUSE_AFTER_SILENT_SECONDS = 0.25;

/** Float dust allowance, so 480 steps of 1/60 s complete an 8 s fade instead of missing by 1e-15. */
const EPSILON = 1e-9;

/** The piece after `id` in the rotation, wrapping; an unknown id starts it over. */
export const nextInRotation = (id) => MAIN_ROTATION[(MAIN_ROTATION.indexOf(id) + 1) % MAIN_ROTATION.length];

/**
 * A plan before anything has played.
 *
 * - `active`: the channel the mix rests on once no fade is running, or null before the
 *   visitor's first sector.
 * - `fade`: a crossfade in progress between the two channels, or null.
 * - `intro`: the once-per-visit fade in from silence, or null. It is an envelope over
 *   the whole mix rather than a fade from a `null` channel, so a sector change in the
 *   first 8 s starts its crossfade from main's actual weight instead of jumping it to 1.
 * - per channel: `track` (the piece it plays next or now), `loaded` (the piece its
 *   element holds), `playing`, `gap` (seconds of silence still owed) and `silentFor`
 *   (seconds it has been unwanted while still playing).
 */
export function createMusicPlan() {
  return {
    active: null,
    fade: null,
    intro: null,
    channels: {
      main: { track: MAIN_ROTATION[0], loaded: null, playing: false, gap: 0, silentFor: 0 },
      archive: { track: ARCHIVE_PIECE, loaded: null, playing: false, gap: 0, silentFor: 0 },
    },
  };
}

function clonePlan(plan) {
  return plan && typeof plan === 'object' && plan.channels ? structuredClone(plan) : createMusicPlan();
}

function completeFade(p) {
  p.active = p.fade.to;
  p.fade = null;
}

/** Lands any fade, and the intro, where they were going, at once. */
function settle(p) {
  if (p.fade) completeFade(p);
  p.intro = null;
}

/** Moves the fade and the intro on by `dt`, completing either one that has run its course. */
function advance(p, dt) {
  if (p.fade) {
    p.fade.elapsed += dt;
    if (p.fade.elapsed >= p.fade.duration - EPSILON) completeFade(p);
  }
  if (p.intro) {
    p.intro.elapsed += dt;
    if (p.intro.elapsed >= p.intro.duration - EPSILON) p.intro = null;
  }
}

/** Channel weights before the gain trim: equal-power through a fade, times the intro envelope. */
function mixWeights(p) {
  const w = { main: 0, archive: 0 };
  if (p.fade) {
    const { from, to } = crossfade(p.fade.elapsed, p.fade.duration);
    if (Object.hasOwn(w, p.fade.from)) w[p.fade.from] = from;
    w[p.fade.to] = to;
  } else if (Object.hasOwn(w, p.active)) {
    w[p.active] = 1;
  }
  if (p.intro) {
    const k = crossfade(p.intro.elapsed, p.intro.duration).to;
    for (const ch of CHANNELS) w[ch] *= k;
  }
  return w;
}

/** Counts a playing channel's unwanted time and pauses it once the gain has had time to reach silence. */
function silence(c, ch, dt, commands) {
  if (!c.playing) {
    c.silentFor = 0;
    return;
  }
  c.silentFor += dt;
  if (c.silentFor >= PAUSE_AFTER_SILENT_SECONDS - EPSILON) {
    commands.push({ type: 'pause', channel: ch });
    c.playing = false;
    c.silentFor = 0;
  }
}

/**
 * Stops everything at once: no channel playing, any fade landed. For the player's
 * `pauseAll`, when the page is hidden and there is no time to fade. Elements keep what
 * they hold and where they are, so playing again resumes rather than restarts.
 */
export function stopAll(plan) {
  const p = clonePlan(plan);
  settle(p);
  for (const ch of CHANNELS) {
    p.channels[ch].playing = false;
    p.channels[ch].silentFor = 0;
  }
  return p;
}

/**
 * One step of the plan.
 *
 * - `dt`: seconds since the last step; anything not a finite non-negative number is 0.
 * - `want`: the channel the visitor's sector wants (`musicTrackFor`), or null to keep
 *   the current one. Anything that is not a channel is treated as null.
 * - `audible`: whether anything can be heard at all (unlocked, not muted, not hidden,
 *   Master and Music above zero). While it is false, fades land at once and playing
 *   channels are paused once their gain has fallen to silence.
 * - `ended`: `{ [channel]: true }` for each element that reached its end (or failed)
 *   since the last step.
 * - `failed`: `{ [channel]: true }` for each element that failed since the last step,
 *   which also counts as its end. A failed element holds nothing it can play, so the
 *   next play loads the piece again.
 * - `disabled`: `{ [channel]: true }` for a channel the player has given up on.
 *
 * Returns `{ plan, weights: { main, archive }, commands }`. Never mutates `plan`.
 */
export function stepMusicPlan(plan, {
  dt = 0, want = null, audible = false, ended = {}, failed = {}, disabled = {},
} = {}) {
  const p = clonePlan(plan);
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const commands = [];

  // A piece that finished: main moves to the next in the rotation, the Archive repeats
  // its own, and either waits out its gap first.
  for (const ch of CHANNELS) {
    if (!ended?.[ch] && !failed?.[ch]) continue;
    const c = p.channels[ch];
    c.playing = false;
    c.silentFor = 0;
    c.track = ch === 'main' ? nextInRotation(c.track) : ARCHIVE_PIECE;
    c.gap = GAP_SECONDS[ch];
    // An element that failed holds no piece: a play() on one whose fetch failed is
    // refused and fires no new error, so without a load the Archive, whose next piece
    // is its own again, retried a dead element in silence for the rest of the visit,
    // and never reached the player's give-up count. Main moves on to a new src anyway.
    if (failed?.[ch]) c.loaded = null;
  }

  for (const ch of CHANNELS) {
    const c = p.channels[ch];
    c.gap = c.gap - step > EPSILON ? c.gap - step : 0;
  }

  const heading = p.fade?.to ?? p.active;
  if (CHANNELS.includes(want) && want !== heading) {
    if (p.active === null && !p.fade) {
      // The visitor's first music: nothing to cross from, so it fades in from silence.
      p.active = want;
      p.intro = { elapsed: 0, duration: FADE_SECONDS.unlock };
    } else if (p.fade && p.fade.from === want) {
      // Turned back mid-fade. Swapping the ends and mirroring the elapsed time keeps
      // both weights continuous: cos and sin trade places at d - e.
      const { duration, elapsed } = p.fade;
      p.fade = { from: p.fade.to, to: want, elapsed: duration - elapsed, duration };
    } else {
      p.fade = { from: heading, to: want, elapsed: 0, duration: FADE_SECONDS.sector };
    }
  }

  if (!audible) {
    // Nothing to crossfade when nothing is heard: land the fade, so audible-again
    // starts on the right channel at its resting weight, and let the bus's own unmute
    // ramp bring it in.
    settle(p);
    for (const ch of CHANNELS) silence(p.channels[ch], ch, step, commands);
    return { plan: p, weights: mixWeights(p), commands };
  }

  advance(p, step);
  const weights = mixWeights(p);
  const target = p.fade?.to ?? p.active;

  for (const ch of CHANNELS) {
    const c = p.channels[ch];
    // In the mix while it has weight, and always when it is the channel being faded
    // toward: on the step a fade starts its weight is still exactly 0, and that step is
    // the one inside the visitor's gesture, where Safari requires `play()` to happen.
    const heard = (weights[ch] > 0 || ch === target) && !disabled?.[ch];
    if (!heard) {
      silence(c, ch, step, commands);
      continue;
    }
    c.silentFor = 0;
    // Only the channel being faded toward may start. One fading out that comes to the
    // end of its gap stays quiet, rather than starting a new piece only to lose it.
    if (!c.playing && c.gap === 0 && ch === target) {
      if (c.loaded !== c.track) {
        commands.push({ type: 'load', channel: ch, track: c.track });
        c.loaded = c.track;
      }
      commands.push({ type: 'play', channel: ch });
      c.playing = true;
    }
  }

  return { plan: p, weights, commands };
}
