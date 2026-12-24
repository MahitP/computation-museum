import { describe, it, expect } from 'vitest';
import { GesturePipeline, STAGES, THRESHOLD_LEVEL } from '../../src/exhibits/gestureMachine/core/GesturePipeline.js';
import { GESTURES, RECORDED_FRAMES, framesFor } from '../../src/exhibits/gestureMachine/core/Frames.js';

const solved = (gesture, variant = 0) => {
  const p = new GesturePipeline({ gesture });
  for (let i = 0; i < variant; i += 1) p.nextVariant();
  p.run();
  return p;
};

describe('GesturePipeline — the exhibit contract', () => {
  it('exposes reset, step, state and events', () => {
    const p = new GesturePipeline();
    expect(typeof p.reset).toBe('function');
    expect(typeof p.step).toBe('function');
    expect(p.state).toBeTypeOf('object');
    expect(Array.isArray(p.events)).toBe(true);
  });

  it('produces a structurally cloneable state and event stream', () => {
    const p = new GesturePipeline();
    p.step();
    expect(() => structuredClone(p.state)).not.toThrow();
    expect(() => structuredClone(p.events)).not.toThrow();
  });

  it('drains its event log so the same event is never delivered twice', () => {
    const p = new GesturePipeline();
    p.step();
    expect(p.events.length).toBeGreaterThan(0);
    expect(p.events).toEqual([]);
  });
});

describe('GesturePipeline — one stage per step, never a jump to the answer', () => {
  it('starts at the input stage with nothing downstream computed', () => {
    const p = new GesturePipeline();
    const s = p.state;
    expect(s.stage).toBe('input');
    expect(s.input).not.toBeNull();
    expect(s.grey).toBeNull();
    expect(s.binary).toBeNull();
    expect(s.edges).toBeNull();
    expect(s.features).toBeNull();
    expect(s.predicted).toBeNull();
  });

  it('advances through the declared stages in order', () => {
    const p = new GesturePipeline();
    const seen = [p.state.stage];
    while (!p.state.done) { p.step(); seen.push(p.state.stage); }
    expect(seen).toEqual(STAGES);
  });

  it('produces each stage output only once its own stage has run', () => {
    const p = new GesturePipeline();
    p.step(); // greyscale
    expect(p.state.grey).not.toBeNull();
    expect(p.state.binary).toBeNull();
    p.step(); // threshold
    expect(p.state.binary).not.toBeNull();
    expect(p.state.edges).toBeNull();
    p.step(); // contour
    expect(p.state.edges).not.toBeNull();
    expect(p.state.features).toBeNull();
  });

  it('reports done once, then stops emitting', () => {
    const p = new GesturePipeline();
    p.run();
    expect(p.state.done).toBe(true);
    const after = p.step();
    expect(after.done).toBe(true);
    expect(after.events).toEqual([]);
  });
});

describe('Preprocess stages produce real, inspectable transformations', () => {
  it('greyscale collapses three channels to one value per pixel', () => {
    const p = new GesturePipeline();
    p.step();
    const s = p.state;
    expect(s.grey.length).toBe(s.size * s.size);
    expect(s.input.length).toBe(s.size * s.size * 3);
  });

  it('threshold yields only zeros and ones', () => {
    const p = new GesturePipeline();
    p.step(); p.step();
    expect(new Set(p.state.binary)).toEqual(new Set([0, 1]));
  });

  it('threshold marks the subject, not the whole frame', () => {
    const p = new GesturePipeline();
    p.step(); p.step();
    const on = p.state.binary.filter((v) => v === 1).length;
    // A threshold that marked everything or nothing would make every downstream
    // feature meaningless — which is exactly the bug this pins.
    expect(on).toBeGreaterThan(0);
    expect(on).toBeLessThan(p.state.binary.length);
  });

  it('the contour is a strict subset of the thresholded region', () => {
    const p = new GesturePipeline();
    p.step(); p.step(); p.step();
    const { binary, edges } = p.state;
    for (let i = 0; i < edges.length; i += 1) {
      if (edges[i]) expect(binary[i]).toBe(1);
    }
    const edgeCount = edges.filter(Boolean).length;
    const areaCount = binary.filter(Boolean).length;
    expect(edgeCount).toBeGreaterThan(0);
    // An outline must be smaller than the solid it outlines, or `contour` is
    // simply returning its input.
    expect(edgeCount).toBeLessThan(areaCount);
  });

  it('uses a mid-range threshold level, exposed rather than hidden', () => {
    expect(THRESHOLD_LEVEL).toBeGreaterThan(0);
    expect(THRESHOLD_LEVEL).toBeLessThan(255);
  });
});

