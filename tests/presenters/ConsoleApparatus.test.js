import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { TYPE_SCALE } from '../../src/ui3d/DiegeticText.js';
import { blockWidth, interAdvance } from '../../src/ui3d/TextMetrics.js';
import { PALETTE } from '../../src/world/build/Materials.js';
import {
  stubTroika, buildExhibit, dockFrustum, worldBox,
} from './consoleHarness.js';

/**
 * The five console exhibits' shared furniture, checked on the real built objects:
 *
 *  - the plinth is the one apparatus footprint (spec A10), and the operate and dock
 *    points stay clear of it;
 *  - `frameWidth` is the console plus 0.1 m a side, not the museum's widest 3.9 m;
 *  - the light cyan title is backed by a darkTrim strip (it stood on concrete at
 *    1.25:1, audit-7) that sits behind the glyphs, covers their caps and stays inside
 *    the docked frame.
 */

const CONSOLES = [
  ['musicBox/presenter/MusicBoxExhibit.js', 'MusicBoxExhibit', 3.6],
  ['telemetry/presenter/TelemetryExhibit.js', 'TelemetryExhibit', 3.6],
  ['ticTacToe/presenter/TicTacToeExhibit.js', 'TicTacToeExhibit', 3.3],
  ['blackjackTable/presenter/BlackjackTableExhibit.js', 'BlackjackTableExhibit', 3.4],
  ['blackjackArchitecture/presenter/BlackjackArchitectureExhibit.js', 'BlackjackArchitectureExhibit', 3.6],
];

const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (hex) => 0.2126 * channel(((hex >> 16) & 255) / 255)
  + 0.7152 * channel(((hex >> 8) & 255) / 255) + 0.0722 * channel((hex & 255) / 255);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const built = new Map();

beforeAll(async () => {
  stubTroika();
  for (const [file, name] of CONSOLES) {
    const mod = await import(`../../src/exhibits/${file}`);
    // Facing +1 at an arbitrary spot, and turned round, as the wings stand them.
    built.set(name, [
      await buildExhibit(mod[name], { position: { x: 12, y: 0, z: -7 } }),
      await buildExhibit(mod[name], { position: { x: -4, y: 0, z: 9 }, facing: -1 }),
    ]);
  }
});

afterAll(() => { vi.restoreAllMocks(); });

describe.each(CONSOLES)('%s', (file, name, consoleWidth) => {
  const each = (fn) => () => { for (const e of built.get(name)) fn(e); };

  it('tags exactly its plinth as the apparatus footprint, with operate and dock clear', each((e) => {
    const tagged = [];
    e.group.traverse((n) => { if (n.userData?.footprint === true) tagged.push(n); });
    expect(tagged).toHaveLength(1);
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus).toHaveLength(1);
    // The casework group's solid bounds: the deck's outer edge, toe-kick to top.
    expect(apparatus[0].size.x).toBeCloseTo(consoleWidth, 5);
    expect(apparatus[0].size.y).toBeCloseTo(0.95, 5);
    expect(e.footprintClearance()).toEqual([]);
  }));

  it('seats its engage plate in a brass strip on the plinth front, on the plinth', each((e) => {
    // At +0.012 the plate's back face hung 6 mm proud of the plinth on nothing
    // (audit-7). Now it sits in a machined strip on the walnut body (the deck
    // overhangs it), as on Hello World: its face 1 mm behind the bezel's, its
    // back into the body.
    let plinth = null;
    e.group.traverse((n) => { if (n.userData?.footprint === true) plinth = n; });
    const body = worldBox(plinth.getObjectByName('plinthBody'));
    const seat = worldBox(e.group.getObjectByName('engageStrip'));
    const b = worldBox(e.plate.group.children[0]);
    const sign = Math.sign(e.dockPosition.z - e.position.z);
    const front = (box) => (sign > 0 ? box.max.z : -box.min.z);
    const back = (box) => (sign > 0 ? box.min.z : -box.max.z);
    expect(front(b)).toBeCloseTo(front(seat) - 0.001, 6);
    expect(back(b)).toBeLessThan(front(body));
    expect(b.min.x).toBeGreaterThan(body.min.x);
    expect(b.max.x).toBeLessThan(body.max.x);
    expect(b.max.y).toBeLessThan(body.max.y);
  }));

  it('lets its engage plate breathe only for a visitor who has not asked for reduced motion', async () => {
    const mod = await import(`../../src/exhibits/${file}`);
    const series = async (reduced) => {
      const e = await buildExhibit(mod[name], { ctx: { motion: { reduced } } });
      e.setProximate(true);
      const out = [];
      for (let i = 0; i < 240; i += 1) {
        e.tick(1 / 60, { docked: false });
        if (i >= 120) out.push(e.plate._material.emissiveIntensity);
      }
      return Math.max(...out) - Math.min(...out);
    };
    expect(await series(true)).toBeLessThan(1e-6);
    expect(await series(false)).toBeGreaterThan(0.1);
  });

  it('frames its own console width, not the museum\'s widest', each((e) => {
    expect(e.frameWidth).toBeCloseTo(consoleWidth + 0.2, 12);
  }));

  it('backs its title with a darkTrim strip behind the glyphs, inside the docked frame', each((e) => {
    let plinth = null;
    e.group.traverse((n) => { if (n.userData?.footprint === true) plinth = n; });
    const strip = e.titleStrip;
    // The deck's graphite: one material for every dark ground on the console.
    expect(strip.material).toBe(plinth.getObjectByName('deck').material);
    // The `darkTrim` material is the graphite now (Materials.js ALIASES), a
    // shade darker than the darkTrim colour, so the contrast only gains.
    expect(strip.material.color.getHex()).toBe(new THREE.Color(PALETTE.graphite).getHex());
    expect(contrast(PALETTE.coolRamp[2], PALETTE.graphite)).toBeGreaterThan(8);

    // In the exhibit's own frame: strip face in front of nothing it should not be,
    // and behind the glyphs.
    const box = new THREE.Box3().setFromBufferAttribute(strip.geometry.attributes.position)
      .translate(strip.position);
    const title = e._titleText.position;
    expect(box.max.z).toBeLessThan(title.z);
    // The caps run 0.038 to 0.115 m above the bottom-anchored title's y.
    expect(box.min.y).toBeLessThan(title.y + 0.038 - 0.05);
    expect(box.max.y).toBeGreaterThan(title.y + 0.115 + 0.05);
    const half = blockWidth(e._titleText.text, { size: TYPE_SCALE.label, advanceOf: interAdvance }) / 2;
    expect(box.max.x).toBeGreaterThan(half + 0.05);
    expect(box.min.x).toBeLessThan(-half - 0.05);
    expect(box.max.x - box.min.x).toBeLessThan(consoleWidth);

    // Every corner in the docked frame at 16:10, 16:9 and 21:9.
    const world = worldBox(strip);
    const corners = [
      new THREE.Vector3(world.min.x, world.max.y, world.max.z),
      new THREE.Vector3(world.max.x, world.max.y, world.max.z),
      new THREE.Vector3(world.min.x, world.min.y, world.max.z),
      new THREE.Vector3(world.max.x, world.min.y, world.max.z),
    ];
    for (const aspect of [16 / 10, 16 / 9, 21 / 9]) {
      const frustum = dockFrustum(e, aspect);
      for (const c of corners) expect(frustum.containsPoint(c)).toBe(true);
    }
  }));
});
