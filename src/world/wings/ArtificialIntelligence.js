import { WallWord } from '../../ui3d/WallWord.js';
import { Sector } from '../Sector.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { GestureMachineExhibit } from '../../exhibits/gestureMachine/presenter/GestureMachineExhibit.js';

/**
 * This wing's room, and the sign over the door it is entered through. Exported so
 * tests/cores/WingIdentity.test.js can check the sign against the slabs and ceilings
 * of the room it hangs in.
 */
export const ROOM = { size: { x: 15, y: 6.0, z: 14 }, position: { x: 66, y: 0, z: -16 } };
export const SIGN = { wing: 'artificialIntelligence', size: ROOM.size, position: ROOM.position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } };

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Artificial Intelligence',
  body: 'The original gesture recogniser runs OpenCV and TensorFlow on a live camera in '
    + 'Python. This installation reconstructs that pipeline stage by stage from real, '
    + 'tested code — but with no camera and no neural network.',
  width: 1.5,
  at: { boundaryX: ROOM.position.x - ROOM.size.x / 2, z: -11.5, y: 1.5 },
};

/**
 * The Artificial Intelligence wing, east of Graphics.
 *
 * One exhibit for now — the Gesture Machine. The Line of Sight and Dealer
 * Decision Tree exhibits are planned for this wing and would take further
 * south-wall niches; adding them is new openings plus new alcoves in this file,
 * not a structural change.
 *
 * The light preset continues the museum's cooling progression: `ai` is cooler
 * and more directional than `graphics`, which is cooler than `foundations`.
 */
export async function buildArtificialIntelligence({ rooms, materials, registry, ctx }) {
  const { size, position } = ROOM;

  // Sized to the Gesture Machine's own footprint: its console is 3.9 m wide
  // (four stage panels side by side plus five legend entries), so 4.5 m leaves
  // 0.3 m clearance each side.
  const alcoveWidth = 4.5;
  const alcoveHeight = 4.2;
  const alcoveDepth = 1.7;

  const wallZ = position.z - size.z / 2;
  const alcoveCentreZ = wallZ - alcoveDepth / 2;

  const sector = new Sector({
    id: 'artificialIntelligence',
    bounds: {
      // z reaches past the room shell's own -23 to cover the north alcove, the
      // same reasoning every other wing with a recessed exhibit documents:
      // sectorAt() must resolve a point inside the recess back to this sector.
      min: { x: 58, y: -1, z: -24.8 },
      max: { x: 74, y: size.y + 1.5, z: -9 },
    },
    lightPreset: 'ai',
  });

  const room = rooms.room({
    id: 'artificialIntelligence',
    size,
    position,
    openings: [
      // Facing the opening cut into the Graphics wing's east wall at the same
      // world z, so the two rooms share a doorway rather than a coincidence.
      { wall: 'west', offset: 5, width: 4, height: 3.2 },
      { wall: 'north', offset: (size.x - alcoveWidth) / 2, width: alcoveWidth, height: alcoveHeight, niche: true },
      // East, into the Software Architecture hall. Deliberately tall (5.0 m of a
      // 6.0 m wall) and centred, because it is the aperture the mezzanine railing
      // looks back down through — the one sightline that wing's argument needs.
      // Its centre matches the architecture room's own centred west opening, so
      // the two align without either file naming a shared constant.
      { wall: 'east', offset: (size.z - 6) / 2, width: 6, height: 5.0 },
    ],
    floor: 'concrete',
  });
  sector.add(room.group);

  // The question this wing answers, on the outer face of the doorway a visitor
  // arrives through, so it is read before they walk in rather than after.
  sector.add(wingMarker({ ...SIGN, materials }).group);

  // Two sentences, museum voice — and the second one is the wing's whole
  // ethical position, not a hedge. A visitor who reads only the plaque and
  // walks away should still leave with the right idea of what runs here.
  const plaque = new Plaque({
    title: PLAQUE.title, body: PLAQUE.body, width: PLAQUE.width, materials,
  });
  const hung = westWallPlaque({ ...PLAQUE.at, width: PLAQUE.width });
  plaque.group.position.set(hung.x, hung.y, hung.z);
  plaque.group.rotation.y = hung.rotationY;
  sector.add(plaque.group);

  sector.add(rooms.alcove({
    width: alcoveWidth,
    height: alcoveHeight,
    depth: alcoveDepth,
    position: { x: position.x, y: 0, z: alcoveCentreZ },
  }));

  const exhibit = new GestureMachineExhibit({
    position: { x: position.x, y: 0, z: alcoveCentreZ - 0.4 },
  });
  await exhibit.build(ctx);
  registry.register(exhibit);
  sector.addExhibit(exhibit);

  sector.addInstallation(new WallWord({
    word: 'See',
    line: 'To a machine a hand is thousands of numbers, until something boils them down to three.',
    width: 3.2,
    at: { x: position.x + size.x / 2 - 0.19, y: 3.6, z: position.z - 6.6 },
    rotationY: -Math.PI / 2,
  }));

  return { sector, exhibits: [exhibit] };
}
