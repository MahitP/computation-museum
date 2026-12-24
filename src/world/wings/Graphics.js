import { WallWord, WALL_INK } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import { Sector } from '../Sector.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { LayoutSolverExhibit } from '../../exhibits/layoutSolver/presenter/LayoutSolverExhibit.js';
import { Graphics2DExhibit } from '../../exhibits/graphics2d/presenter/Graphics2DExhibit.js';
import { PaintStudioExhibit } from '../../exhibits/paintStudio/presenter/PaintStudioExhibit.js';

/**
 * This wing's room, and the sign over the door it is entered through. Exported so
 * tests/cores/WingIdentity.test.js can check the sign against the slabs and ceilings
 * of the room it hangs in.
 */
export const ROOM = { size: { x: 16, y: 6.2, z: 14 }, position: { x: 49, y: 0, z: -16 } };
/** The 1.5 m room bridging the gap to the AI wing, x 57 to 58.5; the AI sign hangs in it. */
export const THRESHOLD_ROOM = {
  size: { x: 1.5, y: ROOM.size.y, z: ROOM.size.z },
  position: { x: 57.75, y: 0, z: ROOM.position.z },
};
export const SIGN = { wing: 'graphics', size: ROOM.size, position: ROOM.position, entrance: { wall: 'west', offset: 5, width: 4, height: 3.2 } };

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Graphics',
  body: 'Every picture this wing builds is data before it is a picture: pixels in a buffer, '
    + 'coordinates in two different frames, a stroke stored as numbers before it is stored as '
    + "colour. Paint Studio's easel keeps that arithmetic on the wall beside the paint, so "
    + 'drawing and computing read as the same visible act.',
  width: 1.6,
  at: { boundaryX: ROOM.position.x - ROOM.size.x / 2, z: -11.5, y: 1.5 },
};

/**
 * Graphics: east of Data Structures, through an opening that mirrors Data
 * Structures' own east wall exactly — one link further down the same
 * corridor (Foundations -> Algorithms -> Data Structures -> Graphics, all
 * sharing world z = -16). `LIGHT_PRESETS.graphics` continues the cooling
 * progression this corridor has followed since Foundations.
 *
 * Paint Studio sits in a north-wall alcove, the same "walk in, arrive at the
 * object" placement every wing in this corridor uses. Graphics2D Laboratory
 * and Layout Solver — this wing's other two planned exhibits — are deferred
 * to a later pass rather than built as empty stub alcoves here: RoomBuilder
 * always mounts an amber "this alcove is interactive" reveal strip at an
 * alcove's mouth (see RoomBuilder.alcove), and an alcove with nothing behind
 * it would make that affordance a lie. Their south and east walls are left
 * solid concrete for now; adding them later is new openings plus new
 * alcoves in this same file, not a structural change.
 */
