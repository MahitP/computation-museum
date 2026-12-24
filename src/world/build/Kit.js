import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { projectBoxUVs } from './BoxUV.js';

/**
 * The geometry kit: the parts a professional exhibition fit-out is made of,
 * so no object in the museum is an unbevelled box in a flat colour again
 * (BRIEF.md, "the five tells"). Read DOCS/KIT.md first.
 *
 * Units are metres and radians throughout. Every size is an outer size: a
 * `roundedBox(0.4, 0.1, 0.2)` measures exactly 0.4 x 0.1 x 0.2, bevels
 * included, so footprints and clearances computed from the numbers hold.
 *
 * ## Two layers
 *
 * - **Geometry** (`roundedBox`, `chamferedSlab`, `roundedPanel`, `tube`,
 *   `discPlate`, `standoff`, `frame`, `keyCap`, `knob`, `lever`,
 *   `pushButton`): a BufferGeometry, cached by its parameters, so a hundred
 *   key caps of one size share one buffer. Every one carries world-metre UVs
 *   (`metricUVs`), so a tiling material from the library (walnut, oakFloor,
 *   brushedSteel...) shows its texture life-size on it with `materials.get`.
 * - **Parts** (`plinth`, `consoleBody`, `deckTop`, `engageStrip`, `screen`,
 *   `stem`, `basePlate`, `standoffs`): meshes or groups wearing library
 *   materials, with shadow flags set: casework casts and receives; small
 *   hardware only receives, since a 15 mm knob's shadow is not worth a draw
 *   call in the shadow pass.
 *
 * ## Ownership
 *
 * Cached geometry is shared, so it is reference-counted: every call to a
 * geometry function, directly or through a part, takes one reference, and
 * `releaseGeometry` / `disposePart` give it back; the last release disposes
 * it and drops it from the cache. Materials belong to the MaterialLibrary and
 * are never disposed here. A sector's teardown sweep that disposes a shared
 * geometry outright is harmless: three uploads it again if another sector
 * still draws it.
 */

/** The kit's design tokens, in metres. KIT.md lists where each is used. */
export const KIT = Object.freeze({
  radius: Object.freeze({
    /** Hardware: knobs, buttons, key caps, stand-off heads. */
    small: 0.003,
    /** Signage: sign bodies, frames, lectern faces. */
    sign: 0.006,
    /** Casework: plinth bodies, console bodies, deck tops. */
    casework: 0.015,
  }),
  /** The shadow gap between a deck top and its body, and under a sign face. */
  gap: 0.004,
  /** Recessed toe-kick under a plinth: its height, and how far it is set in. */
  toeKick: Object.freeze({ height: 0.07, inset: 0.03 }),
  /** A sign or lectern stem: round, 38 mm. */
  stem: Object.freeze({ radius: 0.019 }),
  /** A weighted base plate: 12 mm steel. */
  base: Object.freeze({ thickness: 0.012, radius: 0.2 }),
  /** Wall stand-offs: 12 mm brushed steel, 18 mm off the wall. */
  standoff: Object.freeze({ radius: 0.006, length: 0.018 }),
  /** Screen bezel width and how far the glass sits behind its front. */
  bezel: Object.freeze({ width: 0.018, inset: 0.004 }),
  /** Curve segments for radii: enough that a 15 mm round reads smooth at a metre. */
  segments: 3,
});

// ---------------------------------------------------------------------------
// UVs and the cache
// ---------------------------------------------------------------------------

/**
 * Gives `geometry` world-metre UVs in its own frame (BoxUV.projectBoxUVs, by
 * each vertex's normal: plan on the top and bottom, elevation on the sides), so
 * a tiling material's per-metre repeat is life-size on it. Returns it.
 */
