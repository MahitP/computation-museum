/**
 * The gait: how fast the walk and run cycles play, how they stay in step with
 * each other, and which part of the jump clips to show while airborne.
 *
 * Pure. No three.js, no mixer, no time source: AnimationGraph owns the mixer
 * and asks this module for numbers. Every constant below was measured from
 * public/models/visitor.glb with three's GLTFLoader in Node, mounted at the
 * museum's fitted scale (0.9296, a 1.70 m figure), and
 * tests/presenters/CharacterAsset.test.js re-measures them from the asset, so
 * a swapped model cannot silently keep numbers that belonged to the old one.
 *
 * ## Why the cycles are played by phase, not by time
 *
 * Walk_Loop is 1.3333 s long and Jog_Fwd_Loop 0.9167 s. Run as two free
 * clocks, their phases drift apart and any walk/run blend averages a left foot
 * striking in one clip with a right foot swinging in the other. One master
 * phase drives both (`clipPhase`), offset so their left-foot strikes land
 * together, and its rate follows the speed the body actually moves at. Each
 * clip's time is its own cycle length times its phase, so the two lengths
 * need not agree.
 *
 * ## Why the run is Jog_Fwd_Loop and not Sprint_Loop
 *
 * Sprint_Loop's two feet do not sweep at the same speed: at 1x its left
 * stance carries the foot back at 5.9 m/s and its right at 7.4 (measured on
 * the sole within 1 cm of the floor), and the right foot lands skimming the
 * floor almost at rest before it does. Whatever rate it plays at, one foot or
 * the other slides at least 0.47 m/s at the 5.0 m/s run, twelve centimetres a
 * step. Jog_Fwd_Loop's feet agree to 3% (5.78 and 5.59 m/s), so played at
 * 0.88x the planted foot holds. The cost is the jog's long stride: 1.9 steps
 * a second at 5.0 m/s, fewer than the walk's 2.8. Sprint_Loop is
 * left for a speed the museum does not have (about 6.5 m/s).
 */

/**
 * Per gait clip:
 *
 * - `rawGroundSpeed`: how fast a planted foot sweeps backward under the body
 *   when the clip plays at 1x, in the model's own units per second. Multiply
 *   by the fitted scale for m/s (`naturalSpeeds`). This is the speed at which
 *   the clip does not skate.
 *
 *   Measured per foot as the backward sweep of the stance over its duration,
 *   the way Character's `plantedFootSpeed` measures slip: a stance is the
 *   stretch of the cycle where the foot's lowest sole point (`soleContacts`)
 *   is within 2 cm of the fitted sole; the sweep follows that lowest point
 *   frame to frame, so a foot rolling heel to toe is measured where it bears
 *   on the floor; and a frame where the point moves forward (the heel still
 *   swinging in as it touches) is not stance. Averaged over the two feet:
 *   - Walk_Loop: left 1.027, right 1.042 -> 1.035 (0.962 m/s at 0.9296);
 *   - Jog_Fwd_Loop: left 6.22, right 6.02 -> 6.12 (5.69 m/s).
 *
 *   No one rate stops both feet of a slightly asymmetric clip, so the rate is
 *   the one that makes the worse foot's slip as small as possible, the mean.
 *   A cycle also sweeps unevenly *within* a stance; an even cadence reads
 *   better than one that follows it.
 *
 * - `leftStrike`: the cycle phase at which the left foot lands (its lowest
 *   sole point enters the stance band): Walk_Loop 0.956 (-0.044),
 *   Jog_Fwd_Loop 0.012. The clips were authored starting on the left strike,
 *   so the offsets are small, but not zero.
 *
 * - `cycle`: the clip's length, s.
 */
export const GAIT = Object.freeze({
  Walk_Loop: Object.freeze({ rawGroundSpeed: 1.035, leftStrike: -0.044, cycle: 1.3333 }),
  Jog_Fwd_Loop: Object.freeze({ rawGroundSpeed: 6.12, leftStrike: 0.012, cycle: 0.9167 }),
});

/**
 * The jump is three clips: Jump_Start (a crouch, the push, the legs tucking
 * and lowering again), Jump_Loop (hanging in the air, legs reaching down) and
 * Jump_Land (touch-down from straight legs, a crouch and the stand back up).
 *
 * Physics owns the height and the take-off is one fixed step, so Jump_Start's
 * crouch (its first 0.2 s) is never shown: the body is already rising. Its
 * marks, in clip seconds, measured on the lower foot's lowest sole point
 * against the bind-pose sole:
 *
 * - `take` 0.22: the lower foot first lifts 2 cm, the push ending;
 * - `apex` 0.375: the feet at their highest, tucked 33 cm;
 * - `end` 1.3333: the clip's end, legs lowered to Jump_Loop's first pose.
 *
 * Rising sweeps take -> apex, falling apex -> end (`airClipTime`): a jump
 * reads as push, tuck, legs reaching for the floor.
 */
export const AIR_MARKS = Object.freeze({
  Jump_Start: Object.freeze({ take: 0.22, apex: 0.375, end: 1.3333 }),
});

