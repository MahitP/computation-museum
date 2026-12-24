import { describe, it, expect } from 'vitest';
import { REFLECTIONS, REFLECTION_WINGS } from '../../src/exhibits/reflections.js';
import { BRIEFINGS } from '../../src/exhibits/briefings.js';
import { layoutReflection } from '../../src/ui3d/ReflectionPanel.js';

const WINGS = [
  'foundations', 'algorithms', 'dataStructures', 'graphics',
  'artificialIntelligence', 'softwareArchitecture', 'gallery', 'future',
];

describe('REFLECTIONS coverage', () => {
  it('reaches every one of the eight wings', () => {
    // The whole point of the redesign: Mahit is distributed through the building
    // rather than quarantined in the Archive. A wing with no reflection is a wing
    // that reveals nothing about him, so this fails by wing name.
    const covered = new Set(Object.keys(REFLECTIONS).map((id) => REFLECTION_WINGS[id]));
    for (const wing of WINGS) expect(covered.has(wing), wing).toBe(true);
  });

  it('only reflects on exhibits that actually exist', () => {
    // A typo'd id would silently produce no panel at all, which is exactly the sort
    // of absence that looks intentional and never gets noticed.
    for (const id of Object.keys(REFLECTIONS)) {
      expect(BRIEFINGS[id], `no exhibit '${id}'`).toBeTruthy();
    }
  });

  it('assigns a wing to every reflection', () => {
    for (const id of Object.keys(REFLECTIONS)) {
      expect(WINGS.includes(REFLECTION_WINGS[id]), `${id} -> ${REFLECTION_WINGS[id]}`).toBe(true);
    }
  });

  it('speaks in the first person, since that was the whole instruction', () => {
    for (const [id, r] of Object.entries(REFLECTIONS)) {
      expect(r.text, id).toMatch(/\b(I|my|me)\b/);
      // Third-person leakage would mean the museum describing him in his own panel.
      expect(r.text, `${id} slipped into third person`).not.toMatch(/\bMahit\b|\bhe\b|\bhis\b/);
    }
  });

  it('gives every reflection a heading and a real paragraph', () => {
    for (const [id, r] of Object.entries(REFLECTIONS)) {
      expect(r.heading, id).toBeTruthy();
      expect(r.heading.length, `${id} heading too long for the card`).toBeLessThanOrEqual(24);
      expect(r.text.length, `${id} too short to say anything`).toBeGreaterThan(80);
    }
  });

  it('stays subordinate to the briefing it stands opposite', () => {
    // His instruction: the museum must never become a museum about him, and the
    // projects are evidence rather than the subject. A reflection longer than the
    // exhibit's own four-section explanation would invert that.
    for (const [id, r] of Object.entries(REFLECTIONS)) {
      const b = BRIEFINGS[id];
      const briefingLength = [b.seeing, b.matters, b.concept, b.from].join(' ').length;
      expect(r.text.length, `${id} reflection outweighs its briefing`).toBeLessThan(briefingLength);
    }
  });

  it('claims no credential, score or metric that is not already established', () => {
    const prose = Object.values(REFLECTIONS).map((r) => r.text).join(' ');
    expect(prose).not.toMatch(/GPA|\b1380\b|\bAP\b|award|winner|prize/i);
    // Only two numerals survive, and neither is a boast: 2048 is a game's name and
    // 143,091 is his own measured word count. Anything else appearing here would be a
    // metric that needs a source, so the list is pinned rather than pattern-matched.
    const numbers = prose.match(/\b\d[\d,]{2,}\b/g) ?? [];
    expect(new Set(numbers)).toEqual(new Set(['2048', '143,091']));
  });
});

describe('layoutReflection', () => {
  const W = 1.15;

  it('measures a panel tall enough for the longest real reflection', () => {
    for (const [id, r] of Object.entries(REFLECTIONS)) {
      const laid = layoutReflection({ heading: r.heading, text: r.text, width: W });
      expect(Number.isFinite(laid.height), id).toBe(true);
      expect(laid.height, id).toBeGreaterThan(0);
      // Tall enough to hold heading plus every wrapped row, with the margins.
      expect(laid.height, id).toBeGreaterThanOrEqual(laid.headingHeight + laid.bodyHeight);
    }
  });

  it('grows with the text rather than staying a fixed size', () => {
    const short = layoutReflection({ heading: 'H', text: 'one line.', width: W });
    const long = layoutReflection({ heading: 'H', text: 'x '.repeat(200), width: W });
    expect(long.height).toBeGreaterThan(short.height);
  });

  it('never returns NaN, the failure that once rendered an invisible box', () => {
    for (const text of ['', null, undefined]) {
      const laid = layoutReflection({ heading: 'H', text, width: W });
      expect(Number.isNaN(laid.height), JSON.stringify(text)).toBe(false);
      expect(laid.rows).toBeGreaterThanOrEqual(1);
    }
  });

  it('drops the heading height when there is no heading', () => {
    const withHeading = layoutReflection({ heading: 'H', text: 'body', width: W });
    const without = layoutReflection({ heading: null, text: 'body', width: W });
    expect(without.height).toBeLessThan(withHeading.height);
    expect(without.headingHeight).toBe(0);
  });

  it('keeps every card shorter than the tallest briefing lectern', () => {
    // The panels stand opposite one another; a reflection taller than the briefing
    // would read as the main event.
    for (const [id, r] of Object.entries(REFLECTIONS)) {
      const laid = layoutReflection({ heading: r.heading, text: r.text, width: W });
      expect(laid.height, id).toBeLessThan(1.10);
    }
  });
});
