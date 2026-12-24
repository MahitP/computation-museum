import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { allPositions, positionOf, reachable } from '../../exhibits/ticTacToe/core/Positions.js';
import { Board, O } from '../../exhibits/ticTacToe/core/Board.js';
import { bestMove } from '../../exhibits/ticTacToe/core/Minimax.js';
import { PALETTE } from '../build/Materials.js';

const PITCH = 0.082;
const TILE = 0.066;
const HEIGHT = 3.1;
const MOVE_SECONDS = 1.9;
const HOLD_SECONDS = 4;
const TURN = 0.07; // radians a second

const DEAD = new THREE.Color(0x1a2a2f);
const COLOURS = {
  playing: new THREE.Color(PALETTE.porcelain),
  x: new THREE.Color(PALETTE.amber),
  o: new THREE.Color(0x4f9fbd),
  draw: new THREE.Color(0xffffff),
};

/** The drum's radius at `v`, 0 at the top to 1 at the bottom. */
const radiusAt = (v) => 0.75 + 1.65 * Math.sin(Math.PI * (0.12 + 0.76 * v)) ** 0.8;

/**
 * Where each tile hangs: moves played run down the drum, each move's positions in as
 * many rows as they need. Pure; `counts[n]` positions have n moves played.
 */
export function drumLayout(counts) {
  const rowsFor = counts.map((n, i) => Math.max(1, Math.ceil(n / ((2 * Math.PI * radiusAt(i / (counts.length - 1))) / PITCH))));
  const total = rowsFor.reduce((a, b) => a + b, 0) + counts.length - 1;
  const out = [];
  let row = 0;
  counts.forEach((count, i) => {
    for (let r = 0; r < rowsFor[i]; r += 1, row += 1) {
      const v = row / total;
      const n = Math.floor(((r + 1) * count) / rowsFor[i]) - Math.floor((r * count) / rowsFor[i]);
      for (let k = 0; k < n; k += 1) out.push({ angle: (k / n) * 2 * Math.PI + r * 0.5 * PITCH, radius: n === 1 ? 0 : radiusAt(v), y: -v });
    }
    row += 1;
  });
  return out;
}

/**
 * All 5,478 positions of tic-tac-toe, hung as one drum. A game plays, the real search
 * answering, and every position it rules out goes dark; the Tic-Tac-Toe exhibit's own
 * game takes over while a visitor is playing it.
 */
export class EveryGame {
  /** `exhibit` is the Tic-Tac-Toe exhibit, `ceiling` the height it hangs from. */
  constructor({ position, ceiling, exhibit, materials, motion }) {
    this.exhibit = exhibit;
    this.motion = motion;
    this.positions = allPositions();
    this._board = new Board();
    this._game = 0;
    this._timer = 0;
    this._shown = '';

    const counts = [];
    for (const p of this.positions) counts[p.played] = (counts[p.played] ?? 0) + 1;
    this.group = new THREE.Group();
    this.group.name = 'everyGame';
    this.group.position.set(position.x, position.y, position.z);

    this.material = new THREE.MeshStandardMaterial({ roughness: 0.55, side: THREE.DoubleSide, vertexColors: true });
    // One ordinary mesh coloured by its corners, not an InstancedMesh: those cast shadows
    // through a program of their own, which would first compile on the walk into this room.
    const m = new THREE.Object3D();
    const plane = new THREE.PlaneGeometry(TILE, TILE).deleteAttribute('uv');
    const geometry = mergeGeometries(drumLayout(counts).map(({ angle, radius, y }) => {
      m.position.set(Math.sin(angle) * radius, y * HEIGHT, Math.cos(angle) * radius);
      m.rotation.y = angle;
      m.updateMatrix();
      return plane.clone().applyMatrix4(m.matrix);
    }));
    this.colours = new THREE.BufferAttribute(new Float32Array(this.positions.length * 12), 3);
    geometry.setAttribute('color', this.colours);
    this.tiles = new THREE.Mesh(geometry, this.material);
    this.tiles.name = 'everyGameTiles';
    this.tiles.castShadow = true;
    this.group.add(this.tiles);

    // The hoop and rods it hangs from.
    const top = ceiling - position.y;
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(radiusAt(0), 0.012, 8, 64).rotateX(Math.PI / 2), materials.get('blackSteel'));
    hoop.position.y = 0.09;
    this.group.add(hoop);
    for (let i = 0; i < 3; i += 1) {
      const a = (i / 3) * Math.PI * 2;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, top - 0.09, 6), materials.get('blackSteel'));
      rod.position.set(Math.sin(a) * radiusAt(0), (top + 0.09) / 2, Math.cos(a) * radiusAt(0));
      this.group.add(rod);
    }

    this._now = new Float32Array(this.positions.length).fill(1);
    this._want = new Uint8Array(this.positions.length).fill(1);
    this._show(this._board.cells);
    this._now.set(this._want);
    this._paint();
  }

  tick(dt) {
    if (!this.motion?.reduced) this.group.rotation.y += TURN * dt;
    if (this.exhibit?.engaged) {
      this._show(this.exhibit.core.cells);
    } else {
      this._timer += dt;
      if (this._timer > (this._board.isOver() || this._board.legalMoves().length === 9 ? HOLD_SECONDS : MOVE_SECONDS)) {
        this._timer = 0;
        if (this._board.isOver()) { this._board.reset(); this._game += 1; } else this._move();
      }
      this._show(this._board.cells);
    }
    this._fade(dt);
  }

  /** X tries something different each game; O is the search, which does not lose. */
  _move() {
    const moves = this._board.legalMoves();
    this._board.play(this._board.turn === O ? bestMove(this._board) : moves[(this._game * 5 + moves.length * 3) % moves.length]);
  }

  _show(cells) {
    const key = cells.join();
    if (key === this._shown) return;
    this._shown = key;
    const at = positionOf(this.positions, cells);
    if (at >= 0) { this._want = reachable(this.positions, at); this._settled = false; }
  }

  _fade(dt) {
    if (this._settled) return;
    const step = 1 - Math.exp(-dt * 5);
    this._settled = true;
    for (let i = 0; i < this._now.length; i += 1) {
      const gap = this._want[i] - this._now[i];
      if (Math.abs(gap) < 0.01) { this._now[i] = this._want[i]; continue; }
      this._now[i] += gap * step;
      this._settled = false;
    }
    this._paint();
  }

  _paint() {
    const c = new THREE.Color();
    this.positions.forEach((p, i) => {
      c.lerpColors(DEAD, COLOURS[p.outcome ?? 'playing'], this._now[i]);
      for (let corner = 0; corner < 4; corner += 1) this.colours.setXYZ(i * 4 + corner, c.r, c.g, c.b);
    });
    this.colours.needsUpdate = true;
  }

  dispose() {
    this.tiles.geometry.dispose();
    this.material.dispose();
  }
}
