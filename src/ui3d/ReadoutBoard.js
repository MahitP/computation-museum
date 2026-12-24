import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from './DiegeticText.js';
import { PALETTE, MaterialLibrary } from '../world/build/Materials.js';
import { screen, disposePart } from '../world/build/Kit.js';

/** A heading's ink: warm white, so the cool tones stay for live values. */
const TITLE_COLOR = 0xe9e6e0;

/**
 * Pure vertical layout: given how many labelled rows sit under a title and
 * where that stack starts, returns each row's own y, evenly spaced downward
 * by `rowSpacing`. Extracted for the same reason ControlLegend's own
 * arithmetic is (see that module's comment) — "how many rows, how far
 * apart" has one right numeric answer, independent of three.js — and
 * unit-tested on its own in tests/cores/ReadoutBoard.test.js.
 */
export function layoutReadoutRows({ rowCount, top, rowSpacing }) {
  if (!Number.isInteger(rowCount) || rowCount < 0) {
    throw new Error('layoutReadoutRows: rowCount must be a non-negative integer');
  }
  if (!Number.isFinite(top)) {
    throw new Error('layoutReadoutRows: top must be a finite number');
  }
  if (!Number.isFinite(rowSpacing) || rowSpacing <= 0) {
    throw new Error('layoutReadoutRows: rowSpacing must be a positive number');
  }
  return Array.from({ length: rowCount }, (_, i) => top - rowSpacing * i);
}

const TOP_MARGIN = 0.06;
const TITLE_GAP = 0.05;
const STATUS_GAP = 0.05;
// Every row/status/title instance below passes an explicit LINE_HEIGHT
// (1.15) rather than createText's own 1.45 default: every one of them is a
// single line, so there is no wrapped second line to leave room for, and the
// tighter value is what lets a board with a title, two rows, and a status
// line stay short enough to be given its own clear region above a crowded
// console (see PaintConsole._buildReadout) without any of the four
// overlapping the others.
const LINE_HEIGHT = 1.15;
// A single line at LINE_HEIGHT renders at roughly fontSize * LINE_HEIGHT
// (0.075 * 1.15 =~ 0.086). 1.35x leaves genuine margin beyond that render
// height without reintroducing the collision the original (looser) spacing
// was written to avoid — confirmed live against a real screenshot.
const ROW_SPACING = TYPE_SCALE.body * 1.35;

/**
 * The gap between the last row's anchor and the status line's, roughly *two* line
 * heights: the row's text is top-anchored and grows downward from its own y, the
 * status text is bottom-anchored and grows upward from its own y, so each contributes
 * its own line height to the space they would otherwise share. At LINE_HEIGHT (1.15)
 * that is 2 * 0.075 * 1.15 =~ 0.1725; 2.4x leaves genuine margin over it.
 */
const STATUS_ROW_GAP = TYPE_SCALE.body * 2.4;
/** One status line's rendered height. */
const STATUS_HEIGHT = TYPE_SCALE.body * LINE_HEIGHT;

/**
 * Pure: the shortest board that holds a title, `rowCount` rows and the status line,
 * with the status line at its natural place, STATUS_GAP above the bottom edge.
 *
 * About 0.65 m for three rows. Three callers picked their heights by eye at 0.50 and
 * 0.56 (Graphics 2D, Layout Solver, Gesture Machine), and on all three the status line,
 * pushed down to clear the last row, was drawn wholly or partly below the board: in the
 * Graphics 2D lab 'COMPLETE — n PX' floated in the standoff over the plinth (audit-7).
 * Music Box (0.70) and Telemetry (1.02) had already been fixed by hand for the same
 * reason.
 */
export function readoutHeightFor({ rowCount }) {
  if (!(rowCount > 0)) {
    return TOP_MARGIN + TYPE_SCALE.label * LINE_HEIGHT + TITLE_GAP + STATUS_HEIGHT + STATUS_GAP;
  }
  return TOP_MARGIN + TYPE_SCALE.label + TITLE_GAP + (rowCount - 1) * ROW_SPACING
    + STATUS_ROW_GAP + STATUS_GAP;
}

/**
 * Pure: the board's height and where its rows and status line go.
 *
 * The status line normally sits STATUS_GAP up from the bottom edge, but on a board
 * with enough rows to reach that far down it would collide with the last row, so
 * whichever position is lower wins. When even that puts the status line's bottom
 * below the board, the board grows to `readoutHeightFor` instead: the status line is
 * the readout's verdict, and a verdict drawn off the board is not read. A board that
 * already holds it keeps the height its caller chose (Paint Studio's two-row board
 * fits at 0.50 with 4 mm to spare, and was framed by screenshot at that size).
 *
 * The group's origin stays the board's centre, so a board that grows does so equally
 * up and down; callers that need an edge fixed read `height` back.
 */
