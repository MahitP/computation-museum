import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { PaintDocument } from '../core/PaintDocument.js';
import { interpolate } from '../core/StrokeSampler.js';
import { PaintCanvas, CANVAS_W, CANVAS_H } from './PaintCanvas.js';
import {
  PaintConsole, PLINTH_HEIGHT, CANVAS_CLEARANCE, PIGMENT_SWATCHES, CONSOLE_WIDTH,
} from './PaintConsole.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';

const DEFAULT_BRUSH_WIDTH = 3;
const CURSOR_START = { x: Math.floor(CANVAS_W / 2), y: Math.floor(CANVAS_H / 2) };
const MIN_BRUSH_WIDTH = 1;
const MAX_BRUSH_WIDTH = 9;

// --- Dock framing -----------------------------------------------------------
// 2.6, not the original 3.2: 3.2 was *not* under this project's ~2.6 m
// legibility cap despite an old comment here claiming it was — that comment
// was simply wrong, and this project's own minReadableSize(3.2) (=0.0727 m)
// exceeds TYPE_SCALE.caption (0.055 m) outright. At 2.6 m, measured live off
// real rendered pixels (a capital glyph's own row count on the raw
// 2880x1800 canvas at devicePixelRatio 2, so device px / 2 = CSS px, on a
// 1440x900 viewport): TYPE_SCALE.caption renders at ~15.5 px cap height
// (comfortably clear of the previous exhibit's 7.3 px failure and above the
// 13.2 px reference this project treats as readable) and TYPE_SCALE.body at
// ~18 px. DOCK_CAMERA_Y/DOCK_LOOKAT_Y were re-centred alongside the distance
// change, not just reduced in lockstep with it — the apparatus's own top
// (title) and its lowest must-stay-visible content (the control legend) sit
// far enough apart that no single (camera height, look-at height) pair fits
// both inside a 58 deg vertical FOV at 2.6 m without shrinking the
// apparatus itself too (see PaintCanvas.js's CELL comment for that half of
// the fix); centring the frustum on their midpoint, rather than leaving the
// original low look-at height that wasted frustum room below the plinth, is
// what makes the closer distance fit both ends at once.
const DOCK_DISTANCE = 2.6;
const DOCK_CAMERA_Y = 2.4;
const DOCK_LOOKAT_Y = 1.85;
const OPERATE_MARGIN = 0.8;

/**
 * The easel, driven by the real PaintDocument core. Movement (WASD) always
 * steps the pen cursor; it never itself adds a raw sample -- that is the
 * visitor's own explicit act (Space), the same way a real pointer only
 * samples when its button is down. This makes the visitor their own sparse
 * sampler: they choose exactly when a raw point lands, so the interpolator's
 * gap-filling between two widely-spaced drops is legible and attributable to
 * a specific decision, not an artifact of how fast they happened to move.
 *
 * The comparison grids (PaintCanvas's own RAW SAMPLES / INTERPOLATED PATH
 * thumbnails) always describe the *same* stroke: while a stroke is still
 * being sampled, both grids preview what committing right now would produce
 * (using the real `interpolate()` core function, live); once Enter commits
 * the stroke, both continue showing that just-finished stroke until the next
 * Space starts a new one.
 */
export class PaintStudioExhibit extends Exhibit {
  constructor({ position }) {
    super({
      id: 'paint-studio',
      wing: 'graphics',
      title: 'Paint Studio',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      radius: 3.0,
      depth: 'deep',
      // The console is the widest thing here, so it is what a narrow viewport must
      // keep in frame: its 3.8 m plus 0.1 m either side, not the 3.9 m default.
      frameWidth: CONSOLE_WIDTH + 0.2,
    });

    // The document's own step (STROKE_SPACING, 1 px), which `_refresh` also previews
    // with. It was 4 here, and both the canvas and the INTERPOLATED PATH thumbnail
    // showed a dotted line at the default width (see StrokeSampler.js).
    this.core = new PaintDocument({
      width: CANVAS_W, height: CANVAS_H, brushWidth: DEFAULT_BRUSH_WIDTH,
    });
    this._cursor = { ...CURSOR_START };
    this._pigmentIndex = 0;
    this.core.step({ type: 'setColor', color: PIGMENT_SWATCHES[0] });
  }