export async function buildGraphics({ rooms, materials, registry, ctx }) {
  const { size, position } = ROOM;

  // Sized to Paint Studio's own footprint: PaintConsole's plinth is 3.8 m
  // wide (seven control-legend entries need that much room, see
  // PaintConsole.js's own comment on CONSOLE_WIDTH), so 4.4 m leaves 0.3 m
  // clearance on each side. The apparatus's own top (PLINTH_HEIGHT 0.95 +
  // CANVAS_CLEARANCE 0.75 + PaintCanvas's panelHeight 1.32 = 3.02 m — the
  // panel shrank from an original 1.67 m during the M4 staging pass, see
  // PaintCanvas.js's own CELL comment) plus the ~0.7 m clearance every other
  // deep exhibit's alcove leaves above its own backboard would only need
  // 3.7 m; left at 4.1 m rather than shrunk to match, since a shorter alcove
  // buys nothing here and every other measurement in this file was tuned
  // against the current 4.1 m opening.
  const alcoveWidth = 4.4;
  const alcoveHeight = 4.1;
  const alcoveDepth = 1.6;

  // The Graphics2D Laboratory's own niche, on the south wall rather than the
  // north one Paint Studio occupies. Its apparatus is deliberately smaller
  // (a 3.0 m console against Paint Studio's 3.8 m), so a 3.4 m opening leaves
  // the same 0.2 m clearance each side. Placed left of centre so the Layout
  // Solver can take a matching niche to its right without either crowding the
  // west doorway.
  const labWidth = 3.4;
  const labHeight = 3.6;
  const labDepth = 1.5;
  const labOffset = 2.5; // along the south wall, measured from x = 41

  // The Layout Solver's niche, right of the laboratory on the same south wall.
  // Its apparatus matches the laboratory's 3.0 m console, so it takes the same
  // 3.4 m opening. 1.2 m of solid wall between the two openings keeps them
  // reading as separate recesses rather than one wide gap.
  const solverWidth = 3.4;
  const solverHeight = 3.6;
  const solverDepth = 1.5;
  const solverOffset = 2.5 + 3.4 + 1.2;
  const labCentreX = position.x - size.x / 2 + labOffset + labWidth / 2;

  const sector = new Sector({
    id: 'graphics',
    bounds: {
      // z reaches to wallZ - alcoveDepth (-23 - 1.6 = -24.6), not just the
      // room shell's own -23: the alcove housing Paint Studio extends the
      // walkable/visible volume that far north, and the exhibit itself sits
      // inside it — sectorAt() must resolve a point back there to this
      // sector, the same reasoning Algorithms.js and DataStructures.js
      // document for their own north alcoves.
      min: { x: 41, y: -1, z: -24.6 },
      // z reaches south past the room shell's own -9 for the same reason it
      // reaches north past -23: the Graphics2D Laboratory's alcove extends the
      // visible volume that way, and sectorAt() must resolve a point inside it
      // back to this sector.
      // x reaches to 58.5 rather than the room shell's own 57: the threshold that
      // closes the floor gap between here and the AI wing lives in that 1.5 m, and
      // sectorAt() has to resolve a visitor standing in it back to a sector.
      max: { x: 58.5, y: size.y + 1.5, z: -7.4 },
    },
    lightPreset: 'graphics',
  });

  const room = rooms.room({
    id: 'graphics',
    size,
    position,
    openings: [
      // Centred on this 14-deep wall (length/2 - width/2 = 5), matching the
      // opening cut into Data Structures' east wall at the same world z.
      { wall: 'west', offset: 5, width: 4, height: 3.2 },
      // East doorway into the Artificial Intelligence wing, at the same world z
      // as that room's own west opening so the pair reads as one shared
      // threshold rather than two coincidental holes.
      { wall: 'east', offset: 5, width: 4, height: 3.2 },
      { wall: 'north', offset: (size.x - alcoveWidth) / 2, width: alcoveWidth, height: alcoveHeight, niche: true },
      { wall: 'south', offset: labOffset, width: labWidth, height: labHeight, niche: true },
      { wall: 'south', offset: solverOffset, width: solverWidth, height: solverHeight, niche: true },
    ],
    floor: 'concrete',
    paint: { east: PAINT.screen },
  });
  sector.add(room.group);

  // The question this wing answers, on the outer face of the doorway a visitor
  // arrives through, so it is read before they walk in rather than after.
  sector.add(wingMarker({ ...SIGN, materials }).group);

  /**
   * The threshold between this wing and Artificial Intelligence.
   *
   * Their floors did not meet: this room ends at x = 57 and the AI wing begins at
   * x = 58.5, leaving a 1.5 m hole — directly on the route between them, since the
   * east wall below has a doorway cut in it. Measured before this existed: standing
   * in the gap rested the capsule 39 cm below floor level, crossing it slowly left
   * it 68 cm down, and entering with any downward speed fell past y = -60 and never
   * stopped.
   *
   * Built with the same room builder rather than a bare slab, so it gets a floor,
   * a ceiling and north/south walls that line up with both neighbours' own. Its
   * west and east walls are opened full-width and full-height, which `wallSegments`
   * resolves to no wall at all — the two rooms it joins already have walls there,
   * and a third in the same plane would only z-fight.
   *
   * It spans the gap's whole z extent, not just the doorway, so the hole is gone
   * rather than merely unreachable.
   */
  const THRESHOLD = THRESHOLD_ROOM.size;
  sector.add(rooms.room({
    id: 'graphics:threshold',
    size: THRESHOLD,
    position: THRESHOLD_ROOM.position,
    openings: [
      { wall: 'west', offset: 0, width: THRESHOLD.z, height: THRESHOLD.y },
      { wall: 'east', offset: 0, width: THRESHOLD.z, height: THRESHOLD.y },
    ],
    floor: 'concrete',
  }).group);

  // Mounted on the west wall, just south of the doorway from Data
  // Structures — the same "on the entrance wall, off to one side" placement
  // every wing in this corridor uses for its own plaque.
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

  // Paint Studio's own compact footprint (plinth depth ~1.1 m, canvas
  // essentially flush against it) sits comfortably inside this niche —
  // the same "fits inside rather than spills past the mouth" placement
  // DataStructures.js uses for the Spell Checker's own compact table,
  // rather than Algorithms.js's much larger maze table protruding forward.
  const exhibit = new PaintStudioExhibit({
    position: { x: position.x, y: 0, z: alcoveCentreZ - 0.35 },
  });
  await exhibit.build(ctx);
  registry.register(exhibit);
  sector.addExhibit(exhibit);

  // --- Graphics2D Laboratory, south wall ------------------------------------
  // rotationY = PI turns the alcove's default (-z-facing back, +z-facing
  // mouth) around, so its mouth opens north into the room. The exhibit takes
  // facing: -1 for the same reason, putting its dock camera inside the room
  // rather than out through the wall.
  const labWallZ = position.z + size.z / 2;
  const labCentreZ = labWallZ + labDepth / 2;

  sector.add(rooms.alcove({
    width: labWidth,
    height: labHeight,
    depth: labDepth,
    position: { x: labCentreX, y: 0, z: labCentreZ },
    rotationY: Math.PI,
  }));

  const lab = new Graphics2DExhibit({
    position: { x: labCentreX, y: 0, z: labCentreZ + 0.35 },
    facing: -1,
  });
  await lab.build(ctx);
  registry.register(lab);
  sector.addExhibit(lab);

  // --- Layout Solver, south wall, right of the laboratory -------------------
  const solverCentreX = position.x - size.x / 2 + solverOffset + solverWidth / 2;
  const solverCentreZ = labWallZ + solverDepth / 2;

  sector.add(rooms.alcove({
    width: solverWidth,
    height: solverHeight,
    depth: solverDepth,
    position: { x: solverCentreX, y: 0, z: solverCentreZ },
    rotationY: Math.PI,
  }));

  const solver = new LayoutSolverExhibit({
    position: { x: solverCentreX, y: 0, z: solverCentreZ + 0.35 },
    facing: -1,
  });
  await solver.build(ctx);
  registry.register(solver);
  sector.addExhibit(solver);

  sector.addInstallation(new WallWord({
    word: 'Draw',
    line: 'Every picture here is a grid of numbers, and drawing is deciding which ones to change.',
    width: 4.2,
    at: { x: position.x + size.x / 2 - 0.19, y: 3.5, z: position.z - 6.5 },
    rotationY: -Math.PI / 2,
    color: WALL_INK.pale,
  }));

  return { sector, exhibits: [exhibit, lab, solver] };
}
