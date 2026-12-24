import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createText, disposeText, TYPE_SCALE } from './DiegeticText.js';
import { blockWidth, interAdvance } from './TextMetrics.js';
import { roundedPanel, releaseGeometry } from '../world/build/Kit.js';

/**
 * Pure layout arithmetic: given a list of entries and the width available
 * along a console lip, returns each entry's own centre x, evenly
 * distributing the entries across that width and centring the whole strip
 * about x = 0. Every deep exhibit built before M4 hand-rolled this as one
 * long hand-composed string sized by eye. There were five, not the four this
 * comment used to claim: ControlConsole, ConsolePanel, Connect4Board, GameBoard
 * and RaceTrack — the last found only by grepping for leftovers during the
 * migration, which is the drift five copies of a string cause. All five now use
 * this; this is the one
 * right numeric answer to "how many entries, how much room, how far apart",
 * independent of three.js, so it is exported and unit-tested on its own
 * (see tests/cores/ControlLegend.test.js) rather than folded into the class
 * below.
 */
/** Advance width of one glyph in the mono face, in ems. Uniform, being monospace. */
export const MONO_ADVANCE = 0.6;

/** The rendered string for an entry — what its slot has to hold. */
export const entryText = (entry) => `${entry.keys} ${entry.label}`;

/**
 * Glyph width of a whole legend at a given type size, in world units.
 *
 * Exact rather than estimated: the face is monospace, so character count *is*
 * width. That makes "does this legend fit" one comparison instead of a judgement,
 * which is what `legendFits` is for.
 */
export function legendGlyphWidth(entries, size) {
  const chars = entries.reduce((n, e) => n + entryText(e).length, 0);
  return chars * MONO_ADVANCE * size;
}

/** Whether a legend's text fits the strip it is given. */
export function legendFits(entries, width, size) {
  return legendGlyphWidth(entries, size) <= width;
}

/**
 * Slots proportional to each entry's own length, laid end to end.
 *
 * Originally every slot was the same width, which is wrong whenever the entries
 * are not. The Spell Checker is the case that proved it: `[TYPE][ENTER] CHECK` is
 * nineteen characters against `[/] RESET`'s nine, and on its 1.5 m console three
 * *equal* slots put the long entry straight through its neighbour — even though
 * the total glyph width, 1.29 m, fits with room to spare. Proportional slots use
 * that room where it is needed.
 *
 * The payoff is that non-overlap stops being something to eyeball. Each entry
 * needs `MONO_ADVANCE * chars_i * size` and receives `width * chars_i / total`, so
 * every entry fits exactly when `legendGlyphWidth <= width` — one condition for
 * the whole strip, asserted in the tests rather than checked against screenshots.
 *
 * For entries of similar length this is within a hair of the old even spacing, so
 * the exhibits authored against that are unaffected.
 */
export function layoutControlLegend({ entries, width, size = TYPE_SCALE.caption }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('layoutControlLegend: entries must be a non-empty array');
  }
  if (!Number.isFinite(width) || width <= 0) {
    throw new Error('layoutControlLegend: width must be a positive number');
  }
  const lengths = entries.map((e) => entryText(e).length);
  const total = lengths.reduce((a, b) => a + b, 0);
  let cursor = -width / 2;
  return entries.map((entry, i) => {
    const slotWidth = (width * lengths[i]) / total;
    const x = cursor + slotWidth / 2;
    cursor += slotWidth;
    return { ...entry, x, slotWidth, size };
  });
}

/**
 * Printed legend text. Brighter than `PALETTE.aluminum`, which reaches only
 * 6.86:1 against the dark trim these strips sit on, under WCAG AAA for normal
 * text, and this is the smallest type in the museum, read at about 2.45 m. This is
 * 7.78:1. The aluminium palette entry is left alone: it is a material colour for
 * actual metal, not a text colour.
 */
export const LEGEND_COLOR = 0xc4c8cc;
/** The letter printed on a key chip. */
const KEY_INK = 0x14161a;

