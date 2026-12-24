import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { computeLocomotionWeights, BLEND, AnimationGraph } from '../../src/character/AnimationGraph.js';
import {
  gaitRate, naturalSpeeds, airClipTime, clipPhase, AIR_MARKS, AIR, GAIT,
} from '../../src/character/Gait.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';

const sum = (w) => w.Idle_Loop + w.Walk_Loop + w.Jog_Fwd_Loop;
const IDLE = { Idle_Loop: 1, Walk_Loop: 0, Jog_Fwd_Loop: 0 };
const SPRINT = { Idle_Loop: 0, Walk_Loop: 0, Jog_Fwd_Loop: 1 };

function makeClip(name, duration) {
  const track = new THREE.NumberKeyframeTrack('.rotation[y]', [0, duration], [0, 1]);
  return new THREE.AnimationClip(name, duration, [track]);
}

/**
 * A minimal real mixer + graph, for exercising update()/advance()/playOneShot()
 * against real three.js. The clips are synthetic but named and timed like
 * visitor.glb's, so the graph's clip-time arithmetic runs on the real
 * durations.
 */
function makeGraph({ modelScale = 0.9296 } = {}) {
  const root = new THREE.Object3D();
  const mixer = new THREE.AnimationMixer(root);
  const clips = [
    makeClip('Idle_Loop', 2.5),
    makeClip('Walk_Loop', GAIT.Walk_Loop.cycle),
    makeClip('Jog_Fwd_Loop', GAIT.Jog_Fwd_Loop.cycle),
    makeClip('Jump_Start', 1.3333),
    makeClip('Jump_Loop', 2.5),
    makeClip('Jump_Land', 1.25),
    makeClip('Interact', 0.3),
  ];
  const graph = new AnimationGraph({ mixer, clips, modelScale });
  return { graph, root, mixer };
}

const dt = 1 / 60;
const GROUND = { groundSpeed: 0, grounded: true, jumping: false, vy: 0 };
const cycles = (action) => action.time / action.getClip().duration;

