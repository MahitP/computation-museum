import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { tileSrgb, textColorForValue, numeralSizeFor } from './TileAppearance.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { ControlLegend } from '../../../ui3d/ControlLegend.js';
import {
  roundedBox, lever, discPlate, screen as kitScreen,
} from '../../../world/build/Kit.js';
import { caseworkPlinth, shadedTile, disposeCasework } from '../../helloWorld/presenter/casework.js';

// --- Grid-to-world layout --------------------------------------------------
// +z is "toward the visitor", the same convention MazeBoard uses. Row 0 sits
// at the far side of the table (-z), column 0 on the left (-x).
export const CELL = 0.17;
const TILE_SIZE = 0.15;
const TILE_HEIGHT = 0.02;

export const TABLE_TOP_Y = 0.86;
const TABLE_TOP_THICKNESS = 0.05;
const GRID_MARGIN = 0.05;
export const CONSOLE_DEPTH = 0.32;
const BACKBOARD_STANDOFF = 0.05;
const BACKBOARD_THICKNESS = 0.05;
// 0.62 (this file's original value) packed title/subtitle/counters/status
// into so little vertical room that "2048" and "LOCK MATRIX" measurably
// overlapped — confirmed live, not assumed. 0.82 gives each of the four
// text blocks its own clear band.
const BACKBOARD_HEIGHT = 0.82;
const TABLE_X_MARGIN = 0.12;

/**
 * The counters: two rows, each `SCORE ` or `MOVES ` and a value padded to
 * COUNTER_DIGITS, so the digits line up in one mono column.
 *
 * They were one line, 'SCORE n   MOVES n', which the comment said freed a row.
 * It never fitted: the text width is halfX * 2 - 0.06 = 0.62 m and even
 * 'SCORE 0   MOVES 0' is 17 x 0.045 = 0.765 m at body size, so troika always
 * wrapped it, and the wrapped row sat 1.8 cm over the status line (audit-6).
 * Two rows on purpose: 'SCORE 20480' is 11 characters, 0.495 m, and every
 * position below is solved from troika's row height (lineHeight 1.45 x size):
 *
 *   subtitle (caption) top 1.41, bottom 1.330
 *   SCORE row          top 1.30, bottom 1.191
 *   MOVES row          top 1.191, bottom 1.083
 *   status (body)      top 1.049, bottom 0.94
 */
export const COUNTER_DIGITS = 5;
export const COUNTERS_TOP_BELOW_BACKBOARD = 0.38;
export const counterLines = ({ score, moves }) => [
  `SCORE ${String(score).padStart(COUNTER_DIGITS)}`,
  `MOVES ${String(moves).padStart(COUNTER_DIGITS)}`,
];

// The lock matrix: one pin standing on each of the 16 cells, retracted to a
// low nub when idle and popping up tall and lit when that cell's LockMatrix
// entry is true for the move just played — the secondary grid made
// physical, per the presenter report.
//
// An earlier draft hung these pins from a solid rail suspended above the
// board instead. Measured live against the docked camera (which looks down
// at the table from above): a ray traced from the camera to an idle pin
// passed through the rail's own bounding box at t=0.94 of the way there —
// the rail, sitting almost flush against the barely-dropped idle pins,
// occluded all sixteen of them from this apparatus's own viewing angle.
// Standing pins with nothing overhead have no such occluder.
const PIN_IDLE_HEIGHT = 0.012; // a low, barely-there nub when unlocked
const PIN_ENGAGED_HEIGHT = 0.11; // a tall, lit peg when locked this move
const PIN_RADIUS = 0.02;
const FLASH_DECAY = 2.6; // per second, the brief extra pop on a fresh engage

/**
 * The 4x4 board: tile faces coloured/labelled by value, 16 physical lock
 * pins standing on the tiles themselves, and a small backboard carrying
 * score/status. Sixteen cells is a small enough count that every tile and
 * every pin is its own Mesh — no instancing needed, unlike the maze's
 * 441-tile floor.
 */
const LEGEND_ENTRIES = [{ keys: '[WASD]', label: 'MOVE' }, { keys: '[R]', label: 'RESET' }];

