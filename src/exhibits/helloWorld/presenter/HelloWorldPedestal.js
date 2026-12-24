import * as THREE from 'three';
import { Exhibit } from '../../Exhibit.js';
import { SourceDocument, HELLO_WORLD_SOURCE, HELLO_WORLD_META } from '../core/SourceDocument.js';
import { createText, disposeText, FONT, TYPE_SCALE } from '../../../ui3d/DiegeticText.js';
import { EngagePlate } from '../../../ui3d/EngagePlate.js';
import { PALETTE } from '../../../world/build/Materials.js';
import {
  KIT, engageStrip, screen as kitScreen, roundedBox, roundedPanel, frame, tube,
} from '../../../world/build/Kit.js';
import { caseworkPlinth, disposeCasework, CASE } from './casework.js';

const LINE_INTERVAL = 0.34;

// --- Lectern geometry -------------------------------------------------
//
// The reading face is seated on the plinth top rather than floating in
// front of it: its bottom edge sinks a few millimetres into the plinth
// (FACE_EMBED) at a point well inside the plinth's own footprint
// (FACE_BOTTOM_Z), so it reads as one mounted object rather than a
// hovering slab. Derived, not eyeballed, so the seating stays correct if
// any of the inputs change.
const PLINTH_TOP_Y = 1.0;
const FACE_WIDTH = 1.36;
const FACE_HEIGHT = 0.92;
const FACE_DEPTH = 0.03;
const FACE_TILT = -0.3;
const FACE_EMBED = 0.005;
const FACE_BOTTOM_Z = 0.15;
const FACE_Y = (PLINTH_TOP_Y - FACE_EMBED) + (FACE_HEIGHT / 2) * Math.cos(FACE_TILT);
const FACE_Z = FACE_BOTTOM_Z + (FACE_HEIGHT / 2) * Math.sin(FACE_TILT);
// The source text is centred in the face's local frame (see build()), so
// the face's own world Y is also the text block's vertical centre.
const FACE_CENTER_Y = FACE_Y;
const FACE_TOP_Y = FACE_Y + (FACE_HEIGHT / 2) * Math.cos(FACE_TILT);

// The dock frames the whole object — plinth base (with its engraved
// nameplate) through the lectern top — rather than zooming to the reading
// face alone. Panning to fit more of the object doesn't change the FOV or
// dock distance, so it doesn't touch the legibility gate: text on the face
// renders at the same pixel size regardless of how the shot is cropped.
const DOCK_LOOKAT_Y = FACE_TOP_Y / 2;
const DOCK_CAMERA_Y = DOCK_LOOKAT_Y + 0.35;

// Tightened from troika's 1.45 default so the full 13-line reveal (see
// HELLO_WORLD_META.lineCount) sits inside FACE_HEIGHT with even margins.
// This is a createText call argument, not a TYPE_SCALE value.
const SOURCE_LINE_HEIGHT = 1.1;

// Dock distance the legibility gate was measured at — see DiegeticText.js's
// minReadableSize comment. Keep this steady; if it must move materially,
// re-measure a cap height.
const DOCK_DISTANCE = 2.2;
// The docked camera looks dead-on down this axis, so anything at or behind
// its own z is outside the frustum regardless of x — a margin behind it is
// the one placement that's guaranteed clear without depending on FOV math.
const OPERATE_Z = DOCK_DISTANCE + 1.0;

// --- CRT -------------------------------------------------------------------
//
// 'Hello World' is 11 glyphs of caption mono: 11 x 0.6 x 0.055 = 0.363 m. The
// screen was 0.36 m, so the words ran edge to edge and onto the bezel
// (audit-6). The size cannot come down instead: the CRT is about 2.25 m from
// the dock camera, where minReadableSize asks for 0.051 m. So the glass is
// 0.40 wide, leaving 1.9 cm either side, in a 3 cm bezel on the 0.46 m body
// (Kit.screen: the bezel is one width all round, so the glass is 0.30 high).
const CRT_BODY = { width: 0.46, height: 0.36, depth: 0.3 };
const CRT_BEZEL = (CRT_BODY.width - 0.4) / 2;
export const CRT_SCREEN = { width: 0.4, height: CRT_BODY.height - CRT_BEZEL * 2 };
/**
 * The CRT stands on a black-steel shelf cantilevered off the plinth's right
 * side, its own width clear of the deck: it used to hang half over the plinth
 * corner and half in the air. The shelf is 30 mm plate on a wall plate with
 * two diagonal braces under it, so it shows what carries the weight (a 16 mm
 * shelf on nothing read as a floating ledge).
 */
