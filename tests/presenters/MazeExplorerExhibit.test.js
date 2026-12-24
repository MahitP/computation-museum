import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { V_FOV_DEG } from '../../src/core/DockFraming.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { computeTileStates } from '../../src/exhibits/mazeExplorer/presenter/TileStateMapper.js';
import { consoleFrontZFor } from '../../src/exhibits/mazeExplorer/presenter/MazeBoard.js';

/**
 * The Maze Explorer built for real (presenters, Search and Grid cores, the
 * Exhibit base with its briefing and reflection, real Rapier). troika's `sync`
 * is stubbed because it would fetch the font in a worker.
 */

let MazeExplorerExhibit;
let allDiegeticTexts;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ MazeExplorerExhibit } = await import('../../src/exhibits/mazeExplorer/presenter/MazeExplorerExhibit.js'));
  ({ allDiegeticTexts } = await import('../../src/ui3d/DiegeticText.js'));
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

/** Where Algorithms.js stands it: x 17, and the alcove centre (-24.6) plus 1.05. */
const AT = { x: 17, y: 0, z: -23.55 };

async function built({ reduced = false } = {}) {
  const exhibit = new MazeExplorerExhibit({ position: { ...AT } });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const worldBox = (object) => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
};
const keys = (...text) => ({ text, backspaces: 0, submitPressed: false });
const ENTER = { text: [], backspaces: 0, submitPressed: true };

/** The docked camera, the way CameraRig frames a dock: at dockPosition, looking at dockLookAt. */
function dockCamera(exhibit, aspect) {
  const camera = new THREE.PerspectiveCamera(V_FOV_DEG, aspect, 0.1, 400);
  const d = exhibit.dockPosition;
  const l = exhibit.dockLookAt;
  camera.position.set(d.x, d.y, d.z);
  camera.lookAt(l.x, l.y, l.z);
  camera.updateMatrixWorld(true);
  return new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
}

describe('MazeExplorerExhibit — framing is authored before the briefing is sited', () => {
  it('knows its real dock in the constructor: 2.5 m beyond the 1.66 m console front', () => {
    const e = new MazeExplorerExhibit({ position: { ...AT } });
    expect(consoleFrontZFor(21)).toBeCloseTo(1.66, 12);
    expect(e.dockPosition.z).toBeCloseTo(AT.z + 1.66 + 2.5, 12);
    expect(e.operatePosition.z).toBeCloseTo(AT.z + 1.66 + 2.5 + 0.8, 12);
  });

  it('stands the briefing and the reflection behind the dock camera, out of the docked frame', async () => {
    const e = await built();
    expect(e.briefing).toBeTruthy();
    expect(e.reflection).toBeTruthy();
    for (const lectern of [e.briefing, e.reflection]) {
      const box = worldBox(lectern.group);
      // They used to stand at z 3.45 from the origin, between the console and the camera.
      expect(box.min.z).toBeGreaterThan(e.dockPosition.z);
      for (const aspect of [16 / 10, 16 / 9, 4 / 3, 21 / 9]) {
        expect(dockCamera(e, aspect).intersectsBox(box)).toBe(false);
      }
    }
  });
});

describe('MazeExplorerExhibit — footprint, approach and plate', () => {
  it('tags the table as its apparatus and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['maze-explorer:table']);
    expect(apparatus[0].size.y).toBeCloseTo(0.81, 6); // floor to the slab's underside
    expect(apparatus[0].position.z + apparatus[0].size.z / 2).toBeCloseTo(AT.z + 1.66, 6);
    expect(e.footprintClearance()).toEqual([]);
    e.registerColliders();
    expect(e._colliders.length).toBe(e.footprints().length);
  });

  it('is still the candidate where Escape leaves the visitor (its operate position)', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('approaches on E and, docked, names the key that runs it', async () => {
    const e = await built();
    expect(e.prompt).toBe('RUN  [E]');
    expect(e.dockedPrompt).toBe('RUN  [ENTER]');
    expect(e.plate.label).toBe('RUN  [E]');
  });

  it('seats the engage plate in its brass strip on the pedestal, not proud of it', async () => {
    const e = await built();
    const table = worldBox(e.group.getObjectByName('table'));
    const seat = worldBox(e.group.getObjectByName('engageBezel'));
    const plate = worldBox(e.plate.group.children[0]);
    expect(plate.min.z).toBeLessThan(table.max.z); // its back is in the recess
    expect(plate.max.z).toBeLessThan(seat.max.z); // its face is behind the bezel's
  });

  it('stops the plate breathing for a reduced-motion visitor, and keeps it lit', async () => {
    const sample = async (reduced) => {
      const e = await built({ reduced });
      e.setProximate(true);
      const seen = [];
      for (let i = 0; i < 240; i += 1) {
        e.tick(1 / 60, { docked: false });
        if (i >= 180) seen.push(e.plate._material.emissiveIntensity);
      }
      return { min: Math.min(...seen), max: Math.max(...seen) };
    };
    const still = await sample(true);
    expect(still.max - still.min).toBeLessThan(1e-3);
    expect(still.min).toBeGreaterThan(0.95); // lit: ENGAGE_PEAK_EMISSIVE is 1
    const breathing = await sample(false);
    expect(breathing.max - breathing.min).toBeGreaterThan(0.05);
  });
});

describe('MazeExplorerExhibit — MAX speed', () => {
  it('runs the whole search in one tick and syncs the board once, to the final state', async () => {
    const e = await built();
    e.onEngage();
    e.onIntent(keys('=', '=', '=')); // STEP -> SLOW -> FAST -> MAX
    expect(e._speedLevel).toBe(3);
    const sync = vi.spyOn(e.board, 'syncTiles');
    const readout = vi.spyOn(e.board, 'setReadout');
    e.onIntent(ENTER);
    sync.mockClear();
    readout.mockClear();

    e.tick(1 / 60, { docked: true });
    expect(e._done).toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(readout).toHaveBeenCalledTimes(1);
    // The seed's own comparison table: BFS expands 186 and finds a 49-cell path.
    const state = e.core.state;
    expect(state.expansions).toBe(186);
    expect(state.path).toHaveLength(49);
    expect(e.board._previousStates).toEqual(computeTileStates({ grid: e._grid, state }));
    expect(readout.mock.calls[0][0].status).toBe('DONE — PATH FOUND (49)');
  });

  it('at SLOW, touches the board only on ticks that took a step', async () => {
    const e = await built();
    e.onEngage();
    e.onIntent(keys('='));
    e.onIntent(ENTER);
    const sync = vi.spyOn(e.board, 'syncTiles');
    for (let i = 0; i < 60; i += 1) e.tick(1 / 60, { docked: true }); // 1 s at 0.32 s a step
    expect(e.core.state.expansions).toBe(3);
    expect(sync).toHaveBeenCalledTimes(3);
  });
});

describe('MazeExplorerExhibit.dispose', () => {
  it('releases every text it made', async () => {
    const before = allDiegeticTexts().size;
    const e = await built();
    e.dispose();
    e.disposeBriefing();
    expect(allDiegeticTexts().size).toBe(before);
  });
});
