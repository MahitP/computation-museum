import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import { Seat } from '../../src/exhibits/blackjackTable/core/Seat.js';
import { stubTroika, buildExhibit, keys, statusText } from './consoleHarness.js';

let BlackjackTableExhibit;

beforeAll(async () => {
  stubTroika();
  ({ BlackjackTableExhibit } = await import('../../src/exhibits/blackjackTable/presenter/BlackjackTableExhibit.js'));
});

afterAll(() => { vi.restoreAllMocks(); });

/** Engaged, and stepped on the 0.30 s beat until it is the visitor's move (seed 19). */
async function atFirstMove() {
  const e = await buildExhibit(BlackjackTableExhibit, { seed: 19 });
  e.onEngage();
  let guard = 0;
  while (!e.core.canAct && guard < 200) { e.tick(1 / 60, { docked: true }); guard += 1; }
  return e;
}

describe('BlackjackTableExhibit — [D] during the first hand', () => {
  it('keeps the hand and its stake, and says why nothing was dealt', async () => {
    const e = await atFirstMove();
    expect(e.core.state.chips).toBe(190);
    const remaining = e.core.state.remaining;
    e.onIntent(keys('d'));
    expect(e.core.state.chips).toBe(190);
    expect(e.core.state.remaining).toBe(remaining);
    expect(e.core.phase).toBe('player');
    expect(statusText(e.readout)).toBe('FINISH THE HAND FIRST');
    // The notice gives way to the move after 1.5 s.
    for (let i = 0; i < 95; i += 1) e.tick(1 / 60, { docked: true });
    expect(statusText(e.readout)).toMatch(/^YOUR MOVE — \d+/);
  });
});

describe('BlackjackTableExhibit — waiting for the visitor costs nothing', () => {
  it('does not build the seat state on the steps it waits through', async () => {
    const e = await atFirstMove();
    const state = vi.spyOn(Seat.prototype, 'state', 'get');
    for (let i = 0; i < 120; i += 1) e.tick(1 / 60, { docked: true });
    expect(state).not.toHaveBeenCalled();
    state.mockRestore();
  });
});
