import * as THREE from 'three';
import { dockDistanceForAspect, DEFAULT_FRAME_WIDTH } from '../core/DockFraming.js';
import { CAMERA_QUERY } from '../core/Physics.js';
import { BODY } from './Body.js';
import { normaliseAngle, shortestAngleTo } from './Locomotion.js';

/**
 * The follow camera's numbers.
 *
 * - `minDistance`..`maxDistance`, `defaultDistance`: the zoom range, metres from
 *   the anchor. The arm (below) is this distance less whatever occlusion takes.
 * - `minPitch`..`maxPitch`: -31.5 to +65.9 degrees, strictly inside +/-90 so the
 *   orbit can never flip over the top.
 * - `lookSensitivity`: radians per mouse unit. `zoomSensitivity`: metres per
 *   wheel unit, about 0.45 m per 100-unit notch.
 * - `pitchDefault`: 12.6 degrees above the anchor, where a release returns to.
 * - `shoulderHeight`: the anchor above the capsule centre: 1.94 m above the
 *   floor, 0.24 m over the 1.70 m figure's head, so the camera looks over it.
 * - `anchorLambda`: the anchor (the point looked at and orbited) follows the
 *   body with a 0.1 s time constant. Steady lag is speed / lambda: 0.18 m
 *   walking at 1.8 m/s, 0.5 m sprinting at 5.0 m/s. That lag is the only
 *   smoothing in the follow: yaw and pitch are exact, and the camera sits on
 *   the orbit sphere around the smoothed anchor rather than lerping toward a
 *   point on it (the old rig lerped the camera's position, which cut a chord:
 *   a 90 degree flick briefly brought it to 0.71 of its distance).
 * - `armOutLambda`: an arm pulled in by a wall comes back out with a 0.29 s
 *   time constant (95% in 0.86 s). It goes *in* at once, never smoothed,
 *   because a smoothed pull-in is a camera behind the wall: the old rig took
 *   16 steps to come within 0.35 m of an occluded point, and was measured up
 *   to 0.41 m past the surface of a wall walking through the atrium's north
 *   door.
 * - `zoomLambda`: the wheel's zoom eases with an 0.08 s time constant.
 * - `probeRadius`: the camera is swept as a 0.2 m sphere, not cast as a ray.
 *   The near plane is a rectangle around the lens: corner radius 0.145 m at
 *   fov 58, near 0.1 and aspect 1.6 (0.175 m at 2.4, and 0.2 covers up to 2.96),
 *   so a camera placed short of a ray's hit still pushed its corners through any
 *   wall met at under 24.5 degrees, and a ray grazing a door jamb by less than
 *   that missed it entirely.
 * - `minArm`: the arm never goes to zero, so the camera never sits on the
 *   point it looks at. It is the one place the arm may exceed the cast's hit,
 *   by at most this, and the probe sphere absorbs that (0.2 - 0.01 leaves the
 *   0.145 m near plane clear). 0.01 rather than a larger floor: at 0.05 a body
 *   pressed to the atrium's south wall put the camera centre 2.4 cm past the
 *   0.2 m stand-off (z 8.649 against 8.625, measured with real Rapier).
 * - `bodyClearance`: the camera is "too close" (and the body is hidden) within
 *   the capsule radius plus this of the line from the body to the anchor; see
 *   `update` step 7.
 * - `snapDistance`: a target that moves further than this in one fixed step
 *   was teleported, not walked: the most a body moves in one 60 Hz step is
 *   0.47 m, at the 28 m/s fall cap (sprinting, 0.07 m). The camera then cuts
 *   instead of sweeping across the building after it.
 * - `dockDuration`, `releaseDuration`: the dock and undock glides. The release
 *   is 0.8 of the dock, as before; both collapse to zero with reduced motion.
 */
export const CAMERA = {
  minDistance: 2.2,
  maxDistance: 9.0,
  defaultDistance: 5.4,
  minPitch: -0.55,
  maxPitch: 1.15,
  lookSensitivity: 0.0026,
  zoomSensitivity: 0.0045,
  pitchDefault: 0.22,
  shoulderHeight: 1.15,
  anchorLambda: 10,
  armOutLambda: 3.5,
  zoomLambda: 12,
  probeRadius: 0.2,
  minArm: 0.01,
  bodyClearance: 0.45,
  snapDistance: 1.5,
  dockDuration: 1.1,
  releaseDuration: 0.88,
};