describe('computeLocomotionWeights', () => {
  it('is fully idle at zero speed', () => {
    expect(computeLocomotionWeights(0)).toEqual(IDLE);
  });

  it('is fully running at full speed', () => {
    expect(computeLocomotionWeights(1)).toEqual(SPRINT);
  });

  it('is fully walking at the walk threshold', () => {
    const w = computeLocomotionWeights(BLEND.walkAt);
    expect(w.Walk_Loop).toBeCloseTo(1, 6);
    expect(w.Idle_Loop).toBeCloseTo(0, 6);
    expect(w.Jog_Fwd_Loop).toBeCloseTo(0, 6);
  });

  it('always sums to one', () => {
    for (const s of [0, 0.05, 0.2, 0.37, 0.5, 0.66, 0.8, 0.99, 1]) {
      expect(sum(computeLocomotionWeights(s))).toBeCloseTo(1, 10);
    }
  });

  it('blends only idle and walking below the walk threshold', () => {
    const w = computeLocomotionWeights(BLEND.walkAt / 2);
    expect(w.Jog_Fwd_Loop).toBe(0);
    expect(w.Idle_Loop).toBeGreaterThan(0);
    expect(w.Walk_Loop).toBeGreaterThan(0);
  });

  it('blends only walking and running above the walk threshold', () => {
    const w = computeLocomotionWeights((BLEND.walkAt + BLEND.runAt) / 2);
    expect(w.Idle_Loop).toBe(0);
    expect(w.Walk_Loop).toBeGreaterThan(0);
    expect(w.Jog_Fwd_Loop).toBeGreaterThan(0);
  });

  it('increases the running weight monotonically with speed', () => {
    let previous = -1;
    for (let s = 0; s <= 1.0001; s += 0.05) {
      const r = computeLocomotionWeights(Math.min(1, s)).Jog_Fwd_Loop;
      expect(r).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = r;
    }
  });

  it('never emits a negative weight', () => {
    for (let s = 0; s <= 1.0001; s += 0.02) {
      const w = computeLocomotionWeights(Math.min(1, s));
      for (const v of Object.values(w)) expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it('clamps out-of-range input rather than extrapolating', () => {
    expect(computeLocomotionWeights(-3)).toEqual(IDLE);
    expect(computeLocomotionWeights(9)).toEqual(SPRINT);
  });

  it('treats non-finite input as idle', () => {
    expect(computeLocomotionWeights(NaN)).toEqual(IDLE);
  });
});

describe('BLEND', () => {
  it('orders the thresholds sensibly', () => {
    expect(BLEND.walkAt).toBeGreaterThan(0);
    expect(BLEND.walkAt).toBeLessThan(BLEND.runAt);
    expect(BLEND.runAt).toBeLessThanOrEqual(1);
  });
});

describe('AnimationGraph.playOneShot interruption', () => {
  it('releases a one-shot interrupted by another instead of freezing it at full weight', () => {
    const { graph } = makeGraph();
    // update() decides, advance() moves the mixer: a fade only runs when the
    // render-rate advance runs, as it does every frame in the museum.
    const tick = (n) => {
      for (let i = 0; i < n; i += 1) {
        graph.update(dt, GROUND);
        graph.advance(dt);
      }
    };

    graph.playOneShot('Jump_Land'); // duration 1.25 s
    tick(6); // 0.1s in, well before it would finish on its own

    graph.playOneShot('Interact'); // interrupts it before it completes
    const jumpAction = graph.actions.get('Jump_Land');

    // Run long enough for Interact (0.3s) to finish and the fade-out (0.12s) to settle.
    tick(90); // 1.5s

    expect(jumpAction.getEffectiveWeight()).toBeCloseTo(0, 5);
  });
});

describe('AnimationGraph clocks: update decides, advance moves', () => {
  it('does not move the skeleton in the fixed step', () => {
    const { graph, root } = makeGraph();
    for (let i = 0; i < 30; i += 1) graph.update(dt, GROUND);
    // Idle_Loop is at full weight, but nothing has advanced the mixer.
    expect(root.rotation.y).toBe(0);
    graph.advance(0.25);
    expect(root.rotation.y).toBeGreaterThan(0);
  });

  it('moves the pose by the render frame\'s own dt, not the fixed step\'s', () => {
    const { graph, mixer } = makeGraph();
    graph.update(dt, GROUND);
    for (let i = 0; i < 7; i += 1) graph.advance(1 / 144);
    expect(mixer.time).toBeCloseTo(7 / 144, 12);
  });
});

describe('AnimationGraph gait: one master phase', () => {
  it('advances the phase at gaitRate for the measured ground speed', () => {
    const scale = 0.9296;
    const nat = naturalSpeeds(scale);
    const { graph } = makeGraph({ modelScale: scale });

    graph.update(dt, { ...GROUND, groundSpeed: LOCOMOTION.walkSpeed });
    expect(graph.runWeight).toBe(0);
    graph.advance(0.1);
    expect(graph.phase).toBeCloseTo(0.1 * gaitRate(LOCOMOTION.walkSpeed, 0, nat), 10);

    // At the sprint the run has all the weight and its own natural speed sets the rate.
    const before = graph.phase;
    graph.update(dt, { ...GROUND, groundSpeed: LOCOMOTION.runSpeed });
    expect(graph.runWeight).toBe(1);
    graph.advance(0.05);
    expect(graph.phase - before).toBeCloseTo(0.05 * gaitRate(LOCOMOTION.runSpeed, 1, nat), 10);
  });

  it('holds the phase when the body is not moving over the ground', () => {
    const { graph } = makeGraph();
    graph.update(dt, { ...GROUND, groundSpeed: LOCOMOTION.walkSpeed });
    graph.advance(0.2);
    const held = graph.phase;
    // Pressed against a wall: the input still says walk, the ground speed says 0.
    graph.update(dt, { ...GROUND, groundSpeed: 0 });
    graph.advance(0.5);
    expect(graph.phase).toBe(held);
  });

  it('keeps both clips on one phase, offset so both left feet land together', () => {
    const { graph } = makeGraph();
    const walking = graph.actions.get('Walk_Loop');
    const running = graph.actions.get('Jog_Fwd_Loop');
    const offset = (((GAIT.Jog_Fwd_Loop.leftStrike - GAIT.Walk_Loop.leftStrike) % 1) + 1) % 1;
    graph.update(dt, { ...GROUND, groundSpeed: 2.8 }); // a walk/sprint blend
    for (let i = 0; i < 200; i += 1) {
      graph.advance(1 / 144);
      const lead = (((cycles(running) - cycles(walking)) % 1) + 1) % 1;
      expect(lead).toBeCloseTo(offset, 9);
    }
  });

  it('never lets Walk_Loop or Jog_Fwd_Loop run on its own clock', () => {
    const { graph } = makeGraph();
    graph.update(dt, { ...GROUND, groundSpeed: 0 });
    graph.advance(0); // the first advance poses both clips at the master phase
    const walkingTime = graph.actions.get('Walk_Loop').time;
    for (let i = 0; i < 60; i += 1) graph.advance(1 / 60);
    // groundSpeed 0: the master phase holds, so neither clip moved, though the
    // mixer advanced a full second.
    expect(graph.actions.get('Walk_Loop').time).toBe(walkingTime);
    expect(graph.actions.get('Jog_Fwd_Loop').time).toBeCloseTo(clipPhase(0, 'Jog_Fwd_Loop') * GAIT.Jog_Fwd_Loop.cycle, 9);
  });
});

describe('AnimationGraph air state', () => {
  const launchVy = LOCOMOTION.jumpSpeed + 0.5 * LOCOMOTION.gravity * dt;

  /** One take-off step and then flight under gravity, as Locomotion produces it. */
  function flight(graph, { groundSpeed = 0, steps = 20, onStep = () => {} } = {}) {
    let vy = launchVy;
    for (let i = 0; i < steps; i += 1) {
      graph.update(dt, { groundSpeed, grounded: false, jumping: true, vy });
      graph.advance(dt);
      onStep(vy);
      vy += LOCOMOTION.gravity * dt;
    }
  }

  it('enters the air on a jump with Jump_Start, standing or moving', () => {
    for (const groundSpeed of [0, LOCOMOTION.walkSpeed]) {
      const { graph } = makeGraph();
      graph.update(dt, { ...GROUND, groundSpeed });
      flight(graph, { groundSpeed, steps: 8 });
      expect(graph.airState).toBe('air');
      expect(graph.airborne).toBe(true);
      expect(graph.actions.get('Jump_Start').getEffectiveWeight()).toBeCloseTo(1, 6);
      expect(graph.actions.get('Jump_Loop').getEffectiveWeight()).toBe(0);
    }
  });

  it('shows the pose for the vertical speed, never rewinding before touch-down', () => {
    const { graph } = makeGraph();
    const jump = graph.actions.get('Jump_Start');
    const times = [];
    flight(graph, {
      steps: 30,
      onStep: (vy) => {
        times.push(jump.time);
        expect(jump.time).toBeCloseTo(airClipTime(AIR_MARKS.Jump_Start, { vy, jumpSpeed: LOCOMOTION.jumpSpeed }), 9);
      },
    });
    for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    expect(times[0]).toBeGreaterThanOrEqual(AIR_MARKS.Jump_Start.take);
    expect(times.at(-1)).toBeLessThanOrEqual(AIR_MARKS.Jump_Start.end);
  });

  it('interpolates the air pose between fixed steps by alpha, as the body is', () => {
    const { graph } = makeGraph();
    const jump = graph.actions.get('Jump_Start');
    flight(graph, { steps: 5 });
    const prev = airClipTime(AIR_MARKS.Jump_Start, { vy: launchVy + 3 * LOCOMOTION.gravity * dt, jumpSpeed: LOCOMOTION.jumpSpeed });
    const curr = airClipTime(AIR_MARKS.Jump_Start, { vy: launchVy + 4 * LOCOMOTION.gravity * dt, jumpSpeed: LOCOMOTION.jumpSpeed });
    graph.advance(0, 0.25);
    expect(jump.time).toBeCloseTo(prev + (curr - prev) * 0.25, 9);
  });

  it('hangs in Jump_Loop through a fall longer than a jump\'s, playing on its own clock', () => {
    const { graph } = makeGraph();
    flight(graph, { steps: 80 }); // vy reaches about -19 m/s: a fall off the deck
    const loop = graph.actions.get('Jump_Loop');
    expect(graph.airState).toBe('air');
    expect(loop.getEffectiveWeight()).toBeCloseTo(1, 6);
    expect(graph.actions.get('Jump_Start').getEffectiveWeight()).toBe(0);
    const t = loop.time;
    graph.advance(0.1);
    expect(loop.time).toBeCloseTo(t + 0.1, 9);
  });

  it('goes straight to Jump_Loop for a fall that is not a jump', () => {
    const { graph } = makeGraph();
    for (let i = 0; i < 20; i += 1) {
      graph.update(dt, { ...GROUND, grounded: false, vy: -2 });
      graph.advance(dt);
    }
    expect(graph.airState).toBe('air');
    expect(graph.actions.get('Jump_Loop').getEffectiveWeight()).toBeCloseTo(1, 6);
    expect(graph.actions.get('Jump_Start').getEffectiveWeight()).toBe(0);
  });

  it('does not enter the air for a short loss of contact', () => {
    const { graph } = makeGraph();
    // 0.05 s ungrounded, even falling: a step down, not a flight.
    for (let i = 0; i < 3; i += 1) graph.update(dt, { ...GROUND, grounded: false, vy: -2 });
    expect(graph.airState).toBe('ground');
    graph.update(dt, GROUND);
    expect(graph.airState).toBe('ground');
  });

  it('enters the air for a real fall that is not a jump', () => {
    const { graph } = makeGraph();
    for (let i = 0; i < 8; i += 1) graph.update(dt, { ...GROUND, grounded: false, vy: -2 });
    expect(graph.airState).toBe('air');
  });

  it('ducks the gait to nothing in the air and while landing, and hands it back', () => {
    const { graph } = makeGraph();
    graph.update(dt, GROUND);
    flight(graph, { steps: 12 });
    expect(graph.actions.get('Idle_Loop').getEffectiveWeight()).toBe(0);

    graph.update(dt, GROUND); // touch-down
    graph.advance(dt);
    expect(graph.airState).toBe('land');
    expect(graph.actions.get('Idle_Loop').getEffectiveWeight()).toBe(0);

    for (let i = 0; i < 45; i += 1) {
      graph.update(dt, GROUND);
      graph.advance(dt);
    }
    expect(graph.airState).toBe('ground');
    expect(graph.actions.get('Idle_Loop').getEffectiveWeight()).toBeCloseTo(1, 9);
    for (const name of ['Jump_Start', 'Jump_Loop', 'Jump_Land']) {
      expect(graph.actions.get(name).getEffectiveWeight(), name).toBeCloseTo(0, 9);
    }
  });

  it('lands with Jump_Land from its first frame: a crouch standing, a dip on the move', () => {
    for (const [groundSpeed, scale, seconds] of [
      [0, AIR.landTimeScale, AIR.landSeconds],
      [LOCOMOTION.runSpeed, AIR.landMovingTimeScale, AIR.landMovingSeconds],
    ]) {
      const { graph } = makeGraph();
      const land = graph.actions.get('Jump_Land');
      flight(graph, { groundSpeed, steps: 20 });
      graph.update(dt, { ...GROUND, groundSpeed });
      expect(graph.airState).toBe('land');
      expect(land.time).toBe(0);
      graph.advance(0.05);
      expect(land.time).toBeCloseTo(0.05 * scale, 9);
      let steps = 1;
      while (graph.airState === 'land' && steps < 200) {
        graph.update(dt, { ...GROUND, groundSpeed });
        steps += 1;
      }
      expect(steps * dt, `landing at ${groundSpeed} m/s`).toBeCloseTo(seconds, 1);
    }
  });

  it('cuts a standing landing short once the body moves off', () => {
    const { graph } = makeGraph();
    flight(graph, { steps: 20 });
    graph.update(dt, GROUND);
    expect(graph.airState).toBe('land');
    const steps = Math.ceil(AIR.landMovingSeconds / dt) + 1;
    for (let i = 0; i < steps; i += 1) graph.update(dt, { ...GROUND, groundSpeed: LOCOMOTION.walkSpeed });
    expect(graph.airState).toBe('ground');
  });

  /** Summed weight of every action: three fills whatever falls short of 1 with the bind pose. */
  const totalWeight = (graph) => [...graph.actions.values()].reduce((s, a) => s + a.getEffectiveWeight(), 0);

  /** The fixed-step inputs of one jump, as Locomotion produces them: take-off to the last step before touch-down. */
  function hop(groundSpeed) {
    const steps = [];
    let vy = launchVy;
    for (let h = vy * dt; h > 0; vy += LOCOMOTION.gravity * dt, h += vy * dt) {
      steps.push({ groundSpeed, grounded: false, jumping: true, vy });
    }
    return steps;
  }

  const standing = (groundSpeed, n) => Array.from({ length: n }, () => ({ ...GROUND, groundSpeed }));

  /**
   * The fixed steps at 60 Hz, with a 144 Hz display between them, interleaved
   * as Loop runs them. A fade on the render clock and the duck on the fixed one
   * only show a gap at frames that fall between two steps, so stepping both at
   * 60 Hz would hide it.
   */
  function render144(graph, inputs) {
    const frames = [];
    let acc = 0;
    let next = 0;
    while (next < inputs.length) {
      acc += 1 / 144;
      while (acc >= dt && next < inputs.length) {
        acc -= dt;
        graph.update(dt, inputs[next]);
        next += 1;
      }
      graph.advance(1 / 144, acc / dt);
      if (next === 0) continue; // nothing has set a weight yet
      frames.push({
        state: graph.airState,
        total: totalWeight(graph),
        Jump_Start: graph.actions.get('Jump_Start').getEffectiveWeight(),
        Jump_Land: graph.actions.get('Jump_Land').getEffectiveWeight(),
      });
    }
    return frames;
  }

  const takeOffs = (frames) => frames.filter((f, i) => f.state === 'air' && frames[i - 1]?.state !== 'air').length;

  it('keeps the whole pose on a jump straight out of a landing, or just after one', () => {
    // A moving landing is 0.14 s, 8.4 steps, and a standing one 0.42 s, 25.2:
    // 1, 5 and 9 grounded steps jump out of a landing, 13 and 30 out of the
    // landing or the hand-back to the gait that follows it. Faded in again from
    // 0 with the duck already at 0, the first frame once showed 0.087 of the
    // pose and the rest the bind pose.
    for (const speed of [0, LOCOMOTION.walkSpeed]) {
      for (const after of [1, 5, 9, 13, 30]) {
        const { graph } = makeGraph();
        const frames = render144(graph, [
          ...standing(speed, 30), ...hop(speed), ...standing(speed, after), ...hop(speed), ...standing(speed, 40),
        ]);
        const label = `ground speed ${speed}, ${after} steps after touch-down`;
        expect(takeOffs(frames), label).toBe(2);
        expect(Math.min(...frames.map((f) => f.total)), label).toBeGreaterThanOrEqual(1 - 1e-9);
      }
    }
  });

  it('crosses from the landing into a new take-off without a snap', () => {
    for (const speed of [0, LOCOMOTION.walkSpeed]) {
      const { graph } = makeGraph();
      const frames = render144(graph, [
        ...standing(speed, 30), ...hop(speed), ...standing(speed, 2), ...hop(speed), ...standing(speed, 40),
      ]);
      expect(takeOffs(frames)).toBe(2);
      const second = frames.findIndex((f, i) => i > 0 && f.state === 'air' && frames[i - 1].state !== 'air');
      const share = (f) => f.Jump_Land / Math.max(1, f.total);
      for (let i = second; i < frames.length && frames[i].state === 'air'; i += 1) {
        expect(frames[i].total, `${speed} m/s, frame ${i}`).toBeGreaterThanOrEqual(1 - 1e-9);
        // A blend: at most a step of the incoming clip's fade per frame, never
        // the whole pose at once.
        expect(share(frames[i - 1]) - share(frames[i]), `${speed} m/s, frame ${i}`).toBeLessThan(0.25);
      }
      const lastInAir = frames.filter((f) => f.state === 'air').at(-1);
      expect(lastInAir.Jump_Start).toBeCloseTo(1, 9);
      expect(lastInAir.Jump_Land).toBe(0);
    }
  });

  it('lets a jump interrupt a one-shot', () => {
    const { graph } = makeGraph();
    graph.playOneShot('Interact');
    expect(graph.current).toBe('Interact');
    flight(graph, { steps: 3 });
    expect(graph.current).toBe('locomotion');
    for (let i = 0; i < 20; i += 1) graph.advance(dt);
    expect(graph.actions.get('Interact').getEffectiveWeight()).toBeCloseTo(0, 9);
  });
});
