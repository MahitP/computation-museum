import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { BucketGrid } from './BucketGrid.js';
import { ChainStrip } from './ChainStrip.js';
import { roundedBox } from '../../../world/build/Kit.js';
import { caseworkPlinth, disposeCasework } from '../../helloWorld/presenter/casework.js';
import { framedPanel } from '../../graphics2d/presenter/ConsoleCasework.js';

export const TABLE_TOP_Y = 0.86;
const TABLE_TOP_THICKNESS = 0.05;
/**
 * The tabletop's edge nearest the visitor. It was 0.55, and the console's lever
 * labels (z 0.58) and control legend (0.65) hung past it over nothing
 * (audit-6). The bench grew forward to carry them, 3 cm clear of the legend's
 * last row; ConsolePanel keeps every part where it was (its setbacks), and the
 * dock and operate points did not move (SpellCheckerExhibit.DOCK_Z), so the
 * docked framing is unchanged. The front edge is now 8 cm inside its alcove's
 * mouth (1.0 m in front of the exhibit's origin less 0.2).
 */
export const CONSOLE_FRONT_Z = 0.72;
const CONSOLE_BACK_Z = -0.35; // tabletop edge where the backboard stands
const BACKBOARD_STANDOFF = 0.05;
const BACKBOARD_THICKNESS = 0.05;
// 2.4 m tall, top at 3.26: title, status, the chain strip (two rows of
// chips, 2.39..2.74), the bucket grid (1.64..2.24) with the load-factor dial
// beside it, then the wheel's readout and the probe counters down to 1.05,
// just above the band the console screen hides from the dock (below ~0.92).
const BACKBOARD_HEIGHT = 2.4;
const TABLE_HALF_X = 0.78;
/** The backboard is 0.1 m narrower than the table: x -0.73..0.73. */
const BACKBOARD_HALF_X = TABLE_HALF_X - 0.05;

const READOUT_LINE_HEIGHT = 1.35;

/**
 * The load-factor dial, radius 0.10 m (0.111 to the rim's outside), in the strip
 * between the bucket grid's left edge (x -0.48) and the backboard's (-0.73),
 * centred at x -0.605 and 0.13 m below the grid's top. Its 'LOAD / FACTOR' label
 * (two caption rows, the wider 0.206 m) sits under it, and both stay inside the
 * grid's own band, 1.64..2.24 m.
 */
const GAUGE_RADIUS = 0.1;
const GAUGE_RIM = GAUGE_RADIUS * 1.108;
const GAUGE_BELOW_GRID_TOP = 0.13;

/**
 * The probe counters' top-right corner. From the dock camera, the console
 * screen's top edge (y 1.26 at z 0.41) hides the backboard below about y 0.92,
 * and the wheel's readout fills x -0.34..0.62 down to y 1.28; the counters'
 * two rows (0.2 m at lineHeight 1.35) sit between the two, right-anchored 4 cm
 * in from the backboard's edge: x -0.27..0.69, y 1.05..1.25.
 */
const COUNTERS_RIGHT_X = BACKBOARD_HALF_X - 0.04;
const COUNTERS_TOP_Y = 1.25;

/**
 * The apparatus behind the visitor's typed word: a bench holding a
 * bucket-overview grid, the focused bucket's chain strip, a load-factor
 * gauge, and probe counters. Every readout here is algorithm state — cool
 * ramp only. ConsolePanel (typed input, the two levers) is a separate object
 * the exhibit mounts on this bench's own front edge, the same split
 * MazeBoard/ControlConsole use.
 */
