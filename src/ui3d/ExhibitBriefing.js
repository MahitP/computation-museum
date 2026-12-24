import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from './DiegeticText.js';
import { MaterialLibrary } from '../world/build/Materials.js';
import { wrapRowsSans, blockWidth, interAdvance } from './TextMetrics.js';
import { KIT, roundedBox, basePlate, disposePart } from '../world/build/Kit.js';
import {
  SIGN, INK, INTER_METRICS, signBox, hairline, interBaselineDrop,
} from './SignKit.js';

/**
 * The raked lectern that stands in front of an exhibit and explains it.
 *
 * The museum could always tell a visitor *which keys did something* — every console
 * carries a title, a control legend and a live readout. What it never said was what
 * the thing in front of them was, or why it was worth their attention. An audit put
 * a number on it: 132 words of explanatory prose across nine wings, about eight per
 * exhibit, with only one of sixteen exhibits carrying any description of its own.
 *
 * So this is deliberately prose, not labels. Four sections, in the order a stranger
 * needs them:
 *
 *   SEEING   — what is physically in front of you, in plain language
 *   MATTERS  — why anyone cares, connected to something outside this building
 *   CONCEPT  — the named idea, so a visitor can go and read more elsewhere
 *   FROM     — where it came from: a real repository, quoted, or this museum
 *
 * One shared component and not sixteen copies, for the reason the five hand-rolled
 * control legends demonstrated: copies drift, and the fifth was found only by
 * grepping for leftovers.
 *
 * Raked rather than vertical because a visitor reads it while walking up to the
 * exhibit, not while docked — the dock camera frames the console, and a panel in
 * that shot would be competing with the thing it is describing.
 *
 * ## How it is built (the signage exemplar; DOCS/KIT.md)
 *
 * A folded black-steel reading box with 6 mm radiused corners, at the rake, on a
 * flat black-steel blade stem and a 12 mm weighted base plate. The box is the
 * signage family's steel box (SignKit.signBox): a 12 mm tray lip over a pan set
 * well back, so its edge reads as folded sheet rather than a 50 mm board, and a
 * graphite inset recessed 4 mm behind a dark reveal and an even steel rim. Title
 * and prose are Inter; a short brass rule under the title is the one accent.
 *
 * Each section opens with its name run in, in small tracked brass caps, and a
 * clear em or so of air before the prose: the name set in the body's own size
 * and colour ran straight into the sentence after it. The prose is padded with
 * spaces to the name's measured width (`sectionText`), so the wrap that sizes
 * the panel is still the wrap troika sets.
 *
 * The face's outer box is exactly `width` x `height` x `PANEL_DEPTH`, steel and
 * inset together, so Exhibit.footprints measures the same raked box it always
 * did (tests/integration/exhibitFootprints.test.js).
 */

/**
 * Inter wants more lead than the mono did at 1.15: prose set solid at caption size
 * reads as a block. 1.25 is the tightest that still separates the lines at a
 * glance from the walking line.
 */
const LINE_HEIGHT = 1.25;
const RAKE = -Math.PI * 0.28;

/** The reading box's outer depth, steel body and graphite inset together. */
const PANEL_DEPTH = 0.05;
/** From the box's edge to the text: the steel rim, the reveal and the inset's own margin. */
const MARGIN = SIGN.rim + SIGN.reveal + SIGN.margin;
/** Between sections: about two thirds of a line, so each reads as a paragraph. */
const SECTION_GAP = 0.036;
/** Space between the title and the brass rule under it, and the rule and the first section. */
const RULE_GAP = 0.024;
const RULE = Object.freeze({ width: 0.16, height: 0.003, depth: 0.0015 });

/** The stem: a flat blade, and the plate it stands on. */
const STEM = Object.freeze({ width: 0.14, depth: 0.04 });
const BASE = Object.freeze({ width: 0.56, depth: 0.38 });

/** Body and title tracking, so layout and drawing agree. Inter is set at its own spacing. */
const BODY_SPACING = 0;
const TITLE_SPACING = 0;

/**
 * The run-in section name: small tracked caps, brass (the lectern's one accent,
 * also its rule), and the air between it and the prose.
 */
const LABEL = Object.freeze({ size: 0.04, spacing: 0.12, gap: 0.03 });

/**
 * One section as troika sets it: the prose, its first line indented by spaces
 * to clear the run-in name drawn over the indent. Exported so the wrap test
 * measures the string the lectern really draws.
 */
export function sectionText(label, body, bodySize = TYPE_SCALE.caption) {
  if (!label) return body;
  const name = blockWidth(label, { size: LABEL.size, letterSpacing: LABEL.spacing, advanceOf: interAdvance });
  const space = interAdvance(' ') * bodySize + BODY_SPACING * bodySize;
  return `${' '.repeat(Math.ceil((name + LABEL.gap) / space))}${body}`;
}

