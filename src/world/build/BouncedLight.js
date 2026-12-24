import * as THREE from 'three';

/**
 * The light a painted wall throws back onto the floor or the ceiling, worked out
 * once when the room is built.
 *
 * The hemisphere light knows nothing about paint: a marigold wall beside a grey
 * floor left the floor grey. In a real room the wall is a second, coloured light.
 * Each point of the plane adds up what every patch of the wall sends it (the
 * ordinary patch-to-point form factor), and the result is a small map the renderer
 * reads as light rather than as colour.
 *
 * shortcut: one bounce, from painted walls only, and doors count as wall. A real
 * lightmapper is worth it if a room ever needs light around a corner.
 */

/** Map texels per metre: the light is soft, and the filter smooths the rest. */
const PX_PER_M = 2;
/** A patch's edge, metres. */
const PATCH = 1;
/** Light falling on a wall, in the renderer's units (LightRig's ambient times its gain). */
export const WALL_LIGHT = 3.4;

/**
 * The share of a painted wall's light reaching the point (x, z) of a floor, 0 to
 * 0.5. The wall runs `length` along `a`, is `height` tall, and stands `d` away.
 */
export function wallToFloor({ a, d, length, height }) {
  const n = Math.max(1, Math.round(length / PATCH));
  const m = Math.max(1, Math.round(height / PATCH));
  const area = (length / n) * (height / m);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const da = -length / 2 + ((i + 0.5) * length) / n - a;
    for (let j = 0; j < m; j += 1) {
      const y = ((j + 0.5) * height) / m;
      const r2 = da * da + y * y + d * d;
      sum += (y * d * area) / (Math.PI * r2 * r2);
    }
  }
  return Math.min(0.5, sum);
}

/**
 * RGBA bytes over a room's plan, row 0 south and column 0 west, so an unflipped
 * texture lies on the room under RoomBuilder's `planFieldTransform`.
 * `paint` is `{ north | south | east | west: colour }`.
 */
export function bounceField({ size, paint }) {
  const width = Math.max(2, Math.round(size.x * PX_PER_M));
  const height = Math.max(2, Math.round(size.z * PX_PER_M));
  const data = new Uint8Array(width * height * 4);
  const walls = Object.entries(paint).map(([wall, colour]) => ({ wall, colour: new THREE.Color(colour) }));
  for (let row = 0; row < height; row += 1) {
    const z = (0.5 - (row + 0.5) / height) * size.z;
    for (let col = 0; col < width; col += 1) {
      const x = ((col + 0.5) / width - 0.5) * size.x;
      const at = (row * width + col) * 4;
      let [r, g, b] = [0, 0, 0];
      for (const { wall, colour } of walls) {
        const alongX = wall === 'north' || wall === 'south';
        const d = { north: size.z / 2 + z, south: size.z / 2 - z, west: size.x / 2 + x, east: size.x / 2 - x }[wall];
        const f = wallToFloor({ a: alongX ? x : z, d, length: alongX ? size.x : size.z, height: size.y });
        r += colour.r * f;
        g += colour.g * f;
        b += colour.b * f;
      }
      data[at] = Math.min(255, r * 255);
      data[at + 1] = Math.min(255, g * 255);
      data[at + 2] = Math.min(255, b * 255);
      data[at + 3] = 255;
    }
  }
  return { width, height, data };
}

/** `bounceField` as a texture, linear light, laid on the plan by `transform`. */
export function bounceTexture({ size, paint }, { repeat, offset }) {
  const { width, height, data } = bounceField({ size, paint });
  const texture = new THREE.DataTexture(data, width, height);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.repeat.set(...repeat);
  texture.offset.set(...offset);
  texture.needsUpdate = true;
  return texture;
}