export class HashBoard {
  constructor({ buckets, materials }) {
    this.group = new THREE.Group();
    this.group.name = 'hashBoard';

    const tableXMin = -TABLE_HALF_X;
    const tableXMax = TABLE_HALF_X;
    const tableZMin = CONSOLE_BACK_Z - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS;
    const tableZMax = CONSOLE_FRONT_Z;
    const backboardZ = CONSOLE_BACK_Z - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS / 2;

    this.halfX = TABLE_HALF_X;
    this.consoleFrontZ = CONSOLE_FRONT_Z;
    this.consoleBackZ = CONSOLE_BACK_Z;
    this.tableTopY = TABLE_TOP_Y;

    const pedestalHeight = TABLE_TOP_Y - TABLE_TOP_THICKNESS;
    const depth = tableZMax - tableZMin;
    // The apparatus's footprints (Exhibit.footprints): the console body, the
    // bench's whole plan floor to the slab (1.56 x 0.81 x 1.17 m), is what the
    // visitor walks into; the 2.4 m backboard is the other.
    const pedestal = caseworkPlinth(materials, {
      width: tableXMax - tableXMin, depth, height: pedestalHeight, deck: null, overhang: 0,
    });
    pedestal.position.z = (tableZMin + tableZMax) / 2;
    pedestal.name = 'pedestal';
    pedestal.userData.footprint = true;
    this.group.add(pedestal);
    this.pedestalHeight = pedestalHeight;

    // One graphite deck, the ground every other legend in the museum is read on
    // (ControlLegend's colour is 7.78:1 against it).
    const deck = new THREE.Mesh(roundedBox(tableXMax - tableXMin, TABLE_TOP_THICKNESS, depth, 0.006), materials.get('graphite'));
    deck.name = 'deck';
    deck.position.set(0, TABLE_TOP_Y - TABLE_TOP_THICKNESS / 2, (tableZMin + tableZMax) / 2);
    deck.castShadow = true;
    deck.receiveShadow = true;
    this.group.add(deck);

    const backboard = framedPanel(materials, {
      width: BACKBOARD_HALF_X * 2, height: BACKBOARD_HEIGHT, depth: BACKBOARD_THICKNESS,
    });
    backboard.position.set(0, TABLE_TOP_Y + BACKBOARD_HEIGHT / 2, backboardZ);
    backboard.name = 'backboard';
    backboard.userData.footprint = true;
    this.group.add(backboard);
    this._parts = [pedestal, deck, backboard];
    this.backboardTopY = TABLE_TOP_Y + BACKBOARD_HEIGHT;
    this.backboardFaceZ = backboardZ + BACKBOARD_THICKNESS / 2;

    this._buildStatus();
    this._buildChainStrip();
    this._buildBucketGrid(buckets);
    this._buildGauge();
    this._buildCounters();
  }

  _buildStatus() {
    const faceZ = this.backboardFaceZ + 0.006;
    this._titleText = createText({
      text: 'The Spell Checker',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._titleText.position.set(0, this.backboardTopY - 0.08, faceZ);
    this.group.add(this._titleText);

    this._statusText = createText({
      font: FONT.mono,
      text: 'READY',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.2,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._statusText.position.set(0, this.backboardTopY - 0.24, faceZ);
    this.group.add(this._statusText);
  }

  _buildChainStrip() {
    this._chainStrip = new ChainStrip();
    this._chainStrip.group.position.set(0, this.backboardTopY - 0.62, this.backboardFaceZ + 0.006);
    this.group.add(this._chainStrip.group);
  }

  _buildBucketGrid(buckets) {
    this._bucketGrid = new BucketGrid({ buckets });
    this._bucketGrid.group.position.set(
      0, this.backboardTopY - 1.02 - this._bucketGrid.height / 2, this.backboardFaceZ + 0.006,
    );
    this.group.add(this._bucketGrid.group);
    this._gridTopY = this.backboardTopY - 1.02;
    this._gridBottomY = this._gridTopY - this._bucketGrid.height;
  }

  /**
   * The dial and its label, in the free strip left of the bucket grid (see
   * GAUGE_RADIUS). Both used to stand at `_gridBottomY - 1.0` (0.64 m) and the
   * counters at 0.74 m, inside the 0.81 m pedestal, and at x +/-0.76, past the
   * backboard's own edges: built and updated every step, and never once seen
   * (audit-6).
   */
  _buildGauge() {
    const faceZ = this.backboardFaceZ + 0.006;
    const gaugeX = -(this._bucketGrid.width / 2 + BACKBOARD_HALF_X) / 2;
    const gaugeY = this._gridTopY - GAUGE_BELOW_GRID_TOP;
    this.gauge = { x: gaugeX, y: gaugeY, rim: GAUGE_RIM };

    this._gaugeMaterials = [materialFor(PALETTE.darkTrim), materialFor(PALETTE.aluminum)];
    const face = new THREE.Mesh(new THREE.CircleGeometry(GAUGE_RADIUS, 32), this._gaugeMaterials[0]);
    face.position.set(gaugeX, gaugeY, faceZ);
    this.group.add(face);

    const rim = new THREE.Mesh(new THREE.RingGeometry(GAUGE_RADIUS, GAUGE_RIM, 32), this._gaugeMaterials[1]);
    rim.position.set(gaugeX, gaugeY, faceZ + 0.001);
    this.group.add(rim);

    // 0.08 long from the hub, inside the 0.10 face.
    this._needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.011, 0.08, 0.004),
      new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[2], toneMapped: false }),
    );
    this._needle.position.set(gaugeX, gaugeY, faceZ + 0.003);
    this._needle.geometry.translate(0, 0.04, 0);
    this.group.add(this._needle);

    this._gaugeLabel = createText({
      font: FONT.mono,
      text: 'LOAD\nFACTOR',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[0],
      emissive: true,
      emissiveIntensity: 1.0,
      letterSpacing: 0.03,
      anchorX: 'center',
      anchorY: 'top',
      textAlign: 'center',
    });
    this._gaugeLabel.position.set(gaugeX, gaugeY - GAUGE_RIM - 0.02, faceZ);
    this.group.add(this._gaugeLabel);

    // A generous quarter-turn either side of straight up; load factor above
    // this clamp still reads as "pegged", which is an honest reading of an
    // overloaded table.
    this._gaugeMaxSweep = (Math.PI / 2) * 0.92;
    this._gaugeMaxValue = 8;
  }

