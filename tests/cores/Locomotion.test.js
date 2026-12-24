import { orbitOffset } from '../../src/character/CameraRig.js';
import { describe, it, expect } from 'vitest';
import {
  LOCOMOTION, createLocomotionState, stepLocomotion, shortestAngleTo, yawToward, cameraRelativeMove,
  facingVector, yawForDirection, normaliseAngle, reconcileVelocity, alignmentFactor,
} from '../../src/character/Locomotion.js';

const DT = 1 / 60;
const cmd = (over = {}) => ({
  dir: { x: 0, z: 0 }, sprint: false, jumpPressed: false, grounded: true, ...over,
});
const planar = (s) => Math.hypot(s.vx, s.vz);

/** Run n fixed steps with a constant command. */
function run(state, command, n) {
  let s = state;
  for (let i = 0; i < n; i += 1) s = stepLocomotion(s, command, DT);
  return s;
}

describe('shortestAngleTo', () => {
  it('returns zero for identical angles', () => {
    expect(shortestAngleTo(1, 1)).toBeCloseTo(0, 10);
  });

  it('takes the short way across the wrap boundary', () => {
    expect(shortestAngleTo(0.1, -0.1)).toBeCloseTo(-0.2, 10);
    expect(shortestAngleTo(3.0, -3.0)).toBeCloseTo(0.2831853, 5);
  });

  it('never returns a magnitude greater than pi', () => {
    for (const [a, b] of [[0, 3.2], [-3.1, 3.1], [5, -5]]) {
      expect(Math.abs(shortestAngleTo(a, b))).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});

describe('yawToward', () => {
  it('faces -z (yaw 0) when the target is straight ahead in -z', () => {
    expect(yawToward({ x: 0, z: 1.2 }, { x: 0, z: 0 })).toBeCloseTo(0, 10);
  });

  /**
   * These two expected +pi/2 for +x and -pi/2 for -x, which is the mirror. The
   * character's group faces -Z (the +Z-authored GLB is turned pi inside it, see
   * MODEL_YAW_OFFSET), so `facingVector(-pi/2)` is `(+1, 0)`: facing +x is
   * yaw -pi/2, not +pi/2. The old expectations were derived from the implementation
   * rather than from where the body actually pointed, which is how the bug survived.
   * `facingVector` is now the single definition and these follow it.
   */
  it('turns a quarter turn to face a target directly to +x', () => {
    expect(yawToward({ x: 0, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(-Math.PI / 2, 10);
    expect(facingVector(-Math.PI / 2).x).toBeCloseTo(1, 10);
  });

  it('turns a quarter turn the other way to face a target directly to -x', () => {
    expect(yawToward({ x: 2, z: 0 }, { x: 0, z: 0 })).toBeCloseTo(Math.PI / 2, 10);
    expect(facingVector(Math.PI / 2).x).toBeCloseTo(-1, 10);
  });

  it('ignores height difference between the two points', () => {
    const a = yawToward({ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 });
    const b = yawToward({ x: 0, y: 5, z: 1 }, { x: 1, y: -3, z: 0 });
    expect(a).toBeCloseTo(b, 10);
  });
});

describe('createLocomotionState', () => {
  it('starts at rest', () => {
    const s = createLocomotionState();
    expect(s).toEqual({ vx: 0, vy: 0, vz: 0, yaw: 0, speedNorm: 0, jumping: false });
  });
});

describe('stepLocomotion', () => {
  it('does not mutate the input state', () => {
    const s = createLocomotionState();
    const frozen = { ...s };
    stepLocomotion(s, cmd({ dir: { x: 0, z: -1 } }), DT);
    expect(s).toEqual(frozen);
  });

  it('accelerates from rest toward the commanded direction', () => {
    const s = stepLocomotion(createLocomotionState(), cmd({ dir: { x: 0, z: -1 } }), DT);
    expect(s.vz).toBeLessThan(0);
    expect(s.vx).toBe(0);
  });

  it('converges on walk speed when not sprinting', () => {
    const s = run(createLocomotionState(), cmd({ dir: { x: 0, z: -1 } }), 240);
    expect(planar(s)).toBeCloseTo(LOCOMOTION.walkSpeed, 2);
  });

  it('converges on run speed when sprinting', () => {
    const s = run(createLocomotionState(), cmd({ dir: { x: 0, z: -1 }, sprint: true }), 240);
    expect(planar(s)).toBeCloseTo(LOCOMOTION.runSpeed, 2);
  });

  it('never exceeds run speed', () => {
    const s = run(createLocomotionState(), cmd({ dir: { x: 1, z: -1 }, sprint: true }), 600);
    expect(planar(s)).toBeLessThanOrEqual(LOCOMOTION.runSpeed + 1e-6);
  });

  it('scales target speed by a partial-magnitude direction from an analogue stick', () => {
    const s = run(createLocomotionState(), cmd({ dir: { x: 0, z: -0.5 } }), 240);
    expect(planar(s)).toBeCloseTo(LOCOMOTION.walkSpeed * 0.5, 2);
  });

  it('decelerates to a full stop when input ceases', () => {
    let s = run(createLocomotionState(), cmd({ dir: { x: 0, z: -1 } }), 240);
    s = run(s, cmd(), 240);
    expect(planar(s)).toBeCloseTo(0, 6);
  });

  it('reports speedNorm as zero at rest and one at run speed', () => {
    expect(createLocomotionState().speedNorm).toBe(0);
    const s = run(createLocomotionState(), cmd({ dir: { x: 0, z: -1 }, sprint: true }), 240);
    expect(s.speedNorm).toBeCloseTo(1, 2);
  });

  it('keeps speedNorm within [0,1]', () => {
    const s = run(createLocomotionState(), cmd({ dir: { x: 1, z: -1 }, sprint: true }), 600);
    expect(s.speedNorm).toBeGreaterThanOrEqual(0);
    expect(s.speedNorm).toBeLessThanOrEqual(1);
  });

  it('holds vy at the small grounding bias while grounded', () => {
    const s = run(createLocomotionState(), cmd(), 120);
    expect(s.vy).toBeLessThan(0);
    expect(s.vy).toBeGreaterThan(-2);
  });

  it('accumulates gravity while airborne', () => {
    const a = stepLocomotion(createLocomotionState(), cmd({ grounded: false }), DT);
    const b = stepLocomotion(a, cmd({ grounded: false }), DT);
    expect(b.vy).toBeLessThan(a.vy);
  });

  it('clamps fall speed at the terminal limit', () => {
    const s = run(createLocomotionState(), cmd({ grounded: false }), 600);
    expect(s.vy).toBeCloseTo(LOCOMOTION.maxFall, 6);
  });

  it('jumps only when grounded', () => {
    // At the take-off step's average velocity, half a step of gravity in (see
    // the next test for why), not the bare launch speed.
    const s = stepLocomotion(createLocomotionState(), cmd({ jumpPressed: true }), DT);
    expect(s.vy).toBeCloseTo(LOCOMOTION.jumpSpeed + 0.5 * LOCOMOTION.gravity * DT, 6);
    expect(s.jumping).toBe(true);
  });

  it('flies the parabola its jump speed implies: apex v^2 / 2g, as integrated', () => {
    // Each step moves vy x dt. Launched at the bare jumpSpeed the take-off step
    // moved as if gravity had not started, and the apex came out 0.627 m, not
    // 0.588: 3.9 cm of jump that no formula in the code accounted for.
    let s = stepLocomotion(createLocomotionState(), cmd({ jumpPressed: true }), DT);
    let height = s.vy * DT;
    let apex = height;
    for (let i = 0; i < 120 && height >= 0; i += 1) {
      s = stepLocomotion(s, cmd({ grounded: false }), DT);
      height += s.vy * DT;
      apex = Math.max(apex, height);
    }
    expect(apex).toBeCloseTo(LOCOMOTION.jumpSpeed ** 2 / (2 * -LOCOMOTION.gravity), 2);
    expect(Math.abs(apex - LOCOMOTION.jumpSpeed ** 2 / (2 * -LOCOMOTION.gravity))).toBeLessThan(0.002);
  });

  it('ignores a jump while airborne, so there is no double jump', () => {
    const airborne = { ...createLocomotionState(), vy: -3 };
    const s = stepLocomotion(airborne, cmd({ jumpPressed: true, grounded: false }), DT);
    expect(s.vy).toBeLessThan(0);
  });

  it('clears the jumping flag once grounded again', () => {
    let s = stepLocomotion(createLocomotionState(), cmd({ jumpPressed: true }), DT);
    expect(s.jumping).toBe(true);
    s = stepLocomotion(s, cmd({ grounded: true }), DT);
    expect(s.jumping).toBe(false);
  });

  it('accelerates more slowly in the air than on the ground', () => {
    const ground = stepLocomotion(createLocomotionState(), cmd({ dir: { x: 1, z: 0 } }), DT);
    const air = stepLocomotion(
      createLocomotionState(), cmd({ dir: { x: 1, z: 0 }, grounded: false }), DT,
    );
    expect(air.vx).toBeGreaterThan(0);
    expect(air.vx).toBeLessThan(ground.vx);
  });

  it('does not decelerate horizontal velocity in the air when input ceases', () => {
    const moving = { ...createLocomotionState(), vx: 3 };
    const s = stepLocomotion(moving, cmd({ grounded: false }), DT);
    expect(s.vx).toBeCloseTo(3, 6);
  });

  it('turns yaw toward the direction of travel', () => {
    // Toward -pi/2 for +x travel, so the first step goes negative.
    const s = stepLocomotion(createLocomotionState(), cmd({ dir: { x: 1, z: 0 } }), DT);
    expect(s.yaw).toBeLessThan(0);
  });

  it('settles yaw on the commanded heading', () => {
    // -pi/2, not +pi/2: travelling +x means facing +x, and facingVector(-pi/2) is
    // (+1, 0). The previous expectation was the mirror.
    const s = run(createLocomotionState(), cmd({ dir: { x: 1, z: 0 } }), 240);
    expect(Math.abs(shortestAngleTo(s.yaw, -Math.PI / 2))).toBeLessThan(0.02);
  });

  it('holds yaw when there is no input rather than snapping to zero', () => {
    const facing = { ...createLocomotionState(), yaw: 1.2 };
    const s = stepLocomotion(facing, cmd(), DT);
    expect(s.yaw).toBeCloseTo(1.2, 10);
  });

  it('produces finite state for a zero dt', () => {
    const s = stepLocomotion(createLocomotionState(), cmd({ dir: { x: 1, z: 0 } }), 0);
    for (const v of Object.values(s)) {
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('stepLocomotion: turning and the walk it allows', () => {
  it('turns at most maxTurnRate x dt in one step, even for a full reversal', () => {
    // The fraction alone (turnRate 12 x dt = 0.2 of the remaining angle) turned
    // the first step of a reversal 0.2 x pi = 36 degrees: 2160 deg/s.
    const s = stepLocomotion(createLocomotionState(), cmd({ dir: { x: 0, z: 1 } }), DT); // yaw 0 faces -z
    expect(Math.abs(s.yaw)).toBeLessThanOrEqual(LOCOMOTION.maxTurnRate * DT + 1e-12);
    expect(Math.abs(s.yaw)).toBeGreaterThan(0);
  });

  it('still settles small corrections by the fraction, below the cap', () => {
    const facing = { ...createLocomotionState(), yaw: 0.05 };
    const s = stepLocomotion(facing, cmd({ dir: { x: 0, z: -1 } }), DT);
    expect(s.yaw).toBeCloseTo(0.05 * (1 - LOCOMOTION.turnRate * DT), 10);
  });

  it('completes a reversal in about half a second', () => {
    let s = createLocomotionState();
    let steps = 0;
    while (Math.abs(shortestAngleTo(s.yaw, Math.PI)) > 0.02 && steps < 600) {
      s = stepLocomotion(s, cmd({ dir: { x: 0, z: 1 } }), DT);
      steps += 1;
    }
    expect(steps / 60).toBeGreaterThan(0.3);
    expect(steps / 60).toBeLessThan(0.7);
  });

  it('allows at most a quarter of walk speed while the body faces the opposite way', () => {
    expect(alignmentFactor(Math.PI)).toBeLessThanOrEqual(0.25);
    // Hold the facing 180 degrees off (no turning) and let the speed settle.
    const noTurn = { ...LOCOMOTION, turnRate: 0, maxTurnRate: 0 };
    let s = createLocomotionState(); // faces -z
    for (let i = 0; i < 240; i += 1) s = stepLocomotion(s, cmd({ dir: { x: 0, z: 1 } }), DT, noTurn);
    expect(planar(s)).toBeLessThanOrEqual(0.25 * LOCOMOTION.walkSpeed + 1e-9);
    expect(planar(s)).toBeGreaterThan(0);
  });

  it('slows by facing error on the ground only: full, half side-on, and never below a quarter', () => {
    expect(alignmentFactor(0)).toBe(1);
    expect(alignmentFactor(Math.PI / 2)).toBeCloseTo(0.5, 10);
    for (let a = 0; a <= Math.PI; a += 0.1) {
      expect(alignmentFactor(a)).toBeGreaterThanOrEqual(0.25);
      expect(alignmentFactor(a)).toBeLessThanOrEqual(1);
    }
    // In the air, facing has no purchase on anything: no slowdown.
    const noTurn = { ...LOCOMOTION, turnRate: 0, maxTurnRate: 0 };
    let s = createLocomotionState();
    for (let i = 0; i < 240; i += 1) s = stepLocomotion(s, cmd({ dir: { x: 0, z: 1 }, grounded: false }), DT, noTurn);
    expect(planar(s)).toBeCloseTo(LOCOMOTION.walkSpeed, 2);
  });
});

describe('the retuned locomotion constants', () => {
  it('walks at 1.8 m/s and sprints at 5.0 m/s', () => {
    expect(LOCOMOTION.walkSpeed).toBe(1.8);
    expect(LOCOMOTION.runSpeed).toBe(5.0);
  });

  it('jumps 0.59 m (v^2 / 2g), low enough that a 0.95 m console is not simply cleared', () => {
    const apex = LOCOMOTION.jumpSpeed ** 2 / (2 * -LOCOMOTION.gravity);
    expect(apex).toBeCloseTo(0.588, 3);
    expect(apex).toBeLessThan(0.95);
  });

  it('reaches walk speed in about 0.18 s rather than snapping to it', () => {
    let s = createLocomotionState();
    let steps = 0;
    while (planar(s) < LOCOMOTION.walkSpeed - 1e-9 && steps < 600) {
      s = stepLocomotion(s, cmd({ dir: { x: 0, z: -1 } }), DT);
      steps += 1;
    }
    expect(steps / 60).toBeCloseTo(LOCOMOTION.walkSpeed / LOCOMOTION.groundAccel, 1);
  });
});

describe('reconcileVelocity', () => {
  const walking = { ...createLocomotionState(), vx: 1.8, vz: 0, vy: -0.2 };

  it('takes the delivered velocity when a wall blocks the commanded one', () => {
    const s = reconcileVelocity(walking, { x: 0, y: 0, z: 0 }, { grounded: true });
    expect(s.vx).toBe(0);
    expect(s.vz).toBe(0);
  });

  it('takes the slide along a wall met at an angle', () => {
    const s = reconcileVelocity({ ...walking, vx: 1.2, vz: 1.2 }, { x: 0, y: 0, z: 1.2 }, { grounded: true });
    expect(s.vx).toBe(0);
    expect(s.vz).toBe(1.2);
  });

  it('leaves an unobstructed move alone', () => {
    const s = reconcileVelocity(walking, { x: 1.8, y: 0, z: 0 }, { grounded: true });
    expect(s).toEqual(walking);
    // Float noise from the controller is not a block.
    expect(reconcileVelocity(walking, { x: 1.8 - 1e-4, y: 0, z: 0 }, { grounded: true }).vx).toBe(1.8);
  });

  it('does not treat a climb as a block', () => {
    // Up the 19.44 degree ramp the controller delivers 1.60 of 1.80 across the
    // ground; over a step's edge, for some steps, a reversed move. Both rise.
    const ramp = reconcileVelocity(walking, { x: 1.6, y: 0.57, z: 0 }, { grounded: true });
    expect(ramp.vx).toBe(1.8);
    const edge = reconcileVelocity(walking, { x: -1.65, y: 1.5, z: 0 }, { grounded: true });
    expect(edge.vx).toBe(1.8);
    // Airborne, a shortened move is a block whatever it does vertically.
    const air = reconcileVelocity({ ...walking, vy: 3 }, { x: 0.2, y: 3, z: 0 }, { grounded: false });
    expect(air.vx).toBeCloseTo(0.2, 10);
  });

  it('stops a jump at a ceiling instead of letting it hang there', () => {
    const rising = { ...createLocomotionState(), vy: 3.0 };
    const bonk = reconcileVelocity(rising, { x: 0, y: 0.1, z: 0 }, { grounded: false });
    expect(bonk.vy).toBeCloseTo(0.1, 10);
    const stopped = reconcileVelocity(rising, { x: 0, y: -0.05, z: 0 }, { grounded: false });
    expect(stopped.vy).toBe(0);
    // A free rise is untouched, as is any fall.
    expect(reconcileVelocity(rising, { x: 0, y: 3.0, z: 0 }, { grounded: false }).vy).toBe(3.0);
    const falling = { ...createLocomotionState(), vy: -4 };
    expect(reconcileVelocity(falling, { x: 0, y: 0, z: 0 }, { grounded: false }).vy).toBe(-4);
  });

  it('does not mutate its input', () => {
    const before = { ...walking };
    reconcileVelocity(walking, { x: 0, y: 0, z: 0 }, { grounded: true });
    expect(walking).toEqual(before);
  });
});

describe('cameraRelativeMove', () => {
  /**
   * The camera's own basis, derived from `orbitOffset` rather than restated here.
   *
   * This is the point of the whole block: the movement basis and the camera basis
   * have to agree, and the way they silently disagreed before was a test that
   * hardcoded the wrong literal. Deriving forward and right from the camera's
   * actual placement means a change to either side fails here.
   */
  const cameraBasis = (yaw) => {
    const offset = orbitOffset(yaw, 0, 1); // camera sits this far *behind* the target
    const forward = { x: -offset.x, z: -offset.z };
    // Right is forward turned -90 degrees about +y.
    const right = { x: -forward.z, z: forward.x };
    return { forward, right };
  };

  const CARDINALS = [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI / 4, -2.7];

  it('sends W along the camera forward at every yaw', () => {
    // W is (0, -1) in key space. Before the fix this held at yaw 0 and pi and was
    // exactly inverted at +/- pi/2.
    for (const yaw of CARDINALS) {
      const { forward } = cameraBasis(yaw);
      const dir = cameraRelativeMove({ x: 0, z: -1 }, yaw);
      expect(dir.x, `yaw ${yaw} x`).toBeCloseTo(forward.x, 10);
      expect(dir.z, `yaw ${yaw} z`).toBeCloseTo(forward.z, 10);
    }
  });

  it('sends S directly opposite W', () => {
    for (const yaw of CARDINALS) {
      const w = cameraRelativeMove({ x: 0, z: -1 }, yaw);
      const s = cameraRelativeMove({ x: 0, z: 1 }, yaw);
      expect(s.x, `yaw ${yaw} x`).toBeCloseTo(-w.x, 10);
      expect(s.z, `yaw ${yaw} z`).toBeCloseTo(-w.z, 10);
    }
  });

  it('sends D along the camera right, and A opposite it', () => {
    for (const yaw of CARDINALS) {
      const { right } = cameraBasis(yaw);
      const d = cameraRelativeMove({ x: 1, z: 0 }, yaw);
      expect(d.x, `yaw ${yaw} x`).toBeCloseTo(right.x, 10);
      expect(d.z, `yaw ${yaw} z`).toBeCloseTo(right.z, 10);
      const a = cameraRelativeMove({ x: -1, z: 0 }, yaw);
      expect(a.x).toBeCloseTo(-right.x, 10);
      expect(a.z).toBeCloseTo(-right.z, 10);
    }
  });

  it('keeps forward and strafe perpendicular', () => {
    for (const yaw of CARDINALS) {
      const w = cameraRelativeMove({ x: 0, z: -1 }, yaw);
      const d = cameraRelativeMove({ x: 1, z: 0 }, yaw);
      expect(w.x * d.x + w.z * d.z, `yaw ${yaw}`).toBeCloseTo(0, 10);
    }
  });

  it('is a rotation: it preserves magnitude', () => {
    for (const yaw of CARDINALS) {
      for (const move of [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0.6, z: -0.8 }]) {
        const out = cameraRelativeMove(move, yaw);
        expect(Math.hypot(out.x, out.z), `yaw ${yaw}`)
          .toBeCloseTo(Math.hypot(move.x, move.z), 10);
      }
    }
  });

  it('leaves a zero vector at zero', () => {
    // By magnitude, not by literal: negating a zero component yields -0, which
    // Object.is distinguishes from 0 and which nothing here cares about.
    const out = cameraRelativeMove({ x: 0, z: 0 }, 1.2);
    expect(Math.abs(out.x)).toBe(0);
    expect(Math.abs(out.z)).toBe(0);
  });

  it('is the identity at yaw zero', () => {
    expect(cameraRelativeMove({ x: 1, z: -1 }, 0).x).toBeCloseTo(1, 10);
    expect(cameraRelativeMove({ x: 1, z: -1 }, 0).z).toBeCloseTo(-1, 10);
  });
});


describe('the model faces the way it travels', () => {
  /**
   * The assertion that was missing for four milestones.
   *
   * Every previous test pinned the *formula* — `atan2(dir.x, -dir.z)` — and the
   * formula's own comment agreed with it, so the mirror was invisible: the code and
   * the tests were consistently wrong together. These assert the only property that
   * matters to a visitor, which is that the body points along its travel.
   */
  const angleBetween = (a, b) => {
    const dot = a.x * b.x + a.z * b.z;
    const cross = a.x * b.z - a.z * b.x;
    return Math.abs(Math.atan2(cross, dot));
  };
  const HEADINGS = [0, 0.4, Math.PI / 4, Math.PI / 2, 1.9, 3 * Math.PI / 4, Math.PI,
    -0.4, -Math.PI / 4, -Math.PI / 2, -1.9, -3 * Math.PI / 4];

  it('is the exact inverse of facingVector, at every angle', () => {
    for (const yaw of HEADINGS) {
      expect(normaliseAngle(yawForDirection(facingVector(yaw)) - yaw)).toBeCloseTo(0, 9);
    }
  });

  it('settles the body along the walked direction, at every camera heading', () => {
    // The full real chain: W in key space -> camera-relative world direction ->
    // locomotion facing. At +/- pi/2 the old formula reversed this by 180 degrees.
    const W = { x: 0, z: -1 };
    for (const cameraYaw of HEADINGS) {
      const dir = cameraRelativeMove(W, cameraYaw);
      const settled = run(createLocomotionState(), cmd({ dir }), 240);
      const error = angleBetween(facingVector(settled.yaw), dir);
      expect(error, `camera yaw ${cameraYaw.toFixed(2)}`).toBeLessThan(0.02);
    }
  });

  it('faces every one of the four cardinal directions correctly', () => {
    const cardinals = [
      ['north', { x: 0, z: -1 }], ['south', { x: 0, z: 1 }],
      ['east', { x: 1, z: 0 }], ['west', { x: -1, z: 0 }],
    ];
    for (const [name, dir] of cardinals) {
      const settled = run(createLocomotionState(), cmd({ dir }), 240);
      expect(angleBetween(facingVector(settled.yaw), dir), name).toBeLessThan(0.02);
    }
  });

  it('faces an exhibit it is docked at, rather than away from it', () => {
    // yawToward feeds Interaction.js when a visitor engages: the character turns to
    // the console. Mirrored, it turned its back on exhibits approached along x.
    const stand = { x: 5, z: 0 };
    const target = { x: 5, z: -3 };
    for (const [name, t] of [['north', { x: 5, z: -3 }], ['east', { x: 8, z: 0 }],
      ['south', { x: 5, z: 3 }], ['west', { x: 2, z: 0 }]]) {
      const yaw = yawToward(stand, t);
      const toTarget = { x: t.x - stand.x, z: t.z - stand.z };
      const len = Math.hypot(toTarget.x, toTarget.z);
      expect(angleBetween(facingVector(yaw), { x: toTarget.x / len, z: toTarget.z / len }), name)
        .toBeCloseTo(0, 9);
    }
    void target;
  });

  it('keeps yaw bounded however long the visitor spins', () => {
    // Measured before the fix: -360, -450, -540, -630 degrees and falling.
    let state = createLocomotionState();
    for (let turn = 0; turn < 40; turn += 1) {
      const dir = cameraRelativeMove({ x: 0, z: -1 }, turn * 0.9);
      state = run(state, cmd({ dir }), 30);
      expect(Math.abs(state.yaw), `after ${turn} turns`).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});

describe('normaliseAngle', () => {
  it('wraps into (-pi, pi]', () => {
    expect(normaliseAngle(0)).toBeCloseTo(0, 12);
    expect(normaliseAngle(Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(normaliseAngle(-Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(normaliseAngle(3 * Math.PI)).toBeCloseTo(Math.PI, 12);
    expect(normaliseAngle(-7 * Math.PI / 2)).toBeCloseTo(Math.PI / 2, 12);
  });

  it('leaves an already-normalised angle exactly alone', () => {
    for (const a of [0, 0.5, -0.5, 1.5, -1.5, 3.1, -3.1]) {
      expect(normaliseAngle(a)).toBeCloseTo(a, 12);
    }
  });

  it('never returns something outside the range, for any input', () => {
    for (let k = -20; k <= 20; k += 1) {
      const a = normaliseAngle(k * 1.7);
      expect(a).toBeGreaterThan(-Math.PI - 1e-9);
      expect(a).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });
});