const CRT_X = 0.75 + CRT_BODY.width / 2 + 0.01;
const CRT_SHELF = { top: 0.94, thickness: 0.03 };

// --- Casework ---------------------------------------------------------------
//
// The plinth is the casework family's (casework.js, on the kit): walnut on a
// recessed toe-kick, an 18 mm radius and a reveal under the apron, its body set
// 15 mm in under a graphite deck that stands on a 4 mm shadow gap. The deck's
// outer edge is the footprint, 1.5 x 1.0 x 0.85.
const PLINTH = { width: 1.5, height: PLINTH_TOP_Y, depth: 0.85 };
/** The front face of the walnut body, where the engage strip and the nameplate mount. */
const BODY_FRONT_Z = PLINTH.depth / 2 - CASE.overhang;
/** The body's right side, where the CRT shelf's wall plate bolts on. */
const BODY_SIDE_X = PLINTH.width / 2 - CASE.overhang;
/** The reading face's steel rim and the graphite inset's recess behind it. */
const FACE_RIM = 0.018;
const FACE_RECESS = 0.003;

/**
 * The atrium's single object, and the casework exemplar (DOCS/KIT.md): every
 * part is from the kit.
 *
 * A lit walnut pedestal carrying the origin artefact. Engaging it reveals the
 * source line by line onto the engraved face, and when the println line lands,
 * the words appear on a small CRT beside it. That is the entire exhibit: the
 * first program running, thirteen lines at a time.
 */
export class HelloWorldPedestal extends Exhibit {
  constructor({ position }) {
    super({
      id: 'hello-world',
      wing: 'atrium',
      title: 'Hello World',
      position,
      // Head-on framing, 2.2 m out, centred on the whole plinth-to-lectern
      // composition (see DOCK_LOOKAT_Y above).
      dockPosition: { x: position.x, y: position.y + DOCK_CAMERA_Y, z: position.z + DOCK_DISTANCE },
      dockLookAt: { x: position.x, y: position.y + DOCK_LOOKAT_Y, z: position.z },
      // A stride behind the dock camera's own spot: outside its frustum
      // regardless of FOV, and reads as stepping back so the camera can dolly
      // past — the visitor is still standing right at the lectern.
      operatePosition: { x: position.x, y: position.y, z: position.z + OPERATE_Z },
      radius: 2.8,
      depth: 'deep',
    });

    this.core = new SourceDocument(HELLO_WORLD_SOURCE);
    this._timer = 0;
    this._running = false;
    this._printedText = null;
  }

  // Square brackets, not angle brackets — see EngagePlate.js.
  get prompt() { return 'RUN  [E]'; }

  /** In-exhibit hint: once docked, E does nothing and Enter re-runs it (onIntent). */
  get dockedPrompt() { return 'RUN  [ENTER]'; }

