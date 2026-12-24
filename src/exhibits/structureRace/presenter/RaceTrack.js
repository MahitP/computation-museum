import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { blockWidth } from '../../../ui3d/TextMetrics.js';
import { roundedPanel, releaseGeometry } from '../../../world/build/Kit.js';
import { caseworkPlinth, resetLever, disposeCasework } from '../../helloWorld/presenter/casework.js';
import { framedPanel } from '../../graphics2d/presenter/ConsoleCasework.js';

const CELL = 0.05;
const TILE_SIZE = 0.042;

export const PLINTH_HEIGHT = 0.86; // this apparatus reads as a console, not a floor table
const PLINTH_DEPTH_BACK = 0.3;
export const PLINTH_FRONT_Z = 0.3;
const PANEL_THICKNESS = 0.06;

const TITLE_BAND = 0.16;
const QUERY_BAND = 0.1;
const LANE_HEIGHT = 0.11;
const LANE_GAP = 0.03;
const FOOTER_BAND = 0.16;
const BAND_GAP = 0.03;

export const LANES = [
  { key: 'array', label: 'ARRAY' },
  { key: 'list', label: 'LIST' },
  { key: 'table', label: 'HASH TABLE' },
];

/** The lane labels' type: caption mono, a hair of tracking. */
export const LANE_LABEL = { size: TYPE_SCALE.caption, letterSpacing: 0.01 };
/** Panel edge to a lane label, and a label's end to its lane's first tile. */
const LABEL_INSET = 0.04;
const LABEL_GAP = 0.04;
/** Both margins together: the panel stays the 2.3 m its alcove (2.6 m) was planned around. */
const MARGINS = 0.7;

/**
 * The left margin, solved from the widest label's exact mono width (TextMetrics)
 * rather than set by eye: 0.04 + 0.335 ('HASH TABLE') + 0.04 = 0.415 m.
 *
 * It was 0.36 against a 0.34 right margin, but the track was centred on the panel,
 * so each side really had (0.36 + 0.34) / 2 = 0.35, and 'HASH TABLE' (10 x 0.0336
 * = 0.335 m from an inset of 0.04) ended 2.1 cm inside the first tile, its 'E'
 * drawn over tile 0 of the table lane (audit-6). The track now starts at the left
 * margin, and the counters, which are two characters (0.066 m), keep the
 * remaining 0.285 m on the right.
 */
export const LABEL_MARGIN = LABEL_INSET
  + Math.max(...LANES.map(({ label }) => blockWidth(label, LANE_LABEL))) + LABEL_GAP;
export const COUNTER_MARGIN = MARGINS - LABEL_MARGIN;

/**
 * The maze's visited/frontier/path idiom: same hues, same reserved meaning,
 * same multipliers (TileStateMapper.js, spec B4), so the museum's colour language
 * stays one language; tests/presenters/StructureRaceExhibit.test.js pins them to
 * the maze's.
 *
 * Chosen by linear luminance, not by eye per hue. At current x1.6 and match x2.2
 * the answer (0.900) was dimmer than the lane head walking toward it (0.976) and
 * the only lit state that did not bloom (audit-6). Now idle 0.03 < checked 0.20 <
 * current 0.61 < match 0.92, the match 1.5 times the current and still under
 * BLOOM_SAFE_LUMINANCE (0.95), so a visitor who cannot tell the hues apart can
 * tell the brightness.
 */
export const APPEARANCE = {
  idle: { hex: PALETTE.darkTrim, intensity: 1 },
  checked: { hex: PALETTE.coolRamp[0], intensity: 1 },
  current: { hex: PALETTE.coolRamp[2], intensity: 1.0 },
  match: { hex: PALETTE.coolRamp[1], intensity: 2.25 },
};

/**
 * Three physical lookup tracks — array, linked list, hash table — each a row
 * of `n` lights on a standing panel. A lane's tiles are lit purely from the
 * driving RaceStepper's own state; this class owns no algorithm knowledge.
 *
 * The 3 x 32 lights are one InstancedMesh with an instanceColor, not 96 meshes
 * each with its own material (audit-6): one draw instead of 96, with the same
 * dirty-checked colour writes BucketGrid uses. Their matrices are set once, before
 * the first render, so three's lazily computed bounding sphere is right.
 */
const LEGEND_ENTRIES = [
  { keys: '[1]', label: 'PRESENT' },
  { keys: '[2]', label: 'ABSENT' },
  { keys: '[ENTER]', label: 'RACE' },
  { keys: '[R]', label: 'RESET' },
];

