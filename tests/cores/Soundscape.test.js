import { describe, it, expect } from 'vitest';
import {
  LEVEL, DUCK, STRIDE_METRES, AMBIENCE_CROSSFADE_SECONDS, DEFAULT_VOLUME, GAIN_TAU,
  dbToGain, targetGains, advanceFootsteps, footstepVariation, crossfade,
  exhibitGainAt, EXHIBIT_ROLLOFF, musicTrackFor, sanitizeVolumes, sliderGain, assetTrim,
} from '../../src/core/audio/Soundscape.js';
import { MUSIC } from '../../src/audio/manifest.js';
import { WING_ORDER } from '../../src/world/wingIdentities.js';

/** Every sector the museum builds, plus 'closing', the Closing Room the plan still expects. */
const EVERY_SECTOR = ['atrium', 'archive', ...WING_ORDER, 'closing'];

describe('dbToGain', () => {
  it('maps the reference points correctly', () => {
    expect(dbToGain(0)).toBeCloseTo(1, 9);
    expect(dbToGain(-6)).toBeCloseTo(0.5012, 3);
    expect(dbToGain(-20)).toBeCloseTo(0.1, 6);
  });

  it('treats -60 and below as actual silence, not a tiny number', () => {
    // A gain of 0.001 still schedules work and still fights a fade-out. Zero is zero.
    expect(dbToGain(-60)).toBe(0);
    expect(dbToGain(-120)).toBe(0);
    expect(dbToGain(-Infinity)).toBe(0);
  });

  it('returns 0 rather than NaN for nonsense', () => {
    expect(dbToGain(NaN)).toBe(0);
    expect(dbToGain(undefined)).toBe(0);
  });
});

describe('a quiet bed everywhere (decision 2026-10-10)', () => {
  it('plays music in every sector, including every exhibit wing', () => {
    // The 2026-07-30 rule was the opposite (music only where nobody reads). The owner
    // reversed it on 2026-10-10, so this replaces "is silent in every single exhibit
    // wing" rather than deleting it, and it still fails by wing name: a future edit that
    // silences a wing has to say which one.
    for (const sector of EVERY_SECTOR) {
      expect(targetGains({ sector }).music, sector).toBeGreaterThan(0);
    }
  });

  it('gives the Archive its own piece and every other sector the main bed', () => {
    expect(musicTrackFor('archive')).toBe('archive');
    for (const sector of ['atrium', ...WING_ORDER, 'closing']) {
      expect(musicTrackFor(sector), sector).toBe('main');
    }
  });

  it('names no channel before the museum has resolved a sector', () => {
    expect(musicTrackFor(null)).toBe(null);
    expect(musicTrackFor(undefined)).toBe(null);
  });

  it('keeps room tone everywhere', () => {
    // Silence is not the goal. A room with no tone reads as a model, not a place.
    for (const sector of EVERY_SECTOR) {
      expect(targetGains({ sector }).ambience, sector).toBeGreaterThan(0);
    }
  });

  it('plays no music at all when the sector is unknown', () => {
    expect(targetGains({ sector: null }).music).toBe(0);
    expect(targetGains({}).music).toBe(0);
  });
});

