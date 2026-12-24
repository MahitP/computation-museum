import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { roundedBox, releaseGeometry } from '../../../world/build/Kit.js';
import { framedPanel, disposeParts } from '../../graphics2d/presenter/ConsoleCasework.js';

const FACE_Z = 0.032;

/**
 * The last two seconds of frame times, as a strip.
 *
 * One `InstancedMesh` of bars, scaled per frame — no geometry is rebuilt and
 * nothing is allocated in `update` after construction, because a telemetry panel
 * that churns the heap is measuring its own noise.
 *
 * The budget line is drawn at 16.7 ms and the vertical scale is fixed at twice
 * that. A strip that auto-scaled to its own maximum would make every window look
 * equally bad: a museum running comfortably at 8 ms would show bars at half
 * height exactly like one struggling at 30 ms, and the budget line — the only
 * reference that matters — would wander.
 *
 * A bar is brightened when its frame was late (`lateMs`, 20.8 ms from the exhibit),
 * not merely over the line. The samples are vsync intervals, and an on-time 60 Hz
 * frame measures 16.6 to 16.7 ms, or a whole 17 in Safari: highlighting everything
 * over 16.667 lit bars of a perfectly healthy window at random (see
 * core/FrameStats.js).
 */
export class FrameStrip {
  constructor({
    width = 3.0, height = 0.5, capacity = 120, budgetMs = 1000 / 60, lateMs = budgetMs, materials = null,
  } = {}) {
    this.width = width;
    this.height = height;
    this.capacity = capacity;
    this.budgetMs = budgetMs;
    this.lateMs = lateMs;
    this.fullScaleMs = budgetMs * 2;

    this.group = new THREE.Group();
    this.group.name = 'frameStrip';

    this._ownMaterial = materials ? null : new THREE.MeshStandardMaterial({
      color: PALETTE.darkTrim, roughness: 0.5, metalness: 0.4,
    });
    // With the library, a black-steel framed graphite display, the consoles'
    // construction (ConsoleCasework.framedPanel); its face is under FACE_Z.
    this._backingGeo = materials ? null : new THREE.BoxGeometry(width, height, 0.05);
    const backing = materials
      ? framedPanel(materials, { width, height, depth: 0.05 })
      : new THREE.Mesh(this._backingGeo, this._ownMaterial);
    backing.castShadow = true;
    backing.receiveShadow = true;
    this.group.add(backing);
    this._backing = backing;

    this._plotWidth = width - 0.16;
    this._plotHeight = height - 0.16;
    this._barWidth = this._plotWidth / capacity;
    this._baseY = -this._plotHeight / 2;

    // A unit-height bar anchored at its base, so scaling y alone grows it upward.
    this._barGeo = new THREE.BoxGeometry(this._barWidth, 1, 0.02);
    this._barGeo.translate(0, 0.5, 0);
    // Unlit. The bars are data, not objects: as a lit standard material they were
    // geometrically correct and effectively invisible, rendering near-black on a
    // dark panel in a dim alcove. A basic material shows the per-instance colour
    // exactly as authored, which is what a readout needs — and costs less.
    this._barMat = new THREE.MeshBasicMaterial();
    this.bars = new THREE.InstancedMesh(this._barGeo, this._barMat, capacity);
    this.bars.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.bars.count = 0;
    // An InstancedMesh is frustum-culled against its *geometry's* bounding sphere,
    // which knows nothing about where the instances were placed. Here the bar
    // geometry is translated +0.5 in y so it grows upward from its base, which put
    // that sphere half a metre above the panel and outside the frustum at the dock
    // camera — the whole strip vanished while every matrix, colour and visibility
    // flag was correct. Confirmed by measurement: disabling culling took the frame
    // from 152 draws / 9,055 triangles to 153 / 10,509.
    //
    // `InstancedMesh.boundingSphere` is honoured by the frustum test when set, so
    // one sphere covering the plot area fixes it at no per-frame cost and keeps
    // culling working when the panel is genuinely off-screen.
    this.bars.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, this._baseY + this._plotHeight / 2, FACE_Z),
      Math.hypot(this._plotWidth, this._plotHeight) / 2 + this._barWidth,
    );
    this.group.add(this.bars);

    const line = new THREE.Mesh(
      roundedBox(this._plotWidth, 0.008, 0.02, 0.002, 2),
      new THREE.MeshStandardMaterial({
        color: PALETTE.aluminum,
        emissive: new THREE.Color(PALETTE.aluminum),
        emissiveIntensity: 0.6,
        roughness: 0.4,
      }),
    );
    this._lineMat = line.material;
    this._lineGeo = line.geometry;
    line.position.set(0, this._baseY + this._yFor(this.budgetMs), FACE_Z + 0.01);
    this.group.add(line);

    this._budgetLabel = createText({
      font: FONT.mono,
      text: `${this.budgetMs.toFixed(1)} ms — 60 Hz BUDGET`,
      size: TYPE_SCALE.caption * 0.85,
      color: PALETTE.aluminum,
      letterSpacing: 0.01,
      anchorX: 'left',
      anchorY: 'top',
    });
    // Top-left, above the plot, rather than sitting on the budget line at the right
    // edge: an over-budget spike is drawn taller than that line by definition, so
    // the label was the one thing on the panel a breach reliably obscured.
    this._budgetLabel.position.set(
      -this._plotWidth / 2,
      height / 2 - 0.018,
      FACE_Z + 0.01,
    );
    this.group.add(this._budgetLabel);

    this._matrix = new THREE.Matrix4();
    this._scale = new THREE.Vector3();
    this._position = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._colour = new THREE.Color();
    this._scratch = new Array(capacity).fill(0);
  }

  _yFor(ms) {
    return Math.min(1, Math.max(0, ms / this.fullScaleMs)) * this._plotHeight;
  }

  /** @param stats a `FrameStats` — read directly so no array is copied out */
  update(stats) {
    const n = Math.min(this.capacity, stats.count);
    if (n === 0) { this.bars.count = 0; return; }
    const values = stats.samples(this._scratch);

    for (let i = 0; i < n; i += 1) {
      const ms = values[i];
      const h = Math.max(0.004, this._yFor(ms));
      this._position.set(-this._plotWidth / 2 + (i + 0.5) * this._barWidth, this._baseY, FACE_Z);
      this._scale.set(1, h, 1);
      this._matrix.compose(this._position, this._quat, this._scale);
      this.bars.setMatrixAt(i, this._matrix);
      // A late frame is the only thing worth distinguishing, and amber is reserved
      // for affordances, so a breach reads as a brighter cool tone.
      this._colour.setHex(ms > this.lateMs ? 0xe8f3fa : PALETTE.coolRamp[1]);
      this.bars.setColorAt(i, this._colour);
    }
    this.bars.count = n;
    this.bars.instanceMatrix.needsUpdate = true;
    this.bars.instanceColor.needsUpdate = true;
  }

  dispose() {
    disposeText(this._budgetLabel);
    this.bars.dispose();
    this._barGeo.dispose();
    this._barMat.dispose();
    this._backingGeo?.dispose();
    if (!this._backingGeo) disposeParts(this._backing);
    this._ownMaterial?.dispose();
    releaseGeometry(this._lineGeo);
    this._lineMat.dispose();
  }
}
