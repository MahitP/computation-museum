import * as THREE from 'three';
import { Sector } from '../Sector.js';
import { createText, disposeText, TYPE_SCALE } from '../../ui3d/DiegeticText.js';
import { wrapRowsSans, blockWidth, interAdvance } from '../../ui3d/TextMetrics.js';
import { INK, signBox, hairline } from '../../ui3d/SignKit.js';
import { KIT, roundedBox, roundedPanel } from '../build/Kit.js';
import { BRIEFINGS } from '../../exhibits/briefings.js';
import { CORPUS, IN_PROGRESS } from '../../exhibits/archive/corpus.js';
import { summarise, tallyLanguages } from '../../exhibits/archive/core/Provenance.js';
import { layoutStations, stationWidth } from '../../exhibits/archive/core/Timeline.js';
import { PrinciplePlinth } from '../../ui3d/PrinciplePlinth.js';
import { IDENTITY, TIMELINE, LEARNING, PHILOSOPHY, CORE } from '../../exhibits/archive/story.js';

const SIZE = { x: 16, y: 6.5, z: 14 };
const POSITION = { x: -20, y: 0, z: 0 };
const DOOR = { width: 4, height: 3.2 };

/** Monospace advance in em, plus the card name's letter spacing. */
const NAME_ADVANCE = 0.6 + 0.04;

/**
 * The largest size at which *every* repository name still fits one line.
 *
 * `expression-parser` is 17 characters, which at 0.115 needs 1.25 m in a 1.18 m
 * card: it wrapped, and the second line landed on top of the substance text. Sizing
 * to the longest name in the corpus rather than to a number that happened to suit
 * `game-2048` means adding a longer repository later cannot silently reintroduce
 * that collision. Exported so the property can be tested rather than eyeballed.
 */
export function cardNameSize({ names, width, max = 0.115, min = 0.05, advance = NAME_ADVANCE }) {
  const longest = (names ?? []).reduce((count, name) => Math.max(count, String(name).length), 0);
  if (longest === 0 || width <= 0) return max;
  return Math.max(min, Math.min(max, width / (longest * advance)));
}

/** Wall inner faces, offset a few mm so text does not z-fight the plaster. */
const WEST_FACE_X = POSITION.x - SIZE.x / 2 + 0.215;
const NORTH_FACE_Z = POSITION.z - SIZE.z / 2 + 0.215;

/** The repository cards on the west wall. */
export const CARD = Object.freeze({ w: 1.34, h: 0.92, d: 0.06 });
/** Height of the first card row's centre, and the drop from one row to the next. */
const FIRST_ROW_Y = 4.25;
const ROW_STEP = CARD.h + 0.34;
/** Five cards to a row, wrapping (see the builder). */
export const SHELF_COLUMNS = 5;

/**
 * Pure: where the shelf's tiers go, top down. `tiers` is `[{ language, count }]` as
 * `tallyLanguages` returns it.
 *
 * Returns each tier's label height and card-row centres, every rail's height (one per
 * row, under it), and where the IN PROGRESS line goes: just under the last rail, at
 * about 0.75 m. It used to be placed from the running cursor, which by then had walked
 * past the last row and the next tier's spacing, so it sat at 0.15 m, skirting-board
 * height under a rail at 0.91 m, where nobody looks and the character hides it
 * (audit-7).
 */
export function shelfLayout({ tiers, columns = SHELF_COLUMNS }) {
  let y = FIRST_ROW_Y;
  const out = [];
  const rails = [];
  let lastRowY = FIRST_ROW_Y;
  for (const { language, count } of tiers) {
    const rowYs = [];
    for (let start = 0; start < count; start += columns) {
      rowYs.push(y);
      rails.push(y - CARD.h / 2 - 0.06);
      lastRowY = y;
      y -= ROW_STEP;
    }
    out.push({ language, labelY: rowYs[0] + CARD.h / 2 + 0.14, rowYs });
    // Extra air before the next language's label, so the shelf reads as two groups
    // rather than one continuous grid.
    y -= 0.3;
  }
  return { tiers: out, rails, inProgressY: lastRowY - CARD.h / 2 - 0.22 };
}

