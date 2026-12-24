import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PROP_GROUPS } from '../../core/Physics.js';
import { PALETTE } from './Materials.js';
import {
  KIT, roundedBox, tube, discPlate, plinth, deckTop, stem, basePlate, releaseGeometry,
} from './Kit.js';

/**
 * What a gallery has besides its exhibits (BRIEF.md, "Empty rooms" and
 * "Light"): the track and the spot heads the exhibits' light visibly comes
 * from, and the furniture, a few benches facing the major exhibits, plants, a
 * reception desk in the atrium, stanchions where a rope makes sense.
 *
 * `dressSector` runs once per wing, from WingLoader, after the wing is built
 * and before Museum harvests the exhibits' spots into its pool, so a spot it
 * moves onto a track head is harvested from there.
 *
 * Placement is data (DRESSING, below), checked against the live wing by
 * `placementViolations`, the same pure function the unit test runs over every
 * wing: no footprint may come near an operate point, a dock camera, a doorway
 * or a walking line. A placement that fails at run time is dropped with a
 * warning rather than built in somebody's way.
 */

// ---------------------------------------------------------------------------
// Placement: pure data and pure checks
// ---------------------------------------------------------------------------

/** Plan footprints, metres, `w` along the item's own x, `d` along its z, `h` tall. */
export const FOOTPRINTS = Object.freeze({
  bench: Object.freeze({ w: 1.54, d: 0.54, h: 0.54 }),
  snakePlant: Object.freeze({ w: 0.46, d: 0.46, h: 1.15 }),
  /** The counter (0.8 deep) at the front, +z, and the work surface behind it. */
  desk: Object.freeze({ w: 2.6, d: 1.3, h: 1.06 }),
  /** A stanchion run: `w` is the run's length, posts at both ends and the middle. */
  stanchions: Object.freeze({ w: 2.4, d: 0.36, h: 0.95 }),
});

/**
 * The dressing of each sector: `kind` (a FOOTPRINTS key), plan position, `yaw`
 * (radians, about +y; a bench seats along its x either way), `y` the floor
 * it stands on (the mezzanine deck is 3), and for stanchions their `w`.
 * Three plants in the whole building, as the brief asks: a few, not a nursery.
 */
export const DRESSING = Object.freeze({
  atrium: [
    // The reception desk on the east side, its counter facing the room and the
    // spawn, off every line from the spawn to the two doors.
    { kind: 'desk', x: 8.6, z: -3.2, yaw: -Math.PI / 2 },
    { kind: 'snakePlant', x: 11.15, z: -8.15, yaw: 0.4 },
    { kind: 'snakePlant', x: -11.15, z: -8.15, yaw: 2.1 },
    // Facing the pedestal across the hall.
    { kind: 'bench', x: 5.0, z: -2.0, yaw: Math.PI / 2 },
  ],
  archive: [
    { kind: 'bench', x: -22.5, z: 3.4, yaw: 0 },
  ],
  foundations: [
    // A pair flanking the axis the parser is entered on, so the axis stays open.
    { kind: 'bench', x: -3.1, z: -15.6, yaw: 0 },
    { kind: 'bench', x: 3.1, z: -15.6, yaw: 0 },
  ],
  // Its floor is the exhibit (installations/SearchFloor.js).
  algorithms: [],
  graphics: [
    { kind: 'bench', x: 49, z: -14.0, yaw: 0 },
  ],
  artificialIntelligence: [
    { kind: 'bench', x: 66, z: -13.6, yaw: 0 },
  ],
  gallery: [
    { kind: 'bench', x: 96.5, z: -13.4, yaw: 0 },
    { kind: 'bench', x: 106.5, z: -13.4, yaw: 0 },
    { kind: 'snakePlant', x: 110.85, z: -8.65, yaw: 1.2 },
  ],
  future: [],
});

/** The clearances a placement keeps, metres, beyond the item's own footprint. */
export const CLEARANCE = Object.freeze({
  /** Round an operate point: the visitor's capsule (0.32) and room to step back. */
  operate: 0.9,
  /** Round a dock camera, in plan: its 0.2 m probe and some air. */
  dock: 0.6,
  /** Either side of a walking line: the capsule and a shoulder's width. */
  walk: 0.6,
  /** How far each side of the wall a doorway's keep-clear box reaches. */
  doorway: 1.4,
});

