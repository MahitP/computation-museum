import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { GesturePipeline } from '../core/GesturePipeline.js';
import { GESTURES } from '../core/Frames.js';
import { StagePanel } from './StagePanel.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard, readoutHeightFor } from '../../../ui3d/ReadoutBoard.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';
import {
  consolePlinth, framedPanel, seatEngagePlate, posts, disposeParts,
} from '../../graphics2d/presenter/ConsoleCasework.js';

// Framing derived, not nudged: with camera height Hc, look-at Hl and distance d,
// the top ray reaches Hc + d*tan(atan((Hl-Hc)/d) + 29deg) for this project's
// 58 deg vertical FOV. Titles are bottom-anchored, so their own cap height sits
// *above* the anchor — the 4 cm that clipped three earlier exhibits' titles
// before the arithmetic was written down.
const DOCK_DISTANCE = 2.55;
const DOCK_CAMERA_Y = 2.42;
const DOCK_LOOKAT_Y = 2.02;
const OPERATE_MARGIN = 0.8;

const PLINTH_HEIGHT = 0.95;
const PLINTH_DEPTH = 0.75;
// Wide enough that four stage panels stand side by side and five legend entries
// keep real gaps between them — two earlier exhibits had adjacent legend text
// touching at narrower widths.
const CONSOLE_WIDTH = 3.9;
const READOUT_STANDOFF = 0.2;
const READOUT_ROWS = [
  { key: 'stage', label: 'STAGE' },
  { key: 'features', label: 'FEATURES' },
  { key: 'result', label: 'RESULT' },
];
/**
 * The board that holds three rows and keeps its status line on it: 0.6475 m, read
 * from ReadoutBoard rather than picked. At the 0.56 it was, the status line straddled
 * the bottom edge (-0.318 to -0.231 against -0.28), so the board's edge cut across
 * 'STEP THE PIPELINE — [ENTER]' (audit-7).
 */
const READOUT_HEIGHT = readoutHeightFor({ rowCount: READOUT_ROWS.length });

// --- The classifier's score row, between the stations and the readout --------
// Built from the bottom up, so the row clears the readout by construction. It was
// placed from the stations down, and the readout, which rose to 1.71 m, hid the
// ROCK / PAPER / SCISSORS labels: from the dock camera the ray to their tops crossed
// the board's face at 1.702 m, under its top edge, so a visitor saw three unlabelled
// bars, the exhibit's main output (audit-7).
/** The score bars' centre below the stations' bottom edge (the stations' own labels sit between). */
const BARS_BELOW_PANELS = 0.14;
/** A score label's top below its bar's centre. */
const LABEL_BELOW_BAR = 0.03;
/** One score label's line box: caption size at createText's default line height, 1.45. */
const SCORE_LABEL_HEIGHT = TYPE_SCALE.caption * 1.45;
/**
 * The score labels' bottom above the readout's top edge. The board's face stands
 * 7.5 cm in front of the labels and the camera looks down on it, so the sight line
 * to a label's bottom crosses the board's plane 1.7 cm higher still: 5.7 cm clear.
 */
const SCORE_CLEARANCE = 0.04;
const PANEL_ROW_CLEARANCE = READOUT_STANDOFF + READOUT_HEIGHT + SCORE_CLEARANCE
  + SCORE_LABEL_HEIGHT + LABEL_BELOW_BAR + BARS_BELOW_PANELS;

/**
 * The winning score bar's brightness over coolRamp[2]: 1.5, not 1.8 (spec B4).
 * coolRamp[2]'s linear luminance is 0.610, so 1.8 lit the winner at 1.10, over the
 * 1.05 bloom threshold. At 1.5 it reaches 0.915, under BLOOM_SAFE_LUMINANCE (0.95),
 * still 3.7 times the losing bars' coolRamp[0] at 1.0 (0.247).
 */
const WINNER_INTENSITY = 1.5;

