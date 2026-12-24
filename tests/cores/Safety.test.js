import { describe, it, expect } from 'vitest';
import {
  Safety, MUSEUM_BOUNDS, SPAWN, RECOVERY_LIFT, MAX_STABLE_VY, STABLE_STEPS,
  CHECKPOINT_SPACING, RING_SIZE,
} from '../../src/core/Safety.js';
import { BODY } from '../../src/character/Body.js';

/** What a character standing on a floor reports: grounded, supported, not moving vertically. */
const standing = { grounded: true, verticalSpeed: 0, supported: true };

/**
 * Arrive at `p` and stand there for `n` fixed steps; returns the last step's answer.
 *
 * A checkpoint is only taken after STABLE_STEPS consecutive qualifying steps, so
 * a single `observe` no longer records anything. The arrival step is airborne
 * (as the step that lands, or the one after a teleport, is), so each call starts
 * its own count and two calls in a row stand at two places rather than one long
 * stand that happens to move.
 */
function stand(s, p, opts = standing, n = STABLE_STEPS) {
  s.observe(p, { grounded: false });
  let last = false;
  for (let i = 0; i < n; i += 1) last = s.observe(p, opts);
  return last;
}

describe('Safety — bounds', () => {
  it('accepts positions inside the museum', () => {
    const s = new Safety({});
    for (const p of [
      { x: 0, y: 0.79, z: 3 },        // atrium spawn
      { x: 129, y: 0.79, z: -16 },    // the far east wing
      { x: 87.75, y: 3.79, z: -16 },  // standing on the mezzanine deck
    ]) expect(s.inBounds(p), JSON.stringify(p)).toBe(true);
  });

  it('rejects the fall that started all this', () => {
    // Measured: dropping into the Graphics/AI gap passed y = -60 and kept going.
    const s = new Safety({});
    expect(s.inBounds({ x: 57.75, y: -60, z: -16 })).toBe(false);
    expect(s.needsRecovery({ x: 57.75, y: -60, z: -16 })).toBe(true);
  });

  it('rejects positions outside the envelope on every axis', () => {
    const s = new Safety({});
    for (const p of [
      { x: -999, y: 1, z: 0 }, { x: 999, y: 1, z: 0 },
      { x: 0, y: 1, z: -999 }, { x: 0, y: 1, z: 999 },
      { x: 0, y: 999, z: 0 },
    ]) expect(s.inBounds(p), JSON.stringify(p)).toBe(false);
  });

  it('rejects a non-finite position rather than trusting it', () => {
    // A NaN leaking out of the physics step must not read as "inside".
    const s = new Safety({});
    for (const p of [
      { x: NaN, y: 1, z: 0 }, { x: 0, y: Infinity, z: 0 }, null, undefined,
    ]) expect(s.inBounds(p)).toBe(false);
  });

  it('covers the whole building it is meant to bound', () => {
    // Guards against a wing being added east of the envelope and silently
    // teleporting every visitor who walks into it.
    expect(MUSEUM_BOUNDS.max.x).toBeGreaterThan(129.5); // future wing's east wall
    expect(MUSEUM_BOUNDS.min.x).toBeLessThan(-12);      // atrium's west wall
    expect(MUSEUM_BOUNDS.max.y).toBeGreaterThan(9);     // tallest room
    expect(MUSEUM_BOUNDS.min.z).toBeLessThan(-24);      // deepest alcove
  });
});

