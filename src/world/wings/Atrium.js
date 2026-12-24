import { WallWord, WALL_INK } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import * as THREE from 'three';
import { Sector } from '../Sector.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { createText, disposeText, TYPE_SCALE } from '../../ui3d/DiegeticText.js';
import { onTouch } from '../../core/ShellGate.js';
import { ControlsMonolith } from '../../ui3d/ControlsMonolith.js';
import { INK, signBox } from '../../ui3d/SignKit.js';
import { PROP_GROUPS } from '../../core/Physics.js';
import { HelloWorldPedestal } from '../../exhibits/helloWorld/presenter/HelloWorldPedestal.js';

/** The atrium's room: Foundations' sign hangs on its north wall. */
export const ROOM = { size: { x: 24, y: 7.5, z: 18 }, position: { x: 0, y: 0, z: 0 } };

/**
 * The north wall, painted the front page's marigold and set the way its first screen
 * is: the name in three lines, large and flush left, and Mahit's own line across from
 * it. The name goes east of the door because the roofless view (world/cutaway.js) looks
 * over the west wall, which hides that end of this one.
 */
export const NORTH_WALL = Object.freeze({
  title: Object.freeze({ x: 3.7, y: 6.6, width: 7.6, text: 'The\nComputation\nMuseum' }),
  quote: Object.freeze({ x: -11.2, y: 6.4, width: 7.4, size: 0.52 }),
});

/** The plaque beside the pedestal. Exported for tests/presenters/TroikaWrap.test.js. */
export const ORIGIN_PLAQUE = {
  title: 'The Origin',
  body: 'The first program. It does not print from main — it builds an object '
    + 'and prints from the constructor.',
  width: 1.35,
};

/** The controls monolith's rows, in the order a visitor needs them. */
export const ATRIUM_CONTROLS = Object.freeze([
  { keys: '[W][A][S][D]', action: 'walk' },
  { keys: '[,]  [.]', action: 'turn, or the mouse' },
  { keys: '[SHIFT]', action: 'run' },
  { keys: '[E]', action: 'use an exhibit' },
  { keys: '[ESC]', action: 'menu / step back' },
  { keys: '[M]', action: 'sound on / off' },
  { keys: '[G]', action: 'map and tour' },
]);

/** The same board for a visitor on a phone or a tablet (ui/TouchControls.js). */
export const ATRIUM_TOUCH_CONTROLS = Object.freeze([
  { keys: '[STICK]', action: 'walk, all the way to run' },
  { keys: '[DRAG]', action: 'look around' },
  { keys: '[USE]', action: 'use an exhibit' },
  { keys: '[PINCH]', action: 'see an exhibit closer' },
  { keys: '[MAP]', action: 'go to any room' },
]);

/**
 * The atrium holds one object.
 *
 * No wall text, no navigation, no introduction beyond a quoted bio and a single
 * plaque. The pedestal is the opening statement and it needs no help.
 */