const LEGEND_ENTRIES = [
  { keys: '[1-3]', label: 'GESTURE' },
  { keys: '[V]', label: 'VARIANT' },
  { keys: '[ENTER]', label: 'STAGE' },
  { keys: '[R]', label: 'RUN' },
  { keys: '[/]', label: 'RESET' },
];

const STAGE_PANELS = [
  { key: 'input', label: 'INPUT', kind: 'rgb' },
  { key: 'grey', label: 'GREYSCALE', kind: 'grey' },
  { key: 'binary', label: 'THRESHOLD', kind: 'binary' },
  { key: 'edges', label: 'CONTOUR', kind: 'edge' },
];

/**
 * The Gesture Machine.
 *
 * This is the exhibit where being precise about what is real matters most, so
 * the apparatus states it in the room rather than only in a plaque a visitor
 * might walk past.
 *
 *   The original (`MahitP/rps-machine`) reads a live camera through OpenCV and
 *   runs TensorFlow inference in Python.
 *
 *   This installation has no camera and no neural network. Its preprocessing
 *   (greyscale, threshold, contour), its feature extraction (area, perimeter,
 *   circularity) and its classifier (nearest-centroid over those three numbers,
 *   z-score normalised) are genuine tested implementations that compute their
 *   own answer here. Only the input is a stand-in: synthetic geometry — a
 *   filled circle, a filled square, crossing bars — rather than photographs of
 *   a hand.
 *
 * Overstating that would be dishonest on a page recruiters read. Understating
 * it as "just a replay" would undersell code that genuinely classifies. The
 * notice below says exactly which half is which.
 */
export class GestureMachineExhibit extends Exhibit {
  constructor({ position, facing = 1 }) {
    super({
      id: 'gesture-machine',
      wing: 'artificialIntelligence',
      title: 'Gesture Machine',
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
      radius: 2.7,
      depth: 'deep',
      // The plinth is the widest thing here: 3.9 m plus 0.1 m either side keeps all
      // of it in frame on a narrow viewport, where the default framed exactly 3.9.
      frameWidth: CONSOLE_WIDTH + 0.2,
    });

    this.facing = facing;
    this.core = new GesturePipeline({});
    this._running = false;
    this._stepTimer = 0;
    this._panels = new Map();
    this._scoreBars = new Map();
    this._scoreLabels = new Map();
    this._texts = [];
    this._tracks = [];
  }

