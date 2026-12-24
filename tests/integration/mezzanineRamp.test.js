import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Physics } from '../../src/core/Physics.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';
import { LOCOMOTION } from '../../src/character/Locomotion.js';
import { BODY } from '../../src/character/Body.js';
import { Character } from '../../src/character/Character.js';
import { loadVisitor, footVertices } from '../helpers/visitorGltf.js';
import { Loop } from '../../src/core/Loop.js';
import {
  DECK_Y, DECK_THICKNESS, DECK_WEST_X, DECK_WIDTH, DECK_CENTRE_X,
  RAMP_Z, RAMP_WIDTH, RAMP_FROM_X, RAMP_TO_Y, RAMP_RUN, RAMP_SLOPE_DEGREES, RAMP_SOUTH_Z, ROOM,
  RAMP_RAIL, BALUSTRADE_HEIGHT,
} from '../../src/world/wings/mezzanineGeometry.js';

/**
 * The mezzanine is the museum's only vertical move, and its whole argument
 * depends on a visitor actually getting up there. That is not a property of the
 * geometry alone — it is a property of the geometry meeting the real kinematic
 * controller's slope limit, autostep and snap-to-ground. So this runs the real
 * Rapier world under Node, over the ramp the real `RoomBuilder.ramp` produces,
 * and walks a capsule up it.
 *
 * Scope: most of this reproduces the arithmetic `Character.update()` feeds
 * into `Physics.moveCharacter()` (walking up or on the flat: the horizontal
 * velocity alone, groundStick being withheld there; see LOCOMOTION.groundStick)
 * rather than invoking `Character` itself, so it isolates the ramp from
 * locomotion's acceleration, turning and velocity reconciliation. The last
 * describe drives the real Character up and down it, with all of those in the
 * loop. (This once said Character could not run under Node; it can, see
 * tests/helpers/visitorGltf.js.)
 *
 * The ramp is a solid wedge whose walking surface runs flush from the hall floor
 * at RAMP_FROM_X to the deck's own top at DECK_WEST_X, 19.44 degrees. It used
 * to be a tilted 0.25 m slab with a 12 cm lip at its foot and open air beneath.
 */

const RADIUS = BODY.radius;
const HALF_HEIGHT = BODY.halfHeight;
const dt = 1 / 60;

/**
 * The capsule does not rest with its centre exactly `halfHeight + radius` above a
 * surface — the controller keeps a small collision gap, so it sits about 1 cm
 * higher. That offset is measured on a known-flat floor in `buildMezzanine` and
 * reused, rather than written in as a literal: a hand-tuned constant here would
 * be a second, quietly wrong model of the controller's behaviour.
 */
const NOMINAL = HALF_HEIGHT + RADIUS;

/** A materials stand-in: RoomBuilder only ever calls `get`. */
const stubMaterials = () => ({ get: () => new THREE.MeshBasicMaterial() });

async function buildMezzanine() {
  const physics = await Physics.create();
  const rooms = new RoomBuilder({ materials: stubMaterials(), physics });

  // The real room, so its walls exist. Without them a walking character simply
  // leaves the building, and an earlier version of this test read that as the
  // ramp having failed.
  rooms.room({
    id: 'test:architecture',
    size: ROOM.size,
    position: ROOM.position,
    openings: [{ wall: 'west', offset: (ROOM.size.z - 6) / 2, width: 6, height: 5.0 }],
    floor: 'concrete',
  });

  // The deck, exactly as the wing builds it.
  physics.addStaticCuboid({
    size: { x: DECK_WIDTH, y: DECK_THICKNESS, z: ROOM.size.z },
    position: { x: DECK_CENTRE_X, y: DECK_Y - DECK_THICKNESS / 2, z: ROOM.position.z },
  });

  // The real ramp builder, which adds its own convex-hull collider.
  rooms.ramp({
    from: { x: RAMP_FROM_X, y: 0, z: RAMP_Z },
    to: { x: DECK_WEST_X, y: RAMP_TO_Y, z: RAMP_Z },
    width: RAMP_WIDTH,
  });

  // Measure the controller's resting gap on flat floor, away from the ramp and
  // the deck, and hand it back so every height assertion below is relative to a
  // measured fact rather than an assumed one.
  const gauge = physics.createCharacter({
    radius: RADIUS, halfHeight: HALF_HEIGHT,
    position: { x: 77.0, y: NOMINAL + 0.05, z: -12.0 },
  });
  settle(physics, gauge.handle, 60);
  const restOffset = physics.characterPosition(gauge.handle).y;
  const restingCentre = (y) => y + restOffset;

  return { physics, rooms, restingCentre, restOffset };
}

