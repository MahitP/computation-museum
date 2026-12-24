import { describe, it, expect, vi } from 'vitest';
import { createFixedStep } from '../../src/core/Simulation.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';
import { installLegibilityChannel } from '../../src/core/TextLegibility.js';

const NO_INTENT = {
  move: { x: 0, z: 0 }, sprint: false, jumpPressed: false, releasePressed: false, engagePressed: false,
};

function fakeExhibit(id) {
  return { id, setProximate: vi.fn() };
}

/**
 * Builds the full set of fakes `createFixedStep` depends on, each recording
 * its call onto a shared `calls` log so ordering can be asserted across
 * subsystems rather than within just one mock.
 */
function fakeDeps({ intent = NO_INTENT, interactionState = 'free', candidate = null, activeExhibits = [] } = {}) {
  const calls = [];
  const position = { x: 1, y: 1.4, z: 2 };

  const input = { readIntent: vi.fn(() => intent), pointerLocked: false };
  const pauseMenu = {
    toggle: vi.fn(() => calls.push('pauseMenu.toggle')),
    open: vi.fn(() => calls.push('pauseMenu.open')),
  };
  const cameraRig = {
    // The real CameraRig owns the camera, and the text culler reads its position to
    // decide which diegetic text is large enough on screen to draw. Mocked here
    // because the step genuinely depends on it, rather than guarded with `?.` in the
    // source — an optional chain there would hide a missing camera in production.
    camera: { position: { x: 0, y: 1.6, z: 4 } },
    yaw: 0,
    update: vi.fn(() => calls.push('cameraRig.update')),
  };
  const character = {
    position,
    update: vi.fn(() => calls.push('character.update')),
  };
  const physics = { step: vi.fn(() => calls.push('physics.step')) };
  const interaction = {
    state: interactionState,
    candidate,
    engaged: null,
    update: vi.fn(() => calls.push('interaction.update')),
  };
  const activeSector = { exhibits: activeExhibits };
  const museum = {
    activeSector,
    update: vi.fn(() => calls.push('museum.update')),
  };

  return {
    calls, input, pauseMenu, cameraRig, character, physics, interaction, museum,
  };
}

