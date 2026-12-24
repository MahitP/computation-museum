/**
 * What should be audible, how loud, right now.
 *
 * Pure: no `AudioContext`, no three.js, no DOM, no clock, no storage. Levels and
 * trigger timing in, numbers out. Same rule as every other core in this museum, and it
 * matters more here than usual for one specific reason — **I cannot hear this.** The
 * aesthetic judgement belongs to Mahit, but "footsteps fire once per 0.72 m", "music
 * ducks 12 dB while docked" and "the bed lands at −26 LUFS" are rules, and rules can be
 * asserted without ears. CorePurity walks this directory to keep it that way; the
 * impure half (the context, the media elements, the sliders' storage) lives in
 * `src/audio/`.
 *
 * ## The governing design decision, changed on 2026-10-10
 *
 * The 2026-07-30 plan put music in three places only (the atrium, the Archive and a
 * Closing Room) on the argument that this museum is read, not watched, and that a
 * soundtrack over sixteen lecterns of prose damages comprehension. On 2026-10-10 Mahit
 * decided otherwise: **a quiet bed plays everywhere.** The protection for reading moves
 * from *where* music plays to *how loud* it is and *what it does* while somebody reads:
 *
 * - **Quiet.** The bed targets −26 LUFS at the default slider, 12 LU under the −14 LUFS
 *   that YouTube and Spotify normalise to, so it sits behind a visitor's attention rather
 *   than in it. `LEVEL` says why −26 and not the plan's −28.
 * - **It gives way.** Docked at an exhibit, reading a readout and operating something,
 *   the bed drops 12 dB. In the pause menu it drops only 6, so the Music slider in that
 *   same menu can still be judged by ear.
 * - **One bed, not one per wing.** A visitor crosses a wing in 20 to 40 seconds, so
 *   per-wing music would mean a crossfade every half minute. The main rotation (three
 *   pieces, ordered in `MusicPlan`) runs through every wing without a seam.
 * - **The Archive is the one exception.** The only room about a person rather than an
 *   idea gets its own piece, crossfaded over 4 s on the way in and on the way out.
 *   A Closing Room, if one is ever built, takes the main bed back: an A-B-A reprise.
 *
 * Per-wing *ambience* rather than per-wing music still differentiates the spaces: room
 * tone and a different reverb per wing, never competing with text.
 */

/**
 * Which music channel a sector hears: `'archive'` in the Archive, `'main'` everywhere
 * else, and `null` (nothing to say) before the museum has resolved a sector at all.
 *
 * `'closing'` is not special-cased on purpose. No Closing Room exists yet, and when one
 * does it should return to the main bed rather than introduce a third piece.
 */
export function musicTrackFor(sector) {
  if (sector == null) return null;
  return sector === 'archive' ? 'archive' : 'main';
}

/**
 * Target output loudness for each bus at the default slider, in LUFS.
 *
 * These are loudness targets for what the visitor hears, not gains. A bus gain lands on
 * its target only once the asset's own loudness has been taken out, which is what
 * `assetTrim` is for. Every music file measures −20.0 LUFS (a plain gain in
 * `scripts/compose-music.mjs`, re-measured on the encoded files), so each music channel
 * carries `assetTrim(-20)`, +20 dB, and the music bus's −26 dB then lands the file at
 * −26 LUFS. Read the old way, as a gain applied straight to a mastered file near
 * −16 LUFS, the plan's −28 put the bed near −44 LUFS: 30 LU under ordinary web audio,
 * which on a laptop is indistinguishable from broken.
 *
 * Music is −26, two LU above the −28 the 2026-07-30 plan proposed, because the bed has
 * to stay audible on laptop speakers and the pieces breathe: they measure about an 8 LU
 * loudness range, so their quiet passages sit under the integrated figure. The encoded
 * files peak at −5.4 dBTP at most (measured), so even with Master and Music both at 100%
 * (+7.75 dB over the design) the bed peaks below −3.5 dBFS; a test pins that headroom
 * against the manifest's measured peaks.
 *
 * Ambience, footsteps, effects and exhibit sound have no measured assets yet. Until they
 * do, their levels act as plain bus gains. The one effect that exists, the Music Box's
 * synthesised voice, joins the effects bus at unity, so it plays at −18 dB: 2.1 dB under
 * the 0.16 (−15.9 dB) it was tuned at on a context of its own. If a visitor can identify
 * the room tone as a sound rather than as a room, it is too loud, so ambience stays the
 * quietest bed in the building.
 */
export const LEVEL = Object.freeze({
  music: -26,
  ambience: -32,
  footstep: -22,
  effect: -18,
  exhibit: -30,
});

/** How much music and ambience give way when a visitor is reading or paused, in dB. */
export const DUCK = Object.freeze({
  /** Docked at an exhibit: they are reading a readout and operating something. */
  exhibit: { music: -12, ambience: -12, effects: 0 },
  /**
   * Paused. Effects go (nothing emits them while paused, and an exhibit left mid-note
   * should not ring under a menu). Music gives way by only 6 dB, not the plan's 18:
   * the Music slider lives in this menu, and at −18 it would be adjusting a bed nobody
   * could hear well enough to judge.
   */
  menu: { music: -6, ambience: -12, effects: -60 },
  world: { music: 0, ambience: 0, effects: 0 },
});

