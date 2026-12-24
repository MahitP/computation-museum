import { describe, it, expect, vi } from 'vitest';
import {
  DISPLAY_STORAGE_KEY, QUALITY_CHOICES, AUTO,
  isQualityChoice, pinnedTierFor, readQualityChoice, writeQualityChoice, applyQualityChoice,
} from '../../src/core/DisplaySettings.js';
import { AdaptiveQuality } from '../../src/core/AdaptiveQuality.js';
import { Quality, TIERS } from '../../src/core/Quality.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    map,
  };
}

describe('quality choices', () => {
  it('are Auto plus the three tiers', () => {
    expect(QUALITY_CHOICES).toEqual(['auto', 'low', 'medium', 'high']);
    expect(isQualityChoice('medium')).toBe(true);
    expect(isQualityChoice('ultra')).toBe(false);
  });

  it('pin a tier, except Auto', () => {
    expect(pinnedTierFor(AUTO)).toBeNull();
    expect(pinnedTierFor('high')).toBe('high');
    expect(pinnedTierFor('ultra')).toBeNull();
    expect(pinnedTierFor(undefined)).toBeNull();
  });
});

describe('readQualityChoice / writeQualityChoice', () => {
  it('round-trips every choice under the versioned key', () => {
    for (const choice of QUALITY_CHOICES) {
      const s = memoryStorage();
      expect(writeQualityChoice(s, choice)).toBe(true);
      expect(JSON.parse(s.map.get(DISPLAY_STORAGE_KEY))).toEqual({ quality: choice });
      expect(readQualityChoice(s)).toBe(choice);
    }
  });

  it('reads Auto when nothing, garbage or an unknown tier is stored', () => {
    expect(readQualityChoice(memoryStorage())).toBe(AUTO);
    expect(readQualityChoice(memoryStorage({ [DISPLAY_STORAGE_KEY]: '{not json' }))).toBe(AUTO);
    expect(readQualityChoice(memoryStorage({ [DISPLAY_STORAGE_KEY]: '"high"' }))).toBe(AUTO);
    expect(readQualityChoice(memoryStorage({ [DISPLAY_STORAGE_KEY]: '[1,2]' }))).toBe(AUTO);
    expect(readQualityChoice(memoryStorage({ [DISPLAY_STORAGE_KEY]: '{"quality":"ultra"}' }))).toBe(AUTO);
  });

  it('works with no storage at all', () => {
    expect(readQualityChoice(null)).toBe(AUTO);
    expect(writeQualityChoice(null, 'high')).toBe(false);
  });

  it('keeps other fields in the record', () => {
    const s = memoryStorage({ [DISPLAY_STORAGE_KEY]: '{"other":7,"quality":"low"}' });
    writeQualityChoice(s, 'high');
    expect(JSON.parse(s.map.get(DISPLAY_STORAGE_KEY))).toEqual({ other: 7, quality: 'high' });
  });

  it('replaces a record that is not an object', () => {
    const s = memoryStorage({ [DISPLAY_STORAGE_KEY]: '"high"' });
    writeQualityChoice(s, 'medium');
    expect(JSON.parse(s.map.get(DISPLAY_STORAGE_KEY))).toEqual({ quality: 'medium' });
  });

  it('refuses to store something that is not a choice', () => {
    const s = memoryStorage();
    expect(writeQualityChoice(s, 'ultra')).toBe(false);
    expect(s.map.size).toBe(0);
  });

  it('swallows a store that throws', () => {
    const s = { ...memoryStorage(), setItem() { throw new Error('QuotaExceededError'); } };
    expect(writeQualityChoice(s, 'high')).toBe(false);
  });
});

describe('applyQualityChoice', () => {
  const rig = ({ tier = TIERS.MEDIUM, ceiling = TIERS.HIGH } = {}) => ({
    adaptiveQuality: new AdaptiveQuality({ tier, ceiling, warmupMs: 0 }),
    quality: new Quality(tier),
    engine: { setResolutionScale: vi.fn() },
  });

  it('a tier pins the controller, switches the tier and restores full resolution', () => {
    const r = rig();
    expect(applyQualityChoice('high', r)).toBe(true);
    expect(r.adaptiveQuality.pinned).toBe('high');
    expect(r.quality.tier).toBe('high');
    expect(r.engine.setResolutionScale).toHaveBeenCalledWith(1);
  });

  it('the pin holds against frames that would demote', () => {
    const r = rig();
    applyQualityChoice('high', r);
    for (let i = 0; i < 600; i += 1) {
      if (r.adaptiveQuality.record({ intervalMs: 90, workMs: 80 })) {
        expect(r.adaptiveQuality.step().changed).toBe(false);
      }
    }
    expect(r.adaptiveQuality.tier).toBe('high');
  });

  it('Auto unpins and re-applies what the controller holds', () => {
    const r = rig({ tier: TIERS.LOW, ceiling: TIERS.LOW });
    applyQualityChoice('high', r);
    expect(r.quality.tier).toBe('high');
    expect(applyQualityChoice(AUTO, r)).toBe(true);
    expect(r.adaptiveQuality.pinned).toBeNull();
    // A pin above the ceiling (High on a phone) goes back to the ceiling.
    expect(r.quality.tier).toBe('low');
    expect(r.engine.setResolutionScale).toHaveBeenLastCalledWith(1);
  });

  it('ignores an unknown choice', () => {
    const r = rig();
    expect(applyQualityChoice('ultra', r)).toBe(false);
    expect(r.adaptiveQuality.pinned).toBeNull();
    expect(r.engine.setResolutionScale).not.toHaveBeenCalled();
  });
});
