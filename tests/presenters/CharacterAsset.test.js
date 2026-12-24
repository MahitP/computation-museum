import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { loadVisitor } from '../helpers/visitorGltf.js';
import { mountCharacterModel, MODEL_YAW_OFFSET, FIGURE_HEIGHT } from '../../src/character/Character.js';
import { facingVector } from '../../src/character/Locomotion.js';
import { BODY } from '../../src/character/Body.js';
import { GAIT, AIR_MARKS } from '../../src/character/Gait.js';
import { VISITOR } from '../../src/core/assetManifest.js';

/**
 * The character's conventions, checked against the asset rather than against
 * themselves.
 *
 * Facing tests that assert `facingVector` against `yawForDirection`, or
 * rotation.y against `facingVector`, are formulas checked by formulas: the toy
 * robot before the mannequin passed them all and still walked backwards at
 * every heading, because the one fact they assumed (the model faces -Z) was
 * never read off the model. These tests read it off the model: they load the
 * real visitor.glb, mount it exactly as the museum does (`mountCharacterModel`,
 * shared with Character.create), and ask where its toes and its planted foot
 * actually go, and re-measure every gait constant from its clips.
 */

const YAWS = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI];

/** Signed angle from `a` to `b` in the xz plane, in (-pi, pi]. */
const signedAngle = (a, b) => Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);

async function mounted() {
  const gltf = await loadVisitor();
  return { gltf, ...mountCharacterModel(gltf.scene) };
}

const v = new THREE.Vector3();

/** Each foot's sole points in the world, as Character computes them. */
const solePoints = (feet) => feet.map(({ points }) => points.map((p) => v.copy(p.offset).applyMatrix4(p.bone.matrixWorld).clone()));

/** The fitted sole of a group at the origin: the capsule's bottom less the controller skin. */
const SOLE = -BODY.standOffset;

/**
 * Samples clip `name` at N points of its cycle and returns, per foot, each
 * sample's sole points in the world (the group at the origin, yaw 0).
 */
function sampleClip({ gltf, object3D, model, feet }, name, N) {
  const clip = gltf.animations.find((c) => c.name === name);
  const mixer = new THREE.AnimationMixer(model);
  mixer.clipAction(clip).play();
  const rows = [];
  for (let i = 0; i < N; i += 1) {
    mixer.setTime((i / N) * clip.duration);
    object3D.updateMatrixWorld(true);
    rows.push(solePoints(feet));
  }
  mixer.stopAllAction();
  return { clip, rows };
}

/**
 * A clip's natural ground speed and left strike, measured the way Gait.js says
 * they were and the way Character's slip measure works: a foot is in stance
 * while its lowest sole point is within `band` of the sole; the sweep follows
 * that point frame to frame, backward against facingVector(0); a frame where
 * it moves forward is not stance.
 */
function measureGait(m, name, { band = 0.02, N = 2000 } = {}) {
  const { clip, rows } = sampleClip(m, name, N);
  const back = facingVector(0);
  const dt = clip.duration / N;
  const lowest = (s, f) => {
    const pts = rows[((s % N) + N) % N][f];
    let li = 0;
    for (let i = 1; i < pts.length; i += 1) if (pts[i].y < pts[li].y) li = i;
    return li;
  };
  const inBand = (s, f) => rows[((s % N) + N) % N][f][lowest(s, f)].y - SOLE < band;
  const speeds = [];
  let leftStrike = null;
  for (const f of [0, 1]) {
    let sweep = 0;
    let time = 0;
    let longest = 0;
    for (let s = 0; s < N; s += 1) {
      if (inBand(s, f) && inBand(s - 1, f)) {
        const i = lowest(s, f);
        const a = rows[(s - 1 + N) % N][f][i];
        const b = rows[s][f][i];
        const backward = -((b.x - a.x) * back.x + (b.z - a.z) * back.z);
        if (backward >= 0) {
          sweep += backward;
          time += dt;
        }
      }
      // A stance's start; the longest stance is the foot's real one.
      if (f === 0 && inBand(s, f) && !inBand(s - 1, f)) {
        let n = 0;
        while (n < N && inBand(s + n, f)) n += 1;
        if (n > longest) {
          longest = n;
          leftStrike = s / N;
        }
      }
    }
    speeds.push(sweep / time);
  }
  return { speeds, leftStrike, duration: clip.duration };
}

