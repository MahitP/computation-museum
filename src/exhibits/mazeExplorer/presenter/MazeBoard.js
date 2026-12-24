import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { computeTileStates, appearanceFor } from './TileStateMapper.js';
import { roundedBox, lever, screen as kitScreen } from '../../../world/build/Kit.js';
import { caseworkPlinth, shadedTile, disposeCasework } from '../../helloWorld/presenter/casework.js';

// --- Grid-to-world layout -------------------------------------------------
//
// +z is "toward the visitor" throughout this exhibit (matching every other
// presenter's DOCK_DISTANCE convention: the camera sits further along +z
// than the exhibit's own origin). The maze's start cell (0,0) lands near
// +z/-x — close to the visitor, on the left — and the goal (width-1,
// height-1) lands near -z/+x — far away, near the backboard. A visitor
// watching a run therefore sees the frontier grow away from them, toward
// the goal, rather than sideways or toward the camera.
export const CELL = 0.1;
const TILE_SIZE = 0.088; // leaves a visible grout line between tiles
const TILE_HEIGHT = 0.018;

export const TABLE_TOP_Y = 0.86;
const TABLE_TOP_THICKNESS = 0.05;
const GRID_MARGIN = 0.06;
export const CONSOLE_DEPTH = 0.55;
const BACKBOARD_STANDOFF = 0.05;
const BACKBOARD_THICKNESS = 0.05;
export const BACKBOARD_HEIGHT = 1.05;
const TABLE_X_MARGIN = 0.12;

const READOUT_LINE_HEIGHT = 1.35;

/**
 * The console's front edge, local z, for a grid `gridHeight` cells deep:
 * half the grid, its margin, then the console strip. Pure, so the exhibit can
 * author its dock framing in its constructor, before super.build() sites the
 * briefing lectern from it, rather than correcting it after (see
 * MazeExplorerExhibit's constructor). The board uses the same function, so
 * the two cannot disagree. 1.66 m for the 21-cell maze.
 */
export function consoleFrontZFor(gridHeight) {
  return (gridHeight * CELL) / 2 + GRID_MARGIN + CONSOLE_DEPTH;
}

/**
 * The maze table: an InstancedMesh floor of up to 21x21 real tiles, a
 * vertical backboard carrying the run's readouts, and a physical open-set
 * gauge. Every tile's colour comes from TileStateMapper — this module owns
 * only geometry, instancing, and text layout, never a colour decision of
 * its own.
 */
