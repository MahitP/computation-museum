import { WallWord } from '../../ui3d/WallWord.js';
import { HangingTree } from '../installations/HangingTree.js';
import { Sector } from '../Sector.js';
import { PrinciplePlinth, plinthPlacement } from '../../ui3d/PrinciplePlinth.js';
import { PHILOSOPHY } from '../../exhibits/archive/story.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { southWallPlaque } from './wallPlaques.js';
import { ExpressionParserExhibit } from '../../exhibits/expressionParser/presenter/ExpressionParserExhibit.js';

/**
 * This wing's room, and the sign over the door it is entered through. Exported so
 * tests/cores/WingIdentity.test.js can check the sign against the slabs and ceilings
 * of the room it hangs in.
 */
export const ROOM = { size: { x: 18, y: 6.2, z: 14 }, position: { x: 0, y: 0, z: -16 } };
/** The raised rooflight the tree hangs in. */
export const LANTERN = Object.freeze({ width: 8, depth: 6, rise: 3.4 });
export const SIGN = { wing: 'foundations', size: ROOM.size, position: ROOM.position, entrance: { wall: 'south', offset: 7, width: 4, height: 3.2 } };

/**
 * This wing's plaque, on the south wall just west of the door from the atrium, facing
 * into the room (see wallPlaques.js: it used to face the wall). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'The Expression Parser',
  body: 'A handwritten lexer, a recursive-descent parser, and a post-order '
    + 'evaluator run on whatever is typed below. Precedence is not described '
    + 'here — it is assembled, and it is visible as the shape of the tree.',
  width: 1.5,
  at: { boundaryZ: ROOM.position.z + ROOM.size.z / 2, x: -3.6, y: 1.5 },
};

/**
 * Foundations: the museum's flagship exhibit gets a wing of its own.
 *
 * Lower ceiling and a warm oak floor set it apart from the atrium's tall
 * concrete hall — an afternoon room, not a lobby. One recessed alcove holds
 * the terminal; a single plaque at the threshold is the entire wall text.
 *
 * The room's south wall opening is sized and centred to match the atrium's
 * north doorway exactly (both offset so a width-4 opening centres on world
 * x = 0), so the two rooms read as one continuous passage rather than a
 * portal-culling seam.
 */
export async function buildFoundations({ rooms, materials, registry, ctx }) {
  const { size, position } = ROOM;

  const sector = new Sector({
    id: 'foundations',
    bounds: {
      min: { x: -9, y: -1, z: -26 },
      max: { x: 9, y: size.y + 1.5, z: -9 },
    },
    lightPreset: 'foundations',
  });

  // The alcove's own footprint, needed here so the room's north wall can be
  // opened up to exactly match it — RoomBuilder builds a solid wall on any
  // side with no matching opening, and the alcove is a separate structure
  // bolted onto the outside of that wall, not a hole cut into it.
  const alcoveWidth = 4.2;
  // Tall enough that the alcove's own amber reveal strip (mounted near its
  // soffit — see RoomBuilder.alcove) sits well clear of the AST's tallest
  // reach for the seeded expression (root chip top ~3.34 m): amber is
  // reserved for affordances and must never bloom onto algorithm state.
  const alcoveHeight = 4.6;
  const alcoveDepth = 2.4;

  const room = rooms.room({
    id: 'foundations',
    size,
    position,
    openings: [
      // offset 7, width 4 on this 18-wide wall centres the opening on world
      // x = 0 — the same centring the atrium used for its own north doorway.
      { wall: 'south', offset: 7, width: 4, height: 3.2 },
      // Centred the same way, sized to the alcove so its niche reads as a
      // continuation of the room rather than a sealed box behind the wall.
      { wall: 'north', offset: (size.x - alcoveWidth) / 2, width: alcoveWidth, height: alcoveHeight, niche: true },
      // Opens east into the Algorithms wing (see world/wings/Algorithms.js),
      // centred on this 14-deep wall (length/2 - width/2 = 5) so it lands
      // at the same world z as Algorithms' matching west-wall opening.
      { wall: 'east', offset: 5, width: 4, height: 3.2 },
    ],
    floor: 'oak',
    lantern: LANTERN,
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
    const item = PHILOSOPHY.find((entry) => entry.wing === 'foundations');
    const at = plinthPlacement({ size, position, entrance: { wall: 'south', offset: 7, width: 4, height: 3.2 } });
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({ x: at.x, z: at.z, yaw: at.yaw, physics: ctx.physics });
    sector.add(plinth.group);
  }

  const plaque = new Plaque({
    title: PLAQUE.title, body: PLAQUE.body, width: PLAQUE.width, materials,
  });
  const hung = southWallPlaque({ ...PLAQUE.at, width: PLAQUE.width });
  plaque.group.position.set(hung.x, hung.y, hung.z);
  plaque.group.rotation.y = hung.rotationY;
  sector.add(plaque.group);

  // The alcove that houses the terminal, on the room's far wall so a
  // visitor walking in from the atrium meets it head-on. Height is sized
  // for the tallest tree the seeded expression class produces (the AST can
  // reach a little over 3 m above the floor) with clearance to spare.
  //
  // RoomBuilder.alcove's `position` is the centre of its depth span, not its
  // mouth — the mouth (open front, local z = +depth/2) needs to land exactly
  // on the wall plane above for the niche to read as part of the room rather
  // than a sealed box floating behind it.
  const wallZ = position.z - size.z / 2;
  const alcoveCentreZ = wallZ - alcoveDepth / 2;

  const alcove = rooms.alcove({
    width: alcoveWidth,
    height: alcoveHeight,
    depth: alcoveDepth,
    position: { x: 0, y: 0, z: alcoveCentreZ },
    // The niche continues the room's oak floor rather than switching to
    // concrete at the wall line. Both floors wear world-metre plan UVs
    // (RoomBuilder), so the niche samples the room floor's own field and the
    // planks run straight across the mouth at the same width, with no scale to
    // pass.
    floor: 'oak',
  });
  sector.add(alcove);

  const exhibit = new ExpressionParserExhibit({
    // A little forward of the niche's centre: clearance behind for the
    // stand and the AST rising above it, clearance ahead for the dock
    // camera and the operating visitor, both still inside the niche.
    position: { x: 0, y: 0, z: alcoveCentreZ + 0.35 },
  });
  await exhibit.build(ctx);
  registry.register(exhibit);
  sector.addExhibit(exhibit);

  sector.addInstallation(new HangingTree({
    position: { x: position.x, y: 2.95, z: position.z },
    ceiling: size.y + LANTERN.rise,
    exhibit, materials, motion: ctx.motion,
  }));
  sector.addInstallation(new WallWord({
    word: 'Read',
    line: 'A sum is a tree. Each sign waits for the two answers below it, then becomes one itself.',
    width: 5.2,
    at: { x: 3.2, y: 4.7, z: wallZ + 0.19 },
  }));

  return { sector, exhibits: [exhibit] };
}
