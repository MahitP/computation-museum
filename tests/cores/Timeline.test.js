import { describe, it, expect } from 'vitest';
import { layoutStations, stationWidth } from '../../src/exhibits/archive/core/Timeline.js';
import { TIMELINE, PHILOSOPHY, LEARNING, IDENTITY, CORE } from '../../src/exhibits/archive/story.js';

const SPAN = 15.6;

describe('layoutStations', () => {
  it('keeps every plate edge inside the wall, clear of both corners', () => {
    // The plate's edge, not its centre. The old version of this test added the half
    // width to both sides of the comparison, so it could not fail, and the Archive's
    // end plates ran 0.28 m into its side walls (audit-7).
    for (const count of [1, 2, 5, TIMELINE.length, 12]) {
      for (const margin of [0, 0.1, 0.6]) {
        const centres = layoutStations({ count, span: SPAN, margin });
        const half = stationWidth({ count, span: SPAN, margin }) / 2;
        for (const centre of centres) {
          expect(Math.abs(centre) + half, `${count} @ ${margin}`).toBeLessThanOrEqual(SPAN / 2 - margin + 1e-9);
        }
      }
    }
  });

  it('fills the span: the end plates reach exactly to the margin when uncapped', () => {
    const margin = 0.1;
    const centres = layoutStations({ count: TIMELINE.length, span: SPAN, margin });
    const half = stationWidth({ count: TIMELINE.length, span: SPAN, margin }) / 2;
    expect(centres[centres.length - 1] + half).toBeCloseTo(SPAN / 2 - margin, 9);
  });

  it('lays the Archive\'s eight stations at the pitch and width audit-7 worked out', () => {
    // span 15.57 (the south wall less its inset), gap 0.22, clearance 0.1.
    const centres = layoutStations({ count: 8, span: 15.57 });
    expect(centres[1] - centres[0]).toBeCloseTo(1.949, 3);
    expect(stationWidth({ count: 8, span: 15.57 })).toBeCloseTo(1.729, 3);
  });

  it('spaces stations evenly', () => {
    const centres = layoutStations({ count: 8, span: SPAN });
    const gaps = centres.slice(1).map((c, i) => +(c - centres[i]).toFixed(9));
    expect(new Set(gaps).size).toBe(1);
  });

  it('is symmetric about the wall centre', () => {
    const centres = layoutStations({ count: 8, span: SPAN });
    expect(centres[0]).toBeCloseTo(-centres[centres.length - 1], 9);
  });

  it('puts a single station in the middle rather than at one end', () => {
    expect(layoutStations({ count: 1, span: SPAN })).toEqual([0]);
  });

  it('returns nothing for a nonsense count instead of throwing', () => {
    for (const count of [0, -3, NaN, undefined, null, 'six']) {
      expect(layoutStations({ count, span: SPAN }), String(count)).toEqual([]);
    }
  });

  it('orders stations earliest first, so walking the wall walks the chronology', () => {
    const centres = layoutStations({ count: 5, span: SPAN });
    expect([...centres].sort((a, b) => a - b)).toEqual(centres);
  });
});

describe('stationWidth', () => {
  it('leaves a real gap between neighbouring plates', () => {
    const gap = 0.22;
    const centres = layoutStations({ count: TIMELINE.length, span: SPAN });
    const width = stationWidth({ count: TIMELINE.length, span: SPAN, gap });
    const pitch = centres[1] - centres[0];
    expect(width).toBeLessThanOrEqual(pitch - gap + 1e-9);
    expect(width).toBeGreaterThan(0);
  });

  it('narrows as stations are added, so a ninth cannot overlap the eighth', () => {
    const eight = stationWidth({ count: 8, span: SPAN });
    const twelve = stationWidth({ count: 12, span: SPAN });
    expect(twelve).toBeLessThan(eight);
  });

  it('caps the width so two stations do not become two billboards', () => {
    expect(stationWidth({ count: 2, span: 40, max: 2.4 })).toBe(2.4);
  });

  it('never returns a negative width, however cramped the wall', () => {
    expect(stationWidth({ count: 40, span: 2 })).toBeGreaterThanOrEqual(0);
    expect(stationWidth({ count: 0, span: SPAN })).toBe(0);
  });
});