/**
 * Hysteresis on "too close", m: hidden below the threshold, shown again only
 * this far above it, so a camera resting on the threshold cannot flicker the
 * body on and off.
 */
const TOO_CLOSE_HYSTERESIS = 0.05;

/**
 * The largest one-step pull-in `render` still interpolates, m. Drawn part way
 * between the old arm and the new, the camera's centre is at most this much
 * past where the cast allowed, which the probe sphere's 0.2 m radius absorbs
 * with the near plane's 0.145 m corner still clear of the wall (0.2 - 0.145 =
 * 0.055). Backing slowly into a wall pulls the arm in about 3 cm a step and
 * stays smooth; a pillar crossing the sightline pulls it in metres at once,
 * and that step is drawn at the new arm throughout.
 */
const INTERPOLATED_PULL_IN = 0.05;

const UP = Object.freeze({ x: 0, y: 1, z: 0 });
const NO_LOOK = Object.freeze({ dx: 0, dy: 0 });

export function clampPitch(pitch) {
  return Math.min(CAMERA.maxPitch, Math.max(CAMERA.minPitch, pitch));
}

export function clampDistance(distance) {
  return Math.min(CAMERA.maxDistance, Math.max(CAMERA.minDistance, distance));
}

/**
 * Pure: apply a look delta to orbit angles.
 *
 * A rightward drag (dx > 0) turns the view right: yaw falls, and the camera,
 * which looks along (-sin yaw, -cos yaw), swings its view toward +x when facing
 * -Z.
 *
 * An upward drag (dy < 0, screen y grows downward) makes the view look up:
 * pitch falls, which lowers the camera on its orbit, so it looks up across the
 * anchor. It used to be `pitch - dy`, which raised the camera for an upward
 * drag and so tilted the view *down*, the opposite of every third-person and
 * OrbitControls convention. The keyboard's PageUp and PageDown send dy -8 and
 * +8 (core/Input.js), so they follow the same rule without being remapped:
 * PageUp looks up.
 */
export function applyLook({ yaw, pitch }, look, sensitivity = CAMERA.lookSensitivity) {
  return {
    yaw: yaw - look.dx * sensitivity,
    pitch: clampPitch(pitch + look.dy * sensitivity),
  };
}

export function easeInOutCubic(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
}

/** Pure: orbit angles and distance → offset from the look target. */
export function orbitOffset(yaw, pitch, distance) {
  const cosPitch = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosPitch * distance,
    y: Math.sin(pitch) * distance,
    z: Math.cos(yaw) * cosPitch * distance,
  };
}

/** Pure: distance from point `p` to the segment `a`-`b` (all `{x, y, z}`). */
export function distanceToSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lengthSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lengthSq > 1e-12) {
    t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lengthSq;
    t = Math.min(1, Math.max(0, t));
  }
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t), p.z - (a.z + abz * t));
}

/** One fixed step's camera: where it is, what it looks at, and the orbit that put it there. */
function makePose() {
  return {
    pos: new THREE.Vector3(),
    look: new THREE.Vector3(),
    anchor: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    arm: 0,
    /** True when this pose is the plain follow (no dock): `render` then interpolates on the orbit. */
    orbit: false,
    /** True when occlusion pulled the arm in this step: `render` then never draws the longer arm. */
    snappedIn: false,
  };
}

function copyPose(dst, src) {
  dst.pos.copy(src.pos);
  dst.look.copy(src.look);
  dst.anchor.copy(src.anchor);
  dst.yaw = src.yaw;
  dst.pitch = src.pitch;
  dst.arm = src.arm;
  dst.orbit = src.orbit;
  dst.snappedIn = src.snappedIn;
}

