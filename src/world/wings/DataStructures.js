import { BucketWall } from '../installations/BucketWall.js';
import { WallWord, WALL_INK } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import { Sector } from '../Sector.js';
import { PrinciplePlinth, plinthPlacement } from '../../ui3d/PrinciplePlinth.js';
import { PHILOSOPHY } from '../../exhibits/archive/story.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { SpellCheckerExhibit } from '../../exhibits/spellChecker/presenter/SpellCheckerExhibit.js';
import { StructureRaceExhibit } from '../../exhibits/structureRace/presenter/StructureRaceExhibit.js';

/**
 * This wing's room, and the sign over the door it is entered through. Exported so
 * tests/cores/WingIdentity.test.js can check the sign against the slabs and ceilings
 * of the room it hangs in.
 */
export const ROOM = { size: { x: 16, y: 8.2, z: 14 }, position: { x: 33, y: 0, z: -16 } };
export const SIGN = { wing: 'dataStructures', size: ROOM.size, position: ROOM.position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } };

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Data Structures',
  body: 'Every exhibit in this wing stores its own words or values instead of reaching for a '
    + "language's built-in collection. The spell-checker hashes and chains by hand, and the "
    + 'race beside it clocks that choice against a plain array and linked list on the same '
    + 'query, buckets sized to the item count so its step count stays small.',
  width: 1.6,
  at: { boundaryX: ROOM.position.x - ROOM.size.x / 2, z: -11.5, y: 1.5 },
};

/**
 * Data Structures: east of Algorithms, through an opening that mirrors
 * Algorithms' own east wall exactly — the same continuous-building seam
 * Algorithms itself used against Foundations, now one link further down the
 * same corridor (Foundations -> Algorithms -> Data Structures, all sharing
 * world z = -16).
 *
 * The Spell Checker sits in a north-wall alcove, the same "walk in, arrive
 * at the object" placement every wing in this corridor uses. Structure Race
 * — the wing's one lighter exhibit — sits in a south-wall alcove instead,
 * the same placement Algorithms.js uses for its own two lighter exhibits.
 */