/** The item's footprint as a plan rectangle: centre, half sizes and the yaw. */
export function footprintOf(item) {
  const f = FOOTPRINTS[item.kind];
  if (!f) throw new Error(`Dressing: unknown kind "${item.kind}"`);
  return { x: item.x, z: item.z, hw: (item.w ?? f.w) / 2, hd: (item.d ?? f.d) / 2, yaw: item.yaw ?? 0 };
}

/**
 * Distance in plan from point (px, pz) to an oriented rectangle (0 inside).
 * The rectangle's own x axis is (cos yaw, -sin yaw) in (x, z), the way an
 * Object3D turned by `yaw` about +y carries its local x.
 */
export function distanceToRect(rect, px, pz) {
  const dx = px - rect.x;
  const dz = pz - rect.z;
  const c = Math.cos(rect.yaw);
  const s = Math.sin(rect.yaw);
  const ox = Math.max(0, Math.abs(dx * c - dz * s) - rect.hw);
  const oz = Math.max(0, Math.abs(dx * s + dz * c) - rect.hd);
  return Math.hypot(ox, oz);
}

/** Distance in plan from the segment a-b to the rectangle, sampled every 5 cm. */
export function segmentToRect(rect, a, b) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.05));
  let best = Infinity;
  for (let i = 0; i <= n; i += 1) {
    const t = i / n;
    best = Math.min(best, distanceToRect(rect, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
  }
  return best;
}

/** The plan corners of a rectangle from `footprintOf`. */
function cornersOf(rect) {
  const c = Math.cos(rect.yaw);
  const s = Math.sin(rect.yaw);
  const out = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * rect.hw;
      const lz = sz * rect.hd;
      out.push({ x: rect.x + lx * c + lz * s, z: rect.z - lx * s + lz * c });
    }
  }
  return out;
}

/**
 * Every doorway of a room (RoomBuilder's `group.userData.room`) as
 * `{ centre, inward, width, y }` in world plan coordinates: the openings that
 * are neither niche mouths nor a whole wall. `inward` points into the room.
 */
export function doorwaysOf({ size, position, openings = [] }) {
  const out = [];
  for (const o of openings) {
    if (o.niche) continue;
    const alongX = o.wall === 'north' || o.wall === 'south';
    const length = alongX ? size.x : size.z;
    if (o.width >= length - 1e-6) continue;
    const a = o.offset + o.width / 2 - length / 2;
    const sign = { north: -1, south: 1, west: -1, east: 1 }[o.wall];
    const across = ((alongX ? size.z : size.x) / 2) * sign;
    out.push({
      centre: alongX ? { x: position.x + a, z: position.z + across } : { x: position.x + across, z: position.z + a },
      inward: alongX ? { x: 0, z: -sign } : { x: -sign, z: 0 },
      width: o.width,
      y: position.y ?? 0,
    });
  }
  return out;
}

/** The points of an exhibit that placement must respect. */
export const exhibitPoints = (e) => ({
  id: e.id, operate: e.operatePosition, dock: e.dockPosition, look: e.dockLookAt,
});

/**
 * Every way `items` get in a visitor's way, as `{ item, reason, distance }`;
 * an empty list means the dressing is clear. Plan checks, each on the floor
 * the item stands on:
 * - CLEARANCE.operate round every operate point, CLEARANCE.dock round every
 *   dock camera, and nothing tall enough under a dock camera's sightline;
 * - nothing inside a doorway's keep-clear box (the opening's width, reaching
 *   CLEARANCE.doorway into the rooms either side);
 * - CLEARANCE.walk either side of every walking line: doorway to doorway, and
 *   every doorway to every operate point.
 *
 * @param {object} args
 * @param {object[]} args.items  DRESSING entries
 * @param {object[]} [args.exhibits]  `exhibitPoints` of the room's exhibits
 * @param {object[]} [args.doorways]  from `doorwaysOf`
 */
