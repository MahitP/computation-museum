import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Physics } from '../../src/core/Physics.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';
import { Character, GROUND_PROBE } from '../../src/character/Character.js';
import { BODY } from '../../src/character/Body.js';
import { Safety, MAX_STABLE_VY } from '../../src/core/Safety.js';
import { createFixedStep } from '../../src/core/Simulation.js';
import { loadVisitor } from '../helpers/visitorGltf.js';

/**
 * Where the character stands after it is put somewhere, through the real
 * Character, the real GLB, real Rapier and the real Safety.
 *
 * Engaging any of the 16 exhibits used to teleport the capsule's **centre** to
 * the exhibit's `operatePosition`, which is a **floor** point: the robot was
 * buried 0.79 m, to the neck (audit-1 measured the model's lowest point at
 * -76.8 cm), Rapier's controller never pushed it out, and Safety then recorded
 * the buried pose as a checkpoint, so "Stuck?" recovered the visitor into the
 * floor again. Nothing caught it because every test of that path mocked
 * `teleport` or drove Physics with hand-copied arithmetic.
 *
 * The scene is a RoomBuilder room (floor top at y 0) with a 0.3 m deck whose
 * top is at y 3.0, the mezzanine's height, spanning x 4..10.
 */

const dt = 1 / 60;
const DECK = { size: { x: 6, y: 0.3, z: 8 }, position: { x: 7, y: 2.85, z: 0 }, top: 3.0, westEdge: 4 };
const IDLE = { dir: { x: 0, z: 0 }, sprint: false, jumpPressed: false };

async function build() {
  const physics = await Physics.create();
  const rooms = new RoomBuilder({ materials: { get: () => new THREE.MeshBasicMaterial() }, physics });
  rooms.room({
    id: 'test:hall', size: { x: 24, y: 9, z: 18 }, position: { x: 0, y: 0, z: 0 }, openings: [], floor: 'concrete',
  });
  physics.addStaticCuboid({ size: DECK.size, position: DECK.position });
  physics.step(); // queries see nothing until the broad phase has been built once

  const character = await Character.create({
    physics,
    assets: { loadGLTF: loadVisitor },
    scene: new THREE.Scene(),
    position: { x: -6, y: BODY.standOffset, z: 0 },
  });
  return { physics, character };
}

function idle(physics, character, steps) {
  for (let i = 0; i < steps; i += 1) {
    character.update(dt, IDLE);
    physics.step();
  }
}

/** The model's lowest vertex in world space: where its soles actually are. */
function lowestPoint(character) {
  character.object3D.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(character.model, true).min.y;
}

describe('placeOnFloor (real Character, real Rapier)', () => {
  it('stands the character on the ground floor, not in it', async () => {
    const { physics, character } = await build();
    try {
      // What Interaction does on engage: an operatePosition, authored at the floor.
      character.placeOnFloor({ x: 0, y: 0, z: 1.2 }, 0);
      idle(physics, character, 30);

      expect(character.position.y).toBeCloseTo(BODY.standOffset, 2);
      expect(Math.abs(character.position.y - BODY.standOffset)).toBeLessThan(0.01);
      // The defect's own measure: the soles, not the capsule. Buried, this was -0.768.
      expect(Math.abs(lowestPoint(character))).toBeLessThan(0.02);
    } finally {
      physics.dispose();
    }
  });

  it('stands the character on the mezzanine deck at the deck height', async () => {
    const { physics, character } = await build();
    try {
      character.placeOnFloor({ x: 7, y: DECK.top, z: 0 }, 0);
      idle(physics, character, 30);

      expect(Math.abs(character.position.y - (DECK.top + BODY.standOffset))).toBeLessThan(0.01);
      expect(Math.abs(lowestPoint(character) - DECK.top)).toBeLessThan(0.02);
    } finally {
      physics.dispose();
    }
  });

  it('finds the real floor when the authored height is a little off', async () => {
    const { physics, character } = await build();
    try {
      // The ray starts 1 m above the given point, so a floor point authored
      // 0.3 m high (or low) still lands on the surface that is actually there.
      character.placeOnFloor({ x: 0, y: 0.3, z: 1.2 }, 0);
      expect(Math.abs(character.position.y - BODY.standOffset)).toBeLessThan(0.01);
    } finally {
      physics.dispose();
    }
  });

  it('faces the yaw it is given and starts at rest, with no interpolation streak', async () => {
    const { physics, character } = await build();
    try {
      // Walk first, so there is velocity and a previous position to discard.
      for (let i = 0; i < 30; i += 1) {
        character.update(dt, { ...IDLE, dir: { x: 1, z: 0 } });
        physics.step();
      }
      character.placeOnFloor({ x: 2, y: 0, z: -3 }, 1.1);
      expect(character.yaw).toBeCloseTo(1.1, 10);
      expect(character.object3D.rotation.y).toBeCloseTo(1.1, 10);
      expect(Math.hypot(character.state.vx, character.state.vz)).toBe(0);
      expect(character._prevPos.distanceTo(character._currPos)).toBe(0);
      expect(character.object3D.position.distanceTo(character.position)).toBe(0);
    } finally {
      physics.dispose();
    }
  });
});