export async function buildDataStructures({ rooms, materials, registry, ctx }) {
  const { size, position } = ROOM;

  // 2.2 (this file's original width) left only 0.32m of clearance on each
  // side of HashBoard's 1.56m table footprint — measured live against the
  // docked camera, not assumed: at the exhibit's original (too-close) dock
  // distance the alcove's own side walls, being nearer the camera than the
  // table itself, projected to nearly 60% of frame width, crowding both
  // edges. Widened to leave 0.52m on each side instead — real breathing room
  // around the apparatus rather than a corridor barely wider than it.
  const alcoveWidth = 2.6;
  // HashBoard's backboard top sits at TABLE_TOP_Y (0.86) + BACKBOARD_HEIGHT
  // (2.4) = 3.26 m; 4.0 leaves the same ~0.7 m clearance above it that
  // Algorithms.js's own alcove leaves above the maze table's backboard.
  const alcoveHeight = 4.0;
  const alcoveDepth = 1.8;

  // Structure Race's own south-wall alcove — a standing console (RaceTrack's
  // own panel tops out at ~1.76m), shallower than the Spell Checker's table
  // since nothing on it extends forward past a thin plinth.
  const raceAlcoveWidth = 2.6;
  const raceAlcoveHeight = 2.2;
  const raceAlcoveDepth = 1.4;

  const sector = new Sector({
    id: 'dataStructures',
    bounds: {
      // z reaches to wallZ - alcoveDepth (-23 - 1.8 = -24.8), not just the
      // room shell's own -23: the alcove housing the Spell Checker extends
      // the walkable/visible volume that far north, and the exhibit itself
      // sits inside it — sectorAt() must resolve a point back there to this
      // sector, the same reasoning Algorithms.js documents for its own maze
      // alcove.
      min: { x: 25, y: -1, z: -24.8 },
      // max.z reaches past the room shell's own south wall (world z = -9) by
      // raceAlcoveDepth, for the same reason in the opposite direction: the
      // Structure Race alcove opens south, extending the walkable volume to
      // z = -9 + 1.4 = -7.6, the same pattern Algorithms.js uses for its own
      // south-wall pair.
      max: { x: 41, y: size.y + 1.5, z: -9 + raceAlcoveDepth },
    },
    lightPreset: 'dataStructures',
  });

  const raceAlcoveOffset = (size.x - raceAlcoveWidth) / 2;

  const room = rooms.room({
    id: 'dataStructures',
    size,
    position,
    openings: [
      // Centred on this 14-deep wall (length/2 - width/2 = 5), matching the
      // opening cut into Algorithms' east wall at the same world z.
      { wall: 'west', offset: 5, width: 4, height: 3.2 },
      { wall: 'north', offset: (size.x - alcoveWidth) / 2, width: alcoveWidth, height: alcoveHeight, niche: true },
      { wall: 'south', offset: raceAlcoveOffset, width: raceAlcoveWidth, height: raceAlcoveHeight, niche: true },
      // Opens east into the Graphics wing (see world/wings/Graphics.js),
      // centred the same way the west opening above mirrors Algorithms' own
      // east wall — same offset (5) because this wall is the same 14-deep
      // length, so both openings land at the same world z as Graphics'
      // matching west-wall opening.
      { wall: 'east', offset: 5, width: 4, height: 3.2 },
    ],
    floor: 'concrete',
    paint: { east: PAINT.petrol },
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
    const item = PHILOSOPHY.find((entry) => entry.wing === 'dataStructures');
    const at = plinthPlacement({ size, position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } });
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({ x: at.x, z: at.z, yaw: at.yaw, physics: ctx.physics });
    sector.add(plinth.group);
  }

  // Mounted on the west wall, just south of the doorway from Algorithms —
  // the same "on the entrance wall, off to one side" placement Foundations
  // and Algorithms both used for their own plaques. Rotated a quarter turn
  // (plus the same small aesthetic twist) so it faces +x, reading correctly
  // for a visitor who just walked through that opening.
  const plaque = new Plaque({
    title: PLAQUE.title, body: PLAQUE.body, width: PLAQUE.width, materials,
  });
  const hung = westWallPlaque({ ...PLAQUE.at, width: PLAQUE.width });
  plaque.group.position.set(hung.x, hung.y, hung.z);
  plaque.group.rotation.y = hung.rotationY;
  sector.add(plaque.group);

  const wallZ = position.z - size.z / 2;
  const alcoveCentreZ = wallZ - alcoveDepth / 2;

  const alcove = rooms.alcove({
    width: alcoveWidth,
    height: alcoveHeight,
    depth: alcoveDepth,
    position: { x: position.x, y: 0, z: alcoveCentreZ },
  });
  sector.add(alcove);

  const exhibit = new SpellCheckerExhibit({
    // A small forward nudge off the alcove's own centre: the hash table's
    // backboard is compact (the whole apparatus is ~1m deep, front to back)
    // so it sits comfortably inside the niche with clearance on both sides
    // rather than spilling past the mouth the way the much larger maze table
    // does in Algorithms.js.
    position: { x: position.x, y: 0, z: alcoveCentreZ + 0.1 },
  });
  await exhibit.build(ctx);
  registry.register(exhibit);
  sector.addExhibit(exhibit);

  // --- South wall: Structure Race -----------------------------------------
  // Opens toward -z (the room's interior lies north of this wall) — see
  // Algorithms.js's own south-wall pair and StructureRaceExhibit's `facing`
  // comment for why the sign has to be threaded through explicitly.
  const wallZSouth = position.z + size.z / 2;
  const raceAlcoveCentreZ = wallZSouth + raceAlcoveDepth / 2;
  const raceExhibitZ = raceAlcoveCentreZ - 0.1;

  const raceAlcove = rooms.alcove({
    width: raceAlcoveWidth,
    height: raceAlcoveHeight,
    depth: raceAlcoveDepth,
    position: { x: position.x, y: 0, z: raceAlcoveCentreZ },
    rotationY: Math.PI,
    // See Algorithms.js's own south-wall alcoves and RoomBuilder.alcove's
    // comment: the default concrete shell measured well short of this
    // project's ~25% recess-contrast floor on a shallow alcove.
    // Concrete, like every other alcove in the museum. An earlier version used
    // 'darkTrim' here to hit a contrast number: south-facing recesses catch the
    // sun differently from north-facing ones, so the default concrete shell
    // measured only ~5% darker instead of the ~29% the north alcoves reach from
    // self-shadowing alone. Painting the shell black did produce a big number
    // (95%+) and the wrong result -- the recess stopped reading as a recess and
    // became a void, visually inconsistent with the Maze Explorer alcove a few
    // metres away in this same wing. The art direction is "bone-white cast
    // concrete, each exhibit in a recessed alcove lit primarily by its own
    // apparatus": the darkness is supposed to come from the apparatus being the
    // dominant light, not from the walls being a different colour.
  });
  sector.add(raceAlcove);

  const race = new StructureRaceExhibit({
    position: { x: position.x, y: 0, z: raceExhibitZ },
    facing: -1,
  });
  await race.build(ctx);
  registry.register(race);
  sector.addExhibit(race);

  const eastFace = position.x + size.x / 2 - 0.19;
  sector.addInstallation(new BucketWall({ position: { x: eastFace, y: 6.35, z: position.z }, motion: ctx.motion }));
  sector.addInstallation(new WallWord({
    word: 'Find',
    line: 'Arithmetic on its letters says which drawer a word goes in. The same arithmetic says where to look for it later.',
    width: 4,
    size: 1.45,
    at: { x: eastFace, y: 3.25, z: position.z - 6.75 },
    rotationY: -Math.PI / 2,
    color: WALL_INK.pale,
  }));

  return { sector, exhibits: [exhibit, race] };
}
