import * as THREE from 'three';
import { createText, disposeText, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { framedPanel, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';
import { Rasterizer } from '../core/Rasterizer.js';

// --- Grid-to-world layout ---------------------------------------------------
//
// The easel itself: a vertical panel of real canvas pixels, facing the
// visitor (+z, matching every other deep exhibit's DOCK_DISTANCE
// convention), with two smaller "comparison" grids beneath it that render
// the *same* stroke's raw samples and interpolated path side by side — the
// source project's own advertised "freehand stroke interpolation" feature,
// made inspectable (see PaintStudioExhibit's own comment on why both grids
// always describe one stroke rather than two different ones).
export const CANVAS_W = 28;
export const CANVAS_H = 20;
// 0.033/0.0145 (not the original 0.045/0.02): the apparatus's own top
// (PLINTH_HEIGHT + CANVAS_CLEARANCE + panelHeight) has to clear the docked
// camera's frustum at a dock distance under this project's ~2.6 m legibility
// cap, and the original cell size put that top at 3.37 m — measured live,
// the title rendered above the top edge of a 1440x900 frame at any dock
// distance close enough for TYPE_SCALE.caption to stay readable (see
// PaintStudioExhibit's own DOCK_DISTANCE comment for the actual numbers).
// Shrinking the physical grid (not CANVAS_W/CANVAS_H — those are the core's
// own pixel dimensions) is the lever that fits both requirements at once.
const CELL = 0.033; // one canvas pixel, in metres
const MINI_CELL = 0.0145; // one comparison-grid pixel — smaller: these are thumbnails, not the work

const TITLE_BAND = 0.16;
const GAP_TITLE_TO_GRID = 0.04;
const GAP_GRID_TO_LABEL = 0.05;
const MINI_LABEL_BAND = 0.09;
// 0.15 (not the original 0.08): this is the gap between the *grids*, but
// what actually has to clear each other is the *labels* above them, and
// "INTERPOLATED PATH" at TYPE_SCALE.caption measures ~0.58 m wide — wider
// than either mini grid itself once MINI_CELL shrank (see MINI_CELL's own
// comment). Measured live off troika's real geometry.boundingBox (guarded
// with Number.isFinite, per DiegeticText.js): at the original 0.08 the two
// labels' rendered edges were 0.0095 m apart, effectively touching
// ("RAW SAMPLESINTERPOLATED PATH" with no visible word gap at all). 0.15
// leaves a real ~0.08 m gap between them instead.
const MINI_GAP_X = 0.15;
const BOTTOM_MARGIN = 0.03;

/** Local-frame layout, computed once so both the constructor and callers agree on it. */
function computeLayout() {
  const boardWidth = CANVAS_W * CELL;
  const boardHeight = CANVAS_H * CELL;
  const miniWidth = CANVAS_W * MINI_CELL;
  const miniHeight = CANVAS_H * MINI_CELL;
  const panelWidth = Math.max(boardWidth, miniWidth * 2 + MINI_GAP_X) + 0.3;
  const panelHeight = TITLE_BAND + GAP_TITLE_TO_GRID + boardHeight + GAP_GRID_TO_LABEL
    + MINI_LABEL_BAND + miniHeight + BOTTOM_MARGIN;
  return { boardWidth, boardHeight, miniWidth, miniHeight, panelWidth, panelHeight };
}

/** Colour + intensity for a comparison-grid cell, mirroring TileStateMapper's
 * technique (hue AND intensity both rise from "background" to "the answer")
 * so the gap-filling reads even without relying on hue alone. Neither touches
 * amber — these are algorithm state (the interpolator's own output), not an
 * affordance.
 *
 * BLANK is `darkTrim`, not `concrete`: this exhibit's own alcove shell is
 * concrete (see Graphics.js — alcove shells stay concrete project-wide), so
 * a concrete-coloured blank cell had *no* contrast against the wall directly
 * behind it — confirmed live, the whole panel read as one washed-out light
 * rectangle fading into the alcove, and RAW_MARK/PATH_MARK (both lighter
 * cool-ramp tones, deliberately brightened via `intensity` to glow against a
 * dark field) had almost nothing to glow against. A dark blank cell is what
 * the intensity multiplier below was actually designed for.
 */
const BLANK = { hex: PALETTE.darkTrim, intensity: 1 };
const RAW_MARK = { hex: PALETTE.coolRamp[0], intensity: 1.5 };
// 1.5, not 2.0 (spec B4). coolRamp[2]'s linear luminance is 0.610, so 2.0 put the
// path's pixels at 1.22, over the 1.05 bloom threshold, and the glow ran across the
// gaps between pixels in a thumbnail that exists to show exactly which pixels the
// interpolator filled. At 1.5 they reach 0.915, under BLOOM_SAFE_LUMINANCE (0.95).
const PATH_MARK = { hex: PALETTE.coolRamp[2], intensity: 1.5 };

/**
 * A pigment's 0-255 channels as the colour the renderer should draw: the bytes are
 * sRGB, so they are decoded as sRGB into the linear working space. The canvas and
 * the console's swatches both go through this, so a swatch and the stroke it lays
 * down cannot drift apart again (they did: see PaintConsole._buildSwatches).
 */
export function pigmentColor({ r, g, b }, target = new THREE.Color()) {
  return target.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

function makeInstancedGrid({ width, height, cell, y0, z0 }) {
  // Thin in z (the panel's own thickness/facing axis), full cell size in x
  // and y (the footprint facing the visitor) -- swapped once, which made
  // every tile a thin horizontal wafer extending toward/away from the
  // camera instead of a flat plate facing it, rendering as banded stripes
  // rather than a pixel grid (confirmed live against a real screenshot).
  const geometry = new THREE.BoxGeometry(cell * 0.92, cell * 0.92, 0.014);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const count = width * height;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  for (let gy = 0; gy < height; gy += 1) {
    for (let gx = 0; gx < width; gx += 1) {
      const idx = gy * width + gx;
      const wx = -((width * cell) / 2) + cell / 2 + gx * cell;
      const wy = y0 - cell / 2 - gy * cell;
      matrix.makeTranslation(wx, wy, z0);
      mesh.setMatrixAt(idx, matrix);
      color.setHex(BLANK.hex).multiplyScalar(BLANK.intensity);
      mesh.setColorAt(idx, color);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/**
 * The vertical easel: the main canvas (real painted pixels, coloured from
 * the document's own strokes) and the two comparison thumbnails beneath it.
 * Owns geometry, instancing, and text layout only — every colour decision
 * traces back either to a stroke's own stored pigment (main canvas) or to
 * the reserved cool ramp (comparison grids); never to amber.
 */
export class PaintCanvas {
  constructor({ materials }) {
    this.group = new THREE.Group();
    this.group.name = 'paintCanvas';

    const layout = computeLayout();
    Object.assign(this, layout);
    this.faceZ = 0.006;

    this._buildBacking(materials);
    this._buildTitle();
    this._buildMainGrid();
    this._buildComparisonGrids();
    this._buildCursor();

    this._scratch = new Rasterizer({ width: CANVAS_W, height: CANVAS_H });
    // One scratch colour for every instance write: syncCanvas and _diffInto used to
    // make a new THREE.Color on each call.
    this._colour = new THREE.Color();
    this._prevMain = null;
    this._prevRaw = null;
    this._prevPath = null;
  }

  get panelTop() { return this._panelTop; }

  get panelBottom() { return 0; }

  /**
   * The easel's framed board behind the whole panel, title through the mini grids.
   * It is the lit graphite every other board wears, and the blank cells on it are
   * unlit and a shade paler, so the canvas reads as a surface to paint on.
   */
  _buildBacking(materials) {
    const backing = framedPanel(materials, { width: this.panelWidth + 0.06, height: this.panelHeight + 0.06 });
    backing.position.set(0, this.panelHeight / 2, -0.002 - backing.userData.face);
    this.group.add(backing);
    this._backing = backing;
  }

  _buildTitle() {
    const top = this.panelHeight;
    this._panelTop = top;
    const title = createText({
      text: 'Paint Studio',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: this.panelWidth - 0.12,
      textAlign: 'center',
    });
    title.position.set(0, top - 0.01, this.faceZ);
    this.group.add(title);
    this._titleText = title;
  }

  _buildMainGrid() {
    this.gridTopY = this.panelHeight - TITLE_BAND - GAP_TITLE_TO_GRID;
    this.gridBottomY = this.gridTopY - this.boardHeight;
    this._mainMesh = makeInstancedGrid({
      width: CANVAS_W, height: CANVAS_H, cell: CELL, y0: this.gridTopY, z0: this.faceZ,
    });
    this.group.add(this._mainMesh);
  }

  _buildComparisonGrids() {
    const labelY = this.gridBottomY - GAP_GRID_TO_LABEL;
    const miniTopY = labelY - MINI_LABEL_BAND;
    this.miniTopY = miniTopY;

    const totalMiniWidth = this.miniWidth * 2 + MINI_GAP_X;
    const rawX = -totalMiniWidth / 2 + this.miniWidth / 2;
    const pathX = totalMiniWidth / 2 - this.miniWidth / 2;

    this._rawLabel = createText({
      text: 'Raw samples',
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.02,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._rawLabel.position.set(rawX, labelY, this.faceZ);
    this.group.add(this._rawLabel);

    this._pathLabel = createText({
      text: 'Interpolated path',
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      letterSpacing: 0.02,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._pathLabel.position.set(pathX, labelY, this.faceZ);
    this.group.add(this._pathLabel);

    this._rawOriginX = rawX - (this.miniWidth / 2);
    this._pathOriginX = pathX - (this.miniWidth / 2);

    this._rawMesh = makeInstancedGrid({
      width: CANVAS_W, height: CANVAS_H, cell: MINI_CELL, y0: miniTopY, z0: this.faceZ,
    });
    this._rawMesh.position.x = rawX;
    this.group.add(this._rawMesh);

    this._pathMesh = makeInstancedGrid({
      width: CANVAS_W, height: CANVAS_H, cell: MINI_CELL, y0: miniTopY, z0: this.faceZ,
    });
    this._pathMesh.position.x = pathX;
    this.group.add(this._pathMesh);

    this.miniBottomY = miniTopY - this.miniHeight;
  }

  _buildCursor() {
    const material = new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.9, roughness: 0.4, metalness: 0.3,
    });
    const cursor = new THREE.Mesh(new THREE.BoxGeometry(CELL * 1.15, 0.03, CELL * 1.15), material);
    cursor.position.set(0, this.gridTopY, this.faceZ + 0.01);
    this.group.add(cursor);
    this._cursor = cursor;
    this._cursorMaterial = material;
    this._flash = 0;
  }

  /** Canvas-pixel index (x, y) -> this group's own local frame. Exposed so
   * the exhibit can add its own world position on top, for the "canvas vs
   * world coordinates" readout. */
  cellLocal(x, y) {
    const wx = -(this.boardWidth / 2) + CELL / 2 + x * CELL;
    const wy = this.gridTopY - CELL / 2 - y * CELL;
    return { x: wx, y: wy, z: this.faceZ };
  }

  setCursor(x, y) {
    const { x: wx, y: wy, z: wz } = this.cellLocal(x, y);
    this._cursor.position.set(wx, wy, wz + 0.006);
  }

  /** Brief amber flash on the cursor when a raw sample is dropped. */
  pulseSample() { this._flash = 1; }

  tick(dt) {
    this._flash = Math.max(0, this._flash - dt * 3.0);
    this._cursorMaterial.emissiveIntensity = 0.9 + this._flash * 2.4;
  }

  /** Replays every stroke, in its own stored pigment, into the main canvas —
   * the same "later strokes win" semantics PaintDocument._rebuildBuffer uses
   * for its own binary buffer, just carrying colour instead of 0/1. Only the
   * instances whose colour actually changed get a `setColorAt` call. */
  syncCanvas(strokes) {
    const size = CANVAS_W * CANVAS_H;
    const next = this._prevMain ? this._prevMain.slice() : new Array(size).fill(null);
    next.fill(null);

    for (const stroke of strokes) {
      this._scratch.reset();
      this._scratch.stampPath(stroke.path, stroke.width);
      const buffer = this._scratch.buffer;
      for (let i = 0; i < size; i += 1) {
        if (buffer[i]) next[i] = stroke.color;
      }
    }

    const color = this._colour;
    let dirty = false;
    for (let i = 0; i < size; i += 1) {
      const prevValue = this._prevMain ? this._prevMain[i] : undefined;
      const same = prevValue === next[i]
        || (prevValue && next[i] && prevValue.r === next[i].r && prevValue.g === next[i].g && prevValue.b === next[i].b);
      if (same) continue;
      if (next[i]) {
        pigmentColor(next[i], color);
      } else {
        color.setHex(BLANK.hex).multiplyScalar(BLANK.intensity);
      }
      this._mainMesh.setColorAt(i, color);
      dirty = true;
    }
    if (dirty) this._mainMesh.instanceColor.needsUpdate = true;
    this._prevMain = next;
  }

  /** `raw`/`path` are canvas-pixel-space point arrays for the *one* stroke
   * currently on the wall (see PaintStudioExhibit for which stroke that is
   * at any given moment) — stamped through the real Rasterizer core, same as
   * the main canvas, so the comparison is the genuine core's own output. */
  syncComparison({ raw, path, brushWidth }) {
    this._scratch.reset();
    this._scratch.stampPath(raw ?? [], 1);
    this._prevRaw = this._diffInto(this._rawMesh, this._scratch.buffer, this._prevRaw, RAW_MARK);

    this._scratch.reset();
    this._scratch.stampPath(path ?? [], brushWidth ?? 1);
    this._prevPath = this._diffInto(this._pathMesh, this._scratch.buffer, this._prevPath, PATH_MARK);
  }

  _diffInto(mesh, buffer, previous, mark) {
    const color = this._colour;
    let dirty = false;
    for (let i = 0; i < buffer.length; i += 1) {
      const value = buffer[i] ? 1 : 0;
      if (previous && previous[i] === value) continue;
      if (value) color.setHex(mark.hex).multiplyScalar(mark.intensity);
      else color.setHex(BLANK.hex).multiplyScalar(BLANK.intensity);
      mesh.setColorAt(i, color);
      dirty = true;
    }
    if (dirty) mesh.instanceColor.needsUpdate = true;
    return buffer.slice();
  }

  dispose() {
    disposeParts(this._backing);
    // The three instanced grids' own instance buffers too (InstancedMesh.dispose),
    // as RasterGrid and StagePanel already do.
    for (const mesh of [this._mainMesh, this._rawMesh, this._pathMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this._cursor.geometry.dispose();
    this._cursorMaterial.dispose();
    for (const t of [this._titleText, this._rawLabel, this._pathLabel]) disposeText(t);
  }
}