  get prompt() { return 'OPERATE  [E]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    if (this.facing === -1) this.group.rotation.y = Math.PI;

    // The console casework (ConsoleCasework.js). The apparatus footprint (spec
    // A10): the box the character and the camera cannot enter. The stations
    // stand above it, so the plinth is the floor print.
    const plinth = consolePlinth(materials, { width: CONSOLE_WIDTH, depth: PLINTH_DEPTH, height: PLINTH_HEIGHT });
    this.group.add(plinth);
    this._parts = [plinth];

    // --- the four pipeline stations, left to right --------------------------
    const first = new StagePanel({
      label: 'INPUT', size: this.core.frameSize, kind: 'rgb', materials,
    });
    const panelSize = first.panelSize;
    const gap = 0.16;
    const rowY = PLINTH_HEIGHT + PANEL_ROW_CLEARANCE + panelSize / 2;
    const totalWidth = STAGE_PANELS.length * panelSize + (STAGE_PANELS.length - 1) * gap;

    // Tall enough to carry the score bars below the stations and the
    // reconstruction notice above them, so neither sits off the board.
    // A black-steel framed board with a graphite inset, its face just behind
    // the stations' pixels, carried on two posts from the deck.
    const backing = framedPanel(materials, { width: totalWidth + 0.3, height: panelSize + 1.12, depth: 0.05 });
    backing.position.set(0, rowY + 0.09, -0.006 - backing.userData.face);
    this.group.add(backing);
    const backPosts = posts(materials, {
      xs: [-1.1, 1.1], y0: PLINTH_HEIGHT, y1: rowY, z: backing.position.z - 0.035,
    });
    this.group.add(backPosts);
    this._parts.push(backing, backPosts);

    STAGE_PANELS.forEach((spec, i) => {
      const panel = i === 0
        ? first
        : new StagePanel({
          label: spec.label, size: this.core.frameSize, kind: spec.kind, materials,
        });
      panel.group.position.set(
        -totalWidth / 2 + panelSize / 2 + i * (panelSize + gap),
        rowY,
        0,
      );
      this.group.add(panel.group);
      this._panels.set(spec.key, panel);
    });

    // Arrows between stations, so the pipeline reads as a direction of flow.
    for (let i = 0; i < STAGE_PANELS.length - 1; i += 1) {
      const arrow = createText({
        font: FONT.mono,
        text: '>',
        size: TYPE_SCALE.body,
        color: PALETTE.coolRamp[0],
        anchorX: 'center',
        anchorY: 'middle',
      });
      arrow.position.set(
        -totalWidth / 2 + panelSize + gap / 2 + i * (panelSize + gap),
        rowY,
        0.01,
      );
      this.group.add(arrow);
      this._texts.push(arrow);
    }

    this._titleText = createText({
      text: 'Gesture Machine',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'bottom',
    });
    this._titleText.position.set(0, rowY + panelSize / 2 + 0.42, 0.02);
    this.group.add(this._titleText);
    this._texts.push(this._titleText);

    // --- the reconstruction notice, on the apparatus itself ------------------
    // Deliberately placed between the title and the stations, where a visitor
    // reading the exhibit cannot skip it. Not amber: this is information, not
    // an affordance.
    this._noticeText = createText({
      font: FONT.mono,
      text: 'RECONSTRUCTION — NO CAMERA, NO NEURAL NETWORK.\n'
        + 'PREPROCESSING AND CLASSIFIER ARE REAL AND RUN HERE.\n'
        + 'INPUT IS SYNTHETIC GEOMETRY, NOT A PHOTOGRAPHED HAND.',
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      anchorX: 'center',
      // Top-anchored, growing downward. Bottom-anchoring it made its three
      // lines climb ~0.21 m from their anchor straight through the title —
      // and this is the most honesty-critical text in the museum, so it has
      // to be unambiguously legible rather than approximately placed.
      anchorY: 'top',
      textAlign: 'center',
      lineHeight: 1.3,
      maxWidth: totalWidth,
    });
    this._noticeText.position.set(0, rowY + panelSize / 2 + 0.34, 0.02);
    this.group.add(this._noticeText);
    this._texts.push(this._noticeText);

    // --- classifier score bars ---------------------------------------------
    const barsY = rowY - panelSize / 2 - BARS_BELOW_PANELS;
    GESTURES.forEach((gesture, i) => {
      const x = -totalWidth / 2 + 0.35 + i * 0.62;

      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.03, 0.01),
        new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[0], toneMapped: false }),
      );
      bar.position.set(x, barsY, 0.01);
      this.group.add(bar);
      this._scoreBars.set(gesture, bar);
      // The meter's track: a dark slot the bar's full travel, so a short bar
      // reads as a low score rather than a small object.
      const track = new THREE.Mesh(roundedBox(0.42, 0.042, 0.004, 0.0015), materials.get('shadowGap'));
      track.position.set(x, barsY, 0.002 - 0.006 + 0.002);
      this.group.add(track);
      this._tracks.push(track);

      const label = createText({
        font: FONT.mono,
        text: gesture.toUpperCase(),
        size: TYPE_SCALE.caption,
        color: PALETTE.aluminum,
        anchorX: 'center',
        anchorY: 'top',
      });
      label.position.set(x, barsY - LABEL_BELOW_BAR, 0.01);
      this.group.add(label);
      this._scoreLabels.set(gesture, label);
      this._texts.push(label);
    });

    this.readout = new ReadoutBoard({
      title: 'Pipeline readout',
      width: CONSOLE_WIDTH - 0.4,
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
      xs: [-1.2, 1.2], y0: PLINTH_HEIGHT, y1: this.readout.group.position.y, z: 0.06 - 0.035,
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

    const spot = new THREE.SpotLight(0xe4ecf2, 8.0, 6.2, 0.38, 0.75, 1.5);
    spot.position.set(0, rowY + 1.7, 1.2);
    spot.target.position.set(0, rowY, 0);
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
    if (ch >= '1' && ch <= String(GESTURES.length)) {
      this.core.setGesture(GESTURES[Number(ch) - 1]);
      this._running = false;
    } else if (ch === 'v' || ch === 'V') { this.core.nextVariant(); this._running = false; }
    else if (ch === 'r' || ch === 'R') this._running = true;
    else if (ch === '/') { this.core.reset(); this._running = false; }
    else return;
    this._refresh();
  }

  _refresh() {
    const s = this.core.state;

    for (const spec of STAGE_PANELS) this._panels.get(spec.key).update(s[spec.key]);

    // Score bars: length by relative closeness, with the argmax brightened.
    const scores = s.scores;
    // Once per refresh, not once per bar.
    let best = -Infinity;
    let worst = Infinity;
    if (scores) {
      for (const gesture of GESTURES) {
        best = Math.max(best, scores[gesture]);
        worst = Math.min(worst, scores[gesture]);
      }
    }
    const span = best - worst || 1;
    for (const gesture of GESTURES) {
      const bar = this._scoreBars.get(gesture);
      if (!scores) {
        bar.scale.set(0.04, 1, 1);
        bar.material.color.setHex(PALETTE.coolRamp[0]);
        continue;
      }
      // Scores are negative distances, so best is closest to zero.
      const t = (scores[gesture] - worst) / span;
      bar.scale.set(0.06 + t * 0.94, 1, 1);
      const winner = gesture === s.predicted;
      bar.material.color.setHex(winner ? PALETTE.coolRamp[2] : PALETTE.coolRamp[0])
        .multiplyScalar(winner ? WINNER_INTENSITY : 1.0);
    }

    this.readout.setValue('stage', `${s.stage.toUpperCase()}  (${s.stageIndex + 1}/${s.stageCount})  ${s.gesture}#${s.variant + 1}`);
    this.readout.setValue('features', s.features
      ? `a:${s.features.area} p:${s.features.perimeter} c:${s.features.circularity.toFixed(3)}`
      : '--');
    if (s.predicted) {
      this.readout.setValue('result', `${s.predicted.toUpperCase()}${s.correct ? '' : '  (MISMATCH)'}`);
      this.readout.setStatus('NEAREST-CENTROID OVER THREE FEATURES');
    } else {
      this.readout.setValue('result', '--');
      this.readout.setStatus('STEP THE PIPELINE — [ENTER]');
    }
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);
    if (!docked || !this._running) return;

    // Reduced-motion visitors never reach this path: [ENTER] advances one stage
    // and is the primary control; [R] is an opt-in fast-forward.
    this._stepTimer += dt;
    let stepped = false;
    while (this._running && this._stepTimer >= 0.42) {
      this._stepTimer -= 0.42;
      const { done } = this.core.step();
      stepped = true;
      if (done) this._running = false;
    }
    // Only on a tick that stepped. `core.state` copies every stage's frame (up to
    // 768 + 3 x 256 numbers), and at a 0.42 s step 24 ticks in 25 used to copy them,
    // and redraw four unchanged panels, for nothing: about 40 KB a tick (audit-7).
    if (stepped) this._refresh();
  }

  setProximate(value) { this._proximate = value; }

  dispose() {
    for (const t of this._texts) disposeText(t);
    for (const p of this._panels.values()) p.dispose();
    for (const b of this._scoreBars.values()) { b.geometry.dispose(); b.material.dispose(); }
    for (const t of this._tracks) releaseGeometry(t.geometry);
    this._tracks = [];
    for (const part of this._parts ?? []) disposeParts(part);
    this._parts = [];
    this.readout?.dispose();
    this.legend?.dispose();
    this.plate?.dispose();
  }
}
