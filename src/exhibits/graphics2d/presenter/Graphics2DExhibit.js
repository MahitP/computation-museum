import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Graphics2DLab, PRIMITIVES } from '../core/Lab.js';
import { RasterGrid } from './RasterGrid.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard, readoutHeightFor } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import {
  consolePlinth, framedPanel, seatEngagePlate, posts, disposeParts,
} from './ConsoleCasework.js';

const GRID_W = 28;
const GRID_H = 20;

// Dock framing: 2.45 m, inside this project's ~2.6 m legibility cap. Paint
// Studio measured ~15.5 px caption / ~18 px body cap height at 2.6 m on a
// 1440x900 viewport, so a slightly closer dock is comfortably clear. The
// apparatus is deliberately kept short — grid panel plus a low plinth — so
// the whole span from title to legend fits a 58 deg vertical FOV at this
// distance without needing to pull back (the mistake that cost Paint Studio
// and the Spell Checker a staging pass each).
const DOCK_DISTANCE = 2.45;
// Camera and look-at are centred on the apparatus's own vertical midpoint
// (control legend at ~0.95 m up to the title), not left low where frustum room
// is wasted below the plinth. Leaving them low clipped the title off the top of
// the frame -- the same mistake Paint Studio made before its staging pass. With
// the three-row readout at its full height (see READOUT_HEIGHT) the title's
// capitals reach 3.13 m, and the top ray reaches 3.20 m at the title's plane;
// the bottom ray meets the legend's plane at 0.64 m, under the legend at 0.95.
// tests/presenters/GraphicsWingExhibits.test.js holds both ends in the frame.
const DOCK_CAMERA_Y = 2.25;
const DOCK_LOOKAT_Y = 1.92;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.7;
// 3.0, not 2.6: six legend entries at TYPE_SCALE.caption need roughly 2.1 m of
// glyph width, and a 2.6 m strip left adjacent entries' text touching
// ("SCALE[,][.]" ran together, confirmed against a real screenshot). Same
// failure PaintConsole hit at seven entries, same fix.
const CONSOLE_WIDTH = 3.0;
const READOUT_STANDOFF = 0.2;
const READOUT_ROWS = [
  { key: 'shape', label: 'SHAPE' },
  { key: 'matrix', label: 'XFORM' },
  { key: 'error', label: 'ERROR' },
];
/**
 * The board that holds three rows and keeps its status line on it: 0.6475 m, read
 * from ReadoutBoard rather than picked. It was 0.50, and at 0.50 the status line,
 * pushed down to clear the third row, was drawn wholly below the board (-0.348 to
 * -0.261 against an edge at -0.25), so 'COMPLETE — n PX' floated in the standoff
 * over the plinth (audit-7). ReadoutBoard now grows such a board on its own, about
 * its centre, which would have pushed its top 7.4 cm up into the bottom grid row.
 */
const READOUT_HEIGHT = readoutHeightFor({ rowCount: READOUT_ROWS.length });
// Clearance between the plinth top and the grid panel: the raised readout's
// standoff plus its height, plus margin, so the readout never shares screen
// space with either the plinth controls below it or the grid above. The grid
// hangs GRID_DROP below the panel centre, so the grid's bottom row clears the
// readout's top by 0.12 - GRID_DROP = 0.06 m. Seen from the dock camera, 0.45 m
// above that edge, the readout (its face 8.5 cm in front of the grid) covers the
// grid plane only up to 1.78 m, 7.6 cm under the bottom row.
const PANEL_CLEARANCE = READOUT_STANDOFF + READOUT_HEIGHT + 0.12;
const GRID_DROP = 0.06;

/**
 * Where the title's capitals end above its bottom anchor: 1.095 x its size at
 * troika's default line height 1.45, from JetBrains Mono's metrics (ascender 1.02
 * em, descender 0.30, cap height 0.73): the half-leading (1.45 - 1.32) / 2 plus the
 * descender puts the baseline 0.365 em up, and the capitals reach 0.73 em above it.
 */