function settle(physics, handle, frames = 40) {
  for (let i = 0; i < frames; i += 1) {
    physics.moveCharacter(handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: 0 });
    physics.step();
  }
}

/** Walks +x (up the ramp, or on the flat) for `seconds`, returning the path sampled every frame. */
function walkEast(physics, handle, seconds, speed = LOCOMOTION.walkSpeed) {
  const path = [];
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i += 1) {
    physics.moveCharacter(handle, { x: speed * dt, y: 0, z: 0 });
    physics.step();
    const p = physics.characterPosition(handle);
    path.push({ x: p.x, y: p.y, z: p.z });
  }
  return path;
}

describe('the mezzanine ramp, against the real controller', () => {
  it('is inside the controller\'s slope limit with real margin', () => {
    // The controller is configured with setMaxSlopeClimbAngle(50 deg). A ramp at
    // the limit would technically pass and feel awful, so this asserts a museum
    // gradient rather than a maximum.
    expect(RAMP_SLOPE_DEGREES).toBeLessThan(25);
    expect(RAMP_SLOPE_DEGREES).toBeGreaterThan(10);
  });

  it('carries a walking character from the hall floor onto the deck', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    const capsule = physics.createCharacter({
      radius: RADIUS,
      halfHeight: HALF_HEIGHT,
      position: { x: RAMP_FROM_X - 0.6, y: restingCentre(0) + 0.02, z: RAMP_Z },
    });
    settle(physics, capsule.handle);

    const startY = physics.characterPosition(capsule.handle).y;
    expect(startY).toBeCloseTo(restingCentre(0), 1);

    // From 0.6 m short of the foot to the deck's edge is 9.1 m, and the slope
    // stretches it to 9.6 m of travel. 5 s was enough at the old 2.6 m/s walk;
    // at a realistic 1.8 m/s it is not, so 7 s. Arriving early is harmless: the
    // deck runs to the east wall, which stops the character on the deck.
    const path = walkEast(physics, capsule.handle, 7);
    const end = path[path.length - 1];

    expect(end.x).toBeGreaterThan(DECK_WEST_X);
    expect(end.y).toBeCloseTo(restingCentre(DECK_Y), 1);
  });

  it('climbs monotonically, without the controller dropping the character', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    const capsule = physics.createCharacter({
      radius: RADIUS,
      halfHeight: HALF_HEIGHT,
      position: { x: RAMP_FROM_X - 0.6, y: restingCentre(0) + 0.02, z: RAMP_Z },
    });
    settle(physics, capsule.handle);

    const path = walkEast(physics, capsule.handle, 7);
    // A slope the controller refuses shows up as the character stalling against
    // an invisible wall, and a snap-to-ground failure shows up as a fall. Both
    // are caught by requiring the climb to make progress and never lose more
    // than a frame's worth of height.
    let worstDrop = 0;
    for (let i = 1; i < path.length; i += 1) {
      worstDrop = Math.min(worstDrop, path[i].y - path[i - 1].y);
    }
    expect(worstDrop).toBeGreaterThan(-0.08);

    const onRamp = path.filter((p) => p.x > RAMP_FROM_X + 0.5 && p.x < DECK_WEST_X - 0.5);
    expect(onRamp.length).toBeGreaterThan(30);
    expect(onRamp[onRamp.length - 1].y).toBeGreaterThan(onRamp[0].y + 1.0);
  });

  it('holds the character up on the deck rather than letting it sink', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    // Sampled across the deck rather than at one point, because the deck is
    // walked end to end between the two exhibits.
    //
    // Deliberately not sampling z = ROOM.position.z exactly. Rapier's character
    // controller has a degenerate-contact artefact when the capsule's centre
    // lands precisely on a cuboid collider's own centre plane: it sinks about
    // 10 cm and then creeps back up. Verified to follow the collider rather than
    // the world — move the deck to z = -15 and the artefact moves to z = -15
    // with it — so it is a knife-edge numerical case, not geometry. A visitor's
    // float position never lands exactly on that plane, and a test that pinned
    // this coordinate would be pinning a Rapier quirk as if it were a fact about
    // the museum.
    for (const z of [-22, -20, -18, -16.5, -14, -10]) {
      const capsule = physics.createCharacter({
        radius: RADIUS,
        halfHeight: HALF_HEIGHT,
        position: { x: DECK_CENTRE_X, y: restingCentre(DECK_Y) + 0.05, z },
      });
      settle(physics, capsule.handle, 90);
      const p = physics.characterPosition(capsule.handle);
      expect(p.y, `standing at z=${z}`).toBeCloseTo(restingCentre(DECK_Y), 1);
    }
  });

  it('does not let a sprinting character overshoot the ramp into the void', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    const capsule = physics.createCharacter({
      radius: RADIUS,
      halfHeight: HALF_HEIGHT,
      position: { x: RAMP_FROM_X - 0.6, y: restingCentre(0) + 0.02, z: RAMP_Z },
    });
    settle(physics, capsule.handle);

    // At the real sprint speed. This read `LOCOMOTION.sprintSpeed`, a name that
    // does not exist, so it always fell back to a guessed 1.7x walk.
    const path = walkEast(physics, capsule.handle, 6, LOCOMOTION.runSpeed);
    const end = path[path.length - 1];
    // The deck runs to the east wall, so arriving fast should end up standing on
    // it, not launched off the far side or wedged at the transition.
    expect(end.y).toBeCloseTo(restingCentre(DECK_Y), 1);
    expect(end.x).toBeGreaterThan(DECK_WEST_X);
  });

  it('has a walking surface flush with the line it is built on, from the floor to the deck', async () => {
    const { physics } = await buildMezzanine();
    // Straight down onto the ramp at points along its centre line. The old slab
    // sat 0.13 m above this line, which put a 12 cm lip at the foot; the line
    // also stopped 0.175 m short of the deck to hide the same lip at the top.
    const tan = RAMP_TO_Y / RAMP_RUN;
    for (const x of [RAMP_FROM_X + 0.05, RAMP_FROM_X + 0.5, 79.75, DECK_WEST_X - 0.5, DECK_WEST_X - 0.05]) {
      const hit = physics.raycast({ x, y: 6, z: RAMP_Z }, { x: 0, y: -1, z: 0 }, 10);
      expect(hit.point.y, `x ${x}`).toBeCloseTo((x - RAMP_FROM_X) * tan, 3);
      expect(hit.normal.y, `x ${x}`).toBeGreaterThan(0.9); // the top, wound outward
    }
    expect(RAMP_TO_Y).toBe(DECK_Y);
    expect(RAMP_SLOPE_DEGREES).toBeCloseTo(19.44, 2);
  });

  it('has no lip at the foot: no frame rises more than 3 cm crossing it', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    const capsule = physics.createCharacter({
      radius: RADIUS,
      halfHeight: HALF_HEIGHT,
      position: { x: RAMP_FROM_X - 0.6, y: restingCentre(0) + 0.02, z: RAMP_Z },
    });
    settle(physics, capsule.handle);

    const path = walkEast(physics, capsule.handle, 3);
    let worstRise = 0;
    for (let i = 1; i < path.length; i += 1) {
      if (path[i].x < 75.0 || path[i].x > 76.5) continue;
      worstRise = Math.max(worstRise, path[i].y - path[i - 1].y);
    }
    // Measured on the wedge: 0.96 cm at 1.8 m/s (0.95 with groundStick, which
    // walking up no longer applies), 1.33 cm at 2.6 m/s: the slope's own rise
    // per frame. The controller's rounded capsule rolled over the old
    // 12 cm lip in a few frames rather than one, so this bound alone did not
    // catch it; the flush-surface test above does.
    expect(worstRise).toBeLessThan(0.03);
  });

  it('cannot be walked under from the hall floor beside it', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    // North at x 82, where the ramp's surface is 2.3 m up: under the old slab
    // there was 2 m of headroom, enough for the 1.56 m capsule to walk in. (In
    // the museum an upright rail collider happened to block this side; it is
    // now the pitched pane, so the wedge itself must.)
    const capsule = physics.createCharacter({
      radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 82, y: restingCentre(0) + 0.02, z: -19 },
    });
    settle(physics, capsule.handle);
    for (let i = 0; i < 180; i += 1) {
      physics.moveCharacter(capsule.handle, { x: 0, y: LOCOMOTION.groundStick * dt, z: -1.8 * dt });
      physics.step();
    }
    expect(physics.characterPosition(capsule.handle).z).toBeGreaterThanOrEqual(RAMP_SOUTH_Z + RADIUS - 0.02);
  });

  it('cannot be walked under from beneath the deck', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    // West along the ramp's own line, under the deck. Measured against the old
    // slab: the capsule walked in to x 80.70 before wedging against its
    // underside. The wedge's vertical back face sits under the deck's edge.
    const capsule = physics.createCharacter({
      radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 87, y: restingCentre(0) + 0.02, z: RAMP_Z },
    });
    settle(physics, capsule.handle);
    for (let i = 0; i < 300; i += 1) {
      physics.moveCharacter(capsule.handle, { x: -1.8 * dt, y: LOCOMOTION.groundStick * dt, z: 0 });
      physics.step();
    }
    const p = physics.characterPosition(capsule.handle);
    expect(p.x).toBeGreaterThanOrEqual(DECK_WEST_X + RADIUS - 0.02);
    expect(p.y).toBeCloseTo(restingCentre(0), 1);
  });

  it('keeps a visitor on the ramp with the pitched rail, which follows the slope', async () => {
    const { physics, restingCentre } = await buildMezzanine();
    // The rail's collider as SoftwareArchitecture registers it: the pane's own
    // box, pitched about z. It replaces an upright box 3.9 m tall.
    const half = RAMP_RAIL.pitch / 2;
    physics.addStaticCuboid({
      size: { x: RAMP_RAIL.length, y: BALUSTRADE_HEIGHT, z: RAMP_RAIL.thickness },
      position: RAMP_RAIL.centre,
      rotation: { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) },
    });
    physics.step();

    // A guard of the same height everywhere along the run, never a wall
    // standing over its foot: 1.13 m above the surface below it (measured).
    const tan = RAMP_TO_Y / RAMP_RUN;
    for (const x of [76, 78, 80, 82, 83.8]) {
      const top = physics.raycast({ x, y: 8, z: RAMP_SOUTH_Z }, { x: 0, y: -1, z: 0 }, 10);
      const above = top.point.y - (x - RAMP_FROM_X) * tan;
      expect(above, `x ${x}`).toBeGreaterThan(1.1);
      expect(above, `x ${x}`).toBeLessThan(1.2);
    }

    // Walk up the ramp while steering into the rail.
    const capsule = physics.createCharacter({
      radius: RADIUS, halfHeight: HALF_HEIGHT, position: { x: 75.0, y: restingCentre(0) + 0.02, z: RAMP_SOUTH_Z - 0.6 },
    });
    settle(physics, capsule.handle);
    let nearest = -Infinity;
    for (let i = 0; i < 300; i += 1) {
      physics.moveCharacter(capsule.handle, { x: 1.6 * dt, y: LOCOMOTION.groundStick * dt, z: 0.8 * dt });
      physics.step();
      const p = physics.characterPosition(capsule.handle);
      if (p.x > 76 && p.x < 83.5) nearest = Math.max(nearest, p.z);
    }
    const railInnerFace = RAMP_SOUTH_Z - RAMP_RAIL.thickness / 2;
    expect(nearest).toBeLessThanOrEqual(railInnerFace - RADIUS + 0.005);
  });
});