export function metricUVs(geometry) {
  const uv = projectBoxUVs(geometry.getAttribute('position').array, geometry.getAttribute('normal').array);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

const CACHE = new Map();

/** Number of distinct geometries the kit holds right now (for tests and the telemetry). */
export function kitCacheSize() { return CACHE.size; }

/** The cached geometry for `key`, made by `make` the first time; one reference taken. */
function cached(key, make) {
  let entry = CACHE.get(key);
  if (!entry) {
    const geometry = metricUVs(make());
    geometry.computeBoundingBox();
    geometry.userData.kit = key;
    entry = { geometry, refs: 0 };
    CACHE.set(key, entry);
  }
  entry.refs += 1;
  return entry.geometry;
}

const keyOf = (name, ...params) => `${name}:${params.map((p) => (typeof p === 'number' ? +p.toFixed(6) : p)).join(',')}`;

/**
 * Gives back one reference to a kit geometry. The last one disposes it and
 * drops it from the cache. A geometry the kit did not make is ignored.
 * Returns true when the geometry was disposed.
 */
export function releaseGeometry(geometry) {
  const key = geometry?.userData?.kit;
  const entry = key && CACHE.get(key);
  if (!entry || entry.geometry !== geometry) return false;
  entry.refs -= 1;
  if (entry.refs > 0) return false;
  CACHE.delete(key);
  geometry.dispose();
  return true;
}

/**
 * Releases every kit geometry under `root` (one reference per mesh that wears
 * it). Materials are the library's and are left alone; text and other
 * geometry are the caller's. Safe to call twice: a mesh is released once.
 */
export function disposePart(root) {
  root?.traverse?.((node) => {
    if (!node.isMesh || node.userData.kitReleased) return;
    if (node.geometry?.userData?.kit) {
      node.userData.kitReleased = true;
      releaseGeometry(node.geometry);
    }
  });
}

/** Centres a geometry's bounding box on the origin, or puts its base on y = 0. */
function place(geometry, { base = false } = {}) {
  geometry.computeBoundingBox();
  const c = geometry.boundingBox.getCenter(new THREE.Vector3());
  geometry.translate(-c.x, base ? -geometry.boundingBox.min.y : -c.y, -c.z);
  return geometry;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

/**
 * A box with every edge and corner rounded: the default for anything solid.
 * Centred on the origin. `radius` is clamped to half the smallest side.
 */
export function roundedBox(width, height, depth, radius = KIT.radius.small, segments = KIT.segments) {
  return cached(keyOf('roundedBox', width, height, depth, radius, segments),
    () => new RoundedBoxGeometry(width, height, depth, segments, radius));
}

/** A rounded rectangle `width` x `height` with corner radius `r`, centred, as a Shape (or a Path for a hole). */
function roundedRectPath(width, height, r, path = new THREE.Shape()) {
  const x = -width / 2;
  const y = -height / 2;
  const radius = Math.max(0, Math.min(r, width / 2, height / 2));
  path.moveTo(x + radius, y);
  path.lineTo(x + width - radius, y);
  if (radius) path.absarc(x + width - radius, y + radius, radius, -Math.PI / 2, 0, false);
  path.lineTo(x + width, y + height - radius);
  if (radius) path.absarc(x + width - radius, y + height - radius, radius, 0, Math.PI / 2, false);
  path.lineTo(x + radius, y + height);
  if (radius) path.absarc(x + radius, y + height - radius, radius, Math.PI / 2, Math.PI, false);
  path.lineTo(x, y + radius);
  if (radius) path.absarc(x + radius, y + radius, radius, Math.PI, Math.PI * 1.5, false);
  return path;
}

/**
 * Extrudes `shape` along +z with an edge bevel of `bevel` (both size and
 * thickness), so the outer size is the shape's plus `2 * bevel` across and
 * `depth` deep. Centred.
 */
function extrudeBevelled(shape, depth, bevel, segments) {
  const core = Math.max(1e-4, depth - bevel * 2);
  return place(new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: segments,
    curveSegments: 6,
  }));
}

/**
 * A panel: a rounded rectangle `width` x `height` (corner radius `corner`),
 * `depth` thick along z, its front and back edges rounded by `edge`. A sign
 * face, a lectern top, a wall plate. Centred, face toward +z.
 */
