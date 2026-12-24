import { describe, it, expect } from 'vitest';
import { fitModelToCapsule } from '../../src/character/FitModel.js';

const CAPSULE_HEIGHT = 1.56; // 2 * halfHeight(0.46) + 2 * radius(0.32), BODY.height in Body.js

describe('fitModelToCapsule', () => {
  it('derives a scale that maps the measured height onto the capsule height', () => {
    const { scale } = fitModelToCapsule({ y: 0 }, { y: 2 }, CAPSULE_HEIGHT);
    expect(scale).toBeCloseTo(CAPSULE_HEIGHT / 2, 10);
  });

  it('places the scaled model exactly on the capsule bottom when boxMin.y is 0', () => {
    const { scale, yOffset } = fitModelToCapsule({ y: 0 }, { y: 2 }, CAPSULE_HEIGHT);
    const scaledMinY = yOffset + 0 * scale;
    expect(scaledMinY).toBeCloseTo(-CAPSULE_HEIGHT / 2, 10);
  });

  it('reproduces the old hardcoded offset in the case the old code assumed (feet at origin, height already correct)', () => {
    // Old code: MODEL_Y_OFFSET = -(HALF_HEIGHT + RADIUS), assuming boxMin.y === 0
    // and rawHeight === capsuleHeight (no scaling needed).
    const { scale, yOffset } = fitModelToCapsule({ y: 0 }, { y: CAPSULE_HEIGHT }, CAPSULE_HEIGHT);
    expect(scale).toBeCloseTo(1, 10);
    expect(yOffset).toBeCloseTo(-CAPSULE_HEIGHT / 2, 10);
  });

  it('accounts for a nonzero boxMin.y (feet not exactly at the model origin)', () => {
    const boxMin = { y: -0.02 };
    const boxMax = { y: 4.46 };
    const { scale, yOffset } = fitModelToCapsule(boxMin, boxMax, CAPSULE_HEIGHT);
    const scaledMinY = yOffset + boxMin.y * scale;
    const scaledMaxY = yOffset + boxMax.y * scale;
    expect(scaledMinY).toBeCloseTo(-CAPSULE_HEIGHT / 2, 10);
    expect(scaledMaxY - scaledMinY).toBeCloseTo(CAPSULE_HEIGHT, 10);
  });

  it('fits the real visitor.glb bind-pose extent (min 0.0005, max 1.8292) to 1.70 m on the capsule floor', () => {
    // Box3.setFromObject(model, true), per vertex, of the T-posed mannequin.
    const boxMin = { y: 0.00048 };
    const boxMax = { y: 1.82918 };
    const { scale, yOffset } = fitModelToCapsule(boxMin, boxMax, CAPSULE_HEIGHT, { height: 1.7, footDrop: 0.01 });
    const scaledMinY = yOffset + boxMin.y * scale;
    const scaledMaxY = yOffset + boxMax.y * scale;
    expect(scaledMaxY - scaledMinY).toBeCloseTo(1.7, 10);
    expect(scaledMinY).toBeCloseTo(-0.79, 10);
    expect(scale).toBeCloseTo(0.9296, 4);
  });

  it('fits a model taller than its capsule from the capsule\'s bottom up', () => {
    const { scale, yOffset } = fitModelToCapsule({ y: 0 }, { y: 2 }, CAPSULE_HEIGHT, { height: 1.7 });
    expect(scale).toBeCloseTo(0.85, 10);
    expect(yOffset).toBeCloseTo(-CAPSULE_HEIGHT / 2, 10);
    expect(yOffset + 2 * scale).toBeCloseTo(-CAPSULE_HEIGHT / 2 + 1.7, 10);
  });

  it('throws on a non-positive model height', () => {
    expect(() => fitModelToCapsule({ y: 0 }, { y: 1 }, CAPSULE_HEIGHT, { height: 0 })).toThrow();
  });

  it('drops the lowest point by footDrop, onto the floor under the controller skin', () => {
    // The controller holds the capsule 0.01 m above whatever it stands on, so a
    // model fitted to the capsule's bottom hovered 1 cm (measured +0.95 cm idle).
    const boxMin = { y: -0.020304421325820776 };
    const boxMax = { y: 4.440918024942083 };
    const { scale, yOffset } = fitModelToCapsule(boxMin, boxMax, CAPSULE_HEIGHT, { footDrop: 0.01 });
    const scaledMinY = yOffset + boxMin.y * scale;
    const scaledMaxY = yOffset + boxMax.y * scale;
    expect(scaledMinY).toBeCloseTo(-0.79, 10);
    // Only the placement moves; the fitted height is unchanged.
    expect(scaledMaxY - scaledMinY).toBeCloseTo(CAPSULE_HEIGHT, 10);
  });

  it('defaults footDrop to 0, so existing callers keep their placement', () => {
    const withDefault = fitModelToCapsule({ y: 0 }, { y: 2 }, CAPSULE_HEIGHT);
    const explicit = fitModelToCapsule({ y: 0 }, { y: 2 }, CAPSULE_HEIGHT, { footDrop: 0 });
    expect(withDefault).toEqual(explicit);
  });

  it('throws on a non-finite footDrop', () => {
    expect(() => fitModelToCapsule({ y: 0 }, { y: 1 }, CAPSULE_HEIGHT, { footDrop: NaN })).toThrow();
  });

  it('throws on a non-positive measured height (degenerate/empty box)', () => {
    expect(() => fitModelToCapsule({ y: 1 }, { y: 1 }, CAPSULE_HEIGHT)).toThrow();
    expect(() => fitModelToCapsule({ y: 2 }, { y: 1 }, CAPSULE_HEIGHT)).toThrow();
  });

  it('throws on a non-positive capsule height', () => {
    expect(() => fitModelToCapsule({ y: 0 }, { y: 1 }, 0)).toThrow();
    expect(() => fitModelToCapsule({ y: 0 }, { y: 1 }, -1)).toThrow();
  });
});
