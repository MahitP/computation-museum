import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  KIT, roundedBox, discPlate, lever, releaseGeometry, disposePart, engageStrip,
} from '../../../world/build/Kit.js';
import { PALETTE } from '../../../world/build/Materials.js';

/**
 * The exhibit casework family (BRIEF.md, "Casework system"): one plinth that
 * Hello World and the seven Foundations, Algorithms, Data Structures and
 * Graphics consoles beside it are all built on, so they read as one maker's
 * work. Kit.plinth + Kit.deckTop, with two things the kit's plinth lacks:
 *
 * - a reveal: a 6 mm shadow line round the body a hand's width under the
 *   deck, so the body reads as an apron rail over a carcass and its 18 mm
 *   radius catches light four times instead of twice;
 * - merging: the walnut pieces are one geometry and the black pieces (toe-kick,
 *   reveal core, deck spacer) another, so the whole plinth is three draw
 *   calls (body, black, deck) however many pieces it has.
 *
 * Built here because Kit.js is shared and frozen during the overhaul; a
 * candidate for Kit.js once it is open again.
 */
export const CASE = Object.freeze({
  /** Body edge radius: 18 mm, so the round reads from across a room. */
  radius: 0.018,
  /** The deck overhangs the body by this much all round. */
  overhang: 0.015,
  deck: 0.02,
  reveal: Object.freeze({ height: 0.006, depth: 0.006, below: 0.11 }),
});

/** Clones of kit geometries, each moved to (x, y, z), merged into one; the kit references are given back. */
function merge(pieces) {
  const moved = pieces.map(([g, x, y, z]) => {
    const c = g.clone();
    c.userData = {};
    return c.translate(x, y, z);
  });
  const out = mergeGeometries(moved);
  for (const c of moved) c.dispose();
  for (const [g] of pieces) releaseGeometry(g);
  out.computeBoundingBox();
  out.userData.casework = true;
  return out;
}

function mesh(geometry, material, name, cast) {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/**
 * A casework plinth `width` x `height` x `depth` outer (the deck's edge),
 * base on y = 0, centred in x and z: a recessed toe-kick, a `material` body
 * (walnut, or concrete) set `CASE.overhang` in under a `deck` top on its 4 mm
 * shadow gap, and the reveal `reveal` metres under the deck (0 for none, on
 * a body too short for one). `deck: null` leaves the deck off: the body then
 * runs to `height`, for an apparatus that carries its own top (the maze
 * table's bed, the 2048 cabinet's deck).
 *
 * Returns a Group named 'plinth' with meshes 'plinthBody', 'toeKick' (every
 * black piece) and 'deck'. Its solid bounds are exactly the outer size, so
 * tag it `userData.footprint = true`. `userData.top` is the deck's top,
 * `userData.front` the body's front face (z), where an engage strip mounts.
 */
export function caseworkPlinth(materials, {
  width, depth, height, material = 'walnut', deck = 'graphite', deckThickness = CASE.deck,
  overhang = CASE.overhang, radius = CASE.radius, reveal = CASE.reveal.below,
}) {
  const bw = width - overhang * 2;
  const bd = depth - overhang * 2;
  const kick = KIT.toeKick.height;
  const inset = KIT.toeKick.inset;
  const bodyTop = deck ? height - deckThickness - KIT.gap : height;
  const r = Math.min(radius, bw / 4, bd / 4);

  const wood = [];
  const black = [[roundedBox(bw - inset * 2, kick, bd - inset * 2, 0.002), 0, kick / 2, 0]];
  const revealY = bodyTop - reveal;
  if (reveal > 0 && revealY - kick > 0.15) {
    const h = CASE.reveal.height;
    const lower = revealY - h / 2 - kick;
    const upper = bodyTop - (revealY + h / 2);
    wood.push([roundedBox(bw, lower, bd, r), 0, kick + lower / 2, 0]);
    wood.push([roundedBox(bw, upper, bd, Math.min(r, upper / 2.5)), 0, bodyTop - upper / 2, 0]);
    // The dark core seen in the reveal, reaching into both pieces past their rounds.
    const d = CASE.reveal.depth;
    black.push([roundedBox(bw - d * 2, h + r * 2, bd - d * 2, 0.001), 0, revealY, 0]);
  } else {
    const h = bodyTop - kick;
    wood.push([roundedBox(bw, h, bd, r), 0, kick + h / 2, 0]);
  }
  if (deck) black.push([roundedBox(bw - 0.024, KIT.gap + 0.002, bd - 0.024, 0.0005), 0, bodyTop + KIT.gap / 2, 0]);

  const group = new THREE.Group();
  group.name = 'plinth';
  group.add(
    mesh(merge(wood), materials.get(material), 'plinthBody', true),
    mesh(merge(black), materials.get('shadowGap'), 'toeKick', false),
  );
  if (deck) {
    const top = mesh(roundedBox(width, deckThickness, depth, KIT.radius.small * 2), materials.get(deck), 'deck', true);
    top.position.y = height - deckThickness / 2;
    group.add(top);
  }
  group.userData.top = height;
  group.userData.front = bd / 2;
  return group;
}

/**
 * A rounded tile for an unlit, instance-coloured InstancedMesh (the maze
 * floor, a board of state tiles). Light does not shade an unlit material, so
 * its bevel would not show; this bakes it in instead, as vertex colours the
 * instance colour is multiplied by: 1 on the flat top, falling to `side` on
 * the walls. The top, which carries the state colour, is drawn exactly as
 * before. Wear it with `vertexColors: true`. The geometry is the caller's
 * (a clone, not the kit's shared buffer); disposeCasework releases it.
 */
export function shadedTile(width, height, depth, radius, side = 0.55) {
  const shared = roundedBox(width, height, depth, radius);
  const g = shared.clone();
  releaseGeometry(shared);
  g.userData = { casework: true };
  const n = g.getAttribute('normal');
  const colors = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i += 1) {
    const up = Math.max(0, n.getY(i));
    colors.fill(side + (1 - side) * up * up, i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/**
 * Sets `plate` (an EngagePlate, 0.1 m tall) into a brass Kit.engageStrip on a
 * body front at z = `front`, centred at (`x`, `y`). Returns the strip, for the
 * caller to add to its group and dispose with its parts.
 */
export function seatEngagePlate(materials, plate, { width, x = 0, y, front }) {
  const strip = engageStrip(materials, { width, height: 0.1 });
  strip.position.set(x, y, front);
  plate.group.position.set(x, y, front + strip.userData.plateZ);
  return strip;
}

/**
 * The amber reset lever every tabletop apparatus carries: a ball-grip handle out of
 * a black-steel boss `radius` across, base on y = 0. Returns `{ base, material }`;
 * the material is the caller's own, since its glow pulses, and `disposeCasework(base)`
 * releases the rest.
 */
export function resetLever(materials, radius = 0.035) {
  const base = mesh(discPlate(radius, 0.02), materials.get('blackSteel'), 'resetLever', false);
  const material = new THREE.MeshStandardMaterial({
    color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.3,
  });
  const handle = mesh(lever(0.09, { radius: 0.006, ball: 0.015 }), material, 'resetHandle', false);
  handle.position.y = 0.018;
  handle.rotation.x = 0.35;
  base.add(handle);
  return { base, material };
}

/**
 * Releases what this module and the kit made under `root`: kit references
 * (Kit.disposePart) and the merged casework geometries, which belong to the
 * mesh wearing them. Safe to call twice.
 */
export function disposeCasework(root) {
  disposePart(root);
  root?.traverse?.((node) => {
    if (node.isMesh && node.geometry?.userData?.casework) node.geometry.dispose();
  });
}
