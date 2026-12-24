import * as THREE from 'three';
import { SearchFloor } from '../installations/SearchFloor.js';
import { WallWord, WALL_INK } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import { Sector } from '../Sector.js';
import { PrinciplePlinth, plinthPlacement } from '../../ui3d/PrinciplePlinth.js';
import { PHILOSOPHY } from '../../exhibits/archive/story.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { MazeExplorerExhibit } from '../../exhibits/mazeExplorer/presenter/MazeExplorerExhibit.js';
import { Game2048Exhibit } from '../../exhibits/game2048/presenter/Game2048Exhibit.js';
import { Connect4Exhibit } from '../../exhibits/connect4/presenter/Connect4Exhibit.js';

/**
 * This wing's room, and the sign over the door it is entered through. Exported so
 * tests/cores/WingIdentity.test.js can check the sign against the slabs and ceilings
 * of the room it hangs in.
 */
export const ROOM = { size: { x: 16, y: 4.8, z: 14 }, position: { x: 17, y: 0, z: -16 } };
export const SIGN = { wing: 'algorithms', size: ROOM.size, position: ROOM.position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } };

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Algorithms',
  body: 'Every exhibit in this wing is caught mid-decision: which cell to look at '
    + 'next, which branch to try first. The maze ahead runs three different answers '
    + 'to that question on the same maze, so the difference in effort is visible '
    + 'rather than asserted.',
  width: 1.6,
  at: { boundaryX: ROOM.position.x - ROOM.size.x / 2, z: -11.5, y: 1.5 },
};

/**
 * Algorithms: east of Foundations, through an opening that mirrors
 * Foundations' own east wall exactly, the same way Foundations' south
 * opening mirrors the atrium's north doorway — so the passage reads as one
 * continuous building rather than a portal-culling seam.
 *
 * The Maze Explorer sits in a north-wall alcove; the visitor crosses the
 * whole room to reach it, the same "walk in, arrive at the object" shape
 * Foundations uses. 2048 and Connect Four — the wing's two lighter
 * exhibits — sit side by side in a pair of south-wall alcoves instead, on
 * the wall the visitor's own entrance corridor runs along.
 */
