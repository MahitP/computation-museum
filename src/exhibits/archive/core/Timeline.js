/**
 * Where the timeline's stations sit along a wall.
 *
 * Pure: no three.js, no Rapier, no troika, no DOM, no clock. Given a station count
 * and a wall length it returns offsets from the wall's centre, which is the whole of
 * the geometry the presenter needs and the only part worth testing.
 *
 * Even spacing rather than spacing proportional to elapsed time. Real dates would
 * bunch six of the eight stations into the last two years and leave a four-metre gap
 * across the middle school, which reads as a fault in the building rather than as
 * information. A museum timeline is a sequence of rooms to walk, not a chart.
 */

/**
 * The pitch of `count` plates laid edge to edge along `span`, `gap` apart, with
 * `margin` left clear between the outermost plate edges and the span's ends: n plates
 * and n - 1 gaps fill span - 2 * margin, so the pitch is (span + gap - 2 * margin) / n.
 */
const pitchFor = ({ count, span, margin, gap }) => Math.max(0, (span + gap - margin * 2) / count);

/**
 * Station centres along one axis, ordered earliest first, centred on zero.
 *
 * `span` is the usable wall length and `margin` the clearance kept between each end
 * and the outermost plate's *edge*. It used to be clearance for the outermost plate's
 * centre, with the plate width taken from the pitch alone, so with half a plate wider
 * than the margin the end plates ran past it: on the Archive's south wall, 0.28 m into
 * both side walls, cutting the last letters off '2nd grade — New Jersey to Hyderabad'
 * and 'Now' (audit-7). The shelf's first version taught the same lesson by burying two
 * cards 0.24 m inside the side walls.
 */
export function layoutStations({ count, span, margin = 0.1, gap = 0.22 }) {
  if (!Number.isFinite(count) || count <= 0) return [];
  if (count === 1) return [0];
  const pitch = pitchFor({ count, span, margin, gap });
  return Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * pitch);
}

/**
 * The widest a station plate can be without touching its neighbour or passing the
 * margin at either end.
 *
 * Returned rather than assumed so the presenter cannot quietly overlap plates when a
 * ninth station is added — the count changes the pitch, and the plate has to follow.
 * Capped at `max`; a capped plate keeps its centre, so it only moves further from the
 * ends.
 */
export function stationWidth({ count, span, margin = 0.1, gap = 0.22, max = 2.4 }) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const fill = count === 1 ? span - margin * 2 : pitchFor({ count, span, margin, gap }) - gap;
  return Math.min(max, Math.max(0, fill));
}
