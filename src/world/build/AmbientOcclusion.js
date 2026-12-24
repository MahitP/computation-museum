/**
 * Baked ambient occlusion for the architecture, as data.
 *
 * The hemisphere light and the environment ignore occlusion, so a wall base, a
 * room corner and the back of an alcove all received the same ambient light as
 * open floor. On LOW, where there are no shadows at all, that left the alcoves
 * with no recess read whatever their depth. In three r185 a `MeshStandardMaterial`
 * `aoMap` attenuates only indirect light (hemisphere plus IBL), which is exactly
 * the term that leaks, so a baked map fixes it on every tier at the cost of one
 * texture sample.
 *
 * Three fields, all multiplicative, 1 meaning unoccluded:
 * - `floorOcclusion`: per room, darkening within `WALL_RADIUS` of each solid
 *   wall and fading out across door and alcove openings.
 * - `wallOcclusionColumn`: a vertical ramp, darker at the base and under the
 *   ceiling, mapped onto every wall by height.
 * - `alcoveOcclusionColumn`: the alcove shell, uniformly darker than the hall
 *   and darker still at its floor.
 *
 * Pure: returns numbers. `SurfaceTextures` paints them onto canvases.
 */

export const AO = Object.freeze({
  /** Occlusion right at a solid wall's base: 1 - 0.38 leaves 0.62 of the ambient. */
  WALL_STRENGTH: 0.38,
  /** Distance from the wall face over which that darkening fades out, in metres. */
  WALL_RADIUS: 0.6,
  /** How far inside an opening, from its jamb, the wall's darkening takes to vanish. */
  JAMB_SOFT: 0.3,
  /** Wall-base darkening, and the height it fades over. */
  BASE: 0.32,
  BASE_H: 0.45,
  /** Darkening where the wall meets the ceiling, and the drop it fades over. */
  CEIL: 0.18,
  CEIL_H: 0.35,
  /** The alcove shell's overall level, and its floor-level darkening. */
  ALCOVE_SHELL: 0.85,
  ALCOVE_BASE: 0.6,
  ALCOVE_BASE_H: 0.5,
  /** Floor map resolution: 10 px per metre, capped so a big room stays cheap. */
  PX_PER_M: 10,
  MAX_PX: 256,
  /**
   * How far a wall's face sits inside the room's footprint. RoomBuilder centres
   * its 0.35 m walls on the footprint edge, and the floor box spans the whole
   * footprint, so the visible floor starts 0.175 m in. Measuring from the face
   * puts the full `WALL_STRENGTH` where floor meets wall, instead of losing the
   * darkest band under the wall itself.
   */
  WALL_INSET: 0.175,
});

/** GLSL-style smoothstep. */
export function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Merged opening spans per wall, as `[start, end]` along the wall, in the same
 * convention as RoomBuilder's `wallSegments`: north and south walls measure from
 * their west end, east and west walls from their north end.
 */