/** Distance between two cycle phases, the short way round. */
const circular = (a, b) => Math.abs((((a - b) % 1) + 1.5) % 1 - 0.5);

describe('the visitor asset, mounted as the museum mounts it', () => {
  it('turns the +Z-authored model by pi inside the group', () => {
    expect(VISITOR.forward).toBe('+z');
    expect(MODEL_YAW_OFFSET).toBe(Math.PI);
  });

  it('puts the toes ahead of the ankles along facingVector, at every heading', async () => {
    const { object3D, model } = await mounted();
    const bone = (name) => model.getObjectByName(name);
    for (const yaw of YAWS) {
      object3D.rotation.y = yaw;
      object3D.updateMatrixWorld(true);
      for (const side of ['L', 'R']) {
        const ankle = bone(`DEF-foot${side}`).getWorldPosition(new THREE.Vector3());
        const toe = bone(`DEF-toe${side}`).getWorldPosition(new THREE.Vector3());
        const along = { x: toe.x - ankle.x, z: toe.z - ankle.z };
        // Measured 0.000: the foot points straight along the body's forward.
        expect(Math.abs(signedAngle(facingVector(yaw), along)), `${side} yaw ${yaw.toFixed(3)}`).toBeLessThan(0.1);
        expect(Math.hypot(along.x, along.z)).toBeGreaterThan(0.1);
      }
    }
  });

  it('plants the walking foot and pushes it backward, opposite facingVector', async () => {
    const { gltf, object3D, model } = await mounted();
    const clip = gltf.animations.find((c) => c.name === 'Walk_Loop');
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(clip).play();
    const bone = model.getObjectByName('DEF-footL');
    expect(bone?.isBone).toBe(true);

    for (const yaw of [0, Math.PI / 2, -2.2]) {
      object3D.rotation.y = yaw;
      const samples = [];
      const N = 200;
      const dt = clip.duration / N;
      for (let i = 0; i <= N; i += 1) {
        mixer.setTime(i * dt);
        object3D.updateMatrixWorld(true);
        samples.push(bone.getWorldPosition(new THREE.Vector3()));
      }
      // Contact: within 3 cm of the bone's lowest point over the cycle.
      const minY = Math.min(...samples.map((s) => s.y));
      const facing = facingVector(yaw);
      let sx = 0;
      let sz = 0;
      const dots = [];
      for (let i = 1; i < samples.length; i += 1) {
        const a = samples[i - 1];
        const b = samples[i];
        if (a.y - minY >= 0.03 || b.y - minY >= 0.03) continue;
        const vx = (b.x - a.x) / dt;
        const vz = (b.z - a.z) / dt;
        sx += vx;
        sz += vz;
        const speed = Math.hypot(vx, vz);
        if (speed > 0.2) dots.push((vx * facing.x + vz * facing.z) / speed);
      }
      expect(dots.length, `yaw ${yaw}`).toBeGreaterThan(60);
      // The net sweep of the planted foot is straight back, and so is the
      // typical instant of it.
      const net = (sx * facing.x + sz * facing.z) / Math.hypot(sx, sz);
      expect(net, `yaw ${yaw}`).toBeLessThan(-0.9);
      dots.sort((p, q) => p - q);
      expect(dots[Math.floor(dots.length / 2)], `yaw ${yaw}`).toBeLessThan(-0.9);
    }
  });

  it('re-measures the gait constants from the clips', async () => {
    const m = await mounted();
    m.object3D.updateMatrixWorld(true);
    for (const name of ['Walk_Loop', 'Jog_Fwd_Loop']) {
      const { speeds, leftStrike, duration } = measureGait(m, name);
      const raw = (speeds[0] + speeds[1]) / 2 / m.scale;
      expect(Math.abs(raw / GAIT[name].rawGroundSpeed - 1), `${name} raw ${raw}`).toBeLessThan(0.03);
      expect(circular(leftStrike, GAIT[name].leftStrike), `${name} strike ${leftStrike}`).toBeLessThan(0.03);
      expect(duration).toBeCloseTo(GAIT[name].cycle, 3);
      // Gait.js plays the mean of the two feet: they must agree closely for that to hold both.
      expect(Math.abs(speeds[0] / speeds[1] - 1), `${name} feet ${speeds}`).toBeLessThan(0.05);
    }
  });

  it('keeps Sprint_Loop out of the run because its two feet disagree', async () => {
    // Gait.js's reason for running on Jog_Fwd_Loop: on the sole within 1 cm of
    // the floor, Sprint_Loop's left stance sweeps 5.9 m/s and its right 7.4.
    const m = await mounted();
    const sprint = measureGait(m, 'Sprint_Loop', { band: 0.01 }).speeds;
    const jog = measureGait(m, 'Jog_Fwd_Loop', { band: 0.01 }).speeds;
    expect(Math.abs(sprint[1] / sprint[0] - 1)).toBeGreaterThan(0.2);
    expect(Math.abs(jog[1] / jog[0] - 1)).toBeLessThan(0.05);
  });

  it('re-measures Jump_Start\'s take-off and apex marks, and its end', async () => {
    const m = await mounted();
    const N = 1000;
    const { clip, rows } = sampleClip(m, 'Jump_Start', N);
    const lift = rows.map((feet, i) => ({
      t: (i / N) * clip.duration,
      h: Math.min(...feet.flat().map((p) => p.y)) - SOLE,
    }));
    const take = lift.find((s) => s.h > 0.02).t;
    const apex = lift.reduce((best, s) => (s.h > best.h ? s : best)).t;
    const marks = AIR_MARKS.Jump_Start;
    expect(Math.abs(take - marks.take), `take ${take}`).toBeLessThan(0.03);
    expect(Math.abs(apex - marks.apex), `apex ${apex}`).toBeLessThan(0.03);
    expect(marks.end).toBeCloseTo(clip.duration, 3);
  });

  it('lands Jump_Land from its first frame with both feet on the sole', async () => {
    const m = await mounted();
    const { rows } = sampleClip(m, 'Jump_Land', 100);
    for (const foot of rows[0]) {
      expect(Math.abs(Math.min(...foot.map((p) => p.y)) - SOLE)).toBeLessThan(0.01);
    }
  });

  it('fits the bind pose to 1.70 m on the capsule\'s floor, soles dropped by the controller skin', async () => {
    const { object3D, model, scale, feet } = await mounted();
    object3D.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object3D, true);
    expect(FIGURE_HEIGHT).toBe(1.7);
    expect(box.max.y - box.min.y).toBeCloseTo(FIGURE_HEIGHT, 3);
    expect(box.min.y).toBeCloseTo(-(BODY.height / 2 + BODY.contactOffset), 3);
    expect(scale).toBeCloseTo(FIGURE_HEIGHT / VISITOR.nativeHeight, 3);

    // Each foot's sole: points on its own foot and toe bones, all on the floor in the bind pose.
    expect(feet).toHaveLength(2);
    feet.forEach(({ points }, f) => {
      const side = f === 0 ? 'L' : 'R';
      expect(points.length).toBeGreaterThan(10);
      for (const p of points) expect([`DEF-foot${side}`, `DEF-toe${side}`]).toContain(p.bone.name);
    });
    for (const foot of solePoints(feet)) {
      for (const p of foot) expect(p.y - SOLE).toBeLessThan(0.011);
    }
    // Heel to toe: the sole covers the whole foot, not one patch of it.
    const zs = solePoints(feet)[0].map((p) => p.z);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.2);

    // The two materials Character maps to porcelain and graphite.
    const names = new Set();
    model.traverse((n) => { if (n.isMesh) names.add(n.material.name); });
    expect([...names].sort()).toEqual([VISITOR.materials.body, VISITOR.materials.joints].sort());
  });
});