describe('teleport and the ground probe (real Character, real Rapier)', () => {
  it('keeps teleport meaning the capsule centre, which settles back to standing height', async () => {
    const { physics, character } = await build();
    try {
      // Safety's recovery points and the e2e suite hand teleport a centre.
      character.teleport({ x: 0, y: BODY.standOffset + 0.05, z: 1.2 });
      idle(physics, character, 30);
      expect(Math.abs(character.position.y - BODY.standOffset)).toBeLessThan(0.01);
    } finally {
      physics.dispose();
    }
  });

  it('moves the collider with the body, so the first step after a teleport up is airborne', async () => {
    const { physics, character } = await build();
    try {
      idle(physics, character, 10);
      expect(character.grounded).toBe(true);
      character.teleport({ x: 0, y: 4, z: 1.2 });
      character.update(dt, IDLE);
      expect(character.grounded).toBe(false);
      expect(character.position.y).toBeLessThan(4);
      expect(character.position.y).toBeGreaterThan(3.9);
    } finally {
      physics.dispose();
    }
  });

  it('reports supported, with the floor at standing distance, only over a floor', async () => {
    const { physics, character } = await build();
    try {
      character.placeOnFloor({ x: 0, y: 0, z: 1.2 });
      idle(physics, character, 10);
      expect(character.supported).toBe(true);
      expect(character.ground.toi).toBeCloseTo(BODY.standOffset, 2);
      expect(character.ground.normal.y).toBeCloseTo(1, 5);
      expect(Math.abs(character.measuredVy)).toBeLessThan(0.05);

      // In the air, 1.5 m up: the probe still sees the floor, but not at
      // standing distance.
      character.teleport({ x: 0, y: 1.5 + BODY.standOffset, z: 1.2 });
      character.update(dt, IDLE);
      expect(character.ground.hit).toBe(true);
      expect(character.supported).toBe(false);
      expect(character.measuredVy).toBeLessThan(0);
    } finally {
      physics.dispose();
    }
  });
});

