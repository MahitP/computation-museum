/**
 * Fixed-step ordering contract: locomotion -> physics -> interaction -> camera
 * -> museum. Every stage after `character.update` reads `character.position`,
 * so it matters that `character.update` already reflects *this* frame's
 * resolved position by the time it returns — it does, because it takes its
 * position from `Physics.moveCharacter`'s own return value (the position the
 * kinematic body will hold once `physics.step()` runs) rather than reading
 * `characterPosition()` before that step has happened. `physics.step()`
 * itself must still run before `interaction`/`cameraRig`/`museum` touch
 * physics queries that depend on the committed world state (e.g.
 * `cameraRig`'s occlusion raycast), which is why it stays second in this
 * list even though the character's *visual* position no longer depends on
 * it. Reordering any of these five stages, or reintroducing a
 * characterPosition() read ahead of physics.step(), reintroduces a one-frame
 * lag (~4.3cm at walk speed, ~10.7cm sprinting) in proximity detection, the
 * camera anchor, and sectorAt.
 *
 * `createFixedStep` closes over the subsystems it needs and returns the
 * handler `Loop#onFixed` fires every step, so this ordering lives in one
 * named, testable place instead of an anonymous closure inline in `main.js`.
 */

import { cameraRelativeMove } from '../character/Locomotion.js';
import { allDiegeticTexts } from '../ui3d/DiegeticText.js';
import { cullTexts } from './TextLegibility.js';

/**
 * Which of every three fixed steps runs the text cull. Module scope rather than a
 * closure variable so it survives a hot reload of the step function without resetting
 * the phase, and so it is obvious there is exactly one counter for the whole museum.
 */
let cullFrame = 0;

export function createFixedStep({
  input, pauseMenu, cameraRig, character, physics, interaction, museum, safety = null,
}) {
  /**
   * An Escape that arrived only as a pointer-lock loss, waiting for the visitor to be
   * free. Under the lock the browser keeps Escape for itself, so the lock loss is the
   * only sign of the press. One that lands while a release is still settling (about
   * 0.9 s) would be dropped by the `'free'` guard below if it were acted on at once,
   * so it is held until the release finishes.
   */
  let lockLostPending = false;

  return function fixedStep({ dt }) {
    const intent = input.readIntent();

    // Escape opens the pause menu only when the visitor is not docked.
    if (intent.releasePressed && interaction.state === 'free') pauseMenu.toggle();
    // `open()`, not `toggle()`: a browser that delivers the keydown as well as the
    // lock loss has already opened the menu on the line above, and must not close it.
    // Skipped if the visitor has clicked back into the lock in the meantime.
    if (intent.lockLost) lockLostPending = true;
    if (lockLostPending && interaction.state === 'free') {
      lockLostPending = false;
      if (!input.pointerLocked) pauseMenu.open();
    }

    const dir = cameraRelativeMove(intent.move, cameraRig.yaw);

    character.update(dt, { dir, sprint: intent.sprint, jumpPressed: intent.jumpPressed });
    physics.step();

    /**
     * Out-of-bounds recovery, sited here on purpose: after the step that resolves
     * the visitor's position, and before interaction, the camera or the museum read
     * it. Recovering later would let those three spend a frame framing, docking
     * against and resolving a sector for a position outside the building.
     *
     * Uses `character.position`, which `character.update` has already set from
     * `moveCharacter`'s own return — no new physics query ahead of the step, which
     * the ordering contract above forbids.
     *
     * The vertical speed is the one the capsule actually moved at, and
     * `supported` is the character's own ground probe: a capsule buried in a
     * floor reports grounded with the commanded groundStick speed, and one
     * resting on a ledge's lip reports grounded over a drop, and neither is a
     * place to put a visitor back (see Safety).
     */
    if (safety) {
      if (safety.needsRecovery(character.position)) {
        character.teleport(safety.recoveryPoint());
      } else {
        safety.observe(character.position, {
          grounded: character.grounded,
          verticalSpeed: character.measuredVy,
          supported: character.supported,
        });
      }
    }

    interaction.update(dt, intent, character.position);
    cameraRig.update(dt, { intent, targetPosition: character.position });

    // Let each exhibit know whether the visitor is its current candidate.
    // Only the active sector's exhibits are examined — `Sector` already owns
    // that list — which avoids allocating a fresh array over the whole
    // museum every fixed step, and avoids flagging an exhibit in another
    // wing as the candidate: `nearestExhibit`'s FLOOR_TOLERANCE (see
    // exhibits/Exhibit.js) gates candidacy vertically only, so two wings
    // that happen to sit at the same floor height could otherwise capture a
    // candidate through a wall.
    for (const exhibit of museum.activeSector?.exhibits ?? []) {
      exhibit.setProximate?.(interaction.candidate === exhibit);
    }

    museum.update(dt, character.position, { dockedExhibit: interaction.engaged });

    /**
     * Drop text that is too small on screen to read. Last, after the camera has
     * moved, because the decision depends on where the camera ended up this step.
     *
     * Every third step rather than every one: visibility at a walking pace changes
     * over tens of frames, the hysteresis band in `nextVisibility` absorbs the
     * staleness, and iterating the register is work of its own. Measured in the
     * atrium before this existed — 142 texts submitted, 119 of them under 7 px.
     *
     * The cull writes each text's legibility channel, never `visible`, which is the
     * presenter's: it used to write `visible` and so re-showed text presenters had
     * hidden. See core/TextLegibility.js.
     */
    cullFrame = (cullFrame + 1) % 3;
    if (cullFrame === 0) cullTexts(allDiegeticTexts(), cameraRig.camera.position);
  };
}
