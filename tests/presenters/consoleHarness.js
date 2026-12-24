import { vi } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { V_FOV_DEG } from '../../src/core/DockFraming.js';

/**
 * Shared by the console exhibits' presenter tests (Music Box, Telemetry, Tic-Tac-Toe,
 * the two Blackjack exhibits). Not a test file itself. troika's `sync` is stubbed
 * because it would fetch the font in a worker.
 */
export function stubTroika() {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
}

export async function buildExhibit(Ctor, { position = { x: 0, y: 0, z: 0 }, ctx = {}, ...options } = {}) {
  const exhibit = new Ctor({ position: { ...position }, ...options });
  await exhibit.build({ materials: new MaterialLibrary(null), motion: { reduced: false }, ...ctx });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

export const keys = (...text) => ({ text, backspaces: 0, submitPressed: false });
export const ENTER = { text: [], backspaces: 0, submitPressed: true };

/** The docked camera's frustum, the way CameraRig frames a dock. */
export function dockFrustum(exhibit, aspect = 16 / 9) {
  const camera = new THREE.PerspectiveCamera(V_FOV_DEG, aspect, 0.1, 400);
  const d = exhibit.dockPosition;
  const l = exhibit.dockLookAt;
  camera.position.set(d.x, d.y, d.z);
  camera.lookAt(l.x, l.y, l.z);
  camera.updateMatrixWorld(true);
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

export const worldBox = (object) => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
};

/** A readout row's whole line, label and value, as troika was handed it. */
export const rowText = (readout, key) => readout._rows.get(key).text.text;
export const statusText = (readout) => readout._statusText.text;
