import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { Telemetry, FRAME_BUDGET_MS, LATE_FACTOR } from '../core/Telemetry.js';
import { FrameStrip } from './FrameStrip.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../../ui3d/TextMetrics.js';
import { FRAME_HISTORY } from '../../../core/Loop.js';
import {
  consolePlinth, seatEngagePlate, titlePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

const DOCK_DISTANCE = 2.45;
const DOCK_CAMERA_Y = 2.15;
const DOCK_LOOKAT_Y = 1.90;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.78;
const CONSOLE_WIDTH = 3.6;

const STRIP_WIDTH = 3.2;
const STRIP_HEIGHT = 0.52;
const STRIP_Y = 2.34;
const READOUT_WIDTH = 3.2;
// 1.02, not 0.95: six rows plus a title and a status line need about 0.97 m before
// ReadoutBoard pushes the status off the bottom of its own backing.
const READOUT_HEIGHT = 1.02;
const READOUT_Y = 1.52;
const TITLE_Y = 2.68;
const TITLE = 'Engine Telemetry';
const TITLE_SPACING = 0;

/**
 * The title's header strip. The title is light cyan (coolRamp[2], relative luminance
 * 0.610) and stood straight on the alcove's concrete (0xe8e4dc, 0.778): 1.25:1, where
 * AA asks for 4.5 (audit-7). On darkTrim (0x2c3138, 0.030) it is 8.2:1. Sized from the
 * glyphs: bottom-anchored at the default 1.45 line height, the label's baseline is
 * 0.038 m above TITLE_Y and its caps reach 0.115 m, so a 0.20 m strip centred on the
 * caps leaves 6 cm above and below them. Its bottom, 2.657 m, clears the frame strip's
 * top (2.60) by 5.7 cm; its top, 2.857, sits 0.34 m under the dock camera's top ray
 * at that depth (3.199 m at 16:9).
 */
const TITLE_STRIP_HEIGHT = 0.20;
const TITLE_STRIP_CENTRE = 0.077;
const TITLE_STRIP_MARGIN = 0.10;

const WINDOW_CAPACITY = 120;

/**
 * The readout's rows are re-typeset every 15 fixed steps, 4 Hz. Every row changing
 * every step (physics p95, draws, tris) made troika re-typeset and rebuild glyph
 * geometry 60 times a second, and each refresh read `core.state` (two window sorts)
 * and formatted seven strings: the panel was a measurable share of what it measured.
 * Four a second is still faster than anyone reads a number; the strip keeps every
 * frame.
 */
const REFRESH_TICKS = 15;

/**
 * How long a key's message holds the status line before the verdict returns: 2 s of
 * fixed steps. The status showed the message only while the window was empty, so a
 * reading's "READING 3 — p95 16.8 ms" was replaced by the verdict in the same refresh
 * and [ENTER] looked like it did nothing.
 */
const MESSAGE_HOLD_TICKS = 120;

/** One formatter, made once: `toLocaleString` builds an Intl formatter per call. */
const COUNT = new Intl.NumberFormat('en-US');

const LEGEND_ENTRIES = [
  { keys: '[ENTER]', label: 'TAKE READING' },
  { keys: '[R]', label: 'RESET WINDOW' },
];

/**
 * Engine Telemetry — the museum measured by itself.
 *
 * Every number here is read from something that actually reports it: frame time
 * from the render loop's own `dt`, physics cost from timing the fixed step, draw
 * calls and triangles from `renderer.info.render`, programs from
 * `renderer.info.programs`, sector counts from the museum's own visibility set.
 * Nothing is modelled, extrapolated, or filled in — if a number could not be
 * obtained it is not on the panel.
 *
 * The strip is fixed-scale against the 16.7 ms budget rather than auto-scaled,
 * because a strip that normalises to its own maximum makes a museum running at
 * 8 ms look exactly like one struggling at 30 ms.
 *
 * The visitor this exhibit is written for is the one asking how the museum was
 * built. It answers with measurements rather than a description.
 */
export class TelemetryExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    super({
      id: 'engine-telemetry',
      // The console plus 0.1 m either side, rather than the museum's widest (3.9 m),
      // so a narrow viewport pulls the dock camera back only as far as this one needs.
      frameWidth: CONSOLE_WIDTH + 0.2,
      wing: 'future',
      title: 'Engine Telemetry',
      position,
      dockPosition: {
        x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + facing * DOCK_DISTANCE,
      },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      operatePosition: {
        x: position.x,
        y: position.y,
        z: position.z + facing * (DOCK_DISTANCE + OPERATE_MARGIN),
      },
      radius: 2.8,
      depth: 'light',
    });

    this.facing = facing;
    this.core = new Telemetry({ capacity: WINDOW_CAPACITY, budgetMs: FRAME_BUDGET_MS });
    this._ctx = null;
    this._message = 'SAMPLING';
    this._messageHold = 0;
    // The last display frame recorded, so each frame is one sample however many fixed
    // steps it ran (two at 30 fps, none on every other frame at 120 Hz).
    this._lastFrame = 0;
    this._sinceRefresh = 0;
    // Reused for every record() call; `record` reads fields and keeps nothing.
    this._sample = {
      frameMs: undefined,
      physicsMs: undefined,
      drawCalls: undefined,
      triangles: undefined,
      programs: undefined,
      sectorsVisible: undefined,
      sectorsTotal: undefined,
      activeSector: undefined,
    };
  }

  get prompt() { return 'READ  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;
    // Kept so `tick` can read the renderer and museum it is measuring, through
    // `ctx.instruments` — a narrow capability rather than the whole engine. This is
    // the one exhibit that legitimately needs it, and it is the presenter, not the
    // core, that holds it.
    this._ctx = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js), the apparatus's footprint: the
    // body and the camera collide with it (Exhibit.footprints, registerColliders).
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    this.strip = new FrameStrip({
      width: STRIP_WIDTH,
      height: STRIP_HEIGHT,
      capacity: WINDOW_CAPACITY,
      budgetMs: FRAME_BUDGET_MS,
      lateMs: FRAME_BUDGET_MS * LATE_FACTOR,
      materials,
    });
    this.strip.group.position.set(0, STRIP_Y, 0.06);
    this.group.add(this.strip.group);

    this.readout = new ReadoutBoard({
      title: 'Instruments',
      width: READOUT_WIDTH,
      height: READOUT_HEIGHT,
      materials,
      rows: [
        { key: 'frame', label: 'FRAME' },
        { key: 'physics', label: 'PHYSICS' },
        { key: 'draws', label: 'DRAWS' },
        { key: 'tris', label: 'TRIS' },
        { key: 'sectors', label: 'SECTORS' },
        { key: 'quality', label: 'QUALITY' },
      ],
    });
    this.readout.group.position.set(0, READOUT_Y, 0.06);
    this.group.add(this.readout.group);
    // The instruments board and the strip over it stand on two posts from the deck.
    const legs = posts(materials, {
      xs: [-1.3, 1.3], y0: PLINTH_HEIGHT, y1: STRIP_Y, z: 0.06 - 0.035,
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

    this.legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: CONSOLE_WIDTH - 1.2 });
    this.legend.group.position.set(0, PLINTH_HEIGHT + 0.004, PLINTH_DEPTH / 2 - 0.06);
    this.legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this.legend.group);

    this.plate = new EngagePlate({ label: this.prompt, width: 0.62 });
    // Set into a machined brass strip on the walnut front, as on Hello World.
    const seat = seatEngagePlate(materials, this.plate, { width: 0.62, y: PLINTH_HEIGHT * 0.45, front: plinth.userData.front });
    this.group.add(seat, this.plate.group);
    this._parts.push(seat);

    const spot = new THREE.SpotLight(0xe4ecf2, 7.0, 6.5, 0.36, 0.75, 1.5);
    spot.position.set(0, STRIP_Y + 1.2, 1.2);
    spot.target.position.set(0, READOUT_Y + 0.3, 0);
    this.group.add(spot, spot.target);

    this._refresh();
  }

  onEngage() {
    super.onEngage();
    // At once, rather than up to a quarter-second of the last visitor's numbers.
    this._measureRender();
    this._refresh();
  }

  /**
   * Interaction hands the intent over on every docked step, keys or not, so refreshing
   * here unconditionally was a second full refresh per tick. Only a handled key does.
   */
  onIntent(intent) {
    let handled = false;
    for (const ch of intent.text) {
      if (ch.toLowerCase() === 'r') {
        this.core.reset();
        this._message = 'WINDOW CLEARED';
        this._messageHold = MESSAGE_HOLD_TICKS;
        handled = true;
      }
    }
    if (intent.submitPressed) {
      // A reading snapshots the render counts too, so they are taken now rather than
      // left at whatever the last 4 Hz refresh saw.
      this._measureRender();
      const { events } = this.core.step();
      const reading = events[0];
      this._message = `READING ${this.core.state.readings} — p95 ${reading.frame.p95.toFixed(1)} ms`;
      this._messageHold = MESSAGE_HOLD_TICKS;
      handled = true;
    }
    if (handled) this._refresh();
  }

  /** Clears the reused sample, so a field this record() call has no reading for is omitted. */
  _clearSample() {
    const s = this._sample;
    s.frameMs = undefined;
    s.physicsMs = undefined;
    s.drawCalls = undefined;
    s.triangles = undefined;
    s.programs = undefined;
    s.sectorsVisible = undefined;
    s.sectorsTotal = undefined;
    s.activeSector = undefined;
    return s;
  }

  /**
   * Frame times from the loop's frame clock, one sample per display frame; physics cost
   * once per fixed step, which is what it is the cost of.
   *
   * The frame time used to be this tick's `dt`, which is the loop's fixed 1/60 s by
   * construction: every sample read 16.67 ms, p50 and p95 sat on 16.7 forever, and a
   * real 40 ms frame showed up as two or three more 16.67 ms samples. Now it is each
   * frame's own length, the vsync-aligned interval the loop advanced by, read back
   * through `frameMsAt` so frames that ran no fixed step are counted too. Without a
   * loop in `ctx.instruments` the panel says 'not reported' rather than invent one.
   */
  _sampleFrames() {
    const loop = this._ctx?.instruments?.loop;
    if (loop && typeof loop.frameMsAt === 'function') {
      const latest = loop.frame;
      const first = Math.max(this._lastFrame + 1, latest - FRAME_HISTORY + 1, 1);
      for (let f = first; f <= latest; f += 1) {
        const ms = loop.frameMsAt(f);
        if (!Number.isFinite(ms)) continue;
        this._clearSample().frameMs = ms;
        this.core.record(this._sample);
      }
      this._lastFrame = latest;
    }

    const physicsMs = this._ctx?.physics?.lastStepMs;
    if (Number.isFinite(physicsMs)) {
      this._clearSample().physicsMs = physicsMs;
      this.core.record(this._sample);
    }
  }

  /**
   * Reads what the renderer and the museum report. Only the readout shows these, so
   * they are read when it refreshes, not every step. Absent sources are omitted.
   */
  _measureRender() {
    const sample = this._clearSample();
    const info = this._ctx?.instruments?.renderer?.info;
    if (info?.render) {
      sample.drawCalls = info.render.calls;
      sample.triangles = info.render.triangles;
    }
    if (Array.isArray(info?.programs)) sample.programs = info.programs.length;

    const museum = this._ctx?.instruments?.museum;
    if (museum?.sectors) {
      let visible = 0;
      for (const sector of museum.sectors.values()) {
        if (sector.group?.visible !== false) visible += 1;
      }
      sample.sectorsVisible = visible;
      sample.sectorsTotal = museum.sectors.size;
      if (typeof museum.activeSectorId === 'string') sample.activeSector = museum.activeSectorId;
    }
    this.core.record(sample);
  }

  _refresh() {
    this._sinceRefresh = 0;
    const s = this.core.state;
    const f = s.frame;
    const p = s.physics;
    const r = s.render;
    const n = (v) => COUNT.format(v);
    const clocked = typeof this._ctx?.instruments?.loop?.frameMsAt === 'function';

    this.readout.setValue('frame', !clocked ? 'not reported'
      : f.count === 0 ? 'sampling…'
        : `p50 ${f.p50.toFixed(1)}  p95 ${f.p95.toFixed(1)} ms`);
    this.readout.setValue('physics', p.count === 0 ? 'not reported'
      : `p95 ${p.p95.toFixed(2)} ms`);
    this.readout.setValue('draws', r.drawCalls ? n(r.drawCalls) : 'not reported');
    this.readout.setValue('tris', r.triangles ? n(r.triangles) : 'not reported');
    this.readout.setValue('sectors', r.sectorsTotal
      ? `${r.sectorsVisible} of ${r.sectorsTotal} — ${r.activeSector ?? '?'}`
      : 'not reported');

    // What the adaptive controller has actually settled on, which is the number a
    // developer wants when the frame times look worse than they expected.
    const aq = this._ctx?.instruments?.adaptiveQuality;
    this.readout.setValue('quality', aq
      ? `${aq.tier} · ${Math.round(aq.scale * 100)}% res${aq.state.atFloor ? ' (floor)' : ''}`
      : 'not reported');

    this.readout.setStatus(f.count === 0 || this._messageHold > 0 ? this._message : this._verdict(s));
  }

  /**
   * The headline. Frame times are vsync intervals, so "spare at p95" is only quoted
   * when there is some: on a 60 Hz display an on-time frame measures 16.6 to 16.7 ms,
   * so the old line, fed real intervals, would have read OVER BUDGET (p95 over
   * 16.667) or "0.0 ms SPARE" for a museum that never missed a frame. What intervals do show exactly is a missed vsync, so the
   * count is of frames past the late threshold (20.8 ms).
   */
  _verdict(s) {
    const f = s.frame;
    if (!s.withinBudget) return `OVER BUDGET — ${f.late} OF ${f.count} FRAMES LATE`;
    if (f.late > 0) return `WITHIN BUDGET — ${f.late} OF ${f.count} FRAMES LATE`;
    if (f.headroomMs >= 0.5) return `WITHIN BUDGET — ${f.headroomMs.toFixed(1)} ms SPARE AT p95`;
    return `ON TIME — NO FRAME OVER ${f.lateMs.toFixed(1)} ms`;
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);

    // Sampling continues whether or not a visitor is docked: a window that only
    // filled while someone was watching would measure the exhibit, not the museum.
    this._sampleFrames();

    if (!docked) return;
    this.strip.update(this.core.frame);
    if (this._messageHold > 0) this._messageHold -= 1;
    this._sinceRefresh += 1;
    if (this._sinceRefresh >= REFRESH_TICKS) {
      this._measureRender();
      this._refresh();
    }
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    if (this._titleText) disposeText(this._titleText);
    this.strip?.dispose();
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
    this._ctx = null;
  }
}