/**
 * How much longer than wide the lettering is drawn. A legend lies flat on a
 * console lip and is read from about 30 degrees above it, which halves its height;
 * like lettering painted on a road, it is stretched away from the reader so that it
 * looks upright from where it is read.
 */
export const LEGEND_STRETCH = 1.45;

/** `'[-][=]'` -> `['-', '=']`: the keys an entry names, one chip each. */
export const keysOf = (keys) => [...keys.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);

/** `'CLEAR TRACE'` -> `'Clear trace'`, with initials (`UI`, `WASD`) left as they are. */
export const sentence = (label) => label.charAt(0)
  + label.slice(1).toLowerCase().replace(/\bui\b/g, 'UI').replace(/^asd$/, 'ASD');

/**
 * Pure: where one entry's chips and label go, from its left edge at x = 0.
 * `scale` shrinks the whole entry when its keys and label would overrun `slotWidth`.
 */
export function layoutEntry({ keys, label, slotWidth, size }) {
  const pad = size * 0.32;
  const chips = [];
  let x = 0;
  for (const key of keysOf(keys)) {
    const text = key.length > 1 ? sentence(key) : key;
    const width = Math.max(size * 1.35, blockWidth(text, { size, advanceOf: interAdvance }) + pad * 2);
    chips.push({ text, x: x + width / 2, width });
    x += width + size * 0.22;
  }
  const labelX = x + size * 0.25;
  const text = sentence(label);
  const width = labelX + blockWidth(text, { size, advanceOf: interAdvance });
  return { chips, label: text, labelX, width, scale: Math.min(1, (slotWidth - size * 0.4) / width) };
}

/**
 * The strip of key chips and actions along a console lip: each key a small pale
 * cap with its letter in dark ink, then what it does. The group carries no
 * transform of its own; the caller positions and rotates it onto whatever lip it
 * sits on. The chips of a whole strip are one mesh.
 */
export class ControlLegend {
  constructor({ entries, width, color = LEGEND_COLOR, size = TYPE_SCALE.caption } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'controlLegend';
    /** For the touch controls, which offer these keys as buttons. */
    this.group.userData.legend = entries;
    this.width = width;
    this._texts = [];

    const strip = new THREE.Group();
    strip.scale.y = LEGEND_STRETCH;
    this.group.add(strip);

    const caps = [];
    for (const { x, slotWidth, keys, label } of layoutControlLegend({ entries, width, size })) {
      const laid = layoutEntry({ keys, label, slotWidth, size });
      const k = laid.scale;
      const left = x - (laid.width * k) / 2;
      const write = (text, at, ink, anchorX) => {
        const t = createText({ text, size: size * k, color: ink, anchorX, anchorY: 'middle' });
        t.position.set(at, 0, 0.001);
        strip.add(t);
        this._texts.push(t);
      };
      for (const chip of laid.chips) {
        const cap = roundedPanel(chip.width * k, size * 1.3 * k, 0.001, size * 0.22 * k, 0);
        caps.push(cap.clone().translate(left + chip.x * k, 0, 0));
        releaseGeometry(cap);
        write(chip.text, left + chip.x * k, KEY_INK, 'center');
      }
      write(laid.label, left + laid.labelX * k, color, 'left');
    }
    this._caps = new THREE.Mesh(mergeGeometries(caps), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    this._caps.name = 'legendKeys';
    this._caps.receiveShadow = true;
    strip.add(this._caps);
    for (const cap of caps) cap.dispose();
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._caps.geometry.dispose();
    this._caps.material.dispose();
  }
}

/**
 * A caption printed flat on a deck, beside the knob or lever it names: the legend's
 * type, ink and stretch. The caller disposes it with `disposeText`.
 */
export function deckLabel(text, { x, y, z }) {
  const label = createText({ text, size: TYPE_SCALE.caption, color: LEGEND_COLOR, anchorX: 'center', anchorY: 'middle' });
  label.position.set(x, y, z);
  label.rotation.x = -Math.PI / 2;
  label.scale.y = LEGEND_STRETCH;
  return label;
}
