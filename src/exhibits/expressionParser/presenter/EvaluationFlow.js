import * as THREE from 'three';
import {
  createText, disposeText, setTextColor, FONT, TYPE_SCALE,
} from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { screen as kitScreen, disposePart } from '../../../world/build/Kit.js';
import { childrenOf, formatNumber } from './AstView.js';
import { displayedError, fitMonoSize } from './ExpressionLayout.js';

const EVAL_INTERVAL = 0.42;
const TRAVEL_DURATION = 0.35;

export const PANEL_WIDTH = 0.56;
const DEFAULT_PANEL_HEIGHT = 0.42;
/** Room either side of the value, m: the readout's maxWidth is the panel less this twice. */
const VALUE_MARGIN = 0.05;
/** Two rows of body mono in 0.173 m; troika's 1.45 default stacked three into 0.326 m. */
const VALUE_LINE_HEIGHT = 1.15;

/**
 * How far in front of a chip's centre a travelling value flies, m. A chip is a
 * 0.02 m box centred on the tree's plane, its label 0.014 m out, the value
 * label 0.02 m out. Travellers used to start and end at the chip's centre,
 * inside the box, so each value was hidden behind the chip face at both ends
 * of its flight.
 */
export const TRAVELER_LIFT = 0.03;

/**
 * Replays the evaluator's post-order trace against the chips `AstView`
 * already built: each node illuminates as it is visited, its computed value
 * appears on its face, and a small marker travels up the edge to its
 * parent. The root's value — or, on a division-by-zero, the error message —
 * lands on a result panel beside the terminal.
 */
export class EvaluationFlow {
  constructor({ astView, height = DEFAULT_PANEL_HEIGHT, materials }) {
    this.astView = astView;
    this.height = height;

    this.group = new THREE.Group();
    this.group.name = 'evaluationFlow';

    this._events = [];
    this._cursor = 0;
    this._timer = 0;
    this._parentOf = new Map();
    this._travelers = [];

    // The terminal's twin: a kit display, its glass inset behind the bezel.
    this._panel = kitScreen(materials, { width: PANEL_WIDTH, height, depth: 0.03 });
    this.group.add(this._panel);

    // Body, not caption: see the note in TerminalPanel.js — this exhibit's
    // dock distance leaves caption below the readable floor.
    this._label = createText({
      text: 'RESULT',
      size: TYPE_SCALE.body,
      color: PALETTE.aluminum,
      letterSpacing: 0.1,
      anchorX: 'center',
      anchorY: 'middle',
    });
    this._label.position.set(0, height / 2 - 0.07, 0.017);
    this.group.add(this._label);

    this._valueText = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.4,
      maxWidth: PANEL_WIDTH - 2 * VALUE_MARGIN,
      lineHeight: VALUE_LINE_HEIGHT,
      anchorX: 'center',
      anchorY: 'middle',
      textAlign: 'center',
    });
    this._valueText.position.set(0, -0.03, 0.017);
    this.group.add(this._valueText);
  }

  reset() {
    this._events = [];
    this._cursor = 0;
    this._timer = 0;
    this._parentOf.clear();
    for (const traveler of this._travelers) disposeText(traveler.text);
    this._travelers = [];
    this._showResult('', false);
  }

  loadTrace(trace, ast) {
    this.reset();
    this._events = trace;
    this._parentOf = buildParentMap(ast);
  }

  get done() { return this._events.length === 0 || this._cursor >= this._events.length; }

  /** Instantly resolve every remaining event — the presenter's fast-forward. */
  skip() {
    while (this._cursor < this._events.length) this._consumeNext();
    for (const traveler of this._travelers) traveler.elapsed = TRAVEL_DURATION;
    this._tickTravelers(0);
  }

  tick(dt) {
    if (!this.done) {
      this._timer += dt;
      while (this._timer >= EVAL_INTERVAL && this._cursor < this._events.length) {
        this._timer -= EVAL_INTERVAL;
        this._consumeNext();
      }
    }
    this._tickTravelers(dt);
  }

  _consumeNext() {
    const event = this._events[this._cursor];
    this._cursor += 1;

    if (event.type === 'visit') {
      this.astView.setVisited(event.nodeId);
      return;
    }
    if (event.type === 'value') {
      this.astView.setValue(event.nodeId, event.value);
      const parentId = this._parentOf.get(event.nodeId);
      if (parentId !== undefined) {
        this._spawnTraveler(event.nodeId, event.value);
      } else {
        this._showResult(formatNumber(event.value), false);
      }
      return;
    }
    if (event.type === 'error') {
      this.astView.setError(event.nodeId);
      // Without ' at position N': the node it stopped on is already lit amber
      // in the tree. 'Division by zero at position 4' wrapped into three rows
      // on this 0.46 m line, the top one touching the RESULT label; 'Division
      // by zero' is two (wrapMonoRows), 0.173 m tall, clear of the label.
      this._showResult(displayedError(event.message), true);
    }
  }

  _spawnTraveler(fromId, value) {
    const parentId = this._parentOf.get(fromId);
    const from = this.astView.getChipPosition(fromId);
    const to = this.astView.getChipPosition(parentId);
    if (!from || !to) return;

    const label = formatNumber(value);
    const text = createText({
      font: FONT.mono,
      text: label,
      size: this.astView.travelerSize(label, TYPE_SCALE.body * 0.7),
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.6,
      anchorX: 'center',
      anchorY: 'middle',
    });
    const lift = new THREE.Vector3(0, 0, TRAVELER_LIFT);
    const start = from.clone().add(lift);
    text.position.copy(start);
    this.astView.group.add(text);
    this._travelers.push({ text, from: start, to: to.clone().add(lift), elapsed: 0 });
  }

  _tickTravelers(dt) {
    for (let i = this._travelers.length - 1; i >= 0; i -= 1) {
      const traveler = this._travelers[i];
      traveler.elapsed = Math.min(TRAVEL_DURATION, traveler.elapsed + dt);
      const t = traveler.elapsed / TRAVEL_DURATION;
      traveler.text.position.lerpVectors(traveler.from, traveler.to, t);
      if (t >= 1) {
        disposeText(traveler.text);
        this._travelers.splice(i, 1);
      }
    }
  }

  /**
   * The readout. Recoloured through setTextColor, not by assigning `.color`:
   * the value is emissive, and a bare assignment drops its x1.4 (and its
   * bloom cap) along with the old colour. Sized to the panel, so a long
   * result (an 18-digit product) shrinks to fit rather than running off it.
   */
  _showResult(text, isError) {
    this._valueText.text = text;
    this._valueText.fontSize = isError
      ? TYPE_SCALE.body
      : fitMonoSize(text, PANEL_WIDTH - 2 * VALUE_MARGIN, TYPE_SCALE.body);
    setTextColor(this._valueText, isError ? PALETTE.amber : PALETTE.coolRamp[2]);
    this._valueText.sync();
  }

  dispose() {
    this.reset();
    disposeText(this._label);
    disposeText(this._valueText);
    disposePart(this._panel);
  }
}

/** Maps every non-root node id to its parent's id, by walking the AST once. */
function buildParentMap(ast) {
  const map = new Map();
  if (!ast) return map;
  const stack = [ast];
  while (stack.length > 0) {
    const node = stack.pop();
    for (const child of childrenOf(node)) {
      map.set(child.id, node.id);
      stack.push(child);
    }
  }
  return map;
}