describe('targetGains ducking', () => {
  it('ducks music and ambience while docked at an exhibit', () => {
    const world = targetGains({ focus: 'world', sector: 'atrium' });
    const docked = targetGains({ focus: 'exhibit', sector: 'atrium' });
    expect(docked.music).toBeLessThan(world.music);
    expect(docked.ambience).toBeLessThan(world.ambience);
  });

  it('ducks by the documented 12 dB at an exhibit, not by an arbitrary amount', () => {
    const world = targetGains({ focus: 'world', sector: 'atrium' });
    const docked = targetGains({ focus: 'exhibit', sector: 'atrium' });
    const ratio = docked.music / world.music;
    expect(20 * Math.log10(ratio)).toBeCloseTo(DUCK.exhibit.music, 6);
  });

  it('leaves exhibit effects at full level while docked', () => {
    // The visitor is operating the thing; its own sounds are the point.
    const world = targetGains({ focus: 'world', sector: 'atrium' });
    const docked = targetGains({ focus: 'exhibit', sector: 'atrium' });
    expect(docked.effects).toBeCloseTo(world.effects, 9);
  });

  it('ducks music by only the documented 6 dB in the menu, so its slider can be judged by ear', () => {
    const world = targetGains({ focus: 'world', sector: 'atrium' });
    const menu = targetGains({ focus: 'menu', sector: 'atrium' });
    const duckDb = 20 * Math.log10(menu.music / world.music);
    expect(duckDb).toBeCloseTo(DUCK.menu.music, 6);
    expect(duckDb).toBeGreaterThanOrEqual(-6 - 1e-9);
  });

  it('silences effects but not ambience when paused', () => {
    const menu = targetGains({ focus: 'menu', sector: 'atrium' });
    expect(menu.effects).toBe(0);
    expect(menu.ambience).toBeGreaterThan(0);
    expect(menu.music).toBeGreaterThan(0);
  });

  it('stops footsteps whenever the visitor is not walking the world', () => {
    for (const focus of ['exhibit', 'menu']) {
      expect(targetGains({ focus, sector: 'atrium' }).footsteps, focus).toBe(0);
    }
    expect(targetGains({ focus: 'world', sector: 'atrium' }).footsteps).toBeGreaterThan(0);
  });

  it('treats an unknown focus as the world, including one that names a prototype method', () => {
    const world = targetGains({ focus: 'world', sector: 'atrium' });
    for (const focus of ['toString', 'constructor', 'hasOwnProperty', 'nonsense']) {
      expect(targetGains({ focus, sector: 'atrium' }).music, focus).toBe(world.music);
      expect(targetGains({ focus, sector: 'atrium' }).effects, focus).toBe(world.effects);
    }
  });

  it('silences everything when muted, from any focus or sector', () => {
    for (const focus of ['world', 'exhibit', 'menu']) {
      const g = targetGains({ focus, sector: 'atrium', muted: true });
      expect(Object.values(g), focus).toEqual([0, 0, 0, 0]);
    }
  });

  it('treats the default slider (0.8) as "as designed", not as maximum', () => {
    // The default position has to already be right, or the design is only a suggestion.
    expect(DEFAULT_VOLUME).toBe(0.8);
    const byDefault = targetGains({ sector: 'atrium' });
    const explicit = targetGains({ sector: 'atrium', volumes: { master: 0.8, music: 0.8 } });
    expect(20 * Math.log10(byDefault.music)).toBeCloseTo(LEVEL.music, 6);
    expect(explicit.music).toBeCloseTo(byDefault.music, 12);
  });

  it('leaves +3.9 dB of headroom at the top of each slider', () => {
    expect(sliderGain(DEFAULT_VOLUME)).toBe(1);
    expect(20 * Math.log10(sliderGain(1))).toBeCloseTo(3.876, 3);
  });

  it('scales by the master slider as well as the per-bus one', () => {
    // Half the default travel is a quarter of the gain (-12 dB): the taper is squared.
    const half = targetGains({ sector: 'atrium', volumes: { master: 0.4 } });
    const full = targetGains({ sector: 'atrium' });
    expect(half.ambience).toBeCloseTo(full.ambience * 0.25, 9);
  });

  it('lands a measured asset at LEVEL.music LUFS, which is what LEVEL means now', () => {
    // A file measured at -20 LUFS (every encoded track is) through the default bus and
    // its trim comes out at the designed loudness, not 20 LU under it.
    const out = -20 + 20 * Math.log10(targetGains({ sector: 'atrium' }).music * assetTrim(-20));
    expect(out).toBeCloseTo(LEVEL.music, 6);
  });

  it('cannot clip even with Master and Music at 100%, given how the music is encoded', () => {
    // The loudest the bed can be is LEVEL.music plus both sliders' headroom, and no file
    // peaks further above its own loudness than the manifest measured. Raising
    // LEVEL.music past that margin fails here first.
    const loudest = 20 * Math.log10(targetGains({ sector: 'atrium', volumes: { master: 1, music: 1 } }).music);
    expect(loudest).toBeCloseTo(LEVEL.music + 2 * 20 * Math.log10(sliderGain(1)), 6);
    for (const { lufs, peak } of Object.values(MUSIC)) {
      for (const ext of ['ogg', 'm4a']) expect(loudest + peak[ext] - lufs[ext]).toBeLessThan(0);
    }
  });

  it('keeps ambience the quietest bed in the building', () => {
    // If room tone is audible as a sound rather than as a room, it is wrong.
    expect(LEVEL.ambience).toBeLessThan(LEVEL.music);
    expect(LEVEL.ambience).toBeLessThan(LEVEL.footstep);
  });
});