export class MazeBoard {
  constructor({ grid, materials }) {
    this.grid = grid;
    this.group = new THREE.Group();
    this.group.name = 'mazeBoard';

    const halfX = (grid.width * CELL) / 2;
    const halfZ = (grid.height * CELL) / 2;
    this.halfX = halfX;
    this.halfZ = halfZ;

    const gridZMin = -halfZ - GRID_MARGIN;
    const gridZMax = halfZ + GRID_MARGIN;
    const consoleZMax = consoleFrontZFor(grid.height);
    const backboardZ = gridZMin - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS / 2;
    const tableZMin = gridZMin - BACKBOARD_STANDOFF - BACKBOARD_THICKNESS;
    const tableXMin = -halfX - TABLE_X_MARGIN;
    const tableXMax = halfX + TABLE_X_MARGIN;

    this.consoleFrontZ = consoleZMax;
    this.consoleZMin = gridZMax;
    this.backboardZ = backboardZ;
    this.gridCenterZ = 0;

    // Pedestal: the casework family's walnut carcass (casework.js) from the
    // floor up to the underside of the tabletop, on its toe-kick, with no deck
    // of its own: the tabletop below is the deck.
    const tableWidth = tableXMax - tableXMin;
    const tableDepth = consoleZMax - tableZMin;
    const tableZ = (tableZMin + consoleZMax) / 2;
    const pedestalHeight = TABLE_TOP_Y - TABLE_TOP_THICKNESS;
    const pedestal = caseworkPlinth(materials, {
      width: tableWidth, depth: tableDepth, height: pedestalHeight, deck: null, overhang: 0,
    });
    pedestal.name = 'table';
    pedestal.position.set(0, 0, tableZ);
    // The apparatus's footprint (Exhibit.footprints): the pedestal spans the
    // table's whole plan, so its box, floor to the slab's underside (0.81 m),
    // is the collider the body and the camera meet.
    pedestal.userData.footprint = true;
    this.group.add(pedestal);
    this.pedestalFrontZ = consoleZMax;
    this.pedestalHeight = pedestalHeight;

    // The tabletop, on a 4 mm shadow gap: a brushed-steel bed under the maze
    // and, in front of it, a graphite control deck the controls and their
    // legend sit on (light legend text on the old aluminium slab read at
    // about 2:1). Both 6 mm radiused.
    const gap = 0.004;
    const slabThickness = TABLE_TOP_THICKNESS - gap;
    const slabY = TABLE_TOP_Y - slabThickness / 2;
    const bedDepth = this.consoleZMin - tableZMin;
    const bed = new THREE.Mesh(roundedBox(tableWidth, slabThickness, bedDepth, 0.006), materials.get('brushedSteel'));
    bed.name = 'mazeBed';
    bed.position.set(0, slabY, tableZMin + bedDepth / 2);
    const deckDepth = consoleZMax - this.consoleZMin - 0.004;
    const deck = new THREE.Mesh(roundedBox(tableWidth, slabThickness, deckDepth, 0.006), materials.get('graphite'));
    deck.name = 'controlDeck';
    deck.position.set(0, slabY, consoleZMax - deckDepth / 2);
    const spacer = new THREE.Mesh(roundedBox(tableWidth - 0.03, gap + 0.002, tableDepth - 0.03, 0.0005), materials.get('shadowGap'));
    spacer.position.set(0, TABLE_TOP_Y - TABLE_TOP_THICKNESS + gap / 2, tableZ);
    for (const m of [bed, deck]) { m.castShadow = true; m.receiveShadow = true; }
    this.group.add(bed, deck, spacer);

    // Backboard: a kit screen rising from the tabletop's far edge, facing the
    // visitor: black-steel body and bezel round inset glass the readouts sit on.
    const backboard = kitScreen(materials, {
      width: tableWidth - 0.1, height: BACKBOARD_HEIGHT, depth: BACKBOARD_THICKNESS, bezel: 0.03,
    });
    backboard.name = 'backboard';
    backboard.position.set(0, TABLE_TOP_Y + BACKBOARD_HEIGHT / 2, backboardZ);
    this.group.add(backboard);
    this.backboardTopY = TABLE_TOP_Y + BACKBOARD_HEIGHT;
    this.backboardFaceZ = backboardZ + BACKBOARD_THICKNESS / 2;
    this._parts = [pedestal, bed, deck, spacer, backboard];

    // Shared with every other exhibit, so dispose() must leave them alone.
    this._libraryMaterials = new Set();
    for (const part of this._parts) part.traverse((n) => { if (n.material) this._libraryMaterials.add(n.material); });

    this._markerMaterial = materials.get('brushedSteel');
    this._libraryMaterials.add(this._markerMaterial);
    this._buildTiles(grid);
    this._buildMarkers(grid);
    this._buildReadouts();
    this._buildGauge();

    this._previousStates = null;
  }

  _cellWorld(x, y) {
    const wx = -this.halfX + CELL / 2 + x * CELL;
    const wz = this.halfZ - CELL / 2 - y * CELL;
    return { x: wx, z: wz };
  }

