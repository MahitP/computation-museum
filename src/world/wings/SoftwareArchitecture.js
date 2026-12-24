import * as THREE from 'three';
import { PrinciplePlinth, plinthPlacement } from '../../ui3d/PrinciplePlinth.js';
import { PHILOSOPHY } from '../../exhibits/archive/story.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Sector } from '../Sector.js';
import { projectBoxUVs } from '../build/BoxUV.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { WallWord } from '../../ui3d/WallWord.js';
import { MusicBoxExhibit } from '../../exhibits/musicBox/presenter/MusicBoxExhibit.js';
import { BlackjackArchitectureExhibit } from '../../exhibits/blackjackArchitecture/presenter/BlackjackArchitectureExhibit.js';
import {
  ROOM, NORTH_Z, SOUTH_Z, DECK_Y, DECK_THICKNESS, DECK_WEST_X, DECK_WIDTH,
  DECK_CENTRE_X, RAMP_Z, RAMP_WIDTH, RAMP_FROM_X, RAMP_TO_Y, RAMP_SOUTH_Z,
  BALUSTRADE_HEIGHT, OPENING, RAMP_RAIL,
} from './mezzanineGeometry.js';

// Geometry lives in mezzanineGeometry.js so the walkability regression test can
// assert against the same numbers this builder uses rather than a copy of them.
const SIZE = ROOM.size;
const POSITION = ROOM.position;

/**
 * The sign over the 6 m opening from the AI wing, on the AI side of the wall.
 *
 * Wider than the others so its question sets in one row. Its plate hangs in the 1.0 m
 * of wall between the opening's 5.0 m head and the AI wing's solid 6.0 m ceiling, and
 * the standard two-row plate is 1.16 m tall: at the default rise it spanned 4.92 to
 * 6.08, 8 cm into that ceiling (audit-3). "Why does working code become
 * unmanageable?" is 42 characters, 5.91 m at 0.22; a 6.4 m plate leaves 6.04 m for
 * text, so the plate is the one-row 0.896 m and spans 5.05 to 5.95.
 */
export const SIGN = {
  wing: 'softwareArchitecture',
  size: SIZE,
  position: POSITION,
  entrance: { wall: 'west', offset: (SIZE.z - OPENING.width) / 2, width: OPENING.width, height: OPENING.height },
  width: 6.4,
};

/** The plaque at the head of the ramp. Exported for tests/presenters/TroikaWrap.test.js. */
export const DECK_PLAQUE = {
  title: 'Software Architecture',
  body: 'Both exhibits here are about structure you cannot see from inside: a '
    + 'thread whose whole purpose is to stop timing depending on rendering, and six '
    + 'objects whose responsibilities show in which of them never speak to each other.',
  width: 1.6,
};

/** Where the deck mesh's centre stands in the world. */
export const DECK_POSITION = Object.freeze({ x: DECK_CENTRE_X, y: DECK_Y - DECK_THICKNESS / 2, z: POSITION.z });

/**
 * The deck's box, on world-metre plan UVs like every room floor.
 *
 * `concreteFloor`'s repeat is per metre since ROOM_UVS went to 'metres' (1/3.0,
 * Materials.js), so on BoxGeometry's own 0..1 face UVs this 16 m deck showed a
 * third of one floor tile end to end: its mottling stretched to 48 m a tile,
 * over the 3 m tile of the hall floor right below it. Projected from its world
 * position (BoxUV.projectBoxUVs, as RoomBuilder does), its top samples the same
 * continuous field at the same scale as every other floor in the museum.
 */
export function deckGeometry() {
  const geometry = new THREE.BoxGeometry(DECK_WIDTH, DECK_THICKNESS, SIZE.z);
  geometry.setAttribute('uv', new THREE.BufferAttribute(projectBoxUVs(
    geometry.getAttribute('position'), geometry.getAttribute('normal'),
    { offset: DECK_POSITION, horizontal: 'plan' },
  ), 2));
  return geometry;
}

/**
 * The Software Architecture mezzanine — the museum's only vertical move.
 *
 * Every other wing is on one level. This one is upstairs, and that is the
 * argument rather than a flourish: the wing's subject is seeing a system from
 * above, noticing structure you could not see while inside it. A visitor who
 * walks the ramp and turns around at the railing has had the point made before
 * reading a word of it — the AI wing they just left is below them, framed by the
 * opening they came through.
 *
 * The room is double-height on its west side. The deck covers only the eastern
 * 7.5 m, so the remaining span is a gallery void: floor below, glass at the edge,
 * and a long sightline back west over the wings already walked.
 */
