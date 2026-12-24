/**
 * Pure movement integration. No three.js, no physics engine, no time source.
 *
 * The caller supplies a world-space direction and whether the character is
 * grounded; this module returns the next velocity, facing, and a normalized
 * speed used to drive animation blending. Keeping it pure is what makes the
 * feel of the controller testable — every tuning value below is asserted
 * against in tests/cores/Locomotion.test.js.
 */

export const LOCOMOTION = {
  /**
   * Walk 1.8 m/s and run 5.0 m/s: a brisk human walk and a jog. The owner
   * chose "realistic and speed-matched", then raised the run from 4.2 to 5.0 so
   * the jog plays nearer its own pace instead of a slowed, loping stride, and both matched to the
   * mannequin's clips so the planted foot does not skate (Gait.js): the walk
   * plays Walk_Loop at 1.87x, 2.8 steps a second, and the run Jog_Fwd_Loop at
   * 0.88x, 1.9 strides a second. They were 2.6 and 6.4 once, at which the
   * toy robot before the mannequin skated at 2.5x and 2.9x its clips' speeds.
   */
  walkSpeed: 1.8,
  runSpeed: 5.0,
  /**
   * 10 m/s^2 to speed up, 14 to slow down: 0.18 s to walk speed, 0.5 s to a
   * sprint, and a stop in 0.12 m from a walk (0.89 m from a sprint). They were
   * 28 and 20, which reached 2.6 m/s in 0.09 s, a snap the walk cycle could
   * not start in, and on a W-to-S reversal carried the body 0.12 m backwards
   * after it had already turned.
   */
  groundAccel: 10,
  groundDecel: 14,
  airAccel: 7,
  /**
   * Apex 0.59 m (v^2 / 2g) and 0.51 s in the air, as simulated too: the
   * take-off step launches at the step's average velocity (see stepLocomotion),
   * and the real Character's centre rises 0.588 m.
   *
   * It was 6.0, apex 1.0 m. Measured against a 0.95 m console with the real
   * Character and Rapier, over twelve approaches (walking and sprinting, taking
   * off 0.4 to 1.5 m short): at 6.0 a jump got over it ten times, at 4.6 twice,
   * both sprinting. Not never: once the apex brings the capsule's
   * rounded bottom within autostep reach of the edge it rides up, so no jump
   * height alone makes a console unclimbable. At 4.6 getting onto an exhibit is
   * a deliberate act rather than what any jump near one does.
   */
  jumpSpeed: 4.6,
  gravity: -18,
  maxFall: -28,
  /**
   * Facing chases the travel direction at `turnRate` (a fraction of the
   * remaining angle per second: 0.2 of it per 60 Hz step) but never faster than
   * `maxTurnRate` rad/s (573 deg/s). The fraction alone turned the first step of
   * a 180 degree reversal 36 degrees, 2160 deg/s, and 67% of the turn happened
   * in five frames while the feet were planted, so the body pivoted on the spot.
   * Capped, a reversal takes about half a second.
   */
  turnRate: 12,
  maxTurnRate: 10,
  /**
   * The push into the ground while grounded, m/s, along the ground's normal,
   * and only when standing still or moving downhill (Character._desiredMovement).
   * All three conditions are measured with real Rapier and the real Character:
   *
   * - **Standing still**, it holds the capsule against the surface without
   *   creeping. Along the normal, because straight down is partly along a
   *   slope: idle on the 19.44 degree ramp the character crept 1.84 cm in 10 s
   *   pushed straight down, 0.02 cm pushed along the normal.
   * - **Moving downhill**, it is what keeps the character on the slope. Rapier's
   *   snap-to-ground only engages when the move has a downward part; with none,
   *   walking down the ramp the capsule left the surface every few steps and
   *   fell back (197 ungrounded steps of 420), and with this, none.
   * - **Moving on the flat or uphill**, it is withheld. There a downward part
   *   only pitches the move into the floor, and the controller then treats a
   *   step as ground to press into instead of an edge to ride up. Against a
   *   0.35 m step, 40 approaches at each speed (start 0.05 to 2 m short, with
   *   and without a pause first): with the push, 9 of 40 climbed at the 1.8 m/s
   *   walk and none at 0.9 m/s; without it, 38 or 39 of 40 at every speed from
   *   0.9 m/s to the sprint. At the old 2.6 m/s walk the same push was a 4.4 degree
   *   pitch rather than 6.3, which is why applying it everywhere used to work
   *   (tests/integration/autostep.test.js).
   *
   * On the flat it was never what kept the character grounded: snap-to-ground
   * and the controller's own contact test do that, and a seam between two floor
   * slabs is crossed grounded on every step with no push at all.
   */
  groundStick: -0.2,
};

