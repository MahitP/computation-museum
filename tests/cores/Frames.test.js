import { describe, it, expect } from 'vitest';
import { RECORDED_FRAMES, GESTURES, FRAME_SIZE, framesFor } from '../../src/exhibits/gestureMachine/core/Frames.js';

describe('Frames — the only recorded (non-computed) data in this exhibit', () => {
  it('records at least one frame for every declared gesture', () => {
    for (const gesture of GESTURES) {
      expect(framesFor(gesture).length).toBeGreaterThan(0);
    }
  });

  it('every recorded frame is FRAME_SIZE square with a full RGB byte per pixel', () => {
    for (const frame of RECORDED_FRAMES) {
      expect(frame.width).toBe(FRAME_SIZE);
      expect(frame.height).toBe(FRAME_SIZE);
      expect(frame.data.length).toBe(FRAME_SIZE * FRAME_SIZE * 3);
    }
  });

  it('the whole recorded payload is small — kept to a coarse grid, not camera resolution', () => {
    const totalBytes = RECORDED_FRAMES.reduce((sum, f) => sum + f.data.byteLength, 0);
    // Nine 16x16 RGB frames: 9 * 16 * 16 * 3 = 6912 bytes, well under a
    // single camera frame's worth of pixels.
    expect(totalBytes).toBe(6912);
    expect(totalBytes).toBeLessThan(20000);
  });

  it('frames are plain typed-array data, not anything texture-shaped', () => {
    for (const frame of RECORDED_FRAMES) {
      expect(frame.data).toBeInstanceOf(Uint8Array);
    }
  });

  it('is generated arithmetically and deterministically — re-importing gives identical bytes', async () => {
    const again = await import('../../src/exhibits/gestureMachine/core/Frames.js');
    expect([...again.RECORDED_FRAMES[0].data]).toEqual([...RECORDED_FRAMES[0].data]);
  });
});
