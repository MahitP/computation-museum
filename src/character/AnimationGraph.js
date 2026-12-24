import * as THREE from 'three';
import { LOCOMOTION } from './Locomotion.js';
import {
  naturalSpeeds, gaitRate, clipPhase, airClipTime, createAirState, stepAirState,
  AIR_MARKS, AIR,
} from './Gait.js';

/**
 * `walkAt` is the normalized speed at which the walk cycle is at full weight.
 * It is walkSpeed / runSpeed from LOCOMOTION (1.8 / 5.0 = 0.36), read rather
 * than copied, so the walk clip peaks exactly when the character is actually
 * walking.
 *
 * - `airFadeIn`: a jump clip comes in over 0.08 s. The take-off is one fixed
 *   step; a slower fade would show the walk cycle for the first 10 cm of the
 *   rise. It comes in from whatever weight the clip still carries, on the
 *   fixed step beside the locomotion duck (see `update` and `_enterAir`).
 * - `walkJumpAbove`: m/s over the ground above which a landing counts as
 *   landing on the move (AIR.landMovingSeconds): half the walk.
 */
export const BLEND = {
  walkAt: LOCOMOTION.walkSpeed / LOCOMOTION.runSpeed,
  runAt: 1,
  fadeFast: 0.12,
  fadeSlow: 0.25,
  airFadeIn: 0.08,
  walkJumpAbove: 0.9,
};

/** Pure: normalized speed → clip weights that always sum to 1. */
export function computeLocomotionWeights(speedNorm, params = BLEND) {
  if (!Number.isFinite(speedNorm)) return { Idle_Loop: 1, Walk_Loop: 0, Jog_Fwd_Loop: 0 };
  const s = Math.min(1, Math.max(0, speedNorm));

  if (s <= params.walkAt) {
    const t = params.walkAt === 0 ? 1 : s / params.walkAt;
    return { Idle_Loop: 1 - t, Walk_Loop: t, Jog_Fwd_Loop: 0 };
  }

  const span = params.runAt - params.walkAt;
  const t = span <= 0 ? 1 : (s - params.walkAt) / span;
  const clamped = Math.min(1, Math.max(0, t));
  return { Idle_Loop: 0, Walk_Loop: 1 - clamped, Jog_Fwd_Loop: clamped };
}

const GAIT_CLIPS = ['Walk_Loop', 'Jog_Fwd_Loop'];

/** The clips the airborne state shows, in the order a jump plays them. */
const AIR_CLIPS = ['Jump_Start', 'Jump_Loop', 'Jump_Land'];

/**
 * Drives an AnimationMixer as a blend tree rather than a clip switch.
 *
 * Two clocks, deliberately:
 *
 * - `update(dt, …)` runs in the **fixed step**, beside the physics. It decides
 *   everything: the blend weights (from the speed the body actually moved,
 *   `groundSpeed`, so a character pressed against a wall stops walking), the
 *   gait rate, the airborne state, which jump pose to show, one-shot and pose
 *   timing. It does not move the skeleton.
 * - `advance(dt)` runs at the **render rate**. It moves the master phase and
 *   the mixer by the frame's own time, so the pose changes every displayed
 *   frame. `mixer.update` used to run in the fixed step: at 144 Hz, 58% of
 *   frames showed the same pose as the frame before (audit 1).
 *
 * Walk_Loop and Jog_Fwd_Loop (the run; Gait.js says why not Sprint_Loop)
 * never run on their own clocks (timeScale 0):
 * their times are set from one master phase (see Gait.js), so they cannot
 * drift apart and a blend of the two always blends the same step. Idle_Loop
 * runs on its own clock at 1x: its slow breath and weight shift are the
 * figure's life standing still.
 *
 * Locomotion clips run continuously at varying weight, so there is no snap when
 * crossing between idle, walk, and run. One-shots (Interact) and poses
 * (Sitting_Idle_Loop) take over by ducking locomotion and hand control back on
 * completion. The jump is the airborne state's pose: Jump_Start held at the
 * clip time that matches the vertical speed, Jump_Loop for a fall longer than a
 * jump's, then Jump_Land on touch-down.
 */
