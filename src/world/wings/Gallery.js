import { EveryGame } from '../installations/EveryGame.js';
import { WallWord, WALL_INK } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import { Sector } from '../Sector.js';
import { PrinciplePlinth, plinthPlacement } from '../../ui3d/PrinciplePlinth.js';
import { PHILOSOPHY } from '../../exhibits/archive/story.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { TicTacToeExhibit } from '../../exhibits/ticTacToe/presenter/TicTacToeExhibit.js';
import { BlackjackTableExhibit } from '../../exhibits/blackjackTable/presenter/BlackjackTableExhibit.js';

const SIZE = { x: 20, y: 8.2, z: 16 };
const POSITION = { x: 101.5, y: 0, z: -16 };
const MIN_X = POSITION.x - SIZE.x / 2; // 91.5, shared with the architecture hall
const NORTH_Z = POSITION.z - SIZE.z / 2; // -24

const ALCOVE_HEIGHT = 4.0;
const ALCOVE_DEPTH = 1.7;

/**
 * Alcove offsets are measured from the wall's own minimum along its axis — for a
 * north wall that is the room's west edge — so an asymmetric pair needs the
 * arithmetic written out rather than the `(size - width) / 2` every centred
 * opening elsewhere in the museum uses.
 */
const alcoveOffset = (centreX, width) => (centreX - MIN_X) - width / 2;

const TIC_TAC_TOE = { centreX: 96.5, width: 3.9 };
const BLACKJACK = { centreX: 106.5, width: 4.0 };

// 2.6 m, under the mezzanine deck's 2.7 m underside: the doorway back to the
// architecture hall passes beneath the deck, so a taller opening would be cut
// through the slab a visitor walks on.
const WEST_DOOR = { width: 4, height: 2.6 };
const EAST_DOOR = { width: 4, height: 3.0 };

/** This wing's room. */
export const ROOM = { size: SIZE, position: POSITION };

/**
 * The sign over the door from the architecture hall, on the hall's side of the wall.
 *
 * Raised 1.2 m above the door rather than the usual 0.5, to stand clear above the
 * mezzanine deck (slab 2.7 to 3.0), which runs right up to this wall. At 0.5 the plate
 * spanned 2.52 to 3.68 and the deck cut through it: from the hall floor only an 18 cm
 * strip showed under the deck, and from the deck 0.68 m of plate stood out of the
 * floor with its question cut (audit-3). Now it spans 3.22 to 4.38, read from the deck.
 * There is no room for a sign over the door itself from the floor: the deck's
 * underside is 0.1 m above the 2.6 m opening.
 */
export const SIGN = {
  wing: 'gallery',
  size: SIZE,
  position: POSITION,
  entrance: { wall: 'west', offset: (SIZE.z - WEST_DOOR.width) / 2, ...WEST_DOOR },
  rise: 1.2,
};

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Interactive Gallery',
  body: 'Both machines here run the same tested logic the rest of the museum '
    + 'demonstrates — the blackjack table deals from the Software Architecture '
    + 'wing\'s own deck. 2048 and Connect 4 are playable in Algorithms, where they '
    + 'were built.',
  width: 1.7,
  at: { boundaryX: MIN_X, z: -12.0, y: 1.5 },
};

/**
 * The Interactive Gallery — where the visitor plays against the museum's own
 * tested logic rather than watching it run.
 *
 * Two exhibits, and deliberately not four. The milestone this wing came from asked
 * for Connect 4 and 2048 here as well; both already exist, already playable, in the
 * Algorithms wing. A second copy of each would add draw calls, a maintenance
 * burden, and a visitor wondering which board is the real one. The plaque points
 * back to where they are, so nobody expecting them thinks they are missing.
 */
