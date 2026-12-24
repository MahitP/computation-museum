import { PALETTE } from '../../../world/build/Materials.js';

/**
 * Pure mapping from a Search core's state onto per-tile visual state — no
 * three.js, no DOM, easily unit-tested on its own. This is presenter logic,
 * not a core (it imports PALETTE), but it stays framework-agnostic so the
 * "which tile is which colour" question can be answered without spinning up
 * an InstancedMesh.
 *
 * Five mutually exclusive states cover the exhibit's whole thesis — wall,
 * unvisited, visited, frontier, final path — and none of them is amber
 * (reserved exclusively for interactive affordances per the museum's colour
 * discipline). Priority when a cell could match more than one bucket (e.g. a
 * path cell that is also technically still "visited"): path beats frontier
 * beats visited beats unvisited, so the strongest, most-recent signal always
 * wins the paint.
 */
export const TILE_STATE = {
  WALL: 'wall',
  UNVISITED: 'unvisited',
  VISITED: 'visited',
  FRONTIER: 'frontier',
  PATH: 'path',
};

/**
 * Colour + intensity per state. Wall and unvisited come from the existing
 * palette (dark concrete, the floor's own colour) with no boost — they are
 * inert background. Visited/frontier/path are the three reserved cool-ramp
 * values, distinguished from each other by BOTH hue (darkest -> mid ->
 * brightest ramp step) AND a rising linear luminance, so frontier reads as
 * "active" and path as the "sustained, brighter-than-anything-else" answer
 * even to a colour-blind visitor who can't rely on hue alone.
 *
 * The multipliers are chosen by the luminance they produce, not per hue.
 * They used to be FRONTIER coolRamp[2] x 1.6 and PATH coolRamp[1] x 2.2,
 * which looked like "path is boosted most" but measured the other way round:
 * linear luminance 0.976 for the frontier against 0.900 for the path, a
 * ratio of 1.08, so the answer was the dimmer of the two and the pair could
 * not be told apart by brightness at all (audit-6). Measured with
 * DisplayTransform's `luminance(hexToLinear(hex))`:
 *
 *   VISITED   coolRamp[0] x 1.0   L 0.247
 *   FRONTIER  coolRamp[2] x 1.0   L 0.610
 *   PATH      coolRamp[1] x 2.25  L 0.921   (1.51 x the frontier)
 *
 * 2.25 is as far as the path can go: BLOOM_SAFE_LUMINANCE is 0.95, and 2.3
 * would give 0.941 with too little margin for the next palette tweak. Nothing
 * here reaches the 1.05 bloom threshold, so no tile halos into its neighbour
 * across the 1.2 cm grout line. TileStateMapper.test.js pins the order.
 *
 * Intensity multiplies the base colour before it becomes an instance colour
 * (see MazeBoard.js). The tile material is MeshBasicMaterial and three reads
 * instance colours as linear, so the multiplier lands straight on the
 * luminance above; the output pass then maps every pixel in the scene alike.
 */
export const TILE_APPEARANCE = {
  [TILE_STATE.WALL]: { hex: PALETTE.darkTrim, intensity: 1 },
  [TILE_STATE.UNVISITED]: { hex: PALETTE.concrete, intensity: 1 },
  [TILE_STATE.VISITED]: { hex: PALETTE.coolRamp[0], intensity: 1 },
  [TILE_STATE.FRONTIER]: { hex: PALETTE.coolRamp[2], intensity: 1.0 },
  [TILE_STATE.PATH]: { hex: PALETTE.coolRamp[1], intensity: 2.25 },
};

function cellKey(x, y) { return `${x},${y}`; }

/**
 * `grid` is a Search-compatible Grid (width/height/isWall). `state` is a
 * Search core's `.state` getter output — `visited` (Set of "x,y" keys, per
 * Search.js), `frontier` (array of `{ cell }`), `path` (array of `{x,y}`,
 * populated only once the search is done and a path was found).
 *
 * Returns a flat array of TILE_STATE values, one per cell, indexed exactly
 * like Grid.index(x, y) — so a caller can walk it in the same order it
 * builds instance transforms.
 */
export function computeTileStates({ grid, state }) {
  const pathKeys = new Set((state.path ?? []).map((c) => cellKey(c.x, c.y)));
  const frontierKeys = new Set((state.frontier ?? []).map((n) => cellKey(n.cell.x, n.cell.y)));
  const visited = state.visited ?? new Set();

  const result = new Array(grid.width * grid.height);
  for (let y = 0; y < grid.height; y += 1) {
    for (let x = 0; x < grid.width; x += 1) {
      const idx = grid.index(x, y);
      if (grid.isWall(x, y)) { result[idx] = TILE_STATE.WALL; continue; }

      const key = cellKey(x, y);
      if (pathKeys.has(key)) result[idx] = TILE_STATE.PATH;
      else if (frontierKeys.has(key)) result[idx] = TILE_STATE.FRONTIER;
      else if (visited.has(key)) result[idx] = TILE_STATE.VISITED;
      else result[idx] = TILE_STATE.UNVISITED;
    }
  }
  return result;
}

/** The appearance record for one tile state — colour hex plus intensity multiplier. */
export function appearanceFor(tileState) {
  const appearance = TILE_APPEARANCE[tileState];
  if (!appearance) throw new Error(`appearanceFor: unknown tile state "${tileState}"`);
  return appearance;
}
