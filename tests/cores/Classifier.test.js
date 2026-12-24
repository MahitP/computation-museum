import { describe, it, expect } from 'vitest';
import { greyscale, threshold, contour } from '../../src/exhibits/gestureMachine/core/Preprocess.js';
import { extract } from '../../src/exhibits/gestureMachine/core/Features.js';
import { RECORDED_FRAMES, GESTURES } from '../../src/exhibits/gestureMachine/core/Frames.js';
import { trainCentroids, Classifier } from '../../src/exhibits/gestureMachine/core/Classifier.js';

const THRESHOLD = 128;

function featuresFor(frame) {
  const bin = threshold(greyscale(frame), THRESHOLD);
  const edge = contour(bin);
  return extract(bin, edge);
}

function buildClassifier() {
  const labeled = RECORDED_FRAMES.map((f) => ({ gesture: f.gesture, features: featuresFor(f) }));
  const model = trainCentroids(labeled);
  return { classifier: new Classifier(model), labeled };
}

describe('Classifier — nearest-centroid scorer over the feature vector', () => {
  it('is a nearest-centroid classifier: it exposes named centroids, not opaque weights', () => {
    const { classifier } = buildClassifier();
    expect(Object.keys(classifier.centroids).sort()).toEqual([...GESTURES].sort());
  });

  it("argmax matches the labelled gesture for every recorded frame", () => {
    const { classifier, labeled } = buildClassifier();
    for (const { gesture, features } of labeled) {
      const { predicted } = classifier.classify(features);
      expect(predicted).toBe(gesture);
    }
  });

  it('scores are finite for every gesture and every recorded frame', () => {
    const { classifier, labeled } = buildClassifier();
    for (const { features } of labeled) {
      const { scores } = classifier.classify(features);
      for (const gesture of GESTURES) {
        expect(Number.isFinite(scores[gesture])).toBe(true);
      }
    }
  });

  it('the predicted gesture always has the strictly highest score', () => {
    const { classifier, labeled } = buildClassifier();
    for (const { features } of labeled) {
      const { scores, predicted } = classifier.classify(features);
      const rest = GESTURES.filter((g) => g !== predicted);
      for (const g of rest) expect(scores[predicted]).toBeGreaterThan(scores[g]);
    }
  });

  it('classifying the same features twice gives identical scores (no hidden state)', () => {
    const { classifier, labeled } = buildClassifier();
    const [{ features }] = labeled;
    expect(classifier.classify(features)).toEqual(classifier.classify(features));
  });

  it('rejects training data missing one of the declared gestures', () => {
    const partial = RECORDED_FRAMES
      .filter((f) => f.gesture !== 'scissors')
      .map((f) => ({ gesture: f.gesture, features: featuresFor(f) }));
    expect(() => trainCentroids(partial)).toThrow();
  });
});
