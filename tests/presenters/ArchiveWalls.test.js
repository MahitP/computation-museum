import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import {
  buildArchive, coreTextRects, CORE_SITES, EAST_WALL, shelfLayout, CARD,
} from '../../src/world/wings/Archive.js';
import { CORE, TIMELINE } from '../../src/exhibits/archive/story.js';
import { CORPUS } from '../../src/exhibits/archive/corpus.js';
import { tallyLanguages } from '../../src/exhibits/archive/core/Provenance.js';
import { layoutStations, stationWidth } from '../../src/exhibits/archive/core/Timeline.js';
import { allDiegeticTexts } from '../../src/ui3d/DiegeticText.js';
import { wrapRowsSans } from '../../src/ui3d/TextMetrics.js';
import { RoomBuilder } from '../../src/world/build/RoomBuilder.js';

/**
 * The Archive's walls: where its text sits against the door, the side walls and the
 * floor, and that its texts are torn down with the room (audit-7).
 */

const overlap = (a, b) => a.zMin < b.zMax && b.zMin < a.zMax && a.yMin < b.yMax && b.yMin < a.yMax;

describe('the core texts on the east wall', () => {
  const rects = coreTextRects(CORE);
  const door = {
    zMin: EAST_WALL.door.zMin, zMax: EAST_WALL.door.zMax, yMin: 0, yMax: EAST_WALL.door.yMax,
  };

  it('places all four', () => {
    expect(rects.map((r) => r.id).sort()).toEqual(Object.keys(CORE_SITES).sort());
  });

  it('keeps every block out of the doorway, with 0.25 m to spare', () => {
    const margin = 0.25;
    const grown = {
      zMin: door.zMin - margin, zMax: door.zMax + margin, yMin: 0, yMax: door.yMax + margin,
    };
    for (const rect of rects) expect(overlap(rect, grown), rect.id).toBe(false);
  });

  it('keeps the blocks apart', () => {
    for (const a of rects) {
      for (const b of rects) if (a !== b) expect(overlap(a, b), `${a.id} / ${b.id}`).toBe(false);
    }
  });

  it('keeps every block on the wall, clear of the corners and under the wall top', () => {
    for (const rect of rects) {
      expect(rect.zMin, rect.id).toBeGreaterThan(EAST_WALL.zMin + 0.1);
      expect(rect.zMax, rect.id).toBeLessThan(EAST_WALL.zMax - 0.1);
      expect(rect.yMax, rect.id).toBeLessThan(EAST_WALL.yMax - 0.5);
      expect(rect.yMin, rect.id).toBeGreaterThan(0.9);
    }
  });

  it('would have caught the paragraph in the doorway', () => {
    const old = { ...CORE.find((item) => item.id === 'ahead') };
    // The old site: z 0, heading at 1.62, 5.4 m wide.
    const rows = wrapRowsSans(old.body, 5.4, 0.072, 0.015);
    const oldRect = { zMin: -2.7, zMax: 2.7, yMin: 1.62 - 0.17 - rows * 0.072 * 1.5, yMax: 1.62 + 0.116 };
    expect(overlap(oldRect, door)).toBe(true);
  });
});

describe('the journey on the south wall', () => {
  // The Archive's own numbers: span SIZE.x - 0.43, side walls' inner faces at +-7.825.
  const SPAN = 16 - 0.43;
  const INNER_FACE = 8 - 0.175;
  const centres = layoutStations({ count: TIMELINE.length, span: SPAN });
  const width = stationWidth({ count: TIMELINE.length, span: SPAN });

  it('keeps both end plates off the side walls', () => {
    for (const centre of centres) expect(Math.abs(centre) + width / 2).toBeLessThan(INNER_FACE - 0.1);
  });

  it('fits every station title and body on its 1.5 m plate', () => {
    // Title top at 2.92 (0.1), body top at 2.5 (0.07); plate 2.55 +- 0.75.
    const textWidth = width - 0.2;
    for (const station of TIMELINE) {
      const titleRows = wrapRowsSans(station.title, textWidth, 0.1);
      const bodyRows = wrapRowsSans(station.body, textWidth, 0.07);
      expect(2.92 - titleRows * 0.1 * 1.45, station.title).toBeGreaterThan(2.5);
      expect(2.5 - bodyRows * 0.07 * 1.45, station.title).toBeGreaterThan(2.55 - 0.75 + 0.03);
      expect(wrapRowsSans(station.when, textWidth, 0.125), station.when).toBe(1);
    }
  });
});

describe('the shelf', () => {
  const shelf = shelfLayout({ tiers: tallyLanguages(CORPUS) });

  it('puts IN PROGRESS just under the last rail, at about 0.75 m', () => {
    const lastRail = shelf.rails[shelf.rails.length - 1];
    expect(shelf.inProgressY).toBeCloseTo(0.75, 9);
    // Its 0.095 m line (block +-0.069 at line height 1.45) clears the 5 cm rail.
    expect(shelf.inProgressY + 0.095 * 1.45 / 2).toBeLessThan(lastRail - 0.025);
  });

  it('matches the rows the shelf has always had', () => {
    const [java, python] = shelf.tiers;
    expect(java.rowYs[0]).toBeCloseTo(4.25, 9);
    expect(java.rowYs[1]).toBeCloseTo(4.25 - (CARD.h + 0.34), 9);
    expect(python.rowYs).toHaveLength(1);
    expect(python.rowYs[0]).toBeCloseTo(1.43, 9);
  });
});

describe('the Archive builds and tears down its wall texts', () => {
  let sync;
  beforeAll(() => {
    sync = vi.spyOn(Text.prototype, 'sync').mockImplementation(function stubSync() { return this; });
  });
  afterAll(() => { sync.mockRestore(); });

  const materials = { get: () => new THREE.MeshBasicMaterial() };
  const physics = new Proxy({}, { get: () => () => ({}) });

  it('puts no text in the doorway once built', async () => {
    const rooms = new RoomBuilder({ materials, physics });
    const { sector } = await buildArchive({ rooms, materials, ctx: { physics } });
    sector.group.updateWorldMatrix(true, true);
    const at = new THREE.Vector3();
    const inDoor = [];
    sector.group.traverse((node) => {
      if (!(node instanceof Text)) return;
      node.getWorldPosition(at);
      if (Math.abs(at.x - EAST_WALL.faceX) < 0.1 && Math.abs(at.z) < 2 && at.y < EAST_WALL.door.yMax) {
        inDoor.push(node.text.slice(0, 30));
      }
    });
    expect(inDoor).toEqual([]);
    sector.dispose();
  });

  it('removes every one of them from the culler\'s live set when the sector is disposed', async () => {
    const rooms = new RoomBuilder({ materials, physics });
    const before = new Set(allDiegeticTexts());
    const { sector } = await buildArchive({ rooms, materials, ctx: { physics } });
    const made = [...allDiegeticTexts()].filter((t) => !before.has(t));
    // The shelf alone has 25 texts; the whole room well over a hundred.
    expect(made.length).toBeGreaterThan(60);
    sector.dispose();
    const left = made.filter((t) => allDiegeticTexts().has(t));
    expect(left.map((t) => String(t.text).slice(0, 24))).toEqual([]);
  });
});
