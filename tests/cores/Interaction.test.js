import { describe, it, expect, vi } from 'vitest';
import { Interaction, DOCK } from '../../src/core/Interaction.js';
import { VisitLedger } from '../../src/story/VisitLedger.js';
import { FOCUS } from '../../src/core/Input.js';
import { ExhibitRegistry } from '../../src/exhibits/ExhibitRegistry.js';

function stubExhibit(id, x = 0, z = 0) {
  return {
    id,
    position: { x, y: 0, z },
    radius: 2,
    dockPosition: { x, y: 1.6, z: z + 2.2 },
    dockLookAt: { x, y: 1.4, z },
    operatePosition: { x, y: 0, z: z + 1.2 },
    pose: null,
    onEngage: vi.fn(),
    onRelease: vi.fn(),
    onIntent: vi.fn(),
  };
}

/**
 * Mirrors the real CameraRig's dock/release handshake closely enough for
 * Interaction's state machine to be exercised honestly:
 *
 * - dock() begins a dolly: docking becomes true immediately, docked only once
 *   the (fake) camera arrives — tests simulate that by setting `docked = true`.
 * - release() begins a *releasing* dolly: docking becomes true immediately
 *   (there is one in flight) and only clears once that dolly finishes — tests
 *   simulate that by setting `docking = false` once they want it to "arrive".
 *
 * A plain `{ docking: false }` stub that release() never flips would make
 * Interaction.RELEASING -> FREE look reachable on the very next update, which
 * is not how the real CameraRig behaves: release() always leaves docking true
 * for the release duration.
 */
function fakeCameraRig(calls = []) {
  const rig = {
    docked: false,
    docking: false,
    dock: vi.fn(() => { rig.docking = true; rig.docked = false; }),
    release: vi.fn(() => { calls.push('cameraRig.release'); rig.docking = true; }),
  };
  return rig;
}

/**
 * The character surface Interaction uses. `calls` records the hide/place/release
 * order, which matters: hidden before it is moved, shown before the camera
 * starts back.
 */
function fakeCharacter(calls = []) {
  return {
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    setPose: vi.fn(),
    placeOnFloor: vi.fn(() => calls.push('placeOnFloor')),
    setHidden: vi.fn((reason, on) => calls.push(`setHidden:${reason}:${on}`)),
  };
}

function harness(exhibits = []) {
  const calls = [];
  const input = { focus: FOCUS.WORLD, setFocus: vi.fn((f) => { input.focus = f; }) };
  const cameraRig = fakeCameraRig(calls);
  const character = fakeCharacter(calls);
  const ledger = new VisitLedger({ storage: null });
  const interaction = new Interaction({
    input, cameraRig, character, ledger, exhibits,
  });
  return { input, cameraRig, character, ledger, interaction, calls };
}

const intent = (over = {}) => ({
  engagePressed: false, releasePressed: false, text: [], backspaces: 0,
  submitPressed: false, ...over,
});

