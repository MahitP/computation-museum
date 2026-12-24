import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics, CAMERA_QUERY } from '../../src/core/Physics.js';
import { Exhibit } from '../../src/exhibits/Exhibit.js';
import { Sector } from '../../src/world/Sector.js';
import { BODY } from '../../src/character/Body.js';

/**
 * Exhibit footprints and the colliders they become: the real Exhibit base
 * class, its real briefing lectern and reflection card (ExhibitBriefing,
 * ReflectionPanel), the real Sector, real Rapier 0.19.3.
 *
 * Before this, nothing an exhibit built had a collider (audit 2): the body
 * and the camera passed through every console, table, pedestal and lectern.
 */

// troika lays text out in a worker against a fetched font, and node has
// neither. The text is not what is measured here: a footprint is the solid
// meshes (panel and post), and text is skipped by design.
vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });

/** The briefing's and the card's rakes and standing heights (ExhibitBriefing.js, ReflectionPanel.js). */
/**
 * Both are the folded steel box (SignKit.signBox): a `lip`-deep tray at the front,
 * and behind it a pan set back `ret` from every edge. So the raked back-top corner
 * is the tray's or the pan's, whichever reaches further, not the full box's; the top
 * edge is still the full box's front.
 */
const BRIEFING = { rake: Math.PI * 0.28, depth: 0.05, lip: 0.012, ret: 0.035, height: 1.12, width: 1.6 };
const REFLECTION = { rake: Math.PI * 0.22, depth: 0.045, lip: 0.012, ret: 0.035, height: 1.06, width: 1.15 };

/** A console on a plinth, the way the presenters build theirs, tagged as wave 2 will tag them. */
class TestConsole extends Exhibit {
  constructor({ facing = 1, plinthScaleX = 1, ...rest }) {
    super(rest);
    this.facing = facing;
    this.plinthScaleX = plinthScaleX;
  }

  async build(ctx) {
    if (this.facing === -1) this.group.rotation.y = Math.PI;
    await super.build(ctx);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.8), new THREE.MeshBasicMaterial());
    plinth.name = 'plinth';
    plinth.position.set(0, 0.5, 0);
    plinth.scale.x = this.plinthScaleX;
    plinth.userData.footprint = true;
    // A screen wider than the plinth, mounted on it: tagging the plinth must
    // not sweep this into its footprint.
    const screen = new THREE.Mesh(new THREE.BoxGeometry(3, 0.6, 0.05), new THREE.MeshBasicMaterial());
    screen.position.set(0, 0.8, 0);
    plinth.add(screen);
    this.group.add(plinth);
  }
}

const AT = { x: 10, y: 0, z: -5 };

/** 'hello-world' has both a briefing and a reflection written, so the base class builds both. */
const consoleExhibit = (over = {}) => new TestConsole({
  id: 'hello-world',
  wing: 'test',
  title: 'Test console',
  position: { ...AT },
  dockPosition: { x: AT.x, y: 1.4, z: AT.z + 2 },
  dockLookAt: { x: AT.x, y: 1.0, z: AT.z },
  operatePosition: { x: AT.x, y: 0, z: AT.z + 1.4 },
  ...over,
});

const byName = (footprints, suffix) => footprints.find((f) => f.name.endsWith(`:${suffix}`));

/** The world-space AABB extents of a box `w x h x d` raked about x by `rake`. */
const backReach = ({ rake, depth, lip = depth, ret = 0 }) => Math.max(
  lip * Math.cos(rake), depth * Math.cos(rake) - ret * Math.sin(rake),
);
const raked = (spec, h) => ({
  z: h * Math.sin(spec.rake) + backReach(spec),
  y: h * Math.cos(spec.rake) + spec.depth * Math.sin(spec.rake),
});

let physics;

beforeAll(async () => {
  physics = await Physics.create();
});