export function roundedPanel(width, height, depth, corner = KIT.radius.sign, edge = Math.min(KIT.radius.small, depth / 3)) {
  return cached(keyOf('roundedPanel', width, height, depth, corner, edge), () => {
    const e = Math.min(edge, depth / 2 - 1e-4);
    const shape = roundedRectPath(width - e * 2, height - e * 2, Math.max(0, corner - e));
    return extrudeBevelled(shape, depth, e, KIT.segments);
  });
}

/**
 * A slab `width` x `height` x `depth` (y is thickness) with a 45-degree
 * chamfer of `chamfer` on its top and bottom edges: a shelf, a tread, a deck.
 * Centred.
 */
export function chamferedSlab(width, height, depth, chamfer = 0.003) {
  return cached(keyOf('chamferedSlab', width, height, depth, chamfer), () => {
    const c = Math.min(chamfer, height / 2 - 1e-4, width / 2, depth / 2);
    const shape = roundedRectPath(width - c * 2, depth - c * 2, 0);
    // Extruded along z, then laid flat so the thickness is y.
    return place(extrudeBevelled(shape, height, c, 1).rotateX(-Math.PI / 2));
  });
}

/**
 * A thin frame: the outer rounded rectangle `width` x `height` less an inner
 * one `border` in from it, `depth` deep along z, edges eased. A picture
 * frame, a screen bezel, a sign surround. Centred.
 */
export function frame(width, height, depth, border, corner = KIT.radius.sign) {
  return cached(keyOf('frame', width, height, depth, border, corner), () => {
    const e = Math.min(0.0015, depth / 3, border / 3);
    const shape = roundedRectPath(width - e * 2, height - e * 2, Math.max(0, corner - e));
    const inner = roundedRectPath(width - border * 2 + e * 2, height - border * 2 + e * 2,
      Math.max(0, corner - border + e), new THREE.Path());
    shape.holes.push(inner);
    return extrudeBevelled(shape, depth, e, 2);
  });
}

/** A round tube or stem, `radius`, `length` long along +y from y = 0. */
export function tube(radius, length, radialSegments = 24) {
  return cached(keyOf('tube', radius, length, radialSegments),
    () => new THREE.CylinderGeometry(radius, radius, length, radialSegments, 1).translate(0, length / 2, 0));
}

