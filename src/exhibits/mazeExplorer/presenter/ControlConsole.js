import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { ControlLegend, deckLabel } from '../../../ui3d/ControlLegend.js';
import {
  pushButton, knob, lever, discPlate, roundedBox, disposePart,
} from '../../../world/build/Kit.js';

const STRATEGY_LABELS = ['BFS', 'DFS', 'A*'];
const SPEED_LABELS = ['STEP', 'SLOW', 'FAST', 'MAX'];
const SPEED_ANGLES = [-0.9, -0.3, 0.3, 0.9]; // radians, knob rotation per level

const RESET_FLASH_DECAY = 3.2; // per second

/**
 * The exhibit's three physical controls, all amber — the colour this museum
 * reserves exclusively for interactive affordances (see the engage plate).
 * Algorithm state (the tiles, the counters) never touches this colour;
 * these three objects and the engage plate are the *only* things in this
 * exhibit that do.
 */
const LEGEND_ENTRIES = [
  { keys: '[1][2][3]', label: 'STRATEGY' },
  { keys: '[-][=]', label: 'SPEED' },
  { keys: '[R]', label: 'RESET' },
  { keys: '[ENTER]', label: 'RUN / STEP' },
];

export class ControlConsole {
  constructor({ consoleZMin, consoleFrontZ, tableTopY, halfX, materials }) {
    this._materials = materials;
    this.group = new THREE.Group();
    this.group.name = 'controlConsole';
    // Everything below that is this console's own, for dispose(): the labels
    // that are never updated, and the materials made here rather than taken
    // from the shared library. Two labels ('SPEED', '[R] RESET') used to be
    // made and never released.
    this._ownedTexts = [];
    this._ownedMaterials = [];

    const midZ = (consoleZMin + consoleFrontZ) / 2 - 0.05;
    const topY = tableTopY;

    this._selectorLamps = this._buildSelector({ x: -halfX * 0.55, z: midZ, y: topY });
    this._speedKnob = this._buildSpeedDial({ x: 0, z: midZ, y: topY });
    this._resetLever = this._buildResetLever({ x: halfX * 0.6, z: midZ, y: topY });

    // 2.24 m: the console top measures 2.34 m, so this is it less a small margin.
    // 2.5 overhung both ends and clipped '[1][2][3]' and 'RUN / STEP' — measured in
    // the docked frame, not guessed. Replaces a single hand-composed string whose
    // gaps were spaces counted by eye.
    this._legend = new ControlLegend({ entries: LEGEND_ENTRIES, width: 2.24 });
    this._legend.group.position.set(0, topY + 0.005, consoleFrontZ - 0.05);
    this._legend.group.rotation.x = -Math.PI / 2;
    this.group.add(this._legend.group);

    this._resetFlash = 0;
  }

  _lampMaterial() {
    return this._own(new THREE.MeshStandardMaterial({
      color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0, roughness: 0.4, metalness: 0.3,
    }));
  }

  _own(material) {
    this._ownedMaterials.push(material);
    return material;
  }

  _buildSelector({ x, z, y }) {
    const lamps = [];
    const spacing = 0.26;
    for (let i = 0; i < STRATEGY_LABELS.length; i += 1) {
      const lampX = x + (i - 1) * spacing;
      const material = this._lampMaterial();
      // A lit push button: a domed amber cap in its bezel ring (kit).
      const post = new THREE.Mesh(pushButton(0.032, 0.04), material);
      post.position.set(lampX, y, z);
      this.group.add(post);

      const label = deckLabel(STRATEGY_LABELS[i], { x: lampX, y: y + 0.001, z: z + 0.11 });
      this.group.add(label);

      lamps.push({ material, label });
    }
    return lamps;
  }

  _buildSpeedDial({ x, z, y }) {
    const material = this._lampMaterial();
    // A knurled knob (kit) on a black-steel skirt plate, its pointer a
    // radiused black key set into the cap.
    const skirt = new THREE.Mesh(discPlate(0.064, 0.004), this._materials.get('blackSteel'));
    skirt.position.set(x, y, z);
    this.group.add(skirt);
    const knobMesh = new THREE.Mesh(knob(0.05, 0.034), material);
    knobMesh.position.set(x, y + 0.004, z);
    this.group.add(knobMesh);

    const pointer = new THREE.Mesh(roundedBox(0.008, 0.006, 0.04, 0.002), this._materials.get('blackSteel'));
    pointer.position.set(0, 0.034, -0.018);
    knobMesh.add(pointer);

    const label = deckLabel('Speed', { x, y: y + 0.001, z: z + 0.12 });
    this.group.add(label);
    this._ownedTexts.push(label);

    const levelLabel = createText({
      font: FONT.mono,
      text: SPEED_LABELS[0],
      size: TYPE_SCALE.caption,
      color: PALETTE.amber,
      emissive: true,
      emissiveIntensity: 1.2,
      anchorX: 'center',
      anchorY: 'middle',
    });
    levelLabel.position.set(x, y + 0.001, z - 0.12);
    levelLabel.rotation.x = -Math.PI / 2;
    this.group.add(levelLabel);

    return { knob: knobMesh, levelLabel };
  }

  _buildResetLever({ x, z, y }) {
    // A ball-grip lever (kit) pivoting out of a black-steel boss.
    const base = new THREE.Mesh(discPlate(0.04, 0.02), this._materials.get('blackSteel'));
    base.position.set(x, y, z);
    this.group.add(base);

    const material = this._lampMaterial();
    const handle = new THREE.Mesh(lever(0.11, { radius: 0.007, ball: 0.017 }), material);
    handle.position.set(0, 0.018, 0);
    handle.rotation.x = 0.35;
    base.add(handle);

    // Named by the legend in front of it.
    return { material };
  }

  setStrategyIndex(index) {
    for (let i = 0; i < this._selectorLamps.length; i += 1) {
      this._selectorLamps[i].material.emissiveIntensity = i === index ? 1.8 : 0;
    }
  }

  setSpeedLevel(level) {
    this._speedKnob.knob.rotation.y = SPEED_ANGLES[level] ?? 0;
    this._speedKnob.levelLabel.text = SPEED_LABELS[level] ?? '?';
    this._speedKnob.levelLabel.sync();
  }

  /** A brief amber flash on the reset lever's handle when it's pulled. */
  pulseReset() {
    this._resetFlash = 1;
  }

  tick(dt) {
    if (this._resetFlash > 0) {
      this._resetFlash = Math.max(0, this._resetFlash - dt * RESET_FLASH_DECAY);
      this._resetLever.material.emissiveIntensity = 0.6 + this._resetFlash * 2.2;
    } else {
      this._resetLever.material.emissiveIntensity = 0.6;
    }
  }

  dispose() {
    for (const lamp of this._selectorLamps) disposeText(lamp.label);
    disposeText(this._speedKnob.levelLabel);
    for (const text of this._ownedTexts) disposeText(text);
    for (const material of this._ownedMaterials) material.dispose();
    this._legend.dispose();
    disposePart(this.group);
  }
}
