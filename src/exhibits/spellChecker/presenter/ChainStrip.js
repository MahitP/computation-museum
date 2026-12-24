import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { MONO_ADVANCE } from '../../../ui3d/ControlLegend.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { LONGEST_WORD_LENGTH } from '../core/Dictionary.js';
import { appearanceForChainSlot, CHAIN_SLOT } from './BucketAppearance.js';

/**
 * A chip's word, at body size. Caption (0.055 m) was under the legibility gate
 * here: the dock camera is 3.03 m from the strip, where minReadableSize asks for
 * 0.069 m (audit-6).
 */
export const CHIP_TEXT_SIZE = TYPE_SCALE.body;
const CHIP_PAD = 0.02;

/**
 * Sized from the pool's longest word, 9 letters at 0.045 m: 0.405 m of glyphs
 * and 2 cm either side, 0.445 m.
 *
 * Chips were 0.19 m at a 0.22 m pitch, authored for the old three- and
 * four-letter synthetic words. The real dictionary's are five to nine letters,
 * so every word of six or more overflowed its chip and seven or more ran into
 * the next one's (audit-6); troika never breaks a single word, so the chip's
 * maxWidth did nothing.
 */
export const CHIP_WIDTH = LONGEST_WORD_LENGTH * MONO_ADVANCE * CHIP_TEXT_SIZE + 2 * CHIP_PAD;
/** One body row (1.45 x 0.075 = 0.109 m) and 1.5 cm above and below it. */
export const CHIP_HEIGHT = 0.14;
const CHIP_GAP = 0.03;
/**
 * Three to a row: 3 x 0.445 + 2 x 0.03 = 1.395 m of the backboard's 1.46. A
 * fourth would need 1.87 m, so a chain longer than three wraps to a second row
 * 0.18 m below the first, read like a line of text, which keeps the six-deep
 * view the strip always had (the deepest dictionary chain is seven).
 */
export const CHIPS_PER_ROW = 3;
const ROW_PITCH = CHIP_HEIGHT + 0.04;
export const MAX_VISUAL_DEPTH = 6;

/**
 * Pure: where chip `i` of a `count`-chip strip stands, `{ x, y }` in the strip's
 * frame (row 0 at y 0). Each row is centred on its own chips.
 */
export function chipLayout(count) {
  const shown = Math.min(count, MAX_VISUAL_DEPTH);
  const pitch = CHIP_WIDTH + CHIP_GAP;
  return Array.from({ length: shown }, (_, i) => {
    const row = Math.floor(i / CHIPS_PER_ROW);
    const inRow = Math.min(CHIPS_PER_ROW, shown - row * CHIPS_PER_ROW);
    const col = i % CHIPS_PER_ROW;
    return { x: (col - (inRow - 1) / 2) * pitch, y: -row * ROW_PITCH };
  });
}

/**
 * The focused bucket's chain, laid out as a strip of labelled chips — the
 * separate-chaining claim made literal: this is where two colliding words sit
 * side by side, both readable, instead of one clobbering the other. Rebuilt
 * each time the focused bucket changes; individual chips' appearance is pushed
 * live as a run's probe walk streams through them.
 *
 * The chips are unlit (MeshBasicMaterial), coloured exactly what
 * BucketAppearance says, the way BucketGrid's cells are. They were lit and
 * emissive, so the spot's diffuse landed on top of an emissive already at 0.915
 * linear for PROBING, and the chip haloed over its near-black word (audit-6).
 * Unlit, the brightest state is that 0.915, under BLOOM_SAFE_LUMINANCE (0.95),
 * and the word clears 5:1 on every state as displayed.
 */
export class ChainStrip {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'chainStrip';

    this._label = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.2,
      letterSpacing: 0.04,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._label.position.set(0, CHIP_HEIGHT / 2 + 0.06, 0.014);
    this.group.add(this._label);

    this._chipGeometry = new THREE.BoxGeometry(CHIP_WIDTH, CHIP_HEIGHT, 0.018);
    this._chips = [];
  }

  /** `bucket` is the bucket index being shown; `words` is its chain, in order. */
  setChain(bucket, words) {
    this._clearChips();

    const shown = words.slice(0, MAX_VISUAL_DEPTH);
    const overflow = words.length - shown.length;
    this._setLabel(overflow > 0 ? `BUCKET ${bucket}  (+${overflow} more)` : `BUCKET ${bucket}`);

    const layout = chipLayout(shown.length);
    shown.forEach((word, index) => {
      const chip = this._buildChip(word, layout[index]);
      chip.setState(CHAIN_SLOT.SETTLED);
      this._chips.push(chip);
      this.group.add(chip.group);
    });
  }

  /** Appends one more chip — used when a run's own 'insert' event grows the chain live. */
  appendChip(word, kind = CHAIN_SLOT.MATCH) {
    if (this._chips.length >= MAX_VISUAL_DEPTH) return;
    // Re-lay every chip so each row stays centred as the strip grows.
    const layout = chipLayout(this._chips.length + 1);
    this._chips.forEach((chip, i) => chip.group.position.set(layout[i].x, layout[i].y, 0));
    const chip = this._buildChip(word, layout[this._chips.length]);
    chip.setState(kind);
    this._chips.push(chip);
    this.group.add(chip.group);
  }

  /** Sets the appearance of the chip at chain depth `index`, if it is currently shown. */
  setSlotState(index, kind) {
    this._chips[index]?.setState(kind);
  }

  /** What the strip shows: its label and each chip's word, state and place. */
  get shown() {
    return {
      label: this._label.text,
      chips: this._chips.map(({ word, kind, group }) => ({
        word, kind, x: group.position.x, y: group.position.y,
      })),
    };
  }

  _setLabel(text) {
    if (this._label.text === text) return;
    this._label.text = text;
    this._label.sync();
  }

  _buildChip(word, { x, y }) {
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const backing = new THREE.Mesh(this._chipGeometry, material);

    const text = createText({
      font: FONT.mono,
      text: word,
      size: CHIP_TEXT_SIZE,
      color: 0x0c0e11,
      anchorX: 'center',
      anchorY: 'middle',
      maxWidth: CHIP_WIDTH - CHIP_PAD,
    });
    text.position.set(0, 0, 0.011);

    const group = new THREE.Group();
    group.position.set(x, y, 0);
    group.add(backing, text);

    const chip = {
      group,
      word,
      kind: null,
      setState(kind) {
        const { hex, intensity } = appearanceForChainSlot(kind);
        material.color.setHex(hex).multiplyScalar(intensity);
        chip.kind = kind;
      },
      dispose() {
        disposeText(text);
        material.dispose();
      },
    };
    return chip;
  }

  _clearChips() {
    for (const chip of this._chips) {
      chip.dispose();
      this.group.remove(chip.group);
    }
    this._chips = [];
  }

  /** No bucket in focus: no chips and no 'BUCKET n' label. */
  clear() {
    this._clearChips();
    this._setLabel('');
  }

  dispose() {
    this._clearChips();
    this._chipGeometry.dispose();
    disposeText(this._label);
  }
}