export class AnimationGraph {
  /**
   * @param modelScale the fitted scale of the model the clips animate, which
   *   turns the clips' natural ground speeds (model units) into m/s.
   */
  constructor({ mixer, clips, modelScale = 1 }) {
    this.mixer = mixer;
    this.actions = new Map();

    for (const clip of clips) {
      const action = mixer.clipAction(clip);
      action.enabled = true;
      action.setEffectiveWeight(0);
      action.play();
      this.actions.set(clip.name, action);
    }

    for (const name of ['Idle_Loop', ...GAIT_CLIPS]) {
      if (!this.actions.has(name)) {
        throw new Error(`AnimationGraph: required clip "${name}" missing from model`);
      }
      this.actions.get(name).setLoop(THREE.LoopRepeat, Infinity);
    }
    for (const name of GAIT_CLIPS) this.actions.get(name).setEffectiveTimeScale(0);

    this._oneShot = null;
    this._pose = null;
    this._duckWeight = 1;

    this._nat = naturalSpeeds(modelScale);
    this._phase = 0;
    this._rate = 0;
    this._runWeight = 0;
    this._gaitWeight = 0;

    this._air = createAirState();
    /** The jump clip currently showing the airborne or landing pose, or null. */
    this._airClip = null;
    /**
     * Each jump clip's weight, moved in the fixed step (see `update`). Only the
     * air state writes these, so a jump clip played as a one-shot keeps its own
     * fades.
     */
    this._airWeights = {};
    for (const name of AIR_CLIPS) {
      if (this.actions.has(name)) this._airWeights[name] = 0;
    }
    /** Air clip times at the last two fixed steps, interpolated by advance. */
    this._airTimePrev = 0;
    this._airTimeCurr = 0;
  }

  get current() {
    return this._oneShot ?? this._pose ?? 'locomotion';
  }

  /** 'ground' | 'air' | 'land'. */
  get airState() { return this._air.state; }

  /** In flight: the feet follow the capsule, not the floor. */
  get airborne() { return this._air.state === 'air'; }

  /** Jog_Fwd_Loop's share of the gait blend, 0..1. */
  get runWeight() { return this._runWeight; }

  /** Walk_Loop's and Jog_Fwd_Loop's share of the locomotion blend (1 - Idle_Loop), 0..1. */
  get gaitWeight() { return this._gaitWeight; }

  /** The master gait phase, [0, 1); 0 is the left foot landing. */
  get phase() { return this._phase; }

  /** Master phase speed, cycles per second. */
  get rate() { return this._rate; }

  /** Play a non-looping clip once, ducking locomotion while it runs. */
  playOneShot(name, { fade = BLEND.fadeFast } = {}) {
    const action = this.actions.get(name);
    if (!action) return false;

    // Interrupting one one-shot with another must release the one it
    // replaces, or the outgoing action is left at full weight forever —
    // it never finishes on its own once nothing advances its completion.
    if (this._oneShot && this._oneShot !== name) {
      const previous = this.actions.get(this._oneShot);
      if (previous) previous.fadeOut(fade);
    }

    action.reset();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.setEffectiveWeight(1);
    action.fadeIn(fade);
    action.play();

    this._oneShot = name;
    this._oneShotDuration = action.getClip().duration;
    this._oneShotElapsed = 0;
    return true;
  }

  /** Hold a looping pose (for example Sitting_Idle_Loop while operating an exhibit). */
  setPose(name) {
    if (this._pose && this.actions.has(this._pose)) {
      this.actions.get(this._pose).fadeOut(BLEND.fadeSlow);
    }
    this._pose = name;
    if (name) {
      const action = this.actions.get(name);
      if (!action) throw new Error(`AnimationGraph.setPose: unknown clip "${name}"`);
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.setEffectiveWeight(1);
      action.fadeIn(BLEND.fadeSlow);
      action.play();
    }
  }

