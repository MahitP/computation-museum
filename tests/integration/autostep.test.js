import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Physics } from '../../src/core/Physics.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';
import { Character } from '../../src/character/Character.js';
import { loadVisitor } from '../helpers/visitorGltf.js';

/**
 * Regression test for a plan bug: LOCOMOTION.groundStick, applied while
 * walking, can pitch the per-frame desired-movement vector steeply enough
 * downward that Rapier's kinematic character controller refuses to autostep
 * onto a climbable ledge. No pure unit test can see this — it only exists in
 * the interaction between Locomotion's tuning constants and Physics's real
 * Rapier world, so this runs against the real Rapier engine (no mocks) under
 * Node.
 *
 * Two layers:
 *  - The first describe hand-computes the arithmetic Character.update() feeds
 *    Physics.moveCharacter() on flat floor: `groundStick` while standing, the
 *    walk alone while moving (the push is withheld on the flat and uphill; see
 *    LOCOMOTION.groundStick). It isolates the constants from everything else
 *    Character does.
 *  - The second drives the real Character (the real GLB, via
 *    tests/helpers/visitorGltf.js), so acceleration, turning and velocity
 *    reconciliation are in the loop too. (This file once said that was
 *    impractical because Character.create() needed a GLTF load path Node did
 *    not have; it does have one.) That layer is what found that reconciling
 *    velocity against the controller's output stalled the character at every
 *    step: riding up a step's edge, the controller delivers a shortened, and
 *    for some frames reversed, horizontal move, which is not a wall.
 *
 * Pitch, at the 1.8 m/s walk: 0.03 m/frame across, so groundStick's 0.0033
 * m/frame down is atan2(0.0033, 0.03) = 6.3 degrees, and applied while walking
 * it refused this step from this start every time. At the old 2.6 m/s walk it
 * was 4.4 degrees and climbed, which is why this passed with the push applied
 * on every grounded frame until the walk slowed.
 */

const RADIUS = 0.32;
const HALF_HEIGHT = 0.46;
const STEP_HEIGHT = 0.35;
const dt = 1 / 60;

async function buildStepScene() {
  const physics = await Physics.create();

  // Floor: top surface at y = 0.
  physics.addStaticCuboid({ size: { x: 20, y: 0.4, z: 20 }, position: { x: 0, y: -0.2, z: 0 } });

  // A 0.35 m step, wall face at x = 1, well within Physics.createCharacter's
  // enableAutostep(0.45, 0.2, true) max height.
  const stepSize = { x: 6, y: STEP_HEIGHT, z: 3 };
  physics.addStaticCuboid({
    size: stepSize,
    position: { x: 1 + stepSize.x / 2, y: STEP_HEIGHT / 2, z: 0 },
  });

  const startX = 1 - RADIUS - 0.08; // a realistic walking approach, not touching yet
  const restY = HALF_HEIGHT + RADIUS + 0.02;
  const capsule = physics.createCharacter({
    radius: RADIUS,
    halfHeight: HALF_HEIGHT,
    position: { x: startX, y: restY, z: 0 },
  });

  // Settle onto the floor before driving toward the step, same as a
  // character spawning and standing still for a moment.
  for (let i = 0; i < 30; i++) {
    physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
    physics.step();
  }

  return { physics, capsule, restingY: physics.characterPosition(capsule.handle).y };
}

/** Drive straight at the step for `seconds`, using the same arithmetic Character.update() feeds into Physics.moveCharacter(). */
function driveIntoStep(physics, capsule, seconds, speed = LOCOMOTION.walkSpeed) {
  let maxY = physics.characterPosition(capsule.handle).y;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    physics.moveCharacter(capsule.handle, {
      x: speed * dt,
      y: 0, // walking on the flat: no push (LOCOMOTION.groundStick)
      z: 0,
    });
    physics.step();
    const y = physics.characterPosition(capsule.handle).y;
    if (y > maxY) maxY = y;
  }
  return maxY;
}