const TITLE_CAP_TOP = 1.095 * TYPE_SCALE.label;
/** The title's anchor above the panel's top edge. */
const TITLE_RISE = 0.06;
/**
 * Dark backing showing above the title's capitals. The backing used to stop 0.15 m
 * above the panel, under the capitals' 0.175 m, so the top third of every glyph sat
 * on the concrete alcove wall instead of the board (audit-7).
 */
const TITLE_MARGIN = 0.05;
/** Dark backing showing below the grid's bottom row, as before. */
const GRID_MARGIN = 0.09;

const LEGEND_ENTRIES = [
  { keys: '[1][2]', label: 'SHAPE' },
  { keys: '[ENTER]', label: 'STEP' },
  { keys: '[R]', label: 'RUN' },
  { keys: '[-][=]', label: 'SCALE' },
  { keys: '[,][.]', label: 'TURN' },
  { keys: '[/]', label: 'RESET' },
];

/**
 * The Graphics2D Laboratory.
 *
 * The connect4 repository says its board was "drawn from scratch… without
 * relying on built-in tools." That is a claim about primitives, and a claim
 * about primitives is only inspectable if you can watch them run. So this
 * exhibit does not draw a board — it exposes the machinery a board would need:
 * a transform acting on control points, Bresenham stepping one pixel at a time
 * with its error term on the readout, a scanline fill sweeping row by row, and
 * two layers compositing in draw order.
 *
 * Every visible pixel is produced by `Graphics2DLab`, which is pure and
 * unit-tested. Nothing here is an animation of a rasterizer; it is a rasterizer
 * with a window cut into it.
 */