function openingSpans(openings, wall, length) {
  const spans = openings
    .filter((o) => o.wall === wall && o.width > 0)
    .map((o) => [Math.max(0, o.offset), Math.min(length, o.offset + o.width)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged;
}

/**
 * How much of a wall's darkening survives at `along` (metres from the wall's
 * start): 1 against solid wall, ramping to 0 across `JAMB_SOFT` inside an opening.
 */
function solidity(spans, along) {
  for (const [start, end] of spans) {
    if (along > start && along < end) {
      const intoOpening = Math.min(along - start, end - along);
      return 1 - smoothstep(0, AO.JAMB_SOFT, intoOpening);
    }
  }
  return 1;
}

/**
 * Prepare a room for point queries. `size` is the room footprint `{x, z}` in
 * metres; `openings` uses RoomBuilder's `{wall, offset, width}` shape.
 */
function floorWalls({ size, openings = [], inset = AO.WALL_INSET }) {
  const hx = size.x / 2;
  const hz = size.z / 2;
  const spans = {
    north: openingSpans(openings, 'north', size.x),
    south: openingSpans(openings, 'south', size.x),
    west: openingSpans(openings, 'west', size.z),
    east: openingSpans(openings, 'east', size.z),
  };
  return { hx, hz, spans, inset };
}

function occlusionFromWalls({ hx, hz, spans, inset }, x, z) {
  const wall = (distanceFromEdge, span, along) => {
    const d = Math.max(0, distanceFromEdge - inset);
    return AO.WALL_STRENGTH * (1 - smoothstep(0, AO.WALL_RADIUS, d)) * solidity(span, along);
  };
  // Product, not sum: two walls meeting at a corner compound, so corners come
  // out darker than either wall alone without a separate corner term.
  return (1 - wall(z + hz, spans.north, x + hx))
    * (1 - wall(hz - z, spans.south, x + hx))
    * (1 - wall(x + hx, spans.west, z + hz))
    * (1 - wall(hx - x, spans.east, z + hz));
}

/**
 * Floor occlusion at one point `(x, z)` in the room's local frame (origin at the
 * footprint centre, -z north, +x east).
 */
export function floorOcclusionAt(x, z, room) {
  return occlusionFromWalls(floorWalls(room), x, z);
}

/**
 * The floor occlusion field for a whole room, sampled at pixel centres.
 *
 * Row 0 is the north edge (z = -size.z/2) and column 0 the west edge, so the
 * field reads like a plan drawing. Width and height follow the room's aspect at
 * `pxPerM`, each capped at `maxPx`.
 *
 * `inset` is how far each wall's face stands inside the footprint: half the
 * wall's thickness, since walls are centred on the footprint edge. The default
 * is a room's 0.35 m wall; an alcove's 0.25 m shell is 0.125.
 */
export function floorOcclusion({
  size, openings = [], pxPerM = AO.PX_PER_M, maxPx = AO.MAX_PX, inset = AO.WALL_INSET,
}) {
  const width = Math.max(1, Math.min(maxPx, Math.round(size.x * pxPerM)));
  const height = Math.max(1, Math.min(maxPx, Math.round(size.z * pxPerM)));
  const walls = floorWalls({ size, openings, inset });
  const data = new Float32Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const z = ((row + 0.5) / height - 0.5) * size.z;
    for (let col = 0; col < width; col += 1) {
      const x = ((col + 0.5) / width - 0.5) * size.x;
      data[row * width + col] = occlusionFromWalls(walls, x, z);
    }
  }
  return { width, height, data };
}

/** Wall occlusion at height `y` on a wall `height` metres tall. */
export function wallOcclusionAt(y, height) {
  return 1
    - AO.BASE * (1 - smoothstep(0, AO.BASE_H, y))
    - AO.CEIL * (1 - smoothstep(0, AO.CEIL_H, height - y));
}

/**
 * A 1-pixel-wide vertical ramp for a wall `height` metres tall. Index 0 is the
 * top, matching a canvas, which three uploads with `flipY` so row 0 lands at
 * v = 1, the top of the wall.
 */
export function wallOcclusionColumn({ height, px = 128 }) {
  const data = new Float32Array(px);
  for (let i = 0; i < px; i += 1) data[i] = wallOcclusionAt(height * (1 - (i + 0.5) / px), height);
  return { width: 1, height: px, data };
}

/** Alcove shell occlusion at height `y`: `ALCOVE_SHELL` overall, `ALCOVE_BASE` at the floor. */
export function alcoveOcclusionAt(y) {
  const floorShare = 1 - smoothstep(0, AO.ALCOVE_BASE_H, y);
  return AO.ALCOVE_SHELL * (1 - (1 - AO.ALCOVE_BASE / AO.ALCOVE_SHELL) * floorShare);
}

/**
 * The shared alcove-shell ramp over `spanM` metres of height, index 0 at the top.
 * One ramp serves every alcove: they differ in width and depth, not in how the
 * recess darkens toward its floor.
 */
export function alcoveOcclusionColumn({ px = 64, spanM = 6 } = {}) {
  const data = new Float32Array(px);
  for (let i = 0; i < px; i += 1) data[i] = alcoveOcclusionAt(spanM * (1 - (i + 0.5) / px));
  return { width: 1, height: px, data };
}

/**
 * A field as RGBA bytes, grey in every colour channel and opaque. three's aoMap
 * reads the red channel; filling all three keeps the canvas inspectable.
 */
export function toGreyRGBA({ width, height, data }) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const v = Math.round(Math.min(1, Math.max(0, data[i])) * 255);
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}