/** A lamp: a round-cornered tile, so a lane reads as fitted lights and not as pixels. */
function tileGeometry() {
  const kit = roundedPanel(TILE_SIZE, TILE_SIZE, 0.004, 0.007, 0.001);
  const own = kit.clone();
  releaseGeometry(kit);
  return own;
}

export class RaceTrack {
  constructor({ n, materials }) {
    this.n = n;
    this.group = new THREE.Group();
    this.group.name = 'raceTrack';

    const trackWidth = n * CELL;
    this.trackWidth = trackWidth;
    const panelWidth = trackWidth + LABEL_MARGIN + COUNTER_MARGIN;
    this.halfX = panelWidth / 2;

    const laneBlockHeight = LANES.length * LANE_HEIGHT + (LANES.length - 1) * LANE_GAP;
    const panelHeight = TITLE_BAND + BAND_GAP + QUERY_BAND + BAND_GAP
      + laneBlockHeight + BAND_GAP + FOOTER_BAND;
    const panelBottomY = PLINTH_HEIGHT;
    const panelTopY = panelBottomY + panelHeight;
    this.panelTopY = panelTopY;

    const plinth = caseworkPlinth(materials, {
      width: panelWidth, depth: PLINTH_DEPTH_BACK + PLINTH_FRONT_Z, height: PLINTH_HEIGHT,
    });
    plinth.position.z = (PLINTH_FRONT_Z - PLINTH_DEPTH_BACK) / 2;
    // The apparatus's footprints (Exhibit.footprints): the console body, 2.3 x
    // 0.86 x 0.6 m, which the visitor walks into, and the standing panel above
    // it, which a camera arm crossing the alcove would otherwise pass through.
    plinth.userData.footprint = true;
    this.group.add(plinth);
    this.consoleFrontZ = PLINTH_FRONT_Z;
    /** The walnut body's front face, where the engage plate is seated. */
    this.bodyFrontZ = plinth.position.z + plinth.userData.front;
    this.pedestalHeight = PLINTH_HEIGHT;

    const panel = framedPanel(materials, { width: panelWidth, height: panelHeight, depth: PANEL_THICKNESS });
    panel.position.set(0, (panelBottomY + panelTopY) / 2, -panel.userData.face);
    panel.name = 'panel';
    panel.userData.footprint = true;
    this.group.add(panel);
    this.faceZ = 0;
    this._parts = [plinth, panel];
    this._materials = materials;

    this._buildTitle(panelTopY, panelWidth);
    const laneTopY = panelTopY - TITLE_BAND - BAND_GAP - QUERY_BAND - BAND_GAP;
    this._buildQueryLine(laneTopY + QUERY_BAND + BAND_GAP - 0.02, panelWidth);
    this._buildLanes(laneTopY);
    this._buildFooter(panelBottomY + FOOTER_BAND, panelWidth);
    this._buildHint();
    this._buildResetLever(panelWidth);

    this._resetFlash = 0;
  }

  _buildTitle(panelTopY, panelWidth) {
    this._titleText = createText({
      text: 'Structure Race',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: panelWidth - 0.1,
      textAlign: 'center',
    });
    this._titleText.position.set(0, panelTopY - 0.02, this.faceZ + 0.006);
    this.group.add(this._titleText);
  }