  async build(ctx) {
    await super.build(ctx);
    const { materials } = ctx;

    // The plinth: walnut body on a recessed toe-kick, under a graphite deck on
    // its shadow gap. One group, tagged as the apparatus's footprint (the body
    // and the camera collide with it: Exhibit.footprints, registerColliders),
    // so only its own parts are measured, not the CRT and its shelf beside it.
    const plinth = caseworkPlinth(materials, PLINTH);
    plinth.userData.footprint = true;
    this.group.add(plinth);
    this._parts = [plinth];

    // The reading face, seated on the deck and raked back like a music stand:
    // a black-steel rim round a graphite inset recessed into it, the same
    // construction as the briefing lecterns, so the source reads off a dark,
    // matte ground (it used to be satin aluminium, which a studio reflection
    // took to about 2:1 behind the light-cyan text).
    const face = new THREE.Group();
    face.name = 'readingFace';
    face.position.set(0, FACE_Y, FACE_Z);
    face.rotation.x = FACE_TILT;
    const rim = new THREE.Mesh(frame(FACE_WIDTH, FACE_HEIGHT, FACE_DEPTH, FACE_RIM, KIT.radius.sign), materials.get('blackSteel'));
    const backDepth = FACE_DEPTH - FACE_RECESS - 0.004;
    const back = new THREE.Mesh(
      roundedBox(FACE_WIDTH - FACE_RIM * 2 + 0.004, FACE_HEIGHT - FACE_RIM * 2 + 0.004, backDepth, 0.002),
      materials.get('blackSteel'),
    );
    back.position.z = -FACE_DEPTH / 2 + backDepth / 2;
    const inset = new THREE.Mesh(
      roundedPanel(FACE_WIDTH - FACE_RIM * 2 - 0.006, FACE_HEIGHT - FACE_RIM * 2 - 0.006, 0.004, KIT.radius.small, 0.001),
      materials.get('graphite'),
    );
    inset.name = 'readingInset';
    const insetFront = FACE_DEPTH / 2 - FACE_RECESS;
    inset.position.z = insetFront - 0.002;
    for (const m of [rim, back]) { m.castShadow = true; m.receiveShadow = true; }
    inset.receiveShadow = true;
    face.add(rim, back, inset);
    this.group.add(face);
    this._parts.push(face);

    // What holds it up: a black-steel strut from the deck to the face's back at
    // two fifths of its height, so the face leans on something.
    const up = new THREE.Vector3(0, Math.cos(FACE_TILT), Math.sin(FACE_TILT));
    const normal = new THREE.Vector3(0, -Math.sin(FACE_TILT), Math.cos(FACE_TILT));
    const touch = new THREE.Vector3(0, FACE_Y, FACE_Z)
      .addScaledVector(up, -FACE_HEIGHT / 2 + FACE_HEIGHT * 0.4)
      .addScaledVector(normal, -FACE_DEPTH / 2);
    const strutHeight = touch.y - PLINTH.height;
    const strut = new THREE.Mesh(roundedBox(0.7, strutHeight, 0.025, KIT.radius.small), materials.get('blackSteel'));
    strut.name = 'faceStrut';
    strut.position.set(0, PLINTH.height + strutHeight / 2, touch.z - 0.0125);
    strut.castShadow = true;
    strut.receiveShadow = true;
    this.group.add(strut);
    this._parts.push(strut);

    // The source, revealed line by line. Monospace, cool accent, emissive so it
    // stays readable inside a dark alcove. Sized so the full 13-line reveal
    // sits inside the face with even top/bottom margins.
    const sourceBlockHeight = HELLO_WORLD_META.lineCount * TYPE_SCALE.caption * SOURCE_LINE_HEIGHT;
    const sourceMarginY = (FACE_HEIGHT - sourceBlockHeight) / 2;
    this._sourceText = createText({
      text: '',
      font: FONT.mono,
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[2],
      emissive: true,
      lineHeight: SOURCE_LINE_HEIGHT,
      anchorX: 'left',
      anchorY: 'top',
    });
    this._sourceText.position.set(-FACE_WIDTH / 2 + 0.08, FACE_HEIGHT / 2 - sourceMarginY, 0.002 + 0.002);
    inset.add(this._sourceText);

    // The nameplate: the repository name only, set light on a matte graphite
    // tag on the walnut front, low and small, the way a museum object tag
    // credits whose work this is. (Dark letters on brushed steel vanished
    // into the steel's reflection from anywhere but dead ahead.) Deliberately not the first-commit date:
    // HELLO_WORLD_META still carries `firstCommit` (SourceDocument.test.js
    // asserts it), but the owner wants a discreet credit line, not a headline.
    //
    // CREDIT_LINE_SIZE is a local, smaller-than-TYPE_SCALE.caption value, not
    // a new TYPE_SCALE entry: a discreet credit, not reading content the
    // legibility gate needs to cover. 0.8 of caption keeps it drawn (the text
    // culler, core/TextLegibility.js) out to about 5.4 m, the far side of the
    // atrium's approach; at 0.65 it dropped out at 4.4 m and left a blank tag.
    const CREDIT_LINE_SIZE = TYPE_SCALE.caption * 0.8;
    const caption = createText({
      text: HELLO_WORLD_META.repository,
      size: CREDIT_LINE_SIZE,
      color: PALETTE.plaster,
      letterSpacing: 0.08,
      anchorX: 'center',
      anchorY: 'middle',
    });
    // troika's sync() is worker-based: geometry.boundingBox is still troika's
    // initial +/-Infinity placeholder immediately after createText() returns
    // (see Plaque.js for the same defect). Waiting for troika's own
    // `synccomplete` event makes the measurement always real, so the tag is
    // sized to the words on every load regardless of the worker's timing.
    await new Promise((resolve) => {
      const bb = caption.geometry?.boundingBox;
      const measured = bb && Number.isFinite(bb.max.x) && Number.isFinite(bb.min.x);
      if (measured) { resolve(); return; }
      const onSync = () => { caption.removeEventListener('synccomplete', onSync); resolve(); };
      caption.addEventListener('synccomplete', onSync);
    });
    const bb = caption.geometry?.boundingBox;
    const rawCaptionWidth = bb ? bb.max.x - bb.min.x : NaN;
    const rawCaptionHeight = bb ? bb.max.y - bb.min.y : NaN;
    // A last-resort fallback, in case a future troika changes the event contract.
    const captionWidth = Number.isFinite(rawCaptionWidth) ? rawCaptionWidth : 0.5;
    const captionHeight = Number.isFinite(rawCaptionHeight) ? rawCaptionHeight : CREDIT_LINE_SIZE * 1.4;
    const CAPTION_MARGIN_X = 0.05;
    const CAPTION_MARGIN_Y = 0.03;
    const CAPTION_Y = 0.42;
    const TAG_DEPTH = 0.004;

    const tag = new THREE.Mesh(
      roundedPanel(captionWidth + CAPTION_MARGIN_X * 2, captionHeight + CAPTION_MARGIN_Y * 2, TAG_DEPTH, 0.004, 0.001),
      materials.get('graphite'),
    );
    tag.name = 'nameplate';
    tag.position.set(0, CAPTION_Y, BODY_FRONT_Z + TAG_DEPTH / 2);
    tag.receiveShadow = true;
    this.group.add(tag);
    this._parts.push(tag);
    caption.position.set(0, CAPTION_Y, BODY_FRONT_Z + TAG_DEPTH + 0.001);
    this.group.add(caption);
    this._caption = caption;

    // The CRT that receives the printed output: a kit screen (black-steel body,
    // a 3 cm bezel, the glass set in behind it) on its side shelf.
    const crt = kitScreen(materials, {
      width: CRT_BODY.width, height: CRT_BODY.height, depth: CRT_BODY.depth, bezel: CRT_BEZEL, radius: 0.012,
    });
    crt.position.set(CRT_X, CRT_SHELF.top + CRT_BODY.height / 2, 0);
    this.group.add(crt);
    const screen = crt.getObjectByName('screenGlass');
    screen.name = 'crtScreen';
    const plateT = 0.012;
    const shelfWidth = CRT_X + CRT_BODY.width / 2 + 0.02 - BODY_SIDE_X;
    const shelf = new THREE.Mesh(roundedBox(shelfWidth, CRT_SHELF.thickness, 0.34, KIT.radius.small), materials.get('blackSteel'));
    shelf.name = 'crtShelf';
    shelf.position.set(BODY_SIDE_X + shelfWidth / 2, CRT_SHELF.top - CRT_SHELF.thickness / 2, 0);
    const plateH = 0.34;
    const bracket = new THREE.Mesh(roundedBox(plateT, plateH, 0.34, 0.003), materials.get('blackSteel'));
    bracket.name = 'crtWallPlate';
    bracket.position.set(BODY_SIDE_X + plateT / 2, CRT_SHELF.top - plateH / 2, 0);
    for (const m of [shelf, bracket]) { m.castShadow = true; m.receiveShadow = true; }
    this.group.add(shelf, bracket);
    this._parts.push(crt, shelf, bracket);
    // Two round braces from the foot of the wall plate out to the shelf's
    // underside under the CRT's far half.
    const from = new THREE.Vector2(BODY_SIDE_X + plateT, CRT_SHELF.top - plateH + 0.03);
    const to = new THREE.Vector2(CRT_X + CRT_BODY.width * 0.3, CRT_SHELF.top - CRT_SHELF.thickness);
    const run = to.clone().sub(from);
    for (const z of [-0.13, 0.13]) {
      const brace = new THREE.Mesh(tube(0.009, run.length(), 16), materials.get('blackSteel'));
      brace.name = 'crtBrace';
      brace.position.set(from.x, from.y, z);
      brace.rotation.z = -Math.atan2(run.x, run.y);
      brace.castShadow = true;
      this.group.add(brace);
      this._parts.push(brace);
    }

    this._crtText = createText({
      text: '',
      font: FONT.mono,
      size: TYPE_SCALE.caption,
      color: PALETTE.coolRamp[2],
      emissive: true,
      emissiveIntensity: 1.6,
      anchorX: 'center',
      anchorY: 'middle',
    });
    this._crtText.position.set(0, 0, 0.002);
    screen.add(this._crtText);

    // The engage plate, set into a machined brass seat on the walnut front.
    const strip = engageStrip(materials, { width: 0.5, height: 0.1 });
    strip.position.set(0, 0.68, BODY_FRONT_Z);
    this.group.add(strip);
    this._parts.push(strip);
    this.plate = new EngagePlate({ label: this.prompt });
    this.plate.group.position.set(0, 0.68, BODY_FRONT_Z + strip.userData.plateZ);
    this.group.add(this.plate.group);

    // Focused light: in the atrium this pedestal is the only lit thing.
    // Retargeted at the (now taller) lectern face rather than the plinth.
    const spot = new THREE.SpotLight(0xfff1dc, 14, 6.5, 0.5, 0.55, 1.6);
    spot.position.set(0, 4.2, 0.9);
    spot.target.position.set(0, FACE_CENTER_Y, FACE_Z);
    this.group.add(spot, spot.target);
  }

