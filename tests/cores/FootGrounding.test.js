import { describe, it, expect } from 'vitest';
import { GROUNDING, targetPelvisOffset, stepPelvisOffset } from '../../src/character/FootGrounding.js';

const dt = 1 / 60;

describe('targetPelvisOffset', () => {
  it('pins the lower foot when walking: lowers a body whose planted foot hovers', () => {
    expect(targetPelvisOffset({ clearances: [0.02, 0.10], airborne: false, runWeight: 0 })).toBeCloseTo(-0.02, 12);
  });

  it('lifts a body whose foot the clip dips into the floor', () => {
    expect(targetPelvisOffset({ clearances: [-0.035, 0.2], airborne: false, runWeight: 0 })).toBeCloseTo(0.035, 12);
  });

  it('keeps hopKeep of the run\'s flight', () => {
    // Both feet 30 cm up at full run weight: 30% of the hop survives, 9 cm.
    const target = targetPelvisOffset({ clearances: [0.30, 0.45], airborne: false, runWeight: 1 });
    expect(target).toBeCloseTo(-0.21, 12);
    expect(0.30 + target).toBeCloseTo(GROUNDING.hopKeep * 0.30, 12);
  });

  it('keeps no hop when walking, and part of it in a walk/run blend', () => {
    expect(targetPelvisOffset({ clearances: [0.1, 0.2], airborne: false, runWeight: 0 })).toBeCloseTo(-0.1, 12);
    expect(targetPelvisOffset({ clearances: [0.1, 0.2], airborne: false, runWeight: 0.5 }))
      .toBeCloseTo(-0.1 + GROUNDING.hopKeep * 0.5 * 0.1, 12);
  });

  it('keeps no hop below the floor: a dip is always fully corrected, running or not', () => {
    expect(targetPelvisOffset({ clearances: [-0.069, 0.3], airborne: false, runWeight: 1 })).toBeCloseTo(0.069, 12);
  });

  it('strips the clip\'s lift in the air: the lower foot rides at the capsule\'s bottom', () => {
    expect(targetPelvisOffset({ clearances: [0.35, 0.36], airborne: true, runWeight: 1 })).toBeCloseTo(-0.35, 12);
    // No hop is kept in flight, whatever the run weight: physics owns the height.
    expect(targetPelvisOffset({ clearances: [0.2, 0.3], airborne: true, runWeight: 1 })).toBeCloseTo(-0.2, 12);
  });

  it('lifts a foot the blending pose dips below the capsule\'s bottom in flight', () => {
    // Just after take-off the bottom is only centimetres above the floor.
    expect(targetPelvisOffset({ clearances: [-0.041, 0.2], airborne: true, runWeight: 0 })).toBeCloseTo(0.041, 12);
  });
});

describe('stepPelvisOffset', () => {
  it('rises at once, however far: a foot never sinks, even for a frame', () => {
    expect(stepPelvisOffset(-0.2, 0.05, dt)).toBe(0.05);
  });

  it('applies small changes at once in either direction', () => {
    expect(stepPelvisOffset(0, -0.03, dt)).toBe(-0.03);
    expect(stepPelvisOffset(0.035, 0, dt)).toBe(0);
  });

  it('eases a large drop: not reached in one frame, but most of it', () => {
    const at144 = stepPelvisOffset(0, -0.10, 1 / 144);
    expect(at144).toBeLessThan(0);
    expect(at144).toBeGreaterThan(-0.10);
    expect(at144 / -0.10).toBeCloseTo(1 - Math.exp(-GROUNDING.dropLambda / 144), 12);
    // 65% of the gap a 144 Hz frame, 92% a 60 Hz one: rounds a step off,
    // never lags the gait (the sprint's flight would keep 82% instead of 30%
    // at the 18/s it once was; tests/presenters/CharacterRender.test.js).
    expect(at144 / -0.10).toBeCloseTo(0.65, 2);
    expect(stepPelvisOffset(0, -0.10, dt) / -0.10).toBeCloseTo(0.92, 2);
  });

  it('converges on a held target', () => {
    let o = 0;
    for (let i = 0; i < 60; i += 1) o = stepPelvisOffset(o, -0.2, dt);
    expect(o).toBeCloseTo(-0.2, 4);
  });

  it('clamps the target to [min, max]', () => {
    expect(stepPelvisOffset(0, 1, dt)).toBe(GROUNDING.max);
    let o = 0;
    for (let i = 0; i < 300; i += 1) o = stepPelvisOffset(o, -5, dt);
    expect(o).toBeCloseTo(GROUNDING.min, 9);
    expect(o).toBeGreaterThanOrEqual(GROUNDING.min);
  });

  it('does not move with no time passing, except to rise', () => {
    expect(stepPelvisOffset(0, -0.2, 0)).toBe(0);
    expect(stepPelvisOffset(0, 0.1, 0)).toBe(0.1);
  });
});