  _buildTiles(grid) {
    // Rounded 3 mm, the bevel baked in as vertex shade (casework.shadedTile):
    // each tile's top is its state colour exactly as before, its edges darker.
    const geometry = shadedTile(TILE_SIZE, TILE_HEIGHT, TILE_SIZE, 0.003);
    // Unlit and self-coloured: the floor is data, not architecture, so its
    // brightness should read the same regardless of the room's own lighting
    // rig or which wing the visitor is standing in. Each instance colour is
    // TileStateMapper's hex times its intensity, in linear space, and that
    // product is exactly what a MeshBasicMaterial draws; TileStateMapper
    // chooses the intensities by the luminance they produce.
    //
    // (This used to say it was "the technique DiegeticText.js uses" for
    // emissive text. It was not: that multiply went where troika never read
    // it, so emissive text drew at x1.0 until createText moved it onto the
    // instance (audit-6). Here the multiply has always reached the screen.)
    //
    // `toneMapped: false` documents intent only. The scene renders into a
    // linear target, where three never tone-maps, and the output pass maps
    // every pixel alike, these tiles included.
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, vertexColors: true });
    const count = grid.width * grid.height;
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    // instanceColor is created lazily by the first setColorAt() call below
    // (three.js fills it with white so any not-yet-set instance stays
    // visible rather than defaulting to black).

    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        const idx = grid.index(x, y);
        const { x: wx, z: wz } = this._cellWorld(x, y);
        matrix.makeTranslation(wx, TABLE_TOP_Y + TILE_HEIGHT / 2, wz);
        mesh.setMatrixAt(idx, matrix);

        const appearance = appearanceFor(grid.isWall(x, y) ? 'wall' : 'unvisited');
        color.setHex(appearance.hex).multiplyScalar(appearance.intensity);
        mesh.setColorAt(idx, color);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    this._tileMesh = mesh;
    this.group.add(mesh);
  }

  _buildMarkers(grid) {
    // Brushed-steel map pins over start/goal, ball-headed — architectural
    // reference points, not algorithm state, so they stay off the cool ramp
    // and off amber. One kit geometry, shared by both.
    const markerMaterial = this._markerMaterial;
    const startWorld = this._cellWorld(0, 0);
    const start = new THREE.Mesh(lever(0.15, { radius: 0.006, ball: 0.018 }), markerMaterial);
    start.position.set(startWorld.x, TABLE_TOP_Y + TILE_HEIGHT, startWorld.z);
    start.name = 'startMarker';
    this.group.add(start);

    const goalWorld = this._cellWorld(grid.width - 1, grid.height - 1);
    const goal = new THREE.Mesh(lever(0.15, { radius: 0.006, ball: 0.018 }), markerMaterial);
    goal.position.set(goalWorld.x, TABLE_TOP_Y + TILE_HEIGHT, goalWorld.z);
    goal.name = 'goalMarker';
    this.group.add(goal);
    this._parts.push(start, goal);
  }

  _buildReadouts() {
    const faceZ = this.backboardFaceZ + 0.006;
    const width = this.halfX * 2 - 0.2;

    this._strategyText = createText({
      text: '',
      size: TYPE_SCALE.label,
      color: 0xe9e6e0,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: width,
      textAlign: 'center',
    });
    this._strategyText.position.set(0, this.backboardTopY - 0.1, faceZ);
    this.group.add(this._strategyText);

    this._countersText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.1,
      lineHeight: READOUT_LINE_HEIGHT,
      letterSpacing: 0.01,
      anchorX: 'center',
      anchorY: 'top',
      maxWidth: width,
      textAlign: 'left',
    });
    this._countersText.position.set(0, this.backboardTopY - 0.32, faceZ);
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
    this._statusText.position.set(0, TABLE_TOP_Y + 0.14, faceZ);
    this.group.add(this._statusText);
  }

  _buildGauge() {
    // A physical open-set gauge: a dial face on the backboard with a needle
    // that sweeps proportionally to how many nodes are currently queued.
    const faceZ = this.backboardFaceZ + 0.006;
    const gaugeX = this.halfX - 0.22;
    const gaugeY = this.backboardTopY - 0.78;

    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 32),
      materialFor(PALETTE.darkTrim),
    );
    face.position.set(gaugeX, gaugeY, faceZ);
    this.group.add(face);

    const rim = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.155, 32), this._markerMaterial);
    rim.position.set(gaugeX, gaugeY, faceZ + 0.001);
    this.group.add(rim);

    this._needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.12, 0.004),
      new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[2], toneMapped: false }),
    );
    this._needle.position.set(gaugeX, gaugeY, faceZ + 0.003);
    // Pivot at the base rather than the box centre.
    this._needle.geometry.translate(0, 0.055, 0);
    this.group.add(this._needle);

    this._gaugeLabel = createText({
      font: FONT.mono,
      text: 'OPEN SET',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[0],
      emissive: true,
      emissiveIntensity: 1.0,
      letterSpacing: 0.05,
      anchorX: 'center',
      anchorY: 'top',
    });
    this._gaugeLabel.position.set(gaugeX, gaugeY - 0.17, faceZ);
    this.group.add(this._gaugeLabel);

    // A quarter turn either side of straight-up covers a generous open-set
    // range without the needle ever visually lapping past horizontal.
    this._gaugeMaxSweep = (Math.PI / 2) * 0.92;
    this._gaugeMaxValue = 60; // clamps rather than needing recalibration for a rare huge frontier
  }

  /** Recomputes tile states and only touches the instances that actually changed. */
  syncTiles(searchState) {
    const states = computeTileStates({ grid: this.grid, state: searchState });
    const color = new THREE.Color();
    let dirty = false;

    for (let i = 0; i < states.length; i += 1) {
      if (this._previousStates && this._previousStates[i] === states[i]) continue;
      const appearance = appearanceFor(states[i]);
      color.setHex(appearance.hex).multiplyScalar(appearance.intensity);
      this._tileMesh.setColorAt(i, color);
      dirty = true;
    }

    if (dirty) this._tileMesh.instanceColor.needsUpdate = true;
    this._previousStates = states;
  }

  /** Resets every tile back to wall/unvisited — used when the maze itself regenerates. */
  resetTiles() {
    this._previousStates = null;
    this.syncTiles({ visited: new Set(), frontier: [], path: [] });
  }

  /**
   * Swaps in a freshly generated maze of the same dimensions — the reset
   * lever's job. Start/goal never move (Grid.generateMaze always anchors
   * them at the corners), so only the wall layout can have changed; the
   * next syncTiles() call repaints every instance whose wall/unvisited
   * status differs from the previous maze.
   */
  setGrid(grid) {
    this.grid = grid;
    this.resetTiles();
  }

  setReadout({
    strategyLabel, expansions, prevExpansions, pathLength, prevPathLength,
    openSetSize, g, h, f, status,
  }) {
    this._strategyText.text = strategyLabel;
    this._strategyText.sync();

    const fmt = (n) => (n === null || n === undefined ? '--' : String(n));
    this._countersText.text = [
      `EXPANSIONS   now ${fmt(expansions).padStart(3)}   prev ${fmt(prevExpansions).padStart(3)}`,
      `PATH LEN     now ${fmt(pathLength).padStart(3)}   prev ${fmt(prevPathLength).padStart(3)}`,
      `g ${fmt(g).padStart(3)}   h ${fmt(h).padStart(3)}   f ${fmt(f).padStart(3)}`,
    ].join('\n');
    this._countersText.sync();

    this._statusText.text = status;
    this._statusText.sync();

    const clamped = Math.min(this._gaugeMaxValue, Math.max(0, openSetSize ?? 0));
    const t = clamped / this._gaugeMaxValue;
    this._needle.rotation.z = this._gaugeMaxSweep - t * (this._gaugeMaxSweep * 2);
  }

  dispose() {
    for (const part of this._parts) disposeCasework(part);
    this._tileMesh.geometry.dispose();
    this._tileMesh.material.dispose();
    this._tileMesh.dispose(); // its instanceMatrix and instanceColor buffers
    for (const text of [this._strategyText, this._countersText, this._statusText, this._gaugeLabel]) {
      disposeText(text);
    }
    // The materials made here rather than taken from the library (the
    // markers, the gauge's face and rim, the needle). The sector's teardown
    // sweep frees geometry only.
    this.group.traverse((node) => {
      if (node.material && !this._libraryMaterials.has(node.material)) node.material.dispose?.();
    });
  }
}

function materialFor(hex) {
  return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.4, metalness: 0.5 });
}
