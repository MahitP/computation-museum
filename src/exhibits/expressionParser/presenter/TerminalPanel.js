import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { MONO_ADVANCE } from '../../../ui3d/ControlLegend.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { screen as kitScreen, disposePart } from '../../../world/build/Kit.js';
import { MAX_INPUT, acceptInput, displayedError } from './ExpressionLayout.js';

const PROMPT = '> ';

const CARET_BLINK_HZ = 1.6;

/**
 * One character cell of the input line, m: JetBrains Mono's exact advance
 * (600/1000 em, MONO_ADVANCE) at body size, 0.045 m. The line, the caret and
 * the error '^' are all placed from this one number.
 *
 * It used to be measured at runtime, by dividing a probe string's bounding
 * width by its length, and the probe ended in a space. troika's line width
 * stops at the last non-whitespace glyph, so the width covered 17 glyphs
 * while the code divided by 18: 0.0425 m, 5.6% short (audit-6). On the seed
 * '12 + 7 * (3 - 1)' the blinking caret sat 3.6 cm left of the text end, on
 * top of the ')', and from column 9 on the '^' pointed one character early.
 * The advance is a property of the font, not something to measure.
 */
const CELL = TYPE_SCALE.body * MONO_ADVANCE;

/**
 * The error message's line height. troika's 1.45 default made two rows
 * 0.218 m tall, which is what hung the second row of a wrapped message over
 * the screen's bottom edge; 1.15 is two rows in 0.173 m (see the layout note
 * in the constructor).
 */
const MESSAGE_LINE_HEIGHT = 1.15;

/**
 * The in-world terminal: a dark screen with a single mono input line, a
 * blinking amber caret, and — on a parse failure — a caret glyph under the
 * exact offending character plus the message beneath.
 *
 * The blinking input caret is amber because it is the one thing on this
 * panel that responds live to the visitor's own keystrokes (an affordance,
 * per the museum's colour rule). The typed line itself, the prompt, and the
 * error message are neutral instrument tones — they are readouts, not
 * controls — leaving amber legible as "this is where your input is."
 */
