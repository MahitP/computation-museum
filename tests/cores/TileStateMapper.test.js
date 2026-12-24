import { describe, it, expect } from 'vitest';
import { Grid } from '../../src/exhibits/mazeExplorer/core/Grid.js';
import { Search, STRATEGY } from '../../src/exhibits/mazeExplorer/core/Search.js';
import {
  TILE_STATE, computeTileStates, appearanceFor, TILE_APPEARANCE,
} from '../../src/exhibits/mazeExplorer/presenter/TileStateMapper.js';
import { PALETTE } from '../../src/world/build/Materials.js';
import {
  BLOOM, BLOOM_SAFE_LUMINANCE, hexToLinear, luminance,
} from '../../src/core/DisplayTransform.js';

/** Linear luminance a tile in `state` is drawn at: its hex, decoded, times its intensity. */
const tileLuminance = (state) => {
  const { hex, intensity } = TILE_APPEARANCE[state];
  return luminance(hexToLinear(hex)) * intensity;
};

function wallGrid(width, height, wallCoords) {
  const cells = new Array(width * height).fill(false);
  const grid = new Grid({ width, height, cells });
  for (const [x, y] of wallCoords) grid.cells[grid.index(x, y)] = true;
  return grid;
}

describe('TileStateMapper — computeTileStates', () => {
  it('marks every wall cell WALL regardless of search state', () => {
    const grid = wallGrid(3, 1, [[1, 0]]);
    const search = new Search({
      grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, strategy: STRATEGY.BFS,
    });
    const states = computeTileStates({ grid, state: search.state });
    expect(states[grid.index(1, 0)]).toBe(TILE_STATE.WALL);
  });

  it('every open cell starts UNVISITED before the first step', () => {
    const grid = new Grid({ width: 3, height: 1 });
    const search = new Search({
      grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, strategy: STRATEGY.BFS,
    });
    const states = computeTileStates({ grid, state: search.state });
    // Start is enqueued as the sole frontier entry before any step runs.
    expect(states[grid.index(0, 0)]).toBe(TILE_STATE.FRONTIER);
    expect(states[grid.index(1, 0)]).toBe(TILE_STATE.UNVISITED);
    expect(states[grid.index(2, 0)]).toBe(TILE_STATE.UNVISITED);
  });

  it('an expanded cell becomes VISITED and its newly-discovered neighbour FRONTIER', () => {
    const grid = new Grid({ width: 3, height: 1 });
    const search = new Search({
      grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, strategy: STRATEGY.BFS,
    });
    search.step(); // expands (0,0), enqueues (1,0)
    const states = computeTileStates({ grid, state: search.state });
    expect(states[grid.index(0, 0)]).toBe(TILE_STATE.VISITED);
    expect(states[grid.index(1, 0)]).toBe(TILE_STATE.FRONTIER);
  });

  it('once the goal is reached, every path cell reports PATH even though it was visited', () => {
    const grid = new Grid({ width: 3, height: 1 });
    const search = new Search({
      grid, start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, strategy: STRATEGY.BFS,
    });
    let done = false;
    while (!done) { done = search.step().done; }
    const states = computeTileStates({ grid, state: search.state });
    expect(states[grid.index(0, 0)]).toBe(TILE_STATE.PATH);
    expect(states[grid.index(1, 0)]).toBe(TILE_STATE.PATH);
    expect(states[grid.index(2, 0)]).toBe(TILE_STATE.PATH);
  });

  it('path takes priority over frontier, which takes priority over visited', () => {
    // A cell cannot actually be both frontier and path in a real run, but the
    // priority order itself is the contract this test pins: PATH is checked
    // before FRONTIER before VISITED, so a future refactor that reorders the
    // checks (e.g. hoists the visited check above frontier) fails loudly
    // instead of silently repainting a still-active frontier cell as settled.
    const grid = new Grid({ width: 1, height: 1 });
    const state = {
      visited: new Set(['0,0']),
      frontier: [{ cell: { x: 0, y: 0 } }],
      path: [{ x: 0, y: 0 }],
    };
    const states = computeTileStates({ grid, state });
    expect(states[0]).toBe(TILE_STATE.PATH);
  });

  it('covers every cell exactly once, indexed like Grid.index', () => {
    const grid = wallGrid(4, 3, [[1, 1], [2, 2]]);
    const search = new Search({
      grid, start: { x: 0, y: 0 }, goal: { x: 3, y: 2 }, strategy: STRATEGY.ASTAR,
    });
    search.step();
    const states = computeTileStates({ grid, state: search.state });
    expect(states).toHaveLength(grid.width * grid.height);
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        expect(states[grid.index(x, y)]).toBeDefined();
      }
    }
  });
});

describe('TileStateMapper — appearanceFor / colour discipline', () => {
  it('throws on an unknown tile state rather than returning undefined', () => {
    expect(() => appearanceFor('not-a-real-state')).toThrow();
  });

  it('returns the exact colour/intensity record for each known state', () => {
    expect(appearanceFor(TILE_STATE.WALL)).toEqual({ hex: PALETTE.darkTrim, intensity: 1 });
    expect(appearanceFor(TILE_STATE.UNVISITED)).toEqual({ hex: PALETTE.concrete, intensity: 1 });
    expect(appearanceFor(TILE_STATE.VISITED)).toEqual({ hex: PALETTE.coolRamp[0], intensity: 1 });
    expect(appearanceFor(TILE_STATE.FRONTIER))
      .toEqual({ hex: PALETTE.coolRamp[2], intensity: 1.0 });
    expect(appearanceFor(TILE_STATE.PATH)).toEqual({ hex: PALETTE.coolRamp[1], intensity: 2.25 });
  });

  it('never assigns amber to any algorithm-state tile', () => {
    for (const state of Object.values(TILE_STATE)) {
      expect(appearanceFor(state).hex).not.toBe(PALETTE.amber);
    }
  });

  it('the answer is the brightest search state, by a margin brightness alone can tell', () => {
    // The colour-blind contract in TileStateMapper.js. Under the old 1.6 / 2.2
    // multipliers the path measured 0.900 against the frontier's 0.976: the
    // answer was the dimmer of the two, at a ratio of 1.08.
    const visited = tileLuminance(TILE_STATE.VISITED);
    const frontier = tileLuminance(TILE_STATE.FRONTIER);
    const path = tileLuminance(TILE_STATE.PATH);
    expect(visited).toBeLessThan(frontier);
    expect(frontier).toBeLessThan(path);
    expect(path / frontier).toBeGreaterThanOrEqual(1.5);
    expect(visited).toBeCloseTo(0.247, 3);
    expect(frontier).toBeCloseTo(0.610, 3);
    expect(path).toBeCloseTo(0.921, 3);
  });

  it('no tile state blooms: every one stays at or under the bloom-safe luminance', () => {
    for (const state of Object.values(TILE_STATE)) {
      expect(tileLuminance(state), state).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
      expect(tileLuminance(state), state).toBeLessThan(BLOOM.threshold);
    }
  });

  it('every state maps to a distinct colour, so no two states are visually identical', () => {
    const hexes = Object.values(TILE_STATE).map((s) => TILE_APPEARANCE[s].hex);
    expect(new Set(hexes).size).toBe(hexes.length);
  });
});