export function createLocomotionState() {
  return { vx: 0, vy: 0, vz: 0, yaw: 0, speedNorm: 0, jumping: false };
}

/** Signed shortest angular difference from `from` to `to`, in (-pi, pi]. */
export function shortestAngleTo(from, to) {
  const TAU = Math.PI * 2;
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * Wraps an angle into (-pi, pi].
 *
 * `stepLocomotion` accumulates yaw with `+=` and never used to bound it. Measured in
 * the running museum: `object3D.rotation.y` read -360, -450, -540 and -630 degrees
 * across four consecutive walks, decreasing without limit for as long as the session
 * lasted. Harmless for a minute and a precision problem over an hour.
 */
export function normaliseAngle(angle) {
  const TAU = Math.PI * 2;
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  if (a <= -Math.PI) a += TAU;
  return a;
}

/**
 * The direction the character faces at a given yaw.
 *
 * The character's **group** is -Z forward, so `object3D.rotation.y = yaw` carries
 * its forward to `(-sin yaw, -cos yaw)`. This is the museum's one definition of
 * "which way is the body pointing" and everything else derives from it.
 *
 * The GLB itself is authored facing **+Z** and is turned pi inside the group
 * (`MODEL_YAW_OFFSET` in Character.js). This comment used to say "the model is
 * authored facing -Z", which was never measured and was wrong: with no turn, the
 * figure walked away from the camera showing it its face, at every heading.
 * tests/presenters/CharacterAsset.test.js now checks this function against the
 * asset (the toes lead, the planted foot pushes back), so the convention is
 * a measured fact rather than a comment both the code and the tests agreed with.
 *
 * It exists as a function because the convention used to be implicit, spread across
 * two `atan2` calls and a comment, and the comment agreed with the bug.
 */
export function facingVector(yaw) {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/**
 * The yaw that makes the model face `dir`. The exact inverse of `facingVector`.
 *
 * ## The bug this replaces
 *
 * Both call sites previously used `atan2(dir.x, -dir.z)`, which negates one argument
 * and is therefore a **mirror about the Z axis rather than a rotation**. Measured
 * consequence: the model faced its travel direction correctly at headings 0 and pi,
 * and was reversed by 180 degrees at +/- pi/2.
 *
 * The museum is an east-west enfilade, so the headings where it was right are the ones
 * a visitor uses walking down a corridor, and the headings where it was reversed are
 * the ones they use turning to face an exhibit. That is why it read as intermittent
 * rather than simply inverted, and why "W moves backwards" was the honest description
 * of a facing bug rather than a movement bug — the body went the right way the whole
 * time, playing a walk cycle pointed the other way.
 *
 * It survived four milestones because every test asserted this formula rather than the
 * relationship it is supposed to satisfy, and `yawToward`'s comment said it matched
 * `stepLocomotion` — which was true. They were consistently wrong together.
 */
export function yawForDirection(dir) {
  // Negating the arguments means a due-north direction yields atan2(-0, z) === -0.
  // Harmless as a rotation and confusing everywhere else: it fails Object.is against
  // 0, so a correct value reads as a failure in a test and as "-0" in a log.
  const yaw = Math.atan2(-dir.x, -dir.z);
  return yaw === 0 ? 0 : yaw;
}

/**
 * The yaw that makes a character at `from` face `to`, ignoring height.
 *
 * Delegates to `yawForDirection` rather than repeating the `atan2`, which is the
 * whole point: it previously carried its own copy of the mirrored formula, and its
 * comment noted that it matched `stepLocomotion` — true, and both wrong. One
 * definition now, so they cannot disagree or be wrong separately.
 */
export function yawToward(from, to) {
  return yawForDirection({ x: to.x - from.x, z: to.z - from.z });
}

/**
 * Pure: turn a key-space movement vector into a world direction, given the
 * camera's yaw.
 *
 * The camera sits at `target + (sin yaw, ., cos yaw) * distance`
 * (`CameraRig.orbitOffset`), so it looks along **(-sin yaw, -cos yaw)** — that is
 * the direction `W` has to produce, and `D` has to produce the perpendicular
 * `(cos yaw, -sin yaw)`.
 *
 * This lived inline in `Simulation.js` with the sine terms carrying the wrong
 * sign, which is a mirror rather than a swap: correct at yaw 0 and pi, exactly
 * inverted at +/- pi/2. The museum is a long east-west enfilade, so visitors spend
 * almost all their time at +/- pi/2 and the practical experience was that W walked
 * backwards and D strafed the wrong way.
 *
 * It was not untested — which is the interesting part. The test asserted
 * `(0, +1)` for `D` at yaw pi/2 while its own comment said "local +x becomes world
 * -z", i.e. `(0, -1)`. The comment had it right and the assertion had it wrong, so
 * the suite pinned the defect in place.
 *
 * Exported and tested against `orbitOffset` directly now, so the movement basis
 * and the camera basis cannot drift apart again.
 */
export function cameraRelativeMove(move, yaw) {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return {
    x: move.x * cos + move.z * sin,
    z: -move.x * sin + move.z * cos,
  };
}

const approach = (current, target, rate, dt) => {
  const delta = target - current;
  const step = rate * dt;
  if (Math.abs(delta) <= step) return target;
  return current + Math.sign(delta) * step;
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The fraction of the commanded speed allowed while the body faces `yawErr`
 * radians away from the commanded direction, on the ground: 1 facing it, 0.5
 * side-on, never below 0.25.
 *
 * The body turns to face its travel (there are no strafe or backpedal clips),
 * so a sharp change of direction used to send it off at full speed sideways or
 * backwards relative to the way it faced, and the walk cycle skated. Slowing
 * while turned means the speed arrives as the facing does.
 */
export function alignmentFactor(yawErr) {
  return Math.max(0.25, 0.5 + 0.5 * Math.cos(yawErr));
}

export function stepLocomotion(state, command, dt, params = LOCOMOTION) {
  const { dir, sprint, jumpPressed, grounded } = command;
  const p = params;

  const actualMag = Math.hypot(dir.x, dir.z);
  const dirMag = Math.min(1, actualMag);
  const moving = dirMag > 1e-4;

  // How far the body faces from where it is told to go, before this step turns it.
  const desiredYaw = moving ? yawForDirection(dir) : state.yaw;
  const yawErr = Math.abs(shortestAngleTo(state.yaw, desiredYaw));

  // Horizontal target velocity. Slowed on the ground while turned away from it;
  // in the air the body's facing has no purchase on anything, so it is not.
  const align = grounded ? alignmentFactor(yawErr) : 1;
  const maxSpeed = (sprint ? p.runSpeed : p.walkSpeed) * align;
  const tx = moving ? (dir.x / actualMag) * (maxSpeed * dirMag) : 0;
  const tz = moving ? (dir.z / actualMag) * (maxSpeed * dirMag) : 0;

  let vx = state.vx;
  let vz = state.vz;

  if (grounded) {
    const rate = moving ? p.groundAccel : p.groundDecel;
    vx = approach(vx, tx, rate, dt);
    vz = approach(vz, tz, rate, dt);
  } else if (moving) {
    // Air control accelerates but never brakes, preserving jump momentum.
    vx = approach(vx, tx, p.airAccel, dt);
    vz = approach(vz, tz, p.airAccel, dt);
  }

  // Vertical.
  let vy;
  let jumping = state.jumping;
  if (grounded && jumpPressed) {
    // The velocity this step moves at, not the launch velocity: half a step of
    // gravity in. Every later airborne step applies a full step of gravity
    // before it moves, so each one then moves at the true average velocity over
    // its step, and the flight follows v^2 / 2g exactly. Launched at the full
    // jumpSpeed, the take-off step moved as if gravity had not started, and
    // every step after it carried that lead: the centre rose 0.627 m instead
    // of 0.588 (measured with the real Character).
    vy = p.jumpSpeed + 0.5 * p.gravity * dt;
    jumping = true;
  } else if (grounded) {
    vy = p.groundStick;
    jumping = false;
  } else {
    vy = Math.max(p.maxFall, state.vy + p.gravity * dt);
  }

  // Facing follows the direction of travel; held when idle. The step is a fraction
  // of the remaining angle, capped at maxTurnRate (see LOCOMOTION). Normalised
  // every step, because `+=` alone let yaw run to -630 degrees and keep going.
  let yaw = state.yaw;
  if (moving) {
    const maxStep = (p.maxTurnRate ?? Infinity) * dt;
    const turn = clamp(shortestAngleTo(yaw, desiredYaw) * Math.min(1, p.turnRate * dt), -maxStep, maxStep);
    yaw = normaliseAngle(yaw + turn);
  }

  const speedNorm = Math.min(1, Math.hypot(vx, vz) / p.runSpeed);

  return { vx, vy, vz, yaw, speedNorm, jumping };
}

/**
 * Measured rise, in m/s, above which a grounded step counts as climbing. Rapier's
 * own depenetration nudge is 1e-4 m per step (0.006 m/s); the slowest frame of a
 * real climb measured 0.4 mm (0.024 m/s).
 */
const CLIMBING_VY = 0.01;

/**
 * Pure: brings commanded velocity back in line with what the controller
 * actually allowed this step, so the body cannot keep "walking" into a wall.
 *
 * `measured` is the resolved translation divided by dt. Before this existed the
 * commanded velocity was never corrected: walking into a wall, the walk cycle
 * played at full weight at zero ground speed (moonwalking on the spot), and a
 * jump into an overhang hung against the ceiling for up to 0.33 s while
 * gravity cancelled a vy the ceiling had already stopped.
 *
 * - **Blocked or sliding**, horizontally: the controller delivered less planar
 *   speed than commanded, so the commanded velocity becomes the delivered one.
 *   Against a wall that is the slide along it.
 *
 *   Except while **climbing** (grounded, and the step rose). The controller
 *   delivers less planar speed going up without anything being in the way, and
 *   treating that as a block is self-reinforcing, because acceleration restores
 *   only 10 m/s^2 x dt per step. Measured with real Rapier:
 *   - on the 19.44 degree ramp it slides the move into the walking plane,
 *     1.60 m/s delivered of 1.80; fed back as the next command this compounds
 *     to a fixed point at 1.33 m/s, walking or sprinting alike;
 *   - over a step's edge the capsule's rounded bottom rides up for about 20
 *     steps with the planar part shortened and some steps *reversed* (-27 mm
 *     of a commanded +30); fed back, the character stalls against every step
 *     from 0.15 m to 0.35 m, at walk and at sprint.
 *
 * - **Head bonk**: airborne, rising, and the controller delivered under half the
 *   commanded rise: something stopped the head, so vy drops to what was
 *   delivered (never below 0; gravity takes it from there).
 */
export function reconcileVelocity(s, measured, { grounded } = {}) {
  let { vx, vz, vy } = s;

  const climbing = grounded && measured.y > CLIMBING_VY;
  if (!climbing && Math.hypot(measured.x, measured.z) < Math.hypot(vx, vz) - 1e-3) {
    vx = measured.x;
    vz = measured.z;
  }

  if (!grounded && vy > 0 && measured.y < 0.5 * vy) vy = Math.min(vy, Math.max(0, measured.y));

  return { ...s, vx, vz, vy };
}
