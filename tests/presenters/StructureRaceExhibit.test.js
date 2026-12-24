import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { blockWidth } from '../../src/ui3d/TextMetrics.js';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';
import { ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';
import { hexToLinear, luminance, BLOOM_SAFE_LUMINANCE } from '../../src/core/DisplayTransform.js';
import { TILE_APPEARANCE, TILE_STATE } from '../../src/exhibits/mazeExplorer/presenter/TileStateMapper.js';

/**
 * The Structure Race built for real (presenter, RaceStepper and its three
 * lookup cores, the Exhibit base, real Rapier), in the south alcove pose
 * DataStructures.js gives it (facing -1). troika's `sync` is stubbed: it would
 * fetch the font in a worker.
 */

let StructureRaceExhibit;
let RaceTrack;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ StructureRaceExhibit } = await import('../../src/exhibits/structureRace/presenter/StructureRaceExhibit.js'));
  RaceTrack = await import('../../src/exhibits/structureRace/presenter/RaceTrack.js');
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

const AT = { x: 30, y: 0, z: -8.1 };

async function built({ reduced = false } = {}) {
  const exhibit = new StructureRaceExhibit({ position: { ...AT }, facing: -1 });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const ENTER = { text: [], backspaces: 0, submitPressed: true };

function race(e) {
  e.onIntent(ENTER);
  for (let i = 0; i < 600 && e._racing; i += 1) e.tick(1 / 60, { docked: true });
  expect(e._racing).toBe(false);
}

describe('StructureRaceExhibit — footprint and approach', () => {
  it('tags the console body and the standing panel, and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['structure-race:plinth', 'structure-race:panel']);
    expect(apparatus[0].size.x).toBeCloseTo(2.3, 6); // the panel width its alcove was planned for
    expect(apparatus[0].size.y).toBeCloseTo(0.86, 6);
    expect(e.footprintClearance()).toEqual([]);
    expect(e.registerColliders()).toHaveLength(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('asks for E from the floor and names Enter once docked, on a plate that fits both', async () => {
    const e = await built();
    expect(e.prompt).toBe('RACE  [E]');
    expect(e.dockedPrompt).toBe('RACE  [ENTER]');
    const width = e.plate._geometry.parameters.width;
    for (const label of [e.prompt, e.dockedPrompt]) {
      expect(blockWidth(label, { size: TYPE_SCALE.caption, letterSpacing: 0.14 }), label).toBeLessThan(width - 0.05);
    }
    expect(e.plate.group.position.z - 0.006).toBeLessThan(e.track.bodyFrontZ);
    e.onEngage();
    expect(e.plate._label).toBe('RACE  [ENTER]');
  });

  it('stops the plate breathing for a reduced-motion visitor', async () => {
    const e = await built({ reduced: true });
    e.setProximate(true);
    const seen = new Set();
    for (let i = 0; i < 240; i += 1) {
      e.tick(1 / 60, { docked: false });
      if (i > 120) seen.add(e.plate._material.emissiveIntensity.toFixed(4));
    }
    expect([...seen]).toEqual([ENGAGE_PEAK_EMISSIVE.toFixed(4)]);
  });
});

describe('RaceTrack — layout', () => {
  it("ends every lane label before its lane's first light", async () => {
    const e = await built();
    const { track } = e;
    // audit-6: 'HASH TABLE' ended at -0.775, inside tile 0 (-0.796..-0.754).
    const firstTileLeft = track.tileX(0) - 0.042 / 2;
    for (const { label } of RaceTrack.LANES) {
      const right = -track.halfX + 0.04 + blockWidth(label, RaceTrack.LANE_LABEL);
      expect(firstTileLeft - right, label).toBeGreaterThanOrEqual(0.03);
    }
    // And the two-character counters still clear the last light on the right.
    const lastTileRight = track.tileX(31) + 0.042 / 2;
    const counterLeft = track.halfX - 0.04 - blockWidth('32', { size: TYPE_SCALE.caption });
    expect(counterLeft - lastTileRight).toBeGreaterThan(0.1);
    expect(track.halfX * 2).toBeCloseTo(2.3, 6);
  });

  it('draws the 96 lights as one instanced mesh', async () => {
    const e = await built();
    const meshes = [];
    e.track.group.traverse((n) => { if (n.isMesh && !(n instanceof Text)) meshes.push(n); });
    // plinth and panel (3 each), the lights, the lever base, its handle and the legend's keys (audit-6: 96 light meshes).
    expect(meshes).toHaveLength(10);
    const lights = meshes.find((m) => m.isInstancedMesh);
    expect(lights.count).toBe(96);
  });
});

describe('RaceTrack — the answer is the brightest light', () => {
  const lum = ({ hex, intensity }) => luminance(hexToLinear(hex)) * intensity;

  it('rises idle < checked < current < match, the match half again the current and bloom-safe', () => {
    const { APPEARANCE: A } = RaceTrack;
    const order = ['idle', 'checked', 'current', 'match'].map((k) => lum(A[k]));
    for (let i = 1; i < order.length; i += 1) expect(order[i]).toBeGreaterThan(order[i - 1]);
    expect(lum(A.match) / lum(A.current)).toBeGreaterThanOrEqual(1.5);
    expect(lum(A.match)).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
    expect(A.current.intensity).toBe(1.0);
    expect(A.match.intensity).toBe(2.25);
  });

  it("speaks the maze's language: checked, current and match are its visited, frontier and path", () => {
    const { APPEARANCE: A } = RaceTrack;
    expect(A.checked).toEqual(TILE_APPEARANCE[TILE_STATE.VISITED]);
    expect(A.current).toEqual(TILE_APPEARANCE[TILE_STATE.FRONTIER]);
    expect(A.match).toEqual(TILE_APPEARANCE[TILE_STATE.PATH]);
  });
});

describe('StructureRaceExhibit — a race', () => {
  it('costs the array and the list all 32 steps and the table 2, lit on the lights that did the work', async () => {
    const e = await built();
    race(e);
    expect(['array', 'list', 'table'].map((l) => e.track._counters[l].text)).toEqual(['32', '32', '2']);
    expect(e.track.laneTile('array', 31)).toBe('match');
    expect(e.track.laneTile('array', 30)).toBe('checked');
    expect(e.track.laneTile('list', 31)).toBe('match');
    const table = Array.from({ length: 32 }, (_, i) => e.track.laneTile('table', i));
    expect(table.filter((k) => k === 'match')).toHaveLength(1);
    expect(e.track._statusText.text).toBe('DONE');
  });

  it('fast-forwards on a second Enter and typesets each counter once at the end', async () => {
    const e = await built();
    e.onIntent(ENTER);
    e.tick(0.06, { docked: true }); // one step in
    // `sync` is the prototype's mock, shared by every text: count this counter's calls.
    const sync = vi.mocked(Text.prototype.sync);
    const counter = e.track._counters.array;
    sync.mockClear();
    e.onIntent(ENTER);
    expect(e._racing).toBe(false);
    expect(counter.text).toBe('32');
    expect(sync.mock.contexts.filter((t) => t === counter)).toHaveLength(1);
  });

  it('reads no lane snapshot while stepping', async () => {
    const e = await built();
    e.onIntent(ENTER);
    const spies = ['array', 'list', 'table'].map((lane) => vi.spyOn(e.core[lane], 'state', 'get'));
    for (let i = 0; i < 600 && e._racing; i += 1) e.tick(1 / 60, { docked: true });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('switches to the absent query and back to idle lights', async () => {
    const e = await built();
    race(e);
    e.onIntent({ text: ['2'], backspaces: 0, submitPressed: false });
    expect(Array.from({ length: 32 }, (_, i) => e.track.laneTile('array', i)).every((k) => k === 'idle')).toBe(true);
    race(e);
    expect(['array', 'list'].map((l) => e.track._counters[l].text)).toEqual(['32', '32']);
    expect(e.track.laneTile('array', 31)).toBe('checked');
  });
});