export async function buildSoftwareArchitecture({ rooms, materials, registry, ctx }) {
  const sector = new Sector({
    id: 'softwareArchitecture',
    bounds: {
      // y reaches to 10 rather than stopping at the ground floor's head height:
      // `sectorAt()` resolves the visitor's own position, and on the deck that
      // position is 3 m up. Bounding this sector to one storey would have
      // unloaded the wing from under the visitor standing in it.
      min: { x: 73.0, y: -1, z: -25 },
      max: { x: 92.0, y: 10.5, z: -7 },
    },
    lightPreset: 'architecture',
  });

  const room = rooms.room({
    id: 'softwareArchitecture',
    size: SIZE,
    position: POSITION,
    openings: [
      // Centred on the west wall, matching the opening cut into the AI wing's
      // east wall at the same world z, so the two rooms share one aperture. Tall
      // enough to see down through from the deck — see DECK_Y above.
      { wall: 'west', offset: (SIZE.z - OPENING.width) / 2, width: OPENING.width, height: OPENING.height },
      // East, on to the Gallery. 2.6 m tall so it passes *under* the deck rather
      // than through the slab a visitor is standing on: the deck's underside is at
      // 2.7 m, and the hall floor runs the full width beneath it.
      { wall: 'east', offset: (SIZE.z - 4) / 2, width: 4, height: 2.6 },
    ],
    floor: 'concrete',
    clerestory: true,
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
    const item = PHILOSOPHY.find((entry) => entry.wing === 'softwareArchitecture');
    const at = plinthPlacement({ size: SIZE, position: POSITION, entrance: { wall: 'west', offset: (SIZE.z - OPENING.width) / 2, width: OPENING.width, height: OPENING.height } });
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({ x: at.x, z: at.z, yaw: at.yaw, physics: ctx.physics });
    sector.add(plinth.group);
  }

  // --- the deck ---------------------------------------------------------------
  const deck = new THREE.Mesh(deckGeometry(), materials.get('concreteFloor'));
  deck.name = 'mezzanineDeck';
  deck.position.set(DECK_POSITION.x, DECK_POSITION.y, DECK_POSITION.z);
  deck.receiveShadow = true;
  deck.castShadow = true;
  sector.add(deck);
  // A cuboid, not a trimesh: the deck is a box, and a box collider is both
  // cheaper and more numerically stable under a kinematic character than a
  // twelve-triangle mesh of the same shape.
  // The collider's z centre is nudged 3 cm off the mesh's. Rapier's character
  // controller sinks a capsule about 10 cm when its centre lands exactly on a
  // cuboid collider's own centre plane, and the mesh is centred on z = -16 — a
  // round number that authored coordinates and teleports do land on exactly, even
  // if a walking float essentially never would. Moving the collider's centre to a
  // value nothing lands on costs 3 cm of overhang on a 16 m deck and removes the
  // case entirely.
  ctx.physics.addStaticCuboid({
    size: { x: DECK_WIDTH, y: DECK_THICKNESS, z: SIZE.z },
    position: { x: DECK_CENTRE_X, y: DECK_Y - DECK_THICKNESS / 2, z: POSITION.z - 0.03 },
  });

  // A nosing along the deck's lip. Without it the drop does not read: the deck and
  // the hall floor three metres below are the same concrete, lit by the same sun,
  // and from the railing the void looked like continuous floor — not a safe drop,
  // which the balustrade is for, but no drop at all. A hard contrasting edge is
  // also what real decks and stair treads carry, for the same reason.
  const nosing = new THREE.Mesh(
    new THREE.BoxGeometry(0.10, 0.035, SIZE.z),
    materials.get('blackSteel'),
  );
  nosing.position.set(DECK_WEST_X + 0.05, DECK_Y - 0.017, POSITION.z);
  nosing.castShadow = true;
  nosing.receiveShadow = true;
  sector.add(nosing);

  // The deck's underside, seen from the hall below, is the ceiling of that hall.
  // A soffit band along its west edge gives it an edge to read against rather
  // than a floating slab.
  const soffit = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.5, SIZE.z),
    materials.get('darkTrim'),
  );
  soffit.position.set(DECK_WEST_X + 0.12, DECK_Y - DECK_THICKNESS - 0.25, POSITION.z);
  soffit.castShadow = true;
  sector.add(soffit);

  // --- the ramp ---------------------------------------------------------------
  sector.add(rooms.ramp({
    from: { x: RAMP_FROM_X, y: 0, z: RAMP_Z },
    to: { x: DECK_WEST_X, y: RAMP_TO_Y, z: RAMP_Z },
    width: RAMP_WIDTH,
  }));

  // --- glass balustrades ------------------------------------------------------
  // Along the deck's open west edge, starting clear of where the ramp arrives so
  // the top of the ramp is not fenced off from the deck it leads to.
  const railFromZ = RAMP_SOUTH_Z + 0.2;
  const railLength = SOUTH_Z - railFromZ;
  const railCentreZ = (railFromZ + SOUTH_Z) / 2;
  sector.add(glassPanel({
    materials,
    size: { x: 0.04, y: BALUSTRADE_HEIGHT, z: railLength },
    position: { x: DECK_WEST_X + 0.02, y: DECK_Y + BALUSTRADE_HEIGHT / 2, z: railCentreZ },
    railAlong: 'z',
    physics: ctx.physics,
  }));

  // And along the ramp's open south side, sloped to match it. Without this the
  // ramp reads as a plank over a drop.
  const rampRail = glassPanel({
    materials,
    size: { x: RAMP_RAIL.length, y: BALUSTRADE_HEIGHT, z: 0.04 },
    position: RAMP_RAIL.centre,
    railAlong: 'x',
    rotationZ: RAMP_RAIL.pitch,
  });
  sector.add(rampRail);
  /**
   * The rail's collider is the pane's own box, pitched exactly as the pane is.
   *
   * It used to be an upright box spanning the whole rise (3.9 m tall, from the
   * hall floor to 1.1 m above the deck's edge), because `addStaticCuboid` only
   * took a yaw and a sloped box was not expressible. That stopped a visitor
   * walking off the side, but over the ramp's foot it stood 2.8 m above the top
   * of the glass, invisible and squarely in the camera's way; it was also the
   * only thing keeping visitors on the hall floor out from under the old open
   * slab. Now that `addStaticCuboid` takes a quaternion, the collider is the
   * pane it guards with, and the solid wedge below it (RoomBuilder.ramp) leaves
   * no space under the ramp to keep anyone out of.
   */
  ctx.physics.addStaticCuboid({
    size: { x: RAMP_RAIL.length, y: BALUSTRADE_HEIGHT, z: RAMP_RAIL.thickness },
    position: rampRail.position,
    rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), RAMP_RAIL.pitch),
  });

  // --- plaque, at the head of the ramp where the view opens up ---------------
  const plaque = new Plaque({ ...DECK_PLAQUE, materials });
  // Facing east, into the deck. Facing it west pointed it out over the void, so
  // every visitor on the deck read its mirrored back — which is exactly how it
  // looked the first time the mezzanine was walked.
  plaque.group.position.set(DECK_WEST_X + 0.35, DECK_Y + 1.45, -19.2);
  plaque.group.rotation.y = Math.PI / 2 - Math.PI * 0.08;
  sector.add(plaque.group);

  // --- exhibits, on the deck --------------------------------------------------
  const musicBox = new MusicBoxExhibit({
    position: { x: DECK_CENTRE_X, y: DECK_Y, z: NORTH_Z + 1.0 },
    facing: 1,
  });
  await musicBox.build(ctx);
  registry.register(musicBox);
  sector.addExhibit(musicBox);

  // Facing north, across the deck from the Music Box, so the two share the
  // mezzanine without either standing in the other's framed shot.
  const blackjack = new BlackjackArchitectureExhibit({
    position: { x: DECK_CENTRE_X, y: DECK_Y, z: SOUTH_Z - 0.9 },
    facing: -1,
  });
  await blackjack.build(ctx);
  registry.register(blackjack);
  sector.addExhibit(blackjack);

  // Over the ramp, so it climbs with the visitor.
  sector.addInstallation(new WallWord({
    word: 'Build',
    line: 'Upstairs six classes play a hand of cards, and some of them never speak to each other. That is what keeps a program easy to change.',
    width: 5.6,
    at: { x: 76, y: 7.7, z: NORTH_Z + 0.19 },
  }));

  return { sector, exhibits: [musicBox, blackjack] };
}