export class GameBoard {
  constructor({ size, materials }) {
    this.size = size;
    this._materials = materials;
    this.group = new THREE.Group();
    this.group.name = 'game2048Board';

    const halfX = (size * CELL) / 2;
    const halfZ = (size * CELL) / 2;
    this.halfX = halfX;
    this.halfZ = halfZ;

    const gridZMin = -halfZ - GRID_MARGIN;
    const gridZMax = halfZ + GRID_MARGIN;
    const consoleZMax = gridZMax + CONSOLE_DEPTH;
    const backboardZ = gridZMin - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS / 2;
    const tableZMin = gridZMin - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS;
    const tableXMin = -halfX - TABLE_X_MARGIN;
    const tableXMax = halfX + TABLE_X_MARGIN;

    this.consoleFrontZ = consoleZMax;
    this.backboardZ = backboardZ;

    // The pedestal: the casework family's walnut carcass on its toe-kick
    // (casework.js), with no deck of its own: the bed and the control strip
    // below are its top.
    const pedestalHeight = TABLE_TOP_Y - TABLE_TOP_THICKNESS;
    const tableWidth = tableXMax - tableXMin;
    const pedestal = caseworkPlinth(materials, {
      width: tableWidth, depth: consoleZMax - tableZMin, height: pedestalHeight, deck: null, overhang: 0,
    });
    pedestal.position.set(0, 0, (tableZMin + consoleZMax) / 2);
    // The apparatus's footprints (Exhibit.footprints): the pedestal spans the
    // table's whole plan, 0.92 x 0.81 x 1.20 m, floor to the slab's underside,
    // and is what the body walks into; the backboard (below) is the other one.
    pedestal.name = 'pedestal';
    pedestal.userData.footprint = true;
    this.group.add(pedestal);
    this.pedestalHeight = pedestalHeight;

    // The tabletop stands on a 4 mm shadow gap: a brushed-steel bed under the
    // tiles and the dark control strip in front, both 6 mm radiused.
    const gap = 0.004;
    const slabThickness = TABLE_TOP_THICKNESS - gap;
    const slabY = TABLE_TOP_Y - slabThickness / 2;
    const slab = new THREE.Mesh(roundedBox(tableWidth, slabThickness, gridZMax - tableZMin, 0.006), materials.get('brushedSteel'));
    slab.name = 'bed';
    slab.position.set(0, slabY, (tableZMin + gridZMax) / 2);
    slab.castShadow = true;
    slab.receiveShadow = true;
    const spacer = new THREE.Mesh(
      roundedBox(tableWidth - 0.03, gap + 0.002, consoleZMax - tableZMin - 0.03, 0.0005), materials.get('shadowGap'),
    );
    spacer.position.set(0, pedestalHeight + gap / 2, (tableZMin + consoleZMax) / 2);
    this.group.add(slab, spacer);

    // The console strip in front of the grid, in dark trim: the reset lever,
    // and the legend that names it stand here. On the
    // aluminium top the legend's 0xc4c8cc all but
    // vanished from the dock (seen at 1440x900); ControlLegend's colour is
    // 7.78:1 against dark trim, the ground every other legend is read on.
    const lip = new THREE.Mesh(
      roundedBox(tableWidth, slabThickness, consoleZMax - gridZMax - 0.004, 0.006), materials.get('darkTrim'),
    );
    lip.name = 'controlLip';
    lip.position.set(0, slabY, (gridZMax + 0.004 + consoleZMax) / 2);
    lip.castShadow = true;
    lip.receiveShadow = true;
    this.group.add(lip);

    // A kit screen: black-steel body and bezel round the inset glass the
    // readouts sit on.
    const backboard = kitScreen(materials, {
      width: tableWidth - 0.06, height: BACKBOARD_HEIGHT, depth: BACKBOARD_THICKNESS, bezel: 0.025,
    });
    backboard.position.set(0, TABLE_TOP_Y + BACKBOARD_HEIGHT / 2, backboardZ);
    // Standing 0.82 m above the table, which the pedestal's footprint stops
    // short of, so a camera arm crossing the alcove meets it rather than passing
    // through. The operate point (2.5 m out) and the dock (1.8 m) stay clear.
    backboard.name = 'backboard';
    backboard.userData.footprint = true;
    this.group.add(backboard);
    this.backboardTopY = TABLE_TOP_Y + BACKBOARD_HEIGHT;
    this.backboardFaceZ = backboardZ + BACKBOARD_THICKNESS / 2;
    this._parts = [pedestal, slab, spacer, lip, backboard];

    this._buildTiles(size);
    this._buildLatches(size);
    this._buildReadouts();
    this._buildHint();
    this._buildResetLever();

    this._prevLocked = null;
    // The value each numeral was last typeset for. troika re-typesets on every
    // `sync()`, a worker round-trip each, and a move changes a handful of the
    // sixteen cells; the other ten-odd used to be re-sent every keypress.
    this._shownValues = new Array(size * size).fill(null);
    this._flash = new Array(size * size).fill(0);
    this._resetFlash = 0;
  }