/**
 * The third-person follow camera, and the dolly that docks it on an exhibit.
 *
 * **Fixed step** (`update`) decides where the camera is: the anchor follows
 * the body (smoothed), the orbit sits on exact yaw and pitch around it, and a
 * sphere cast from the anchor along the orbit says how much of the zoom
 * distance is free (the arm). The arm snaps in to the first wall and eases back
 * out once it clears. Casts filter with `CAMERA_QUERY`, so they see WORLD
 * colliders only: walls, floors, ceilings, plinths. PROP colliders (lecterns,
 * reflection cards, the controls monolith) stop the body but not the camera,
 * because an arm that snapped in each time a lectern's edge crossed the
 * sightline would pump the view in and out for nothing a visitor can see.
 *
 * **Render** (`render(alpha)`) draws the camera between the last two fixed
 * steps and decides nothing. The simulation steps at 60 Hz; at 144 Hz, showing
 * each step as it lands held 58% of frames on a repeat of the last. Look stays
 * in the fixed step (one source of `yaw` for the camera-relative movement
 * basis), at the cost of up to one step of latency.
 *
 * **Docking** glides position and look target along an eased curve to an
 * authored framing, and is re-framed if the viewport's aspect changes while
 * docked. While docked, look input is ignored: the exhibit decides what the
 * visitor sees, which is what keeps diegetic panels readable head-on. The
 * release glides back to the follow camera *occluded*, behind the body as it
 * now faces (`release({ yaw })`).
 *
 * Detached-render fallback: `update` also writes the camera itself, so a page
 * that never calls `render` (the end-to-end suite detaches rendering) still
 * sees the camera where the simulation put it.
 */
export class CameraRig {
  constructor({ camera, physics, motion = null }) {
    this.camera = camera;
    this.physics = physics;
    /**
     * Optional. When present and reduced, the dock and undock glides collapse
     * to zero and the camera cuts straight to the framed shot: a 1.1 s sweep is
     * the single largest unrequested movement in the museum.
     */
    this.motion = motion;

    this.yaw = 0;
    this.pitch = CAMERA.pitchDefault;
    /** The zoom distance now (eased) and the distance the wheel asked for. */
    this._distance = CAMERA.defaultDistance;
    this._zoomTarget = CAMERA.defaultDistance;

    /** The smoothed point the camera orbits and looks at. */
    this._anchor = new THREE.Vector3();
    /** This step's unsmoothed shoulder point over the body. */
    this._raw = new THREE.Vector3();
    this._lastTarget = new THREE.Vector3();
    /** Unit vector from the anchor out to the camera, from yaw and pitch. */
    this._dir = new THREE.Vector3();
    this._scratch = new THREE.Vector3();
    this._follow = new THREE.Vector3();
    this._renderLook = new THREE.Vector3();

    /** Arm length now, and the free length the last cast allowed. */
    this._arm = CAMERA.defaultDistance;
    this._allowed = CAMERA.defaultDistance;
    /**
     * How far occlusion holds the arm short of the zoom distance (distance -
     * arm). The ease-out acts on this, not on the arm, so that zooming out in
     * the open moves the camera at the zoom's own rate instead of being eased
     * twice; with the distance held, it is exactly the arm easing out.
     */
    this._pull = 0;
    this._tooClose = false;

    this._curr = makePose();
    this._prev = makePose();

    this._dock = null;
    this._initialized = false;
    this._castOptions = { exclude: null, groups: CAMERA_QUERY };
  }

  /** Collider to exclude from the camera's casts: the character's own capsule. */
  setExcludeCollider(collider) { this._castOptions.exclude = collider ?? null; }

  /** The zoom distance, before occlusion. Setting it skips the zoom easing. */
  get distance() { return this._distance; }

  set distance(d) {
    this._distance = clampDistance(d);
    this._zoomTarget = this._distance;
  }

  get docked() { return this._dock !== null && !this._dock.releasing && this._dock.progress >= 1; }

  get docking() { return this._dock !== null; }

  /**
   * True when the camera is pressed against the body: within the capsule's
   * radius plus `bodyClearance` of the line from the capsule's lower sphere up
   * to the anchor it looks at. The character hides its body while this holds
   * (main.js passes it to `Character.render`).
   */
  get tooClose() { return this._tooClose; }

