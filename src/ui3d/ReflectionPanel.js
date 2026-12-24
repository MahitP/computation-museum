import * as THREE from 'three';
import { createText, disposeText, FONT, TYPE_SCALE } from './DiegeticText.js';
import { MaterialLibrary } from '../world/build/Materials.js';
import { wrapRowsSans } from './TextMetrics.js';
import { KIT, tube, discPlate, roundedBox, disposePart } from '../world/build/Kit.js';
import { SIGN, signBox } from './SignKit.js';

/**
 * The oak card that stands opposite an exhibit's briefing and says what the exhibit
 * meant to the person who built it.
 *
 * ## Why it is a separate object rather than a fifth section on the lectern
 *
 * Adding `LEARNED` to `ExhibitBriefing` would have been four lines — its `SECTIONS`
 * list already drops any key that is not a non-empty string, so a null reflection
 * would have omitted itself. It was rejected deliberately: the briefing is the
 * museum's institutional voice, and a personal aside spliced into the same panel
 * makes the panel longer and the voice muddier. Two objects, two voices, and a
 * visitor can read either one alone.
 *
 * ## Oak, not dark trim
 *
 * Every explanatory surface in this building is a dark panel with cool text. This one
 * is oak, and it is the only oak object that carries prose. That is the whole signal:
 * where the museum is speaking, the panel is dark; where Mahit is speaking, it is
 * warm. No legend explains it and none is needed — a visitor who reads two of these
 * has already learnt the convention.
 *
 * Built as the lectern's smaller sibling, so the two read as one family with two
 * voices: the same folded black-steel tray (SignKit.signBox), here a slim edge band
 * round an oak face instead of a graphite one, on a round 38 mm stem and a disc
 * plate rather than the lectern's blade. Set in Inter, dark ink on the oak.
 *
 * ## Deliberately smaller than the briefing it faces
 *
 * His instruction was that the museum must never become a museum about him, and that
 * the projects are evidence rather than the subject. So this panel is narrower, holds
 * one short paragraph rather than four sections, and is only legible from close up.
 * Skipping every one of them costs a visitor none of the computer science.
 */
const LINE_HEIGHT = 1.3;
const RAKE = -Math.PI * 0.22;
const PANEL_DEPTH = 0.045;
/** The steel edge band round the oak: thinner than the lectern's rim. */
const BAND = 0.01;
/** Box edge to text: the band, the reveal and the family's inset margin. */
const MARGIN = BAND + SIGN.reveal + SIGN.margin;
const HEADING_GAP = 0.026;
/** The stem's foot: a round plate, lighter than the lectern's rectangle. */
const BASE_RADIUS = 0.17;
/** Oak tiles per metre on the kit's metre UVs: a quarter of the floor's 1 / 1.7. */
const VENEER_REPEAT = 0.15;

/** Letter spacing of the heading and the body, shared by layout and drawing. */
const HEADING_SPACING = 0.09;
const BODY_SPACING = 0;

/**
 * Ink on oak. The cool ramp is the museum's colour and would undo the point of the
 * material change, and the oak is light enough that light text vanishes: a warm
 * near-black for the prose, a lighter brown for the small caps over it.
 */
const BODY_INK = 0x221e1a;
const HEADING_INK = 0x4a3c2c;

/**
 * Pure: the panel height needed for a heading plus a wrapped paragraph.
 *
 * Same approach and the same reason as `layoutBriefing`: a panel measured from its
 * content cannot be silently overflowed by adding a sentence. The `NaN` height that
 * once rendered an invisible degenerate box, and reported no error while doing it,
 * came from guessing at this rather than computing it.
 *
 * Rows are troika's own word wrap replayed on Inter's advances (`wrapRowsSans`),
 * which never counts fewer rows than troika sets and at most one more; the text is
 * re-centred on the oak from troika's own measurement when it arrives, so an
 * over-count is shared out as margin above and below rather than left at the foot.
 * The heading is measured too, at its own 0.09 em spacing, rather than assumed to be
 * one line.
 */
export function layoutReflection({
  heading, text, width,
  headingSize = TYPE_SCALE.caption, bodySize = TYPE_SCALE.caption,
  margin = MARGIN, gap = HEADING_GAP, lineHeight = LINE_HEIGHT,
}) {
  const textWidth = width - margin * 2;
  const rows = wrapRowsSans(String(text ?? ''), textWidth, bodySize, BODY_SPACING);
  const bodyHeight = rows * bodySize * lineHeight;
  const headingRows = heading
    ? wrapRowsSans(String(heading).toUpperCase(), textWidth, headingSize, HEADING_SPACING)
    : 0;
  const headingHeight = heading ? headingRows * headingSize * lineHeight + gap : 0;
  return {
    height: headingHeight + bodyHeight + margin * 2,
    textWidth,
    rows,
    headingRows,
    bodyHeight,
    headingHeight,
  };
}

