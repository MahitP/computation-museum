import { describe, it, expect, vi } from 'vitest';
import {
  pickTier, TIERS, TIER_SETTINGS, Quality, effectivePixelRatio, isMobileUserAgent,
} from '../../src/core/Quality.js';

const desktop = { maxTextureSize: 16384, deviceMemory: 16, cores: 12, isMobile: false };

describe('pickTier', () => {
  it('never selects high from detection alone, however capable the machine looks', () => {
    // Changed behaviour, not a weakened test. The old gate returned HIGH for
    // texture >= 16384 and cores >= 8 and memory >= 8, which a thin laptop with
    // integrated graphics satisfies — so it promoted exactly the machines least
    // able to cope. HIGH is now earned from measured frame time by AdaptiveQuality.
    expect(pickTier(desktop)).toBe(TIERS.MEDIUM);
    for (const caps of [
      { maxTextureSize: 32768, deviceMemory: 64, cores: 32, isMobile: false },
      { maxTextureSize: 16384, deviceMemory: 8, cores: 8, isMobile: false },
      { maxTextureSize: 16383, deviceMemory: 8, cores: 8, isMobile: false },
    ]) {
      expect(pickTier(caps), JSON.stringify(caps)).not.toBe(TIERS.HIGH);
    }
  });

  it('still honours an explicit force to high, so an override can reach it', () => {
    expect(pickTier({ ...desktop, forced: TIERS.HIGH })).toBe(TIERS.HIGH);
  });

  it('selects low for any mobile device regardless of reported specs', () => {
    expect(pickTier({ ...desktop, isMobile: true })).toBe(TIERS.LOW);
  });

  it('selects low when the texture size ceiling is small', () => {
    expect(pickTier({ ...desktop, maxTextureSize: 2048 })).toBe(TIERS.LOW);
  });

  it('selects medium for a mid-range machine', () => {
    expect(pickTier({ maxTextureSize: 8192, deviceMemory: 8, cores: 4, isMobile: false }))
      .toBe(TIERS.MEDIUM);
  });

  it('selects low for a weak core count', () => {
    expect(pickTier({ ...desktop, cores: 2 })).toBe(TIERS.LOW);
  });

  it('pins the cores boundary: 2 is low, 3 is not low', () => {
    expect(pickTier({ maxTextureSize: 8192, deviceMemory: 8, cores: 2, isMobile: false }))
      .toBe(TIERS.LOW);
    expect(pickTier({ maxTextureSize: 8192, deviceMemory: 8, cores: 3, isMobile: false }))
      .not.toBe(TIERS.LOW);
  });

  it('pins the maxTextureSize boundary: 4095 is low, 4096 is not low', () => {
    expect(pickTier({ maxTextureSize: 4095, deviceMemory: 8, cores: 4, isMobile: false }))
      .toBe(TIERS.LOW);
    expect(pickTier({ maxTextureSize: 4096, deviceMemory: 8, cores: 4, isMobile: false }))
      .not.toBe(TIERS.LOW);
  });

  it('pins the deviceMemory boundary: 2 is low, 3 is not low', () => {
    expect(pickTier({ maxTextureSize: 8192, deviceMemory: 2, cores: 4, isMobile: false }))
      .toBe(TIERS.LOW);
    expect(pickTier({ maxTextureSize: 8192, deviceMemory: 3, cores: 4, isMobile: false }))
      .not.toBe(TIERS.LOW);
  });

  it('keeps detecting a floor, which is the direction the signals do work in', () => {
    // A texture ceiling under 4096, two cores or fewer, or 2 GB or less genuinely
    // means weak hardware. Those gates stay.
    expect(pickTier({ maxTextureSize: 2048, deviceMemory: 16, cores: 12 })).toBe(TIERS.LOW);
    expect(pickTier({ maxTextureSize: 16384, deviceMemory: 16, cores: 2 })).toBe(TIERS.LOW);
    expect(pickTier({ maxTextureSize: 16384, deviceMemory: 2, cores: 12 })).toBe(TIERS.LOW);
  });

  it('honours a forced tier over all detection', () => {
    expect(pickTier({ ...desktop, isMobile: true, forced: TIERS.HIGH })).toBe(TIERS.HIGH);
  });

  it('ignores a forced value that is not a real tier', () => {
    // Falls back to detection rather than to a literal: the expectation is
    // whatever detection returns for these capabilities, which is MEDIUM now that
    // the high gate is gone.
    expect(pickTier({ ...desktop, forced: 'ultra' })).toBe(pickTier(desktop));
    expect(pickTier({ ...desktop, forced: 'ultra' })).toBe(TIERS.MEDIUM);
  });

  it('falls back to medium when capabilities are unreported', () => {
    expect(pickTier({})).toBe(TIERS.MEDIUM);
  });
});

