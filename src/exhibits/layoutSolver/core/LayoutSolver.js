/**
 * Evaluates one candidate layout per `step()` against every declared
 * constraint, tracking the best admissible candidate seen so far by the
 * given `objective` (higher is better). Every candidate is visited — the
 * solver does not stop at the first admissible one — because the
 * generation order (see Candidates.js) deliberately puts small admissible
 * candidates before large ones, so "first admissible" and "best
 * admissible" are different candidates on any viewport with room to
 * spare. This is the resize exhibit's own teaching point made literal:
 * a visitor watches candidates die against a named constraint, and the
 * survivor that wins is the biggest one, not the first one.
 */
export class LayoutSolver {
  constructor({ candidates, constraints, objective }) {
    if (!Array.isArray(constraints) || constraints.length === 0) {
      throw new Error('LayoutSolver: constraints must be a non-empty array');
    }
    if (typeof objective !== 'function') {
      throw new Error('LayoutSolver: objective must be a function');
    }
    this.constraints = constraints;
    this.objective = objective;
    this.reset(candidates);
  }

  reset(candidates) {
    if (candidates !== undefined) this._candidates = candidates;
    this._index = 0;
    this._best = null;
    this._done = (this._candidates ?? []).length === 0;
    this._events = [];
    return this.state;
  }

  get state() {
    return {
      index: this._index,
      total: this._candidates.length,
      best: this._best ? { ...this._best } : null,
      done: this._done,
    };
  }

  get events() {
    const drained = this._events;
    this._events = [];
    return drained;
  }

  /** Runs every declared constraint against `candidate`, returning the ones that failed. */
  _evaluate(candidate) {
    const reasons = [];
    for (const constraint of this.constraints) {
      const result = constraint.check(candidate);
      if (!result.pass) reasons.push({ name: constraint.name, detail: result.detail });
    }
    return reasons;
  }

  step() {
    if (this._done) return { done: true, events: [] };

    const candidate = this._candidates[this._index];
    const reasons = this._evaluate(candidate);
    const events = [];

    if (reasons.length === 0) {
      events.push({ type: 'candidate', candidate: { ...candidate }, admissible: true });
      if (this._best === null || this.objective(candidate) > this.objective(this._best)) {
        this._best = candidate;
      }
    } else {
      events.push({ type: 'candidate', candidate: { ...candidate }, admissible: false });
      events.push({ type: 'rejected', candidate: { ...candidate }, reasons });
    }

    this._index += 1;
    const done = this._index >= this._candidates.length;
    this._done = done;
    if (done) events.push({ type: 'selected', candidate: this._best ? { ...this._best } : null });

    this._events.push(...events);
    return { done, events };
  }
}
