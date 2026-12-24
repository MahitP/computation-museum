import { describe, it, expect } from 'vitest';
import {
  CONTACT, CONTACT_OPACITY, contactFade, contactShadowOpacity, contactShadowScale, radialAlpha,
  radialAlphaBytes, contactShadowBaseOpacity,
} from '../../src/world/build/ContactShadow.js';

describe('contact shadow fade', () => {
  it('is full strength on the ground and gone at FADE_H', () => {
    expect(contactShadowOpacity(0.55, 0)).toBe(0.55);
    expect(contactShadowOpacity(0.55, CONTACT.FADE_H)).toBe(0);
    expect(contactShadowOpacity(0.55, 5)).toBe(0);
  });

  it('falls off quadratically: base·(1-t)²', () => {
    expect(contactShadowOpacity(0.3, 0.6)).toBeCloseTo(0.3 * 0.25, 12);
    expect(contactShadowOpacity(1, 0.3)).toBeCloseTo(0.75 ** 2, 12);
  });

  it('holds nearly full strength through the small heights of a walk cycle', () => {
    // A foot-grounding pass leaves the run with a few centimetres of hop; the
    // blob must not visibly flicker with it.
    expect(contactShadowOpacity(1, 0.04)).toBeGreaterThan(0.93);
  });

  it('decreases monotonically with height', () => {
    let last = Infinity;
    for (let h = 0; h <= 1.3; h += 0.05) {
      const o = contactShadowOpacity(0.3, h);
      expect(o).toBeLessThanOrEqual(last);
      last = o;
    }
  });

  it('treats a sole slightly below the ground as on it, and a missing height as gone', () => {
    expect(contactFade(-0.02)).toBe(0);
    expect(contactShadowOpacity(0.3, -0.02)).toBe(0.3);
    expect(contactFade(NaN)).toBe(1);
    expect(contactShadowOpacity(0.3, undefined)).toBe(0);
  });
});

describe('contact shadow scale', () => {
  it('shrinks from 1 on the ground to MIN_SCALE at FADE_H, then holds', () => {
    expect(contactShadowScale(0)).toBe(1);
    expect(contactShadowScale(CONTACT.FADE_H)).toBeCloseTo(CONTACT.MIN_SCALE, 12);
    expect(contactShadowScale(10)).toBeCloseTo(CONTACT.MIN_SCALE, 12);
    expect(contactShadowScale(CONTACT.FADE_H / 2)).toBeCloseTo((1 + CONTACT.MIN_SCALE) / 2, 12);
  });

  it('is monotonic', () => {
    for (let h = 0; h < 1.2; h += 0.1) expect(contactShadowScale(h + 0.1)).toBeLessThan(contactShadowScale(h));
  });
});

describe('radialAlpha', () => {
  it('is opaque at the centre and exactly clear at and beyond the quad edge', () => {
    expect(radialAlpha(0)).toBe(1);
    expect(radialAlpha(0.5)).toBe(0);
    expect(radialAlpha(0.71)).toBe(0);   // the quad's corner
  });

  it('follows (1 - smoothstep(0, 0.5, r))^1.5', () => {
    // r = 0.25 is the smoothstep's midpoint, 0.5, so alpha = 0.5^1.5.
    expect(radialAlpha(0.25)).toBeCloseTo(0.5 ** 1.5, 12);
  });

  it('decreases from the centre outward', () => {
    for (let r = 0; r < 0.5; r += 0.02) expect(radialAlpha(r + 0.02)).toBeLessThan(radialAlpha(r));
  });
});

describe('radialAlphaBytes', () => {
  const px = 128;
  const bytes = radialAlphaBytes(px);
  const at = (row, col) => bytes[(row * px + col) * 4 + 1];   // green: what alphaMap reads

  it('is a px² RGBA field, grey and opaque', () => {
    expect(bytes).toHaveLength(px * px * 4);
    for (const [row, col] of [[0, 0], [64, 64], [10, 90]]) {
      const i = (row * px + col) * 4;
      expect(bytes[i]).toBe(bytes[i + 1]);
      expect(bytes[i + 2]).toBe(bytes[i + 1]);
      expect(bytes[i + 3]).toBe(255);
    }
  });

  it('is dark at the centre, clear on every edge, so the square never shows', () => {
    expect(at(63, 63)).toBeGreaterThan(250);
    for (let k = 0; k < px; k += 1) {
      expect(at(0, k)).toBe(0);
      expect(at(px - 1, k)).toBe(0);
      expect(at(k, 0)).toBe(0);
      expect(at(k, px - 1)).toBe(0);
    }
  });

  it('is radially symmetric', () => {
    expect(at(20, 64)).toBe(at(107, 64));
    expect(at(64, 20)).toBe(at(64, 107));
    expect(at(30, 64)).toBe(at(64, 30));
  });
});

describe('contactShadowBaseOpacity', () => {
  it('reads the tier setting when the tier defines one', () => {
    expect(contactShadowBaseOpacity({ contactShadowOpacity: 0.42, shadowsEnabled: true })).toBe(0.42);
    expect(contactShadowBaseOpacity({ contactShadowOpacity: 0, shadowsEnabled: false })).toBe(0);
  });

  it('falls back on whether the tier has real shadows', () => {
    // Stronger alone (LOW has no shadow-casting light), lighter under a real shadow.
    expect(contactShadowBaseOpacity({ shadowsEnabled: false })).toBe(CONTACT_OPACITY.withoutShadows);
    expect(contactShadowBaseOpacity({ shadowsEnabled: true })).toBe(CONTACT_OPACITY.withShadows);
    expect(contactShadowBaseOpacity(undefined)).toBe(CONTACT_OPACITY.withShadows);
    expect(CONTACT_OPACITY).toEqual({ withShadows: 0.3, withoutShadows: 0.55 });
  });
});

describe('CONTACT', () => {
  it('covers the capsule footprint and sits just above the ground', () => {
    expect(CONTACT.SIZE).toBeGreaterThan(2 * 0.32);
    expect(CONTACT.LIFT).toBeGreaterThan(0);
    expect(CONTACT.LIFT).toBeLessThan(0.01);
    expect(Object.isFrozen(CONTACT)).toBe(true);
  });
});
