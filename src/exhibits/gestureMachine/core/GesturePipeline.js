import { RECORDED_FRAMES, GESTURES, FRAME_SIZE, framesFor } from './Frames.js';
import { greyscale, threshold, contour } from './Preprocess.js';
import { extract } from './Features.js';
import { trainCentroids, Classifier } from './Classifier.js';

/**
 * The Gesture Machine's stepping core.
 *
 * What is real here and what is not, stated precisely, because the exhibit's
 * plaque repeats it and a visitor deserves the exact claim:
 *
 *   REAL — `Preprocess` (greyscale by weighted channel sum, threshold, 4-connected
 *   contour), `Features` (area, perimeter, circularity), and `Classifier`
 *   (nearest-centroid over those three numbers with per-feature z-score
 *   normalisation) are genuine implementations, unit-tested, and they run here.
 *
 *   NOT REAL — the input. The original project reads a live camera through
 *   OpenCV and runs TensorFlow inference. This installation has no camera and
 *   no neural network. Its input frames are synthetic geometry — a filled
 *   circle, a filled square, a pair of crossing bars — standing in for hand
 *   silhouettes. They are not photographs of a hand and not recorded video.
 *
 * So the pipeline's *stages* are honest and inspectable; only what enters the
 * first stage is a stand-in. Overstating that would be dishonest, and
 * understating it ("just a replay") would undersell tested code that genuinely
 * computes its own answer.
 *
 * The centroids are trained once, at construction, over all nine frames — the
 * same arrangement the original's model training has, compressed to something
 * a visitor can watch happen.
 */

export const STAGES = ['input', 'greyscale', 'threshold', 'contour', 'features', 'classify'];

/** Mid-range on an 8-bit channel: the recorded frames paint their subject dark. */
export const THRESHOLD_LEVEL = 128;

export class GesturePipeline {
  constructor({ gesture = GESTURES[0] } = {}) {
    // Train over every frame, so the classifier is doing real work against
    // three slightly different examples per gesture rather than matching one
    // fixed template.
    const labeled = RECORDED_FRAMES.map((f) => {
      const grey = greyscale(f);
      const bin = threshold(grey, THRESHOLD_LEVEL);
      const edge = contour(bin);
      return { gesture: f.gesture, features: extract(bin, edge) };
    });
    const { stats, centroids } = trainCentroids(labeled);
    this.classifier = new Classifier({ stats, centroids });
    this.centroids = centroids;

    this._gesture = gesture;
    this._variant = 0;
    this.reset();
  }

  get gesture() { return this._gesture; }

  get frameSize() { return FRAME_SIZE; }

  /**
   * Selects which recorded gesture enters the pipeline, and restarts. It
   * restarts rather than resuming because every downstream stage's output
   * belongs to the previous frame.
   */
  setGesture(gesture) {
    if (!GESTURES.includes(gesture)) {
      throw new Error(`GesturePipeline: unknown gesture "${gesture}"`);
    }
    this._gesture = gesture;
    this._variant = 0;
    return this.reset();
  }

  /** Cycles to the next recorded variant of the current gesture. */
  nextVariant() {
    const available = framesFor(this._gesture).length;
    this._variant = (this._variant + 1) % available;
    return this.reset();
  }

  reset() {
    const variants = framesFor(this._gesture);
    this._frame = variants[this._variant % variants.length];
    this._stageIndex = 0;
    this._grey = null;
    this._binary = null;
    this._edges = null;
    this._features = null;
    this._result = null;
    this._events = [];
    return this.state;
  }

  get stage() { return STAGES[this._stageIndex]; }

  /**
   * Whether the last stage has run: the scalar `state.done` reports, without the
   * snapshot. `step` and `run` used to read `this.state.done`, and `state` copies
   * every stage's frame (up to 768 + 3 x 256 numbers), twice per step (audit-7).
   */
  get done() { return this._stageIndex >= STAGES.length - 1 && this._result !== null; }

  get state() {
    return {
      gesture: this._gesture,
      variant: this._variant,
      stage: this.stage,
      stageIndex: this._stageIndex,
      stageCount: STAGES.length,
      size: FRAME_SIZE,
      // Every stage's own output, so the presenter can show them side by side
      // and a visitor can compare one transformation against the next.
      input: this._frame ? Array.from(this._frame.data) : null,
      grey: this._grey ? Array.from(this._grey.data) : null,
      binary: this._binary ? Array.from(this._binary.data) : null,
      edges: this._edges ? Array.from(this._edges.data) : null,
      features: this._features ? { ...this._features } : null,
      scores: this._result ? { ...this._result.scores } : null,
      predicted: this._result ? this._result.predicted : null,
      correct: this._result ? this._result.predicted === this._gesture : null,
      done: this.done,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Advances exactly one pipeline stage. Never two, never straight to the answer. */
  step() {
    if (this.done) return { done: true, events: [] };

    const events = [];
    const next = this._stageIndex + 1;

    switch (STAGES[next]) {
      case 'greyscale':
        this._grey = greyscale(this._frame);
        events.push({ type: 'stage', stage: 'greyscale' });
        break;
      case 'threshold':
        this._binary = threshold(this._grey, THRESHOLD_LEVEL);
        events.push({ type: 'stage', stage: 'threshold', level: THRESHOLD_LEVEL });
        break;
      case 'contour':
        this._edges = contour(this._binary);
        events.push({ type: 'stage', stage: 'contour' });
        break;
      case 'features':
        this._features = extract(this._binary, this._edges);
        events.push({ type: 'stage', stage: 'features', features: { ...this._features } });
        break;
      case 'classify': {
        this._result = this.classifier.classify(this._features);
        events.push({
          type: 'classified',
          predicted: this._result.predicted,
          scores: { ...this._result.scores },
          correct: this._result.predicted === this._gesture,
        });
        break;
      }
      default:
        break;
    }

    this._stageIndex = next;
    const { done } = this;
    if (done) events.push({ type: 'complete', predicted: this._result.predicted });
    this._events.push(...events);
    return { done, events };
  }

  /** Runs every remaining stage. Capped, so a malformed frame fails fast. */
  run(maxSteps = 16) {
    let guard = 0;
    while (!this.done && guard < maxSteps) { this.step(); guard += 1; }
    return this.state;
  }
}
