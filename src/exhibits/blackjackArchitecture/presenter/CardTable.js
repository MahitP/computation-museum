import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { ALBEDO_MEAN, PALETTE, tintFor } from '../../../world/build/Materials.js';
import {
  KIT, metricUVs, roundedBox, roundedPanel, releaseGeometry,
} from '../../../world/build/Kit.js';

const FACE_Z = 0.032;
const CARD = { width: 0.082, height: 0.115, depth: 0.014, pitch: 0.092 };

/**
 * The table's cloth and its rail: colours no other object wears, so they stay here
 * rather than in PALETTE. The felt is deep enough that the pale row labels hold
 * over 4.5:1 on it.
 */
export const FELT = 0x1f5540;
const LEATHER = 0x1c1714;
/** The padded rail round the cloth: its width, and how far it stands. It sits outside the table's size. */
export const RAIL = Object.freeze({ border: 0.04, depth: 0.05 });

/** The fabric surface in the felt colour: the library's own weave, recoloured. Caller disposes it. */
export function feltMaterial(materials) {
  const felt = materials.get('fabric').clone();
  if (felt.map) felt.color.copy(tintFor(FELT, ALBEDO_MEAN.fabric));
  else felt.color.setHex(FELT);
  return felt;
}

/**
 * A padded rail: a rounded-rectangle ring `width` x `height` outer, `border`
 * wide, `depth` deep along z, its every edge rolled to a radius nearly half its
 * width, the way a stuffed leather bumper is. Centred, faces +z. Not cached: the
 * caller disposes it.
 */
function paddedRail(width, height, border, depth) {
  const roll = Math.min(depth / 2 - 1e-4, border / 2.2);
  const rect = (w, h, r, path) => {
    const x = -w / 2;
    const y = -h / 2;
    path.moveTo(x + r, y);
    path.lineTo(x + w - r, y);
    path.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    path.lineTo(x + w, y + h - r);
    path.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    path.lineTo(x + r, y + h);
    path.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    path.lineTo(x, y + r);
    path.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    return path;
  };
  const corner = border * 1.5;
  const shape = rect(width - roll * 2, height - roll * 2, corner - roll, new THREE.Shape());
  shape.holes.push(rect(width - border * 2 + roll * 2, height - border * 2 + roll * 2, Math.max(0.002, corner - border + roll), new THREE.Path()));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1e-4, depth - roll * 2),
    bevelEnabled: true,
    bevelThickness: roll,
    bevelSize: roll,
    bevelSegments: 5,
    curveSegments: 8,
  });
  geometry.computeBoundingBox();
  const c = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.translate(-c.x, -c.y, -c.z);
  return metricUVs(geometry);
}
const SLOTS_PER_ROW = 8;
const DEFAULT_PLAYER_ROWS = 3;

/**
 * Dealer and player hands, as cards on a board.
 *
 * Ranks only, no suits. That is not a shortcut — a suit has no bearing on any
 * blackjack total, so drawing it would add the one thing on this panel a visitor
 * could safely ignore. What does matter is the total, and whether it is soft, so
 * those are what each row spells out.
 *
 * Slots are pooled and hidden rather than created per deal: a hand is dealt one
 * card at a time under `step()`, and building geometry inside that loop would put
 * allocation in the render path.
 */
export class CardTable {
  constructor({
    width = 2.0, height = 0.72, materials = null, playerRows = DEFAULT_PLAYER_ROWS,
  } = {}) {
    this.width = width;
    this.height = height;
    this.group = new THREE.Group();
    this.group.name = 'cardTable';

    if (materials) {
      // A card table's layout, seen from the dealer's side: green felt inside a
      // padded leather rail that stands outside the table's size, so every row
      // keeps the whole width it was laid out for.
      this.felt = feltMaterial(materials);
      this._leather = new THREE.MeshStandardMaterial({ color: LEATHER, roughness: 0.5, metalness: 0 });
      this._clothGeo = roundedPanel(width + 0.01, height + 0.01, 0.02, KIT.radius.casework, 0.002);
      const cloth = new THREE.Mesh(this._clothGeo, this.felt);
      cloth.name = 'felt';
      // Its face at z 0.03, under the cards and the row labels.
      cloth.position.z = 0.02;
      cloth.receiveShadow = true;
      this._railGeo = paddedRail(width + RAIL.border * 2, height + RAIL.border * 2, RAIL.border, RAIL.depth);
      const rail = new THREE.Mesh(this._railGeo, this._leather);
      rail.name = 'paddedRail';
      rail.position.z = 0.03 + RAIL.depth / 2 - 0.02;
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.group.add(cloth, rail);
    } else {
      this._ownMaterial = new THREE.MeshStandardMaterial({ color: PALETTE.darkTrim, roughness: 0.5, metalness: 0.4 });
      this._backingGeo = new THREE.BoxGeometry(width, height, 0.05);
      const backing = new THREE.Mesh(this._backingGeo, this._ownMaterial);
      backing.castShadow = true;
      backing.receiveShadow = true;
      this.group.add(backing);
    }

    // Rounded corners, the way a playing card is cut.
    this._cardGeo = roundedBox(CARD.width, CARD.height, CARD.depth, 0.006, 2);
    this._faceMat = new THREE.MeshStandardMaterial({
      color: 0xd9dcdf, roughness: 0.45, metalness: 0.05,
    });
    // A split hand's cards are tinted so the two hands stay distinguishable when
    // they sit on adjacent rows.
    this._splitMat = new THREE.MeshStandardMaterial({
      color: 0xa8b2bb, roughness: 0.45, metalness: 0.05,
    });
    this._texts = [];

    // The row block is centred in the panel rather than hung from its top. With
    // four rows the difference is slight; with the Gallery seat's two it is the
    // difference between a table and a panel with its bottom half empty.
    const pitch = 0.155;
    const top = (pitch * playerRows) / 2;
    this._dealerRow = this._buildRow({ y: top, label: 'DEALER' });
    this._playerRows = [];
    // Configurable because the Gallery's playable seat holds one hand, not three:
    // two permanently blank rows would read as something missing.
    for (let i = 0; i < playerRows; i += 1) {
      this._playerRows.push(this._buildRow({ y: top - pitch * (i + 1), label: i === 0 ? 'PLAYER' : '' }));
    }
  }