describe('Safety — checkpoints', () => {
  it('starts at the spawn', () => {
    expect(new Safety({}).checkpoint).toEqual({ ...SPAWN });
  });

  it('records a standing position', () => {
    const s = new Safety({});
    expect(stand(s, { x: 20, y: 0.79, z: -16 })).toBe(true);
    expect(s.checkpoint).toEqual({ x: 20, y: 0.79, z: -16 });
  });

  it('spawns standing on the atrium floor, not above it', () => {
    // It was y 1.4, a 0.61 m drop on the first frame.
    expect(SPAWN.y).toBeCloseTo(BODY.standOffset, 10);
  });

  it('needs STABLE_STEPS consecutive steps: nine are not enough', () => {
    const s = new Safety({});
    expect(stand(s, { x: 20, y: 0.79, z: -16 }, standing, STABLE_STEPS - 1)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
    // The tenth is.
    expect(s.observe({ x: 20, y: 0.79, z: -16 }, standing)).toBe(true);
  });

  it('starts the count again after any step that does not qualify', () => {
    const s = new Safety({});
    stand(s, { x: 20, y: 0.79, z: -16 }, standing, STABLE_STEPS - 1);
    s.observe({ x: 20, y: 0.79, z: -16 }, { ...standing, verticalSpeed: -2 });
    expect(stand(s, { x: 20, y: 0.79, z: -16 }, standing, STABLE_STEPS - 1)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
  });

  it('refuses a position with no floor under its centre (a capsule resting on a lip)', () => {
    // Grounded by the rounded bottom on a ledge's edge, centre over the drop.
    const s = new Safety({});
    expect(stand(s, { x: 84, y: 3.79, z: -16 }, { ...standing, supported: false }, 60)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
  });

  it('refuses to checkpoint while airborne', () => {
    const s = new Safety({});
    expect(stand(s, { x: 57.75, y: -3, z: -16 }, { grounded: false, verticalSpeed: -9 }, 60)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
  });

  it('refuses to checkpoint while falling fast, even if flagged grounded', () => {
    // The dangerous case: the controller can report grounded on the frame it
    // catches a wall inside a hole. Recovering to that point would return the
    // visitor into the hole they just fell through.
    const s = new Safety({});
    expect(stand(s, { x: 57.75, y: 0.4, z: -16 }, { ...standing, verticalSpeed: -9 }, 60)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
  });

  it('accepts the ordinary grounded descent rate', () => {
    // groundStick's commanded 0.2 m/s is what a standing character could ever
    // report; that must not be mistaken for falling. (The speed is measured now,
    // and a character on a floor measures 0, but a small descent still passes.)
    const s = new Safety({});
    expect(stand(s, { x: 5, y: 0.79, z: 0 }, { ...standing, verticalSpeed: -0.2 })).toBe(true);
    expect(MAX_STABLE_VY).toBeGreaterThan(0.2);
  });

  it('refuses a measured vertical speed of 0.5 m/s either way', () => {
    // Walking up the mezzanine ramp measures about 0.55 m/s; a step up or a
    // landing is far more. Only level standing is a checkpoint.
    for (const verticalSpeed of [0.5, -0.5]) {
      const s = new Safety({});
      expect(stand(s, { x: 5, y: 0.79, z: 0 }, { ...standing, verticalSpeed }, 60), `${verticalSpeed}`).toBe(false);
      expect(s.checkpoint).toEqual({ ...SPAWN });
    }
  });

  it('refuses to checkpoint out of bounds', () => {
    const s = new Safety({});
    expect(stand(s, { x: 900, y: 0.79, z: 0 }, standing, 60)).toBe(false);
    expect(s.checkpoint).toEqual({ ...SPAWN });
  });

  it('keeps the most recent good position, not the first', () => {
    const s = new Safety({});
    stand(s, { x: 10, y: 0.79, z: -16 });
    stand(s, { x: 40, y: 0.79, z: -16 });
    expect(s.checkpoint.x).toBe(40);
  });

  it('replaces the newest checkpoint rather than appending one within CHECKPOINT_SPACING', () => {
    // Standing still, or shuffling, must not flush the ring of the older places.
    const s = new Safety({});
    stand(s, { x: 10, y: 0.79, z: -16 });
    stand(s, { x: 20, y: 0.79, z: -16 });
    stand(s, { x: 20 + CHECKPOINT_SPACING * 0.6, y: 0.79, z: -16 });
    expect(s.state.ring.map((p) => p.x)).toEqual([10, 20 + CHECKPOINT_SPACING * 0.6]);

    stand(s, { x: 30, y: 0.79, z: -16 });
    expect(s.state.ring.map((p) => p.x)).toEqual([10, 20 + CHECKPOINT_SPACING * 0.6, 30]);
  });

  it('keeps at most RING_SIZE checkpoints, dropping the oldest', () => {
    const s = new Safety({});
    for (let i = 0; i < RING_SIZE + 3; i += 1) stand(s, { x: i * 5, y: 0.79, z: -16 });
    const ring = s.state.ring.map((p) => p.x);
    expect(ring).toHaveLength(RING_SIZE);
    expect(ring[ring.length - 1]).toBe((RING_SIZE + 2) * 5);
    expect(ring[0]).toBe(3 * 5);
  });

  it('hands out copies, so a caller cannot rewrite the checkpoint', () => {
    const s = new Safety({});
    s.checkpoint.x = 999;
    expect(s.checkpoint.x).toBe(SPAWN.x);
  });
});

describe('Safety — recovery', () => {
  it('returns the visitor to where they were last standing', () => {
    const s = new Safety({});
    stand(s, { x: 49, y: 0.79, z: -16 });
    const point = s.recoveryPoint();
    expect(point.x).toBe(49);
    expect(point.z).toBe(-16);
  });

  it('lifts the recovery point above the floor', () => {
    // Placed exactly at the recorded height, the capsule spawns intersecting the
    // floor and the controller has to resolve a penetration instead of settling.
    const s = new Safety({});
    stand(s, { x: 0, y: 0.79, z: 0 });
    expect(s.recoveryPoint().y).toBeCloseTo(0.79 + RECOVERY_LIFT, 10);
    expect(RECOVERY_LIFT).toBeGreaterThan(0);
    // Clears the controller's 1 cm skin without being a drop: checkpoints are
    // proven standing positions now, not ones that may be part-way into a floor.
    expect(RECOVERY_LIFT).toBeGreaterThan(BODY.contactOffset);
    expect(RECOVERY_LIFT).toBeLessThanOrEqual(0.1);
  });

  it('falls back to the spawn when nothing has been recorded', () => {
    const point = new Safety({}).recoveryPoint();
    expect(point.x).toBe(SPAWN.x);
    expect(point.z).toBe(SPAWN.z);
  });

  it('never recovers to a point it would immediately recover from again', () => {
    // The property that makes recovery terminate: whatever comes back must be
    // inside bounds.
    const s = new Safety({});
    stand(s, { x: 20, y: 0.79, z: -16 });
    for (let i = 0; i < 5; i += 1) {
      const p = s.recoveryPoint();
      expect(s.needsRecovery(p), `attempt ${i}`).toBe(false);
    }
  });

  it('falls back to the previous checkpoint when a recovery fails before anything new is accepted', () => {
    // Returned to B, the visitor fell out again without standing anywhere: B is
    // the place that just failed, so the second recovery goes back to A.
    const s = new Safety({});
    stand(s, { x: 10, y: 0.79, z: -16 });
    stand(s, { x: 40, y: 0.79, z: -16 });
    expect(s.recoveryPoint().x).toBe(40);
    expect(s.recoveryPoint().x).toBe(10);
    // Never pops the last one: there must always be somewhere to go.
    expect(s.recoveryPoint().x).toBe(10);
  });

  it('keeps the newest checkpoint when something was accepted after the last recovery', () => {
    const s = new Safety({});
    stand(s, { x: 10, y: 0.79, z: -16 });
    stand(s, { x: 40, y: 0.79, z: -16 });
    s.recoveryPoint();
    stand(s, { x: 40, y: 0.79, z: -16 }); // landed and stood at B: B is good after all
    expect(s.recoveryPoint().x).toBe(40);
  });

  it('counts recoveries and checkpoints, for the telemetry panel', () => {
    const s = new Safety({});
    stand(s, { x: 1, y: 0.79, z: 1 });
    stand(s, { x: 2, y: 0.79, z: 1 });
    s.recoveryPoint();
    expect(s.state.checkpoints).toBe(2);
    expect(s.state.recoveries).toBe(1);
  });

  it('reset returns to the spawn and clears the counts', () => {
    const s = new Safety({});
    stand(s, { x: 60, y: 0.79, z: -16 });
    s.recoveryPoint();
    s.reset();
    expect(s.checkpoint).toEqual({ ...SPAWN });
    expect(s.state.recoveries).toBe(0);
    expect(s.state.checkpoints).toBe(0);
    expect(s.state.ring).toEqual([]);
    // And the stable count with it: nine steps after a reset record nothing.
    expect(stand(s, { x: 60, y: 0.79, z: -16 }, standing, STABLE_STEPS - 1)).toBe(false);
  });

  it('produces cloneable state', () => {
    const s = new Safety({});
    expect(() => structuredClone(s.state)).not.toThrow();
  });
});
