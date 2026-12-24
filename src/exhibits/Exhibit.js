import * as THREE from 'three';
import { DEFAULT_FRAME_WIDTH } from '../core/DockFraming.js';
import { PROP_GROUPS } from '../core/Physics.js';
import { BODY } from '../character/Body.js';
import { CAMERA } from '../character/CameraRig.js';
import { ExhibitBriefing } from '../ui3d/ExhibitBriefing.js';
import { ReflectionPanel } from '../ui3d/ReflectionPanel.js';
import { REFLECTIONS } from './reflections.js';
import { briefingFor } from './briefings.js';
import { clearanceViolations } from './footprints.js';

/**
 * 1.6 m keeps the tallest briefing (the Gesture Machine's) to 1.42 m of raked panel,
 * its top edge 1.59 m from the floor — an interpretive panel, not a wall. Measured
 * from layoutBriefing's real row counts; the panels grew when those replaced a
 * character-count estimate that reserved too few rows.
 */
const BRIEFING_WIDTH = 1.6;
/** Narrower than the briefing, because the personal layer is the subordinate one. */
const REFLECTION_WIDTH = 1.15;
/** Angled in toward the walking line, so it reads on approach rather than side-on. */
const BRIEFING_TOE_IN = -0.42;

/**
 * How far the visitor's feet may be from an exhibit's floor, vertically, for the
 * exhibit to be a candidate: the same storey, with room for a ramp or a step.
 *
 * Feet against floor, both floor-referenced. It used to be 2.5 m measured from
 * the capsule *centre*, which stands 0.79 m above the floor, against an
 * exhibit's position, which is on the floor. Under the 3 m mezzanine deck that
 * difference was 3.0 - 0.79 = 2.21 m, inside 2.5, so the Music Box captured a
 * visitor standing on the hall floor beneath it, and E put them into the deck
 * above. Feet to floor under the deck is 3.0, and on the deck 0.
 */
const FLOOR_TOLERANCE = 1.2;

/**
 * Standing this close to an exhibit's `operatePosition` makes it a candidate
 * whatever its radius.
 *
 * `operatePosition` is where the visitor is put while docked, deliberately
 * behind the dock camera, and for several exhibits that is outside the engage
 * radius (the Maze Explorer's, for one). So pressing Escape left the visitor
 * standing somewhere E no longer worked, at the one exhibit they had just used.
 */
const OPERATE_CAPTURE = 0.75;

/**
 * Pure: the closest candidate exhibit to the visitor's feet, or null.
 *
 * `feet` is a floor-level point (the capsule centre minus `BODY.standOffset`;
 * Interaction converts). Distance is horizontal and ranks candidates;
 * vertical separation only gates them. An exhibit is in range within its
 * `radius` of its position, or within OPERATE_CAPTURE of its operatePosition.
 */
export function nearestExhibit(feet, exhibits) {
  let best = null;
  let bestDistance = Infinity;

  for (const exhibit of exhibits) {
    const p = exhibit.position;
    if (Math.abs(p.y - feet.y) > FLOOR_TOLERANCE) continue;

    const distance = Math.hypot(p.x - feet.x, p.z - feet.z);
    const o = exhibit.operatePosition;
    const atOperate = !!o && Math.hypot(o.x - feet.x, o.z - feet.z) <= OPERATE_CAPTURE;
    if (distance > exhibit.radius && !atOperate) continue;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = exhibit;
    }
  }

  return best ? { exhibit: best, distance: bestDistance } : null;
}

/**
 * How far past the capsule's radius `operatePosition` must stand from every
 * footprint, m: the controller keeps a 0.01 m skin, and a visitor placed at
 * exactly the radius would start the dock touching the console.
 */
const OPERATE_MARGIN = 0.05;

/**
 * A solid part: a mesh with ordinary geometry. Troika text is not one: its
 * glyph geometry is instanced, laid out asynchronously (its bounds are not
 * known when colliders are registered), and lies on a panel's face anyway.
 */
const isSolid = (node) => (
  node.isMesh && node.geometry?.isBufferGeometry && !node.geometry.isInstancedBufferGeometry
);

const _inverse = new THREE.Matrix4();
const _relative = new THREE.Matrix4();
const _part = new THREE.Box3();
const _bounds = new THREE.Box3();
const _centre = new THREE.Vector3();
const _size = new THREE.Vector3();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _axis = new THREE.Vector3();

/**
 * The bounds of `node`'s solid parts in `node`'s own frame, or null if it has
 * none. A mesh is its own geometry alone, so tagging a plinth does not sweep
 * in what is mounted on it; a group is every solid mesh under it (a lectern:
 * its raked panel and its post). World matrices must be current.
 */
