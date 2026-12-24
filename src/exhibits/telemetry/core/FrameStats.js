/**
 * A fixed-capacity window of timing samples, and the statistics of that window.
 *
 * The purity rule shapes this exhibit usefully rather than awkwardly. A core may
 * not read a clock, so this cannot measure anything — it is handed numbers and
 * says what they mean. That is the right split anyway: measurement belongs to the
 * presenter, which has the renderer and the loop, while what makes telemetry
 * *trustworthy* is the statistics, and statistics are exactly what a test can pin.
 *
 * Percentiles use the nearest-rank convention on the sorted window: the value at
 * 1-based rank `ceil(q * n)`. Stated because percentile definitions differ by more
 * than rounding — linear interpolation would report a p95 that appears in no frame
 * the museum actually rendered, which is the wrong answer for a panel whose whole
 * job is to show real measurements.
 *
 * After construction nothing allocates: the ring and the sort scratch are both
 * fixed, because this runs every frame and a telemetry panel that itself churns
 * the heap would be measuring its own noise.
 *
 * ## Over budget, and late
 *
 * `overBudget` counts samples above `budgetMs`; `late` counts samples above `lateMs`,
 * which defaults to the budget, so the two agree unless a caller says otherwise. They
 * differ for frame intervals. The museum times a frame by its rAF timestamps, which are
 * vsync-aligned: an on-time frame on a 60 Hz display measures 16.6 to 16.7 ms, or a
 * whole 16 or 17 in Safari (as measured for core/AdaptiveQuality.js), so on-time
 * frames routinely sit just over 16.667 ms. Judged against the budget itself, a healthy museum read OVER BUDGET; that
 * is the mistake that took every visitor to LOW @ 0.6 in nine seconds (see
 * core/AdaptiveQuality.js). A frame that really missed its vsync measures 33.3 ms, so
 * a threshold anywhere between tells the two apart.
 */
export class FrameStats {
  constructor({ capacity = 120, budgetMs = 1000 / 60, lateMs = budgetMs } = {}) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error('FrameStats: capacity must be a positive integer');
    }
    this.capacity = capacity;
    this.budgetMs = budgetMs;
    this.lateMs = lateMs;
    this._ring = new Float64Array(capacity);
    this._scratch = new Float64Array(capacity);
    this.reset();
  }

  reset() {
    this._ring.fill(0);
    this._next = 0;
    this._count = 0;
    this._overBudget = 0;
    this._late = 0;
    this._sum = 0;
    return this;
  }

  get count() { return this._count; }
  /** True once the window has filled and is overwriting. */
  get saturated() { return this._count >= this.capacity; }

  /**
   * Adds a sample. Non-finite and negative values are dropped rather than
   * recorded: a dropped frame can hand back a NaN, and one NaN would poison every
   * statistic on the panel for the life of the window.
   */
  push(ms) {
    if (!Number.isFinite(ms) || ms < 0) return false;

    if (this._count >= this.capacity) {
      // Overwriting: undo the departing sample's contribution before adding.
      const leaving = this._ring[this._next];
      this._sum -= leaving;
      if (leaving > this.budgetMs) this._overBudget -= 1;
      if (leaving > this.lateMs) this._late -= 1;
    } else {
      this._count += 1;
    }

    this._ring[this._next] = ms;
    this._sum += ms;
    if (ms > this.budgetMs) this._overBudget += 1;
    if (ms > this.lateMs) this._late += 1;
    this._next = (this._next + 1) % this.capacity;
    return true;
  }

  /**
   * The window's samples in the order they arrived, oldest first, so the panel can
   * draw them as a strip rather than a sorted bar chart — the shape of the last
   * two seconds is the thing a developer actually reads.
   *
   * Writes into `out` when one is supplied and large enough, so the presenter can
   * keep a single array and not allocate per frame.
   */
  samples(out = null) {
    const n = this._count;
    const target = out && out.length >= n ? out : new Array(n);
    // Before the ring saturates, samples sit at 0..count-1 in order and `_next`
    // equals `count`; after it saturates, the oldest is at `_next`. Getting this
    // wrong rotates the strip and makes a settled frame time look like a sawtooth.
    const start = this._count < this.capacity ? 0 : this._next;
    for (let i = 0; i < n; i += 1) target[i] = this._ring[(start + i) % this.capacity];
    return target;
  }

  /** Nearest-rank percentile, `q` in [0, 1]. Zero for an empty window. */
  percentile(q) {
    if (this._count === 0) return 0;
    const sorted = this._sorted();
    const rank = Math.ceil(Math.min(1, Math.max(0, q)) * this._count);
    const index = Math.min(this._count - 1, Math.max(0, rank - 1));
    return sorted[index];
  }

  _sorted() {
    const n = this._count;
    for (let i = 0; i < n; i += 1) this._scratch[i] = this._ring[i];
    // subarray is a view, not a copy, so this sorts in place without allocating.
    const view = this._scratch.subarray(0, n);
    view.sort();
    return view;
  }

  /**
   * Every statistic the panel shows. Zeroes rather than NaN on an empty window —
   * a readout is not the place to discover that a mean of nothing is undefined.
   */
  get stats() {
    const n = this._count;
    if (n === 0) {
      return {
        count: 0, capacity: this.capacity, budgetMs: this.budgetMs, lateMs: this.lateMs,
        mean: 0, min: 0, max: 0, p50: 0, p95: 0, p99: 0,
        overBudget: 0, overBudgetFraction: 0, late: 0, headroomMs: this.budgetMs,
      };
    }
    const sorted = this._sorted();
    const min = sorted[0];
    const max = sorted[n - 1];
    const rank = (q) => sorted[Math.min(n - 1, Math.max(0, Math.ceil(q * n) - 1))];
    const mean = this._sum / n;
    return {
      count: n,
      capacity: this.capacity,
      budgetMs: this.budgetMs,
      lateMs: this.lateMs,
      mean,
      min,
      max,
      p50: rank(0.50),
      p95: rank(0.95),
      p99: rank(0.99),
      overBudget: this._overBudget,
      overBudgetFraction: this._overBudget / n,
      late: this._late,
      // Headroom is quoted against p95, not the mean: a panel claiming headroom
      // from an average hides exactly the frames a visitor feels.
      headroomMs: this.budgetMs - rank(0.95),
    };
  }
}
