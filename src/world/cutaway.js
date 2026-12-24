/**
 * The view of the building the front page shows: the whole museum from the south
 * west with its roof off. `scripts/cutaway.mjs` photographs it, the loading screen
 * shows the photograph, and the arrival starts from the same place, so entering is
 * one continuous shot. Change it and the pictures have to be made again.
 */
export const CUTAWAY = Object.freeze({
  target: Object.freeze({ x: 47, y: 0, z: -9 }),
  yaw: -0.72,
  pitch: 0.68,
  distance: 420,
  fov: 12.6,
});

/** What stands behind the building: the marigold the front page is painted in. */
export const GROUND = 0xffa51f;