export function placementViolations({ items, exhibits = [], doorways = [] }) {
  const out = [];
  const flag = (item, reason, distance) => out.push({ item, reason, distance: +distance.toFixed(3) });
  const lines = [];
  for (let i = 0; i < doorways.length; i += 1) {
    for (let j = i + 1; j < doorways.length; j += 1) {
      if (doorways[i].y === doorways[j].y) lines.push({ name: `door ${i} to door ${j}`, a: doorways[i].centre, b: doorways[j].centre, y: doorways[i].y });
    }
    for (const e of exhibits) lines.push({ name: `door ${i} to ${e.id}`, a: doorways[i].centre, b: e.operate, y: e.operate.y ?? 0 });
  }
  const sameLevel = (a, b) => Math.abs(a - b) < 1;
  for (const item of items) {
    const rect = footprintOf(item);
    const level = item.y ?? 0;
    const height = FOOTPRINTS[item.kind].h;
    for (const e of exhibits) {
      if (!sameLevel(e.operate.y ?? 0, level)) continue;
      const toOperate = distanceToRect(rect, e.operate.x, e.operate.z);
      if (toOperate < CLEARANCE.operate) flag(item, `${e.id} operate point`, toOperate);
      const toDock = distanceToRect(rect, e.dock.x, e.dock.z);
      if (toDock < CLEARANCE.dock) flag(item, `${e.id} dock camera`, toDock);
      if (e.look && level + height > Math.min(e.dock.y, e.look.y) - 0.2) {
        const sight = segmentToRect(rect, e.dock, e.look);
        if (sight < 0.1) flag(item, `${e.id} dock sightline`, sight);
      }
    }
    for (const [i, d] of doorways.entries()) {
      if (!sameLevel(d.y, level)) continue;
      const half = d.width / 2;
      const box = {
        x: d.centre.x,
        z: d.centre.z,
        yaw: 0,
        hw: d.inward.x === 0 ? half : CLEARANCE.doorway,
        hd: d.inward.x === 0 ? CLEARANCE.doorway : half,
      };
      const overlaps = cornersOf(rect).some((p) => distanceToRect(box, p.x, p.z) === 0)
        || cornersOf(box).some((p) => distanceToRect(rect, p.x, p.z) === 0)
        || distanceToRect(rect, d.centre.x, d.centre.z) === 0;
      if (overlaps) flag(item, `doorway ${i}`, 0);
    }
    for (const line of lines) {
      if (!sameLevel(line.y, level)) continue;
      const dist = segmentToRect(rect, line.a, line.b);
      if (dist < CLEARANCE.walk) flag(item, `walking line ${line.name}`, dist);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Track and spot heads
// ---------------------------------------------------------------------------

/** Track and spot head dimensions, metres, built from the kit in black steel. */
export const TRACK = Object.freeze({
  width: 0.036,
  height: 0.032,
  /** From the ceiling plane down to the head's pivot. */
  drop: 0.16,
  /** The can: radius and length, the lens at its front. */
  canRadius: 0.036,
  canLength: 0.15,
  /** How far a room track stops short of the end walls. */
  endMargin: 0.9,
  /** Unlit heads on a room track, about this far apart. */
  pitch: 2.4,
});

/** Every spot's colour once it hangs on a track: warm, about 3300 K (BRIEF.md, Light). */
export const SPOT_WARM = PALETTE.lightSlot;

const UP = new THREE.Vector3(0, 1, 0);
/** The undersides a head can hang from: a ceiling, a skylight's frame, a niche's soffit. */
const MOUNTS = new Set(['roomCeiling', 'roomGlazing', 'alcoveShell']);
/** What a head must see its target past. */
const BLOCKERS = new Set(['roomWalls', 'alcoveShell', 'roomCeiling']);
/** The skylight glass stands this far above the frame a track hangs from (RoomBuilder.SKYLIGHT). */
const GLASS_LIFT = 0.22;

/**
 * Where a spot can hang: walking in plan from its own position toward its
 * target, the first point under a ceiling (a room's, a skylight's frame or a
 * niche's soffit) from which the target is in clear sight. Null if none.
 */
function findMount(meshes, blockers, light) {
  const from = light.getWorldPosition(new THREE.Vector3());
  const target = light.target.getWorldPosition(new THREE.Vector3());
  const ray = new THREE.Raycaster();
  const probe = new THREE.Vector3();
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10;
    probe.set(from.x + (target.x - from.x) * t, target.y + 0.05, from.z + (target.z - from.z) * t);
    ray.set(probe, UP);
    ray.far = 20;
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) continue;
    const ceiling = hit.object.name === 'roomGlazing' ? hit.point.y - GLASS_LIFT : hit.point.y;
    const pivot = new THREE.Vector3(probe.x, ceiling - TRACK.drop, probe.z);
    const dir = target.clone().sub(pivot);
    const length = dir.length();
    if (length < 0.5) continue;
    dir.normalize();
    const lens = pivot.clone().addScaledVector(dir, TRACK.canLength / 2);
    ray.set(lens, dir);
    ray.far = Math.max(0.01, length - 0.3);
    if (ray.intersectObjects(blockers, false).length > 0) continue;
    return { ceiling, pivot, dir, lens, surface: hit.object };
  }
  return null;
}

/** The world x run of a track under `surface` through x, inside its walls. */
function trackRun(surface, x) {
  const box = new THREE.Box3().setFromObject(surface);
  // A niche's shell is 0.25 thick each side; a room's ceiling spans to the walls' centrelines.
  const inset = surface.name === 'alcoveShell' ? 0.45 : TRACK.endMargin;
  const from = box.min.x + inset;
  const to = box.max.x - inset;
  if (!(to - from > 0.3)) return { from: x - 0.3, to: x + 0.3 };
  return { from: Math.min(from, x - 0.15), to: Math.max(to, x + 0.15) };
}

/** World-space parts, baked and merged by finish: one steel mesh and one lens mesh per wing. */
class Bake {
  constructor() {
    this.steel = [];
    this.lens = [];
  }

  /** A kit geometry drawn with `matrix`, copied out (and its cache reference given back). */
  add(list, geometry, matrix) {
    const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()).applyMatrix4(matrix);
    for (const name of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    }
    list.push(g);
    releaseGeometry(geometry);
  }

  /** A spot head at `pivot` aimed along `dir`: adapter, stem, knuckle, can, cooling ring and lens. */
  head(pivot, dir, ceiling) {
    const m = new THREE.Matrix4();
    const under = ceiling - TRACK.height;
    this.add(this.steel, roundedBox(0.05, 0.022, 0.044, 0.004), m.makeTranslation(pivot.x, under - 0.011, pivot.z));
    this.add(this.steel, tube(0.007, under - pivot.y), m.makeTranslation(pivot.x, pivot.y, pivot.z));
    this.add(this.steel, roundedBox(0.03, 0.03, 0.03, 0.008), m.makeTranslation(pivot.x, pivot.y, pivot.z));
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
    const one = new THREE.Vector3(1, 1, 1);
    const back = pivot.clone().addScaledVector(dir, -TRACK.canLength / 2);
    const can = new THREE.Matrix4().compose(back, q, one);
    this.add(this.steel, tube(TRACK.canRadius, TRACK.canLength), can);
    this.add(this.steel, tube(TRACK.canRadius + 0.004, 0.018), can);
    const front = pivot.clone().addScaledVector(dir, TRACK.canLength / 2 - 0.004);
    this.add(this.lens, discPlate(TRACK.canRadius - 0.006, 0.003), new THREE.Matrix4().compose(front, q, one));
  }

  track(from, to, z, ceiling) {
    this.add(this.steel, roundedBox(to - from, TRACK.height, TRACK.width, 0.004),
      new THREE.Matrix4().makeTranslation((from + to) / 2, ceiling - TRACK.height / 2, z));
  }

  meshes(materials) {
    const out = [];
    for (const [list, material, name] of [[this.steel, 'blackSteel', 'trackSteel'], [this.lens, 'lightSlot', 'trackLenses']]) {
      if (!list.length) continue;
      const geometry = mergeGeometries(list);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(geometry, materials.get(material));
      mesh.name = name;
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    return out;
  }
}

/**
 * Hangs every SpotLight in the sector on a track head, and builds the tracks.
 *
 * Each spot keeps its target and moves to the lens of a head hung from the
 * ceiling above it (or from the soffit of the niche it lights). Being further
 * from its target, it is compensated so the pool on the exhibit is the one the
 * presenter tuned: intensity by (new / old distance) ^ decay, the cone narrowed
 * so the pool keeps its width, the range lengthened by the same move. Its
 * colour turns warm (SPOT_WARM). A room track also carries unlit heads about
 * TRACK.pitch apart, aimed at the nearer wall, so it reads as a gallery's track
 * rather than a single fixture.
 *
 * @returns {THREE.Group|null} the tracks, added to the sector
 */
export function mountSpots(sector, materials) {
  sector.group.updateMatrixWorld(true);
  const meshes = [];
  const blockers = [];
  const lights = [];
  sector.group.traverse((o) => {
    if (o.isSpotLight) lights.push(o);
    if (!o.isMesh) return;
    if (MOUNTS.has(o.name)) meshes.push(o);
    if (BLOCKERS.has(o.name)) blockers.push(o);
  });
  if (!lights.length || !meshes.length) return null;

  const bake = new Bake();
  const tracks = new Map();
  for (const light of lights) {
    const mount = findMount(meshes, blockers, light);
    if (!mount) continue;
    const target = light.target.getWorldPosition(new THREE.Vector3());
    const before = light.getWorldPosition(new THREE.Vector3()).distanceTo(target);
    const after = mount.lens.distanceTo(target);
    light.position.copy(light.parent.worldToLocal(mount.lens.clone()));
    light.intensity *= (after / before) ** (light.decay || 0);
    if (light.distance > 0) light.distance += after - before;
    light.angle = Math.atan(Math.tan(light.angle) * (before / after));
    light.color.set(SPOT_WARM);
    light.updateMatrixWorld();
    bake.head(mount.pivot, mount.dir, mount.ceiling);

    const key = `${mount.surface.uuid}:${mount.pivot.z.toFixed(1)}`;
    if (!tracks.has(key)) tracks.set(key, { surface: mount.surface, z: mount.pivot.z, ceiling: mount.ceiling, heads: [] });
    tracks.get(key).heads.push(mount.pivot.x);
  }

  for (const { surface, z, ceiling, heads } of tracks.values()) {
    const { from, to } = trackRun(surface, heads[0]);
    bake.track(from, to, z, ceiling);
    if (surface.name === 'alcoveShell') continue;
    const box = new THREE.Box3().setFromObject(surface);
    const wallZ = Math.abs(z - box.min.z) < Math.abs(z - box.max.z) ? box.min.z : box.max.z;
    const count = Math.max(1, Math.round((to - from) / TRACK.pitch));
    for (let i = 0; i <= count; i += 1) {
      const hx = from + 0.3 + ((to - from - 0.6) * i) / count;
      if (heads.some((h) => Math.abs(h - hx) < 1.2)) continue;
      const pivot = new THREE.Vector3(hx, ceiling - TRACK.drop, z);
      const aim = new THREE.Vector3(hx, Math.min(1.8, ceiling - 1.5), wallZ).sub(pivot).normalize();
      bake.head(pivot, aim, ceiling);
    }
  }

  const group = new THREE.Group();
  group.name = 'tracks';
  for (const mesh of bake.meshes(materials)) group.add(mesh);
  sector.add(group);
  return group;
}

// ---------------------------------------------------------------------------
// Furniture
// ---------------------------------------------------------------------------

/**
 * The reception desk, from the kit: walnut casework on a toe-kick with an oak
 * counter on its shadow gap and one brass rule, and behind it, inside the same
 * footprint, a graphite work surface on black-steel legs.
 */
function buildDesk(materials) {
  const { w, d, h } = FOOTPRINTS.desk;
  const counter = 0.8;
  const front = d / 2 - counter / 2;
  const group = new THREE.Group();
  group.name = 'receptionDesk';
  const body = plinth(materials, { width: w - 0.06, depth: counter - 0.08, height: h - 0.04 });
  body.position.z = front;
  const top = deckTop(materials, { width: w, depth: counter, thickness: 0.036, material: 'oakFloor' });
  top.position.set(0, h - 0.04, front);
  const rule = new THREE.Mesh(roundedBox(w - 0.3, 0.012, 0.006, 0.002), materials.get('brass'));
  rule.name = 'rule';
  rule.position.set(0, h - 0.16, front + (counter - 0.08) / 2 + 0.003);
  const workDepth = d - counter;
  const workZ = -d / 2 + workDepth / 2;
  const work = deckTop(materials, { width: w - 0.4, depth: workDepth, thickness: 0.03, material: 'graphite' });
  work.position.set(0, 0.74, workZ);
  group.add(body, top, rule, work);
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(roundedBox(0.04, 0.74, workDepth - 0.04, 0.004), materials.get('blackSteel'));
    leg.position.set(s * ((w - 0.5) / 2), 0.37, workZ);
    leg.castShadow = true;
    group.add(leg);
  }
  return group;
}