/** The east wall the visitor comes in through: its inner face, the door, the wall's reach. */
export const EAST_WALL = Object.freeze({
  faceX: POSITION.x + SIZE.x / 2 - 0.215,
  door: Object.freeze({ zMin: -DOOR.width / 2, zMax: DOOR.width / 2, yMax: DOOR.height }),
  // Inner faces of the north and south walls, and the wall top.
  zMin: POSITION.z - SIZE.z / 2 + 0.175,
  zMax: POSITION.z + SIZE.z / 2 - 0.175,
  yMax: SIZE.y,
});

/**
 * The four core texts' sites on the east wall: the heading's centre height `y`, the
 * column centre `z`, and the body's wrap `width`.
 *
 * The door occupies z -2..2 up to 3.2 m. "Why I build" and "why I teach" flank it, and
 * the band above the lintel holds the other two side by side, read left to right as a
 * visitor faces the wall: what the move changed, then where it is going.
 *
 * 'ahead' used to be centred at z 0, y 1.62, which put a 2.7 m heading and seven lines
 * of body text in the middle of the doorway at chest height: the visitor and the
 * follow camera walked through a sheet of text, and troika's double-sided text showed
 * it mirrored to the atrium (audit-7). tests/presenters/ArchiveWalls.test.js checks
 * every site's text block against the door, the other blocks and the wall.
 */
export const CORE_SITES = Object.freeze({
  why: Object.freeze({ z: 4.5, y: 3.05, width: 4.3 }),
  teach: Object.freeze({ z: -4.5, y: 3.05, width: 4.3 }),
  schools: Object.freeze({ z: -3.4, y: 4.85, width: 3.2 }),
  ahead: Object.freeze({ z: 3.4, y: 4.85, width: 3.2 }),
});

/** How the core texts are set: the heading, and the body under it. */
export const CORE_TYPE = Object.freeze({
  heading: Object.freeze({ size: 0.17, spacing: 0, lineHeight: 1.45 }),
  body: Object.freeze({ size: 0.08, spacing: 0, lineHeight: 1.5, drop: 0.17 }),
});

/**
 * Pure: each core text's rectangle on the east wall, `{ id, zMin, zMax, yMin, yMax }`,
 * from the heading's real width and the body's real wrapped height (`wrapRowsSans`,
 * troika's own wrap). Widths are the full wrap width, which a wrapped body comes close
 * to, so the rectangles err large.
 */
export function coreTextRects(core) {
  const { heading: h, body: b } = CORE_TYPE;
  const rects = [];
  for (const item of core) {
    const site = CORE_SITES[item.id];
    if (!site) continue;
    const headingWidth = blockWidth(item.heading, { size: h.size, letterSpacing: h.spacing, advanceOf: interAdvance });
    const rows = wrapRowsSans(item.body, site.width, b.size, b.spacing);
    const halfWidth = Math.max(headingWidth, site.width) / 2;
    rects.push({
      id: item.id,
      zMin: site.z - halfWidth,
      zMax: site.z + halfWidth,
      yMax: site.y + (h.size * h.lineHeight) / 2,
      yMin: site.y - b.drop - rows * b.size * b.lineHeight,
    });
  }
  return rects;
}

/**
 * The Archive: what the museum was built from, and how honestly.
 *
 * The revamp audit's second finding was that the portfolio layer was missing
 * entirely — sixteen working exhibits and no way to learn anything about the person
 * who built them. This is the room for that, and the plan sites it as a branch off
 * the atrium rather than at the end, so a visitor meets the body of work before
 * touring it.
 *
 * ## What is here, and why it is not a resume
 *
 * Five fixtures. The entrance carries the identity; the walls carry the story; the
 * floor carries the argument.
 *
 *  - **The stele**, facing the door: name, standing, and his own quoted statement of
 *    what he is interested in.
 *  - **The journey**, on the sixteen-metre south wall: eight stations, earliest at the
 *    east end beside the door, so walking west walks forward in time.
 *  - **How he learns**, on the north wall: taught himself, then took the course, then
 *    taught it to someone else. That order is the finding, not a coincidence.
 *  - **One plinth**, carrying "Say which parts are yours." — the only principle whose
 *    evidence is in this room, since it points at the ledger on the north wall. The
 *    other five moved out to the wings whose exhibits actually prove them: six in a row
 *    here was a corridor of aphorisms that stated the conclusions before a visitor had
 *    seen any of the evidence.
 *  - **The shelf** and **the ledger**, from the first pass: the twelve repositories as
 *    twelve cards with what is actually in each, and the count of how the museum
 *    relates to them — nine ports, three hybrids, four instruments, computed from
 *    `BRIEFINGS` so the wall cannot drift from the lecterns.
 *
 * ## What is deliberately not here
 *
 * Scores and personal details: this is a museum, not an application. Harvard CS50
 * appears once, as "in progress", with no date and no artefact, because that is exactly
 * as much as is known. See `story.js`, where every line records its source.
 */
