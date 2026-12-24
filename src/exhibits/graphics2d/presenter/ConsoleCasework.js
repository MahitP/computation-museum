import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  KIT, engageStrip, frame, roundedBox, roundedPanel, chamferedSlab, releaseGeometry,
} from '../../../world/build/Kit.js';
import { caseworkPlinth, disposeCasework } from '../../helloWorld/presenter/casework.js';

/**
 * The console casework the eight wall consoles share (Graphics2D, Layout Solver,
 * Gesture Machine, Music Box, Blackjack Architecture, Tic-Tac-Toe, Blackjack,
 * Telemetry), so they read as one family with the Hello World pedestal
 * (DOCS/KIT.md, the casework exemplar). Kept here, beside the first console that
 * used it, rather than in Kit.js, which is shared; it is a candidate to lift.
 *
 * Every function wears library materials and kit or casework geometry, so a
 * presenter's `dispose` releases it all with one `disposeParts` per part.
 */

/** Releases kit references and merged casework under `root` (safe twice). */
export const disposeParts = disposeCasework;

/**
 * A console plinth: the Hello World family's casework (helloWorld/presenter/
 * casework.js: walnut, or cast concrete, with a reveal on a recessed toe-kick,
 * under a graphite deck on its shadow gap), tagged as the apparatus footprint.
 * `width` x `height` x `depth` is the deck's outer size and the group's, base
 * on y = 0, centred, so the footprint is the box the plain plinth was.
 * `userData.front` is the body's front face (z), `userData.top` the deck's top.
 */
export function consolePlinth(materials, { width, depth, height, material = 'walnut' }) {
  const plinth = caseworkPlinth(materials, { width, depth, height, material });
  plinth.userData.footprint = true;
  return plinth;
}

/**
 * Slim black-steel posts, `width` x `depth` in plan, from y0 to y1 at each x
 * in `xs`, at depth z: what a board standing over a deck is carried on. One
 * mesh, merged (one draw call however many posts), released by `disposeParts`.
 */
export function posts(materials, { xs, y0, y1, z, width = 0.03, depth = 0.02 }) {
  const h = y1 - y0;
  const moved = xs.map((x) => {
    const kit = roundedBox(width, h, depth, KIT.radius.small);
    const g = kit.clone().translate(x, y0 + h / 2, z);
    g.userData = {};
    releaseGeometry(kit);
    return g;
  });
  const geometry = mergeGeometries(moved);
  for (const g of moved) g.dispose();
  // disposeCasework disposes geometry marked so: it is this mesh's alone.
  geometry.userData.casework = true;
  const mesh = new THREE.Mesh(geometry, materials.get('blackSteel'));
  mesh.name = 'posts';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Seats `plate` (an EngagePlate `width` wide) in a machined brass strip on a
 * body front at z `front`, its centre at (x, y). The plate's face sits 1 mm
 * behind the bezel's, its back in the recess. Returns the strip, unparented.
 */
export function seatEngagePlate(materials, plate, { width, y, front, x = 0 }) {
  const strip = engageStrip(materials, { width, height: 0.1 });
  strip.position.set(x, y, front);
  plate.group.position.set(x, y, front + strip.userData.plateZ);
  return strip;
}

/**
 * A framed board: a black-steel body `width` x `height` x `depth` with a
 * `rim`-wide steel surround, and inside it a matte graphite inset recessed
 * `recess` behind the rim's front. Displays, pixel grids and card layouts
 * stand on it the way the lectern's text stands on its inset. Centred; faces
 * +z. `userData.face` is the inset's front (z) in the group's frame.
 */
export function framedPanel(materials, {
  width, height, depth = 0.05, rim = 0.022, recess = 0.006, radius = KIT.radius.sign, inset = 'graphite',
}) {
  const group = new THREE.Group();
  group.name = 'framedPanel';
  const bodyDepth = depth - recess;
  const body = new THREE.Mesh(roundedBox(width, height, bodyDepth, radius), materials.get('blackSteel'));
  body.name = 'panelBody';
  body.position.z = -depth / 2 + bodyDepth / 2;
  const ring = new THREE.Mesh(frame(width, height, recess + 0.001, rim, radius), materials.get('blackSteel'));
  ring.name = 'panelRim';
  ring.position.z = depth / 2 - (recess + 0.001) / 2;
  const face = new THREE.Mesh(
    roundedPanel(width - rim * 2 + 0.002, height - rim * 2 + 0.002, 0.002, Math.max(0.001, radius - rim), 0.0005),
    materials.get(inset),
  );
  face.name = 'panelInset';
  face.position.z = -depth / 2 + bodyDepth + 0.001;
  body.castShadow = true;
  for (const m of [body, ring, face]) m.receiveShadow = true;
  group.add(body, ring, face);
  group.userData.face = face.position.z + 0.001;
  return group;
}

/**
 * A title plate: a radiused graphite sign `width` x `height`, `depth` thick,
 * the title's dark ground (it stood on bare concrete at 1.25:1, audit-7).
 * One mesh, so its geometry is the box the contrast tests measure.
 */
export function titlePlate(materials, { width, height, depth = 0.03 }) {
  const strip = new THREE.Mesh(roundedPanel(width, height, depth, KIT.radius.sign, 0.004), materials.get('graphite'));
  strip.name = 'titleStrip';
  strip.receiveShadow = true;
  return strip;
}

/**
 * A pixel or tile for an InstancedMesh: a `size` square, `depth` deep, its
 * front and back edges chamfered `chamfer`, standing on z (the kit's slab is
 * laid flat, so each instance's matrix turns it up: see `CELL_UP`). About 30
 * triangles, so a 560-cell grid stays cheap where a rounded box would not.
 */
export function cellGeometry(size, depth, chamfer = 0.002) {
  return chamferedSlab(size, depth, size, chamfer);
}

/** The rotation that stands a `cellGeometry` up, its thickness along +z. */
export const CELL_UP = new THREE.Matrix4().makeRotationX(Math.PI / 2);
