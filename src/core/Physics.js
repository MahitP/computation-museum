import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

/**
 * Collision groups, as Rapier's 32-bit InteractionGroups: the high 16 bits say
 * what a collider *is*, the low 16 bits what it is willing to touch. Two
 * colliders (or a query and a collider) interact only when each one's
 * membership overlaps the other's filter.
 *
 * Three memberships, because there are exactly three kinds of thing that need
 * telling apart:
 *  - WORLD: architecture. Walls, floors, ceilings, plinths. Every collider
 *    registered without `groups` keeps Rapier's default (member of all, filter
 *    all), so everything that existed before groups did already counts as WORLD.
 *  - PROP: thin free-standing furniture (lecterns, reflection cards, the
 *    controls monolith). The character must still stop at a prop, but the
 *    third-person camera must not: an arm that snaps in every time a lectern's
 *    edge crosses the sightline pumps the view in and out for no reason a
 *    visitor can see.
 *  - CAMERA: the camera's own sphere casts. It is a query, not a collider, and
 *    its filter admits WORLD only, which is the whole point of PROP.
 *
 * The character controller's `computeColliderMovement` is called with no
 * filter, so it collides with every group, PROP included. Measured with real
 * Rapier 0.19.3: a capsule walked at a PROP box stops at the face plus its
 * radius, while a CAMERA_QUERY sphere cast passes straight through the same box
 * (tests/integration/physicsQueries.test.js).
 */
export const COLLISION = { WORLD: 0x0001, PROP: 0x0002, CAMERA: 0x0004 };

/**
 * Packs a membership and a filter into one InteractionGroups value.
 *
 * `>>> 0` keeps the result unsigned: a membership of 0xffff shifted into the
 * high half comes out of JavaScript's signed 32-bit `<<` as a negative number,
 * and Rapier's bindings read the value as a u32.
 */
