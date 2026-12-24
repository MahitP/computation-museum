import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { loadVisitor, footVertices } from '../helpers/visitorGltf.js';
import { Character } from '../../src/character/Character.js';
import { AnimationGraph } from '../../src/character/AnimationGraph.js';
import { BODY } from '../../src/character/Body.js';
import { LOCOMOTION, shortestAngleTo, yawForDirection } from '../../src/character/Locomotion.js';
import { Loop } from '../../src/core/Loop.js';

/**
 * The character as it is drawn: the real Character, the real
 * visitor.glb and its real clips through a real AnimationMixer, driven
 * by the real Loop at a 144 Hz display, so every number below comes from the
 * pose the visitor would see.
 *
 * Physics is a stand-in, because what is under test is the drawing, not the
 * controller: a flat floor at y 0, a capsule that goes wherever it is told and
 * stops at standing height (grounded there), and a down-ray that always finds
 * that floor. The real controller is exercised by the integration tests.
 */

const FLOOR_Y = 0;

function flatFloorPhysics() {
  let pos = null;
  return {
    createCharacter({ position }) {
      pos = { ...position };
      return { handle: 1, collider: {} };
    },
    moveCharacter(handle, d) {
      const next = { x: pos.x + d.x, y: pos.y + d.y, z: pos.z + d.z };
      let grounded = false;
      if (next.y <= FLOOR_Y + BODY.standOffset + 1e-9) {
        next.y = FLOOR_Y + BODY.standOffset;
        grounded = true;
      }
      const translation = { x: next.x - pos.x, y: next.y - pos.y, z: next.z - pos.z };
      pos = next;
      return { translation, position: { ...next }, grounded };
    },
    teleportCharacter(handle, p) { pos = { x: p.x, y: p.y, z: p.z }; },
    raycast(origin, dir, maxToi) {
      if (dir.y >= 0) return null;
      const toi = origin.y - FLOOR_Y;
      if (toi < 0 || toi > maxToi) return null;
      return { point: { x: origin.x, y: FLOOR_Y, z: origin.z }, normal: { x: 0, y: 1, z: 0 }, toi };
    },
  };
}

const EAST = -Math.PI / 2; // yawForDirection({ x: 1, z: 0 })

async function build({ yaw = EAST } = {}) {
  const character = await Character.create({
    physics: flatFloorPhysics(),
    assets: { loadGLTF: loadVisitor },
    scene: new THREE.Scene(),
    position: { x: 0, y: BODY.standOffset, z: 0 },
  });
  character.teleport({ x: 0, y: BODY.standOffset, z: 0 }, yaw);
  return character;
}

/** Drives `character` from a real Loop; `command(t)` gives each fixed step's input. */
function drive(character, { seconds, hz = 144, command, onFrame = () => {}, cameraTooClose = false }) {
  const loop = new Loop();
  let t = 0;
  loop.onFixed.on(({ dt }) => {
    character.update(dt, command(t));
    t += dt;
  });
  loop.onRender.on(({ dt, alpha }) => character.render(alpha, dt, { cameraTooClose }));
  const frames = Math.round(seconds * hz);
  for (let i = 0; i < frames; i += 1) {
    loop.advance(1 / hz);
    onFrame(t);
  }
}

const still = () => ({ dir: { x: 0, z: 0 }, sprint: false, jumpPressed: false });
const east = (sprint = false) => () => ({ dir: { x: 1, z: 0 }, sprint, jumpPressed: false });

const footVerts = new WeakMap();
const vertsOf = (c) => {
  if (!footVerts.has(c)) footVerts.set(c, footVertices(c.model));
  return footVerts.get(c);
};

const vertex = new THREE.Vector3();
/** The lowest point of either foot in the world: where the soles actually are. */
function lowestFoot(character) {
  character.object3D.updateMatrixWorld(true);
  let lo = Infinity;
  for (const { mesh, i } of vertsOf(character)) {
    lo = Math.min(lo, mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).y);
  }
  return lo;
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(q * (sorted.length - 1))];
};