  _buildRow({ y, label }) {
    const group = new THREE.Group();
    group.position.set(0, y, FACE_Z);

    const labelText = createText({
      font: FONT.mono,
      text: label,
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.015,
      lineHeight: 1.15,
      anchorX: 'left',
      anchorY: 'middle',
    });
    labelText.position.set(-this.width / 2 + 0.05, 0, 0.01);
    group.add(labelText);
    this._texts.push(labelText);

    const cards = [];
    const startX = -this.width / 2 + 0.46;
    for (let i = 0; i < SLOTS_PER_ROW; i += 1) {
      const mesh = new THREE.Mesh(this._cardGeo, this._faceMat);
      mesh.position.set(startX + i * CARD.pitch, 0, CARD.depth);
      mesh.visible = false;
      mesh.castShadow = true;
      group.add(mesh);

      const rank = createText({
        font: FONT.mono,
        text: '',
        size: TYPE_SCALE.caption * 0.92,
        color: 0x161a1e,
        letterSpacing: 0,
        lineHeight: 1.15,
        anchorX: 'center',
        anchorY: 'middle',
      });
      rank.position.set(mesh.position.x, 0, CARD.depth + CARD.depth / 2 + 0.004);
      rank.visible = false;
      group.add(rank);
      this._texts.push(rank);

      cards.push({ mesh, rank });
    }

    const total = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.2,
      letterSpacing: 0.015,
      lineHeight: 1.15,
      anchorX: 'right',
      anchorY: 'middle',
    });
    total.position.set(this.width / 2 - 0.05, 0, 0.01);
    group.add(total);
    this._texts.push(total);

    this.group.add(group);
    return { group, cards, total, labelText };
  }

  _paint(row, cards, { total, split = false, note = '' }) {
    for (let i = 0; i < row.cards.length; i += 1) {
      const slot = row.cards[i];
      const card = cards[i];
      const show = Boolean(card);
      if (slot.mesh.visible !== show) slot.mesh.visible = show;
      if (slot.rank.visible !== show) slot.rank.visible = show;
      if (!show) continue;
      slot.mesh.material = split ? this._splitMat : this._faceMat;
      if (slot.rank.text !== card.rank) {
        slot.rank.text = card.rank;
        slot.rank.sync();
      }
    }
    const text = total === null ? '' : `${total}${note}`;
    if (row.total.text !== text) {
      row.total.text = text;
      row.total.sync();
    }
  }

  /** @param state the Table core's `state` */
  update(state) {
    const d = state.dealer;
    this._paint(this._dealerRow, d.cards, {
      total: d.cards.length === 0 ? null : d.total,
      note: d.bust ? ' BUST' : d.blackjack ? ' BJ' : '',
    });

    for (let i = 0; i < this._playerRows.length; i += 1) {
      const hand = state.hands[i];
      const row = this._playerRows[i];
      if (!hand) {
        this._paint(row, [], { total: null });
        continue;
      }
      this._paint(row, hand.cards, {
        total: hand.total,
        split: hand.fromSplit,
        note: hand.bust ? ' BUST' : hand.blackjack ? ' BJ' : hand.soft ? ' SOFT' : '',
      });
    }

    // A fourth split hand is legal and rare. Saying so is better than silently
    // dropping it — the readout carries the count either way.
    this._overflow = Math.max(0, state.hands.length - this._playerRows.length);
  }

  get overflow() { return this._overflow || 0; }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._backingGeo?.dispose();
    this._ownMaterial?.dispose();
    if (this._clothGeo) releaseGeometry(this._clothGeo);
    this._railGeo?.dispose();
    this.felt?.dispose();
    this._leather?.dispose();
    releaseGeometry(this._cardGeo);
    this._faceMat.dispose();
    this._splitMat.dispose();
  }
}
