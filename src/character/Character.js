import * as THREE from 'three';
import {
  createLocomotionState, stepLocomotion, reconcileVelocity, LOCOMOTION,
  shortestAngleTo, normaliseAngle,
} from './Locomotion.js';
import { AnimationGraph } from './AnimationGraph.js';
import { fitModelToCapsule } from './FitModel.js';
import { BODY } from './Body.js';
import { targetPelvisOffset, stepPelvisOffset } from './FootGrounding.js';
import { assetUrl } from '../core/assetUrl.js';
import { VISITOR } from '../core/assetManifest.js';

/**
 * Through assetUrl, like the fonts: a root-absolute '/models/...' asks the
 * origin root for the model, which on the GitHub Pages sub-path is another
 * site's namespace and 404s (tests/e2e/smoke.spec.js, 'boots when deployed
 * under a sub-path').
 */
const MODEL_URL = assetUrl(VISITOR.path);

/**
 * The visitor stands 1.70 m, an adult's height, in the 1.56 m capsule: the soles
 * on the capsule's bottom and the head 14 cm above its top. The capsule stays as
 * it is (Body.js: autostep, the slope limits and many tests hang on it); the head
 * passing a little above it touches nothing, since every doorway and the
 * mezzanine underside (2.7 m) clear 1.70 m by a wide margin.
 */
export const FIGURE_HEIGHT = 1.7;

const DOWN = Object.freeze({ x: 0, y: -1, z: 0 });
const UP = Object.freeze({ x: 0, y: 1, z: 0 });

/** The controller's climb limit (Physics.createCharacter: setMaxSlopeClimbAngle 50 deg). */
const MAX_STAND_SLOPE = (50 * Math.PI) / 180;

/**
 * Smoothing rate for `groundSpeed`, per second: a 0.05 s time constant, fast
 * enough for the gait to follow a stop and slow enough that one frame's
 * collision correction does not flick the walk cycle.
 */
const GROUND_SPEED_LAMBDA = 20;

/**
 * The fixed-step ground probe: one ray straight down from the capsule centre,
 * excluding the capsule itself.
 *
 * - `minSupportedToi`..`supportedToi`: the ray must find a floor at standing
 *   distance below the centre, `BODY.standOffset` (0.79) +/- 5 cm, for the
 *   character to count as standing *on* something. Measured with real Rapier:
 *   0.790 on flat floor, 0.810 on the 19.44 degree mezzanine ramp (the centre
 *   sits higher over a slope, by (radius + skin) / cos(slope) - (radius + skin)).
 *   - Too long, or no hit: a capsule whose rounded bottom rests on a ledge's
 *     edge is grounded with its centre over the drop.
 *   - Too short: a capsule *in* the floor. Teleported with its centre on a
 *     floor point (what engaging an exhibit used to do), the ray starts inside
 *     the slab and returns 0, while the controller, which does not depenetrate,
 *     reports grounded and nudges it up at 0.006 m/s. Only the distance tells
 *     that apart from standing, so a floor "under" the centre at toi 0 is not
 *     support.
 *   Safety refuses to checkpoint either.
 * - `maxToi`: far enough to see the floor under a jump's apex (0.79 + 0.59 m)
 *   with room to spare, short enough that walking off the mezzanine deck reads
 *   as "no ground" rather than finding the hall floor 3.79 m below.
 */
export const GROUND_PROBE = Object.freeze({
  maxToi: 2.3,
  minSupportedToi: BODY.standOffset - 0.05,
  supportedToi: BODY.standOffset + 0.05,
});

/**
 * Reasons the character is hidden, and what each hides.
 *
 * - 'docked': the whole character (body and contact shadow), while
 *   Interaction docks the camera on an exhibit. The dock framing is authored for
 *   the apparatus; at narrow aspects the dock camera pulls back along its axis,
 *   and a figure standing at the operate position is then in the shot.
 * - 'camera': the body only, when the follow camera is pressed against it.
 */
const HIDES_BODY_ONLY = new Set(['camera']);

/**
 * The turn applied to the model inside the character's group, so the group
 * faces -Z (the convention `facingVector`, `yawForDirection` and `yawToward`
 * are written against) while the asset itself faces +Z.
 *
 * visitor.glb is authored facing **+Z**, the glTF convention (VISITOR.forward).
 * Measured from the asset with GLTFLoader.parse in Node, in the bind pose, two
 * independent signals agree:
 *  - the toe bones sit ahead of the ankles along +Z (DEF-toeL at z +0.113
 *    against DEF-footL at -0.036, native units), and the sole vertices under
 *    the toes reach z +0.205 while the heels stop at -0.098;
 *  - in Walk_Loop the planted foot sweeps toward -Z, so the body walks toward +Z.
 *
 * Without this offset the visible body points exactly opposite its travel at
 * every heading (the toy robot that came before shipped that way once: its
 * facing was checked through `facingVector` itself, a check that could not
 * fail, because the premise was written into a comment and never measured).
 *
 * The turn lives here, on the model, and not in Locomotion's formulas: one
 * line, and nothing that reasons about the group's yaw (locomotion, docking's
 * `yawToward`, the camera behind the body) has to change.
 * tests/presenters/CharacterAsset.test.js checks it against the GLB itself.
 */
