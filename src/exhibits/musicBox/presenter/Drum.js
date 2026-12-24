import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../../../world/build/Materials.js';
import { metricUVs, roundedBox, tube, releaseGeometry } from '../../../world/build/Kit.js';

const RADIUS = 0.2;
const LENGTH = 1.35;
const AXIS_X = new THREE.Vector3(1, 0, 0);

/** The barrel's end flanges: how far they stand over the barrel, and how thick. */
const FLANGE = { rise: 0.012, thickness: 0.012 };
/** Where the drum's base (the deck it stands on) is, below its axis. */
const DECK_BELOW_AXIS = 0.18;
/** The comb's root block, which the teeth are cut from: its height and depth, and its z. */
const COMB_BLOCK = { height: 0.04, depth: 0.05, z: -0.035 };
/** The two bearing standards the axle runs in: thickness (x), depth (z), and the axle's radius. */
const STANDARD = { thickness: 0.03, depth: 0.12, z: -0.01, axle: 0.014 };

/**
 * The barrel's profile about its axis (r, y), flanged and chamfered at both
 * ends. Each corner is two points half a millimetre apart, so the lathe's
 * smoothed normals turn the corner there instead of shading the whole barrel.
 */
function barrelProfile() {
  const h = LENGTH / 2;
  const f = RADIUS + FLANGE.rise;
  const t = FLANGE.thickness;
  const c = 0.003;
  const e = 0.0005;
  const half = [
    [0, h + t], [f - c, h + t], [f - c + e, h + t - e], [f, h + t - c], [f, h + e], [f - e, h],
    [RADIUS + e, h], [RADIUS, h - e],
  ];
  // Bottom to top, so the lathe's faces point outward.
  const lower = half.map(([r, y]) => [r, -y]);
  return [...lower, ...half.reverse()].map(([r, y]) => new THREE.Vector2(r, y));
}

/**
 * The playhead, as the mechanism it actually is.
 *
 * A music box is a pinned cylinder turning against a comb: a pin reaches a
 * tooth, the tooth sounds. So the playhead here is not a bar sliding over the
 * grid — it is a drum whose pins are the grid's active cells, laid out by step
 * around the circumference and by track along the axis. A pin arrives at the
 * comb exactly when its step is due.
 *
 * That makes the drum a second, redundant reading of the same data, which is the
 * point: the flat grid is the state, and the drum is the machine that consumes
 * it. Seeing them agree is what makes the abstraction legible.
 */