/** Lathe of a (radius, y) profile about +y, normals smoothed. */
function lathe(points, segments = 32) {
  const geometry = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * A round base plate, `radius`, `thickness` high from y = 0, its top edge
 * chamfered: the weighted foot of a lectern or a stanchion.
 */
export function discPlate(radius = KIT.base.radius, thickness = KIT.base.thickness) {
  return cached(keyOf('discPlate', radius, thickness), () => {
    const c = Math.min(0.003, thickness / 3);
    return lathe([[0, 0], [radius, 0], [radius, thickness - c], [radius - c, thickness], [0, thickness]], 48);
  });
}

/**
 * A wall stand-off: a barrel `radius` and `length`, along +z from z = 0 (the
 * wall), with an eased cap. What a plaque hangs on, 15-20 mm off the wall.
 */
export function standoff(radius = KIT.standoff.radius, length = KIT.standoff.length) {
  return cached(keyOf('standoff', radius, length), () => {
    const c = Math.min(0.0015, radius / 3);
    return lathe([[0, 0], [radius, 0], [radius, length - c], [radius - c, length], [0, length]], 20)
      .rotateX(Math.PI / 2);
  });
}

/**
 * A key cap: `width` x `height` x `depth` (height is its travel, y), every
 * edge rounded by `radius`, its top dished `dish` deep in a cylindrical
 * scoop across x, the way a real key is. Base on y = 0. The outer size is
 * exact: the dish only lowers the middle of the top.
 */
export function keyCap(width, depth, height, { radius = KIT.radius.small, dish = 0.0015 } = {}) {
  return cached(keyOf('keyCap', width, depth, height, radius, dish), () => {
    // A rounded box's top is one flat quad; split it fine enough to bend.
    const geometry = new TessellateModifier(Math.min(width, depth) / 8, 6)
      .modify(new RoundedBoxGeometry(width, height, depth, KIT.segments, radius));
    const pos = geometry.getAttribute('position');
    const nrm = geometry.getAttribute('normal');
    const flat = width / 2 - radius;
    const n = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      if (y < height / 2 - 1e-6 || Math.abs(x) >= flat) continue;
      // y = top - dish (1 - (x / flat)^2), and its normal, so the scoop shades.
      pos.setY(i, y - dish * (1 - (x / flat) ** 2));
      n.set(-2 * dish * x / (flat * flat), 1, 0).normalize();
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
    return place(geometry, { base: true });
  });
}

/**
 * A control knob: `radius`, `height` from y = 0, its skirt knurled (fine
 * ridges every other segment, 0.4 mm deep) and stepped in to a smaller cap
 * ring with a chamfered top. Never a bare cylinder.
 */
export function knob(radius, height, { knurl = true, segments = 48 } = {}) {
  return cached(keyOf('knob', radius, height, knurl, segments), () => {
    const cap = radius * 0.86;
    const c = Math.min(0.002, height / 6);
    const skirt = height * 0.72;
    const points = [
      [0, 0], [radius - c, 0], [radius, c], [radius, skirt], [cap, skirt + 0.0005],
      [cap, height - c], [cap - c, height], [0, height],
    ];
    const geometry = lathe(points, segments);
    if (knurl) {
      // Lathe vertices run segment by segment, profile point by point.
      const pos = geometry.getAttribute('position');
      const perSegment = points.length;
      for (let i = 0; i < pos.count; i += 1) {
        const seg = Math.floor(i / perSegment);
        const j = i % perSegment;
        if (seg % 2 === 0 || (j !== 2 && j !== 3)) continue;
        const k = 1 - 0.0004 / radius;
        pos.setXYZ(i, pos.getX(i) * k, pos.getY(i), pos.getZ(i) * k);
      }
      geometry.computeVertexNormals();
    }
    return geometry;
  });
}

/**
 * A lever: a round shaft `length` along +y from y = 0, `radius`, with a ball
 * grip of `ball` radius on its end. Pivot at the origin.
 */
export function lever(length, { radius = 0.005, ball = 0.014 } = {}) {
  return cached(keyOf('lever', length, radius, ball), () => {
    const shaft = new THREE.CylinderGeometry(radius, radius * 1.2, length, 16, 1).translate(0, length / 2, 0);
    const grip = new THREE.SphereGeometry(ball, 24, 16).translate(0, length, 0);
    const geometry = mergeGeometries([shaft, grip]);
    shaft.dispose();
    grip.dispose();
    return geometry;
  });
}

/**
 * A push button: a bezel ring `radius` across, and a domed cap 0.78 of it
 * standing proud, `height` overall from y = 0.
 */
export function pushButton(radius, height, { segments = 32 } = {}) {
  return cached(keyOf('pushButton', radius, height, segments), () => {
    const ring = height * 0.35;
    const cap = radius * 0.78;
    const c = Math.min(0.0012, ring / 3);
    const points = [[0, 0], [radius, 0], [radius, ring - c], [radius - c, ring], [cap + 0.0008, ring], [cap, ring + 0.0005]];
    const dome = height - ring;
    for (let i = 0; i <= 6; i += 1) {
      const a = (i / 6) * (Math.PI / 2);
      points.push([cap * Math.cos(a), ring + dome * 0.35 + dome * 0.65 * Math.sin(a)]);
    }
    return lathe(points, segments);
  });
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function mesh(geometry, material, { name, cast = false, receive = true } = {}) {
  const m = new THREE.Mesh(geometry, material);
  if (name) m.name = name;
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

const CASEWORK = { cast: true, receive: true };

/**
 * A plinth: a casework body on a recessed black toe-kick. `width` x `height`
 * x `depth` outer, base on y = 0, the toe-kick `toeKick` high and set in
 * `inset` on every side. The body takes `material` (walnut by default; cast
 * concrete is the other), edges radiused by `radius`.
 *
 * Returns a Group named 'plinth' whose solid bounds are exactly the outer
 * size, so tagging it `userData.footprint = true` gives Exhibit.footprints
 * the right box.
 */
export function plinth(materials, {
  width, depth, height, toeKick = KIT.toeKick.height, inset = KIT.toeKick.inset,
  radius = KIT.radius.casework, material = 'walnut',
}) {
  const group = new THREE.Group();
  group.name = 'plinth';
  const kick = mesh(
    roundedBox(width - inset * 2, toeKick, depth - inset * 2, 0.002),
    materials.get('shadowGap'), { name: 'toeKick', receive: true },
  );
  kick.position.y = toeKick / 2;
  const bodyHeight = height - toeKick;
  const body = mesh(roundedBox(width, bodyHeight, depth, radius), materials.get(material), { name: 'plinthBody', ...CASEWORK });
  body.position.y = toeKick + bodyHeight / 2;
  group.add(kick, body);
  group.userData.top = height;
  return group;
}

/**
 * A console body: casework whose top rakes from `backHeight` down to
 * `frontHeight` toward the visitor (+z), `width` across and `depth` deep,
 * every edge radiused. Base on y = 0, centred in x and z. For a desk console;
 * a level body is a `plinth`.
 */
export function consoleBody(materials, {
  width, depth, frontHeight, backHeight, radius = KIT.radius.casework, material = 'walnut',
}) {
  const key = keyOf('consoleBody', width, depth, frontHeight, backHeight, radius);
  const geometry = cached(key, () => {
    const r = Math.min(radius, width / 4, depth / 4, frontHeight / 4);
    // The side profile in (z, y), inset by the bevel, extruded across x.
    const d = depth / 2 - r;
    const profile = new THREE.Shape();
    profile.moveTo(-d, r);
    profile.lineTo(d, r);
    profile.lineTo(d, frontHeight - r);
    profile.lineTo(-d, backHeight - r);
    profile.lineTo(-d, r);
    const g = new THREE.ExtrudeGeometry(profile, {
      depth: width - r * 2, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: KIT.segments, curveSegments: 4,
    });
    // Shape x is the body's z; extrusion z is the body's x.
    g.rotateY(-Math.PI / 2);
    place(g, { base: true });
    // Offsetting a raked edge by r lifts it by r / cos(rake), not r: scale the
    // fraction of a percent back so the outer size is the one asked for.
    const got = g.boundingBox.getSize(new THREE.Vector3());
    return g.scale(width / got.x, backHeight / got.y, depth / got.z);
  });
  return mesh(geometry, materials.get(material), { name: 'consoleBody', ...CASEWORK });
}

/**
 * A deck top on its shadow gap: a `thickness` slab `width` x `depth`
 * (graphite by default, or brushedSteel) standing `gap` above y = 0 on a
 * black spacer set 12 mm in, so the top reads as a separate machined plate.
 * Its top surface is at `gap + thickness`; `group.userData.top` says so.
 */
export function deckTop(materials, {
  width, depth, thickness = 0.02, gap = KIT.gap, material = 'graphite', radius = KIT.radius.small * 2,
}) {
  const group = new THREE.Group();
  group.name = 'deckTop';
  const spacer = mesh(roundedBox(width - 0.024, gap, depth - 0.024, 0.0005), materials.get('shadowGap'), { name: 'shadowGap' });
  spacer.position.y = gap / 2;
  const top = mesh(roundedBox(width, thickness, depth, radius), materials.get(material), { name: 'deck', ...CASEWORK });
  top.position.y = gap + thickness / 2;
  group.add(spacer, top);
  group.userData.top = gap + thickness;
  return group;
}

/**
 * The seat an engage plate is set into: a machined brass bezel `rim` wide
 * around a `width` x `height` opening, `depth` proud of the face it is
 * mounted on, over a black recess. Faces +z, centred, back on z = 0. Put the
 * EngagePlate's group at `group.userData.plateZ` and it sits flush inside the
 * bezel.
 */
export function engageStrip(materials, { width = 0.5, height = 0.1, rim = 0.008, depth = 0.008 } = {}) {
  const group = new THREE.Group();
  group.name = 'engageStrip';
  const outerW = width + rim * 2;
  const outerH = height + rim * 2;
  const bezel = mesh(frame(outerW, outerH, depth, rim, 0.004), materials.get('brass'), { name: 'engageBezel' });
  bezel.position.z = depth / 2;
  const recess = mesh(roundedBox(width + 0.002, height + 0.002, 0.002, 0.0005), materials.get('shadowGap'), { name: 'engageRecess' });
  recess.position.z = 0.001;
  group.add(bezel, recess);
  // The plate (PLATE_DEPTH 0.012, centred) with its face 1 mm behind the bezel's front.
  group.userData.plateZ = depth - 0.001 - 0.006;
  group.userData.size = { width: outerW, height: outerH, depth };
  return group;
}

/**
 * A screen: a `width` x `height` x `depth` body in `bodyMaterial` with a
 * `bezel` wide frame whose glass (the `screen` material) sits `inset` behind
 * the bezel's front. Faces +z, centred, back on z = -depth / 2.
 *
 * `group.userData.face` is an empty Object3D on the glass, a hair in front of
 * it: add text and readouts to it. `group.userData.glass` is the visible glass
 * size `{ width, height }`.
 */
export function screen(materials, {
  width, height, depth = 0.04, bezel = KIT.bezel.width, inset = KIT.bezel.inset,
  bodyMaterial = 'blackSteel', radius = KIT.radius.sign,
}) {
  const group = new THREE.Group();
  group.name = 'screen';
  const bodyDepth = depth - inset;
  const body = mesh(roundedBox(width, height, bodyDepth, radius), materials.get(bodyMaterial), { name: 'screenBody', ...CASEWORK });
  body.position.z = -depth / 2 + bodyDepth / 2;
  const ring = mesh(frame(width, height, inset + 0.001, bezel, radius), materials.get(bodyMaterial), { name: 'screenBezel' });
  ring.position.z = depth / 2 - (inset + 0.001) / 2;
  const glassW = width - bezel * 2;
  const glassH = height - bezel * 2;
  const glass = mesh(roundedPanel(glassW, glassH, 0.001, Math.max(0, radius - bezel), 0), materials.get('screen'), { name: 'screenGlass' });
  const glassZ = -depth / 2 + bodyDepth + 0.0005;
  glass.position.z = glassZ;
  const face = new THREE.Object3D();
  face.name = 'screenFace';
  face.position.z = glassZ + 0.0015;
  group.add(body, ring, glass, face);
  group.userData.face = face;
  group.userData.glass = { width: glassW, height: glassH };
  return group;
}

/** A round stem `length` tall from y = 0, black steel unless told. */
export function stem(materials, { length, radius = KIT.stem.radius, material = 'blackSteel' }) {
  return mesh(tube(radius, length), materials.get(material), { name: 'stem', cast: true });
}

/**
 * A weighted base plate on y = 0, black steel unless told: round (`radius`),
 * or, given `width` and `depth`, a rounded rectangle with plan corners of
 * `corner`. `thickness` high either way, edges eased.
 */
export function basePlate(materials, {
  radius = KIT.base.radius, thickness = KIT.base.thickness, width, depth, corner = 0.03, material = 'blackSteel',
} = {}) {
  if (!(width > 0 && depth > 0)) {
    return mesh(discPlate(radius, thickness), materials.get(material), { name: 'basePlate', cast: true });
  }
  const plate = mesh(roundedPanel(width, depth, thickness, corner, Math.min(0.002, thickness / 3)),
    materials.get(material), { name: 'basePlate', cast: true });
  plate.rotation.x = -Math.PI / 2;
  plate.position.y = thickness / 2;
  return plate;
}

/**
 * Four brushed stand-offs at the corners of a `width` x `height` plate, each
 * `margin` in from its edges, on the wall plane z = 0 and reaching +z. Mount
 * the plate at z = `group.userData.plateZ`.
 */
export function standoffs(materials, { width, height, margin = 0.04, radius = KIT.standoff.radius, length = KIT.standoff.length }) {
  const group = new THREE.Group();
  group.name = 'standoffs';
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const s = mesh(standoff(radius, length), materials.get('brushedSteel'), { name: 'standoff' });
      s.position.set(sx * (width / 2 - margin), sy * (height / 2 - margin), 0);
      group.add(s);
    }
  }
  group.userData.plateZ = length;
  return group;
}
