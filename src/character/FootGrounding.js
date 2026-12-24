/**
 * Puts the animated feet on the floor. Pure arithmetic; Character measures the
 * feet and applies the result.
 *
 * The clips animate the hips and the foot bones up and down on their own, so
 * with the model at a fixed height the soles go wherever the clip authored
 * them: measured on the mannequin at its fitted scale, the walk dips a toe
 * 2.5 cm below the sole, the run (Jog_Fwd_Loop) 2 cm, and the run's flight
 * lifts both feet up to 26 cm (the toy robot before it hopped 31 cm, audit 1).
 *
 * Each rendered frame, Character measures how far each foot's lowest sole
 * point is above the ground beneath it, as if the pelvis were at its fitted
 * height (`clearances`), and moves the whole model up or down by the offset
 * computed here. The sole points ride the foot and toe bones (Character's
 * `soleContacts`, 28 a foot), so this costs 56 point transforms a frame; no IK
 * is needed, and a walk/sprint blend is handled for free, because the blended
 * pose is what is measured.
 */

/**
 * - `hopKeep`: the share of the run's flight that survives. Kept whole, the
 *   run's flight (up to 26 cm) reads as cartoon bouncing; removed entirely,
 *   the run is glued to the floor. 0.3 keeps about 6 cm (measured through
 *   Character.render at 144 Hz: the lower foot peaks 6.3 cm up).
 * - `instantBand`: a change of target smaller than this is applied at once.
 *   Every walking pose change is within it (the walk moves the offset over
 *   -0.2 to +2.5 cm), so the walk is pinned exactly, frame by frame: measured,
 *   the lower foot stays within 2 mm of the floor.
 * - `dropLambda`: larger *drops* of the target are eased at this rate, per
 *   second: 65% of the gap in a 144 Hz frame, 92% in a 60 Hz one. Enough to
 *   round off a step, not enough to lag the gait. A *rise* is never eased
 *   (see stepPelvisOffset).
 *
 *   It was 18 (26% a 60 Hz frame), and on the toy robot's sprint that kept
 *   82% of the flight instead of 30%: an offset easing at 18/s was still
 *   catching up when the next foot landed.
 * - `min`, `max`: the furthest the model may be moved, m. The run's flight
 *   needs -0.15 and Jump_Start's tucked legs -0.33; the deepest dip +0.03,
 *   and Jump_Loop's hanging leg +0.13.
 */
export const GROUNDING = Object.freeze({
  hopKeep: 0.3, instantBand: 0.04, dropLambda: 150, min: -0.45, max: 0.15,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The pelvis offset that puts the lower foot on its ground.
 *
 * @param clearances [left, right]: each foot's lowest point above its ground,
 *   measured with the offset at 0.
 * @param airborne in flight; the ground is then the capsule's bottom and
 *   physics owns the height. The lower foot is held exactly at the bottom:
 *   the clip's own lift is stripped (the Jump clip raises the feet 35 cm on
 *   top of the physics arc), and a foot the pose holds below the bottom is
 *   lifted to it too. The second half matters in the first frames of a
 *   flight, while the jump pose fades in over the walk cycle (the toy robot's
 *   blend put a foot 4.1 cm below the capsule's bottom, which is 1 to 3 cm
 *   above the floor just after take-off), and through Jump_Loop, which hangs
 *   one leg 13 cm below the sole.
 * @param runWeight 0..1, how much of the pose is the run; scales the hop kept.
 */
export function targetPelvisOffset({ clearances: [l, r], airborne, runWeight }) {
  const c = Math.min(l, r);
  if (airborne) return -c;
  return -c + GROUNDING.hopKeep * runWeight * Math.max(0, c);
}

/**
 * Moves the offset toward `target`.
 *
 * A rise (the feet would otherwise go into the floor) is applied at once, so a
 * foot never sinks, not even for a frame. So is any change within
 * `instantBand`, so small pose changes never lag. Only a larger drop is eased.
 */
export function stepPelvisOffset(cur, target, dt) {
  const t = clamp(target, GROUNDING.min, GROUNDING.max);
  if (Math.abs(t - cur) <= GROUNDING.instantBand || t > cur) return t;
  return cur + (t - cur) * (1 - Math.exp(-GROUNDING.dropLambda * dt));
}