  /** Numbers for the browser checks and the tests. Read-only snapshot. */
  get debug() {
    return {
      arm: this._arm,
      allowed: this._allowed,
      tooClose: this._tooClose,
      anchor: { x: this._anchor.x, y: this._anchor.y, z: this._anchor.z },
      distance: this._distance,
    };
  }

  /** Cut to the follow camera on the next update instead of easing toward it, out of a dock too. */
  snap() {
    this._initialized = false;
    this._dock = null;
  }

  /** Begin a dolly to an authored framing. */
  dock({
    position, lookAt, duration = CAMERA.dockDuration, frameWidth = DEFAULT_FRAME_WIDTH,
  }) {
    const seconds = this.motion ? this.motion.duration(duration) : duration;
    this._dock = {
      from: this._curr.pos.clone(),
      fromLook: this._curr.look.clone(),
      authoredPosition: { x: position.x, y: position.y, z: position.z },
      authoredLookAt: { x: lookAt.x, y: lookAt.y, z: lookAt.z },
      frameWidth,
      to: new THREE.Vector3(),
      toLook: new THREE.Vector3(),
      aspect: undefined,
      duration: seconds,
      elapsed: 0,
      progress: 0,
      releasing: false,
    };
    this._frameDock(this._dock);
  }

  /**
   * Glide back to the follow camera.
   *
   * `yaw` (the body's, from Interaction) puts the camera behind the visitor as
   * they now face: engaging turned them toward the exhibit, and returning to
   * the pre-dock yaw left the camera beside or in front of the body, so the
   * first W press swung it up to 180 degrees. Omitted, the yaw is kept.
   * `pitch` returns to the default.
   *
   * The arm is set at once to what is free along the new direction, so the
   * glide ends on an occluded camera rather than easing out from wherever the
   * pre-dock arm was. The glide's duration honours reduced motion, as the
   * dock's does (it used not to: docking cut, undocking still swept).
   */
  release({ yaw, pitch = CAMERA.pitchDefault } = {}) {
    if (!this._dock) return;
    if (Number.isFinite(yaw)) this.yaw = normaliseAngle(yaw);
    this.pitch = clampPitch(Number.isFinite(pitch) ? pitch : CAMERA.pitchDefault);
    if (this._initialized) {
      this._setOrbitDirection();
      this._allowed = this._allowedArm();
      this._arm = this._allowed;
      this._pull = this._distance - this._arm;
    }
    const seconds = this.motion
      ? this.motion.duration(CAMERA.releaseDuration)
      : CAMERA.releaseDuration;
    this._dock = {
      from: this._curr.pos.clone(),
      fromLook: this._curr.look.clone(),
      duration: seconds,
      elapsed: 0,
      progress: 0,
      releasing: true,
    };
  }

