import * as THREE from 'three';
import { appearanceForBucket } from './BucketAppearance.js';

// 0.1/8 (this file's original CELL/GRID_COLS) laid 157 buckets out 20 rows
// tall — a 2.0m column consuming nearly the whole backboard, leaving no
// clear region below it for the wheel's own readout, the load-factor gauge,
// or the probe counters (see SpellCheckerExhibit.build() and HashBoard.js).
// Shrunk so the same 157 cells lay out 10 rows tall (0.6m) and 16 wide
// (0.96m) instead — comfortably inside the backboard's own 1.46m width, and
// short enough to leave real room below it for the three readouts that used
// to be pinned to its bottom edge regardless of what fit there. SLOT_SIZE
// keeps the same ~0.88 fraction of CELL it always has, so the grout line
// between cells scales with them.
const CELL = 0.06;
const SLOT_SIZE = 0.0528;
const SLOT_HEIGHT = 0.02;
export const GRID_COLS = 16;

/**
 * The whole table's bucket overview: one InstancedMesh cell per bucket,
 * coloured by how deep its chain has grown — the load-factor story at a
 * glance, before a visitor reads a single number. Only the bucket the
 * current run just hashed to is called out as "focused"; every other cell
 * just reports its own chain length. Mirrors MazeBoard's tile instancing:
 * dirty-checked per-instance colour updates, no per-frame full rebuild.
 */
export class BucketGrid {
  constructor({ buckets }) {
    this.buckets = buckets;
    this.group = new THREE.Group();
    this.group.name = 'bucketGrid';

    const rows = Math.ceil(buckets / GRID_COLS);
    this.width = GRID_COLS * CELL;
    this.height = rows * CELL;

    const geometry = new THREE.BoxGeometry(SLOT_SIZE, SLOT_SIZE, SLOT_HEIGHT);
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const mesh = new THREE.InstancedMesh(geometry, material, buckets);

    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    for (let i = 0; i < buckets; i += 1) {
      const row = Math.floor(i / GRID_COLS);
      const col = i % GRID_COLS;
      const x = -this.width / 2 + CELL / 2 + col * CELL;
      const y = this.height / 2 - CELL / 2 - row * CELL;
      matrix.makeTranslation(x, y, 0);
      mesh.setMatrixAt(i, matrix);

      const appearance = appearanceForBucket(0);
      color.setHex(appearance.hex).multiplyScalar(appearance.intensity);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;

    this._mesh = mesh;
    this.group.add(mesh);
    this._previous = null;
    this._previousFocused = null;
  }

  /** `bucketSizes[i]` is bucket i's current chain length; `focused` is the active bucket, if any. */
  sync(bucketSizes, focused = null) {
    const color = new THREE.Color();
    let dirty = false;

    for (let i = 0; i < this.buckets; i += 1) {
      const isFocused = i === focused;
      const wasFocused = i === this._previousFocused;
      const sizeChanged = !this._previous || this._previous[i] !== bucketSizes[i];
      if (!sizeChanged && isFocused === wasFocused) continue;
      const appearance = appearanceForBucket(bucketSizes[i], { focused: isFocused });
      color.setHex(appearance.hex).multiplyScalar(appearance.intensity);
      this._mesh.setColorAt(i, color);
      dirty = true;
    }

    if (dirty) this._mesh.instanceColor.needsUpdate = true;
    this._previous = [...bucketSizes];
    this._previousFocused = focused;
  }

  dispose() {
    this._mesh.geometry.dispose();
    this._mesh.material.dispose();
  }
}