  _cellWorld(row, col) {
    const wx = -this.halfX + CELL / 2 + col * CELL;
    const wz = -this.halfZ + CELL / 2 + row * CELL;
    return { x: wx, z: wz };
  }

  _buildTiles(size) {
    this._tiles = [];
    this._tileTexts = [];
    // One rounded tile shared by all sixteen, its bevel baked in as vertex
    // shade (casework.shadedTile): the top is the value's colour exactly.
    this._tileGeometry = shadedTile(TILE_SIZE, TILE_HEIGHT, TILE_SIZE, 0.006);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const { x, z } = this._cellWorld(r, c);
        const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, vertexColors: true });
        const mesh = new THREE.Mesh(this._tileGeometry, material);
        mesh.position.set(x, TABLE_TOP_Y + TILE_HEIGHT / 2, z);
        this.group.add(mesh);
        this._tiles.push(mesh);

        // Anchored toward the tile's near edge, not its centre — the lock
        // pin below stands at the tile's centre, and the two would
        // otherwise overlap.
        const text = createText({
          font: FONT.mono,
          text: '',
          size: TYPE_SCALE.body,
          color: 0x14161a,
          anchorX: 'center',
          anchorY: 'middle',
        });
        text.position.set(x, TABLE_TOP_Y + TILE_HEIGHT + 0.001, z + TILE_SIZE * 0.28);
        text.rotation.x = -Math.PI / 2;
        this.group.add(text);
        this._tileTexts.push(text);
      }
    }
  }

  _buildLatches(size) {
    this._pins = [];
    // A full-length tapered pin with a chamfered head, base at y 0, that
    // rises out of its tile rather than stretching: idle, all but its head is
    // sunk through the tile into the table (both opaque); locked, it stands
    // PIN_ENGAGED_HEIGHT proud. (It used to scale a unit cylinder, which
    // would squash any bevel the head had.)
    const h = PIN_ENGAGED_HEIGHT;
    const pinGeometry = new THREE.LatheGeometry([
      [0, 0], [PIN_RADIUS * 1.3, 0], [PIN_RADIUS, h - 0.004], [PIN_RADIUS - 0.004, h], [0, h],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 20);
    pinGeometry.computeVertexNormals();
    const tileTopY = TABLE_TOP_Y + TILE_HEIGHT;
    this._pinTopY = tileTopY;

    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const { x, z } = this._cellWorld(r, c);
        const material = new THREE.MeshStandardMaterial({
          color: PALETTE.darkTrim, emissive: PALETTE.coolRamp[2], emissiveIntensity: 0, roughness: 0.4, metalness: 0.3,
        });
        const pin = new THREE.Mesh(pinGeometry, material);
        // Offset toward the tile's far edge, opposite the value label.
        pin.position.set(x, tileTopY - h + PIN_IDLE_HEIGHT, z - TILE_SIZE * 0.22);
        this.group.add(pin);
        this._pins.push({ mesh: pin, material });
      }
    }
  }

  _buildReadouts() {
    const faceZ = this.backboardFaceZ + 0.006;
    const width = this.halfX * 2 - 0.06;

    this._titleText = createText({
      text: '2048',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: width,
      textAlign: 'center',
    });
    this._titleText.position.set(0, this.backboardTopY - 0.08, faceZ);
    this.group.add(this._titleText);

    this._subtitleText = createText({
      font: FONT.mono,
      text: 'LOCK MATRIX',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[0],
      emissive: true,
      emissiveIntensity: 1.0,
      letterSpacing: 0.04,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: width,
      textAlign: 'center',
    });
    this._subtitleText.position.set(0, this.backboardTopY - 0.27, faceZ);
    this.group.add(this._subtitleText);

    // Two deliberate rows; see COUNTER_DIGITS for why one never fitted.
    this._countersText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.1,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: width,
      textAlign: 'center',
    });
    this._countersText.position.set(0, this.backboardTopY - COUNTERS_TOP_BELOW_BACKBOARD, faceZ);
    this.group.add(this._countersText);

    this._statusText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.4,
      anchorX: 'center',
      anchorY: 'bottom',
      maxWidth: width,
      textAlign: 'center',
    });
    this._statusText.position.set(0, TABLE_TOP_Y + 0.08, faceZ);
    this.group.add(this._statusText);
  }

  _buildHint() {
    this._legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: 0.66 });
    this._legend.group.position.set(0, TABLE_TOP_Y + 0.005, this.consoleFrontZ - 0.05);
    this._legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this._legend.group);
  }

  /** The lone amber affordance on this apparatus, besides the engage plate. */
  _buildResetLever() {
    const x = 0;
    const z = this.consoleFrontZ - 0.24;
    // A ball-grip lever (kit) out of a black-steel boss.
    const base = new THREE.Mesh(discPlate(0.035, 0.02), this._materials.get('blackSteel'));
    base.position.set(x, TABLE_TOP_Y, z);
    this.group.add(base);
    this._parts.push(base);

    const material = new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.3,
    });
    const handle = new THREE.Mesh(lever(0.09, { radius: 0.006, ball: 0.015 }), material);
    handle.position.set(0, 0.018, 0);
    handle.rotation.x = 0.35;
    base.add(handle);
    this._resetMaterial = material;

  }

  /** A brief amber flash on the reset lever's handle when it's pulled. */
  pulseReset() {
    this._resetFlash = 1;
  }

  /** `state` is a Board `.state` getter output: { grid, lock }. */
  sync(state) {
    const { grid, lock } = state;

    for (let r = 0; r < this.size; r += 1) {
      for (let c = 0; c < this.size; c += 1) {
        const idx = r * this.size + c;
        const value = grid[r][c];
        if (this._shownValues[idx] === value) continue;
        this._shownValues[idx] = value;

        // Brightness scales the sRGB bytes (`tileSrgb`), the same colour the
        // numeral is chosen against. `setHex(...).multiplyScalar(b)` scaled the
        // *linear* value instead, so a tile at brightness 0.51 drew at about
        // twice the luminance textColorForValue assumed (audit-6, spec B4).
        const [cr, cg, cb] = tileSrgb(value);
        this._tiles[idx].material.color.setRGB(cr, cg, cb, THREE.SRGBColorSpace);

        const text = this._tileTexts[idx];
        text.text = value === 0 ? '' : String(value);
        text.color = textColorForValue(value);
        // Shrunk only when it has to be, so 2 and 4 stay full size.
        text.fontSize = numeralSizeFor(value, TILE_SIZE, TYPE_SCALE.body);
        text.sync();
      }
    }

    this._syncLatches(lock);
  }

  _syncLatches(lock) {
    for (let r = 0; r < this.size; r += 1) {
      for (let c = 0; c < this.size; c += 1) {
        const idx = r * this.size + c;
        const locked = lock[r][c];
        const wasLocked = this._prevLocked ? this._prevLocked[r][c] : false;
        if (locked && !wasLocked) this._flash[idx] = 1;

        const { mesh, material } = this._pins[idx];
        mesh.position.y = this._pinTopY - PIN_ENGAGED_HEIGHT + (locked ? PIN_ENGAGED_HEIGHT : PIN_IDLE_HEIGHT);
        material.emissiveIntensity = locked ? 1.1 + this._flash[idx] * 1.6 : 0.05;
      }
    }
    this._prevLocked = lock.map((row) => [...row]);
  }

  /** Decays the brief extra pop a latch gets the instant it engages. */
  tick(dt) {
    let dirty = false;
    for (let i = 0; i < this._flash.length; i += 1) {
      if (this._flash[i] <= 0) continue;
      this._flash[i] = Math.max(0, this._flash[i] - dt * FLASH_DECAY);
      dirty = true;
    }
    if (dirty && this._prevLocked) {
      for (let r = 0; r < this.size; r += 1) {
        for (let c = 0; c < this.size; c += 1) {
          const idx = r * this.size + c;
          if (!this._prevLocked[r][c]) continue;
          this._pins[idx].material.emissiveIntensity = 1.1 + this._flash[idx] * 1.6;
        }
      }
    }

    if (this._resetFlash > 0) {
      this._resetFlash = Math.max(0, this._resetFlash - dt * FLASH_DECAY);
      this._resetMaterial.emissiveIntensity = 0.6 + this._resetFlash * 2.2;
    } else {
      this._resetMaterial.emissiveIntensity = 0.6;
    }
  }

  setReadout({ score, moves, status }) {
    const counters = counterLines({ score, moves }).join('\n');
    if (this._countersText.text !== counters) {
      this._countersText.text = counters;
      this._countersText.sync();
    }
    if (this._statusText.text !== status) {
      this._statusText.text = status;
      this._statusText.sync();
    }
  }

  dispose() {
    this._pins[0]?.mesh.geometry.dispose();
    for (const { material } of this._pins) material.dispose();
    for (const mesh of this._tiles) mesh.material.dispose();
    this._tileGeometry.dispose();
    for (const part of this._parts) disposeCasework(part);
    this._legend.dispose();
    for (const text of [...this._tileTexts, this._titleText, this._subtitleText, this._countersText, this._statusText]) {
      disposeText(text);
    }
    this._resetMaterial.dispose();
  }
}
