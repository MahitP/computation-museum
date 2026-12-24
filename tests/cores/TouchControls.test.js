import { describe, it, expect } from 'vitest';
import { touchKeys, stickMove, clampView } from '../../src/ui/TouchControls.js';

describe('touchKeys', () => {
  const faces = (keys, label) => touchKeys([{ keys, label }])[0];

  it('gives a single key its action as a face', () => {
    expect(faces('[ENTER]', 'RUN / STEP')).toEqual({ caption: '', keys: [{ key: 'Enter', face: 'Run / step', name: 'Run / step' }] });
    expect(faces('[SPACE]', 'MARK').keys[0].key).toBe(' ');
    expect(faces('[R]', 'RESET').keys[0].key).toBe('r');
  });

  it('spells out ranges, pairs and the four directions', () => {
    expect(faces('[1-7]', 'DROP').keys.map((k) => k.key)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(faces('[1][2][3]', 'STRATEGY').keys).toHaveLength(3);
    expect(faces('[-][=]', 'SPEED')).toMatchObject({ caption: 'Speed', keys: [{ key: '-', name: 'Speed less' }, { key: '=', face: '+' }] });
    expect(faces('[WASD]', 'MOVE').keys.map((k) => k.face)).toEqual(['←', '↑', '↓', '→']);
  });

  it('leaves typing to the text field', () => {
    expect(faces('[TYPE][ENTER]', 'CHECK').keys).toEqual([{ key: 'Enter', face: 'Check', name: 'Check' }]);
  });
});

describe('stickMove', () => {
  it('ignores a resting thumb, walks part way and runs at the rim', () => {
    expect(stickMove(2, -2)).toEqual({ x: 0, z: 0, run: false });
    const half = stickMove(0, -23);
    expect(half.z).toBeCloseTo(-0.5);
    expect(half.run).toBe(false);
    const past = stickMove(300, 0);
    expect(past).toEqual({ x: 1, z: 0, run: true });
  });
});

describe('clampView', () => {
  it('never magnifies less than 1 or shows past the picture', () => {
    expect(clampView({ zoom: 0.4, x: 50, y: 50 }, 800, 400)).toEqual({ zoom: 1, x: 0, y: 0 });
    expect(clampView({ zoom: 2, x: 5000, y: -5 }, 800, 400)).toEqual({ zoom: 2, x: 800, y: 0 });
  });

  it('stands the whole picture above the buttons, centred, until it is magnified', () => {
    expect(clampView({ zoom: 1, x: 0, y: 0 }, 800, 400, 0.75)).toEqual({ zoom: 1, x: -100, y: 0 });
    expect(clampView({ zoom: 2, x: 900, y: 900 }, 800, 400, 0.75)).toEqual({ zoom: 2, x: 400, y: 300 });
  });
});
