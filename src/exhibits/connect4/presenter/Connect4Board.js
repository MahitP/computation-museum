import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import { caseworkPlinth, resetLever, disposeCasework } from '../../helloWorld/presenter/casework.js';
import { framedPanel } from '../../graphics2d/presenter/ConsoleCasework.js';

const CELL = 0.15;
const HOLE_RADIUS = 0.066;

/**
 * Depths in front of the panel (its face is z 0). The rack is a real plate with 42
 * holes through it: a dark well shows behind an empty hole, a played disc stands in
 * it, and the scan ring lies on the rack's face, 2 mm proud.
 */
const HOLE_Z = 0.004;
const DISC_Z = 0.008;
const RACK = { back: 0.006, depth: 0.026, bevel: 0.002, margin: 0.03 };
const RING_Z = RACK.back + RACK.depth + 0.002;

export const PLINTH_HEIGHT = 0.35;
const PLINTH_DEPTH_BACK = 0.25;
export const PLINTH_FRONT_Z = 0.28; // the low control lip, nearest the visitor
const PANEL_THICKNESS = 0.06;

const TITLE_BAND = 0.16;
const COL_LABEL_BAND = 0.14;
const FOOTER_BAND = 0.24;
const BAND_GAP = 0.03;

/**
 * Player disc colours: game content, not algorithm state, so they sit off both the
 * amber affordance colour and the cool ramp reserved for the scan. Ivory against
 * terracotta differ in lightness as well as hue, for a visitor who cannot tell the hues.
 */
const DISC_HEX = { 1: 0xf0e4cc, 2: 0xb5482f };
/** The rack's lacquer: a deep petrol, dark enough that both discs stand out of it. */
const RACK_HEX = 0x27495a;

/**
 * The standing Connect4 board: 6x7 discs on a vertical panel, with a thin
 * ring overlay in front of every slot for the win-scan sweep. The sweep is
 * driven by a real, separately-stepped WinScan instance (see
 * Connect4Exhibit) — this class only owns rendering.
 *
 * Three draws for the 42 cells, not 84 (audit-6). Every socket, disc and ring
 * used to be its own mesh and material, and the 42 rings were transparent at
 * opacity 0, so the renderer sorted, blended and drew all of them every frame for
 * the ~1 s a scan lights four. Now: one InstancedMesh of 42 dark wells, one
 * of the discs (instanceColor per player, `count` = discs played) and one of the
 * lit rings (`count` = 0 at rest, at most 8). The latter two pack the cells they
 * draw into their first `count` instances, so the matrices change, and their
 * bounding spheres are computed once over the whole grid at build: three only
 * computes one when it is null, and one computed from an empty board would cull
 * every disc played afterwards.
 */
export const LEGEND_ENTRIES = [
  { keys: '[1-7]', label: 'DROP' },
  { keys: '[R]', label: 'RESET' },
];

/** 1.25 m: the plinth top measures 1.35 m. */
export const LEGEND_WIDTH = 1.25;
const LEVER_BASE_RADIUS = 0.035;

/**
 * Pure: where the control lip's two occupants stand, in the board's frame.
 * The class builds from this, and tests/presenters/Connect4Exhibit.test.js checks
 * the same numbers, so the check cannot drift from the build.
 *
 * The lever used to share the legend's row (z = front - 0.06) at x 0.475, where
 * its 0.035 m base covered the last 1.2 characters of '[R] RESET' (the text spans
 * x 0.18..0.48, audit-6). It stands 0.12 m further back now, at front - 0.18, on
 * the same 0.28 m lip: its base spans z 0.065..0.135, and the legend's caption
 * row 0.18..0.26, so 4.5 cm of bare lip separate them. Still in front of the
 * panel face (z 0) with its handle's 3 cm forward lean.
 */
export function lipLayout({ boardWidth, consoleFrontZ = PLINTH_FRONT_Z } = {}) {
  return {
    legend: { z: consoleFrontZ - 0.06, width: LEGEND_WIDTH, entries: LEGEND_ENTRIES },
    lever: { x: boardWidth / 2 - 0.05, z: consoleFrontZ - 0.18, radius: LEVER_BASE_RADIUS },
  };
}

/** A checker: a flat disc with an eased edge and a shallow recessed face, standing on z = 0. */
function discGeometry(radius) {
  const profile = [[0, 0.006], [radius * 0.7, 0.006], [radius * 0.74, 0.009], [radius * 0.94, 0.009], [radius, 0.006], [radius, 0]];
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 32).rotateX(Math.PI / 2);
}