async function buildSeamScene() {
  const physics = await Physics.create();

  // Two separately-authored floor slabs, abutting at x = 0, same top height
  // (y = 0). This is the scenario groundStick's comment claims to protect:
  // a seam between static colliders, not a single continuous cuboid.
  const slab = { x: 10, y: 0.4, z: 20 };
  physics.addStaticCuboid({ size: slab, position: { x: -slab.x / 2, y: -0.2, z: 0 } });
  physics.addStaticCuboid({ size: slab, position: { x: slab.x / 2, y: -0.2, z: 0 } });

  const restY = HALF_HEIGHT + RADIUS + 0.02;
  const capsule = physics.createCharacter({
    radius: RADIUS,
    halfHeight: HALF_HEIGHT,
    position: { x: -3, y: restY, z: 0 },
  });

  for (let i = 0; i < 30; i++) {
    physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
    physics.step();
  }

  return { physics, capsule, restingY: physics.characterPosition(capsule.handle).y };
}

describe('autostep integration (real Rapier, no mocks)', () => {
  it('climbs a 0.35m step at LOCOMOTION.walkSpeed, the push withheld while walking on the flat', async () => {
    const { physics, capsule, restingY } = await buildStepScene();
    try {
      const maxY = driveIntoStep(physics, capsule, 5); // 5 simulated seconds
      // Should have climbed onto the step top, not just twitched upward.
      expect(maxY).toBeGreaterThan(restingY + STEP_HEIGHT - 0.05);
    } finally {
      physics.dispose();
    }
  });

  it('climbs it at a slow walk and at a sprint too', async () => {
    // The pitch of any downward push is speed-dependent, so the slow walk is the
    // demanding case: with groundStick applied, none of 40 approaches at 0.9 m/s
    // climbed.
    for (const speed of [0.5 * LOCOMOTION.walkSpeed, LOCOMOTION.runSpeed]) {
      const { physics, capsule, restingY } = await buildStepScene();
      try {
        const maxY = driveIntoStep(physics, capsule, 5, speed);
        expect(maxY, `at ${speed} m/s`).toBeGreaterThan(restingY + STEP_HEIGHT - 0.05);
      } finally {
        physics.dispose();
      }
    }
  });

  it('stays grounded on the flat floor with no autostep involved', async () => {
    const { physics, capsule, restingY } = await buildStepScene();
    try {
      let sawUngrounded = false;
      for (let i = 0; i < 120; i++) {
        // Walk away from the step (negative x) so only flat floor is in play.
        const { grounded } = physics.moveCharacter(capsule.handle, {
          x: -LOCOMOTION.walkSpeed * dt,
          y: 0,
          z: 0,
        });
        physics.step();
        if (!grounded) sawUngrounded = true;
      }
      const finalY = physics.characterPosition(capsule.handle).y;
      expect(sawUngrounded).toBe(false);
      expect(Math.abs(finalY - restingY)).toBeLessThan(0.05);
    } finally {
      physics.dispose();
    }
  });

  it('stays grounded crossing the seam between two abutting static floor slabs', async () => {
    const { physics, capsule, restingY } = await buildSeamScene();
    try {
      let sawUngrounded = false;
      let maxDeviation = 0;
      // -3 -> +3 crosses the x = 0 seam partway through.
      for (let i = 0; i < 240; i++) {
        const { grounded } = physics.moveCharacter(capsule.handle, {
          x: LOCOMOTION.walkSpeed * dt,
          y: 0,
          z: 0,
        });
        physics.step();
        if (!grounded) sawUngrounded = true;
        const y = physics.characterPosition(capsule.handle).y;
        maxDeviation = Math.max(maxDeviation, Math.abs(y - restingY));
      }
      expect(sawUngrounded).toBe(false);
      expect(maxDeviation).toBeLessThan(0.05);
    } finally {
      physics.dispose();
    }
  });
});

