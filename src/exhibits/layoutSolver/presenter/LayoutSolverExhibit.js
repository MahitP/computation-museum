import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { LayoutSession, VIEWPORT_RANGE } from '../core/LayoutSession.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard, readoutHeightFor } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { knob, lever, discPlate, releaseGeometry } from '../../../world/build/Kit.js';
import {
  consolePlinth, framedPanel, seatEngagePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

// Dock framing, inside the ~2.6 m legibility cap. The apparatus is kept short
// deliberately (a stage frame plus a low plinth) so the whole span from title
// to legend fits a 58 deg vertical FOV without pulling back — the mistake that
// cost Paint Studio and the Spell Checker a staging pass each.
const DOCK_DISTANCE = 2.4;
// Derived, not nudged. With the camera at Hc, look-at at Hl, distance d and a
// 58 deg vertical FOV, the top ray reaches
//   Hc + d * tan(atan((Hl - Hc)/d) + 29deg).
// At Hc 2.2 / Hl 1.86 / d 2.4 that is 3.118 m, and the title's glyphs reach
// ~3.16 m — it is bottom-anchored, so its own cap height sits *above* its
// anchor, which is the 4 cm that clipped it. Raising the pair lifts the top
// ray to ~3.27 m; the reduced title gap below buys the rest of the margin.
// With the three-row readout at its full height (see STAGE_GAP) the title's
// capitals reach 3.17 m, against the top ray's 3.23 m at the title's own plane.
const DOCK_CAMERA_Y = 2.32;
const DOCK_LOOKAT_Y = 1.98;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.7;
// Six legend entries need roughly 2.1 m of glyph width at TYPE_SCALE.caption;
// 3.0 m leaves real gaps between them rather than letting adjacent entries'
// text touch, which is what a narrower strip did on two earlier exhibits.
const CONSOLE_WIDTH = 3.0;
const READOUT_STANDOFF = 0.2;
const READOUT_ROWS = [
  { key: 'viewport', label: 'VIEWPORT' },
  { key: 'candidate', label: 'TESTING' },
  { key: 'verdict', label: 'VERDICT' },
];
/**
 * The board that holds three rows and keeps its status line on it: 0.6475 m, read
 * from ReadoutBoard rather than picked. At the 0.50 it was, the status line was drawn
 * wholly below the board, so 'ADMISSIBLE n REJECTED m', the verdict of the whole
 * sweep, floated over the plinth (audit-7).
 */
const READOUT_HEIGHT = readoutHeightFor({ rowCount: READOUT_ROWS.length });
/**
 * The stage's bottom edge above the readout's top: 0.06, not the 0.14 it was, which
 * pays for most of the 0.1475 m the taller readout added, so the title still fits
 * under the dock camera's top ray (see DOCK_CAMERA_Y). The readout's face is 8.5 cm in
 * front of the stage, and the camera 0.52 m above its top edge, so from the dock the
 * readout covers the stage plane only up to 1.78 m, 8 cm under the stage at its
 * widest.
 */
const STAGE_GAP = 0.06;
const STAGE_CLEARANCE = READOUT_STANDOFF + READOUT_HEIGHT + STAGE_GAP;

// The stage is a fixed physical frame; the *viewport* the solver reasons about
// is drawn inside it at scale, so a visitor sees the viewport shrink and grow
// against an unmoving reference rather than everything moving at once.
const STAGE_SIZE = 1.15;
const UNITS_PER_METRE = VIEWPORT_RANGE.max / STAGE_SIZE;

const LEGEND_ENTRIES = [
  { keys: '[-][=]', label: 'VIEWPORT' },
  { keys: '[ENTER]', label: 'STEP' },
  { keys: '[R]', label: 'RUN' },
  { keys: '[/]', label: 'RESET' },
];

/**
 * The Layout Solver.
 *
 * The tictactoe repository "manages board state using a 2D array while
 * dynamically resizing the interface to adapt to different window sizes." That
 * resize is a constraint-satisfaction problem, and this exhibit makes the solve
 * visible rather than showing only its answer.
 *
 * The rejections carry the teaching. A candidate that dies is drawn as a
 * rejected outline and the readout names the constraint that killed it, so the
 * visitor watches candidates fail for stated reasons and only then sees one
 * selected. `Candidates` sweeps cell size upward on purpose: small candidates
 * die against the minimum cell size, large ones against the viewport, and the
 * admissible band sits between — so the chosen layout is never merely the first
 * one that happened to work.
 */
export class LayoutSolverExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    const stageCentreY = PLINTH_HEIGHT + STAGE_CLEARANCE + STAGE_SIZE / 2;
    super({
      id: 'layout-solver',
      wing: 'graphics',
      title: 'Layout Solver',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      // Past the dock camera, so the visitor's own body never enters the framed
      // shot. Every earlier exhibit in this museum got this wrong once.
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.5,
      depth: 'light',
      // The plinth is the widest thing here: 3.0 m plus 0.1 m either side keeps it
      // in frame on a narrow viewport, where the 3.9 m default pulled the camera 22%
      // further back than this console needs (audit-7).
      frameWidth: CONSOLE_WIDTH + 0.2,
    });

    this.facing = facing;
    this._stageCentreY = stageCentreY;
    this.core = new LayoutSession({});
    this._running = false;
    this._stepTimer = 0;
    this._cells = [];
    this._candidateOutline = null;
  }

  get prompt() { return 'OPERATE  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js). The apparatus footprint (spec
    // A10): the box the character and the camera cannot enter. The stage stands
    // above it, so the plinth is the floor print.
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    // --- the stage: a fixed frame the viewport is drawn inside ---------------
    // A black-steel framed display with a graphite inset, its face 1 mm behind
    // the viewport, on two posts from the deck.
    const backing = framedPanel(materials, { width: STAGE_SIZE + 0.5, height: STAGE_SIZE + 0.42, depth: 0.05 });
    backing.position.set(0, this._stageCentreY, -0.005 - backing.userData.face);
    this.group.add(backing);
    const backPosts = posts(materials, {
      xs: [-0.5, 0.5], y0: PLINTH_HEIGHT, y1: this._stageCentreY, z: backing.position.z - 0.035,
    });
    this.group.add(backPosts);
    this._parts.push(backing, backPosts);

    this._stage = new THREE.Group();
    this._stage.position.set(0, this._stageCentreY, 0);
    this.group.add(this._stage);

    // The viewport boundary — the thing the crank changes. Cool ramp, because
    // it is algorithm state, not something the visitor touches directly.
    this._viewportFrame = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.008),
      new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[0], toneMapped: false }),
    );
    this._stage.add(this._viewportFrame);

    // The candidate currently under test, drawn over the viewport so a visitor
    // sees exactly how it overflows when `mustFitInside` rejects it.
    this._candidateOutline = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.006),
      new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[1], toneMapped: false, transparent: true, opacity: 0.45 }),
    );
    this._candidateOutline.position.z = 0.014;
    this._stage.add(this._candidateOutline);

    // Nine cells for the selected 3x3 layout. Built once, repositioned on
    // selection — never rebuilt, so recomputing costs no geometry.
    const cellMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[2], toneMapped: false });
    this._cellMaterial = cellMaterial;
    for (let i = 0; i < 9; i += 1) {
      const cell = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.01), cellMaterial);
      cell.position.z = 0.024;
      cell.visible = false;
      this._stage.add(cell);
      this._cells.push(cell);
    }

    this._titleText = createText({
      text: 'Layout Solver',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._titleText.position.set(0, this._stageCentreY + STAGE_SIZE / 2 + 0.05, 0.02);
    this.group.add(this._titleText);

    this.readout = new ReadoutBoard({
      title: 'Solver readout',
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

    // The crank: the one amber object here, because it is the only thing the
    // visitor manipulates. Everything else on this apparatus is state. A real
    // crank: a knurled hub on a brushed escutcheon, and an upright handle off
    // centre, so its turn reads from across the room.
    const crankMaterial = new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.9, roughness: 0.4, metalness: 0.3,
    });
    const crankBase = new THREE.Mesh(discPlate(0.062, 0.004), materials.get('brushedSteel'));
    crankBase.position.set(-CONSOLE_WIDTH / 2 + 0.42, PLINTH_HEIGHT, 0.16);
    crankBase.receiveShadow = true;
    this.group.add(crankBase);
    this._parts.push(crankBase);
    const crank = new THREE.Group();
    crank.name = 'crank';
    const hub = new THREE.Mesh(knob(0.05, 0.028), crankMaterial);
    const handle = new THREE.Mesh(lever(0.06, { radius: 0.006, ball: 0.012 }), crankMaterial);
    handle.position.set(0.032, 0.028, 0);
    crank.add(hub, handle);
    crank.position.set(-CONSOLE_WIDTH / 2 + 0.42, PLINTH_HEIGHT + 0.004, 0.16);
    this.group.add(crank);
    this._crank = crank;
    this._crankMaterial = crankMaterial;

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    const spot = new THREE.SpotLight(0xe4ecf2, 7.0, 5.8, 0.34, 0.75, 1.5);
    spot.position.set(0, this._stageCentreY + 1.5, 1.05);
    spot.target.position.set(0, this._stageCentreY, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }

  /** Solver units to stage metres. */
  _toMetres(units) { return units / UNITS_PER_METRE; }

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
    if (ch === '-') this.core.setViewport(this.core.viewport - 10);
    else if (ch === '=' || ch === '+') this.core.setViewport(this.core.viewport + 10);
    else if (ch === 'r' || ch === 'R') this._running = true;
    else if (ch === '/') { this.core.reset(); this._running = false; }
    else return;
    this._refresh();
  }

  _refresh() {
    const s = this.core.state;

    // Viewport frame, at stage scale.
    const vm = this._toMetres(s.viewport);
    this._viewportFrame.scale.set(vm, vm, 1);

    // Crank angle tracks the viewport across its declared range, so the control
    // visibly reflects the value it sets rather than being decorative.
    const t = (s.viewport - VIEWPORT_RANGE.min) / (VIEWPORT_RANGE.max - VIEWPORT_RANGE.min);
    this._crank.rotation.y = -1.1 + t * 2.2;

    // The candidate under test — the one whose verdict the readout is naming.
    const tested = s.index > 0 ? s.index - 1 : 0;
    const cellSize = 6 + tested; // Candidates sweeps cellSize from 6 upward, step 1
    const cw = this._toMetres(s.cols * cellSize + (s.cols - 1) * s.gutter);
    const chh = this._toMetres(s.rows * cellSize + (s.rows - 1) * s.gutter);
    this._candidateOutline.visible = s.index > 0 && !s.done;
    this._candidateOutline.scale.set(Math.max(cw, 0.001), Math.max(chh, 0.001), 1);

    // The selected layout's nine cells, only once a selection exists.
    const best = s.best;
    for (let i = 0; i < 9; i += 1) this._cells[i].visible = false;
    if (best) {
      const cm = this._toMetres(best.cellSize);
      const gm = this._toMetres(best.gutter);
      const spanX = s.cols * cm + (s.cols - 1) * gm;
      const spanY = s.rows * cm + (s.rows - 1) * gm;
      for (let r = 0; r < s.rows; r += 1) {
        for (let c = 0; c < s.cols; c += 1) {
          const cell = this._cells[r * s.cols + c];
          cell.visible = true;
          cell.scale.set(cm * 0.92, cm * 0.92, 1);
          cell.position.x = -spanX / 2 + cm / 2 + c * (cm + gm);
          cell.position.y = spanY / 2 - cm / 2 - r * (cm + gm);
        }
      }
    }

    this.readout.setValue('viewport', `${s.viewport}u  min cell ${s.minCell}u`);
    this.readout.setValue('candidate', s.done ? '--' : `cell ${cellSize}u  (${s.index}/${s.total})`);

    if (s.done) {
      this.readout.setValue('verdict', best ? `SELECTED cell ${best.cellSize}u` : 'NO LAYOUT FITS');
      this.readout.setStatus(`ADMISSIBLE ${s.admissible}   REJECTED ${s.rejected}`);
    } else if (s.lastRejection) {
      // Name the constraint that killed it. "Rejected" alone teaches nothing.
      const reason = s.lastRejection.reasons[0];
      this.readout.setValue('verdict', `REJECTED — ${reason.name}`);
      this.readout.setStatus(`ADMISSIBLE ${s.admissible}   REJECTED ${s.rejected}`);
    } else {
      this.readout.setValue('verdict', 'ADMISSIBLE');
      this.readout.setStatus(`ADMISSIBLE ${s.admissible}   REJECTED ${s.rejected}`);
    }
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked || !this._running) return;

    // Reduced-motion visitors never reach this path: [ENTER] single-steps and
    // is the primary control; [R] is an opt-in fast-forward.
    this._stepTimer += dt;
    let stepped = false;
    while (this._running && this._stepTimer >= 0.07) {
      this._stepTimer -= 0.07;
      const { done } = this.core.step();
      stepped = true;
      if (done) this._running = false;
    }
    // Only on a tick that stepped: at a 0.07 s step, three ticks in four used to
    // rebuild the state snapshot and the readout's strings for nothing (audit-7).
    if (stepped) this._refresh();
  }

  setProximate(value) { this._proximate = value; }

  /**
   * Everything this presenter made for itself. The viewport frame's, the candidate
   * outline's and the crank's materials were never disposed (audit-7): a sector's
   * teardown frees geometry only, and leaves materials to the shared library, which
   * never owned these. The casework's materials are the library's; its geometry is
   * the kit's, given back by reference.
   */
  dispose() {
    if (this._titleText) disposeText(this._titleText);
    for (const mesh of [this._viewportFrame, this._candidateOutline]) {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
    }
    for (const mesh of this._crank?.children ?? []) releaseGeometry(mesh.geometry);
    this._crankMaterial?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
    for (const cell of this._cells) cell.geometry.dispose();
    this._cellMaterial?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
  }
}