export class Connect4Board {
  constructor({ rows, cols, materials }) {
    this.rows = rows;
    this.cols = cols;
    this._materials = materials;
    this.group = new THREE.Group();
    this.group.name = 'connect4Board';

    const boardWidth = cols * CELL;
    const boardHeight = rows * CELL;
    this.halfX = boardWidth / 2 + 0.15;

    const panelHeight = TITLE_BAND + BAND_GAP + COL_LABEL_BAND + BAND_GAP + boardHeight + BAND_GAP + FOOTER_BAND;
    const panelBottomY = PLINTH_HEIGHT;
    const panelTopY = panelBottomY + panelHeight;
    this.gridTopY = panelTopY - TITLE_BAND - BAND_GAP - COL_LABEL_BAND - BAND_GAP;
    this.gridBottomY = this.gridTopY - boardHeight;
    this.boardWidth = boardWidth;
    this.boardHeight = boardHeight;
    this.panelTopY = panelTopY;

    const panelWidth = boardWidth + 0.3;

    // The console casework, its deck running out to a low front lip (PLINTH_FRONT_Z)
    // that carries the legend and the reset lever.
    const plinth = caseworkPlinth(materials, {
      width: panelWidth, depth: PLINTH_DEPTH_BACK + PLINTH_FRONT_Z, height: PLINTH_HEIGHT, reveal: 0,
    });
    plinth.position.z = (PLINTH_FRONT_Z - PLINTH_DEPTH_BACK) / 2;
    // The apparatus's footprints (Exhibit.footprints): the plinth, 1.35 x 0.35 x
    // 0.53 m, is what the visitor walks into, and the standing panel above it
    // (1.88 m tall, 6 cm deep) is what a camera arm swinging across the alcove
    // would otherwise pass through. Both are world colliders; the operate point
    // (2.8 m out) and the dock (2.1 m) stay clear of them.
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

    this._buildHeader(panelTopY, panelWidth);
    this._buildColumnLabels();
    this._buildSlots();
    this._buildFooter();
    this._buildHint();
    this._buildResetLever();

    this._resetFlash = 0;
  }

  _colX(c) { return -this.boardWidth / 2 + CELL / 2 + c * CELL; }

  _rowY(r) { return this.gridTopY - CELL / 2 - r * CELL; }