/**
 * - `coyote`, `fallVy`: how long the body must be off the ground, and how fast
 *   it must be falling, before an unplanned fall counts as airborne. A step
 *   down, the edge of a ramp or one frame of the controller losing contact is
 *   none of those, and should not flash the jump pose.
 * - `landSeconds`, `landTimeScale`: a landing from a standing jump plays
 *   Jump_Land's crouch and most of the stand back up (0.42 s at 1.2x reaches
 *   clip 0.5 s, the hips back up to 0.65 of their 0.82 m), then hands the rest
 *   to Idle.
 * - `landMovingSeconds`, `landMovingTimeScale`: landing on the move, the
 *   crouch is a dip: 0.14 s at 0.6x shows the clip's first 0.08 s, the hips
 *   dropping 20 cm of the clip's 46, before the gait takes the pose back. A
 *   full crouch with the feet together while the body carries on at a sprint
 *   would skate a metre. Landing still and then moving cuts the landing short
 *   at this length too (see AnimationGraph.update).
 */
export const AIR = Object.freeze({
  coyote: 0.12,
  fallVy: -1,
  landSeconds: 0.42,
  landTimeScale: 1.2,
  landMovingSeconds: 0.14,
  landMovingTimeScale: 0.6,
});

/** Highest master rate the gait is allowed, cycles per second (4.8 steps a second). */
const MAX_CYCLES = 2.4;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;

/** Natural ground speeds in m/s, for a model fitted at `scale`. */
export function naturalSpeeds(scale) {
  return {
    walk: GAIT.Walk_Loop.rawGroundSpeed * scale,
    run: GAIT.Jog_Fwd_Loop.rawGroundSpeed * scale,
  };
}

/**
 * Master cycles per second for a body moving at `v` m/s with run weight
 * `wRun` (0 all walk, 1 all run).
 *
 * Each clip alone would play at v / its natural speed, which is that many of
 * its own cycles per cycle length; a blend plays the blend of those cycle
 * rates, which keeps both on one phase. Clamped at MAX_CYCLES: past that the
 * clip is a blur whatever the speed says.
 *
 * At the 1.8 m/s walk this is 1.40 cycles a second (2.8 steps, as the toy
 * robot before had); at the 5.0 m/s run 0.96 (1.9 long strides).
 */
export function gaitRate(v, wRun, nat) {
  if (!(v > 0)) return 0;
  const walk = v / nat.walk / GAIT.Walk_Loop.cycle;
  const run = v / nat.run / GAIT.Jog_Fwd_Loop.cycle;
  return clamp(lerp(walk, run, clamp01(wRun)), 0, MAX_CYCLES);
}

/** The clip's own phase, in [0, 1), at master phase `phi`. */
export function clipPhase(phi, name) {
  const p = (phi + GAIT[name].leftStrike) % 1;
  return p < 0 ? p + 1 : p;
}

/**
 * Clip time, in seconds, that shows the airborne pose for vertical speed `vy`.
 *
 * Rising from `jumpSpeed` to 0 sweeps take -> apex; falling from 0 to
 * -`jumpSpeed` sweeps apex -> end, and holds there however long the fall.
 * Gravity only ever lowers vy, so the time only ever increases: the pose
 * cannot rewind mid-flight.
 */
export function airClipTime(marks, { vy, jumpSpeed }) {
  if (vy > 0) return marks.take + (marks.apex - marks.take) * clamp01(1 - vy / jumpSpeed);
  return marks.apex + (marks.end - marks.apex) * clamp01(-vy / jumpSpeed);
}

/** 'ground' | 'air' | 'land', plus the timers that move between them. */
export function createAirState() {
  return { state: 'ground', ungrounded: 0, landing: 0 };
}

/**
 * One fixed step of the airborne state machine.
 *
 * - ground -> air: off the ground, and either jumping or falling for real
 *   (ungrounded at least `coyote` and vy below `fallVy`);
 * - air -> land: grounded again;
 * - land -> ground: after `landSeconds` (the caller picks the still or the
 *   moving length);
 * - land -> air: on the same condition as ground -> air. A landing that loses
 *   contact for a frame (the controller does, settling) stays a landing; a
 *   jump straight out of it, or walking off an edge, is a new flight.
 */
export function stepAirState(s, {
  grounded, jumping, vy, dt, landSeconds = AIR.landSeconds,
}) {
  const ungrounded = grounded ? 0 : s.ungrounded + dt;
  const leaves = !grounded && (jumping || (ungrounded >= AIR.coyote && vy < AIR.fallVy));

  if (s.state === 'ground') {
    return { state: leaves ? 'air' : 'ground', ungrounded, landing: 0 };
  }
  if (s.state === 'air') {
    return { state: grounded ? 'land' : 'air', ungrounded, landing: 0 };
  }
  // land
  if (leaves) return { state: 'air', ungrounded, landing: 0 };
  const landing = s.landing + dt;
  return { state: landing >= landSeconds ? 'ground' : 'land', ungrounded, landing };
}
