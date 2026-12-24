import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { HashStepper } from '../core/HashStepper.js';
import { generateDictionary, DEFAULT_HASH_CONFIG, DEFAULT_BUCKET_COUNT, DEFAULT_DICTIONARY_SIZE, COLLISION_PAIR } from '../core/Dictionary.js';
import { HashBoard, TABLE_TOP_Y } from './HashBoard.js';
import { ConsolePanel } from './ConsolePanel.js';
import { CHAIN_SLOT } from './BucketAppearance.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { seatEngagePlate, disposeCasework } from '../../helloWorld/presenter/casework.js';

// Seconds per revealed step, one interval per phase — the wheel turns
// slightly faster than the chain is probed, since a visitor reads a single
// character faster than they read a whole word-chip.
const CHAR_INTERVAL = 0.13;
const PROBE_INTERVAL = 0.24;

// --- Dock framing ------------------------------------------------------
// Head-on, centred between the console (terminal + wheel, low) and the
// backboard's chain strip/bucket grid (high) — the same "one authored shot
// covers the whole apparatus" gate every deep exhibit in this museum is
// held to. The dock is a fixed distance (DOCK_Z, not a placeholder corrected
// once the board exists, the way MazeExplorerExhibit does): HashBoard's
// footprint is fixed at construction, independent of any generated content,
// so no correction pass is needed in build().
//
// 2.3/1.87 (this file's original values) cropped the backboard's own title
// off the top of frame and cut the engage plate off the bottom — confirmed
// against a real 1440x900 docked screenshot, not assumed. Solved by
// projecting the board's own extreme points (backboard top corners, engage
// plate bottom) through the real camera/projection matrices at candidate
// (distance, height, lookAt) triples and picking the closest fit that still
// leaves margin on both ends: at 3.0/2.2/1.7 the backboard top corners land
// at screen y ~= 105px and the engage plate's bottom at ~= 813px, out of
// 900 — both comfortably inside frame with room to spare, versus the
// original's -10px (off the top entirely) and 875px (7% from the bottom).
/**
 * Bounded above by the legibility gate, not by composition alone.
 *
 * Pulling back to 3.0 fitted the whole instrument in frame, but at the
 * resulting ~3.55 m eye-to-board distance a `TYPE_SCALE.caption` glyph
 * measured a 7.3 CSS px cap height against the gate's 13.2 — the readouts
 * stopped being readable, which is the one thing the fully diegetic interface
 * cannot trade away. The board was reflowed in the same pass (the value
 * readout moved clear of the bucket grid), so it now fits closer.
 */
const DOCK_DISTANCE = 2.05;
const DOCK_LOOKAT_Y = 1.7;
const DOCK_CAMERA_Y = 2.2;
const OPERATE_MARGIN = 0.8;

/**
 * The dock camera's distance out from the exhibit's origin: 2.05 m beyond the
 * bench's front edge as it stood when the framing above was solved (0.55). The
 * bench has since grown forward to 0.72 under the console's front row
 * (HashBoard.CONSOLE_FRONT_Z), and the camera stays put, so every distance and
 * legibility number above still holds.
 */
const DOCK_Z = 0.55 + DOCK_DISTANCE;

/**
 * What the console accepts: a lowercase letter, after lowercasing, since every
 * dictionary word is a-z (spec C4). Input already passes printable ASCII only;
 * this also keeps digits and punctuation, which no word holds, off the line
 * and off the wheel.
 */
const LETTER = /^[a-z]$/;

/**
 * The spell-checker's from-scratch hash table, driven live: a visitor types
 * a word, watches RollingHash turn one character at a time on the wheel,
 * then watches the real HashTable probe walk land it — found, absent, or
 * (via the FORCE COLLISION lever) chained behind another word that hashed to
 * the exact same bucket, both of them still retrievable afterward.
 */
export class SpellCheckerExhibit extends Exhibit {
  constructor({ position }) {
    super({
      id: 'spell-checker',
      wing: 'dataStructures',
      title: 'The Spell Checker',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + DOCK_Z,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x, y: position.y, z: position.z + DOCK_Z + OPERATE_MARGIN,
      },
      radius: 2.8,
      depth: 'deep',
    });

