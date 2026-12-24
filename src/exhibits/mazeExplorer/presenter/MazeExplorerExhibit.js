import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { generateMaze } from '../core/Grid.js';
import { Search, STRATEGY } from '../core/Search.js';
import { MazeBoard, TABLE_TOP_Y, consoleFrontZFor } from './MazeBoard.js';
import { ControlConsole } from './ControlConsole.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

const GRID_WIDTH = 21;
const GRID_HEIGHT = 21;
// The seed the plan's own BFS/A*/DFS comparison table was measured against
// (186/133/133 expansions, 49/49/93-cell paths) — keeping it as the default
// means a visitor's first run reproduces exactly that comparison.
const DEFAULT_SEED = 1234;
const SEED_STRIDE = 7919; // an arbitrary prime; just needs to move the maze, not repeat it soon

const STRATEGY_LIST = [STRATEGY.BFS, STRATEGY.DFS, STRATEGY.ASTAR];
const STRATEGY_NAMES = ['BFS', 'DFS', 'A*'];

// Seconds per step at each speed-dial level. Level 0 (STEP) never auto-runs —
// see onIntent's submit handling — so its entry here is unused padding.
const STEP_INTERVALS = [Infinity, 0.32, 0.06, 0];
const MAX_LEVEL = STEP_INTERVALS.length - 1;

// --- Dock framing ----------------------------------------------------------
// Camera stands beyond the console's front edge, elevated enough to look
// down across the whole grid and up to the top of the backboard behind it —
// one authored, head-on shot covering the entire apparatus, per this
// project's legibility gate (see DiegeticText.js).
const DOCK_DISTANCE = 2.5;
const DOCK_CAMERA_Y = TABLE_TOP_Y + 1.0;
const DOCK_LOOKAT_Y = TABLE_TOP_Y + 0.62;
const OPERATE_MARGIN = 0.8;

// The console's front edge, 1.66 m out from the exhibit's origin. Known
// before the board exists (consoleFrontZFor is pure), so the framing below
// is authored once, in the constructor.
//
// It used to be corrected in build(), after super.build() had already sited
// the briefing lectern and the reflection card from the placeholder dock
// (origin + 2.5 m). Both landed at z 3.45, between the console front (1.66)
// and the real dock camera (4.16), inside the docked frame (audit-6). Now the
// base class sees the true dock, 4.16 m out, and stands both at 5.11, behind
// the camera.
const CONSOLE_FRONT_Z = consoleFrontZFor(GRID_HEIGHT);

/**
 * The maze table: BFS, DFS and A* run on the real Search/Grid cores against
 * physical floor tiles. `core` is the live Search instance — reassigned
 * whenever the strategy selector or the reset lever fires, since each is a
 * genuinely new stepper rather than a replayed trace.
 */
export class MazeExplorerExhibit extends Exhibit {
  constructor({ position }) {
    super({
      id: 'maze-explorer',
      wing: 'algorithms',
      title: 'The Maze Explorer',
      position,
      dockPosition: {
        x: position.x,
        y: position.y + DOCK_CAMERA_Y,
        z: position.z + CONSOLE_FRONT_Z + DOCK_DISTANCE,
      },
      dockLookAt: {
        x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z,
      },
      // Stand the visitor *behind* the docked camera rather than in front of
      // the console. At `frontZ + OPERATE_MARGIN` the avatar sat between the
      // camera and the board, putting its head into the bottom of every docked
      // shot. Placing it past the dock guarantees it is outside the dock
      // frustum without having to tune a lateral offset against the FOV — the
      // same approach the atrium pedestal uses.
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + CONSOLE_FRONT_Z + DOCK_DISTANCE + OPERATE_MARGIN,
      },
      radius: 3.4,
      depth: 'deep',
    });

    this._seed = DEFAULT_SEED;
    this._strategyIndex = 0;
    this._speedLevel = 0;
    this._running = false;
    this._stepTimer = 0;
    this._done = false;
    this._hasStepped = false;
    this._prevExpansions = null;
    this._prevPathLength = null;
    this._lastGHF = { g: null, h: null, f: null };
    this._proximate = false;

