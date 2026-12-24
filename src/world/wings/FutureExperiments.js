import { WallWord } from '../../ui3d/WallWord.js';
import { PAINT } from '../wingIdentities.js';
import { wingMarker } from '../../ui3d/WingMarker.js';
import { Sector } from '../Sector.js';
import { Plaque } from '../../ui3d/Plaque.js';
import { westWallPlaque } from './wallPlaques.js';
import { plinth as casework } from '../build/Kit.js';
import { TelemetryExhibit } from '../../exhibits/telemetry/presenter/TelemetryExhibit.js';

const SIZE = { x: 18, y: 6.5, z: 14 };
const POSITION = { x: 120.5, y: 0, z: -16 };
const NORTH_Z = POSITION.z - SIZE.z / 2; // -23

const ALCOVE_WIDTH = 4.2;
const ALCOVE_HEIGHT = 4.2;
const ALCOVE_DEPTH = 1.7;
const WEST_DOOR = { width: 4, height: 3.0 };

/** This wing's room, and the sign over the door from the Gallery. */
export const ROOM = { size: SIZE, position: POSITION };
export const SIGN = {
  wing: 'future',
  size: SIZE,
  position: POSITION,
  entrance: { wall: 'west', offset: (SIZE.z - WEST_DOOR.width) / 2, ...WEST_DOOR },
};

/**
 * This wing's plaque, hung on its entrance wall by `westWallPlaque` (see
 * wallPlaques.js for why the centre is derived rather than typed). Exported so
 * tests/presenters/WallPlaques.test.js can check the plate clears the plaster.
 */
export const PLAQUE = {
  title: 'Future Experiments',
  body: 'The instrument panel opposite measures this museum while you read this — '
    + 'frame time, draw calls, physics cost, all of it taken from the running '
    + 'engine. The empty plinth is not an oversight; it is what comes next.',
  width: 1.7,
  at: { boundaryX: POSITION.x - SIZE.x / 2, z: -12.5, y: 1.5 },
};

/** The bare plinth the wing is about: 1.4 x 0.95 x 1.0, east of the door's axis. */
export const EMPTY_PLINTH = Object.freeze({
  x: POSITION.x + 4.6,
  z: -12.0,
  size: Object.freeze({ x: 1.4, y: 0.95, z: 1.0 }),
});

/**
 * What is meant to stand on the empty plinth.
 *
 * The copy is only what the source shows. Line of Sight is a tested core
 * (exhibits/mazeExplorer/core/LineOfSight.js and its test) that no presenter builds
 * yet. The Dealer Decision Tree is planned, per the AI wing's own header; nothing for
 * it exists in the source, so it is no longer described as written and tested. The
 * old copy also queued "dynamic resolution scaling" behind them, which has shipped
 * (Engine.setResolutionScale, driven by AdaptiveQuality and shown on the Telemetry
 * panel as "% res"), so that is gone (audit-7).
 */
export const RESERVED_PLAQUE = Object.freeze({
  title: 'Reserved',
  body: 'Line of Sight is written and tested but not yet built into a room; a Dealer '
    + 'Decision Tree exhibit is planned alongside it. This plinth stays empty until one '
    + 'of them is real.',
  // Narrower than the plinth's 1.4 m top, so it reads as resting on it.
  width: 1.3,
});

/** The rake the principle plinths use for their reading panels (PrinciplePlinth RAKE). */
export const RESERVED_RAKE = 0.9;

/**
 * Where the Reserved plaque sits: on the plinth's top, its bottom edge just behind the
 * front edge, leaning back at RESERVED_RAKE so it reads looking down, the way the
 * principle plinths' panels do. Its group origin is the plate's bottom edge (`anchor:
 * 'bottom'`), so troika's measurement, arriving later, grows it up the slope and never
 * down into the plinth.
 *
 * It used to float with no mount at (125.1, 1.35, -11.35): 5 cm above the plinth and
 * 15 cm in front of it (audit-7). `y` is lifted by half the plate depth, which is how
 * far the raked plate's back edge dips below its pivot.
 */
export function reservedPlaqueSeat() {
  return {
    x: EMPTY_PLINTH.x,
    y: EMPTY_PLINTH.size.y + 0.01,
    z: EMPTY_PLINTH.z + EMPTY_PLINTH.size.z / 2 - 0.05,
    rotationX: -RESERVED_RAKE,
  };
}