  _buildHeader(panelTopY, panelWidth) {
    this._titleText = createText({
      text: 'Connect Four',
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

  _buildColumnLabels() {
    this._colLabels = [];
    const y = this.gridTopY + COL_LABEL_BAND / 2 + 0.01;
    for (let c = 0; c < this.cols; c += 1) {
      const label = createText({
        font: FONT.mono,
        text: String(c + 1),
        size: TYPE_SCALE.caption,
        color: PALETTE.aluminum,
        anchorX: 'center',
        anchorY: 'middle',
      });
      label.position.set(this._colX(c), y, this.faceZ + 0.006);
      this.group.add(label);
      this._colLabels.push(label);
    }
  }

  _buildSlots() {
    const count = this.rows * this.cols;
    const matrix = new THREE.Matrix4();
    const place = (mesh, z) => {
      for (let i = 0; i < count; i += 1) {
        matrix.makeTranslation(this._colX(i % this.cols), this._rowY(Math.floor(i / this.cols)), z);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere(); // over all 42, before `count` packs it (see the class comment)
    };

    this._rackMaterial = new THREE.MeshStandardMaterial({ color: RACK_HEX, roughness: 0.45, metalness: 0.1 });
    this._rack = new THREE.Mesh(this._rackGeometry(), this._rackMaterial);
    this._rack.name = 'connect4Rack';
    this._rack.position.z = this.faceZ + RACK.back;
    this._rack.castShadow = true;
    this._rack.receiveShadow = true;
    this.group.add(this._rack);

    // The well behind every hole; a disc stands in front of it once played.
    this._holeMaterial = new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.9 });
    this._holes = new THREE.InstancedMesh(new THREE.CircleGeometry(HOLE_RADIUS * 1.04, 32), this._holeMaterial, count);
    this._holes.name = 'connect4Sockets';
    place(this._holes, this.faceZ + HOLE_Z);
    this.group.add(this._holes);

    // White, so instanceColor is the player.
    this._discMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    this._discs = new THREE.InstancedMesh(discGeometry(HOLE_RADIUS * 1.03), this._discMaterial, count);
    this._discs.name = 'connect4Discs';
    this._discs.receiveShadow = true;
    place(this._discs, this.faceZ + DISC_Z);
    this._discs.setColorAt(0, new THREE.Color(DISC_HEX[1])); // allocates instanceColor
    this._discs.count = 0;
    this.group.add(this._discs);

    // Opaque, unlit. The active window used to be white at opacity 0.85 over the
    // panel; an opaque ring needs no sort and no blend, and draws nothing at all
    // while `count` is 0.
    this._ringMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this._rings = new THREE.InstancedMesh(
      new THREE.RingGeometry(HOLE_RADIUS * 1.05, HOLE_RADIUS * 1.32, 28), this._ringMaterial, count,
    );
    this._rings.name = 'connect4ScanRings';
    place(this._rings, this.faceZ + RING_Z);
    this._rings.setColorAt(0, new THREE.Color(PALETTE.coolRamp[1]));
    this._rings.count = 0;
    this.group.add(this._rings);

    // Tracks which cells are the sustained, locked win highlight — kept as
    // explicit state rather than inferred from a material's current colour,
    // since colour-managed round-trips through THREE.Color are not reliably
    // equality-comparable.
    this._lockedWin = new Set();
    this._activeWindow = [];
    this._shownGrid = null;
    this._color = new THREE.Color();
    this._matrix = matrix;
  }

  /** The rack: a bevelled plate over the grid with a hole through it at every cell. */
  _rackGeometry() {
    const w = this.boardWidth / 2 + RACK.margin;
    const top = this.gridTopY + RACK.margin;
    const bottom = this.gridBottomY - RACK.margin / 2;
    const shape = new THREE.Shape([
      new THREE.Vector2(-w, bottom), new THREE.Vector2(w, bottom), new THREE.Vector2(w, top), new THREE.Vector2(-w, top),
    ]);
    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        shape.holes.push(new THREE.Path().absarc(this._colX(c), this._rowY(r), HOLE_RADIUS, 0, Math.PI * 2, true));
      }
    }
    return new THREE.ExtrudeGeometry(shape, {
      depth: RACK.depth - RACK.bevel * 2, bevelThickness: RACK.bevel, bevelSize: RACK.bevel,
      bevelOffset: -RACK.bevel, bevelSegments: 2, curveSegments: 16,
    }).translate(0, 0, RACK.bevel);
  }