describe('advanceFootsteps', () => {
  it('fires one step per stride of travel', () => {
    const { steps, carry } = advanceFootsteps({ carry: 0, distance: STRIDE_METRES });
    expect(steps).toBe(1);
    expect(carry).toBeCloseTo(0, 9);
  });

  it('carries the remainder rather than losing it', () => {
    const a = advanceFootsteps({ carry: 0, distance: STRIDE_METRES * 0.6 });
    expect(a.steps).toBe(0);
    const b = advanceFootsteps({ carry: a.carry, distance: STRIDE_METRES * 0.6 });
    expect(b.steps).toBe(1);
  });

  it('owes more than one step after a long stall instead of dropping them', () => {
    // A frame that swallowed 3.5 strides at run speed genuinely owes three steps.
    expect(advanceFootsteps({ carry: 0, distance: STRIDE_METRES * 3.5 }).steps).toBe(3);
  });

  it('stays silent in the air and standing still', () => {
    expect(advanceFootsteps({ distance: 5, grounded: false }).steps).toBe(0);
    expect(advanceFootsteps({ distance: 0, moving: false }).steps).toBe(0);
    expect(advanceFootsteps({ distance: 5, moving: false }).steps).toBe(0);
  });

  it('preserves the accumulator across a jump rather than resetting mid-stride', () => {
    const mid = advanceFootsteps({ carry: 0, distance: STRIDE_METRES * 0.5 });
    const air = advanceFootsteps({ carry: mid.carry, distance: 2, grounded: false });
    expect(air.carry).toBeCloseTo(mid.carry, 9);
  });

  it('survives nonsense distance without throwing or firing', () => {
    for (const distance of [NaN, -3, undefined, Infinity]) {
      const r = advanceFootsteps({ carry: 0, distance });
      expect(Number.isFinite(r.carry), String(distance)).toBe(true);
      expect(r.steps, String(distance)).toBe(0);
    }
  });

  it('keeps pace with real locomotion speeds over a real distance', () => {
    // 2.5 s at walk speed 2.6 m/s is 6.5 m, which is 9 strides.
    let carry = 0; let steps = 0;
    for (let i = 0; i < 150; i += 1) {
      const r = advanceFootsteps({ carry, distance: 2.6 / 60 });
      carry = r.carry; steps += r.steps;
    }
    expect(steps).toBe(Math.floor(6.5 / STRIDE_METRES));
  });
});

describe('footstepVariation', () => {
  it('varies gain and rate so a corridor is not a metronome', () => {
    const rates = new Set();
    for (let i = 0; i < 7; i += 1) rates.add(footstepVariation(i).rate);
    expect(rates.size).toBe(7);
  });

  it('keeps the variation subtle rather than comic', () => {
    for (let i = 0; i < 40; i += 1) {
      const { gainDb, rate } = footstepVariation(i);
      expect(Math.abs(gainDb), `step ${i}`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(1 - rate), `step ${i}`).toBeLessThanOrEqual(0.05);
    }
  });

  it('is reproducible, which is why it takes an index and not a random source', () => {
    expect(footstepVariation(3)).toEqual(footstepVariation(3));
    expect(footstepVariation(10)).toEqual(footstepVariation(3));
  });

  it('handles a negative or fractional index without returning undefined', () => {
    for (const i of [-1, -8, 2.7, 0]) {
      expect(Number.isFinite(footstepVariation(i).rate), String(i)).toBe(true);
    }
  });
});