export async function buildArchive({ rooms, materials, ctx }) {
  const sector = new Sector({
    id: 'archive',
    bounds: {
      min: { x: POSITION.x - SIZE.x / 2 - 1, y: -1, z: POSITION.z - SIZE.z / 2 - 1 },
      max: { x: POSITION.x + SIZE.x / 2 + 1, y: SIZE.y + 1.5, z: POSITION.z + SIZE.z / 2 + 1 },
    },
    lightPreset: 'atrium',
  });

  const room = rooms.room({
    id: 'archive',
    size: SIZE,
    position: POSITION,
    // East only, matching the opening cut in the atrium's west wall. The two rooms
    // share that wall plane exactly (x = -12) — the R1 lesson was that any gap
    // between abutting rooms is a hole in the floor, and a 1.5 m one in the
    // Graphics/AI seam dropped visitors out of the world permanently.
    openings: [{ wall: 'east', offset: (SIZE.z - DOOR.width) / 2, ...DOOR }],
    clerestory: true,
    floor: 'concrete',
  });
  sector.add(room.group);

  /**
   * Every text on these walls, built here rather than by a component with its own
   * dispose, so nothing used to tear them down: a sector's sweep freed their geometry
   * but left all of them in DiegeticText's live set, measured by the culler after they
   * were gone (audit-7). They hang in one group whose `dispose` the sweep calls,
   * parents before children, so removing its own children there is safe.
   */
  const owned = [];
  const texts = new THREE.Group();
  texts.name = 'archive:texts';
  texts.dispose = () => { for (const t of owned.splice(0)) disposeText(t); };
  sector.add(texts);
  const wallText = (options) => {
    const t = createText(options);
    owned.push(t);
    return t;
  };

  /* ---------------------------------------------------------------- the shelf */

  const languages = tallyLanguages(CORPUS);
  const shelfTitle = wallText({
    text: 'The shelf',
    size: 0.34,
    color: INK.darkTitle,
    anchorX: 'center',
    anchorY: 'middle',
  });
  shelfTitle.position.set(WEST_FACE_X + 0.01, 5.7, POSITION.z);
  shelfTitle.rotation.y = Math.PI / 2;
  texts.add(shelfTitle);

  const shelfBlurb = wallText({
    text: `${CORPUS.length} repositories — ${languages.map((row) => `${row.count} ${row.language}`).join(', ')}`,
    size: 0.15,
    color: INK.darkBody,
    anchorX: 'center',
    anchorY: 'middle',
  });
  shelfBlurb.position.set(WEST_FACE_X + 0.01, 5.28, POSITION.z);
  shelfBlurb.rotation.y = Math.PI / 2;
  texts.add(shelfBlurb);

  /**
   * One card per repository, on a tier per language.
   *
   * Cards are read from about a metre away, walking the wall, so they are sized for
   * that rather than for the doorway: 0.115 for the name is roughly 77 px at 1 m and
   * still 15 px from five. The substance line is smaller on purpose — it rewards
   * stepping closer, which is what a shelf is for. (CARD, above.)
   */
  /**
   * Five cards to a row, wrapping.
   *
   * The first version gave each language a single row, which put ten Java cards in a
   * 13.14 m run on a 14 m wall. Two things were wrong with it and both needed
   * measuring to see: the outermost cards ran 0.24 m *into* the side walls, and from
   * the 3.5 m standing distance the run subtends about 124 degrees — wider than the
   * camera's field of view, so a visitor could never see the shelf as a shelf. Five
   * columns span 5.84 m, which reads as one group from the middle of the room.
   */
  const COLUMNS = SHELF_COLUMNS;
  const PITCH = CARD.w + 0.12;
  const cardGeo = roundedPanel(CARD.w, CARD.h, CARD.d, KIT.radius.sign, 0.003);
  const railGeo = roundedBox(0.15, 0.035, (COLUMNS - 1) * PITCH + CARD.w + 0.3, 0.003);
  const FACE_X = WEST_FACE_X + 0.06 + CARD.d / 2 + 0.006;
  const NAME_SIZE = cardNameSize({ names: CORPUS.map((entry) => entry.repo), width: CARD.w - 0.16 });
  const shelf = shelfLayout({ tiers: languages });

  shelf.tiers.forEach(({ language, labelY, rowYs }, tierIndex) => {
    const { count } = languages[tierIndex];
    const label = wallText({
      text: `${language} — ${count}`,
      size: TYPE_SCALE.label,
      // Dark ink, not the cool ramp. At 0.34 the title carries a light tint against
      // pale plaster the way the atrium masthead does; at 0.105 the same colour has
      // almost no contrast left and the tier labels read as smudges. Small text on a
      // light wall has to go the other way.
      color: INK.darkBody,
      anchorX: 'center',
      anchorY: 'middle',
    });
    label.position.set(WEST_FACE_X + 0.01, labelY, POSITION.z);
    label.rotation.y = Math.PI / 2;
    texts.add(label);

    const shelved = CORPUS.filter((entry) => entry.language === language);
    rowYs.forEach((y, rowIndex) => {
      const row = shelved.slice(rowIndex * COLUMNS, (rowIndex + 1) * COLUMNS);
      // Centred on the room whether the row is full or short, so a trailing row of
      // two sits under the middle of the row of five rather than hanging off one end.
      const startZ = POSITION.z - ((row.length - 1) * PITCH) / 2;

      const rail = new THREE.Mesh(railGeo, materials.get('walnut'));
      rail.position.set(WEST_FACE_X + 0.04, y - CARD.h / 2 - 0.0175, POSITION.z);
      rail.castShadow = true;
      rail.receiveShadow = true;
      sector.add(rail);

      row.forEach((entry, index) => {
        const z = startZ + index * PITCH;
        const card = new THREE.Mesh(cardGeo, materials.get('porcelain'));
        card.castShadow = true;
        card.receiveShadow = true;
        card.position.set(WEST_FACE_X + 0.06, y, z);
        card.rotation.y = Math.PI / 2;
        sector.add(card);

        const name = wallText({
          text: entry.repo,
          size: NAME_SIZE,
          color: INK.darkTitle,
          maxWidth: CARD.w - 0.16,
          anchorX: 'left',
          anchorY: 'top',
        });
        name.position.set(FACE_X, y + CARD.h / 2 - 0.11, z + CARD.w / 2 - 0.08);
        name.rotation.y = Math.PI / 2;
        texts.add(name);

        const substance = wallText({
          text: entry.substance,
          size: TYPE_SCALE.caption,
          color: INK.darkBody,
          maxWidth: CARD.w - 0.16,
          anchorX: 'left',
          anchorY: 'top',
        });
        substance.position.set(FACE_X, y + CARD.h / 2 - 0.31, z + CARD.w / 2 - 0.08);
        substance.rotation.y = Math.PI / 2;
        texts.add(substance);
      });
    });
  });

  /**
   * The languages with no card, named as such.
   *
   * The profile says C++ and SQL are in progress. Shelving them next to ten
   * finished Java repositories would make the same claim for both; saying "no
   * repository here yet" costs nothing and is the difference between a shelf and a
   * list of aspirations.
   */
  const inProgress = wallText({
    text: `In progress — ${IN_PROGRESS.join(', ')} · no repository on this shelf yet`,
    size: 0.095,
    color: INK.darkBody,
    anchorX: 'center',
    anchorY: 'middle',
  });
  inProgress.position.set(WEST_FACE_X + 0.01, shelf.inProgressY, POSITION.z);
  inProgress.rotation.y = Math.PI / 2;
  texts.add(inProgress);

  /* --------------------------------------------------------------- the ledger */

  const ledger = summarise(BRIEFINGS);
  const LEDGER_ROWS = [
    ['Ports', ledger.counts.port, 'run logic taken from the repository named'],
    ['Hybrids', ledger.counts.hybrid, 'part repository, part this museum'],
    ['Instruments', ledger.counts.instrument, 'built here to show a concept, not ported'],
  ];

  const ledgerPlate = signBox(materials, { width: 6.4, height: 2.72, name: 'ledger' });
  const LEDGER_Z = NORTH_FACE_Z - 0.03;
  ledgerPlate.position.set(POSITION.x, 2.75, LEDGER_Z);
  sector.add(ledgerPlate);
  const LEDGER_FACE_Z = LEDGER_Z + ledgerPlate.userData.faceZ;

  const ledgerTitle = wallText({
    text: 'Provenance',
    size: 0.3,
    color: INK.title,
    anchorX: 'center',
    anchorY: 'middle',
  });
  ledgerTitle.position.set(POSITION.x, 3.76, LEDGER_FACE_Z);
  texts.add(ledgerTitle);

  /**
   * Sized and spaced from the measured reading distance, not from the plate.
   *
   * The first version set the tally at `label` scale with the gloss column starting
   * 2.35 m away from it. Two faults, both only visible once stood in front of:
   * 1.1 m of dead black between the two columns so they read as unrelated lists, and
   * 7.6 px of cap height from the middle of the room — under the 11 px floor. The
   * counts are the point of this wall, so they are the largest thing on it after the
   * title, and the gloss now starts where the longest tally ends (" 4  INSTRUMENTS"
   * is 1.53 m at this size) rather than at an arbitrary offset.
   */
  LEDGER_ROWS.forEach(([name, count, gloss], index) => {
    const y = 3.16 - index * 0.6;
    const tally = wallText({
      text: `${String(count).padStart(2, ' ')}  ${name}`,
      size: 0.15,
      color: INK.title,
      anchorX: 'left',
      anchorY: 'middle',
    });
    tally.position.set(POSITION.x - 2.9, y, LEDGER_FACE_Z);
    texts.add(tally);

    const explain = wallText({
      text: gloss,
      size: 0.095,
      color: INK.body,
      anchorX: 'left',
      anchorY: 'middle',
    });
    explain.position.set(POSITION.x - 1.25, y, LEDGER_FACE_Z);
    texts.add(explain);
  });

  const notExhibited = CORPUS
    .filter((entry) => !ledger.repos.includes(entry.repo))
    .map((entry) => entry.repo);

  const ledgerFoot = wallText({
    text: [
      `${ledger.counts.exhibits} exhibits drawn from ${ledger.counts.repositories} of the ${CORPUS.length} repositories.`,
      notExhibited.length ? `Not exhibited: ${notExhibited.join(', ')}.` : '',
      'p4c is a fork and is not counted.',
    ].filter(Boolean).join('  '),
    size: 0.08,
    color: INK.caption,
    maxWidth: 6.0,
    anchorX: 'center',
    anchorY: 'middle',
  });
  ledgerFoot.position.set(POSITION.x, 1.62, LEDGER_FACE_Z);
  texts.add(ledgerFoot);

  /* ------------------------------------------------------------ the identity */

  /**
   * Who this is, standing where a visitor cannot miss it.
   *
   * Slightly off the centre line rather than on it: an object directly in the path to
   * the shelf would be walked around anyway, and R1's rule is that nothing in this
   * building should be able to trap someone. It faces the door, so it is read on the
   * way in rather than discovered on the way out.
   */
  const stele = new THREE.Group();
  // Floor to 2.6 m: it used to start 10 cm up, hanging in the air.
  const steleSlab = new THREE.Mesh(roundedBox(0.14, 2.6, 2.5, 0.006), materials.get('graphite'));
  steleSlab.position.y = 1.3;
  steleSlab.castShadow = true;
  steleSlab.receiveShadow = true;
  const steleRule = hairline(materials, { width: 0.3, height: 0.005 });
  steleRule.position.set(0.0705, 1.84, 1.12 - 0.15);
  steleRule.rotation.y = Math.PI / 2;
  stele.add(steleSlab, steleRule);
  ctx.physics.addStaticCuboid({ size: { x: 0.14, y: 2.6, z: 2.5 }, position: { x: -16.8, y: 1.3, z: 1.4 } });

  const steleLines = [
    [IDENTITY.name, 0.24, INK.title, 2.4],
    [IDENTITY.standing, 0.085, INK.caption, 2.04],
    [IDENTITY.focus, 0.105, INK.title, 1.72],
    [IDENTITY.primary, 0.075, INK.body, 1.0],
  ];
  for (const [text, size, color, y] of steleLines) {
    const line = wallText({
      text,
      size,
      color,
      maxWidth: 2.24,
      anchorX: 'left',
      anchorY: 'top',
    });
    line.position.set(0.074, y, 1.12);
    line.rotation.y = Math.PI / 2;
    stele.add(line);
  }
  stele.position.set(-16.8, 0, 1.4);
  sector.add(stele);

  /* ------------------------------------------------------------ the timeline */

  const TIMELINE_SPAN = SIZE.x - 0.43;
  const SOUTH_FACE_Z = POSITION.z + SIZE.z / 2 - 0.215;
  const centres = layoutStations({ count: TIMELINE.length, span: TIMELINE_SPAN });
  const plateW = stationWidth({ count: TIMELINE.length, span: TIMELINE_SPAN });

  const journeyTitle = wallText({
    text: 'The journey',
    size: 0.34,
    color: INK.darkTitle,
    anchorX: 'center',
    anchorY: 'middle',
  });
  journeyTitle.position.set(POSITION.x, 5.5, SOUTH_FACE_Z - 0.01);
  journeyTitle.rotation.y = Math.PI;
  texts.add(journeyTitle);

  const journeyRail = new THREE.Mesh(
    roundedBox(TIMELINE_SPAN - 0.6, 0.02, 0.03, 0.003),
    materials.get('blackSteel'),
  );
  journeyRail.position.set(POSITION.x, 1.62, SOUTH_FACE_Z - 0.05);
  sector.add(journeyRail);

  const stationGeo = roundedPanel(plateW, 1.5, 0.02, KIT.radius.sign, 0.003);
  const tickGeo = roundedBox(0.05, 0.05, 0.05, 0.006);

  /**
   * Earliest station at the east end, beside the door, so walking west walks forward
   * in time. The offsets come back centred on zero and ordered earliest-first, so the
   * sign is flipped here — reading them straight would run the chronology backwards
   * from the way a visitor actually enters.
   */
  TIMELINE.forEach((station, index) => {
    const x = POSITION.x - centres[index];

    const plate = new THREE.Mesh(stationGeo, materials.get('porcelain'));
    // Its face 6 mm behind its text and its back clear of the wall, so it casts a shadow.
    plate.position.set(x, 2.55, SOUTH_FACE_Z + 0.006);
    plate.rotation.y = Math.PI;
    plate.castShadow = true;
    plate.receiveShadow = true;
    sector.add(plate);

    const tick = new THREE.Mesh(tickGeo, materials.get('brass'));
    tick.position.set(x, 1.62, SOUTH_FACE_Z - 0.05);
    sector.add(tick);

    const rows = [
      [station.when, 0.125, INK.darkTitle, 3.18],
      [station.title, 0.1, INK.darkTitle, 2.92],
      [station.body, 0.07, INK.darkBody, 2.5],
    ];
    for (const [text, size, color, y] of rows) {
      const line = wallText({
        text,
        size,
        color,
        maxWidth: plateW - 0.2,
        anchorX: 'left',
        anchorY: 'top',
      });
      line.position.set(x + plateW / 2 - 0.1, y, SOUTH_FACE_Z - 0.01);
      line.rotation.y = Math.PI;
      texts.add(line);
    }
  });

  /* ----------------------------------------------------- how he learns */

  const LEARN_X = -25.5;
  const learnTitle = wallText({
    text: 'How I learn',
    size: 0.2,
    color: INK.darkTitle,
    anchorX: 'left',
    anchorY: 'middle',
  });
  learnTitle.position.set(LEARN_X - 1.9, 4.32, NORTH_FACE_Z + 0.01);
  texts.add(learnTitle);

  LEARNING.forEach((row, index) => {
    const y = 3.76 - index * 0.66;
    const label = wallText({
      text: row.label,
      size: 0.1,
      color: INK.darkBody,
      anchorX: 'left',
      anchorY: 'middle',
    });
    label.position.set(LEARN_X - 1.9, y, NORTH_FACE_Z + 0.01);
    texts.add(label);

    const detail = wallText({
      text: row.detail,
      size: 0.072,
      color: INK.darkBody,
      maxWidth: 3.8,
      anchorX: 'left',
      anchorY: 'top',
    });
    detail.position.set(LEARN_X - 1.9, y - 0.12, NORTH_FACE_Z + 0.01);
    texts.add(detail);
  });

  /* ------------------------------------------------------- the philosophy */

  /**
   * Four principles on four plinths, each with its evidence engraved underneath.
   *
   * This is the part of a portfolio that normally becomes adjectives. The rule is
   * that a principle only earns a plinth if a checkable artefact demonstrates it, so
   * "measure it" stands over a hash table tested to 143,091 items with a longest
   * chain of 5, and "say which parts are yours" points at the ledger on the wall
   * behind. Raked like the exhibit lecterns because they are read looking down while
   * standing, not from across the room.
   */
  const archivePrinciples = PHILOSOPHY.filter((item) => item.wing === 'archive');
  archivePrinciples.forEach((item, index) => {
    const plinth = new PrinciplePlinth({ item, materials });
    plinth.place({
      x: POSITION.x + (index - (archivePrinciples.length - 1) / 2) * 2.15,
      z: -4.2,
      physics: ctx.physics,
    });
    sector.add(plinth.group);
  });

  /* -------------------------------------------------------------- the core */

  /**
   * The four things a repository cannot tell you, on the wall you came in through.
   *
   * Sited on the east wall because that is the one a visitor faces on the way *out*,
   * and because the room's other three walls are already spoken for. The door
   * occupies z = -2..2 to 3.2 m, which leaves two five-metre stretches either side
   * and the full height above the lintel — so "why I build" and "why I teach" flank
   * the opening, and "two schools" and "what I am working toward" share the band above
   * it, left then right, so the last thing read before leaving is where it is going.
   * That ordering is deliberate: motive, then method, then what changed, then where
   * it is going. The sites are CORE_SITES, above, where the reason 'ahead' left the
   * doorway is recorded.
   *
   * These are the longest pieces of prose in the building. They are on a wall rather
   * than a lectern for exactly that reason — a paragraph on a raked panel is a wall of
   * text at knee height, and a paragraph on a wall is a wall.
   */
  const EAST_FACE_X = EAST_WALL.faceX;
  const { heading: HEADING_TYPE, body: BODY_TYPE } = CORE_TYPE;

  for (const item of CORE) {
    const site = CORE_SITES[item.id];
    if (!site) continue;

    const heading = wallText({
      text: item.heading,
      size: HEADING_TYPE.size,
      color: INK.darkTitle,
      letterSpacing: HEADING_TYPE.spacing,
      lineHeight: HEADING_TYPE.lineHeight,
      anchorX: 'left',
      anchorY: 'middle',
    });
    heading.position.set(EAST_FACE_X - 0.01, site.y, site.z - site.width / 2);
    heading.rotation.y = -Math.PI / 2;
    texts.add(heading);

    const body = wallText({
      text: item.body,
      size: BODY_TYPE.size,
      // Dark ink on pale plaster. The lesson from the atrium's lintel: a cool tint
      // works at masthead scale and disappears at reading scale.
      color: INK.darkBody,
      letterSpacing: BODY_TYPE.spacing,
      lineHeight: BODY_TYPE.lineHeight,
      maxWidth: site.width,
      anchorX: 'left',
      anchorY: 'top',
    });
    body.position.set(EAST_FACE_X - 0.01, site.y - BODY_TYPE.drop, site.z - site.width / 2);
    body.rotation.y = -Math.PI / 2;
    texts.add(body);
  }

  return { sector };
}
