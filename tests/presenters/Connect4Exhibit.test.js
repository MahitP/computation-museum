import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { layoutControlLegend } from '../../src/ui3d/ControlLegend.js';
import { blockWidth } from '../../src/ui3d/TextMetrics.js';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';
import { ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';

/**
 * Connect Four built for real (presenter, Board and WinScan cores, the Exhibit
 * base, real Rapier), in the south alcove pose Algorithms.js gives it
 * (facing -1). troika's `sync` is stubbed: it would fetch the font in a worker,
 * and nothing here measures a glyph troika laid out.
 */

let Connect4Exhibit;
let lipLayout;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ Connect4Exhibit } = await import('../../src/exhibits/connect4/presenter/Connect4Exhibit.js'));
  ({ lipLayout } = await import('../../src/exhibits/connect4/presenter/Connect4Board.js'));
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

const AT = { x: 4.5, y: 0, z: -8.2 };

async function built({ reduced = false } = {}) {
  const exhibit = new Connect4Exhibit({ position: { ...AT }, facing: -1 });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const drop = (e, col) => e.onIntent({ text: [String(col + 1)], backspaces: 0, submitPressed: false });

/** Ticks docked until the sweep the last drop started has finished. */
function finishScan(e) {
  for (let i = 0; i < 400 && e._scan; i += 1) e.tick(1 / 60, { docked: true });
  expect(e._scan).toBeNull();
}

/** Draw calls the board's own meshes cost (text excluded): an InstancedMesh with count 0 draws nothing. */
function boardDraws(e) {
  let draws = 0;
  e.board.group.traverse((node) => {
    if (!node.isMesh || node instanceof Text || !node.visible) return;
    if (node.isInstancedMesh && node.count === 0) return;
    draws += 1;
  });
  return draws;
}

describe('Connect4Exhibit — footprint and approach', () => {
  it('tags the plinth and the standing panel, and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['connect-4:plinth', 'connect-4:panel']);
    const plinth = apparatus[0];
    expect(plinth.size.x).toBeCloseTo(1.35, 6);
    expect(plinth.size.y).toBeCloseTo(0.35, 6);
    expect(plinth.size.z).toBeCloseTo(0.53, 6);
    expect(e.footprintClearance()).toEqual([]);
    expect(e.registerColliders()).toHaveLength(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('asks for E from the floor and names the column keys once docked', async () => {
    const e = await built();
    expect(e.prompt).toBe('DROP  [E]');
    expect(e.dockedPrompt).toBe('DROP  [1-7]');
    e.onEngage();
    expect(e.plate._label).toBe('DROP  [1-7]');
    e.onRelease();
    expect(e.plate._label).toBe('DROP  [E]');
  });

  it('fits both plate labels on the plate and sits it on the plinth face', async () => {
    const e = await built();
    const width = e.plate._geometry.parameters.width;
    for (const label of [e.prompt, e.dockedPrompt]) {
      expect(blockWidth(label, { size: TYPE_SCALE.caption, letterSpacing: 0.14 }), label).toBeLessThan(width - 0.05);
    }
    // Seated in its brass strip: its back face inside the plinth body's front.
    expect(e.plate.group.position.z - 0.006).toBeLessThan(e.board.bodyFrontZ);
  });

  it('stops the plate breathing for a reduced-motion visitor', async () => {
    const samples = async (reduced) => {
      const e = await built({ reduced });
      e.setProximate(true);
      const seen = new Set();
      for (let i = 0; i < 240; i += 1) {
        e.tick(1 / 60, { docked: false });
        if (i > 120) seen.add(e.plate._material.emissiveIntensity.toFixed(4));
      }
      return seen;
    };
    expect([...await samples(true)]).toEqual([ENGAGE_PEAK_EMISSIVE.toFixed(4)]);
    expect((await samples(false)).size).toBeGreaterThan(10);
  });
});

describe('Connect4Board — three instanced draws for the 42 cells', () => {
  it('draws the sockets once and nothing for discs or rings at rest', async () => {
    const e = await built();
    // audit-6: 42 socket meshes and 42 transparent rings at opacity 0, all drawn.
    expect(e.board._holes.count).toBe(42);
    expect(e.board._discs.count).toBe(0);
    expect(e.board._rings.count).toBe(0);
    // plinth and panel (3 each), rack, sockets, lever base, its handle, the legend's keys.
    expect(boardDraws(e)).toBe(11);
  });

  it('bounds the packed meshes over the whole grid, so a disc played later is never culled', async () => {
    const e = await built();
    for (const mesh of [e.board._discs, e.board._rings]) {
      expect(mesh.boundingSphere.radius).toBeGreaterThan(0.5); // the grid is 1.05 x 0.9 m
    }
  });

  it('packs played discs with their player, and lights at most one window while scanning', async () => {
    const e = await built();
    drop(e, 3);
    expect(e.board.discCells()).toEqual([{ row: 5, col: 3, player: 1 }]);
    let widest = 0;
    for (let i = 0; i < 400 && e._scan; i += 1) {
      e.tick(1 / 60, { docked: true });
      widest = Math.max(widest, e.board._rings.count);
    }
    expect(widest).toBe(4);
    expect(e.board._rings.count).toBe(0);
    drop(e, 3);
    finishScan(e);
    expect(e.board.discCells()).toEqual([{ row: 4, col: 3, player: 2 }, { row: 5, col: 3, player: 1 }]);
    expect(boardDraws(e)).toBe(12);
  });

  it('locks the winning four and clears everything on reset', async () => {
    const e = await built();
    for (const col of [0, 1, 0, 1, 0, 1, 0]) { drop(e, col); finishScan(e); }
    expect(e.core.state.winner).toBe(1);
    const rings = e.board.litRings();
    expect(rings.map(({ row, col, kind }) => `${row},${col},${kind}`).sort())
      .toEqual(['2,0,win', '3,0,win', '4,0,win', '5,0,win']);
    expect(e.board._statusText.text).toBe('PLAYER 1 WINS');

    e.onIntent({ text: ['r'], backspaces: 0, submitPressed: false });
    expect(e.board._rings.count).toBe(0);
    expect(e.board._discs.count).toBe(0);
    expect(e.board._statusText.text).toBe("PLAYER 1'S TURN");
  });

  it('keeps the reset lever off the [R] RESET legend it used to cover', () => {
    const boardWidth = 7 * 0.15;
    const { legend, lever } = lipLayout({ boardWidth });
    const size = TYPE_SCALE.caption;
    // The legend is laid flat, so a caption row spans its line height in z.
    const rowHalf = (size * 1.45) / 2;
    for (const slot of layoutControlLegend({ entries: legend.entries, width: legend.width, size })) {
      const half = blockWidth(`${slot.keys} ${slot.label}`, { size, letterSpacing: 0.005 }) / 2;
      // Nearest point of the text box to the lever's centre.
      const dx = Math.max(slot.x - half - lever.x, 0, lever.x - (slot.x + half));
      const dz = Math.max(legend.z - rowHalf - lever.z, 0, lever.z - (legend.z + rowHalf));
      expect(Math.hypot(dx, dz), `${slot.keys} ${slot.label}`).toBeGreaterThan(lever.radius + 0.03);
    }
    // Still on the lip, in front of the panel face (z 0).
    expect(lever.z - lever.radius).toBeGreaterThan(0.05);
  });

  it('disposes what it made, and leaves the library material alone', async () => {
    const e = await built();
    const spies = [e.board._holeMaterial, e.board._discMaterial, e.board._ringMaterial, e.board._rackMaterial]
      .map((m) => vi.spyOn(m, 'dispose'));
    const shared = e.board.group.children.find((n) => n.name === 'plinth').children[0].material;
    const sharedSpy = vi.spyOn(shared, 'dispose');
    e.dispose();
    for (const spy of spies) expect(spy).toHaveBeenCalled();
    expect(sharedSpy).not.toHaveBeenCalled();
  });
});

describe('Connect4Exhibit — snapshots', () => {
  it('reads the core state twice per drop, not four times', async () => {
    const e = await built();
    const getter = vi.spyOn(e.core, 'state', 'get');
    drop(e, 2);
    expect(getter).toHaveBeenCalledTimes(2);
    getter.mockRestore();
  });

  it('keeps the world position of the board where Algorithms.js put it', async () => {
    const e = await built();
    const p = e.group.getWorldPosition(new THREE.Vector3());
    expect([p.x, p.z]).toEqual([AT.x, AT.z]);
  });
});