describe('crossfade', () => {
  it('is equal-power, so loudness holds through a room change', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const { from, to } = crossfade(t * AMBIENCE_CROSSFADE_SECONDS);
      expect(from * from + to * to, `t=${t}`).toBeCloseTo(1, 6);
    }
  });

  it('starts on the old room and ends on the new one', () => {
    expect(crossfade(0)).toEqual({ from: 1, to: 0 });
    const end = crossfade(AMBIENCE_CROSSFADE_SECONDS);
    expect(end.from).toBeCloseTo(0, 9);
    expect(end.to).toBeCloseTo(1, 9);
  });

  it('clamps past the end rather than overshooting into negative gain', () => {
    const past = crossfade(AMBIENCE_CROSSFADE_SECONDS * 5);
    expect(past.from).toBeCloseTo(0, 9);
    expect(past.to).toBeCloseTo(1, 9);
  });

  it('lands fully on the new room for a zero or nonsense duration', () => {
    expect(crossfade(1, 0)).toEqual({ from: 0, to: 1 });
    expect(crossfade(NaN)).toEqual({ from: 0, to: 1 });
  });
});

describe('exhibitGainAt — the wayfinding layer', () => {
  it('is loudest at the exhibit and inaudible beyond its range', () => {
    expect(exhibitGainAt(EXHIBIT_ROLLOFF.refDistance)).toBeCloseTo(1, 9);
    expect(exhibitGainAt(EXHIBIT_ROLLOFF.maxDistance)).toBe(0);
    expect(exhibitGainAt(50)).toBe(0);
  });

  it('falls away monotonically, so louder always means closer', () => {
    // This is what makes it navigable: a visitor turns toward the growing sound.
    let previous = Infinity;
    for (let d = 1.5; d < EXHIBIT_ROLLOFF.maxDistance; d += 0.5) {
      const g = exhibitGainAt(d);
      expect(g, `d=${d}`).toBeLessThan(previous);
      previous = g;
    }
  });

  it('is still faintly present across a room, which is the point', () => {
    // Audible enough at 6 m to draw attention, not enough to intrude.
    const g = exhibitGainAt(6);
    expect(g).toBeGreaterThan(0.15);
    expect(g).toBeLessThan(0.45);
  });

  it('does not divide by zero at the listener', () => {
    expect(exhibitGainAt(0)).toBe(1);
    expect(exhibitGainAt(-1)).toBe(1);
  });

  it('never exceeds 1 inside the reference distance, as a PannerNode clamps it', () => {
    // Unclamped, the inverse law gave 1.5 at 1 m and 150 at 1 cm.
    for (const d of [0.01, 0.25, 0.5, 1, 1.25, 1.49]) {
      expect(exhibitGainAt(d), `d=${d}`).toBe(1);
    }
  });

  it('reaches silence at its range continuously, with no click at the boundary', () => {
    // The old hard cut stepped from 0.167 to 0 between 8.99 m and 9 m.
    expect(Math.abs(exhibitGainAt(8.99) - exhibitGainAt(9))).toBeLessThan(0.01);
    expect(exhibitGainAt(8)).toBeCloseTo(0.1875, 9);
    let previous = exhibitGainAt(8);
    for (let d = 8.05; d <= 9.0001; d += 0.05) {
      const g = exhibitGainAt(d);
      expect(previous - g, `d=${d.toFixed(2)}`).toBeLessThan(0.02);
      expect(g, `d=${d.toFixed(2)}`).toBeLessThanOrEqual(previous);
      previous = g;
    }
  });

  it('is silent at an infinite or unplaceable distance rather than loud everywhere', () => {
    expect(exhibitGainAt(Infinity)).toBe(0);
    expect(exhibitGainAt(NaN)).toBe(0);
    expect(exhibitGainAt(undefined)).toBe(0);
    expect(exhibitGainAt(-Infinity)).toBe(1);
  });
});