export const groups = (member, filter) => (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;

/** A prop: blocks the character (its filter admits everything), invisible to the camera (it is not WORLD). */
export const PROP_GROUPS = groups(COLLISION.PROP, 0xffff);

/** The camera's sphere-cast filter: a CAMERA query that sees WORLD colliders only. */
export const CAMERA_QUERY = groups(COLLISION.CAMERA, COLLISION.WORLD);

/** A sphere's orientation cannot change what it hits, so every cast uses the identity. */
const IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Rapier world lifecycle and the collider helpers the museum needs.
 *
 * Character motion uses Rapier's kinematic character controller rather than a
 * dynamic body: a dynamic capsule fights the camera and slides down ramps, while
 * the controller gives explicit slope limits, autostep for the mezzanine ramp,
 * and ground snapping.
 *
 * Every scene query here (ray, sphere cast, and the controller's own) reads
 * Rapier's broad phase, which is only rebuilt by `world.step()`. Measured: a
 * collider created after the last step is invisible to `castRayAndGetNormal`,
 * `castShape` and `computeColliderMovement` alike until the next step, and
 * `propagateModifiedBodyPositionsToColliders()` does not change that. The app
 * steps every fixed tick, so this only bites a test that builds geometry and
 * queries it at once: such a test must call `step()` first.
 *
 * Note: `RAPIER.init()` prints a deprecation notice from inside Rapier's own
 * wasm loader. It is expected and not actionable here.
 */
export class Physics {
  static async create({ gravity = { x: 0, y: -18, z: 0 } } = {}) {
    await RAPIER.init();
    return new Physics(new RAPIER.World(gravity));
  }

  constructor(world) {
    this.world = world;
    this._characters = new Map();
    this._nextHandle = 1;
    /**
     * One `RAPIER.Ball` per radius ever cast, so the camera's several casts per
     * fixed step do not each allocate a shape object whose only parameter never
     * changes. (Rapier's bindings still make and free their own wasm-side copy
     * inside every `castShape` call; read in rapier.mjs. Only the JS garbage is
     * saved.) Keyed by radius so a second caller at another radius cannot
     * quietly get the wrong sphere.
     */
    this._balls = new Map();
    /**
     * Wall-clock cost of the last `step()`, in milliseconds.
     *
     * Measured here rather than estimated by a caller, because only this class
     * knows where the Rapier call begins and ends. The Engine Telemetry exhibit
     * reads it; without it that panel would honestly report physics as "not
     * reported", which is worse than measuring something this cheap to measure.
     */
    this.lastStepMs = 0;
  }

  step() {
    const started = performance.now();
    this.world.step();
    this.lastStepMs = performance.now() - started;
  }

  /**
   * Static box collider. `size` is the full extent, not half-extents.
   *
   * `rotation`, a `{x, y, z, w}` quaternion, overrides `rotationY` when given.
   * It exists for the one collider in the museum that is not upright: the
   * mezzanine ramp's glass rail, which is pitched to the ramp's slope. Before it,
   * that rail could only be approximated by an upright box tall enough to span
   * the whole rise, which stood 3.9 m high above the foot of the ramp.
   *
   * `groups`, when given, is an InteractionGroups value (see `groups()` above);
   * omitted, the collider keeps Rapier's default and counts as WORLD.
   */
  addStaticCuboid({
    size, position = { x: 0, y: 0, z: 0 }, rotationY = 0, rotation = null, groups: g,
  }) {
    /**
     * Reject a non-finite extent here, loudly, rather than hand it to Rapier.
     *
     * The Archive's plinths were registered with their own `{w, h, d}` object instead
     * of `{x, y, z}`, so every half-extent was `undefined / 2` — NaN. Rapier accepted
     * it and the world was corrupt from then on: the failure surfaced as
     * "recursive use of an object detected which would lead to unsafe aliasing" from
     * `character.teleport`, in a test for the Foundations wing, sixty metres from the
     * collider that caused it. Hours of the wrong hypothesis were available for the
     * price of not checking three numbers.
     */
    for (const axis of ['x', 'y', 'z']) {
      const extent = size?.[axis];
      if (!Number.isFinite(extent) || extent <= 0) {
        throw new Error(
          `Physics.addStaticCuboid: size.${axis} must be a positive finite number, got ${extent}. `
          + `Sizes are {x, y, z} full extents — check for a {w, h, d} object.`,
        );
      }
    }
    const q = rotation
      ? { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w }
      : new THREE.Quaternion().setFromAxisAngle(UP, rotationY);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(q),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2),
      body,
    );
    if (g !== undefined) collider.setCollisionGroups(g);
    return { body, collider };
  }

  /**
   * Static convex hull of world-space points (`[x0, y0, z0, x1, ...]`).
   *
   * The mezzanine ramp is a wedge, and a hull is the exact shape of a wedge: one
   * solid from the floor up to its walking surface. The trimesh it replaces was
   * the skin of a tilted 0.25 m slab with open air beneath it, which a visitor
   * could walk into from under the deck until the capsule wedged against the
   * slab's underside; a hull leaves no space under the ramp to enter.
   *
   * Throws rather than registering a collider that cannot do the job, because a
   * ramp that silently has no solid collider is a ramp visitors fall through,
   * found much later and far away. Rapier's own failure modes are not loud
   * enough on their own (measured with 0.19.3):
   *  - `ColliderDesc.convexHull` never returns null; the hull is computed
   *    lazily inside `createCollider`.
   *  - Collinear or identical points make `createCollider` throw the
   *    unhelpful "expected instance of OA".
   *  - Coplanar points are *accepted*, as a flat hull of volume 0, which is a
   *    collider a capsule can tunnel through edge-on.
   * So a hull with no volume is refused here with a message that says why.
   */
  addStaticConvexHull(points, { groups: g } = {}) {
    if (!(points instanceof Float32Array) || points.length < 12 || points.length % 3 !== 0) {
      throw new Error(
        `Physics.addStaticConvexHull: expected a Float32Array of at least 4 xyz points, got ${points?.length}`,
      );
    }
    if (!points.every(Number.isFinite)) {
      throw new Error('Physics.addStaticConvexHull: every coordinate must be finite');
    }
    const desc = RAPIER.ColliderDesc.convexHull(points);
    if (!desc) throw new Error('Physics.addStaticConvexHull: Rapier could not build a hull from these points');

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    let collider;
    try {
      collider = this.world.createCollider(desc, body);
    } catch (error) {
      this.world.removeRigidBody(body);
      throw new Error(`Physics.addStaticConvexHull: Rapier could not build a hull (collinear or repeated points?): ${error.message}`);
    }
    if (!(collider.volume() > 1e-9)) {
      this.world.removeRigidBody(body); // removes its collider with it
      throw new Error('Physics.addStaticConvexHull: the hull has no volume (are the points coplanar?)');
    }
    if (g !== undefined) collider.setCollisionGroups(g);
    return { body, collider };
  }

  /**
   * Static trimesh from a three.js mesh, for non-box geometry.
   * The mesh's world matrix is baked in, so call after positioning it.
   */
  addStaticTrimeshFromMesh(mesh) {
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const position = geometry.getAttribute('position');
    const vertices = new Float32Array(position.array);
    const index = geometry.getIndex();
    const indices = index
      ? new Uint32Array(index.array)
      : new Uint32Array(Array.from({ length: position.count }, (_, i) => i));

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(vertices, indices),
      body,
    );
    geometry.dispose();
    return { body, collider };
  }

  createCharacter({
    radius = 0.35,
    halfHeight = 0.5,
    position = { x: 0, y: 2, z: 0 },
    offset = 0.01,
  } = {}) {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(position.x, position.y, position.z),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(halfHeight, radius),
      body,
    );

    const controller = this.world.createCharacterController(offset);
    controller.setUp({ x: 0, y: 1, z: 0 });
    // Tuned against the museum's geometry, not arbitrary defaults:
    // - climb 50° / slide 32°: the mezzanine ramp must stay climbable while
    //   still shedding the visitor on genuinely steep faces.
    // - autostep(0.45, 0.2, true): 0.45m clears the tallest floor-level
    //   threshold and stair riser in the kit; 0.2m min tread keeps it from
    //   triggering on razor-thin ledges.
    // - snapToGround(0.4): keeps the capsule glued to the ramp's surface
    //   over its shallow downhill grade instead of micro-bouncing off it.
    //   It only engages on a move with a downward part (measured: walking
    //   down the ramp with none, 197 of 420 steps were airborne), which is
    //   why Character adds groundStick when moving downhill (Locomotion.js).
    controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    controller.setMinSlopeSlideAngle((32 * Math.PI) / 180);
    controller.enableAutostep(0.45, 0.2, true);
    controller.enableSnapToGround(0.4);
    controller.setApplyImpulsesToDynamicBodies(false);

    const handle = this._nextHandle++;
    this._characters.set(handle, { body, collider, controller });
    return { handle, body, collider, controller };
  }

  /**
   * Apply a desired translation to a character, resolved against geometry.
   * Returns the corrected translation actually applied, the resulting
   * grounded state, and `position` — the absolute world position the body
   * will occupy once `step()` runs.
   *
   * `setNextKinematicTranslation` only *schedules* the move: `body.translation()`
   * does not reflect it until the next `world.step()`. `position` here is
   * `t + corrected` — the same arithmetic Rapier applies internally for a
   * kinematic body, computed a step early so a caller that needs the
   * post-step position *this frame* (e.g. to place a mesh before physics.step()
   * has run) does not have to read a stale value. See Character.update, which
   * used to call `characterPosition()` here and get last frame's position.
   */
  moveCharacter(handle, desired) {
    const c = this._characters.get(handle);
    if (!c) throw new Error(`Physics.moveCharacter: unknown handle ${handle}`);

    c.controller.computeColliderMovement(c.collider, desired);
    const corrected = c.controller.computedMovement();
    const t = c.body.translation();
    const position = {
      x: t.x + corrected.x,
      y: t.y + corrected.y,
      z: t.z + corrected.z,
    };
    c.body.setNextKinematicTranslation(position);
    return {
      translation: { x: corrected.x, y: corrected.y, z: corrected.z },
      position,
      grounded: c.controller.computedGrounded(),
    };
  }

  /**
   * Moves a character's capsule to `p` (its centre) at once, collider included.
   *
   * `body.setTranslation` alone moves the body but leaves its collider where it
   * was until the next `world.step()`, and the controller resolves movement
   * against the collider. Measured with real Rapier 0.19.3: teleport a resting
   * capsule 4 m up with `setTranslation` only and the very next
   * `computeColliderMovement` still reports `grounded === true`, computed from
   * the floor the capsule just left. Propagating the body's pose to its collider
   * makes that first move see where the capsule actually is.
   *
   * `setTranslation` also discards a kinematic target scheduled by an earlier
   * `moveCharacter` in the same tick (measured: the body ends the next step at
   * `p`, not at the scheduled target), so a teleport cannot be undone by a
   * move that was already queued.
   */
  teleportCharacter(handle, p) {
    const c = this._characters.get(handle);
    if (!c) throw new Error(`Physics.teleportCharacter: unknown handle ${handle}`);
    c.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  characterPosition(handle) {
    const c = this._characters.get(handle);
    if (!c) throw new Error(`Physics.characterPosition: unknown handle ${handle}`);
    const t = c.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  /**
   * Casts a ray and returns the first hit as `{ point, normal, toi }`, or null.
   *
   * `direction` is normalized internally, so the returned `toi` is always a
   * true world-space distance in metres regardless of the magnitude the
   * caller passes in — the caller need not pre-normalize it. Returns `null`
   * for a zero-length direction rather than producing `NaN`.
   *
   * Pass `excludeCollider` (a Rapier collider, e.g. `character.capsule.collider`)
   * when the ray originates at or inside a collider that should not self-hit,
   * such as a ground probe cast down from the character's own centre. When it is
   * null, behaviour is unchanged.
   *
   * `groups` (optional, an InteractionGroups value) filters what the ray can
   * hit, e.g. `CAMERA_QUERY` to see through PROP colliders. Omitted, the ray
   * hits every group, exactly as it did before the argument existed.
   */
  raycast(origin, direction, maxToi = 20, excludeCollider = null, groups = undefined) {
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (length < 1e-8) return null;

    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: direction.x / length, y: direction.y / length, z: direction.z / length },
    );
    const hit = this.world.castRayAndGetNormal(
      ray, maxToi, true, undefined, groups, excludeCollider,
    );
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return {
      point: new THREE.Vector3(p.x, p.y, p.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      toi: hit.timeOfImpact,
    };
  }

  /**
   * Sweeps a sphere of `radius` from `origin` along `dir` for up to `maxDist`
   * metres and returns the first contact as `{ toi, normal }`, or null.
   *
   * This is what the third-person camera needs and a ray is not. A ray finds the
   * wall the camera's *centre* would cross, then the camera is placed a little
   * short of it, and its near plane (a rectangle, not a point) still pokes
   * through the wall at the corners. A sphere of the camera's clearance radius
   * stops where the whole volume around the lens first touches anything.
   *
   * - `toi` is the distance the sphere's centre travels before contact, in
   *   metres (the direction is normalized here). Measured: against a wall face
   *   3.0 m away, a 0.2 m sphere returns 2.79995.
   * - `normal` is the hit surface's outward normal in world space. Measured
   *   identical to `castRayAndGetNormal`'s normal on a yawed wall (0.5646, 0,
   *   0.8253 both ways), which is Rapier's `normal1` for a world query.
   * - A sphere that already overlaps something returns `toi` 0
   *   (`stopAtPenetration`), the conservative answer for a camera.
   * - `exclude` is a collider to ignore (the character's own capsule); `groups`
   *   an InteractionGroups filter (`CAMERA_QUERY`).
   * - A zero-length direction or a non-positive distance returns null.
   */
  castSphere(origin, dir, maxDist, radius, { exclude = null, groups = undefined } = {}) {
    const length = Math.hypot(dir.x, dir.y, dir.z);
    if (length < 1e-8 || !(maxDist > 0)) return null;
    if (!(radius > 0)) throw new Error(`Physics.castSphere: radius must be positive, got ${radius}`);

    let ball = this._balls.get(radius);
    if (!ball) {
      ball = new RAPIER.Ball(radius);
      this._balls.set(radius, ball);
    }
    const hit = this.world.castShape(
      { x: origin.x, y: origin.y, z: origin.z },
      IDENTITY_ROTATION,
      { x: dir.x / length, y: dir.y / length, z: dir.z / length },
      ball,
      0,
      maxDist,
      true,
      undefined,
      groups,
      exclude,
    );
    if (!hit) return null;
    return {
      toi: hit.time_of_impact,
      normal: { x: hit.normal1.x, y: hit.normal1.y, z: hit.normal1.z },
    };
  }

  dispose() {
    this._characters.clear();
    this._balls.clear();
    this.world.free();
  }
}