/**
 * Where every slider starts, and what "as designed" means: 0.8, not 1.0.
 *
 * Starting below the top leaves room above the design for a visitor on quiet laptop
 * speakers. With the squared taper below, 1.0 is (1 / 0.8)² = +3.9 dB on each slider, so
 * Master and Music together can lift the bed 7.75 dB. A default of 1.0 would make the
 * designed level also the loudest one, and the only correction on offer would be down.
 */
export const DEFAULT_VOLUME = 0.8;

/**
 * Time constants for `AudioParam.setTargetAtTime`, in seconds, one per kind of change.
 *
 * An exponential approach covers 95% of the distance in 3τ and reaches −60 dB in 6.9τ,
 * so each value is chosen by how long its change should take to land:
 *
 * - `duck` 0.17: the bed gives way over about half a second (3τ = 0.51 s) when a
 *   visitor docks, so it reads as the room responding rather than as a cut.
 * - `mute` 0.03: silent in 0.21 s. A press of M has to feel instant without clicking.
 * - `unmute` 0.25: back over about 0.75 s, so returning sound eases in, not ambushes.
 * - `slider` 0.02: follows a dragged slider within a frame or two (3τ = 60 ms) while
 *   smoothing the 5% jumps an arrow key makes, which would otherwise zipper.
 * - `channel` 0.02: smooths the crossfade weights `MusicPlan` writes once per 60 Hz
 *   fixed step (16.7 ms, about 0.8τ), so a 4 s crossfade is a curve, not a staircase.
 * - `suppress` 0.015: a hidden tab is under −60 dB in 0.10 s, before the bus suspends
 *   the context at 120 ms, so suspension never truncates a sounding waveform.
 *
 * Every constant that leads to a paused element is under `PAUSE_AFTER_SILENT_SECONDS`
 * (0.25 s) at 6.9τ, which is what lets `MusicPlan` pause without a click.
 */
export const GAIN_TAU = Object.freeze({
  duck: 0.17, mute: 0.03, unmute: 0.25, slider: 0.02, channel: 0.02, suppress: 0.015,
});

const VOLUME_BUSES = ['master', 'music', 'ambience', 'effects'];

/**
 * The visitor's slider positions, made safe to multiply.
 *
 * Every value here came from a slider or from localStorage, and either can carry
 * nonsense. Unsanitised, `{ music: undefined }` spread over the defaults gave a NaN gain,
 * and a NaN reaching `setTargetAtTime` throws out of the fixed step; a negative value
 * inverted the phase, and anything above 1 drove the bus past its design. So finite
 * numbers are clamped to 0..1 and everything else is the default, bus by bus. Unknown
 * keys are dropped.
 */
export function sanitizeVolumes(v = {}) {
  const out = {};
  for (const k of VOLUME_BUSES) {
    const x = v?.[k];
    out[k] = Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : DEFAULT_VOLUME;
  }
  return out;
}

/**
 * Slider position (0..1) to a linear gain, exactly 1 at the default.
 *
 * Squared, because a linear taper does almost nothing over most of its travel: halving
 * a linear slider is only −6 dB. Squared, 0.4 is −12 dB, 0.2 is −24 dB and 0.1 is
 * −36 dB, which is how a volume control is expected to feel. Zero and anything that is
 * not a number are silence; above 1 is held at 1.
 */
export const sliderGain = (v) => (Number.isFinite(v) && v > 0 ? (Math.min(1, v) / DEFAULT_VOLUME) ** 2 : 0);

/**
 * The gain that takes an asset's own measured loudness out, so a bus level is the
 * output loudness. An asset measured at −20 LUFS gets +20 dB (a gain of 10).
 *
 * A missing or broken measurement gives 0, silence, rather than a guess: a manifest
 * typo should cost one track, not play it 20 dB too loud.
 */
export function assetTrim(measuredLufs) {
  return Number.isFinite(measuredLufs) ? dbToGain(-measuredLufs) : 0;
}

/**
 * One step per this many metres travelled.
 *
 * Distance rather than time, which is the whole trick: it stays locked to the walk
 * cycle at any speed with no second tuning value, and it cannot drift out of sync on a
 * slow frame the way a timer can. The value itself belongs to the character's gait,
 * which sets the real walk and run speeds and the stride they are animated with.
 */
export const STRIDE_METRES = 0.72;

/** Equal-power crossfade duration for an ambience change at a sector boundary. */
export const AMBIENCE_CROSSFADE_SECONDS = 1.5;

/** dBFS to a linear gain. -60 and below is treated as silence rather than a tiny number. */
export function dbToGain(db) {
  if (!Number.isFinite(db) || db <= -60) return 0;
  return 10 ** (db / 20);
}

