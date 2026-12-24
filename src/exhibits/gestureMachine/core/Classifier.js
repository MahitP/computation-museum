/**
 * What this file names honestly on the plaque: a **nearest-centroid
 * classifier** over the three-number descriptor from `Features.js`. Not a
 * neural network, not a lookup table keyed on the input — `trainCentroids`
 * averages the (z-score normalized) feature vectors of each gesture's
 * recorded frames into one centroid per gesture, and `classify` scores a
 * new descriptor by how close it lands to each. This is genuinely how
 * nearest-centroid classification works; it is simply a much smaller and
 * more inspectable version of it than the real project's TensorFlow model.
 *
 * Normalization matters here, not as decoration: `area` ranges over
 * hundreds of pixels while `circularity` ranges over about 0-1.5, so an
 * un-normalized Euclidean distance would let `area` alone decide every
 * classification and make the other two features pointless to compute.
 * Z-scoring puts all three features on the same footing before any
 * distance is measured.
 */

import { GESTURES } from './Frames.js';

const FEATURE_KEYS = ['area', 'perimeter', 'circularity'];

function normalizeWith(stats, features) {
  const out = {};
  for (const key of FEATURE_KEYS) out[key] = (features[key] - stats[key].mean) / stats[key].std;
  return out;
}

function euclidean(a, b) {
  let sum = 0;
  for (const key of FEATURE_KEYS) {
    const d = a[key] - b[key];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Trains from `[{ gesture, features }]`: computes per-feature mean/std
 * across every example (for normalization), then the mean normalized
 * feature vector per gesture (the centroid). Requires at least one
 * example of every gesture in `GESTURES`.
 */
export function trainCentroids(labeled) {
  const present = new Set(labeled.map((l) => l.gesture));
  for (const gesture of GESTURES) {
    if (!present.has(gesture)) {
      throw new Error(`trainCentroids: no training examples for gesture '${gesture}'`);
    }
  }

  const stats = {};
  for (const key of FEATURE_KEYS) {
    const values = labeled.map((l) => l.features[key]);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    stats[key] = { mean, std: Math.sqrt(variance) || 1 };
  }

  const centroids = {};
  for (const gesture of GESTURES) {
    const normalized = labeled.filter((l) => l.gesture === gesture).map((l) => normalizeWith(stats, l.features));
    const centroid = {};
    for (const key of FEATURE_KEYS) {
      centroid[key] = normalized.reduce((a, f) => a + f[key], 0) / normalized.length;
    }
    centroids[gesture] = centroid;
  }

  return { stats, centroids };
}

export class Classifier {
  constructor({ stats, centroids }) {
    this.stats = stats;
    this.centroids = centroids;
  }

  /** Scores every gesture (higher = closer = more likely) and reports the argmax. */
  classify(features) {
    const normalized = normalizeWith(this.stats, features);
    const scores = {};
    for (const [gesture, centroid] of Object.entries(this.centroids)) {
      scores[gesture] = -euclidean(normalized, centroid);
    }

    let predicted = null;
    let best = -Infinity;
    for (const [gesture, score] of Object.entries(scores)) {
      if (score > best) {
        best = score;
        predicted = gesture;
      }
    }
    return { scores, predicted };
  }
}
