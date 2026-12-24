import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Drum } from '../../src/exhibits/musicBox/presenter/Drum.js';

/**
 * The drum's claim is that it is the mechanism, not an animation of one: a pin
 * reaches the comb exactly when its step is due. That is a statement about a
 * rotation sign and an angle offset, and getting either wrong leaves a drum that
 * still turns convincingly while meaning nothing — the failure a screenshot
 * cannot catch.
 */
const STEPS = 16;
const TRACKS = 4;

/** Rotates a pin's local offset by the rotor's X rotation, returning world-ish y. */
function pinHeights(drum) {
  const theta = drum._rotor.rotation.x;
  const m = new THREE.Matrix4();
  const out = [];
  for (let i = 0; i < drum.pins.count; i += 1) {
    drum.pins.getMatrixAt(i, m);
    const ly = m.elements[13];
    const lz = m.elements[14];
    out.push({ index: i, y: ly * Math.cos(theta) - lz * Math.sin(theta) });
  }
  return out;
}

/** Active cells in the order `setPattern` emits pins, so index maps back to a step. */
function pinOrder(cells) {
  const order = [];
  for (let track = 0; track < cells.length; track += 1) {
    for (let step = 0; step < cells[track].length; step += 1) {
      if (cells[track][step] === 1) order.push({ step, track });
    }
  }
  return order;
}

const emptyCells = () => Array.from({ length: TRACKS }, () => new Array(STEPS).fill(0));

describe('Drum — pins arrive at the comb on their own step', () => {
  it('places one pin per active cell and none for empty ones', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    expect(drum.pins.count).toBe(0);

    const cells = emptyCells();
    cells[0][0] = 1; cells[0][4] = 1; cells[2][6] = 1;
    drum.setPattern(cells);
    expect(drum.pins.count).toBe(3);
    drum.dispose();
  });

  it('puts the pin for step s at the top of the drum at phase s/steps', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    const cells = emptyCells();
    for (const step of [0, 3, 7, 11, 15]) cells[1][step] = 1;
    drum.setPattern(cells);
    const order = pinOrder(cells);

    for (const target of [0, 3, 7, 11, 15]) {
      drum.setPhase(target / STEPS);
      const heights = pinHeights(drum);
      const top = heights.reduce((a, b) => (b.y > a.y ? b : a));
      // The topmost pin must be the one whose step is due, and it must be at the
      // full radius — genuinely at the comb, not merely nearest to it.
      expect(order[top.index].step, `phase ${target}/16`).toBe(target);
      expect(top.y).toBeCloseTo(0.2, 6);
    }
    drum.dispose();
  });

  it('turns exactly one revolution per loop', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    drum.setPhase(0);
    const atZero = drum._rotor.rotation.x;
    drum.setPhase(1);
    expect(Math.abs(drum._rotor.rotation.x - atZero)).toBeCloseTo(Math.PI * 2, 9);
    drum.dispose();
  });

  it('turns in the direction that carries later steps toward the comb', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    const cells = emptyCells();
    cells[0][4] = 1;
    drum.setPattern(cells);
    // Approaching step 4, the pin should be rising; past it, falling.
    const before = pinHeights((drum.setPhase(3 / STEPS), drum))[0].y;
    const at = pinHeights((drum.setPhase(4 / STEPS), drum))[0].y;
    const after = pinHeights((drum.setPhase(5 / STEPS), drum))[0].y;
    expect(at).toBeGreaterThan(before);
    expect(at).toBeGreaterThan(after);
    drum.dispose();
  });

  it('rebuilds pins only when the pattern changes', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    const cells = emptyCells();
    cells[0][0] = 1;
    drum.setPattern(cells);
    // `needsUpdate` on a BufferAttribute is write-only — reading it yields
    // undefined — so the observable signal is `version`, which it increments.
    const afterFirst = drum.pins.instanceMatrix.version;
    drum.setPattern(cells.map((row) => [...row]));
    // Same content, fresh arrays: the signature must recognise it as unchanged.
    expect(drum.pins.instanceMatrix.version).toBe(afterFirst);
    cells[0][1] = 1;
    drum.setPattern(cells);
    expect(drum.pins.instanceMatrix.version).toBeGreaterThan(afterFirst);
    drum.dispose();
  });

  it('has one comb tooth per track, and a strike decays', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    expect(drum.teeth).toHaveLength(TRACKS);
    drum.strike(2);
    expect(drum.teeth[2].flash).toBe(1);
    drum.tick(0.1);
    expect(drum.teeth[2].flash).toBeLessThan(1);
    drum.tick(10);
    expect(drum.teeth[2].flash).toBe(0);
    expect(drum.teeth[2].material.emissiveIntensity).toBe(0);
    drum.dispose();
  });

  it('ignores a strike on a track it does not have', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    expect(() => drum.strike(99)).not.toThrow();
    drum.dispose();
  });
});

