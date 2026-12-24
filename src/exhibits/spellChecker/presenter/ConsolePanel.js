import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { screen, disposePart } from '../../../world/build/Kit.js';
import { resetLever, disposeCasework } from '../../helloWorld/presenter/casework.js';
import { HashWheel } from './HashWheel.js';
import { ControlLegend, MONO_ADVANCE } from '../../../ui3d/ControlLegend.js';

const PROMPT = '> ';
const CARET_BLINK_HZ = 1.6;
const LEVER_FLASH_DECAY = 3.2;

/**
 * One character cell of the input line, m: JetBrains Mono's exact advance
 * (600/1000 em) at body size, 0.045 m. The line and the caret are both placed
 * from it.
 *
 * It used to be measured at runtime, a probe string's bounding width divided by
 * its length, and the 37-character probe ended in a space. troika's line width
 * stops at the last non-whitespace glyph, so the width covered 36 glyphs while
 * the code divided by 37: 2.7% short (audit-6), the caret drifting 1.2 mm a
 * character toward the text. The advance is a property of the font, the same
 * fix TerminalPanel took.
 */
export const CELL = TYPE_SCALE.body * MONO_ADVANCE;

/**
 * The longest word the input line takes. With the prompt the line starts two
 * cells in from the screen's left text margin (0.06 m), and the caret fills the
 * cell after the last letter, so 13 letters put the caret's right edge at
 * 0.355 m against the right margin's 0.365 on the 0.85 m screen. The pool's
 * longest word is 9 letters (Dictionary.LONGEST_WORD_LENGTH), and the hash wheel's
 * `word[rest]` line stays on the backboard at 13.
 */
export const MAX_INPUT = 13;

/**
 * Where the console's parts stand behind the bench's front edge, m. The bench
 * was 0.55 m deep from the backboard line, and the lever labels (0.58) and the
 * legend (0.65) hung 3 to 10 cm past it over nothing (audit-6). The bench grew
 * to 0.72 (HashBoard.CONSOLE_FRONT_Z) and these setbacks keep every part where it
 * was, so the docked framing they were solved in is unchanged: screen 0.41,
 * levers 0.49, legend 0.65, whose caption row ends at 0.69, 3 cm
 * short of the edge.
 */
const SCREEN_SETBACK = 0.31;

/**
 * The result message's rows. It used to start 0.06 m under the input line's
 * top, inside that line's 0.109 m row (body x 1.45), so a typed word's
 * descenders ran into the message's first row ('knowledge' over 'FOUND —
 * bucket 138,', seen docked). It starts under the input row now, 5 mm clear,
 * and its two rows are set at lineHeight 1.15 (0.063 m each, as TerminalPanel's
 * message is), so both still end on the screen: 1.19 - 0.109 - 0.005 - 2 x
 * 0.063 = 0.949 m against the screen's bottom edge at 0.92.
 */
export const RESULT_LINE_HEIGHT = 1.15;
export const INPUT_ROW = TYPE_SCALE.body * 1.45;
const RESULT_GAP = 0.005;
const LEVER_SETBACK = 0.23;
const LEGEND_SETBACK = 0.07;

/**
 * The exhibit's physical console: a typed-word terminal, the two levers a
 * visitor actually operates, and the rolling hash wheel that reacts to
 * whatever is typed. The terminal's caret and both levers are amber — the
 * only affordances here, the only things that respond directly to the
 * visitor. The wheel's own readouts are not: they report the algorithm, not
 * the visitor's keystrokes, so they stay on the cool ramp.
 *
 * Every position below is absolute in the exhibit's own local frame (this
 * matches HashBoard/MazeBoard's convention of taking `tableTopY`/
 * `consoleFrontZ` and placing everything directly, rather than nesting a
 * second local frame the caller would have to reason about); `this.group`
 * carries no transform of its own.
 */
const LEGEND_ENTRIES = [
  { keys: '[TYPE][ENTER]', label: 'CHECK' },
  { keys: '[!]', label: 'COLLIDE' },
  { keys: '[/]', label: 'RESET' },
];