describe('Character.render interpolates between fixed steps', () => {
  it('draws the body at alpha of the way from the previous step to the current one', async () => {
    const c = await build();
    const dt = 1 / 60;
    for (let i = 0; i < 20; i += 1) c.update(dt, east()());
    const prev = c._prevPos.clone();
    const curr = c.position.clone();
    expect(curr.distanceTo(prev)).toBeGreaterThan(0.02); // it is moving

    c.render(0.5, 1 / 144);
    expect(c.object3D.position.distanceTo(prev.clone().lerp(curr, 0.5))).toBeLessThan(1e-12);
    c.render(0.25, 1 / 144);
    expect(c.object3D.position.distanceTo(prev.clone().lerp(curr, 0.25))).toBeLessThan(1e-12);
    // The simulation's own position is untouched by drawing.
    expect(c.position.distanceTo(curr)).toBe(0);
  });

  it('turns the short way across the +/-pi seam', async () => {
    const c = await build({ yaw: Math.PI - 0.005 });
    // Ask for a heading just past the seam: one step turns across it.
    const target = -Math.PI + 0.1;
    const dir = { x: -Math.sin(target), z: -Math.cos(target) };
    expect(yawForDirection(dir)).toBeCloseTo(target, 9);
    c.update(1 / 60, { dir, sprint: false, jumpPressed: false });
    const step = shortestAngleTo(Math.PI - 0.005, c.yaw);
    expect(step).toBeGreaterThan(0.005); // it did cross the seam
    expect(c.yaw).toBeLessThan(0); // and wrapped

    c.render(0.5, 0);
    // Half the short turn, not half of nearly a full circle the other way.
    expect(shortestAngleTo(Math.PI - 0.005, c.object3D.rotation.y)).toBeCloseTo(step / 2, 9);
  });

  it('draws a teleported body at the teleport point, with no streak from where it was', async () => {
    const c = await build();
    for (let i = 0; i < 30; i += 1) c.update(1 / 60, east(true)());
    c.teleport({ x: 12, y: 4, z: -3 }, 0.4);
    c.render(0.3, 1 / 144);
    expect(c.object3D.position.distanceTo(new THREE.Vector3(12, 4, -3))).toBeLessThan(1e-12);
    expect(c.object3D.rotation.y).toBeCloseTo(0.4, 12);
  });

  it('moves the drawn body on every display frame at 144 Hz, evenly', async () => {
    const c = await build();
    // Up to speed first.
    drive(c, { seconds: 1, command: east() });
    const xs = [];
    drive(c, { seconds: 0.5, command: east(), onFrame: () => xs.push(c.object3D.position.x) });
    const steps = xs.slice(1).map((x, i) => x - xs[i]);
    for (const s of steps) expect(s).toBeGreaterThan(0);
    // 1.8 m/s at 144 Hz is 12.5 mm a frame; without interpolation frames
    // would alternate between 0 and a whole 30 mm step.
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.8);
  });
});

describe('Character.render puts the feet on the floor', () => {
  for (const [label, command, sprint] of [['standing', still, false], ['walking', east(), false], ['sprinting', east(true), true]]) {
    it(`never sinks a foot into the floor while ${label}`, async () => {
      const c = await build();
      drive(c, { seconds: 1, command }); // settle to speed
      const lows = [];
      drive(c, { seconds: 3, command, onFrame: () => lows.push(lowestFoot(c) - FLOOR_Y) });
      // Every displayed frame: no vertex of either foot below the floor.
      expect(Math.min(...lows)).toBeGreaterThanOrEqual(-0.005);
      if (!sprint) {
        // A foot is always down when walking or standing: the lower foot rests on it.
        expect(Math.max(...lows)).toBeLessThanOrEqual(0.012);
      } else {
        // The run keeps 30% of the jog's 26 cm flight: about 8 cm.
        expect(quantile(lows, 0.95)).toBeLessThanOrEqual(0.12);
        expect(Math.max(...lows)).toBeGreaterThan(0.05); // and does keep some
      }
      expect(c.debug.minFootClearance).toBeGreaterThanOrEqual(-0.005);
    });
  }

  it('stands the soles exactly on the floor at rest (the pose is the fitted bind height)', async () => {
    const c = await build();
    drive(c, { seconds: 1, command: still });
    expect(Math.abs(lowestFoot(c) - FLOOR_Y)).toBeLessThan(1e-3);
    expect(Math.abs(c.debug.pelvisOffset)).toBeLessThan(1e-3);
  });
});

