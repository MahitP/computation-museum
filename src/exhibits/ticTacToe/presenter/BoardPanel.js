import * as THREE from 'three';
import {
  createText, disposeText, setTextColor, FONT, TYPE_SCALE,
} from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { X, O, EMPTY } from '../core/Board.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';

const CELL = 0.30;
const GAP = 0.024;
const FACE_Z = 0.032;

/**
 * The marks are light cyan, and a winning cell is lit in that same cyan, so the three
 * marks that decided the game used to vanish into their cells at exactly the moment
 * they mattered (1:1, audit-7). On a winning cell the mark is drawn in near-black
 * instead: 11.4:1 against coolRamp[2]. Through `setTextColor`, which keeps the
 * emissive multiplier and its bloom cap.
 */
const MARK_COLOR = PALETTE.coolRamp[2];
const WIN_MARK_COLOR = 0x14161a;

/**
 * The 3x3 board: nine cells as one `InstancedMesh`, and nine pooled marks.
 *
 * The marks are built once and their text set to 'X', 'O' or '' — never created
 * or destroyed as the game runs. Nine troika instances is cheap; nine
 * constructions and disposals per move is not, and troika's sync work happens off
 * the main thread only for layout, not for allocation.
 */
export class BoardPanel {
  constructor() {
    this.pitch = CELL + GAP;
    this.size = 3 * this.pitch - GAP;
    this.group = new THREE.Group();
    this.group.name = 'ticTacToeBoard';

    // Tiles with a 12 mm round, so each square reads as a piece of the board
    // that catches the light, not a flat swatch.
    this._geometry = roundedBox(CELL, CELL, 0.04, 0.012);
    this._material = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.15 });
    this.mesh = new THREE.InstancedMesh(this._geometry, this._material, 9);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(27), 3);

    const m = new THREE.Matrix4();
    for (let i = 0; i < 9; i += 1) {
      m.setPosition(this._x(i % 3), this._y(Math.floor(i / 3)), FACE_Z);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    // See FrameStrip.js: an explicit sphere, because instanced geometry is culled
    // against the geometry's bounding sphere rather than its instances'.
    this.mesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, 0, FACE_Z),
      this.size * 0.75,
    );
    this.group.add(this.mesh);

    this._marks = [];
    this._numbers = [];
    for (let i = 0; i < 9; i += 1) {
      const mark = createText({
        font: FONT.mono,
        text: '',
        size: TYPE_SCALE.heading,
        color: MARK_COLOR,
        emissive: true,
        emissiveIntensity: 1.3,
        anchorX: 'center',
        anchorY: 'middle',
      });
      mark.position.set(this._x(i % 3), this._y(Math.floor(i / 3)), FACE_Z + 0.03);
      this.group.add(mark);
      this._marks.push(mark);

      // The square's own number, so `[1]-[9]` in the legend needs no explaining.
      const number = createText({
        font: FONT.mono,
        text: `${i + 1}`,
        size: TYPE_SCALE.caption * 0.8,
        color: PALETTE.aluminum,
        anchorX: 'left',
        anchorY: 'bottom',
      });
      number.position.set(
        this._x(i % 3) - CELL / 2 + 0.022,
        this._y(Math.floor(i / 3)) - CELL / 2 + 0.02,
        FACE_Z + 0.03,
      );
      this.group.add(number);
      this._numbers.push(number);
    }

    this._last = new Array(9).fill(null);
    this._markWin = new Array(9).fill(false);
    this._colour = new THREE.Color();
  }

  _x(col) { return (col - 1) * this.pitch; }
  /** Row 0 on top, so square 1 is top-left exactly as its number suggests. */
  _y(row) { return (1 - row) * this.pitch; }

  /**
   * @param cells   the board's nine values
   * @param winning the winning line's indices, or null
   * @param thinking indices the machine is considering, highlighted in amber
   */
  update({ cells, winning = null, lastMove = null }) {
    let dirty = false;
    for (let i = 0; i < 9; i += 1) {
      const value = cells[i];
      const isWin = winning ? winning.includes(i) : false;
      const isLast = i === lastMove;
      // A small integer, not a template string: nine strings per update for a compare.
      const key = (value + 1) | (isWin ? 4 : 0) | (isLast ? 8 : 0);
      if (this._last[i] !== key) {
        this._last[i] = key;
        dirty = true;
        if (isWin) this._colour.setHex(PALETTE.coolRamp[2]);
        else if (value !== EMPTY) this._colour.setHex(isLast ? 0x3f4a54 : 0x2a3037);
        else this._colour.setHex(0x1b1f24);
        this.mesh.setColorAt(i, this._colour);
      }
      const glyph = value === X ? 'X' : value === O ? 'O' : '';
      if (this._markWin[i] !== isWin) {
        this._markWin[i] = isWin;
        setTextColor(this._marks[i], isWin ? WIN_MARK_COLOR : MARK_COLOR);
      }
      if (this._marks[i].text !== glyph) {
        this._marks[i].text = glyph;
        this._marks[i].sync();
      }
      // The square number is only useful while the square is free.
      const showNumber = value === EMPTY;
      if (this._numbers[i].visible !== showNumber) this._numbers[i].visible = showNumber;
    }
    if (dirty) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const t of this._marks) disposeText(t);
    for (const t of this._numbers) disposeText(t);
    this.mesh.dispose();
    releaseGeometry(this._geometry);
    this._material.dispose();
  }
}
