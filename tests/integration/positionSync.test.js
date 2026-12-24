import { describe, it, expect } from 'vitest';
import { Physics } from '../../src/core/Physics.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';

/**
 * Regression test for I3: mesh/camera/sector resolution lagging physics by
 * one fixed step.
 *
 * `Physics.moveCharacter` schedules a kinematic move via
 * `setNextKinematicTranslation`, which `body.translation()` (and therefore
 * `characterPosition()`) does not reflect until `world.step()` runs.
 * `Character.update` used to call `characterPosition()` immediately after
 * `moveCharacter`, before `physics.step()` — reading the *previous* frame's
 * position. This runs against real Rapier (no mocks), matching the
 * project's convention (see autostep.test.js) for defects that only exist
 * in the interaction between Physics and a real world.
 */
const dt = 1 / 60;

async function buildFlatFloorScene() {
  const physics = await Physics.create();
  physics.addStaticCuboid({ size: { x: 40, y: 0.4, z: 40 }, position: { x: 0, y: -0.2, z: 0 } });

  const radius = 0.32;
  const halfHeight = 0.46;
  const restY = halfHeight + radius + 0.02;
  const capsule = physics.createCharacter({ radius, halfHeight, position: { x: 0, y: restY, z: 0 } });

  // Settle onto the floor.
  for (let i = 0; i < 30; i += 1) {
    physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
    physics.step();
  }

  return { physics, capsule };
}

describe('Physics.moveCharacter position sync (I3, real Rapier, no mocks)', () => {
  it('returns the exact position the body will hold once step() runs', async () => {
    const { physics, capsule } = await buildFlatFloorScene();
    try {
      for (let i = 0; i < 30; i += 1) {
        const { position } = physics.moveCharacter(capsule.handle, {
          x: LOCOMOTION.walkSpeed * dt,
          y: LOCOMOTION.groundStick * dt,
          z: 0,
        });
        physics.step();
        const actual = physics.characterPosition(capsule.handle);

        // Rapier's wasm internals are f32, so this is exact modulo float32
        // rounding, not float64 precision.
        expect(position.x).toBeCloseTo(actual.x, 5);
        expect(position.y).toBeCloseTo(actual.y, 5);
        expect(position.z).toBeCloseTo(actual.z, 5);
      }
    } finally {
      physics.dispose();
    }
  });

  it('demonstrates the bug this guards against: characterPosition() read before step() is stale by one frame', async () => {
    const { physics, capsule } = await buildFlatFloorScene();
    try {
      let previousPosition = physics.characterPosition(capsule.handle);
      let maxLag = 0;

      for (let i = 0; i < 30; i += 1) {
        const beforeStep = physics.characterPosition(capsule.handle); // the old (buggy) read point
        physics.moveCharacter(capsule.handle, {
          x: LOCOMOTION.walkSpeed * dt,
          y: LOCOMOTION.groundStick * dt,
          z: 0,
        });
        physics.step();

        // The stale read matches wherever the character stood *before* this
        // frame's movement was applied — i.e. it never reflects this frame's
        // own motion.
        expect(beforeStep.x).toBeCloseTo(previousPosition.x, 5);

        const afterStep = physics.characterPosition(capsule.handle);
        maxLag = Math.max(maxLag, Math.abs(afterStep.x - beforeStep.x));
        previousPosition = afterStep;
      }

      // At LOCOMOTION.walkSpeed the per-frame lag should be on the order of
      // walkSpeed * dt — a few centimetres, matching the magnitude reported
      // for this defect.
      expect(maxLag).toBeGreaterThan(0.01);
      expect(maxLag).toBeCloseTo(LOCOMOTION.walkSpeed * dt, 2);
    } finally {
      physics.dispose();
    }
  });
});
