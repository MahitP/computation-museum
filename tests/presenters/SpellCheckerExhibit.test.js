import {
  describe, it, expect, vi, beforeAll, afterAll,
} from 'vitest';
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { Physics } from '../../src/core/Physics.js';
import { MaterialLibrary } from '../../src/world/build/Materials.js';
import { nearestExhibit } from '../../src/exhibits/Exhibit.js';
import { blockWidth, wrapRowsMono } from '../../src/ui3d/TextMetrics.js';
import { TYPE_SCALE, minReadableSize } from '../../src/ui3d/DiegeticText.js';
import { ENGAGE_PEAK_EMISSIVE } from '../../src/ui3d/EngagePlate.js';
import { LONGEST_WORD_LENGTH } from '../../src/exhibits/spellChecker/core/Dictionary.js';
import { appearanceForChainSlot, CHAIN_SLOT } from '../../src/exhibits/spellChecker/presenter/BucketAppearance.js';
import {
  hexToLinear, luminance, displayedLuminance, contrastRatio, BLOOM_SAFE_LUMINANCE,
} from '../../src/core/DisplayTransform.js';

/**
 * The Spell Checker built for real (presenter, HashStepper over the real
 * RollingHash and HashTable, the 240-word dictionary, the Exhibit base, real
 * Rapier), where DataStructures.js stands it. troika's `sync` is stubbed: it
 * would fetch the font in a worker. Text extents are measured with TextMetrics.
 */

let SpellCheckerExhibit;
let HashBoardModule;
let ChainStripModule;
let ConsoleModule;
let physics;

beforeAll(async () => {
  vi.spyOn(Text.prototype, 'sync').mockImplementation(function sync() { return this; });
  ({ SpellCheckerExhibit } = await import('../../src/exhibits/spellChecker/presenter/SpellCheckerExhibit.js'));
  HashBoardModule = await import('../../src/exhibits/spellChecker/presenter/HashBoard.js');
  ChainStripModule = await import('../../src/exhibits/spellChecker/presenter/ChainStrip.js');
  ConsoleModule = await import('../../src/exhibits/spellChecker/presenter/ConsolePanel.js');
  physics = await Physics.create();
});

afterAll(() => { vi.restoreAllMocks(); });

const AT = { x: 30, y: 0, z: -23.8 };

async function built({ reduced = false } = {}) {
  const exhibit = new SpellCheckerExhibit({ position: { ...AT } });
  await exhibit.build({ materials: new MaterialLibrary(null), physics, motion: { reduced } });
  exhibit.group.updateMatrixWorld(true);
  return exhibit;
}

const type = (e, text) => e.onIntent({ text: [...text], backspaces: 0, submitPressed: false });
const enter = (e) => e.onIntent({ text: [], backspaces: 0, submitPressed: true });

/** Ticks docked until the run (and anything queued behind it) has finished. */
function finish(e) {
  for (let i = 0; i < 2000 && e._running; i += 1) e.tick(1 / 60, { docked: true });
  expect(e._running).toBe(false);
}

const row = (size, lineHeight = 1.45) => size * lineHeight;

