import { describe, it, expect } from 'vitest';
import { SILENT_WAV, silentWavDataUri } from '../../src/audio/silence.js';

/**
 * The blessing clip is generated, not shipped, so nothing but this test says it is a
 * WAV a browser will play. Every header field is read back from the decoded bytes,
 * as a decoder would read them.
 */
const decode = (uri) => {
  const [prefix, b64] = uri.split(',');
  return { prefix, bytes: Buffer.from(b64, 'base64') };
};

describe('SILENT_WAV', () => {
  const { prefix, bytes } = decode(SILENT_WAV);
  const ascii = (at, n) => bytes.toString('latin1', at, at + n);

  it('is a base64 WAV data URI, which is local by construction', () => {
    expect(prefix).toBe('data:audio/wav;base64');
  });

  it('has a RIFF/WAVE header whose sizes add up', () => {
    expect(ascii(0, 4)).toBe('RIFF');
    expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(bytes.readUInt32LE(16)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  });

  it('is PCM, one channel, 8000 Hz, 8 bits', () => {
    expect(bytes.readUInt16LE(20)).toBe(1); // linear PCM
    expect(bytes.readUInt16LE(22)).toBe(1); // mono
    expect(bytes.readUInt32LE(24)).toBe(8000);
    expect(bytes.readUInt32LE(28)).toBe(8000); // byte rate
    expect(bytes.readUInt16LE(32)).toBe(1); // block align
    expect(bytes.readUInt16LE(34)).toBe(8);
  });

  it('is 400 samples (50 ms), every one at the 8-bit unsigned midpoint, which is silence', () => {
    const samples = bytes.subarray(44);
    expect(samples.length).toBe(400);
    expect(samples.every((b) => b === 128)).toBe(true);
  });

  it('builds other lengths the same way', () => {
    const { bytes: b } = decode(silentWavDataUri(8000));
    expect(b.length).toBe(44 + 8000);
    expect(b.readUInt32LE(40)).toBe(8000);
  });
});