/**
 * The gain each bus should be heading toward.
 *
 * `volumes` are the visitor's own slider positions, applied on top of the design levels
 * through `sliderGain`, so the default position (0.8) means "as designed" and the top of
 * the slider is +3.9 dB of headroom. A museum whose default position is already correct
 * does not need anyone to touch a slider. Music is allowed wherever `musicTrackFor`
 * names a channel, which since 2026-10-10 is every sector there is.
 */
export function targetGains({ focus = 'world', sector = null, muted = false, volumes = {} } = {}) {
  if (muted) return { music: 0, ambience: 0, effects: 0, footsteps: 0 };
  const v = sanitizeVolumes(volumes);

  // Own keys only: a focus string such as 'toString' must not find a prototype method.
  const duck = Object.hasOwn(DUCK, focus) ? DUCK[focus] : DUCK.world;
  const musicAllowed = musicTrackFor(sector) !== null;

  const bus = (level, ducked, slider) => dbToGain(level + ducked) * sliderGain(slider) * sliderGain(v.master);

  return {
    music: musicAllowed ? bus(LEVEL.music, duck.music, v.music) : 0,
    ambience: bus(LEVEL.ambience, duck.ambience, v.ambience),
    effects: bus(LEVEL.effect, duck.effects, v.effects),
    footsteps: focus === 'world' ? bus(LEVEL.footstep, 0, v.effects) : 0,
  };
}

/**
 * Advances the footstep accumulator and reports how many steps are due.
 *
 * Returns the carry rather than mutating, so the caller owns the state and this stays
 * pure. Reports a count, not a boolean: a single frame at run speed after a long stall
 * can legitimately owe more than one step, and silently dropping the extra is how
 * footsteps fall behind the animation.
 */
export function advanceFootsteps({ carry = 0, distance = 0, grounded = true, moving = true } = {}) {
  if (!grounded || !moving || !Number.isFinite(distance) || distance <= 0) {
    return { carry, steps: 0 };
  }
  const total = carry + distance;
  const steps = Math.floor(total / STRIDE_METRES);
  return { carry: total - steps * STRIDE_METRES, steps };
}

/**
 * Per-step variation, so a corridor does not turn into a metronome.
 *
 * Takes an index rather than reading a random source, which keeps it pure and makes the
 * variation reproducible in a test. The pattern length is deliberately not a power of
 * two and not a multiple of the stride, so it does not lock into a visible cycle.
 */
export function footstepVariation(index) {
  const i = Math.abs(Math.trunc(index));
  const gainDb = [0, -1.1, 0.7, -0.6, 1.2, -1.4, 0.3][i % 7];
  const rate = [1, 0.972, 1.031, 0.988, 1.019, 0.964, 1.041][i % 7];
  return { gainDb, rate };
}

/** Equal-power crossfade weights. Constant perceived loudness through the transition. */
export function crossfade(elapsed, duration = AMBIENCE_CROSSFADE_SECONDS) {
  if (!Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0) {
    return { from: 0, to: 1 };
  }
  const t = Math.min(1, Math.max(0, elapsed / duration));
  return { from: Math.cos(t * Math.PI / 2), to: Math.sin(t * Math.PI / 2) };
}

/**
 * Distance model for an exhibit's own quiet sound.
 *
 * This is the wayfinding layer: each exhibit emits something small and characteristic
 * from its own position, audible only nearby, so a visitor in a corridor hears
 * something off to their left and turns toward it. Navigation by curiosity rather than
 * by signage.
 */
export const EXHIBIT_ROLLOFF = Object.freeze({ refDistance: 1.5, maxDistance: 9, rolloff: 1 });

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Hermite step from 0 at `edge0` to 1 at `edge1`; the edges may run in either direction. */
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Inverse-distance attenuation, the PannerNode 'inverse' model, faded out over its last
 * metre so it actually reaches silence.
 *
 * Distance is clamped to [refDistance, maxDistance] first, exactly as a PannerNode
 * clamps it. Unclamped, the inverse law blew up inside the reference distance (1.5 at
 * 1 m, 150 at 1 cm), and the old hard cut at 9 m stepped from 0.167 to 0, an audible
 * click as a visitor walked across the boundary. The smoothstep over the last metre
 * takes the gain from 0.1875 at 8 m to 0 at 9 m continuously (0.00005 at 8.99 m), so a
 * presenter applying it through its own GainNode gets silence beyond the range, which
 * a bare PannerNode never gives (it holds 0.167 at every distance past 9 m).
 *
 * An infinite distance is out of range like any other far one. A distance that is not
 * a number at all is treated the same way: a sound that cannot be placed should not be
 * heard everywhere.
 */
export function exhibitGainAt(distance, model = EXHIBIT_ROLLOFF) {
  if (typeof distance !== 'number' || Number.isNaN(distance)) return 0;
  const { refDistance: ref, maxDistance: max, rolloff } = model;
  const dd = clamp(distance, ref, max);
  return ref / (ref + rolloff * (dd - ref)) * smoothstep(max, max - 1, dd);
}