/** A stanchion run along +x: posts at both ends and the middle, a graphite belt between. */
function buildStanchions(materials, length) {
  const group = new THREE.Group();
  group.name = 'stanchions';
  const height = FOOTPRINTS.stanchions.h;
  for (const x of [-length / 2, 0, length / 2]) {
    const base = basePlate(materials, { radius: 0.16 });
    const post = stem(materials, { length: height - KIT.base.thickness });
    post.position.y = KIT.base.thickness;
    const cap = new THREE.Mesh(roundedBox(0.05, 0.03, 0.05, 0.01), materials.get('brushedSteel'));
    cap.position.y = height + 0.01;
    for (const part of [base, post, cap]) {
      part.position.x = x;
      group.add(part);
    }
  }
  const belt = new THREE.Mesh(roundedBox(length - 0.04, 0.05, 0.006, 0.002), materials.get('graphite'));
  belt.position.y = height - 0.06;
  belt.castShadow = true;
  group.add(belt);
  return group;
}

async function buildItem(item, { materials, models }) {
  switch (item.kind) {
    case 'desk': return buildDesk(materials);
    case 'stanchions': return buildStanchions(materials, item.w ?? FOOTPRINTS.stanchions.w);
    case 'bench': return models ? models.instance('bench', { fit: { width: FOOTPRINTS.bench.w } }) : null;
    case 'snakePlant': return models ? models.instance('snakePlant', { fit: { height: FOOTPRINTS.snakePlant.h } }) : null;
    default: return null;
  }
}

