import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { blockWidth, wrapRowsMono } from '../../src/ui3d/TextMetrics.js';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';
import { ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';
import { Board } from '../../src/exhibits/game2048/core/Board.js';
import { tileSrgb } from '../../src/exhibits/game2048/presenter/TileAppearance.js';

/**
 * 2048 built for real (presenter, Board core, the Exhibit base, real Rapier),
 * in the south alcove pose Algorithms.js gives it (facing -1). troika's `sync`
 * is stubbed: it would fetch the font in a worker. Text layout is measured
 * with TextMetrics, troika's own wrap rules over JetBrains Mono's advance.
 */

let Game2048Exhibit;
let SEED_STRIDE;
let GameBoard;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ Game2048Exhibit, SEED_STRIDE } = await import('../../src/exhibits/game2048/presenter/Game2048Exhibit.js'));
  GameBoard = await import('../../src/exhibits/game2048/presenter/GameBoard.js');
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

const AT = { x: 1.6, y: 0, z: -8.2 };

async function built({ reduced = false } = {}) {
  const exhibit = new Game2048Exhibit({ position: { ...AT }, facing: -1 });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const press = (e, ...keys) => e.onIntent({ text: keys, backspaces: 0, submitPressed: false });

describe('Game2048Exhibit — footprint and approach', () => {
  it('tags the pedestal and the backboard, and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['game-2048:pedestal', 'game-2048:backboard']);
    const [pedestal] = apparatus;
    expect(pedestal.size.x).toBeCloseTo(0.92, 6);
    expect(pedestal.size.y).toBeCloseTo(0.81, 6);
    expect(pedestal.size.z).toBeCloseTo(1.2, 6);
    expect(e.footprintClearance()).toEqual([]);
    expect(e.registerColliders()).toHaveLength(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('asks for E from the floor and names WASD once docked, on a plate that fits both', async () => {
    const e = await built();
    expect(e.prompt).toBe('PLAY  [E]');
    expect(e.dockedPrompt).toBe('PLAY  [WASD]');
    const width = e.plate._geometry.parameters.width;
    for (const label of [e.prompt, e.dockedPrompt]) {
      expect(blockWidth(label, { size: TYPE_SCALE.caption, letterSpacing: 0.14 }), label).toBeLessThan(width - 0.05);
    }
    // Seated in its brass strip on the pedestal front: back in the recess, face behind the bezel.
    // Measured in the exhibit's own frame: this one stands turned round.
    const toLocal = e.group.matrixWorld.clone().invert();
    const box = (o) => new THREE.Box3().setFromObject(o).applyMatrix4(toLocal);
    const plate = box(e.plate.group.children[0]);
    const seat = box(e.group.getObjectByName('engageBezel'));
    expect(plate.min.z).toBeLessThan(e.board.consoleFrontZ);
    expect(plate.max.z).toBeLessThan(seat.max.z);
    e.onEngage();
    expect(e.plate._label).toBe('PLAY  [WASD]');
    e.onRelease();
    expect(e.plate._label).toBe('PLAY  [E]');
  });

  it('stops the plate breathing for a reduced-motion visitor', async () => {
    const e = await built({ reduced: true });
    e.setProximate(true);
    const seen = new Set();
    for (let i = 0; i < 240; i += 1) {
      e.tick(1 / 60, { docked: false });
      if (i > 120) seen.add(e.plate._material.emissiveIntensity.toFixed(4));
    }
    expect([...seen]).toEqual([ENGAGE_PEAK_EMISSIVE.toFixed(4)]);
  });
});

describe('Game2048Exhibit — moves and resets', () => {
  it('counts a move only when something slid', async () => {
    const e = await built();
    // The same game, played on a bare core: ten lefts, most of them against the wall.
    const ref = new Board({ size: 4, seed: 7 });
    let real = 0;
    for (let i = 0; i < 10; i += 1) if (ref.step('left').events[0]?.moved) real += 1;
    expect(real).toBeLessThan(10);
    press(e, ...'aaaaaaaaaa');
    expect(e._moves).toBe(real);
    expect(e.board._countersText.text.split('\n')[1]).toBe(`MOVES ${String(real).padStart(5)}`);
  });

  it('deals a new game on each reset, the same one for the same reset', async () => {
    const a = await built();
    const b = await built();
    const opening = (e) => JSON.stringify(e.core.state.grid);
    const deals = [opening(a)];
    for (let i = 0; i < 3; i += 1) { press(a, 'r'); deals.push(opening(a)); }
    expect(new Set(deals).size).toBe(4); // audit-6: seed 7 every time, one game
    for (let i = 0; i < 3; i += 1) press(b, 'r');
    expect(opening(b)).toBe(deals[3]);
    expect(a.core.seed).toBe(7 + 3 * SEED_STRIDE);
    expect(a._moves).toBe(0);
  });

  it('reads the core state once per move', async () => {
    const e = await built();
    const getter = vi.spyOn(e.core, 'state', 'get');
    press(e, 'd');
    expect(getter).toHaveBeenCalledTimes(1);
    getter.mockRestore();
  });

  it('re-typesets only the numerals a move changed', async () => {
    const e = await built();
    const sync = vi.mocked(Text.prototype.sync);
    const numerals = new Set(e.board._tileTexts);
    sync.mockClear();
    e.board.sync(e.core.state); // same board: nothing to send
    expect(sync.mock.contexts.filter((t) => numerals.has(t))).toHaveLength(0);
    press(e, 'd');
    const changed = sync.mock.contexts.filter((t) => numerals.has(t)).length;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(16);
  });
});

describe('GameBoard — the backboard text', () => {
  const body = TYPE_SCALE.body;
  const row = (size) => size * 1.45; // createText's lineHeight

  it('sets the counters as two rows that each fit the backboard, up to five digits', () => {
    const width = 4 * GameBoard.CELL - 0.06; // halfX * 2 - 0.06 = 0.62 m
    for (const [score, moves] of [[0, 0], [20480, 99999], [99999, 12345]]) {
      const lines = GameBoard.counterLines({ score, moves });
      expect(lines).toHaveLength(2);
      for (const line of lines) {
        expect(blockWidth(line, { size: body }), line).toBeLessThanOrEqual(width);
        expect(wrapRowsMono(line, width, body), line).toBe(1);
      }
      // Right-aligned digits: both rows the same length.
      expect(lines[0].length).toBe(lines[1].length);
    }
    // audit-6: the old one-line format always wrapped.
    expect(wrapRowsMono('SCORE 0   MOVES 0', width, body)).toBe(2);
  });

  it('leaves clear bands between subtitle, counters and status', async () => {
    const e = await built();
    const b = e.board;
    const subtitleBottom = b.backboardTopY - 0.27 - row(TYPE_SCALE.caption);
    const countersTop = b.backboardTopY - GameBoard.COUNTERS_TOP_BELOW_BACKBOARD;
    const countersBottom = countersTop - 2 * row(body);
    const statusTop = GameBoard.TABLE_TOP_Y + 0.08 + row(body);
    expect(subtitleBottom - countersTop).toBeGreaterThan(0.02);
    expect(countersBottom - statusTop).toBeGreaterThan(0.02);
    expect(b._countersText.position.y).toBeCloseTo(countersTop, 6);
  });

  it('draws each tile in the sRGB colour its numeral was chosen against', async () => {
    const e = await built();
    const { grid } = e.core.state;
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const shown = e.board._tiles[r * 4 + c].material.color.clone().convertLinearToSRGB();
        const expected = tileSrgb(grid[r][c]);
        expect(shown.r).toBeCloseTo(expected[0], 4);
        expect(shown.g).toBeCloseTo(expected[1], 4);
        expect(shown.b).toBeCloseTo(expected[2], 4);
      }
    }
  });

  it('stands the legend on the dark console strip', async () => {
    const e = await built();
    const b = e.board;
    const lip = b.group.children.find((n) => n.name === 'controlLip');
    expect(lip.material).toBe(e.ctx.materials.get('darkTrim'));
    const box = lip.geometry.parameters;
    const [zMin, zMax] = [lip.position.z - box.depth / 2, lip.position.z + box.depth / 2];
    const half = (TYPE_SCALE.caption * 1.45) / 2; // a flat caption row's extent in z
    const { z } = b._legend.group.position;
    expect(z - half).toBeGreaterThanOrEqual(zMin);
    expect(z + half).toBeLessThanOrEqual(zMax);
    // The tiles stay on the aluminium.
    const tileFront = Math.max(...b._tiles.map((t) => t.position.z)) + 0.15 / 2;
    expect(tileFront).toBeLessThanOrEqual(zMin);
  });

  it('disposes what it made', async () => {
    const e = await built();
    const owned = [e.board._resetMaterial, e.board._tiles[0].material];
    const spies = owned.map((m) => vi.spyOn(m, 'dispose'));
    e.dispose();
    for (const spy of spies) expect(spy).toHaveBeenCalled();
  });
});
