import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';
import { layoutTree } from '../core/TreeLayout.js';
import { fitTree, fitMonoSize } from './ExpressionLayout.js';

const NODE_INTERVAL = 0.32;
// The authored spacing, at scale 1. A tree that would leave the docked frame
// is drawn at one smaller uniform scale instead (fitTree), chips and labels
// with it, so it stays a tree rather than a squashed one.
const X_GAP = 0.4;
const Y_GAP = 0.42;
const CHIP_SIZE = 0.28;
const RISE_DURATION = 0.3;
const RISE_DROP = 0.16; // how far below its slot a chip starts its rise, m at scale 1
const PULSE_DURATION = 0.3;
// A value label sits under its node, and the nearest other node on the same
// row is at least one leaf pitch away (layoutTree centres a parent over its
// children's leaf indices), so 90% of the pitch is room no neighbour's label
// can reach into.
const VALUE_LABEL_SHARE = 0.9;
// Fraction of a chip's face its own label may span.
const CHIP_LABEL_SHARE = 0.9;

export function childrenOf(node) {
  if (node.type === 'binary') return [node.left, node.right];
  if (node.type === 'unary') return [node.operand];
  return [];
}

export function formatNumber(value) {
  if (Number.isInteger(value)) return String(value);
  const rounded = Number(value.toFixed(4));
  return rounded.toString();
}

function labelFor(node) {
  return node.type === 'number' ? formatNumber(node.value) : node.op;
}

/**
 * Physical AST assembled from the parser's trace: a chip per node at its
 * `layoutTree` position, an edge to each already-built child. `node` trace
 * events arrive children-before-parents, so revealing them in order grows
 * the tree from its leaves — precedence reads as vertical structure because
 * a deeper subtree (binds tighter) always sits physically lower than the
 * shallower node built from it.
 *
 * Algorithm state throughout: cool ramp only, never amber.
 */
export class AstView {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'astView';