  _buildQueryLine(y, panelWidth) {
    this._queryText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.1,
      letterSpacing: 0.02,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: panelWidth - 0.1,
      textAlign: 'center',
    });
    this._queryText.position.set(0, y, this.faceZ + 0.006);
    this.group.add(this._queryText);
  }

  /** Pure of state: tile `i`'s centre x. The track starts LABEL_MARGIN in from the panel's left edge. */
  tileX(i) { return -this.halfX + LABEL_MARGIN + CELL / 2 + i * CELL; }

  _buildLanes(laneTopY) {
    this._laneIndex = {};
    this._counters = {};
    this._labels = [];
    const count = LANES.length * this.n;
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this._tiles = new THREE.InstancedMesh(tileGeometry(), material, count);
    this._tiles.name = 'raceTiles';
    /** The kind each light shows, so a write that changes nothing uploads nothing. */
    this._kinds = new Array(count).fill(null);
    this._color = new THREE.Color();
    const matrix = new THREE.Matrix4();

    LANES.forEach(({ key, label }, laneIndex) => {
      const y = laneTopY - LANE_HEIGHT / 2 - laneIndex * (LANE_HEIGHT + LANE_GAP);
      this._laneIndex[key] = laneIndex;

      const labelText = createText({
        font: FONT.mono,
        text: label,
        size: LANE_LABEL.size,
        color: PALETTE.aluminum,
        letterSpacing: LANE_LABEL.letterSpacing,
        anchorX: 'left',
        anchorY: 'middle',
      });
      labelText.position.set(-this.halfX + LABEL_INSET, y, this.faceZ + 0.006);
      this.group.add(labelText);
      this._labels.push(labelText);

      for (let i = 0; i < this.n; i += 1) {
        matrix.makeTranslation(this.tileX(i), y, this.faceZ + 0.006);
        this._tiles.setMatrixAt(laneIndex * this.n + i, matrix);
        this._write(laneIndex * this.n + i, 'idle');
      }

      const counterText = createText({
        font: FONT.mono,
        text: '--',
        size: TYPE_SCALE.caption,
        color: PALETTE.coolRamp[1],
        emissive: true,
        emissiveIntensity: 1.1,
        anchorX: 'right',
        anchorY: 'middle',
      });
      counterText.position.set(this.halfX - 0.04, y, this.faceZ + 0.006);
      this.group.add(counterText);
      this._counters[key] = counterText;
    });
    this._tiles.instanceMatrix.needsUpdate = true;
    this._tiles.instanceColor.needsUpdate = true;
    this.group.add(this._tiles);
  }

  _buildFooter(y, panelWidth) {
    this._statusText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.3,
      anchorX: 'center',
      anchorY: 'bottom',
      maxWidth: panelWidth - 0.1,
      textAlign: 'center',
    });
    this._statusText.position.set(0, y - FOOTER_BAND + 0.1, this.faceZ + 0.006);
    this.group.add(this._statusText);
  }

  _buildHint() {
    this._legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: 2.2 }); // the deck measures 2.3 m
    this._legend.group.position.set(0, PLINTH_HEIGHT + 0.005, this.consoleFrontZ - 0.06);
    this._legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this._legend.group);
  }

  _buildResetLever(panelWidth) {
    const x = panelWidth / 2 - 0.08;
    // Behind the legend's row, not on it: there its boss covered the end of 'Reset'.
    const z = this.consoleFrontZ - 0.18;
    const { base, material } = resetLever(this._materials);
    base.position.set(x, PLINTH_HEIGHT, z);
    this.group.add(base);
    this._parts.push(base);
    this._resetMaterial = material;
  }

  pulseReset() { this._resetFlash = 1; }

  tick(dt) {
    if (this._resetFlash > 0) {
      this._resetFlash = Math.max(0, this._resetFlash - dt * 2.6);
      this._resetMaterial.emissiveIntensity = 0.6 + this._resetFlash * 2.2;
    } else {
      this._resetMaterial.emissiveIntensity = 0.6;
    }
  }

  /** Writes light `index`'s colour if its kind changed; returns whether it did. */
  _write(index, kind) {
    if (this._kinds[index] === kind) return false;
    this._kinds[index] = kind;
    const { hex, intensity } = APPEARANCE[kind];
    this._tiles.setColorAt(index, this._color.setHex(hex).multiplyScalar(intensity));
    return true;
  }

  /** Resets every tile on every lane back to idle. */
  clearTiles() {
    let dirty = false;
    for (let i = 0; i < this._kinds.length; i += 1) dirty = this._write(i, 'idle') || dirty;
    if (dirty) this._tiles.instanceColor.needsUpdate = true;
  }

  setLaneTile(lane, index, kind) {
    const laneIndex = this._laneIndex[lane];
    if (laneIndex === undefined || !(index >= 0 && index < this.n)) return;
    if (this._write(laneIndex * this.n + index, kind)) this._tiles.instanceColor.needsUpdate = true;
  }

  /** The kind light `index` of `lane` shows: 'idle', 'checked', 'current' or 'match'. */
  laneTile(lane, index) { return this._kinds[this._laneIndex[lane] * this.n + index]; }

  setCounter(lane, steps) {
    this._setText(this._counters[lane], steps === null || steps === undefined ? '--' : String(steps));
  }

  setQuery(text) { this._setText(this._queryText, text); }

  setStatus(text) { this._setText(this._statusText, text); }

  /** troika re-typesets on every `sync()`, a worker round-trip, so an unchanged text is left alone. */
  _setText(text, value) {
    if (text.text === value) return;
    text.text = value;
    text.sync();
  }

  /** Everything this track made; the library's materials stay the library's. */
  dispose() {
    this._tiles.geometry.dispose();
    this._tiles.material.dispose();
    this._tiles.dispose();
    this._resetMaterial.dispose();
    this._legend.dispose();
    for (const part of this._parts) disposeCasework(part);
    for (const text of [this._titleText, this._queryText, this._statusText,
      ...this._labels, ...Object.values(this._counters)]) {
      disposeText(text);
    }
  }
}