/** The type the card is set in, exported so the wrap test sets troika the same way. */
export const REFLECTION_TYPE = Object.freeze({
  font: 'sans',
  size: TYPE_SCALE.caption,
  lineHeight: LINE_HEIGHT,
  headingSpacing: HEADING_SPACING,
  bodySpacing: BODY_SPACING,
});

export class ReflectionPanel {
  /**
   * @param reflection an entry from `exhibits/reflections.js`
   * @param width      panel width; narrower than a briefing on purpose
   * @param materials  the shared MaterialLibrary; without one (a test) the card
   *   makes and later disposes a flat library of its own
   */
  constructor({ reflection, width = 1.0, materials = null }) {
    this.width = width;
    this.group = new THREE.Group();
    this.group.name = 'reflectionPanel';
    this._texts = [];
    this._ownLibrary = materials ? null : new MaterialLibrary(null);
    const library = materials ?? this._ownLibrary;

    const laid = layoutReflection({
      heading: reflection.heading,
      text: reflection.text,
      width,
    });
    this.height = laid.height;
    const { textWidth } = laid;

    this._face = new THREE.Group();
    this._face.rotation.x = RAKE;
    this.group.add(this._face);

    // A veneer, not floorboards: the oak's 1.7 m tile stretched four times, so a
    // card shows one wide leaf of grain instead of a run of plank seams.
    const veneer = library.withRepeat('oakFloor', VENEER_REPEAT);
    const box = signBox(library, {
      width, height: this.height, depth: PANEL_DEPTH, rim: BAND, inset: veneer, name: 'card',
    });
    this._face.add(box);
    const faceZ = box.userData.faceZ;
    const top = this.height / 2 - MARGIN;
    const left = -textWidth / 2;
    this._top = top;
    this._estimate = laid.headingHeight + laid.bodyHeight;

    this._heading = null;
    if (reflection.heading) {
      this._heading = createText({
        font: FONT.sans,
        text: reflection.heading.toUpperCase(),
        size: TYPE_SCALE.caption,
        color: HEADING_INK,
        letterSpacing: HEADING_SPACING,
        lineHeight: LINE_HEIGHT,
        anchorX: 'left',
        anchorY: 'top',
        maxWidth: textWidth,
      });
      this._heading.position.set(left, top, faceZ);
      this._face.add(this._heading);
      this._texts.push(this._heading);
    }
    this._headingHeight = laid.headingHeight;

    this._body = createText({
      font: FONT.sans,
      text: reflection.text,
      size: TYPE_SCALE.caption,
      color: BODY_INK,
      letterSpacing: BODY_SPACING,
      lineHeight: LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'top',
      maxWidth: textWidth,
    });
    this._body.position.set(left, top - laid.headingHeight, faceZ);
    this._face.add(this._body);
    this._texts.push(this._body);
    for (const t of this._texts) t.addEventListener('synccomplete', () => this._centre());

    // The cleat the card is fixed to the stem by, raked with it.
    const cleat = new THREE.Mesh(roundedBox(0.16, 0.1, 0.03, KIT.radius.small), library.get('blackSteel'));
    cleat.name = 'cardCleat';
    cleat.position.z = -PANEL_DEPTH / 2 - 0.015 + 0.002;
    cleat.castShadow = true;
    this._face.add(cleat);

    this._post = new THREE.Mesh(tube(KIT.stem.radius, 1), library.get('blackSteel'));
    this._post.name = 'cardStem';
    this._post.castShadow = true;
    this._base = new THREE.Mesh(discPlate(BASE_RADIUS, KIT.base.thickness), library.get('blackSteel'));
    this._base.name = 'cardBase';
    this._base.castShadow = true;
    this._base.receiveShadow = true;
    this.group.add(this._post, this._base);
  }

  /**
   * Centres the text on the oak once troika has measured it, so the estimate's
   * occasional extra row is shared as margin top and bottom.
   */
  _centre() {
    let used = this._headingHeight;
    const bounds = this._body.textRenderInfo?.blockBounds;
    used += bounds ? Math.min(bounds[3] - bounds[1], this._estimate - this._headingHeight) : this._estimate - this._headingHeight;
    const slack = Math.max(0, this._estimate - used) / 2;
    if (this._heading) this._heading.position.y = this._top - slack;
    this._body.position.y = this._top - this._headingHeight - slack;
  }

  /** Stands the card with its panel centre at `height`, facing `yaw`. */
  place({ x, y, z, yaw = 0, height = 1.06 }) {
    this.group.position.set(x, y + height, z);
    this.group.rotation.y = yaw;
    const thickness = KIT.base.thickness;
    this._post.scale.y = height - thickness;
    this._post.position.y = -height + thickness;
    this._base.position.y = -height;
    return this;
  }

  dispose() {
    for (const t of this._texts) disposeText(t);
    this._texts = [];
    disposePart(this.group);
    this._ownLibrary?.dispose();
  }
}
