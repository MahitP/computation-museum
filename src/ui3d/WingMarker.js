import * as THREE from 'three';
import { createText, disposeText, FONT } from './DiegeticText.js';
import { wrapRowsSans, blockWidth, interAdvance } from './TextMetrics.js';
import { WING_IDENTITIES } from '../world/wingIdentities.js';
import { KIT, roundedBox, disposePart } from '../world/build/Kit.js';
import { INK, signBox, hairline } from './SignKit.js';

/**
 * The sign above a wing's doorway, carrying the question that wing answers.
 *
 * ## Which face it goes on, and why that is the whole point
 *
 * On the **outer** face of the entrance wall — the side a visitor is standing on
 * *before* they walk in. A sign inside the room it names is a label; a sign you read on
 * approach is a reason to keep walking. The atrium's FOUNDATIONS lintel established
 * this by accident and it was the right accident.
 *
 * Because the museum's rooms abut wall-plane to wall-plane, a wing's entrance wall is
 * also the previous wing's exit wall, so the sign lands in the previous room's space.
 * That is correct and intentional: wing N owns the sign that names wing N, and portal
 * culling keeps it drawn because neighbours render.
 *
 * ## Sized from the same measured constant as everything else
 *
 * Cap height runs at about `673 * size / distance` for this camera. These are read
 * while walking up to a doorway, roughly 6 to 12 m out: the question at 0.2 is about
 * 17 px at 8 m, and the topic line at 0.075 about 6 px — deliberately below the
 * reading floor at that range, so it resolves as you arrive rather than competing
 * with the question from across the room.
 *
 * ## How it is built (BRIEF.md, "Wing sign")
 *
 * The signage family's steel box (SignKit.signBox), slim and long: a 12 mm folded
 * black-steel tray round a graphite face, held 15 mm off the wall on two short
 * brackets so it casts its own shadow line. The question in Inter, the topic under a
 * hairline as small tracked caps. The box is as long as its text needs, never the
 * old full 5.6 m, so it reads as a sign over a door rather than a band across a wall.
 */
const PLATE_DEPTH = 0.05;
const WALL_FACE_INSET = 0.215;
/** The wall's face behind the sign, from its centre: half a 0.35 m wall. */
const WALL_HALF = 0.175;
const LINE_HEIGHT = 1.15;
/** The widest a sign may be, and the default that every wing still passes. */
export const MARKER_WIDTH = 5.6;
/** Left and right of the text, inside the plate. */
const SIDE_MARGIN = 0.3;
const QUESTION = { size: 0.2, spacing: -0.005 };
const TOPIC = { size: 0.075, spacing: 0.16 };
/** Plate top to the question's first line. */
const TOP_MARGIN = 0.15;
/** Question's last line to the hairline, the hairline to the topic's top. */
const RULE_GAP = 0.07;
const RULE = Object.freeze({ width: 0.5, height: 0.006 });
/** Topic line's top to the plate's bottom edge. */
const TOPIC_BAND = 0.075 * LINE_HEIGHT + 0.15;

/**
 * Pure: the plate's size for a question, and where its texts sit.
 *
 * The plate was a constant 5.6 m long and as tall as two rows of question, then one
 * row shorter for a one-row question: that is what lets the Software Architecture
 * sign fit the 1.0 m of wall between its 5.0 m opening and the AI wing's 6.0 m
 * ceiling, where a 1.16 m plate poked 8 cm into the ceiling (audit-3). Now it is also
 * only as long as its longest line plus the side margins, up to `width`, so a sign is
 * a sign rather than a band; and set in Inter it is shorter again (0.69 m for one
 * row). Rows are troika's own wrap replayed on Inter (`wrapRowsSans`, never short).
 */
