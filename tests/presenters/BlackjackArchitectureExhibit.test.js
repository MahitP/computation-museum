import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import {
  stubTroika, buildExhibit, keys, ENTER, statusText,
} from './consoleHarness.js';

let BlackjackArchitectureExhibit;

beforeAll(async () => {
  stubTroika();
  ({ BlackjackArchitectureExhibit } = await import('../../src/exhibits/blackjackArchitecture/presenter/BlackjackArchitectureExhibit.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

/** Engaged, with reduced motion so a step's messages land in one docked tick. */
async function engaged() {
  const e = await buildExhibit(BlackjackArchitectureExhibit, { ctx: { motion: { reduced: true } } });
  e.onEngage();
  return e;
}

const tick = (e, n = 1) => { for (let i = 0; i < n; i += 1) e.tick(1 / 60, { docked: true }); };

describe('BlackjackArchitectureExhibit — the channel count', () => {
  it('reads as a number of the fifteen channels, from engage through settlement', async () => {
    const e = await engaged();
    expect(statusText(e.readout)).toMatch(/^0\/15 CHANNELS — /);
    e.onIntent(ENTER);
    tick(e);
    const lit = e.map.trace.usedCount;
    expect(lit).toBeGreaterThan(0);
    expect(statusText(e.readout)).toMatch(new RegExp(`^${lit}/15 CHANNELS — \\d+ MSG$`));
    let guard = 0;
    while (e.core.phase !== 'done' && guard < 100) { e.onIntent(ENTER); tick(e); guard += 1; }
    expect(e.core.phase).toBe('done');
    expect(statusText(e.readout)).toMatch(/^\d+\/15 CHANNELS — /);
    expect(statusText(e.readout)).not.toMatch(/undefined|NaN|null/);
  });
});

describe('BlackjackArchitectureExhibit — [D] mid-hand', () => {
  it('keeps the hand and its stake, and says why nothing was dealt', async () => {
    const e = await engaged();
    for (let i = 0; i < 3; i += 1) { e.onIntent(ENTER); tick(e); }
    const { phase, chips, messageCount } = e.core.state;
    expect(phase).not.toBe('done');
    e.onIntent(keys('d'));
    tick(e);
    expect(e.core.state.phase).toBe(phase);
    expect(e.core.state.chips).toBe(chips);
    expect(e.core.state.messageCount).toBe(messageCount);
    expect(statusText(e.readout)).toBe('FINISH THE HAND FIRST');
    // The notice gives way to the channel line after 1.5 s.
    tick(e, 95);
    expect(statusText(e.readout)).toMatch(/^\d+\/15 CHANNELS — \d+ MSG$/);
  });

  it('deals as before once the hand is done, with no notice', async () => {
    const e = await engaged();
    let guard = 0;
    while (e.core.phase !== 'done' && guard < 100) { e.onIntent(ENTER); tick(e); guard += 1; }
    e.onIntent(keys('d'));
    tick(e);
    expect(e.core.phase).not.toBe('done');
    expect(statusText(e.readout)).toMatch(/^\d+\/15 CHANNELS — /);
  });

  it('a reset clears the notice at once', async () => {
    const e = await engaged();
    for (let i = 0; i < 3; i += 1) { e.onIntent(ENTER); tick(e); }
    e.onIntent(keys('d'));
    expect(statusText(e.readout)).toBe('FINISH THE HAND FIRST');
    e.onIntent(keys('/'));
    expect(statusText(e.readout)).toMatch(/^0\/15 CHANNELS — /);
  });
});

describe('BlackjackArchitectureExhibit — [R] RUN', () => {
  it('a held [R] toggles the run once, not at the key-repeat rate', async () => {
    const e = await engaged();
    // One press and its auto-repeats in one fixed step, then more repeats after.
    e.onIntent({ text: ['r', 'r'], textRepeats: [false, true], backspaces: 0 });
    expect(e._running).toBe(true);
    e.onIntent({ text: ['r'], textRepeats: [true], backspaces: 0 });
    expect(e._running).toBe(true);
    // A fresh press still pauses it, and an intent without textRepeats is all presses.
    e.onIntent({ text: ['r'], textRepeats: [false], backspaces: 0 });
    expect(e._running).toBe(false);
    e.onIntent({ text: ['r'], backspaces: 0 });
    expect(e._running).toBe(true);
  });
});
