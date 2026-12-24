import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { TraceMap, LAYOUT, edgeKey } from '../core/TraceMap.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';
import { framedPanel, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';

const BLOCK = { width: 0.50, height: 0.15, depth: 0.05 };
const FACE_Z = 0.032;

/**
 * The six classes as blocks, and every pair they *could* talk through as a
 * channel between them.
 *
 * Drawing all fifteen pairs rather than only the seven that carry traffic is the
 * point. The exhibit's claim is as much negative as positive — `Deck` never
 * messages `Player`, `Hand` never initiates anything — and a diagram that draws
 * only the edges that exist cannot show an absence. Unlit channels stay visible,
 * and a channel that has carried traffic keeps a faint glow, so by the end of a
 * hand the architecture's real shape has drawn itself.
 *
 * All the bookkeeping lives in `TraceMap`, which is pure and tested. This class
 * owns meshes and nothing else.
 */
export class ClassMap {
  constructor({ width = 3.4, height = 1.0, materials = null } = {}) {
    this.width = width;
    this.height = height;
    this.trace = new TraceMap();
    this.group = new THREE.Group();
    this.group.name = 'classMap';

    // With the library, a black-steel framed graphite board, the consoles'
    // display construction (ConsoleCasework.framedPanel); the blocks stand on it.
    this._ownMaterial = materials ? null : new THREE.MeshStandardMaterial({
      color: PALETTE.darkTrim, roughness: 0.5, metalness: 0.4,
    });
    this._backingGeo = materials ? null : new THREE.BoxGeometry(width, height, 0.05);
    const backing = materials
      ? framedPanel(materials, { width, height, depth: 0.05 })
      : new THREE.Mesh(this._backingGeo, this._ownMaterial);
    backing.castShadow = true;
    backing.receiveShadow = true;
    this.group.add(backing);
    this._backing = backing;

    this._texts = [];
    // Class blocks with a 12 mm round, so each reads as a part with edges.
    this._blockGeo = roundedBox(BLOCK.width, BLOCK.height, BLOCK.depth, 0.012);
    this._edgeGeo = new THREE.BoxGeometry(1, 0.012, 0.02);
    this._edgeMeshes = new Map();
    this._blockMeshes = new Map();

    this._buildEdges();
    this._buildBlocks();
    this._buildDots();
  }

  static edgeKey(a, b) { return edgeKey(a, b); }

  _buildEdges() {
    for (const key of this.trace.edgeKeys) {
      const [na, nb] = key.split('|');
      const a = LAYOUT[na];
      const b = LAYOUT[nb];
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      const material = new THREE.MeshStandardMaterial({
        color: 0x0d1013,
        roughness: 0.75,
        emissive: new THREE.Color(PALETTE.coolRamp[0]),
        emissiveIntensity: 0,
      });
      const mesh = new THREE.Mesh(this._edgeGeo, material);
      // Stopping short of both blocks so a channel meets an edge rather than
      // vanishing under a label.
      mesh.scale.x = Math.max(0.01, span - BLOCK.height * 0.9);
      mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, FACE_Z - 0.008);
      mesh.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
      this.group.add(mesh);
      this._edgeMeshes.set(key, material);
    }
  }

  _buildBlocks() {
    for (const [name, at] of Object.entries(LAYOUT)) {
      const material = new THREE.MeshStandardMaterial({
        color: 0x1b1f24,
        roughness: 0.5,
        metalness: 0.15,
        emissive: new THREE.Color(PALETTE.coolRamp[0]),
        emissiveIntensity: 0.1,
      });
      const mesh = new THREE.Mesh(this._blockGeo, material);
      mesh.position.set(at.x, at.y, FACE_Z);
      mesh.castShadow = true;
      this.group.add(mesh);

      const label = createText({
        font: FONT.mono,
        text: name.toUpperCase(),
        size: TYPE_SCALE.caption,
        color: PALETTE.coolRamp[2],
        emissive: true,
        emissiveIntensity: 1.2,
        letterSpacing: 0.02,
        lineHeight: 1.15,
        anchorX: 'center',
        anchorY: 'middle',
      });
      label.position.set(at.x, at.y, FACE_Z + BLOCK.depth / 2 + 0.004);
      this.group.add(label);
      this._texts.push(label);

      this._blockMeshes.set(name, material);
    }
  }

  _buildDots() {
    this._dotGeo = roundedBox(0.035, 0.035, 0.035, 0.01, 2);
    this._dotMat = new THREE.MeshStandardMaterial({
      color: PALETTE.coolRamp[2],
      emissive: new THREE.Color(PALETTE.coolRamp[2]),
      emissiveIntensity: 2.4,
      roughness: 0.3,
    });
    this._dotMeshes = this.trace.dots.map(() => {
      const mesh = new THREE.Mesh(this._dotGeo, this._dotMat);
      mesh.visible = false;
      this.group.add(mesh);
      return mesh;
    });
  }

  send(from, to) { return this.trace.send(from, to); }
  usedEdges() { return this.trace.usedEdges(); }

  /**
   * Forwarded like `usedEdges`: the presenter reads it on every refresh, and without
   * it the status line printed 'undefined/15 CHANNELS', the exhibit's headline number.
   */
  get usedCount() { return this.trace.usedCount; }

  clear() {
    this.trace.clear();
    this._apply();
  }

  tick(dt) {
    this.trace.tick(dt);
    this._apply();
  }

  _apply() {
    for (const [key, material] of this._edgeMeshes) {
      material.emissiveIntensity = this.trace.edgeIntensity(key);
    }
    for (const [name, material] of this._blockMeshes) {
      material.emissiveIntensity = this.trace.blockIntensity(name);
    }
    const dots = this.trace.dots;
    for (let i = 0; i < this._dotMeshes.length; i += 1) {
      const mesh = this._dotMeshes[i];
      const dot = dots[i];
      if (mesh.visible !== dot.active) mesh.visible = dot.active;
      if (!dot.active) continue;
      mesh.position.set(dot.x, dot.y, FACE_Z + 0.03);
    }
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._backingGeo?.dispose();
    if (!this._backingGeo) disposeParts(this._backing);
    this._ownMaterial?.dispose();
    releaseGeometry(this._blockGeo);
    this._edgeGeo.dispose();
    releaseGeometry(this._dotGeo);
    this._dotMat.dispose();
    for (const m of this._edgeMeshes.values()) m.dispose();
    for (const m of this._blockMeshes.values()) m.dispose();
  }
}

export { LAYOUT };