export async function buildAtrium({ rooms, materials, registry, ctx }) {
  const sector = new Sector({
    id: 'atrium',
    bounds: { min: { x: -13, y: -1, z: -10 }, max: { x: 13, y: 9, z: 10 } },
    lightPreset: 'atrium',
  });

  const room = rooms.room({
    id: 'atrium',
    size: ROOM.size,
    position: ROOM.position,
    openings: [
      { wall: 'north', offset: 10, width: 4, height: 3.2 },
      // West into the Archive. The plan sites that room as a branch off the atrium
      // rather than at the end of the enfilade, so a visitor can meet the body of
      // work before touring it. The Archive's east wall shares this plane exactly.
      { wall: 'west', offset: (18 - 4) / 2, width: 4, height: 3.2 },
    ],
    clerestory: true,
    floor: 'concrete',
    paint: { north: PAINT.marigold },
  });
  sector.add(room.group);

  /**
   * The wall texts built straight into this room, in one group whose `dispose` the
   * sector's teardown sweep calls (parents before children), so they leave the
   * culler's live set with the room. Same reason and same shape as the Archive's.
   */
  const owned = [];
  const texts = new THREE.Group();
  texts.name = 'atrium:texts';
  texts.dispose = () => { for (const t of owned.splice(0)) disposeText(t); };
  sector.add(texts);
  const wallText = (options) => {
    const t = createText(options);
    owned.push(t);
    texts.add(t);
    return t;
  };

  // The wall's inner face is at z -8.825, and its paint 6 mm proud of that.
  const WALL_FACE_Z = -8.81;
  const { title, quote } = NORTH_WALL;
  sector.addInstallation(new WallWord({
    word: title.text,
    line: 'Sixteen exhibits that run real, tested code. Built by Mahit Pulavarthi.',
    width: title.width,
    at: { x: title.x, y: title.y, z: WALL_FACE_Z },
  }));
  wallText({
    text: '\u201cMaking computers do things, one commit at a time...\u201d',
    size: quote.size,
    color: WALL_INK.dark,
    letterSpacing: -0.03,
    lineHeight: 1.12,
    maxWidth: quote.width,
  }).position.set(quote.x, quote.y, WALL_FACE_Z);

  const plaque = new Plaque({ ...ORIGIN_PLAQUE, materials });
  plaque.group.position.set(3.2, 1.5, -8.75);
  sector.add(plaque.group);

  const pedestal = new HelloWorldPedestal({ position: { x: 0, y: 0, z: -2.0 } });
  await pedestal.build(ctx);
  registry.register(pedestal);
  sector.addExhibit(pedestal);

  /**
   * The controls, taught next to where the visitor lands rather than on a wall.
   *
   * `[E]` comes after the movement keys on purpose: it is the only one that does
   * nothing until you are standing at an exhibit, and putting it above walking would
   * invite a visitor to press it in an empty room and conclude nothing works. `[ESC]`
   * and the rest follow, being about the session rather than the room.
   */
  const controls = new ControlsMonolith({
    title: 'CONTROLS',
    rows: onTouch() ? ATRIUM_TOUCH_CONTROLS : ATRIUM_CONTROLS,
    width: 2.6,
    materials,
  });
  // Well left of the spawn and turned in toward it: the first instructions are on
  // screen now (ui/Guide.js), so this is the reference to walk over to, and the
  // opening view is the room.
  const CONTROLS_AT = { x: -7.4, z: -0.6, yaw: 0.8, height: 1.62 };
  controls.place({ x: CONTROLS_AT.x, y: 0, z: CONTROLS_AT.z, yaw: CONTROLS_AT.yaw, height: CONTROLS_AT.height });
  sector.add(controls.group);

  /**
   * The monolith stops the visitor (it had no collider, so the body walked
   * straight through it) but not the camera: it is a PROP, which the
   * follow camera's casts ignore, so the arm does not snap in each time the
   * slab's edge crosses the sightline from the spawn. Floor to the slab's top,
   * which grows with its rows; 0.35 m deep around a 0.09 m slab on a 0.16 m
   * post, so the body stops short of the text on its face.
   */
  const controlsTop = CONTROLS_AT.height + controls.height / 2;
  ctx.physics.addStaticCuboid({
    size: { x: controls.width, y: controlsTop, z: 0.35 },
    position: { x: CONTROLS_AT.x, y: controlsTop / 2, z: CONTROLS_AT.z },
    rotationY: CONTROLS_AT.yaw,
    groups: PROP_GROUPS,
  });

  // The spawn ring stays — it marks where you are. What it lacked was any hint of
  // where to go: the audit found nothing in the atrium suggesting a direction, and
  // the only way out is the doorway in the north wall.
  const inlay = new THREE.Mesh(
    new THREE.RingGeometry(1.56, 1.6, 96),
    materials.get('brass'),
  );
  inlay.rotation.x = -Math.PI / 2;
  inlay.position.set(0, 0.012, 3.5);
  inlay.name = 'wayfindingInlay';
  sector.add(inlay);

  /**
   * A guide strip from the spawn to the doorway.
   *
   * North, not east. The wings do run east from Foundations onward, and the revamp
   * plan said "east" — but the atrium's only opening is in its *north* wall at
   * x = -2..2, and Foundations lies beyond it. Checked against the room definition
   * rather than assumed.
   */
  const guide = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.014, 5.4),
    materials.get('brass'),
  );
  guide.position.set(0, 0.012, -0.7);
  sector.add(guide);

  for (let i = 0; i < 3; i += 1) {
    for (const side of [-1, 1]) {
      const barb = new THREE.Mesh(
        new THREE.BoxGeometry(0.04, 0.014, 0.5),
        materials.get('brass'),
      );
      barb.position.set(side * 0.14, 0.012, 0.9 - i * 1.9);
      barb.rotation.y = side * 0.6;
      sector.add(barb);
    }
  }

  /**
   * The FOUNDATIONS lintel used to be built here by hand. It now comes from the
   * shared `wingMarker`, owned by the Foundations wing itself, because that wing's
   * south wall *is* this atrium's north wall — the two signs were landing 0.1 m apart
   * on the same plane. One mechanism for all eight wings also means the sign says what
   * the wing is *about* ("How does a machine read what you wrote?") rather than only
   * naming it, which is the whole point of the re-framing.
   *
   * The floor guide and its chevrons stay: they are shape rather than text, and a
   * tapering line of them reads as direction at any size.
   */

  /**
   * The same sign over the west door, or the Archive does not exist.
   *
   * A branch room is only a branch if a visitor knows it is there. The north door
   * has a name over it and the floor guide pointing at it; without a matching sign
   * the west opening is an anonymous gap that most people would walk straight past
   * on their way to the exhibits — which would waste the one room in the building
   * that is about the person rather than the code.
   */
  const WEST_FACE_X = -12 + 0.21;
  const archiveSign = signBox(materials, { width: 2.7, height: 0.62, name: 'archiveSign' });
  archiveSign.position.set(WEST_FACE_X, 3.6, 0);
  archiveSign.rotation.y = Math.PI / 2;
  sector.add(archiveSign);

  const archiveLintel = wallText({
    text: 'The Archive', size: 0.3, color: INK.title, anchorX: 'center', anchorY: 'middle',
  });
  archiveLintel.position.set(WEST_FACE_X + archiveSign.userData.faceZ, 3.6, 0);
  archiveLintel.rotation.y = Math.PI / 2;

  return { sector, exhibits: [pedestal] };
}