export const MODEL_YAW_OFFSET = Math.PI;

/**
 * The bones each foot's sole hangs from, left then right. The mannequin is one
 * skinned mesh, so a foot is not a mesh of its own: its sole is a set of points
 * carried by these two bones (see `soleContacts`).
 */
const FOOT_BONES = [['DEF-footL', 'DEF-toeL'], ['DEF-footR', 'DEF-toeR']];

/**
 * Which bind-pose vertices make a sole: those within this height of the lowest
 * one, m at the fitted scale. 1 cm takes the flat of the heel, the ball and the
 * toe pad (33 points a foot) and none of the foot's sides.
 */
const SOLE_BAND = 0.01;

/**
 * Each foot's sole as points fixed to its bones, measured in the bind pose.
 *
 * A vertex belongs to the foot whose foot or toe bone carries most of its skin
 * weight, and is a sole point when it lies within SOLE_BAND of the lowest
 * vertex. Its offset is kept in that bone's own frame, so `bone.matrixWorld`
 * puts it back in the world in any pose. That treats each point as rigid on
 * one bone where the skin blends up to four; measured against the true skinned
 * vertices through every clip the museum plays, the lowest point differs by at
 * most 2.1 mm, and it costs 66 matrix multiplies a frame instead of skinning.
 *
 * @returns {Array<{ points: Array<{ bone: THREE.Bone, offset: THREE.Vector3 }> }>}
 *   left then right; a foot whose bones an asset swap renamed has no points.
 */
export function soleContacts(model) {
  model.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const candidates = [];
  let lowest = Infinity;
  model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight, position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += 1) {
      let bone = null;
      let best = -1;
      for (let k = 0; k < 4; k += 1) {
        const w = skinWeight.getComponent(i, k);
        if (w > best) { best = w; bone = mesh.skeleton.bones[skinIndex.getComponent(i, k)]; }
      }
      const foot = FOOT_BONES.findIndex((names) => names.includes(bone?.name));
      if (foot < 0) continue;
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
      lowest = Math.min(lowest, v.y);
      candidates.push({ foot, bone, world: v.clone() });
    }
  });
  const feet = FOOT_BONES.map(() => ({ points: [] }));
  const inverse = new Map();
  for (const { foot, bone, world } of candidates) {
    if (world.y > lowest + SOLE_BAND) continue;
    if (!inverse.has(bone)) inverse.set(bone, bone.matrixWorld.clone().invert());
    feet[foot].points.push({ bone, offset: world.applyMatrix4(inverse.get(bone)) });
  }
  return feet;
}

/**
 * The debug measure of foot slip, `debug.plantedFootSpeed`: how fast a
 * planted foot slides over the floor while the gait is under way, m/s.
 *
 * - `stanceBand`: a foot is planted while its lowest sole point is within
 *   this height of the fitted sole, measured in the model's own frame, before
 *   the grounding offset. 2 cm covers heel strike to toe-off of every stance
 *   and none of a swing (the walk's swing foot clears 4.7 cm, the sprint's
 *   more). The slide is tracked on that lowest point, frame to frame, so a
 *   foot rolling from heel to toe is followed at whichever part bears on the
 *   floor. Gait.js measured the natural speeds the same way, so the measure
 *   and the tuning agree on what "planted" means.
 * - `minGait`, `maxTurn`, `maxSpeedChange`: only steps of a steady gait are
 *   measured: the walk and run clips hold at least `minGait` of the blend from
 *   the stance's first frame to its last, the body turns less than `maxTurn`
 *   radians meanwhile, and its ground speed changes by less than
 *   `maxSpeedChange` of itself. Starting from rest the feet are planted by the
 *   idle pose while the body already moves; turning on the spot pivots the
 *   body over its planted feet; accelerating, the gait rate follows the
 *   smoothed ground speed about 0.05 s late. All three slide (measured: 2 to
 *   3 m/s for the first 0.1 s of a start that also turns 90 degrees, 0.3 to
 *   0.7 m/s for the stances of a sprint's acceleration), and all three are
 *   what any blend tree does when it starts, turns or speeds up, not a gait
 *   that skates. Standing still, nothing is measured and the last gait's
 *   value stands.
 * - `keep`: each foot's measured stances are pooled, sum of slides over sum
 *   of times, and every new stance scales the earlier ones by this, so the
 *   newest weighs most and about the last three count. A sprint stance lasts
 *   about 0.2 s; pooled, the frames fall at different points of successive
 *   stances and the sampling error averages out.
 *
 * Reported per foot, the larger of the two: the clips are asymmetric (see
 * Gait.js), so the feet slip in opposite directions and an average over both
 * would hide it.
 */
const SLIP = Object.freeze({
  stanceBand: 0.02, minGait: 0.95, maxTurn: 0.1, maxSpeedChange: 0.03, keep: 0.6,
});

