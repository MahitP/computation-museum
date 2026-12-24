import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';
import { kitCacheSize } from '../../src/world/build/Kit.js';
import { allPositions, positionOf, reachable } from '../../src/exhibits/ticTacToe/core/Positions.js';
import { Board } from '../../src/exhibits/ticTacToe/core/Board.js';
import { EveryGame, drumLayout } from '../../src/world/installations/EveryGame.js';
import { SearchFloor, wallHeight } from '../../src/world/installations/SearchFloor.js';
import { BucketWall, filledTable } from '../../src/world/installations/BucketWall.js';
import { HangingTree, planTree } from '../../src/world/installations/HangingTree.js';
import { bounceField, wallToFloor } from '../../src/world/build/BouncedLight.js';

let sync;
beforeAll(() => { sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stub() { return this; }); });
afterAll(() => { sync.mockRestore(); });

const materials = { get: () => new THREE.MeshBasicMaterial() };
const run = (thing, seconds, state = {}) => { for (let i = 0; i < seconds * 60; i += 1) thing.tick(1 / 60, state); };

describe('every position of tic-tac-toe', () => {
  const positions = allPositions();

  it('is all 5,478 of them, 958 finished', () => {
    expect(positions).toHaveLength(5478);
    const ended = (o) => positions.filter((p) => p.outcome === o).length;
    expect([ended('x'), ended('o'), ended('draw')]).toEqual([626, 316, 16]);
    expect(positions.every((p, i) => i === 0 || p.played >= positions[i - 1].played)).toBe(true);
  });

  it('rules positions out as a game goes on, and never brings one back', () => {
    expect(reachable(positions, 0).reduce((a, b) => a + b, 0)).toBe(5478);
    const board = new Board();
    let before = reachable(positions, 0);
    for (const move of [4, 0, 8, 2]) {
      board.play(move);
      const now = reachable(positions, positionOf(positions, board.cells));
      expect(now.every((v, i) => v <= before[i])).toBe(true);
      expect(now.reduce((a, b) => a + b, 0)).toBeLessThan(before.reduce((a, b) => a + b, 0));
      before = now;
    }
  });

  it('gives every one a place on the drum', () => {
    const counts = [];
    for (const p of positions) counts[p.played] = (counts[p.played] ?? 0) + 1;
    const places = drumLayout(counts);
    expect(places).toHaveLength(5478);
    expect(new Set(places.map((p) => `${p.y.toFixed(4)} ${p.angle.toFixed(4)}`)).size).toBe(5478);
  });

  it('hangs a game that plays itself, and gives way to the visitor\'s', () => {
    const exhibit = { engaged: false, core: new Board() };
    const drum = new EveryGame({ position: { x: 0, y: 6, z: 0 }, ceiling: 8, exhibit, materials, motion: null });
    run(drum, 8);
    expect(drum._board.legalMoves().length).toBeLessThan(9);
    exhibit.core.play(4);
    exhibit.engaged = true;
    run(drum, 3);
    const want = reachable(drum.positions, positionOf(drum.positions, exhibit.core.cells));
    expect(Array.from(drum._now)).toEqual(Array.from(want));
    drum.dispose();
  });
});

describe('the floor that searches', () => {
  const floor = (motion = null) => new SearchFloor({ position: { x: 10, y: 0, z: -5 }, size: { x: 15.5, z: 13.5 }, motion });

  it('finds the visitor wherever they stand', () => {
    const f = floor();
    for (const visitor of [{ x: 4, z: -10 }, { x: 16, z: 0 }]) {
      f.tick(1 / 60, { visitor });
      f._begin();
      run(f, 7, { visitor });
      const here = f.squareAt({ x: visitor.x - 10, z: visitor.z + 5 });
      expect(f.search.goal).toEqual(here);
    }
    f.dispose();
  });

  it('lies flat near the visitor and where it was told to, and stands elsewhere', () => {
    expect([wallHeight(0), wallHeight(1.7)]).toEqual([0, 0]);
    expect(wallHeight(3)).toBeGreaterThan(0);
    const f = floor();
    f.keepFlat({ min: { x: 2, z: -12 }, max: { x: 6, z: 2 } });
    run(f, 2, { visitor: { x: 10, z: -5 } });
    let stood = 0;
    for (let i = 0; i < f.flat.length; i += 1) {
      const { x, z } = f.centre(i);
      if (f.flat[i] || Math.hypot(x, z) < 1.7) expect(f._heights[i]).toBeLessThan(0.01);
      if (f._heights[i] > 0.5) stood += 1;
    }
    expect(stood).toBeGreaterThan(20);
    f.dispose();
  });

  it('raises nothing under reduced motion', () => {
    const f = floor({ reduced: true });
    run(f, 1, { visitor: { x: 10, z: -5 } });
    expect(Math.max(...f._heights)).toBe(0);
    f.dispose();
  });
});

describe('the wall of drawers', () => {
  it('is the Spell Checker\'s own table, and opens the drawer the word is really in', () => {
    const { table, words } = filledTable();
    expect([table.buckets, table.size]).toEqual([157, words.length]);
    const wall = new BucketWall({ position: { x: 0, y: 6, z: 0 }, motion: null });
    run(wall, 1);
    expect(table.chainAt(wall._open)).toContain(wall.word.text);
    expect(wall._out[wall._open]).toBe(Math.max(...wall._out));
    wall.dispose();
  });
});

describe('the hanging tree', () => {
  const make = (exhibit, motion = null) => new HangingTree({ position: { x: 0, y: 3, z: 0 }, ceiling: 9.6, exhibit, materials, motion });

  it('refuses what has no answer, or is too big to hang', () => {
    for (const bad of ['', '2 +', '4 / 0', Array(9).fill('1').join('+')]) expect(planTree(bad), bad).toBeNull();
    expect(planTree('12 + 7 * (3 - 1)').steps.map((s) => s.value)).toEqual(['2', '14', '26']);
  });

  it('works its sum out to the top, then hangs the next one the terminal answered', () => {
    const exhibit = { answered: null };
    const tree = make(exhibit);
    run(tree, 4.5);
    expect(tree.nodes[0].faces[0].text).toBe('26');
    exhibit.answered = '6 * 7';
    run(tree, 6);
    expect(tree.nodes[0].faces[0].text).toBe('42');
    expect(tree.nodes.filter((n) => n.body.visible)).toHaveLength(3);
    tree.dispose();
  });

  it('gives back every text and shared part', () => {
    const [texts, kit] = [allDiegeticTexts().size, kitCacheSize()];
    const tree = make({ answered: null });
    const wall = new BucketWall({ position: { x: 0, y: 6, z: 0 }, motion: null });
    tree.dispose();
    wall.dispose();
    expect([allDiegeticTexts().size, kitCacheSize()]).toEqual([texts, kit]);
  });
});

describe('light off a painted wall', () => {
  it('is strongest beside the wall, never more than half of it, and takes its colour', () => {
    const f = (d) => wallToFloor({ a: 0, d, length: 14, height: 6 });
    expect(f(1)).toBeGreaterThan(f(4));
    expect(f(4)).toBeGreaterThan(f(12));
    expect(f(0.3)).toBeLessThanOrEqual(0.5);
    const { width, height, data } = bounceField({ size: { x: 16, y: 6, z: 14 }, paint: { north: 0xffa51f } });
    // Row 0 is the south edge, so the last row is the one at the wall.
    const near = ((height - 1) * width + width / 2) * 4;
    expect(data[near]).toBeGreaterThan(data[(width / 2) * 4]);
    expect(data[near]).toBeGreaterThan(data[near + 2] * 4);
  });
});