describe('createFixedStep', () => {
  it('runs the five stages in the documented order: locomotion -> physics -> interaction -> camera -> museum', () => {
    const deps = fakeDeps();
    const step = createFixedStep(deps);

    step({ dt: 1 / 60 });

    expect(deps.calls).toEqual([
      'character.update', 'physics.step', 'interaction.update', 'cameraRig.update', 'museum.update',
    ]);
  });

  it('runs physics.step() before interaction, camera, and museum touch physics-dependent state', () => {
    const deps = fakeDeps();
    const step = createFixedStep(deps);

    step({ dt: 1 / 60 });

    const physicsIndex = deps.calls.indexOf('physics.step');
    expect(physicsIndex).toBeGreaterThan(-1);
    expect(deps.calls.indexOf('interaction.update')).toBeGreaterThan(physicsIndex);
    expect(deps.calls.indexOf('cameraRig.update')).toBeGreaterThan(physicsIndex);
    expect(deps.calls.indexOf('museum.update')).toBeGreaterThan(physicsIndex);
  });

  it("passes character.update the frame's dt and the camera-relative movement direction", () => {
    const intent = { ...NO_INTENT, move: { x: 1, z: 0 }, sprint: true, jumpPressed: true };
    const deps = fakeDeps({ intent });
    deps.cameraRig.yaw = Math.PI / 2; // 90 degrees: local +x becomes world -z

    createFixedStep(deps)({ dt: 1 / 60 });

    // Corrected. This asserted z = +1 while the comment above it said world -z,
    // so it pinned the movement bug in place: the transform was mirrored, exactly
    // inverting W and D at +/- pi/2 — which is where visitors stand for almost the
    // whole museum, since the building runs east-west. The comment was right.
    expect(deps.character.update).toHaveBeenCalledWith(1 / 60, {
      dir: { x: expect.closeTo(0, 10), z: expect.closeTo(-1, 10) },
      sprint: true,
      jumpPressed: true,
    });
  });

  it('forwards dt, intent, and the resolved character position to interaction.update', () => {
    const intent = { ...NO_INTENT, engagePressed: true };
    const deps = fakeDeps({ intent });

    createFixedStep(deps)({ dt: 1 / 60 });

    expect(deps.interaction.update).toHaveBeenCalledWith(1 / 60, intent, deps.character.position);
  });

  it('forwards the resolved position to cameraRig.update as targetPosition, alongside intent', () => {
    const intent = { ...NO_INTENT, move: { x: 0, z: 1 } };
    const deps = fakeDeps({ intent });

    createFixedStep(deps)({ dt: 1 / 60 });

    expect(deps.cameraRig.update).toHaveBeenCalledWith(1 / 60, {
      intent, targetPosition: deps.character.position,
    });
  });

  it("forwards dt, the resolved position, and interaction's engaged exhibit to museum.update", () => {
    const deps = fakeDeps();
    deps.interaction.engaged = { id: 'hello-world' };

    createFixedStep(deps)({ dt: 1 / 60 });

    expect(deps.museum.update).toHaveBeenCalledWith(
      1 / 60, deps.character.position, { dockedExhibit: deps.interaction.engaged },
    );
  });

  it('toggles the pause menu on release while free, and not while docked or mid-transition', () => {
    const released = { ...NO_INTENT, releasePressed: true };

    const free = fakeDeps({ intent: released, interactionState: 'free' });
    createFixedStep(free)({ dt: 1 / 60 });
    expect(free.pauseMenu.toggle).toHaveBeenCalledTimes(1);

    const docked = fakeDeps({ intent: released, interactionState: 'docked' });
    createFixedStep(docked)({ dt: 1 / 60 });
    expect(docked.pauseMenu.toggle).not.toHaveBeenCalled();
  });

  it("does not toggle the pause menu when release isn't pressed", () => {
    const deps = fakeDeps({ intent: NO_INTENT, interactionState: 'free' });
    createFixedStep(deps)({ dt: 1 / 60 });
    expect(deps.pauseMenu.toggle).not.toHaveBeenCalled();
  });

  describe('Escape under pointer lock', () => {
    // Under the lock the browser keeps Escape for itself; Input reports the lock loss
    // as `lockLost`, and the step turns that into the pause menu once the visitor is free.
    const LOST = { ...NO_INTENT, lockLost: true };

    it('opens the menu once when the lock is lost while free', () => {
      const deps = fakeDeps({ intent: LOST, interactionState: 'free' });
      const step = createFixedStep(deps);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).toHaveBeenCalledTimes(1);
      expect(deps.pauseMenu.toggle).not.toHaveBeenCalled();

      deps.input.readIntent.mockReturnValue(NO_INTENT);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).toHaveBeenCalledTimes(1);
    });

    it('holds a loss that lands mid-release until the release has finished', () => {
      const deps = fakeDeps({ intent: LOST, interactionState: 'releasing' });
      const step = createFixedStep(deps);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).not.toHaveBeenCalled();

      deps.input.readIntent.mockReturnValue(NO_INTENT);
      step({ dt: 1 / 60 }); // still releasing
      expect(deps.pauseMenu.open).not.toHaveBeenCalled();

      deps.interaction.state = 'free';
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).toHaveBeenCalledTimes(1);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).toHaveBeenCalledTimes(1);
    });

    it('does not open the menu if the visitor has clicked back into the lock by then', () => {
      const deps = fakeDeps({ intent: LOST, interactionState: 'free' });
      deps.input.pointerLocked = true;
      const step = createFixedStep(deps);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).not.toHaveBeenCalled();

      // Nor later: the pending loss was answered, not deferred again.
      deps.input.pointerLocked = false;
      deps.input.readIntent.mockReturnValue(NO_INTENT);
      step({ dt: 1 / 60 });
      expect(deps.pauseMenu.open).not.toHaveBeenCalled();
    });

    it('opens rather than toggles after a keydown that already opened it, so both together leave it open', () => {
      // A browser that delivers the keydown as well as the lock loss. The toggle opens
      // the menu, and the loss asks again through the idempotent open().
      const deps = fakeDeps({ intent: { ...LOST, releasePressed: true }, interactionState: 'free' });
      createFixedStep(deps)({ dt: 1 / 60 });
      expect(deps.calls.filter((c) => c.startsWith('pauseMenu'))).toEqual(['pauseMenu.toggle', 'pauseMenu.open']);
    });

    it('keeps the pending flag per step function, not shared across museums', () => {
      const a = fakeDeps({ intent: LOST, interactionState: 'releasing' });
      const b = fakeDeps({ intent: NO_INTENT, interactionState: 'free' });
      createFixedStep(a)({ dt: 1 / 60 });
      createFixedStep(b)({ dt: 1 / 60 });
      expect(b.pauseMenu.open).not.toHaveBeenCalled();
    });
  });

  describe('text culling', () => {
    // The live register is the real one, from the real factory module; a stand-in text
    // is put in it for the duration, because createText itself needs troika's worker.
    const fakeText = (z, visible) => {
      const elements = new Array(16).fill(0);
      elements[14] = z;
      return installLegibilityChannel({
        visible, fontSize: 0.075, layers: { mask: 1 }, userData: {}, matrixWorld: { elements },
      });
    };

    it('culls through the legibility channel every third step and never writes visible', () => {
      const far = fakeText(40, true); // camera is at z 4, so 36 m away
      const hidden = fakeText(5, false); // 1 m away, hidden by its presenter
      const register = allDiegeticTexts();
      register.add(far);
      register.add(hidden);
      try {
        const step = createFixedStep(fakeDeps());
        for (let i = 0; i < 3; i += 1) step({ dt: 1 / 60 });
        expect(far.layers.mask).toBe(0);
        expect(far.visible).toBe(true);
        expect(hidden.visible).toBe(false);
        expect(hidden.userData.legibility.legible).toBe(true);
      } finally {
        register.delete(far);
        register.delete(hidden);
      }
    });
  });

  describe('setProximate', () => {
    it("flags only the active sector's current candidate as proximate", () => {
      const a = fakeExhibit('a');
      const b = fakeExhibit('b');
      const deps = fakeDeps({ activeExhibits: [a, b], candidate: b });

      createFixedStep(deps)({ dt: 1 / 60 });

      expect(a.setProximate).toHaveBeenCalledWith(false);
      expect(b.setProximate).toHaveBeenCalledWith(true);
    });

    it("never touches exhibits outside the active sector's list, even if one is the candidate", () => {
      const otherWingExhibit = fakeExhibit('other-wing');
      const deps = fakeDeps({ activeExhibits: [], candidate: otherWingExhibit });

      // Should not throw, and should not call setProximate on an exhibit
      // that isn't in museum.activeSector.exhibits.
      expect(() => createFixedStep(deps)({ dt: 1 / 60 })).not.toThrow();
      expect(otherWingExhibit.setProximate).not.toHaveBeenCalled();
    });

    it('tolerates a null activeSector (no sector resolved yet) without throwing', () => {
      const deps = fakeDeps();
      deps.museum.activeSector = null;

      expect(() => createFixedStep(deps)({ dt: 1 / 60 })).not.toThrow();
    });
  });
});