  /**
   * One fixed step. `targetPosition` is the body's simulated capsule centre.
   *
   * 1. The shoulder point over the body, lowered under anything above it: a
   *    sphere cast straight up from the capsule centre. Jumping under a 2.6 m
   *    door or the mezzanine deck (underside 2.7 m) otherwise put the anchor
   *    inside the lintel, and every cast from it started in solid geometry.
   * 2. The anchor follows that point (smoothed, `anchorLambda`), but never
   *    through a wall: a sphere cast from the true shoulder point to the
   *    smoothed one pulls it back to the near side of a door jamb the body has
   *    just turned past. A target that jumped more than `snapDistance` (a
   *    teleport) is followed at once instead.
   * 3. Look and zoom, unless a dock owns the camera.
   * 4. The arm: a sphere cast from the anchor along the orbit direction. It
   *    goes in to the hit at once and eases back out; it is never longer than
   *    the cast allows, and there is no minimum that overrides the hit (the old
   *    rig's 1.1 m floor put the camera inside or outside the wall whenever one
   *    stood within 1.45 m behind the body).
   * 5. The follow pose: on the orbit sphere at the arm, looking at the anchor.
   * 6. The pose this step: the follow pose, or the dock glide (to the authored
   *    framing, or back to the occluded follow pose when releasing).
   * 7. Too close: the camera within the body's radius plus `bodyClearance` of
   *    the line from the capsule's lower sphere to the anchor. With the
   *    camera above the anchor that is an arm under 0.77 m, where the back of
   *    the figure's head fills the lower third of the frame.
   * 8. The camera written directly too (the detached-render fallback).
   */
  update(dt, { intent, targetPosition }) {
    copyPose(this._prev, this._curr);
    const target = targetPosition;

    // 1. The shoulder point, under any ceiling.
    this._raw.set(target.x, target.y + CAMERA.shoulderHeight, target.z);
    const up = this.physics.castSphere(
      target, UP, CAMERA.shoulderHeight, CAMERA.probeRadius, this._castOptions,
    );
    if (up) this._raw.y = target.y + Math.min(CAMERA.shoulderHeight, up.toi);

    // 2. The anchor.
    const snap = !this._initialized
      || Math.hypot(
        target.x - this._lastTarget.x, target.y - this._lastTarget.y, target.z - this._lastTarget.z,
      ) > CAMERA.snapDistance;
    this._lastTarget.set(target.x, target.y, target.z);
    if (snap) {
      this._anchor.copy(this._raw);
    } else {
      this._anchor.lerp(this._raw, 1 - Math.exp(-CAMERA.anchorLambda * dt));
      this._keepAnchorInSight();
    }

    // 3. Look and zoom.
    if (!this._dock) {
      const looked = applyLook({ yaw: this.yaw, pitch: this.pitch }, intent?.look ?? NO_LOOK);
      this.yaw = normaliseAngle(looked.yaw);
      this.pitch = looked.pitch;
      this._zoomTarget = clampDistance(
        this._zoomTarget + (intent?.zoom ?? 0) * CAMERA.zoomSensitivity,
      );
    }
    this._distance += (this._zoomTarget - this._distance)
      * (1 - Math.exp(-CAMERA.zoomLambda * dt));

    // 4. The arm.
    this._setOrbitDirection();
    this._allowed = this._allowedArm();
    const required = this._distance - this._allowed;
    const snappedIn = !snap && required > this._pull + 1e-9;
    if (snap || required >= this._pull) {
      this._pull = required;
    } else {
      this._pull += (required - this._pull) * (1 - Math.exp(-CAMERA.armOutLambda * dt));
    }
    this._arm = Math.max(CAMERA.minArm, Math.min(this._allowed, this._distance - this._pull));
    this._pull = this._distance - this._arm;

    // 5. The follow pose.
    this._follow.copy(this._anchor).addScaledVector(this._dir, this._arm);

    // 6. This step's pose.
    const c = this._curr;
    const docking = this._dock !== null && !this._dock.releasing;
    if (this._dock) {
      this._updateDock(dt);
    } else {
      c.pos.copy(this._follow);
      c.look.copy(this._anchor);
    }
    c.anchor.copy(this._anchor);
    c.yaw = this.yaw;
    c.pitch = this.pitch;
    c.arm = this._arm;
    c.orbit = this._dock === null;
    c.snappedIn = snappedIn;

    // A cut leaves nothing to interpolate from. Not while gliding in to a
    // dock, whose path does not depend on where the body went.
    if (snap && !docking) copyPose(this._prev, c);
    this._initialized = true;

    // 7. Too close.
    this._scratch.set(target.x, target.y - BODY.halfHeight, target.z);
    const near = distanceToSegment(c.pos, this._scratch, this._anchor);
    const limit = BODY.radius + CAMERA.bodyClearance;
    this._tooClose = near < limit + (this._tooClose ? TOO_CLOSE_HYSTERESIS : 0);

    // 8. Detached-render fallback.
    this.camera.position.copy(c.pos);
    this.camera.lookAt(c.look);
  }

