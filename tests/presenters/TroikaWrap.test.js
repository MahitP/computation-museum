import { describe, it, expect, afterAll } from 'vitest';
import {
  MONO, SANS, troikaRows, restoreGlobals,
} from '../helpers/troikaTypesetter.js';
import { wrapRowsMono, wrapRowsSans } from '../../src/ui3d/TextMetrics.js';
import { layoutBriefing, BRIEFING_TYPE, sectionText } from '../../src/ui3d/ExhibitBriefing.js';
import { layoutReflection, REFLECTION_TYPE } from '../../src/ui3d/ReflectionPanel.js';
import { markerLayout } from '../../src/ui3d/WingMarker.js';
import { BRIEFINGS } from '../../src/exhibits/briefings.js';
import { REFLECTIONS } from '../../src/exhibits/reflections.js';
import { WING_IDENTITIES, WING_ORDER } from '../../src/world/wingIdentities.js';
import { CORE, TIMELINE } from '../../src/exhibits/archive/story.js';
import { CORE_SITES, CORE_TYPE } from '../../src/world/wings/Archive.js';
import { stationWidth } from '../../src/exhibits/archive/core/Timeline.js';
import { PLAQUE as foundations } from '../../src/world/wings/Foundations.js';
import { PLAQUE as algorithms } from '../../src/world/wings/Algorithms.js';
import { PLAQUE as dataStructures } from '../../src/world/wings/DataStructures.js';
import { PLAQUE as graphics } from '../../src/world/wings/Graphics.js';
import { PLAQUE as ai } from '../../src/world/wings/ArtificialIntelligence.js';
import { PLAQUE as gallery } from '../../src/world/wings/Gallery.js';
import { PLAQUE as future, RESERVED_PLAQUE } from '../../src/world/wings/FutureExperiments.js';
import { DECK_PLAQUE } from '../../src/world/wings/SoftwareArchitecture.js';
import { ORIGIN_PLAQUE } from '../../src/world/wings/Atrium.js';

/**
 * The synchronous wrap (TextMetrics.js) against troika's real typesetter, run in node
 * on the museum's own font files (tests/helpers/troikaTypesetter.js).
 *
 * Every panel in the building that is sized before troika has laid its text out is
 * sized from these counts, so this is the check that the counts are troika's: for the
 * mono face, exactly, on every real string; for Inter, never short, because the plaque
 * estimate leaves out kerning and errs long.
 */
afterAll(() => restoreGlobals());

const SECTIONS = [['SEEING', 'seeing'], ['MATTERS', 'matters'], ['CONCEPT', 'concept'], ['FROM', 'from']];
const LINE = 1.15;

describe('wrapRowsMono matches troika', () => {
  it('is checking a real layout: troika wraps a long line into several', async () => {
    const text = 'the quick brown fox jumps over the lazy dog '.repeat(3);
    const rows = await troikaRows({ text, font: MONO, fontSize: 0.055, maxWidth: 1.0, letterSpacing: 0.005, lineHeight: LINE });
    // 132 characters at 0.033 m: 30 to a 1 m line, so five rows.
    expect(rows).toBe(5);
    expect(wrapRowsMono(text, 1.0, 0.055, 0.005)).toBe(5);
  });
});

