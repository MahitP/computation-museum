import { assetUrl } from '../core/assetUrl.js';

/**
 * The music files in `public/audio/`, and what was measured about each one.
 *
 * Every number here is a measurement, not a target. `scripts/compose-music.mjs` prints a
 * `MANIFEST` line per encoded file after re-measuring it, and these values are copied
 * from that run (2026-12-24): the integrated loudness ffmpeg's loudnorm reports for the
 * file as encoded, its true peak in dB, its size in bytes, and its length in seconds. The loudness is what
 * `assetTrim` takes back out, so the music bus's level is the level a visitor hears;
 * it is recorded per format because the two encoders do not land on exactly the same
 * figure (Morning Hall: −19.99 LUFS as Opus, −20.01 as AAC). AudioManifest.test.js checks
 * every size against the file on disk, so a re-encode that forgets this file fails.
 *
 * Opus at 80 kb/s VBR in Ogg is the primary format: every current browser plays it,
 * Safari from 18.4. AAC-LC at 96 kb/s in MP4 is for the Safari versions before that,
 * which decode Opus only inside CAF. Each browser fetches one format, only the pieces
 * it actually reaches, and nothing at all before the visitor's first gesture.
 */

/** In order of preference; `pickMusicFormat` takes the first the browser can play. */
export const MUSIC_FORMATS = Object.freeze([
  Object.freeze({ ext: 'ogg', type: 'audio/ogg; codecs="opus"' }),
  Object.freeze({ ext: 'm4a', type: 'audio/mp4; codecs="mp4a.40.2"' }),
]);

const track = (t) => Object.freeze({
  ...t, lufs: Object.freeze(t.lufs), peak: Object.freeze(t.peak), bytes: Object.freeze(t.bytes), seconds: Object.freeze(t.seconds),
});

/**
 * Written for this building by `scripts/compose-music.mjs`. The first three are the main
 * rotation (`MusicPlan.MAIN_ROTATION`); First Drafts is the Archive's own piece.
 */
export const MUSIC = Object.freeze({
  'morning-hall': track({
    title: 'Morning Hall',
    file: 'morning-hall',
    seconds: { ogg: 108.317, m4a: 108.31 },
    lufs: { ogg: -19.99, m4a: -20.01 },
    peak: { ogg: -6.12, m4a: -6.36 },
    bytes: { ogg: 1543773, m4a: 1326315 },
  }),
  'long-gallery': track({
    title: 'Long Gallery',
    file: 'long-gallery',
    seconds: { ogg: 101.314, m4a: 101.308 },
    lufs: { ogg: -20.01, m4a: -20.02 },
    peak: { ogg: -5.36, m4a: -5.56 },
    bytes: { ogg: 1335534, m4a: 1238502 },
  }),
  'after-closing': track({
    title: 'After Closing',
    file: 'after-closing',
    seconds: { ogg: 113.734, m4a: 113.727 },
    lufs: { ogg: -19.99, m4a: -20.00 },
    peak: { ogg: -6.58, m4a: -6.23 },
    bytes: { ogg: 1610094, m4a: 1398343 },
  }),
  'first-drafts': track({
    title: 'First Drafts',
    file: 'first-drafts',
    seconds: { ogg: 94.27, m4a: 94.263 },
    lufs: { ogg: -20.00, m4a: -20.01 },
    peak: { ogg: -7.04, m4a: -7.09 },
    bytes: { ogg: 1284373, m4a: 1147523 },
  }),
});

/**
 * The first format `canPlayType` does not reject, or null when it rejects them all
 * (then the museum has no music, and says nothing about it).
 *
 * `canPlayType` answers `''`, `'maybe'` or `'probably'`; anything but the empty string
 * is a yes. With the codec named, as here, a browser that can play the file answers
 * `'probably'`. A throwing `canPlayType` counts as a no.
 */
export function pickMusicFormat(canPlayType) {
  for (const f of MUSIC_FORMATS) {
    let answer = '';
    try { answer = canPlayType(f.type); } catch { answer = ''; }
    if (answer) return f.ext;
  }
  return null;
}

/** The URL of one piece in one format, under the deployed base (see core/assetUrl.js). */
export const musicUrl = (id, ext) => assetUrl(`audio/${MUSIC[id].file}.${ext}`);
