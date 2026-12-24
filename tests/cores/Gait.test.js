import { describe, it, expect } from 'vitest';
import {
  GAIT, AIR_MARKS, AIR, naturalSpeeds, gaitRate, clipPhase, airClipTime,
  createAirState, stepAirState,
} from '../../src/character/Gait.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';

const SCALE = 0.9296;
const nat = naturalSpeeds(SCALE);
const dt = 1 / 60;
const WALK = GAIT.Walk_Loop.cycle;
const RUN = GAIT.Jog_Fwd_Loop.cycle;

describe('naturalSpeeds', () => {
  it('scales the clips\' raw ground speeds by the fitted scale', () => {
    expect(nat.walk).toBeCloseTo(GAIT.Walk_Loop.rawGroundSpeed * SCALE, 12);
    expect(nat.run).toBeCloseTo(GAIT.Jog_Fwd_Loop.rawGroundSpeed * SCALE, 12);
    expect(nat.run).toBeGreaterThan(nat.walk);
  });
});

describe('gaitRate', () => {
  it('is zero standing still, and for nonsense speeds', () => {
    expect(gaitRate(0, 0, nat)).toBe(0);
    expect(gaitRate(-1, 0, nat)).toBe(0);
    expect(gaitRate(NaN, 0.5, nat)).toBe(0);
  });

  it('plays a clip at exactly 1x when the body moves at that clip\'s natural speed', () => {
    expect(gaitRate(nat.walk, 0, nat)).toBeCloseTo(1 / WALK, 12);
    expect(gaitRate(nat.run, 1, nat)).toBeCloseTo(1 / RUN, 12);
  });

  it('blends the two clips\' cycle rates by the run weight', () => {
    const v = 1.5; // under the cap for either clip alone
    const walkOnly = gaitRate(v, 0, nat);
    const runOnly = gaitRate(v, 1, nat);
    expect(walkOnly).toBeCloseTo(v / nat.walk / WALK, 12);
    expect(runOnly).toBeCloseTo(v / nat.run / RUN, 12);
    expect(gaitRate(v, 0.5, nat)).toBeCloseTo((walkOnly + runOnly) / 2, 12);
  });

  it('rises with speed at any blend', () => {
    for (const w of [0, 0.3, 1]) {
      let previous = 0;
      for (let v = 0.1; v <= 6; v += 0.1) {
        const r = gaitRate(v, w, nat);
        expect(r).toBeGreaterThanOrEqual(previous);
        previous = r;
      }
    }
  });

  it('caps the master rate at 2.4 cycles a second', () => {
    expect(gaitRate(100, 0, nat)).toBeCloseTo(2.4, 12);
    expect(gaitRate(100, 1, nat)).toBeCloseTo(2.4, 12);
  });

  it('plays the museum\'s own walk and sprint at a believable cadence', () => {
    // Two steps per cycle. 1.8 m/s: 2.8 steps a second; 5.0 m/s: 1.9 long
    // strides (the jog's; Gait.js says why the run cannot be quicker).
    const walkSteps = 2 * gaitRate(LOCOMOTION.walkSpeed, 0, nat);
    const runSteps = 2 * gaitRate(LOCOMOTION.runSpeed, 1, nat);
    expect(walkSteps).toBeGreaterThan(2.5);
    expect(walkSteps).toBeLessThan(3.1);
    expect(runSteps).toBeGreaterThan(1.4);
    expect(runSteps).toBeLessThan(2.2);
  });
});

describe('clipPhase', () => {
  it('offsets each clip by its own left strike', () => {
    expect(clipPhase(0, 'Walk_Loop')).toBeCloseTo(1 + GAIT.Walk_Loop.leftStrike, 12);
    expect(clipPhase(0.4, 'Walk_Loop')).toBeCloseTo(0.4 + GAIT.Walk_Loop.leftStrike, 12);
    expect(clipPhase(0.5, 'Jog_Fwd_Loop')).toBeCloseTo(0.5 + GAIT.Jog_Fwd_Loop.leftStrike, 12);
  });

  it('always lands in [0, 1)', () => {
    for (const phi of [-0.75, -0.29, 0, 0.71, 0.999999, 1, 3.4]) {
      for (const name of ['Walk_Loop', 'Jog_Fwd_Loop']) {
        const p = clipPhase(phi, name);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(1);
      }
    }
  });
});

