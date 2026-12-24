import * as THREE from 'three';
import { PALETTE } from '../../../world/build/Materials.js';
import { releaseGeometry } from '../../../world/build/Kit.js';
import { cellGeometry, CELL_UP } from './ConsoleCasework.js';

/**
 * Pure appearance mapping for a raster cell, in the same spirit as
 * MazeExplorer's TileStateMapper: "what colour is this value" has one right
 * answer independent of three.js, so it lives here and is unit-tested.
 *
 * Values come from Graphics2DLab's composited buffer: 0 blank, 1 the
 * reference-origin mark on the lower layer, 2 the primitive on the upper
 * layer. None of them is amber — a rasterized pixel is algorithm state, and
 * amber in this museum means "this responds to you".
 */
export const CELL_APPEARANCE = Object.freeze({
  0: { hex: PALETTE.darkTrim, intensity: 1.0 },
  1: { hex: PALETTE.coolRamp[0], intensity: 1.0 },
  // 1.5, not 1.9 (spec B4). coolRamp[2]'s linear luminance is 0.610, so 1.9 drove a
  // plotted pixel to 1.16, over the 1.05 bloom threshold, and its glow spread across
  // the 5 mm gaps between pixels in a grid built so a visitor can count them
  // (audit-7). At 1.5 a pixel reaches 0.915, under BLOOM_SAFE_LUMINANCE (0.95).
  2: { hex: PALETTE.coolRamp[2], intensity: 1.5 },
});

export function appearanceFor(value) {
  return CELL_APPEARANCE[value] ?? CELL_APPEARANCE[0];
}

/**
 * Pure layout: the world offset of cell (gx, gy) in a grid whose centre is the
 * origin. Extracted so the arithmetic is testable without a renderer.
 */
export function cellOffset({ gx, gy, width, height, cell }) {
  return {
    x: -((width * cell) / 2) + cell / 2 + gx * cell,
    y: ((height * cell) / 2) - cell / 2 - gy * cell,
  };
}

const CELL = 0.052;

/**
 * The coarse pixel grid the laboratory rasterizes into — deliberately coarse
 * enough that a visitor can count individual pixels, which is the whole point
 * of showing a from-scratch rasterizer at all.
 *
 * One `InstancedMesh` for the whole grid, with per-instance colour. `update`
 * writes only the instances whose value actually changed, so stepping a line
 * costs one colour write per frame rather than a full grid upload.
 */
export class RasterGrid {
  constructor({ width, height }) {
    this.width = width;
    this.height = height;
    this.group = new THREE.Group();
    this.group.name = 'rasterGrid';

    // Chamfered, not a bare box: the pixels stand 6 mm proud of the board's
    // graphite inset and their silhouettes are the first edges anyone sees.
    const geometry = cellGeometry(CELL * 0.9, 0.012, 0.003);
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const count = width * height;
    const mesh = new THREE.InstancedMesh(geometry, material, count);

    const matrix = new THREE.Matrix4();
    for (let gy = 0; gy < height; gy += 1) {
      for (let gx = 0; gx < width; gx += 1) {
        const { x, y } = cellOffset({ gx, gy, width, height, cell: CELL });
        matrix.copy(CELL_UP).setPosition(x, y, 0);
        mesh.setMatrixAt(gy * width + gx, matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;

    this._mesh = mesh;
    this._geometry = geometry;
    this._material = material;
    this._colour = new THREE.Color();
    // Last value written per instance, so `update` can skip unchanged cells
    // instead of re-uploading the whole grid every tick.
    this._last = new Int8Array(count).fill(-1);
    this.group.add(mesh);

    this.update(new Uint8Array(count));
  }

  get panelWidth() { return this.width * CELL; }

  get panelHeight() { return this.height * CELL; }

  /** Writes only changed cells. `buffer` is Graphics2DLab's composited output. */
  update(buffer) {
    let changed = 0;
    for (let i = 0; i < buffer.length; i += 1) {
      const v = buffer[i];
      if (this._last[i] === v) continue;
      this._last[i] = v;
      const { hex, intensity } = appearanceFor(v);
      this._colour.setHex(hex).multiplyScalar(intensity);
      this._mesh.setColorAt(i, this._colour);
      changed += 1;
    }
    if (changed > 0 && this._mesh.instanceColor) this._mesh.instanceColor.needsUpdate = true;
    return changed;
  }

  dispose() {
    releaseGeometry(this._geometry);
    this._material.dispose();
    this._mesh.dispose();
  }
}