export async function buildGallery({ rooms, materials, registry, ctx }) {
  const sector = new Sector({
    id: 'gallery',
    bounds: {
      // z reaches past the shell's own -24 to cover both north alcoves, the same
      // reasoning every wing with a recessed exhibit records: `sectorAt()` has to
      // resolve a point inside a recess back to this sector.
      min: { x: 90.5, y: -1, z: -25.9 },
      max: { x: 112.5, y: SIZE.y + 1.5, z: -7 },
    },
    lightPreset: 'gallery',
  });

  const room = rooms.room({
    id: 'gallery',
    size: SIZE,
    position: POSITION,
    openings: [
      { wall: 'west', offset: (SIZE.z - WEST_DOOR.width) / 2, ...WEST_DOOR },
      { wall: 'east', offset: (SIZE.z - EAST_DOOR.width) / 2, ...EAST_DOOR },
      {
        wall: 'north',
        offset: alcoveOffset(TIC_TAC_TOE.centreX, TIC_TAC_TOE.width),
        width: TIC_TAC_TOE.width,
        height: ALCOVE_HEIGHT,
        niche: true,
      },
      {
        wall: 'north',
        offset: alcoveOffset(BLACKJACK.centreX, BLACKJACK.width),
        width: BLACKJACK.width,
        height: ALCOVE_HEIGHT,
        niche: true,
      },
    ],
    // Pale oak, as in Foundations: the Gallery is a room for sitting with two
    // games, not a hall to pass through (BRIEF.md, Architecture).
    floor: 'oak',
    clerestory: true,
    paint: { north: PAINT.graphite, south: PAINT.graphite, east: PAINT.graphite, west: PAINT.graphite },
  });
  sector.add(room.group);

  // The question this wing answers, on the outer face of the doorway a visitor
  // arrives through, so it is read before they walk in rather than after.
  sector.add(wingMarker({ ...SIGN, materials }).group);

  /**
   * The principle this wing's exhibits prove, standing where the evidence is.
   * Sited just inside the entrance and off the walking line — the alcoves are
   * recessed into the side walls, so this corner is genuinely free.
   */
  {
    const item = PHILOSOPHY.find((entry) => entry.wing === 'gallery');
    const at = plinthPlacement({ size: SIZE, position: POSITION, entrance: { wall: 'west', offset: (SIZE.z - WEST_DOOR.width) / 2, ...WEST_DOOR } });
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({ x: at.x, z: at.z, yaw: at.yaw, physics: ctx.physics });
    sector.add(plinth.group);
  }

  const plaque = new Plaque({
    title: PLAQUE.title, body: PLAQUE.body, width: PLAQUE.width, materials,
  });
  const hung = westWallPlaque({ ...PLAQUE.at, width: PLAQUE.width });
  plaque.group.position.set(hung.x, hung.y, hung.z);
  plaque.group.rotation.y = hung.rotationY;
  sector.add(plaque.group);

  const exhibits = [];
  for (const [spec, Klass] of [[TIC_TAC_TOE, TicTacToeExhibit], [BLACKJACK, BlackjackTableExhibit]]) {
    const alcoveCentreZ = NORTH_Z - ALCOVE_DEPTH / 2;
    sector.add(rooms.alcove({
      width: spec.width,
      height: ALCOVE_HEIGHT,
      depth: ALCOVE_DEPTH,
      position: { x: spec.centreX, y: 0, z: alcoveCentreZ },
      floor: 'oak',
    }));

    const exhibit = new Klass({
      position: { x: spec.centreX, y: 0, z: alcoveCentreZ - 0.35 },
      facing: 1,
    });
    await exhibit.build(ctx);
    registry.register(exhibit);
    sector.addExhibit(exhibit);
    exhibits.push(exhibit);
  }

  sector.addInstallation(new EveryGame({
    position: { x: POSITION.x, y: 6.35, z: POSITION.z },
    ceiling: SIZE.y,
    exhibit: exhibits[0], materials, motion: ctx.motion,
  }));
  sector.addInstallation(new WallWord({
    word: 'Play',
    line: 'All 5,478 positions of tic-tac-toe hang here, the empty board at the top. A move is a decision about which of them can no longer happen.',
    width: 4.8,
    at: { x: POSITION.x + SIZE.x / 2 - 0.19, y: 4.6, z: POSITION.z - 7.5 },
    rotationY: -Math.PI / 2,
    color: WALL_INK.pale,
  }));

  return { sector, exhibits };
}