    this.core = new HashStepper({
      buckets: DEFAULT_BUCKET_COUNT, base: DEFAULT_HASH_CONFIG.base, modulus: DEFAULT_HASH_CONFIG.modulus,
    });
    // `generateDictionary`, not the plain `generateWordList`: it also keeps
    // `COLLISION_PAIR`'s own bucket pristine, so forcing the collision below
    // fills an empty bucket rather than crowding into one several ordinary
    // dictionary words already reached by chance (see Dictionary.js).
    this._dictionary = generateDictionary({
      count: DEFAULT_DICTIONARY_SIZE, base: DEFAULT_HASH_CONFIG.base, modulus: DEFAULT_HASH_CONFIG.modulus,
      buckets: DEFAULT_BUCKET_COUNT,
    });
    this._preloadDictionary();

    this._collisionForced = false;
    this._hasRun = false;
    this._prevProbeCount = null;
    this._running = false;
    this._stepTimer = 0;
    this._queue = [];
    this._activeWord = null;
    this._activeBucket = null;
    this._lastProbedDepth = null;
    this._proximate = false;
  }

  /** From the floor only E works; docked, Enter checks the typed word (spec C4). */
  get prompt() { return 'SPELL-CHECK  [E]'; }

  /** What the touch controls' text field asks for. */
  get typed() { return 'Type a word'; }

  get dockedPrompt() { return 'SPELL-CHECK  [ENTER]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    this.board = new HashBoard({ buckets: this.core.buckets, materials });
    this.group.add(this.board.group);

    this.console = new ConsolePanel({
      tableTopY: TABLE_TOP_Y, consoleFrontZ: this.board.consoleFrontZ, materials, width: 0.85, screenHeight: 0.34,
    });
    this.console.wheel.setConfig(DEFAULT_HASH_CONFIG);
    this.group.add(this.console.group);

    // The wheel's numeric readout used to hang off the console at head
    // height, which put it directly in the same screen-space band as the
    // backboard's bucket grid behind it — "VALUE --" and "BASE 31 MOD 1009"
    // rendered on top of the grid cells (confirmed live, not assumed: the
    // grid's own screen-space bounding box and the readout's overlapped by
    // ~90px vertically and ~150px horizontally at the docked camera). Mounted
    // here instead, on the backboard itself below the grid — a clear region
    // of its own, the grid having been narrowed to fit above it (see
    // BucketGrid's GRID_COLS/CELL) — with no screen-space overlap left.
    this.console.wheel.group.position.set(
      -0.24, 1.43, this.board.backboardFaceZ + 0.006,
    );

    // 0.65 (this file's original width) left the plate narrower than its own
    // label: measured live, "SPELL-CHECK  [ENTER]" is 0.79m wide at
    // TYPE_SCALE.caption, so 0.19m of text overhung the plate on each side —
    // invisible there rather than merely unframed, since the overhang render
    // against the pedestal's own near-identical dark colour (confirmed by
    // sampling the rendered pixels: (25,18,14) either side of the plate,
    // indistinguishable from the label's own inactive-state grey). Widened to
    // fully contain the label with a small margin instead of shortening it —
    // the full imperative reads better than a truncated one.
    this.plate = new EngagePlate({ label: this.prompt, width: 0.88 });
    this._strip = seatEngagePlate(materials, this.plate, { width: 0.88, y: this.board.pedestalHeight * 0.55, front: this.board.consoleFrontZ });
    this.group.add(this._strip, this.plate.group);

    // The apparatus's own light — tight cone (see the Maze Explorer report
    // for why: a wider cone measurably washes out the alcove recess
    // contrast RoomBuilder depends on) covering the console up to the
    // backboard's chain strip and bucket grid.
    const spot = new THREE.SpotLight(0xe4ecf2, 10, 6.5, 0.42, 0.35, 1.6);
    spot.position.set(0, 4.2, this.board.consoleFrontZ - 0.4);
    spot.target.position.set(0, TABLE_TOP_Y + 0.9, this.board.backboardFaceZ);
    this.group.add(spot, spot.target);

    this._render(this.core.state);
  }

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
    for (const ch of intent.text) {
      if (ch === '!') { this._forceCollision(); continue; }
      if (ch === '/') { this._resetTable(); continue; }
      const c = ch.toLowerCase();
      if (LETTER.test(c)) this.console?.insert(c);
    }
    if (intent.backspaces > 0) this.console?.backspace(intent.backspaces);
    if (intent.submitPressed) this._handleSubmitKey();
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.console?.tick(dt);
    this.plate?.setActive(this.engaged || this._proximate === true);
    this.plate?.tick(dt, this._elapsed, this.motion?.reduced);

    if (!docked) return;

    if (this._running) {
      this._stepTimer += dt;
      // Every step that is due runs in this tick — see MazeExplorerExhibit's
      // own MAX-speed loop for the same shape. `core.phase` is a field read;
      // `core.state.phase` built the whole snapshot each time round.
      while (this._running) {
        const interval = this.core.phase === 'hashing' ? CHAR_INTERVAL : PROBE_INTERVAL;
        if (this._stepTimer < interval) break;
        this._stepTimer -= interval;
        this._advanceOneStep();
      }
    }
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }

  // -- dictionary ---------------------------------------------------------

  _preloadDictionary() {
    for (const word of this._dictionary) this.core.preload(word);
  }

  // -- run control ----------------------------------------------------------

  _handleSubmitKey() {
    if (this._running) {
      // A second Enter mid-run fast-forwards it to completion, the same
      // "teach on the first watch, skip on a second visit" convention the
      // Expression Parser uses. The chain chips follow every event; the wheel,
      // the grid and the readout are drawn once per run, from its final state,
      // instead of five troika syncs a step. A queued run (the forced
      // collision's second word) starts at the end of the first and is
      // fast-forwarded the same way, as it always was.
      while (this._running) this._advanceOneStep({ render: false });
      return;
    }
    const word = this.console.value.trim().toLowerCase();
    if (!word) return;
    // Clear the typed buffer now, not just on the [/] reset lever: without
    // this, a second word typed after a completed lookup silently appended
    // onto the first instead of replacing it (confirmed live — typing 'tre'
    // then 'aaa' then 'bbr' across three separate submits left the console
    // holding the buffer "treaaabbr", each lookup run against that
    // concatenation rather than the word actually just typed).
    this.console?.clearBuffer();
    this._submit(word, 'lookup');
  }

  _forceCollision() {
    this.console?.pulseForce();
    if (!this._collisionForced) {
      this._collisionForced = true;
      this._enqueue([[COLLISION_PAIR[0], 'insert'], [COLLISION_PAIR[1], 'insert']]);
    } else {
      // Already forced once — a repeat press just re-demonstrates the
      // second word's own lookup, since re-inserting either word is now a
      // harmless no-op the table already reports as "already present".
      this._enqueue([[COLLISION_PAIR[1], 'lookup']]);
    }
  }

  /**
   * Back to the preloaded dictionary, with nothing in focus: no chain, and the
   * wheel at rest showing its configuration. The strip used to be refocused on
   * bucket 0 with no words, a 'BUCKET 0' label for a bucket nobody had looked
   * at, and the wheel kept the last run's word and value (audit-6).
   */
  _resetTable() {
    this.console?.pulseReset();
    this._queue = [];
    this._running = false;
    this.core.reset();
    this._preloadDictionary();
    this._collisionForced = false;
    this._hasRun = false;
    this._prevProbeCount = null;
    this._activeWord = null;
    this._activeBucket = null;
    this._lastProbedDepth = null;
    this.console?.clearBuffer();
    this.console?.setResult('TABLE RESET — DICTIONARY RELOADED');
    this.board?.clearChain();
    this.console?.wheel.reset();
    this._render(this.core.state);
  }

  _enqueue(items) {
    this._queue.push(...items);
    this._maybeStartNext();
  }

  _maybeStartNext() {
    if (this._running || this._queue.length === 0) return;
    const [word, action] = this._queue.shift();
    this._submit(word, action);
  }

  _submit(word, action) {
    if (this._hasRun) this._prevProbeCount = this.core.lastProbeCount;
    this._activeWord = word;
    this._lastProbedDepth = null;
    this.core.submit(word, action);
    this._hasRun = true;
    this._running = true;
    this._stepTimer = 0;
    this.console?.setResult(action === 'insert' ? `INSERTING "${word}"...` : `CHECKING "${word}"...`);
    // The wheel starts the new word from rest ('BASE 31  MOD 1009', the whole
    // word still in brackets), not from the last run's final character.
    this._render(this.core.state);
  }

  /**
   * One step of the run, and one `core.state` snapshot for all of it: the
   * events, the wheel, the grid and the readout used to read five (audit-6).
   * With `render: false` the wheel, grid and readout are drawn only on the
   * run's last step (the fast-forward), from its final state.
   */
  _advanceOneStep({ render = true } = {}) {
    const { done, events } = this.core.step();
    const state = this.core.state;
    for (const event of events) this._handleEvent(event, state);
    if (done) {
      this._running = false;
      this._finalizeRun(state);
    }
    if (render || !this._running) this._render(state);
    if (done) this._maybeStartNext();
  }

  /** The wheel, the bucket grid and the readout, from one `state`. */
  _render(state) {
    if (state.wheelSteps.length > 0 || state.word) this.console?.wheel.render(state);
    this.board?.syncBuckets(state);
    this._refreshReadout(state);
  }

  _handleEvent(event, state) {
    if (event.type === 'hash') {
      const bucket = event.bucket;
      const chain = state.chains[bucket];
      const isGenuineInsert = state.action === 'insert' && state.lastOutcome?.inserted === true;
      const preExisting = isGenuineInsert ? chain.slice(0, -1) : chain;
      this._activeBucket = bucket;
      this.board?.focusBucket(bucket, preExisting);
      return;
    }

    if (event.type === 'probe') {
      if (this._lastProbedDepth !== null) this.board?.setChainSlotState(this._lastProbedDepth, CHAIN_SLOT.MISS);
      this.board?.setChainSlotState(event.depth, event.match ? CHAIN_SLOT.MATCH : CHAIN_SLOT.PROBING);
      this._lastProbedDepth = event.match ? null : event.depth;
      return;
    }

    if (event.type === 'insert') {
      if (this._lastProbedDepth !== null) this.board?.setChainSlotState(this._lastProbedDepth, CHAIN_SLOT.MISS);
      this.board?.appendChainSlot(this._activeWord, CHAIN_SLOT.MATCH);
      this._lastProbedDepth = null;
      return;
    }

    if (event.type === 'absent') {
      if (this._lastProbedDepth !== null) this.board?.setChainSlotState(this._lastProbedDepth, CHAIN_SLOT.MISS);
      this._lastProbedDepth = null;
    }
    // 'found' needs no extra handling: the matching 'probe' event already set MATCH.
  }

  _finalizeRun(state) {
    const outcome = state.lastOutcome;
    const probes = state.lastProbeCount;
    const plural = probes === 1 ? '' : 's';
    let line;
    if (state.action === 'lookup') {
      line = outcome.found
        ? `FOUND — bucket ${outcome.bucket}, depth ${outcome.depth} (${probes} probe${plural})`
        : `ABSENT — bucket ${outcome.bucket} (${probes} probe${plural})`;
    } else {
      line = outcome.inserted
        ? `INSERTED — bucket ${outcome.bucket}, depth ${outcome.depth} (${probes} probe${plural})`
        : `ALREADY PRESENT — bucket ${outcome.bucket}, depth ${outcome.depth}`;
    }
    this.console?.setResult(line);
  }

  _refreshReadout(state) {
    if (!this.board) return;

    let status;
    if (!this._hasRun) status = 'READY';
    else if (this._running) status = state.phase === 'hashing' ? 'HASHING' : 'PROBING';
    else status = 'DONE';

    this.board.setReadout({
      status,
      size: state.size,
      buckets: state.buckets,
      loadFactor: state.loadFactor,
      probeCount: state.lastProbeCount,
      prevProbeCount: this._prevProbeCount,
    });
  }
}
