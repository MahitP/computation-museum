import { describe, it, expect } from 'vitest';
import { WING_IDENTITIES, WING_ORDER } from '../../src/world/wingIdentities.js';
import {
  markerPlacement, markerLayout, markerBox, MARKER_WIDTH,
} from '../../src/ui3d/WingMarker.js';
import * as atrium from '../../src/world/wings/Atrium.js';
import * as foundations from '../../src/world/wings/Foundations.js';
import * as algorithms from '../../src/world/wings/Algorithms.js';
import * as dataStructures from '../../src/world/wings/DataStructures.js';
import * as graphics from '../../src/world/wings/Graphics.js';
import * as ai from '../../src/world/wings/ArtificialIntelligence.js';
import * as architecture from '../../src/world/wings/SoftwareArchitecture.js';
import * as gallery from '../../src/world/wings/Gallery.js';
import * as future from '../../src/world/wings/FutureExperiments.js';
import {
  ROOM as HALL, DECK_WEST_X, EAST_X, DECK_Y, DECK_THICKNESS, NORTH_Z, SOUTH_Z,
} from '../../src/world/wings/mezzanineGeometry.js';
import { BRIEFINGS } from '../../src/exhibits/briefings.js';

describe('WING_IDENTITIES', () => {
  it('gives every wing in walking order a question, an idea and a topic', () => {
    expect(WING_ORDER).toHaveLength(8);
    for (const id of WING_ORDER) {
      const w = WING_IDENTITIES[id];
      expect(w, id).toBeTruthy();
      expect(w.question, id).toBeTruthy();
      expect(w.idea, id).toBeTruthy();
      expect(w.topic, id).toBeTruthy();
    }
    expect(Object.keys(WING_IDENTITIES).sort()).toEqual([...WING_ORDER].sort());
  });

  it('names every wing with an actual question', () => {
    // The whole re-framing: "Data structures" is a topic and tells a stranger nothing.
    // "How does it find one thing among thousands?" is a reason to walk through a door.
    for (const id of WING_ORDER) {
      expect(WING_IDENTITIES[id].question.endsWith('?'), id).toBe(true);
    }
  });

  it('keeps the syllabus term as well, rather than trading precision for warmth', () => {
    // A visitor who wants to read more elsewhere needs the real name of the field.
    const topics = WING_ORDER.map((id) => WING_IDENTITIES[id].topic.toLowerCase()).join(' ');
    for (const term of ['parsing', 'search', 'hashing', 'architecture', 'machine learning']) {
      expect(topics, term).toContain(term);
    }
  });

  it('asks questions a non-programmer could want the answer to', () => {
    // Guard against drifting back to jargon: no question may lean on a term of art.
    const jargon = /\b(recursive|polynomial|heuristic|O\(|complexity|instantiat|rasteris)/i;
    for (const id of WING_ORDER) {
      expect(WING_IDENTITIES[id].question, id).not.toMatch(jargon);
    }
  });

  it('states a transferable idea, not a summary of the exhibits', () => {
    for (const id of WING_ORDER) {
      const { idea } = WING_IDENTITIES[id];
      expect(idea.length, id).toBeGreaterThan(40);
      expect(idea, id).not.toMatch(/exhibit|this room|this wing/i);
    }
  });

  it('fits the sign it has to go on', () => {
    // 5.6 m plate, 0.22 size, mono: about 39 characters to a line, two lines of room.
    const perLine = Math.floor((5.6 - 0.36) / (0.6 * 0.22));
    for (const id of WING_ORDER) {
      const words = WING_IDENTITIES[id].question.split(' ');
      let lines = 1; let used = 0;
      for (const word of words) {
        const next = used ? used + 1 + word.length : word.length;
        if (next > perLine && used) { lines += 1; used = word.length; } else { used = next; }
      }
      expect(lines, `${id}: "${WING_IDENTITIES[id].question}"`).toBeLessThanOrEqual(2);
    }
  });
});

describe('markerPlacement', () => {
  const room = { size: { x: 20, y: 6, z: 14 }, position: { x: 40, y: 0, z: -16 } };
  const door = { width: 4, height: 3.2, offset: 5 };

  it('puts a west-wall sign on the outer face, where it is read before entering', () => {
    const p = markerPlacement({ ...room, entrance: { ...door, wall: 'west' } });
    // West wall plane is x = 30; outer face is further west still.
    expect(p.x).toBeLessThan(room.position.x - room.size.x / 2);
    expect(p.yaw).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('centres the sign on the doorway, not on the wall', () => {
    // offset 5 with width 4 on a 14-deep wall happens to centre it; offset 1 must not.
    const centred = markerPlacement({ ...room, entrance: { ...door, wall: 'west' } });
    expect(centred.z).toBeCloseTo(room.position.z, 9);
    const off = markerPlacement({ ...room, entrance: { ...door, wall: 'west', offset: 1 } });
    expect(off.z).toBeCloseTo(room.position.z - 4, 9);
  });

  it('sits above the opening rather than inside it', () => {
    const p = markerPlacement({ ...room, entrance: { ...door, wall: 'west' } });
    expect(p.y).toBeGreaterThan(door.height);
  });

  it('faces the right way on all four walls', () => {
    const yaws = {
      west: -Math.PI / 2, east: Math.PI / 2, south: 0, north: Math.PI,
    };
    for (const [wall, yaw] of Object.entries(yaws)) {
      const p = markerPlacement({ ...room, entrance: { ...door, wall } });
      expect(p.yaw, wall).toBeCloseTo(yaw, 9);
    }
  });

  it('puts a south-wall sign south of the room and a north-wall sign north of it', () => {
    const south = markerPlacement({ ...room, entrance: { ...door, wall: 'south' } });
    const north = markerPlacement({ ...room, entrance: { ...door, wall: 'north' } });
    expect(south.z).toBeGreaterThan(room.position.z + room.size.z / 2);
    expect(north.z).toBeLessThan(room.position.z - room.size.z / 2);
  });

  it('refuses an unknown wall instead of placing the sign at the origin', () => {
    expect(() => markerPlacement({ ...room, entrance: { ...door, wall: 'ceiling' } }))
      .toThrow(/unknown wall/);
  });

  it('raises the plate by the rise it is given', () => {
    const low = markerPlacement({ ...room, entrance: { ...door, wall: 'west' } });
    const high = markerPlacement({ ...room, entrance: { ...door, wall: 'west' }, rise: 1.2 });
    expect(high.y - low.y).toBeCloseTo(0.7, 9);
  });

  it('puts an inner-face sign inside the room, facing into it, on every wall', () => {
    const inward = { west: 1, east: -1, south: -1, north: 1 };
    for (const [wall, sign] of Object.entries(inward)) {
      const outer = markerPlacement({ ...room, entrance: { ...door, wall } });
      const inner = markerPlacement({ ...room, entrance: { ...door, wall }, face: 'inner' });
      const axis = wall === 'west' || wall === 'east' ? 'x' : 'z';
      // Moved through the wall, into the room, by twice the inset.
      expect(Math.sign(inner[axis] - outer[axis]), wall).toBe(sign);
      // Turned to face the other way.
      expect(Math.cos(inner.yaw - outer.yaw), wall).toBeCloseTo(-1, 9);
    }
  });

  it('refuses an unknown face', () => {
    expect(() => markerPlacement({ ...room, entrance: { ...door, wall: 'west' }, face: 'top' }))
      .toThrow(/unknown face/);
  });
});

describe('markerLayout', () => {
  // Set in Inter since the overhaul, every real question fits one row on its plate
  // (0.76 m tall, under the 1.16 m two-row mono plate), and the plate is only as long
  // as its text: a sign over a door, not a band along the wall.
  it('sets every real question in one row, on a plate no longer than its text needs', () => {
    for (const id of WING_ORDER) {
      const laid = markerLayout({ question: WING_IDENTITIES[id].question, topic: WING_IDENTITIES[id].topic });
      expect(laid.rows, id).toBe(1);
      expect(laid.height, id).toBeLessThan(1.16 - 0.22 * 1.2);
      expect(laid.width, id).toBeLessThanOrEqual(MARKER_WIDTH);
    }
  });

  it('gives a question that wraps one more row of plate', () => {
    const question = WING_IDENTITIES.gallery.question;
    const one = markerLayout({ question, width: MARKER_WIDTH });
    const two = markerLayout({ question, width: 3.2 });
    expect(two.rows).toBe(2);
    expect(two.height - one.height).toBeCloseTo(0.2 * 1.15, 9);
  });

  it('sets the architecture question in one row on its 6.4 m plate', () => {
    const laid = markerLayout({ question: WING_IDENTITIES.softwareArchitecture.question, width: 6.4 });
    expect(laid.rows).toBe(1);
  });

  it('keeps the question above the topic line on every sign', () => {
    for (const id of WING_ORDER) {
      const laid = markerLayout({ question: WING_IDENTITIES[id].question });
      const questionBottom = laid.questionY - laid.rows * 0.2 * 1.15;
      expect(questionBottom, id).toBeGreaterThan(laid.topicY);
      expect(laid.topicY - 0.075 * 1.15, id).toBeGreaterThan(-laid.height / 2);
    }
  });
});

/**
 * Every wing's sign against the room it hangs in (audit-3): the Gallery's was cut
 * through by the mezzanine deck, and the architecture sign stood 8 cm into the AI
 * wing's ceiling. Read from the SIGN and ROOM each wing builds with, so the check is
 * of the numbers the museum uses, not a copy of them.
 */
describe('wing signs', () => {
  const SIGNS = {
    foundations, algorithms, dataStructures, graphics, ai, architecture, gallery, future,
  };
  const ROOMS = [
    atrium.ROOM, foundations.ROOM, algorithms.ROOM, dataStructures.ROOM, graphics.ROOM,
    graphics.THRESHOLD_ROOM, ai.ROOM, HALL, gallery.ROOM, future.ROOM,
  ];
  const SLABS = [{
    name: 'mezzanine deck',
    min: { x: DECK_WEST_X, y: DECK_Y - DECK_THICKNESS, z: NORTH_Z },
    max: { x: EAST_X, y: DECK_Y, z: SOUTH_Z },
  }];
  const CLEARANCE = 0.03;
  const overlaps = (a, b) => ['x', 'y', 'z'].every((k) => a.min[k] < b.max[k] && b.min[k] < a.max[k]);
  const roomsAt = (x, z) => ROOMS.filter(({ size, position }) => (
    Math.abs(x - position.x) <= size.x / 2 && Math.abs(z - position.z) <= size.z / 2
  ));

  it('hangs every sign in exactly one room, the one it faces', () => {
    for (const [id, wing] of Object.entries(SIGNS)) {
      const box = markerBox(wing.SIGN);
      const x = (box.min.x + box.max.x) / 2 + box.facing.x * 0.1;
      const z = (box.min.z + box.max.z) / 2 + box.facing.z * 0.1;
      expect(roomsAt(x, z).length, id).toBe(1);
    }
  });

  it('keeps every sign under the ceiling of the room it hangs in', () => {
    for (const [id, wing] of Object.entries(SIGNS)) {
      const box = markerBox(wing.SIGN);
      const x = (box.min.x + box.max.x) / 2 + box.facing.x * 0.1;
      const z = (box.min.z + box.max.z) / 2 + box.facing.z * 0.1;
      const [room] = roomsAt(x, z);
      const ceiling = room.position.y + room.size.y;
      expect(box.max.y, `${id}: top ${box.max.y.toFixed(3)} vs ceiling ${ceiling}`)
        .toBeLessThanOrEqual(ceiling - CLEARANCE);
    }
  });

  it('keeps every sign over its own doorway', () => {
    // A two-row plate at the default rise overlaps the opening's head by 8 cm, as it
    // always has: a sign hung over a door. What must not happen is a sign that sits
    // in the opening, so the plate's centre is held above the head.
    for (const [id, wing] of Object.entries(SIGNS)) {
      const box = markerBox(wing.SIGN);
      expect((box.min.y + box.max.y) / 2, id).toBeGreaterThan(wing.SIGN.entrance.height);
      expect(box.min.y, id).toBeGreaterThan(wing.SIGN.entrance.height - 0.1);
    }
  });

  it('cuts through no slab', () => {
    for (const [id, wing] of Object.entries(SIGNS)) {
      const box = markerBox(wing.SIGN);
      for (const slab of SLABS) expect(overlaps(box, slab), `${id} / ${slab.name}`).toBe(false);
    }
  });

  it('would have caught the two signs audit-3 found', () => {
    const { rise: _rise, ...galleryAtDefault } = gallery.SIGN;
    expect(overlaps(markerBox(galleryAtDefault), SLABS[0])).toBe(true);
    // The architecture sign's plate was 1.16 m then; at its default site that
    // plate stood into the ceiling. Today's plates are shorter, so measure that one.
    const { width: _width, ...architectureAtDefault } = architecture.SIGN;
    const box = markerBox(architectureAtDefault);
    expect((box.min.y + box.max.y) / 2 + 1.16 / 2).toBeGreaterThan(ai.ROOM.size.y);
  });
});

describe('the briefings speak to someone with no computer science', () => {
  const ids = Object.keys(BRIEFINGS);

  it('has dropped the terms of art from every CONCEPT opening', () => {
    // The review's finding: "recursive-descent parsing that encodes operator precedence
    // as tree shape" is meaningless to most readers, including most admissions
    // officers. A term may still appear, but the plain sentence has to come first.
    const openers = /^(Lexing|Minimax|Percentiles|Iterative constraint|Time complexity|Responsibility boundaries|Directional matrix|A polynomial|Bresenham|Separation of policy|Frame preprocessing|Lookahead scheduling|Gravity-fed|Program structure|A document model)/;
    for (const id of ids) {
      expect(BRIEFINGS[id].concept, id).not.toMatch(openers);
    }
  });

  it('explains rather than labels', () => {
    // Every line this replaced was a "Term: definition" label — "Time complexity made
    // physical: O(n) scanning against O(1) average hashing" — which names an idea to
    // someone who already has it and conveys nothing to anyone else. A leading colon
    // is the signature, so it is what gets asserted against. A verb keyword list was
    // tried first and was too brittle to be worth the failures it produced.
    for (const id of ids) {
      const { concept } = BRIEFINGS[id];
      expect(concept.length, id).toBeGreaterThan(80);
      const colon = concept.indexOf(':');
      expect(colon === -1 || colon > 40, `${id} still reads as a label: ${concept}`).toBe(true);
    }
  });

  it('attaches a human meaning to the numbers it quotes', () => {
    // A number without its consequence teaches nothing. 143,091 has to come with what
    // it buys, and 549,946 has to come with the comparison.
    expect(BRIEFINGS['spell-checker'].concept).toMatch(/143,091/);
    expect(BRIEFINGS['spell-checker'].concept).toMatch(/five|5\b/);
    expect(BRIEFINGS['tic-tac-toe'].concept).toMatch(/549,946/);
    expect(BRIEFINGS['tic-tac-toe'].concept).toMatch(/twenty-six times|26 times/);
  });

  it('connects MATTERS to something outside this building', () => {
    /**
     * A curated allowlist, and the curation is the point rather than a nuisance.
     *
     * MATTERS exists to tell a visitor why anyone outside computer science should
     * care, which requires naming something they have actually encountered. This list
     * is deliberately not open-ended: adding a new exhibit means adding its concrete
     * anchor here, which forces whoever writes the copy to have picked one.
     *
     * Three lines failed this when it was first written and two of them were genuinely
     * weak — "Choosing where to keep your data is choosing which question you want
     * answered quickly" is true, elegant, and anchors to nothing a stranger has ever
     * touched. They were rewritten rather than the test loosened. The third failure
     * was this list missing a word the copy had legitimately used.
     */
    const anchors = /spreadsheet|search box|route planner|screen|window|page|phone book|phone|dictionary|calculator|audio|sound|undo|score|\bprogram\b|\bapp\b|difficulty setting|game/i;
    for (const id of ids) {
      expect(BRIEFINGS[id].matters, `${id}: ${BRIEFINGS[id].matters}`).toMatch(anchors);
    }
  });
});