describe('Interaction', () => {
  it('starts free with no candidate', () => {
    const h = harness();
    expect(h.interaction.state).toBe(DOCK.FREE);
    expect(h.interaction.candidate).toBeNull();
  });

  it('surfaces a candidate when the visitor is in range', () => {
    const h = harness([stubExhibit('a', 0, 0)]);
    h.interaction.update(0.016, intent(), { x: 1, y: 0, z: 0 });
    expect(h.interaction.candidate.id).toBe('a');
  });

  it('drops the candidate when the visitor walks away', () => {
    const h = harness([stubExhibit('a', 0, 0)]);
    h.interaction.update(0.016, intent(), { x: 1, y: 0, z: 0 });
    h.interaction.update(0.016, intent(), { x: 9, y: 0, z: 0 });
    expect(h.interaction.candidate).toBeNull();
  });

  it('ignores engage with no candidate in range', () => {
    const h = harness([stubExhibit('a', 20, 0)]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.FREE);
    expect(h.cameraRig.dock).not.toHaveBeenCalled();
  });

  it('docks the camera on engage using the exhibit authored framing', () => {
    const exhibit = stubExhibit('a', 0, 0);
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 1, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.DOCKING);
    expect(h.cameraRig.dock).toHaveBeenCalledWith({
      position: exhibit.dockPosition, lookAt: exhibit.dockLookAt,
    });
  });

  it('routes input focus to the exhibit on engage so movement is suppressed', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.input.setFocus).toHaveBeenCalledWith(FOCUS.EXHIBIT);
  });

  it('notifies the exhibit and records the visit on engage', () => {
    const exhibit = stubExhibit('a');
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(exhibit.onEngage).toHaveBeenCalled();
    expect(h.ledger.has('a')).toBe(true);
  });

  it('emits onEngage with the exhibit', () => {
    const exhibit = stubExhibit('a');
    const h = harness([exhibit]);
    const fn = vi.fn();
    h.interaction.onEngage.on(fn);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(fn).toHaveBeenCalledWith({ exhibit });
  });

  it('transitions from docking to docked once the camera arrives', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.DOCKED);
  });

  it('forwards intent to the exhibit only once docked', () => {
    const exhibit = stubExhibit('a');
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ text: ['1'] }), { x: 0, y: 0, z: 0 });
    expect(exhibit.onIntent).not.toHaveBeenCalled();

    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ text: ['2'] }), { x: 0, y: 0, z: 0 });
    expect(exhibit.onIntent).toHaveBeenCalledWith(
      expect.objectContaining({ text: ['2'] }),
    );
  });

  it('ignores a second engage while already docked', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.cameraRig.dock).toHaveBeenCalledTimes(1);
  });

  it('releases on Escape, restoring world focus', () => {
    const exhibit = stubExhibit('a');
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.RELEASING);
    expect(h.cameraRig.release).toHaveBeenCalled();
    expect(exhibit.onRelease).toHaveBeenCalled();
    expect(h.input.setFocus).toHaveBeenLastCalledWith(FOCUS.WORLD);
  });

  it('can release while still docking, so the visitor is never trapped', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.RELEASING);
  });

  it('returns to free once the camera finishes releasing', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docking = false;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.FREE);
    expect(h.interaction.engaged).toBeNull();
  });

  it('stays RELEASING for as long as the camera reports docking, then reaches FREE (I1)', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.DOCKED);

    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    // release() begins a releasing dolly — the fake mirrors the real
    // CameraRig by leaving docking true immediately, not flipping it off.
    expect(h.cameraRig.docking).toBe(true);
    expect(h.interaction.state).toBe(DOCK.RELEASING);

    // The releasing dolly is still in flight for several frames: state must
    // not advance to FREE just because time has passed.
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.RELEASING);
    expect(h.interaction.engaged).not.toBeNull();

    // Only once the camera's own dolly clears docking does the state advance.
    h.cameraRig.docking = false;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    expect(h.interaction.state).toBe(DOCK.FREE);
    expect(h.interaction.engaged).toBeNull();
  });

  it('applies the exhibit operating pose when one is authored', () => {
    const exhibit = { ...stubExhibit('a'), pose: 'Sitting' };
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.character.setPose).toHaveBeenCalledWith('Sitting');
  });

  it('clears the pose on release', () => {
    const exhibit = { ...stubExhibit('a'), pose: 'Sitting' };
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.character.setPose).toHaveBeenLastCalledWith(null);
  });

  it('marks the ledger only on first engage', () => {
    const h = harness([stubExhibit('a')]);
    const fn = vi.fn();
    h.ledger.onChange.on(fn);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docking = false;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stands the character on the exhibit operatePosition on engage', () => {
    // placeOnFloor, not teleport: operatePosition is a floor point, and teleport
    // takes a capsule centre. Handed this point, teleport buried the robot 0.79 m.
    const exhibit = stubExhibit('a', 0, 0);
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.character.placeOnFloor).toHaveBeenCalledWith(exhibit.operatePosition, 0);
  });

  it('faces the character toward the exhibit when moved to operatePosition', () => {
    // operatePosition sits east of the exhibit, so facing it is a quarter-turn — and
    // the sign is +pi/2, not -pi/2. The character's group faces -Z (the GLB faces +Z
    // and is turned pi inside it, see MODEL_YAW_OFFSET), so the yaw that points it
    // at -x is +pi/2 (`facingVector(pi/2)` is `(-1, 0)`). The old
    // expectation was the same Z-axis mirror that made the character walk backwards
    // at east-west headings; it was derived from the implementation rather than from
    // where the body actually pointed.
    const exhibit = {
      ...stubExhibit('a', 0, 0),
      operatePosition: { x: 2, y: 0, z: 0 },
    };
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 1, y: 0, z: 0 });
    expect(h.character.placeOnFloor).toHaveBeenCalledWith(
      exhibit.operatePosition,
      expect.closeTo(Math.PI / 2, 5),
    );
  });

  it('hides the character before moving it on engage, and shows it before the camera starts back', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.calls).toEqual(['setHidden:docked:true', 'placeOnFloor']);

    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.calls).toEqual([
      'setHidden:docked:true', 'placeOnFloor', 'setHidden:docked:false', 'cameraRig.release',
    ]);
  });

  it('shows the character again when Escape interrupts the dock dolly', () => {
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.character.setHidden).toHaveBeenLastCalledWith('docked', false);
  });

  it('releases the camera to the yaw the character now faces', () => {
    // The character was turned toward the exhibit on engage; the camera returns
    // behind it, not to wherever it pointed before docking.
    const h = harness([stubExhibit('a')]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.character.yaw = 1.25;
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0, z: 0 });
    expect(h.cameraRig.release).toHaveBeenCalledWith({ yaw: 1.25 });
  });

  it('does not offer a mezzanine exhibit to a visitor on the floor beneath it', () => {
    // Positions are capsule centres, as Simulation passes them: 0.79 standing
    // on the hall floor, 3.79 standing on the 3 m deck.
    const above = { ...stubExhibit('deck', 0, 0), position: { x: 0, y: 3.0, z: 0 } };
    const h = harness([above]);
    h.interaction.update(0.016, intent(), { x: 0.5, y: 0.79, z: 0 });
    expect(h.interaction.candidate).toBeNull();
    h.interaction.update(0.016, intent(), { x: 0.5, y: 3.79, z: 0 });
    expect(h.interaction.candidate?.id).toBe('deck');
  });

  it('offers the exhibit again from its operatePosition after release, even outside its radius', () => {
    // Escape leaves the visitor where they were docked; E must work there.
    const exhibit = { ...stubExhibit('a', 0, 0), operatePosition: { x: 0, y: 0, z: 2.6 } };
    expect(Math.hypot(exhibit.operatePosition.x, exhibit.operatePosition.z)).toBeGreaterThan(exhibit.radius);
    const h = harness([exhibit]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 1, y: 0.79, z: 0 });
    h.interaction.update(0.016, intent({ releasePressed: true }), { x: 0, y: 0.79, z: 2.6 });
    h.cameraRig.docking = false;
    h.interaction.update(0.016, intent(), { x: 0, y: 0.79, z: 2.6 });
    expect(h.interaction.state).toBe(DOCK.FREE);
    expect(h.interaction.candidate?.id).toBe('a');

    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0.79, z: 2.6 });
    expect(h.interaction.state).toBe(DOCK.DOCKING);
  });

  it('does not change the candidate while docked', () => {
    const h = harness([stubExhibit('a', 0, 0), stubExhibit('b', 3, 0)]);
    h.interaction.update(0.016, intent({ engagePressed: true }), { x: 0, y: 0, z: 0 });
    h.cameraRig.docked = true;
    h.interaction.update(0.016, intent(), { x: 3, y: 0, z: 0 });
    expect(h.interaction.candidate.id).toBe('a');
  });

  describe('registry-backed exhibit list (C2)', () => {
    function harnessWithRegistry(registry) {
      const input = { focus: FOCUS.WORLD, setFocus: vi.fn((f) => { input.focus = f; }) };
      const cameraRig = fakeCameraRig();
      const character = fakeCharacter();
      const ledger = new VisitLedger({ storage: null });
      const interaction = new Interaction({
        input, cameraRig, character, ledger, registry,
      });
      return { input, cameraRig, character, ledger, interaction };
    }

    it('sees an exhibit registered after Interaction is constructed', () => {
      const registry = new ExhibitRegistry();
      const h = harnessWithRegistry(registry);

      // No wing has registered anything yet — this mirrors a real boot, where
      // Interaction is wired up before every wing has finished registering.
      h.interaction.update(0.016, intent(), { x: 0, y: 0, z: 0 });
      expect(h.interaction.candidate).toBeNull();

      // A wing registers its exhibit well after construction — this is the
      // realistic case: the next wing added to the museum.
      registry.register(stubExhibit('late-wing', 0, 0));

      h.interaction.update(0.016, intent(), { x: 0.5, y: 0, z: 0 });
      expect(h.interaction.candidate?.id).toBe('late-wing');
    });

    it('reflects live registry contents rather than a boot-time snapshot', () => {
      const registry = new ExhibitRegistry();
      registry.register(stubExhibit('a', 0, 0));
      const h = harnessWithRegistry(registry);

      registry.register(stubExhibit('b', 10, 0));

      h.interaction.update(0.016, intent(), { x: 10.5, y: 0, z: 0 });
      expect(h.interaction.candidate?.id).toBe('b');
    });
  });
});