  /**
   * Fixed step. Decides weights, gait rate and airborne state; moves nothing.
   *
   * @param groundSpeed m/s the body actually moved over the ground (smoothed).
   * @param grounded the controller's grounded flag this step.
   * @param jumping Locomotion's jumping flag (set at take-off, held in flight).
   * @param vy the vertical velocity the body moves at, m/s.
   */
  update(dt, {
    groundSpeed = 0, grounded = true, jumping = false, vy = 0,
  } = {}) {
    const weights = computeLocomotionWeights(groundSpeed / LOCOMOTION.runSpeed);
    this._runWeight = weights.Jog_Fwd_Loop;
    this._gaitWeight = 1 - weights.Idle_Loop;
    this._rate = gaitRate(groundSpeed, this._runWeight, this._nat);

    // Read every step, so a landing from a standing jump is cut short the
    // moment the body moves off: the long crouch is only for landing still.
    const moving = groundSpeed > BLEND.walkJumpAbove;
    const before = this._air.state;
    this._air = stepAirState(this._air, {
      grounded, jumping, vy, dt, landSeconds: moving ? AIR.landMovingSeconds : AIR.landSeconds,
    });
    const after = this._air.state;
    if (after === 'air' && before !== 'air') this._enterAir(jumping, vy);
    else if (after === 'land' && before === 'air') this._land(moving);
    else if (after === 'ground' && before !== 'ground') this._leaveAir();
    if (after === 'air' && this._airClip === 'Jump_Start') {
      // Falling faster than any jump of its own lands: hang in Jump_Loop
      // rather than freeze on Jump_Start's last pose (off the mezzanine deck).
      if (vy < -LOCOMOTION.jumpSpeed && this.actions.has('Jump_Loop')) {
        this._playAir('Jump_Loop', { loop: true });
      } else {
        this._airTimePrev = this._airTimeCurr;
        this._airTimeCurr = airClipTime(AIR_MARKS.Jump_Start, { vy, jumpSpeed: LOCOMOTION.jumpSpeed });
      }
    }

    if (this._oneShot) {
      this._oneShotElapsed += dt;
      if (this._oneShotElapsed >= this._oneShotDuration) {
        this.actions.get(this._oneShot).fadeOut(BLEND.fadeFast);
        this._oneShot = null;
      }
    }

    // Ramp the locomotion duck rather than snapping it, so total blended
    // weight doesn't dip for a few frames while a one-shot's own fadeIn
    // (or a pose's fadeOut) is still catching up on entry/exit. In the air,
    // and while landing, the jump clip is the whole pose.
    const duckTarget = this._oneShot || this._pose || after !== 'ground' ? 0 : 1;
    const duckRate = 1 / BLEND.fadeFast;
    const duckDelta = duckTarget - this._duckWeight;
    const duckStep = duckRate * dt;
    this._duckWeight = Math.abs(duckDelta) <= duckStep
      ? duckTarget
      : this._duckWeight + Math.sign(duckDelta) * duckStep;

    for (const [name, weight] of Object.entries(weights)) {
      this.actions.get(name).setEffectiveWeight(weight * this._duckWeight);
    }

    // The jump pose comes and goes on this clock, beside the duck, rather than on
    // three's fades at the render rate: both move at the same fixed steps, so the
    // total never dips between them, and three fills any weight short of 1 with
    // each bone's bind value. The pose comes in faster (1 / airFadeIn) than the
    // duck lets go (1 / fadeFast), and goes at exactly the rate the duck comes
    // back. On three's clock a 144 Hz frame could fall between two duck steps:
    // the first frame of a take-off was 5% short.
    //
    // A jump clip that is not the current one lets go only once the current one
    // is whole. Jump_Start straight out of Jump_Land (a jump out of a landing),
    // or Jump_Land out of Jump_Start, has no duck to lean on, so a cross-fade of
    // the two would leave the pose short of 1; holding the old one keeps the
    // pose whole and still blends, where handing its weight over at once would
    // snap the pose.
    const current = this._airClip;
    if (current && this._airWeights[current] < 1) {
      this._setAirWeight(current, Math.min(1, this._airWeights[current] + dt / BLEND.airFadeIn));
    }
    if (!current || this._airWeights[current] >= 1) {
      for (const [name, weight] of Object.entries(this._airWeights)) {
        if (name !== current && weight > 0) {
          this._setAirWeight(name, Math.max(0, weight - dt / BLEND.fadeFast));
        }
      }
    }
  }