describe('Safety through the real fixed step (real Character, real Rapier)', () => {
  /** createFixedStep with the real character, physics and Safety; everything else inert. */
  function fixedStep({ physics, character, safety }) {
    const intent = {
      move: { x: 0, z: 0 }, sprint: false, jumpPressed: false,
      releasePressed: false, engagePressed: false, look: { dx: 0, dy: 0 }, zoom: 0,
    };
    const step = createFixedStep({
      input: { readIntent: () => intent },
      pauseMenu: { toggle() {} },
      cameraRig: { yaw: 0, update() {}, camera: { position: { x: 0, y: 0, z: 0 } } },
      character,
      physics,
      interaction: { state: 'free', candidate: null, engaged: null, update() {} },
      museum: { activeSector: null, update() {} },
      safety,
    });
    return { step, intent };
  }

  it('never records a checkpoint over the drop while walking slowly off a ledge', async () => {
    const { physics, character } = await build();
    try {
      const safety = new Safety({});
      const { step, intent } = fixedStep({ physics, character, safety });

      const accepted = [];
      const observe = safety.observe.bind(safety);
      safety.observe = (p, opts) => {
        const recorded = observe(p, opts);
        if (recorded) accepted.push({ x: p.x, y: p.y, z: p.z });
        return recorded;
      };

      character.placeOnFloor({ x: DECK.westEdge + 1, y: DECK.top, z: 0 }, Math.PI / 2);
      for (let i = 0; i < 30; i += 1) step({ dt });

      // West at 0.18 m/s (a tenth of a stick): slow enough that the capsule rests
      // on the deck's edge by its rounded bottom, grounded, for many steps with
      // its centre over the drop. Measured: 78 such steps, up to 0.35 m past the
      // edge. With `supported` ignored, 53 of them were recorded, up to 0.24 m out.
      intent.move = { x: -0.1, z: 0 };
      let groundedOverDrop = 0;
      for (let i = 0; i < 1200 && character.position.y > 1; i += 1) {
        step({ dt });
        if (character.grounded && !character.supported) groundedOverDrop += 1;
      }
      intent.move = { x: 0, z: 0 };
      for (let i = 0; i < 120; i += 1) step({ dt });

      expect(groundedOverDrop, 'the lip case must actually occur').toBeGreaterThan(20);
      expect(accepted.length).toBeGreaterThan(0);
      for (const p of accepted) {
        const hit = physics.raycast(p, { x: 0, y: -1, z: 0 }, GROUND_PROBE.supportedToi, character.capsule.collider);
        expect(hit, `checkpoint at x ${p.x.toFixed(3)}, y ${p.y.toFixed(3)} has no floor under it`).not.toBeNull();
        expect(hit.toi).toBeGreaterThanOrEqual(GROUND_PROBE.minSupportedToi);
      }
      // And it landed and stood on the hall floor, which is now the checkpoint.
      expect(Math.abs(safety.checkpoint.y - BODY.standOffset)).toBeLessThan(0.01);
    } finally {
      physics.dispose();
    }
  });

  it('does not record a buried pose: an embedded capsule is not "standing"', async () => {
    const { physics, character } = await build();
    try {
      const safety = new Safety({});
      const { step } = fixedStep({ physics, character, safety });
      const before = safety.checkpoint;

      // Exactly what the old engage did: the centre on the floor point.
      character.teleport({ x: 0, y: 0, z: 1.2 });
      for (let i = 0; i < 120; i += 1) step({ dt });

      expect(character.grounded).toBe(true); // the controller says so while embedded
      expect(Math.abs(character.measuredVy)).toBeLessThan(MAX_STABLE_VY); // and barely moves
      expect(character.ground.toi).toBeLessThan(0.05); // the probe starts inside the slab
      expect(character.supported).toBe(false);
      expect(safety.checkpoint).toEqual(before);
    } finally {
      physics.dispose();
    }
  });
});

describe('setHidden (real Character)', () => {
  it('stacks reasons: docked hides the whole character, camera only the body', async () => {
    const { physics, character } = await build();
    try {
      expect(character.object3D.visible).toBe(true);
      expect(character.model.visible).toBe(true);

      character.setHidden('docked', true);
      expect(character.object3D.visible).toBe(false);

      // The camera clearing its own reason must not show a docked character.
      character.setHidden('camera', true);
      character.setHidden('camera', false);
      expect(character.object3D.visible).toBe(false);

      character.setHidden('docked', false);
      expect(character.object3D.visible).toBe(true);

      character.setHidden('camera', true);
      expect(character.object3D.visible).toBe(true); // its shadow and group stay
      expect(character.model.visible).toBe(false);
      expect(character.hidden).toEqual(['camera']);

      character.setHidden('camera', false);
      expect(character.model.visible).toBe(true);
      expect(character.hidden).toEqual([]);
    } finally {
      physics.dispose();
    }
  });
});
