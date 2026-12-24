/**
 * The mezzanine's dimensions, as data.
 *
 * These live apart from the builder because they are load-bearing claims, not
 * decoration: the ramp has to be climbable by the real kinematic controller and
 * the deck has to be standable. Both are properties of these numbers, and a
 * regression test can only pin them if it reads the same numbers the builder
 * uses. Copying them into the test would let the two drift, and the drift would
 * be silent — the test would keep passing against a ramp nobody can walk up.
 *
 * Pure data: no three.js, no Rapier, no imports at all.
 */
export const ROOM = {
  size: { x: 18, y: 9.0, z: 16 },
  position: { x: 82.5, y: 0, z: -16 },
};

export const WEST_X = ROOM.position.x - ROOM.size.x / 2;  // 73.5, shared with the AI wing
export const EAST_X = ROOM.position.x + ROOM.size.x / 2;  // 91.5
export const NORTH_Z = ROOM.position.z - ROOM.size.z / 2; // -24
export const SOUTH_Z = ROOM.position.z + ROOM.size.z / 2; // -8

/**
 * 3.0 m, not 4.0, for two reasons — neither of them the one first written here.
 *
 * The original note claimed a deck at 4.0 m would put the visitor's eye above the
 * 5.0 m opening's head and lose the view down into the AI wing. That is wrong,
 * and worth leaving corrected rather than quietly deleted: you look *down*
 * through an aperture, so an eye above its head still sees through it. Worked out
 * properly (see `farthestFloorVisible`), both 3.0 m and 4.0 m see the AI wing
 * floor across its full depth. The sightline was never the constraint.
 *
 * The real reasons are:
 *  - Gradient. The run is fixed at 8.5 m by the room's width and where the deck
 *    starts, so the deck's height *is* the ramp's slope: 3.0 m gives 19.4 deg,
 *    4.0 m gives 25.2 deg. The gentler one is the one a visitor does not notice.
 *  - The aperture should read as a window from the deck, not a slot. At 3.0 m the
 *    opening rises 2.0 m above the deck; at 4.0 m only 1.0 m, which is below eye
 *    height and reads as a gap at your feet.
 */
export const DECK_Y = 3.0;
export const DECK_THICKNESS = 0.3;
export const DECK_WEST_X = 84.0;
export const DECK_WIDTH = EAST_X - DECK_WEST_X; // 7.5
export const DECK_CENTRE_X = (DECK_WEST_X + EAST_X) / 2;

export const RAMP_Z = -22.2;
export const RAMP_WIDTH = 3.2;
export const RAMP_FROM_X = 75.5;
/**
 * The ramp's top edge is the deck's own top: flush, at 19.44 deg.
 *
 * `RoomBuilder.ramp` builds a solid wedge whose walking surface *is* the line it
 * is given, from the floor at `RAMP_FROM_X` to this height at the deck's edge.
 * (It used to centre a 0.25 m slab on that line, which put the surface 0.13 m
 * above it, and this constant ended 0.175 m short of the deck to hide the
 * resulting lip at the top; the same offset left an unhidden 12 cm lip at the
 * foot.)
 */
export const RAMP_TO_Y = DECK_Y;
export const RAMP_RUN = DECK_WEST_X - RAMP_FROM_X; // 8.5
export const RAMP_SOUTH_Z = RAMP_Z + RAMP_WIDTH / 2;

/** Rise over run, in degrees. Must stay inside the controller's slope limit. */
export const RAMP_SLOPE_DEGREES = Math.atan2(RAMP_TO_Y, RAMP_RUN) * 180 / Math.PI;

export const BALUSTRADE_HEIGHT = 1.1;
export const OPENING = { width: 6, height: 5.0 };

/**
 * The glass rail along the ramp's open south side: a pane `length` long and
 * BALUSTRADE_HEIGHT tall, centred over the ramp's mid-point on its south edge
 * and pitched about z by `pitch` so it runs parallel to the walking surface.
 *
 * Data here, not literals in the builder, because the rail's collider is the
 * pane's own box and the walkability test asserts against it: measured with
 * real Rapier, it stands 1.13 m above the ramp surface at every point along the
 * run and holds a capsule pushed against it on the ramp
 * (tests/integration/mezzanineRamp.test.js).
 */
export const RAMP_RAIL = Object.freeze({
  centre: Object.freeze({
    x: (RAMP_FROM_X + DECK_WEST_X) / 2,
    y: RAMP_TO_Y / 2 + BALUSTRADE_HEIGHT / 2,
    z: RAMP_SOUTH_Z,
  }),
  length: Math.hypot(RAMP_RUN, RAMP_TO_Y),
  pitch: Math.atan2(RAMP_TO_Y, RAMP_RUN),
  /** The collider's thickness; the drawn pane is 0.04. */
  thickness: 0.08,
});

/**
 * The AI wing, as seen from this one. Only the numbers the sightline needs.
 * `depth` is that wing's own interior span, west wall to shared east wall.
 */
export const AI_WING = { eastX: WEST_X, floorY: 0, depth: 15 };

/**
 * How far into the wing below a visitor at the railing can see its floor, in
 * metres beyond the shared wall.
 *
 * A ray leaving the eye and crossing the aperture at height `h` lands on the far
 * floor `h * run / (eyeY - h)` beyond the wall. That distance grows without bound
 * as `h` approaches `eyeY`, so the binding limit is whichever comes first: the top
 * of the aperture, or the eye's own height. The result is capped at the wing's
 * depth, since floor further than that does not exist.
 *
 * Eye height is the character's own, not the third-person camera's, and the claim
 * is stated for that eye alone. An earlier note here said the camera "sees
 * strictly more", which is not true: it sits higher than the aperture's head, and
 * at steep downward angles the character's own body occludes it. Measured by
 * raycast from both, each reaches the wings below; neither dominates the other,
 * so the character's eye is the honest thing to model.
 */
export function farthestFloorVisible({
  eyeY,
  railX = DECK_WEST_X,
  wallX = WEST_X,
  openingTop = OPENING.height,
  wingDepth = AI_WING.depth,
}) {
  const run = railX - wallX;
  if (eyeY <= 0 || run <= 0) return 0;
  const hMax = Math.min(openingTop, eyeY);
  if (hMax >= eyeY) return wingDepth; // the aperture is taller than the eye: unbounded
  return Math.min(wingDepth, (hMax * run) / (eyeY - hMax));
}

/** Standing eye height above whatever surface the visitor is on. */
export const EYE_HEIGHT = 1.45;

/** How much of the aperture rises above the deck. Below eye height reads as a slot. */
export const APERTURE_ABOVE_DECK = OPENING.height - DECK_Y;

/**
 * The axis the aperture is centred on, shared with the AI wing's own east wall.
 *
 * Both rooms centre their opening on their own wall's midpoint, and both midpoints
 * are at this z, so the two align without either file naming the other. The AI
 * wing's *west* doorway also straddles it, which is why the view from the railing
 * carries past the AI floor and on into Graphics — measured by raycast at roughly
 * x 66.6 and x 54.7 respectively.
 */
export const ENFILADE_Z = ROOM.position.z;

/** The shared aperture's z span, from its centred offset on either wall. */
export function apertureSpan({ wallCentreZ = ENFILADE_Z, width = OPENING.width } = {}) {
  return { min: wallCentreZ - width / 2, max: wallCentreZ + width / 2 };
}