/**
 * Ground planes steeper than the controller can stand on are not floors to put
 * feet on (the probe can graze a wall's foot or a ramp's edge).
 */
const MIN_FLOOR_NORMAL_Y = Math.cos(MAX_STAND_SLOPE);

/**
 * How far the floor found under one foot may differ from the floor under the
 * body before it is ignored, m (see Character._footFloor). Covers the steepest
 * stride-length difference there is, a foot on the 0.45 m autostep's top while
 * the other is below it, and stops short of a ledge.
 */
const FOOT_FLOOR_BAND = 0.5;

/**
 * Wraps a freshly loaded model in the character's group: fitted to
 * FIGURE_HEIGHT, standing on the capsule's floor, and facing the group's -Z.
 *
 * Shared by `Character.create` and the asset tests, so what the tests measure is
 * what the museum builds, not a hand-copy of it.
 *
 * - **Measured precisely.** `Box3.setFromObject(model, true)` walks every
 *   vertex (the coarse mode unions each mesh's transformed box, which a
 *   rotated part inflates). The bind pose is a T-pose, so the extent is the
 *   standing height: 1.8287 model units, to 1.70 m.
 * - **Measured in the bind pose**, before any mixer runs. Idle_Loop holds
 *   the soles where the bind pose has them (within 1 mm through its cycle), so
 *   this is the standing fit.
 * - **Dropped by the controller's skin** (`BODY.contactOffset`), so the soles
 *   meet the floor rather than hovering 1 cm above it (see FitModel).
 * - **Turned by `MODEL_YAW_OFFSET`** after measuring; a turn about Y cannot
 *   change a y extent.
 *
 * @returns {{ object3D: THREE.Group, model: THREE.Object3D, scale: number,
 *   feet: ReturnType<typeof soleContacts> }}
 */
export function mountCharacterModel(model) {
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  model.scale.setScalar(1);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const { scale, yOffset } = fitModelToCapsule(
    box.min, box.max, BODY.height, { footDrop: BODY.contactOffset, height: FIGURE_HEIGHT },
  );
  model.scale.setScalar(scale);
  model.position.y = yOffset;
  model.rotation.y = MODEL_YAW_OFFSET;

  const object3D = new THREE.Group();
  object3D.name = 'character';
  object3D.add(model);

  return { object3D, model, scale, feet: soleContacts(model) };
}

/**
 * The mannequin ships in its source colours, an orange body and purple joints,
 * as two named materials: 'M_Main', the body, and 'M_Joints', the ball joints
 * at the neck, shoulders, elbows, wrists, hips, knees and ankles. Each maps to
 * the character's own finish in MaterialLibrary, porcelain and graphite, which
 * nothing in the architecture shares, so a change to a wall never changes the
 * figure standing in front of it. Amber is reserved for affordances, and the
 * source orange is close enough to it to read as one.
 *
 * Falls back to the joint finish for any material name this mapping does not
 * anticipate, so an asset swap degrades to graphite instead of leaving the
 * source colours on screen.
 */
const CHARACTER_MATERIAL_MAP = {
  [VISITOR.materials.body]: 'characterShell',
  [VISITOR.materials.joints]: 'characterJoint',
};
const CHARACTER_MATERIAL_FALLBACK = 'characterJoint';

/** Swaps a mesh's material(s) for shared museum-palette instances, by name. Geometry/skinning untouched. */
function recolorMesh(node, materials) {
  if (!materials) return; // tests/tools that skip a MaterialLibrary keep the original CC0 look
  const swap = (material) => {
    const name = CHARACTER_MATERIAL_MAP[material?.name] ?? CHARACTER_MATERIAL_FALLBACK;
    return materials.get(name);
  };
  node.material = Array.isArray(node.material)
    ? node.material.map(swap)
    : swap(node.material);
}

/**
 * Binds the CC0 model, the Rapier capsule, pure locomotion, and the animation
 * graph into one object. Camera-relative input is converted to world space here
 * so that Locomotion can remain a pure function.
 */