describe('Character gait: feet that do not skate', () => {
  for (const [label, sprint, speed] of [['walk', false, LOCOMOTION.walkSpeed], ['sprint', true, LOCOMOTION.runSpeed]]) {
    it(`slides a planted foot less than 0.2 m/s at the ${label} (${speed} m/s)`, async () => {
      const c = await build();
      drive(c, { seconds: 4, command: east(sprint) });
      expect(c.debug.groundSpeed).toBeCloseTo(speed, 2);
      // The clips' left and right stances sweep at slightly different speeds
      // (Gait.js), so no single rate stops both: this measure reads 0.03 at the
      // walk and 0.11 at the run (Jog_Fwd_Loop, whose planted foot also drifts
      // a little sideways).
      expect(c.debug.plantedFootSpeed).toBeGreaterThan(0);
      expect(c.debug.plantedFootSpeed).toBeLessThan(0.2);
    });
  }

  it('reads as skating when the gait plays at the wrong rate (the measure can fail)', async () => {
    const c = await build();
    // The same clips, rated for a model 2.5x too small: the cycle plays 2.5x
    // too fast for the ground speed, as the old fixed-rate walk did.
    const clips = [...c.graph.actions.values()].map((a) => a.getClip());
    c.graph = new AnimationGraph({ mixer: new THREE.AnimationMixer(c.model), clips, modelScale: 0.9296 / 2.5 });
    drive(c, { seconds: 4, command: east() });
    expect(c.debug.plantedFootSpeed).toBeGreaterThan(0.5);
  });

  it('faces where it walks: the toes lead the ankles', async () => {
    const c = await build({ yaw: 0 }); // facing -z, then told to walk +x
    const p = (name) => c.model.getObjectByName(name).getWorldPosition(new THREE.Vector3());
    const leads = [];
    drive(c, {
      seconds: 1.5,
      command: east(),
      onFrame: (t) => {
        if (t < 0.7) return; // turned and up to speed
        c.object3D.updateMatrixWorld(true);
        leads.push((p('DEF-toeL').x + p('DEF-toeR').x - p('DEF-footL').x - p('DEF-footR').x) / 2);
      },
    });
    // Measured 0.06 to 0.12 m through the stride: a foot 14 cm long, pointing
    // where the body goes. Facing backwards it would be as far negative.
    expect(Math.min(...leads)).toBeGreaterThan(0.03);
  });
});

describe('Character.render through a jump', () => {
  it('never puts a foot under the capsule\'s bottom in flight, and only plays the pose forward', async () => {
    for (const moving of [false, true]) {
      const c = await build();
      drive(c, { seconds: 1, command: moving ? east() : still });
      let jumped = false;
      const states = [c.debug.airState];
      let lastAirTime = -Infinity;
      let lowestInAir = Infinity;
      let peak = 0;
      drive(c, {
        seconds: 1.2,
        command: () => {
          const cmd = { ...(moving ? east() : still)(), jumpPressed: !jumped };
          jumped = true;
          return cmd;
        },
        onFrame: () => {
          const state = c.debug.airState;
          if (states.at(-1) !== state) states.push(state);
          peak = Math.max(peak, c.position.y);
          if (state === 'air') {
            const bottom = c.object3D.position.y - BODY.standOffset;
            lowestInAir = Math.min(lowestInAir, lowestFoot(c) - bottom);
            const air = c.graph.actions.get('Jump_Start');
            expect(air.time).toBeGreaterThanOrEqual(lastAirTime - 1e-9);
            lastAirTime = air.time;
          } else {
            expect(lowestFoot(c) - FLOOR_Y).toBeGreaterThanOrEqual(-0.005);
          }
        },
      });
      expect(states).toEqual(['ground', 'air', 'land', 'ground']);
      expect(lowestInAir).toBeGreaterThanOrEqual(-0.01);
      // Physics owns the height: the apex is the jump's v^2 / 2g, nothing added.
      expect(peak - BODY.standOffset).toBeCloseTo(0.5875, 3);
    }
  });
});