function solidBoundsIn(node, out) {
  out.makeEmpty();
  const parts = isSolid(node) ? [node] : [];
  if (!parts.length) node.traverse((child) => { if (isSolid(child)) parts.push(child); });
  _inverse.copy(node.matrixWorld).invert();
  for (const part of parts) {
    const g = part.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    _relative.multiplyMatrices(_inverse, part.matrixWorld);
    out.union(_part.copy(g.boundingBox).applyMatrix4(_relative));
  }
  return out.isEmpty() ? null : out;
}

/**
 * Pure of the scene graph (reads, never writes): `node`'s solid bounds as an
 * upright box in world space, `{ name, prop, size, position, rotationY }`
 * (see footprints.js). The yaw is the heading of the node's local +x axis;
 * a footprint is upright, so tag a node that stands upright (a plinth, a
 * table, a lectern's group), not a tilted panel inside one.
 */
function footprintOf(node, { name, prop }) {
  const bounds = solidBoundsIn(node, _bounds);
  if (!bounds) return null;
  node.matrixWorld.decompose(_position, _quaternion, _scale);
  bounds.getCenter(_centre).applyMatrix4(node.matrixWorld);
  bounds.getSize(_size).multiply(_scale);
  _axis.set(1, 0, 0).applyQuaternion(_quaternion);
  return {
    name,
    prop,
    size: { x: Math.abs(_size.x), y: Math.abs(_size.y), z: Math.abs(_size.z) },
    position: { x: _centre.x, y: _centre.y, z: _centre.z },
    rotationY: Math.atan2(-_axis.z, _axis.x),
  };
}

/**
 * Base class for every exhibit.
 *
 * Subclasses own a pure logic core and a presenter. This class owns only
 * placement, the authored dock framing, and the engage lifecycle — deliberately
 * nothing about any particular algorithm.
 */
export class Exhibit {
  constructor({
    id,
    wing,
    title,
    position,
    dockPosition,
    dockLookAt,
    operatePosition = null,
    radius = 2.4,
    /**
     * The width, in metres, that must stay inside the frame when docked. Used to
     * pull the dock camera back on narrow viewports — see core/DockFraming.js.
     * Defaults to the widest console in the museum, so an exhibit that declares
     * nothing is framed conservatively rather than clipped.
     */
    frameWidth = DEFAULT_FRAME_WIDTH,
    /**
     * Where the briefing lectern stands, relative to `operatePosition`: `lateral`
     * across the approach, `along` further out from the exhibit. Defaults suit a
     * console in an alcove, which is most of them; an exhibit hemmed in on one side
     * can flip `lateral` rather than every one of them being tuned by hand.
     */
    briefingLateral = 1.45,
    briefingAlong = 0.15,
    pose = null,
    depth = 'light',
  }) {
    if (!id) throw new Error('Exhibit: id is required');
    if (!dockPosition || !dockLookAt) {
      throw new Error(`Exhibit ${id}: dockPosition and dockLookAt are required — ` +
        'a diegetic exhibit must author its own head-on framing');
    }

    this.id = id;
    this.wing = wing;
    this.title = title;
    this.position = position;
    this.dockPosition = dockPosition;
    this.dockLookAt = dockLookAt;
    this.operatePosition = operatePosition ?? position;
    this.radius = radius;
    this.frameWidth = frameWidth;
    this.briefingLateral = briefingLateral;
    this.briefingAlong = briefingAlong;
    this.pose = pose;
    this.depth = depth;

    this.group = new THREE.Group();
    this.group.name = `exhibit:${id}`;
    this.group.position.set(position.x, position.y, position.z);

    this._engaged = false;
    this._elapsed = 0;
  }

  get engaged() { return this._engaged; }

  /**
   * The approach prompt on the engage plate: what to press from the floor, so it
   * always ends in `[E]`, the one key that works there. Overridable.
   *
   * Six plates used to show the docked key here instead (`'PLAY  [WASD]'`), so a
   * visitor walking up was told to press keys that do nothing until they have
   * pressed E, which none of those plates mentioned. tests/cores/EngagePrompt.test.js
   * holds every presenter to it.
   */
  // See EngagePlate.js: square brackets, not the mathematical angle-bracket
  // glyph — that codepoint isn't in the local font subset and triggers a
  // network font-fallback fetch.
  get prompt() { return 'ENGAGE  [E]'; }

  /**
   * The in-exhibit hint the plate shows while docked (`'PLAY  [WASD]'`), or null to
   * keep the approach prompt. Same rule as `prompt`: square brackets, printable ASCII.
   */
  get dockedPrompt() { return null; }

  /**
   * The engage plate, adopted by the base class when a presenter assigns it.
   *
   * An accessor rather than a field so the assignment every presenter already makes
   * (`this.plate = new EngagePlate(...)`) is also the moment the plate is handed this
   * exhibit's reduced-motion setting. Passing it on each `tick` was optional, and six
   * of sixteen presenters left it out (audit-6), so their plates kept breathing for
   * visitors who had asked for no motion. Now no presenter can forget, because none
   * has to remember.
   */
  get plate() { return this._plate ?? null; }