/**
 * Dresses one built wing: hangs its spots on tracks, then places its furniture,
 * each piece with a PROP-group collider (the visitor stops at it; the camera's
 * casts pass it, as with the controls monolith).
 *
 * @param {object} args
 * @param {import('../Sector.js').Sector} args.sector
 * @param {object} args.ctx  the wings' ctx: materials, physics, and models when loaded
 * @returns {Promise<object[]>} the placements built
 */
export async function dressSector({ sector, ctx }) {
  const materials = ctx?.materials;
  if (!materials || !sector?.group) return [];
  mountSpots(sector, materials);

  const items = DRESSING[sector.id] ?? [];
  if (!items.length) return [];
  const doorways = [];
  sector.group.traverse((o) => { if (o.userData?.room) doorways.push(...doorwaysOf(o.userData.room)); });
  const violations = placementViolations({ items, exhibits: sector.exhibits.map(exhibitPoints), doorways });
  const blocked = new Set(violations.map((v) => v.item));
  for (const v of violations) console.warn(`Dressing: ${v.item.kind} at (${v.item.x}, ${v.item.z}) left out, too near ${v.reason}`);

  const group = new THREE.Group();
  group.name = 'dressing';
  const placed = [];
  for (const item of items) {
    if (blocked.has(item)) continue;
    let object = null;
    try {
      object = await buildItem(item, { materials, models: ctx.models });
    } catch (error) {
      console.warn(`Dressing: ${item.kind} could not be built`, error);
    }
    if (!object) continue;
    object.position.set(item.x, item.y ?? 0, item.z);
    object.rotation.y = item.yaw ?? 0;
    group.add(object);
    const f = FOOTPRINTS[item.kind];
    ctx.physics?.addStaticCuboid?.({
      size: { x: item.w ?? f.w, y: f.h, z: f.d },
      position: { x: item.x, y: (item.y ?? 0) + f.h / 2, z: item.z },
      rotationY: item.yaw ?? 0,
      groups: PROP_GROUPS,
    });
    placed.push(item);
  }
  sector.add(group);
  return placed;
}
