/**
 * Pure arithmetic for fitting a loaded model's visible bounds to the
 * physics capsule it rides in. No three.js import, no scene access — the
 * caller measures a live `Box3.setFromObject(model, true)` (the model must be
 * measured after load, at its default position/scale; a static parse of a
 * skinned GLB's accessors is bind-pose local data and does not reflect the
 * real on-screen extent) and hands the two Vector3-like endpoints here.
 *
 * Character.js never scales the physics capsule to match the model — the
 * capsule's RADIUS/HALF_HEIGHT are load-bearing tuning constants (autostep,
 * slope limits, groundStick — see tests/integration/autostep.test.js) and
 * must not move. Only the model scales to fit the capsule.
 */

/**
 * @param {{y: number}} boxMin measured model bounding-box minimum (model at scale 1, position 0)
 * @param {{y: number}} boxMax measured model bounding-box maximum
 * @param {number} capsuleHeight total capsule height (2 * halfHeight + 2 * radius)
 * @param {{ footDrop?: number, height?: number }} [options]
 *   `height`: how tall the fitted model stands, m; defaults to the capsule's
 *   height. The visitor is a 1.70 m figure in a 1.56 m capsule: its head rises
 *   above the capsule's top, and the soles still land on the capsule's bottom.
 *   `footDrop`: how far below the capsule's bottom the model's lowest point
 *   should land. The character controller never lets the capsule touch the
 *   floor; it holds it `controller.offset()` (0.01 m) above it. A model fitted
 *   to the capsule's bottom therefore hovers by exactly that skin: measured
 *   +0.95 cm idle, end to end with the real GLB and real Rapier. Passing the
 *   controller's offset here puts the soles on the floor instead.
 * @returns {{ scale: number, yOffset: number }} uniform scale to apply to the model,
 *   and the model's local y-position so its lowest point lands `footDrop` below
 *   the capsule's bottom (the capsule is centred on the object's origin).
 */
export function fitModelToCapsule(boxMin, boxMax, capsuleHeight, { footDrop = 0, height = capsuleHeight } = {}) {
  const rawHeight = boxMax.y - boxMin.y;
  if (!(rawHeight > 0)) {
    throw new Error(`fitModelToCapsule: non-positive measured height (${rawHeight})`);
  }
  if (!(capsuleHeight > 0)) {
    throw new Error(`fitModelToCapsule: non-positive capsule height (${capsuleHeight})`);
  }
  if (!(height > 0)) {
    throw new Error(`fitModelToCapsule: non-positive model height (${height})`);
  }
  if (!Number.isFinite(footDrop)) {
    throw new Error(`fitModelToCapsule: footDrop must be finite (${footDrop})`);
  }

  const scale = height / rawHeight;
  const capsuleBottom = -capsuleHeight / 2;
  // After scaling, the model's measured min.y becomes min.y * scale (scaling
  // is about the model's local origin). Solve for the yOffset that lands it
  // footDrop below the capsule's bottom:
  //   yOffset + boxMin.y * scale === capsuleBottom - footDrop.
  const yOffset = capsuleBottom - boxMin.y * scale - footDrop;

  return { scale, yOffset };
}
