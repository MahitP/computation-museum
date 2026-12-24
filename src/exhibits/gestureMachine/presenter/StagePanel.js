import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { srgbToLinear } from '../../../core/DisplayTransform.js';
import { frame, releaseGeometry, disposePart } from '../../../world/build/Kit.js';
import { cellGeometry, CELL_UP } from '../../graphics2d/presenter/ConsoleCasework.js';

/**
 * Pure appearance mapping for one pipeline stage's pixel, in the same spirit as
 * MazeExplorer's TileStateMapper: "what colour is this value" has one right
 * answer independent of three.js, so it lives here and is unit-tested.
 *
 * Each stage carries a different kind of value, so each gets its own mapping:
 *   rgb    — the synthetic input frame, shown as its own literal channels
 *   grey   — one 0..255 luma value per pixel
 *   binary — 0 or 1 after thresholding
 *   edge   — 0 or 1 after the contour pass
 *
 * None of them is amber. A pipeline intermediate is algorithm state, and amber
 * in this museum means "this responds to you".
 */
export const STAGE_KINDS = ['rgb', 'grey', 'binary', 'edge'];

/**
 * The brightest a data pixel is shown, as an sRGB fraction: 0.93, so a white (255)
 * pixel reaches linear 0.848, under BLOOM_SAFE_LUMINANCE (0.95). At full white the
 * INPUT and GREYSCALE panels, which are mostly 255 background, sat at linear 1.0,
 * over the 1.05 threshold once lit, and rendered as glowing squares (audit-7).
 */
export const DATA_WHITE = 0.93;
/** The darkest grey a luma of 0 is shown at, as an sRGB fraction, so it still reads as a pixel on the dark board. */
const GREY_FLOOR = 0.06;

/**
 * Data values are sRGB bytes, so they are decoded as sRGB. The grey and rgb paths
 * used to write them straight into the linear working space: the 60 grey subject
 * then displayed at about 148 and 133, above the threshold of 128 the next panel
 * teaches, so the panel showing 'dark' pixels showed mid-grey ones (audit-7). Now a
 * luma v displays as 0.06 + 0.87 v/255 of full scale: 60 shows as 68, 128 as 127.
 */
export function colourFor(kind, value) {
  switch (kind) {
    case 'grey': {
      const t = Math.max(0, Math.min(255, value)) / 255;
      return { hex: 0xffffff, intensity: srgbToLinear(GREY_FLOOR + t * (DATA_WHITE - GREY_FLOOR)) };
    }
    case 'binary':
      return value
        ? { hex: PALETTE.coolRamp[2], intensity: 1.5 }
        : { hex: PALETTE.darkTrim, intensity: 1.0 };
    case 'edge':
      return value
        ? { hex: PALETTE.coolRamp[1], intensity: 2.1 }
        : { hex: PALETTE.darkTrim, intensity: 1.0 };
    default:
      return { hex: 0xffffff, intensity: srgbToLinear(DATA_WHITE) };
  }
}

const CELL = 0.026;
/** The black-steel bezel round a station's pixels: its width, and its depth off the board. */
const BEZEL = { width: 0.016, depth: 0.012 };

/**
 * One station of the pipeline: a labelled pixel grid showing that stage's own
 * output. Four of these stand side by side so a visitor compares one
 * transformation against the next rather than taking the sequence on trust.
 *
 * One `InstancedMesh` per panel with per-instance colour; `update` writes only
 * the instances whose value changed.
 */
export class StagePanel {
  /** `materials` (optional) gives the station its black-steel bezel. */
  constructor({ label, size, kind, materials = null }) {
    this.kind = kind;
    this.size = size;
    this.group = new THREE.Group();
    this.group.name = `stagePanel:${label}`;

    // Chamfered slabs, stood up by each instance's matrix (CELL_UP).
    const geometry = cellGeometry(CELL * 0.88, 0.008, 0.0015);
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const count = size * size;
    const mesh = new THREE.InstancedMesh(geometry, material, count);

    const matrix = new THREE.Matrix4();
    for (let gy = 0; gy < size; gy += 1) {
      for (let gx = 0; gx < size; gx += 1) {
        matrix.copy(CELL_UP).setPosition(
          -((size * CELL) / 2) + CELL / 2 + gx * CELL,
          ((size * CELL) / 2) - CELL / 2 - gy * CELL,
          0,
        );
        mesh.setMatrixAt(gy * size + gx, matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;

    this._mesh = mesh;
    this._geometry = geometry;
    this._material = material;
    this._colour = new THREE.Color();
    this._last = new Int32Array(count).fill(-1);
    this.group.add(mesh);

    // A station is an instrument: its pixels sit inside a thin steel bezel.
    if (materials) {
      const outer = size * CELL + BEZEL.width * 2;
      this._bezel = new THREE.Mesh(frame(outer, outer, BEZEL.depth, BEZEL.width, 0.004), materials.get('blackSteel'));
      this._bezel.name = 'stageBezel';
      this._bezel.position.z = -0.004 + BEZEL.depth / 2 - 0.002;
      this._bezel.receiveShadow = true;
      this.group.add(this._bezel);
    }

    this._label = createText({
      font: FONT.mono,
      text: label,
      size: TYPE_SCALE.caption,
      color: PALETTE.aluminum,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._label.position.set(0, -(size * CELL) / 2 - 0.03, 0);
    this.group.add(this._label);

    this.clear();
  }

  get panelSize() { return this.size * CELL; }

  /** Dark, so an un-run stage reads as "not computed yet" rather than as data. */
  clear() {
    this._colour.setHex(PALETTE.darkTrim).multiplyScalar(0.35);
    for (let i = 0; i < this.size * this.size; i += 1) {
      this._last[i] = -1;
      this._mesh.setColorAt(i, this._colour);
    }
    if (this._mesh.instanceColor) this._mesh.instanceColor.needsUpdate = true;
  }

  /**
   * `values` is one entry per pixel for grey/binary/edge, or three per pixel
   * for the rgb input frame.
   */
  update(values) {
    if (!values) { this.clear(); return 0; }
    let changed = 0;
    for (let i = 0; i < this.size * this.size; i += 1) {
      let key;
      if (this.kind === 'rgb') {
        const r = values[i * 3];
        const g = values[i * 3 + 1];
        const b = values[i * 3 + 2];
        key = (r << 16) | (g << 8) | b;
        if (this._last[i] === key) continue;
        // sRGB bytes, scaled to DATA_WHITE (see colourFor).
        this._colour.setRGB(
          (DATA_WHITE * r) / 255, (DATA_WHITE * g) / 255, (DATA_WHITE * b) / 255, THREE.SRGBColorSpace,
        );
      } else {
        key = values[i];
        if (this._last[i] === key) continue;
        const { hex, intensity } = colourFor(this.kind, key);
        this._colour.setHex(hex).multiplyScalar(intensity);
      }
      this._last[i] = key;
      this._mesh.setColorAt(i, this._colour);
      changed += 1;
    }
    if (changed > 0 && this._mesh.instanceColor) this._mesh.instanceColor.needsUpdate = true;
    return changed;
  }

  dispose() {
    disposeText(this._label);
    releaseGeometry(this._geometry);
    if (this._bezel) disposePart(this._bezel);
    this._material.dispose();
    this._mesh.dispose();
  }
}
