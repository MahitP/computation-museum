/**
 * Keeping the visitor inside the building, and getting them back when they are not.
 *
 * Written after an audit found a 1.5 m hole in the floor between the Graphics and
 * Artificial Intelligence wings — on the route between them, since Graphics has a
 * doorway cut in that wall. Entering it with any downward speed fell past y = -60
 * and never stopped, because nothing in the museum watched for that and nothing
 * could recover from it. The hole is closed separately; this exists so that the
 * *class* of failure cannot strand anyone again, including from a gap introduced
 * years from now by someone moving a wing.
 *
 * Two independent guards, deliberately:
 *
 *  1. A **safety floor** far below the building, so no fall is ever unbounded even
 *     if this logic has a bug. Physical, not conditional.
 *  2. This core, which notices a visitor who has left the building and hands back
 *     the last place they were genuinely standing.
 *
 * ## What counts as "genuinely standing"
 *
 * A frame is only a candidate checkpoint when it is grounded, supported, inside
 * bounds and not moving vertically, and it only *becomes* a checkpoint once that
 * has held for `STABLE_STEPS` consecutive fixed steps. Each condition is there
 * because the previous rule (grounded, in bounds, falling slower than 1 m/s, on a
 * single frame) recorded a place a visitor could not stand:
 *
 *  - **Buried.** Engaging an exhibit used to teleport the capsule's centre to a
 *    floor point, 0.79 m into the slab. Rapier's controller does not depenetrate,
 *    reports grounded while embedded, and the commanded speed was the constant
 *    groundStick (-0.2 m/s), so the buried pose was accepted: checkpoint y 0.030,
 *    and "Stuck?" recovered to 0.38 and settled at 0.409, still 38 cm in the floor
 *    (audit-1). The speed is now *measured* (the change in the capsule's height
 *    per step), not commanded, and must stay inside `MAX_STABLE_VY` both ways.
 *  - **On a lip.** A capsule whose rounded bottom rests on a ledge's edge is
 *    grounded with its centre over the drop. `supported` is the caller's
 *    down-ray from the capsule centre (Character's ground probe), and is false
 *    there, so the overhang is never recorded.
 *  - **On one lucky frame.** The controller can report grounded on the frame it
 *    catches a wall inside a hole. Ten steps (1/6 s) of the same answer cannot be
 *    a glancing contact.
 *
 * ## A ring, not a single point
 *
 * The last `RING_SIZE` checkpoints are kept, at least `CHECKPOINT_SPACING` apart
 * (a newer one inside that distance replaces the newest rather than appending, so
 * standing still for a minute does not flush the ring). If a visitor is recovered
 * and falls out again before anything new has been accepted, the newest entry is
 * the place that just failed, so the next recovery drops it and goes one further
 * back. That is what makes a bad checkpoint survivable rather than a loop.
 *
 * Pure: no physics, no three.js, no clock. Positions and measurements come in,
 * decisions come out.
 */

/**
 * The museum's walkable envelope, generously padded.
 *
 * From the room extents: the atrium spans x -12..12 / z -9..9, the wings run east to
 * x 129.5 with z -24..-8, and the tallest room is 9 m. Anything outside this is not
 * somewhere a visitor can legitimately be.
 *
 * The west edge was -15 until the Archive was added as a branch off the atrium's
 * west wall, reaching x -28. Extending this is not cosmetic: a room outside the
 * envelope is a room the recovery system considers the void, so it would have
 * teleported a visitor back to the atrium the moment they walked in.
 */
export const MUSEUM_BOUNDS = Object.freeze({
  min: Object.freeze({ x: -30, y: -1.5, z: -27 }),
  max: Object.freeze({ x: 132, y: 13, z: 12 }),
});

/**
 * Where a visitor arrives, and the fallback when no checkpoint has been taken.
 *
 * A capsule *centre*, standing: y is the atrium floor (0) plus
 * `BODY.standOffset` (0.79, character/Body.js). It was 1.4, which dropped every
 * visitor 0.61 m onto the floor on the first frame and made the spawn itself a
 * point nobody could be standing at.
 */
export const SPAWN = Object.freeze({ x: 0, y: 0.79, z: 3.0 });

/**
 * How far above a checkpoint a recovery puts the capsule, so it settles onto the
 * floor rather than starting in contact with it.
 *
 * 5 cm, down from 0.35 m. The large lift existed to climb out of checkpoints that
 * were recorded part-way into the floor; checkpoints are now proven standing
 * positions, so the lift only has to clear the controller's 1 cm skin.
 */