describe('the mezzanine ramp, walked by the real Character', () => {
  const IDLE = { dir: { x: 0, z: 0 }, sprint: false, jumpPressed: false };

  async function withCharacter() {
    const { physics } = await buildMezzanine();
    const character = await Character.create({
      physics, assets: { loadGLTF: loadVisitor }, scene: new THREE.Scene(),
      position: { x: 74.9, y: BODY.standOffset, z: RAMP_Z },
    });
    return { physics, character };
  }

  /** Runs `n` fixed steps with `command`, recording position, grounded and ground speed. */
  function drive(physics, character, n, command = {}) {
    const path = [];
    for (let i = 0; i < n; i += 1) {
      character.update(dt, { ...IDLE, ...command });
      physics.step();
      const p = character.position;
      path.push({ x: p.x, y: p.y, grounded: character.grounded, groundSpeed: character.groundSpeed });
    }
    return path;
  }

  const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

  it('walks from the hall floor onto the deck at the slope\'s own pace, grounded throughout', async () => {
    const { physics, character } = await withCharacter();
    try {
      character.placeOnFloor({ x: 74.9, y: 0, z: RAMP_Z }, -Math.PI / 2);
      const path = drive(physics, character, 420, { dir: { x: 1, z: 0 } });

      expect(Math.abs(path[path.length - 1].y - (DECK_Y + BODY.standOffset))).toBeLessThan(0.02);
      expect(path.filter((p) => !p.grounded)).toHaveLength(0);
      let worstRise = 0;
      for (let i = 1; i < path.length; i += 1) {
        if (path[i].x < 74.9 + 1.5) worstRise = Math.max(worstRise, path[i].y - path[i - 1].y);
      }
      expect(worstRise).toBeLessThan(0.03);

      // The controller slides a climbing move into the slope's plane, delivering
      // walkSpeed x cos^2(19.44 deg) = 1.60 m/s across the ground. Reconciling the
      // command to that used to compound to a fixed point at 1.33 m/s.
      const onRamp = path.filter((p) => p.x > RAMP_FROM_X + 1.5 && p.x < DECK_WEST_X - 1.5);
      const slopeSpeed = LOCOMOTION.walkSpeed * Math.cos((RAMP_SLOPE_DEGREES * Math.PI) / 180) ** 2;
      expect(median(onRamp.map((p) => p.groundSpeed))).toBeCloseTo(slopeSpeed, 1);
    } finally {
      physics.dispose();
    }
  });

  it('sprints up it faster than it walks, rather than at the same reconciled crawl', async () => {
    const { physics, character } = await withCharacter();
    try {
      character.placeOnFloor({ x: 74.9, y: 0, z: RAMP_Z }, -Math.PI / 2);
      const path = drive(physics, character, 300, { dir: { x: 1, z: 0 }, sprint: true });
      const onRamp = path.filter((p) => p.x > RAMP_FROM_X + 1.5 && p.x < DECK_WEST_X - 1.5);
      expect(median(onRamp.map((p) => p.groundSpeed))).toBeGreaterThan(3.5);
      expect(path[path.length - 1].x).toBeGreaterThan(DECK_WEST_X);
    } finally {
      physics.dispose();
    }
  });

  it('walks and sprints down it grounded on every step, from the deck to the hall floor', async () => {
    // Without a push into the slope while going downhill the controller does
    // not snap to it: measured, 197 of 420 steps ungrounded, a hop every four.
    for (const sprint of [false, true]) {
      const { physics, character } = await withCharacter();
      try {
        character.placeOnFloor({ x: 86, y: DECK_Y, z: RAMP_Z }, Math.PI / 2);
        drive(physics, character, 10);
        // Long enough to pass the foot; the room's west wall stops it beyond.
        const path = drive(physics, character, sprint ? 240 : 420, { dir: { x: -1, z: 0 }, sprint });
        expect(path.filter((p) => !p.grounded), sprint ? 'sprinting' : 'walking').toHaveLength(0);
        expect(path[path.length - 1].x).toBeLessThan(RAMP_FROM_X);
        expect(Math.abs(path[path.length - 1].y - BODY.standOffset)).toBeLessThan(0.02);
      } finally {
        physics.dispose();
      }
    }
  });

  it('stands still on it without creeping, after walking up and stopping', async () => {
    const { physics, character } = await withCharacter();
    try {
      character.placeOnFloor({ x: 74.9, y: 0, z: RAMP_Z }, -Math.PI / 2);
      drive(physics, character, 150, { dir: { x: 1, z: 0 } });
      drive(physics, character, 30);
      const before = character.position.clone();
      expect(before.x).toBeGreaterThan(RAMP_FROM_X + 1);
      expect(before.x).toBeLessThan(DECK_WEST_X - 1);
      drive(physics, character, 600); // 10 s
      // Pushed straight down instead of along the normal: 1.84 cm in 10 s.
      expect(character.position.distanceTo(before)).toBeLessThan(0.002);
      expect(character.supported).toBe(true);
    } finally {
      physics.dispose();
    }
  });

  /**
   * The drawn feet, not the capsule: Character.render rests the lower foot on
   * the floor under it, so this renders at a 144 Hz display through the real
   * Loop and measures every skinned foot vertex against the true surface (hall floor,
   * slope, deck) directly below it.
   *
   * One floor plane for both feet, the body's own ground probe, is exact on the
   * hall floor, the slope and the deck, and wrong across the joins, where a foot
   * a stride from the centre stands on the other surface. Each foot now reads
   * the floor under its own centre (Character._footFloor). What remains is a
   * foot that straddles a join, held on the plane under its centre extended:
   * at the ramp's foot a toe already over the slope can dip into it for 0.1 s,
   * and at the crest a foot can float for the 0.2 s it takes to cross. How far
   * depends on where in its stride the body reaches the join, so the climb is
   * walked from six starting points 10 cm apart. Measured worst cases there,
   * per-foot rays against the single plane: 4.9 against 13.1 cm into the ramp,
   * 6.2 against 13.9 cm of float. Away from the joins the feet are on the
   * floor either way.
   */
  it('keeps the drawn feet on the floor all the way up and down, joins included', async () => {
    const surface = (x) => {
      if (x <= RAMP_FROM_X) return 0;
      if (x >= DECK_WEST_X) return DECK_Y;
      return ((x - RAMP_FROM_X) / RAMP_RUN) * RAMP_TO_Y;
    };
    const near = (x, edge) => Math.abs(x - edge) < 0.5;
    const v = new THREE.Vector3();
    const walks = [
      ...[74.0, 74.1, 74.2, 74.3, 74.4, 74.5].map((x) => [`up from ${x}`, { x, y: 0 }, 1]),
      ['down', { x: DECK_WEST_X + 3, y: DECK_Y }, -1],
    ];
    let deepest = Infinity; // away from the joins
    let deepestJoin = Infinity;
    let floatAway = 0; // the lower foot's worst height, away from the joins
    let floatJoin = 0;
    for (const [label, start, dir] of walks) {
      const { physics, character } = await withCharacter();
      try {
        character.placeOnFloor({ x: start.x, y: start.y, z: RAMP_Z }, dir > 0 ? -Math.PI / 2 : Math.PI / 2);
        const loop = new Loop();
        loop.onFixed.on(({ dt: step }) => {
          character.update(step, { ...IDLE, dir: { x: dir, z: 0 } });
          physics.step();
        });
        loop.onRender.on(({ dt: frame, alpha }) => character.render(alpha, frame));
        const feet = footVertices(character.model);

        for (let i = 0; i < 144 * 7; i += 1) {
          loop.advance(1 / 144);
          character.object3D.updateMatrixWorld(true);
          let lower = Infinity;
          for (const { mesh, i: k } of feet) {
            mesh.getVertexPosition(k, v).applyMatrix4(mesh.matrixWorld);
            lower = Math.min(lower, v.y - surface(v.x));
          }
          const x = character.object3D.position.x;
          if (near(x, RAMP_FROM_X) || near(x, DECK_WEST_X)) {
            deepestJoin = Math.min(deepestJoin, lower);
            floatJoin = Math.max(floatJoin, lower);
          } else {
            deepest = Math.min(deepest, lower);
            floatAway = Math.max(floatAway, lower);
          }
        }
        // It did make the whole trip.
        const end = character.position.x;
        expect(dir > 0 ? end > DECK_WEST_X + 0.5 : end < RAMP_FROM_X - 0.5, label).toBe(true);
      } finally {
        physics.dispose();
      }
    }
    expect(deepest, 'deepest foot').toBeGreaterThanOrEqual(-0.005);
    expect(floatAway, 'lower foot').toBeLessThanOrEqual(0.012);
    expect(deepestJoin, 'deepest foot at a join').toBeGreaterThanOrEqual(-0.06);
    expect(floatJoin, 'lower foot at a join').toBeLessThanOrEqual(0.08);
    // Seven real-GLB walks at 144 Hz: 0.74 s alone, 3.2 s inside the full
    // suite's parallel workers, and past vitest's 5 s default (a timeout, not
    // an assertion) with a dev server and a browser also running. The work is
    // fixed, so the budget only has to cover a busy machine.
  }, 30_000);

  it('places a character on the ramp at the slope\'s resting height, not 2 cm into it', async () => {
    const { physics, character } = await withCharacter();
    try {
      const x = 79.75;
      const surface = (x - RAMP_FROM_X) * (RAMP_TO_Y / RAMP_RUN);
      character.placeOnFloor({ x, y: surface, z: RAMP_Z });
      const placed = character.position.y;
      const cos = Math.cos((RAMP_SLOPE_DEGREES * Math.PI) / 180);
      expect(placed - surface).toBeCloseTo(BODY.halfHeight + (BODY.radius + BODY.contactOffset) / cos, 3);
      drive(physics, character, 600);
      expect(Math.abs(character.position.y - placed)).toBeLessThan(0.002);
    } finally {
      physics.dispose();
    }
  });
});
