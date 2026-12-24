import * as THREE from 'three';
import { orbitOffset, easeInOutCubic } from '../character/CameraRig.js';
import { shortestAngleTo } from '../character/Locomotion.js';
import { Signal } from '../core/Signals.js';
import { CUTAWAY, GROUND } from './cutaway.js';

/** Seconds from the picture of the building to standing in the atrium. */
export const ARRIVAL_SECONDS = 6;

/** Everything between a camera above the building and the rooms below it. */
const ROOF = /^(roomCeiling|roomGlazing|lanternGlass|roomLightSlots|roomSteel|trackSteel|trackLenses)$/;

/** The camera passes the roof's height looking this far down, so the roof is never in shot when it returns. */
const OVERHEAD = 1.32;
/** The part of the move spent coming down to the atrium; the rest settles behind the visitor. */
const DESCENT = 0.66;
/** When it begins to look up: just after it is through the roof. */
const SETTLE_FROM = 0.36;
/** Low enough that every ceiling (the lowest is 6 m) is above the camera. */
const UNDER_ROOF = 5.6;

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Where the arrival's camera is at `t` (0 to 1), as an orbit. Pure.
 *
 * Down first, over the open roof and almost vertical, then round to the follow
 * camera's own pose `end`. The distance falls geometrically, so the building grows
 * at an even rate, and what the lens sees is held steady while the angle widens.
 */
export function arrivalPose(t, end, start = CUTAWAY) {
  const down = easeInOutCubic(Math.min(1, t / DESCENT));
  const settle = easeInOutCubic(Math.max(0, (t - SETTLE_FROM) / (1 - SETTLE_FROM)));
  const fov = lerp(start.fov, end.fov, down);
  const half = (deg) => Math.tan((deg * Math.PI) / 360);
  const from = start.distance * half(start.fov);
  const to = end.distance * half(end.fov);
  // The aim reaches the atrium well before the camera does.
  const aim = 1 - (1 - down) ** 2.2;
  return {
    target: {
      x: lerp(start.target.x, end.target.x, aim),
      y: lerp(start.target.y, end.target.y, aim),
      z: lerp(start.target.z, end.target.z, aim),
    },
    yaw: start.yaw + shortestAngleTo(start.yaw, end.yaw) * down,
    pitch: lerp(lerp(start.pitch, OVERHEAD, down), end.pitch, settle),
    distance: (from * (to / from) ** down) / half(fov),
    fov,
  };
}

/**
 * Where a point in the building falls on the front page's picture of it, in percent
 * from the top left. The guide marks the visitor's own position with it.
 */
export function onPicture({ x, y, z }) {
  const { target, yaw, pitch, distance, fov } = CUTAWAY;
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 1, distance * 3);
  const o = orbitOffset(yaw, pitch, distance);
  camera.position.set(target.x + o.x, target.y + o.y, target.z + o.z);
  camera.lookAt(target.x, target.y, target.z);
  camera.updateMatrixWorld(true);
  const p = new THREE.Vector3(x, y, z).project(camera);
  return [(p.x + 1) * 50, (1 - p.y) * 50];
}

/**
 * The way in: one move from the front page's picture of the building down into the
 * atrium. It only draws. The simulation runs underneath as always, so any key or
 * click that ends it early finds the visitor already standing there.
 */
export class Arrival {
  constructor({ engine, museum, cameraRig }) {
    this.engine = engine;
    this.museum = museum;
    this.cameraRig = cameraRig;
    this.onEnd = new Signal('arrival:end');
    this._elapsed = null;
    this._saved = null;
    this._look = new THREE.Vector3();
    this._offset = new THREE.Vector3();
  }

  get active() { return this._elapsed !== null; }

  start() {
    const { fov, near, far } = this.engine.camera;
    this._lens = { fov, near, far };
    this._elapsed = 0;
    this.openRoof();
  }

  end() {
    if (!this.active) return;
    this._elapsed = null;
    this.closeRoof();
    // The move goes on inside the room after the roof has closed, so the lens is put back last.
    Object.assign(this.engine.camera, this._lens).updateProjectionMatrix();
    this.onEnd.emit();
  }

  /** Every room lit and shown, no roof, and the front page's colour all round. */
  openRoof() {
    if (this._saved) return;
    const { scene } = this.engine;
    const { uVignette, uGroundOn } = this.engine.outputPass.uniforms;
    const hidden = [];
    const trimmed = [];
    scene.traverse((n) => {
      if (n.isMesh && n.visible && ROOF.test(n.name)) hidden.push(n);
      if (n.userData.slotIndices > 0) trimmed.push(n);
    });
    this._saved = {
      hidden,
      trimmed,
      vignette: uVignette.value,
      background: scene.background,
      intensity: scene.backgroundIntensity,
      fog: [scene.fog.near, scene.fog.far],
    };
    for (const n of hidden) n.visible = false;
    for (const n of trimmed) n.geometry.setDrawRange(n.userData.slotIndices, Infinity);
    uVignette.value = 0;
    uGroundOn.value = 1;
    scene.background = new THREE.Color(GROUND);
    scene.backgroundIntensity = 1;
    // Pushed out of reach rather than removed: whether there is fog is part of every
    // program's key, and removing it would compile the whole museum again.
    scene.fog.near = 5000;
    scene.fog.far = 6000;
    this.museum.showAllForPrewarm();
  }

  closeRoof() {
    if (!this._saved) return;
    const { scene } = this.engine;
    const { uVignette, uGroundOn } = this.engine.outputPass.uniforms;
    const s = this._saved;
    this._saved = null;
    for (const n of s.hidden) n.visible = true;
    for (const n of s.trimmed) n.geometry.setDrawRange(0, Infinity);
    uVignette.value = s.vignette;
    uGroundOn.value = 0;
    scene.background = s.background;
    scene.backgroundIntensity = s.intensity;
    [scene.fog.near, scene.fog.far] = s.fog;
    this.museum.restoreVisibility();
  }

  /** Put the camera on an orbit pose. */
  pose({ target, yaw, pitch, distance, fov }) {
    const { camera } = this.engine;
    this._look.set(target.x, target.y, target.z);
    const o = orbitOffset(yaw, pitch, distance);
    camera.position.copy(this._look).add(this._offset.set(o.x, o.y, o.z));
    camera.lookAt(this._look);
    camera.fov = fov;
    // Depth precision follows the camera in: at 400 m a 0.1 m near plane has none.
    camera.near = Math.max(0.1, distance / 200);
    camera.far = Math.max(400, distance * 3);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  /** After the follow camera has drawn its own pose: this frame's place on the way to it. */
  render(dt) {
    if (!this.active) return;
    // The first frames after a boot can be long, and a skipped second here is the shot.
    this._elapsed += Math.min(dt, 1 / 20);
    const t = this._elapsed / ARRIVAL_SECONDS;
    if (t >= 1) { this.end(); return; }
    const { anchor, arm } = this.cameraRig.debug;
    this.pose(arrivalPose(t, {
      target: anchor, yaw: this.cameraRig.yaw, pitch: this.cameraRig.pitch, distance: arm, fov: this._lens.fov,
    }));
    if (this._saved && this.engine.camera.position.y < UNDER_ROOF) this.closeRoof();
  }
}
