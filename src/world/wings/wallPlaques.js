/**
 * Where a wing's plaque hangs on its entrance wall. Pure: no three.js.
 *
 * Six wings (Algorithms, Data Structures, Graphics, AI, Gallery, Future Experiments)
 * hang their plaque on the west wall they are entered through, just south of the
 * door, turned a quarter turn to face into the room plus a small toe-in towards the
 * visitor walking in (Foundations does the same on its south wall; see
 * `southWallPlaque`, below). Each placed it by hand, with the plate's centre 0.15 to 0.2 m
 * from the room boundary, and that was wrong two ways (audit-7):
 *
 *  - The toe-in pivots on the plate's centre, so it swings the door-side half of the
 *    plate back into the wall: (width / 2) * sin(toe), 0.159 m for a 1.7 m plate at
 *    0.06 pi. The Gallery's and Future Experiments' +x edges sat 13.4 cm inside the
 *    plaster, and every line of text lost its last 0.64 m to it; Algorithms was
 *    17.5 cm in.
 *  - The centre was measured from the room boundary, but the wall is centred on the
 *    boundary, so its inner face is half a wall thickness further in. The AI wing's
 *    plaque, at 58.15 against a boundary at 58.5, was behind its own wall altogether,
 *    facing the back of it from inside the Graphics threshold.
 *
 * So the centre is derived: the inner face, plus how far the rotated plate reaches
 * back towards it, plus a clearance.
 */

/** Half of RoomBuilder's WALL_THICKNESS (0.35): walls are centred on the boundary. */
export const WALL_HALF_THICKNESS = 0.175;
/** The toe-in every wing plaque uses, towards a visitor coming through the door. */
export const PLAQUE_TOE_IN = Math.PI * 0.06;
/** Plaque.js's plate depth. */
export const PLAQUE_DEPTH = 0.02;
/** The gap left between the plate's nearest corner and the plaster. */
export const WALL_CLEARANCE = 0.03;

/**
 * A plaque on a west wall, facing east into the room. `boundaryX` is the room's west
 * boundary (its `position.x - size.x / 2`), `z` and `y` the plate's centre, `width` the
 * plaque's. Returns the group's position and yaw.
 *
 * The yaw is pi/2 + toe. A plate point (lx, lz) then lands at
 * x = cx - lx sin(toe) + lz cos(toe), so the corner nearest the wall is at
 * cx - (width / 2) sin(toe) - (depth / 2) cos(toe), and the centre is put that far
 * plus the clearance in front of the inner face.
 */
export function westWallPlaque({
  boundaryX, z, y = 1.5, width, toe = PLAQUE_TOE_IN,
  depth = PLAQUE_DEPTH, clearance = WALL_CLEARANCE,
}) {
  const face = boundaryX + WALL_HALF_THICKNESS;
  const reach = (width / 2) * Math.abs(Math.sin(toe)) + (depth / 2) * Math.cos(toe);
  return { x: face + reach + clearance, y, z, rotationY: Math.PI / 2 + toe };
}

/**
 * A plaque on a south wall, facing north into the room, toed in towards +x. The
 * Foundations plaque is the one: entered from the atrium through its south wall, with
 * the plaque just west of the door.
 *
 * It was turned by the toe-in alone (yaw 0.06 pi), which leaves a Plaque's face, its
 * local +z, pointing south, into the wall 12.5 cm behind it: a visitor turning round
 * inside Foundations saw the back of the plate. Its yaw is now pi - toe, the same
 * quarter-turn-plus-twist the west-wall plaques use, a half turn round, and the centre
 * is derived the same way: a plate point (lx, lz) lands at
 * z = cz - lx sin(toe) - lz cos(toe), so the corner nearest the wall is
 * (width / 2) sin(toe) + (depth / 2) cos(toe) south of the centre.
 */
export function southWallPlaque({
  boundaryZ, x, y = 1.5, width, toe = PLAQUE_TOE_IN,
  depth = PLAQUE_DEPTH, clearance = WALL_CLEARANCE,
}) {
  const face = boundaryZ - WALL_HALF_THICKNESS;
  const reach = (width / 2) * Math.abs(Math.sin(toe)) + (depth / 2) * Math.cos(toe);
  return { x, y, z: face - reach - clearance, rotationY: Math.PI - toe };
}

/**
 * Pure: the plate's four corners on the floor plan, `{ x, z }`, for a group at
 * (x, z) turned by `rotationY` about y (three's convention: local +x goes to
 * (cos r, -sin r), local +z to (sin r, cos r)).
 */
export function plateCorners({ x, z, rotationY, width, depth = PLAQUE_DEPTH }) {
  const c = Math.cos(rotationY);
  const s = Math.sin(rotationY);
  const corners = [];
  for (const lx of [-width / 2, width / 2]) {
    for (const lz of [-depth / 2, depth / 2]) {
      corners.push({ x: x + lx * c + lz * s, z: z - lx * s + lz * c });
    }
  }
  return corners;
}