describe('TIER_SETTINGS', () => {
  it('defines every tier', () => {
    for (const t of Object.values(TIERS)) expect(TIER_SETTINGS[t]).toBeDefined();
  });

  it('caps pixel ratio monotonically by tier', () => {
    expect(TIER_SETTINGS.low.pixelRatioCap)
      .toBeLessThanOrEqual(TIER_SETTINGS.medium.pixelRatioCap);
    expect(TIER_SETTINGS.medium.pixelRatioCap)
      .toBeLessThanOrEqual(TIER_SETTINGS.high.pixelRatioCap);
  });

  it('disables expensive effects on low', () => {
    // `ssao` was a flag HIGH set and nothing read; `ao` replaces it, and only
    // HIGH runs the screen-space pass.
    const low = TIER_SETTINGS.low;
    expect(low.ao).not.toBe('gtao');
    expect(low.shadowsEnabled).toBe(false);
    expect(low.bloom).toBe(false);
  });

  it('gives every tier an identical key set', () => {
    // A subscriber must never read `undefined` and have to guess whether that
    // means "off" or "this tier forgot".
    const keys = (t) => Object.keys(TIER_SETTINGS[t]).sort();
    expect(keys(TIERS.MEDIUM)).toEqual(keys(TIERS.LOW));
    expect(keys(TIERS.HIGH)).toEqual(keys(TIERS.LOW));
    for (const t of Object.values(TIERS)) {
      for (const [k, v] of Object.entries(TIER_SETTINGS[t])) {
        expect(v, `${t}.${k}`).not.toBeUndefined();
      }
    }
  });

  it('no longer carries the flags nothing honoured', () => {
    for (const t of Object.values(TIERS)) {
      expect(TIER_SETTINGS[t]).not.toHaveProperty('ssao');
      expect(TIER_SETTINGS[t]).not.toHaveProperty('smaa');
    }
  });

  it('scales the spot pool, shadow map and sector depth monotonically', () => {
    for (const key of ['spotPoolSize', 'shadowMapSize', 'sectorDepth']) {
      expect(TIER_SETTINGS.low[key], key).toBeLessThanOrEqual(TIER_SETTINGS.medium[key]);
      expect(TIER_SETTINGS.medium[key], key).toBeLessThanOrEqual(TIER_SETTINGS.high[key]);
    }
  });

  it('antialiases every tier: FXAA on low, SMAA above', () => {
    expect([TIER_SETTINGS.low.aa, TIER_SETTINGS.medium.aa, TIER_SETTINGS.high.aa])
      .toEqual(['fxaa', 'smaa', 'smaa']);
  });

  it('caps pixel ratio at 1 / 1.25 / 2', () => {
    // MEDIUM is 1.25, not the old 1.5: the composer now really renders at the
    // cap, and fill cost rises with its square.
    expect([TIER_SETTINGS.low, TIER_SETTINGS.medium, TIER_SETTINGS.high].map((s) => s.pixelRatioCap))
      .toEqual([1, 1.25, 2]);
  });

  it('keeps shadow settings consistent with whether the tier has shadows', () => {
    for (const t of Object.values(TIERS)) {
      const s = TIER_SETTINGS[t];
      if (s.shadowsEnabled) {
        expect(s.shadowMapSize, t).toBeGreaterThan(0);
        expect(s.shadowRadius, t).toBeGreaterThan(0);
      } else {
        expect(s.shadowMapSize, t).toBe(0);
      }
    }
  });

  it('makes the contact shadow stronger where there is no real shadow', () => {
    expect(TIER_SETTINGS.low.contactShadowOpacity)
      .toBeGreaterThan(TIER_SETTINGS.medium.contactShadowOpacity);
    expect(TIER_SETTINGS.medium.contactShadowOpacity).toBe(TIER_SETTINGS.high.contactShadowOpacity);
  });
});