  _buildFooter() {
    this._statusText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.2,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: this.boardWidth + 0.2,
      textAlign: 'center',
    });
    this._statusText.position.set(0, this.gridBottomY - BAND_GAP, this.faceZ + 0.006);
    this.group.add(this._statusText);
  }

  _buildHint() {
    const { legend } = lipLayout({ boardWidth: this.boardWidth, consoleFrontZ: this.consoleFrontZ });
    this._legend = new ControlLegend({ entries: legend.entries, width: legend.width });
    this._legend.group.position.set(0, PLINTH_HEIGHT + 0.005, legend.z);
    this._legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this._legend.group);
  }

  /** The lone amber affordance on this apparatus, besides the engage plate. */
  _buildResetLever() {
    const { lever: { x, z, radius } } = lipLayout({ boardWidth: this.boardWidth, consoleFrontZ: this.consoleFrontZ });
    const { base, material } = resetLever(this._materials, radius);
    base.position.set(x, PLINTH_HEIGHT, z);
    this.group.add(base);
    this._parts.push(base);
    this._resetMaterial = material;
  }

  /** A brief amber flash on the reset lever's handle when it's pulled. */
  pulseReset() { this._resetFlash = 1; }

  tick(dt) {
    if (this._resetFlash > 0) {
      this._resetFlash = Math.max(0, this._resetFlash - dt * 2.6);
      this._resetMaterial.emissiveIntensity = 0.6 + this._resetFlash * 2.2;
    } else {
      this._resetMaterial.emissiveIntensity = 0.6;
    }
  }

  _idx(r, c) { return r * this.cols + c; }

  /**
   * `grid` is a Board `.state.grid`: 0 empty, 1/2 a player's disc. Packs the
   * played cells into the disc mesh's first `count` instances, in grid order;
   * an unchanged grid uploads nothing.
   */
  syncDiscs(grid) {
    if (this._shownGrid && grid.every((row, r) => row.every((v, c) => v === this._shownGrid[r][c]))) return;
    this._shownGrid = grid.map((row) => [...row]);

    let k = 0;
    for (let r = 0; r < this.rows; r += 1) {
      for (let c = 0; c < this.cols; c += 1) {
        const value = grid[r][c];
        if (value === 0) continue;
        this._matrix.makeTranslation(this._colX(c), this._rowY(r), this.faceZ + DISC_Z);
        this._discs.setMatrixAt(k, this._matrix);
        this._discs.setColorAt(k, this._color.setHex(DISC_HEX[value]));
        k += 1;
      }
    }
    this._discs.count = k;
    this._discs.instanceMatrix.needsUpdate = true;
    this._discs.instanceColor.needsUpdate = true;
  }

  /** The cells drawn as discs, `{ row, col, player }`, read back from the instances. */
  discCells() {
    const cells = [];
    for (let i = 0; i < this._discs.count; i += 1) cells.push(this._cellAt(this._discs, i));
    return cells;
  }

  /** The lit rings, `{ row, col, kind }` with kind 'scan' or 'win', read back from the instances. */
  litRings() {
    const rings = [];
    for (let i = 0; i < this._rings.count; i += 1) {
      const { row, col } = this._cellAt(this._rings, i);
      rings.push({ row, col, kind: this._lockedWin.has(this._idx(row, col)) ? 'win' : 'scan' });
    }
    return rings;
  }

  _cellAt(mesh, i) {
    mesh.getMatrixAt(i, this._matrix);
    const x = this._matrix.elements[12];
    const y = this._matrix.elements[13];
    const col = Math.round((x + this.boardWidth / 2 - CELL / 2) / CELL);
    const row = Math.round((this.gridTopY - CELL / 2 - y) / CELL);
    const cell = { row, col };
    if (mesh === this._discs) cell.player = this._shownGrid?.[row]?.[col] ?? null;
    return cell;
  }

  /**
   * Re-packs the ring mesh: the locked win first (coolRamp[2]), then the scan
   * window (coolRamp[1]) minus any cell the win already holds. At most 8.
   */
  _syncRings() {
    let k = 0;
    const put = (idx, hex) => {
      const r = Math.floor(idx / this.cols);
      const c = idx % this.cols;
      this._matrix.makeTranslation(this._colX(c), this._rowY(r), this.faceZ + RING_Z);
      this._rings.setMatrixAt(k, this._matrix);
      this._rings.setColorAt(k, this._color.setHex(hex));
      k += 1;
    };
    for (const idx of this._lockedWin) put(idx, PALETTE.coolRamp[2]);
    for (const idx of this._activeWindow) if (!this._lockedWin.has(idx)) put(idx, PALETTE.coolRamp[1]);
    this._rings.count = k;
    this._rings.instanceMatrix.needsUpdate = true;
    this._rings.instanceColor.needsUpdate = true;
  }

  /** Lights the four cells of the scan window currently being checked. */
  setActiveWindow(cells) {
    this._activeWindow = (cells ?? []).map(({ row, col }) => this._idx(row, col));
    this._syncRings();
  }

  /** Clears every non-locked ring — called between drops. */
  clearScan() {
    this._activeWindow = [];
    this._syncRings();
  }

  /** Locks the winning four cells bright, sustained until the next reset. */
  highlightWin(cells) {
    for (const { row, col } of cells ?? []) this._lockedWin.add(this._idx(row, col));
    this._syncRings();
  }

  clearWin() {
    this._lockedWin.clear();
    this._activeWindow = [];
    this._syncRings();
  }

  setStatus(text) {
    if (this._statusText.text === text) return;
    this._statusText.text = text;
    this._statusText.sync();
  }

  /** Everything this board made; the library's materials stay the library's. */
  dispose() {
    for (const mesh of [this._holes, this._discs, this._rings]) { mesh.geometry.dispose(); mesh.dispose(); }
    for (const m of [this._holeMaterial, this._discMaterial, this._ringMaterial, this._rackMaterial,
      this._resetMaterial]) m.dispose();
    this._rack.geometry.dispose();
    for (const part of this._parts) disposeCasework(part);
    this._legend.dispose();
    for (const text of [this._titleText, this._statusText, ...this._colLabels]) disposeText(text);
  }
}