  /**
   * Draws the camera `alpha` of the way from the last fixed step's pose to
   * this one's. Decides nothing.
   *
   * Following, the orbit is interpolated (anchor, yaw the short way, pitch,
   * arm), so the camera stays on the sphere around the anchor between steps
   * instead of cutting a chord across a fast turn. A step where a wall pulled
   * the arm in by more than INTERPOLATED_PULL_IN is drawn at the new, shorter
   * arm throughout: interpolating it would draw the camera behind that wall for
   * part of a step. Docking and
   * releasing, position and look target are interpolated as points.
   */
  render(alpha) {
    const a = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
    const p = this._prev;
    const c = this._curr;
    const look = this._renderLook;
    if (p.orbit && c.orbit) {
      look.lerpVectors(p.anchor, c.anchor, a);
      const yaw = p.yaw + shortestAngleTo(p.yaw, c.yaw) * a;
      const pitch = p.pitch + (c.pitch - p.pitch) * a;
      const arm = c.snappedIn && p.arm - c.arm > INTERPOLATED_PULL_IN
        ? c.arm
        : p.arm + (c.arm - p.arm) * a;
      const o = orbitOffset(yaw, pitch, arm);
      this.camera.position.set(look.x + o.x, look.y + o.y, look.z + o.z);
    } else {
      this.camera.position.lerpVectors(p.pos, c.pos, a);
      look.lerpVectors(p.look, c.look, a);
    }
    this.camera.lookAt(look);
  }

  /** `_dir` from yaw and pitch. */
  _setOrbitDirection() {
    const o = orbitOffset(this.yaw, this.pitch, 1);
    this._dir.set(o.x, o.y, o.z);
  }

  /** How far the camera sphere can travel from the anchor along `_dir`, up to the zoom distance. */
  _allowedArm() {
    const hit = this.physics.castSphere(
      this._anchor, this._dir, this._distance, CAMERA.probeRadius, this._castOptions,
    );
    return hit ? Math.max(CAMERA.minArm, hit.toi) : this._distance;
  }

  /**
   * Keeps the smoothed anchor on the near side of any wall from the true
   * shoulder point. Rapier's time of impact stops the sphere just short of
   * contact (measured: 1.79994 for a wall 1.8 m from a 0.2 m sphere's surface),
   * and a cast from there that does not move into the wall finds nothing, so
   * the arm's cast from the corrected anchor is not blocked by the wall it was
   * corrected against.
   */
  _keepAnchorInSight() {
    this._scratch.copy(this._anchor).sub(this._raw);
    const gap = this._scratch.length();
    if (gap < 1e-6) return;
    const hit = this.physics.castSphere(
      this._raw, this._scratch, gap, CAMERA.probeRadius, this._castOptions,
    );
    if (hit) this._anchor.copy(this._raw).addScaledVector(this._scratch.divideScalar(gap), hit.toi);
  }

  /**
   * The dock's target, pulled back along the authored view axis when the
   * viewport is too narrow to fit the apparatus. Every exhibit's framing was
   * authored at a 1.6 aspect and clips both edges below about 1.44; scaling the
   * whole offset rather than only its horizontal part keeps the composition,
   * just further away. Remembers the aspect it framed for, so a resize while
   * docked re-frames (`_updateDock`).
   */
  _frameDock(d) {
    const ap = d.authoredPosition;
    const al = d.authoredLookAt;
    d.to.set(ap.x, ap.y, ap.z);
    d.toLook.set(al.x, al.y, al.z);
    const authored = d.to.distanceTo(d.toLook);
    if (authored > 1e-6) {
      const needed = dockDistanceForAspect({
        baseDistance: authored, frameWidth: d.frameWidth, aspect: this.camera.aspect,
      });
      if (needed > authored) d.to.sub(d.toLook).multiplyScalar(needed / authored).add(d.toLook);
    }
    d.aspect = this.camera.aspect;
  }

  _updateDock(dt) {
    const d = this._dock;
    const c = this._curr;
    d.elapsed += dt;
    d.progress = d.duration <= 0 ? 1 : Math.min(1, d.elapsed / d.duration);
    const e = easeInOutCubic(d.progress);

    if (d.releasing) {
      // Back toward the live, occluded follow pose.
      c.pos.copy(d.from).lerp(this._follow, e);
      c.look.copy(d.fromLook).lerp(this._anchor, e);
      if (d.progress >= 1) this._dock = null;
      return;
    }

    // Resized while docked (or docking): frame for the new aspect.
    if (this.camera.aspect !== d.aspect) this._frameDock(d);
    c.pos.copy(d.from).lerp(d.to, e);
    c.look.copy(d.fromLook).lerp(d.toLook, e);
  }
}
