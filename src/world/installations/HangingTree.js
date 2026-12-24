import * as THREE from 'three';
import { Lexer } from '../../exhibits/expressionParser/core/Lexer.js';
import { Parser } from '../../exhibits/expressionParser/core/Parser.js';
import { evaluate } from '../../exhibits/expressionParser/core/Evaluator.js';
import { layoutTree } from '../../exhibits/expressionParser/core/TreeLayout.js';
import { childrenOf, formatNumber } from '../../exhibits/expressionParser/presenter/AstView.js';
import { createText, disposeText, setTextColor } from '../../ui3d/DiegeticText.js';
import { roundedBox, releaseGeometry } from '../build/Kit.js';
import { PALETTE } from '../build/Materials.js';

const SUMS = ['12 + 7 * (3 - 1)', '(8 - 3) * (4 + 2)', '9 * 9 - 6 / 2', '(14 + 6) / 5 * 3'];
const SIGNS = { '*': '×', '/': '÷', '-': '−', '+': '+' };
/** The hanging tree's box: it is drawn at one scale that fits inside, never wider. */
const WIDE = 7;
const NODE = 0.62;
const X_GAP = 1.2;
const Y_GAP = 1.12;
const STEP_SECONDS = 0.62;
const HOLD_SECONDS = 4.5;
const WINCH_SECONDS = 1.6;
/** shortcut: a longer sum keeps the last tree up; raise it if the terminal's line grows. */
const MOST_NODES = 15;

const INK = 0x24272b;
const PALE = 0xf1f2ef;

/** The sum's tree, laid out, with the order its answers arrive in; or null. Pure. */
export function planTree(source) {
  const { tokens, error } = new Lexer(source).tokenize();
  if (error) return null;
  const { ast, error: wrong } = new Parser(tokens).parse();
  if (wrong || !ast) return null;
  const result = evaluate(ast);
  if (result.error) return null;
  const { positions, width, height } = layoutTree(ast, { xGap: X_GAP, yGap: Y_GAP });
  const nodes = [];
  (function visit(node, parent) {
    const { x, y } = positions.get(node.id);
    const at = nodes.push({ id: node.id, x, y, parent, number: node.type === 'number', label: node.type === 'number' ? formatNumber(node.value) : SIGNS[node.op] }) - 1;
    for (const child of childrenOf(node)) visit(child, at);
  }(ast, -1));
  if (nodes.length > MOST_NODES) return null;
  const steps = result.trace
    .filter((e) => e.type === 'value')
    .map((e) => ({ at: nodes.findIndex((n) => n.id === e.nodeId), value: formatNumber(e.value) }))
    .filter((e) => !nodes[e.at].number);
  return { nodes, steps, width, height, answer: result.value };
}

/**
 * The Expression Parser's tree, three storeys of it, hung in the rooflight. It works its
 * sum out from the bottom, each sign turning into the answer to everything below it, then
 * is winched up and the next comes down. A sum run at the terminal is the next one down.
 */
export class HangingTree {
  /** `position` is where the lowest number hangs; `ceiling` is what it is hung from. */
  constructor({ position, ceiling, exhibit, materials, motion }) {
    this.exhibit = exhibit;
    this.motion = motion;
    this._drop = ceiling - position.y;
    this.group = new THREE.Group();
    this.group.name = 'hangingTree';
    this.group.position.set(position.x, position.y, position.z);
    this.tree = new THREE.Group();
    this.group.add(this.tree);

    this.square = roundedBox(NODE, NODE, 0.07, 0.01);
    this.disc = new THREE.CylinderGeometry(NODE * 0.58, NODE * 0.58, 0.07, 48).rotateX(Math.PI / 2);
    this.rod = new THREE.CylinderGeometry(0.012, 0.012, 1, 8);
    this.graphite = new THREE.MeshStandardMaterial({ color: INK, roughness: 0.6 });
    this.lit = new THREE.MeshStandardMaterial({ color: PALETTE.amber, roughness: 0.55 });
    const steel = materials.get('blackSteel');
    this.nodes = Array.from({ length: MOST_NODES }, () => {
      const body = new THREE.Mesh(this.square, this.graphite);
      body.castShadow = true;
      const faces = [1, -1].map((side) => {
        const text = createText({ text: ' ', size: 0.3, color: PALE, anchorX: 'center', anchorY: 'middle', letterSpacing: -0.02 });
        text.position.z = side * 0.041;
        text.rotation.y = side > 0 ? 0 : Math.PI;
        body.add(text);
        return text;
      });
      const rod = new THREE.Mesh(this.rod, steel);
      this.tree.add(body, rod);
      return { body, faces, rod };
    });
    this._next = 0;
    this._heard = null;
    this._load(SUMS[0]);
    this._lift = 0;
    this._place();
  }

