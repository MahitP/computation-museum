import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Transport, QUANTUM, audioClockQuanta } from '../core/Transport.js';
import { StepGrid } from './StepGrid.js';
import { Drum } from './Drum.js';
import { ThreadLanes } from './ThreadLanes.js';
import { Voice } from './Voice.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../../ui3d/TextMetrics.js';
import {
  consolePlinth, framedPanel, seatEngagePlate, titlePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

const STEPS = 16;
const TRACKS = 4;

// --- Dock framing -----------------------------------------------------------
// 2.45 m and camera/look-at centred on the apparatus's vertical midpoint, the
// values Graphics2D arrived at and the Layout Solver confirmed. The apparatus
// below spans 0.95 m (plinth top) to 2.87 m (title), the same span those two
// exhibits frame without clipping.
const DOCK_DISTANCE = 2.45;
const DOCK_CAMERA_Y = 2.25;
const DOCK_LOOKAT_Y = 1.92;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.78;
// 3.6, not 3.0: seven legend entries need roughly 2.5 m of glyph width at
// TYPE_SCALE.caption, and Graphics2D already established that six entries
// crowd a 2.6 m strip. At the 2.45 m dock a 90 deg horizontal FOV shows about
// 4.9 m, so 3.6 m is still comfortably inside frame.
const CONSOLE_WIDTH = 3.6;

const DRUM_CENTRE_Y = PLINTH_HEIGHT + 0.18;

// Readout and lanes sit side by side rather than stacked. Stacked, the five
// elements needed 2.1 m of height between the plinth top and the title, and the
// readout's three rows spilled off the bottom of its own backing onto the drum
// while the lane labels collided with the grid panel above. The console is 3.6 m
// wide and was carrying one column, so the room was there all along.
const READOUT_WIDTH = 1.70;
// 0.70, not 0.50. ReadoutBoard places its status line at whichever is lower of
// its natural bottom margin and one clear gap under the last row, so with a title
// plus three rows the status is pushed off the bottom of a short board. Solving
// that for three rows needs about 0.67 m of height; at 0.50 the status line
// rendered below the backing entirely, over the drum.
const READOUT_HEIGHT = 0.70;
const MID_CENTRE_Y = 1.78;
const MID_OFFSET_X = 0.92;
const GRID_CENTRE_Y = 2.46;
const TITLE_Y = 2.86;
const TITLE = 'Music Box';
const TITLE_SPACING = 0;

/**
 * The title's header strip. The title is light cyan (coolRamp[2], relative luminance
 * 0.610) and stood straight on the alcove's concrete (0xe8e4dc, 0.778): 1.25:1, where
 * AA asks for 4.5 (audit-7). On darkTrim it is 8.2:1. Bottom-anchored at the default
 * 1.45 line height, the label's baseline is 0.038 m above TITLE_Y and its caps reach
 * 0.115 m, so a 0.20 m strip centred on the caps leaves 6 cm above and below them.
 * Its bottom (2.837) tucks 1.1 cm under the top of the grid's backing (2.848), so the
 * two read as one dark board, and its top (3.037) is 0.17 m under the dock camera's
 * top ray at that depth (3.207 m at 16:9).
 */
const TITLE_STRIP_HEIGHT = 0.20;
const TITLE_STRIP_CENTRE = 0.077;
const TITLE_STRIP_MARGIN = 0.10;

const LEGEND_ENTRIES = [
  { keys: '[WASD]', label: 'MOVE' },
  { keys: '[ENTER]', label: 'TOGGLE' },
  { keys: '[P]', label: 'PLAY' },
  { keys: '[,]', label: 'STEP' },
  { keys: '[-][=]', label: 'TEMPO' },
  { keys: '[K]', label: 'STALL UI' },
  { keys: '[/]', label: 'CLEAR' },
];

// A recognisable starting pattern, so a visitor who engages and presses [P]
// hears something immediately rather than having to compose before the exhibit
// demonstrates anything. Four on the beat, offbeat on track 2.
const SEED_PATTERN = [
  [0, 4, 8, 12],
  [4, 12],
  [2, 6, 10, 14],
  [0],
];

/**
 * The Music Box.
 *
 * The source project is a Java Swing sequencer that "uses a dedicated background
 * thread for multithreaded audio playback and a dynamically resizable 2D array
 * to manage the beat grid state." Both halves of that sentence are exhibits in
 * themselves, and neither is interesting as a claim on a card.
 *
 * So the grid here is the resizable 2D array, and the two lanes below it are the
 * two threads. The thing worth understanding is why the second thread exists: not
 * for speed — a sequencer does almost no work per note — but so that timing stops
 * depending on rendering. `[K]` stalls the UI lane on purpose. The drum freezes,
 * the playhead stops, and the notes keep arriving exactly on time, because they
 * were committed a quarter-second before they were due.
 *
 * Every event comes from `Transport`, which is pure and unit-tested and cannot
 * read a clock. The presenter supplies elapsed time; the core answers which
 * notes fall in the window. That is the same query a real audio thread makes.
 */
export class MusicBoxExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    super({
      id: 'music-box',
      wing: 'architecture',
      title: 'Music Box',
      position,
      // The console plus 0.1 m either side, rather than the museum's widest (3.9 m),
      // so a narrow viewport pulls the dock camera back only as far as this one needs.
      frameWidth: CONSOLE_WIDTH + 0.2,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      // Past the dock camera, so the visitor's own body never enters the framed
      // shot — the mistake every earlier exhibit in this museum made once.
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.8,
      depth: 'light',
    });

    this.facing = facing;
    this.core = new Transport({ steps: STEPS, tracks: TRACKS, bpm: 120 });
    this.voice = new Voice();

    this._cursor = { step: 0, track: 0 };
    this._playing = false;
    this._accumulator = 0;
    this._audioAnchor = null;
    // Notes committed to the audio lane but not yet reached by the mechanism.
    // The comb strikes off this list against the audio clock, not the UI clock,
    // which is why the teeth keep sounding while a stalled drum stands still.
    this._pending = [];
    // The pattern as last copied out of the core, and the Grid.version it was copied
    // at: the cells are copied when they change, not every step.
    this._cells = null;
    this._patternVersion = -1;
    // What the readout last showed, so an unchanged number is not re-formatted, and
    // re-handed to troika, every step.
    this._shown = { bpm: NaN, leadMs: NaN, lagMs: NaN, mode: '', count: NaN };
  }

  get prompt() { return 'OPERATE  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js), the apparatus's footprint: the
    // body and the camera collide with it (Exhibit.footprints, registerColliders).
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    // The museum's audio bus, read lazily: its context exists only after the visitor's
    // first trusted gesture. Without one (tests, a museum built without a bus) the
    // voice keeps a context of its own.
    this.voice.attach(ctx.audio ?? null);

    // --- the mechanism, sitting on the plinth like the real object ----------
    this.drum = new Drum({ steps: STEPS, tracks: TRACKS, materials });
    this.drum.group.position.set(0, DRUM_CENTRE_Y, 0.16);
    this.group.add(this.drum.group);

    // --- readout ------------------------------------------------------------
    this.readout = new ReadoutBoard({
      title: 'Transport',
      width: READOUT_WIDTH,
      height: READOUT_HEIGHT,
      materials,
      rows: [
        { key: 'tempo', label: 'TEMPO' },
        { key: 'lead', label: 'AHEAD' },
        { key: 'lag', label: 'UI LAG' },
      ],
    });
    this.readout.group.position.set(MID_OFFSET_X, MID_CENTRE_Y, 0.06);
    this.group.add(this.readout.group);

    // --- the two threads ----------------------------------------------------
    this.lanes = new ThreadLanes({
      width: READOUT_WIDTH, height: READOUT_HEIGHT, materials, title: 'THREADS',
    });
    this.lanes.group.position.set(-MID_OFFSET_X, MID_CENTRE_Y, 0.06);
    this.group.add(this.lanes.group);
    // Both boards stand on legs over the deck, outboard of the drum's frame.
    const legs = posts(materials, {
      xs: [-1.62, -0.8, 0.8, 1.62], y0: PLINTH_HEIGHT, y1: MID_CENTRE_Y, z: 0.06 - 0.035,
    });
    this.group.add(legs);
    this._parts.push(legs);

    // --- the beat grid ------------------------------------------------------
    this.grid = new StepGrid({ steps: STEPS, tracks: TRACKS });
    // A black-steel framed graphite board, the pads standing in its recess, on
    // two posts behind the boards below.
    const backing = framedPanel(materials, { width: this.grid.width + 0.16, height: this.grid.height + 0.20, depth: 0.05 });
    backing.position.set(0, GRID_CENTRE_Y, -0.016 - backing.userData.face);
    this.group.add(backing);
    const backPosts = posts(materials, {
      xs: [-1.2, 1.2], y0: PLINTH_HEIGHT, y1: GRID_CENTRE_Y, z: backing.position.z - 0.035,
    });
    this.group.add(backPosts);
    this._parts.push(backing, backPosts);
    this.grid.group.position.set(0, GRID_CENTRE_Y, 0);
    this.group.add(this.grid.group);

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

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 0.1 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    // Narrow and soft, matching the accent light every other exhibit uses. A
    // wide hard cone reads as an artefact rather than as lighting.
    const spot = new THREE.SpotLight(0xe4ecf2, 7.5, 6.5, 0.36, 0.75, 1.5);
    spot.position.set(0, GRID_CENTRE_Y + 1.5, 1.2);
    spot.target.position.set(0, GRID_CENTRE_Y - 0.4, 0);
    this.group.add(spot, spot.target);

    this._seed();
    this._refresh();
  }

  _seed() {
    for (let track = 0; track < SEED_PATTERN.length; track += 1) {
      for (const step of SEED_PATTERN[track]) this.core.toggle(step, track);
    }
  }

  onEngage() {
    super.onEngage();
    // A real key press, so autoplay policy is satisfied. If the browser or the
    // visitor's settings decline, the exhibit is unaffected: the lanes carry the
    // whole lesson and `Voice` absorbs its own failures.
    this.voice.resume();
    this._refresh();
  }

  onRelease() {
    super.onRelease();
    this._setPlaying(false);
    // Stops what is still queued, and suspends the context only if the voice owns it.
    this.voice.suspend();
  }

  onIntent(intent) {
    const repeats = intent.textRepeats;
    for (let i = 0; i < intent.text.length; i += 1) {
      const ch = intent.text[i].toLowerCase();
      // [P] is a toggle, so a held key's auto-repeats (Input's textRepeats) are
      // not presses: they flipped play on and off at the OS key-repeat rate. The
      // cursor keys and tempo keep their repeats, which is what holding them means.
      if (ch === 'p' && repeats?.[i] === true) continue;
      this._handleKey(ch);
    }
    if (intent.submitPressed) {
      this.core.toggle(this._cursor.step, this._cursor.track);
      this._refresh();
    }
  }

  _handleKey(ch) {
    const c = this._cursor;
    if (ch === 'a') c.step = (c.step + STEPS - 1) % STEPS;
    else if (ch === 'd') c.step = (c.step + 1) % STEPS;
    else if (ch === 'w') c.track = (c.track + TRACKS - 1) % TRACKS;
    else if (ch === 's') c.track = (c.track + 1) % TRACKS;
    else if (ch === 'p') this._setPlaying(!this._playing);
    else if (ch === ',') this._stepOnce();
    else if (ch === '-') this.core.setBpm(this.core.bpm - 5);
    else if (ch === '=' || ch === '+') this.core.setBpm(this.core.bpm + 5);
    // A stall only means something while the lanes are moving. Set while stopped it
    // never counted down (only a running transport counts it), and the status read
    // 'UI STALLED' with the marker dimmed until the next [P].
    else if (ch === 'k') { if (!this._playing) return; this.core.stallUi(30); }
    else if (ch === '/') this._clear();
    else return;
    this._refresh();
  }

  /**
   * [/]. The pattern goes, and so do the notes already committed from it: up to a
   * quarter-second of them used to ring on after the grid went blank. `stopAll` takes
   * the voice's master with it, so a playing box asks for a fresh one straight away;
   * without that every note after a clear was dropped until the next [P].
   */
  _clear() {
    this.core.clear();
    this._pending.length = 0;
    this.voice.stopAll();
    if (this._playing) this.voice.resume();
  }

  _setPlaying(value) {
    this._playing = value;
    this._accumulator = 0;
    if (value) {
      this.voice.resume();
      // The lookahead committed before the last stop was cancelled unheard; commit
      // it again from here, or the first 0.25 s after [P] is silent.
      this.core.cue();
      this._reanchor();
    } else {
      this._pending.length = 0;
      // Notes are committed a quarter-second ahead; stopping means they stop too.
      this.voice.stopAll();
      this.core.stallUi(0);
    }
  }

  /**
   * [,]: one step, to exactly the next step boundary, and heard. It used to advance
   * round(stepDuration / QUANTUM) quanta, 1.067 steps a press at 120 BPM, and its
   * notes went out against an anchor set when play last started, long in the past,
   * so every one was dropped: STEP was silent.
   *
   * Stepping is for a stopped box; while it plays the audio clock owns the transport,
   * and a step would only put the core ahead of the clock it follows, to be held back
   * until the clock caught up. While stopped, what the visitor steps onto is what
   * they hear: that step's notes, now, and its teeth struck. The lookahead the steps
   * commit is not sounded, since nothing is playing; [P] commits it afresh (`cue`).
   */
  _stepOnce() {
    if (this._playing) return;
    this.core.run(this.core.quantaToNextStep());
    const step = this.core.audioStep;
    const now = this.voice.resume() ? this.voice.now : null;
    for (let track = 0; track < TRACKS; track += 1) {
      if (!this.core.grid.isOn(step, track)) continue;
      this.drum.strike(track);
      if (now !== null) this.voice.schedule(now, track);
    }
  }

  /**
   * Ties the core's simulated clock to the audio hardware's clock. Everything
   * scheduled afterwards is committed at `anchor + event.time`, an absolute time
   * in the audio context's future — which is the mechanism the lookahead window
   * exists to allow.
   */
  _reanchor() {
    const audioNow = this.voice.now;
    this._audioAnchor = audioNow === null ? null : audioNow - this.core.now;
  }

  /** Runs the transport forward by `quanta` fixed steps, handling their events. */
  _advance(quanta) {
    for (let i = 0; i < quanta; i += 1) {
      const { events } = this.core.step();
      for (const e of events) {
        if (e.type !== 'scheduled') continue;
        this._pending.push({ time: e.time, track: e.track });
        if (this._audioAnchor !== null) this.voice.schedule(this._audioAnchor + e.time, e.track);
      }
    }
  }

  /**
   * Runs every docked step, so it reads the core's scalar getters rather than `state`
   * (which copies the 4 x 16 grid), copies the cells only when Grid.version moves, and
   * formats a readout line only when its number changed. Before, a docked step made
   * about 15 short-lived objects, 900 a second, to redraw what had not changed.
   */
  _refresh() {
    const core = this.core;
    if (core.version !== this._patternVersion) {
      this._patternVersion = core.version;
      this._cells = core.grid.cells;
      this.drum.setPattern(this._cells, this._patternVersion);
    }
    const uiStep = core.uiStep;
    this.grid.update({ cells: this._cells, playStep: uiStep, cursor: this._cursor });

    // Phases come from the step position, so a tempo change does not spin the drum.
    const uiPhase = core.uiPhase;
    this.drum.setPhase(uiPhase);
    this.lanes.update({ uiPhase, audioPhase: core.audioPhase, span: core.committedSpan });
    const stalled = core.uiStalled;
    this.lanes.setUiStalled(stalled);

    const shown = this._shown;
    if (core.bpm !== shown.bpm) {
      shown.bpm = core.bpm;
      this.readout.setValue('tempo', `${shown.bpm} BPM`);
    }
    const leadMs = Math.round(core.lookaheadLead * 1000);
    if (leadMs !== shown.leadMs) {
      shown.leadMs = leadMs;
      this.readout.setValue('lead', `+${(leadMs / 1000).toFixed(3)} s`);
    }
    const lagMs = Math.round(core.uiLag * 1000);
    if (lagMs !== shown.lagMs) {
      shown.lagMs = lagMs;
      this.readout.setValue('lag', `${(lagMs / 1000).toFixed(3)} s`);
    }
    const mode = stalled ? 'stalled' : this._playing ? 'playing' : 'stopped';
    const count = mode === 'playing' ? uiStep : mode === 'stopped' ? core.firedCount : 0;
    if (mode !== shown.mode || count !== shown.count) {
      shown.mode = mode;
      shown.count = count;
      this.readout.setStatus(
        mode === 'stalled' ? 'UI STALLED — AUDIO UNAFFECTED'
          : mode === 'playing' ? `PLAYING — STEP ${uiStep + 1}/${core.steps}`
            : `STOPPED — ${count} NOTES FIRED`,
      );
    }
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    this.drum.tick(dt);

    if (!docked) return;

    if (this._playing) this._drive(dt);

    // The comb strikes against the audio clock, so a stalled drum stands still
    // while the notes it has already committed keep sounding. That divergence is
    // the exhibit.
    const now = this.core.now;
    while (this._pending.length > 0 && this._pending[0].time <= now) {
      this.drum.strike(this._pending.shift().track);
    }

    this._refresh();
  }

  /**
   * Moves the transport on, by the audio clock when there is one running.
   *
   * Notes go out at `anchor + event.time` on the audio clock, so the transport must
   * keep pace with that clock, not with the frame loop. Fed by the loop alone it lost
   * time on every long frame (the loop clamps a frame to 0.25 s and runs at most five
   * steps, 83 ms, discarding the rest), while the audio clock kept wall time. Once the
   * gap passed the 0.25 s lookahead every note landed in the past and was dropped: one
   * tab switch, one long hitch, or a stretch under 12 fps silenced the box for good
   * while the drum went on striking (audit-7). Following the audio clock, the core
   * advances exactly as far as the audio has; after a gap over 0.5 s it re-anchors
   * instead of committing the missed notes all at once, every one of them late.
   *
   * Without a running clock (no audio, a context not yet started or refused) it falls
   * back to the frame loop, in fixed QUANTUM steps as before: the core's correctness
   * rests on integer tick counting, and feeding it a raw dt would put the float drift
   * back. That `dt` is already clamped by the loop's maxFrameDt.
   */
  _drive(dt) {
    if (this.voice.running && this._audioAnchor !== null) {
      this._accumulator = 0;
      const { quanta, reanchor } = audioClockQuanta({
        audioNow: this.voice.now, anchor: this._audioAnchor, simNow: this.core.now,
      });
      if (reanchor) this._reanchor();
      else if (quanta > 0) this._advance(quanta);
      return;
    }
    // Audio that arrives after [P] (the bus makes its context in the visitor's first
    // gesture) is picked up here, once, rather than staying silent until [P] again.
    if (this._audioAnchor === null && this.voice.resume()) this._reanchor();
    this._accumulator += dt;
    const quanta = Math.floor(this._accumulator / QUANTUM);
    if (quanta > 0) {
      this._accumulator -= quanta * QUANTUM;
      this._advance(quanta);
    }
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    this.grid?.dispose();
    this.drum?.dispose();
    this.lanes?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    this.voice?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
  }
}
