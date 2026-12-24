import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { PALETTE } from '../../src/world/build/Materials.js';
import {
  BLOOM, BLOOM_SAFE_LUMINANCE, bloomSafeScale, hexToLinear, luminance,
} from '../../src/core/DisplayTransform.js';

/**
 * Emissive text, against real troika.
 *
 * The defect this guards: the emissive multiplier went onto the base material's
 * colour, but troika gives its derived material a `color` of its own and copies
 * `text.color` into it before every draw, so every intensity rendered at 1.0. The
 * only way to know the fix reaches the screen is to ask troika's own
 * `_prepareForRender` what colour it hands the shader. `sync()` is stubbed
 * because it would fetch the font; nothing else is.
 */

let createText;
let setTextColor;
let emissiveTextColor;
let disposeText;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({
    createText, setTextColor, emissiveTextColor, disposeText,
  } = await import('../../src/ui3d/DiegeticText.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

/** The colour troika's derived material will actually draw with. */
const drawnColor = (text) => {
  const material = text.material;
  text._prepareForRender(material);
  return material.color;
};

const lum = (c) => luminance([c.r, c.g, c.b]);

describe('createText — emissive text', () => {
  it('draws with the multiplied colour, where troika looks for it', () => {
    // darkTrim has headroom to spare, so it keeps the full multiplier.
    const text = createText({ color: PALETTE.darkTrim, emissive: true, emissiveIntensity: 1.3 });
    const expected = new THREE.Color(PALETTE.darkTrim).multiplyScalar(1.3);
    const drawn = drawnColor(text);
    for (const k of ['r', 'g', 'b']) expect(drawn[k]).toBeCloseTo(expected[k], 12);
    disposeText(text);
  });

  it('caps the multiplier at the bloom-safe luminance and keeps the hue', () => {
    const text = createText({ color: PALETTE.coolRamp[2], emissive: true, emissiveIntensity: 1.6 });
    const drawn = drawnColor(text);
    const base = new THREE.Color(PALETTE.coolRamp[2]);
    // 0.95 / 0.6101 = 1.557, under the 1.6 asked for.
    expect(drawn.r / base.r).toBeCloseTo(1.557, 3);
    expect(lum(drawn)).toBeCloseTo(BLOOM_SAFE_LUMINANCE, 12);
    expect(drawn.g / drawn.r).toBeCloseTo(base.g / base.r, 12);
    expect(drawn.b / drawn.r).toBeCloseTo(base.b / base.r, 12);
    disposeText(text);
  });

  it('keeps every palette colour at every multiplier the museum uses clear of the threshold', () => {
    const colours = [...PALETTE.coolRamp, PALETTE.aluminum, PALETTE.amber, PALETTE.concrete, PALETTE.glass, 0xffffff];
    for (const hex of colours) {
      for (const k of [1.0, 1.1, 1.15, 1.2, 1.3, 1.4, 1.5, 1.6]) {
        const c = emissiveTextColor(hex, k);
        expect(lum(c), `${hex.toString(16)} x${k}`).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE + 1e-12);
        // Under the high-pass's lower edge with a margin, not merely under it.
        expect(lum(c)).toBeLessThan(BLOOM.threshold - 0.09);
      }
    }
  });

  it('is unlit and white underneath, so the instance colour is the whole story', () => {
    const text = createText({ color: PALETTE.amber, emissive: true, emissiveIntensity: 1.2 });
    const base = text._baseMaterial;
    expect(base).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(base.color.getHex()).toBe(0xffffff);
    expect(base.toneMapped).toBe(false);
    expect(text.userData.emissiveIntensity).toBe(1.2);
    disposeText(text);
  });

  it('leaves plain text exactly as it was', () => {
    const text = createText({ color: PALETTE.darkTrim });
    expect(text.color).toBe(PALETTE.darkTrim);
    expect(text.userData.emissiveIntensity).toBeUndefined();
    expect(drawnColor(text).getHex()).toBe(PALETTE.darkTrim);
    disposeText(text);
  });
});

describe('setTextColor', () => {
  it('recolours an emissive text with its multiplier and cap re-applied', () => {
    const text = createText({ color: PALETTE.coolRamp[2], emissive: true, emissiveIntensity: 1.4 });
    const owned = text.color;
    setTextColor(text, PALETTE.amber);
    const drawn = drawnColor(text);
    const amber = hexToLinear(PALETTE.amber);
    const k = bloomSafeScale(amber, 1.4);
    // three's decode and DisplayTransform's differ in the last few bits only.
    expect(drawn.r).toBeCloseTo(amber[0] * k, 9);
    expect(drawn.g).toBeCloseTo(amber[1] * k, 9);
    expect(lum(drawn)).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE + 1e-12);
    // In place: a per-frame recolour allocates nothing.
    expect(text.color).toBe(owned);
    disposeText(text);
  });

  it('is what a direct assignment would lose', () => {
    // The old way to recolour, and what EvaluationFlow still does: drops to x1.
    const text = createText({ color: PALETTE.darkTrim, emissive: true, emissiveIntensity: 1.4 });
    text.color = PALETTE.coolRamp[1];
    expect(drawnColor(text).getHex()).toBe(PALETTE.coolRamp[1]);
    setTextColor(text, PALETTE.coolRamp[1]);
    expect(lum(drawnColor(text))).toBeCloseTo(lum(new THREE.Color(PALETTE.coolRamp[1])) * 1.4, 12);
    disposeText(text);
  });

  it('is a plain assignment for a plain text', () => {
    const text = createText({ color: PALETTE.darkTrim });
    setTextColor(text, 0x6a6f76);
    expect(text.color).toBe(0x6a6f76);
    disposeText(text);
  });
});

describe('emissiveTextColor', () => {
  it('does not touch a Color it is given, and writes into the target', () => {
    const source = new THREE.Color(PALETTE.coolRamp[0]);
    const before = source.clone();
    const target = new THREE.Color();
    const out = emissiveTextColor(source, 1.5, target);
    expect(out).toBe(target);
    expect(source.equals(before)).toBe(true);
    expect(out.r).toBeCloseTo(before.r * 1.5, 12);
  });
});

describe('disposeText', () => {
  // troika's own dispose() frees the glyph geometry only; the base material and,
  // through troika's listener on it, the derived shader material are the caller's.
  const disposed = (material) => {
    let fired = false;
    material.addEventListener('dispose', () => { fired = true; });
    return () => fired;
  };

  it('disposes an emissive text\'s own material and the derived one troika made from it', () => {
    const text = createText({ text: 'x', emissive: true });
    const derived = text.material; // made lazily on first read, as a render would
    const base = text._baseMaterial;
    expect(base).toBeInstanceOf(THREE.MeshBasicMaterial);
    const baseGone = disposed(base);
    const derivedGone = disposed(derived);
    disposeText(text);
    expect(baseGone()).toBe(true);
    expect(derivedGone()).toBe(true);
  });

  it('disposes a plain text\'s per-instance default material too', () => {
    const text = createText({ text: 'x' });
    const derived = text.material;
    const base = text._defaultMaterial;
    expect(base?.isMaterial).toBe(true);
    const baseGone = disposed(base);
    const derivedGone = disposed(derived);
    disposeText(text);
    expect(baseGone()).toBe(true);
    expect(derivedGone()).toBe(true);
  });

  it('is safe on a text whose material was never read', () => {
    const text = createText({ text: 'x' });
    expect(() => disposeText(text)).not.toThrow();
  });
});
