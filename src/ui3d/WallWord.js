import * as THREE from 'three';
import { createText, disposeText } from './DiegeticText.js';
import { blockWidth, interAdvance } from './TextMetrics.js';

/** The front page's ink and its paper, for lettering on a pale and on a painted wall. */
export const WALL_INK = Object.freeze({ dark: 0x24272b, pale: 0xf1f2ef });

const TIGHT = -0.045;

/**
 * One word metres high on a wall, and a sentence under it: what the room's big thing is
 * doing. Set flush left from `at`, which is the word's top left corner.
 */
export class WallWord {
  constructor({ word, line = '', width, size = null, at, rotationY = 0, color = WALL_INK.dark }) {
    // As large as the wall allows, unless told.
    const fit = size ?? width / blockWidth(word, { size: 1, letterSpacing: TIGHT, advanceOf: interAdvance });
    this.group = new THREE.Group();
    this.group.name = `wallWord:${word}`;
    this.group.position.set(at.x, at.y, at.z);
    this.group.rotation.y = rotationY;
    this.size = fit;
    const rows = word.split('\n').length;
    this.word = createText({ text: word, size: fit, color, letterSpacing: TIGHT, lineHeight: 0.92, detail: 256 });
    this.line = createText({ text: line, size: 0.2, color, maxWidth: Math.max(width, 3), lineHeight: 1.4 });
    this.line.position.y = -(rows * 0.92 + 0.16) * fit;
    this.group.add(this.word, this.line);
  }

  /** The sector's teardown sweep calls this (Sector.dispose). */
  tick() {}

  dispose() {
    disposeText(this.word);
    disposeText(this.line);
  }
}