describe('airClipTime', () => {
  const jumpSpeed = LOCOMOTION.jumpSpeed;
  const m = AIR_MARKS.Jump_Start;

  it('maps launch, apex and a fall from the same height to take, apex and end', () => {
    expect(airClipTime(m, { vy: jumpSpeed, jumpSpeed })).toBeCloseTo(m.take, 12);
    expect(airClipTime(m, { vy: 0, jumpSpeed })).toBeCloseTo(m.apex, 12);
    expect(airClipTime(m, { vy: -jumpSpeed, jumpSpeed })).toBeCloseTo(m.end, 12);
  });

  it('holds the last airborne pose through a long fall, and the first through a fast launch', () => {
    expect(airClipTime(m, { vy: LOCOMOTION.maxFall, jumpSpeed })).toBeCloseTo(m.end, 12);
    expect(airClipTime(m, { vy: 2 * jumpSpeed, jumpSpeed })).toBeCloseTo(m.take, 12);
  });

  it('only moves forward as gravity lowers vy', () => {
    let previous = -Infinity;
    for (let vy = jumpSpeed * 1.5; vy >= -jumpSpeed * 1.5; vy -= 0.05) {
      const t = airClipTime(m, { vy, jumpSpeed });
      expect(t).toBeGreaterThanOrEqual(previous);
      previous = t;
    }
  });

  it('keeps every mark in order and inside its clip (Jump_Start is 1.3333 s)', () => {
    expect(m.take).toBeGreaterThan(0);
    expect(m.take).toBeLessThan(m.apex);
    expect(m.apex).toBeLessThan(m.end);
    expect(m.end).toBeLessThanOrEqual(1.3334);
  });
});

describe('stepAirState', () => {
  const run = (s, inputs, n) => {
    let state = s;
    for (let i = 0; i < n; i += 1) state = stepAirState(state, { dt, ...inputs });
    return state;
  };
  const ground = createAirState();

  it('starts on the ground and stays there while grounded', () => {
    expect(ground.state).toBe('ground');
    expect(run(ground, { grounded: true, jumping: false, vy: -0.2 }, 120).state).toBe('ground');
  });

  it('goes ground -> air on the take-off step of a jump', () => {
    const s = stepAirState(ground, { grounded: false, jumping: true, vy: 4.45, dt });
    expect(s.state).toBe('air');
  });

  it('ignores a loss of contact shorter than the coyote time, however fast the fall', () => {
    const s = run(ground, { grounded: false, jumping: false, vy: -3 }, 6); // 0.1 s
    expect(s.state).toBe('ground');
  });

  it('ignores a long loss of contact that is not a fall (vy above fallVy)', () => {
    const s = run(ground, { grounded: false, jumping: false, vy: -0.5 }, 30);
    expect(s.state).toBe('ground');
  });

  it('goes ground -> air for a real fall: coyote time passed and falling faster than fallVy', () => {
    const steps = Math.ceil(AIR.coyote / dt) + 1;
    expect(run(ground, { grounded: false, jumping: false, vy: -2 }, steps).state).toBe('air');
  });

  it('restarts the coyote timer whenever contact returns', () => {
    let s = run(ground, { grounded: false, jumping: false, vy: -2 }, 6);
    s = stepAirState(s, { grounded: true, jumping: false, vy: -0.2, dt });
    expect(s.ungrounded).toBe(0);
    s = run(s, { grounded: false, jumping: false, vy: -2 }, 6);
    expect(s.state).toBe('ground');
  });

  it('ends a landing after the landSeconds it is given, still or moving', () => {
    for (const landSeconds of [AIR.landSeconds, AIR.landMovingSeconds]) {
      let s = { state: 'land', ungrounded: 0, landing: 0 };
      const steps = Math.ceil(landSeconds / dt - 1e-9);
      for (let i = 0; i < steps - 1; i += 1) s = stepAirState(s, { grounded: true, jumping: false, vy: -0.2, dt, landSeconds });
      expect(s.state, `${landSeconds}`).toBe('land');
      s = stepAirState(s, { grounded: true, jumping: false, vy: -0.2, dt, landSeconds });
      expect(s.state, `${landSeconds}`).toBe('ground');
    }
    expect(AIR.landMovingSeconds).toBeLessThan(AIR.landSeconds);
  });

  it('goes air -> land on touch-down, and land -> ground after landSeconds', () => {
    let s = stepAirState(ground, { grounded: false, jumping: true, vy: 4, dt });
    s = run(s, { grounded: false, jumping: true, vy: -2 }, 20);
    expect(s.state).toBe('air');
    s = stepAirState(s, { grounded: true, jumping: false, vy: -0.2, dt });
    expect(s.state).toBe('land');
    const holds = Math.ceil(AIR.landSeconds / dt) - 1;
    s = run(s, { grounded: true, jumping: false, vy: -0.2 }, holds - 1);
    expect(s.state).toBe('land');
    s = run(s, { grounded: true, jumping: false, vy: -0.2 }, 2);
    expect(s.state).toBe('ground');
  });

  it('stays landing through a one-frame bounce off the floor', () => {
    let s = { state: 'land', ungrounded: 0, landing: 0 };
    s = stepAirState(s, { grounded: false, jumping: false, vy: -0.3, dt });
    expect(s.state).toBe('land');
  });

  it('goes land -> air for a jump straight out of the landing', () => {
    const s = stepAirState({ state: 'land', ungrounded: 0, landing: 0.05 }, {
      grounded: false, jumping: true, vy: 4.45, dt,
    });
    expect(s.state).toBe('air');
  });
});