export class Graphics2DExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    const panelCentreY = PLINTH_HEIGHT + PANEL_CLEARANCE + (GRID_H * 0.052) / 2;
    super({
      id: 'graphics2d-lab',
      wing: 'graphics',
      title: 'Graphics2D Laboratory',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      // Past the dock camera, so the visitor's own body never enters the
      // framed shot. Every earlier exhibit in this museum got this wrong once.
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.6,
      depth: 'light',
      // The plinth is the widest thing here: 3.0 m plus 0.1 m either side keeps it
      // in frame on a narrow viewport, where the 3.9 m default pulled the camera 22%
      // further back than this console needs (audit-7).
      frameWidth: CONSOLE_WIDTH + 0.2,
    });

    this.facing = facing;
    this._panelCentreY = panelCentreY;
    this.core = new Graphics2DLab({ width: GRID_W, height: GRID_H });
    this._running = false;
    this._stepTimer = 0;
  }

  get prompt() { return 'OPERATE  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js): walnut on a toe-kick under a
    // graphite deck. The apparatus footprint (spec A10): the box the character
    // and the camera cannot enter. The panel stands above it, so the plinth is
    // the floor print.
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    // --- the raster panel, on a dark backing so pixels read against it ------
    this.grid = new RasterGrid({ width: GRID_W, height: GRID_H });
    const titleY = this._panelCentreY + this.grid.panelHeight / 2 + TITLE_RISE;
    const backingTop = titleY + TITLE_CAP_TOP + TITLE_MARGIN;
    const backingBottom = this._panelCentreY - GRID_DROP - this.grid.panelHeight / 2 - GRID_MARGIN;
    // A display, not a slab: a black-steel frame round a graphite inset, the
    // pixels standing in its recess 1 mm off the inset.
    const backing = framedPanel(materials, {
      width: this.grid.panelWidth + 0.12, height: backingTop - backingBottom, depth: 0.05,
    });
    backing.position.set(0, (backingTop + backingBottom) / 2, -0.007 - backing.userData.face);
    this.group.add(backing);
    this._backing = backing;
    // Carried on two posts from the deck, behind the readout, not hung on nothing.
    const backPosts = posts(materials, {
      xs: [-0.6, 0.6], y0: PLINTH_HEIGHT, y1: backing.position.y, z: backing.position.z - 0.035,
    });
    this.group.add(backPosts);
    this._parts.push(backing, backPosts);

    this.grid.group.position.set(0, this._panelCentreY - GRID_DROP, 0);
    this.group.add(this.grid.group);

    this._titleText = createText({
      text: 'Graphics 2D laboratory',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._titleText.position.set(0, titleY, 0.02);
    this.group.add(this._titleText);

    // --- readout, raised clear of the plinth controls -----------------------
    this.readout = new ReadoutBoard({
      title: 'Raster readout',
      width: CONSOLE_WIDTH - 0.3,
      height: READOUT_HEIGHT,
      materials,
      rows: READOUT_ROWS,
    });
    // From the board's own height, which is READOUT_HEIGHT unless ReadoutBoard ever
    // needs more, so its bottom edge stays READOUT_STANDOFF over the plinth.
    this.readout.group.position.set(0, PLINTH_HEIGHT + READOUT_STANDOFF + this.readout.height / 2, 0.06);
    this.group.add(this.readout.group);
    // The readout stands on two short legs over the deck.
    const legs = posts(materials, {
      xs: [-0.9, 0.9], y0: PLINTH_HEIGHT, y1: this.readout.group.position.y, z: 0.06 - 0.035,
    });
    this.group.add(legs);
    this._parts.push(legs);

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 0.1 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    // Accent light: narrow and soft. A wide, hard cone reads as an artefact
    // (the mistake Paint Studio's first spotlight made).
    const spot = new THREE.SpotLight(0xe4ecf2, 7.5, 6.0, 0.34, 0.75, 1.5);
    spot.position.set(0, this._panelCentreY + 1.6, 1.1);
    spot.target.position.set(0, this._panelCentreY, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }


  onEngage() {
    super.onEngage();
    this.core.reset();
    this._running = false;
    this._refresh();
  }

  onRelease() {
    super.onRelease();
    this._running = false;
  }

  onIntent(intent) {
    for (const ch of intent.text) this._handleKey(ch);
    if (intent.submitPressed) { this.core.step(); this._refresh(); }
  }

  _handleKey(ch) {
    const t = this.core.transform;
    if (ch === '1') this.core.setPrimitive(PRIMITIVES[0]);
    else if (ch === '2') this.core.setPrimitive(PRIMITIVES[1]);
    else if (ch === 'r' || ch === 'R') this._running = true;
    else if (ch === '/') { this.core.reset(); this._running = false; }
    else if (ch === '-') this.core.setTransform({ scale: Math.max(0.25, t.scale - 0.25) });
    else if (ch === '=' || ch === '+') this.core.setTransform({ scale: Math.min(3, t.scale + 0.25) });
    else if (ch === ',') this.core.setTransform({ theta: t.theta - Math.PI / 12 });
    else if (ch === '.') this.core.setTransform({ theta: t.theta + Math.PI / 12 });
    else return;
    this._refresh();
  }

  _refresh() {
    const s = this.core.state;
    this.grid.update(s.buffer);
    this.readout.setValue('shape', s.primitive.toUpperCase());
    this.readout.setValue('matrix', `s:${s.transform.scale.toFixed(2)} r:${(s.transform.theta * 180 / Math.PI).toFixed(0)}deg`);
    this.readout.setValue('error', s.error === null ? `span ${s.spanIndex}/${s.spanCount}` : `${s.error}`);
    this.readout.setStatus(s.done ? `COMPLETE — ${s.plotted} PX` : `PLOTTED ${s.plotted}`);
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked || !this._running) return;

    // Fast-forward exhausts ready steps in one tick, the same shape
    // MazeExplorer's MAX speed uses. Reduced-motion visitors never enter this
    // path at all: [ENTER] single-steps and is the primary control.
    this._stepTimer += dt;
    let stepped = false;
    while (this._running && this._stepTimer >= 0.045) {
      this._stepTimer -= 0.045;
      const { done } = this.core.step();
      stepped = true;
      if (done) this._running = false;
    }
    // Only on a tick that stepped: `core.state` composites the 560-cell buffer and
    // the readout builds four strings, and at a 0.045 s step two ticks in three
    // used to do that for a picture that had not changed (audit-7).
    if (stepped) this._refresh();
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    this.grid?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
  }
}