/**
 * The type the briefing is set in, exported so the wrap test sets troika the
 * same way.
 */
export const BRIEFING_TYPE = Object.freeze({
  font: 'sans',
  titleSize: TYPE_SCALE.label,
  bodySize: TYPE_SCALE.caption,
  lineHeight: LINE_HEIGHT,
  bodySpacing: BODY_SPACING,
  titleSpacing: TITLE_SPACING,
  margin: MARGIN,
});

/**
 * Pure: how tall the panel has to be to hold this briefing, and where each section
 * sits on it.
 *
 * Separated out because it is the part that can silently produce nonsense — a bad
 * line-height import once turned it into `NaN`, with the panel rendering as an
 * invisible degenerate box and nothing failing.
 *
 * Rows come from `wrapRowsSans`, troika's own greedy word wrap replayed on Inter's
 * advance widths. It never counts fewer rows than troika sets (kerning in running
 * text only tightens), and at most one more, which TroikaWrap.test.js checks on
 * every section of every briefing; the text blocks are re-stacked from troika's own
 * measurement when it arrives (ExhibitBriefing._restack), so an over-count only
 * costs a little extra margin at the foot of the panel. The title is measured the
 * same way, so a name long enough to wrap pushes the sections down instead of under
 * it.
 */
export function layoutBriefing({
  lines, width, title = '', titleSize = TYPE_SCALE.label, bodySize = TYPE_SCALE.caption,
  margin = MARGIN, gap = SECTION_GAP, lineHeight = LINE_HEIGHT,
}) {
  const textWidth = width - margin * 2;
  const titleRows = title ? wrapRowsSans(String(title), textWidth, titleSize, TITLE_SPACING) : 0;
  const titleHeight = titleRows * titleSize * lineHeight;
  // The title block ends with its brass rule: a gap, the rule, a gap.
  let content = titleHeight + (title ? RULE_GAP * 2 + RULE.height : gap);
  const sections = lines.map((text) => {
    const rows = wrapRowsSans(text, textWidth, bodySize, BODY_SPACING);
    const height = rows * bodySize * lineHeight;
    content += height + gap;
    return { text, rows, height };
  });
  const height = content + margin * 2 - gap;
  return { height, textWidth, titleRows, titleHeight, sections };
}

/** Section order is the order a stranger needs them in. */
const SECTIONS = [
  ['SEEING', 'seeing'],
  ['MATTERS', 'matters'],
  ['CONCEPT', 'concept'],
  ['FROM', 'from'],
];

