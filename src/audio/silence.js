/**
 * A clip of silence, as a data URI, for blessing media elements.
 *
 * WebKit lets a media element start audible playback on its own only once a play()
 * on that same element has happened inside a user gesture; the permission is per
 * element, not per page. The museum's Archive element first plays when the visitor
 * walks into the Archive, from the fixed step, long after any gesture. So in the
 * first gesture every element that has nothing to play yet is given this clip and
 * played, and from then on it may start whatever it is given.
 *
 * Generated rather than shipped: a canonical 44-byte RIFF/WAVE header followed by
 * 8-bit unsigned PCM at the midpoint (128 is zero for unsigned 8-bit), mono, 8 kHz.
 * 400 samples is 50 ms, long enough to count as playback and short enough to finish
 * unheard. A data URI is local by construction, so blessing makes no request.
 */

const SAMPLE_RATE = 8000;
const SILENT_SAMPLE = 128;

/** Little-endian bytes of `value`, `width` bytes wide, as a binary string. */
function le(value, width) {
  let s = '';
  for (let i = 0; i < width; i += 1) s += String.fromCharCode((value >>> (8 * i)) & 0xff);
  return s;
}

/** `samples` of silence as a `data:audio/wav;base64,...` URI. */
export function silentWavDataUri(samples = 400) {
  const n = Math.max(1, Math.trunc(samples));
  const header = 'RIFF' + le(36 + n, 4) + 'WAVE'
    + 'fmt ' + le(16, 4) // PCM format chunk is 16 bytes
    + le(1, 2) // audio format 1: linear PCM
    + le(1, 2) // one channel
    + le(SAMPLE_RATE, 4)
    + le(SAMPLE_RATE, 4) // byte rate: rate x channels x 1 byte
    + le(1, 2) // block align
    + le(8, 2) // bits per sample
    + 'data' + le(n, 4);
  const body = String.fromCharCode(SILENT_SAMPLE).repeat(n);
  return `data:audio/wav;base64,${btoa(header + body)}`;
}

export const SILENT_WAV = silentWavDataUri(400);