describe('StepGrid — the cursor is not amber alone', () => {
  it('stands the cursor cell proud of the grid, and only that cell', async () => {
    const { StepGrid, CURSOR_RELIEF } = await import('../../src/exhibits/musicBox/presenter/StepGrid.js');
    const grid = new StepGrid({ steps: 16, tracks: 4 });
    const cells = Array.from({ length: 4 }, () => new Array(16).fill(0));

    const zAt = (index) => {
      const m = new THREE.Matrix4();
      grid.mesh.getMatrixAt(index, m);
      return m.elements[14];
    };

    grid.update({ cells, playStep: 0, cursor: { step: 3, track: 1 } });
    const cursorIndex = 1 * 16 + 3;
    // Amber's luminance sits inside the cool ramp's band, so colour alone cannot
    // mark the cursor for a colour-blind visitor. Relief is the second cue.
    // 6 places, not 9: instanceMatrix is a Float32Array, so 0.028 stores as
    // 0.028000000864 and a tighter tolerance would be stricter than the storage.
    expect(zAt(cursorIndex)).toBeCloseTo(CURSOR_RELIEF, 6);
    expect(zAt(cursorIndex + 1)).toBe(0);
    expect(CURSOR_RELIEF).toBeGreaterThan(0);

    // Moving the cursor must flatten the cell it left.
    grid.update({ cells, playStep: 0, cursor: { step: 4, track: 1 } });
    expect(zAt(cursorIndex)).toBe(0);
    expect(zAt(cursorIndex + 1)).toBeCloseTo(CURSOR_RELIEF, 6);

    grid.dispose();
  });
});

describe('Drum — a grid version instead of a signature string', () => {
  const empty = () => Array.from({ length: TRACKS }, () => new Array(STEPS).fill(0));

  it('skips an unchanged version without looking at the cells, and rebuilds on a new one', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    const cells = empty();
    cells[1][3] = 1;
    drum.setPattern(cells, 7);
    expect(drum.pins.count).toBe(1);
    const after = drum.pins.instanceMatrix.version;
    // Same version: not even read. A cells array that would throw if touched proves it.
    const poisoned = new Proxy([], { get() { throw new Error('read'); } });
    expect(() => drum.setPattern(poisoned, 7)).not.toThrow();
    expect(drum.pins.instanceMatrix.version).toBe(after);
    cells[2][5] = 1;
    drum.setPattern(cells, 8);
    expect(drum.pins.count).toBe(2);
    expect(drum.pins.instanceMatrix.version).toBeGreaterThan(after);
    drum.dispose();
  });

  it('does not let a stale signature hide a change after switching modes', () => {
    const drum = new Drum({ steps: STEPS, tracks: TRACKS });
    const a = empty(); a[0][0] = 1;
    drum.setPattern(a);
    const b = empty(); b[0][1] = 1; b[0][2] = 1;
    drum.setPattern(b, 1);
    expect(drum.pins.count).toBe(2);
    drum.setPattern(a);
    expect(drum.pins.count).toBe(1);
    drum.dispose();
  });
});
