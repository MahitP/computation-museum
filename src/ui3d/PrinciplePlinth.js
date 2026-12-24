import * as THREE from 'three';
import { createText, disposeText } from './DiegeticText.js';
import { wrapRowsSans } from './TextMetrics.js';
import { SIGN, INK, signBox } from './SignKit.js';
import { plinth, roundedBox, disposePart } from '../world/build/Kit.js';

/**
 * A raked plinth carrying one engineering principle and the artefact that earns it.
 *
 * ## Why these moved out of the Archive
 *
 * All six stood in one row in the Archive, which made a corridor of aphorisms and
 * front-loaded the conclusions before a visitor had seen any of the evidence. A
 * principle read next to the thing that proves it is an argument; the same principle
 * read six-in-a-row in a side room is a poster.
 *
 * So each one now stands in the wing whose exhibits demonstrate it — "Measure it."
 * beside the hash table that was tested to 143,091 words, "Expect the unexpected."
 * beside the gesture recogniser that stops working when the lighting changes. Only
 * "Say which parts are yours." stays in the Archive, because its evidence is literally
 * the provenance ledger on that room's wall.
 *
 * ## Extracted rather than copied
 *
 * The Archive built these inline. Duplicating that into five wing files is how the five
 * hand-rolled control legends happened in M5, where the fifth was found only by
 * grepping for leftovers. One component, one definition, and the Archive uses it too.
 */
const PLINTH = Object.freeze({ w: 1.6, h: 0.95, d: 0.7 });
const RAKE = -0.9;
const FACET_HEIGHT = 0.66;
const FACET_DEPTH = 0.05;
const FACE_OFFSET = FACET_DEPTH / 2 - SIGN.insetRecess + SIGN.lift;
const PRINCIPLE_SIZE = 0.1;
const PRINCIPLE_TOP = 0.54;
const EVIDENCE_SIZE = 0.052;
const LINE = 1.18;
const PAD = 0.035;

export const PLINTH_SIZE = PLINTH;

/** Where the evidence text starts, below however many lines the principle took. */
export function evidenceTop(principle) {
  const lines = wrapRowsSans(principle, PLINTH.w - 0.18, PRINCIPLE_SIZE);
  return PRINCIPLE_TOP - lines * PRINCIPLE_SIZE * LINE - PAD;
}

export class PrinciplePlinth {
  /** @param item a `PHILOSOPHY` entry: `{ principle, evidence }`. */
  constructor({ item, materials }) {
    this.group = new THREE.Group();
    this.group.name = `plinth:${item.principle}`;
    this._texts = [];

    this.group.add(plinth(materials, { width: PLINTH.w, height: PLINTH.h, depth: PLINTH.d }));

    // The sign stands on the plinth's top, its foot near the front edge, on a
    // prop hidden behind it, so its weight is seen to be carried.
    const top = new THREE.Group();
    top.position.set(0, PLINTH.h + 0.05, 0.2);
    top.rotation.x = RAKE;
    const box = signBox(materials, { width: PLINTH.w, height: FACET_HEIGHT, depth: FACET_DEPTH, name: 'principleSign' });
    box.position.y = 0.28;
    top.add(box);
    const prop = new THREE.Mesh(roundedBox(0.5, 0.2, 0.12, 0.004), materials.get('blackSteel'));
    prop.name = 'principleProp';
    prop.position.set(0, PLINTH.h + 0.1, -0.04);
    prop.castShadow = true;
    this.group.add(prop);

    const principle = createText({
      text: item.principle,
      size: PRINCIPLE_SIZE,
      color: INK.title,
      lineHeight: LINE,
      maxWidth: PLINTH.w - 0.18,
      anchorX: 'center',
      anchorY: 'top',
      textAlign: 'center',
    });
    principle.position.set(0, PRINCIPLE_TOP, FACE_OFFSET);
    top.add(principle);
    this._texts.push(principle);

    const evidence = createText({
      text: item.evidence,
      size: EVIDENCE_SIZE,
      color: INK.body,
      lineHeight: LINE,
      maxWidth: PLINTH.w - 0.2,
      anchorX: 'center',
      anchorY: 'top',
      textAlign: 'center',
    });
    evidence.position.set(0, evidenceTop(item.principle), FACE_OFFSET);
    top.add(evidence);
    this._texts.push(evidence);

    this.group.add(top);

    // Sector.dispose sweeps its group calling `dispose()` on every node, parents
    // before children; nothing else ever disposes a wing's plinth, so without this its
    // two texts stayed in the culler's live set after the sector was gone.
    this.group.dispose = () => this.dispose();
  }

  /**
   * Stands the plinth and registers its collider.
   *
   * The size is spelled `{x, y, z}` explicitly. Handing `PLINTH`'s own `{w, h, d}`
   * straight to `addStaticCuboid` gave every collider `undefined / 2` half-extents,
   * which Rapier took as NaN and which corrupted the physics world for the rest of the
   * session — surfacing as `character.teleport` throwing a borrow error in a test for a
   * wing sixty metres away. `addStaticCuboid` now rejects a non-finite extent, but the
   * habit of naming axes is the actual fix.
   */
  place({ x, z, yaw = 0, physics = null }) {
    this.group.position.set(x, 0, z);
    this.group.rotation.y = yaw;
    physics?.addStaticCuboid({
      size: { x: PLINTH.w, y: PLINTH.h, z: PLINTH.d },
      position: { x, y: PLINTH.h / 2, z },
      rotationY: yaw,
    });
    return this;
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    for (const t of this._texts) disposeText(t);
    disposePart(this.group);
  }
}

/**
 * Where a wing's principle plinth stands: just inside the entrance, off to one side.
 *
 * Pure, so the one thing that can go wrong here — putting furniture in the walking line
 * or inside an exhibit's dock — is checkable without a browser.
 *
 * Exhibits in this museum live in alcoves recessed into the north and south walls, with
 * their docks on the floor in front of them, and the walking line runs down the middle
 * from door to door. That leaves the corner just inside the entrance genuinely free:
 * behind a visitor once they are moving, and in view as they arrive.
 */
export function plinthPlacement({ size, position, entrance, inset = 2.2, lateral = 3.4 }) {
  const half = { x: size.x / 2, z: size.z / 2 };
  const doorCentre = {
    z: position.z - half.z + entrance.offset + entrance.width / 2,
    x: position.x - half.x + entrance.offset + entrance.width / 2,
  };
  switch (entrance.wall) {
    case 'west':
      return { x: position.x - half.x + inset, z: doorCentre.z - lateral, yaw: Math.PI / 2 };
    case 'east':
      return { x: position.x + half.x - inset, z: doorCentre.z - lateral, yaw: -Math.PI / 2 };
    case 'south':
      return { x: doorCentre.x - lateral, z: position.z + half.z - inset, yaw: Math.PI };
    case 'north':
      return { x: doorCentre.x - lateral, z: position.z - half.z + inset, yaw: 0 };
    default:
      throw new Error(`plinthPlacement: unknown wall "${entrance.wall}"`);
  }
}
