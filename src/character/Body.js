/**
 * The visitor's body, as numbers. Pure data: no three.js, no Rapier.
 *
 * These were literals in Character.js (RADIUS 0.32, HALF_HEIGHT 0.46), copied
 * into two integration tests, and then implied a third time by every caller
 * that had to know how high a standing capsule's centre sits. That third copy
 * was missing where it mattered: Interaction handed `teleport` an exhibit's
 * floor point as if it were a capsule centre, and the robot was buried 0.79 m,
 * to the neck, after engaging any of the 16 exhibits. One definition here, so
 * "where is the floor relative to the centre" has exactly one answer.
 *
 * - `radius`, `halfHeight`: the Rapier capsule. Load-bearing for autostep, the
 *   slope limits and groundStick (tests/integration/autostep.test.js); the
 *   model is scaled to fit the capsule, never the other way round.
 * - `contactOffset`: the character controller's skin. The controller keeps the
 *   capsule this far off whatever it rests on (`controller.offset()` reads
 *   0.0099999998), so a standing centre settles at floor + 0.7900, measured
 *   0.7895 to 0.7901 on flat floor.
 * - `height`: the capsule's full extent, 1.56 m, which the model is fitted to.
 * - `standOffset`: centre above the floor at rest, `halfHeight + radius +
 *   contactOffset` = 0.79. Convert a floor point to a capsule centre with this.
 */
const radius = 0.32;
const halfHeight = 0.46;
const contactOffset = 0.01;

export const BODY = Object.freeze({
  radius,
  halfHeight,
  contactOffset,
  height: 2 * halfHeight + 2 * radius,
  standOffset: halfHeight + radius + contactOffset,
});
