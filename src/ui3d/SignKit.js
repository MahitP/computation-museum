import * as THREE from 'three';
import {
  KIT, roundedBox, roundedPanel, frame, standoff,
} from '../world/build/Kit.js';
import { PALETTE } from '../world/build/Materials.js';

/**
 * The signage family's shared parts and tokens: one construction, one set of
 * margins and one set of ink colours for every sign, board, plaque and label in
 * the building (BRIEF.md, "Signage system"; KIT.md).
 *
 * Built on the geometry kit (world/build/Kit.js) and kept here rather than in it
 * because the kit is shared between several hands and these parts only make
 * sense for signs.
 *
 * Two constructions, so a visitor learns the family from any one member:
 *
 * - **The steel box** (`signBox`): a folded black-steel tray, 12 mm at its lip,
 *   round a graphite inset recessed 4 mm behind a dark reveal, carried on a
 *   smaller pan set well back from the edges. From the front it is a thin rim
 *   round a matte ground; from the side a 12 mm sheet with its return in shadow,
 *   not a 50 mm block. Lecterns, wing signs, the controls panel, readout boards
 *   and the Archive's cards are all this.
 * - **The plate on stand-offs** (`wallPlate`): a thin radiused plate hung on
 *   four brushed stand-offs 18 mm off the wall, so it casts its own soft shadow.
 *   Plaques, the timeline stations and the Archive's story panels.
 */

/** Steel-box and inset dimensions, metres. */
export const SIGN = Object.freeze({
  /** The black-steel rim left showing round the inset. */
  rim: 0.016,
  /** The dark reveal between the rim and the inset. */
  reveal: 0.003,
  /** The inset's and the reveal plate's thickness. */
  insetDepth: 0.004,
  revealDepth: 0.002,
  /** How far the inset's face sits behind the rim's front. */
  insetRecess: 0.004,
  /** The tray's lip: what the side of a sign shows. */
  fold: 0.012,
  /** How far the pan behind the tray is set in from its edges. */
  returnInset: 0.035,
  /** Text margin inside an inset, every side. */
  margin: 0.044,
  /** Text stands this far in front of the surface it is printed on. */
  lift: 0.002,
});

/**
 * Ink: the family's text colours. Light inks only ever go on graphite (matte,
 * never reflective, KIT.md); dark inks on oak, plaster and pale plate.
 */
export const INK = Object.freeze({
  /** Titles on graphite: warm white, the porcelain of the visitor. */
  title: PALETTE.porcelain,
  /** Running text on graphite. */
  body: 0xd2d4d6,
  /** Captions and small tracked caps on graphite. */
  caption: 0x9ea4aa,
  /** Titles on a pale ground (oak, plaster). */
  darkTitle: 0x1d1f22,
  /** Running text on a pale ground. */
  darkBody: 0x33363a,
  /** Captions on a pale ground. */
  darkCaption: 0x5d6166,
  /** Section names and the one accent: brass. */
  accent: PALETTE.brass,
});

/** Inter's vertical metrics in em (hhea, Inter-Regular.ttf): what anchors line up on. */
export const INTER_METRICS = Object.freeze({ ascender: 0.96875, descender: -0.2421875, capHeight: 0.7272 });

/**
 * From a top-anchored Inter text's `y` to its first baseline, for `size` and
 * troika's `lineHeight`: the half-leading troika puts above the ascender, then
 * the ascender.
 */
export function interBaselineDrop(size, lineHeight) {
  const { ascender, descender } = INTER_METRICS;
  return ((lineHeight - (ascender - descender)) / 2 + ascender) * size;
}