  /** On approach, the one key that works from the floor (spec C4). */
  get prompt() { return 'PAINT  [E]'; }

  /** Once docked, the key that drops a sample, the first thing a stroke needs. */
  get dockedPrompt() { return 'PAINT  [SPACE]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.console = new PaintConsole({ materials });
    this.group.add(this.console.group);

    this.canvas = new PaintCanvas({ materials });
    this._canvasY = PLINTH_HEIGHT + CANVAS_CLEARANCE;
    this.canvas.group.position.set(0, this._canvasY, 0);
    this.group.add(this.canvas.group);

    const frontZ = this.console.consoleFrontZ;
    this.operatePosition = {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z + frontZ + DOCK_DISTANCE + OPERATE_MARGIN,
    };

    this.plate = new EngagePlate({ label: this.prompt, width: 0.6 });
    this._strip = seatEngagePlate(materials, this.plate, { width: 0.6, y: PLINTH_HEIGHT * 0.55, front: this.console.bodyFrontZ });
    this.group.add(this._strip, this.plate.group);

    // angle 0.34 (not 0.42) and penumbra 0.75 (not 0.35): the original, much
    // harder-edged cone was narrow enough, and hard-edged enough, to draw a
    // visible straight line across the alcove's own side wall wherever the
    // cone's own boundary happened to cross it — confirmed live, reading as
    // a rendering artefact rather than a light source. A softer penumbra
    // spreads that boundary into a gradient too gradual to read as an edge
    // at all; the narrower angle keeps the cone itself off the side walls
    // more of the time in the first place.
    const spot = new THREE.SpotLight(0xe4ecf2, 8, 6.5, 0.34, 0.75, 1.6);
    spot.position.set(0, this._canvasY + this.canvas.panelTop + 1.2, frontZ - 0.3);
    spot.target.position.set(0, this._canvasY + this.canvas.panelTop * 0.45, -0.3);
    this.group.add(spot, spot.target);

    this._proximate = false;
    this._refresh();
  }

  onEngage() { super.onEngage(); }

  onRelease() { super.onRelease(); }

  onIntent(intent) {
    for (const ch of intent.text) this._handleKey(ch);
    if (intent.submitPressed) this._endStroke();
  }

  _handleKey(ch) {
    if (ch === 'w' || ch === 'W') this._moveCursor(0, -1);
    else if (ch === 's' || ch === 'S') this._moveCursor(0, 1);
    else if (ch === 'a' || ch === 'A') this._moveCursor(-1, 0);
    else if (ch === 'd' || ch === 'D') this._moveCursor(1, 0);
    else if (ch === ' ') this._dropSample();
    else if (ch === '-') this._setBrushWidth(this.core.state.brush.width - 1);
    else if (ch === '=' || ch === '+') this._setBrushWidth(this.core.state.brush.width + 1);
    else if (ch >= '1' && ch <= '6') this._setPigment(Number(ch) - 1);
    else if (ch === 'z' || ch === 'Z') this._undo();
    else if (ch === 'x' || ch === 'X') this._redo();
  }

  _moveCursor(dx, dy) {
    this._cursor.x = Math.max(0, Math.min(CANVAS_W - 1, this._cursor.x + dx));
    this._cursor.y = Math.max(0, Math.min(CANVAS_H - 1, this._cursor.y + dy));
    this._refresh();
  }

  _dropSample() {
    this.core.step({ type: 'sample', x: this._cursor.x, y: this._cursor.y });
    this.canvas?.pulseSample();
    this._refresh();
  }