  set plate(plate) {
    this._plate = plate ?? null;
    if (this.motion) this._plate?.setMotion?.(this.motion);
  }

  /**
   * Build geometry. `ctx` is { assets, materials, physics, quality, rooms }.
   * Subclasses must call `await super.build(ctx)`.
   */
  async build(ctx) {
    // Threaded through ctx so every presenter can honour reduced motion without
    // each one reaching for a global.
    this.motion = ctx.motion ?? null;
    // A plate made before `build` (in a constructor) is caught up here.
    if (this.motion) this._plate?.setMotion?.(this.motion);
    this.ctx = ctx;
    this._buildBriefing(ctx);
  }

  /**
   * Stands a briefing lectern beside the approach, if this exhibit has one written.
   *
   * Built here rather than in each presenter so all sixteen get one and none can be
   * forgotten — the lesson of the five hand-rolled control legends, where the fifth
   * was found only by grepping for leftovers.
   *
   * Sited at `operatePosition`, offset across the approach. A visitor walking up
   * meets it before they reach the console, which is the point; and because the dock
   * camera sits at `dockPosition` looking *at* the exhibit, the lectern is behind
   * that camera and never competes with the thing it describes.
   *
   * Positions are in the exhibit group's local frame, and the group is rotated by
   * pi when `facing === -1`, so the offsets are written once for a front-facing
   * exhibit and the rotation carries the rest.
   */
  _buildBriefing(ctx) {
    const briefing = briefingFor(this.id);
    if (!briefing) return;

    /**
     * Distance out along the approach, from the *dock* rather than the operate
     * position. Two reasons, both found by measuring where the lecterns actually
     * landed rather than by reading the code:
     *
     *  - Not every exhibit defines `operatePosition` the same distance out. The
     *    Maze Explorer's sits 0.05 m from its own position, which put its lectern
     *    0.2 m away — inside the console.
     *  - The floor keeps a lectern clear of the console even where an exhibit docks
     *    unusually close.
     */
    const dockOut = Math.abs(this.dockPosition.z - this.position.z);
    const approach = Math.max(2.6, dockOut + 0.8) + this.briefingAlong;

    this.briefing = new ExhibitBriefing({
      title: this.title,
      briefing,
      width: BRIEFING_WIDTH,
      materials: ctx.materials,
    });
    this.briefing.place({
      x: this.briefingLateral,
      y: 0,
      // Local, not world: the exhibit group is already rotated by pi when
      // `facing === -1`, so multiplying by `facing` here negated it twice and threw
      // three lecterns out through the south wall of their own room.
      z: approach,
      // Angled in toward the walking line so it reads on approach rather than
      // side-on. The group's own rotation turns it to face an arriving visitor.
      yaw: BRIEFING_TOE_IN,
    });
    this.group.add(this.briefing.group);
    this._buildReflection(ctx, approach);
  }

  /**
   * Mahit's own card, mirrored to the far side of the same dock.
   *
   * Sited by negating `briefingLateral` rather than by choosing a new number: the
   * briefing's position is the one placement in this building that has been checked
   * against all sixteen docks, and its mirror inherits that for free. Picking fresh
   * coordinates per wing is what put three lecterns through a wall in R2.
   *
   * The toe-in is mirrored too, so both panels angle in toward the walking line
   * instead of the pair splaying apart.
   *
   * Absent for most exhibits, and that is the design: `reflections.js` only covers the
   * ones Mahit actually wrote about, and an exhibit with no entry gets no card.
   */
  _buildReflection(ctx, approach) {
    const reflection = REFLECTIONS[this.id];
    if (!reflection) return;

    this.reflection = new ReflectionPanel({
      reflection,
      width: REFLECTION_WIDTH,
      materials: ctx.materials,
    });
    this.reflection.place({
      x: -this.briefingLateral,
      y: 0,
      z: approach,
      yaw: -BRIEFING_TOE_IN,
    });
    this.group.add(this.reflection.group);
  }