  _setAirWeight(name, weight) {
    this._airWeights[name] = weight;
    this.actions.get(name).setEffectiveWeight(weight);
  }

  /**
   * Render rate. Moves the master phase and the skeleton by this frame's `dt`.
   *
   * @param alpha how far the rendered body is between the last two fixed
   *   steps (Loop's alpha); the airborne pose is interpolated by it, exactly
   *   as the body's position is, so the pose and the height agree.
   */
  advance(dt, alpha = 1) {
    if (dt > 0) this._phase = (this._phase + dt * this._rate) % 1;
    for (const name of GAIT_CLIPS) {
      const action = this.actions.get(name);
      action.time = clipPhase(this._phase, name) * action.getClip().duration;
    }
    if (this._air.state === 'air' && this._airClip === 'Jump_Start') {
      const a = Math.min(1, Math.max(0, alpha));
      this.actions.get(this._airClip).time = this._airTimePrev
        + (this._airTimeCurr - this._airTimePrev) * a;
    }
    this.mixer.update(Math.max(0, dt));
  }

  /**
   * Take-off, or a real fall: show the airborne pose. A jump plays Jump_Start
   * by vertical speed; walking off an edge has no push or tuck to show and
   * goes straight to Jump_Loop.
   */
  _enterAir(jumping, vy) {
    // A jump interrupts an Interact; it does not wait for one.
    if (this._oneShot) {
      this.actions.get(this._oneShot).fadeOut(BLEND.airFadeIn);
      this._oneShot = null;
    }
    if (jumping && this.actions.has('Jump_Start')) {
      const t = airClipTime(AIR_MARKS.Jump_Start, { vy, jumpSpeed: LOCOMOTION.jumpSpeed });
      this._playAir('Jump_Start', { time: t });
      this._airTimePrev = t;
      this._airTimeCurr = t;
    } else if (this.actions.has('Jump_Loop')) {
      this._playAir('Jump_Loop', { loop: true });
    } else {
      this._airClip = null;
    }
  }

  /**
   * Makes `name` the current air clip, from time `time`.
   *
   * The clip comes in from the weight it already carries, not from 0: all of
   * it on a jump straight out of its own landing, part of it just after one,
   * while the hand-back runs. Reset to 0 and faded in again, a jump within
   * 0.25 s of a landing dropped the pose most of the way to the bind pose for
   * a few frames, the locomotion duck being 0 whenever the state is not
   * 'ground'. reset() still runs, for the clip's time, loop and pause; the
   * weight is set after it. Jump_Start is posed by `advance` (timeScale 0);
   * the others play on their own clocks.
   */
  _playAir(name, { time = 0, loop = false, timeScale = loop ? 1 : 0 } = {}) {
    const action = this.actions.get(name);
    const carried = Math.min(1, action.getEffectiveWeight());
    action.reset();
    if (loop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    action.setEffectiveTimeScale(timeScale);
    this._setAirWeight(name, carried);
    action.play();
    action.time = time;
    this._airClip = name;
  }

  /** Touch-down: Jump_Land from straight legs into its crouch; a shallow dip on the move (AIR). */
  _land(moving) {
    if (!this.actions.has('Jump_Land')) return;
    this._playAir('Jump_Land', { timeScale: moving ? AIR.landMovingTimeScale : AIR.landTimeScale });
  }

  /** Landing done: hand the pose back to the gait, as the duck ramps up (see `update`). */
  _leaveAir() {
    this._airClip = null;
  }
}