export const RECOVERY_LIFT = 0.05;

/** Consecutive qualifying fixed steps before a position is recorded (1/6 s at 60 Hz). */
export const STABLE_STEPS = 10;

/**
 * The largest measured vertical speed, either way, at which a position still
 * counts as standing, in m/s.
 *
 * Measured rather than commanded: a character standing on a floor or a ramp
 * measures 0 (the floor stops groundStick's push), walking up the 19.4 degree
 * mezzanine ramp measures about 0.55, and a fall or an autostep is far above
 * this. So level ground passes and slopes in motion, landings and steps do not.
 */
export const MAX_STABLE_VY = 0.3;

/** Checkpoints closer together than this replace the newest one instead of appending. */
export const CHECKPOINT_SPACING = 1.0;

/** How many checkpoints are kept, newest last. */
export const RING_SIZE = 6;

const copy = (p) => ({ x: p.x, y: p.y, z: p.z });

export class Safety {
  constructor({ bounds = MUSEUM_BOUNDS, spawn = SPAWN } = {}) {
    this.bounds = bounds;
    this.spawn = { ...spawn };
    this.reset();
  }

  reset() {
    /** Proven standing positions, oldest first. Empty means "use the spawn". */
    this._ring = [];
    /** Consecutive qualifying steps so far. */
    this._stable = 0;
    /** Checkpoints accepted since the last recovery; 0 means the newest just failed. */
    this._acceptedSinceRecovery = 0;
    this._recoveries = 0;
    this._checkpoints = 0;
    return this.state;
  }

  /** True when `position` is inside the museum's envelope. */
  inBounds(position) {
    if (!position || !Number.isFinite(position.x)
      || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return false;
    const { min, max } = this.bounds;
    return position.x >= min.x && position.x <= max.x
      && position.y >= min.y && position.y <= max.y
      && position.z >= min.z && position.z <= max.z;
  }

  /**
   * Offer one fixed step as a checkpoint. See the class comment for why every
   * condition is required, and for how long.
   *
   * @param position the capsule centre this step resolved to
   * @param grounded the controller's own grounded flag
   * @param verticalSpeed the *measured* vertical speed, m/s (change in height / dt)
   * @param supported whether the ground probe found a floor directly under the
   *   centre, at standing distance
   * @returns true when this step was recorded
   */
  observe(position, { grounded = false, verticalSpeed = 0, supported = true } = {}) {
    if (!grounded || !supported || !this.inBounds(position)
      || !(Math.abs(verticalSpeed) <= MAX_STABLE_VY)) {
      this._stable = 0;
      return false;
    }

    this._stable += 1;
    if (this._stable < STABLE_STEPS) return false;

    const newest = this._ring[this._ring.length - 1];
    if (newest && Math.hypot(
      position.x - newest.x, position.y - newest.y, position.z - newest.z,
    ) <= CHECKPOINT_SPACING) {
      this._ring[this._ring.length - 1] = copy(position);
    } else {
      this._ring.push(copy(position));
      if (this._ring.length > RING_SIZE) this._ring.shift();
    }
    this._checkpoints += 1;
    this._acceptedSinceRecovery += 1;
    return true;
  }

  /** True when the visitor has left the building and needs putting back. */
  needsRecovery(position) { return !this.inBounds(position); }

  /**
   * Where to put them back: the newest proven standing position, lifted by
   * `RECOVERY_LIFT`.
   *
   * A second recovery with nothing accepted in between means the newest entry
   * is the place the visitor was just returned to and fell from again, so it is
   * dropped first (while an older one remains to fall back on).
   */
  recoveryPoint() {
    if (this._recoveries > 0 && this._acceptedSinceRecovery === 0 && this._ring.length > 1) {
      this._ring.pop();
    }
    this._recoveries += 1;
    this._acceptedSinceRecovery = 0;
    this._stable = 0;

    const at = this.checkpoint;
    return { x: at.x, y: at.y + RECOVERY_LIFT, z: at.z };
  }

  /** The newest recorded standing position (or the spawn), without counting a recovery. */
  get checkpoint() {
    const newest = this._ring[this._ring.length - 1];
    return copy(newest ?? this.spawn);
  }

  get state() {
    return {
      checkpoint: this.checkpoint,
      checkpoints: this._checkpoints,
      recoveries: this._recoveries,
      ring: this._ring.map(copy),
      bounds: this.bounds,
    };
  }
}