export class Character {
  static async create({
    physics, assets, scene, materials, position = { x: 0, y: 1.5, z: 0 },
  }) {
    const gltf = await assets.loadGLTF(MODEL_URL);

    const model = gltf.scene;
    model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        // Receives too, so an arm's shadow falls on the torso and a wall's on the
        // whole body: a figure that casts but never receives stays lit inside an
        // alcove's shadow. Only MEDIUM and HIGH have a shadow-casting sun.
        node.receiveShadow = true;
        // A skinned mesh is culled by its bind-pose bounds, which a stride or a
        // jump's tucked legs leave; one figure is cheaper to always draw.
        node.frustumCulled = false;
        recolorMesh(node, materials);
      }
    });

    // Measured live, not from VISITOR.nativeHeight: a skinned GLB's extent is
    // whatever its node transforms make it, and an asset swap keeps working.
    // The model scales; the capsule never does (see mountCharacterModel).
    const { object3D, feet, scale } = mountCharacterModel(model);
    object3D.position.set(position.x, position.y, position.z);
    scene.add(object3D);

    const mixer = new THREE.AnimationMixer(model);
    const graph = new AnimationGraph({ mixer, clips: gltf.animations, modelScale: scale });

    const capsule = physics.createCharacter({
      radius: BODY.radius,
      halfHeight: BODY.halfHeight,
      offset: BODY.contactOffset,
      position,
    });

    return new Character({ physics, object3D, model, graph, capsule, feet });
  }

  constructor({ physics, object3D, model, graph, capsule, feet = [] }) {
    this.physics = physics;
    this.object3D = object3D;
    this.model = model;
    this.graph = graph;
    this.capsule = capsule;
    /** Each foot's sole points on its bones (`soleContacts`), for grounding and the slip measure. */
    this.feet = feet;

    this.state = createLocomotionState();
    this.grounded = false;
    /**
     * Vertical speed as the capsule actually moved last step (change in centre
     * height / dt), not as locomotion commanded. Standing on a floor this is 0,
     * and falling, landing or stepping up is not. The commanded value is
     * groundStick's constant -0.2 whenever the character is grounded, standing
     * or not, so Safety reads this one.
     */
    this.measuredVy = 0;
    /** Whether the ground probe found a floor under the centre at standing distance. */
    this.supported = false;
    /**
     * Horizontal speed over the ground as the capsule actually moved, smoothed
     * (GROUND_SPEED_LAMBDA). Against a wall it falls to 0 whatever the input
     * says, which is what the animation should follow.
     */
    this.groundSpeed = 0;
    /** The last ground probe: hit, point, normal and distance below the centre. */
    this.ground = {
      hit: false, point: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0), toi: Infinity,
    };

    /**
     * The simulation's own position and yaw, this step and last.
     *
     * Kept apart from `object3D` because the rendered transform is not the
     * simulated one once rendering interpolates between steps: everything that
     * reasons about where the visitor *is* (Interaction, Safety, the camera
     * anchor, sector resolution) reads `_currPos`, never the mesh.
     */
    this._currPos = object3D.position.clone();
    this._prevPos = this._currPos.clone();
    this._currYaw = object3D.rotation.y;
    this._prevYaw = this._currYaw;

    /** Active hide reasons; see HIDES_BODY_ONLY. */
    this._hidden = new Set();

    /** The model's fitted height in the group; the grounding offset is added to it. */
    this._baseModelY = model.position.y;
    /** The foot-grounding offset currently applied to the model, m (FootGrounding). */
    this._pelvisOffset = 0;
    /** The lower foot's height above its ground as last rendered, m. */
    this._minFootClearance = 0;
    /** Per foot, the windowed stance slide behind `plantedFootSpeed` (see SLIP). */
    this._slip = [0, 1].map(() => ({
      x: 0, z: 0, t: 0, cx: 0, cz: 0, ct: 0, was: false, steady: false, yaw: 0, speed: 0, bx: 0, bz: 0,
    }));
    this._plantedFootSpeed = 0;
    /** The contact shadow placed under the body each frame (rendering stream); may be null. */
    this._contactShadow = null;

    this._vertex = new THREE.Vector3();
    /** Each foot's sole points in the world this frame and last, xyz packed (slip tracks a point across frames). */
    this._soleWorld = feet.map((foot) => new Float32Array(foot.points.length * 3));
    this._solePrev = feet.map((foot) => new Float32Array(foot.points.length * 3));
    /** Per foot: index of its lowest sole point this frame, and that point's height in the model's own frame. */
    this._soleLowest = [-1, -1];
    this._soleHeight = [Infinity, Infinity];
  }

  /** The simulated capsule centre, never the (possibly interpolated) mesh. */
  get position() { return this._currPos; }

  get yaw() { return this.state.yaw; }

  /** Active hide reasons, for debugging and tests. */
  get hidden() { return [...this._hidden]; }

  /**
   * @param dt fixed timestep
   * @param dir world-space desired direction, magnitude 0–1
   */
  update(dt, { dir, sprint, jumpPressed }) {
    this._prevPos.copy(this._currPos);
    this._prevYaw = this._currYaw;

    this.state = stepLocomotion(
      this.state,
      { dir, sprint, jumpPressed, grounded: this.grounded },
      dt,
      LOCOMOTION,
    );

    // The ground this step starts on: last step's probe, taken where the
    // capsule now is. Only trusted when it is the floor actually under the
    // body (`supported`); otherwise straight up.
    const n = this.supported ? this.ground.normal : UP;
    const desired = this._desiredMovement(dt, n);

    // Read position (and grounded) from moveCharacter's own return, not a
    // separate characterPosition() call: the kinematic body's translation()
    // does not update until physics.step() runs, which happens after this in
    // main.js's fixed-step loop (see the ordering contract there). Reading
    // characterPosition() here would render, this frame, wherever the
    // character stood *last* frame — moveCharacter already computed the
    // exact position this movement resolves to, one step early.
    const { translation, position, grounded } = this.physics.moveCharacter(
      this.capsule.handle, desired,
    );
    this.grounded = grounded;

    if (dt > 0) {
      this.state = reconcileVelocity(
        this.state,
        { x: translation.x / dt, y: translation.y / dt, z: translation.z / dt },
        { grounded },
      );
    }

    this._currPos.set(position.x, position.y, position.z);
    this._currYaw = this.state.yaw;
    this.measuredVy = dt > 0 ? (this._currPos.y - this._prevPos.y) / dt : 0;

    const planar = dt > 0 ? Math.hypot(translation.x, translation.z) / dt : 0;
    this.groundSpeed += (planar - this.groundSpeed) * (1 - Math.exp(-GROUND_SPEED_LAMBDA * dt));

    this._probeGround();

    // The rendered transform follows the simulation exactly here; this is also
    // the fallback whenever nothing renders between steps. `render` replaces
    // it with the interpolated pose.
    this.object3D.position.copy(this._currPos);
    this.object3D.rotation.y = this._currYaw;

    // The graph reads measured motion, not commands: against a wall
    // groundSpeed is 0 and the walk cycle stops with the body.
    this.graph.update(dt, {
      groundSpeed: this.groundSpeed,
      grounded,
      jumping: this.state.jumping,
      vy: this.state.vy,
    });
  }

  /**
   * Draws the character between the last two fixed steps. Render rate; moves
   * nothing the simulation reads.
   *
   * The simulation steps at 60 Hz and the display refreshes at whatever it
   * refreshes at. Showing each step as it lands puts the body in the same
   * place for one, two or three frames in an uneven rhythm (at 144 Hz, 58% of
   * frames repeated the previous one); `alpha` is how far between the steps
   * this frame falls, and the body is drawn there.
   *
   * 1. Position and yaw interpolated, yaw the short way round (yaw is wrapped
   *    to (-pi, pi], so a plain lerp across the seam spun the body a full turn).
   * 2. The pose advanced by the frame's own `dt` (AnimationGraph.advance).
   * 3. The feet put on the ground (FootGrounding): the pelvis offset that
   *    rests the lower foot on the floor under it (a ray per foot, else the
   *    plane the fixed step probed), or, in flight or off any floor, on the
   *    capsule's bottom.
   * 4. The contact shadow placed on the floor under the body.
   * 5. The body hidden while the camera is pressed against it.
   *
   * Works detached too: if nothing calls this, the fixed step's own write of
   * the current pose stands, and only the skeleton freezes.
   */
  render(alpha, dt, { cameraTooClose = false } = {}) {
    const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
    const frameDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

    this.object3D.position.lerpVectors(this._prevPos, this._currPos, a);
    this.object3D.rotation.y = normaliseAngle(
      this._prevYaw + shortestAngleTo(this._prevYaw, this._currYaw) * a,
    );

    this.graph.advance(frameDt, a);
    this.object3D.updateMatrixWorld(true);

    this._groundFeet(frameDt);
    this._placeContactShadow();
    this.setHidden('camera', cameraTooClose);
  }

  /**
   * The contact shadow under the body (the rendering stream's ContactShadow:
   * `object3D`, `place(point, normal, heightAboveGround)`, `dispose()`).
   * Placed every frame by `render`, hidden with the body. Null removes it.
   */
  setContactShadow(cs) {
    this._contactShadow = cs ?? null;
    if (this._contactShadow) this._contactShadow.object3D.visible = this.object3D.visible;
  }

  /**
   * Numbers for the browser checks and the tests. Read-only snapshot.
   *
   * - `groundSpeed`: m/s actually moved over the ground (smoothed).
   * - `pelvisOffset`: the grounding offset on the model, m.
   * - `minFootClearance`: the lower foot's lowest point above its ground, m,
   *   as last rendered.
   * - `plantedFootSpeed`: how fast a planted foot slides over the floor, m/s:
   *   per foot, the net slide of its recent steady stances over their total
   *   length, newest weighted most (see SLIP); the worse foot's.
   * - `airState`: 'ground' | 'air' | 'land'.
   * - `gaitPhase`: master gait phase, 0 = left foot down.
   * - `hidden`: active hide reasons.
   */
  get debug() {
    return {
      groundSpeed: this.groundSpeed,
      pelvisOffset: this._pelvisOffset,
      minFootClearance: this._minFootClearance,
      plantedFootSpeed: this._plantedFootSpeed,
      airState: this.graph.airState,
      gaitPhase: this.graph.phase,
      hidden: this.hidden,
    };
  }

  /**
   * Height of the floor at (x, z) on the plane the last ground probe found,
   * or null when the body is not standing on a floor it can use: in flight,
   * when the probe missed or found the floor at other than standing distance
   * (`supported`), or on a surface too steep to stand on.
   */
  _floorHeightAt(x, z) {
    const g = this.ground;
    if (!this.supported || this.graph.airborne || g.normal.y < MIN_FLOOR_NORMAL_Y) return null;
    const n = g.normal;
    return g.point.y - (n.x * (x - g.point.x) + n.z * (z - g.point.z)) / n.y;
  }

  /**
   * The floor under one foot: a ray straight down at (x, z), the foot's
   * centre, from the drawn capsule's centre height. Returns the plane it hits
   * ({ x, y, z } point and normal), or null to fall back on the body's own
   * reference (the probe plane, or in flight or off a floor the capsule's
   * bottom).
   *
   * One plane for both feet, the probe's, is exact on a floor or a ramp
   * but not across the join between them, where a foot a stride ahead of the
   * centre stands on the other surface. Measured with real Rapier walking the
   * mezzanine ramp from six points in the stride: at its foot the leading toe
   * went up to 13 cm into the ramp (the plane said hall floor), and at the top
   * the lower foot floated up to 14 cm over the deck (the plane said slope).
   * With a ray per foot, each foot is held on what is under its own centre:
   * 4.9 cm and 6.2 cm at worst, both only while one foot straddles the join
   * (tests/integration/mezzanineRamp.test.js). A ray per vertex would close
   * that, at 64 times the rays.
   *
   * The hit is trusted only within FOOT_FLOOR_BAND of the body's reference: a
   * foot over the deck's edge must not find the hall floor 3 m down and drag
   * the body after it. No rays in flight, where only the capsule matters.
   */
  _footFloor(x, z, reference) {
    if (this.graph.airborne) return null;
    const hit = this.physics.raycast(
      { x, y: this.object3D.position.y, z }, DOWN, BODY.standOffset + FOOT_FLOOR_BAND, this.capsule.collider,
    );
    if (!hit || hit.normal.y < MIN_FLOOR_NORMAL_Y) return null;
    if (Math.abs(hit.point.y - reference) > FOOT_FLOOR_BAND) return null;
    return hit;
  }

  /**
   * Step 3 of `render`: measures each foot against its ground and moves the
   * model by the grounding offset.
   *
   * Each foot's clearance is the least height of any of its sole points above
   * the floor directly beneath that point (on a slope the point lowest in the
   * world is not always the one nearest the floor), taken with the current
   * offset removed. The floor is the plane under that foot (`_footFloor`), or
   * the body's probe plane, or, in flight and off any floor, the capsule's
   * bottom, flat. Matrices are not recomputed after the offset moves the
   * model: the renderer does that before it draws.
   */
  _groundFeet(dt) {
    const bottom = this.object3D.position.y - BODY.standOffset;
    const clearances = [Infinity, Infinity];
    const v = this._vertex;
    for (let f = 0; f < this.feet.length && f < 2; f += 1) {
      const { points } = this.feet[f];
      if (points.length === 0) continue;
      const world = this._soleWorld[f];
      this._solePrev[f].set(world);
      let cx = 0;
      let cz = 0;
      let lowest = 0;
      for (let i = 0; i < points.length; i += 1) {
        v.copy(points[i].offset).applyMatrix4(points[i].bone.matrixWorld);
        world[3 * i] = v.x;
        world[3 * i + 1] = v.y;
        world[3 * i + 2] = v.z;
        cx += v.x;
        cz += v.z;
        if (v.y < world[3 * lowest + 1]) lowest = i;
      }
      cx /= points.length;
      cz /= points.length;
      this._soleLowest[f] = lowest;
      // The model's own frame: the fitted sole is `bottom`, with the offset applied now removed.
      this._soleHeight[f] = world[3 * lowest + 1] - this._pelvisOffset - bottom;
      const own = this._footFloor(cx, cz, this._floorHeightAt(cx, cz) ?? bottom);

      let least = Infinity;
      for (let i = 0; i < points.length; i += 1) {
        const x = world[3 * i];
        const z = world[3 * i + 2];
        const floor = own
          ? own.point.y - (own.normal.x * (x - own.point.x) + own.normal.z * (z - own.point.z)) / own.normal.y
          : this._floorHeightAt(x, z) ?? bottom;
        if (world[3 * i + 1] - floor < least) least = world[3 * i + 1] - floor;
      }
      clearances[f] = least - this._pelvisOffset;
    }
    if (!Number.isFinite(clearances[0]) && !Number.isFinite(clearances[1])) return;
    if (!Number.isFinite(clearances[0])) clearances[0] = clearances[1];
    if (!Number.isFinite(clearances[1])) clearances[1] = clearances[0];

    const target = targetPelvisOffset({
      clearances, airborne: this.graph.airborne, runWeight: this.graph.runWeight,
    });
    this._pelvisOffset = stepPelvisOffset(this._pelvisOffset, target, dt);
    this.model.position.y = this._baseModelY + this._pelvisOffset;
    this._minFootClearance = Math.min(clearances[0], clearances[1]) + this._pelvisOffset;

    this._measureSlip(dt);
  }

  /**
   * Tracks `plantedFootSpeed`. A foot is in stance while its lowest sole point
   * is within SLIP.stanceBand of the fitted sole, in the model's own frame (so
   * a foot the grounding offset lifts off the floor for a toe dip is still
   * judged by the clip's own contact). Its slide is that lowest point's own
   * movement since the last frame. When a stance ends, its net slide over the
   * floor divided by its length is blended into the reported value.
   */
  _measureSlip(dt) {
    const body = this.object3D.position;
    const steady = this.graph.gaitWeight >= SLIP.minGait;
    let worst = 0;
    for (let f = 0; f < 2 && f < this.feet.length; f += 1) {
      const acc = this._slip[f];
      const i = this._soleLowest[f];
      if (i < 0) continue;
      const inStance = this._soleHeight[f] < SLIP.stanceBand;
      if (inStance && !acc.was) {
        acc.steady = steady;
        acc.yaw = this._currYaw;
        acc.speed = this.groundSpeed;
      }
      if (inStance && acc.was && dt > 0) {
        acc.steady = acc.steady && steady;
        const now = this._soleWorld[f];
        const then = this._solePrev[f];
        const fx = now[3 * i] - then[3 * i];
        const fz = now[3 * i + 2] - then[3 * i + 2];
        const bx = body.x - acc.bx;
        const bz = body.z - acc.bz;
        // A foot carried forward faster than the body is swinging through
        // low, not standing: only a stance has anything to slip.
        if (fx * bx + fz * bz <= bx * bx + bz * bz) {
          acc.cx += fx;
          acc.cz += fz;
          acc.ct += dt;
        }
      }
      // A stance is counted when it ends, whole: mid-stance the slide so far
      // is the clip's uneven sweep, not the stance's net slip.
      if (acc.was && !inStance) {
        const turned = Math.abs(shortestAngleTo(acc.yaw, this._currYaw));
        const sped = Math.abs(this.groundSpeed - acc.speed) / Math.max(this.groundSpeed, acc.speed);
        if (acc.ct > 0 && acc.steady && steady && turned < SLIP.maxTurn && sped < SLIP.maxSpeedChange) {
          acc.x = acc.x * SLIP.keep + acc.cx;
          acc.z = acc.z * SLIP.keep + acc.cz;
          acc.t = acc.t * SLIP.keep + acc.ct;
        }
        acc.cx = 0;
        acc.cz = 0;
        acc.ct = 0;
      }
      acc.was = inStance;
      acc.bx = body.x;
      acc.bz = body.z;
      if (acc.t > 0) worst = Math.max(worst, Math.hypot(acc.x, acc.z) / acc.t);
    }
    this._plantedFootSpeed = worst;
  }

  /**
   * Step 4 of `render`. The shadow sits on the floor plane under the drawn
   * body, at the capsule bottom's height above that floor; the shadow itself
   * fades and spreads with height. Hidden with the whole character, and when
   * there is no floor under the body to put it on.
   */
  _placeContactShadow() {
    const cs = this._contactShadow;
    if (!cs) return;
    const g = this.ground;
    if (!this.object3D.visible || !g.hit || g.normal.y < MIN_FLOOR_NORMAL_Y) {
      cs.object3D.visible = false;
      return;
    }
    const p = this.object3D.position;
    const n = g.normal;
    const y = g.point.y - (n.x * (p.x - g.point.x) + n.z * (p.z - g.point.z)) / n.y;
    cs.object3D.visible = true;
    cs.place({ x: p.x, y, z: p.z }, n, Math.max(0, p.y - BODY.standOffset - y));
  }

  /**
   * This step's desired translation.
   *
   * Grounded and not rising, `groundStick` is added along the ground's normal
   * `n` (straight up when the probe found no floor under the centre), but only
   * when standing still or moving downhill. LOCOMOTION.groundStick has the
   * measurements; in short, standing it stops a slope creeping, downhill it is
   * what lets the controller snap to the slope, and on the flat or uphill it
   * would only stop the controller climbing steps.
   *
   * "Downhill" is the horizontal velocity running with the normal's tilt (the
   * normal leans toward the low side), by more than 1 mm/s so that a flat
   * floor's numerically-not-quite-vertical normal never counts.
   */
  _desiredMovement(dt, n) {
    const { vx, vy, vz } = this.state;
    if (this.grounded && vy <= 0) {
      const moving = Math.hypot(vx, vz) > 1e-6;
      const downhill = vx * n.x + vz * n.z > 1e-3;
      const stick = !moving || downhill ? LOCOMOTION.groundStick * dt : 0;
      return { x: vx * dt + stick * n.x, y: stick * n.y, z: vz * dt + stick * n.z };
    }
    return { x: vx * dt, y: vy * dt, z: vz * dt };
  }

  /**
   * Moves the capsule's **centre** to `c` at once, at rest.
   *
   * The centre, not the feet: Safety's checkpoints and recovery points, the
   * pause menu's "Stuck?" and the end-to-end tests all hand this a centre. A
   * floor point goes through `placeOnFloor` instead, which is the conversion
   * Interaction used to skip.
   *
   * Through `Physics.teleportCharacter`, which moves the collider with the
   * body. `body.setTranslation` alone left the collider behind until the next
   * world step, so the first move after a teleport was resolved against the
   * place the capsule had just left: measured, the first move after a 4 m
   * teleport up still reported grounded.
   *
   * Previous and current are both set to `c`, so nothing interpolates a streak
   * across the jump; grounded is cleared so the next step resolves it afresh.
   *
   * @param yaw facing to adopt; defaults to whatever the character already faced.
   */
  teleport(c, yaw = this.state.yaw) {
    this.physics.teleportCharacter(this.capsule.handle, c);
    this._currPos.set(c.x, c.y, c.z);
    this._prevPos.copy(this._currPos);
    this._currYaw = yaw;
    this._prevYaw = yaw;
    this.grounded = false;
    this.measuredVy = 0;
    this.groundSpeed = 0;
    this.object3D.position.copy(this._currPos);
    this.object3D.rotation.y = yaw;
    this.state = { ...createLocomotionState(), yaw };
    // The grounding offset and the slip measure belonged to the floor just left.
    this._pelvisOffset = 0;
    this.model.position.y = this._baseModelY;
    for (const acc of this._slip) Object.assign(acc, { x: 0, z: 0, t: 0, cx: 0, cz: 0, ct: 0, was: false });
    this._probeGround();
  }

  /**
   * Stands the character on the floor at `feet`, facing `yaw`.
   *
   * `feet` is a floor point (an exhibit's `operatePosition`, authored at floor
   * level: 0 on the ground floor, 3.0 on the mezzanine deck). The floor is found
   * by a ray from 1 m above it, so a slightly wrong authored height still lands
   * on the real surface, and the centre goes standing height above that
   * (`BODY.standOffset` on a flat floor).
   * Without the conversion the capsule's centre was put on the floor point: the
   * figure buried 0.79 m, to the neck, after engaging any of the 16 exhibits, and
   * the controller, which does not depenetrate, never pushed it out.
   *
   * If the ray finds nothing, the authored height is trusted as the floor.
   */
  placeOnFloor(feet, yaw = this.state.yaw) {
    const hit = this.physics.raycast(
      { x: feet.x, y: feet.y + 1.0, z: feet.z }, DOWN, 2.5, this.capsule.collider,
    );
    if (!hit) {
      this.teleport({ x: feet.x, y: feet.y + BODY.standOffset, z: feet.z }, yaw);
      return;
    }
    // On a slope the resting centre is higher than standOffset: the rounded
    // bottom touches the plane off-centre, so the lift is halfHeight plus
    // (radius + skin) / cos(slope). 0.79 flat, 0.81 on the 19.44 degree ramp;
    // using 0.79 there started the capsule 2 cm into the ramp, and ten seconds
    // later the controller had nudged it only 1.8 cm back out (measured).
    // Clamped at the climbable limit, beyond which nobody stands anyway.
    const cos = Math.max(hit.normal.y, Math.cos(MAX_STAND_SLOPE));
    const lift = BODY.halfHeight + (BODY.radius + BODY.contactOffset) / cos;
    this.teleport({ x: feet.x, y: hit.point.y + lift, z: feet.z }, yaw);
  }

  /**
   * Hides or shows the character for one `reason`; reasons stack, so the
   * camera un-hiding the body cannot show a character Interaction has hidden.
   * See HIDES_BODY_ONLY for what each reason hides.
   */
  setHidden(reason, on) {
    if (on) this._hidden.add(reason);
    else this._hidden.delete(reason);

    let wholeHidden = false;
    let bodyHidden = false;
    for (const r of this._hidden) {
      if (HIDES_BODY_ONLY.has(r)) bodyHidden = true;
      else wholeHidden = true;
    }
    this.object3D.visible = !wholeHidden;
    this.model.visible = !bodyHidden;
    // The shadow is a separate scene object; it goes with the whole character
    // at once (render puts it back once there is a floor to put it on).
    if (wholeHidden && this._contactShadow) this._contactShadow.object3D.visible = false;
  }

  /**
   * One ray down from the current centre (see GROUND_PROBE). Fills `ground`
   * and `supported`.
   *
   * Cast before this step's `physics.step()`: the floors it can hit are static,
   * and static colliders are in the broad phase from the step after they were
   * built, so the only thing it could wrongly see is the capsule itself, which
   * is excluded.
   */
  _probeGround() {
    const hit = this.physics.raycast(
      this._currPos, DOWN, GROUND_PROBE.maxToi, this.capsule.collider,
    );
    const g = this.ground;
    if (hit) {
      g.hit = true;
      g.point.copy(hit.point);
      g.normal.copy(hit.normal);
      g.toi = hit.toi;
    } else {
      g.hit = false;
      g.normal.set(0, 1, 0);
      g.toi = Infinity;
    }
    this.supported = g.hit
      && g.toi >= GROUND_PROBE.minSupportedToi && g.toi <= GROUND_PROBE.supportedToi;
  }

  setPose(name) { this.graph.setPose(name); }
}