  /**
   * Where this exhibit's solid parts stand: upright world-space boxes (see
   * footprints.js), each one a collider once `registerColliders` runs.
   *
   * - Apparatus: every node under the group a presenter tagged with
   *   `userData.footprint = true`, its plinth, table or console body. These
   *   are WORLD colliders: they stop the visitor and the camera both, as a
   *   wall does.
   * - Props: a node tagged `userData.footprint = 'prop'`, and the briefing
   *   lectern and reflection card this class builds for every exhibit that
   *   has them. Props stop the visitor but not the camera (PROP_GROUPS): an
   *   arm that snapped in each time a lectern's edge crossed the sightline
   *   would pump the view in and out for nothing a visitor can see.
   *
   * The lecterns are measured from their own meshes (panel and post), not
   * given a size: the panel is raked back (-0.28 pi for the briefing, -0.22 pi
   * for the card), so its depth on the floor is most of its height, and the
   * panels are sized by their text, which is still being rewritten. Measured
   * on all sixteen exhibits built in node, with troika's own row counts
   * (TextMetrics.js): a briefing is 0.83 to 1.12 m deep and 1.47 to 1.59 m
   * from its floor to its top edge, a card 0.48 to 0.56 m deep, and no
   * operate or dock point falls inside any of them. A fixed 0.5 m box would
   * have let the body stand well inside a briefing's lower front edge.
   */
  footprints() {
    this.group.updateWorldMatrix(true, true);
    const found = [];
    this.group.traverse((node) => {
      const tag = node.userData?.footprint;
      if (!tag) return;
      const f = footprintOf(node, { name: `${this.id}:${node.name || 'apparatus'}`, prop: tag === 'prop' });
      if (f) found.push(f);
    });
    for (const [part, lectern] of [['briefing', this.briefing], ['reflection', this.reflection]]) {
      if (!lectern?.group) continue;
      const f = footprintOf(lectern.group, { name: `${this.id}:${part}`, prop: true });
      if (f) found.push(f);
    }
    return found;
  }

  /**
   * Registers a static collider for every footprint, once. Called by
   * `Sector.addExhibit`, after `build` (which supplies `ctx.physics`) and
   * once the group is in its sector, so no exhibit added to the museum can be
   * left without its colliders. Before this, nothing an exhibit built had
   * one: the visitor and the camera walked through every console, table,
   * pedestal and lectern (audit 2), and the guide strip from the spawn led
   * straight through the hello-world pedestal.
   *
   * Without `ctx.physics` (an exhibit never built) it does nothing and stays
   * callable. Returns the `{ body, collider }` pairs.
   */
  registerColliders() {
    if (this._colliders) return this._colliders;
    const physics = this.ctx?.physics;
    if (!physics) return [];
    this._colliders = this.footprints().map((f) => physics.addStaticCuboid({
      size: f.size,
      position: f.position,
      rotationY: f.rotationY,
      groups: f.prop ? PROP_GROUPS : undefined,
    }));
    return this._colliders;
  }

  /**
   * Pure check over this exhibit's footprints: is anywhere the museum puts
   * something inside one? Engaging stands the visitor at `operatePosition`
   * (placeOnFloor), and the controller never depenetrates, so a capsule
   * placed in a collider stays there; the dock camera is put at
   * `dockPosition`. Empty when both are clear.
   *
   * - operate: the standing capsule, radius plus OPERATE_MARGIN, floor to
   *   head (BODY.height);
   * - dock: the camera's probe sphere (CAMERA.probeRadius).
   */
  footprintClearance() {
    const o = this.operatePosition;
    const d = this.dockPosition;
    const r = CAMERA.probeRadius;
    return clearanceViolations({
      boxes: this.footprints(),
      points: [
        { name: 'operate', x: o.x, y: o.y, z: o.z, r: BODY.radius + OPERATE_MARGIN, height: BODY.height },
        { name: 'dock', x: d.x, y: d.y - r, z: d.z, r, height: 2 * r },
      ],
    }).map((v) => ({ exhibit: this.id, ...v }));
  }

  /** Releases the briefing and reflection panels this class built. Idempotent. */
  disposeBriefing() {
    this.briefing?.dispose();
    this.briefing = null;
    this.reflection?.dispose();
    this.reflection = null;
  }

  /**
   * What the base class owns: the briefing and reflection panels. Presenters that
   * override `dispose` call `super.dispose()` (seven did already, as
   * `super.dispose?.()`, against a base that had none). Sector still calls
   * `disposeBriefing()` after every exhibit's `dispose()`, so a presenter that
   * forgets cannot leak them, and calling both is safe.
   */
  dispose() {
    this.disposeBriefing();
  }

  /**
   * Presenters that override these must call `super`: the base class swaps the plate
   * between the approach prompt and the docked hint, so every exhibit gets it without
   * each one rewriting its own label. `setLabel` ignores an unchanged label, so the
   * Hello World pedestal re-running itself through `onEngage` costs nothing.
   */
  onEngage() {
    this._engaged = true;
    const docked = this.dockedPrompt;
    if (docked) this.plate?.setLabel?.(docked);
  }

  onRelease() {
    this._engaged = false;
    this.plate?.setLabel?.(this.prompt);
  }

  /** Receives the intent while docked: text, backspaces, submitPressed. */
  onIntent(intent) { void intent; }

  tick(dt, { docked }) {
    this._elapsed += dt;
    void docked;
  }
}
