import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';

const SPIN_PER_CHAR = Math.PI / 5; // one visible notch of rotation per character fed
const SPIN_EASE = 10; // per second

/**
 * The rolling wheel: a physical dial that turns one notch per character fed
 * into RollingHash, with the running value on a mono readout beside it —
 * "the hash is computed, not conjured" made literal. The dial's rotation is
 * decorative (it has no numeric meaning of its own); the readouts are the
 * actual state, always cool-ramp, never amber, since nothing here responds
 * to the visitor directly — it reports what HashStepper's wheel is doing.
 */
export class HashWheel {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'hashWheel';

    // No backing plate. One stood behind the disc and its readouts when they
    // hung in front of the bucket grid, to keep the grid's glow out of the
    // glyphs. The wheel has since moved onto the backboard below the grid
    // (SpellCheckerExhibit.build), which left the plate's 0.02 m box at local
    // z -0.035, entirely inside the 0.05 m backboard: a draw call and a
    // shadow caster nobody could see (audit-6). The readouts now sit on the
    // backboard's own dark trim, clear of the grid.
    const rimMaterial = new THREE.MeshStandardMaterial({
      color: PALETTE.aluminum, roughness: 0.35, metalness: 0.7,
    });
    this._disc = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 24), rimMaterial);
    this._disc.rotation.x = Math.PI / 2; // face the visitor
    this.group.add(this._disc);

    const pointerMaterial = new THREE.MeshBasicMaterial({ color: PALETTE.coolRamp[2], toneMapped: false });
    const pointer = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.08, 0.008), pointerMaterial);
    pointer.position.set(0, 0.05, 0.016);
    this._disc.add(pointer);
    this._pointer = pointer;

    // `maxWidth` forces this label to wrap ("BASE 31" / "MOD 1009", "'g' ->"
    // / "code 103") instead of running on as one 0.58m-wide line — the
    // widest of this readout's three lines, and the one that drove the
    // whole assembly's width. Wrapped, the readout's widest line becomes the
    // word line's own longest realistic content (a full dictionary word, up
    // to ~0.42m) instead.
    this._configLabel = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[0],
      emissive: true,
      emissiveIntensity: 1.0,
      letterSpacing: 0.02,
      maxWidth: 0.32,
      anchorX: 'left',
      anchorY: 'bottom',
    });
    this._configLabel.position.set(0.16, -0.15, 0.02);
    this.group.add(this._configLabel);

    this._wordLine = createText({
      font: FONT.mono,
      text: '',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.3,
      letterSpacing: 0.02,
      anchorX: 'left',
      anchorY: 'bottom',
    });
    this._wordLine.position.set(0.16, 0.0, 0.02);
    this.group.add(this._wordLine);

    this._valueLine = createText({
      font: FONT.mono,
      text: 'VALUE  --',
      size: TYPE_SCALE.body,
      color: PALETTE.coolRamp[1],
      emissive: true,
      emissiveIntensity: 1.4,
      letterSpacing: 0.02,
      anchorX: 'left',
      anchorY: 'bottom',
    });
    this._valueLine.position.set(0.16, 0.11, 0.02);
    this.group.add(this._valueLine);

    this._targetRotation = 0;
    this._configText = '';
  }

  /** `base`/`modulus` are the wheel's fixed configuration, shown whenever no character has been fed. */
  setConfig({ base, modulus }) {
    this._configText = `BASE ${base}  MOD ${modulus}`;
    this._set(this._configLabel, this._configText);
  }

  /**
   * Back to rest: the configuration, 'VALUE  --' and no word. The [/] reset used
   * to leave the last run's word, value and code point on the wheel, and once a
   * run had fed a character the 'BASE 31  MOD 1009' line never came back
   * (audit-6).
   */
  reset() {
    this._set(this._wordLine, '');
    this._set(this._valueLine, 'VALUE  --');
    this._set(this._configLabel, this._configText);
    this._targetRotation = 0;
  }

  /** troika re-typesets on every `sync()`, so a line that has not changed is left alone. */
  _set(text, value) {
    if (text.text === value) return;
    text.text = value;
    text.sync();
  }

  /**
   * Renders the wheel from a HashStepper `state` — the characters fed so far
   * (built up left to right, like a typewriter), the running value, and the
   * most recent character's own code point.
   */
  render(state) {
    const fed = state.wheelSteps.map((s) => s.char).join('');
    const word = state.word ?? '';
    const remaining = word.slice(fed.length);
    this._set(this._wordLine, remaining.length > 0 ? `${fed}[${remaining}]` : fed || '(empty)');
    this._set(this._valueLine, `VALUE  ${state.wheelValue}`);

    const last = state.wheelSteps[state.wheelSteps.length - 1];
    this._set(this._configLabel, last ? `'${last.char}' -> code ${last.code}` : this._configText);

    this._targetRotation = state.wheelSteps.length * SPIN_PER_CHAR;
  }

  tick(dt) {
    const delta = this._targetRotation - this._disc.rotation.z;
    this._disc.rotation.z += delta * Math.min(1, dt * SPIN_EASE);
  }

  dispose() {
    disposeText(this._configLabel);
    disposeText(this._wordLine);
    disposeText(this._valueLine);
    this._disc.geometry.dispose();
    this._disc.material.dispose();
    this._pointer.geometry.dispose();
    this._pointer.material.dispose();
  }
}