describe('SpellCheckerExhibit — footprint and approach', () => {
  it('tags the console body and the backboard, and keeps the operate and dock points clear', async () => {
    const e = await built();
    const apparatus = e.footprints().filter((f) => !f.prop);
    expect(apparatus.map((f) => f.name)).toEqual(['spell-checker:pedestal', 'spell-checker:backboard']);
    const [pedestal] = apparatus;
    expect(pedestal.size.x).toBeCloseTo(1.56, 6);
    expect(pedestal.size.y).toBeCloseTo(0.81, 6);
    expect(pedestal.size.z).toBeCloseTo(1.17, 6); // -0.45 .. 0.72
    expect(e.footprintClearance()).toEqual([]);
    expect(e.registerColliders()).toHaveLength(e.footprints().length);
  });

  it('keeps the dock and operate points where the framing was solved, though the bench grew', async () => {
    const e = await built();
    expect(e.dockPosition.z - AT.z).toBeCloseTo(2.6, 9);
    expect(e.operatePosition.z - AT.z).toBeCloseTo(3.4, 9);
    expect(e.board.consoleFrontZ).toBe(0.72);
  });

  it('is still the candidate where Escape leaves the visitor', async () => {
    const e = await built();
    expect(nearestExhibit({ ...e.operatePosition }, [e])?.exhibit).toBe(e);
  });

  it('asks for E from the floor and names Enter once docked, on a plate that fits both', async () => {
    const e = await built();
    expect(e.prompt).toBe('SPELL-CHECK  [E]');
    expect(e.dockedPrompt).toBe('SPELL-CHECK  [ENTER]');
    const width = e.plate._geometry.parameters.width;
    for (const label of [e.prompt, e.dockedPrompt]) {
      expect(blockWidth(label, { size: TYPE_SCALE.caption, letterSpacing: 0.14 }), label).toBeLessThan(width - 0.05);
    }
    expect(e.plate.group.position.z - 0.006).toBeLessThan(e.board.consoleFrontZ);
    e.onEngage();
    expect(e.plate._label).toBe('SPELL-CHECK  [ENTER]');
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

describe('SpellCheckerExhibit — the console', () => {
  it('takes only the letters a to z, lowercased', async () => {
    const e = await built();
    type(e, 'Ab1 -_?Z.z');
    expect(e.console.value).toBe('abzz');
  });

  it('stops at 13 letters, the most the screen and the wheel line hold', async () => {
    const e = await built();
    type(e, 'abcdefghijklmnopqrstuvwxyz');
    expect(e.console.value).toBe('abcdefghijklm');
    expect(ConsoleModule.MAX_INPUT).toBe(13);
    expect(LONGEST_WORD_LENGTH).toBeLessThanOrEqual(ConsoleModule.MAX_INPUT);
    // The caret's cell ends inside the screen's 6 cm right margin.
    const { console: c } = e;
    const caretRight = c._caret.position.x + ConsoleModule.CELL / 2;
    expect(caretRight).toBeLessThanOrEqual(c.width / 2 - 0.06 + 1e-9);
  });

  it('puts the caret in the cell after the last letter, at the exact mono advance', async () => {
    const e = await built();
    type(e, 'tree');
    const { console: c } = e;
    expect(ConsoleModule.CELL).toBeCloseTo(0.045, 12);
    expect(c._caret.position.x).toBeCloseTo(c.columnX(2 + 4) + 0.045 / 2, 12);
    expect(c._lineText.position.x).toBeCloseTo(c.columnX(2), 12);
  });

  it('writes every result under the input row, in two rows that end on the screen', async () => {
    const e = await built();
    const c = e.console;
    const width = c.width - 0.1;
    const longest = [
      'TYPE A WORD, PRESS ENTER TO SPELL-CHECK',
      'TABLE RESET — DICTIONARY RELOADED',
      `CHECKING "${'m'.repeat(ConsoleModule.MAX_INPUT)}"...`,
      'INSERTED — bucket 156, depth 12 (13 probes)',
      'FOUND — bucket 156, depth 12 (13 probes)',
      'ABSENT — bucket 156 (13 probes)',
      'ALREADY PRESENT — bucket 156, depth 12',
    ];
    for (const message of longest) {
      expect(wrapRowsMono(message, width, TYPE_SCALE.caption), message).toBeLessThanOrEqual(2);
    }
    const inputTop = c._lineText.position.y;
    const resultTop = c._resultText.position.y;
    // audit follow-up: the message started 0.06 m down, inside the input's row.
    expect(inputTop - ConsoleModule.INPUT_ROW - resultTop).toBeGreaterThan(0);
    const resultBottom = resultTop - 2 * row(TYPE_SCALE.caption, ConsoleModule.RESULT_LINE_HEIGHT);
    expect(resultBottom - c.screenBottomY).toBeGreaterThanOrEqual(0.02);
    expect(c._resultText.lineHeight).toBe(ConsoleModule.RESULT_LINE_HEIGHT);
  });

  it('stands the levers and the legend on the deck, clear of its front edge', async () => {
    const e = await built();
    const c = e.console;
    const half = row(TYPE_SCALE.caption) / 2;
    // audit-6: the legend at 0.65 overhung a 0.55 m bench.
    expect(c._legend.group.position.z).toBeCloseTo(0.65, 9);
    expect(e.board.consoleFrontZ - (0.65 + half)).toBeGreaterThanOrEqual(0.02);
    const { min, max } = new THREE.Box3().setFromObject(e.board.group.children.find((n) => n.name === 'deck'));
    for (const lever of [c._forceLever, c._resetLever]) {
      const box = new THREE.Box3().setFromObject(lever.base);
      expect(box.min.y).toBeCloseTo(max.y, 6); // standing on it, not sunk or floating
      expect(box.min.z).toBeGreaterThan(min.z);
      expect(box.max.z).toBeLessThan(max.z);
    }
  });
});

describe('HashBoard — every readout where the dock can see it', () => {
  /** The solid parts in front of the backboard that could hide a readout. */
  function occluders(e) {
    const found = [];
    e.group.traverse((n) => {
      if (!n.isMesh || n instanceof Text || n.name === 'backboard') return;
      if (n.parent?.name === 'chainStrip' || n.parent?.parent?.name === 'chainStrip') return;
      found.push(n);
    });
    return found;
  }

  /** True when nothing solid lies between the dock camera and `local` (a point in the exhibit's frame). */
  function seen(e, local, skip = []) {
    const eye = new THREE.Vector3(e.dockPosition.x, e.dockPosition.y, e.dockPosition.z);
    const target = e.group.localToWorld(new THREE.Vector3(local.x, local.y, local.z));
    const dir = target.clone().sub(eye);
    const distance = dir.length();
    const ray = new THREE.Raycaster(eye, dir.normalize(), 0, distance - 0.004);
    const hits = ray.intersectObjects(occluders(e).filter((m) => !skip.includes(m)), false);
    return hits.length === 0;
  }

  it('sites the load-factor dial beside the grid, inside the backboard, in view', async () => {
    const e = await built();
    const { gauge } = e.board;
    const gridHalf = e.board._bucketGrid.width / 2;
    expect(gauge.y).toBeGreaterThan(HashBoardModule.TABLE_TOP_Y + 1); // audit-6: it was at 0.64, in the pedestal
    expect(Math.abs(gauge.x) + gauge.rim).toBeLessThanOrEqual(0.73);
    expect(Math.abs(gauge.x) - gauge.rim).toBeGreaterThanOrEqual(gridHalf);
    const faceZ = e.board.backboardFaceZ + 0.006;
    const dial = e.board.group.children.filter((n) => n.isMesh && Math.abs(n.position.x - gauge.x) < 1e-9);
    for (const dy of [gauge.rim, 0, -gauge.rim]) {
      expect(seen(e, { x: gauge.x, y: gauge.y + dy, z: faceZ }, dial), `dy ${dy}`).toBe(true);
    }
    // Its two-row label fits the strip and stays in the grid's band.
    const label = e.board._gaugeLabel;
    for (const line of label.text.split('\n')) {
      expect(blockWidth(line, { size: TYPE_SCALE.caption, letterSpacing: 0.03 }) / 2, line)
        .toBeLessThanOrEqual(0.73 - Math.abs(gauge.x));
    }
    const labelBottom = label.position.y - 2 * row(TYPE_SCALE.caption);
    expect(labelBottom).toBeGreaterThanOrEqual(e.board._gridBottomY);
    expect(seen(e, { x: gauge.x, y: labelBottom, z: faceZ })).toBe(true);
  });

  it('sites the probe counters between the wheel and the console screen, in view', async () => {
    const e = await built();
    const text = e.board._countersText;
    const lines = text.text.split('\n');
    expect(lines).toHaveLength(2);
    // The widest these rows get: two-digit probe counts.
    const widest = Math.max(...HashBoardModule.counterLines({
      size: 240, buckets: 157, probeCount: 12, prevProbeCount: 12,
    }).map((l) => blockWidth(l, { size: TYPE_SCALE.body, letterSpacing: 0.01 })));
    const right = text.position.x;
    const top = text.position.y;
    const bottom = top - 2 * row(TYPE_SCALE.body, 1.35);
    expect(right).toBeLessThanOrEqual(0.73);
    expect(right - widest).toBeGreaterThanOrEqual(-0.73);
    // Under the wheel's lowest line (its config label, from 1.28 up).
    expect(top).toBeLessThanOrEqual(e.console.wheel.group.position.y - 0.15);
    const faceZ = e.board.backboardFaceZ + 0.006;
    for (const [x, y] of [[right, top], [right, bottom], [right - widest, top], [right - widest, bottom]]) {
      expect(seen(e, { x, y, z: faceZ }), `${x.toFixed(2)},${y.toFixed(2)}`).toBe(true);
    }
    // The check has teeth: behind the console screen, and where the counters
    // used to stand (x 0.76, y 0.74, inside the pedestal), nothing is seen.
    expect(seen(e, { x: 0, y: 0.9, z: faceZ })).toBe(false);
    expect(seen(e, { x: 0.76, y: 0.74, z: faceZ })).toBe(false);
  });
});

describe('ChainStrip — chips that hold their words', () => {
  it('sizes a chip for the longest word the pool has, at a size the dock can read', async () => {
    const e = await built();
    const { CHIP_WIDTH, CHIP_TEXT_SIZE, chipLayout } = ChainStripModule;
    // audit-6: 0.19 m chips held caption words up to 0.30 m wide.
    expect(CHIP_WIDTH).toBeGreaterThanOrEqual(blockWidth('m'.repeat(LONGEST_WORD_LENGTH), { size: CHIP_TEXT_SIZE }) + 0.02);
    // Six chips, two rows of three, inside the 1.46 m backboard.
    const layout = chipLayout(6);
    expect(Math.max(...layout.map(({ x }) => Math.abs(x))) + CHIP_WIDTH / 2).toBeLessThanOrEqual(0.73);
    // Read from the dock: the gate at the strip's distance.
    const strip = e.board._chainStrip.group;
    const eye = new THREE.Vector3(e.dockPosition.x, e.dockPosition.y, e.dockPosition.z);
    for (const { x, y } of layout) {
      const at = strip.localToWorld(new THREE.Vector3(x, y, 0));
      expect(CHIP_TEXT_SIZE).toBeGreaterThanOrEqual(minReadableSize(at.distanceTo(eye)));
    }
    // The second row stays above the bucket grid.
    const lowest = strip.position.y + Math.min(...layout.map(({ y }) => y)) - ChainStripModule.CHIP_HEIGHT / 2;
    expect(lowest).toBeGreaterThan(e.board._gridTopY + 0.05);
  });

  it('colours chips unlit, bloom-safe, with the word legible on every state', () => {
    const text = displayedLuminance(hexToLinear(0x0c0e11));
    for (const kind of Object.values(CHAIN_SLOT)) {
      const { hex, intensity } = appearanceForChainSlot(kind);
      const lin = hexToLinear(hex).map((c) => c * intensity);
      expect(luminance(lin), kind).toBeLessThanOrEqual(BLOOM_SAFE_LUMINANCE);
      expect(contrastRatio(displayedLuminance(lin), text), kind).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('walks a seven-deep chain: six chips shown, the miss and the match lit where they fell', async () => {
    const e = await built();
    const bucket = e.core.state.chains.findIndex((chain) => chain.length === 7);
    const chain = e.core.state.chains[bucket];
    const word = chain[5];
    type(e, word);
    enter(e);
    finish(e);
    const { label, chips } = e.board.chain;
    expect(label).toBe(`BUCKET ${bucket}  (+1 more)`);
    expect(chips.map((c) => c.word)).toEqual(chain.slice(0, 6));
    expect(chips.map((c) => c.kind)).toEqual(['miss', 'miss', 'miss', 'miss', 'miss', 'match']);
    expect(new Set(chips.map((c) => c.y)).size).toBe(2);
    for (const mesh of e.board._chainStrip.group.children.flatMap((g) => g.children ?? [])) {
      if (mesh.isMesh && !(mesh instanceof Text)) expect(mesh.material.isMeshBasicMaterial).toBe(true);
    }
  });
});

describe('SpellCheckerExhibit — reset and snapshots', () => {
  it('resets to no chain and a wheel at rest', async () => {
    const e = await built();
    type(e, 'accept');
    enter(e);
    finish(e);
    expect(e.board.chain.label).toMatch(/^BUCKET /);
    expect(e.console.wheel._configLabel.text).toMatch(/-> code/);
    type(e, '/');
    // audit-6: 'BUCKET 0' over an empty strip, and the last word and value kept.
    expect(e.board.chain).toEqual({ label: '', chips: [] });
    expect(e.console.wheel._configLabel.text).toBe('BASE 31  MOD 1009');
    expect(e.console.wheel._valueLine.text).toBe('VALUE  --');
    expect(e.console.wheel._wordLine.text).toBe('');
    expect(e.board._statusText.text).toBe('READY');
  });

  it('starts each word from the wheel at rest, not from the last run', async () => {
    const e = await built();
    type(e, 'accept');
    enter(e);
    finish(e);
    type(e, 'bring');
    enter(e);
    expect(e.console.wheel._configLabel.text).toBe('BASE 31  MOD 1009');
    expect(e.console.wheel._wordLine.text).toBe('[bring]');
  });

  it('builds one state snapshot per step and none in the step loop itself', async () => {
    const e = await built();
    type(e, 'accept');
    enter(e);
    const getter = vi.spyOn(e.core, 'state', 'get');
    const step = vi.spyOn(e.core, 'step');
    finish(e);
    expect(step.mock.calls.length).toBeGreaterThan(6);
    expect(getter).toHaveBeenCalledTimes(step.mock.calls.length);
    getter.mockRestore();
    step.mockRestore();
  });

  it('fast-forwards on a second Enter and draws the wheel once', async () => {
    const e = await built();
    type(e, 'discover');
    enter(e);
    e.tick(0.14, { docked: true }); // one character in
    const sync = vi.mocked(Text.prototype.sync);
    const value = e.console.wheel._valueLine;
    sync.mockClear();
    enter(e);
    expect(e._running).toBe(false);
    expect(e.core.state.lastOutcome.found).toBe(true);
    expect(sync.mock.contexts.filter((t) => t === value)).toHaveLength(1);
  });

  it('has no buried backing behind the wheel', async () => {
    const e = await built();
    const meshes = [];
    e.console.wheel.group.traverse((n) => { if (n.isMesh && !(n instanceof Text)) meshes.push(n); });
    expect(meshes).toHaveLength(2); // the disc and its pointer
  });

  it('disposes what it made', async () => {
    const e = await built();
    const owned = [e.board._needle.material, ...e.board._gaugeMaterials, e.console._forceLever.material];
    const spies = owned.map((m) => vi.spyOn(m, 'dispose'));
    e.dispose();
    for (const spy of spies) expect(spy).toHaveBeenCalled();
  });
});
