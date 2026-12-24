import { describe, it, expect } from 'vitest';
import { Graphics2DLab, PRIMITIVES } from '../../src/exhibits/graphics2d/core/Lab.js';
import { apply, identity } from '../../src/exhibits/graphics2d/core/Transform2D.js';

const drain = (lab, max = 4096) => {
  let guard = 0;
  while (!lab.state.done && guard < max) { lab.step(); guard += 1; }
  return guard;
};

describe('Graphics2DLab — the exhibit contract', () => {
  it('exposes reset, step, state and events', () => {
    const lab = new Graphics2DLab();
    expect(typeof lab.reset).toBe('function');
    expect(typeof lab.step).toBe('function');
    expect(lab.state).toBeTypeOf('object');
    expect(Array.isArray(lab.events)).toBe(true);
  });

  it('produces a structurally cloneable state and event stream', () => {
    const lab = new Graphics2DLab();
    lab.step();
    expect(() => structuredClone(lab.state)).not.toThrow();
    expect(() => structuredClone(lab.events)).not.toThrow();
  });

  it('drains its event log, so the same event is never delivered twice', () => {
    const lab = new Graphics2DLab();
    lab.step();
    expect(lab.events.length).toBeGreaterThan(0);
    expect(lab.events).toEqual([]);
  });
});

describe('Graphics2DLab — one step is one unit of work, never a batch', () => {
  it('plots exactly one pixel per step for a line', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('line');
    const before = lab.state.plotted;
    lab.step();
    expect(lab.state.plotted).toBe(before + 1);
  });

  it('emits one pixel event per step, carrying the error term before and after', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('line');
    const { events } = lab.step();
    const pixels = events.filter((e) => e.type === 'pixel');
    expect(pixels).toHaveLength(1);
    expect(pixels[0]).toHaveProperty('error');
    expect(pixels[0]).toHaveProperty('previousError');
  });

  it('fills exactly one scanline span per step for a polygon', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('polygon');
    const { events } = lab.step();
    expect(events.filter((e) => e.type === 'span')).toHaveLength(1);
    expect(lab.state.spanIndex).toBe(1);
  });

  it('reports done exactly once, with a completion event', () => {
    const lab = new Graphics2DLab();
    drain(lab);
    expect(lab.state.done).toBe(true);
    const after = lab.step();
    expect(after.done).toBe(true);
    expect(after.events).toEqual([]);
  });
});

describe('Graphics2DLab — the error term is real, not decorative', () => {
  it('exposes a finite error term for a line and null for a polygon', () => {
    const line = new Graphics2DLab();
    line.setPrimitive('line');
    expect(Number.isFinite(line.state.error)).toBe(true);

    const poly = new Graphics2DLab();
    poly.setPrimitive('polygon');
    expect(poly.state.error).toBeNull();
  });

  it('changes the error term as the line steps', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('line');
    const seen = new Set();
    for (let i = 0; i < 8 && !lab.state.done; i += 1) { lab.step(); seen.add(lab.state.error); }
    // A constant error term would mean the minor-axis decision never varies,
    // which is precisely the bug that makes a Bresenham line drift.
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('Graphics2DLab — layers respect draw order', () => {
  it('builds two layers, so the presenter can show one painting over the other', () => {
    const lab = new Graphics2DLab();
    expect(lab.state.layerCount).toBe(2);
  });

  it('composites the shape layer over the reference layer', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('line');
    drain(lab);
    const buffer = lab.state.buffer;
    // Value 2 is the shape layer, 1 the reference mark. Some shape pixels must
    // survive compositing, or the higher layer is not painting over.
    expect([...buffer].some((v) => v === 2)).toBe(true);
  });
});

describe('Graphics2DLab — the transform acts on geometry before rasterizing', () => {
  it('starts from the identity-equivalent transform', () => {
    const lab = new Graphics2DLab();
    expect(lab.transform).toEqual({ tx: 0, ty: 0, scale: 1, theta: 0 });
  });

  it('composes scale, rotation and translation into one matrix', () => {
    const lab = new Graphics2DLab();
    lab.setTransform({ scale: 2, tx: 3, ty: 0, theta: 0 });
    // A point at (1,0) scaled by 2 then translated by 3 lands at (5,0).
    const p = apply(lab.matrix, { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(5, 6);
    expect(p.y).toBeCloseTo(0, 6);
  });

  it('rotating by a full turn returns a point to itself', () => {
    const lab = new Graphics2DLab();
    lab.setTransform({ theta: Math.PI * 2 });
    const p = apply(lab.matrix, { x: 4, y: -2 });
    expect(p.x).toBeCloseTo(4, 6);
    expect(p.y).toBeCloseTo(-2, 6);
  });

  it('changing the transform restarts the rasterization rather than continuing it', () => {
    const lab = new Graphics2DLab();
    lab.setPrimitive('line');
    lab.step(); lab.step(); lab.step();
    expect(lab.state.plotted).toBe(3);
    lab.setTransform({ scale: 1.5 });
    expect(lab.state.plotted).toBe(0);
    expect(lab.state.done).toBe(false);
  });

  it('a scaled-up line plots more pixels than the unscaled one', () => {
    const small = new Graphics2DLab();
    small.setPrimitive('line');
    small.setTransform({ scale: 0.5 });
    drain(small);

    const large = new Graphics2DLab();
    large.setPrimitive('line');
    large.setTransform({ scale: 1.0 });
    drain(large);

    expect(large.state.plotted).toBeGreaterThan(small.state.plotted);
  });
});

describe('Graphics2DLab — primitives and validation', () => {
  it('lists its primitives and accepts each of them', () => {
    const lab = new Graphics2DLab();
    for (const name of PRIMITIVES) {
      expect(() => lab.setPrimitive(name)).not.toThrow();
      expect(lab.primitive).toBe(name);
    }
  });

  it('rejects an unknown primitive rather than silently drawing nothing', () => {
    const lab = new Graphics2DLab();
    expect(() => lab.setPrimitive('bezier')).toThrow(/unknown primitive/);
  });

  it('is deterministic: the same primitive and transform give the same buffer', () => {
    const a = new Graphics2DLab();
    a.setPrimitive('polygon'); a.setTransform({ scale: 1.3, theta: 0.4 }); a.run();
    const b = new Graphics2DLab();
    b.setPrimitive('polygon'); b.setTransform({ scale: 1.3, theta: 0.4 }); b.run();
    expect([...a.state.buffer]).toEqual([...b.state.buffer]);
  });

  it('run() terminates and matches stepping to completion', () => {
    const stepped = new Graphics2DLab();
    stepped.setPrimitive('line');
    drain(stepped);

    const ran = new Graphics2DLab();
    ran.setPrimitive('line');
    ran.run();

    expect(ran.state.plotted).toBe(stepped.state.plotted);
    expect([...ran.state.buffer]).toEqual([...stepped.state.buffer]);
  });

  it('never writes outside the raster, whatever the transform', () => {
    for (const scale of [0.25, 1, 4, 12]) {
      const lab = new Graphics2DLab();
      lab.setPrimitive('polygon');
      lab.setTransform({ scale, theta: 0.7, tx: 6, ty: -4 });
      expect(() => lab.run()).not.toThrow();
      expect(lab.state.buffer.length).toBe(lab.width * lab.height);
    }
  });
});

describe('identity', () => {
  it('leaves a point unchanged', () => {
    const p = apply(identity(), { x: 7, y: -3 });
    expect(p.x).toBeCloseTo(7, 10);
    expect(p.y).toBeCloseTo(-3, 10);
  });
});