export function markerLayout({ question, topic = '', width = MARKER_WIDTH }) {
  const maxText = width - SIDE_MARGIN * 2;
  const rows = wrapRowsSans(question, maxText, QUESTION.size, QUESTION.spacing);
  const sans = { advanceOf: interAdvance };
  const longest = Math.max(
    blockWidth(question, { maxWidth: maxText, size: QUESTION.size, letterSpacing: QUESTION.spacing, ...sans }),
    blockWidth(String(topic).toUpperCase(), { size: TOPIC.size, letterSpacing: TOPIC.spacing, ...sans }),
  );
  // The question's measured width errs long (no kerning), so this never clips.
  const textWidth = Math.min(maxText, longest);
  const plateWidth = Math.min(width, textWidth + SIDE_MARGIN * 2);
  const questionHeight = rows * QUESTION.size * LINE_HEIGHT;
  const height = TOP_MARGIN + questionHeight + RULE_GAP * 2 + RULE.height + TOPIC_BAND;
  const questionY = height / 2 - TOP_MARGIN;
  const ruleY = questionY - questionHeight - RULE_GAP - RULE.height / 2;
  return {
    width: plateWidth,
    height,
    rows,
    textWidth: maxText,
    questionY,
    ruleY,
    topicY: -height / 2 + TOPIC_BAND,
  };
}

/**
 * Pure: where a wing's sign sits, given the room and which opening is its entrance.
 *
 * Returns a world position plus the yaw that turns the text to face an approaching
 * visitor. Separated out because it is the part that silently produces a sign inside a
 * wall — the failure mode that put three briefing lecterns through a south wall in R2,
 * and that a screenshot only catches if you happen to look at the right room.
 *
 * `offset` follows `RoomBuilder`'s convention: distance along the wall from its start,
 * where a west or east wall runs along z and a north or south wall runs along x.
 *
 * Two per-wing overrides, because one height above the door does not suit every
 * doorway (audit-3):
 *  - `rise`, the plate centre's height above the opening. The Gallery's 2.6 m door
 *    opens under the Software Architecture deck (slab 2.7 to 3.0), and at the default
 *    0.5 its plate spanned 2.52 to 3.68: an 18 cm dark strip under the deck from the
 *    floor, and 0.68 m of plate standing out of the deck from above, question cut.
 *  - `face`, which side of the wall: `'outer'` (the default, read on approach) or
 *    `'inner'`, inside the room it names, for a doorway whose outer face is taken.
 */
export function markerPlacement({ size, position, entrance, rise = 0.5, face = 'outer' }) {
  if (face !== 'outer' && face !== 'inner') {
    throw new Error(`markerPlacement: unknown face "${face}"`);
  }
  const half = { x: size.x / 2, z: size.z / 2 };
  const y = entrance.height + rise;
  const centre = (start) => start + entrance.offset + entrance.width / 2;
  // Outer: out of the room, facing out. Inner: into the room, facing in.
  const out = face === 'outer' ? 1 : -1;
  const turn = face === 'outer' ? 0 : Math.PI;

  switch (entrance.wall) {
    case 'west': return {
      x: position.x - half.x - WALL_FACE_INSET * out,
      y,
      z: centre(position.z - half.z),
      yaw: -Math.PI / 2 + turn,
    };
    case 'east': return {
      x: position.x + half.x + WALL_FACE_INSET * out,
      y,
      z: centre(position.z - half.z),
      yaw: Math.PI / 2 - turn,
    };
    case 'south': return {
      x: centre(position.x - half.x),
      y,
      z: position.z + half.z + WALL_FACE_INSET * out,
      yaw: 0 + turn,
    };
    case 'north': return {
      x: centre(position.x - half.x),
      y,
      z: position.z - half.z - WALL_FACE_INSET * out,
      yaw: Math.PI - turn,
    };
    default:
      throw new Error(`markerPlacement: unknown wall "${entrance.wall}"`);
  }
}

/**
 * Pure: the sign's plate as a world-space box, `{ min, max }`, plus `facing`, the unit
 * floor-plan direction its text faces. What a test needs to check a sign against the
 * slabs and ceilings around it without building one.
 */