  _label(node, text, colour) {
    for (const face of node.faces) {
      face.text = text;
      face.fontSize = Math.min(0.3, 0.78 / Math.max(1, text.length));
      setTextColor(face, colour);
      face.sync();
    }
  }

  /** Hangs `source`'s tree, unworked. False if it has none. */
  _load(source) {
    const plan = planTree(source);
    if (!plan) return false;
    this.plan = plan;
    this._phase = 'lowering';
    this._timer = 0;
    this._step = 0;
    const up = new THREE.Vector3(0, 1, 0);
    this.nodes.forEach((node, i) => {
      const n = plan.nodes[i];
      node.body.visible = Boolean(n);
      node.rod.visible = Boolean(n);
      if (!n) return;
      const y = n.y + plan.height;
      node.body.geometry = n.number ? this.square : this.disc;
      node.body.material = this.graphite;
      node.body.position.set(n.x, y, 0);
      this._label(node, n.label, PALE);
      // Its rod goes up to its parent, or from the top one on up through the roof.
      const p = plan.nodes[n.parent];
      const to = new THREE.Vector3(p ? p.x : n.x, p ? p.y + plan.height : y + this._drop, 0);
      const from = new THREE.Vector3(n.x, y, 0);
      const along = to.clone().sub(from);
      node.rod.position.copy(from).add(to).multiplyScalar(0.5);
      node.rod.position.z = -0.001;
      node.rod.scale.set(1, along.length(), 1);
      node.rod.quaternion.setFromUnitVectors(up, along.normalize());
    });
    this.tree.scale.setScalar(Math.min(1, WIDE / (plan.width + NODE), (this._drop - 1) / (plan.height + NODE)));
    return true;
  }

  _answer({ at, value }) {
    this.nodes[at].body.material = this.lit;
    this._label(this.nodes[at], value, INK);
  }

  tick(dt) {
    this._timer += dt;
    const still = this.motion?.reduced === true;
    const heard = this.exhibit?.answered ?? null;
    if (this._phase === 'lowering') {
      this._lift = still ? 0 : (1 - Math.min(1, this._timer / WINCH_SECONDS)) ** 3;
      if (this._timer >= WINCH_SECONDS) this._to('working');
    } else if (this._phase === 'working') {
      while (this._step < this.plan.steps.length && (still || this._timer >= STEP_SECONDS)) {
        this._timer -= STEP_SECONDS;
        this._answer(this.plan.steps[this._step]);
        this._step += 1;
      }
      if (this._step >= this.plan.steps.length) this._to('holding');
    } else if (this._phase === 'holding') {
      if (this._timer > HOLD_SECONDS || heard !== this._heard) this._to('raising');
    } else {
      this._lift = still ? 0 : Math.min(1, this._timer / WINCH_SECONDS) ** 3;
      if (this._timer >= WINCH_SECONDS) {
        const asked = heard !== this._heard;
        this._heard = heard;
        if (!asked || !this._load(heard)) {
          this._next = (this._next + 1) % SUMS.length;
          this._load(SUMS[this._next]);
        }
      }
    }
    this._sway = (this._sway ?? 0) + dt;
    this._place(still);
  }

  _to(phase) { this._phase = phase; this._timer = 0; }

  _place(still = false) {
    this.tree.position.y = this._lift * (this._drop + 1);
    this.tree.rotation.y = still ? 0 : Math.sin((this._sway ?? 0) * 0.35) * 0.22;
  }

  dispose() {
    for (const node of this.nodes) node.faces.forEach(disposeText);
    releaseGeometry(this.square);
    this.disc.dispose();
    this.rod.dispose();
    this.graphite.dispose();
    this.lit.dispose();
  }
}