describe('the story content itself', () => {
  it('has a source recorded for every timeline station and principle', () => {
    // The rule the file's header states, made executable: an unsourced line is how
    // invented biography gets in, so it must fail here rather than reach a wall.
    const allowed = new Set(['PDF', 'SAID', 'REPO', 'PDF + REPO', 'PDF + SAID']);
    for (const station of TIMELINE) {
      expect(allowed.has(station.source), `${station.title}: ${station.source}`).toBe(true);
    }
    for (const item of PHILOSOPHY) {
      expect(allowed.has(item.source), `${item.principle}: ${item.source}`).toBe(true);
    }
  });

  it('keeps the honest principles, which are the ones about things going wrong', () => {
    const principles = PHILOSOPHY.map((p) => p.principle);
    expect(principles).toContain('Expect the unexpected.');
    expect(principles).toContain('Nothing is ever finished.');
  });

  it('gives every principle a concrete artefact, not an adjective', () => {
    for (const item of PHILOSOPHY) {
      expect(item.evidence, item.principle).toBeTruthy();
      expect(item.evidence.length, item.principle).toBeGreaterThan(30);
    }
  });

  it('claims CS50 only as in progress, and never as completed', () => {
    // Guards the one fact I was told is unverified. If a future edit upgrades it
    // without Mahit saying so, this fails.
    const prose = JSON.stringify([...TIMELINE, ...LEARNING, ...CORE]);
    expect(prose).toMatch(/CS50, in progress|CS50 in progress/);
    expect(prose).not.toMatch(/CS50.{0,24}(completed|complete\b|finished)/i);
  });

  it('carries no scores, GPA or date of birth', () => {
    const prose = JSON.stringify([IDENTITY, ...TIMELINE, ...LEARNING, ...PHILOSOPHY, ...CORE]);
    expect(prose).not.toMatch(/\b1[0-6]\d0\b|\b[3-7]\d0\b|\b[2-5]\.\d\d\b/);
    expect(prose).not.toMatch(/GPA|SAT score|scored a \d/i);
    expect(prose).not.toMatch(/\b\d\d\/\d\d\b|\b200\d\b/);
  });

  it('speaks in the first person throughout, since the museum now speaks as him', () => {
    // The rewrite that mattered: "he taught himself Python" is a label on a specimen.
    for (const station of TIMELINE) {
      expect(station.body, station.title).not.toMatch(/\bMahit\b|\bhis\b|\bhe\b/);
    }
    for (const item of CORE) {
      expect(item.body, item.heading).toMatch(/\bI\b|\bmy\b|\bme\b/);
      expect(item.body, `${item.heading} slipped into third person`).not.toMatch(/\bMahit\b|\bhis\b/);
    }
  });

  it('answers each of the five things a repository cannot tell you', () => {
    // why-I-build, why-I-teach, what-the-move-changed, what-I-am-aiming-at.
    const ids = CORE.map((c) => c.id);
    for (const id of ['why', 'teach', 'schools', 'ahead']) expect(ids, id).toContain(id);
    for (const item of CORE) expect(item.body.length, item.heading).toBeGreaterThan(200);
  });

  it('names no town, per the school-and-state instruction', () => {
    const prose = JSON.stringify([IDENTITY, ...TIMELINE, ...LEARNING, ...PHILOSOPHY, ...CORE]);
    expect(prose).not.toMatch(/Dayton|Monmouth Junction|Jersey City|Kendall Park/);
    expect(JSON.stringify(IDENTITY)).toMatch(/New Jersey/);
  });

  it('reads in chronological order', () => {
    expect(TIMELINE[0].when).toBe('2nd grade');
    expect(TIMELINE[TIMELINE.length - 1].when).toBe('Now');
  });
});