describe('wrapRowsSans never undercounts troika', () => {
  it('on the Archive\'s core paragraphs and timeline plates', async () => {
    const { body } = CORE_TYPE;
    for (const item of CORE) {
      const site = CORE_SITES[item.id];
      const real = await troikaRows({
        text: item.body, font: SANS, fontSize: body.size, maxWidth: site.width,
        letterSpacing: body.spacing, lineHeight: body.lineHeight,
      });
      expect(wrapRowsSans(item.body, site.width, body.size, body.spacing), item.id).toBeGreaterThanOrEqual(real);
    }
    const textWidth = stationWidth({ count: TIMELINE.length, span: 16 - 0.43 }) - 0.2;
    for (const station of TIMELINE) {
      for (const [text, size] of [[station.title, 0.1], [station.body, 0.07]]) {
        const real = await troikaRows({ text, font: SANS, fontSize: size, maxWidth: textWidth });
        expect(wrapRowsSans(text, textWidth, size), text.slice(0, 30)).toBeGreaterThanOrEqual(real);
      }
    }
  }, 30000);

  const PLAQUES = {
    foundations, algorithms, dataStructures, graphics, ai, gallery, future,
    reserved: RESERVED_PLAQUE, deck: DECK_PLAQUE, origin: ORIGIN_PLAQUE,
  };

  it('on every reflection card and its heading, set in Inter since the overhaul', async () => {
    const { size, lineHeight, headingSpacing, bodySpacing } = REFLECTION_TYPE;
    expect(REFLECTION_TYPE.font).toBe('sans');
    for (const [id, reflection] of Object.entries(REFLECTIONS)) {
      const laid = layoutReflection({ heading: reflection.heading, text: reflection.text, width: 1.15 });
      const body = await troikaRows({
        text: reflection.text, font: SANS, fontSize: size, maxWidth: laid.textWidth,
        letterSpacing: bodySpacing, lineHeight,
      });
      expect(laid.rows, id).toBeGreaterThanOrEqual(body);
      expect(laid.rows - body, id).toBeLessThanOrEqual(1);
      if (reflection.heading) {
        const heading = await troikaRows({
          text: reflection.heading.toUpperCase(), font: SANS, fontSize: size, maxWidth: laid.textWidth,
          letterSpacing: headingSpacing, lineHeight,
        });
        expect(laid.headingRows, `${id} heading`).toBeGreaterThanOrEqual(heading);
      }
    }
  }, 30000);

  it('on every section and title of every briefing lectern, set in Inter since the overhaul', async () => {
    const width = 1.6;
    const { bodySize, titleSize, bodySpacing, titleSpacing, lineHeight } = BRIEFING_TYPE;
    expect(BRIEFING_TYPE.font).toBe('sans');
    let exact = 0;
    let total = 0;
    for (const [id, briefing] of Object.entries(BRIEFINGS)) {
      const lines = SECTIONS.filter(([, key]) => briefing[key]).map(([label, key]) => sectionText(label, briefing[key]));
      const laid = layoutBriefing({ lines, width, title: id });
      for (const section of laid.sections) {
        const real = await troikaRows({
          text: section.text, font: SANS, fontSize: bodySize, maxWidth: laid.textWidth,
          letterSpacing: bodySpacing, lineHeight,
        });
        expect(section.rows, `${id}: ${section.text.slice(0, 40)}`).toBeGreaterThanOrEqual(real);
        expect(section.rows - real, `${id}: ${section.text.slice(0, 40)}`).toBeLessThanOrEqual(1);
        exact += section.rows === real ? 1 : 0;
        total += 1;
      }
      const title = await troikaRows({
        text: id, font: SANS, fontSize: titleSize, maxWidth: laid.textWidth, letterSpacing: titleSpacing, lineHeight,
      });
      expect(laid.titleRows, `${id} title`).toBeGreaterThanOrEqual(title);
    }
    // Over-counting is the rare case, not the rule.
    expect(exact / total).toBeGreaterThan(0.8);
  }, 30000);

  it('on every wing sign question, set in Inter since the overhaul', async () => {
    for (const id of WING_ORDER) {
      for (const width of [5.6, 6.4]) {
        const { question } = WING_IDENTITIES[id];
        const laid = markerLayout({ question, width });
        const real = await troikaRows({
          text: question, font: SANS, fontSize: 0.2, maxWidth: laid.textWidth,
          letterSpacing: -0.005, lineHeight: 1.15,
        });
        expect(laid.rows, `${id} @ ${width}`).toBeGreaterThanOrEqual(real);
        expect(laid.rows - real, `${id} @ ${width}`).toBeLessThanOrEqual(1);
      }
    }
  }, 30000);

  it('on every plaque body and title, and is at most one row long', async () => {
    for (const [id, { title, body, width }] of Object.entries(PLAQUES)) {
      const textWidth = width - 0.16;
      for (const [text, size, spacing] of [[body, 0.075, 0], [title, 0.105, 0]]) {
        const real = await troikaRows({ text, font: SANS, fontSize: size, maxWidth: textWidth, letterSpacing: spacing });
        const estimate = wrapRowsSans(text, textWidth, size, spacing);
        expect(estimate, `${id}: ${text.slice(0, 30)}`).toBeGreaterThanOrEqual(real);
        expect(estimate - real, `${id}: ${text.slice(0, 30)}`).toBeLessThanOrEqual(1);
      }
    }
  }, 30000);
});