export function markerBox({
  wing, size, position, entrance, rise, face, width = MARKER_WIDTH,
}) {
  const identity = WING_IDENTITIES[wing];
  if (!identity) throw new Error(`markerBox: no identity for wing "${wing}"`);
  const laid = markerLayout({ question: identity.question, topic: identity.topic, width });
  const at = markerPlacement({ size, position, entrance, rise, face });
  const alongX = entrance.wall === 'north' || entrance.wall === 'south';
  const half = {
    x: alongX ? laid.width / 2 : PLATE_DEPTH / 2,
    y: laid.height / 2,
    z: alongX ? PLATE_DEPTH / 2 : laid.width / 2,
  };
  return {
    min: { x: at.x - half.x, y: at.y - half.y, z: at.z - half.z },
    max: { x: at.x + half.x, y: at.y + half.y, z: at.z + half.z },
    facing: { x: Math.round(Math.sin(at.yaw)), z: Math.round(Math.cos(at.yaw)) },
  };
}

/**
 * Builds the sign for one wing. Returns `{ group, dispose, height }` so a wing can
 * `sector.add` it.
 *
 * Throws on an unknown wing id rather than rendering an empty plate — a wing with no
 * identity is a wing a visitor cannot navigate, and silence is the wrong failure.
 */
export function wingMarker({
  wing, size, position, entrance, materials, rise, face, width = MARKER_WIDTH,
}) {
  const identity = WING_IDENTITIES[wing];
  if (!identity) throw new Error(`wingMarker: no identity for wing "${wing}"`);

  const group = new THREE.Group();
  group.name = `wingMarker:${wing}`;

  const laid = markerLayout({ question: identity.question, topic: identity.topic, width });
  const box = signBox(materials, { width: laid.width, height: laid.height, depth: PLATE_DEPTH, name: 'wingSign' });
  group.add(box);
  const faceZ = box.userData.faceZ;

  // Two short black-steel brackets from the box's back to the wall, so it hangs
  // in its own shadow line rather than floating or sitting on the plaster.
  const reach = WALL_FACE_INSET - PLATE_DEPTH / 2 - WALL_HALF;
  for (const side of [-1, 1]) {
    const bracket = new THREE.Mesh(roundedBox(0.05, 0.16, reach + 0.004, KIT.radius.small), materials.get('blackSteel'));
    bracket.name = 'wingSignBracket';
    bracket.position.set(side * (laid.width / 2 - 0.45), 0, -PLATE_DEPTH / 2 - reach / 2 + 0.002);
    group.add(bracket);
  }

  const question = createText({
    font: FONT.sans,
    text: identity.question,
    size: QUESTION.size,
    color: INK.title,
    letterSpacing: QUESTION.spacing,
    lineHeight: LINE_HEIGHT,
    maxWidth: laid.textWidth,
    anchorX: 'center',
    anchorY: 'top',
    // anchorX centres the *block*; without this a wrapped second line still
    // left-aligns inside it, which reads as a layout mistake.
    textAlign: 'center',
  });
  question.position.set(0, laid.questionY, faceZ);
  group.add(question);

  const rule = hairline(materials, { width: RULE.width, height: RULE.height, name: 'wingSignRule' });
  rule.position.set(0, laid.ruleY, box.userData.insetFront + 0.00075);
  group.add(rule);

  const topic = createText({
    font: FONT.sans,
    text: identity.topic.toUpperCase(),
    size: TOPIC.size,
    color: INK.caption,
    letterSpacing: TOPIC.spacing,
    lineHeight: LINE_HEIGHT,
    maxWidth: laid.textWidth,
    anchorX: 'center',
    anchorY: 'top',
    textAlign: 'center',
  });
  topic.position.set(0, laid.topicY, faceZ);
  group.add(topic);

  const place = markerPlacement({ size, position, entrance, rise, face });
  group.position.set(place.x, place.y, place.z);
  group.rotation.y = place.yaw;

  /**
   * Its two texts through `disposeText`, so they leave the distance culler's live set,
   * and its kit geometry (`disposePart`, reference-counted). There was no dispose at all: a sector's teardown sweep
   * freed the geometry but left both texts in the live set, measured every few frames
   * after they were gone. The sweep calls `dispose()` on every node it visits, parents
   * before children, so hanging this on the group is what makes it reachable.
   */
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    disposeText(question);
    disposeText(topic);
    disposePart(group);
  };
  group.dispose = dispose;

  return { group, dispose, height: laid.height, width: laid.width };
}