  _buildCounters() {
    const faceZ = this.backboardFaceZ + 0.006;

    this._countersText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.1,
      lineHeight: READOUT_LINE_HEIGHT,
      letterSpacing: 0.01,
      anchorX: 'right',
      anchorY: 'top',
    });
    this._countersText.position.set(COUNTERS_RIGHT_X, COUNTERS_TOP_Y, faceZ);
    this.group.add(this._countersText);
  }

  /** `state` is a HashStepper `.state`. */
  syncBuckets(state) {
    const focused = state.lastOutcome ? state.lastOutcome.bucket : null;
    this._bucketGrid.sync(state.bucketSizes, focused);
  }

  /** Rebuilds the chain strip for `bucket`'s current words, in insertion order. */
  focusBucket(bucket, words) {
    this._chainStrip.setChain(bucket, words);
  }

  /** No bucket in focus. The reset used to call `focusBucket(0, [])`, labelling an empty strip 'BUCKET 0'. */
  clearChain() {
    this._chainStrip.clear();
  }

  /** The chain strip's label and chips, as shown. */
  get chain() { return this._chainStrip.shown; }

  setChainSlotState(depth, kind) {
    this._chainStrip.setSlotState(depth, kind);
  }

  appendChainSlot(word, kind) {
    this._chainStrip.appendChip(word, kind);
  }

  setReadout({
    status, size, buckets, loadFactor, probeCount, prevProbeCount,
  }) {
    this._setText(this._statusText, status);

    const fmt = (n) => (n === null || n === undefined ? '--' : String(n));
    // Tightened from the original's generous triple-space padding (`SIZE /
    // BUCKETS   240 / 157`, `PROBES   now --   prev --`) — that format
    // measured 1.19m wide, reaching almost to the backboard's own centre and
    // leaving no clear room for the wheel readout beside it (see
    // SpellCheckerExhibit.build()). Same information, same right-anchored
    // column, about a quarter narrower.
    this._setText(this._countersText, counterLines({
      size, buckets, probeCount, prevProbeCount, fmt,
    }).join('\n'));

    const clamped = Math.min(this._gaugeMaxValue, Math.max(0, loadFactor ?? 0));
    const t = clamped / this._gaugeMaxValue;
    this._needle.rotation.z = this._gaugeMaxSweep - t * (this._gaugeMaxSweep * 2);
  }

  /** troika re-typesets on every `sync()`, a worker round-trip, so an unchanged text is left alone. */
  _setText(text, value) {
    if (text.text === value) return;
    text.text = value;
    text.sync();
  }

  /** Everything this board made; the library's materials stay the library's. */
  dispose() {
    for (const part of this._parts) disposeCasework(part);
    this._bucketGrid.dispose();
    this._chainStrip.dispose();
    for (const m of [...this._gaugeMaterials, this._needle.material]) m.dispose();
    for (const text of [this._titleText, this._statusText, this._gaugeLabel, this._countersText]) {
      disposeText(text);
    }
  }
}

/** Pure: the two counter rows, as the readout shows them. */
export function counterLines({
  size, buckets, probeCount, prevProbeCount, fmt = (n) => (n === null || n === undefined ? '--' : String(n)),
}) {
  return [
    `SIZE/BUCKETS ${fmt(size)}/${fmt(buckets)}`,
    `PROBES now:${fmt(probeCount).padStart(2)} prev:${fmt(prevProbeCount).padStart(2)}`,
  ];
}

function materialFor(hex) {
  return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.4, metalness: 0.5 });
}