export class ExhibitBriefing {
  /**
   * @param title    the exhibit's name
   * @param briefing an entry from `exhibits/briefings.js`
   * @param width    panel width; the lectern is sized to fit the text it holds
   * @param materials the shared MaterialLibrary; without one (a test) the lectern
   *   makes and later disposes a flat library of its own
   */
  constructor({ title, briefing, width = 1.15, materials = null }) {
    this.width = width;
    this.group = new THREE.Group();
    this.group.name = 'exhibitBriefing';
    this._texts = [];
    this._ownLibrary = materials ? null : new MaterialLibrary(null);
    const library = materials ?? this._ownLibrary;

    const lines = SECTIONS
      .map(([label, key]) => [label, briefing?.[key]])
      .filter(([, body]) => typeof body === 'string' && body.length > 0);

    // The panel is measured from its content rather than guessed at, with the same
    // wrap troika will apply (see layoutBriefing), so adding a sentence cannot
    // silently overflow the board it sits on.
    const laid = layoutBriefing({
      lines: lines.map(([label, body]) => sectionText(label, body)),
      title,
      width,
    });
    const { textWidth, sections: wrapped } = laid;
    this.height = laid.height;
    const height = this.height;

    // Panel and text share one raked group, so the rake is applied once and the
    // text never has to be positioned in the tilted frame by hand.
    this._face = new THREE.Group();
    this._face.rotation.x = RAKE;
    this.group.add(this._face);

    // The folded steel box (SignKit.signBox): its outer box is exactly width x
    // height x PANEL_DEPTH, so the footprint is the one it always was.
    const box = signBox(library, { width, height, depth: PANEL_DEPTH, name: 'lectern' });
    this._face.add(box);
    const { insetFront } = box.userData;

    const faceZ = box.userData.faceZ;
    const left = -textWidth / 2;
    let cursor = height / 2 - MARGIN;
    this._blocks = [];

    if (title) {
      const titleText = createText({
        font: FONT.sans,
        text: title,
        size: TYPE_SCALE.label,
        color: INK.title,
        letterSpacing: TITLE_SPACING,
        lineHeight: LINE_HEIGHT,
        anchorX: 'left',
        anchorY: 'top',
        maxWidth: textWidth,
      });
      titleText.position.set(left, cursor, faceZ);
      this._face.add(titleText);
      this._texts.push(titleText);
      cursor -= laid.titleHeight + RULE_GAP;

      // The brass rule under the title: the lectern's one accent.
      const rule = hairline(library, { width: RULE.width, height: RULE.height, depth: RULE.depth, name: 'lecternRule' });
      rule.position.set(left + RULE.width / 2, cursor - RULE.height / 2, insetFront + RULE.depth / 2);
      this._face.add(rule);
      cursor -= RULE.height + RULE_GAP;
      this._blocks.push({ text: titleText, estimate: laid.titleHeight, gap: RULE_GAP * 2 + RULE.height, rule });
    }

    // The run-in name sits on the prose's first baseline: its cap top this far
    // below the prose's top.
    const labelDrop = interBaselineDrop(TYPE_SCALE.caption, LINE_HEIGHT) - INTER_METRICS.capHeight * LABEL.size;
    wrapped.forEach(({ text, height: blockHeight }, index) => {
      const body = createText({
        font: FONT.sans,
        text,
        size: TYPE_SCALE.caption,
        color: INK.body,
        letterSpacing: BODY_SPACING,
        lineHeight: LINE_HEIGHT,
        anchorX: 'left',
        anchorY: 'top',
        maxWidth: textWidth,
      });
      body.position.set(left, cursor, faceZ);
      this._face.add(body);
      this._texts.push(body);
      const name = createText({
        font: FONT.sans,
        text: lines[index][0],
        size: LABEL.size,
        color: INK.accent,
        letterSpacing: LABEL.spacing,
        lineHeight: 1,
        anchorX: 'left',
        anchorY: 'top-cap',
      });
      name.position.set(left, cursor - labelDrop, faceZ);
      this._face.add(name);
      this._texts.push(name);
      this._blocks.push({ text: body, estimate: blockHeight, gap: SECTION_GAP, label: name, labelDrop });
      cursor -= blockHeight + SECTION_GAP;
    });
    for (const { text } of this._blocks) {
      text.addEventListener('synccomplete', () => this._restack());
    }

    // The bracket that carries the box on the stem: a short steel block under its
    // centre, raked with it, so the stem visibly holds the panel up.
    const bracket = new THREE.Mesh(roundedBox(0.34, 0.14, 0.05, KIT.radius.small), library.get('blackSteel'));
    bracket.name = 'lecternBracket';
    bracket.position.z = -PANEL_DEPTH / 2 - 0.025 + 0.002;
    bracket.receiveShadow = true;
    bracket.castShadow = true;
    this._face.add(bracket);

    // Stem and base, sized for the standing height in `place`.
    this._stem = new THREE.Mesh(roundedBox(STEM.width, 1, STEM.depth, 0.004), library.get('blackSteel'));
    this._stem.name = 'lecternStem';
    this._stem.castShadow = true;
    this._stem.receiveShadow = true;
    this._base = basePlate(library, { width: BASE.width, depth: BASE.depth });
    this._stand = new THREE.Group();
    this._stand.add(this._stem, this._base);
    this.group.add(this._stand);
    this.place({ x: 0, y: 0, z: 0 });
  }

  /**
   * Re-stacks the text blocks from troika's own measurement once it has laid
   * them out, so the Inter estimate's occasional extra row becomes margin at
   * the foot of the panel rather than a gap between two sections.
   */
  _restack() {
    let cursor = this.height / 2 - MARGIN;
    for (const block of this._blocks) {
      const bounds = block.text.textRenderInfo?.blockBounds;
      const real = bounds ? bounds[3] - bounds[1] : block.estimate;
      const used = Math.min(block.estimate, real);
      block.text.position.y = cursor;
      if (block.label) block.label.position.y = cursor - block.labelDrop;
      if (block.rule) block.rule.position.y = cursor - used - RULE_GAP - RULE.height / 2;
      cursor -= used + block.gap;
    }
  }

  /** Stands the lectern with its panel centre at `height`, facing `yaw`. */
  place({ x, y, z, yaw = 0, height = 1.12 }) {
    this.group.position.set(x, y + height, z);
    this.group.rotation.y = yaw;
    this.placedHeight = height;
    const thickness = KIT.base.thickness;
    // The stem runs from the plate to the panel's centre, inside the bracket.
    const length = height - thickness;
    this._stem.scale.y = length;
    this._stem.position.y = -height + thickness + length / 2;
    this._base.position.y = -height + thickness / 2;
    return this;
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._texts = [];
    disposePart(this.group);
    this._ownLibrary?.dispose();
  }
}