describe('sanitizeVolumes — sliders and storage can carry nonsense', () => {
  it('clamps finite values and defaults everything else, bus by bus', () => {
    expect(sanitizeVolumes({
      music: undefined, master: 2, effects: -1, ambience: NaN,
    })).toEqual({ music: 0.8, master: 1, effects: 0, ambience: 0.8 });
  });

  it('defaults a missing, null or non-object input, and drops unknown keys', () => {
    const defaults = { master: 0.8, music: 0.8, ambience: 0.8, effects: 0.8 };
    expect(sanitizeVolumes()).toEqual(defaults);
    expect(sanitizeVolumes(null)).toEqual(defaults);
    expect(sanitizeVolumes('loud')).toEqual(defaults);
    expect(sanitizeVolumes({ music: '0.5', footsteps: 1 })).toEqual(defaults);
  });

  it('keeps targetGains finite and in range whatever the volumes say', () => {
    // A NaN reaching setTargetAtTime throws out of the fixed step; a negative gain
    // inverts the phase. Neither may come out of here.
    const nonsense = [
      { music: undefined }, { master: NaN }, { music: -1, master: 2 }, { effects: Infinity },
      { ambience: 'x' }, null, { master: -Infinity, music: 1e9 },
    ];
    for (const volumes of nonsense) {
      for (const focus of ['world', 'exhibit', 'menu', 'toString', undefined]) {
        const g = targetGains({ focus, sector: 'atrium', volumes });
        for (const [bus, value] of Object.entries(g)) {
          expect(Number.isFinite(value), `${JSON.stringify(volumes)} ${focus} ${bus}`).toBe(true);
          expect(value, `${JSON.stringify(volumes)} ${focus} ${bus}`).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('reads a missing or broken slider value as the default, not as silence', () => {
    // sliderGain alone would already keep the gain finite, by reading nonsense as 0.
    // A corrupt stored value should leave the museum as designed, not mute a bus.
    const designed = targetGains({ sector: 'atrium' });
    expect(targetGains({ sector: 'atrium', volumes: { music: undefined } }).music).toBe(designed.music);
    expect(targetGains({ sector: 'atrium', volumes: { master: NaN } })).toEqual(designed);
  });

  it('never lifts a bus past its slider headroom', () => {
    const loudest = targetGains({ sector: 'atrium', volumes: { master: 5, music: 5, effects: 5 } });
    const top = targetGains({ sector: 'atrium', volumes: { master: 1, music: 1, effects: 1 } });
    expect(loudest).toEqual(top);
  });
});

describe('sliderGain and assetTrim', () => {
  it('uses a squared taper, so the slider behaves like a volume control', () => {
    expect(20 * Math.log10(sliderGain(0.4))).toBeCloseTo(-12.04, 2);
    expect(20 * Math.log10(sliderGain(0.2))).toBeCloseTo(-24.08, 2);
    expect(sliderGain(0)).toBe(0);
    expect(sliderGain(-0.5)).toBe(0);
    expect(sliderGain(NaN)).toBe(0);
    expect(sliderGain(3)).toBe(sliderGain(1));
  });

  it('takes an asset\'s measured loudness out, and silences a missing measurement', () => {
    expect(assetTrim(-20)).toBeCloseTo(10, 9);
    expect(assetTrim(-14)).toBeCloseTo(dbToGain(14), 12);
    // A manifest typo should cost one track, not play it 20 dB too loud.
    expect(assetTrim(undefined)).toBe(0);
    expect(assetTrim(NaN)).toBe(0);
  });
});

describe('GAIN_TAU', () => {
  it('reaches silence for a hidden tab before the context is suspended at 120 ms', () => {
    // -60 dB is e^(-t/tau) = 0.001, so t = tau * ln(1000).
    expect(GAIN_TAU.suppress * Math.log(1000)).toBeLessThan(0.12);
  });

  it('makes a mute feel instant and an unmute ease in', () => {
    expect(GAIN_TAU.mute * Math.log(1000)).toBeLessThan(0.25);
    expect(GAIN_TAU.unmute).toBeGreaterThan(GAIN_TAU.mute * 5);
  });

  it('is positive and finite everywhere, since setTargetAtTime rejects anything else', () => {
    for (const [kind, tau] of Object.entries(GAIN_TAU)) {
      expect(Number.isFinite(tau) && tau > 0, kind).toBe(true);
    }
    expect(Object.isFrozen(GAIN_TAU)).toBe(true);
  });
});