    this._chips = new Map();
    this._edges = [];
    this._events = [];
    this._cursor = 0;
    this._timer = 0;
    this._layout = null;
    this._ast = null;
    this._baseY = 0;
    this._fit = fitTree({
      leaves: 1, depth: 0, xGap: X_GAP, yGap: Y_GAP, chipSize: CHIP_SIZE, baseY: 0, maxTop: Infinity,
    });
  }

  reset() {
    for (const chip of this._chips.values()) this._disposeChip(chip);
    this._chips.clear();
    for (const edge of this._edges) this._disposeEdge(edge);
    this._edges = [];
    this._events = [];
    this._cursor = 0;
    this._timer = 0;
    this._layout = null;
    this._ast = null;
  }

  get ast() { return this._ast; }

  get layout() { return this._layout; }

  /**
   * `baseY` is the world Y the deepest leaves land at; the root rises above
   * it, and its chip's top must stay under `maxTop` (the docked frame's top
   * edge on this plane, less a margin; see ExpressionParserExhibit.js).
   *
   * Before the fit, the root sat at 1.96 + depth x 0.42 whatever the depth,
   * so '1+2+3+4+5' (depth 4) put its root, and the answer it lands on, at
   * 3.64 m, above a frame that ends at 3.39 (audit-6).
   */
  loadTrace(trace, ast, { baseY = 0, maxTop = Infinity } = {}) {
    this.reset();
    this._ast = ast;
    this._baseY = baseY;
    // Unit gaps give the tree's shape: width is leaves - 1, height its depth.
    const unit = layoutTree(ast, { xGap: 1, yGap: 1 });
    this._fit = fitTree({
      leaves: unit.width + 1, depth: unit.depth, xGap: X_GAP, yGap: Y_GAP, chipSize: CHIP_SIZE, baseY, maxTop,
    });
    this._layout = layoutTree(ast, { xGap: this._fit.xGap, yGap: this._fit.yGap });
    this._events = trace.filter((e) => e.type === 'node');
  }

  /** The tree's fit: `{ scale, xGap, yGap, chipSize }`. */
  get fit() { return this._fit; }

  get done() { return this._events.length === 0 || this._cursor >= this._events.length; }

  skip() {
    while (this._cursor < this._events.length) this._revealNext();
  }

  tick(dt) {
    if (!this.done) {
      this._timer += dt;
      while (this._timer >= NODE_INTERVAL && this._cursor < this._events.length) {
        this._timer -= NODE_INTERVAL;
        this._revealNext();
      }
    }
    for (const chip of this._chips.values()) this._tickChip(chip, dt);

    // Once per frame, not once per chip. This loop used to sit inside
    // _tickChip, so every edge advanced N times a frame: with the seed's 7
    // chips, edges reached full opacity in about 0.04 s instead of 0.3 s.
    for (const edge of this._edges) {
      if (edge.riseElapsed >= RISE_DURATION) continue;
      edge.riseElapsed = Math.min(RISE_DURATION, edge.riseElapsed + dt);
      edge.mesh.material.opacity = edge.riseElapsed / RISE_DURATION;
    }
  }

  getChip(nodeId) { return this._chips.get(nodeId) ?? null; }

  getChipPosition(nodeId) {
    const chip = this._chips.get(nodeId);
    return chip ? chip.finalPosition : null;
  }

  /**
   * Size for a value travelling from a chip to its parent: `size` at most,
   * and no wider than the label the value lands as.
   */
  travelerSize(text, size) {
    return fitMonoSize(text, this._fit.xGap * VALUE_LABEL_SHARE, size * this._fit.scale);
  }

  /** Called by EvaluationFlow: brief highlight as the evaluator visits a node. */
  setVisited(nodeId) {
    const chip = this._chips.get(nodeId);
    if (!chip || chip.state === 'error') return;
    chip.state = 'visiting';
    chip.pulseElapsed = 0;
  }

  /** Called by EvaluationFlow: the computed value lands on the node's face. */
  setValue(nodeId, value) {
    const chip = this._chips.get(nodeId);
    if (!chip) return;
    chip.state = 'resolved';
    if (chip.node.type === 'number') return; // the value is already its own label
    if (!chip.valueLabel) {
      // Body, not caption: this exhibit's dock distance (see
      // ExpressionParserExhibit.js) leaves caption below the readable floor
      // even this close to the tree. Body clears it — see the presenter
      // report for the measured cap heights.
      const { scale, xGap, chipSize } = this._fit;
      const text = formatNumber(value);
      const valueLabel = createText({
        text,
        font: FONT.mono,
        size: fitMonoSize(text, xGap * VALUE_LABEL_SHARE, TYPE_SCALE.body * scale),
        color: PALETTE.coolRamp[2],
        emissive: true,
        emissiveIntensity: 1.5,
        anchorX: 'center',
        anchorY: 'middle',
      });
      valueLabel.position.set(0, -chipSize / 2 - 0.095 * scale, 0.02);
      chip.group.add(valueLabel);
      chip.valueLabel = valueLabel;
    } else {
      const text = formatNumber(value);
      chip.valueLabel.text = text;
      chip.valueLabel.fontSize = fitMonoSize(text, this._fit.xGap * VALUE_LABEL_SHARE, TYPE_SCALE.body * this._fit.scale);
      chip.valueLabel.sync();
    }
  }

  /** Called by EvaluationFlow: marks the node evaluation stopped on. */
  setError(nodeId) {
    const chip = this._chips.get(nodeId);
    if (!chip) return;
    chip.state = 'error';
    chip.pulseElapsed = 0;
  }

  _revealNext() {
    const { node } = this._events[this._cursor];
    this._buildChip(node);
    this._cursor += 1;
  }

  _worldPosition(nodeId) {
    const p = this._layout.positions.get(nodeId);
    // Layout space puts the root at y=0 and deeper nodes at increasingly
    // negative y ("grows downward" per TreeLayout.js). World space needs the
    // opposite reading — root highest above the terminal, leaves lowest,
    // just clearing it — so `baseY` anchors the deepest leaf and everything
    // shallower is lifted from there by exactly how much shallower it is.
    const y = this._baseY + this._layout.height + p.y;
    return new THREE.Vector3(p.x, y, 0);
  }

  _buildChip(node) {
    const finalPosition = this._worldPosition(node.id);

    const { scale, chipSize } = this._fit;
    const group = new THREE.Group();
    group.name = `astNode:${node.id}`;
    group.position.copy(finalPosition);
    group.position.y -= RISE_DROP * scale;

    const backingMaterial = new THREE.MeshStandardMaterial({
      color: PALETTE.darkTrim,
      emissive: new THREE.Color(PALETTE.coolRamp[0]),
      emissiveIntensity: 0,
      roughness: 0.5,
      metalness: 0.35,
      transparent: true,
      opacity: 0,
    });
    // Eased 5 mm edges, so a chip catches the spot along its rim (kit geometry, shared).
    const backing = new THREE.Mesh(roundedBox(chipSize, chipSize, 0.02, 0.005), backingMaterial);
    backing.castShadow = true;
    group.add(backing);

    // Fitted to the chip: a numeral of 5 or more characters at label size
    // (0.063 m a glyph) used to run past the 0.28 m chip into the next one.
    const labelText = labelFor(node);
    const label = createText({
      text: labelText,
      font: FONT.mono,
      size: fitMonoSize(labelText, chipSize * CHIP_LABEL_SHARE, TYPE_SCALE.label * scale),
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.2,
      anchorX: 'center',
      anchorY: 'middle',
    });
    label.position.set(0, 0, 0.014);
    label.visible = false;
    group.add(label);

    this.group.add(group);

    const chip = {
      group, backing, label, valueLabel: null, node, finalPosition, riseElapsed: 0, state: 'built', pulseElapsed: 0,
    };
    this._chips.set(node.id, chip);

    for (const child of childrenOf(node)) {
      const childChip = this._chips.get(child.id);
      if (!childChip) continue; // always present: node events fire children-before-parents
      this._buildEdge(finalPosition, childChip.finalPosition);
    }

    return chip;
  }

  _buildEdge(fromPosition, toPosition) {
    const delta = new THREE.Vector3().subVectors(toPosition, fromPosition);
    const length = delta.length();
    const material = new THREE.MeshBasicMaterial({
      color: PALETTE.coolRamp[0], transparent: true, opacity: 0, toneMapped: false,
    });
    const geometry = new THREE.CylinderGeometry(0.006, 0.006, Math.max(length, 0.001), 6);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(fromPosition).add(toPosition).multiplyScalar(0.5);
    if (length > 1e-6) {
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
    }
    this.group.add(mesh);
    this._edges.push({ mesh, riseElapsed: 0 });
  }

  _tickChip(chip, dt) {
    if (chip.riseElapsed < RISE_DURATION) {
      chip.riseElapsed = Math.min(RISE_DURATION, chip.riseElapsed + dt);
      const t = chip.riseElapsed / RISE_DURATION;
      const eased = 1 - (1 - t) * (1 - t);
      chip.group.position.y = chip.finalPosition.y - (1 - eased) * RISE_DROP * this._fit.scale;
      chip.backing.material.opacity = eased;
      if (eased > 0.4) chip.label.visible = true;
    }

    if (chip.state === 'visiting') {
      chip.pulseElapsed += dt;
      const p = Math.min(1, chip.pulseElapsed / PULSE_DURATION);
      chip.backing.material.emissiveIntensity = Math.sin(p * Math.PI) * 1.6;
      if (p >= 1) chip.state = 'visited';
    } else if (chip.state === 'visited') {
      chip.backing.material.emissiveIntensity = 0.35;
    } else if (chip.state === 'resolved') {
      chip.backing.material.emissiveIntensity = 0.6;
    } else if (chip.state === 'error') {
      chip.pulseElapsed += dt;
      chip.backing.material.color.setHex(PALETTE.amber);
      chip.backing.material.emissive.setHex(PALETTE.amber);
      chip.backing.material.emissiveIntensity = 1.2 + Math.sin(chip.pulseElapsed * 6) * 0.4;
    } else {
      chip.backing.material.emissiveIntensity = 0;
    }
  }

  _disposeChip(chip) {
    disposeText(chip.label);
    if (chip.valueLabel) disposeText(chip.valueLabel);
    releaseGeometry(chip.backing.geometry);
    chip.backing.material.dispose();
    // disposeText already detaches each text mesh from its parent, but the
    // backing box is a plain Mesh — disposing its geometry/material frees
    // GPU resources without detaching the object itself, leaving an empty,
    // un-renderable box parented under `this.group` forever.
    chip.group.parent?.remove(chip.group);
  }

  _disposeEdge(edge) {
    edge.mesh.geometry.dispose();
    edge.mesh.material.dispose();
    edge.mesh.parent?.remove(edge.mesh);
  }

  dispose() {
    this.reset();
  }
}