/**
 * Future Experiments — the last wing, and unfinished on purpose.
 *
 * It holds one finished thing and one empty one. The finished thing is Engine
 * Telemetry: the museum measuring itself, which is the most direct answer this
 * building can give a developer asking how it was made. The empty one is a bare
 * plinth with a plaque naming what is meant to stand there.
 *
 * The empty plinth is not a gap left by running out of time — it is the wing's
 * argument. A portfolio that presents itself as complete is making a claim about
 * its author that is almost never true. Stating plainly what is next, with nothing
 * on the plinth yet, is both more honest and more informative than a rendering of
 * something that does not exist.
 */
export async function buildFutureExperiments({ rooms, materials, registry, ctx }) {
  const sector = new Sector({
    id: 'future',
    bounds: {
      min: { x: 110.5, y: -1, z: -24.9 },
      max: { x: 130.5, y: SIZE.y + 1.5, z: -8 },
    },
    lightPreset: 'future',
  });

  const room = rooms.room({
    id: 'future',
    size: SIZE,
    position: POSITION,
    openings: [
      { wall: 'west', offset: (SIZE.z - WEST_DOOR.width) / 2, ...WEST_DOOR },
      { wall: 'north', offset: (SIZE.x - ALCOVE_WIDTH) / 2, width: ALCOVE_WIDTH, height: ALCOVE_HEIGHT, niche: true },
    ],
    floor: 'concrete',
    clerestory: true,
    paint: { east: PAINT.marigold },
  });
  sector.add(room.group);

  // The question this wing answers, on the outer face of the doorway a visitor
  // arrives through, so it is read before they walk in rather than after.
  sector.add(wingMarker({ ...SIGN, materials }).group);

  const plaque = new Plaque({
    title: PLAQUE.title, body: PLAQUE.body, width: PLAQUE.width, materials,
  });
  const hung = westWallPlaque({ ...PLAQUE.at, width: PLAQUE.width });
  plaque.group.position.set(hung.x, hung.y, hung.z);
  plaque.group.rotation.y = hung.rotationY;
  sector.add(plaque.group);

  // --- the telemetry panel, in the north alcove -------------------------------
  const alcoveCentreZ = NORTH_Z - ALCOVE_DEPTH / 2;
  sector.add(rooms.alcove({
    width: ALCOVE_WIDTH,
    height: ALCOVE_HEIGHT,
    depth: ALCOVE_DEPTH,
    position: { x: POSITION.x, y: 0, z: alcoveCentreZ },
  }));

  const telemetry = new TelemetryExhibit({
    position: { x: POSITION.x, y: 0, z: alcoveCentreZ - 0.35 },
    facing: 1,
  });
  await telemetry.build(ctx);
  registry.register(telemetry);
  sector.addExhibit(telemetry);

  // --- the empty plinth -------------------------------------------------------
  const plinth = casework(materials, {
    width: EMPTY_PLINTH.size.x, height: EMPTY_PLINTH.size.y, depth: EMPTY_PLINTH.size.z,
  });
  plinth.position.set(EMPTY_PLINTH.x, 0, EMPTY_PLINTH.z);
  sector.add(plinth);
  ctx.physics.addStaticCuboid({
    size: { ...EMPTY_PLINTH.size },
    position: { x: EMPTY_PLINTH.x, y: EMPTY_PLINTH.size.y / 2, z: EMPTY_PLINTH.z },
  });

  const nextPlaque = new Plaque({
    title: RESERVED_PLAQUE.title,
    body: RESERVED_PLAQUE.body,
    width: RESERVED_PLAQUE.width,
    materials,
    anchor: 'bottom',
  });
  const seat = reservedPlaqueSeat();
  nextPlaque.group.position.set(seat.x, seat.y, seat.z);
  nextPlaque.group.rotation.x = seat.rotationX;
  sector.add(nextPlaque.group);

  sector.addInstallation(new WallWord({
    word: 'Next',
    line: 'This wall is empty because the thing that goes here has not been made yet.',
    width: 6,
    at: { x: POSITION.x + SIZE.x / 2 - 0.19, y: 5.2, z: POSITION.z - 6.4 },
    rotationY: -Math.PI / 2,
  }));

  return { sector, exhibits: [telemetry] };
}