describe('Character.render: contact shadow, camera hiding, debug', () => {
  function fakeShadow() {
    return {
      object3D: { visible: true },
      calls: [],
      place(point, normal, height) { this.calls.push({ point: { ...point }, normal: { ...normal }, height }); },
      dispose() {},
    };
  }

  it('places the shadow on the floor under the drawn body, at the body\'s height above it', async () => {
    const c = await build();
    const cs = fakeShadow();
    c.setContactShadow(cs);
    drive(c, { seconds: 0.5, command: east() });
    const last = cs.calls.at(-1);
    expect(last.point.x).toBeCloseTo(c.object3D.position.x, 12);
    expect(last.point.z).toBeCloseTo(c.object3D.position.z, 12);
    expect(last.point.y).toBeCloseTo(FLOOR_Y, 12);
    expect(last.normal).toEqual({ x: 0, y: 1, z: 0 });
    expect(last.height).toBeCloseTo(0, 6);
    expect(cs.object3D.visible).toBe(true);

    // In the air the height is how far the capsule's bottom is above the floor.
    let jumped = false;
    let highest = 0;
    drive(c, {
      seconds: 0.3,
      command: () => { const cmd = { ...still(), jumpPressed: !jumped }; jumped = true; return cmd; },
      onFrame: () => { highest = Math.max(highest, cs.calls.at(-1).height); },
    });
    expect(highest).toBeGreaterThan(0.4);
  });

  it('hides the shadow with the docked body, and brings it back after', async () => {
    const c = await build();
    const cs = fakeShadow();
    c.setContactShadow(cs);
    c.setHidden('docked', true);
    expect(cs.object3D.visible).toBe(false);
    drive(c, { seconds: 0.1, command: still });
    expect(cs.object3D.visible).toBe(false);
    c.setHidden('docked', false);
    drive(c, { seconds: 0.1, command: still });
    expect(cs.object3D.visible).toBe(true);
  });

  it('renders with no contact shadow at all, and lets one be removed', async () => {
    const c = await build();
    expect(() => drive(c, { seconds: 0.1, command: still })).not.toThrow();
    c.setContactShadow(fakeShadow());
    c.setContactShadow(null);
    expect(() => drive(c, { seconds: 0.1, command: still })).not.toThrow();
  });

  it('hides the body, not the character, while the camera is too close', async () => {
    const c = await build();
    drive(c, { seconds: 0.05, command: still, cameraTooClose: true });
    expect(c.model.visible).toBe(false);
    expect(c.object3D.visible).toBe(true);
    expect(c.hidden).toEqual(['camera']);
    drive(c, { seconds: 0.05, command: still, cameraTooClose: false });
    expect(c.model.visible).toBe(true);
    expect(c.hidden).toEqual([]);
  });

  it('reports its debug numbers', async () => {
    const c = await build();
    drive(c, { seconds: 1, command: east() });
    const d = c.debug;
    expect(Object.keys(d).sort()).toEqual([
      'airState', 'gaitPhase', 'groundSpeed', 'hidden', 'minFootClearance', 'pelvisOffset', 'plantedFootSpeed',
    ]);
    expect(d.airState).toBe('ground');
    expect(d.gaitPhase).toBeGreaterThanOrEqual(0);
    expect(d.gaitPhase).toBeLessThan(1);
    expect(d.groundSpeed).toBeCloseTo(LOCOMOTION.walkSpeed, 2);
  });
});