export function layoutReadout({ rowCount, height }) {
  const place = (h) => {
    const top = h / 2 - TOP_MARGIN;
    const rowYs = layoutReadoutRows({ rowCount, top: top - TYPE_SCALE.label - TITLE_GAP, rowSpacing: ROW_SPACING });
    const naturalStatusY = -h / 2 + STATUS_GAP;
    const statusY = rowYs.length > 0
      ? Math.min(naturalStatusY, rowYs[rowYs.length - 1] - STATUS_ROW_GAP)
      : naturalStatusY;
    return { height: h, top, rowYs, statusY, statusTop: statusY + STATUS_HEIGHT };
  };
  const asked = place(height);
  if (asked.statusY >= -height / 2 && asked.statusTop <= asked.top - TYPE_SCALE.label * LINE_HEIGHT) return asked;
  return place(Math.max(height, readoutHeightFor({ rowCount })));
}

/**
 * A screen carrying a title, `LABEL value` rows in mono padded to a common column,
 * and a status line, all on one left margin. Geometry is
 * built once in the constructor; every update method below only mutates an
 * existing troika Text's `.text` and calls `.sync()` — it never rebuilds a
 * mesh, so a presenter can call `setValue`/`setStatus` every tick without
 * paying for new geometry.
 *
 * **Scope, corrected.** This used to claim it was extracted from MazeBoard's
 * `_buildReadouts`, Connect4Board's header/footer and HashBoard's readout, and that
 * those were copies of it. Audited during the M1–M3 migration, they are not: all
 * three draw a centred title and a centred status line straight onto a backboard
 * that is already part of their exhibit's own architecture, with no label/value
 * rows and no backing box of their own. Migrating them would mean either adding a
 * redundant second backing or teaching this class a no-backing mode, and would turn
 * centred lines into a left-aligned padded column — a visible change, for no
 * reduction in duplication. They were left alone deliberately.
 *
 * `ControlLegend` was the real duplication in those exhibits, and all five copies
 * of it are migrated.
 */
export class ReadoutBoard {
  constructor({
    title = '', rows = [], width = 1.0, height = 1.0, materials = null,
  } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'readoutBoard';
    this.width = width;
    const laid = layoutReadout({ rowCount: rows.length, height });
    // Possibly taller than asked for; see layoutReadout.
    this.height = laid.height;

    // A bare board (tests, a presenter with no library) still wears the palette.
    this._own = materials ? null : new MaterialLibrary(null);
    this._screen = screen(materials ?? this._own, { width, height: this.height, depth: 0.05 });
    this.group.add(this._screen);
    const faceZ = this._screen.userData.face.position.z;
    const { top, rowYs } = laid;

    this._titleText = createText({
      text: title,
      size: TYPE_SCALE.label * 0.85,
      color: TITLE_COLOR,
      lineHeight: LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'top',
      maxWidth: width - 0.12,
    });
    this._titleText.position.set(-width / 2 + 0.06, top, faceZ);
    this.group.add(this._titleText);


    // Widest label plus two spaces, so `setValue` can pad every label to the
    // same column and the values align down the board. A row with an empty
    // label contributes nothing, so a single-unlabelled-row board stays flush
    // left rather than gaining phantom indentation.
    this._labelColumn = rows.reduce((w, r) => Math.max(w, r.label.length), 0);
    if (this._labelColumn > 0) this._labelColumn += 2;

    this._rows = new Map();
    rows.forEach((row, i) => {
      const text = createText({
        font: FONT.mono,
        text: row.label,
        size: TYPE_SCALE.body,
        color: PALETTE.coolRamp[1],
        emissive: true,
        emissiveIntensity: 1.1,
        letterSpacing: 0.005,
        lineHeight: LINE_HEIGHT,
        anchorX: 'left',
        anchorY: 'top',
        maxWidth: width - 0.12,
      });
      text.position.set(-width / 2 + 0.06, rowYs[i], faceZ);
      this.group.add(text);
      this._rows.set(row.key, { text, label: row.label });
    });

    this._statusText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.4,
      lineHeight: LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'bottom',
      maxWidth: width - 0.12,
    });
    // Placed by layoutReadout: below the last row when the rows reach that far down,
    // and on a board grown to hold it when even that would leave the board.
    const { statusY } = laid;
    this._statusText.position.set(-width / 2 + 0.06, statusY, faceZ);
    this.group.add(this._statusText);
  }

  setTitle(text) {
    this._titleText.text = text;
    this._titleText.sync();
  }

  /**
   * Updates one row's displayed value in place — no geometry rebuild.
   *
   * The label is padded to a common column width rather than merely separated
   * by a space. Every row is monospace, so padding makes the values line up
   * vertically into a table; concatenating them directly produced
   * "COORDc:(16,15)" and "BRUSH5px", which read as corrupted text rather than
   * as labelled readings.
   */
  setValue(key, value) {
    const row = this._rows.get(key);
    if (!row) throw new Error(`ReadoutBoard: unknown row key "${key}"`);
    row.text.text = `${row.label.padEnd(this._labelColumn)}${value}`;
    row.text.sync();
  }

  setStatus(text) {
    this._statusText.text = text;
    this._statusText.sync();
  }

  dispose() {
    disposeText(this._titleText);
    disposeText(this._statusText);
    for (const { text } of this._rows.values()) disposeText(text);
    disposePart(this._screen);
    this._own?.dispose();
  }
}
