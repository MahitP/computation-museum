/**
 * Pure: where an exhibit's solid parts stand on the floor, and whether the
 * places a visitor or the dock camera is put are clear of them.
 *
 * An exhibit's footprints become static colliders (Exhibit.registerColliders),
 * and the character controller never depenetrates: a capsule placed inside a
 * collider stays inside it, and Safety would then checkpoint the buried pose.
 * So the two points the museum *puts* things at must be clear of every box:
 *  - `operatePosition`, where engaging stands the visitor (placeOnFloor);
 *  - `dockPosition`, where the dock camera is put.
 * This is the check, kept free of three.js so it can be tested on numbers
 * alone. Exhibit.footprintClearance supplies the boxes and the points.
 *
 * A box is `{ name, prop, size: {x, y, z}, position: {x, y, z}, rotationY }`:
 * full extents, its centre in world space, and a turn about +Y with three.js's
 * sign (a local point (lx, lz) lands at x = lx cos + lz sin, z = -lx sin +
 * lz cos), which is also what Physics.addStaticCuboid hands Rapier.
 *
 * A point is `{ name, x, y, z, r, height = 0 }`: a vertical column of radius
 * `r` from `y` up to `y + height`. The visitor's is the capsule standing on
 * the floor point; the camera's is its probe sphere.
 */

/** Pure: horizontal distance from (x, z) to a box's rectangle, 0 inside it. */
export function distanceToFootprint(x, z, box) {
  const dx = x - box.position.x;
  const dz = z - box.position.z;
  const c = Math.cos(box.rotationY ?? 0);
  const s = Math.sin(box.rotationY ?? 0);
  // Into the box's frame: the inverse of the rotation above.
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const ex = Math.max(0, Math.abs(lx) - box.size.x / 2);
  const ez = Math.max(0, Math.abs(lz) - box.size.z / 2);
  return Math.hypot(ex, ez);
}

/**
 * Pure: every (point, box) pair where the point's column comes within its
 * radius of the box, horizontally, while overlapping it vertically. A point
 * above a box's top (the dock camera over a low table) or wholly below its
 * bottom (under a deck) is clear however close it is in plan.
 *
 * @returns `[{ point, box, distance }]`, empty when everything is clear.
 */
export function clearanceViolations({ boxes = [], points = [] }) {
  const violations = [];
  for (const p of points) {
    const bottomOfPoint = p.y;
    const topOfPoint = p.y + (p.height ?? 0);
    for (const box of boxes) {
      const bottom = box.position.y - box.size.y / 2;
      const top = box.position.y + box.size.y / 2;
      if (!(bottomOfPoint < top && topOfPoint >= bottom)) continue;
      const distance = distanceToFootprint(p.x, p.z, box);
      if (distance < p.r) violations.push({ point: p.name, box: box.name, distance });
    }
  }
  return violations;
}
