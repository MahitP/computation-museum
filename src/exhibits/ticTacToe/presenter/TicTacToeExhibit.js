import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Board, X, O } from '../core/Board.js';
import { search } from '../core/Minimax.js';
import { BoardPanel } from './BoardPanel.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../../ui3d/TextMetrics.js';
import {
  consolePlinth, framedPanel, seatEngagePlate, titlePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

const DOCK_DISTANCE = 2.45;
const DOCK_CAMERA_Y = 2.05;
const DOCK_LOOKAT_Y = 1.85;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.78;
const CONSOLE_WIDTH = 3.3;

const BOARD_X = -0.78;
const BOARD_Y = 1.92;
const READOUT_X = 0.88;
const READOUT_WIDTH = 1.55;
const READOUT_HEIGHT = 0.80;
const TITLE_Y = 2.58;
const TITLE = 'Tic-Tac-Toe';
const TITLE_SPACING = 0;

/**
 * The title's header strip. The title is light cyan (coolRamp[2], relative luminance
 * 0.610) and stood straight on the alcove's concrete (0xe8e4dc, 0.778): 1.25:1, where
 * AA asks for 4.5 (audit-7). On darkTrim it is 8.2:1. Bottom-anchored at the default
 * 1.45 line height, the label's baseline is 0.038 m above TITLE_Y and its caps reach
 * 0.115 m, so a 0.20 m strip centred on the caps leaves 6 cm above and below them. It
 * spans 2.557 to 2.757 m: 9.3 cm over the board's backing (top 2.464), and 0.40 m
 * under the dock camera's top ray at that depth (3.158 m at 16:9).
 */
const TITLE_STRIP_HEIGHT = 0.20;
const TITLE_STRIP_CENTRE = 0.077;
const TITLE_STRIP_MARGIN = 0.10;

/**
 * The beat before the machine answers. Also before [C]'s opening move, which is the
 * one search worth waiting for: about 87 ms for both searches of the empty board.
 */
const THINK_SECONDS = 0.35;

const LEGEND_ENTRIES = [
  { keys: '[1-9]', label: 'PLACE' },
  { keys: '[C]', label: 'MACHINE FIRST' },
  { keys: '[R]', label: 'RESET' },
];

/**
 * Tic-Tac-Toe, played against an exhaustive search.
 *
 * The exhibit is not the game — it is the *cost* of playing it perfectly. Every
 * time the machine answers, the readout reports how many positions it examined to
 * find the move, twice: once with alpha-beta pruning and once without. Those two
 * numbers come from running the real search twice, not from a table.
 *
 * A visitor cannot win. That is the point, and it is a theorem rather than a
 * difficulty setting: the tree is small enough to search completely, so the move
 * played is provably optimal. Failing to win is how the visitor learns it.
 */
export class TicTacToeExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    super({
      id: 'tic-tac-toe',
      wing: 'gallery',
      title: 'Tic-Tac-Toe',
      position,
      // The console plus 0.1 m either side, rather than the museum's widest (3.9 m),
      // so a narrow viewport pulls the dock camera back only as far as this one needs.
      frameWidth: CONSOLE_WIDTH + 0.2,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.6,
      depth: 'light',
    });

    this.facing = facing;
    // The board is the core the contract is checked against; the search is a pure
    // function over it rather than a second stateful object.
    this.core = new Board();
    this._lastSearch = null;
    this._lastMove = null;
    this._pending = 0;
    // Who plays which mark. The visitor is X and moves first unless they hand the
    // opening to the machine with [C]; `search()` plays for whoever is to move, so the
    // sides are the presenter's to keep, not the core's.
    this._visitor = X;
    this._machine = O;
    this._message = this._yourMove();
  }

  get prompt() { return 'PLAY  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js), the apparatus's footprint: the
    // body and the camera collide with it (Exhibit.footprints, registerColliders).
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    this.board = new BoardPanel();
    // A black-steel framed graphite tray, the tiles standing on its inset (their
    // backs are 1.2 cm in front of the board group's origin), on two posts.
    const backing = framedPanel(materials, { width: this.board.size + 0.14, height: this.board.size + 0.14, depth: 0.05 });
    backing.position.set(BOARD_X, BOARD_Y, 0.04 + 0.012 - 0.001 - backing.userData.face);
    this.group.add(backing);
    const boardPosts = posts(materials, {
      xs: [BOARD_X - 0.3, BOARD_X + 0.3], y0: PLINTH_HEIGHT, y1: BOARD_Y, z: backing.position.z - 0.035,
    });
    this.group.add(boardPosts);
    this._parts.push(backing, boardPosts);
    this.board.group.position.set(BOARD_X, BOARD_Y, 0.04);
    this.group.add(this.board.group);

    this.readout = new ReadoutBoard({
      title: 'Search',
      width: READOUT_WIDTH,
      height: READOUT_HEIGHT,
      materials,
      rows: [
        { key: 'pruned', label: 'A-B' },
        { key: 'plain', label: 'FULL' },
        { key: 'saving', label: 'SAVED' },
        { key: 'cutoffs', label: 'CUTS' },
      ],
    });
    this.readout.group.position.set(READOUT_X, BOARD_Y, 0.06);
    this.group.add(this.readout.group);
    const legs = posts(materials, {
      xs: [READOUT_X - 0.55, READOUT_X + 0.55], y0: PLINTH_HEIGHT, y1: BOARD_Y, z: 0.06 - 0.035,
    });
    this.group.add(legs);
    this._parts.push(legs);

    this._titleText = createText({
      text: TITLE,
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      letterSpacing: TITLE_SPACING,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._titleText.position.set(0, TITLE_Y, 0.02);
    this.group.add(this._titleText);

    const titleWidth = blockWidth(TITLE, { size: TYPE_SCALE.label, letterSpacing: TITLE_SPACING, advanceOf: interAdvance });
    this.titleStrip = titlePlate(materials, { width: titleWidth + 2 * TITLE_STRIP_MARGIN, height: TITLE_STRIP_HEIGHT });
    // Its face at z 0.005, 1.5 cm behind the glyphs.
    this.titleStrip.position.set(0, TITLE_Y + TITLE_STRIP_CENTRE, -0.01);
    this.group.add(this.titleStrip);
    this._parts.push(this.titleStrip);

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 0.4 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    const spot = new THREE.SpotLight(0xe4ecf2, 7.0, 6.0, 0.36, 0.75, 1.5);
    spot.position.set(0, BOARD_Y + 1.4, 1.2);
    spot.target.position.set(0, BOARD_Y, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }

  onEngage() {
    super.onEngage();
    this._reset();
  }

  onIntent(intent) {
    for (const ch of intent.text) this._handleKey(ch.toLowerCase());
  }

  _handleKey(ch) {
    if (ch === 'r') { this._reset(); return; }
    if (ch === 'c') { this._machineFirst(); return; }
    const square = '123456789'.indexOf(ch);
    if (square === -1) return;
    this._visitorMove(square);
  }

  _reset() {
    this.core.reset();
    this._lastSearch = null;
    this._lastMove = null;
    this._pending = 0;
    this._visitor = X;
    this._machine = O;
    this._message = this._yourMove();
    this._refresh();
  }

  _yourMove() { return `YOUR MOVE — ${this._visitor === X ? 'X' : 'O'}`; }

  /**
   * [C] MACHINE FIRST. It did nothing: it called `_machineMove`, which returned at
   * once whenever X was to move, and the board starts on X's turn, so on an empty
   * board, the only place it is offered, it was always a no-op (audit-7). Now the
   * machine takes X and the opening; the visitor answers as O. During the THINKING
   * beat it still answers at once, as it always did.
   */
  _machineFirst() {
    if (this._pending > 0) { this._pending = 0; this._machineMove(); return; }
    if (this.core.legalMoves().length !== 9) {
      this._message = 'ONLY ON AN EMPTY BOARD — [R]';
      this._refresh();
      return;
    }
    this._machine = X;
    this._visitor = O;
    this._think();
  }

  /** The beat, then the machine's move; no beat under reduced motion. */
  _think() {
    if (this.motion?.reduced) { this._machineMove(); return; }
    this._pending = THINK_SECONDS;
    this._message = 'THINKING';
    this._refresh();
  }

  _visitorMove(square) {
    if (this.core.isOver()) { this._message = 'ROUND OVER — [R]'; this._refresh(); return; }
    if (this.core.turn !== this._visitor || this._pending > 0) return;
    if (!this.core.play(square)) {
      this._message = 'SQUARE TAKEN';
      this._refresh();
      return;
    }
    this._lastMove = square;
    // A beat before the machine answers, so a visitor sees their own move land
    // rather than both appearing in the same frame. Under reduced motion there is
    // no beat: the answer is information, and the pause was only pacing.
    this._think();
  }

  _machineMove() {
    if (this.core.isOver() || this.core.turn !== this._machine) return;
    // Both searches, every move, and both timed. The unpruned one is the whole
    // point of the exhibit, so it runs for real rather than being quoted from a
    // table.
    //
    // Profiled, because the first version of this comment guessed and was wrong
    // by an order of magnitude. Nodes and wall-clock by empty squares:
    //   9 empties: 20,866 / 5.0 ms pruned, 549,946 / 81.8 ms full
    //   8 empties:  2,459 / 0.5 ms pruned,  55,505 /  8.4 ms full
    //   7 empties:    832 / 0.2 ms pruned,   6,812 /  1.0 ms full
    // So every move the machine makes in reply to a visitor costs about 9 ms for
    // both searches together — inside a single 16.7 ms frame. The one exception is
    // [C] on a completely empty board, at roughly 87 ms: a visible stall, opt-in,
    // announced by the THINKING beat, and arguably the most honest moment in the
    // exhibit, since the measured time is put on the readout next to the node count
    // that caused it.
    const prunedStart = performance.now();
    const pruned = search(this.core, { prune: true });
    const prunedMs = performance.now() - prunedStart;
    const plainStart = performance.now();
    const plain = search(this.core, { prune: false });
    const plainMs = performance.now() - plainStart;
    this._lastSearch = { pruned, plain, prunedMs, plainMs };
    if (pruned.move !== null) {
      this.core.play(pruned.move);
      this._lastMove = pruned.move;
    }
    this._message = this.core.isOver() ? this._outcomeText() : this._yourMove();
    this._refresh();
  }

  /** By side, since either side can be X now. */
  _outcomeText() {
    const outcome = this.core.outcome();
    if (outcome === 'draw') return 'DRAW — AS IT MUST BE';
    const winner = outcome === 'x' ? X : O;
    return winner === this._visitor ? 'YOU WON — THAT IS A BUG' : 'MACHINE WINS';
  }

  _refresh() {
    const s = this.core;
    this.board.update({
      cells: s.cells,
      winning: s.winningLine(),
      lastMove: this._lastMove,
    });

    const last = this._lastSearch;
    if (last) {
      const n = (v) => v.toLocaleString('en-US');
      const saving = last.plain.nodes / Math.max(1, last.pruned.nodes);
      this.readout.setValue('pruned', `${n(last.pruned.nodes)} / ${last.prunedMs.toFixed(1)}ms`);
      this.readout.setValue('plain', `${n(last.plain.nodes)} / ${last.plainMs.toFixed(1)}ms`);
      this.readout.setValue('saving', `${saving.toFixed(1)}x fewer`);
      this.readout.setValue('cutoffs', `${n(last.pruned.cutoffs)}`);
    } else {
      for (const key of ['pruned', 'plain', 'saving', 'cutoffs']) this.readout.setValue(key, '—');
    }
    this.readout.setStatus(this._message);
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked) return;

    if (this._pending > 0) {
      this._pending -= dt;
      if (this._pending <= 0) {
        this._pending = 0;
        if (this.core.isOver()) { this._message = this._outcomeText(); this._refresh(); }
        else this._machineMove();
      }
    }
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    this.board?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
  }
}
