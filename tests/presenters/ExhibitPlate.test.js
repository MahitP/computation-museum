import { describe, it, expect, vi } from 'vitest';
import { Exhibit } from '../../src/exhibits/Exhibit.js';

/**
 * What the base class does with a presenter's engage plate: the approach/docked label
 * swap (spec C4) and handing over the reduced-motion setting (audit-6), both without
 * any presenter having to do anything beyond `this.plate = new EngagePlate(...)`.
 *
 * The plate is a stand-in that records calls; EngagePlate's own behaviour is pinned in
 * EngagePlate.test.js. The id has no briefing, so `build` makes no lectern.
 */
const stubPlate = () => ({ setLabel: vi.fn(), setMotion: vi.fn() });

class Demo extends Exhibit {
  constructor() {
    super({
      id: 'no-such-briefing', title: 'Demo', position: { x: 0, y: 0, z: 0 },
      dockPosition: { x: 0, y: 1.6, z: 2 }, dockLookAt: { x: 0, y: 1, z: 0 },
    });
  }

  get prompt() { return 'PLAY  [E]'; }

  get dockedPrompt() { return 'PLAY  [WASD]'; }
}

describe('Exhibit engage plate label', () => {
  it('shows the docked hint on engage and the approach prompt again on release', () => {
    const exhibit = new Demo();
    exhibit.plate = stubPlate();
    exhibit.onEngage();
    expect(exhibit.plate.setLabel).toHaveBeenLastCalledWith('PLAY  [WASD]');
    exhibit.onRelease();
    expect(exhibit.plate.setLabel).toHaveBeenLastCalledWith('PLAY  [E]');
    expect(exhibit.engaged).toBe(false);
  });

  it('leaves the label alone on engage when an exhibit has no docked hint', () => {
    const exhibit = new Exhibit({
      id: 'plain', position: { x: 0, y: 0, z: 0 },
      dockPosition: { x: 0, y: 1.6, z: 2 }, dockLookAt: { x: 0, y: 1, z: 0 },
    });
    expect(exhibit.dockedPrompt).toBeNull();
    exhibit.plate = stubPlate();
    exhibit.onEngage();
    expect(exhibit.plate.setLabel).not.toHaveBeenCalled();
    expect(exhibit.engaged).toBe(true);
  });

  it('tolerates an exhibit with no plate at all', () => {
    const exhibit = new Demo();
    expect(() => { exhibit.onEngage(); exhibit.onRelease(); }).not.toThrow();
  });
});

describe('Exhibit hands its motion setting to the plate', () => {
  it('when the plate is assigned after build, as every presenter does', async () => {
    const motion = { reduced: true };
    const exhibit = new Demo();
    await exhibit.build({ motion });
    const plate = stubPlate();
    exhibit.plate = plate;
    expect(plate.setMotion).toHaveBeenCalledWith(motion);
    expect(exhibit.plate).toBe(plate);
  });

  it('when the plate was made before build', async () => {
    const motion = { reduced: false };
    const exhibit = new Demo();
    const plate = stubPlate();
    exhibit.plate = plate;
    expect(plate.setMotion).not.toHaveBeenCalled();
    await exhibit.build({ motion });
    expect(plate.setMotion).toHaveBeenCalledWith(motion);
  });

  it('accepts null, which presenters assign on dispose', () => {
    const exhibit = new Demo();
    exhibit.plate = stubPlate();
    exhibit.plate = null;
    expect(exhibit.plate).toBeNull();
  });
});