/**
 * A pane of glass with an aluminium cap rail. Kept local to this file because
 * the mezzanine is the only place in the museum with a drop to guard — if a
 * second one ever appears, this is the thing to lift into RoomBuilder.
 */
function glassPanel({ materials, size, position, railAlong, physics, rotationZ = 0 }) {
  const group = new THREE.Group();
  group.name = 'balustrade';

  const pane = new THREE.Mesh(
    new THREE.BoxGeometry(size.x, size.y, size.z),
    materials.get('glass'),
  );
  group.add(pane);

  const capThickness = 0.05;
  const cap = new THREE.Mesh(
    new THREE.BoxGeometry(
      railAlong === 'x' ? size.x : capThickness,
      capThickness,
      railAlong === 'z' ? size.z : capThickness,
    ),
    materials.get('blackSteel'),
  );
  cap.position.y = size.y / 2 + capThickness / 2;
  cap.castShadow = true;
  group.add(cap);

  group.position.set(position.x, position.y, position.z);
  if (rotationZ) group.rotation.z = rotationZ;

  /**
   * A collider, which this did not have.
   *
   * The balustrade was built so the drop "reads as safe rather than as a missing
   * floor" and, being visual only, made it read as safe while not being safe:
   * verified by walking west off the 3 m deck straight through the glass. A pane
   * you can walk through is worse than no pane, because it invites the mistake.
   *
   * The pane's own box, not the cap rail's — the rail is a trim detail and a
   * visitor leaning on the glass should stop at the glass.
   */
  if (physics) {
    physics.addStaticCuboid({
      size: { x: Math.max(size.x, 0.08), y: size.y, z: Math.max(size.z, 0.08) },
      position,
    });
  }
  return group;
}