describe('Exhibit.footprints', () => {
  it('measures a tagged plinth as an upright world box, from its own geometry only', async () => {
    const e = consoleExhibit();
    await e.build({ physics: null });
    const plinth = byName(e.footprints(), 'plinth');
    expect(plinth.prop).toBe(false);
    expect(plinth.size.x).toBeCloseTo(2, 6); // not the 3 m screen mounted on it
    expect(plinth.size.y).toBeCloseTo(1, 6);
    expect(plinth.size.z).toBeCloseTo(0.8, 6);
    expect(plinth.position.x).toBeCloseTo(AT.x, 6);
    expect(plinth.position.y).toBeCloseTo(0.5, 6);
    expect(plinth.position.z).toBeCloseTo(AT.z, 6);
    expect(plinth.rotationY).toBeCloseTo(0, 6);
  });

  it('follows the group\'s turn and the mesh\'s scale', async () => {
    const e = consoleExhibit({ facing: -1, plinthScaleX: 1.5 });
    await e.build({ physics: null });
    const plinth = byName(e.footprints(), 'plinth');
    expect(plinth.size.x).toBeCloseTo(3, 6);
    expect(Math.cos(plinth.rotationY)).toBeCloseTo(-1, 6); // turned pi
    expect(plinth.position.z).toBeCloseTo(AT.z, 6);
  });

  it('measures the briefing lectern and reflection card from their raked panels, as props', async () => {
    const e = consoleExhibit();
    await e.build({ physics: null });
    const found = e.footprints();
    expect(found.map((f) => f.name)).toEqual(['hello-world:plinth', 'hello-world:briefing', 'hello-world:reflection']);

    for (const [part, spec, lectern, toeIn] of [
      ['briefing', BRIEFING, e.briefing, -0.42],
      ['reflection', REFLECTION, e.reflection, 0.42],
    ]) {
      const f = byName(found, part);
      expect(f.prop, part).toBe(true);
      expect(f.size.x, part).toBeCloseTo(spec.width, 6);
      // On the floor, depth is the raked panel's, most of its height.
      const extent = raked(spec, lectern.height);
      expect(f.size.z, part).toBeCloseTo(extent.z, 6);
      // From the floor (the post's foot) to the panel's top edge.
      const top = spec.height + extent.y / 2;
      expect(f.position.y - f.size.y / 2, part).toBeCloseTo(0, 6);
      expect(f.position.y + f.size.y / 2, part).toBeCloseTo(top, 6);
      // Centred on the lectern, turned by its toe-in.
      const origin = lectern.group.getWorldPosition(new THREE.Vector3());
      // A folded box's back is set in, so its centre sits half that in front.
      const shift = (spec.depth * Math.cos(spec.rake) - backReach(spec)) / 2;
      expect(Math.hypot(f.position.x - origin.x, f.position.z - origin.z), part).toBeCloseTo(shift, 6);
      expect(f.rotationY, part).toBeCloseTo(toeIn, 6);
    }
    // The raked depth is what a fixed 0.5 m box would have missed.
    expect(byName(found, 'briefing').size.z).toBeGreaterThan(0.7);
  });

  it('is empty for an exhibit with no apparatus tagged and no lectern written', async () => {
    const e = new Exhibit({
      id: 'no-such-exhibit', position: { ...AT }, dockPosition: { x: 0, y: 1, z: 0 }, dockLookAt: { ...AT },
    });
    await e.build({ physics: null });
    expect(e.footprints()).toEqual([]);
  });
});

describe('Exhibit.registerColliders (real Rapier)', () => {
  it('is what Sector.addExhibit does: WORLD for apparatus, PROP for lecterns, once', async () => {
    const e = consoleExhibit();
    await e.build({ physics });
    const before = physics.world.colliders.len();
    const sector = new Sector({ id: 'test', bounds: { min: { x: -50, y: -1, z: -50 }, max: { x: 50, y: 9, z: 50 } } });
    sector.addExhibit(e);
    expect(physics.world.colliders.len()).toBe(before + 3);

    // Idempotent: a second call registers nothing more.
    expect(e.registerColliders()).toHaveLength(3);
    expect(physics.world.colliders.len()).toBe(before + 3);

    physics.step(); // new colliders join the broad phase on the next step
    const dir = { x: 0, y: 0, z: -1 };

    // The camera's cast stops at the plinth's face (z -4.6) with its 0.2 m sphere...
    const atPlinth = physics.castSphere({ x: AT.x, y: 0.5, z: -2 }, dir, 6, 0.2, { groups: CAMERA_QUERY });
    expect(atPlinth.toi).toBeCloseTo(-2 - (AT.z + 0.4) - 0.2, 3);

    // ...but passes through the briefing lectern, which a ray with no filter
    // (what the character controller collides with) still hits.
    const lectern = byName(e.footprints(), 'briefing');
    const from = { x: lectern.position.x, y: 1.0, z: lectern.position.z + 3 };
    expect(physics.castSphere(from, dir, 6, 0.2, { groups: CAMERA_QUERY })).toBeNull();
    const ray = physics.raycast(from, dir, 6);
    expect(ray).not.toBeNull();
    expect(ray.toi).toBeLessThan(3);
  });

  it('does nothing for an exhibit that was never built, and stays callable', async () => {
    const e = consoleExhibit();
    expect(e.registerColliders()).toEqual([]);
    await e.build({ physics });
    expect(e.registerColliders()).toHaveLength(3);
  });
});

describe('Exhibit.footprintClearance', () => {
  it('is empty when the operate and dock points are clear of every footprint', async () => {
    const e = consoleExhibit();
    await e.build({ physics: null });
    expect(e.footprintClearance()).toEqual([]);
  });

  it('flags an operatePosition the standing capsule would start inside', async () => {
    // 0.3 m from the plinth's front face (z -4.6): inside the 0.32 m capsule.
    const e = consoleExhibit({ operatePosition: { x: AT.x, y: 0, z: AT.z + 0.4 + 0.3 } });
    await e.build({ physics: null });
    const found = e.footprintClearance();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ exhibit: 'hello-world', point: 'operate', box: 'hello-world:plinth' });
    expect(found[0].distance).toBeCloseTo(0.3, 6);
    expect(found[0].distance).toBeLessThan(BODY.radius);
  });

  it('flags a dock camera inside a footprint, and not one above the top of it', async () => {
    const inside = consoleExhibit({ dockPosition: { x: AT.x, y: 0.9, z: AT.z } });
    await inside.build({ physics: null });
    expect(inside.footprintClearance().map((v) => `${v.point}:${v.box}`)).toEqual(['dock:hello-world:plinth']);

    // Over the 1 m plinth with its 0.2 m sphere clear of the top.
    const over = consoleExhibit({ dockPosition: { x: AT.x, y: 1.25, z: AT.z } });
    await over.build({ physics: null });
    expect(over.footprintClearance()).toEqual([]);
  });
});
