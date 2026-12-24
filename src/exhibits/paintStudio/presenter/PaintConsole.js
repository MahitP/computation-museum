import * as THREE from 'three';
import { disposeText } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { ControlLegend, deckLabel } from '../../../ui3d/ControlLegend.js';
import { ReadoutBoard } from '../../../ui3d/ReadoutBoard.js';
import {
  discPlate, knob, roundedBox, releaseGeometry,
} from '../../../world/build/Kit.js';
import { consolePlinth, posts, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';
import { pigmentColor } from './PaintCanvas.js';

export const PLINTH_HEIGHT = 0.95;
export const CONSOLE_DEPTH = 0.85;
// Clearance between the plinth top and the canvas panel above it. Sized for
// the *raised* readout board (see READOUT_HEIGHT/READOUT_STANDOFF below),
// not merely the board's own height: mounting the readout flush on the
// plinth top put its lower edge at the exact same world height every other
// plinth-top control sits at, and from the docked camera's elevated, angled
// view a tall object at that height projects into the same screen band as
// the (shorter, but nearer-camera) dial/swatches regardless of which of the
// two the depth-buffer actually favours -- confirmed live, the status
// line's own text visibly collided with the pigment cluster below it. The
// fix is a real standoff, not a taller board: this is 0.75, unchanged from
// the flush-mounted original, because shrinking PaintCanvas's own physical
// size (see PaintCanvas.js's CELL comment) is what actually bought the
// vertical room the standoff needed, not a larger clearance figure.
export const CANVAS_CLEARANCE = 0.75;
// How far above the plinth top the readout's own lower edge starts (its
// "standoff"), and how tall the board is once raised. Measured live via the
// docked camera's own projection (screen-space, not by eye): at standoff
// 0.2 the readout's lower edge clears the tallest plinth-top control (the
// pigment pointer) by roughly 80px at 1440x900 -- comfortable margin, not a
// hairline fit -- while the board's own top (standoff + height) still lands
// 0.05 m under the canvas panel's own bottom edge, so it never touches that
// either. 0.5 (not the original 0.65) is ReadoutBoard's own new minimum for
// a title + two rows + a status line without the status line spilling past
// the board's bottom edge (see ReadoutBoard.js's own tightened spacing).
const READOUT_STANDOFF = 0.2;
const READOUT_HEIGHT = 0.5;
// How far forward (toward the docked camera) the dial/swatch cluster sits
// versus the original flush layout -- the other half of the readout fix:
// moving the readout up bought most of the clearance, this buys a little
// more, and unlike a taller CANVAS_CLEARANCE it costs nothing in the
// apparatus's own total height. Deliberately *not* applied to the undo/redo
// stacks (see _buildStacks's own comment) -- they already clear the readout
// by a wide margin without it, and applying it there closed their own gap
// to the control legend instead (confirmed live).
const CONTROL_FORWARD_SHIFT = 0.15;
// 3.8 (not the original 2.4): with seven legend entries, the longest
// ("[ENTER] PAINT", 13 characters) needs roughly 0.44 m at TYPE_SCALE.caption
// -- measured the same way ConsolePanel.js measures its own char width, via
// FALLBACK_CHAR_RATIO -- and a narrower console put every entry's text
// overlapping its neighbour's (confirmed live against a real screenshot).
export const CONSOLE_WIDTH = 3.8;
const PLINTH_DEPTH_BACK = 0.25;
const MAX_STACK_PLATES = 6;
const MIN_BRUSH_WIDTH = 1;
const MAX_BRUSH_WIDTH = 9;
const DIAL_SWEEP = (Math.PI / 2) * 0.85;

/**
 * Six swatches: the reserved cool ramp, two neutrals and one warm earth. This is
 * Paint Studio's one binding colour rule — see the plan's "amber is affordances
 * only" constraint — pigment never touches #FFA51F; the *selector pointer*
 * that shows which swatch is active is the affordance, not the swatch
 * itself (see `_buildSwatches` below).
 *
 * The sixth was a near-black (20, 20, 20), and it was nearly invisible: the canvas
 * it paints onto is darkTrim (44, 49, 56), and through the display transform the
 * two measure 1.17:1 (DisplayTransform's displayedLuminance, 0.001 against 0.009).
 * A dark pigment cannot contrast with a dark canvas, so it is now a terracotta
 * (190, 98, 70): 3.61:1 on the blank canvas, above the 3:1 a graphic needs, and the
 * lowest of the six (mid grey 3.81, coolRamp[0] 4.33). Its hue, 14 degrees, is 22
 * away from amber's 36 and it sits at about a third of amber's displayed luminance
 * (0.163 against 0.424), so it does not read as the affordance colour.
 * tests/cores/PaintPigments.test.js holds every swatch to that 3:1.
 */
export const PIGMENT_SWATCHES = [
  { r: 91, g: 143, b: 168 }, // PALETTE.coolRamp[0]
  { r: 127, g: 179, b: 200 }, // PALETTE.coolRamp[1]
  { r: 168, g: 212, b: 228 }, // PALETTE.coolRamp[2]
  { r: 245, g: 245, b: 242 }, // neutral: white
  { r: 128, g: 128, b: 128 }, // neutral: mid grey
  { r: 190, g: 98, b: 70 }, // warm earth: terracotta
];

// Seven short entries rather than six longer ones: undo and redo split into
// their own entries because "[Z][X] UNDO/REDO" alone ran to 16 characters,
// too wide for any slot count that still fits inside the alcove.
const LEGEND_ENTRIES = [
  { keys: '[WASD]', label: 'MOVE' },
  { keys: '[SPACE]', label: 'MARK' },
  { keys: '[ENTER]', label: 'PAINT' },
  { keys: '[-][=]', label: 'WIDTH' },
  { keys: '[1-6]', label: 'COLOR' },
  { keys: '[Z]', label: 'UNDO' },
  { keys: '[X]', label: 'REDO' },
];

/**
 * Everything the visitor operates, mounted on a plinth in front of the
 * easel: the brush-width dial, the pigment selector, the dual undo/redo
 * stacks, the readout board, and the control legend. Every amber surface
 * here is an affordance (the dial, the selector pointer) — never a pigment
 * swatch, never document state.
 */
export class PaintConsole {
  constructor({ materials, width = CONSOLE_WIDTH } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'paintConsole';
    this.width = width;
    this.consoleFrontZ = CONSOLE_DEPTH;

    // The apparatus footprint (spec A10): the box the character and the camera
    // cannot enter. The canvas stands above the plinth's back edge, so this one
    // box is the whole easel's floor print.
    const plinth = consolePlinth(materials, { width, depth: PLINTH_DEPTH_BACK + CONSOLE_DEPTH, height: PLINTH_HEIGHT });
    plinth.position.z = (CONSOLE_DEPTH - PLINTH_DEPTH_BACK) / 2;
    this.group.add(plinth);
    /** The walnut body's front face, where the engage plate is seated. */
    this.bodyFrontZ = plinth.position.z + plinth.userData.front;

    // Two slim posts carry the readout, two taller ones behind it the canvas.
    const legs = posts(materials, { xs: [-0.8, 0.8], y0: PLINTH_HEIGHT, y1: PLINTH_HEIGHT + READOUT_STANDOFF + 0.1, z: 0.045 });
    const masts = posts(materials, { xs: [-0.35, 0.35], y0: PLINTH_HEIGHT, y1: PLINTH_HEIGHT + CANVAS_CLEARANCE + 0.2, z: -0.075 });
    this.group.add(legs, masts);
    this._parts = [plinth, legs, masts];

    this._buildDial();
    this._buildSwatches();
    this._buildStacks();
    this._buildReadout(materials);
    this._buildLegend();

    this._resetFlash = 0;
  }

  _buildDial() {
    const x = 0.35;
    const z = 0.35 + CONTROL_FORWARD_SHIFT;
    const material = new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.9, roughness: 0.4, metalness: 0.3,
    });
    const dial = new THREE.Mesh(knob(0.055, 0.036), material);
    dial.position.set(x, PLINTH_HEIGHT, z);
    this.group.add(dial);

    const pointer = new THREE.Mesh(
      roundedBox(0.009, 0.008, 0.045, 0.002),
      new THREE.MeshStandardMaterial({ color: PALETTE.darkTrim, roughness: 0.5 }),
    );
    pointer.position.set(0, 0.036, -0.022);
    dial.add(pointer);

    const label = deckLabel('Brush width', { x, y: PLINTH_HEIGHT + 0.001, z: z + 0.13 });
    this.group.add(label);

    this._dial = { knob: dial, pointer, label, material };
  }

  setBrushWidth(width) {
    const clamped = Math.max(MIN_BRUSH_WIDTH, Math.min(MAX_BRUSH_WIDTH, width));
    const t = (clamped - MIN_BRUSH_WIDTH) / (MAX_BRUSH_WIDTH - MIN_BRUSH_WIDTH);
    this._dial.knob.rotation.y = -DIAL_SWEEP + t * (DIAL_SWEEP * 2);
  }

  _buildSwatches() {
    this._swatchMeshes = [];
    const centreX = 1.1;
    const z = 0.2 + CONTROL_FORWARD_SHIFT;
    const spacing = 0.09;
    const n = PIGMENT_SWATCHES.length;
    const startX = centreX - ((n - 1) * spacing) / 2;

    for (let i = 0; i < n; i += 1) {
      const { r, g, b } = PIGMENT_SWATCHES[i];
      // Unlit and self-coloured, like TileStateMapper's tiles: a pigment
      // swatch must show its true channel values regardless of the room's
      // own lighting, or "colour as numbers" would be a lie on the wall.
      //
      // Through pigmentColor, the same decode the canvas paints with. This was
      // `new THREE.Color(r / 255, g / 255, b / 255)`, which reads the bytes as
      // linear (the working space), so mid grey 128 showed on its swatch as about
      // sRGB 188 while it painted as 128: the swatch and its own stroke differed
      // (audit-6).
      const material = new THREE.MeshBasicMaterial({
        color: pigmentColor({ r, g, b }), toneMapped: false,
      });
      const swatch = new THREE.Mesh(discPlate(0.036, 0.012), material);
      swatch.position.set(startX + i * spacing, PLINTH_HEIGHT, z);
      this.group.add(swatch);
      this._swatchMeshes.push(swatch);
    }

    // The one amber affordance in this cluster: a small pointer that moves
    // to whichever swatch is currently selected. The swatches themselves
    // never touch amber (see the module comment).
    const pointerMaterial = new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 1.4, roughness: 0.4, metalness: 0.3,
    });
    const pointer = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.035, 12), pointerMaterial);
    pointer.rotation.x = Math.PI;
    pointer.position.set(startX, PLINTH_HEIGHT + 0.05, z);
    this.group.add(pointer);
    this._swatchPointer = pointer;
    this._swatchStartX = startX;
    this._swatchSpacing = spacing;
    this._swatchZ = z;

    const label = deckLabel('Pigment', { x: centreX, y: PLINTH_HEIGHT + 0.001, z: z + 0.1 });
    this.group.add(label);
    this._swatchLabel = label;
  }

  setPigmentIndex(index) {
    const x = this._swatchStartX + index * this._swatchSpacing;
    this._swatchPointer.position.x = x;
  }

  _buildStackColumn(x, hex, z) {
    const plates = [];
    for (let i = 0; i < MAX_STACK_PLATES; i += 1) {
      const material = new THREE.MeshBasicMaterial({ color: hex, toneMapped: false });
      const plate = new THREE.Mesh(roundedBox(0.16, 0.022, 0.11, 0.004), material);
      plate.position.set(x, PLINTH_HEIGHT + 0.011 + i * 0.026, z);
      plate.visible = false;
      this.group.add(plate);
      plates.push(plate);
    }
    return plates;
  }

  _buildStacks() {
    // -1.1 / -0.35: adjacent to each other (0.75 m apart, plate width 0.16 m
    // each — a visible gap, not a collision) rather than the original ±1.3,
    // which put a full 2.6 m of empty plinth between them. The whole
    // teaching point of this pair is watching a plate move from one stack to
    // the other and watching redo empty out; that reads only if a visitor
    // can see both stacks in one glance. Both moved off-centre (not ±0.375)
    // to leave the dial/swatch cluster (see _buildDial/_buildSwatches) its
    // own footprint on the right rather than crowding it.
    //
    // z stays at the original 0.55, NOT CONTROL_FORWARD_SHIFT-ed like the
    // dial/swatches: the stacks don't need the extra forward push to clear
    // the readout above them (they already do, by a wide margin, being
    // further from the readout's own z=0.08 than the dial/swatches are) and
    // pushing them forward closes their own gap to the control legend at
    // z=0.79 instead — confirmed live, at z=0.7 the UNDO/REDO labels visibly
    // collided with the legend's own "[SPACE] MARK"/"[ENTER] PAINT" entries.
    const z = 0.55;
    this._undoPlates = this._buildStackColumn(-1.1, PALETTE.coolRamp[1], z);
    this._redoPlates = this._buildStackColumn(-0.35, PALETTE.coolRamp[0], z);

    this._undoLabel = deckLabel('Undo stack', { x: -1.1, y: PLINTH_HEIGHT + 0.001, z: z + 0.11 });
    this._redoLabel = deckLabel('Redo stack', { x: -0.35, y: PLINTH_HEIGHT + 0.001, z: z + 0.11 });
    this.group.add(this._undoLabel, this._redoLabel);
  }

  /** Shows depth as a physical stack height, capped at MAX_STACK_PLATES —
   * the teaching point is relative growth/shrink and the redo-clear
   * invariant, not an exact plate-for-plate count past a sane visual limit. */
  setHistory({ undoDepth, redoDepth }) {
    this._undoPlates.forEach((p, i) => { p.visible = i < undoDepth; });
    this._redoPlates.forEach((p, i) => { p.visible = i < redoDepth; });
  }

  _buildReadout(materials) {
    // Standing upright near the back of the plinth (z close to the canvas
    // panel above it), but raised READOUT_STANDOFF above the plinth top
    // rather than resting flush on it — see READOUT_STANDOFF/READOUT_HEIGHT's
    // own comment above for why: the board and the plinth-top controls need
    // their own separate screen-space bands, and a flush-mounted board
    // shares the controls' own starting height regardless of z. Two rows,
    // matching exactly the keys PaintStudioExhibit._refresh sets. A single
    // unlabelled 'readout' row was left here mid-edit and threw "unknown row
    // key" on the first refresh, which happens during build -- so the
    // Graphics wing never finished and the whole museum failed to boot.
    // These are also the two teaching points the readout exists for: COORD
    // carries the canvas-vs-world coordinate-systems comparison, and BRUSH
    // carries the dynamic brush properties (width, and pigment as channel
    // numbers rather than only as a swatch).
    const height = READOUT_HEIGHT;
    const readout = new ReadoutBoard({
      title: 'Easel readout',
      width: 2.3,
      height,
      materials,
      rows: [
        { key: 'position', label: 'COORD' },
        { key: 'brush', label: 'BRUSH' },
      ],
    });
    readout.group.position.set(0, PLINTH_HEIGHT + READOUT_STANDOFF + height / 2, 0.08);
    this.group.add(readout.group);
    this.readout = readout;
  }

  _buildLegend() {
    const legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: this.width - 0.3 });
    legend.group.position.set(0, PLINTH_HEIGHT + 0.003, CONSOLE_DEPTH - 0.06);
    legend.group.rotation.x = -Math.PI / 2;
    this.group.add(legend.group);
    this.legend = legend;
  }

  dispose() {
    disposeText(this._dial.label);
    this._dial.material.dispose();
    releaseGeometry(this._dial.knob.geometry);
    releaseGeometry(this._dial.pointer.geometry);
    this._dial.pointer.material.dispose();
    for (const mesh of this._swatchMeshes) { releaseGeometry(mesh.geometry); mesh.material.dispose(); }
    disposeText(this._swatchLabel);
    this._swatchPointer.geometry.dispose();
    this._swatchPointer.material.dispose();
    for (const p of [...this._undoPlates, ...this._redoPlates]) { releaseGeometry(p.geometry); p.material.dispose(); }
    disposeText(this._undoLabel);
    disposeText(this._redoLabel);
    this.readout.dispose();
    this.legend.dispose();
    for (const part of this._parts) disposeParts(part);
  }
}