export class Drum {
  /** `materials` (optional): the barrel and its frame wear blackSteel from it. */
  constructor({ steps = 16, tracks = 4, materials = null } = {}) {
    this.steps = steps;
    this.tracks = tracks;
    this.group = new THREE.Group();
    this.group.name = 'drum';

    // A turned barrel with flanged ends, the way a music box's pinned cylinder is
    // made; it was a bare cylinder. Satin black steel, not bright: the pins are
    // the data and have to stand out from it.
    this._barrelGeo = new THREE.LatheGeometry(barrelProfile(), 48);
    this._barrelGeo.computeVertexNormals();
    metricUVs(this._barrelGeo);
    this._barrelMat = materials ? null : new THREE.MeshStandardMaterial({
      color: PALETTE.blackSteel, roughness: 0.45, metalness: 1,
    });
    const barrel = new THREE.Mesh(this._barrelGeo, materials ? materials.get('blackSteel') : this._barrelMat);
    barrel.name = 'barrel';
    // The cylinder is built along Y; the drum turns about X, so lay it over.
    barrel.rotation.z = Math.PI / 2;
    barrel.castShadow = true;
    barrel.receiveShadow = true;

    // The barrel and the pins share one rotating group. Turning the drum is then
    // a single matrix update per frame rather than repositioning every pin.
    this._rotor = new THREE.Group();
    this._rotor.add(barrel);
    this.group.add(this._rotor);

    const count = steps * tracks;
    // Rounded studs, not cubes: a pin catches the light on its edges as it turns.
    this._pinGeo = roundedBox(0.05, 0.045, 0.045, 0.01, 2);
    this._pinMat = new THREE.MeshStandardMaterial({
      color: PALETTE.coolRamp[2], roughness: 0.3, metalness: 0.6,
      emissive: new THREE.Color(PALETTE.coolRamp[0]), emissiveIntensity: 0.35,
    });
    this.pins = new THREE.InstancedMesh(this._pinGeo, this._pinMat, count);
    this.pins.count = 0;
    // See FrameStrip.js. The pins ring the barrel and run its full length, well
    // outside the single-pin sphere three.js would otherwise cull against.
    this.pins.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, 0, 0),
      Math.hypot(LENGTH / 2, RADIUS) + 0.1,
    );
    this._rotor.add(this.pins);

    // The frame that carries it: two black-steel bearing standards from the deck,
    // the axle running between them, and the comb's root block across their
    // tops. One merged mesh; it does not turn.
    this._frameMat = materials ? null : new THREE.MeshStandardMaterial({
      color: PALETTE.blackSteel, roughness: 0.45, metalness: 1,
    });
    this._frameGeo = this._buildFrame();
    const frameMesh = new THREE.Mesh(this._frameGeo, materials ? materials.get('blackSteel') : this._frameMat);
    frameMesh.name = 'drumFrame';
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    this.group.add(frameMesh);

    // The comb: one tooth per track, fixed in world space at the top of the
    // drum, where pins arrive, each a tine running out of the root block.
    this._toothGeo = roundedBox(0.055, 0.016, 0.16, 0.004);
    this.teeth = [];
    for (let track = 0; track < tracks; track += 1) {
      const mat = new THREE.MeshStandardMaterial({
        color: PALETTE.aluminum, roughness: 0.3, metalness: 0.8,
        emissive: new THREE.Color(PALETTE.coolRamp[2]), emissiveIntensity: 0,
      });
      const tooth = new THREE.Mesh(this._toothGeo, mat);
      tooth.position.set(this._axis(track), RADIUS + 0.035, 0.07);
      tooth.castShadow = true;
      this.group.add(tooth);
      this.teeth.push({ mesh: tooth, material: mat, flash: 0 });
    }

    this._matrix = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._scale = new THREE.Vector3(1, 1, 1);
    this._pos = new THREE.Vector3();
    this._signature = '';
    this._version = null;
  }

  _axis(track) { return (track - (this.tracks - 1) / 2) * (LENGTH / this.tracks); }

  /** The standards, axle and comb block, merged; the kit references are given back. */
  _buildFrame() {
    const x = LENGTH / 2 + FLANGE.thickness + 0.012 + STANDARD.thickness / 2;
    const top = RADIUS + 0.027 + COMB_BLOCK.height;
    const height = top + DECK_BELOW_AXIS;
    const pieces = [];
    const add = (kit, transform) => {
      // The tube is indexed and the rounded boxes are not; merging wants one kind.
      const g = kit.index ? kit.toNonIndexed() : kit.clone();
      g.userData = {};
      transform(g);
      releaseGeometry(kit);
      pieces.push(g);
    };
    for (const sx of [-1, 1]) {
      add(roundedBox(STANDARD.thickness, height, STANDARD.depth, 0.004),
        (g) => g.translate(sx * x, top - height / 2, STANDARD.z));
    }
    const axle = 2 * x + STANDARD.thickness + 0.02;
    add(tube(STANDARD.axle, axle, 20), (g) => g.translate(0, -axle / 2, 0).rotateZ(Math.PI / 2));
    add(roundedBox(2 * x + STANDARD.thickness, COMB_BLOCK.height, COMB_BLOCK.depth, 0.004),
      (g) => g.translate(0, top - COMB_BLOCK.height / 2, COMB_BLOCK.z));
    const geometry = mergeGeometries(pieces);
    for (const g of pieces) g.dispose();
    return geometry;
  }

  /**
   * Rebuilds the pin set, but only when the pattern actually changed.
   *
   * With `version` (the core's Grid.version) "unchanged" is one integer compare. The
   * Music Box called this every docked step, and without a version the only way to
   * tell was to join the 4 x 16 cells into a signature string, five strings a step to
   * learn, nearly always, that nothing had changed. The signature remains for a
   * caller with cells and no version.
   */
  setPattern(cells, version = null) {
    if (version !== null) {
      if (version === this._version) return;
      this._version = version;
      this._signature = null;
    } else {
      const signature = cells.map((row) => row.join('')).join('|');
      if (signature === this._signature) return;
      this._signature = signature;
      this._version = null;
    }

    let n = 0;
    for (let track = 0; track < this.tracks; track += 1) {
      for (let step = 0; step < this.steps; step += 1) {
        if (!cells[track] || cells[track][step] !== 1) continue;
        // Pins sit so that step s reaches the comb (local +Y) after s/steps of a
        // turn, given the rotor turns by -2*PI*phase about X.
        const angle = (step / this.steps) * Math.PI * 2;
        this._pos.set(this._axis(track), Math.cos(angle) * RADIUS, Math.sin(angle) * RADIUS);
        this._quat.setFromAxisAngle(AXIS_X, -angle);
        this._matrix.compose(this._pos, this._quat, this._scale);
        this.pins.setMatrixAt(n, this._matrix);
        n += 1;
      }
    }
    this.pins.count = n;
    this.pins.instanceMatrix.needsUpdate = true;
  }

  /** @param phase fraction of the loop completed, in [0, 1) */
  setPhase(phase) { this._rotor.rotation.x = -phase * Math.PI * 2; }

  /** Lights the tooth for a track that just sounded. */
  strike(track) {
    const tooth = this.teeth[track];
    if (tooth) tooth.flash = 1;
  }

  tick(dt) {
    for (const tooth of this.teeth) {
      if (tooth.flash <= 0) continue;
      tooth.flash = Math.max(0, tooth.flash - dt * 4.5);
      tooth.material.emissiveIntensity = tooth.flash * 2.2;
    }
  }

  dispose() {
    this.pins.dispose();
    releaseGeometry(this._pinGeo);
    this._pinMat.dispose();
    this._barrelGeo.dispose();
    this._barrelMat?.dispose();
    this._frameGeo.dispose();
    this._frameMat?.dispose();
    releaseGeometry(this._toothGeo);
    for (const tooth of this.teeth) tooth.material.dispose();
  }
}