export class TerminalPanel {
  constructor({ width = 1.3, height = 0.5, materials } = {}) {
    this.width = width;
    this.height = height;

    this.group = new THREE.Group();
    this.group.name = 'terminalPanel';

    this._buffer = '';
    this._errorPosition = null;
    this._errorMessage = null;
    this._blinkT = 0;

    const left = -width / 2 + 0.07;
    const top = height / 2 - 0.08;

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
    this._promptText.position.set(left, top, 0.012);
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
    // Sits right after the prompt, in the third cell.
    this._lineText.position.set(left + CELL * PROMPT.length, top, 0.012);
    this.group.add(this._lineText);

    this._inputBaseX = left;
    this._inputTop = top;

    // Blinking input caret: a thin amber bar, the one affordance on this panel.
    this._caretMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.amber, toneMapped: false });
    this._caret = new THREE.Mesh(
      new THREE.PlaneGeometry(TYPE_SCALE.body * 0.5, TYPE_SCALE.body * 1.05),
      this._caretMaterial,
    );
    this._caret.position.set(left, top - TYPE_SCALE.body * 0.55, 0.013);
    this.group.add(this._caret);

    // Error caret: a literal "^" glyph beneath the offending character,
    // amber for the same reason as the input caret — it is pointing at
    // exactly what the visitor typed, not narrating algorithm state.
    this._errorCaretText = createText({
      text: '^',
      font: FONT.mono,
      size: TYPE_SCALE.body,
      color: PALETTE.amber,
      emissive: true,
      emissiveIntensity: 1.4,
      anchorX: 'left',
      anchorY: 'top',
    });
    this._errorCaretText.position.set(left, top - TYPE_SCALE.body * 1.15, 0.012);
    this._errorCaretText.visible = false;
    this.group.add(this._errorCaretText);

    // Body, not caption: this exhibit's dock frame sits far enough back to
    // fit the AST above the screen (see ExpressionParserExhibit.js), and
    // caption falls below the readable floor at that distance. Body still
    // clears it with room to spare — see the presenter report for the
    // measured cap heights.
    //
    // Mono, like everything else on a terminal, and for a measurable reason:
    // in a monospace face the wrapped row count is a character count
    // (wrapMonoRows), so "the message fits the screen" is a unit test rather
    // than a judgement made against Inter's per-glyph widths. The message
    // starts 0.249 m below the panel's top edge and two rows take 0.173 m, so
    // on the exhibit's 0.46 m screen the second row ends 0.039 m above the
    // bottom edge; `messageRows` is what that room holds (one row on the old
    // 0.42 m screen, which is why a wrapped message spilled over the stand).
    this._errorMessageText = createText({
      text: '',
      font: FONT.mono,
      size: TYPE_SCALE.body,
      color: PALETTE.aluminum,
      maxWidth: width - 0.14,
      lineHeight: MESSAGE_LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'top',
    });
    this._errorMessageText.position.set(left, top - TYPE_SCALE.body * 1.15 - TYPE_SCALE.body * 1.1, 0.012);
    this._errorMessageText.visible = false;
    this.group.add(this._errorMessageText);

    // The screen: a kit display, black-steel body and bezel round inset glass.
    // The text stands 1.5 mm proud of the glass and 3 mm in front of the
    // bezel's face, as the old flat backing put it.
    this._screen = kitScreen(materials, { width, height, depth: 0.03 });
    this._screen.position.z = -0.006;
    this.group.add(this._screen);

    this._layout();
  }

  /** Rows the error message has room for on a screen of this panel's height. */
  get messageRows() {
    const messageTop = this.height / 2 - 0.08 - TYPE_SCALE.body * 1.15 - TYPE_SCALE.body * 1.1;
    const floor = -this.height / 2 + 0.02;
    return Math.floor((messageTop - floor) / (TYPE_SCALE.body * MESSAGE_LINE_HEIGHT));
  }

  /** Mono cells per row of the error message. */
  get messageColumns() { return Math.floor((this.width - 0.14) / CELL); }

  /** Panel-local x of the left edge of character cell `column` (the prompt is cells 0-1). */
  columnX(column) { return this._inputBaseX + CELL * column; }

  get value() { return this._buffer; }

  /** Replaces the line. Held to MAX_INPUT printable-ASCII characters, like typing. */
  setValue(s) {
    this._buffer = acceptInput(s, MAX_INPUT);
    this._clearErrorInternal();
    this._layout();
  }

  insert(chars) {
    const accepted = acceptInput(chars ?? '', MAX_INPUT - this._buffer.length);
    if (!accepted) return;
    this._buffer += accepted;
    this._clearErrorInternal();
    this._layout();
  }

  backspace(n = 1) {
    if (n <= 0) return;
    this._buffer = this._buffer.slice(0, Math.max(0, this._buffer.length - n));
    this._clearErrorInternal();
    this._layout();
  }

  clear() {
    this._buffer = '';
    this._clearErrorInternal();
    this._layout();
  }

  /**
   * Caret glyph under the exact offending character, message beneath. The
   * message is shown without its ' at position N' (displayedError): the '^'
   * is the position.
   */
  setError(position, message) {
    this._errorPosition = position;
    this._errorMessage = displayedError(message);
    this._layout();
  }

  clearError() {
    this._clearErrorInternal();
    this._layout();
  }

  _clearErrorInternal() {
    this._errorPosition = null;
    this._errorMessage = null;
  }

  _layout() {
    this._lineText.text = this._buffer;
    this._lineText.position.x = this.columnX(PROMPT.length);
    this._lineText.sync();

    // The caret fills the cell after the last character, centred in it: the
    // bar is 0.0375 m wide in a 0.045 m cell, so it never touches a glyph.
    const caretIndex = PROMPT.length + this._buffer.length;
    this._caret.position.x = this.columnX(caretIndex) + CELL / 2;

    const hasError = this._errorPosition !== null && this._errorPosition !== undefined;
    this._errorCaretText.visible = hasError;
    this._errorMessageText.visible = hasError;
    // Hidden is not enough: clear the text too, so nothing stale is left in
    // either text to come back if something else ever shows it. (The distance
    // culler used to, audit-6: the old message reappeared after a correction.)
    const caretText = hasError ? '^' : '';
    const messageText = hasError ? (this._errorMessage ?? '') : '';
    if (hasError) this._errorCaretText.position.x = this.columnX(PROMPT.length + this._errorPosition);
    if (this._errorCaretText.text !== caretText) {
      this._errorCaretText.text = caretText;
      this._errorCaretText.sync();
    }
    if (this._errorMessageText.text !== messageText) {
      this._errorMessageText.text = messageText;
      this._errorMessageText.sync();
    }
  }

  tick(dt) {
    this._blinkT += dt;
    const phase = (this._blinkT * CARET_BLINK_HZ) % 1;
    this._caret.visible = phase < 0.5;
  }

  dispose() {
    disposeText(this._promptText);
    disposeText(this._lineText);
    disposeText(this._errorCaretText);
    disposeText(this._errorMessageText);
    this._caretMaterial.dispose();
    this._caret.geometry.dispose();
    disposePart(this._screen);
  }
}