function mesh(geometry, material, name, { cast = false, receive = true } = {}) {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

/**
 * The steel box: `width` x `height` x `depth` outer, facing +z, centred.
 *
 * `group.userData.faceZ` is the plane text goes on (the inset's front plus the
 * lift), `insetFront` the inset's front, `inner` the inset's own size. `inset`
 * is the ground's material, a library name or a material (graphite unless told;
 * oak for the reflection card), and `rimMaterial` names the tray's.
 */
export function signBox(materials, {
  width, height, depth = 0.05, rim = SIGN.rim, corner = KIT.radius.sign,
  inset = 'graphite', rimMaterial = 'blackSteel', fold = SIGN.fold, returnInset = SIGN.returnInset,
  name = 'sign', cast = true,
}) {
  const group = new THREE.Group();
  group.name = name;
  const lip = Math.min(fold, depth);
  const front = depth / 2;
  // The tray: a frame `lip` deep, closed at its back by a thin sheet.
  const tray = mesh(frame(width, height, lip, rim, corner), materials.get(rimMaterial), `${name}Rim`, { cast });
  tray.position.z = front - lip / 2;
  const innerW = width - rim * 2;
  const innerH = height - rim * 2;
  const wellBack = front - SIGN.insetRecess - SIGN.insetDepth - SIGN.revealDepth;
  const sheetDepth = Math.max(0.001, wellBack - (front - lip));
  const sheet = mesh(roundedBox(innerW + 0.004, innerH + 0.004, sheetDepth, 0.0005), materials.get(rimMaterial), `${name}Sheet`);
  sheet.position.z = wellBack - sheetDepth / 2;
  const reveal = mesh(
    roundedPanel(innerW, innerH, SIGN.revealDepth, Math.max(0, corner - rim), 0),
    materials.get('shadowGap'), `${name}Reveal`,
  );
  reveal.position.z = wellBack + SIGN.revealDepth / 2;
  const insetW = innerW - SIGN.reveal * 2;
  const insetH = innerH - SIGN.reveal * 2;
  const ground = mesh(
    roundedPanel(insetW, insetH, SIGN.insetDepth, KIT.radius.small, 0.001),
    typeof inset === 'string' ? materials.get(inset) : inset, `${name}Inset`,
  );
  const insetFront = front - SIGN.insetRecess;
  ground.position.z = insetFront - SIGN.insetDepth / 2;
  group.add(tray, sheet, reveal, ground);
  // The pan the tray is folded over, set back from every edge so the side of the
  // sign reads as a sheet's thickness with its return in shadow.
  const panDepth = depth - lip;
  if (panDepth > 0.002) {
    const ret = Math.min(returnInset, width / 4, height / 4);
    // A millimetre into the tray, so no seam shows; its back is the box's back.
    const pan = mesh(roundedBox(width - ret * 2, height - ret * 2, panDepth + 0.001, KIT.radius.small),
      materials.get(rimMaterial), `${name}Pan`, { cast });
    pan.position.z = -front + (panDepth + 0.001) / 2;
    group.add(pan);
  }
  group.userData.insetFront = insetFront;
  group.userData.faceZ = insetFront + SIGN.lift;
  group.userData.inner = { width: insetW, height: insetH };
  return group;
}

/**
 * A thin plate on four brushed stand-offs: the wall at z = 0, the plate's back
 * on the stand-offs' heads, its face at `group.userData.faceZ` (text plane,
 * lift included). `plate` is the plate mesh, so a caller can scale it.
 */
export function wallPlate(materials, {
  width, height, thickness = 0.01, material = 'graphite', corner = KIT.radius.sign,
  margin = 0.05, name = 'plate',
}) {
  const group = new THREE.Group();
  group.name = name;
  const reach = KIT.standoff.length;
  const plate = mesh(roundedPanel(width, height, thickness, corner, Math.min(0.002, thickness / 3)),
    materials.get(material), `${name}Plate`, { cast: true });
  plate.position.z = reach + thickness / 2;
  group.add(plate);
  const heads = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      // The barrel to the plate's back, and a cap proud of its face, the way a
      // real stand-off clamps a panel.
      const barrel = mesh(standoff(KIT.standoff.radius, reach), materials.get('brushedSteel'), `${name}Standoff`);
      const cap = mesh(standoff(KIT.standoff.radius * 0.85, 0.004), materials.get('brushedSteel'), `${name}Cap`);
      cap.position.z = reach + thickness;
      heads.push({ barrel, cap, sx, sy });
      group.add(barrel, cap);
    }
  }
  const place = (h) => {
    for (const { barrel, cap, sx, sy } of heads) {
      const x = sx * (width / 2 - margin);
      const y = sy * (h / 2 - margin);
      barrel.position.set(x, y, 0);
      cap.position.set(x, y, reach + thickness);
    }
  };
  place(height);
  group.userData.plate = plate;
  group.userData.faceZ = reach + thickness + SIGN.lift;
  group.userData.placeStandoffs = place;
  return group;
}

/** A hairline rule `width` long, centred, in `material` (brass: the one accent). */
export function hairline(materials, { width, height = 0.003, depth = 0.0015, material = 'brass', name = 'rule' }) {
  return mesh(roundedBox(width, height, depth, 0.0005), materials.get(material), name);
}
