import { describe, it, expect } from 'vitest';
import {
  actionSizeFor, parseKeys, layoutKeys, layoutControls, capWidth, CAP,
} from '../../src/ui3d/ControlsMonolith.js';
import { blockWidth, interAdvance } from '../../src/ui3d/TextMetrics.js';
import { nextVisibility } from '../../src/core/TextLegibility.js';
import { ATRIUM_CONTROLS, ATRIUM_TOUCH_CONTROLS } from '../../src/world/wings/Atrium.js';

const ACTION = 0.105;
const WIDTH = 2.6;
const MARGIN = 0.119;
const fit = (keys, action, width = WIDTH) => actionSizeFor({ keys, action, width, actionSize: ACTION });
const inter = (text, size) => blockWidth(text, { size, advanceOf: interAdvance });

describe('parseKeys', () => {
  it('reads a chord as one group of caps and a spaced pair as two alternatives', () => {
    expect(parseKeys('[W][A][S][D]')).toEqual([['W', 'A', 'S', 'D']]);
    expect(parseKeys('[,]  [.]')).toEqual([[','], ['.']]);
    expect(parseKeys('[SHIFT]')).toEqual([['SHIFT']]);
  });

  it('gives every atrium row at least one cap', () => {
    for (const row of ATRIUM_CONTROLS) expect(layoutKeys(row.keys).caps.length, row.keys).toBeGreaterThan(0);
  });
});

describe('layoutKeys', () => {
  it('draws the legends from the starting view, even after they were hidden', () => {
    // 11.7 m: the opening camera to the farthest key, measured in the running museum.
    expect(nextVisibility({ visible: false, size: CAP.legend, distance: 11.7 })).toBe(true);
  });

  it('fits each legend inside its cap', () => {
    const legends = [...ATRIUM_CONTROLS, ...ATRIUM_TOUCH_CONTROLS].flatMap((row) => parseKeys(row.keys).flat());
    for (const legend of legends) {
      expect(legend.length * 0.6 * CAP.legend, legend).toBeLessThan(capWidth(legend));
    }
  });

  it('lays caps edge to edge without overlap, and spaces alternatives wider', () => {
    const { caps } = layoutKeys('[,]  [.]');
    const gap = (caps[1].x - caps[1].width / 2) - (caps[0].x + caps[0].width / 2);
    expect(gap).toBeCloseTo(CAP.orGap, 9);
    const chord = layoutKeys('[W][A][S][D]').caps;
    for (let i = 1; i < chord.length; i += 1) {
      expect((chord[i].x - chord[i].width / 2) - (chord[i - 1].x + chord[i - 1].width / 2)).toBeCloseTo(CAP.gap, 9);
    }
  });
});

describe('actionSizeFor', () => {
  it('leaves a label that fits at full size', () => {
    for (const { keys, action } of [...ATRIUM_CONTROLS, ...ATRIUM_TOUCH_CONTROLS]) {
      expect(fit(keys, action), `${keys} ${action}`).toBe(ACTION);
    }
  });

  it('shrinks a label that would run into the keys', () => {
    const shrunk = fit('[W][A][S][D]', 'turn — or move the mouse', 1.6);
    expect(shrunk).toBeLessThan(ACTION);
    expect(shrunk).toBeGreaterThan(0);
  });

  it('never returns a size whose text would overlap the keys', () => {
    const rows = [
      ...ATRIUM_CONTROLS.map(({ keys, action }) => [keys, action]),
      ['[W][A][S][D]', 'an absurdly long action label that cannot possibly fit'],
    ];
    for (const [keys, action] of rows) {
      const size = fit(keys, action);
      const total = layoutKeys(keys).width + inter(action, size) + 0.14;
      expect(total, `${keys} ${action}`).toBeLessThanOrEqual(WIDTH - MARGIN * 2 + 1e-9);
    }
  });

  it('reports zero when the keys alone leave no room', () => {
    // Better than a negative size, which would mirror the text.
    expect(fit('[AN][EXTREMELY][LONG][KEY][COMBINATION][INDEED]', 'x', 1.0)).toBe(0);
  });

  it('shrinks further as the label grows', () => {
    const a = fit('[E]', 'use an exhibit that is here and there and everywhere else');
    const b = fit('[E]', 'use an exhibit that is here and there and everywhere else, and also over there somewhere');
    expect(b).toBeLessThan(a);
  });
});

describe('layoutControls', () => {
  const laid = layoutControls({ title: 'CONTROLS', rows: ATRIUM_CONTROLS, width: WIDTH });

  it('is no wider than it is allowed, and holds every action inside the panel', () => {
    expect(laid.width).toBeLessThanOrEqual(WIDTH);
    for (const row of laid.rows) {
      expect(laid.actionX + inter(row.action, row.size), row.action).toBeLessThanOrEqual(laid.width / 2 - MARGIN + 1e-9);
    }
  });

  it('keeps every cap inside the panel and every row apart', () => {
    for (const [i, row] of laid.rows.entries()) {
      for (const cap of row.caps) {
        expect(laid.left + cap.x + cap.width / 2).toBeLessThan(laid.actionX);
      }
      expect(row.y + CAP.unit / 2).toBeLessThanOrEqual(laid.height / 2 + 1e-9);
      expect(row.y - CAP.unit / 2).toBeGreaterThanOrEqual(-laid.height / 2 + MARGIN - 1e-9);
      if (i > 0) expect(laid.rows[i - 1].y - row.y).toBeGreaterThan(CAP.unit);
    }
  });
});