  /** Everything this exhibit built. The briefing is the base class's (Sector disposes it). */
  dispose() {
    for (const text of [this._sourceText, this._crtText, this._caption]) if (text) disposeText(text);
    this.plate?.dispose();
    for (const part of this._parts ?? []) disposeCasework(part);
    this._parts = [];
    super.dispose?.();
  }

  onEngage() {
    super.onEngage();
    this.core.reset();
    this._sourceText.text = '';
    this._crtText.text = '';
    this._printedText = null;
    this._timer = 0;
    this._running = true;
  }

  onRelease() {
    super.onRelease();
    this._running = false;
  }

  /** Enter re-runs it. */
  onIntent(intent) {
    if (intent.submitPressed) this.onEngage();
  }

  tick(dt, { docked }) {
    super.tick(dt, { docked });
    this.plate.setActive(this.engaged || this._proximate === true);
    this.plate.tick(dt, this._elapsed, this.motion?.reduced);

    if (!this._running || !docked) return;

    this._timer += dt;
    while (this._timer >= LINE_INTERVAL && !this.core.done) {
      this._timer -= LINE_INTERVAL;
      const { events } = this.core.step();
      for (const event of events) {
        if (event.type === 'lineRevealed') {
          // Tabs render as spaces so column alignment survives in MSDF text.
          const line = event.text.replace(/\t/g, '  ');
          this._sourceText.text = this._sourceText.text
            ? `${this._sourceText.text}\n${line}`
            : line;
          this._sourceText.sync();
        }
        if (event.type === 'printed') {
          this._printedText = event.text;
          this._crtText.text = event.text;
          this._crtText.sync();
        }
      }
    }

    if (this.core.done) this._running = false;
  }

  /** Called by the sector each frame so the plate can glow on approach. */
  setProximate(value) { this._proximate = value; }
}