describe('autostep through the real Character (real GLB, real Rapier)', () => {
  const IDLE = { dir: { x: 0, z: 0 }, sprint: false, jumpPressed: false };

  /**
   * The step scene, with the real Character standing `gap` metres short of the
   * step's face. The step is 8 m wide, so walking at it at an angle meets its
   * face and not its corner.
   */
  async function buildWithCharacter({ gap = 1.2, height = STEP_HEIGHT } = {}) {
    const physics = await Physics.create();
    physics.addStaticCuboid({ size: { x: 20, y: 0.4, z: 20 }, position: { x: 0, y: -0.2, z: 0 } });
    physics.addStaticCuboid({ size: { x: 6, y: height, z: 8 }, position: { x: 4, y: height / 2, z: 0 } });
    physics.step();
    const start = { x: 1 - RADIUS - gap, y: HALF_HEIGHT + RADIUS + 0.01, z: 0 };
    const character = await Character.create({
      physics, assets: { loadGLTF: loadVisitor }, scene: new THREE.Scene(), position: start,
    });
    character.teleport(start, -Math.PI / 2); // facing +x, the step
    for (let i = 0; i < 20; i += 1) {
      character.update(dt, IDLE);
      physics.step();
    }
    return { physics, character, restingY: character.position.y };
  }

  function walk(physics, character, seconds, command) {
    let maxY = -Infinity;
    for (let i = 0; i < Math.round(seconds / dt); i += 1) {
      character.update(dt, { ...IDLE, ...command });
      physics.step();
      maxY = Math.max(maxY, character.position.y);
    }
    return maxY;
  }

  it('walks, sprints and steps slowly up a 0.35 m step', async () => {
    for (const [name, command, gap] of [
      ['walking', { dir: { x: 1, z: 0 } }, 1.2],
      ['sprinting', { dir: { x: 1, z: 0 }, sprint: true }, 1.2],
      ['at half a stick', { dir: { x: 0.5, z: 0 } }, 1.2],
      ['from rest at the face', { dir: { x: 1, z: 0 } }, 0.08],
      ['at an angle', { dir: { x: Math.cos(0.6), z: Math.sin(0.6) } }, 1.2],
    ]) {
      const { physics, character, restingY } = await buildWithCharacter({ gap });
      try {
        const maxY = walk(physics, character, 4, command);
        expect(maxY, name).toBeGreaterThan(restingY + STEP_HEIGHT - 0.05);
      } finally {
        physics.dispose();
      }
    }
  });

  it('walks up the lower steps too', async () => {
    // With velocity reconciled against every shortened step, these stalled too.
    for (const height of [0.15, 0.25]) {
      const { physics, character, restingY } = await buildWithCharacter({ height });
      try {
        const maxY = walk(physics, character, 4, { dir: { x: 1, z: 0 } });
        expect(maxY, `${height} m`).toBeGreaterThan(restingY + height - 0.05);
      } finally {
        physics.dispose();
      }
    }
  });

  it('does not walk on the spot against a wall it cannot climb', async () => {
    // A 3 m wall: the commanded velocity is reconciled to what the controller
    // delivered, so neither it nor the measured ground speed keeps a walk going.
    const { physics, character } = await buildWithCharacter({ height: 3 });
    try {
      walk(physics, character, 2, { dir: { x: 1, z: 0 } });
      expect(character.groundSpeed).toBeLessThan(0.1);
      expect(Math.hypot(character.state.vx, character.state.vz)).toBeLessThan(0.2);
      expect(character.position.x).toBeCloseTo(1 - RADIUS - 0.01, 1);
    } finally {
      physics.dispose();
    }
  });

  it('slides along a wall it meets at an angle, at the wall-tangent speed', async () => {
    const { physics, character } = await buildWithCharacter({ height: 3 });
    try {
      // 0.5 rad off the wall's normal: the controller slides along it at
      // walkSpeed x sin(0.5).
      walk(physics, character, 2, { dir: { x: Math.cos(0.5), z: Math.sin(0.5) } });
      expect(character.groundSpeed).toBeGreaterThan(LOCOMOTION.walkSpeed * Math.sin(0.5) - 0.05);
      expect(character.groundSpeed).toBeLessThan(LOCOMOTION.walkSpeed * Math.sin(0.5) + 0.05);
    } finally {
      physics.dispose();
    }
  });
});
