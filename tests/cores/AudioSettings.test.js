import { describe, it, expect, vi } from 'vitest';
import { AudioSettings, AUDIO_SETTINGS_KEY } from '../../src/audio/AudioSettings.js';
import { DEFAULT_VOLUME } from '../../src/core/audio/Soundscape.js';

/** A Map-backed stand-in for localStorage. */
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: vi.fn((k, v) => { map.set(k, String(v)); }),
    removeItem: (k) => map.delete(k),
  };
}

const DEFAULTS = {
  master: DEFAULT_VOLUME, music: DEFAULT_VOLUME, ambience: DEFAULT_VOLUME, effects: DEFAULT_VOLUME,
};

describe('AudioSettings', () => {
  it('defaults to "on, quiet": unmuted, every slider at the designed level', () => {
    const s = new AudioSettings({ storage: fakeStorage() });
    expect(s.muted).toBe(false);
    expect(s.volumes).toEqual(DEFAULTS);
  });

  it('uses the versioned key the rest of the museum’s storage follows', () => {
    expect(AUDIO_SETTINGS_KEY).toBe('museum.audio.v1');
  });

  it('round-trips through storage as {v:1, muted, volumes}', () => {
    const storage = fakeStorage();
    const a = new AudioSettings({ storage });
    a.setMuted(true);
    a.setVolume('music', 0.35);
    expect(a.save()).toBe(true);
    expect(JSON.parse(storage.map.get(AUDIO_SETTINGS_KEY))).toEqual({
      v: 1, muted: true, volumes: { ...DEFAULTS, music: 0.35 },
    });

    const b = new AudioSettings({ storage });
    expect(b.muted).toBe(true);
    expect(b.volumes.music).toBe(0.35);
  });

  it('starts from the defaults when the record is corrupt, missing or another version', () => {
    for (const raw of ['{not json', 'null', '[]', '"x"', JSON.stringify({ v: 2, muted: true })]) {
      const s = new AudioSettings({ storage: fakeStorage({ [AUDIO_SETTINGS_KEY]: raw }) });
      expect(s.muted, raw).toBe(false);
      expect(s.volumes, raw).toEqual(DEFAULTS);
    }
  });

  it('clamps stored volumes, defaults the unreadable ones, and accepts only a boolean muted', () => {
    const storage = fakeStorage({
      [AUDIO_SETTINGS_KEY]: JSON.stringify({
        v: 1, muted: 'yes', volumes: { master: 2, music: -1, ambience: 'loud', effects: 0.4 },
      }),
    });
    const s = new AudioSettings({ storage });
    expect(s.muted).toBe(false);
    expect(s.volumes).toEqual({ master: 1, music: 0, ambience: DEFAULT_VOLUME, effects: 0.4 });
  });

  it('swallows storage that throws on read and on write, and keeps working for the visit', () => {
    const storage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => {},
    };
    const s = new AudioSettings({ storage });
    expect(s.volumes).toEqual(DEFAULTS);
    expect(s.setMuted(true)).toBe(true);
    expect(s.save()).toBe(false);
    expect(s.muted).toBe(true);
  });

  it('works with no storage at all', () => {
    const s = new AudioSettings({ storage: null });
    s.setVolume('effects', 0.2);
    expect(s.save()).toBe(false);
    expect(s.volumes.effects).toBe(0.2);
  });

  it('emits onChange only for a real change', () => {
    const s = new AudioSettings({ storage: fakeStorage() });
    const seen = vi.fn();
    s.onChange.on(seen);

    s.setMuted(false); // already unmuted
    s.setVolume('music', DEFAULT_VOLUME); // already there
    s.setVolume('music', Number.NaN); // not a slider position
    s.setVolume('toString', 0.5); // not a bus
    expect(seen).not.toHaveBeenCalled();

    s.setMuted(true);
    s.setVolume('music', 0.5);
    s.setVolume('music', 7); // clamped to 1: still a change
    s.setVolume('music', 3); // clamped to 1 again: not a change
    expect(seen.mock.calls.map(([e]) => e.change)).toEqual(['muted', 'volume', 'volume']);
    expect(seen.mock.calls[2][0]).toMatchObject({ bus: 'music', volumes: { music: 1 } });
  });

  it('does not write on change, only on save, so a dragged slider is not a storm of writes', () => {
    const storage = fakeStorage();
    const s = new AudioSettings({ storage });
    for (let v = 0; v <= 1; v += 0.05) s.setVolume('master', v);
    expect(storage.setItem).not.toHaveBeenCalled();
    s.save();
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it('hands out a copy of the volumes, so a caller cannot change one behind its back', () => {
    const s = new AudioSettings({ storage: fakeStorage() });
    s.volumes.music = 0;
    expect(s.volumes.music).toBe(DEFAULT_VOLUME);
  });
});