    this._regenerateMaze();
  }

  /** Approach label: E is the one key that works from the floor (spec C4). */
  get prompt() { return 'RUN  [E]'; }

  /** In-exhibit hint, shown once docked: Enter runs or steps the search. */
  get dockedPrompt() { return 'RUN  [ENTER]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.board = new MazeBoard({ grid: this._grid, materials });
    this.group.add(this.board.group);
    const frontZ = this.board.consoleFrontZ;
    if (Math.abs(frontZ - CONSOLE_FRONT_Z) > 1e-9) {
      throw new Error(`MazeExplorerExhibit: console front ${frontZ} differs from the framed ${CONSOLE_FRONT_Z}`);
    }

    this.console = new ControlConsole({
      consoleZMin: this.board.consoleZMin,
      consoleFrontZ: this.board.consoleFrontZ,
      tableTopY: TABLE_TOP_Y,
      halfX: this.board.halfX + 0.1,
      materials,
    });
    this.group.add(this.console.group);
    this.console.setStrategyIndex(this._strategyIndex);
    this.console.setSpeedLevel(this._speedLevel);

    // Seated in a brass engage strip on the walnut front, as Hello World's is.
    this.plate = new EngagePlate({ label: this.prompt, width: 0.6 });
    this._strip = seatEngagePlate(materials, this.plate, { width: 0.6, y: this.board.pedestalHeight * 0.55, front: frontZ });
    this.group.add(this._strip, this.plate.group);

    // The apparatus's own light: the tiles are self-lit (see MazeBoard's
    // unlit tile material) but the table, backboard, and console are
    // ordinary lit geometry and need something other than the room's
    // ambient wash to read as physical objects. Angle is kept tight
    // (0.38 rad, versus an earlier 0.65 rad draft) specifically so the cone
    // stays inside the table's own footprint rather than spilling onto the
    // alcove's side shell — a wider cone measurably washed out the recess
    // contrast RoomBuilder's alcove depends on (see the presenter report).
    const spot = new THREE.SpotLight(0xe4ecf2, 9, 6.5, 0.38, 0.35, 1.6);
    spot.position.set(0, 4.0, frontZ - 0.5);
    spot.target.position.set(0, TABLE_TOP_Y, this.board.backboardZ * 0.4);
    this.group.add(spot, spot.target);

    this.board.syncTiles(this.core.state);
    this._refreshReadout();
  }

  /** Everything this exhibit built. The briefing is the base class's (Sector disposes it). */
  dispose() {
    this.board?.dispose();
    this.console?.dispose();
    this.plate?.dispose();
    disposeCasework(this._strip);
    super.dispose?.();
  }

  onEngage() { super.onEngage(); }

  onRelease() { super.onRelease(); }

  onIntent(intent) {
    for (const ch of intent.text) this._handleKey(ch);
    if (intent.submitPressed) this._handleSubmit();
  }

  _handleKey(ch) {
    if (ch === '1') this._switchStrategy(0);
    else if (ch === '2') this._switchStrategy(1);
    else if (ch === '3') this._switchStrategy(2);
    else if (ch === 'r' || ch === 'R') this._pullResetLever();
    else if (ch === '-') this._setSpeedLevel(this._speedLevel - 1);
    else if (ch === '=' || ch === '+') this._setSpeedLevel(this._speedLevel + 1);
  }

  _handleSubmit() {
    if (this._done) {
      // Enter after completion starts a fresh run of the same strategy on
      // the same maze, archiving the just-finished run's counters first.
      this._switchStrategy(this._strategyIndex);
    }
    if (this._speedLevel === 0) {
      this._stepOnce();
    } else {
      this._running = !this._running;
    }
    this._refreshReadout();
  }

  _setSpeedLevel(level) {
    const clamped = Math.max(0, Math.min(MAX_LEVEL, level));
    if (clamped === this._speedLevel) return;
    this._speedLevel = clamped;
    if (clamped === 0) this._running = false;
    this.console?.setSpeedLevel(clamped);
    this._refreshReadout();
  }

  _switchStrategy(index) {
    if (this._hasStepped) {
      this._prevExpansions = this.core.state.expansions;
      const path = this.core.state.path;
      this._prevPathLength = path.length > 0 ? path.length : null;
    }
    this._strategyIndex = index;
    this.core = new Search({
      grid: this._grid, start: this._start, goal: this._goal, strategy: STRATEGY_LIST[index],
    });
    this._done = false;
    this._hasStepped = false;
    this._running = false;
    this._lastGHF = { g: null, h: null, f: null };
    this.console?.setStrategyIndex(index);
    this.board?.syncTiles(this.core.state);
    this._refreshReadout();
  }

  _pullResetLever() {
    this._seed += SEED_STRIDE;
    this._regenerateMaze();
    this._prevExpansions = null;
    this._prevPathLength = null;
    this.console?.pulseReset();
    this.board?.setGrid(this._grid);
    this.board?.syncTiles(this.core.state);
    this._refreshReadout();
  }

  _regenerateMaze() {
    const { grid, start, goal } = generateMaze({ width: GRID_WIDTH, height: GRID_HEIGHT, seed: this._seed });
    this._grid = grid;
    this._start = start;
    this._goal = goal;
    this.core = new Search({ grid, start, goal, strategy: STRATEGY_LIST[this._strategyIndex] });
    this._done = false;
    this._hasStepped = false;
    this._running = false;
    this._lastGHF = { g: null, h: null, f: null };
  }

  /**
   * One search step. `sync` false leaves the board alone: the caller has more
   * steps to take this tick and syncs once after the last (see tick).
   */
  _stepOnce({ sync = true } = {}) {
    if (this._done) return;
    const { done, events } = this.core.step();
    this._hasStepped = true;
    for (const event of events) {
      if (event.type === 'expand') this._lastGHF = { g: event.g, h: event.h, f: event.f };
    }
    if (done) { this._done = true; this._running = false; }
    if (sync) this.board?.syncTiles(this.core.state);
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate?.setActive(this.engaged || this._proximate === true);
    // Reduced motion stops the plate's breathe; the brightening on approach,
    // which is information, stays (EngagePlate.tick).
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);

    if (!docked) return;

    this.console?.tick(dt);

    if (this._running && !this._done) {
      // Steps taken this tick are synced to the board, and the readout
      // refreshed, once at the end rather than per step, and not at all on a
      // tick that took none. `core.state` copies the visited set and the
      // frontier, and computeTileStates builds 441 keys and two sets, every
      // call: at MAX, syncing every expansion of a 133-186 step run inside
      // one fixed step measured 3.6-5.1 ms (BFS max 7.7) for the core loop
      // alone in audit-6, against a 16.7 ms frame. Re-measured for this
      // change (Node, seed 1234, step + snapshot + computeTileStates, median
      // of 50 runs): BFS 2.35 ms per run synced per step, 0.073 ms synced once;
      // DFS 1.62 / 0.068; A* 1.72 / 0.066. At SLOW the readout used to
      // rebuild the snapshot every frame between steps.
      let steps = 0;
      if (this._speedLevel === MAX_LEVEL) {
        // Fast-forward: settle the whole run within this single tick rather
        // than one step per frame — this is what makes the top speed read
        // as "fast-forward" instead of merely "a bit quicker".
        while (!this._done) { this._stepOnce({ sync: false }); steps += 1; }
      } else {
        this._stepTimer += dt;
        const interval = STEP_INTERVALS[this._speedLevel];
        while (this._stepTimer >= interval && !this._done) {
          this._stepTimer -= interval;
          this._stepOnce({ sync: false });
          steps += 1;
        }
      }
      if (steps > 0) {
        const state = this.core.state;
        this.board?.syncTiles(state);
        this._refreshReadout(state);
      }
    }
  }

  /** `state` is a `core.state` snapshot the caller already took, if it has one. */
  _refreshReadout(state = this.core.state) {
    if (!this.board) return;
    const pathLength = state.path.length > 0 ? state.path.length : null;

    let status;
    if (!this._hasStepped) status = 'READY';
    else if (this._done) status = pathLength ? `DONE — PATH FOUND (${pathLength})` : 'DONE — NO PATH';
    else if (this._running) status = 'RUNNING';
    else status = this._speedLevel === 0 ? 'MANUAL STEP' : 'PAUSED';

    this.board.setReadout({
      strategyLabel: `STRATEGY: ${STRATEGY_NAMES[this._strategyIndex]}`,
      expansions: state.expansions,
      prevExpansions: this._prevExpansions,
      pathLength,
      prevPathLength: this._prevPathLength,
      openSetSize: state.openSetSize,
      g: this._lastGHF.g,
      h: this._lastGHF.h,
      f: this._lastGHF.f,
      status,
    });
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }
}
