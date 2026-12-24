import { describe, it, expect } from 'vitest';
import { statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MUSIC, MUSIC_FORMATS, pickMusicFormat, musicUrl,
} from '../../src/audio/manifest.js';
import { assetUrl } from '../../src/core/assetUrl.js';
import { MAIN_ROTATION, ARCHIVE_PIECE } from '../../src/core/audio/MusicPlan.js';
import { assetTrim, LEVEL } from '../../src/core/audio/Soundscape.js';

/**
 * The manifest records measurements of files on disk. This checks it against the
 * disk, so a re-encode that is not copied into the manifest fails here instead of
 * playing a piece at the wrong loudness.
 */
describe('music manifest', () => {
  const ids = Object.keys(MUSIC);

  it('has every piece the music plan can ask for', () => {
    for (const id of [...MAIN_ROTATION, ARCHIVE_PIECE]) expect(MUSIC, id).toHaveProperty(id);
  });

  it('names a file that ships, in every format, within 2% of the recorded size', () => {
    for (const id of ids) {
      for (const { ext } of MUSIC_FORMATS) {
        const path = join('public', 'audio', `${MUSIC[id].file}.${ext}`);
        expect(existsSync(path), path).toBe(true);
        const actual = statSync(path).size;
        const recorded = MUSIC[id].bytes[ext];
        expect(Math.abs(actual - recorded) / recorded, path).toBeLessThan(0.02);
      }
    }
  });

  it('records a finite loudness near the encode target for every file', () => {
    // The encoder targets -20 LUFS. Anything outside -30..-14 is a typo or a bad
    // encode, and assetTrim would play it 6 dB or more off the design level.
    for (const id of ids) {
      for (const { ext } of MUSIC_FORMATS) {
        const lufs = MUSIC[id].lufs[ext];
        expect(Number.isFinite(lufs), `${id}.${ext}`).toBe(true);
        expect(lufs).toBeGreaterThanOrEqual(-30);
        expect(lufs).toBeLessThanOrEqual(-14);
      }
    }
  });

  it('lands every file within 0.1 LU of the music level once trimmed', () => {
    // The bus gain at the default slider is exactly dbToGain(LEVEL.music); the trim
    // removes the file's own loudness, so the product is the output loudness.
    for (const id of ids) {
      for (const { ext } of MUSIC_FORMATS) {
        const lufs = MUSIC[id].lufs[ext];
        const out = lufs + 20 * Math.log10(assetTrim(lufs) * 10 ** (LEVEL.music / 20));
        expect(out).toBeCloseTo(LEVEL.music, 6);
      }
    }
  });

  it('records a length for each format, and the two encodes agree to a frame', () => {
    for (const id of ids) {
      const { ogg, m4a } = MUSIC[id].seconds;
      expect(ogg).toBeGreaterThan(60);
      expect(Math.abs(ogg - m4a)).toBeLessThan(0.05);
    }
  });

  it('is frozen, so nothing at runtime can retune a measurement', () => {
    expect(Object.isFrozen(MUSIC)).toBe(true);
    expect(Object.isFrozen(MUSIC['morning-hall'].lufs)).toBe(true);
    expect(Object.isFrozen(MUSIC_FORMATS[0])).toBe(true);
  });
});

describe('pickMusicFormat', () => {
  const only = (...types) => (t) => (types.includes(t) ? 'probably' : '');

  it('takes Opus when the browser plays it', () => {
    expect(pickMusicFormat(only(MUSIC_FORMATS[0].type, MUSIC_FORMATS[1].type))).toBe('ogg');
  });

  it('falls back to AAC, as Safari before 18.4 needs', () => {
    expect(pickMusicFormat(only(MUSIC_FORMATS[1].type))).toBe('m4a');
  });

  it('treats "maybe" as a yes and the empty string as a no', () => {
    expect(pickMusicFormat((t) => (t === MUSIC_FORMATS[1].type ? 'maybe' : ''))).toBe('m4a');
  });

  it('returns null when neither plays, and when canPlayType throws', () => {
    expect(pickMusicFormat(() => '')).toBeNull();
    expect(pickMusicFormat(() => { throw new Error('no'); })).toBeNull();
  });
});

describe('musicUrl', () => {
  it('names each file through assetUrl, so it follows the deployed base', () => {
    // Under the test runner BASE_URL is '/', so the value alone cannot tell a
    // base-relative URL from one spelled from the origin root; equality with
    // assetUrl's answer can, and the source scan below covers the spelling.
    for (const id of Object.keys(MUSIC)) {
      for (const { ext } of MUSIC_FORMATS) {
        const url = musicUrl(id, ext);
        expect(url).toBe(assetUrl(`audio/${MUSIC[id].file}.${ext}`));
        expect(url).not.toMatch(/^(https?:)?\/\//);
      }
    }
  });

  it('resolves under a GitHub Pages sub-path the way the fonts do', () => {
    const deployed = assetUrl(`audio/${MUSIC['morning-hall'].file}.ogg`, {
      base: './', baseURI: 'https://mahitp.github.io/computation-museum/',
    });
    expect(deployed).toBe('https://mahitp.github.io/computation-museum/audio/morning-hall.ogg');
  });

  it('spells no audio path from the origin root anywhere in the audio runtime', () => {
    for (const file of ['manifest.js', 'MusicPlayer.js', 'AudioBus.js']) {
      const source = readFileSync(join('src', 'audio', file), 'utf8');
      expect(source, file).not.toMatch(/['"`]\/audio\//);
    }
  });
});
