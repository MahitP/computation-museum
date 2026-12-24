import * as THREE from 'three';
import { PALETTE } from '../../../world/build/Materials.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';

const CELL = 0.135;
const GAP = 0.012;
/** How far the cursor cell stands out of the grid, in metres. */
export const CURSOR_RELIEF = 0.028;

/**
 * The beat grid: one `InstancedMesh` for every cell, with per-instance colour.
 *
 * Only cells whose colour actually changed are rewritten, and the colour
 * attribute is flagged for upload at most once per update. A 16x4 grid is small
 * enough that rewriting all 64 every frame would not be visible in a profile —
 * but the museum's standing rule is no unnecessary per-frame work, and the rule
 * is worth keeping where it is cheap to keep.
 */
export class StepGrid {
  constructor({ steps = 16, tracks = 4 } = {}) {
    this.steps = steps;
    this.tracks = tracks;
    this.width = steps * (CELL + GAP) - GAP;
    this.height = tracks * (CELL + GAP) - GAP;

    this.group = new THREE.Group();
    this.group.name = 'stepGrid';

    const count = steps * tracks;
    // Pads with an 8 mm round, the way a sequencer's keys are moulded; lit, so
    // their edges catch the spot.
    this._geometry = roundedBox(CELL, CELL, 0.03, 0.008, 2);
    this._material = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.2 });
    this.mesh = new THREE.InstancedMesh(this._geometry, this._material, count);
    // Not StaticDrawUsage: the cursor cell's matrix moves as the cursor does.
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);

    const m = new THREE.Matrix4();
    for (let track = 0; track < tracks; track += 1) {
      for (let step = 0; step < steps; step += 1) {
        m.setPosition(this._x(step), this._y(track), 0);
        this.mesh.setMatrixAt(this._index(step, track), m);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    // See FrameStrip.js: instanced geometry is culled against the geometry's own
    // bounding sphere, not its instances'. These cells span the whole grid while
    // that sphere is one cell wide at the origin, so the grid could be culled while
    // on screen. Setting an explicit sphere costs nothing and removes the hazard.
    this.mesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, 0, 0),
      Math.hypot(this.width, this.height) / 2 + CELL,
    );
    this.group.add(this.mesh);

    // Beat markers: every fourth step gets a tick below the grid, so a visitor
    // can count 1-2-3-4 without labelling all sixteen.
    const tickGeo = roundedBox(0.012, 0.03, 0.012, 0.003, 2);
    const tickMat = new THREE.MeshStandardMaterial({ color: PALETTE.aluminum, roughness: 0.6 });
    this._tickGeo = tickGeo;
    this._tickMat = tickMat;
    for (let step = 0; step < steps; step += 4) {
      const tick = new THREE.Mesh(tickGeo, tickMat);
      tick.position.set(this._x(step), -this.height / 2 - 0.035, 0);
      this.group.add(tick);
    }

    this._last = new Array(count).fill(-1);
    this._colour = new THREE.Color();
    // Cursor relief. Amber's luminance (0.483) sits between coolRamp[1] (0.409)
    // and coolRamp[2] (0.610), so an amber cursor differs from an active cool cell
    // by hue and essentially not at all by brightness — which is exactly the
    // distinction a red-green colour-blind visitor cannot make. Pushing the cursor
    // cell forward gives it a second, non-colour cue.
    this._cursorIndex = -1;
    this._matrix = new THREE.Matrix4();
  }

  _index(step, track) { return track * this.steps + step; }

  /** Moves the relief to a new cell, writing only the two instances that changed. */
  _setCursorRelief(index) {
    if (index === this._cursorIndex) return;
    for (const [i, z] of [[this._cursorIndex, 0], [index, CURSOR_RELIEF]]) {
      if (i < 0) continue;
      const step = i % this.steps;
      const track = Math.floor(i / this.steps);
      this._matrix.makeTranslation(this._x(step), this._y(track), z);
      this.mesh.setMatrixAt(i, this._matrix);
    }
    this._cursorIndex = index;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  _x(step) { return (step - (this.steps - 1) / 2) * (CELL + GAP); }
  // Track 0 on top, so the grid reads downward like a score rather than upward.
  _y(track) { return ((this.tracks - 1) / 2 - track) * (CELL + GAP); }

  /**
   * @param cells      grid rows from the core, `cells[track][step]`
   * @param playStep   the step the drum is currently at, highlighted as a column
   * @param cursor     `{ step, track }` — where the visitor's input will land
   */
  update({ cells, playStep, cursor }) {
    this._setCursorRelief(cursor ? this._index(cursor.step, cursor.track) : -1);
    let dirty = false;
    for (let track = 0; track < this.tracks; track += 1) {
      for (let step = 0; step < this.steps; step += 1) {
        const i = this._index(step, track);
        const on = cells[track] ? cells[track][step] === 1 : false;
        const isCursor = cursor && cursor.step === step && cursor.track === track;
        const isPlay = step === playStep;

        // Encoded as a small integer so the comparison that skips unchanged
        // cells is exact rather than a float colour compare.
        const key = (on ? 1 : 0) | (isCursor ? 2 : 0) | (isPlay ? 4 : 0);
        if (this._last[i] === key) continue;
        this._last[i] = key;
        dirty = true;

        // Amber marks where input will land, but at two levels, so the cursor
        // never hides the state of the cell it is sitting on — a visitor pressing
        // [ENTER] needs to know what they are about to turn off.
        if (isCursor) this._colour.setHex(on ? PALETTE.amber : 0x6b4410);
        else if (on) this._colour.setHex(isPlay ? PALETTE.coolRamp[2] : PALETTE.coolRamp[1]);
        else this._colour.setHex(isPlay ? 0x3d444d : 0x23272d);
        this.mesh.setColorAt(i, this._colour);
      }
    }
    if (dirty) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.mesh.dispose();
    releaseGeometry(this._geometry);
    this._material.dispose();
    releaseGeometry(this._tickGeo);
    this._tickMat.dispose();
  }
}
