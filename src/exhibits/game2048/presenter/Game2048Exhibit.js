import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Board } from '../core/Board.js';
import { GameBoard, TABLE_TOP_Y } from './GameBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

const BOARD_SIZE = 4;
const DEFAULT_SEED = 7;

/**
 * How far each [R] moves the seed on. Reset used to re-seed mulberry32 with the
 * constant 7, so every reset dealt the identical opening and the identical spawn
 * sequence (audit-6). A prime stride, like the maze's SEED_STRIDE, gives each
 * reset its own game while keeping the run reproducible: the n-th reset of a
 * visit always deals the same board.
 */
export const SEED_STRIDE = 7919;

const KEY_TO_DIRECTION = {
  w: 'up', a: 'left', s: 'down', d: 'right',
};

// --- Dock framing -----------------------------------------------------------
// Head-on, comfortably under the 2.6 m legibility gate (see DiegeticText.js).
// 1.55/+0.85/+0.45 (this file's original values) clipped the console hint
// text off the bottom of frame once BACKBOARD_HEIGHT grew to fit the
// backboard's own four text blocks without overlapping — confirmed live by
// projecting the hint's and the backboard's own top corners through the
// real camera/projection matrices: at 1.8/+0.72/+0.36 the hint lands at NDC
// y = -0.68 and the backboard's top corners at y = +0.44, both comfortably
// inside the +/-1 frustum instead of the hint's original -1.4 (off-frame).
const DOCK_DISTANCE = 1.8;
const DOCK_CAMERA_Y = TABLE_TOP_Y + 0.72;
const DOCK_LOOKAT_Y = TABLE_TOP_Y + 0.36;
const OPERATE_MARGIN = 0.7;

/**
 * 2048's board, driven by the real Board core: WASD slides the grid, and the
 * secondary LockMatrix — the mechanism that stops a tile merging twice in one
 * move — is rendered directly as a rail of physical latches above the tiles,
 * one per cell, dropping and lighting exactly when that cell locks.
 */
export class Game2048Exhibit extends Exhibit {
  /**
   * `facing` is 1 for an alcove opening toward +z (the convention every
   * earlier exhibit in this museum assumes) or -1 for one opening toward -z
   * (a south wall, where the visitor approaches from the north instead) —
   * this exhibit's own alcove is the first of that kind, so the sign has to
   * be threaded through explicitly rather than assumed.
   */
  constructor({ position, facing = 1 }) {
    super({
      id: 'game-2048',
      wing: 'algorithms',
      title: '2048',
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

    this.core = new Board({ size: BOARD_SIZE, seed: DEFAULT_SEED });
    this._resets = 0;
    this._moves = 0;
    this._proximate = false;
  }

  get prompt() { return 'PLAY  [E]'; }

  get dockedPrompt() { return 'PLAY  [WASD]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.board = new GameBoard({ size: BOARD_SIZE, materials });
    this.group.add(this.board.group);

    // Seated in a brass engage strip on the walnut front, as Hello World's is.
    // (Centred 0.02 m out, it once floated 1.4 cm proud of the pedestal, audit-6.)
    this.plate = new EngagePlate({ label: this.prompt, width: 0.55 });
    this._strip = seatEngagePlate(materials, this.plate, {
      width: 0.55, y: this.board.pedestalHeight * 0.55, front: this.board.consoleFrontZ,
    });
    this.group.add(this._strip, this.plate.group);

    // Tight cone (see the Maze Explorer/Spell Checker reports for why a
    // wider one washes out the alcove's own recess contrast).
    const spot = new THREE.SpotLight(0xe4ecf2, 8, 5, 0.36, 0.35, 1.6);
    spot.position.set(0, 3.2, this.board.consoleFrontZ - 0.3);
    spot.target.position.set(0, TABLE_TOP_Y, this.board.backboardZ * 0.4);
    this.group.add(spot, spot.target);

    this._sync();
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
      const lower = ch.toLowerCase();
      if (lower === 'r') { this._reset(); continue; }
      const direction = KEY_TO_DIRECTION[lower];
      if (direction) this._move(direction);
    }
  }

  /**
   * One slide. Counted only when something moved: pressing 'a' against the left
   * wall used to add a move although the board, the score and the spawn sequence
   * were all untouched (audit-6). Board.step reports it as `events[0].moved`.
   * The board is still synced, because the core resets its lock matrix on every
   * step, so the latches the last real move raised come down either way.
   */
  _move(direction) {
    const { events } = this.core.step(direction);
    if (events[0]?.moved === true) this._moves += 1;
    this._sync();
  }

  _reset() {
    this.board?.pulseReset();
    this._resets += 1;
    this.core.seed = DEFAULT_SEED + this._resets * SEED_STRIDE;
    this.core.reset();
    this._moves = 0;
    this._sync();
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.board?.tick(dt);
    this.plate?.setActive(this.engaged || this._proximate === true);
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  /**
   * Board and readout from one snapshot. `core.state` copies the grid and the
   * lock matrix on every read, and a move used to take three of them.
   */
  _sync() {
    if (!this.board) return;
    const state = this.core.state;
    this.board.sync(state);
    this.board.setReadout({
      score: state.score,
      moves: this._moves,
      status: state.gameOver ? 'GAME OVER' : 'READY',
    });
  }
}
