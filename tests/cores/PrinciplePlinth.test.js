import { describe, it, expect } from 'vitest';
import { plinthPlacement, evidenceTop, PLINTH_SIZE } from '../../src/ui3d/PrinciplePlinth.js';
import { wrapRowsSans } from '../../src/ui3d/TextMetrics.js';
import { PHILOSOPHY } from '../../src/exhibits/archive/story.js';
import { WING_IDENTITIES } from '../../src/world/wingIdentities.js';

describe('principles are assigned to wings that prove them', () => {
  it('gives every principle a home', () => {
    for (const item of PHILOSOPHY) {
      expect(item.wing, item.principle).toBeTruthy();
    }
  });

  it('names only real wings, or the Archive', () => {
    // A typo would silently produce a wing with no plinth and a principle nowhere.
    for (const item of PHILOSOPHY) {
      const known = item.wing === 'archive' || Boolean(WING_IDENTITIES[item.wing]);
      expect(known, `${item.principle} -> ${item.wing}`).toBe(true);
    }
  });

  it('puts at most one plinth in any wing', () => {
    // Two plinths would be placed at the identical computed spot and intersect.
    const counts = new Map();
    for (const item of PHILOSOPHY) {
      counts.set(item.wing, (counts.get(item.wing) ?? 0) + 1);
    }
    for (const [wing, n] of counts) expect(n, wing).toBe(1);
  });

  it('leaves only the ledger principle in the Archive', () => {
    const inArchive = PHILOSOPHY.filter((p) => p.wing === 'archive');
    expect(inArchive).toHaveLength(1);
    expect(inArchive[0].principle).toBe('Say which parts are yours.');
  });

  it('distributes the rest, rather than keeping the row', () => {
    expect(PHILOSOPHY.filter((p) => p.wing !== 'archive').length).toBeGreaterThanOrEqual(5);
  });
});

describe('plinthPlacement', () => {
  const room = { size: { x: 20, y: 6, z: 14 }, position: { x: 40, y: 0, z: -16 } };
  const door = { wall: 'west', offset: 5, width: 4, height: 3.2 };

  it('stands the plinth inside the room, not through a wall', () => {
    for (const wall of ['west', 'east', 'south', 'north']) {
      const p = plinthPlacement({ ...room, entrance: { ...door, wall } });
      const halfPlinth = Math.max(PLINTH_SIZE.w, PLINTH_SIZE.d) / 2;
      expect(p.x, `${wall} x`).toBeGreaterThan(room.position.x - room.size.x / 2 + halfPlinth - 0.01);
      expect(p.x, `${wall} x`).toBeLessThan(room.position.x + room.size.x / 2 - halfPlinth + 0.01);
      expect(p.z, `${wall} z`).toBeGreaterThan(room.position.z - room.size.z / 2 + halfPlinth - 0.01);
      expect(p.z, `${wall} z`).toBeLessThan(room.position.z + room.size.z / 2 - halfPlinth + 0.01);
    }
  });

  it('keeps clear of the walking line through the doorway', () => {
    // A visitor entering a west door walks east along the door's centre line. Furniture
    // on that line is furniture they walk into.
    const p = plinthPlacement({ ...room, entrance: door });
    const doorCentreZ = room.position.z - room.size.z / 2 + door.offset + door.width / 2;
    expect(Math.abs(p.z - doorCentreZ)).toBeGreaterThan(PLINTH_SIZE.d / 2 + 1.5);
  });

  it('sits near the entrance rather than in the middle of the room', () => {
    // The point is that it is seen on arrival; a plinth in the centre is an obstacle.
    const p = plinthPlacement({ ...room, entrance: door });
    const fromWest = p.x - (room.position.x - room.size.x / 2);
    expect(fromWest).toBeLessThan(room.size.x / 3);
  });

  it('refuses an unknown wall rather than placing furniture at the origin', () => {
    expect(() => plinthPlacement({ ...room, entrance: { ...door, wall: 'floor' } }))
      .toThrow(/unknown wall/);
  });

  it('honours a tighter room via its own inset and lateral', () => {
    const tight = plinthPlacement({ ...room, entrance: door, inset: 1.2, lateral: 2.0 });
    const wide = plinthPlacement({ ...room, entrance: door });
    expect(tight.x).toBeLessThan(wide.x);
    expect(tight.z).toBeGreaterThan(wide.z);
  });
});

describe('evidenceTop', () => {
  it('clears the principle however many lines it wraps to', () => {
    for (const item of PHILOSOPHY) {
      const lines = wrapRowsSans(item.principle, PLINTH_SIZE.w - 0.18, 0.1);
      expect(evidenceTop(item.principle), item.principle)
        .toBeLessThanOrEqual(0.54 - lines * 0.1 * 1.18);
    }
  });

  it('drops further for a principle that wraps than for one that does not', () => {
    expect(evidenceTop('Understand it well enough to teach it.'))
      .toBeLessThan(evidenceTop('Measure it.'));
  });
});