export async function buildAlgorithms({ rooms, materials, registry, ctx }) {
  const { size, position } = ROOM;

  // The south-wall alcoves' own depth, needed here so the sector's bounds
  // (below) can reach far enough south to cover them — see the north
  // alcove's matching comment for why this must be exact rather than
  // generous: sectorAt() resolves a point to a sector by bounds membership,
  // and both new exhibits sit inside this southward extension.
  const southAlcoveDepth = 1.6;

  const sector = new Sector({
    id: 'algorithms',
    bounds: {
      // z reaches to -27, not just the room shell's own -23: the alcove
      // (depth 3.2, mouth at the room's north wall) extends the walkable/
      // visible volume to world z = -23 - 3.2 = -26.2, and the exhibit
      // itself sits inside that alcove — sectorAt() must resolve a point
      // back there to this sector, or the exhibit would sit in geometry
      // nominally outside its own sector's bounds.
      min: { x: 9, y: -1, z: -27 },
      // max.z reaches past the room shell's own south wall (world z = -9)
      // by southAlcoveDepth, for the same reason in the opposite direction:
      // the 2048/Connect Four alcoves open south, extending the walkable
      // volume to z = -9 + 1.6 = -7.4.
      max: { x: 25, y: size.y + 1.5, z: -9 + southAlcoveDepth },
    },
    lightPreset: 'algorithms',
  });

  // The alcove housing the maze table, needed up front so the room's own
  // north wall can be opened to exactly match it (see Foundations.js for
  // the same reasoning: RoomBuilder builds a solid wall on any side with no
  // matching opening).
  const alcoveWidth = 3.0;
  const alcoveHeight = 2.7;
  const alcoveDepth = 3.2;

  // The two south-wall alcoves, side by side and symmetric about the room's
  // own centre (world x = 17): each 2.4 m wide with a 2.0 m gap between them
  // and a 4.6 m margin to each side wall — 2*4.6 + 2*2.4 + 2.0 = 16, the
  // room's own width, so the pair centres exactly.
  const southAlcoveWidth = 2.4;
  const southAlcoveHeight = 2.6;
  const southMargin = 4.6;
  const southGap = 2.0;
  const game2048Offset = southMargin;
  const connect4Offset = southMargin + southAlcoveWidth + southGap;

  const room = rooms.room({
    id: 'algorithms',
    size,
    position,
    openings: [
      // Centred on this 14-deep wall (length/2 - width/2 = 5), matching the
      // opening cut into Foundations' east wall below at the same world z.
      { wall: 'west', offset: 5, width: 4, height: 3.2 },
      { wall: 'north', offset: (size.x - alcoveWidth) / 2, width: alcoveWidth, height: alcoveHeight, niche: true },
      // Opens east into the Data Structures wing (see
      // world/wings/DataStructures.js), centred the same way the west
      // opening above mirrors Foundations' own east wall — same offset (5)
      // because this wall is the same 14-deep length, so both openings land
      // at the same world z as Data Structures' matching west-wall opening.
      { wall: 'east', offset: 5, width: 4, height: 3.2 },
      // The 2048 and Connect Four alcoves.
      { wall: 'south', offset: game2048Offset, width: southAlcoveWidth, height: southAlcoveHeight, niche: true },
      { wall: 'south', offset: connect4Offset, width: southAlcoveWidth, height: southAlcoveHeight, niche: true },
    ],
    floor: 'concrete',
    paint: { north: PAINT.petrol, south: PAINT.petrol, east: PAINT.petrol, west: PAINT.petrol },
  });
  sector.add(room.group);

  // The question this wing answers, on the outer face of the doorway a visitor
  // arrives through, so it is read before they walk in rather than after.
  /** What stands on the floor besides the exhibits. */
  const standing = [];

  sector.add(wingMarker({ ...SIGN, materials }).group);

  /**
   * The principle this wing's exhibits prove, standing where the evidence is.
   * Sited just inside the entrance and off the walking line — the alcoves are
   * recessed into the side walls, so this corner is genuinely free.
   */
  {
    const item = PHILOSOPHY.find((entry) => entry.wing === 'algorithms');
    const at = plinthPlacement({ size, position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } });
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({ x: at.x, z: at.z, yaw: at.yaw, physics: ctx.physics });
    sector.add(plinth.group);
    standing.push(plinth.group);
  }

  // Mounted on the west wall itself — the same wall the doorway from
  // Foundations opens through — just south of that opening, the same
  // "on the entrance wall, off to one side" placement Foundations used for
  // its own plaque. A Plaque's unrotated face normal points +z; rotating it
  // a quarter turn (plus Foundations' same small aesthetic twist) points it
  // +x instead, so it reads correctly for a visitor standing inside the room
  // looking back at the wall they just walked through.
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

  const exhibit = new MazeExplorerExhibit({
    // The table's own backboard sits close to the alcove's back wall; the
    // grid and console extend forward from there, out past the alcove
    // mouth into the open room, the same way Foundations' AST rises above
    // its alcove's own height once the terminal itself is built.
    position: { x: position.x, y: 0, z: alcoveCentreZ + 1.05 },
  });
  await exhibit.build(ctx);
  registry.register(exhibit);
  sector.addExhibit(exhibit);

  // --- South wall: 2048 and Connect Four --------------------------------
  // Both open toward -z (the room's own interior lies north of this wall),
  // the mirror image of the north alcove above — see Game2048Exhibit's own
  // `facing` comment for how each exhibit's dock framing accounts for that.
  const wallZSouth = position.z + size.z / 2;
  const southAlcoveCentreZ = wallZSouth + southAlcoveDepth / 2;
  // Nudged slightly north of the alcove's own centre so each apparatus's
  // low front console clears the alcove mouth into the open room, the same
  // "protrude past the mouth" shape the maze table uses above (just a
  // smaller nudge — these two apparatuses are much shallower).
  const southExhibitZ = southAlcoveCentreZ - 0.1;

  const game2048AlcoveX = position.x - size.x / 2 + game2048Offset + southAlcoveWidth / 2;
  const game2048Alcove = rooms.alcove({
    width: southAlcoveWidth,
    height: southAlcoveHeight,
    depth: southAlcoveDepth,
    position: { x: game2048AlcoveX, y: 0, z: southAlcoveCentreZ },
    rotationY: Math.PI,
    // darkTrim, not the default concrete — see RoomBuilder.alcove's own
    // comment: this shallow (1.6 m) south-wall niche measured only ~5%
    // darker than the adjacent wall with the default shell.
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
  sector.add(game2048Alcove);

  const game2048 = new Game2048Exhibit({
    position: { x: game2048AlcoveX, y: 0, z: southExhibitZ },
    facing: -1,
  });
  await game2048.build(ctx);
  registry.register(game2048);
  sector.addExhibit(game2048);

  const connect4AlcoveX = position.x - size.x / 2 + connect4Offset + southAlcoveWidth / 2;
  const connect4Alcove = rooms.alcove({
    width: southAlcoveWidth,
    height: southAlcoveHeight,
    depth: southAlcoveDepth,
    position: { x: connect4AlcoveX, y: 0, z: southAlcoveCentreZ },
    rotationY: Math.PI,
  });
  sector.add(connect4Alcove);

  const connect4 = new Connect4Exhibit({
    position: { x: connect4AlcoveX, y: 0, z: southExhibitZ },
    facing: -1,
  });
  await connect4.build(ctx);
  registry.register(connect4);
  sector.addExhibit(connect4);

  const floor = new SearchFloor({
    position, size: { x: size.x - 0.5, z: size.z - 0.5 }, motion: ctx.motion,
  });
  // Nothing rises at the doors, or round anything that stands on the floor.
  for (const x of [position.x - size.x / 2, position.x + size.x / 2]) {
    floor.keepFlat({ min: { x: x - 1.6, z: position.z - 2 }, max: { x: x + 1.6, z: position.z + 2 } });
  }
  sector.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const root of [exhibit.group, game2048.group, connect4.group, ...standing]) {
    root.traverse((o) => {
      if (!o.isMesh || o.text !== undefined) return;
      box.setFromObject(o);
      if (box.min.y < 1) floor.keepFlat(box);
    });
  }
  for (const e of [exhibit, game2048, connect4]) {
    floor.keepFlat({ min: e.operatePosition, max: e.operatePosition }, 1);
  }
  sector.addInstallation(floor);
  sector.addInstallation(new WallWord({
    word: 'Search',
    line: 'The floor is looking for you. It checks the nearest squares first, so the first route it finds is the shortest.',
    width: 3.6,
    at: { x: position.x + size.x / 2 - 0.19, y: 4.2, z: position.z - 6.6 },
    rotationY: -Math.PI / 2,
    color: WALL_INK.pale,
  }));

  return { sector, exhibits: [exhibit, game2048, connect4] };
}