describe('effectivePixelRatio', () => {
  it('caps the device ratio by the tier, then applies the resolution scale', () => {
    expect(effectivePixelRatio({ dpr: 2, cap: 1.25, scale: 0.8 })).toBeCloseTo(1.0, 12);
    expect(effectivePixelRatio({ dpr: 2, cap: 2, scale: 1 })).toBe(2);
    expect(effectivePixelRatio({ dpr: 1, cap: 2, scale: 1 })).toBe(1);
    expect(effectivePixelRatio({ dpr: 3, cap: 1, scale: 0.6 })).toBeCloseTo(0.6, 12);
  });

  it('draws a phone sharper for the same number of pixels, and never past 2', () => {
    const phone = effectivePixelRatio({ dpr: 3, cap: 1, area: 844 * 390 });
    expect(phone).toBeGreaterThan(1.9);
    expect(phone ** 2 * 844 * 390).toBeLessThanOrEqual(1440 * 900);
    expect(effectivePixelRatio({ dpr: 3, cap: 1.25, area: 600 * 300 })).toBe(2);
    expect(effectivePixelRatio({ dpr: 2, cap: 1, area: 2560 * 1440 })).toBe(1);
  });

  it('defaults the scale to 1', () => {
    expect(effectivePixelRatio({ dpr: 1.5, cap: 1.25 })).toBe(1.25);
  });

  it('treats a missing or nonsensical device ratio as 1', () => {
    expect(effectivePixelRatio({ dpr: undefined, cap: 2, scale: 1 })).toBe(1);
    expect(effectivePixelRatio({ dpr: 0, cap: 2, scale: 1 })).toBe(1);
    expect(effectivePixelRatio({ dpr: NaN, cap: 2, scale: 0.5 })).toBe(0.5);
  });
});

describe('Quality', () => {
  it('exposes the settings for its tier', () => {
    expect(new Quality(TIERS.LOW).settings).toEqual(TIER_SETTINGS.low);
  });

  it('emits onChange when the tier changes', () => {
    const q = new Quality(TIERS.HIGH);
    const fn = vi.fn();
    q.onChange.on(fn);
    q.setTier(TIERS.LOW);
    expect(q.tier).toBe(TIERS.LOW);
    expect(fn).toHaveBeenCalledWith({ tier: TIERS.LOW, settings: TIER_SETTINGS.low });
  });

  it('does not emit when the tier is unchanged', () => {
    const q = new Quality(TIERS.HIGH);
    const fn = vi.fn();
    q.onChange.on(fn);
    q.setTier(TIERS.HIGH);
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not let mutating one instance\'s settings affect another instance on the same tier', () => {
    const a = new Quality(TIERS.MEDIUM);
    expect(() => {
      a.settings.bloom = false;
    }).toThrow();

    const b = new Quality(TIERS.MEDIUM);
    expect(b.settings.bloom).toBe(true);
    expect(b.settings).toEqual(TIER_SETTINGS.medium);
  });
});

describe('isMobileUserAgent', () => {
  const UA = {
    iPhone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 '
      + '(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/129.0.0.0 Mobile Safari/537.36',
    // iPadOS 13+ Safari asks for desktop sites by default, so this is what an iPad sends.
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 '
      + '(KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      + '(KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  };

  it('recognises phones by their user agent', () => {
    expect(isMobileUserAgent({ userAgent: UA.iPhone, maxTouchPoints: 5 })).toBe(true);
    expect(isMobileUserAgent({ userAgent: UA.android, maxTouchPoints: 5 })).toBe(true);
  });

  it('recognises an iPad that reports a Macintosh user agent, by its touch points', () => {
    // Before this, the iPad read as a Mac and got the desktop tier and the HIGH ceiling.
    expect(isMobileUserAgent({ userAgent: UA.mac, maxTouchPoints: 5 })).toBe(true);
  });

  it('leaves real desktops alone', () => {
    expect(isMobileUserAgent({ userAgent: UA.mac, maxTouchPoints: 0 })).toBe(false);
    expect(isMobileUserAgent({ userAgent: UA.mac, maxTouchPoints: 1 })).toBe(false);
    expect(isMobileUserAgent({ userAgent: UA.windows, maxTouchPoints: 0 })).toBe(false);
    // A Windows touch-screen laptop is a desktop with a touch screen, not a tablet.
    expect(isMobileUserAgent({ userAgent: UA.windows, maxTouchPoints: 10 })).toBe(false);
  });

  it('treats missing values as a desktop', () => {
    expect(isMobileUserAgent({})).toBe(false);
    expect(isMobileUserAgent()).toBe(false);
  });
});
