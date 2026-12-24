import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Board } from '../core/Board.js';
import { WinScan } from '../core/WinScan.js';
import { Connect4Board, PLINTH_HEIGHT } from './Connect4Board.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

const ROWS = 6;
const COLS = 7;

// Seconds per scan-window step during the sweep animation. 69 total windows
// on a 6x7 board (see the presenter report) makes for a ~1s sweep at this
// pace — long enough to read as a real sweep, short enough not to stall play.
const SCAN_INTERVAL = 0.015;

const PLAYER_LABEL = { 1: 'PLAYER 1', 2: 'PLAYER 2' };

// --- Dock framing -----------------------------------------------------------
// 1.75/+0.95/+0.85 (this file's original values) clipped the console hint
// almost entirely off the bottom of frame (NDC y = -0.98, against the +/-1
// frustum) — confirmed live by projecting the hint and the panel's own top
// corner through the real camera/projection matrices. At 2.1/+0.95/+0.70
// the hint lands at y = -0.65 and the panel's top corner at y = +0.72, both
// comfortably inside frame instead.
const DOCK_DISTANCE = 2.1;
const DOCK_CAMERA_Y = PLINTH_HEIGHT + 0.95;
const DOCK_LOOKAT_Y = PLINTH_HEIGHT + 0.70;
const OPERATE_MARGIN = 0.7;

/**
 * Connect4's board, driven by the real Board core. Board.step() already
 * knows the winner (it runs WinScan to completion internally to decide when
 * the drop ends the game), but that alone would make the win appear
 * instantly with nothing to watch. So after every drop this presenter runs
 * its *own* WinScan over the resulting grid — the same real core, run again
 * on the same deterministic input — and steps it one scan window per frame
 * interval, so the four directional sweeps visibly cross the board as light
 * before the winning four (if any) lock and highlight.
 */
export class Connect4Exhibit extends Exhibit {
  /** See Game2048Exhibit's own constructor comment: `facing` -1 mirrors the
   * whole apparatus for a south-wall alcove opening toward -z instead. */
  constructor({ position, facing = 1 }) {
    super({
      id: 'connect-4',
      wing: 'algorithms',
      title: 'Connect Four',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x, y: position.y, z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.2,
      depth: 'light',
    });

    if (facing === -1) this.group.rotation.y = Math.PI;

    this.core = new Board({ rows: ROWS, cols: COLS });
    this._scan = null;
    this._scanTimer = 0;
    this._proximate = false;
  }

  /** From the floor only E works; docked, the column keys do (spec C4). */
  get prompt() { return 'DROP  [E]'; }

  get dockedPrompt() { return 'DROP  [1-7]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.board = new Connect4Board({ rows: ROWS, cols: COLS, materials });
    this.group.add(this.board.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.6 });
    this._strip = seatEngagePlate(materials, this.plate, { width: 0.6, y: this.board.pedestalHeight * 0.55, front: this.board.bodyFrontZ });
    this.group.add(this._strip, this.plate.group);

    const spot = new THREE.SpotLight(0xe4ecf2, 9, 5.5, 0.38, 0.35, 1.6);
    spot.position.set(0, this.board.panelTopY + 1.6, this.board.consoleFrontZ - 0.3);
    spot.target.position.set(0, (PLINTH_HEIGHT + this.board.panelTopY) / 2, this.board.faceZ);
    this.group.add(spot, spot.target);

    this._refreshStatus(this.core.state);
  }

  dispose() {
    this.board?.dispose();
    this.plate?.dispose();
    disposeCasework(this._strip);
    super.dispose?.();
  }

  onEngage() { super.onEngage(); }

  onRelease() { super.onRelease(); }

  onIntent(intent) {
    for (const ch of intent.text) {
      if (ch === 'r' || ch === 'R') { this._reset(); continue; }
      const col = Number(ch) - 1;
      if (Number.isInteger(col) && col >= 0 && col < COLS) this._drop(col);
    }
  }

  /**
   * One snapshot before the drop and one after. `core.state` copies the 6x7 grid
   * on every read, and a drop used to take four of them (the guard, the disc sync,
   * the scan and the status).
   */
  _drop(col) {
    if (this._scan) return; // a sweep is already playing — let it finish
    const before = this.core.state;
    if (before.gameOver) return;
    if (before.grid[0][col] !== 0) return; // column full

    this.core.step(col);
    const after = this.core.state;
    this.board?.syncDiscs(after.grid);

    // Drive a fresh, real WinScan over the post-drop grid so the sweep the
    // visitor watches is genuine work, not a replay of Board's own internal
    // (already-finished) scan. `after.grid` is already a copy, so the scan
    // owns it.
    this._scan = new WinScan({ grid: after.grid });
    this._scanTimer = 0;
    this.board?.setStatus('SCANNING...');
  }

  _reset() {
    this.board?.pulseReset();
    this.core.reset();
    this._scan = null;
    this.board?.clearWin();
    this._refreshStatus(this.core.state);
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.board?.tick(dt);
    this.plate?.setActive(this.engaged || this._proximate === true);
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);

    if (!docked || !this._scan) return;

    this._scanTimer += dt;
    while (this._scanTimer >= SCAN_INTERVAL && this._scan) {
      this._scanTimer -= SCAN_INTERVAL;
      this._advanceScan();
    }
  }

  _advanceScan() {
    const { done, events } = this._scan.step();
    for (const event of events) {
      if (event.type === 'scan') this.board?.setActiveWindow(event.cells);
      if (event.type === 'win') this.board?.highlightWin(event.cells);
    }
    if (done) {
      this.board?.clearScan();
      this._scan = null;
      this._refreshStatus(this.core.state);
    }
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  /** The turn, the winner or the draw, read from `state` (a Board `.state`); also syncs the discs. */
  _refreshStatus(state) {
    if (!this.board) return;
    this.board.syncDiscs(state.grid);
    let text;
    if (state.winner !== null) text = `${PLAYER_LABEL[state.winner]} WINS`;
    else if (state.draw) text = 'DRAW — BOARD FULL';
    else text = `${PLAYER_LABEL[state.currentPlayer]}'S TURN`;
    this.board.setStatus(text);
  }
}