  _endStroke() {
    this.core.step({ type: 'endStroke' });
    this._refresh();
  }

  _setBrushWidth(width) {
    const clamped = Math.max(MIN_BRUSH_WIDTH, Math.min(MAX_BRUSH_WIDTH, Math.round(width)));
    if (clamped === this.core.state.brush.width) return;
    this.core.step({ type: 'setWidth', width: clamped });
    this._refresh();
  }

  _setPigment(index) {
    this._pigmentIndex = index;
    this.core.step({ type: 'setColor', color: PIGMENT_SWATCHES[index] });
    this._refresh();
  }

  _undo() {
    this.core.step({ type: 'undo' });
    this._refresh();
  }

  _redo() {
    this.core.step({ type: 'redo' });
    this._refresh();
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate?.setActive(this.engaged || this._proximate === true);
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked) return;
    this.canvas?.tick(dt);
  }

  /** Recomputes every visible surface from the core's own current state --
   * called after every command, never left to drift. */
  _refresh() {
    if (!this.canvas || !this.console) return;
    const state = this.core.state;

    this.canvas.syncCanvas(state.strokes);
    this.canvas.setCursor(this._cursor.x, this._cursor.y);

    const pending = state.pendingSamples;
    let raw;
    let path;
    let brushWidth;
    if (pending.length > 0) {
      raw = pending;
      path = interpolate(pending, this.core.spacing);
      brushWidth = state.brush.width;
    } else if (state.strokes.length > 0) {
      const last = state.strokes[state.strokes.length - 1];
      raw = last.raw;
      path = last.path;
      brushWidth = last.width;
    } else {
      raw = [];
      path = [];
      brushWidth = state.brush.width;
    }
    this.canvas.syncComparison({ raw, path, brushWidth });

    this.console.setBrushWidth(state.brush.width);
    this.console.setPigmentIndex(this._pigmentIndex);
    this.console.setHistory({ undoDepth: state.undoDepth, redoDepth: state.redoDepth });

    const local = this.canvas.cellLocal(this._cursor.x, this._cursor.y);
    const worldX = this.position.x + local.x;
    const worldY = this.position.y + this._canvasY + local.y;
    const worldZ = this.position.z + local.z;

    // Two rows, each pairing one of the plan's required readouts with its
    // counterpart -- see PaintConsole._buildReadout for why the board stays
    // this short. "Canvas vs world" is the coordinate-systems teaching
    // point on one line (world z is dropped from the line, not from the
    // computation above: it barely moves as the cursor steps across a flat
    // panel, so x and y alone already carry the "two different frames"
    // point within the row's own text budget); "width vs pigment" is the
    // brush-properties one. void worldZ acknowledges the deliberate omission.
    void worldZ;
    this.console.readout.setValue('position',
      `c:(${this._cursor.x},${this._cursor.y})  w:(${worldX.toFixed(1)},${worldY.toFixed(1)})`);
    this.console.readout.setValue('brush',
      `${state.brush.width}px  rgb(${state.brush.color.r},${state.brush.color.g},${state.brush.color.b})`);

    const status = pending.length > 0
      ? `SAMPLING (${pending.length})`
      : `STROKES ${state.strokes.length}   UNDO ${state.undoDepth}   REDO ${state.redoDepth}`;
    this.console.readout.setStatus(status);
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  /**
   * The canvas's and the console's materials, instanced grids and texts, and the
   * plate. This exhibit had no dispose(), so none of theirs ever ran: a sector's
   * teardown frees geometry only, and the texts stayed in the distance culler's live
   * set (audit-6). Each piece disposes once; the sweep re-disposing a geometry after
   * it is harmless.
   */
  dispose() {
    this.canvas?.dispose();
    this.console?.dispose();
    this.plate?.dispose();
    disposeParts(this._strip);
    this.canvas = null;
    this.console = null;
  }
}