export class ConsolePanel {
  constructor({ tableTopY, consoleFrontZ, materials, width = 0.85, screenHeight = 0.3 } = {}) {
    this._materials = materials;
    this.width = width;
    this.height = screenHeight;

    this.group = new THREE.Group();
    this.group.name = 'consolePanel';

    this._buffer = '';
    this._blinkT = 0;

    const screenZ = consoleFrontZ - SCREEN_SETBACK;
    const screenY = tableTopY + 0.06 + screenHeight / 2;
    const left = -width / 2 + 0.06;
    const top = screenY + screenHeight / 2 - 0.07;
    this._inputBaseX = left;
    this._inputTop = top;

    this._promptText = createText({
      text: PROMPT,
      font: FONT.mono,
      size: TYPE_SCALE.body,
      color: PALETTE.aluminum,
      emissive: true,
      emissiveIntensity: 1.1,
      anchorX: 'left',
      anchorY: 'top',
    });
    this._promptText.position.set(left, top, screenZ + 0.018);
    this.group.add(this._promptText);

    this._lineText = createText({
      text: '',
      font: FONT.mono,
      size: TYPE_SCALE.body,
      color: PALETTE.aluminum,
      emissive: true,
      emissiveIntensity: 1.1,
      anchorX: 'left',
      anchorY: 'top',
    });
    this._lineText.position.set(this.columnX(PROMPT.length), top, screenZ + 0.018);
    this.group.add(this._lineText);

    this._caretMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.amber, toneMapped: false });
    this._caret = new THREE.Mesh(
      new THREE.PlaneGeometry(TYPE_SCALE.body * 0.5, TYPE_SCALE.body * 1.05),
      this._caretMaterial,
    );
    this._caret.position.set(left, top - TYPE_SCALE.body * 0.55, screenZ + 0.019);
    this.group.add(this._caret);

    this._resultText = createText({
      // Deliberately without a trailing "IT": at this box's maxWidth, that
      // word wrapped to a lone third line sitting right on top of the
      // console's own lever labels below it (confirmed against a real
      // screenshot of the docked frame).
      text: 'TYPE A WORD, PRESS ENTER TO SPELL-CHECK',
      font: FONT.mono,
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.1,
      maxWidth: width - 0.1,
      lineHeight: RESULT_LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'top',
    });
    // See RESULT_LINE_HEIGHT. Every message the exhibit writes wraps to at most
    // two rows in this width (tests/presenters/SpellCheckerExhibit.test.js).
    this._resultText.position.set(left, top - INPUT_ROW - RESULT_GAP, screenZ + 0.018);
    this.group.add(this._resultText);
    this.screenBottomY = screenY - screenHeight / 2;

    this._screenZ = screenZ;
    // The kit's screen, its glass on the plane the old slab's face was on.
    this._screen = screen(materials, { width, height: screenHeight, depth: 0.04 });
    this._screen.position.set(0, screenY, screenZ + 0.015 - this._screen.userData.face.position.z);
    this.group.add(this._screen);

    this._buildLevers({ tableTopY, consoleFrontZ });

    this.wheel = new HashWheel();
    // Left at the group's local origin: the wheel's own readout needs a
    // clear region away from the backboard's bucket grid (see
    // SpellCheckerExhibit.build(), which positions `console.wheel.group`
    // explicitly once the board's own footprint is known), so it is no
    // longer placed relative to this console's screen the way it was
    // originally authored.
    this.group.add(this.wheel.group);

    this._layout();
  }

  /** The left edge of character column `k` on the input line (the prompt is columns 0 and 1). */
  columnX(k) { return this._inputBaseX + k * CELL; }

  _buildLevers({ tableTopY, consoleFrontZ }) {
    // The legend in front of them names both levers; each used to carry the same
    // words again right behind its row.
    const z = consoleFrontZ - LEVER_SETBACK;
    this._forceLever = this._buildLever({ x: -this.width * 0.28, y: tableTopY, z });
    this._resetLever = this._buildLever({ x: this.width * 0.28, y: tableTopY, z });

    // 1.7 m, not this.width (0.85). That is the console *screen*'s width; the hint
    // always spanned wider than it as one long string, and three entries need about
    // 1.3 m of glyph width, so sizing the legend to the screen would overlap them.
    this._legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: 1.5 });
    this._legend.group.position.set(0, tableTopY + 0.001, consoleFrontZ - LEGEND_SETBACK);
    this._legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this._legend.group);
  }

  _buildLever({ x, y, z }) {
    const { base, material } = resetLever(this._materials, 0.036);
    base.name = 'lever';
    base.position.set(x, y, z);
    this.group.add(base);
    return { base, material, flash: 0 };
  }

  get value() { return this._buffer; }

  /** Appends to the input line, up to MAX_INPUT letters; the rest are dropped. */
  insert(chars) {
    if (!chars) return;
    const room = MAX_INPUT - this._buffer.length;
    if (room <= 0) return;
    this._buffer += chars.slice(0, room);
    this._layout();
  }

  backspace(n = 1) {
    if (n <= 0) return;
    this._buffer = this._buffer.slice(0, Math.max(0, this._buffer.length - n));
    this._layout();
  }

  clearBuffer() {
    this._buffer = '';
    this._layout();
  }

  setResult(text) {
    if (this._resultText.text === text) return;
    this._resultText.text = text;
    this._resultText.sync();
  }

  /** Brief amber flash on a lever's handle when it's pulled. */
  pulseForce() { this._forceLever.flash = 1; }

  pulseReset() { this._resetLever.flash = 1; }

  _layout() {
    if (this._lineText.text !== this._buffer) {
      this._lineText.text = this._buffer;
      this._lineText.sync();
    }
    // The caret fills the cell after the last character, centred in it.
    const caretIndex = PROMPT.length + this._buffer.length;
    this._caret.position.x = this.columnX(caretIndex) + CELL / 2;
  }

  tick(dt) {
    this._blinkT += dt;
    this._caret.visible = (this._blinkT * CARET_BLINK_HZ) % 1 < 0.5;

    for (const lever of [this._forceLever, this._resetLever]) {
      if (lever.flash > 0) {
        lever.flash = Math.max(0, lever.flash - dt * LEVER_FLASH_DECAY);
      }
      lever.material.emissiveIntensity = 0.6 + lever.flash * 2.2;
    }

    this.wheel.tick(dt);
  }

  dispose() {
    disposeText(this._promptText);
    disposeText(this._lineText);
    disposeText(this._resultText);
    this._legend.dispose();
    this._caretMaterial.dispose();
    this._caret.geometry.dispose();
    disposePart(this._screen);
    for (const lever of [this._forceLever, this._resetLever]) {
      lever.material.dispose();
      disposeCasework(lever.base);
    }
    this.wheel.dispose();
  }
}