describe('Features are real measurements of the thresholded shape', () => {
  it('reports positive area, perimeter and circularity', () => {
    const p = solved('paper');
    const { area, perimeter, circularity } = p.state.features;
    expect(area).toBeGreaterThan(0);
    expect(perimeter).toBeGreaterThan(0);
    expect(circularity).toBeGreaterThan(0);
  });

  it('area exactly equals the count of thresholded pixels', () => {
    const p = solved('rock');
    expect(p.state.features.area).toBe(p.state.binary.filter(Boolean).length);
  });

  it('perimeter exactly equals the count of contour pixels', () => {
    const p = solved('rock');
    expect(p.state.features.perimeter).toBe(p.state.edges.filter(Boolean).length);
  });

  it('distinguishes the gestures: their feature vectors are not all equal', () => {
    const vectors = GESTURES.map((g) => solved(g).state.features);
    const serialised = new Set(vectors.map((v) => JSON.stringify(v)));
    expect(serialised.size).toBe(GESTURES.length);
  });

  it('the round shape is more circular than the crossing bars', () => {
    // Circularity is 4*pi*area / perimeter^2 — highest for a disc, low for a
    // thin cross. If this inverted, the descriptor would carry no shape
    // information and the classifier would be guessing.
    expect(solved('rock').state.features.circularity)
      .toBeGreaterThan(solved('scissors').state.features.circularity);
  });
});

describe('The classifier earns its answer', () => {
  it('predicts the correct gesture for every recorded frame', () => {
    for (const gesture of GESTURES) {
      const variants = framesFor(gesture).length;
      for (let v = 0; v < variants; v += 1) {
        const p = solved(gesture, v);
        expect(p.state.predicted).toBe(gesture);
        expect(p.state.correct).toBe(true);
      }
    }
  });

  it('scores every gesture, finitely', () => {
    const p = solved('paper');
    expect(Object.keys(p.state.scores).sort()).toEqual([...GESTURES].sort());
    for (const score of Object.values(p.state.scores)) {
      expect(Number.isFinite(score)).toBe(true);
    }
  });

  it('the prediction is the argmax of the scores, not a separate claim', () => {
    for (const gesture of GESTURES) {
      const p = solved(gesture);
      const entries = Object.entries(p.state.scores);
      const best = entries.reduce((a, b) => (b[1] > a[1] ? b : a));
      expect(p.state.predicted).toBe(best[0]);
    }
  });

  it('trains a centroid for every gesture', () => {
    const p = new GesturePipeline();
    expect(Object.keys(p.centroids).sort()).toEqual([...GESTURES].sort());
  });

  it('has more than one training example per gesture, so it is not template matching', () => {
    for (const gesture of GESTURES) {
      expect(framesFor(gesture).length).toBeGreaterThan(1);
    }
    expect(RECORDED_FRAMES.length).toBe(GESTURES.length * 3);
  });
});

describe('Selecting a gesture restarts the pipeline', () => {
  it('rejects an unknown gesture rather than silently showing nothing', () => {
    const p = new GesturePipeline();
    expect(() => p.setGesture('lizard')).toThrow(/unknown gesture/);
  });

  it('restarts at the input stage rather than resuming a stale run', () => {
    const p = new GesturePipeline({ gesture: 'rock' });
    p.step(); p.step(); p.step();
    expect(p.state.stageIndex).toBe(3);
    p.setGesture('paper');
    expect(p.state.stage).toBe('input');
    expect(p.state.stageIndex).toBe(0);
    expect(p.state.predicted).toBeNull();
    expect(p.state.grey).toBeNull();
  });

  it('cycles variants and stays within the recorded set', () => {
    const p = new GesturePipeline({ gesture: 'scissors' });
    const n = framesFor('scissors').length;
    const seen = new Set();
    for (let i = 0; i < n; i += 1) { seen.add(p.state.variant); p.nextVariant(); }
    expect(seen.size).toBe(n);
    expect(p.state.variant).toBe(0); // wrapped
  });

  it('is deterministic: the same gesture and variant give the same prediction', () => {
    expect(solved('paper', 1).state.predicted).toBe(solved('paper', 1).state.predicted);
    expect(solved('paper', 1).state.features).toEqual(solved('paper', 1).state.features);
  });

  it('run() matches stepping to completion', () => {
    const stepped = new GesturePipeline({ gesture: 'rock' });
    while (!stepped.state.done) stepped.step();
    const ran = new GesturePipeline({ gesture: 'rock' });
    ran.run();
    expect(ran.state.predicted).toBe(stepped.state.predicted);
    expect(ran.state.features).toEqual(stepped.state.features);
  });
});

describe('GesturePipeline — done, without the snapshot (audit-7)', () => {
  it('matches state.done before, through and after a run', () => {
    const p = new GesturePipeline({});
    expect(p.done).toBe(false);
    let guard = 0;
    while (!p.done && guard < 16) {
      expect(p.done).toBe(p.state.done);
      p.step();
      guard += 1;
    }
    expect(p.done).toBe(true);
    expect(p.state.done).toBe(true);
    expect(p.step()).toEqual({ done: true, events: [] });
    p.reset();
    expect(p.done).toBe(false);
  });
});
