import { buildAtrium } from './wings/Atrium.js';
import { buildArchive } from './wings/Archive.js';
import { buildFoundations } from './wings/Foundations.js';
import { buildAlgorithms } from './wings/Algorithms.js';
import { buildDataStructures } from './wings/DataStructures.js';
import { buildGraphics } from './wings/Graphics.js';
import { buildArtificialIntelligence } from './wings/ArtificialIntelligence.js';
import { buildSoftwareArchitecture } from './wings/SoftwareArchitecture.js';
import { buildGallery } from './wings/Gallery.js';
import { buildFutureExperiments } from './wings/FutureExperiments.js';
import { dressSector } from './build/Dressing.js';

/**
 * Declarative wing manifest, in build order. Each entry's `build` matches
 * the shared `buildX({ rooms, materials, registry, ctx })` signature every
 * wing builder exports, and `neighbors` is the sector-id list passed to
 * `museum.addSector` for that wing's graph edges (an empty list, like the
 * atrium's, means no edges yet at the time it is added — a later wing can
 * still name it as a neighbor).
 *
 * Adding a fifth wing is one entry here, not four more inline calls in
 * `main.js`.
 */
const WINGS = [
  { build: buildAtrium, neighbors: [] },
  // A branch, not a link in the enfilade: the Archive hangs off the atrium's west
  // wall and returns the same way, so the east-running sequence is unaffected.
  { build: buildArchive, neighbors: ['atrium'] },
  { build: buildFoundations, neighbors: ['atrium'] },
  { build: buildAlgorithms, neighbors: ['foundations'] },
  { build: buildDataStructures, neighbors: ['algorithms'] },
  { build: buildGraphics, neighbors: ['dataStructures'] },
  { build: buildArtificialIntelligence, neighbors: ['graphics'] },
  { build: buildSoftwareArchitecture, neighbors: ['artificialIntelligence'] },
  { build: buildGallery, neighbors: ['softwareArchitecture'] },
  { build: buildFutureExperiments, neighbors: ['gallery'] },
];

/**
 * Builds every wing in `WINGS`, in order, dresses it (Dressing.js: track
 * heads, benches, plants), and registers it with `museum` as it completes.
 * Returns the built sectors in manifest order.
 *
 * `onProgress(fraction)` is called after each wing with the share built so far,
 * ending at exactly 1. Building the wings is a long stretch of the boot with no
 * fetch in it, and without a tick per wing the loader had nothing to show for it.
 *
 * Its return value is awaited. Only one wing awaits anything real (the parser
 * terminal waits for troika to lay out a calibration string); the rest resolve as
 * microtasks, so without a yield the wings after it would all build in one task
 * and the bar would jump to the end without a paint between. A caller that wants
 * the bar to move returns a promise that yields to the browser.
 */
export async function loadWings({
  museum, rooms, materials, registry, ctx, onProgress = null,
}) {
  const sectors = [];
  for (const wing of WINGS) {
    const { sector } = await wing.build({ rooms, materials, registry, ctx });
    // Track heads and furniture, before the spots are harvested (main.js).
    await dressSector({ sector, ctx: { ...ctx, materials: ctx?.materials ?? materials } });
    museum.addSector(sector, wing.neighbors);
    sectors.push(sector);
    await onProgress?.(sectors.length / WINGS.length);
  }
  return sectors;
}
